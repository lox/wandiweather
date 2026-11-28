package store

import (
	"database/sql"
	"fmt"
	"time"
)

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
	EndedAt             *time.Time
}

// UpsertPushDevice inserts or updates a device's watch preferences and
// push-to-start token. An empty PushToStartToken preserves any existing token
// so preference-only updates do not wipe it.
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

// ClearPushToStartToken clears an invalidated push-to-start token for a device.
func (s *Store) ClearPushToStartToken(deviceID string) error {
	_, err := s.db.Exec(`UPDATE push_devices SET push_to_start_token = '', updated_at = ? WHERE device_id = ?`, time.Now().UTC(), deviceID)
	return err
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
		ORDER BY device_id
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

// UpsertLiveActivity writes or updates a Live Activity tracking record.
func (s *Store) UpsertLiveActivity(a LiveActivityRecord) error {
	if a.Origin == "" {
		a.Origin = "auto"
	}
	var lastPushed, clearSince, endedAt any
	if a.LastPushedAt != nil {
		lastPushed = a.LastPushedAt.UTC()
	}
	if a.ConditionClearSince != nil {
		clearSince = a.ConditionClearSince.UTC()
	}
	if a.EndedAt != nil {
		endedAt = a.EndedAt.UTC()
	}
	_, err := s.db.Exec(`
		INSERT INTO live_activities (
			device_id, event_kind, activity_token, origin, state,
			started_at, last_pushed_at, condition_clear_since, ended_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(device_id, event_kind) DO UPDATE SET
			activity_token = excluded.activity_token,
			origin = excluded.origin,
			state = excluded.state,
			started_at = excluded.started_at,
			last_pushed_at = excluded.last_pushed_at,
			condition_clear_since = excluded.condition_clear_since,
			ended_at = excluded.ended_at
	`,
		a.DeviceID, a.EventKind, a.ActivityToken, a.Origin, a.State,
		a.StartedAt.UTC(), lastPushed, clearSince, endedAt,
	)
	if err != nil {
		return fmt.Errorf("upsert live activity: %w", err)
	}
	return nil
}

// SetLiveActivityToken records the per-activity push token reported by iOS
// once a Live Activity is running (either server-started or manually pinned).
// Creates a default push_devices row if the device has not registered yet.
func (s *Store) SetLiveActivityToken(deviceID, eventKind, token string, sandbox bool, now time.Time) error {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	// Ensure parent push_devices row exists to satisfy foreign key.
	if _, err := s.db.Exec(`
		INSERT INTO push_devices (device_id, sandbox, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(device_id) DO NOTHING
	`, deviceID, boolToInt(sandbox), now.UTC()); err != nil {
		return fmt.Errorf("ensure push device for activity token: %w", err)
	}

	_, err := s.db.Exec(`
		INSERT INTO live_activities (device_id, event_kind, activity_token, origin, state, started_at, last_pushed_at, condition_clear_since, ended_at)
		VALUES (?, ?, ?, 'manual', 'active', ?, ?, NULL, NULL)
		ON CONFLICT(device_id, event_kind) DO UPDATE SET
			activity_token = excluded.activity_token,
			origin = CASE WHEN live_activities.state = 'starting' THEN live_activities.origin ELSE 'manual' END,
			state = 'active',
			started_at = CASE WHEN live_activities.state = 'ended' THEN excluded.started_at ELSE live_activities.started_at END,
			condition_clear_since = NULL,
			ended_at = NULL
	`, deviceID, eventKind, token, now.UTC(), now.UTC())
	if err != nil {
		return fmt.Errorf("set live activity token: %w", err)
	}
	return nil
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
	// Ensure parent exists only if already registered; if not registered, nothing to dismiss.
	_, err := s.db.Exec(`
		INSERT INTO live_activities (device_id, event_kind, activity_token, state, started_at, ended_at)
		SELECT ?, ?, '', 'ended', ?, ?
		WHERE EXISTS (SELECT 1 FROM push_devices WHERE device_id = ?)
		ON CONFLICT(device_id, event_kind) DO UPDATE SET
			state = 'ended',
			activity_token = '',
			ended_at = excluded.ended_at,
			condition_clear_since = NULL
	`, deviceID, eventKind, now.UTC(), now.UTC(), deviceID)
	return err
}

// ListLiveActivitiesForDevice returns all Live Activity records for one device.
func (s *Store) ListLiveActivitiesForDevice(deviceID string) ([]LiveActivityRecord, error) {
	rows, err := s.db.Query(`
		SELECT device_id, event_kind, activity_token, origin, state,
		       started_at, last_pushed_at, condition_clear_since, ended_at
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
			&r.StartedAt, &lastPushed, &clearSince, &endedAt,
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
