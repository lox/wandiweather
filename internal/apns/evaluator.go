package apns

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/store"
)

const (
	defaultCooldown        = 60 * time.Minute
	defaultClearHysteresis = 15 * time.Minute
	defaultUpdateInterval  = 4 * time.Minute
	defaultMaxActivityAge  = 8 * time.Hour
	defaultConcurrency     = 4
)

// Evaluator checks live Wandiligong weather against registered iOS watch rules
// and drives APNs start / update / end Live Activity pushes.
type Evaluator struct {
	store  *store.Store
	sender Sender
	now    func() time.Time
	runMu  sync.Mutex

	Cooldown        time.Duration
	ClearHysteresis time.Duration
	UpdateInterval  time.Duration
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
		MaxActivityAge:  defaultMaxActivityAge,
	}
}

// Enabled reports whether APNs sending is configured.
func (e *Evaluator) Enabled() bool {
	return e != nil && e.sender != nil
}

// Evaluate checks all registered devices against snap and sends any required
// start, update, or end Live Activity pushes with bounded concurrency.
// Overlapping evaluations are skipped via TryLock so rapid scheduler ticks never race.
func (e *Evaluator) Evaluate(ctx context.Context, snap WeatherSnapshot) error {
	if !e.Enabled() {
		return nil
	}
	if !e.runMu.TryLock() {
		return nil
	}
	defer e.runMu.Unlock()

	now := e.now().UTC()
	devices, err := e.store.ListPushDevices()
	if err != nil {
		return err
	}

	sem := make(chan struct{}, defaultConcurrency)
	var wg sync.WaitGroup
	for _, dev := range devices {
		if ctx.Err() != nil {
			break
		}
		dev := dev
		sem <- struct{}{}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			if ctx.Err() != nil {
				return
			}
			if err := e.evaluateDevice(ctx, dev, snap, now); err != nil {
				log.Printf("apns: evaluate device %s: %v", dev.DeviceID, err)
			}
		}()
	}
	wg.Wait()
	return nil
}

func (e *Evaluator) evaluateDevice(ctx context.Context, dev store.PushDevice, snap WeatherSnapshot, now time.Time) error {
	records, err := e.store.ListLiveActivitiesForDevice(dev.DeviceID)
	if err != nil {
		return err
	}
	byKind := make(map[string]store.LiveActivityRecord, len(records))
	// live holds the state of each activity still running after step 1.
	live := make(map[string]string, len(records))
	for _, r := range records {
		byKind[r.EventKind] = r
		if r.State == "active" || r.State == "starting" {
			live[r.EventKind] = r.State
			if r.TokenRejectedAt != nil {
				live[r.EventKind] = "starting"
			}
		}
	}

	devSnap := snapshotForDevice(dev, snap)
	end := func(rec store.LiveActivityRecord, notify bool) error {
		if notify {
			e.sendEnd(ctx, dev, rec, devSnap, now)
		}
		ended, err := e.store.EndLiveActivityIfTokenMatches(dev.DeviceID, rec.EventKind, rec.ActivityToken, now)
		if ended {
			delete(live, rec.EventKind)
		} else {
			// A rotated token still occupies the slot. Keep updating other watches.
			live[rec.EventKind] = "active"
		}
		return err
	}

	// 1. Update or end any currently running / starting activities. A
	// 'starting' row (push-to-start sent, token not yet reported by iOS) follows
	// the same lifecycle as an active one, so a token that arrives late still
	// finds a live row and the server can update and end the activity.
	for kind, rec := range byKind {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if rec.State == "ended" {
			continue
		}
		expiredToken := rec.TokenRejectedAt != nil && now.Sub(*rec.TokenRejectedAt) >= 10*time.Minute
		if expiredToken || now.Sub(rec.StartedAt) >= e.MaxActivityAge {
			if err := end(rec, !expiredToken); err != nil {
				return err
			}
			continue
		}

		// Only auto-started activities auto-end when conditions clear; manually
		// pinned activities keep receiving live updates until dismissed or MaxActivityAge.
		if rec.Origin != "manual" {
			if !holdsTrigger(dev, kind, devSnap) {
				if rec.ConditionClearSince == nil {
					_ = e.store.MarkLiveActivityClearSince(dev.DeviceID, kind, rec.ActivityToken, now)
					continue
				}
				if now.Sub(*rec.ConditionClearSince) >= e.ClearHysteresis {
					if err := end(rec, true); err != nil {
						return err
					}
					continue
				}
			} else if rec.ConditionClearSince != nil {
				_ = e.store.ClearLiveActivityClearSince(dev.DeviceID, kind, rec.ActivityToken)
			}
		}

		// Can only push updates once iOS has reported the per-activity token.
		if rec.State != "active" || rec.ActivityToken == "" || rec.TokenRejectedAt != nil {
			continue
		}
		if rec.LastPushedAt == nil || now.Sub(*rec.LastPushedAt) >= e.UpdateInterval {
			e.sendUpdate(ctx, dev, rec, devSnap, now)
		}
	}

	// 2. If no Live Activity is currently running on this device, check if a
	// watched trigger fired (priority: emergency > rain > smoke > inversion).
	if dev.PushToStartToken == "" {
		return nil
	}

	for _, kind := range watchPriority {
		if !canStart(live, kind) || !matchesTrigger(dev, kind, devSnap) {
			continue
		}
		if prev, ok := byKind[kind]; ok && prev.EndedAt != nil && now.Sub(*prev.EndedAt) < e.Cooldown {
			continue
		}
		e.sendStart(ctx, dev, kind, devSnap, now)
		return nil
	}
	return nil
}

func (e *Evaluator) sendStart(ctx context.Context, dev store.PushDevice, kind string, snap WeatherSnapshot, now time.Time) {
	// Reserve the 'starting' row BEFORE calling APNs so an immediate iOS
	// /api/push/activity-token callback cannot be clobbered after SendLiveActivity returns.
	reserved, err := e.store.TryMarkLiveActivityStarting(dev.DeviceID, kind, now, e.Cooldown)
	if err != nil || !reserved {
		return
	}

	state := BuildContentState(kind, snap, now)
	payload, err := MarshalStartPayload(now, kind, snap.Location, state)
	if err != nil {
		_ = e.store.RevertStartingLiveActivity(dev.DeviceID, kind, now)
		log.Printf("apns: marshal start (%s/%s): %v", dev.DeviceID, kind, err)
		return
	}
	if err := e.sender.SendLiveActivity(ctx, dev.PushToStartToken, dev.Sandbox, payload); err != nil {
		_ = e.store.RevertStartingLiveActivity(dev.DeviceID, kind, now)
		e.recordFailure(dev.DeviceID, "start", kind, err, now)
		if errors.Is(err, ErrInvalidToken) {
			log.Printf("apns: clearing invalid push-to-start token for %s", dev.DeviceID)
			_ = e.store.ClearPushToStartToken(dev.DeviceID, dev.PushToStartToken)
		} else {
			log.Printf("apns: send start (%s/%s): %v", dev.DeviceID, kind, err)
		}
		return
	}
	log.Printf("apns: started %s Live Activity for device %s", kind, dev.DeviceID)
}

func (e *Evaluator) sendUpdate(ctx context.Context, dev store.PushDevice, rec store.LiveActivityRecord, snap WeatherSnapshot, now time.Time) {
	state := BuildContentState(rec.EventKind, snap, now)
	payload, err := MarshalUpdatePayload(now, state)
	if err != nil {
		return
	}
	if err := e.sender.SendLiveActivity(ctx, rec.ActivityToken, dev.Sandbox, payload); err != nil {
		e.recordFailure(dev.DeviceID, "update", rec.EventKind, err, now)
		if errors.Is(err, ErrInvalidToken) {
			if err := e.store.RejectActivityToken(rec, now); err != nil {
				log.Printf("apns: mark rejected token: %v", err)
			}
		} else {
			log.Printf("apns: send update (%s/%s): %v", dev.DeviceID, rec.EventKind, err)
		}
		return
	}
	_ = e.store.RecordLiveActivityPush(dev.DeviceID, rec.EventKind, rec.ActivityToken, now)
}

func (e *Evaluator) sendEnd(ctx context.Context, dev store.PushDevice, rec store.LiveActivityRecord, snap WeatherSnapshot, now time.Time) {
	if rec.ActivityToken == "" {
		// iOS never reported this push-started activity's token, so the phone
		// keeps showing it until iOS's own 8-hour limit. Record it for diagnosis.
		e.recordFailure(dev.DeviceID, "end", rec.EventKind, errors.New("no activity token reported by iOS"), now)
	} else {
		state := BuildContentState(rec.EventKind, snap, now)
		payload, err := MarshalEndPayload(now, state)
		if err == nil {
			if sendErr := e.sender.SendLiveActivity(ctx, rec.ActivityToken, dev.Sandbox, payload); sendErr != nil {
				e.recordFailure(dev.DeviceID, "end", rec.EventKind, sendErr, now)
				if !errors.Is(sendErr, ErrInvalidToken) {
					log.Printf("apns: send end (%s/%s): %v", dev.DeviceID, rec.EventKind, sendErr)
				}
			}
		}
	}
}

func (e *Evaluator) recordFailure(deviceID, event, kind string, err error, now time.Time) {
	if recErr := e.store.RecordAPNsFailure(deviceID, fmt.Sprintf("%s %s: %v", event, kind, err), now); recErr != nil {
		log.Printf("apns: record failure for %s: %v", deviceID, recErr)
	}
}

// canStart reports whether kind may auto-start beside the live activities.
// Normally one watch runs at a time, but Emergency Watch may start beside
// watches iOS never confirmed with a token, which can stay pending for hours.
func canStart(live map[string]string, kind string) bool {
	if len(live) == 0 {
		return true
	}
	if kind != EventKindEmergency {
		return false
	}
	for k, state := range live {
		if k == EventKindEmergency || state != "starting" {
			return false
		}
	}
	return true
}

var watchPriority = [...]string{EventKindEmergency, EventKindRain, EventKindSmoke, EventKindInversion}

type Watch struct {
	Content ContentState `json:"content_state"`
	Holds   bool         `json:"trigger_holds"`
}

// Watches builds all four local previews from one device-filtered snapshot.
// A trigger clearing is not an end instruction: the evaluator owns hysteresis.
func Watches(dev store.PushDevice, snap WeatherSnapshot, now time.Time) (map[string]Watch, string) {
	snap = snapshotForDevice(dev, snap)
	watches := make(map[string]Watch, len(watchPriority))
	var recommended string
	for _, kind := range watchPriority {
		state := BuildContentState(kind, snap, now)
		state.Source = "local"
		watches[kind] = Watch{Content: state, Holds: holdsTrigger(dev, kind, snap)}
		if recommended == "" && matchesTrigger(dev, kind, snap) {
			recommended = kind
		}
	}
	return watches, recommended
}

// snapshotForDevice filters alerts to the device's configured emergency radius
// and qualifying severity (Emergency=0, Watch&Act=1, Advice=2).
func snapshotForDevice(dev store.PushDevice, snap WeatherSnapshot) WeatherSnapshot {
	if len(snap.Alerts) == 0 {
		return snap
	}
	filtered := make([]AlertSummary, 0, len(snap.Alerts))
	for _, a := range snap.Alerts {
		if a.DistanceKM <= dev.EmergencyRadiusKM && a.Severity <= emergency.SeverityAdvice {
			filtered = append(filtered, a)
		}
	}
	out := snap
	out.Alerts = filtered
	return out
}

// holdsTrigger reports whether an auto-started activity's condition still
// holds. Rain Watch stays up while any rain fell in RecentRainWindow, so light
// rain below the start threshold doesn't end and restart it.
func holdsTrigger(dev store.PushDevice, kind string, snap WeatherSnapshot) bool {
	if matchesTrigger(dev, kind, snap) {
		return true
	}
	if kind != EventKindRain || !dev.RainEnabled {
		return false
	}
	return snap.RecentRain() ||
		(snap.PrecipRate != nil && *snap.PrecipRate > 0)
}

// matchesTrigger reports whether a watch's start condition is met.
func matchesTrigger(dev store.PushDevice, kind string, snap WeatherSnapshot) bool {
	switch kind {
	case EventKindEmergency:
		if !dev.EmergencyEnabled {
			return false
		}
		if snap.TotalFireBan {
			return true
		}
		// snap.Alerts is already filtered by radius & severity <= SeverityAdvice
		// via snapshotForDevice, and we re-verify defensively here.
		for _, a := range snap.Alerts {
			if a.DistanceKM <= dev.EmergencyRadiusKM && a.Severity <= emergency.SeverityAdvice {
				return true
			}
		}
		return false

	case EventKindRain:
		if !dev.RainEnabled {
			return false
		}
		if snap.WatchRate() >= dev.RainThresholdMMH {
			return true
		}
		if snap.NextHeavyRainChance >= 75 && snap.NextHeavyRainMinMM >= 5.0 {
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
			return snap.HasInversion && snap.InversionActive && snap.InversionStrength >= 3.0
		}
		var valley float64
		switch {
		case snap.ValleyTemp != nil:
			valley = *snap.ValleyTemp
		case snap.HasInversion:
			valley = snap.ValleyAvg
		case snap.Temp != nil:
			valley = *snap.Temp
		default:
			return false
		}
		return valley <= dev.FrostThresholdC

	default:
		return false
	}
}
