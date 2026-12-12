package store

import (
	"database/sql"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

// TemperatureReading distinguishes measurement time from availability for replay.
type TemperatureReading struct {
	ObservedAt, CreatedAt time.Time
	Temp                  float64
}

// TemperatureReadings loads clean instant readings without a month of raw payloads.
func (s *Store) TemperatureReadings(station string, start, end time.Time) ([]TemperatureReading, error) {
	rows, err := s.db.Query(`
		SELECT observed_at, created_at, temp FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ?
		  AND temp IS NOT NULL AND created_at IS NOT NULL
		  AND obs_type = 'instant' AND qc_status IN (0, 1)
		  AND (quality_flags IS NULL OR quality_flags IN ('', '[]'))
		ORDER BY observed_at`, station, start.UTC(), end.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var readings []TemperatureReading
	for rows.Next() {
		var r TemperatureReading
		if err := rows.Scan(&r.ObservedAt, &r.CreatedAt, &r.Temp); err != nil {
			return nil, err
		}
		readings = append(readings, r)
	}
	return readings, rows.Err()
}

// TemperatureRun holds one fetch, keyed by forecast hour in UTC.
type TemperatureRun struct {
	Fetched time.Time
	Temps   map[time.Time]float64
}

// TemperatureRuns keeps even empty fetches so a missing temperature cannot
// silently cause replay to fall back to an older run.
func (s *Store) TemperatureRuns(source string, start, end time.Time) ([]TemperatureRun, error) {
	rows, err := s.db.Query(`
		SELECT p.fetched_at, p.period_start, c.value
		FROM forecast_periods p LEFT JOIN forecast_components c
		  ON c.forecast_period_id = p.id AND c.metric = ? AND p.period_start < ?
		WHERE p.source = ? AND p.period = 'hourly' AND p.location_id = ?
		  AND p.fetched_at >= ? AND p.fetched_at < ?
		ORDER BY p.fetched_at`, models.ForecastMetricTemperature, end.UTC(), source, models.LocationWandiligong, start.UTC(), end.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var runs []TemperatureRun
	for rows.Next() {
		var fetched, target time.Time
		var temp sql.NullFloat64
		if err := rows.Scan(&fetched, &target, &temp); err != nil {
			return nil, err
		}
		if len(runs) == 0 || !runs[len(runs)-1].Fetched.Equal(fetched) {
			runs = append(runs, TemperatureRun{Fetched: fetched, Temps: make(map[time.Time]float64)})
		}
		if temp.Valid {
			runs[len(runs)-1].Temps[target.UTC()] = temp.Float64
		}
	}
	return runs, rows.Err()
}
