package store

import (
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

// ConsoleReports returns uploads by receipt time. The observed time is inside the payload.
func (s *Store) ConsoleReports(station string, from, to time.Time) ([][]byte, error) {
	rows, err := s.db.Query(`SELECT payload_compressed FROM raw_payloads WHERE source='ecowitt' AND endpoint='ha/observations'
		AND station_id=? AND fetched_at BETWEEN ? AND ? ORDER BY fetched_at DESC, id DESC`, station, from.UTC(), to.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var reports [][]byte
	for rows.Next() {
		var compressed []byte
		if err := rows.Scan(&compressed); err != nil {
			return nil, err
		}
		body, err := decompressPayload(compressed)
		if err != nil {
			return nil, err
		}
		reports = append(reports, body)
	}
	return reports, rows.Err()
}
