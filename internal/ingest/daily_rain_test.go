package ingest

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestRegradeWURain(t *testing.T) {
	for _, tc := range []struct {
		name       string
		month      time.Month
		day, hours int
		gap        bool
	}{
		{"autumn", time.April, 4, 25, false},
		{"spring", time.October, 3, 23, false},
		{"outage", time.December, 13, 24, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			jobs, s, loc := setupDailyJobsTest(t)
			date := time.Date(2026, tc.month, tc.day, 0, 0, 0, 0, loc)
			start := date.Add(7 * time.Hour)
			end := start.Add(time.Duration(tc.hours) * time.Hour)
			if err := s.InsertForecast(models.Forecast{
				Source: models.SourceWU, FetchedAt: date.Add(-time.Hour).UTC(), ValidDate: date, DayOfForecast: 1,
				TempMax:           sql.NullFloat64{Float64: 20, Valid: true},
				PrecipChanceNight: sql.NullInt64{Int64: 80, Valid: true},
				PrecipAmount:      sql.NullFloat64{Float64: 4, Valid: true},
			}); err != nil {
				t.Fatal(err)
			}
			// Two mm before 7 am belong to yesterday. One mm in the evening
			// and four after midnight (including 06:55) belong to this forecast.
			for at := start.Add(-time.Hour); !at.After(end.Add(5 * time.Minute)); at = at.Add(5 * time.Minute) {
				if tc.gap && at.Hour() >= 8 && at.Hour() < 11 {
					continue
				}
				total := 2.0
				switch {
				case at.After(end):
					total = 10
				case !at.Before(end.Add(-5 * time.Minute)):
					total = 4
				case at.Day() != date.Day() || at.Hour() >= 20:
					total = 3
				}
				if err := s.InsertObservation(models.Observation{
					StationID: "PRIMARY", ObservedAt: at, Temp: sql.NullFloat64{Float64: 18, Valid: true},
					PrecipTotal: sql.NullFloat64{Float64: total, Valid: true},
				}); err != nil {
					t.Fatal(err)
				}
			}
			if err := jobs.VerifyForecasts(date); err != nil {
				t.Fatal(err)
			}
			if stats, err := s.GetRainVerificationStats(10000); err != nil || len(stats) != 0 {
				t.Fatalf("premature calendar score: %v %v", stats, err)
			}
			if err := jobs.VerifyPendingRain(end.Add(-time.Minute)); err != nil {
				t.Fatal(err)
			}
			if p, err := s.GetObservedPeriod("PRIMARY", date, "night"); err != nil || p != nil {
				t.Fatalf("graded unfinished night: %v %v", p, err)
			}
			if err := jobs.VerifyPendingRain(end.Add(10 * time.Minute)); err != nil {
				t.Fatal(err)
			}
			if dates, err := s.PendingRainDates(end.Add(time.Hour)); err != nil || len(dates) != 0 {
				t.Fatalf("still pending: %v %v", dates, err)
			}
			stats, err := s.GetRainVerificationStats(10000)
			if err != nil {
				t.Fatal(err)
			}
			if len(stats) != 1 {
				t.Fatalf("stats: %+v", stats)
			}
			r := stats[0]
			if tc.gap {
				if r.Days != 0 || r.Skipped != 1 {
					t.Fatalf("scored outage: %+v", r)
				}
			} else if r.Days != 1 || r.Hits != 1 || r.MAEPrecip != 1 {
				t.Fatalf("want one hit, 1 mm error: %+v", r)
			}
			p, err := s.GetObservedPeriod("PRIMARY", date, "night")
			if err != nil || p == nil || !p.PeriodEnd.Equal(end) || p.PrecipTotal.Float64 != 5 {
				t.Fatalf("night: %+v %v", p, err)
			}
		})
	}
}
