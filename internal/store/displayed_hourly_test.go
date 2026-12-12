package store

import (
	"testing"
	"time"
)

func TestDisplayedHourlyKeepsFirstForecast(t *testing.T) {
	s := setupTestStore(t)
	issue := time.Date(2026, 12, 7, 23, 30, 0, 0, s.loc)
	target := issue.Add(30 * time.Minute)
	p := DisplayedTemperature{Target: target, ECMWF: 10, Displayed: 13, Blended: true}
	for i := range 2 {
		if err := s.RecordHourly("primary", issue.Add(time.Duration(i)*time.Minute), []DisplayedTemperature{p}); err != nil {
			t.Fatal(err)
		}
		p.Displayed = 20
	}
	for station, temp := range map[string]float64{"primary": 14, "reference": 30} {
		if err := s.RecordHourlyActuals(station, map[time.Time]float64{target: temp}); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	var raw, displayed, observed float64
	var issued time.Time
	err := s.db.QueryRow(`SELECT count(*), issued_at, ecmwf, displayed, observed FROM displayed_hourly_temperatures WHERE blended`).Scan(&count, &issued, &raw, &displayed, &observed)
	if err != nil {
		t.Fatal(err)
	}
	if count != 1 || !issued.Equal(issue) || raw != 10 || displayed != 13 || observed != 14 {
		t.Fatalf("got %d %v %v %v %v", count, issued, raw, displayed, observed)
	}
}
