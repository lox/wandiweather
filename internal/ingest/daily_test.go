package ingest

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
	_ "modernc.org/sqlite"
)

func setupDailyJobsTest(t *testing.T) (*DailyJobs, *store.Store, *time.Location) {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open database: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load location: %v", err)
	}
	s := store.New(db, loc)
	if err := s.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	return NewDailyJobs(s), s, loc
}

func TestVerifyRainTiming_SkipsIncompleteObservationPeriods(t *testing.T) {
	jobs, s, loc := setupDailyJobsTest(t)
	validDate := time.Date(2026, time.July, 10, 0, 0, 0, 0, loc)

	if err := s.InsertForecast(models.Forecast{
		Source:            "wu",
		FetchedAt:         validDate.Add(-24 * time.Hour),
		ValidDate:         validDate,
		DayOfForecast:     1,
		TempMax:           sql.NullFloat64{Float64: 12, Valid: true},
		PrecipChanceNight: sql.NullInt64{Int64: 80, Valid: true},
		PrecipAmountNight: sql.NullFloat64{Float64: 3, Valid: true},
	}); err != nil {
		t.Fatalf("insert forecast: %v", err)
	}
	for _, hour := range []int{19, 20, 7} {
		observedAt := time.Date(2026, time.July, 10, hour, 0, 0, 0, loc)
		if hour == 7 {
			observedAt = observedAt.AddDate(0, 0, 1)
		}
		if err := s.InsertObservation(models.Observation{
			StationID:   "PRIMARY",
			ObservedAt:  observedAt.UTC(),
			PrecipTotal: sql.NullFloat64{Float64: 1, Valid: true},
		}); err != nil {
			t.Fatalf("insert observation: %v", err)
		}
	}

	if err := jobs.VerifyRainTiming(validDate); err != nil {
		t.Fatalf("VerifyRainTiming: %v", err)
	}
	rows, err := s.GetForecastComponentVerifications(validDate)
	if err != nil {
		t.Fatalf("GetForecastComponentVerifications: %v", err)
	}
	if len(rows) != 0 {
		t.Fatalf("created %d verification rows for incomplete observations, want 0", len(rows))
	}

	period, err := s.GetObservedPeriod("PRIMARY", validDate, "night")
	if err != nil {
		t.Fatalf("GetObservedPeriod: %v", err)
	}
	if period == nil || period.CoverageMinutes >= 684 {
		t.Fatalf("night coverage = %+v, want persisted but incomplete", period)
	}
}

func TestVerifyRainTiming_DoesNotRequireTemperatureForecast(t *testing.T) {
	jobs, s, loc := setupDailyJobsTest(t)
	validDate := time.Date(2026, time.July, 10, 0, 0, 0, 0, loc)

	if err := s.InsertForecast(models.Forecast{
		Source:          "wu",
		FetchedAt:       validDate.Add(-24 * time.Hour),
		ValidDate:       validDate,
		DayOfForecast:   1,
		PrecipChanceDay: sql.NullInt64{Int64: 80, Valid: true},
		PrecipAmountDay: sql.NullFloat64{Float64: 1, Valid: true},
	}); err != nil {
		t.Fatalf("insert forecast: %v", err)
	}

	periodStart := time.Date(2026, time.July, 10, 7, 0, 0, 0, loc)
	for i := 0; i <= 72; i++ {
		if err := s.InsertObservation(models.Observation{
			StationID:   "PRIMARY",
			ObservedAt:  periodStart.Add(time.Duration(i) * 10 * time.Minute).UTC(),
			PrecipTotal: sql.NullFloat64{Float64: float64(i) / 72, Valid: true},
		}); err != nil {
			t.Fatalf("insert observation %d: %v", i, err)
		}
	}

	if err := jobs.VerifyPendingRain(validDate.AddDate(0, 0, 2)); err != nil {
		t.Fatalf("VerifyPendingRain: %v", err)
	}
	rows, err := s.GetForecastComponentVerifications(validDate)
	if err != nil {
		t.Fatalf("GetForecastComponentVerifications: %v", err)
	}
	if len(rows) != 1 || rows[0].Period != "day" || rows[0].HitClass != "hit" {
		t.Fatalf("verification rows = %+v, want one daytime hit", rows)
	}
}

func TestVerifyRainTiming_SkipsPeriodWithUnsafeGaugeReset(t *testing.T) {
	jobs, s, loc := setupDailyJobsTest(t)
	validDate := time.Date(2026, time.July, 10, 0, 0, 0, 0, loc)

	if err := s.InsertForecast(models.Forecast{
		Source:            "wu",
		FetchedAt:         validDate.Add(-24 * time.Hour),
		ValidDate:         validDate,
		DayOfForecast:     1,
		PrecipChanceNight: sql.NullInt64{Int64: 80, Valid: true},
	}); err != nil {
		t.Fatalf("insert forecast: %v", err)
	}

	periodStart := time.Date(2026, time.July, 10, 19, 0, 0, 0, loc)
	for i := 0; i <= 72; i++ {
		if i == 30 {
			continue
		}
		total := 2 + float64(i)/100
		if i > 30 {
			total = float64(i-30) / 100
		}
		if err := s.InsertObservation(models.Observation{
			StationID:   "PRIMARY",
			ObservedAt:  periodStart.Add(time.Duration(i) * 10 * time.Minute).UTC(),
			PrecipTotal: sql.NullFloat64{Float64: total, Valid: true},
		}); err != nil {
			t.Fatalf("insert observation %d: %v", i, err)
		}
	}

	if err := jobs.VerifyRainTiming(validDate); err != nil {
		t.Fatalf("VerifyRainTiming: %v", err)
	}
	rows, err := s.GetForecastComponentVerifications(validDate)
	if err != nil {
		t.Fatalf("GetForecastComponentVerifications: %v", err)
	}
	if len(rows) != 0 {
		t.Fatalf("created %d verification rows across an unsafe reset, want 0", len(rows))
	}
}

func TestComputeDailySummariesInversionUnknownWithoutUpperStation(t *testing.T) {
	cases := []struct {
		name         string
		upperOffset  *float64 // upper station temp relative to valley; nil means no upper readings
		wantValid    bool
		wantDetected bool
	}{
		{name: "no upper readings", upperOffset: nil, wantValid: false},
		{name: "upper warmer overnight", upperOffset: ptr(3.0), wantValid: true, wantDetected: true},
		{name: "upper colder overnight", upperOffset: ptr(-2.0), wantValid: true, wantDetected: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			jobs, s, loc := setupDailyJobsTest(t)
			for _, st := range []models.Station{
				{StationID: "PRIMARY", ElevationTier: "valley_floor", IsPrimary: true, Active: true},
				{StationID: "UPPER", ElevationTier: "upper", Active: true},
			} {
				if err := s.UpsertStation(st); err != nil {
					t.Fatalf("upsert station: %v", err)
				}
			}
			day := time.Date(2026, time.July, 10, 0, 0, 0, 0, loc)
			for at := day.Add(-3 * time.Hour); at.Before(day.Add(24 * time.Hour)); at = at.Add(time.Hour) {
				valleyTemp := 5.0
				if at.Hour() >= 9 && at.Hour() < 18 {
					valleyTemp = 12
				}
				obs := []models.Observation{{StationID: "PRIMARY", ObservedAt: at.UTC(), Temp: sql.NullFloat64{Float64: valleyTemp, Valid: true}}}
				if tc.upperOffset != nil {
					obs = append(obs, models.Observation{StationID: "UPPER", ObservedAt: at.UTC(), Temp: sql.NullFloat64{Float64: valleyTemp + *tc.upperOffset, Valid: true}})
				}
				for _, o := range obs {
					if err := s.InsertObservation(o); err != nil {
						t.Fatalf("insert observation: %v", err)
					}
				}
			}

			if err := jobs.ComputeDailySummaries(day); err != nil {
				t.Fatalf("ComputeDailySummaries: %v", err)
			}
			summaries, err := s.GetRecentDailySummaries("PRIMARY", 1)
			if err != nil || len(summaries) != 1 {
				t.Fatalf("GetRecentDailySummaries = %v, %v", summaries, err)
			}
			got := summaries[0]
			if got.InversionDetected.Valid != tc.wantValid || got.InversionDetected.Bool != tc.wantDetected {
				t.Errorf("inversion_detected = %+v, want valid=%v detected=%v", got.InversionDetected, tc.wantValid, tc.wantDetected)
			}
			if got.RegimeInversion.Valid != tc.wantValid || got.RegimeInversion.Bool != tc.wantDetected {
				t.Errorf("regime_inversion = %+v, want valid=%v inversion=%v", got.RegimeInversion, tc.wantValid, tc.wantDetected)
			}
		})
	}
}

func TestComputeDailySummaries_HeatwaveIgnoresFutureDays(t *testing.T) {
	jobs, s, loc := setupDailyJobsTest(t)

	// Seed two later hot days (>=32°C) so GetRecentDailySummaries would return them
	// when backfilling an earlier cool day.
	for _, dayNum := range []int{20, 21} {
		d := time.Date(2026, time.January, dayNum, 0, 0, 0, 0, time.UTC)
		if err := s.UpsertDailySummary(models.DailySummary{
			Date:      d,
			StationID: "PRIMARY",
			TempMax:   sql.NullFloat64{Float64: 35, Valid: true},
			TempMin:   sql.NullFloat64{Float64: 18, Valid: true},
		}); err != nil {
			t.Fatalf("upsert hot day %d: %v", dayNum, err)
		}
	}

	coolDay := time.Date(2026, time.January, 10, 0, 0, 0, 0, loc)
	for _, hr := range []int{6, 12, 15} {
		temp := 12.0
		if hr >= 12 {
			temp = 24.0
		}
		if err := s.InsertObservation(models.Observation{
			StationID:  "PRIMARY",
			ObservedAt: time.Date(2026, time.January, 10, hr, 0, 0, 0, loc).UTC(),
			Temp:       sql.NullFloat64{Float64: temp, Valid: true},
		}); err != nil {
			t.Fatalf("insert cool observation: %v", err)
		}
	}

	if err := jobs.ComputeDailySummaries(coolDay); err != nil {
		t.Fatalf("ComputeDailySummaries: %v", err)
	}

	prev, err := s.GetPreviousDailySummaries("PRIMARY", time.Date(2026, time.January, 11, 0, 0, 0, 0, time.UTC), 1)
	if err != nil || len(prev) != 1 {
		t.Fatalf("GetPreviousDailySummaries = %+v, %v", prev, err)
	}
	if prev[0].RegimeHeatwave.Valid && prev[0].RegimeHeatwave.Bool {
		t.Errorf("cool 24°C day falsely marked regime_heatwave=true due to later hot days in DB")
	}
}

func ptr(v float64) *float64 { return &v }
