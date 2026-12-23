package api

import (
	"bytes"
	"database/sql"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/imagegen"
	"github.com/lox/wandiweather/internal/store"

	_ "modernc.org/sqlite"
)

type fakeImageAirQualityProvider struct {
	reading *ecowitt.AirQualityReading
	err     error
}

func (f fakeImageAirQualityProvider) CurrentAirQuality() (*ecowitt.AirQualityReading, error) {
	return f.reading, f.err
}

func setupImageTestServer(t *testing.T, airQuality airQualityProvider) *Server {
	t.Helper()

	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	st := store.New(db, time.UTC)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	return NewServer(st, "8080", time.UTC, airQuality, t.TempDir())
}

func TestPausedAirQualitySkipsCachedSmoke(t *testing.T) {
	t.Setenv("DISABLE_CURRENT_AIR_QUALITY", "1")
	srv := setupImageTestServer(t, nil)
	srv.imageGen = nil
	// A non-image sentinel makes accidental decoding by the share card fail.
	if err := srv.imageCache.Set("clear_cool_day_dense_smoke", []byte("smoke")); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	srv.handleWeatherImage(w, httptest.NewRequest(http.MethodGet, "/weather-image", nil))
	if w.Code != http.StatusServiceUnavailable {
		t.Errorf("banner status = %d, want 503 without a usable painting", w.Code)
	}
	w = httptest.NewRecorder()
	srv.handleOGImage(w, httptest.NewRequest(http.MethodGet, "/og-image", nil))
	if w.Code != http.StatusOK {
		t.Errorf("share card status = %d, want 200 with fallback artwork", w.Code)
	}
}

func TestGetCurrentSmokeLevel_IgnoresStaleStoredAirQuality(t *testing.T) {
	t.Parallel()

	srv := setupImageTestServer(t, nil)
	now := time.Now().UTC()

	if _, err := srv.store.UpsertAirQualityReadings([]ecowitt.AirQualityReading{{
		ObservedAt:     now.Add(-2 * time.Hour),
		PM25:           80,
		RealTimeAQI:    188,
		HasRealTimeAQI: true,
		Category:       "Unhealthy",
		CategoryClass:  "unhealthy",
		SourceFieldKey: "pm25_ch1",
	}}); err != nil {
		t.Fatalf("UpsertAirQualityReadings: %v", err)
	}

	if got := srv.CurrentNow().Smoke; got != forecast.SmokeClear {
		t.Fatalf("CurrentNow().Smoke = %v, want %v", got, forecast.SmokeClear)
	}
}

func TestGetCurrentSmokeLevel_UsesSharedAirQualityResolution(t *testing.T) {
	t.Parallel()

	now := time.Now().UTC()
	tests := []struct {
		name   string
		stored ecowitt.AirQualityReading
		live   *ecowitt.AirQualityReading
		want   forecast.SmokeLevel
	}{
		{
			name: "fresh live reading wins",
			stored: ecowitt.AirQualityReading{
				ObservedAt:     now.Add(-10 * time.Minute),
				PM25:           18,
				RealTimeAQI:    72,
				HasRealTimeAQI: true,
				SourceFieldKey: "pm25_ch1",
			},
			live: &ecowitt.AirQualityReading{
				ObservedAt:     now.Add(-5 * time.Minute),
				PM25:           51,
				RealTimeAQI:    139,
				HasRealTimeAQI: true,
				SourceFieldKey: "pm25_ch1",
			},
			want: forecast.SmokeVisible,
		},
		{
			name: "stale live reading is ignored",
			stored: ecowitt.AirQualityReading{
				ObservedAt:     now.Add(-10 * time.Minute),
				PM25:           18,
				RealTimeAQI:    72,
				HasRealTimeAQI: true,
				SourceFieldKey: "pm25_ch1",
			},
			live: &ecowitt.AirQualityReading{
				ObservedAt:     now.Add(-2 * time.Hour),
				PM25:           80,
				RealTimeAQI:    188,
				HasRealTimeAQI: true,
				SourceFieldKey: "pm25_ch1",
			},
			want: forecast.SmokeHaze,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := setupImageTestServer(t, fakeImageAirQualityProvider{reading: tt.live})
			if _, err := srv.store.UpsertAirQualityReadings([]ecowitt.AirQualityReading{tt.stored}); err != nil {
				t.Fatalf("UpsertAirQualityReadings: %v", err)
			}

			if got := srv.CurrentNow().Smoke; got != tt.want {
				t.Fatalf("CurrentNow().Smoke = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestServeBannerImage_DisablesBrowserCaching(t *testing.T) {
	t.Parallel()

	srv := setupImageTestServer(t, nil)
	w := httptest.NewRecorder()

	srv.serveBannerImage(w, []byte("png"))

	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
	if got := w.Header().Get("Content-Type"); got != "image/png" {
		t.Fatalf("Content-Type = %q, want image/png", got)
	}
}

func TestWeatherImage_SmokeOverrideBypassesGenericCacheFallback(t *testing.T) {
	srv := setupImageTestServer(t, nil)
	srv.imageCache = imagegen.NewCache(t.TempDir())
	if err := srv.imageCache.Set(forecast.ConditionWithTimeAndSmoke(forecast.ConditionClearCool, forecast.TimeDay, forecast.SmokeClear), []byte("generic-cache")); err != nil {
		t.Fatalf("seed cache: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/weather-image?smoke=dense_smoke", nil)
	w := httptest.NewRecorder()

	srv.handleWeatherImage(w, req)

	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusServiceUnavailable)
	}
	if body := w.Body.String(); body == "generic-cache" {
		t.Fatalf("expected smoke override to skip generic cached image fallback")
	}
}

func TestParseWeatherOverride_ValidatesConditions(t *testing.T) {
	t.Parallel()

	tests := []struct {
		input    string
		wantCond forecast.WeatherCondition
		wantTod  forecast.TimeOfDay
		wantOK   bool
	}{
		{input: "storm", wantCond: forecast.ConditionStorm, wantTod: "", wantOK: true},
		{input: "storm_night", wantCond: forecast.ConditionStorm, wantTod: forecast.TimeNight, wantOK: true},
		{input: "clear_cool_day", wantCond: forecast.ConditionClearCool, wantTod: forecast.TimeDay, wantOK: true},
		{input: "", wantOK: false},
		{input: "unknown", wantOK: false},
		{input: "unknown_day", wantOK: false},
		{input: "../../etc/passwd", wantOK: false},
		{input: "../../etc/passwd_day", wantOK: false},
	}

	for _, tt := range tests {
		t.Run(tt.input, func(t *testing.T) {
			cond, tod, ok := parseWeatherOverride(tt.input)
			if ok != tt.wantOK || cond != tt.wantCond || tod != tt.wantTod {
				t.Fatalf("parseWeatherOverride(%q) = (%q, %q, %v), want (%q, %q, %v)",
					tt.input, cond, tod, ok, tt.wantCond, tt.wantTod, tt.wantOK)
			}
		})
	}
}

func TestWeatherImage_IgnoresInvalidOverride(t *testing.T) {
	t.Parallel()

	srv := setupImageTestServer(t, nil)
	if err := srv.imageCache.Set(forecast.ConditionWithTimeAndSmoke(forecast.ConditionClearCool, forecast.TimeDay, forecast.SmokeClear), []byte("cached-banner")); err != nil {
		t.Fatalf("seed cache: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/weather-image?weather=../../etc/passwd_day", nil)
	w := httptest.NewRecorder()
	srv.handleWeatherImage(w, req)

	if w.Code != http.StatusOK || w.Body.String() != "cached-banner" {
		t.Fatalf("invalid override should fall back to normal cached banner; got status=%d body=%q", w.Code, w.Body.String())
	}
}

func TestWeatherImage_ServesFullWidthAndPortraitAlongsideExistingURLs(t *testing.T) {
	t.Parallel()

	srv := setupImageTestServer(t, nil)
	cond := forecast.ConditionWithTimeAndSmoke(forecast.ConditionClearCool, forecast.TimeDay, forecast.SmokeClear)
	if err := srv.imageCache.Set(cond, makeBannerPNG(t, 1536, 1024)); err != nil {
		t.Fatalf("seed landscape: %v", err)
	}

	get := func(query string) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		srv.handleWeatherImage(w, httptest.NewRequest(http.MethodGet, "/weather-image?weather=clear_cool_day"+query, nil))
		return w
	}
	size := func(w *httptest.ResponseRecorder) (int, int) {
		t.Helper()
		cfg, _, err := image.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
		if err != nil {
			t.Fatalf("decode: %v (status %d)", err, w.Code)
		}
		return cfg.Width, cfg.Height
	}

	// The iOS app's URL keeps its 640px landscape JPEG.
	if w, h := size(get("&w=640&format=jpg")); w != 640 || h != 427 {
		t.Fatalf("w=640 = %dx%d, want 640x427", w, h)
	}
	// w=1536 used to snap down to 1024.
	if w, h := size(get("&w=1536&format=jpg")); w != 1536 || h != 1024 {
		t.Fatalf("w=1536 = %dx%d, want 1536x1024", w, h)
	}

	// No portrait yet: serve the landscape painting, uncached so the portrait replaces it later.
	resp := get("&shape=portrait&w=1024&format=jpg&k=" + string(cond))
	if w, h := size(resp); w != 1024 || h != 683 {
		t.Fatalf("portrait fallback = %dx%d, want landscape 1024x683", w, h)
	}
	if got := resp.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("portrait fallback Cache-Control = %q, want no-store", got)
	}

	if err := srv.imageCache.Set(imagegen.Portrait.CacheKey(cond), makeBannerPNG(t, 1024, 1536)); err != nil {
		t.Fatalf("seed portrait: %v", err)
	}
	if w, h := size(get("&shape=portrait&w=800&format=jpg")); w != 800 || h != 1200 {
		t.Fatalf("portrait = %dx%d, want 800x1200", w, h)
	}
	// Landscape requests never get the portrait.
	if w, h := size(get("&w=800&format=jpg")); w != 800 || h != 533 {
		t.Fatalf("landscape after portrait cached = %dx%d, want 800x533", w, h)
	}

	if code := get("&shape=square").Code; code != http.StatusBadRequest {
		t.Fatalf("shape=square status = %d, want 400", code)
	}
}

func makeBannerPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, w, h))); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}
