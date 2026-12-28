package store

import (
	"database/sql"
	"log"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/emergency"
)

// UpsertAlert inserts or updates an emergency alert.
// Keep the poller's zone so older releases can still read sightings on rollback.
func (s *Store) UpsertAlert(alert emergency.Alert, now time.Time) error {
	_, err := s.db.Exec(`
		INSERT INTO emergency_alerts (
			id, category, subcategory, name, status, location, distance_km,
			severity, lat, lon, headline, body, url,
			first_seen_at, last_seen_at, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			status = excluded.status,
			name = excluded.name,
			severity = excluded.severity,
			headline = excluded.headline,
			body = excluded.body,
			last_seen_at = excluded.last_seen_at,
			created_at = COALESCE(excluded.created_at, emergency_alerts.created_at),
			updated_at = excluded.updated_at
	`,
		alert.ID, alert.Category, alert.SubCategory, alert.Name, alert.Status,
		alert.Location, alert.Distance, alert.Severity, alert.Lat, alert.Lon,
		alert.Headline, alert.Body, alert.URL,
		now, now, sql.NullTime{Time: alert.Created, Valid: !alert.Created.IsZero()}, alert.Updated,
	)
	return err
}

// GetActiveAlerts returns alerts that were seen within the given duration.
func (s *Store) GetActiveAlerts(maxAge time.Duration) ([]emergency.Alert, error) {
	cutoff := time.Now().UTC().Add(-maxAge)

	// SQLite compares wall-clock text. Allow for local offsets in the
	// index scan, then compare the actual instants before selecting bulletins.
	rows, err := s.db.Query(`
		SELECT id, category, subcategory, name, status, location, distance_km,
		       severity, lat, lon, headline, body, url, created_at, updated_at, last_seen_at
		FROM emergency_alerts
		WHERE last_seen_at > ?
	`, cutoff.Add(-14*time.Hour))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var alerts []emergency.Alert
	for rows.Next() {
		var a emergency.Alert
		var createdAt, updatedAt, seen any
		if err := rows.Scan(
			&a.ID, &a.Category, &a.SubCategory, &a.Name, &a.Status,
			&a.Location, &a.Distance, &a.Severity, &a.Lat, &a.Lon,
			&a.Headline, &a.Body, &a.URL, &createdAt, &updatedAt, &seen,
		); err != nil {
			return nil, err
		}
		if !alertTime(seen).After(cutoff) {
			continue
		}
		a.Created = alertTime(createdAt)
		a.Updated = alertTime(updatedAt)
		alerts = append(alerts, a)
	}

	return emergency.CurrentAlerts(alerts), rows.Err()
}

func alertTime(value any) time.Time {
	switch v := value.(type) {
	case time.Time:
		return v
	case nil:
		return time.Time{}
	case string:
		// SQLite returns text for numeric zone names such as "+0845 +0845".
		// Keep the offset and ignore the zone name and monotonic suffix.
		parts := strings.SplitN(v, " ", 4)
		if len(parts) >= 3 {
			if t, err := time.Parse(time.DateTime+" -0700", strings.Join(parts[:3], " ")); err == nil {
				return t
			}
		}
	}
	log.Printf("invalid alert timestamp: %v", value)
	return time.Time{}
}
