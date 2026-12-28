package store

import (
	"database/sql"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/models"
)

func setupTestStore(t *testing.T) *Store {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load timezone: %v", err)
	}
	store := New(db, loc)
	if err := store.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return store
}

func TestActiveAlertsUseElapsedTimeAcrossZones(t *testing.T) {
	s := setupTestStore(t)
	now := time.Now()
	eucla, err := time.LoadLocation("Australia/Eucla") // Numeric zone name: +0845 +0845.
	if err != nil {
		t.Fatal(err)
	}
	// A UTC poller parsing VicEmergency's +11:00 timestamps gets an unnamed zone.
	issued := now.Add(-time.Hour).In(time.FixedZone("", 11*3600))
	updated := issued.Add(15 * time.Minute)
	for id, seen := range map[string]time.Time{
		"fresh":         now.Add(-29 * time.Minute).In(time.FixedZone("PST", -8*3600)),
		"expired":       now.Add(-31 * time.Minute).In(s.loc),
		"eucla-fresh":   now.Add(-29 * time.Minute).In(eucla),
		"eucla-expired": now.Add(-31 * time.Minute).In(eucla),
	} {
		a := emergency.Alert{ID: id, Severity: emergency.SeverityWarning}
		if id == "fresh" || id == "expired" {
			a.Created, a.Updated = issued, updated
		}
		if err := s.UpsertAlert(a, seen); err != nil {
			t.Fatal(err)
		}
	}
	alerts, err := s.GetActiveAlerts(30 * time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, a := range alerts {
		got[a.ID] = true
		if a.ID == "fresh" && (!a.Created.Equal(issued) || !a.Updated.Equal(updated)) {
			t.Fatalf("bulletin timestamps changed: %v, %v", a.Created, a.Updated)
		}
	}
	if len(alerts) != 2 || !got["fresh"] || !got["eucla-fresh"] {
		t.Fatalf("want only fresh warnings, got %v", got)
	}
}

func TestAlertSightingSurvivesMelbourneRollback(t *testing.T) {
	s := setupTestStore(t)
	now := time.Date(2026, time.January, 10, 19, 0, 0, 0, s.loc)
	if err := s.UpsertAlert(emergency.Alert{ID: "wind"}, now.Add(-5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	// The previous release compares wall-clock text in the poller's zone.
	var id string
	if err := s.db.QueryRow(`SELECT id FROM emergency_alerts WHERE last_seen_at > ?`, now.Add(-30*time.Minute)).Scan(&id); err != nil {
		t.Fatalf("previous reader lost fresh warning: %v", err)
	}
}

func TestActiveAlertsKeepLatestBOMBulletin(t *testing.T) {
	s := setupTestStore(t)
	now := time.Now().UTC()
	for _, a := range []emergency.Alert{
		{ID: "IDV21037/old", Category: "Met", Status: "Warning"}, // Issue time missing on first poll.
		{ID: "IDV21037/new", Category: "Met", Status: "Warning", Name: "Severe Weather Warning for DAMAGING WINDS", Location: "North East", Created: now, Distance: 10, URL: "latest"},
		{ID: "IDV21037/old", Category: "Met", Status: "Warning", Name: "Severe Weather Warning for DAMAGING WINDS and HEAVY RAINFALL", Location: "East Gippsland and North East", Created: now.Add(-time.Hour), Distance: 4},
		{ID: "IDV21037/new", Category: "Met", Status: "Warning", Name: "Severe Weather Warning for DAMAGING WINDS"}, // Don't erase the known issue time.
		{ID: "IDV20600/east", Category: "Met", Status: "Warning", Name: "Strong Wind Warning", Location: "East", Created: now},
		{ID: "IDV20600/west", Category: "Met", Status: "Warning", Name: "Strong Wind Warning", Location: "West", Created: now.Add(-time.Hour)},
		{ID: "IDV20600/previous", Category: "Met", Status: "Warning", Name: "Strong Wind Warning", Location: "East", Created: now.Add(-time.Hour)},
		{ID: "fire/1", Name: "Watch and Act", Location: "Bright", Created: now},
		{ID: "fire/2", Name: "Watch and Act", Location: "Bright", Created: now.Add(-time.Hour)},
	} {
		if err := s.UpsertAlert(a, now); err != nil {
			t.Fatal(err)
		}
	}
	alerts, err := s.GetActiveAlerts(30 * time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, a := range alerts {
		got[a.ID] = a.URL
	}
	if len(alerts) != 5 || got["IDV21037/new"] != "latest" {
		t.Fatalf("active alerts: %v", got)
	}
	for _, id := range []string{"IDV20600/east", "IDV20600/west", "fire/1", "fire/2"} {
		if _, ok := got[id]; !ok {
			t.Fatalf("missing %s: %v", id, got)
		}
	}
}

func applyMigrationForTest(t *testing.T, store *Store, m migration, description string) {
	t.Helper()

	tx, err := store.db.Begin()
	if err != nil {
		t.Fatalf("begin tx for migration %d: %v", m.Version, err)
	}

	if m.Apply != nil {
		if err := m.Apply(tx); err != nil {
			tx.Rollback()
			t.Fatalf("apply migration %d: %v", m.Version, err)
		}
	} else {
		if _, err := tx.Exec(m.SQL); err != nil {
			tx.Rollback()
			t.Fatalf("exec migration %d: %v", m.Version, err)
		}
	}

	if _, err := tx.Exec(
		"INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)",
		m.Version, description, time.Now().UTC(),
	); err != nil {
		tx.Rollback()
		t.Fatalf("record migration %d: %v", m.Version, err)
	}

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit migration %d: %v", m.Version, err)
	}
}

func TestUpsertAndGetStation(t *testing.T) {
	store := setupTestStore(t)

	station := models.Station{
		StationID:     "TEST001",
		Name:          "Test Station",
		Latitude:      -36.794,
		Longitude:     146.977,
		Elevation:     400.0,
		ElevationTier: "mid_slope",
		IsPrimary:     true,
		Active:        true,
	}

	if err := store.UpsertStation(station); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}

	stations, err := store.GetActiveStations()
	if err != nil {
		t.Fatalf("GetActiveStations: %v", err)
	}
	if len(stations) != 1 {
		t.Fatalf("len(stations) = %d, want 1", len(stations))
	}
	if stations[0].StationID != "TEST001" {
		t.Errorf("StationID = %q, want TEST001", stations[0].StationID)
	}
	if stations[0].Name != "Test Station" {
		t.Errorf("Name = %q, want 'Test Station'", stations[0].Name)
	}

	primary, err := store.GetPrimaryStation()
	if err != nil {
		t.Fatalf("GetPrimaryStation: %v", err)
	}
	if primary == nil {
		t.Fatal("GetPrimaryStation returned nil")
	}
	if primary.StationID != "TEST001" {
		t.Errorf("Primary StationID = %q, want TEST001", primary.StationID)
	}
}

func TestUpsertStation_Update(t *testing.T) {
	store := setupTestStore(t)

	station := models.Station{
		StationID: "TEST001",
		Name:      "Original Name",
		Active:    true,
	}
	if err := store.UpsertStation(station); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}

	station.Name = "Updated Name"
	if err := store.UpsertStation(station); err != nil {
		t.Fatalf("UpsertStation update: %v", err)
	}

	stations, err := store.GetActiveStations()
	if err != nil {
		t.Fatalf("GetActiveStations: %v", err)
	}
	if len(stations) != 1 {
		t.Fatalf("len(stations) = %d, want 1", len(stations))
	}
	if stations[0].Name != "Updated Name" {
		t.Errorf("Name = %q, want 'Updated Name'", stations[0].Name)
	}
}

func TestGetActiveStations_FilterInactive(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "ACTIVE", Active: true}); err != nil {
		t.Fatal(err)
	}
	if err := store.UpsertStation(models.Station{StationID: "INACTIVE", Active: false}); err != nil {
		t.Fatal(err)
	}

	stations, err := store.GetActiveStations()
	if err != nil {
		t.Fatalf("GetActiveStations: %v", err)
	}
	if len(stations) != 1 {
		t.Fatalf("len(stations) = %d, want 1", len(stations))
	}
	if stations[0].StationID != "ACTIVE" {
		t.Errorf("StationID = %q, want ACTIVE", stations[0].StationID)
	}
}

func TestInsertObservation_NoDuplicate(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "TEST001", Active: true}); err != nil {
		t.Fatal(err)
	}

	now := time.Now().UTC().Truncate(time.Second)
	obs1 := models.Observation{
		StationID:  "TEST001",
		ObservedAt: now,
		Temp:       sql.NullFloat64{Float64: 20.0, Valid: true},
		ObsType:    models.ObsTypeInstant,
	}
	obs2 := models.Observation{
		StationID:  "TEST001",
		ObservedAt: now,
		Temp:       sql.NullFloat64{Float64: 25.0, Valid: true},
		ObsType:    models.ObsTypeInstant,
	}

	if err := store.InsertObservation(obs1); err != nil {
		t.Fatalf("InsertObservation first: %v", err)
	}
	if err := store.InsertObservation(obs2); err != nil {
		t.Fatalf("InsertObservation second: %v", err)
	}

	latest, err := store.GetLatestObservation("TEST001")
	if err != nil {
		t.Fatalf("GetLatestObservation: %v", err)
	}
	if latest.Temp.Float64 != 20.0 {
		t.Errorf("Temp = %v, want 20.0 (first insert wins with ON CONFLICT DO NOTHING)", latest.Temp.Float64)
	}
}

func TestGetObservations_DateRange(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "TEST001", Active: true}); err != nil {
		t.Fatal(err)
	}

	baseTime := time.Date(2025, 1, 15, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		obs := models.Observation{
			StationID:  "TEST001",
			ObservedAt: baseTime.Add(time.Duration(i) * time.Hour),
			Temp:       sql.NullFloat64{Float64: float64(20 + i), Valid: true},
			ObsType:    models.ObsTypeInstant,
		}
		if err := store.InsertObservation(obs); err != nil {
			t.Fatal(err)
		}
	}

	start := baseTime.Add(1 * time.Hour)
	end := baseTime.Add(3 * time.Hour)
	observations, err := store.GetObservations("TEST001", start, end)
	if err != nil {
		t.Fatalf("GetObservations: %v", err)
	}
	if len(observations) != 3 {
		t.Fatalf("len(observations) = %d, want 3", len(observations))
	}
}

func TestGetCleanObservations(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "TEST001", Active: true}); err != nil {
		t.Fatal(err)
	}

	baseTime := time.Date(2025, 1, 15, 12, 0, 0, 0, time.UTC)

	goodObs := models.Observation{
		StationID:  "TEST001",
		ObservedAt: baseTime,
		Temp:       sql.NullFloat64{Float64: 25.0, Valid: true},
		QCStatus:   1,
		ObsType:    models.ObsTypeInstant,
	}
	if err := store.InsertObservation(goodObs); err != nil {
		t.Fatal(err)
	}

	badQCObs := models.Observation{
		StationID:  "TEST001",
		ObservedAt: baseTime.Add(1 * time.Hour),
		Temp:       sql.NullFloat64{Float64: 26.0, Valid: true},
		QCStatus:   5,
		ObsType:    models.ObsTypeInstant,
	}
	if err := store.InsertObservation(badQCObs); err != nil {
		t.Fatal(err)
	}

	flaggedObs := models.Observation{
		StationID:    "TEST001",
		ObservedAt:   baseTime.Add(2 * time.Hour),
		Temp:         sql.NullFloat64{Float64: 60.0, Valid: true},
		QCStatus:     0,
		ObsType:      models.ObsTypeInstant,
		QualityFlags: sql.NullString{String: `["temp_out_of_range"]`, Valid: true},
	}
	if err := store.InsertObservation(flaggedObs); err != nil {
		t.Fatal(err)
	}

	unknownTypeObs := models.Observation{
		StationID:  "TEST001",
		ObservedAt: baseTime.Add(3 * time.Hour),
		Temp:       sql.NullFloat64{Float64: 24.0, Valid: true},
		QCStatus:   0,
		ObsType:    models.ObsTypeUnknown,
	}
	if err := store.InsertObservation(unknownTypeObs); err != nil {
		t.Fatal(err)
	}

	start := baseTime.Add(-1 * time.Hour)
	end := baseTime.Add(5 * time.Hour)
	cleanObs, err := store.GetCleanObservations("TEST001", start, end)
	if err != nil {
		t.Fatalf("GetCleanObservations: %v", err)
	}

	if len(cleanObs) != 1 {
		t.Fatalf("len(cleanObs) = %d, want 1 (only good observation)", len(cleanObs))
	}
	if cleanObs[0].Temp.Float64 != 25.0 {
		t.Errorf("cleanObs[0].Temp = %v, want 25.0", cleanObs[0].Temp.Float64)
	}
}

func TestMigrate_FixesForecastSchemaWhenVersion24WasAlreadyUsed(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load timezone: %v", err)
	}
	store := New(db, loc)

	if err := store.ensureMigrationsTable(); err != nil {
		t.Fatalf("ensure migrations table: %v", err)
	}

	for _, m := range migrations {
		if m.Version > 23 {
			break
		}
		applyMigrationForTest(t, store, m, m.Description)
	}

	applyMigrationForTest(t, store, migration{Version: 24}, "Add Ecowitt air quality readings table")

	if err := store.Migrate(); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	fetchedAt := time.Now().UTC().Truncate(time.Second)
	validDate := fetchedAt.Add(24 * time.Hour).Truncate(24 * time.Hour)

	fc := models.Forecast{
		Source:            "bom_daily_api",
		FetchedAt:         fetchedAt,
		ValidDate:         validDate,
		DayOfForecast:     1,
		TempMax:           sql.NullFloat64{Float64: 27, Valid: true},
		TempMin:           sql.NullFloat64{Float64: 14, Valid: true},
		PrecipMin:         sql.NullFloat64{Float64: 1, Valid: true},
		PrecipMax:         sql.NullFloat64{Float64: 5, Valid: true},
		PrecipUnits:       sql.NullString{String: "mm", Valid: true},
		NarrativeShort:    sql.NullString{String: "Showers.", Valid: true},
		NarrativeExtended: sql.NullString{String: "Showers developing later.", Valid: true},
	}

	if err := store.InsertForecast(fc); err != nil {
		t.Fatalf("InsertForecast after migration repair: %v", err)
	}

	var description string
	if err := store.db.QueryRow("SELECT description FROM schema_migrations WHERE version = 25").Scan(&description); err != nil {
		t.Fatalf("load migration 25: %v", err)
	}
	if description == "" {
		t.Fatal("migration 25 description should not be empty")
	}
}

func TestMigration28RepairsOrphanedDisplayedForecastReferences(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load timezone: %v", err)
	}
	store := New(db, loc)
	if err := store.ensureMigrationsTable(); err != nil {
		t.Fatalf("ensure migrations table: %v", err)
	}

	for _, m := range migrations {
		if m.Version >= 28 {
			break
		}
		applyMigrationForTest(t, store, m, m.Description)
	}

	result, err := db.Exec(`
		INSERT INTO forecasts (source, fetched_at, valid_date, day_of_forecast)
		VALUES (?, ?, ?, ?)
	`, "wu", "2026-07-19T08:00:00Z", "2026-07-20", 1)
	if err != nil {
		t.Fatalf("insert referenced forecast: %v", err)
	}
	validForecastID, err := result.LastInsertId()
	if err != nil {
		t.Fatalf("get referenced forecast ID: %v", err)
	}

	if _, err := db.Exec(`
		INSERT INTO displayed_forecasts (
			displayed_at, valid_date, day_of_forecast, wu_forecast_id, bom_forecast_id
		) VALUES (?, ?, ?, ?, ?)
	`, "2026-07-19T08:00:00Z", "2026-07-20", 1, 999001, 999002); err != nil {
		t.Fatalf("insert orphaned displayed forecast: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO displayed_forecasts (
			displayed_at, valid_date, day_of_forecast, wu_forecast_id, bom_forecast_id
		) VALUES (?, ?, ?, ?, ?)
	`, "2026-07-19T08:05:00Z", "2026-07-21", 2, validForecastID, validForecastID); err != nil {
		t.Fatalf("insert valid displayed forecast: %v", err)
	}

	var migration28 migration
	for _, m := range migrations {
		if m.Version == 28 {
			migration28 = m
			break
		}
	}
	applyMigrationForTest(t, store, migration28, migration28.Description)

	var wuForecastID, bomForecastID sql.NullInt64
	if err := db.QueryRow(`
		SELECT wu_forecast_id, bom_forecast_id
		FROM displayed_forecasts
	`).Scan(&wuForecastID, &bomForecastID); err != nil {
		t.Fatalf("load repaired displayed forecast: %v", err)
	}
	if wuForecastID.Valid || bomForecastID.Valid {
		t.Fatalf("orphaned references were not cleared: wu=%v bom=%v", wuForecastID, bomForecastID)
	}
	var preservedWUForecastID, preservedBOMForecastID int64
	if err := db.QueryRow(`
		SELECT wu_forecast_id, bom_forecast_id
		FROM displayed_forecasts
		WHERE valid_date = '2026-07-21'
	`).Scan(&preservedWUForecastID, &preservedBOMForecastID); err != nil {
		t.Fatalf("load valid displayed forecast: %v", err)
	}
	if preservedWUForecastID != validForecastID || preservedBOMForecastID != validForecastID {
		t.Fatalf(
			"valid references changed: wu=%d bom=%d, want %d",
			preservedWUForecastID, preservedBOMForecastID, validForecastID,
		)
	}

	var violations int
	if err := db.QueryRow("SELECT COUNT(*) FROM pragma_foreign_key_check").Scan(&violations); err != nil {
		t.Fatalf("check foreign keys: %v", err)
	}
	if violations != 0 {
		t.Fatalf("foreign key violations = %d, want 0", violations)
	}
}

func TestInsertForecast_DualWritesWUForecastPeriods(t *testing.T) {
	store := setupTestStore(t)
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load location: %v", err)
	}
	validDate := time.Date(2026, time.July, 10, 0, 0, 0, 0, time.UTC)

	if err := store.InsertForecast(models.Forecast{
		Source:            "wu",
		FetchedAt:         time.Date(2026, time.July, 9, 5, 0, 0, 0, time.UTC),
		ValidDate:         validDate,
		DayOfForecast:     1,
		PrecipChanceDay:   sql.NullInt64{Int64: 20, Valid: true},
		PrecipChanceNight: sql.NullInt64{Int64: 70, Valid: true},
		PrecipAmountDay:   sql.NullFloat64{Float64: 0.2, Valid: true},
		PrecipAmountNight: sql.NullFloat64{Float64: 4.8, Valid: true},
		LocationID:        sql.NullString{String: "-36.794,146.977", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast: %v", err)
	}

	periods, err := store.GetLatestForecastPeriods("wu", "day", validDate.Add(-12*time.Hour), validDate.AddDate(0, 0, 2), 10)
	if err != nil {
		t.Fatalf("GetLatestForecastPeriods: %v", err)
	}
	if len(periods) != 1 {
		t.Fatalf("len(day periods) = %d, want 1", len(periods))
	}
	// WU's documented daypart is 7 am to 7 pm local time.
	wantStart := time.Date(2026, time.July, 10, 7, 0, 0, 0, loc).UTC()
	wantEnd := time.Date(2026, time.July, 10, 19, 0, 0, 0, loc).UTC()
	chance, ok := periods[0].Component(models.ForecastMetricPrecipChance)
	if !ok || !chance.Value.Valid || periods[0].PeriodStart != wantStart || periods[0].PeriodEnd != wantEnd || chance.Value.Float64 != 20 {
		t.Fatalf("day period = %+v, want %s to %s and chance 20", periods[0], wantStart, wantEnd)
	}
}

func TestInsertForecastPeriod_RejectsInvalidWeatherValues(t *testing.T) {
	store := setupTestStore(t)
	start := time.Date(2026, time.July, 10, 0, 0, 0, 0, time.UTC)

	tests := []struct {
		name   string
		mutate func(*models.ForecastPeriod)
	}{
		{
			name: "negative lead time",
			mutate: func(period *models.ForecastPeriod) {
				period.DayOfForecast = -1
			},
		},
		{
			name: "chance above 100",
			mutate: func(period *models.ForecastPeriod) {
				period.Components = []models.ForecastComponent{{
					Metric: models.ForecastMetricPrecipChance,
					Value:  sql.NullFloat64{Float64: 101, Valid: true},
					Unit:   sql.NullString{String: models.ForecastUnitPercent, Valid: true},
				}}
			},
		},
		{
			name: "negative amount",
			mutate: func(period *models.ForecastPeriod) {
				period.Components = []models.ForecastComponent{{
					Metric: models.ForecastMetricPrecipAmount,
					Value:  sql.NullFloat64{Float64: -0.1, Valid: true},
					Unit:   sql.NullString{String: models.ForecastUnitMillimetres, Valid: true},
				}}
			},
		},
		{
			name: "inverted amount range",
			mutate: func(period *models.ForecastPeriod) {
				period.Components = []models.ForecastComponent{{
					Metric:   models.ForecastMetricPrecipAmount,
					ValueMin: sql.NullFloat64{Float64: 4, Valid: true},
					ValueMax: sql.NullFloat64{Float64: 2, Valid: true},
					Unit:     sql.NullString{String: models.ForecastUnitMillimetres, Valid: true},
				}}
			},
		},
		{
			name: "scalar and range together",
			mutate: func(period *models.ForecastPeriod) {
				period.Components = []models.ForecastComponent{{
					Metric:   models.ForecastMetricPrecipAmount,
					Value:    sql.NullFloat64{Float64: 3, Valid: true},
					ValueMin: sql.NullFloat64{Float64: 1, Valid: true},
					ValueMax: sql.NullFloat64{Float64: 4, Valid: true},
					Unit:     sql.NullString{String: models.ForecastUnitMillimetres, Valid: true},
				}}
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			period := models.ForecastPeriod{
				Source:       "test",
				FetchedAt:    start.Add(-time.Hour),
				ValidDate:    start,
				Period:       "hourly",
				PeriodStart:  start,
				PeriodEnd:    start.Add(time.Hour),
				RawPeriodKey: start.Format(time.RFC3339),
				Components: []models.ForecastComponent{{
					Metric: models.ForecastMetricTemperature,
					Value:  sql.NullFloat64{Float64: 10, Valid: true},
					Unit:   sql.NullString{String: models.ForecastUnitCelsius, Valid: true},
				}},
			}
			tt.mutate(&period)
			if err := store.InsertForecastPeriod(period); err == nil {
				t.Fatal("InsertForecastPeriod accepted invalid values")
			}
		})
	}
}

func TestInsertAndGetForecast_PreservesDailyAPIRichFields(t *testing.T) {
	store := setupTestStore(t)

	fetchedAt := time.Now().UTC().Truncate(time.Second)
	validDate := time.Now().UTC().Add(24 * time.Hour).Truncate(24 * time.Hour)

	dailyAPI := models.Forecast{
		Source:            "bom_daily_api",
		FetchedAt:         fetchedAt,
		ValidDate:         validDate,
		DayOfForecast:     1,
		TempMax:           sql.NullFloat64{Float64: 27.0, Valid: true},
		TempMin:           sql.NullFloat64{Float64: 14.0, Valid: true},
		PrecipChance:      sql.NullInt64{Int64: 80, Valid: true},
		PrecipAmount:      sql.NullFloat64{Float64: 5, Valid: true},
		PrecipRange:       sql.NullString{String: "1 to 5 mm", Valid: true},
		PrecipMin:         sql.NullFloat64{Float64: 1, Valid: true},
		PrecipMax:         sql.NullFloat64{Float64: 5, Valid: true},
		PrecipUnits:       sql.NullString{String: "mm", Valid: true},
		Narrative:         sql.NullString{String: "Showers.", Valid: true},
		NarrativeShort:    sql.NullString{String: "Showers.", Valid: true},
		NarrativeExtended: sql.NullString{String: "Showers developing in the afternoon.", Valid: true},
		LocationID:        sql.NullString{String: "r3811m", Valid: true},
	}
	if err := store.InsertForecast(dailyAPI); err != nil {
		t.Fatalf("InsertForecast bom_daily_api: %v", err)
	}

	forecasts, err := store.GetLatestForecasts()
	if err != nil {
		t.Fatalf("GetLatestForecasts: %v", err)
	}

	if len(forecasts["bom_daily_api"]) != 1 {
		t.Fatalf("len(forecasts[bom_daily_api]) = %d, want 1", len(forecasts["bom_daily_api"]))
	}

	got := forecasts["bom_daily_api"][0]
	if !got.NarrativeShort.Valid || got.NarrativeShort.String != "Showers." {
		t.Fatalf("NarrativeShort = %+v, want Showers.", got.NarrativeShort)
	}
	if !got.NarrativeExtended.Valid || got.NarrativeExtended.String != "Showers developing in the afternoon." {
		t.Fatalf("NarrativeExtended = %+v, want extended narrative", got.NarrativeExtended)
	}
	if !got.PrecipMin.Valid || got.PrecipMin.Float64 != 1 {
		t.Fatalf("PrecipMin = %+v, want 1", got.PrecipMin)
	}
	if !got.PrecipMax.Valid || got.PrecipMax.Float64 != 5 {
		t.Fatalf("PrecipMax = %+v, want 5", got.PrecipMax)
	}
	if !got.PrecipUnits.Valid || got.PrecipUnits.String != "mm" {
		t.Fatalf("PrecipUnits = %+v, want mm", got.PrecipUnits)
	}
	if !got.LocationID.Valid || got.LocationID.String != "r3811m" {
		t.Fatalf("LocationID = %+v, want r3811m", got.LocationID)
	}
}

func TestGetLastForecastPrecipRangeUsesRequestedSource(t *testing.T) {
	store := setupTestStore(t)

	fetchedAt := time.Now().UTC().Truncate(time.Second)
	validDate := time.Now().UTC().Truncate(24 * time.Hour)

	if err := store.InsertForecast(models.Forecast{
		Source:      "bom",
		FetchedAt:   fetchedAt,
		ValidDate:   validDate,
		PrecipRange: sql.NullString{String: "0 to 1 mm", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast BOM: %v", err)
	}
	if err := store.InsertForecast(models.Forecast{
		Source:      "bom_daily_api",
		FetchedAt:   fetchedAt,
		ValidDate:   validDate,
		PrecipRange: sql.NullString{String: "3 to 8 mm", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast bom_daily_api: %v", err)
	}

	got, err := store.GetLastForecastPrecipRange("bom_daily_api", validDate)
	if err != nil {
		t.Fatalf("GetLastForecastPrecipRange daily API: %v", err)
	}
	if got != "3 to 8 mm" {
		t.Fatalf("daily API range = %q, want 3 to 8 mm", got)
	}

	got, err = store.GetLastForecastPrecipRange("bom", validDate)
	if err != nil {
		t.Fatalf("GetLastForecastPrecipRange legacy BOM: %v", err)
	}
	if got != "0 to 1 mm" {
		t.Fatalf("legacy BOM range = %q, want 0 to 1 mm", got)
	}
}

func TestIngestRun_GetRecentErrors(t *testing.T) {
	store := setupTestStore(t)

	run, err := store.StartIngestRun("wu", "forecast/daily/5day", nil, nil)
	if err != nil {
		t.Fatal(err)
	}

	run.HTTPStatus = sql.NullInt64{Int64: 500, Valid: true}
	run.Success = false
	run.ErrorMessage = sql.NullString{String: "server error", Valid: true}
	if err := store.CompleteIngestRun(run); err != nil {
		t.Fatal(err)
	}

	errors, err := store.GetRecentIngestErrors(10)
	if err != nil {
		t.Fatalf("GetRecentIngestErrors: %v", err)
	}
	if len(errors) != 1 {
		t.Fatalf("len(errors) = %d, want 1", len(errors))
	}
	if errors[0].ErrorMessage.String != "server error" {
		t.Errorf("ErrorMessage = %q, want 'server error'", errors[0].ErrorMessage.String)
	}

	run.ErrorMessage.String = `Get "https://example.org/current?apiKey=private": timeout`
	if err := store.CompleteIngestRun(run); err != nil {
		t.Fatal(err)
	}
	public, err := store.GetRecentIngestErrorsForDisplay(1)
	if err != nil || len(public) != 1 || public[0].ErrorMessage != "Request failed (URL withheld)" {
		t.Fatalf("expected a public failure without the request URL, got %+v, %v", public, err)
	}
}

func TestGetLatestObservation_NoData(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "EMPTY", Active: true}); err != nil {
		t.Fatal(err)
	}

	latest, err := store.GetLatestObservation("EMPTY")
	if err != nil {
		t.Fatalf("GetLatestObservation: %v", err)
	}
	if latest != nil {
		t.Error("Expected nil for station with no observations")
	}
}

func TestGetPrimaryStation_None(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "NOTPRIMARY", IsPrimary: false, Active: true}); err != nil {
		t.Fatal(err)
	}

	primary, err := store.GetPrimaryStation()
	if err != nil {
		t.Fatalf("GetPrimaryStation: %v", err)
	}
	if primary != nil {
		t.Error("Expected nil when no primary station exists")
	}
}

func TestGetLatestObservation_ReturnsLatest(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "TEST001", Active: true}); err != nil {
		t.Fatal(err)
	}

	baseTime := time.Date(2025, 1, 15, 10, 0, 0, 0, time.UTC)

	olderObs := models.Observation{
		StationID:  "TEST001",
		ObservedAt: baseTime,
		Temp:       sql.NullFloat64{Float64: 20.0, Valid: true},
		ObsType:    models.ObsTypeInstant,
	}
	if err := store.InsertObservation(olderObs); err != nil {
		t.Fatal(err)
	}

	newerObs := models.Observation{
		StationID:  "TEST001",
		ObservedAt: baseTime.Add(1 * time.Hour),
		Temp:       sql.NullFloat64{Float64: 25.0, Valid: true},
		ObsType:    models.ObsTypeInstant,
	}
	if err := store.InsertObservation(newerObs); err != nil {
		t.Fatal(err)
	}

	latest, err := store.GetLatestObservation("TEST001")
	if err != nil {
		t.Fatalf("GetLatestObservation: %v", err)
	}
	if latest == nil {
		t.Fatal("GetLatestObservation returned nil")
	}
	if latest.Temp.Float64 != 25.0 {
		t.Errorf("Latest observation Temp = %v, want 25.0 (newer observation)", latest.Temp.Float64)
	}
}

func TestIngestHealth_Aggregation(t *testing.T) {
	store := setupTestStore(t)

	stationID := "TEST001"

	successRun, err := store.StartIngestRun("wu", "pws/observations/current", &stationID, nil)
	if err != nil {
		t.Fatal(err)
	}
	successRun.HTTPStatus = sql.NullInt64{Int64: 200, Valid: true}
	successRun.RecordsStored = sql.NullInt64{Int64: 1, Valid: true}
	successRun.Success = true
	if err := store.CompleteIngestRun(successRun); err != nil {
		t.Fatal(err)
	}

	failedRun, err := store.StartIngestRun("wu", "pws/observations/current", &stationID, nil)
	if err != nil {
		t.Fatal(err)
	}
	failedRun.HTTPStatus = sql.NullInt64{Int64: 500, Valid: true}
	failedRun.Success = false
	failedRun.ErrorMessage = sql.NullString{String: "server error", Valid: true}
	if err := store.CompleteIngestRun(failedRun); err != nil {
		t.Fatal(err)
	}

	health, err := store.GetIngestHealth(1)
	if err != nil {
		t.Fatalf("GetIngestHealth: %v", err)
	}

	var found bool
	for _, h := range health {
		if h.Source == "wu" && h.Endpoint == "pws/observations/current" {
			found = true
			if h.TotalRuns != 2 {
				t.Errorf("TotalRuns = %d, want 2", h.TotalRuns)
			}
			if h.SuccessRuns != 1 {
				t.Errorf("SuccessRuns = %d, want 1", h.SuccessRuns)
			}
			if h.FailedRuns != 1 {
				t.Errorf("FailedRuns = %d, want 1", h.FailedRuns)
			}
		}
	}
	if !found {
		t.Error("Expected health summary for wu/pws/observations/current")
	}
}

func TestFireDangerRoundTrip(t *testing.T) {
	store := setupTestStore(t)

	day := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	fetchedAt := time.Date(2026, 12, 3, 11, 0, 0, 0, time.UTC)

	if err := store.UpsertFireDanger(emergency.FireDangerForecast{
		Date:         day,
		Rating:       emergency.RatingHigh,
		TotalFireBan: true,
		District:     emergency.DefaultFireDistrict,
	}, fetchedAt); err != nil {
		t.Fatalf("UpsertFireDanger(true): %v", err)
	}

	// Overwrite with TotalFireBan=false (same as deploy clearing a stale false-positive row).
	if err := store.UpsertFireDanger(emergency.FireDangerForecast{
		Date:         day,
		Rating:       emergency.RatingHigh,
		TotalFireBan: false,
		District:     emergency.DefaultFireDistrict,
	}, fetchedAt.Add(5*time.Minute)); err != nil {
		t.Fatalf("UpsertFireDanger(false): %v", err)
	}

	got, err := store.GetFireDanger(day, emergency.DefaultFireDistrict)
	if err != nil {
		t.Fatalf("GetFireDanger: %v", err)
	}
	if got.Date.Format("2006-01-02") != "2026-12-03" {
		t.Errorf("Date = %v, want 2026-12-03", got.Date)
	}
	if got.Rating != emergency.RatingHigh || got.TotalFireBan || got.District != emergency.DefaultFireDistrict {
		t.Errorf("GetFireDanger = %+v, want HIGH TFB=false North East", got)
	}
}

func TestGetObservations_LocalTimezoneBounds(t *testing.T) {
	store := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne location: %v", err)
	}

	// Simulate AEDT (+11:00) where local wall-clock time is 11h ahead of UTC.
	// Without .UTC() normalization in GetObservations, lexicographic string
	// comparison in SQLite drops the first 11 hours of the 24-hour window.
	endLocal := time.Date(2026, time.November, 29, 18, 0, 0, 0, mel) // 07:00 UTC
	startLocal := endLocal.Add(-24 * time.Hour)                      // Nov 28 07:00 UTC

	for h := 0; h <= 24; h++ {
		obsTime := startLocal.Add(time.Duration(h) * time.Hour).UTC()
		if err := store.InsertObservation(models.Observation{
			StationID:  "IWANDI23",
			ObservedAt: obsTime,
			Temp:       sql.NullFloat64{Float64: 15.0 + float64(h%6), Valid: true},
		}); err != nil {
			t.Fatalf("InsertObservation hour %d: %v", h, err)
		}
	}

	got, err := store.GetObservations("IWANDI23", startLocal, endLocal)
	if err != nil {
		t.Fatalf("GetObservations: %v", err)
	}
	if len(got) != 25 {
		t.Fatalf("GetObservations returned %d rows across 24h local bounds, want 25", len(got))
	}
}

func TestGetCorrectedAccuracyStats_UsesEarliestAdvanceForecast(t *testing.T) {
	store := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne location: %v", err)
	}

	yesterday := time.Now().In(mel).AddDate(0, 0, -1)
	validDate := time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 0, 0, 0, 0, time.UTC)

	if err := store.UpsertDailySummary(models.DailySummary{
		Date:      validDate,
		StationID: "IWANDI23",
		TempMax:   sql.NullFloat64{Float64: 26, Valid: true},
		TempMin:   sql.NullFloat64{Float64: 14, Valid: true},
	}); err != nil {
		t.Fatalf("UpsertDailySummary: %v", err)
	}

	for _, fc := range []models.Forecast{
		{Source: "wu", FetchedAt: validDate.Add(-12 * time.Hour), ValidDate: validDate, DayOfForecast: 1, TempMax: sql.NullFloat64{Float64: 25, Valid: true}, TempMin: sql.NullFloat64{Float64: 15, Valid: true}},
		{Source: "bom_daily_api", FetchedAt: validDate.Add(-12 * time.Hour), ValidDate: validDate, DayOfForecast: 1, TempMax: sql.NullFloat64{Float64: 31, Valid: true}, TempMin: sql.NullFloat64{Float64: 15, Valid: true}},
		{Source: "wu", FetchedAt: validDate.Add(11 * time.Hour), ValidDate: validDate, DayOfForecast: 0, TempMax: sql.NullFloat64{Float64: 25, Valid: true}, TempMin: sql.NullFloat64{Float64: 13, Valid: true}},
		{Source: "bom_daily_api", FetchedAt: validDate.Add(11 * time.Hour), ValidDate: validDate, DayOfForecast: 0, TempMax: sql.NullFloat64{Float64: 31, Valid: true}},
	} {
		if err := store.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast: %v", err)
		}
	}
	allFC, err := store.GetForecastsForDate(validDate)
	if err != nil {
		t.Fatalf("GetForecastsForDate: %v", err)
	}
	var wu1, bom1, wu0, bom0 int64
	for _, fc := range allFC {
		switch {
		case fc.Source == "wu" && fc.DayOfForecast == 1:
			wu1 = fc.ID
		case fc.Source == "bom_daily_api" && fc.DayOfForecast == 1:
			bom1 = fc.ID
		case fc.Source == "wu" && fc.DayOfForecast == 0:
			wu0 = fc.ID
		case fc.Source == "bom_daily_api" && fc.DayOfForecast == 0:
			bom0 = fc.ID
		}
	}

	// Advance morning forecast (error: +5 max, +2 min).
	if err := store.UpsertDisplayedForecast(models.DisplayedForecast{
		DisplayedAt:      time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 0, 1, 0, 0, mel).UTC(),
		ValidDate:        validDate,
		DayOfForecast:    1,
		WUForecastID:     sql.NullInt64{Int64: wu1, Valid: true},
		BOMForecastID:    sql.NullInt64{Int64: bom1, Valid: true},
		RawTempMax:       sql.NullFloat64{Float64: 31, Valid: true},
		RawTempMin:       sql.NullFloat64{Float64: 15, Valid: true},
		CorrectedTempMax: sql.NullFloat64{Float64: 31, Valid: true},
		CorrectedTempMin: sql.NullFloat64{Float64: 16, Valid: true},
	}); err != nil {
		t.Fatalf("UpsertDisplayedForecast(advance): %v", err)
	}

	// Late evening clamped forecast (error: 0 max, 0 min — hindsight leakage if graded).
	if err := store.UpsertDisplayedForecast(models.DisplayedForecast{
		DisplayedAt:      time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 23, 0, 0, 0, mel).UTC(),
		ValidDate:        validDate,
		DayOfForecast:    0,
		WUForecastID:     sql.NullInt64{Int64: wu0, Valid: true},
		BOMForecastID:    sql.NullInt64{Int64: bom0, Valid: true},
		RawTempMax:       sql.NullFloat64{Float64: 31, Valid: true},
		RawTempMin:       sql.NullFloat64{Float64: 13, Valid: true},
		CorrectedTempMax: sql.NullFloat64{Float64: 26, Valid: true},
		CorrectedTempMin: sql.NullFloat64{Float64: 14, Valid: true},
	}); err != nil {
		t.Fatalf("UpsertDisplayedForecast(clamped): %v", err)
	}

	stats, err := store.GetCorrectedAccuracyStats("IWANDI23", 30)
	if err != nil {
		t.Fatalf("GetCorrectedAccuracyStats: %v", err)
	}
	if stats.Count != 1 {
		t.Fatalf("Count = %d, want 1", stats.Count)
	}
	if !stats.MAEMax.Valid || stats.MAEMax.Float64 != 5.0 {
		t.Errorf("MAEMax = %+v, want 5.0 (advance forecast, not evening clamped 0.0)", stats.MAEMax)
	}
	if !stats.MAEMin.Valid || stats.MAEMin.Float64 != 2.0 {
		t.Errorf("MAEMin = %+v, want 2.0 (advance forecast, not evening clamped 0.0)", stats.MAEMin)
	}
}

func TestComputeDailySummary_CalmFractionKMHThreshold(t *testing.T) {
	store := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne location: %v", err)
	}

	day := time.Date(2026, time.October, 15, 0, 0, 0, 0, mel)
	// Night window is 18:00 previous day to 06:00 local.
	// Insert 4 readings: 0, 3.0, 5.0 km/h (all < 5.4 km/h = 1.5 m/s) and 6.0 km/h (>= 5.4 km/h).
	speeds := []float64{0.0, 3.0, 5.0, 6.0}
	for i, ws := range speeds {
		at := time.Date(2026, time.October, 14, 21+i, 0, 0, 0, mel).UTC()
		if err := store.InsertObservation(models.Observation{
			StationID:  "IWANDI23",
			ObservedAt: at,
			Temp:       sql.NullFloat64{Float64: 10, Valid: true},
			WindSpeed:  sql.NullFloat64{Float64: ws, Valid: true},
		}); err != nil {
			t.Fatalf("InsertObservation %d: %v", i, err)
		}
	}
	if err := store.InsertObservation(models.Observation{
		StationID:  "IWANDI23",
		ObservedAt: time.Date(2026, time.October, 15, 12, 0, 0, 0, mel).UTC(),
		Temp:       sql.NullFloat64{Float64: 22, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation daytime: %v", err)
	}

	summary, err := store.ComputeDailySummary("IWANDI23", day)
	if err != nil {
		t.Fatalf("ComputeDailySummary: %v", err)
	}
	if !summary.CalmFractionNight.Valid || summary.CalmFractionNight.Float64 != 0.75 {
		t.Fatalf("CalmFractionNight = %+v, want 0.75 (3 of 4 readings < 5.4 km/h)", summary.CalmFractionNight)
	}
}

func TestGetRainVerificationStats_UsesBOMMidpointAndChance(t *testing.T) {
	store := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne location: %v", err)
	}

	yesterday := time.Now().In(mel).AddDate(0, 0, -1)
	validDate := time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 0, 0, 0, 0, time.UTC)

	day1 := validDate
	day2 := validDate.AddDate(0, 0, -1)

	for _, fc := range []models.Forecast{
		{
			Source:        models.SourceBOMDaily,
			FetchedAt:     day1.Add(-24 * time.Hour),
			ValidDate:     day1,
			DayOfForecast: 1,
			PrecipChance:  sql.NullInt64{Int64: 20, Valid: true},
			PrecipMin:     sql.NullFloat64{Float64: 0, Valid: true},
			PrecipMax:     sql.NullFloat64{Float64: 1, Valid: true},
			PrecipAmount:  sql.NullFloat64{Float64: 1, Valid: true},
		},
		{
			Source:        models.SourceBOMDaily,
			FetchedAt:     day2.Add(-24 * time.Hour),
			ValidDate:     day2,
			DayOfForecast: 1,
			PrecipChance:  sql.NullInt64{Int64: 80, Valid: true},
			PrecipMin:     sql.NullFloat64{Float64: 5, Valid: true},
			PrecipMax:     sql.NullFloat64{Float64: 15, Valid: true},
			PrecipAmount:  sql.NullFloat64{Float64: 15, Valid: true},
		},
	} {
		if err := store.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast: %v", err)
		}
		fcs, err := store.GetForecastsForDate(fc.ValidDate)
		if err != nil || len(fcs) == 0 {
			t.Fatalf("GetForecastsForDate: %v", err)
		}
		actual := 0.0
		if fc.ValidDate.Equal(day2) {
			actual = 10.0
		}
		if err := store.InsertForecastVerification(models.ForecastVerification{
			ForecastID:     fcs[0].ID,
			ValidDate:      fc.ValidDate,
			ForecastPrecip: fc.PrecipAmount,
			ActualPrecip:   sql.NullFloat64{Float64: actual, Valid: true},
			BiasPrecip:     sql.NullFloat64{Float64: fc.PrecipAmount.Float64 - actual, Valid: true},
		}); err != nil {
			t.Fatalf("InsertForecastVerification: %v", err)
		}
	}

	stats, err := store.GetRainVerificationStats(30)
	if err != nil {
		t.Fatalf("GetRainVerificationStats: %v", err)
	}
	if len(stats) != 1 {
		t.Fatalf("len(stats) = %d, want 1", len(stats))
	}
	got := stats[0]
	if got.Hits != 1 || got.CorrectDry != 1 || got.FalseAlarms != 0 || got.Misses != 0 {
		t.Errorf("confusion matrix = %+v, want 1 hit, 1 correct_dry, 0 false_alarms, 0 misses", got)
	}
	if got.MAEPrecip != 0.0 {
		t.Errorf("MAEPrecip = %v, want 0.0 (midpoint of 5..15 vs actual 10)", got.MAEPrecip)
	}
}

func TestGetVerificationForecastsPrefersWandiligongOverWangaratta(t *testing.T) {
	store := setupTestStore(t)
	loc, _ := time.LoadLocation("Australia/Melbourne")
	store.loc = loc

	validDate := time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)
	// Earlier Wangaratta fetch vs later Wandiligong fetch, both before validDate midnight.
	wangFetch := time.Date(2026, 12, 2, 18, 0, 0, 0, time.UTC)
	wandiFetch := time.Date(2026, 12, 3, 2, 0, 0, 0, time.UTC)

	if err := store.InsertForecast(models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     wangFetch,
		ValidDate:     validDate,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 34, Valid: true},
		LocationID:    sql.NullString{String: "r3811m", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast Wangaratta: %v", err)
	}
	if err := store.InsertForecast(models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     wandiFetch,
		ValidDate:     validDate,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 29, Valid: true},
		LocationID:    sql.NullString{String: "r32wbd", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast Wandiligong: %v", err)
	}

	got, err := store.GetVerificationForecasts(validDate)
	if err != nil {
		t.Fatalf("GetVerificationForecasts: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("len(got) = %d, want 1", len(got))
	}
	if got[0].LocationID.String != "r32wbd" || got[0].TempMax.Float64 != 29 {
		t.Fatalf("got = %+v, want Wandiligong r32wbd 29°C", got[0])
	}

	// Historical date with only Wangaratta still verifies cleanly.
	histDate := time.Date(2026, 8, 15, 0, 0, 0, 0, time.UTC)
	if err := store.InsertForecast(models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     time.Date(2026, 8, 14, 0, 0, 0, 0, time.UTC),
		ValidDate:     histDate,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 15, Valid: true},
		LocationID:    sql.NullString{String: "r3811m", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast historical: %v", err)
	}
	histGot, err := store.GetVerificationForecasts(histDate)
	if err != nil {
		t.Fatalf("GetVerificationForecasts historical: %v", err)
	}
	if len(histGot) != 1 || histGot[0].LocationID.String != "r3811m" {
		t.Fatalf("historical got = %+v, want fallback to r3811m", histGot)
	}
}

func TestGetBiasStatsExcludesWangarattaBOMDailyAPI(t *testing.T) {
	store := setupTestStore(t)
	today := time.Now().UTC().Truncate(24 * time.Hour)
	day1 := today.AddDate(0, 0, -2)
	day2 := today.AddDate(0, 0, -1)

	insertVerified := func(source, locID string, validDate time.Time, biasMax float64) {
		t.Helper()
		fc := models.Forecast{
			Source:        source,
			FetchedAt:     validDate.Add(-12 * time.Hour),
			ValidDate:     validDate,
			DayOfForecast: 1,
			TempMax:       sql.NullFloat64{Float64: 25, Valid: true},
		}
		if locID != "" {
			fc.LocationID = sql.NullString{String: locID, Valid: true}
		}
		if err := store.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast: %v", err)
		}
		fcs, err := store.GetForecastsForDate(validDate)
		if err != nil || len(fcs) == 0 {
			t.Fatalf("GetForecastsForDate: %v", err)
		}
		var id int64
		for _, f := range fcs {
			if f.Source == source && f.LocationID.String == locID {
				id = f.ID
				break
			}
		}
		if id == 0 {
			t.Fatalf("could not find inserted forecast %s/%s", source, locID)
		}
		if err := store.InsertForecastVerification(models.ForecastVerification{
			ForecastID:  id,
			ValidDate:   validDate,
			BiasTempMax: sql.NullFloat64{Float64: biasMax, Valid: true},
		}); err != nil {
			t.Fatalf("InsertForecastVerification: %v", err)
		}
	}

	// Wangaratta r3811m (+4.0°C hot bias) must be excluded; Wandiligong r32wbd (-0.5°C) included.
	insertVerified("bom_daily_api", "r3811m", day1, 4.0)
	insertVerified("bom_daily_api", "r32wbd", day2, -0.5)
	insertVerified("wu", "", day2, 1.5)

	rows, err := store.GetBiasStatsFromVerification(30)
	if err != nil {
		t.Fatalf("GetBiasStatsFromVerification: %v", err)
	}
	bySource := make(map[string]BiasRow)
	for _, r := range rows {
		bySource[r.Source] = r
	}
	bomRow, ok := bySource["bom_daily_api"]
	if !ok || bomRow.CountMax != 1 || bomRow.AvgBiasMax != -0.5 {
		t.Fatalf("bom_daily_api bias row = %+v (ok=%v), want CountMax=1 AvgBiasMax=-0.5", bomRow, ok)
	}
	wuRow, ok := bySource["wu"]
	if !ok || wuRow.CountMax != 1 || wuRow.AvgBiasMax != 1.5 {
		t.Fatalf("wu bias row = %+v (ok=%v), want CountMax=1 AvgBiasMax=1.5", wuRow, ok)
	}
}

func TestGetActiveStationsOrdersPrimaryFirst(t *testing.T) {
	store := setupTestStore(t)

	if err := store.UpsertStation(models.Station{StationID: "AAA", Name: "Alpha", ElevationTier: "reference", IsPrimary: false, Active: true}); err != nil {
		t.Fatalf("upsert AAA: %v", err)
	}
	if err := store.UpsertStation(models.Station{StationID: "ZZZ", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert ZZZ: %v", err)
	}

	stations, err := store.GetActiveStations()
	if err != nil {
		t.Fatalf("GetActiveStations: %v", err)
	}
	if len(stations) != 2 || stations[0].StationID != "ZZZ" {
		t.Fatalf("stations = %+v, want primary ZZZ first", stations)
	}
}

func TestGetCorrectedAccuracyStatsFiltersByStationID(t *testing.T) {
	store := setupTestStore(t)
	today := time.Now().UTC().Truncate(24 * time.Hour)
	day1 := today.AddDate(0, 0, -2)
	day2 := today.AddDate(0, 0, -1)

	for _, d := range []time.Time{day1, day2} {
		if err := store.UpsertDailySummary(models.DailySummary{
			Date:      d,
			StationID: "IWANDI25",
			TempMax:   sql.NullFloat64{Float64: 25, Valid: true},
			TempMin:   sql.NullFloat64{Float64: 8, Valid: true},
		}); err != nil {
			t.Fatalf("UpsertDailySummary: %v", err)
		}
	}

	// Day 1 was logged while targeting IWANDI23 (+3°C warmer min); must be excluded when grading IWANDI25.
	if err := store.UpsertDisplayedForecast(models.DisplayedForecast{
		DisplayedAt:      day1.Add(-12 * time.Hour),
		ValidDate:        day1,
		DayOfForecast:    1,
		StationID:        sql.NullString{String: "IWANDI23", Valid: true},
		CorrectedTempMax: sql.NullFloat64{Float64: 25, Valid: true},
		CorrectedTempMin: sql.NullFloat64{Float64: 11, Valid: true},
	}); err != nil {
		t.Fatalf("UpsertDisplayedForecast IWANDI23: %v", err)
	}

	// Day 2 was logged while targeting IWANDI25 (0.5°C min error); must be included.
	if err := store.UpsertDisplayedForecast(models.DisplayedForecast{
		DisplayedAt:      day2.Add(-12 * time.Hour),
		ValidDate:        day2,
		DayOfForecast:    1,
		StationID:        sql.NullString{String: "IWANDI25", Valid: true},
		CorrectedTempMax: sql.NullFloat64{Float64: 26, Valid: true},
		CorrectedTempMin: sql.NullFloat64{Float64: 8.5, Valid: true},
	}); err != nil {
		t.Fatalf("UpsertDisplayedForecast IWANDI25: %v", err)
	}

	stats, err := store.GetCorrectedAccuracyStats("IWANDI25", 30)
	if err != nil {
		t.Fatalf("GetCorrectedAccuracyStats: %v", err)
	}
	if stats.Count != 1 {
		t.Fatalf("stats.Count = %d, want 1 (only IWANDI25 row)", stats.Count)
	}
	if !stats.MAEMin.Valid || stats.MAEMin.Float64 != 0.5 {
		t.Fatalf("stats.MAEMin = %+v, want 0.5", stats.MAEMin)
	}
}

func TestRainSinceSumsGaugeIncreasesAcrossResetAndNeedsBaseline(t *testing.T) {
	store := setupTestStore(t)
	until := time.Date(2026, 12, 7, 13, 30, 0, 0, time.UTC)
	since := until.Add(-30 * time.Minute)
	insert := func(at time.Time, total float64) {
		t.Helper()
		if err := store.InsertObservation(models.Observation{
			StationID:   "IWANDI25",
			ObservedAt:  at,
			PrecipTotal: sql.NullFloat64{Float64: total, Valid: true},
		}); err != nil {
			t.Fatalf("InsertObservation: %v", err)
		}
	}

	// Only a reading 20 minutes before the window plus one inside: no usable
	// baseline, so the window can't be measured.
	insert(since.Add(-20*time.Minute), 1.0)
	insert(since.Add(10*time.Minute), 1.4)
	insert(since.Add(15*time.Minute), 1.4)
	// The increase between in-window readings is still reported as a lower bound.
	if mm, _, _, ok, err := store.RainSince("IWANDI25", since, until); err != nil || ok || mm != 0 {
		t.Fatalf("RainSince without baseline: mm=%v ok=%v err=%v, want 0, false", mm, ok, err)
	}
	insert(since.Add(18*time.Minute), 1.5)
	if mm, _, _, ok, err := store.RainSince("IWANDI25", since, until); err != nil || ok || mm < 0.099 || mm > 0.101 {
		t.Fatalf("RainSince without baseline: mm=%v ok=%v err=%v, want 0.1, false", mm, ok, err)
	}

	// Baseline 3 minutes before the window, tips at +10 and +20, then the
	// midnight reset at +25 (falls to 0.2), all on 5-minute readings whose
	// instantaneous rate would mostly read 0.
	insert(since.Add(-3*time.Minute), 1.2)
	insert(since.Add(20*time.Minute), 1.6)
	insert(since.Add(25*time.Minute), 0.2)
	// Readings stop 20 minutes before the end: the window isn't complete.
	if _, _, _, ok, err := store.RainSince("IWANDI25", since, until.Add(20*time.Minute)); err != nil || ok {
		t.Fatalf("RainSince with stale endpoint: ok=%v err=%v, want ok=false", ok, err)
	}
	insert(until.Add(time.Minute), 9.9) // after the window, ignored
	mm, _, last, ok, err := store.RainSince("IWANDI25", since, until)
	if err != nil || !ok {
		t.Fatalf("RainSince: ok=%v err=%v", ok, err)
	}
	// The last rise is the reset reading at +25 (0.2 mm after midnight).
	if !last.Equal(since.Add(25 * time.Minute)) {
		t.Fatalf("lastRainAt = %v, want %v", last, since.Add(25*time.Minute))
	}
	// 1.2 -> 1.4 -> 1.6 is 0.4 mm, plus 0.2 mm after the reset.
	if mm < 0.599 || mm > 0.601 {
		t.Fatalf("RainSince = %.3f mm, want 0.6", mm)
	}
	// The next report after a 30-minute outage still measures 5 mm, but
	// cannot tell us whether any of it fell in the last 15 minutes.
	reconnected := until.Add(31 * time.Minute)
	insert(reconnected, 14.9)
	if mm, gap, last, ok, err := store.RainSince("IWANDI25", until.Add(time.Minute), reconnected); err != nil || !ok || mm != 5 || gap != 5 || !last.IsZero() {
		t.Fatalf("reconnection: mm=%v last=%v ok=%v err=%v", mm, last, ok, err)
	}
}
