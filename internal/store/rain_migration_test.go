package store

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestMigration37RequeuesOnlyWURain(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	s := New(db, loc)
	if err := s.ensureMigrationsTable(); err != nil {
		t.Fatal(err)
	}
	for _, m := range migrations {
		if m.Version >= 37 {
			break
		}
		applyMigrationForTest(t, s, m, m.Description)
	}
	date := time.Date(2026, 10, 3, 0, 0, 0, 0, time.UTC)
	for _, source := range []string{models.SourceWU, models.SourceBOMDaily} {
		if err := s.InsertForecast(models.Forecast{Source: source, FetchedAt: date.Add(-24 * time.Hour), ValidDate: date, DayOfForecast: 1, PrecipAmount: sql.NullFloat64{Float64: 4, Valid: true}, PrecipChanceNight: sql.NullInt64{Int64: 80, Valid: true}}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`UPDATE forecast_periods SET period_start=?,period_end=? WHERE source='wu';
		INSERT INTO forecast_verification(forecast_id,valid_date,forecast_precip,actual_precip,bias_precip,bias_temp_max)
		SELECT id,valid_date,4,2,2,-3 FROM forecasts`, date.Add(8*time.Hour), date.Add(19*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	var start, end time.Time
	if err := db.QueryRow(`SELECT period_start,period_end FROM forecast_periods WHERE source='wu'`).Scan(&start, &end); err != nil {
		t.Fatal(err)
	}
	if !start.Equal(date.Add(9*time.Hour)) || !end.Equal(date.Add(20*time.Hour)) {
		t.Fatalf("wrong spring night %v to %v", start, end)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM forecast_verification v JOIN forecasts f ON v.forecast_id=f.id
		WHERE bias_temp_max=-3 AND forecast_precip=4 AND ((source='wu' AND actual_precip IS NULL AND bias_precip IS NULL)
		OR (source='bom_daily_api' AND actual_precip=2 AND bias_precip=2))`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("preserved scores: %d %v", count, err)
	}
}
