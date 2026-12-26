package api

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"html"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"

	_ "modernc.org/sqlite"
)

func TestAPIWidget_ReturnsFlatPayload(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}

	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	now := time.Now().In(loc)

	// Stations: valley floor + upper (for inversion).
	if err := st.UpsertStation(models.Station{
		StationID:     "IWANDI23",
		Name:          "Wandiligong",
		Elevation:     380,
		ElevationTier: "valley_floor",
		IsPrimary:     true,
		Active:        true,
	}); err != nil {
		t.Fatalf("UpsertStation valley: %v", err)
	}
	if err := st.UpsertStation(models.Station{
		StationID:     "IHARRI6",
		Name:          "Harrietville Upper",
		Elevation:     700,
		ElevationTier: "upper",
		Active:        true,
	}); err != nil {
		t.Fatalf("UpsertStation upper: %v", err)
	}

	// Observations showing a clear temperature inversion (valley 4.2°C, upper 10.8°C) and light rain.
	if err := st.InsertObservation(models.Observation{
		StationID:   "IWANDI23",
		ObservedAt:  now.Add(-5 * time.Minute).UTC(),
		Temp:        sql.NullFloat64{Float64: 4.2, Valid: true},
		Humidity:    sql.NullInt64{Int64: 88, Valid: true},
		WindSpeed:   sql.NullFloat64{Float64: 8.5, Valid: true},
		WindDir:     sql.NullInt64{Int64: 315, Valid: true},
		PrecipRate:  sql.NullFloat64{Float64: 1.4, Valid: true},
		PrecipTotal: sql.NullFloat64{Float64: 3.2, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation valley: %v", err)
	}
	if err := st.InsertObservation(models.Observation{
		StationID:  "IHARRI6",
		ObservedAt: now.Add(-5 * time.Minute).UTC(),
		Temp:       sql.NullFloat64{Float64: 10.8, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation upper: %v", err)
	}

	// Air quality reading.
	if _, err := st.UpsertAirQualityReadings([]ecowitt.AirQualityReading{{
		ObservedAt:     now.Add(-4 * time.Minute).UTC(),
		PM25:           28.5,
		RealTimeAQI:    86,
		HasRealTimeAQI: true,
		Category:       "Moderate",
		CategoryClass:  "moderate",
		SourceFieldKey: "pm25_ch1",
	}}); err != nil {
		t.Fatalf("UpsertAirQualityReadings: %v", err)
	}

	// Fire danger.
	if err := st.UpsertFireDanger(emergency.FireDangerForecast{
		Date:         time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC),
		Rating:       emergency.RatingHigh,
		TotalFireBan: true,
		District:     "North East",
	}, now.UTC()); err != nil {
		t.Fatalf("UpsertFireDanger: %v", err)
	}

	// Active alert.
	if err := st.UpsertAlert(emergency.Alert{
		ID:       "alert-1",
		Category: "Fire",
		Name:     "Watch & Act",
		Status:   "Going",
		Location: "Bright",
		Distance: 6.4,
		Severity: emergency.SeverityWatchAct,
		Created:  now.Add(-10 * time.Minute).UTC(),
		Updated:  now.Add(-2 * time.Minute).UTC(),
		Headline: "Bushfire near Bright",
		URL:      "https://emergency.vic.gov.au/respond/",
	}, now.UTC()); err != nil {
		t.Fatalf("UpsertAlert: %v", err)
	}

	// Seed 2 Open-Meteo ECMWF hourly forecast points.
	for i := range 2 {
		start := now.UTC().Truncate(time.Hour).Add(time.Duration(i) * time.Hour)
		if err := st.InsertForecastPeriod(models.ForecastPeriod{
			Source:        "open_meteo_ecmwf_ifs",
			FetchedAt:     now.Add(-15 * time.Minute).UTC(),
			ValidDate:     time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC),
			DayOfForecast: 0,
			Period:        "hourly",
			PeriodStart:   start,
			PeriodEnd:     start.Add(time.Hour),
			LocationID:    sql.NullString{String: "-36.794,146.977", Valid: true},
			RawPeriodKey:  start.Format(time.RFC3339),
			Components: []models.ForecastComponent{
				{Metric: models.ForecastMetricTemperature, Value: sql.NullFloat64{Float64: 6.0 + float64(i), Valid: true}, Unit: sql.NullString{String: models.ForecastUnitCelsius, Valid: true}},
				{Metric: models.ForecastMetricPrecipChance, Value: sql.NullFloat64{Float64: 65, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitPercent, Valid: true}},
			},
		}); err != nil {
			t.Fatalf("InsertForecastPeriod %d: %v", i, err)
		}
	}

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }

	// Invalid hours returns 400.
	badReq := httptest.NewRequest(http.MethodGet, "/api/widget?hours=0", nil)
	badW := httptest.NewRecorder()
	srv.Handler().ServeHTTP(badW, badReq)
	if badW.Code != http.StatusBadRequest {
		t.Fatalf("GET /api/widget?hours=0 status = %d, want 400", badW.Code)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/widget?hours=12", nil)
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/widget status = %d, want 200, body=%s", w.Code, w.Body.String())
	}

	var got WidgetResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode /api/widget: %v", err)
	}

	if got.Location != "Wandiligong" {
		t.Fatalf("location = %q, want Wandiligong", got.Location)
	}
	if got.Current.Temp == nil || *got.Current.Temp != 4.2 {
		t.Fatalf("current.temp = %v, want 4.2", got.Current.Temp)
	}
	if !got.Current.IsRaining || got.Current.PrecipRate == nil || *got.Current.PrecipRate != 1.4 {
		t.Fatalf("expected active rain rate 1.4, got %+v", got.Current)
	}
	if got.Current.WindDir != "NW" {
		t.Fatalf("wind_dir = %q, want NW", got.Current.WindDir)
	}
	if got.Inversion == nil || !got.Inversion.Active || len(got.Inversion.Stations) != 2 {
		t.Fatalf("inversion = %+v, want active with 2 stations", got.Inversion)
	}
	if got.AirQuality == nil || got.AirQuality.PM25 != 28.5 || got.AirQuality.AQI == nil || *got.AirQuality.AQI != 86 {
		t.Fatalf("air_quality = %+v, want PM2.5 28.5 / AQI 86", got.AirQuality)
	}
	if got.FireDanger == nil || !got.FireDanger.TotalFireBan || got.FireDanger.Rating != string(emergency.RatingHigh) {
		t.Fatalf("fire_danger = %+v, want %s + TFB", got.FireDanger, emergency.RatingHigh)
	}
	if len(got.Alerts) != 1 || !got.Alerts[0].Urgent {
		t.Fatalf("alerts = %+v, want 1 urgent alert", got.Alerts)
	}
	if len(got.Hourly) != 2 {
		t.Fatalf("hourly len = %d, want 2", len(got.Hourly))
	}
	if got.Condition.SFSymbol == "" || got.Palette.Background == "" || got.ImageURL == "" {
		t.Fatalf("missing visual metadata: condition=%+v palette=%+v image_url=%q", got.Condition, got.Palette, got.ImageURL)
	}
}

func TestWeatherImage_ResizedJPEGAndCacheKey(t *testing.T) {
	t.Parallel()

	srv := setupImageTestServer(t, nil)
	now := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	srv.now = func() time.Time { return now }

	// Seed a real 1536x1024 PNG in the cache for clear_cool_day.
	img := image.NewRGBA(image.Rect(0, 0, 1536, 1024))
	img.Set(0, 0, color.RGBA{R: 120, G: 160, B: 200, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	cond := forecast.ConditionWithTimeAndSmoke(forecast.ConditionClearCool, forecast.TimeDay, forecast.SmokeClear)
	if err := srv.imageCache.Set(cond, buf.Bytes()); err != nil {
		t.Fatalf("seed cache: %v", err)
	}

	// Bad width returns 400.
	badW := httptest.NewRecorder()
	srv.handleWeatherImage(badW, httptest.NewRequest(http.MethodGet, "/weather-image?w=50", nil))
	if badW.Code != http.StatusBadRequest {
		t.Fatalf("w=50 status = %d, want 400", badW.Code)
	}

	// Valid resized JPEG with matching k returns cacheable 640x427 JPEG.
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/weather-image?weather=clear_cool_day&w=600&format=jpg&k="+string(cond), nil)
	srv.handleWeatherImage(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", w.Code)
	}
	if got := w.Header().Get("Content-Type"); got != "image/jpeg" {
		t.Fatalf("Content-Type = %q, want image/jpeg", got)
	}
	if got := w.Header().Get("Cache-Control"); got != "public, max-age=3600" {
		t.Fatalf("Cache-Control = %q, want public, max-age=3600", got)
	}

	cfg, format, err := image.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
	if err != nil {
		t.Fatalf("DecodeConfig: %v", err)
	}
	if format != "jpeg" || cfg.Width != 640 || cfg.Height != 427 {
		t.Fatalf("got %s %dx%d, want jpeg 640x427 (snapped from 600)", format, cfg.Width, cfg.Height)
	}
}

type countingAirQualityProvider struct {
	calls   int
	reading *ecowitt.AirQualityReading
}

func (c *countingAirQualityProvider) CurrentAirQuality() (*ecowitt.AirQualityReading, error) {
	c.calls++
	return c.reading, nil
}

func TestAPIWidget_FetchesLiveAirQualityOnce(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	provider := &countingAirQualityProvider{
		reading: &ecowitt.AirQualityReading{
			ObservedAt:     now.Add(-2 * time.Minute),
			PM25:           42,
			RealTimeAQI:    117,
			HasRealTimeAQI: true,
			Category:       "Poor",
			CategoryClass:  "poor",
		},
	}

	srv := setupImageTestServer(t, provider)
	srv.now = func() time.Time { return now }

	w := httptest.NewRecorder()
	srv.handleAPIWidget(w, httptest.NewRequest(http.MethodGet, "/api/widget", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", w.Code)
	}
	if provider.calls != 1 {
		t.Fatalf("CurrentAirQuality called %d times, want 1", provider.calls)
	}
}

func TestCurrentAirQualityDisabled(t *testing.T) {
	t.Setenv("DISABLE_CURRENT_AIR_QUALITY", "1")
	now := time.Date(2026, 12, 23, 9, 40, 0, 0, time.UTC)
	reading := ecowitt.AirQualityReading{ObservedAt: now.Add(-time.Minute), PM25: 408, RealTimeAQI: 439, HasRealTimeAQI: true}
	provider := &countingAirQualityProvider{reading: &reading}
	srv := setupImageTestServer(t, provider)
	srv.now = func() time.Time { return now }
	if _, err := srv.store.UpsertAirQualityReadings([]ecowitt.AirQualityReading{reading}); err != nil {
		t.Fatal(err)
	}

	w := httptest.NewRecorder()
	srv.handleAPIWidget(w, httptest.NewRequest(http.MethodGet, "/api/widget", nil))
	if w.Code != http.StatusOK || bytes.Contains(w.Body.Bytes(), []byte(`"air_quality"`)) {
		t.Errorf("widget status %d, want 200 without air_quality", w.Code)
	}
	if srv.CurrentNow().Smoke != forecast.SmokeClear || srv.PrewarmNow().Smoke != forecast.SmokeClear {
		t.Error("current or prewarmed banner still uses sensor smoke")
	}
	if provider.calls != 0 {
		t.Errorf("live provider called %d times", provider.calls)
	}
	w = httptest.NewRecorder()
	srv.handleAPIAirQuality(w, httptest.NewRequest(http.MethodGet, "/api/air-quality", nil))
	var history []ecowitt.AirQualityReading
	if err := json.Unmarshal(w.Body.Bytes(), &history); err != nil || len(history) != 1 || history[0].PM25 != 408 {
		t.Errorf("expected sensor sample in history, got %s", w.Body.String())
	}
}

func TestAPIWidget_IncludesLiveAndForecastUV(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}

	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	// Use a deterministic daytime timestamp on today's Melbourne date so
	// GetLatestForecasts (which filters >= today) and GetTodayStatsExtended both match.
	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 13, 30, 0, 0, loc)
	todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)

	if err := st.UpsertStation(models.Station{
		StationID:     "IWANDI25",
		Name:          "Wandiligong (Primary)",
		Elevation:     386,
		ElevationTier: "valley_floor",
		IsPrimary:     true,
		Active:        true,
	}); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}

	// Earlier peak UV and current live UV on IWANDI25.
	earlierTime := now.Add(-30 * time.Minute)
	if err := st.InsertObservation(models.Observation{
		StationID:  "IWANDI25",
		ObservedAt: earlierTime.UTC(),
		Temp:       sql.NullFloat64{Float64: 24.0, Valid: true},
		UV:         sql.NullFloat64{Float64: 9.4, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation peak: %v", err)
	}
	if err := st.InsertObservation(models.Observation{
		StationID:  "IWANDI25",
		ObservedAt: now.Add(-5 * time.Minute).UTC(),
		Temp:       sql.NullFloat64{Float64: 22.5, Valid: true},
		UV:         sql.NullFloat64{Float64: 5.2, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation latest: %v", err)
	}

	// BOM daily forecasts for today and tomorrow with UV peak and protection window.
	uvStart := time.Date(now.Year(), now.Month(), now.Day(), 8, 40, 0, 0, loc).UTC()
	uvEnd := time.Date(now.Year(), now.Month(), now.Day(), 17, 20, 0, 0, loc).UTC()
	if err := st.InsertForecast(models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     now.Add(-1 * time.Hour).UTC(),
		ValidDate:     todayDate,
		DayOfForecast: 0,
		TempMax:       sql.NullFloat64{Float64: 29, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 12, Valid: true},
		UVMax:         sql.NullFloat64{Float64: 12, Valid: true},
		UVCategory:    sql.NullString{String: "extreme", Valid: true},
		UVStartTime:   sql.NullTime{Time: uvStart, Valid: true},
		UVEndTime:     sql.NullTime{Time: uvEnd, Valid: true},
		LocationID:    sql.NullString{String: models.LocationBOMWandiligong, Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast today: %v", err)
	}
	if err := st.InsertForecast(models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     now.Add(-1 * time.Hour).UTC(),
		ValidDate:     todayDate.AddDate(0, 0, 1),
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 27, Valid: true},
		TempMin:       sql.NullFloat64{Float64: 11, Valid: true},
		UVMax:         sql.NullFloat64{Float64: 11, Valid: true},
		UVCategory:    sql.NullString{String: "extreme", Valid: true},
		LocationID:    sql.NullString{String: models.LocationBOMWandiligong, Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast tomorrow: %v", err)
	}

	// Realistic open_meteo_ecmwf_ifs hourly period (no hourly UV ingested yet).
	hourStart := now.UTC().Truncate(time.Hour)
	if err := st.InsertForecastPeriod(models.ForecastPeriod{
		Source:        "open_meteo_ecmwf_ifs",
		FetchedAt:     now.Add(-15 * time.Minute).UTC(),
		ValidDate:     todayDate,
		DayOfForecast: 0,
		Period:        "hourly",
		PeriodStart:   hourStart,
		PeriodEnd:     hourStart.Add(time.Hour),
		LocationID:    sql.NullString{String: "-36.794,146.977", Valid: true},
		RawPeriodKey:  hourStart.Format(time.RFC3339),
		Components: []models.ForecastComponent{
			{Metric: models.ForecastMetricTemperature, Value: sql.NullFloat64{Float64: 23.0, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitCelsius, Valid: true}},
		},
	}); err != nil {
		t.Fatalf("InsertForecastPeriod: %v", err)
	}

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }

	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/widget?hours=12", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/widget status = %d, want 200, body=%s", w.Code, w.Body.String())
	}

	var got WidgetResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode /api/widget: %v", err)
	}

	if got.Current.UV == nil || *got.Current.UV != 5.2 {
		t.Fatalf("current.uv = %v, want 5.2", got.Current.UV)
	}
	if got.Today == nil {
		t.Fatalf("today is nil")
	}
	if got.Today.ObservedMaxUV == nil || *got.Today.ObservedMaxUV != 9.4 {
		t.Fatalf("today.observed_max_uv = %v, want 9.4", got.Today.ObservedMaxUV)
	}
	if got.Today.ObservedMaxUVTime == "" {
		t.Fatalf("today.observed_max_uv_time is empty")
	}
	if got.Today.ForecastUVMax == nil || *got.Today.ForecastUVMax != 12 {
		t.Fatalf("today.forecast_uv_max = %v, want 12", got.Today.ForecastUVMax)
	}
	if got.Today.UVCategory != "extreme" {
		t.Fatalf("today.uv_category = %q, want extreme", got.Today.UVCategory)
	}
	if got.Today.UVStartTime == nil || !got.Today.UVStartTime.Equal(uvStart) {
		t.Fatalf("today.uv_start_time = %v, want %v", got.Today.UVStartTime, uvStart)
	}
	if got.Today.UVEndTime == nil || !got.Today.UVEndTime.Equal(uvEnd) {
		t.Fatalf("today.uv_end_time = %v, want %v", got.Today.UVEndTime, uvEnd)
	}
	if len(got.Hourly) != 1 || got.Hourly[0].UV != nil {
		t.Fatalf("hourly[0].uv = %+v, want nil (ECMWF does not ingest hourly UV yet)", got.Hourly)
	}
	if len(got.Daily) < 2 || got.Daily[0].UVMax == nil || *got.Daily[0].UVMax != 12 || got.Daily[1].UVMax == nil || *got.Daily[1].UVMax != 11 {
		t.Fatalf("daily UV = %+v, want today=12 tomorrow=11", got.Daily)
	}
}

// Regression: on 2026-12-06 the hero and widget label showed BOM's "Partly
// cloudy" all day while the condition key and icon said clear. The label must
// describe the current condition, and forecast wording stays on the Today card.
func TestCurrentConditionLabel_MatchesIconNotForecastText(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}
	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 13, 0, 0, 0, loc)
	todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)

	if err := st.UpsertStation(models.Station{
		StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
		ElevationTier: "valley_floor", IsPrimary: true, Active: true,
	}); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}
	if err := st.InsertObservation(models.Observation{
		StationID:  "IWANDI25",
		ObservedAt: now.Add(-5 * time.Minute).UTC(),
		Temp:       sql.NullFloat64{Float64: 27.4, Valid: true},
		Humidity:   sql.NullInt64{Int64: 30, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation: %v", err)
	}
	for _, fc := range []models.Forecast{
		{Source: "wu", Narrative: sql.NullString{String: "Partly cloudy. Highs 29 to 31C and lows 12 to 14C.", Valid: true}, PrecipChanceDay: sql.NullInt64{Int64: 10, Valid: true}},
		{Source: "bom_daily_api", Narrative: sql.NullString{String: "Partly cloudy.", Valid: true}, LocationID: sql.NullString{String: "r32wbd", Valid: true}},
	} {
		fc.FetchedAt = now.Add(-1 * time.Hour).UTC()
		fc.ValidDate = todayDate
		fc.TempMax = sql.NullFloat64{Float64: 30, Valid: true}
		fc.TempMin = sql.NullFloat64{Float64: 13, Valid: true}
		if err := st.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast %s: %v", fc.Source, err)
		}
	}

	// BOM's hourly forecast for this hour is the sky now.
	insertBOMHours(t, st, now, []bomHour{{"sunny", 0, 30}, {"sunny", 0, 31}})

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }

	got := getWidget(t, srv)
	if got.Condition.Base != string(forecast.ConditionClearWarm) || got.Condition.SFSymbol != "sun.max.fill" {
		t.Fatalf("condition = %+v, want clear_warm with sun.max.fill", got.Condition)
	}
	if got.Condition.Label != "Clear & Warm" {
		t.Fatalf("condition.label = %q, want %q", got.Condition.Label, "Clear & Warm")
	}
	// The afternoon card describes the rest of today: forecast wording, the
	// high, and no low (it was this morning).
	if got.Today == nil || got.Today.Narrative != "Partly cloudy. High 30°C." || got.Today.Period != "rest_of_today" || got.Today.PeriodLabel != "Rest of today" {
		t.Fatalf("today = %+v, want rest of today with forecast wording", got.Today)
	}

	// Control: when BOM's hour turns partly cloudy, so does the condition.
	insertBOMHours(t, st, now.Add(time.Minute), []bomHour{{"partly_cloudy", 0, 30}})
	if got := getWidget(t, srv); got.Condition.Base != string(forecast.ConditionPartlyCloudy) || got.Condition.Label != "Partly Cloudy" {
		t.Fatalf("condition = %+v, want partly_cloudy from the current BOM hour", got.Condition)
	}
	insertBOMHours(t, st, now.Add(2*time.Minute), []bomHour{{"sunny", 0, 30}})

	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/partials/current", nil))
	body := w.Body.String()
	if !strings.Contains(body, `<div class="hero-cond-main">Clear &amp; Warm</div>`) {
		t.Fatalf("hero label missing Clear & Warm:\n%s", body)
	}
}

// Regression: at 4:30 PM on 2026-12-06 WU's refetched day-0 narrative was the
// night part, "Showers late at night. Low 16°C." with no max, and the hero and
// widget said "Light Rain" with cloud.drizzle.fill while IWANDI25 read 36°,
// 22% RH and no rain. Forecast text must not produce current rain, only a
// fresh station reading may, and the banner request must resolve the same
// condition as the widget's key.
func TestCurrentCondition_ForecastShowersDryStation(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name      string
		obsAge    time.Duration
		rainRate  float64
		wantBase  forecast.WeatherCondition
		wantLabel string
	}{
		{"dry station", 5 * time.Minute, 0, forecast.ConditionHot, "Hot"},
		{"station raining", 5 * time.Minute, 1.2, forecast.ConditionLightRain, "Light Rain"},
		// A stale station gives no current temperature or rain; with no
		// current BOM hour either, the condition falls back to clear and cool.
		{"stale station rain", 90 * time.Minute, 3, forecast.ConditionClearCool, "Clear & Cool"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			db, err := sql.Open("sqlite", ":memory:")
			if err != nil {
				t.Fatalf("open db: %v", err)
			}
			defer db.Close()

			loc, err := time.LoadLocation("Australia/Melbourne")
			if err != nil {
				t.Fatalf("load tz: %v", err)
			}
			st := store.New(db, loc)
			if err := st.Migrate(); err != nil {
				t.Fatalf("migrate: %v", err)
			}

			y, m, d := time.Now().In(loc).Date()
			now := time.Date(y, m, d, 16, 30, 0, 0, loc)
			todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)

			if err := st.UpsertStation(models.Station{
				StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
				ElevationTier: "valley_floor", IsPrimary: true, Active: true,
			}); err != nil {
				t.Fatalf("UpsertStation: %v", err)
			}
			if err := st.InsertObservation(models.Observation{
				StationID:      "IWANDI25",
				ObservedAt:     now.Add(-tt.obsAge).UTC(),
				Temp:           sql.NullFloat64{Float64: 36, Valid: true},
				Humidity:       sql.NullInt64{Int64: 22, Valid: true},
				PrecipRate:     sql.NullFloat64{Float64: tt.rainRate, Valid: true},
				PrecipTotal:    sql.NullFloat64{Float64: 0, Valid: true},
				SolarRadiation: sql.NullFloat64{Float64: 636, Valid: true},
			}); err != nil {
				t.Fatalf("InsertObservation: %v", err)
			}
			if err := st.InsertForecast(models.Forecast{
				Source:    "wu",
				FetchedAt: now.Add(-10 * time.Minute).UTC(),
				ValidDate: todayDate,
				Narrative: sql.NullString{String: "Showers late at night. Low 16°C.", Valid: true},
				TempMin:   sql.NullFloat64{Float64: 16, Valid: true},
				// WU has dropped the day part; only the night part remains.
				PrecipChanceNight: sql.NullInt64{Int64: 46, Valid: true},
			}); err != nil {
				t.Fatalf("InsertForecast: %v", err)
			}

			srv := NewServer(st, "8080", loc, nil, t.TempDir())
			srv.now = func() time.Time { return now }

			w := httptest.NewRecorder()
			srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/widget", nil))
			if w.Code != http.StatusOK {
				t.Fatalf("GET /api/widget status = %d, body=%s", w.Code, w.Body.String())
			}
			var got WidgetResponse
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode /api/widget: %v", err)
			}
			if got.Condition.Base != string(tt.wantBase) || got.Condition.Label != tt.wantLabel {
				t.Fatalf("condition = %+v, want %s / %s", got.Condition, tt.wantBase, tt.wantLabel)
			}
			raining := tt.wantBase == forecast.ConditionLightRain
			if hasRain := strings.Contains(got.Condition.SFSymbol, "rain") || strings.Contains(got.Condition.SFSymbol, "drizzle"); hasRain != raining {
				t.Fatalf("sf_symbol = %q, want rain symbol = %v", got.Condition.SFSymbol, raining)
			}
			// WU's day-0 narrative is its night text, which doesn't describe
			// the rest of today.
			if got.Today == nil || got.Today.Period != "rest_of_today" || strings.Contains(got.Today.Narrative, "Showers") {
				t.Fatalf("today = %+v, want rest of today without WU's night text", got.Today)
			}

			// The banner handler resolves the condition on its own; with the
			// widget's key seeded, a matching request is served as cacheable.
			if err := srv.imageCache.Set(forecast.WeatherCondition(got.Condition.Key), []byte("png")); err != nil {
				t.Fatalf("seed cache: %v", err)
			}
			w = httptest.NewRecorder()
			srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/weather-image?k="+got.Condition.Key, nil))
			if cc := w.Header().Get("Cache-Control"); w.Code != http.StatusOK || cc != "public, max-age=3600" {
				t.Fatalf("weather-image status=%d Cache-Control=%q, want the widget key to match the banner condition", w.Code, cc)
			}

			w = httptest.NewRecorder()
			srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/partials/current", nil))
			if body := w.Body.String(); !strings.Contains(body, `<div class="hero-cond-main">`+html.EscapeString(tt.wantLabel)+`</div>`) {
				t.Fatalf("hero label missing %s:\n%s", tt.wantLabel, body)
			}
		})
	}
}

// Regression: at 9:33 PM on 2026-12-06 the label read "Hot" (hot_night) at
// 19° because the day's 36° max picked the warmth all evening, and the Today
// card still said "High 33°". Now warmth comes from the current temperature,
// a clear night reads "Clear", and the card describes tonight.
func TestCurrentCondition_EveningAfterHotDay(t *testing.T) {
	t.Parallel()

	st, loc := newMelbourneStore(t)
	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 21, 30, 0, 0, loc)
	todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	tomorrowDate := todayDate.AddDate(0, 0, 1)

	if err := st.UpsertStation(models.Station{
		StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
		ElevationTier: "valley_floor", IsPrimary: true, Active: true,
	}); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}
	for _, obs := range []struct {
		at   time.Time
		temp float64
	}{
		{time.Date(y, m, d, 16, 30, 0, 0, loc), 36},
		{now.Add(-3 * time.Minute), 19},
	} {
		if err := st.InsertObservation(models.Observation{
			StationID:  "IWANDI25",
			ObservedAt: obs.at.UTC(),
			Temp:       sql.NullFloat64{Float64: obs.temp, Valid: true},
			PrecipRate: sql.NullFloat64{Float64: 0, Valid: true},
		}); err != nil {
			t.Fatalf("InsertObservation: %v", err)
		}
	}
	for _, fc := range []models.Forecast{
		{Source: "wu", ValidDate: todayDate, DayOfForecast: 0, TempMax: sql.NullFloat64{Float64: 33, Valid: true}, TempMin: sql.NullFloat64{Float64: 10, Valid: true},
			Narrative: sql.NullString{String: "Showers late at night. Low 16°C.", Valid: true}},
		{Source: "bom_daily_api", ValidDate: todayDate, DayOfForecast: 0, TempMax: sql.NullFloat64{Float64: 33, Valid: true},
			Narrative: sql.NullString{String: "Partly cloudy.", Valid: true}, LocationID: sql.NullString{String: "r32wbd", Valid: true}},
		{Source: "wu", ValidDate: tomorrowDate, DayOfForecast: 1, TempMax: sql.NullFloat64{Float64: 24, Valid: true}, TempMin: sql.NullFloat64{Float64: 8, Valid: true},
			Narrative: sql.NullString{String: "Showers early. Highs 19 to 21C.", Valid: true}},
		{Source: "bom_daily_api", ValidDate: tomorrowDate, DayOfForecast: 1, TempMax: sql.NullFloat64{Float64: 22, Valid: true}, TempMin: sql.NullFloat64{Float64: 12, Valid: true},
			Narrative: sql.NullString{String: "Medium chance of showers in the early morning.", Valid: true}, LocationID: sql.NullString{String: "r32wbd", Valid: true}},
	} {
		fc.FetchedAt = now.Add(-30 * time.Minute).UTC()
		if err := st.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast %s: %v", fc.Source, err)
		}
	}
	// BOM's hourly forecast at 9:45 PM on Dec 6, from 9 PM to 5 AM.
	insertBOMHours(t, st, now, []bomHour{
		{"mostly_sunny", 5, 27}, {"mostly_sunny", 5, 26},
		{"cloudy", 10, 25}, {"cloudy", 10, 25}, {"cloudy", 10, 25},
		{"shower", 60, 24}, {"shower", 60, 23}, {"shower", 60, 21}, {"shower", 50, 21},
		{"shower", 50, 17},
	})

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }

	got := getWidget(t, srv)
	if got.Condition.Key != "clear_cool_night_clear" || got.Condition.Label != "Clear" || got.Condition.SFSymbol != "moon.stars.fill" {
		t.Fatalf("condition = %+v, want clear_cool_night_clear / Clear / moon.stars.fill", got.Condition)
	}

	today := got.Today
	if today == nil || today.Period != "tonight" || today.PeriodLabel != "Tonight" {
		t.Fatalf("today = %+v, want the tonight period", today)
	}
	if today.Narrative != "Tonight: cloudy. Showers likely after midnight. Low 8°C." {
		t.Fatalf("today.narrative = %q", today.Narrative)
	}
	// Tonight's low and tomorrow's high match tomorrow in the 5-day outlook.
	if len(got.Daily) < 2 || got.Daily[1].TempMin == nil || got.Daily[1].TempMax == nil {
		t.Fatalf("daily = %+v, want tomorrow", got.Daily)
	}
	if today.TonightLow == nil || *today.TonightLow != *got.Daily[1].TempMin || today.TomorrowHigh == nil || *today.TomorrowHigh != *got.Daily[1].TempMax || *today.TomorrowHigh != 22 {
		t.Fatalf("tonight_low/tomorrow_high = %v/%v, want tomorrow's %v/%v", today.TonightLow, today.TomorrowHigh, *got.Daily[1].TempMin, *got.Daily[1].TempMax)
	}
	if today.PeriodPrecipChance == nil || *today.PeriodPrecipChance != 60 {
		t.Fatalf("period_precip_chance = %v, want 60", today.PeriodPrecipChance)
	}
	// Today's own high and low stay in forecast_max/forecast_min for old apps.
	if today.ForecastMax == nil || *today.ForecastMax != 36 {
		t.Fatalf("forecast_max = %v, want today's 36", today.ForecastMax)
	}

	// The banner resolves the same key on its own.
	if err := srv.imageCache.Set(forecast.WeatherCondition(got.Condition.Key), []byte("png")); err != nil {
		t.Fatalf("seed cache: %v", err)
	}
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/weather-image?k="+got.Condition.Key, nil))
	if cc := w.Header().Get("Cache-Control"); w.Code != http.StatusOK || cc != "public, max-age=3600" {
		t.Fatalf("weather-image status=%d Cache-Control=%q, want the widget key to match the banner condition", w.Code, cc)
	}

	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/partials/current", nil))
	body := w.Body.String()
	for _, want := range []string{
		`<div class="hero-cond-main">Clear</div>`,
		`</svg>Tonight</span>`,
		`Tonight: cloudy. Showers likely after midnight. Low 8°C.`,
		`<span class="range-value low">8°</span>`,
		`<span class="range-label">Low tonight</span>`,
		`<span class="range-value high">22°</span>`,
		`<span class="range-label">High tomorrow</span>`,
		`<span class="range-label">Rain tonight</span>`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("current partial missing %q:\n%s", want, body)
		}
	}
}

func newMelbourneStore(t *testing.T) (*store.Store, *time.Location) {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}
	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return st, loc
}

type bomHour struct {
	icon   string
	chance int
	temp   float64
}

// insertBOMHours stores a BOM hourly fetch made at fetchedAt, one hour per
// entry starting at fetchedAt's hour.
func insertBOMHours(t *testing.T, st *store.Store, fetchedAt time.Time, hours []bomHour) {
	t.Helper()
	start := fetchedAt.UTC().Truncate(time.Hour)
	for i, h := range hours {
		periodStart := start.Add(time.Duration(i) * time.Hour)
		if err := st.InsertForecastPeriod(models.ForecastPeriod{
			Source:       "bom_hourly_api",
			FetchedAt:    fetchedAt.UTC(),
			ValidDate:    time.Date(periodStart.Year(), periodStart.Month(), periodStart.Day(), 0, 0, 0, 0, time.UTC),
			Period:       "hourly",
			PeriodStart:  periodStart,
			PeriodEnd:    periodStart.Add(time.Hour),
			LocationID:   sql.NullString{String: "r32wbd", Valid: true},
			RawPeriodKey: periodStart.Format(time.RFC3339),
			Components: []models.ForecastComponent{
				{Metric: models.ForecastMetricIcon, TextValue: sql.NullString{String: h.icon, Valid: true}},
				{Metric: models.ForecastMetricPrecipChance, Value: sql.NullFloat64{Float64: float64(h.chance), Valid: true}, Unit: sql.NullString{String: models.ForecastUnitPercent, Valid: true}},
				{Metric: models.ForecastMetricTemperature, Value: sql.NullFloat64{Float64: h.temp, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitCelsius, Valid: true}},
			},
		}); err != nil {
			t.Fatalf("InsertForecastPeriod: %v", err)
		}
	}
}

func getWidget(t *testing.T, srv *Server) WidgetResponse {
	t.Helper()
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/widget", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/widget status = %d, body=%s", w.Code, w.Body.String())
	}
	var got WidgetResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode /api/widget: %v", err)
	}
	return got
}

// The condition's temperature thresholds use the last half hour of readings,
// so one 5-minute reading over 35° doesn't flip the key to hot.
func TestCurrentCondition_SmoothsTemperature(t *testing.T) {
	t.Parallel()

	st, loc := newMelbourneStore(t)
	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 13, 0, 0, 0, loc)
	if err := st.UpsertStation(models.Station{
		StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
		ElevationTier: "valley_floor", IsPrimary: true, Active: true,
	}); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}
	for _, r := range []struct {
		ago  time.Duration
		temp float64
	}{{45 * time.Minute, 38}, {20 * time.Minute, 34}, {10 * time.Minute, 34.4}, {2 * time.Minute, 35.6}} {
		if err := st.InsertObservation(models.Observation{
			StationID:  "IWANDI25",
			ObservedAt: now.Add(-r.ago).UTC(),
			Temp:       sql.NullFloat64{Float64: r.temp, Valid: true},
		}); err != nil {
			t.Fatalf("InsertObservation: %v", err)
		}
	}
	insertBOMHours(t, st, now, []bomHour{{"sunny", 0, 34}})

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }
	// Mean of the last 30 minutes is 34.67°; the 45-minute-old 38° is outside it.
	if got := getWidget(t, srv); got.Condition.Base != string(forecast.ConditionClearWarm) {
		t.Fatalf("condition = %+v, want clear_warm from the smoothed 34.7°", got.Condition)
	}
	if got := srv.CurrentNow().Base; got != forecast.ConditionClearWarm {
		t.Fatalf("banner condition = %q, want clear_warm", got)
	}
}

// An older BOM hourly fetch's forecast for this hour beats assuming a clear
// sky, up to a day old.
func TestCurrentCondition_StaleBOMHourly(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name string
		age  time.Duration
		want forecast.WeatherCondition
	}{
		{"10 hours old", 10 * time.Hour, forecast.ConditionMostlyCloudy},
		{"25 hours old", 25 * time.Hour, forecast.ConditionClearCool},
	} {
		t.Run(tt.name, func(t *testing.T) {
			st, loc := newMelbourneStore(t)
			y, m, d := time.Now().In(loc).Date()
			now := time.Date(y, m, d, 14, 10, 0, 0, loc)
			fetched := now.Add(-tt.age)
			// One fetch covering from its own hour to past now; only now's hour is cloudy.
			var hours []bomHour
			for h := fetched.UTC().Truncate(time.Hour); !h.After(now.UTC()); h = h.Add(time.Hour) {
				icon := "sunny"
				if h.Equal(now.UTC().Truncate(time.Hour)) {
					icon = "cloudy"
				}
				hours = append(hours, bomHour{icon, 0, 20})
			}
			insertBOMHours(t, st, fetched, hours)

			srv := NewServer(st, "8080", loc, nil, t.TempDir())
			srv.now = func() time.Time { return now }
			if got := srv.CurrentNow().Base; got != tt.want {
				t.Fatalf("condition = %q, want %q", got, tt.want)
			}
		})
	}
}

// WU's day-0 narrative is its night text when the row has no day part, which
// WU drops from mid-afternoon; a day-part row from the same time is still used.
func TestTodayNarrative_WUNightTextFromMissingDayPart(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name  string
		parts string
		want  string
	}{
		{"day part present", "day", "Thunderstorms likely. High 34°C."},
		{"day part dropped", "night", "Partly cloudy. High 34°C."},
		// No daypart data at all isn't WU's night text.
		{"no day parts", "none", "Thunderstorms likely. High 34°C."},
	} {
		t.Run(tt.name, func(t *testing.T) {
			st, loc := newMelbourneStore(t)
			y, m, d := time.Now().In(loc).Date()
			now := time.Date(y, m, d, 16, 0, 0, 0, loc)
			todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
			wu := models.Forecast{Source: "wu", ValidDate: todayDate, FetchedAt: now.Add(-time.Hour).UTC(),
				TempMax: sql.NullFloat64{Float64: 34, Valid: true}, TempMin: sql.NullFloat64{Float64: 14, Valid: true},
				Narrative: sql.NullString{String: "Thunderstorms likely. Highs 32 to 34C.", Valid: true}}
			switch tt.parts {
			case "day":
				wu.PrecipChanceDay = sql.NullInt64{Int64: 60, Valid: true}
				wu.PrecipChanceNight = sql.NullInt64{Int64: 40, Valid: true}
			case "night":
				wu.PrecipChanceNight = sql.NullInt64{Int64: 40, Valid: true}
			case "none":
				wu.PrecipChance = sql.NullInt64{Int64: 40, Valid: true}
			}
			bom := models.Forecast{Source: "bom_daily_api", ValidDate: todayDate, FetchedAt: now.Add(-time.Hour).UTC(),
				TempMax: sql.NullFloat64{Float64: 34, Valid: true}, Narrative: sql.NullString{String: "Partly cloudy.", Valid: true},
				LocationID: sql.NullString{String: "r32wbd", Valid: true}}
			for _, fc := range []models.Forecast{wu, bom} {
				if err := st.InsertForecast(fc); err != nil {
					t.Fatalf("InsertForecast: %v", err)
				}
			}

			srv := NewServer(st, "8080", loc, nil, t.TempDir())
			srv.now = func() time.Time { return now }
			got := getWidget(t, srv)
			if got.Today == nil || got.Today.Narrative != tt.want {
				t.Fatalf("today = %+v, want narrative %q", got.Today, tt.want)
			}
			if len(got.Daily) == 0 || !strings.HasPrefix(got.Daily[0].Narrative, strings.SplitN(tt.want, ".", 2)[0]) {
				t.Fatalf("5-day today narrative = %+v, want %q wording", got.Daily, tt.want)
			}
		})
	}
}

type omHour struct {
	cloud, chance, temp float64
}

// insertOpenMeteoHours stores an Open-Meteo ECMWF fetch made at fetchedAt,
// one hour per entry starting at fetchedAt's hour.
func insertOpenMeteoHours(t *testing.T, st *store.Store, fetchedAt time.Time, hours []omHour) {
	t.Helper()
	start := fetchedAt.UTC().Truncate(time.Hour)
	for i, h := range hours {
		periodStart := start.Add(time.Duration(i) * time.Hour)
		if err := st.InsertForecastPeriod(models.ForecastPeriod{
			Source:       models.SourceOpenMeteoECMWF,
			FetchedAt:    fetchedAt.UTC(),
			ValidDate:    time.Date(periodStart.Year(), periodStart.Month(), periodStart.Day(), 0, 0, 0, 0, time.UTC),
			Period:       "hourly",
			PeriodStart:  periodStart,
			PeriodEnd:    periodStart.Add(time.Hour),
			LocationID:   sql.NullString{String: models.LocationWandiligong, Valid: true},
			RawPeriodKey: periodStart.Format(time.RFC3339),
			Components: []models.ForecastComponent{
				{Metric: models.ForecastMetricCloudCover, Value: sql.NullFloat64{Float64: h.cloud, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitPercent, Valid: true}},
				{Metric: models.ForecastMetricPrecipChance, Value: sql.NullFloat64{Float64: h.chance, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitPercent, Valid: true}},
				{Metric: models.ForecastMetricTemperature, Value: sql.NullFloat64{Float64: h.temp, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitCelsius, Valid: true}},
			},
		}); err != nil {
			t.Fatalf("InsertForecastPeriod: %v", err)
		}
	}
}

// Regression (BOM outage, Dec 9 on): with every BOM hourly fetch over 24 h
// old, the current sky comes from Open-Meteo's cloud cover instead of
// defaulting to clear under a cloudy, showery forecast.
func TestCurrentCondition_BOMOutageUsesOpenMeteoCloud(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name      string
		cloud     float64
		wantBase  forecast.WeatherCondition
		wantLabel string
	}{
		{"overcast", 85, forecast.ConditionMostlyCloudy, "Mostly Cloudy"},
		{"broken cloud", 45, forecast.ConditionPartlyCloudy, "Partly Cloudy"},
		{"few clouds", 10, forecast.ConditionClearCool, "Clear & Cool"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			st, loc := newMelbourneStore(t)
			y, m, d := time.Now().In(loc).Date()
			now := time.Date(y, m, d, 14, 0, 0, 0, loc)
			if err := st.UpsertStation(models.Station{
				StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
				ElevationTier: "valley_floor", IsPrimary: true, Active: true,
			}); err != nil {
				t.Fatalf("UpsertStation: %v", err)
			}
			if err := st.InsertObservation(models.Observation{
				StationID: "IWANDI25", ObservedAt: now.Add(-5 * time.Minute).UTC(),
				Temp:       sql.NullFloat64{Float64: 18, Valid: true},
				PrecipRate: sql.NullFloat64{Float64: 0, Valid: true},
			}); err != nil {
				t.Fatalf("InsertObservation: %v", err)
			}
			if err := st.InsertForecast(models.Forecast{
				Source: "wu", ValidDate: time.Date(y, m, d, 0, 0, 0, 0, time.UTC), FetchedAt: now.Add(-time.Hour).UTC(),
				TempMax:   sql.NullFloat64{Float64: 20, Valid: true},
				TempMin:   sql.NullFloat64{Float64: 9, Valid: true},
				Narrative: sql.NullString{String: "Mostly cloudy with showers. Rain 80%.", Valid: true},
			}); err != nil {
				t.Fatalf("InsertForecast: %v", err)
			}
			// BOM's last fetch is 30 h old (sunny); Open-Meteo is fresh.
			stale := now.Add(-30 * time.Hour)
			var bom []bomHour
			for h := stale.UTC().Truncate(time.Hour); !h.After(now.UTC()); h = h.Add(time.Hour) {
				bom = append(bom, bomHour{"sunny", 0, 18})
			}
			insertBOMHours(t, st, stale, bom)
			insertOpenMeteoHours(t, st, now.Add(-2*time.Hour), []omHour{{tt.cloud, 20, 17}, {tt.cloud, 20, 17}, {tt.cloud, 20, 18}, {tt.cloud, 20, 18}})

			srv := NewServer(st, "8080", loc, nil, t.TempDir())
			srv.now = func() time.Time { return now }
			got := getWidget(t, srv)
			if got.Condition.Base != string(tt.wantBase) || got.Condition.Label != tt.wantLabel {
				t.Fatalf("condition = %+v, want %s / %s", got.Condition, tt.wantBase, tt.wantLabel)
			}
			if c := srv.CurrentNow().Base; c != tt.wantBase {
				t.Fatalf("banner condition = %q, want %q", c, tt.wantBase)
			}
		})
	}
}

func TestTonightKeepsLowWhenDailyBoundsConflict(t *testing.T) {
	st, loc := newMelbourneStore(t)
	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 21, 30, 0, 0, loc)
	day := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	dayRain, nightRain := 0.1, 0.2
	for _, fc := range []models.Forecast{
		{Source: "wu", ValidDate: day, TempMax: sql.NullFloat64{Float64: 22, Valid: true}},
		{Source: "wu", ValidDate: day.AddDate(0, 0, 1), DayOfForecast: 1,
			TempMin: sql.NullFloat64{Float64: 13, Valid: true}, TempMax: sql.NullFloat64{Float64: 11, Valid: true},
			PrecipAmount: sql.NullFloat64{Float64: dayRain + nightRain, Valid: true}},
	} {
		fc.FetchedAt = now.Add(-time.Hour).UTC()
		if err := st.InsertForecast(fc); err != nil {
			t.Fatal(err)
		}
	}
	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }
	w := getWidget(t, srv)
	if w.Today == nil || w.Today.Period != "tonight" || w.Today.TonightLow == nil || *w.Today.TonightLow != 13 {
		t.Errorf("expected tonight's low of 13 without hourly data: %+v", w.Today)
	}
	if len(w.Daily) != 2 || w.Daily[1].PrecipDisplay != "0.3mm" {
		t.Errorf("expected trace rain rounded to 0.3mm: %+v", w.Daily)
	}
}

// Regression (BOM outage): tonight's text takes its sky and rain from
// Open-Meteo when no BOM fetch is usable, instead of just the low.
func TestTonight_BOMOutageUsesOpenMeteo(t *testing.T) {
	t.Parallel()

	st, loc := newMelbourneStore(t)
	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 21, 30, 0, 0, loc)
	todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	for _, fc := range []models.Forecast{
		{Source: "wu", ValidDate: todayDate, DayOfForecast: 0, TempMax: sql.NullFloat64{Float64: 22, Valid: true}, TempMin: sql.NullFloat64{Float64: 10, Valid: true},
			Narrative: sql.NullString{String: "Showers. Low 9°C.", Valid: true}},
		{Source: "wu", ValidDate: todayDate.AddDate(0, 0, 1), DayOfForecast: 1, TempMax: sql.NullFloat64{Float64: 19, Valid: true}, TempMin: sql.NullFloat64{Float64: 9, Valid: true},
			Narrative: sql.NullString{String: "Showers.", Valid: true}},
	} {
		fc.FetchedAt = now.Add(-time.Hour).UTC()
		if err := st.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast: %v", err)
		}
	}
	stale := now.Add(-30 * time.Hour)
	insertBOMHours(t, st, stale, []bomHour{{"sunny", 0, 15}})
	// Fresh Open-Meteo from 9 PM: overcast, an 80% shower hour at 11 PM.
	insertOpenMeteoHours(t, st, now.Add(-30*time.Minute), []omHour{
		{90, 20, 14}, {90, 30, 13}, {95, 80, 12}, {95, 70, 11}, {80, 40, 10}, {60, 10, 10},
	})

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }
	today := getWidget(t, srv).Today
	if today == nil || today.Period != "tonight" {
		t.Fatalf("today = %+v, want the tonight period", today)
	}
	if today.Narrative != "Tonight: cloudy. Showers likely. Low 9°C." {
		t.Fatalf("today.narrative = %q", today.Narrative)
	}
	if today.PeriodPrecipChance == nil || *today.PeriodPrecipChance != 80 {
		t.Fatalf("period_precip_chance = %v, want 80", today.PeriodPrecipChance)
	}
}

// Regression for 2026-12-07: IWANDI25 read 24° at 12:52 AM ahead of a change
// and 16° at 6:57 AM under rain, while WU's corrected low said 5°. Through the
// day the app said "High 24°" and "Low 5°". Today's high now counts readings
// from 9 AM and today's low is the observed one once the morning has passed.
func TestTodayTemps_FrontalNight(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name          string
		hour, minute  int
		wantMax       float64
		wantMin       float64
		wantPeriod    string
		wantNarrative string
	}{
		{"morning", 9, 30, 22, 16, "today", "Sunny afternoon. High 22°C, low 16°C."},
		{"afternoon", 14, 0, 23, 16, "rest_of_today", "Sunny afternoon. High 23°C."},
	} {
		t.Run(tt.name, func(t *testing.T) {
			st, loc := newMelbourneStore(t)
			y, m, d := time.Now().In(loc).Date()
			now := time.Date(y, m, d, tt.hour, tt.minute, 0, 0, loc)
			todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)

			if err := st.UpsertStation(models.Station{
				StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
				ElevationTier: "valley_floor", IsPrimary: true, Active: true,
			}); err != nil {
				t.Fatalf("UpsertStation: %v", err)
			}
			for _, obs := range []struct {
				hour, minute int
				temp         float64
			}{
				{0, 52, 24}, {3, 0, 17}, {4, 0, 17}, {5, 0, 17}, {6, 0, 17}, {6, 57, 16},
				{7, 30, 17}, {8, 30, 17}, {9, 20, 18}, {13, 53, 23},
			} {
				at := time.Date(y, m, d, obs.hour, obs.minute, 0, 0, loc)
				if at.After(now) {
					continue
				}
				if err := st.InsertObservation(models.Observation{
					StationID: "IWANDI25", ObservedAt: at.UTC(),
					Temp: sql.NullFloat64{Float64: obs.temp, Valid: true},
				}); err != nil {
					t.Fatalf("InsertObservation: %v", err)
				}
			}
			if err := st.UpsertCorrectionStats(store.CorrectionStats{
				Source: "wu", Target: "tmin", DayOfForecast: 0, Regime: "all", SampleSize: 30, MeanBias: 2.2, UpdatedAt: now.UTC(),
			}); err != nil {
				t.Fatalf("UpsertCorrectionStats: %v", err)
			}
			for _, fc := range []models.Forecast{
				{Source: "wu", ValidDate: todayDate, TempMax: sql.NullFloat64{Float64: 23, Valid: true}, TempMin: sql.NullFloat64{Float64: 7, Valid: true}},
				{Source: "bom_daily_api", ValidDate: todayDate, TempMax: sql.NullFloat64{Float64: 22, Valid: true}, TempMin: sql.NullFloat64{Float64: 11, Valid: true},
					Narrative: sql.NullString{String: "Sunny afternoon.", Valid: true}, LocationID: sql.NullString{String: "r32wbd", Valid: true}},
			} {
				fc.FetchedAt = now.Add(-time.Hour).UTC()
				if err := st.InsertForecast(fc); err != nil {
					t.Fatalf("InsertForecast: %v", err)
				}
			}

			srv := NewServer(st, "8080", loc, nil, t.TempDir())
			srv.now = func() time.Time { return now }

			got := getWidget(t, srv)
			today := got.Today
			if today == nil || today.ForecastMax == nil || today.ForecastMin == nil {
				t.Fatalf("today = %+v, want a high and low", today)
			}
			if *today.ForecastMax != tt.wantMax || *today.ForecastMin != tt.wantMin {
				t.Fatalf("today high/low = %v/%v, want %v/%v", *today.ForecastMax, *today.ForecastMin, tt.wantMax, tt.wantMin)
			}
			if today.Period != tt.wantPeriod || today.Narrative != tt.wantNarrative {
				t.Fatalf("today period/narrative = %q/%q, want %q/%q", today.Period, today.Narrative, tt.wantPeriod, tt.wantNarrative)
			}
			// The 5-day Today row agrees.
			if len(got.Daily) == 0 || got.Daily[0].TempMax == nil || *got.Daily[0].TempMax != tt.wantMax || got.Daily[0].TempMin == nil || *got.Daily[0].TempMin != tt.wantMin {
				t.Fatalf("5-day today = %+v, want %v/%v", got.Daily, tt.wantMax, tt.wantMin)
			}
		})
	}
}

// A station that stopped reporting overnight doesn't turn its last reading
// into today's low: without readings before sunrise the forecast low stays.
func TestTodayTemps_StationOutageKeepsForecastLow(t *testing.T) {
	t.Parallel()

	st, loc := newMelbourneStore(t)
	y, m, d := time.Now().In(loc).Date()
	now := time.Date(y, m, d, 9, 30, 0, 0, loc)
	todayDate := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	if err := st.UpsertStation(models.Station{
		StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386,
		ElevationTier: "valley_floor", IsPrimary: true, Active: true,
	}); err != nil {
		t.Fatalf("UpsertStation: %v", err)
	}
	if err := st.InsertObservation(models.Observation{
		StationID: "IWANDI25", ObservedAt: time.Date(y, m, d, 0, 10, 0, 0, loc).UTC(),
		Temp: sql.NullFloat64{Float64: 20, Valid: true},
	}); err != nil {
		t.Fatalf("InsertObservation: %v", err)
	}
	for _, fc := range []models.Forecast{
		{Source: "wu", ValidDate: todayDate, TempMax: sql.NullFloat64{Float64: 23, Valid: true}, TempMin: sql.NullFloat64{Float64: 9, Valid: true}},
		{Source: "bom_daily_api", ValidDate: todayDate, TempMax: sql.NullFloat64{Float64: 22, Valid: true}, TempMin: sql.NullFloat64{Float64: 10, Valid: true},
			LocationID: sql.NullString{String: "r32wbd", Valid: true}},
	} {
		fc.FetchedAt = now.Add(-time.Hour).UTC()
		if err := st.InsertForecast(fc); err != nil {
			t.Fatalf("InsertForecast: %v", err)
		}
	}
	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }
	got := getWidget(t, srv)
	if got.Today == nil || got.Today.ForecastMin == nil || *got.Today.ForecastMin != 9 {
		t.Fatalf("today = %+v, want the forecast low 9, not the midnight 20", got.Today)
	}
}

func TestUVNow(t *testing.T) {
	for _, tt := range []struct {
		label string
		uv    sql.NullFloat64
		age   time.Duration
	}{
		{"UV now 0 · Low", nullF(0), time.Hour},
		{"UV now unavailable", sql.NullFloat64{}, 0},
		{"UV now stale", nullF(5), time.Hour + time.Second},
	} {
		t.Run(tt.label, func(t *testing.T) {
			st, loc := newMelbourneStore(t)
			now := time.Date(2026, 12, 26, 8, 11, 0, 0, loc)
			if err := st.UpsertStation(models.Station{StationID: "IWANDI25", Active: true, IsPrimary: true}); err != nil {
				t.Fatal(err)
			}
			if err := st.InsertObservation(models.Observation{StationID: "IWANDI25", ObservedAt: now.Add(-tt.age).UTC(), UV: tt.uv, Temp: nullF(18)}); err != nil {
				t.Fatal(err)
			}
			s := NewServer(st, "8080", loc, nil, t.TempDir())
			s.SetNowFunc(func() time.Time { return now })
			w := httptest.NewRecorder()
			s.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/partials/current", nil))
			if !strings.Contains(w.Body.String(), tt.label) {
				t.Errorf("missing %q", tt.label)
			}
			payload := getJSON(t, s, "/api/widget")
			if (field(payload, "current", "uv_valid_until") != nil) != tt.uv.Valid {
				t.Error("only measured UV should have an expiry")
			}
			if (field(payload, "current", "uv") != nil) != (tt.uv.Valid && tt.age <= time.Hour) {
				t.Error("only fresh UV should have a value")
			}
		})
	}
}

// Regression (BOM outage, Dec 2026): with no fresh BOM daily row, today's UV
// forecast and the outlook's UV come from Open-Meteo GFS; a fresh BOM row
// with UV still wins.
func TestWidgetUV_BOMOutageUsesOpenMeteoGFS(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name         string
		bomUV        float64 // 0: no fresh BOM row
		wantMax      float64
		wantCategory string
	}{
		{"BOM out", 0, 9.4, "veryhigh"},
		{"BOM fresh", 12, 12, "extreme"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			st, loc := newMelbourneStore(t)
			y, m, d := time.Now().In(loc).Date()
			now := time.Date(y, m, d, 7, 0, 0, 0, loc)
			today := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
			if err := st.InsertForecast(models.Forecast{
				Source: "wu", ValidDate: today, FetchedAt: now.Add(-2 * time.Hour).UTC(),
				TempMax: sql.NullFloat64{Float64: 31, Valid: true}, TempMin: sql.NullFloat64{Float64: 12, Valid: true},
			}); err != nil {
				t.Fatalf("InsertForecast wu: %v", err)
			}
			if tt.bomUV > 0 {
				if err := st.InsertForecast(models.Forecast{
					Source: "bom_daily_api", ValidDate: today, FetchedAt: now.Add(-time.Hour).UTC(),
					LocationID: sql.NullString{String: "r32wbd", Valid: true},
					TempMax:    sql.NullFloat64{Float64: 30, Valid: true}, TempMin: sql.NullFloat64{Float64: 12, Valid: true},
					UVMax:      sql.NullFloat64{Float64: tt.bomUV, Valid: true},
					UVCategory: sql.NullString{String: "extreme", Valid: true},
				}); err != nil {
					t.Fatalf("InsertForecast bom: %v", err)
				}
			}
			// GFS fetched at 5 AM with the whole of today, peaking at 9.4 at
			// 2 PM. Hours before 11 AM local fall on yesterday's UTC date, so
			// keying days by UTC would split the morning off.
			fetched := now.Add(-2 * time.Hour).UTC()
			midnight := time.Date(y, m, d, 0, 0, 0, 0, loc)
			for h := 0; h < 24; h++ {
				uv := 0.0
				switch {
				case h >= 10 && h <= 17:
					uv = 9.4 - float64((h-14)*(h-14))*0.5
				case h == 9 || h == 18:
					uv = 1
				}
				start := midnight.Add(time.Duration(h) * time.Hour)
				if err := st.InsertForecastPeriod(models.ForecastPeriod{
					Source: "open_meteo_gfs_seamless", FetchedAt: fetched, ValidDate: today, Period: "hourly",
					PeriodStart: start.UTC(), PeriodEnd: start.Add(time.Hour).UTC(),
					LocationID:   sql.NullString{String: "-36.794,146.977", Valid: true},
					RawPeriodKey: start.UTC().Format(time.RFC3339),
					Components: []models.ForecastComponent{{Metric: models.ForecastMetricUV,
						Value: sql.NullFloat64{Float64: uv, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitIndex, Valid: true}}},
				}); err != nil {
					t.Fatalf("InsertForecastPeriod: %v", err)
				}
			}

			srv := NewServer(st, "8080", loc, nil, t.TempDir())
			srv.now = func() time.Time { return now }
			got := getWidget(t, srv)
			if got.Today == nil || got.Today.ForecastUVMax == nil || *got.Today.ForecastUVMax != tt.wantMax || got.Today.UVCategory != tt.wantCategory {
				t.Fatalf("today UV = %+v, want %.1f %s", got.Today, tt.wantMax, tt.wantCategory)
			}
			if len(got.Daily) == 0 || got.Daily[0].UVMax == nil || *got.Daily[0].UVMax != tt.wantMax {
				t.Fatalf("daily[0] UV = %+v, want %.1f", got.Daily, tt.wantMax)
			}
			if tt.bomUV != 0 && got.Today.UVPeakTime != nil {
				t.Error("daily BOM maximum must not borrow the GFS peak time")
			}
			if tt.bomUV == 0 {
				if got.Today.UVPeakTime == nil || !got.Today.UVPeakTime.Equal(midnight.Add(14*time.Hour)) {
					t.Errorf("peak time = %v, want 2 pm", got.Today.UVPeakTime)
				}
				// Crosses 3 between 10 AM (1.4) and 11 AM (4.9) at 10:27, and
				// between 5 PM (4.9) and 6 PM (1) at 5:29; both round to :30.
				wantStart := midnight.Add(10*time.Hour + 30*time.Minute)
				wantEnd := midnight.Add(17*time.Hour + 30*time.Minute)
				if got.Today.UVStartTime == nil || !got.Today.UVStartTime.Equal(wantStart) ||
					got.Today.UVEndTime == nil || !got.Today.UVEndTime.Equal(wantEnd) {
					t.Fatalf("sun protection = %v to %v, want %v to %v", got.Today.UVStartTime, got.Today.UVEndTime, wantStart, wantEnd)
				}
			}
		})
	}
}
