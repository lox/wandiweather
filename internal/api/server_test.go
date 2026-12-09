package api_test

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/api"
	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"

	_ "modernc.org/sqlite"
)

type fakeAirQualityProvider struct {
	reading *ecowitt.AirQualityReading
	err     error
}

func (f fakeAirQualityProvider) CurrentAirQuality() (*ecowitt.AirQualityReading, error) {
	return f.reading, f.err
}

func setupTestStore(t *testing.T) (*store.Store, *time.Location) {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	loc := time.UTC
	s := store.New(db, loc)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	return s, loc
}

func insertObservation(t *testing.T, s *store.Store, stationID string, observedAt time.Time, temp float64) {
	t.Helper()
	if err := s.InsertObservation(models.Observation{
		StationID:  stationID,
		ObservedAt: observedAt,
		Temp:       sql.NullFloat64{Float64: temp, Valid: true},
	}); err != nil {
		t.Fatalf("insert observation %s: %v", stationID, err)
	}
}

// insertForecastFetch stores one hourly period for source, as a fetch at fetchedAt would.
func insertForecastFetch(t *testing.T, s *store.Store, source string, fetchedAt, start time.Time, temp float64) {
	t.Helper()
	if err := s.InsertForecastPeriod(models.ForecastPeriod{
		Source:       source,
		FetchedAt:    fetchedAt,
		ValidDate:    time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC),
		Period:       "hourly",
		PeriodStart:  start,
		PeriodEnd:    start.Add(time.Hour),
		LocationID:   sql.NullString{String: "r32wbd", Valid: true},
		RawPeriodKey: start.Format(time.RFC3339),
		Components: []models.ForecastComponent{{
			Metric: models.ForecastMetricTemperature,
			Value:  sql.NullFloat64{Float64: temp, Valid: true},
			Unit:   sql.NullString{String: models.ForecastUnitCelsius, Valid: true},
		}},
	}); err != nil {
		t.Fatalf("insert %s forecast: %v", source, err)
	}
}

func TestHealthEndpoint_DegradesWhenBOMForecastIsStale(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC) // 8 PM Melbourne
	insertObservation(t, s, "PRIMARY", now.Add(-5*time.Minute), 12)
	// Dec 9 outage: hourly stuck at 13:05 local (02:05Z), daily at 11 AM (00:00Z).
	// Daily is 9h old, past its 8h allowance; hourly is about 7h old.
	insertForecastFetch(t, s, "bom_hourly_api", time.Date(2026, 12, 9, 2, 5, 0, 0, time.UTC), now.Add(time.Hour), 20)
	insertForecastFetch(t, s, "bom_daily_api", time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC), now.Add(time.Hour), 20)

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	get := func() (int, api.HealthStatus) {
		t.Helper()
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/health", nil))
		var health api.HealthStatus
		if err := json.NewDecoder(w.Body).Decode(&health); err != nil {
			t.Fatalf("decode health response: %v", err)
		}
		return w.Code, health
	}
	stale := func(health api.HealthStatus) map[string]bool {
		out := map[string]bool{}
		for _, f := range health.Forecasts {
			out[f.Source] = f.Stale
		}
		return out
	}

	srv.SetNowFunc(func() time.Time { return now })
	code, health := get()
	if code != http.StatusServiceUnavailable || health.Status != "degraded" {
		t.Fatalf("outage: got %d %q, want 503 degraded", code, health.Status)
	}
	if got := stale(health); !got["bom_hourly_api"] || !got["bom_daily_api"] {
		t.Fatalf("outage: stale = %v, want both BOM sources stale", got)
	}

	// 2h50m-old hourly and 4h55m-old daily are fine.
	srv.SetNowFunc(func() time.Time { return time.Date(2026, 12, 9, 4, 55, 0, 0, time.UTC) })
	code, health = get()
	if got := stale(health); got["bom_hourly_api"] || got["bom_daily_api"] {
		t.Fatalf("within allowance: stale = %v, want neither stale", got)
	}
	if code != http.StatusOK || health.Status != "ok" {
		t.Fatalf("within allowance: got %d %q, want 200 ok", code, health.Status)
	}

	// Each source has its own allowance: 5h50m-old hourly is stale, 7h55m-old daily is not.
	srv.SetNowFunc(func() time.Time { return time.Date(2026, 12, 9, 7, 55, 0, 0, time.UTC) })
	code, health = get()
	if got := stale(health); !got["bom_hourly_api"] || got["bom_daily_api"] {
		t.Fatalf("hourly 5h50m, daily 7h55m old: stale = %v, want only bom_hourly_api", got)
	}
	if code != http.StatusServiceUnavailable {
		t.Fatalf("hourly 5h50m old: got %d, want 503", code)
	}
}

func TestHourly_MarksStaleBOMFetch(t *testing.T) {
	t.Parallel()

	s, _ := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne timezone: %v", err)
	}
	srv := api.NewServer(s, "8080", mel, nil, t.TempDir())
	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC) // Wed 8 PM Melbourne
	srv.SetNowFunc(func() time.Time { return now })
	fetchedAt := time.Date(2026, 12, 9, 2, 5, 0, 0, time.UTC) // Wed 1:05 PM Melbourne
	for i := 0; i < 3; i++ {
		insertForecastFetch(t, s, "bom_hourly_api", fetchedAt, now.Add(time.Duration(i)*time.Hour), float64(18-i))
	}

	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/api/hourly", nil))
	var resp api.HourlyForecastData
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode /api/hourly: %v", err)
	}
	if !resp.Stale || len(resp.Hours) != 3 {
		t.Fatalf("/api/hourly stale = %v with %d hours, want stale with 3 hours", resp.Stale, len(resp.Hours))
	}

	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/partials/hourly", nil))
	body := w.Body.String()
	if !strings.Contains(body, "BOM · not updated since Wed 1:05 PM") {
		t.Fatalf("/partials/hourly missing stale label:\n%s", body)
	}
	if strings.Contains(body, "BOM · 1:05 PM") {
		t.Fatal("/partials/hourly still shows the stale fetch as current")
	}
}

func TestHealthEndpoint_IgnoresStaleAuxiliaryStation(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	if err := s.UpsertStation(models.Station{StationID: "AUX", Name: "Aux", ElevationTier: "upper", Active: true}); err != nil {
		t.Fatalf("upsert aux station: %v", err)
	}

	now := time.Now().UTC()
	insertObservation(t, s, "PRIMARY", now.Add(-5*time.Minute), 12)
	insertObservation(t, s, "AUX", now.Add(-2*time.Hour), 22)
	insertForecastFetch(t, s, "bom_hourly_api", now.Add(-55*time.Minute), now.Add(time.Hour), 20)
	insertForecastFetch(t, s, "bom_daily_api", now.Add(-5*time.Hour), now.Add(time.Hour), 20)

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/health", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	var health api.HealthStatus
	if err := json.NewDecoder(w.Body).Decode(&health); err != nil {
		t.Fatalf("decode health response: %v", err)
	}
	if health.Status != "ok" {
		t.Fatalf("expected ok health status, got %q", health.Status)
	}

	var aux *api.StationHealth
	for i := range health.Stations {
		if health.Stations[i].StationID == "AUX" {
			aux = &health.Stations[i]
			break
		}
	}
	if aux == nil {
		t.Fatal("expected AUX station in health response")
	}
	if !aux.Stale {
		t.Fatal("expected AUX station to be marked stale")
	}
}

func TestHealthEndpoint_DegradesWhenPrimaryStationIsStale(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	if err := s.UpsertStation(models.Station{StationID: "AUX", Name: "Aux", ElevationTier: "upper", Active: true}); err != nil {
		t.Fatalf("upsert aux station: %v", err)
	}

	now := time.Now().UTC()
	insertObservation(t, s, "PRIMARY", now.Add(-2*time.Hour), 12)
	insertObservation(t, s, "AUX", now.Add(-5*time.Minute), 18)

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/health", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503, got %d", w.Code)
	}

	var health api.HealthStatus
	if err := json.NewDecoder(w.Body).Decode(&health); err != nil {
		t.Fatalf("decode health response: %v", err)
	}
	if health.Status != "degraded" {
		t.Fatalf("expected degraded health status, got %q", health.Status)
	}
}

func TestAPICurrent_IgnoresStaleAuxiliaryObservations(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	if err := s.UpsertStation(models.Station{StationID: "VALLEY2", Name: "Valley 2", ElevationTier: "valley_floor", Active: true}); err != nil {
		t.Fatalf("upsert valley station: %v", err)
	}
	if err := s.UpsertStation(models.Station{StationID: "STALEUP", Name: "Stale Upper", ElevationTier: "upper", Active: true}); err != nil {
		t.Fatalf("upsert upper station: %v", err)
	}

	now := time.Now().UTC()
	insertObservation(t, s, "PRIMARY", now.Add(-5*time.Minute), 10)
	insertObservation(t, s, "VALLEY2", now.Add(-4*time.Minute), 12)
	insertObservation(t, s, "STALEUP", now.Add(-2*time.Hour), 30)

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/api/current", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	var response struct {
		Stations    map[string]json.RawMessage `json:"Stations"`
		AllStations []struct {
			Station models.Station `json:"Station"`
		} `json:"AllStations"`
		Inversion *api.InversionStatus `json:"Inversion"`
	}
	if err := json.NewDecoder(w.Body).Decode(&response); err != nil {
		t.Fatalf("decode current response: %v", err)
	}

	if _, ok := response.Stations["STALEUP"]; ok {
		t.Fatal("expected stale upper station to be excluded from current stations")
	}
	for _, station := range response.AllStations {
		if station.Station.StationID == "STALEUP" {
			t.Fatal("expected stale upper station to be excluded from all stations")
		}
	}
	if response.Inversion != nil {
		t.Fatalf("expected no inversion from stale upper observation, got %+v", *response.Inversion)
	}
}

func TestAPICurrent_UsesDailyAPIBOMForecastForLiveRead(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	insertObservation(t, s, "PRIMARY", time.Now().UTC().Add(-5*time.Minute), 15)

	now := time.Now().UTC()
	validDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	fetchedAt := now.Add(-10 * time.Minute).Truncate(time.Second)
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "wu",
		FetchedAt:     fetchedAt,
		ValidDate:     validDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 27, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 11, Valid: true},
		PrecipChance:  sql.NullInt64{Int64: 70, Valid: true},
		PrecipAmount:  sql.NullFloat64{Float64: 2, Valid: true},
		Narrative:     sql.NullString{String: "Partly cloudy.", Valid: true},
	})
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "bom",
		FetchedAt:     fetchedAt,
		ValidDate:     validDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 22, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 8, Valid: true},
		PrecipRange:   sql.NullString{String: "0 to 1 mm", Valid: true},
		Narrative:     sql.NullString{String: "Legacy BOM narrative.", Valid: true},
	})
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     fetchedAt,
		ValidDate:     validDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 31, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 9, Valid: true},
		PrecipRange:   sql.NullString{String: "3 to 8 mm", Valid: true},
		Narrative:     sql.NullString{String: "Daily API narrative.", Valid: true},
	})

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/api/current", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	var response struct {
		TodayForecast *struct {
			TempMax       float64 `json:"TempMax"`
			PrecipDisplay string  `json:"PrecipDisplay"`
			Narrative     string  `json:"Narrative"`
			Explanation   struct {
				MaxRaw float64 `json:"MaxRaw"`
			} `json:"Explanation"`
		} `json:"TodayForecast"`
	}
	if err := json.NewDecoder(w.Body).Decode(&response); err != nil {
		t.Fatalf("decode current response: %v", err)
	}
	if response.TodayForecast == nil {
		t.Fatal("expected today forecast")
	}
	if response.TodayForecast.Explanation.MaxRaw != 31 {
		t.Fatalf("expected daily API max raw 31, got %.1f", response.TodayForecast.Explanation.MaxRaw)
	}
	if response.TodayForecast.TempMax != 31 {
		t.Fatalf("expected daily API max display 31, got %.1f", response.TodayForecast.TempMax)
	}
	if response.TodayForecast.PrecipDisplay != "3–8mm" {
		t.Fatalf("expected daily API precip range, got %q", response.TodayForecast.PrecipDisplay)
	}
	if !strings.Contains(response.TodayForecast.Narrative, "Daily API narrative") {
		t.Fatalf("expected daily API narrative, got %q", response.TodayForecast.Narrative)
	}
}

func TestAPIForecast_UsesDailyAPIBOMForecastForLiveRead(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)

	now := time.Now().UTC()
	validDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	fetchedAt := now.Add(-10 * time.Minute).Truncate(time.Second)
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "wu",
		FetchedAt:     fetchedAt,
		ValidDate:     validDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 27, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 11, Valid: true},
		Narrative:     sql.NullString{String: "Partly cloudy.", Valid: true},
	})
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "bom",
		FetchedAt:     fetchedAt,
		ValidDate:     validDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 22, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 8, Valid: true},
		PrecipRange:   sql.NullString{String: "0 to 1 mm", Valid: true},
		Narrative:     sql.NullString{String: "Legacy BOM narrative.", Valid: true},
	})
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     fetchedAt,
		ValidDate:     validDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 31, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 9, Valid: true},
		PrecipRange:   sql.NullString{String: "3 to 8 mm", Valid: true},
		Narrative:     sql.NullString{String: "Daily API narrative.", Valid: true},
	})
	if err := s.UpsertCorrectionStats(store.CorrectionStats{
		Source:        "bom",
		Target:        "tmax",
		DayOfForecast: 0,
		Regime:        "all",
		WindowDays:    30,
		SampleSize:    10,
		MeanBias:      2,
	}); err != nil {
		t.Fatalf("upsert legacy BOM correction stats: %v", err)
	}
	if err := s.UpsertCorrectionStats(store.CorrectionStats{
		Source:        "bom_daily_api",
		Target:        "tmax",
		DayOfForecast: 0,
		Regime:        "all",
		WindowDays:    30,
		SampleSize:    10,
		MeanBias:      5,
	}); err != nil {
		t.Fatalf("upsert daily API correction stats: %v", err)
	}

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/api/forecast", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	var response struct {
		Days []struct {
			BOM struct {
				Source  string `json:"Source"`
				TempMax struct {
					Float64 float64 `json:"Float64"`
					Valid   bool    `json:"Valid"`
				} `json:"TempMax"`
			} `json:"BOM"`
			BOMCorrectedMax    *float64 `json:"bom_corrected_max"`
			PrecipDisplay      string   `json:"precip_display"`
			GeneratedNarrative string   `json:"generated_narrative"`
		} `json:"Days"`
	}
	if err := json.NewDecoder(w.Body).Decode(&response); err != nil {
		t.Fatalf("decode forecast response: %v", err)
	}
	if len(response.Days) == 0 {
		t.Fatal("expected forecast days")
	}
	if response.Days[0].BOM.Source != "bom_daily_api" {
		t.Fatalf("expected live BOM source bom_daily_api, got %q", response.Days[0].BOM.Source)
	}
	if !response.Days[0].BOM.TempMax.Valid || response.Days[0].BOM.TempMax.Float64 != 31 {
		t.Fatalf("expected daily API max 31, got %+v", response.Days[0].BOM.TempMax)
	}
	if response.Days[0].BOMCorrectedMax == nil {
		t.Fatal("expected daily API corrected max 26, got nil")
	}
	if *response.Days[0].BOMCorrectedMax != 26 {
		t.Fatalf("expected daily API corrected max 26, got %.1f", *response.Days[0].BOMCorrectedMax)
	}
	if response.Days[0].PrecipDisplay != "3–8mm" {
		t.Fatalf("expected daily API precip range, got %q", response.Days[0].PrecipDisplay)
	}
	if !strings.Contains(response.Days[0].GeneratedNarrative, "Daily API narrative") {
		t.Fatalf("expected daily API narrative, got %q", response.Days[0].GeneratedNarrative)
	}
}

func insertForecastForLiveBOMTest(t *testing.T, s *store.Store, forecast models.Forecast) {
	t.Helper()
	if err := s.InsertForecast(forecast); err != nil {
		t.Fatalf("insert %s forecast: %v", forecast.Source, err)
	}
}

func TestAccuracyPage_NoData(t *testing.T) {
	t.Parallel()
	s, loc := setupTestStore(t)
	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())

	req := httptest.NewRequest("GET", "/accuracy", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != 200 {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	if !strings.Contains(body, "<h1>Forecast Accuracy</h1>") {
		t.Error("expected h1 'Forecast Accuracy'")
	}
	if !strings.Contains(body, "class=\"intro\"") {
		t.Error("expected intro section")
	}
	if strings.Contains(body, "id=\"biasChart\"") {
		t.Error("expected no chart when no data")
	}
}

func TestCurrentPartial_IncludesAirQuality(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	insertObservation(t, s, "PRIMARY", time.Now().UTC().Add(-5*time.Minute), 13)

	srv := api.NewServer(s, "8080", loc, fakeAirQualityProvider{
		reading: &ecowitt.AirQualityReading{
			ObservedAt:     time.Now().UTC().Add(-5 * time.Minute),
			PM25:           2.8,
			RealTimeAQI:    12,
			HasRealTimeAQI: true,
			AQI24H:         47,
			HasAQI24H:      true,
			Category:       "Good",
			CategoryClass:  "good",
		},
	}, t.TempDir())

	req := httptest.NewRequest("GET", "/partials/current", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	if !strings.Contains(body, "AQI 12") {
		t.Fatalf("expected AQI in current partial, body=%q", body)
	}
	if !strings.Contains(body, "PM2.5 2.8 ug/m3") {
		t.Fatalf("expected PM2.5 in current partial, body=%q", body)
	}
	if !strings.Contains(body, "24h AQI 47") {
		t.Fatalf("expected 24h AQI in current partial, body=%q", body)
	}
}

func TestCurrentPartial_FallsBackToStoredAirQuality(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	insertObservation(t, s, "PRIMARY", time.Now().UTC().Add(-5*time.Minute), 13)

	if _, err := s.UpsertAirQualityReadings([]ecowitt.AirQualityReading{{
		ObservedAt:     time.Now().UTC().Add(-10 * time.Minute),
		PM25:           18.4,
		RealTimeAQI:    61,
		HasRealTimeAQI: true,
		AQI24H:         55,
		HasAQI24H:      true,
		Category:       "Moderate",
		CategoryClass:  "moderate",
		SourceFieldKey: "pm25_ch1",
	}}); err != nil {
		t.Fatalf("UpsertAirQualityReadings: %v", err)
	}

	srv := api.NewServer(s, "8080", loc, fakeAirQualityProvider{err: errors.New("boom")}, t.TempDir())

	req := httptest.NewRequest("GET", "/partials/current", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	if !strings.Contains(body, "AQI 61") {
		t.Fatalf("expected stored AQI fallback in current partial, body=%q", body)
	}
	if !strings.Contains(body, "PM2.5 18.4 ug/m3") {
		t.Fatalf("expected stored PM2.5 fallback in current partial, body=%q", body)
	}
}

func TestCurrentPartial_IgnoresStaleLiveAirQualityReading(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	insertObservation(t, s, "PRIMARY", time.Now().UTC().Add(-5*time.Minute), 13)

	if _, err := s.UpsertAirQualityReadings([]ecowitt.AirQualityReading{{
		ObservedAt:     time.Now().UTC().Add(-10 * time.Minute),
		PM25:           18.4,
		RealTimeAQI:    61,
		HasRealTimeAQI: true,
		AQI24H:         55,
		HasAQI24H:      true,
		Category:       "Moderate",
		CategoryClass:  "moderate",
		SourceFieldKey: "pm25_ch1",
	}}); err != nil {
		t.Fatalf("UpsertAirQualityReadings: %v", err)
	}

	srv := api.NewServer(s, "8080", loc, fakeAirQualityProvider{
		reading: &ecowitt.AirQualityReading{
			ObservedAt:     time.Now().UTC().Add(-2 * time.Hour),
			PM25:           99.9,
			RealTimeAQI:    188,
			HasRealTimeAQI: true,
			Category:       "Unhealthy",
			CategoryClass:  "unhealthy",
		},
		err: errors.New("stale cached live value"),
	}, t.TempDir())

	req := httptest.NewRequest("GET", "/partials/current", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	if !strings.Contains(body, "AQI 61") {
		t.Fatalf("expected stored AQI to win over stale live reading, body=%q", body)
	}
	if strings.Contains(body, "AQI 188") {
		t.Fatalf("did not expect stale live AQI in current partial, body=%q", body)
	}
	if strings.Contains(body, "PM2.5 99.9 ug/m3") {
		t.Fatalf("did not expect stale live PM2.5 in current partial, body=%q", body)
	}
}

func TestChartPartial_IncludesAirQualityChart(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	insertObservation(t, s, "PRIMARY", time.Now().UTC().Add(-10*time.Minute), 14)

	if _, err := s.UpsertAirQualityReadings([]ecowitt.AirQualityReading{{
		ObservedAt:     time.Now().UTC().Add(-5 * time.Minute),
		PM25:           27.4,
		RealTimeAQI:    82,
		HasRealTimeAQI: true,
		SourceFieldKey: "pm25_ch1",
	}}); err != nil {
		t.Fatalf("UpsertAirQualityReadings: %v", err)
	}

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/partials/chart", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	if !strings.Contains(body, "Last 24 Hours — Air Quality") {
		t.Fatalf("expected air quality chart heading, body=%q", body)
	}
	if !strings.Contains(body, "airQualityChart") {
		t.Fatalf("expected air quality chart canvas, body=%q", body)
	}
	if !strings.Contains(body, "label: 'AQI'") {
		t.Fatalf("expected AQI dataset in chart script, body=%q", body)
	}
}

func TestChartPartial_RendersPM25OnlyAirQualityChart(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{StationID: "PRIMARY", Name: "Primary", ElevationTier: "valley_floor", IsPrimary: true, Active: true}); err != nil {
		t.Fatalf("upsert primary station: %v", err)
	}
	insertObservation(t, s, "PRIMARY", time.Now().UTC().Add(-10*time.Minute), 14)

	if _, err := s.UpsertAirQualityReadings([]ecowitt.AirQualityReading{{
		ObservedAt:     time.Now().UTC().Add(-10 * time.Minute),
		PM25:           27.4,
		SourceFieldKey: "pm25_ch1",
	}}); err != nil {
		t.Fatalf("UpsertAirQualityReadings: %v", err)
	}

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/partials/chart", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	if !strings.Contains(body, "Last 24 Hours — Air Quality") {
		t.Fatalf("expected air quality chart heading, body=%q", body)
	}
	if !strings.Contains(body, "airQualityChart") {
		t.Fatalf("expected air quality chart canvas, body=%q", body)
	}
	if !strings.Contains(body, `"has_aqi":false`) {
		t.Fatalf("expected PM2.5-only chart data to mark has_aqi false, body=%q", body)
	}
}

func TestAccuracyPage_UsesBOMDailyAPIVerification(t *testing.T) {
	t.Parallel()
	s, loc := setupTestStore(t)

	if err := s.UpsertStation(models.Station{
		StationID:     "TEST1",
		Name:          "Test Station",
		ElevationTier: "valley_floor",
		IsPrimary:     true,
		Active:        true,
	}); err != nil {
		t.Fatalf("upsert station: %v", err)
	}

	now := time.Now().UTC()
	validDate := time.Date(now.Year(), now.Month(), now.Day()-2, 0, 0, 0, 0, time.UTC)

	if err := s.UpsertDailySummary(models.DailySummary{
		Date:           validDate,
		StationID:      "TEST1",
		TempMax:        sql.NullFloat64{Float64: 34, Valid: true},
		TempMin:        sql.NullFloat64{Float64: 18, Valid: true},
		RegimeHeatwave: sql.NullBool{Bool: true, Valid: true},
	}); err != nil {
		t.Fatalf("upsert daily summary: %v", err)
	}

	// Insert legacy "bom" (D+1) and "bom_daily_api" (D+1 and D+2) with distinct values
	// to verify /accuracy uses bom_daily_api D+1 for headline/regime/rain/chart/history
	// while still showing D+2 in the lead-time table.
	for _, fc := range []models.Forecast{
		{
			Source:        "wu",
			FetchedAt:     validDate.Add(-24 * time.Hour),
			ValidDate:     validDate,
			DayOfForecast: 1,
			TempMax:       sql.NullFloat64{Float64: 37, Valid: true},
			TempMin:       sql.NullFloat64{Float64: 19, Valid: true},
			PrecipAmount:  sql.NullFloat64{Float64: 5, Valid: true},
		},
		{
			Source:        "bom",
			FetchedAt:     validDate.Add(-24 * time.Hour),
			ValidDate:     validDate,
			DayOfForecast: 1,
			TempMax:       sql.NullFloat64{Float64: 43, Valid: true},
			TempMin:       sql.NullFloat64{Float64: 24, Valid: true},
			PrecipAmount:  sql.NullFloat64{Float64: 0, Valid: true},
		},
		{
			Source:        "bom_daily_api",
			FetchedAt:     validDate.Add(-24 * time.Hour),
			ValidDate:     validDate,
			DayOfForecast: 1,
			TempMax:       sql.NullFloat64{Float64: 35.5, Valid: true},
			TempMin:       sql.NullFloat64{Float64: 19.2, Valid: true},
			PrecipAmount:  sql.NullFloat64{Float64: 4, Valid: true},
		},
		{
			Source:        "bom_daily_api",
			FetchedAt:     validDate.Add(-48 * time.Hour),
			ValidDate:     validDate,
			DayOfForecast: 2,
			TempMax:       sql.NullFloat64{Float64: 38.5, Valid: true},
			TempMin:       sql.NullFloat64{Float64: 21.2, Valid: true},
			PrecipAmount:  sql.NullFloat64{Float64: 0, Valid: true},
		},
	} {
		insertForecastForLiveBOMTest(t, s, fc)
	}

	forecasts, err := s.GetForecastsForDate(validDate)
	if err != nil {
		t.Fatalf("GetForecastsForDate: %v", err)
	}
	for _, fc := range forecasts {
		var biasMax, biasMin, fcPrecip float64
		switch {
		case fc.Source == "wu":
			biasMax, biasMin, fcPrecip = 3.0, 1.0, 5.0
		case fc.Source == "bom":
			biasMax, biasMin, fcPrecip = 9.0, 6.0, 0.0
		case fc.Source == "bom_daily_api" && fc.DayOfForecast == 1:
			biasMax, biasMin, fcPrecip = 1.5, 1.2, 4.0
		case fc.Source == "bom_daily_api" && fc.DayOfForecast == 2:
			biasMax, biasMin, fcPrecip = 4.5, 3.2, 0.0
		}
		if err := s.InsertForecastVerification(models.ForecastVerification{
			ForecastID:      fc.ID,
			ValidDate:       validDate,
			ForecastTempMax: fc.TempMax,
			ForecastTempMin: fc.TempMin,
			ActualTempMax:   sql.NullFloat64{Float64: 34, Valid: true},
			ActualTempMin:   sql.NullFloat64{Float64: 18, Valid: true},
			BiasTempMax:     sql.NullFloat64{Float64: biasMax, Valid: true},
			BiasTempMin:     sql.NullFloat64{Float64: biasMin, Valid: true},
			ForecastPrecip:  sql.NullFloat64{Float64: fcPrecip, Valid: true},
			ActualPrecip:    sql.NullFloat64{Float64: 3.5, Valid: true},
			BiasPrecip:      sql.NullFloat64{Float64: fcPrecip - 3.5, Valid: true},
		}); err != nil {
			t.Fatalf("InsertForecastVerification(%s D+%d): %v", fc.Source, fc.DayOfForecast, err)
		}
	}

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	req := httptest.NewRequest("GET", "/accuracy", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	// Top card, lead-time D+1, and regime tables should each reflect bom_daily_api D+1 (1.5° / 1.2°),
	// not legacy bom (9.0° / 6.0°) or bom_daily_api D+2 (4.5° / 3.2°).
	if strings.Count(body, "±1.5°") < 3 || strings.Count(body, "±1.2°") < 3 {
		t.Fatalf("expected BOM daily API D+1 MAE values (±1.5°, ±1.2°) across top card, lead-time, and regime sections; got counts %d and %d",
			strings.Count(body, "±1.5°"), strings.Count(body, "±1.2°"))
	}
	if strings.Count(body, "±4.5°") != 1 || strings.Count(body, "±3.2°") != 1 {
		t.Fatalf("expected BOM daily API D+2 MAE values (±4.5°, ±3.2°) only in lead-time table; got counts %d and %d",
			strings.Count(body, "±4.5°"), strings.Count(body, "±3.2°"))
	}
	if strings.Contains(body, "±9.0°") {
		t.Fatalf("unexpected legacy BOM MAE (±9.0°) on /accuracy")
	}
	// Rain card should reflect bom_daily_api D+1's rain hit (4mm vs 3.5mm -> ±0.5mm MAE, 1 hits · 0 misses),
	// not D+2 or legacy bom's miss (0mm vs 3.5mm).
	if !strings.Contains(body, "±0.5mm") || strings.Contains(body, "1 misses") {
		t.Fatalf("expected BOM daily API D+1 rain verification (±0.5mm, no misses) on /accuracy")
	}
	// Daily table, top card, and rain card should label BOM as D+1 with normalized "bom" class.
	if !strings.Contains(body, `<td class="source bom">bom</td>`) {
		t.Fatalf("expected normalized BOM source badge in daily verification table")
	}
	if strings.Count(body, `<div class="source-label bom">BOM (D+1)</div>`) < 2 {
		t.Fatalf("expected BOM (D+1) source labels on top and rain accuracy cards")
	}
	if strings.Contains(body, "BOM (D+2)") {
		t.Fatalf("unexpected stale BOM (D+2) label on /accuracy")
	}
	if strings.Contains(body, "bom_daily_api") {
		t.Fatalf("unexpected raw bom_daily_api source name in rendered /accuracy HTML")
	}
	// Chart series should include bom_daily_api D+1's max bias (1.5), not D+2 (4.5).
	if !strings.Contains(body, `const bomData = ["1.5"];`) {
		t.Fatalf("expected bomData chart series with bom_daily_api D+1 bias 1.5")
	}

	// Verify /api/forecast BOMStats also uses bom_daily_api (avg of D+1 1.5 and D+2 4.5 = 3.0) rather than legacy bom (9.0).
	fReq := httptest.NewRequest("GET", "/api/forecast", nil)
	fW := httptest.NewRecorder()
	srv.Handler().ServeHTTP(fW, fReq)
	if fW.Code != http.StatusOK {
		t.Fatalf("/api/forecast expected 200, got %d", fW.Code)
	}
	var forecastResp struct {
		BOMStats *struct {
			MAEMax struct {
				Float64 float64 `json:"Float64"`
				Valid   bool    `json:"Valid"`
			} `json:"MAEMax"`
		} `json:"BOMStats"`
	}
	if err := json.NewDecoder(fW.Body).Decode(&forecastResp); err != nil {
		t.Fatalf("decode /api/forecast: %v", err)
	}
	if forecastResp.BOMStats == nil || !forecastResp.BOMStats.MAEMax.Valid || forecastResp.BOMStats.MAEMax.Float64 != 3.0 {
		t.Fatalf("/api/forecast BOMStats = %+v, want MAEMax 3.0 from bom_daily_api", forecastResp.BOMStats)
	}
}

func TestAPIHourlyEndpoint(t *testing.T) {
	t.Parallel()

	s, _ := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne timezone: %v", err)
	}
	srv := api.NewServer(s, "8080", mel, nil, t.TempDir())

	// Empty state returns empty array, not null.
	req := httptest.NewRequest("GET", "/api/hourly", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("empty /api/hourly status = %d, want 200", w.Code)
	}
	if !strings.Contains(w.Body.String(), `"hours":[]`) {
		t.Fatalf("empty /api/hourly body = %s, want empty hours array", w.Body.String())
	}

	// Invalid hours query parameter returns 400.
	for _, query := range []string{"?hours=0", "?hours=-1", "?hours=73", "?hours=abc"} {
		req = httptest.NewRequest("GET", "/api/hourly"+query, nil)
		w = httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, req)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("/api/hourly%s status = %d, want 400", query, w.Code)
		}
	}

	firstHour := time.Now().UTC().Truncate(time.Hour).Add(time.Hour)
	validDate := time.Date(firstHour.Year(), firstHour.Month(), firstHour.Day(), 0, 0, 0, 0, time.UTC)

	insertHourly := func(locationID string, fetchedAt, start time.Time, temp float64, chance float64, rainMin, rainMax float64) {
		t.Helper()
		err := s.InsertForecastPeriod(models.ForecastPeriod{
			Source:        "bom_hourly_api",
			FetchedAt:     fetchedAt,
			ValidDate:     validDate,
			DayOfForecast: 0,
			Period:        "hourly",
			PeriodStart:   start,
			PeriodEnd:     start.Add(time.Hour),
			LocationID:    sql.NullString{String: locationID, Valid: true},
			RawPeriodKey:  start.Format(time.RFC3339),
			Components: []models.ForecastComponent{
				{
					Metric: models.ForecastMetricTemperature,
					Value:  sql.NullFloat64{Float64: temp, Valid: true},
					Unit:   sql.NullString{String: models.ForecastUnitCelsius, Valid: true},
				},
				{
					Metric: models.ForecastMetricPrecipChance,
					Value:  sql.NullFloat64{Float64: chance, Valid: true},
					Unit:   sql.NullString{String: models.ForecastUnitPercent, Valid: true},
				},
				{
					Metric:   models.ForecastMetricPrecipAmount,
					ValueMin: sql.NullFloat64{Float64: rainMin, Valid: true},
					ValueMax: sql.NullFloat64{Float64: rainMax, Valid: true},
					Unit:     sql.NullString{String: models.ForecastUnitMillimetres, Valid: true},
				},
			},
		})
		if err != nil {
			t.Fatalf("InsertForecastPeriod(%s, %s): %v", locationID, start, err)
		}
	}

	wandiFetched := firstHour.Add(-75 * time.Minute)
	insertHourly("r32wbd", wandiFetched, firstHour, 20, 70, 5, 10)
	insertHourly("r32wbd", wandiFetched, firstHour.Add(time.Hour), 21, 70, 3, 8)
	// Newer Wangaratta fetch must not override Wandiligong.
	insertHourly("r3811m", firstHour.Add(-65*time.Minute), firstHour, 25, 20, 0, 1)

	req = httptest.NewRequest("GET", "/api/hourly", nil)
	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("/api/hourly status = %d, want 200", w.Code)
	}

	var resp api.HourlyForecastData
	if err := json.NewDecoder(w.Body).Decode(&resp); err != nil {
		t.Fatalf("decode /api/hourly: %v", err)
	}
	if resp.Source != "bom_hourly_api" || resp.LocationID != "r32wbd" || resp.LocationName != "Wandiligong" {
		t.Fatalf("metadata = %+v, want bom_hourly_api/r32wbd/Wandiligong", resp)
	}
	if resp.FetchedAt == nil || !resp.FetchedAt.Equal(wandiFetched) {
		t.Fatalf("FetchedAt = %v, want %v", resp.FetchedAt, wandiFetched)
	}
	if resp.Stale {
		t.Fatal("Stale = true for a fetch under 75 minutes old, want false")
	}
	if len(resp.Hours) != 2 {
		t.Fatalf("len(Hours) = %d, want 2", len(resp.Hours))
	}
	first := resp.Hours[0]
	if first.Temp == nil || *first.Temp != 20 {
		t.Fatalf("first.Temp = %v, want 20", first.Temp)
	}
	if first.PrecipChance == nil || *first.PrecipChance != 70 {
		t.Fatalf("first.PrecipChance = %v, want 70", first.PrecipChance)
	}
	if first.PrecipMin == nil || *first.PrecipMin != 5 || first.PrecipMax == nil || *first.PrecipMax != 10 {
		t.Fatalf("first precip range = (%v, %v), want (5, 10)", first.PrecipMin, first.PrecipMax)
	}
	if first.PrecipWindowHours != 3 || first.PrecipWindowEnd == nil {
		t.Fatalf("first precip window = (%d, %v), want 3h window end", first.PrecipWindowHours, first.PrecipWindowEnd)
	}
	if diff := first.PrecipWindowEnd.Sub(first.Time); diff <= 0 || diff > 3*time.Hour {
		t.Fatalf("precip window end %s not within (0, 3h] after %s", first.PrecipWindowEnd, first.Time)
	}

	// ?hours=1 limits output cleanly.
	req = httptest.NewRequest("GET", "/api/hourly?hours=1", nil)
	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("/api/hourly?hours=1 status = %d, want 200", w.Code)
	}
	var limited api.HourlyForecastData
	if err := json.NewDecoder(w.Body).Decode(&limited); err != nil {
		t.Fatalf("decode /api/hourly?hours=1: %v", err)
	}
	if len(limited.Hours) != 1 {
		t.Fatalf("len(limited.Hours) = %d, want 1", len(limited.Hours))
	}
}

func TestHourlyPartialEndpoint(t *testing.T) {
	t.Parallel()

	s, _ := setupTestStore(t)
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Melbourne timezone: %v", err)
	}
	srv := api.NewServer(s, "8080", mel, nil, t.TempDir())

	// Current partial includes the HTMX hourly slot inside .col-primary.
	req := httptest.NewRequest("GET", "/partials/current", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("/partials/current status = %d, want 200", w.Code)
	}
	if !strings.Contains(w.Body.String(), `hx-get="/partials/hourly"`) {
		t.Fatalf("/partials/current missing hx-get=\"/partials/hourly\"")
	}

	// Empty DB degrades cleanly with empty HTML (no .hourly-card).
	req = httptest.NewRequest("GET", "/partials/hourly", nil)
	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("empty /partials/hourly status = %d, want 200", w.Code)
	}
	if strings.TrimSpace(w.Body.String()) != "" {
		t.Fatalf("empty /partials/hourly body = %q, want empty", w.Body.String())
	}

	// Seed 6 hours spanning two 3-hour BOM rain windows: one wet, one dry.
	// Align startHour to a 3-hour UTC boundary in the future so window grouping is deterministic.
	baseUTC := time.Now().UTC().Truncate(time.Hour).Add(time.Hour)
	for baseUTC.Hour()%3 != 0 {
		baseUTC = baseUTC.Add(time.Hour)
	}
	fetchedAt := time.Now().UTC().Add(-10 * time.Minute)
	for i := 0; i < 6; i++ {
		hStart := baseUTC.Add(time.Duration(i) * time.Hour)
		localStart := hStart.In(mel)
		validDate := time.Date(localStart.Year(), localStart.Month(), localStart.Day(), 0, 0, 0, 0, time.UTC)

		chance := 70.0
		rainMin, rainMax := 3.0, 8.0
		if i >= 3 {
			chance = 5.0
			rainMin, rainMax = 0.0, 0.0
		}
		comps := []models.ForecastComponent{
			{
				Metric: models.ForecastMetricTemperature,
				Value:  sql.NullFloat64{Float64: float64(21 - i), Valid: true},
				Unit:   sql.NullString{String: models.ForecastUnitCelsius, Valid: true},
			},
			{
				Metric: models.ForecastMetricPrecipChance,
				Value:  sql.NullFloat64{Float64: chance, Valid: true},
				Unit:   sql.NullString{String: models.ForecastUnitPercent, Valid: true},
			},
		}
		if rainMax > 0 {
			comps = append(comps, models.ForecastComponent{
				Metric:   models.ForecastMetricPrecipAmount,
				ValueMin: sql.NullFloat64{Float64: rainMin, Valid: true},
				ValueMax: sql.NullFloat64{Float64: rainMax, Valid: true},
				Unit:     sql.NullString{String: models.ForecastUnitMillimetres, Valid: true},
			})
		}

		if err := s.InsertForecastPeriod(models.ForecastPeriod{
			Source:        "bom_hourly_api",
			FetchedAt:     fetchedAt,
			ValidDate:     validDate,
			DayOfForecast: 0,
			Period:        "hourly",
			PeriodStart:   hStart,
			PeriodEnd:     hStart.Add(time.Hour),
			LocationID:    sql.NullString{String: "r32wbd", Valid: true},
			RawPeriodKey:  hStart.Format(time.RFC3339),
			Components:    comps,
		}); err != nil {
			t.Fatalf("InsertForecastPeriod(%d): %v", i, err)
		}
	}

	req = httptest.NewRequest("GET", "/partials/hourly", nil)
	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("/partials/hourly status = %d, want 200", w.Code)
	}
	body := w.Body.String()
	for _, want := range []string{
		`class="card hourly-card"`,
		`Next 6 Hours`,
		`16°–21° · Rain up to 70% (3–8mm / 3h)`,
		`class="hourly-temp-line"`,
		`3–8mm`,
		`3h rain`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("/partials/hourly missing %q", want)
		}
	}
	// Six hours spanning two 3-hour windows (1 wet, 1 dry) should render exactly 1 wet rain chip.
	if got := strings.Count(body, `class="hourly-rain-chip`); got != 1 {
		t.Errorf("wet rain chips = %d, want 1", got)
	}
	// Six hours should render 6 interactive hit targets.
	if got := strings.Count(body, `class="hourly-hit"`); got != 6 {
		t.Errorf("hourly hit targets = %d, want 6", got)
	}
}

func TestCurrentPartial_PostcardHeroDetailsAndNoonMoonFix(t *testing.T) {
	t.Parallel()

	s, _ := setupTestStore(t)
	melb, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Australia/Melbourne: %v", err)
	}
	if err := s.UpsertStation(models.Station{
		StationID:     "IWANDI23",
		Name:          "Wandiligong (Primary)",
		Elevation:     386,
		ElevationTier: "valley_floor",
		IsPrimary:     true,
		Active:        true,
	}); err != nil {
		t.Fatalf("upsert station: %v", err)
	}

	dayNow := time.Date(2026, 11, 28, 12, 30, 0, 0, melb)
	if err := s.InsertObservation(models.Observation{
		StationID:  "IWANDI23",
		ObservedAt: dayNow.Add(-3 * time.Minute).UTC(),
		Temp:       sql.NullFloat64{Float64: 18, Valid: true},
		Humidity:   sql.NullInt64{Int64: 89, Valid: true},
		Dewpoint:   sql.NullFloat64{Float64: 17, Valid: true},
		WindGust:   sql.NullFloat64{Float64: 14, Valid: true},
		WindDir:    sql.NullInt64{Int64: 73, Valid: true},
		PrecipRate: sql.NullFloat64{Float64: 4.8, Valid: true},
		UV:         sql.NullFloat64{Float64: 0, Valid: true},
	}); err != nil {
		t.Fatalf("insert observation: %v", err)
	}

	srv := api.NewServer(s, "8080", melb, nil, t.TempDir())
	srv.SetNowFunc(func() time.Time { return dayNow })

	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/partials/current", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
	dayBody := w.Body.String()
	for _, want := range []string{"386m", "Raining 4.8 mm/hr", "ENE 14 km/h", "Stations (1)", "24h Charts", `<span class="metric-label">UV</span>`} {
		if !strings.Contains(dayBody, want) {
			t.Errorf("daytime current partial missing %q", want)
		}
	}
	if strings.Contains(dayBody, `<span class="metric-label">Moon</span>`) {
		t.Error("daytime current partial should not display Moon when UV is 0")
	}

	nightNow := time.Date(2026, 11, 28, 23, 30, 0, 0, melb)
	if err := s.InsertObservation(models.Observation{
		StationID:  "IWANDI23",
		ObservedAt: nightNow.Add(-3 * time.Minute).UTC(),
		Temp:       sql.NullFloat64{Float64: 12, Valid: true},
		Humidity:   sql.NullInt64{Int64: 89, Valid: true},
		Dewpoint:   sql.NullFloat64{Float64: 10, Valid: true},
		WindGust:   sql.NullFloat64{Float64: 5, Valid: true},
		WindDir:    sql.NullInt64{Int64: 73, Valid: true},
		UV:         sql.NullFloat64{Float64: 0, Valid: true},
	}); err != nil {
		t.Fatalf("insert night observation: %v", err)
	}
	srv.SetNowFunc(func() time.Time { return nightNow })

	nw := httptest.NewRecorder()
	srv.Handler().ServeHTTP(nw, httptest.NewRequest("GET", "/partials/current", nil))
	if nw.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", nw.Code)
	}
	if !strings.Contains(nw.Body.String(), `<span class="metric-label">Moon</span>`) {
		t.Error("nighttime current partial should display Moon metric")
	}
}

func TestIndex_SolarPaletteSummerEvening(t *testing.T) {
	t.Parallel()

	s, _ := setupTestStore(t)
	melb, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Australia/Melbourne: %v", err)
	}

	srv := api.NewServer(s, "8080", melb, nil, t.TempDir())

	// 5:30 PM AEDT in late November is well before Wandiligong sunset (~8:13 PM): must stay light daytime palette.
	srv.SetNowFunc(func() time.Time { return time.Date(2026, 11, 28, 17, 30, 0, 0, melb) })
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/?weather=storm", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET / (17:30 AEDT): expected 200, got %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), "--bg: #eceff3;") {
		t.Error("GET / at 17:30 AEDT in late November should use storm_day light palette (#eceff3)")
	}

	// 8:30 PM AEDT is during civil dusk (~8:13–8:43 PM): must switch to storm_dusk dark palette.
	srv.SetNowFunc(func() time.Time { return time.Date(2026, 11, 28, 20, 30, 0, 0, melb) })
	dw := httptest.NewRecorder()
	srv.Handler().ServeHTTP(dw, httptest.NewRequest("GET", "/?weather=storm", nil))
	if dw.Code != http.StatusOK {
		t.Fatalf("GET / (20:30 AEDT): expected 200, got %d", dw.Code)
	}
	if !strings.Contains(dw.Body.String(), "--bg: #18141d;") {
		t.Error("GET / at 20:30 AEDT in late November should use storm_dusk dark palette (#18141d)")
	}
}

func TestForecastPartial_RendersHorizontalRangeBars(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	now := time.Now().In(loc)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)

	days := []struct {
		offset int
		min    float64
		max    float64
		chance int64
	}{
		{0, 10, 20, 80},
		{1, 15, 30, 5},
	}
	for _, d := range days {
		if err := s.InsertForecast(models.Forecast{
			Source:        "wu",
			FetchedAt:     now.UTC(),
			ValidDate:     today.AddDate(0, 0, d.offset),
			DayOfForecast: d.offset,
			TempMin:       sql.NullFloat64{Float64: d.min, Valid: true},
			TempMax:       sql.NullFloat64{Float64: d.max, Valid: true},
			PrecipChance:  sql.NullInt64{Int64: d.chance, Valid: true},
		}); err != nil {
			t.Fatalf("insert forecast day %d: %v", d.offset, err)
		}
	}

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/partials/forecast", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	body := w.Body.String()
	// Week span is 10..30 (20°): day 0 (10..20) => left:0.0%;width:50.0%, day 1 (15..30) => left:25.0%;width:75.0%.
	for _, want := range []string{"5-Day Outlook", "left:0.0%;width:50.0%", "left:25.0%;width:75.0%", "80%", "Dry"} {
		if !strings.Contains(body, want) {
			t.Errorf("forecast partial missing %q; body=%s", want, body)
		}
	}
}

func TestSubpages_UseSharedPaletteTokens(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())

	for _, path := range []string{"/accuracy?weather=storm_day", "/data?weather=storm_day"} {
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != http.StatusOK {
			t.Fatalf("GET %s: expected 200, got %d", path, w.Code)
		}
		body := w.Body.String()
		if !strings.Contains(body, "--bg: #eceff3;") {
			t.Errorf("GET %s: expected storm_day watercolor palette --bg token", path)
		}
		if strings.Contains(body, "background: #0f0f1a") {
			t.Errorf("GET %s: still contains hardcoded dark #0f0f1a background", path)
		}
	}
}

func TestCurrentPartial_RendersZeroAndSubZeroValleyTemp(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		temp     float64
		wantHTML string
	}{
		{name: "zero degrees", temp: 0.0, wantHTML: `<div class="temp-now">0<span class="unit">°</span></div>`},
		{name: "sub-zero frost", temp: -2.4, wantHTML: `<div class="temp-now">-2<span class="unit">°</span></div>`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s, loc := setupTestStore(t)
			now := time.Date(2026, 7, 15, 7, 0, 0, 0, loc)
			if err := s.UpsertStation(models.Station{
				StationID:     "IWANDI23",
				Name:          "Wandiligong",
				Elevation:     386,
				ElevationTier: "valley_floor",
				IsPrimary:     true,
				Active:        true,
			}); err != nil {
				t.Fatalf("UpsertStation: %v", err)
			}
			insertObservation(t, s, "IWANDI23", now.Add(-5*time.Minute), tc.temp)

			srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
			srv.SetNowFunc(func() time.Time { return now })

			w := httptest.NewRecorder()
			srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/partials/current", nil))
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", w.Code)
			}
			if !strings.Contains(w.Body.String(), tc.wantHTML) {
				t.Errorf("body missing %q; got:\n%s", tc.wantHTML, w.Body.String())
			}
		})
	}
}

func TestAPICurrent_InversionUsesStationElevations(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name         string
		valleyElevs  []float64
		valleyTemps  []float64
		upperElev    float64
		upperTemp    float64
		wantActive   bool
		wantStrength float64
	}{
		{
			name:         "normal lapse rate is not an inversion",
			valleyElevs:  []float64{386, 313},
			valleyTemps:  []float64{20.0, 20.0},
			upperElev:    464,
			upperTemp:    19.25,
			wantActive:   false,
			wantStrength: (19.25 - 20.0) + ((464.0 - 349.5) / 1000.0 * 6.5),
		},
		{
			name:         "real inversion with Smoko elevation triggers above threshold",
			valleyElevs:  []float64{386, 313},
			valleyTemps:  []float64{4.0, 4.0},
			upperElev:    464,
			upperTemp:    5.5,
			wantActive:   true,
			wantStrength: 1.5 + ((464.0 - 349.5) / 1000.0 * 6.5),
		},
		{
			name:         "mild warming below threshold stays inactive",
			valleyElevs:  []float64{386, 313},
			valleyTemps:  []float64{4.0, 4.0},
			upperElev:    464,
			upperTemp:    5.0,
			wantActive:   false,
			wantStrength: 1.0 + ((464.0 - 349.5) / 1000.0 * 6.5),
		},
		{
			name:         "isothermal across large elevation delta is not an inversion",
			valleyElevs:  []float64{380},
			valleyTemps:  []float64{10.0},
			upperElev:    700,
			upperTemp:    10.0,
			wantActive:   false,
			wantStrength: (700.0 - 380.0) / 1000.0 * 6.5,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s, loc := setupTestStore(t)
			now := time.Date(2026, 7, 15, 6, 0, 0, 0, loc)
			for i, elev := range tc.valleyElevs {
				id := "IWANDI23"
				if i > 0 {
					id = "IBRIGH180"
				}
				if err := s.UpsertStation(models.Station{
					StationID:     id,
					Name:          id,
					Elevation:     elev,
					ElevationTier: "valley_floor",
					IsPrimary:     i == 0,
					Active:        true,
				}); err != nil {
					t.Fatalf("UpsertStation %s: %v", id, err)
				}
				insertObservation(t, s, id, now.Add(-5*time.Minute), tc.valleyTemps[i])
			}
			if err := s.UpsertStation(models.Station{
				StationID:     "ISMOKO2",
				Name:          "Smoko",
				Elevation:     tc.upperElev,
				ElevationTier: "upper",
				Active:        true,
			}); err != nil {
				t.Fatalf("UpsertStation ISMOKO2: %v", err)
			}
			insertObservation(t, s, "ISMOKO2", now.Add(-5*time.Minute), tc.upperTemp)

			srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
			srv.SetNowFunc(func() time.Time { return now })

			w := httptest.NewRecorder()
			srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/current", nil))
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", w.Code)
			}

			var resp struct {
				Inversion *api.InversionStatus `json:"Inversion"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if resp.Inversion == nil {
				t.Fatal("expected non-nil Inversion")
			}
			if resp.Inversion.Active != tc.wantActive {
				t.Errorf("Inversion.Active = %v, want %v (strength=%.3f)", resp.Inversion.Active, tc.wantActive, resp.Inversion.Strength)
			}
			if math.Abs(resp.Inversion.Strength-tc.wantStrength) > 1e-6 {
				t.Errorf("Inversion.Strength = %.4f, want %.4f", resp.Inversion.Strength, tc.wantStrength)
			}
		})
	}
}

func TestAPIUnifiedDailyRainAndZeroPrecipDisplay(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	if err := s.UpsertStation(models.Station{
		StationID:     "IWANDI23",
		Name:          "Wandiligong",
		Elevation:     386,
		ElevationTier: "valley_floor",
		IsPrimary:     true,
		Active:        true,
	}); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}

	now := time.Now().In(loc)
	todayDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	tomorrowDate := todayDate.AddDate(0, 0, 1)
	fetchedAt := now.UTC().Add(-10 * time.Minute).Truncate(time.Second)

	insertObservation(t, s, "IWANDI23", now.UTC().Add(-5*time.Minute), 16)

	// Today: BOM predicts 60% / 0-2mm rain while WU predicts 13% / 0mm.
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "wu",
		FetchedAt:     fetchedAt,
		ValidDate:     todayDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 26, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 11, Valid: true},
		PrecipChance:  sql.NullInt64{Int64: 13, Valid: true},
		PrecipAmount:  sql.NullFloat64{Float64: 0, Valid: true},
	})
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     fetchedAt,
		ValidDate:     todayDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 22, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 10, Valid: true},
		PrecipChance:  sql.NullInt64{Int64: 60, Valid: true},
		PrecipRange:   sql.NullString{String: "0 to 2 mm", Valid: true},
		PrecipAmount:  sql.NullFloat64{Float64: 2, Valid: true},
		LocationID:    sql.NullString{String: "r32wbd", Valid: true},
	})

	// Tomorrow: BOM dry day ("0 mm", 0% chance) — must omit precip_display in /api/widget.
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "wu",
		FetchedAt:     fetchedAt,
		ValidDate:     tomorrowDate,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 30, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 12, Valid: true},
		PrecipChance:  sql.NullInt64{Int64: 5, Valid: true},
	})
	insertForecastForLiveBOMTest(t, s, models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     fetchedAt,
		ValidDate:     tomorrowDate,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 27, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 13, Valid: true},
		PrecipChance:  sql.NullInt64{Int64: 0, Valid: true},
		PrecipRange:   sql.NullString{String: "0 mm", Valid: true},
		PrecipAmount:  sql.NullFloat64{Float64: 0, Valid: true},
		LocationID:    sql.NullString{String: "r32wbd", Valid: true},
	})

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	srv.SetNowFunc(func() time.Time { return now })

	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/widget", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("/api/widget status = %d, want 200", w.Code)
	}

	var widget api.WidgetResponse
	if err := json.Unmarshal(w.Body.Bytes(), &widget); err != nil {
		t.Fatalf("decode /api/widget: %v", err)
	}
	if widget.Today == nil {
		t.Fatal("expected Today payload")
	}
	if widget.Today.PrecipChance != 60 || widget.Today.PrecipDisplay != "0–2mm" {
		t.Fatalf("widget.Today rain = (%d%%, %q), want (60%%, %q)", widget.Today.PrecipChance, widget.Today.PrecipDisplay, "0–2mm")
	}
	if len(widget.Daily) < 2 {
		t.Fatalf("len(widget.Daily) = %d, want >= 2", len(widget.Daily))
	}
	// Day 1 (tomorrow) uses BOM max (27), WU min (12), BOM 0% chance, and empty PrecipDisplay (not "0 mm").
	day1 := widget.Daily[1]
	if day1.TempMax == nil || *day1.TempMax != 27 || day1.TempMin == nil || *day1.TempMin != 12 {
		t.Fatalf("day1 temps = (%v, %v), want (27, 12)", day1.TempMax, day1.TempMin)
	}
	if day1.PrecipChance == nil || *day1.PrecipChance != 0 {
		t.Fatalf("day1 precip_chance = %v, want 0", day1.PrecipChance)
	}
	if day1.PrecipDisplay != "" {
		t.Fatalf("day1 precip_display = %q, want empty on dry 0 mm day", day1.PrecipDisplay)
	}
}

func TestAPIHistoryDefaultsToPrimaryAndReferenceTierExcludedFromInversion(t *testing.T) {
	t.Parallel()

	s, loc := setupTestStore(t)
	now := time.Now().UTC().Truncate(time.Second)

	for _, st := range []models.Station{
		{StationID: "IWANDI25", Name: "Wandiligong (Primary)", Elevation: 386, ElevationTier: "valley_floor", IsPrimary: true, Active: true},
		{StationID: "IWANDI23", Name: "Wandiligong (WH26)", Elevation: 386, ElevationTier: "reference", IsPrimary: false, Active: true},
		{StationID: "ISMOKO2", Name: "Smoko", Elevation: 464, ElevationTier: "upper", IsPrimary: false, Active: true},
	} {
		if err := s.UpsertStation(st); err != nil {
			t.Fatalf("UpsertStation %s: %v", st.StationID, err)
		}
	}

	insertObservation(t, s, "IWANDI25", now.Add(-5*time.Minute), 10.0)
	insertObservation(t, s, "IWANDI23", now.Add(-5*time.Minute), 16.0)
	insertObservation(t, s, "ISMOKO2", now.Add(-5*time.Minute), 14.0)

	srv := api.NewServer(s, "8080", loc, nil, t.TempDir())
	srv.SetNowFunc(func() time.Time { return now })

	// /api/history without ?station= defaults to primary station (IWANDI25).
	histW := httptest.NewRecorder()
	srv.Handler().ServeHTTP(histW, httptest.NewRequest(http.MethodGet, "/api/history", nil))
	if histW.Code != http.StatusOK {
		t.Fatalf("/api/history status = %d, want 200", histW.Code)
	}
	var hist []models.Observation
	if err := json.Unmarshal(histW.Body.Bytes(), &hist); err != nil {
		t.Fatalf("decode /api/history: %v", err)
	}
	if len(hist) != 1 || hist[0].StationID != "IWANDI25" {
		t.Fatalf("/api/history = %+v, want 1 observation for IWANDI25", hist)
	}

	// /api/current keeps reference station IWANDI23 visible in AllStations,
	// but excludes it from ValleyTemp and Inversion averaging.
	curW := httptest.NewRecorder()
	srv.Handler().ServeHTTP(curW, httptest.NewRequest(http.MethodGet, "/api/current", nil))
	if curW.Code != http.StatusOK {
		t.Fatalf("/api/current status = %d, want 200", curW.Code)
	}
	var cur struct {
		ValleyTemp  float64              `json:"ValleyTemp"`
		Inversion   *api.InversionStatus `json:"Inversion"`
		AllStations []struct {
			Station models.Station `json:"Station"`
		} `json:"AllStations"`
	}
	if err := json.Unmarshal(curW.Body.Bytes(), &cur); err != nil {
		t.Fatalf("decode /api/current: %v", err)
	}
	if len(cur.AllStations) != 3 {
		t.Fatalf("len(AllStations) = %d, want 3 (including reference IWANDI23)", len(cur.AllStations))
	}
	if cur.AllStations[0].Station.StationID != "IWANDI25" {
		t.Fatalf("AllStations[0] = %q, want primary IWANDI25 first", cur.AllStations[0].Station.StationID)
	}
	if cur.ValleyTemp != 10.0 {
		t.Fatalf("ValleyTemp = %.1f, want 10.0 (unpolluted by reference IWANDI23 at 16.0)", cur.ValleyTemp)
	}
	if cur.Inversion == nil || !cur.Inversion.Active || cur.Inversion.ValleyAvg != 10.0 {
		t.Fatalf("Inversion = %+v, want active with ValleyAvg 10.0", cur.Inversion)
	}
}

func TestPrivacyAndSupportPages(t *testing.T) {
	st, loc := setupTestStore(t)
	srv := api.NewServer(st, "0", loc, nil, t.TempDir())
	h := srv.Handler()

	cases := []struct {
		path     string
		contains []string
	}{
		{
			path:     "/privacy",
			contains: []string{"Privacy Policy", "device_id", "90 days of inactivity", "lachlan@ljd.cc"},
		},
		{
			path:     "/support",
			contains: []string{"WandiWeather Support", "lachlan@ljd.cc", "Bureau of Meteorology", "VicEmergency", "unofficial"},
		},
	}

	for _, tc := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d, want 200", tc.path, rec.Code)
		}
		body := rec.Body.String()
		for _, want := range tc.contains {
			if !strings.Contains(body, want) {
				t.Errorf("GET %s missing %q", tc.path, want)
			}
		}
	}
}

func TestFaviconAndTouchIconAssets(t *testing.T) {
	st, loc := setupTestStore(t)
	srv := api.NewServer(st, "0", loc, nil, t.TempDir())
	h := srv.Handler()

	pngMagic := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	icoMagic := []byte{0x00, 0x00, 0x01, 0x00}

	assets := []struct {
		path        string
		contentType string
		prefix      []byte
	}{
		{path: "/favicon.svg", contentType: "image/svg+xml", prefix: []byte("<svg")},
		{path: "/favicon.ico", contentType: "image/x-icon", prefix: icoMagic},
		{path: "/favicon-32x32.png", contentType: "image/png", prefix: pngMagic},
		{path: "/apple-touch-icon.png", contentType: "image/png", prefix: pngMagic},
	}

	for _, asset := range assets {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, asset.path, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d, want 200", asset.path, rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); got != asset.contentType {
			t.Errorf("GET %s Content-Type = %q, want %q", asset.path, got, asset.contentType)
		}
		if got := rec.Header().Get("Cache-Control"); got == "" {
			t.Errorf("GET %s missing Cache-Control header", asset.path)
		}
		if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Errorf("GET %s X-Content-Type-Options = %q, want nosniff", asset.path, got)
		}
		if !bytes.HasPrefix(rec.Body.Bytes(), asset.prefix) {
			t.Errorf("GET %s body does not start with expected magic prefix", asset.path)
		}

		headRec := httptest.NewRecorder()
		h.ServeHTTP(headRec, httptest.NewRequest(http.MethodHead, asset.path, nil))
		if headRec.Code != http.StatusOK {
			t.Errorf("HEAD %s status = %d, want 200", asset.path, headRec.Code)
		}
		if headRec.Body.Len() != 0 {
			t.Errorf("HEAD %s body len = %d, want 0", asset.path, headRec.Body.Len())
		}

		postRec := httptest.NewRecorder()
		h.ServeHTTP(postRec, httptest.NewRequest(http.MethodPost, asset.path, nil))
		if postRec.Code != http.StatusMethodNotAllowed {
			t.Errorf("POST %s status = %d, want 405", asset.path, postRec.Code)
		}
		if got := postRec.Header().Get("Allow"); got != "GET, HEAD" {
			t.Errorf("POST %s Allow = %q, want %q", asset.path, got, "GET, HEAD")
		}
	}

	wantLinks := []string{
		`href="/favicon.svg"`,
		`href="/favicon-32x32.png"`,
		`href="/favicon.ico"`,
		`href="/apple-touch-icon.png"`,
	}
	for _, page := range []string{"/", "/accuracy", "/data", "/privacy", "/support"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, page, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d, want 200", page, rec.Code)
		}
		body := rec.Body.String()
		for _, link := range wantLinks {
			if !strings.Contains(body, link) {
				t.Errorf("GET %s missing icon link %s", page, link)
			}
		}
	}
}
