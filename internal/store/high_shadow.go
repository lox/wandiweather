package store

import (
	"math"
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
			VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, station, day, highVersion, issue.UTC(), displayed, source, raw)
		return err
	}
	start := time.Date(issue.Year(), issue.Month(), issue.Day(), daytimeStart, 0, 0, 0, issue.Location())
	obs, err := s.TemperatureReadings(station, start, issue.Add(time.Nanosecond))
	if err != nil {
		return err
	}
	floor := math.Inf(-1)
	for _, o := range obs {
		if !o.CreatedAt.After(issue) {
			floor = max(floor, o.Temp)
		}
	}
	if math.IsInf(floor, -1) {
		return nil
	}
	_, err = s.db.Exec(`UPDATE high_shadow SET afternoon_at=?, afternoon=?, afternoon_source=?, afternoon_raw=?,
		daytime_floor=?, held=max(morning, ?)
		WHERE station_id=? AND local_date=? AND version=? AND afternoon_at IS NULL`,
		issue.UTC(), displayed, source, raw, floor, math.Round(floor), station, day, highVersion)
	return err
}

// RecordHighActual scores only predictions already paired at issue time.
func (s *Store) RecordHighActual(station string, day time.Time, actual float64) error {
	_, err := s.db.Exec(`UPDATE high_shadow SET observed=? WHERE station_id=? AND local_date=?
		AND held IS NOT NULL AND observed IS NULL`, actual, station, day.Format(time.DateOnly))
	return err
}
