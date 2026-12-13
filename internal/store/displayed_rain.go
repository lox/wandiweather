package store

import (
	"math"
	"time"
)

type DisplayedRain struct {
	Start, Fetched time.Time
	Chance         int
	Amount         float64
}

func (s *Store) RecordRain(station string, issue time.Time, r DisplayedRain) error {
	_, err := s.db.Exec(`INSERT INTO displayed_rain(station_id,window_start,fetched_at,issued_at,chance,amount)
        VALUES(?,?,?,?,?,?) ON CONFLICT(station_id,window_start,fetched_at) DO NOTHING`,
		station, r.Start.UTC(), r.Fetched.UTC(), issue.UTC(), r.Chance, r.Amount)
	return err
}

type RainCheck struct {
	DisplayedRain
	Revised  bool
	Observed *float64
}

// RainChecks scores the first response for each finished window. Later runs
// show how often the forecast changed, without adding extra votes.
func (s *Store) RainChecks(station string, since, now time.Time) ([]RainCheck, error) {
	rows, err := s.db.Query(`SELECT window_start, fetched_at, chance, amount FROM displayed_rain
        WHERE station_id=? AND window_start>=? AND window_start<=?
        ORDER BY window_start, issued_at, fetched_at`, station, since.UTC(), now.UTC().Add(-3*time.Hour))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var checks []RainCheck
	for rows.Next() {
		var c RainCheck
		if err := rows.Scan(&c.Start, &c.Fetched, &c.Chance, &c.Amount); err != nil {
			return nil, err
		}
		if n := len(checks); n > 0 && checks[n-1].Start.Equal(c.Start) {
			first := &checks[n-1]
			if first.Chance != c.Chance || first.Amount != c.Amount {
				first.Revised = true
			}
			continue
		}
		checks = append(checks, c)
	}
	if err := rows.Err(); err != nil || len(checks) == 0 {
		return nil, err
	}

	// Use the same last reading at or before a shared boundary on both
	// sides. Never borrow a tip from the following window.
	const tolerance = 10 * time.Minute
	readings, err := s.db.Query(`SELECT observed_at, precip_total FROM observations
        WHERE station_id=? AND observed_at BETWEEN ? AND ? AND obs_type='instant'
        AND precip_total >= 0 AND qc_status IN (0,1) ORDER BY observed_at`, station, checks[0].Start.Add(-tolerance), checks[len(checks)-1].Start.Add(3*time.Hour))
	if err != nil {
		return nil, err
	}
	defer readings.Close()
	type reading struct {
		at    time.Time
		total float64
	}
	var gauge []reading
	for readings.Next() {
		var r reading
		if err := readings.Scan(&r.at, &r.total); err != nil {
			return nil, err
		}
		gauge = append(gauge, r)
	}
	if err := readings.Err(); err != nil {
		return nil, err
	}
windows:
	for i := range checks {
		c := &checks[i]
		end := c.Start.Add(3 * time.Hour)
		for len(gauge) > 1 && !gauge[1].at.After(c.Start) {
			gauge = gauge[1:]
		}
		if len(gauge) == 0 || gauge[0].at.After(c.Start) || c.Start.Sub(gauge[0].at) > tolerance {
			continue
		}
		prev := gauge[0]
		mm := 0.0
		for _, r := range gauge[1:] {
			if r.at.After(end) {
				break
			}
			if r.at.Sub(prev.at) > tolerance {
				continue windows
			}
			if r.at.In(s.loc).Day() != prev.at.In(s.loc).Day() {
				mm += r.total
			} else if r.total < prev.total {
				continue windows
			} else {
				mm += r.total - prev.total
			}
			prev = r
		}
		if end.Sub(prev.at) <= tolerance {
			mm = math.Round(mm*1000) / 1000
			c.Observed = &mm
		}
	}
	return checks, nil
}
