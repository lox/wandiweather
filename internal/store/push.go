package store

import (
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ErrDeviceCapReached is returned when a new device registration exceeds maxDevices.
var ErrDeviceCapReached = errors.New("push device cap reached")

// PushDevice stores an iOS device's ActivityKit push-to-start token and
// per-trigger watch preferences.
type PushDevice struct {
	DeviceID           string    `json:"device_id"`
	PushToStartToken   string    `json:"push_to_start_token,omitempty"`
	Sandbox            bool      `json:"sandbox"`
	RainEnabled        bool      `json:"rain_enabled"`
	RainThresholdMMH   float64   `json:"rain_threshold_mmh"`
	SmokeEnabled       bool      `json:"smoke_enabled"`
	SmokeThresholdPM25 float64   `json:"smoke_threshold_pm25"`
	EmergencyEnabled   bool      `json:"emergency_enabled"`
	EmergencyRadiusKM  float64   `json:"emergency_radius_km"`
	FrostEnabled       bool      `json:"frost_enabled"`
	FrostThresholdC    float64   `json:"frost_threshold_c"`
	FrostMode          string    `json:"frost_mode"` // "frost" or "inversion"
	UpdatedAt          time.Time `json:"updated_at"`
}

// PushDevicePatch allows atomic partial updates to a push_devices row inside a transaction.
type PushDevicePatch struct {
	DeviceID           string
	PushToStartToken   string
	Sandbox            *bool
	RainEnabled        *bool
	RainThresholdMMH   *float64
	SmokeEnabled       *bool
	SmokeThresholdPM25 *float64
	EmergencyEnabled   *bool
	EmergencyRadiusKM  *float64
	FrostEnabled       *bool
	FrostThresholdC    *float64
	FrostMode          *string
	UpdatedAt          time.Time
}

// LiveActivityRecord tracks the server's view of an iOS Live Activity for one
// (device_id, event_kind) pair.
type LiveActivityRecord struct {
	DeviceID            string
	EventKind           string
	ActivityToken       string
	Origin              string // "auto" or "manual"
	State               string // "starting", "active", "ended"
	StartedAt           time.Time
	LastPushedAt        *time.Time
	ConditionClearSince *time.Time
	TokenRejectedAt     *time.Time
	EndedAt             *time.Time
}

// UpsertPushDevice inserts or updates a device's watch preferences and
// push-to-start token. An empty PushToStartToken preserves any existing token.
func (s *Store) UpsertPushDevice(d PushDevice) error {
	if d.UpdatedAt.IsZero() {
		d.UpdatedAt = time.Now().UTC()
	}
	if d.FrostMode == "" {
		d.FrostMode = "frost"
	}
	_, err := s.db.Exec(`
		INSERT INTO push_devices (
			device_id, push_to_start_token, sandbox,
			rain_enabled, rain_threshold_mmh,
			smoke_enabled, smoke_threshold_pm25,
			emergency_enabled, emergency_radius_km,
			frost_enabled, frost_threshold_c, frost_mode,
			updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(device_id) DO UPDATE SET
			push_to_start_token = CASE
				WHEN excluded.push_to_start_token != '' THEN excluded.push_to_start_token
				ELSE push_devices.push_to_start_token
			END,
			sandbox = excluded.sandbox,
			rain_enabled = excluded.rain_enabled,
			rain_threshold_mmh = excluded.rain_threshold_mmh,
			smoke_enabled = excluded.smoke_enabled,
			smoke_threshold_pm25 = excluded.smoke_threshold_pm25,
			emergency_enabled = excluded.emergency_enabled,
			emergency_radius_km = excluded.emergency_radius_km,
			frost_enabled = excluded.frost_enabled,
			frost_threshold_c = excluded.frost_threshold_c,
			frost_mode = excluded.frost_mode,
			updated_at = excluded.updated_at
	`,
		d.DeviceID, d.PushToStartToken, boolToInt(d.Sandbox),
		boolToInt(d.RainEnabled), d.RainThresholdMMH,
		boolToInt(d.SmokeEnabled), d.SmokeThresholdPM25,
		boolToInt(d.EmergencyEnabled), d.EmergencyRadiusKM,
		boolToInt(d.FrostEnabled), d.FrostThresholdC, d.FrostMode,
		d.UpdatedAt.UTC(),
	)
	if err != nil {
		return fmt.Errorf("upsert push device: %w", err)
	}
	return nil
}

// DefaultPushDevice also supplies previews before the first registration.
func DefaultPushDevice(id string) PushDevice {
	return PushDevice{DeviceID: id, RainEnabled: true, RainThresholdMMH: 1,
		SmokeEnabled: true, SmokeThresholdPM25: 25, EmergencyEnabled: true,
		EmergencyRadiusKM: 25, FrostThresholdC: 2, FrostMode: "frost"}
}

// ApplyPushDevicePatch atomically creates or updates a push device in a transaction,
// enforcing maxDevices on newly inserted device IDs and preserving omitted fields.
func (s *Store) ApplyPushDevicePatch(p PushDevicePatch, maxDevices int) (*PushDevice, error) {
	if p.UpdatedAt.IsZero() {
		p.UpdatedAt = time.Now().UTC()
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin push device patch: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var dev PushDevice
	var sandbox, rainOn, smokeOn, emergOn, frostOn int
	err = tx.QueryRow(`
		SELECT device_id, push_to_start_token, sandbox,
		       rain_enabled, rain_threshold_mmh,
		       smoke_enabled, smoke_threshold_pm25,
		       emergency_enabled, emergency_radius_km,
		       frost_enabled, frost_threshold_c, frost_mode,
		       updated_at
		FROM push_devices
		WHERE device_id = ?
	`, p.DeviceID).Scan(
		&dev.DeviceID, &dev.PushToStartToken, &sandbox,
		&rainOn, &dev.RainThresholdMMH,
		&smokeOn, &dev.SmokeThresholdPM25,
		&emergOn, &dev.EmergencyRadiusKM,
		&frostOn, &dev.FrostThresholdC, &dev.FrostMode,
		&dev.UpdatedAt,
	)
	switch err {
	case sql.ErrNoRows:
		if maxDevices > 0 {
			var count int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM push_devices`).Scan(&count); err != nil {
				return nil, fmt.Errorf("count push devices: %w", err)
			}
			if count >= maxDevices {
				return nil, ErrDeviceCapReached
			}
		}
		dev = DefaultPushDevice(p.DeviceID)
	case nil:
		dev.Sandbox = sandbox != 0
		dev.RainEnabled = rainOn != 0
		dev.SmokeEnabled = smokeOn != 0
		dev.EmergencyEnabled = emergOn != 0
		dev.FrostEnabled = frostOn != 0
	default:
		return nil, fmt.Errorf("load push device in tx: %w", err)
	}

	if p.PushToStartToken != "" {
		dev.PushToStartToken = p.PushToStartToken
	}
	if p.Sandbox != nil {
		dev.Sandbox = *p.Sandbox
	}
	if p.RainEnabled != nil {
		dev.RainEnabled = *p.RainEnabled
	}
	if p.RainThresholdMMH != nil {
		dev.RainThresholdMMH = *p.RainThresholdMMH
	}
	if p.SmokeEnabled != nil {
		dev.SmokeEnabled = *p.SmokeEnabled
	}
	if p.SmokeThresholdPM25 != nil {
		dev.SmokeThresholdPM25 = *p.SmokeThresholdPM25
	}
	if p.EmergencyEnabled != nil {
		dev.EmergencyEnabled = *p.EmergencyEnabled
	}
	if p.EmergencyRadiusKM != nil {
		dev.EmergencyRadiusKM = *p.EmergencyRadiusKM
	}
	if p.FrostEnabled != nil {
		dev.FrostEnabled = *p.FrostEnabled
	}
	if p.FrostThresholdC != nil {
		dev.FrostThresholdC = *p.FrostThresholdC
	}
	if p.FrostMode != nil && (*p.FrostMode == "frost" || *p.FrostMode == "inversion") {
		dev.FrostMode = *p.FrostMode
	}
	if dev.FrostMode == "" {
		dev.FrostMode = "frost"
	}
	dev.UpdatedAt = p.UpdatedAt.UTC()

	if _, err := tx.Exec(`
		INSERT INTO push_devices (
			device_id, push_to_start_token, sandbox,
			rain_enabled, rain_threshold_mmh,
			smoke_enabled, smoke_threshold_pm25,
			emergency_enabled, emergency_radius_km,
			frost_enabled, frost_threshold_c, frost_mode,
			updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(device_id) DO UPDATE SET
			push_to_start_token = excluded.push_to_start_token,
			sandbox = excluded.sandbox,
			rain_enabled = excluded.rain_enabled,
			rain_threshold_mmh = excluded.rain_threshold_mmh,
			smoke_enabled = excluded.smoke_enabled,
			smoke_threshold_pm25 = excluded.smoke_threshold_pm25,
			emergency_enabled = excluded.emergency_enabled,
			emergency_radius_km = excluded.emergency_radius_km,
			frost_enabled = excluded.frost_enabled,
			frost_threshold_c = excluded.frost_threshold_c,
			frost_mode = excluded.frost_mode,
			updated_at = excluded.updated_at
	`,
		dev.DeviceID, dev.PushToStartToken, boolToInt(dev.Sandbox),
		boolToInt(dev.RainEnabled), dev.RainThresholdMMH,
		boolToInt(dev.SmokeEnabled), dev.SmokeThresholdPM25,
		boolToInt(dev.EmergencyEnabled), dev.EmergencyRadiusKM,
		boolToInt(dev.FrostEnabled), dev.FrostThresholdC, dev.FrostMode,
		dev.UpdatedAt,
	); err != nil {
		return nil, fmt.Errorf("write push device in tx: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit push device patch: %w", err)
	}
	return &dev, nil
}

// ClearPushToStartToken clears an invalidated push-to-start token only if it
// still matches expectedToken, avoiding wiping a freshly rotated token.
func (s *Store) ClearPushToStartToken(deviceID, expectedToken string) error {
	_, err := s.db.Exec(
		`UPDATE push_devices SET push_to_start_token = '', updated_at = ? WHERE device_id = ? AND push_to_start_token = ?`,
		time.Now().UTC(), deviceID, expectedToken,
	)
	return err
}

// CleanupStalePushDevices removes push_devices (and cascading live_activities)
// not updated in the last olderThanDays days.
func (s *Store) CleanupStalePushDevices(olderThanDays int) (int64, error) {
	cutoff := time.Now().UTC().AddDate(0, 0, -olderThanDays)
	res, err := s.db.Exec(`DELETE FROM push_devices WHERE updated_at < ?`, cutoff)
	if err != nil {
		return 0, fmt.Errorf("cleanup stale push devices: %w", err)
	}
	return res.RowsAffected()
}

// ListPushDevices returns all registered iOS devices.
func (s *Store) ListPushDevices() ([]PushDevice, error) {
	rows, err := s.db.Query(`
		SELECT device_id, push_to_start_token, sandbox,
		       rain_enabled, rain_threshold_mmh,
		       smoke_enabled, smoke_threshold_pm25,
		       emergency_enabled, emergency_radius_km,
		       frost_enabled, frost_threshold_c, frost_mode,
		       updated_at
		FROM push_devices
		ORDER BY updated_at DESC
	`)
	if err != nil {
		return nil, fmt.Errorf("list push devices: %w", err)
	}
	defer rows.Close()

	var devices []PushDevice
	for rows.Next() {
		var d PushDevice
		var sandbox, rainOn, smokeOn, emergOn, frostOn int
		if err := rows.Scan(
			&d.DeviceID, &d.PushToStartToken, &sandbox,
			&rainOn, &d.RainThresholdMMH,
			&smokeOn, &d.SmokeThresholdPM25,
			&emergOn, &d.EmergencyRadiusKM,
			&frostOn, &d.FrostThresholdC, &d.FrostMode,
			&d.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan push device: %w", err)
		}
		d.Sandbox = sandbox != 0
		d.RainEnabled = rainOn != 0
		d.SmokeEnabled = smokeOn != 0
		d.EmergencyEnabled = emergOn != 0
		d.FrostEnabled = frostOn != 0
		devices = append(devices, d)
	}
	return devices, rows.Err()
}

// GetPushDevice fetches one registered device by ID.
func (s *Store) GetPushDevice(deviceID string) (*PushDevice, error) {
	var d PushDevice
	var sandbox, rainOn, smokeOn, emergOn, frostOn int
	err := s.db.QueryRow(`
		SELECT device_id, push_to_start_token, sandbox,
		       rain_enabled, rain_threshold_mmh,
		       smoke_enabled, smoke_threshold_pm25,
		       emergency_enabled, emergency_radius_km,
		       frost_enabled, frost_threshold_c, frost_mode,
		       updated_at
		FROM push_devices
		WHERE device_id = ?
	`, deviceID).Scan(
		&d.DeviceID, &d.PushToStartToken, &sandbox,
		&rainOn, &d.RainThresholdMMH,
		&smokeOn, &d.SmokeThresholdPM25,
		&emergOn, &d.EmergencyRadiusKM,
		&frostOn, &d.FrostThresholdC, &d.FrostMode,
		&d.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get push device: %w", err)
	}
	d.Sandbox = sandbox != 0
	d.RainEnabled = rainOn != 0
	d.SmokeEnabled = smokeOn != 0
	d.EmergencyEnabled = emergOn != 0
	d.FrostEnabled = frostOn != 0
	return &d, nil
}

// TryMarkLiveActivityStarting atomically transitions (deviceID, eventKind) to
// state='starting' (origin='auto') before sending APNs push-to-start, returning
// false if an active/starting row already exists or cooldown has not elapsed.
func (s *Store) TryMarkLiveActivityStarting(deviceID, eventKind string, now time.Time, cooldown time.Duration) (bool, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var curState string
	var endedAt sql.NullTime
	err = tx.QueryRow(`
		SELECT state, ended_at FROM live_activities
		WHERE device_id = ? AND event_kind = ?
	`, deviceID, eventKind).Scan(&curState, &endedAt)
	if err == nil {
		if curState == "starting" || curState == "active" {
			return false, nil
		}
		if endedAt.Valid && now.UTC().Sub(endedAt.Time) < cooldown {
			return false, nil
		}
	} else if err != sql.ErrNoRows {
		return false, err
	}

	if _, err := tx.Exec(`
		INSERT INTO live_activities (device_id, event_kind, activity_token, origin, state, started_at, last_pushed_at, condition_clear_since, ended_at)
		VALUES (?, ?, '', 'auto', 'starting', ?, ?, NULL, NULL)
		ON CONFLICT(device_id, event_kind) DO UPDATE SET
			activity_token = '',
			origin = 'auto',
			state = 'starting',
			started_at = excluded.started_at,
			token_rejected_at = NULL,
			last_pushed_at = excluded.last_pushed_at,
			condition_clear_since = NULL,
			ended_at = NULL
		WHERE live_activities.state = 'ended'
	`, deviceID, eventKind, now.UTC(), now.UTC()); err != nil {
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	return true, nil
}

// RevertStartingLiveActivity removes a 'starting' reservation if the APNs start
// request failed before delivery (no-op if iOS already reported an active token).
func (s *Store) RevertStartingLiveActivity(deviceID, eventKind string, startedAt time.Time) error {
	_, err := s.db.Exec(
		`DELETE FROM live_activities WHERE device_id = ? AND event_kind = ? AND state = 'starting' AND started_at = ?`,
		deviceID, eventKind, startedAt.UTC(),
	)
	return err
}

// RecordLiveActivityPush updates last_pushed_at only while the row is still active
// with the same activity token, avoiding clobbering concurrent dismissals or rotations.
func (s *Store) RecordLiveActivityPush(deviceID, eventKind, expectedToken string, pushedAt time.Time) error {
	_, err := s.db.Exec(`
		UPDATE live_activities
		SET last_pushed_at = ?
		WHERE device_id = ? AND event_kind = ? AND state = 'active' AND activity_token = ?
	`, pushedAt.UTC(), deviceID, eventKind, expectedToken)
	return err
}

// MarkLiveActivityClearSince records the first time a watched condition cleared
// without overwriting an earlier clear timestamp or a concurrent dismissal.
// It applies to 'starting' rows (expectedToken "") as well as 'active' ones.
func (s *Store) MarkLiveActivityClearSince(deviceID, eventKind, expectedToken string, clearSince time.Time) error {
	_, err := s.db.Exec(`
		UPDATE live_activities
		SET condition_clear_since = COALESCE(condition_clear_since, ?)
		WHERE device_id = ? AND event_kind = ? AND state != 'ended' AND activity_token = ?
	`, clearSince.UTC(), deviceID, eventKind, expectedToken)
	return err
}

// ClearLiveActivityClearSince resets the clear hysteresis timer when the condition returns.
func (s *Store) ClearLiveActivityClearSince(deviceID, eventKind, expectedToken string) error {
	_, err := s.db.Exec(`
		UPDATE live_activities
		SET condition_clear_since = NULL
		WHERE device_id = ? AND event_kind = ? AND state != 'ended' AND activity_token = ?
	`, deviceID, eventKind, expectedToken)
	return err
}

// EndLiveActivityIfTokenMatches transitions an active row to 'ended' only when
// its token still matches expectedToken, preventing stale workers from clobbering a new token.
func (s *Store) EndLiveActivityIfTokenMatches(deviceID, eventKind, expectedToken string, endedAt time.Time) (bool, error) {
	result, err := s.db.Exec(`
		UPDATE live_activities
		SET state = 'ended', activity_token = '', condition_clear_since = NULL, ended_at = ?
		WHERE device_id = ? AND event_kind = ? AND state != 'ended' AND activity_token = ?
	`, endedAt.UTC(), deviceID, eventKind, expectedToken)
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n > 0, err
}

// RejectActivityToken leaves the clear timer and start identity intact while
// ActivityKit delivers a replacement. Never retire a concurrently rotated token.
func (s *Store) RejectActivityToken(rec LiveActivityRecord, now time.Time) error {
	_, err := s.db.Exec(`UPDATE live_activities SET token_rejected_at = ?
		WHERE device_id = ? AND event_kind = ? AND state = 'active' AND activity_token = ? AND token_rejected_at IS NULL`,
		now.UTC(), rec.DeviceID, rec.EventKind, rec.ActivityToken)
	return err
}

// UpdateStartedActivity scopes callbacks to the reservation sent in the APNs
// attributes. A replacement of the same kind has a different started_at.
func (s *Store) UpdateStartedActivity(deviceID, kind string, started time.Time, token string, now time.Time) error {
	if token == "" {
		_, err := s.db.Exec(`UPDATE live_activities SET state='ended', ended_at=?, activity_token='', condition_clear_since=NULL
			WHERE device_id=? AND event_kind=? AND origin='auto' AND started_at=? AND state!='ended'`, now.UTC(), deviceID, kind, started.UTC())
		return err
	}
	_, err := s.db.Exec(`UPDATE live_activities SET state='active', activity_token=?, token_rejected_at=NULL
		WHERE device_id=? AND event_kind=? AND origin='auto' AND started_at=? AND state!='ended' AND activity_token!=?`, token, deviceID, kind, started.UTC(), token)
	return err
}

// RecordAPNsFailure durably records a failed APNs send for a device so
// delivery problems remain diagnosable after the in-memory log rotates.
func (s *Store) RecordAPNsFailure(deviceID, message string, at time.Time) error {
	if len(message) > 500 {
		message = message[:500]
	}
	_, err := s.db.Exec(`
		UPDATE push_devices
		SET apns_failures = apns_failures + 1, last_apns_error = ?, last_apns_error_at = ?
		WHERE device_id = ?
	`, message, at.UTC(), deviceID)
	return err
}

// SetLiveActivityToken records the per-activity push token reported by iOS
// once a Live Activity is running. Preserves existing origin ('auto' vs 'manual')
// on token rotations or app relaunches unless explicitOrigin == "manual".
// A token reported with explicitOrigin "auto" never reopens an ended row: the
// server already ended that push-started activity, so a late upload is stale.
func (s *Store) SetLiveActivityToken(deviceID, eventKind, token, explicitOrigin string, sandbox *bool, now time.Time, maxDevices int) error {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin set live activity token: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	// Ensure parent push_devices row exists (enforcing maxDevices on new devices).
	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM push_devices WHERE device_id = ?`, deviceID).Scan(&exists); err != nil {
		return err
	}
	if exists == 0 {
		if maxDevices > 0 {
			var total int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM push_devices`).Scan(&total); err != nil {
				return err
			}
			if total >= maxDevices {
				return ErrDeviceCapReached
			}
		}
		sbx := false
		if sandbox != nil {
			sbx = *sandbox
		}
		if _, err := tx.Exec(`
			INSERT INTO push_devices (device_id, sandbox, updated_at)
			VALUES (?, ?, ?)
		`, deviceID, boolToInt(sbx), now.UTC()); err != nil {
			return fmt.Errorf("insert push device for activity token: %w", err)
		}
	} else if sandbox != nil {
		if _, err := tx.Exec(`UPDATE push_devices SET sandbox = ?, updated_at = ? WHERE device_id = ?`, boolToInt(*sandbox), now.UTC(), deviceID); err != nil {
			return err
		}
	}

	insertOrigin := "manual"
	if explicitOrigin == "auto" {
		insertOrigin = "auto"
	}

	// Preserve origin and condition_clear_since when an already-active activity
	// simply rotates its push token or re-registers on app relaunch.
	_, err = tx.Exec(`
		INSERT INTO live_activities (device_id, event_kind, activity_token, origin, state, started_at, last_pushed_at, condition_clear_since, ended_at)
		VALUES (?, ?, ?, ?, 'active', ?, ?, NULL, NULL)
		ON CONFLICT(device_id, event_kind) DO UPDATE SET
			activity_token = excluded.activity_token,
			token_rejected_at = CASE WHEN live_activities.activity_token = excluded.activity_token THEN live_activities.token_rejected_at END,
			origin = CASE
				WHEN ? = 'manual' THEN 'manual'
				WHEN live_activities.state != 'ended' THEN live_activities.origin
				ELSE excluded.origin
			END,
			state = 'active',
			started_at = CASE WHEN live_activities.state = 'ended' THEN excluded.started_at ELSE live_activities.started_at END,
			condition_clear_since = CASE WHEN live_activities.state IN ('active', 'starting') THEN live_activities.condition_clear_since ELSE NULL END,
			ended_at = NULL
		WHERE NOT (? = 'auto' AND live_activities.state = 'ended')
	`, deviceID, eventKind, token, insertOrigin, now.UTC(), now.UTC(), explicitOrigin, explicitOrigin)
	if err != nil {
		return fmt.Errorf("set live activity token: %w", err)
	}
	return tx.Commit()
}

// DismissManualActivity cannot clear an automatic replacement that has not reached the phone yet.
func (s *Store) DismissManualActivity(deviceID, kind string, now time.Time) error {
	return s.recordDismissal(deviceID, kind, "manual", now)
}

// MarkLiveActivityDismissed records a user dismissal so the server stops
// sending updates and honors the cooldown window. If eventKind is empty, marks
// all active/starting activities for that device ended.
func (s *Store) MarkLiveActivityDismissed(deviceID, eventKind string, now time.Time) error {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if eventKind == "" {
		_, err := s.db.Exec(`
			UPDATE live_activities
			SET state = 'ended', activity_token = '', ended_at = ?, condition_clear_since = NULL
			WHERE device_id = ? AND state != 'ended'
		`, now.UTC(), deviceID)
		return err
	}
	return s.recordDismissal(deviceID, eventKind, "auto", now)
}

func (s *Store) recordDismissal(deviceID, eventKind, origin string, now time.Time) error {
	_, err := s.db.Exec(`
		INSERT INTO live_activities (device_id, event_kind, activity_token, origin, state, started_at, ended_at)
		SELECT ?, ?, '', ?, 'ended', ?, ?
		WHERE EXISTS (SELECT 1 FROM push_devices WHERE device_id = ?)
		ON CONFLICT(device_id, event_kind) DO UPDATE SET
			state = 'ended',
			activity_token = '',
			ended_at = excluded.ended_at,
			condition_clear_since = NULL
		WHERE excluded.origin != 'manual' OR origin = 'manual' OR state = 'ended'
	`, deviceID, eventKind, origin, now.UTC(), now.UTC(), deviceID)
	return err
}

// ListLiveActivitiesForDevice returns all Live Activity records for one device.
func (s *Store) ListLiveActivitiesForDevice(deviceID string) ([]LiveActivityRecord, error) {
	rows, err := s.db.Query(`
		SELECT device_id, event_kind, activity_token, origin, state,
		       started_at, last_pushed_at, condition_clear_since, ended_at, token_rejected_at
		FROM live_activities
		WHERE device_id = ?
		ORDER BY event_kind
	`, deviceID)
	if err != nil {
		return nil, fmt.Errorf("list live activities: %w", err)
	}
	defer rows.Close()

	var out []LiveActivityRecord
	for rows.Next() {
		var r LiveActivityRecord
		var lastPushed, clearSince, endedAt sql.NullTime
		if err := rows.Scan(
			&r.DeviceID, &r.EventKind, &r.ActivityToken, &r.Origin, &r.State,
			&r.StartedAt, &lastPushed, &clearSince, &endedAt, &r.TokenRejectedAt,
		); err != nil {
			return nil, fmt.Errorf("scan live activity: %w", err)
		}
		if lastPushed.Valid {
			t := lastPushed.Time
			r.LastPushedAt = &t
		}
		if clearSince.Valid {
			t := clearSince.Time
			r.ConditionClearSince = &t
		}
		if endedAt.Valid {
			t := endedAt.Time
			r.EndedAt = &t
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
