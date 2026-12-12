package store

import (
	"database/sql"
	"time"
)

// HourlyCheck keeps both predictions tied to the same station reading.
type HourlyCheck struct {
	DisplayedTemperature
	Issued   time.Time
	Observed sql.NullFloat64
}

// HourlyChecks includes pending targets from recent issues for coverage counts.
func (s *Store) HourlyChecks(station string, start time.Time) ([]HourlyCheck, error) {
	rows, err := s.db.Query(`SELECT issued_at, target, ecmwf, displayed, blended, observed, uncapped
		FROM displayed_hourly_temperatures WHERE station_id = ? AND target >= ?
		ORDER BY target, issue_hour`, station, start.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var checks []HourlyCheck
	for rows.Next() {
		var c HourlyCheck
		if err := rows.Scan(&c.Issued, &c.Target, &c.ECMWF, &c.Displayed, &c.Blended, &c.Observed, &c.Uncapped); err != nil {
			return nil, err
		}
		checks = append(checks, c)
	}
	return checks, rows.Err()
}

// DisplayedTemperature pairs one served temperature with its raw baseline.
type DisplayedTemperature struct {
	Target           time.Time
	ECMWF, Displayed float64
	Blended          bool
	Uncapped         *float64 // nil for raw fallbacks and forecasts recorded before migration 35
}

// RecordHourly keeps the first forecast per issue hour and target, independent
// of request volume or whether a short widget request arrived first.
func (s *Store) RecordHourly(station string, issue time.Time, points []DisplayedTemperature) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare(`INSERT INTO displayed_hourly_temperatures
		(station_id, issue_hour, issued_at, target, ecmwf, displayed, blended, uncapped)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(station_id, target, issue_hour) DO NOTHING`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, p := range points {
		if _, err := stmt.Exec(station, issue.UTC().Truncate(time.Hour), issue.UTC(), p.Target.UTC(), p.ECMWF, p.Displayed, p.Blended, p.Uncapped); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// RecordHourlyActuals excludes issues inside the ±5 minute verification window:
// the reading used to adjust the forecast must never verify it too.
func (s *Store) RecordHourlyActuals(station string, actuals map[time.Time]float64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for target, temp := range actuals {
		_, err := tx.Exec(`UPDATE displayed_hourly_temperatures SET observed = ?
			WHERE station_id = ? AND target = ? AND issued_at < ?`, temp, station, target.UTC(), target.UTC().Add(-5*time.Minute))
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}
