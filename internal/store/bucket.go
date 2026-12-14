package store

import (
	"database/sql"
	"time"
)

// RainCounterDay keeps the existing source through the end of a legacy day.
// A gap with no reading must not erase the last known total.
func (s *Store) RainCounterDay(station string, at time.Time) (legacy bool, total float64, err error) {
	t := at.In(s.loc)
	start := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, s.loc)
	err = s.db.QueryRow(`SELECT COALESCE(MAX(rain_source IS NULL),0), COALESCE(MAX(precip_total),0)
		FROM observations WHERE station_id=? AND observed_at>=? AND observed_at<=?
		AND (obs_type='instant' OR precip_total IS NOT NULL)`,
		station, start.UTC(), at.UTC()).Scan(&legacy, &total)
	return legacy, total, err
}

// LatestConsoleReport returns the last archived Home Assistant upload, if any.
func (s *Store) LatestConsoleReport(station string) ([]byte, error) {
	var id int64
	err := s.db.QueryRow(`SELECT id FROM raw_payloads WHERE source='ecowitt' AND endpoint='ha/observations'
		AND station_id=? ORDER BY fetched_at DESC, id DESC LIMIT 1`, station).Scan(&id)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return s.GetRawPayload(id)
}
