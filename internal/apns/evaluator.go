package apns

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/lox/wandiweather/internal/store"
)

const (
	defaultCooldown        = 60 * time.Minute
	defaultClearHysteresis = 15 * time.Minute
	defaultUpdateInterval  = 4 * time.Minute
	defaultStartingTimeout = 15 * time.Minute
	defaultMaxActivityAge  = 8 * time.Hour
)

// Evaluator checks live Wandiligong weather against registered iOS watch rules
// and drives APNs start / update / end Live Activity pushes.
type Evaluator struct {
	store  *store.Store
	sender Sender
	now    func() time.Time

	Cooldown        time.Duration
	ClearHysteresis time.Duration
	UpdateInterval  time.Duration
	StartingTimeout time.Duration
	MaxActivityAge  time.Duration
}

// NewEvaluator creates an Evaluator wired to SQLite and an APNs Sender.
func NewEvaluator(st *store.Store, sender Sender) *Evaluator {
	return &Evaluator{
		store:           st,
		sender:          sender,
		now:             time.Now,
		Cooldown:        defaultCooldown,
		ClearHysteresis: defaultClearHysteresis,
		UpdateInterval:  defaultUpdateInterval,
		StartingTimeout: defaultStartingTimeout,
		MaxActivityAge:  defaultMaxActivityAge,
	}
}

// Enabled reports whether APNs sending is configured.
func (e *Evaluator) Enabled() bool {
	return e != nil && e.sender != nil
}

// Evaluate checks all registered devices against snap and sends any required
// start, update, or end Live Activity pushes.
func (e *Evaluator) Evaluate(ctx context.Context, snap WeatherSnapshot) error {
	if !e.Enabled() {
		return nil
	}
	now := e.now().UTC()
	devices, err := e.store.ListPushDevices()
	if err != nil {
		return err
	}
	for _, dev := range devices {
		if err := e.evaluateDevice(ctx, dev, snap, now); err != nil {
			log.Printf("apns: evaluate device %s: %v", dev.DeviceID, err)
		}
	}
	return nil
}

func (e *Evaluator) evaluateDevice(ctx context.Context, dev store.PushDevice, snap WeatherSnapshot, now time.Time) error {
	records, err := e.store.ListLiveActivitiesForDevice(dev.DeviceID)
	if err != nil {
		return err
	}
	byKind := make(map[string]store.LiveActivityRecord, len(records))
	var activeCount int
	for _, r := range records {
		byKind[r.EventKind] = r
		if r.State == "active" || r.State == "starting" {
			activeCount++
		}
	}

	// 1. Update or end any currently running / starting activities.
	for kind, rec := range byKind {
		if rec.State == "ended" {
			continue
		}
		if rec.State == "starting" && now.Sub(rec.StartedAt) >= e.StartingTimeout {
			rec.State = "ended"
			rec.ActivityToken = ""
			rec.EndedAt = &now
			_ = e.store.UpsertLiveActivity(rec)
			byKind[kind] = rec
			activeCount--
			continue
		}
		if now.Sub(rec.StartedAt) >= e.MaxActivityAge {
			if rec.ActivityToken != "" {
				e.sendEnd(ctx, dev, &rec, snap, now)
			} else {
				rec.State = "ended"
				rec.EndedAt = &now
				_ = e.store.UpsertLiveActivity(rec)
			}
			byKind[kind] = rec
			activeCount--
			continue
		}

		// Can only push updates/ends once iOS has reported the per-activity token.
		if rec.State != "active" || rec.ActivityToken == "" {
			continue
		}

		// Only auto-started activities auto-end when conditions clear; manually
		// pinned activities keep receiving live updates until dismissed or MaxActivityAge.
		if rec.Origin != "manual" {
			triggered := matchesTrigger(dev, kind, snap)
			if !triggered {
				if rec.ConditionClearSince == nil {
					t := now
					rec.ConditionClearSince = &t
					_ = e.store.UpsertLiveActivity(rec)
					byKind[kind] = rec
					continue
				}
				if now.Sub(*rec.ConditionClearSince) >= e.ClearHysteresis {
					e.sendEnd(ctx, dev, &rec, snap, now)
					byKind[kind] = rec
					activeCount--
					continue
				}
			} else if rec.ConditionClearSince != nil {
				rec.ConditionClearSince = nil
				_ = e.store.UpsertLiveActivity(rec)
				byKind[kind] = rec
			}
		}

		if rec.LastPushedAt == nil || now.Sub(*rec.LastPushedAt) >= e.UpdateInterval {
			e.sendUpdate(ctx, dev, &rec, snap, now)
			byKind[kind] = rec
		}
	}

	// 2. If no Live Activity is currently running on this device, check if a
	// watched trigger fired (priority: emergency > rain > smoke > inversion).
	if activeCount > 0 || dev.PushToStartToken == "" {
		return nil
	}

	priority := []string{EventKindEmergency, EventKindRain, EventKindSmoke, EventKindInversion}
	for _, kind := range priority {
		if !matchesTrigger(dev, kind, snap) {
			continue
		}
		if prev, ok := byKind[kind]; ok && prev.EndedAt != nil && now.Sub(*prev.EndedAt) < e.Cooldown {
			continue
		}
		e.sendStart(ctx, dev, kind, snap, now)
		return nil
	}
	return nil
}

func (e *Evaluator) sendStart(ctx context.Context, dev store.PushDevice, kind string, snap WeatherSnapshot, now time.Time) {
	state := BuildContentState(kind, snap, now)
	payload, err := MarshalStartPayload(now, kind, snap.Location, state)
	if err != nil {
		log.Printf("apns: marshal start (%s/%s): %v", dev.DeviceID, kind, err)
		return
	}
	if err := e.sender.SendLiveActivity(ctx, dev.PushToStartToken, dev.Sandbox, payload); err != nil {
		if errors.Is(err, ErrInvalidToken) {
			log.Printf("apns: clearing invalid push-to-start token for %s", dev.DeviceID)
			_ = e.store.ClearPushToStartToken(dev.DeviceID)
		} else {
			log.Printf("apns: send start (%s/%s): %v", dev.DeviceID, kind, err)
		}
		return
	}
	t := now
	_ = e.store.UpsertLiveActivity(store.LiveActivityRecord{
		DeviceID:     dev.DeviceID,
		EventKind:    kind,
		State:        "starting",
		StartedAt:    now,
		LastPushedAt: &t,
	})
	log.Printf("apns: started %s Live Activity for device %s", kind, dev.DeviceID)
}

func (e *Evaluator) sendUpdate(ctx context.Context, dev store.PushDevice, rec *store.LiveActivityRecord, snap WeatherSnapshot, now time.Time) {
	state := BuildContentState(rec.EventKind, snap, now)
	payload, err := MarshalUpdatePayload(now, state)
	if err != nil {
		return
	}
	if err := e.sender.SendLiveActivity(ctx, rec.ActivityToken, dev.Sandbox, payload); err != nil {
		if errors.Is(err, ErrInvalidToken) {
			log.Printf("apns: clearing invalid activity token (%s/%s)", dev.DeviceID, rec.EventKind)
			rec.State = "ended"
			rec.ActivityToken = ""
			rec.EndedAt = &now
			_ = e.store.UpsertLiveActivity(*rec)
		} else {
			log.Printf("apns: send update (%s/%s): %v", dev.DeviceID, rec.EventKind, err)
		}
		return
	}
	t := now
	rec.LastPushedAt = &t
	_ = e.store.UpsertLiveActivity(*rec)
}

func (e *Evaluator) sendEnd(ctx context.Context, dev store.PushDevice, rec *store.LiveActivityRecord, snap WeatherSnapshot, now time.Time) {
	state := BuildContentState(rec.EventKind, snap, now)
	payload, err := MarshalEndPayload(now, state)
	if err == nil && rec.ActivityToken != "" {
		if sendErr := e.sender.SendLiveActivity(ctx, rec.ActivityToken, dev.Sandbox, payload); sendErr != nil && !errors.Is(sendErr, ErrInvalidToken) {
			log.Printf("apns: send end (%s/%s): %v", dev.DeviceID, rec.EventKind, sendErr)
		}
	}
	rec.State = "ended"
	rec.ActivityToken = ""
	rec.ConditionClearSince = nil
	rec.EndedAt = &now
	_ = e.store.UpsertLiveActivity(*rec)
}

func matchesTrigger(dev store.PushDevice, kind string, snap WeatherSnapshot) bool {
	switch kind {
	case EventKindEmergency:
		if !dev.EmergencyEnabled {
			return false
		}
		if snap.TotalFireBan {
			return true
		}
		for _, a := range snap.Alerts {
			if a.Urgent || (a.DistanceKM <= dev.EmergencyRadiusKM && a.Severity >= 2) {
				return true
			}
		}
		return false

	case EventKindRain:
		if !dev.RainEnabled {
			return false
		}
		if snap.PrecipRate != nil && *snap.PrecipRate >= dev.RainThresholdMMH {
			return true
		}
		if snap.NextWetChance >= 75 && snap.NextWetMinMM >= 5.0 {
			return true
		}
		return false

	case EventKindSmoke:
		if !dev.SmokeEnabled || !snap.HasAirQuality {
			return false
		}
		return snap.PM25 >= dev.SmokeThresholdPM25

	case EventKindInversion:
		if !dev.FrostEnabled {
			return false
		}
		if dev.FrostMode == "inversion" {
			return snap.InversionActive && snap.InversionStrength >= 3.0
		}
		valley := snap.ValleyAvg
		if snap.ValleyTemp != nil {
			valley = *snap.ValleyTemp
		} else if valley == 0 && snap.Temp != nil {
			valley = *snap.Temp
		} else if valley == 0 {
			return false
		}
		return valley <= dev.FrostThresholdC

	default:
		return false
	}
}
