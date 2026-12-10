package api

import (
	"bytes"
	"database/sql"
	"encoding/json"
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
		LocationID:    sql.NullString{String: "r32wbd", Valid: true},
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
		LocationID:    sql.NullString{String: "r32wbd", Valid: true},
	}); err != nil {
		t.Fatalf("InsertForecast tomorrow: %v", err)
	}

	// Hourly UV pass-through check: open_meteo_ecmwf_ifs does not currently ingest
	// hourly UV, but the widget endpoint forwards ForecastMetricUV when stored.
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
			{Metric: models.ForecastMetricUV, Value: sql.NullFloat64{Float64: 7.0, Valid: true}, Unit: sql.NullString{String: models.ForecastUnitIndex, Valid: true}},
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
	if len(got.Hourly) != 1 || got.Hourly[0].UV == nil || *got.Hourly[0].UV != 7.0 {
		t.Fatalf("hourly[0].uv = %+v, want 7.0", got.Hourly)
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
		{Source: "wu", Narrative: sql.NullString{String: "Sunny. Highs 29 to 31C and lows 12 to 14C.", Valid: true}},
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
	if got.Condition.Base != string(forecast.ConditionClearWarm) || got.Condition.SFSymbol != "sun.max.fill" {
		t.Fatalf("condition = %+v, want clear_warm with sun.max.fill", got.Condition)
	}
	if got.Condition.Label != "Clear & Warm" {
		t.Fatalf("condition.label = %q, want %q", got.Condition.Label, "Clear & Warm")
	}
	if got.Today == nil || !strings.Contains(got.Today.Narrative, "Partly cloudy") {
		t.Fatalf("today narrative should keep forecast wording, got %+v", got.Today)
	}

	w = httptest.NewRecorder()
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
		{"stale station rain", 90 * time.Minute, 3, forecast.ConditionHot, "Hot"},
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
			if body := w.Body.String(); !strings.Contains(body, `<div class="hero-cond-main">`+tt.wantLabel+`</div>`) {
				t.Fatalf("hero label missing %s:\n%s", tt.wantLabel, body)
			}
		})
	}
}

// The observed max stands in for WU's max only in daylight, so a hot
// afternoon doesn't keep the evening "Hot", and it never lowers the forecast.
func TestCurrentCondition_ObservedMax(t *testing.T) {
	t.Parallel()

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}
	afternoon := time.Date(2026, 12, 6, 16, 30, 0, 0, loc)
	lateEvening := time.Date(2026, 12, 6, 23, 0, 0, 0, loc)
	wu := func(narrative string, max, min sql.NullFloat64) map[string][]models.Forecast {
		return map[string][]models.Forecast{"wu": {{
			Source: "wu", ValidDate: time.Date(2026, 12, 6, 0, 0, 0, 0, time.UTC),
			Narrative: sql.NullString{String: narrative, Valid: true}, TempMax: max, TempMin: min,
		}}}
	}
	v := func(f float64) sql.NullFloat64 { return sql.NullFloat64{Float64: f, Valid: true} }
	none := sql.NullFloat64{}

	for _, tt := range []struct {
		name        string
		forecasts   map[string][]models.Forecast
		observedMax sql.NullFloat64
		now         time.Time
		want        forecast.WeatherCondition
	}{
		{"afternoon, WU dropped max", wu("Generally clear.", none, v(16)), v(36), afternoon, forecast.ConditionHot},
		{"late evening after a hot day", wu("Generally clear.", none, v(16)), v(36), lateEvening, forecast.ConditionClearCool},
		{"observed below forecast keeps forecast", wu("Sunny.", v(30), v(14)), v(22), afternoon, forecast.ConditionClearWarm},
		{"observed above forecast", wu("Sunny.", v(30), v(14)), v(35.5), afternoon, forecast.ConditionHot},
		{"frost from forecast min", wu("Sunny.", v(12), v(1)), v(18), afternoon, forecast.ConditionFrost},
	} {
		if got := currentCondition(tt.forecasts, tt.observedMax, 0, tt.now, loc); got != tt.want {
			t.Errorf("%s: currentCondition = %s, want %s", tt.name, got, tt.want)
		}
	}
}

func TestCurrentConditionLabel_StationRainRate(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		rate float64
		want string
	}{
		{0, "Clear & Warm"},
		{0.4, "Light Rain"},
		{2.5, "Raining"},
		{7.5, "Raining"},
		{7.6, "Heavy Rain"},
	} {
		cond := forecast.CurrentCondition("Generally clear.", 30, 14, tt.rate)
		if got := currentConditionLabel(cond, forecast.SmokeClear, tt.rate); got != tt.want {
			t.Errorf("rate %.1f: label = %q, want %q", tt.rate, got, tt.want)
		}
	}
}
