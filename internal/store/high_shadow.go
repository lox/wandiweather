package store

import (
	"database/sql"
	"time"
)

// Bump when either production's high rule or the shadow rule changes.
const highVersion = "today-v1/hold-v1"

// RecordHighShadow freezes the first display in each local issue window.
// An afternoon without a morning cannot create a pair.
func (s *Store) RecordHighShadow(station string, issue time.Time, source string, raw, displayed float64, daytimeStart int) error {
	issue = issue.In(s.loc)
	if issue.Minute() >= 15 || (issue.Hour() != 7 && issue.Hour() != 14) {
		return nil
	}
	day := issue.Format(time.DateOnly)
	if issue.Hour() == 7 {
		_, err := s.db.Exec(`INSERT INTO high_shadow
			(station_id, local_date, version, morning_at, morning, morning_source, morning_raw)
			VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
			morning_at=excluded.morning_at, morning=excluded.morning,
			morning_source=excluded.morning_source, morning_raw=excluded.morning_raw
			WHERE excluded.morning_at < morning_at AND observed IS NULL`, station, day, highVersion, issue.UTC(), displayed, source, raw)
		return err
	}
	start := time.Date(issue.Year(), issue.Month(), issue.Day(), daytimeStart, 0, 0, 0, issue.Location())
	obs, err := s.TemperatureReadings(station, start, issue.Add(time.Nanosecond))
	if err != nil {
		return err
	}
	// CURRENT_TIMESTAMP has second precision. An arrival in the issue
	// second might have happened while the response was being written.
	cutoff := issue.Truncate(time.Second)
	var floor sql.NullFloat64
	for _, o := range obs {
		if o.CreatedAt.Before(cutoff) && (!floor.Valid || o.Temp > floor.Float64) {
			floor = sql.NullFloat64{Float64: o.Temp, Valid: true}
		}
	}
	_, err = s.db.Exec(`UPDATE high_shadow SET afternoon_at=?, afternoon=?, afternoon_source=?, afternoon_raw=?, daytime_floor=?
		WHERE station_id=? AND local_date=? AND version=? AND observed IS NULL
		AND (afternoon_at IS NULL OR afternoon_at > ?)`,
		issue.UTC(), displayed, source, raw, floor, station, day, highVersion, issue.UTC())
	return err
}

// RecordHighActual scores only predictions already paired at issue time.
func (s *Store) RecordHighActual(station string, day time.Time, actual float64) error {
	_, err := s.db.Exec(`UPDATE high_shadow SET observed=? WHERE station_id=? AND local_date=?
		AND held IS NOT NULL AND observed IS NULL`, actual, station, day.Format(time.DateOnly))
	return err
}
