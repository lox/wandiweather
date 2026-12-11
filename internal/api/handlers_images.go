package api

import (
	"cmp"
	"context"
	"database/sql"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/imagegen"
	"github.com/lox/wandiweather/internal/models"
)

var allowedBannerWidths = []int{320, 480, 640, 800, 1024, 1536}

func parseBannerOptions(r *http.Request) (width int, asJPEG bool, shape imagegen.Shape, err error) {
	shape = imagegen.Landscape
	switch r.URL.Query().Get("shape") {
	case "", string(imagegen.Landscape):
	case string(imagegen.Portrait):
		shape = imagegen.Portrait
	default:
		return 0, false, "", http.ErrNotSupported
	}

	if rawW := r.URL.Query().Get("w"); rawW != "" {
		parsed, err := strconv.Atoi(rawW)
		if err != nil || parsed < 160 || parsed > 1536 {
			return 0, false, "", http.ErrNotSupported
		}
		// Snap to nearest preset width so disk cache stays bounded.
		best := allowedBannerWidths[0]
		bestDiff := absInt(parsed - best)
		for _, preset := range allowedBannerWidths[1:] {
			if diff := absInt(parsed - preset); diff < bestDiff {
				best = preset
				bestDiff = diff
			}
		}
		width = best
	}

	if rawFmt := strings.ToLower(r.URL.Query().Get("format")); rawFmt != "" {
		switch rawFmt {
		case "jpg", "jpeg":
			asJPEG = true
		case "png":
			asJPEG = false
		default:
			return 0, false, "", http.ErrNotSupported
		}
	}

	return width, asJPEG, shape, nil
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// handleWeatherImage serves a weather-appropriate header image.
// It checks cache first, generates on-demand if needed, and returns a placeholder while generating.
// Supports ?weather=condition_time and ?smoke=level overrides for testing
// (e.g., ?weather=storm_night&smoke=smoke).
func (s *Server) handleWeatherImage(w http.ResponseWriter, r *http.Request) {
	reqWidth, asJPEG, shape, optErr := parseBannerOptions(r)
	if optErr != nil {
		http.Error(w, "invalid image parameters", http.StatusBadRequest)
		return
	}

	// Get current weather condition and time of day
	loc := s.loc
	now := s.nowTime().In(loc)
	tod := forecast.GetTimeOfDay(now)
	baseCondition := s.CurrentCondition()
	smoke := s.getCurrentSmokeLevel(now)
	hasOverride := false

	// Check for override query param
	if override := r.URL.Query().Get("weather"); override != "" {
		if overrideCond, overrideTod, ok := parseWeatherOverride(override); ok {
			hasOverride = true
			smoke = forecast.SmokeClear
			baseCondition = overrideCond
			if overrideTod != "" {
				tod = overrideTod
			}
		}
	}
	if override := r.URL.Query().Get("smoke"); override != "" {
		if parsed, ok := parseSmokeOverride(override); ok {
			hasOverride = true
			smoke = parsed
		}
	}

	condition := forecast.ConditionWithTimeAndSmoke(baseCondition, tod, smoke)
	cacheable := r.URL.Query().Get("k") == string(condition)

	// Portrait paintings are served when cached. Until then, start painting one
	// and fall through to the landscape painting, uncached so the portrait
	// replaces it on a later load.
	if shape == imagegen.Portrait {
		key := imagegen.Portrait.CacheKey(condition)
		if reqWidth > 0 || asJPEG {
			if data, ok := s.imageCache.GetResized(key, cmp.Or(reqWidth, 1536), asJPEG); ok {
				s.serveBannerVariant(w, data, asJPEG, cacheable)
				return
			}
		}
		if data, ok := s.imageCache.Get(key); ok {
			s.serveOrResizeBanner(w, key, data, reqWidth, asJPEG, cacheable, true)
			return
		}
		if s.imageGen != nil {
			go s.generateAndCache(baseCondition, tod, smoke, now, imagegen.Portrait)
		}
		cacheable = false
	}

	// Fast path: resized variant already cached for exact condition
	if reqWidth > 0 || asJPEG {
		cacheWidth := reqWidth
		if cacheWidth == 0 {
			cacheWidth = 1536
		}
		if data, ok := s.imageCache.GetResized(condition, cacheWidth, asJPEG); ok {
			s.serveBannerVariant(w, data, asJPEG, cacheable)
			return
		}
	}

	// Try cache first
	if data, ok := s.imageCache.Get(condition); ok {
		s.serveOrResizeBanner(w, condition, data, reqWidth, asJPEG, cacheable, true)
		return
	}

	// Try any cached image as fallback (but not when testing with override)
	if !hasOverride {
		if data, ok := s.imageCache.GetAny(); ok {
			// Trigger async generation for the correct condition
			go s.generateAndCache(baseCondition, tod, smoke, now, imagegen.Landscape)
			s.serveOrResizeBanner(w, condition, data, reqWidth, asJPEG, false, false)
			return
		}
	}

	// No cache - if we can generate, do it synchronously
	if s.imageGen != nil {
		// Extend the HTTP write deadline past the default 30s server WriteTimeout
		// before waiting on genMu or synchronous image generation on a cold cache.
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(2*time.Minute + 5*time.Second))

		s.genMu.Lock()
		defer s.genMu.Unlock()

		// Double-check cache after acquiring lock
		if data, ok := s.imageCache.Get(condition); ok {
			s.serveOrResizeBanner(w, condition, data, reqWidth, asJPEG, cacheable, true)
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()

		log.Printf("Generating first banner image for condition: %s", condition)
		data, err := s.imageGen.Generate(ctx, baseCondition, tod, smoke, now, imagegen.Landscape)
		if err != nil {
			log.Printf("Banner generation failed: %v", err)
			http.Error(w, "Image generation failed", http.StatusServiceUnavailable)
			return
		}

		if err := s.imageCache.Set(condition, data); err != nil {
			log.Printf("Failed to cache banner: %v", err)
		}

		s.serveOrResizeBanner(w, condition, data, reqWidth, asJPEG, cacheable, true)
		return
	}

	// No generator and no cache - return 503
	log.Printf("weather-image: no generator and no cached images available")
	http.Error(w, "Weather image service unavailable", http.StatusServiceUnavailable)
}

func (s *Server) serveOrResizeBanner(w http.ResponseWriter, condition forecast.WeatherCondition, data []byte, reqWidth int, asJPEG bool, cacheable bool, persistResized bool) {
	if reqWidth == 0 && !asJPEG {
		if cacheable {
			s.serveBannerVariant(w, data, false, true)
			return
		}
		s.serveBannerImage(w, data)
		return
	}

	targetWidth := reqWidth
	if targetWidth == 0 {
		targetWidth = 1536
	}
	resized, err := imagegen.ResizeBanner(data, targetWidth, asJPEG)
	if err != nil {
		log.Printf("weather-image: resize failed (serving original): %v", err)
		s.serveBannerImage(w, data)
		return
	}
	if persistResized {
		if err := s.imageCache.SetResized(condition, targetWidth, asJPEG, resized); err != nil {
			log.Printf("weather-image: cache resized banner: %v", err)
		}
	}
	s.serveBannerVariant(w, resized, asJPEG, cacheable)
}

func (s *Server) serveBannerVariant(w http.ResponseWriter, data []byte, asJPEG bool, cacheable bool) {
	if asJPEG {
		w.Header().Set("Content-Type", "image/jpeg")
	} else {
		w.Header().Set("Content-Type", "image/png")
	}
	if cacheable {
		w.Header().Set("Cache-Control", "public, max-age=3600")
	} else {
		w.Header().Set("Cache-Control", "no-store")
	}
	if _, err := w.Write(data); err != nil {
		log.Printf("weather-image: write response: %v", err)
	}
}

func (s *Server) serveBannerImage(w http.ResponseWriter, data []byte) {
	s.serveBannerVariant(w, data, false, false)
}

// handleOGImage serves a dynamic Open Graph image for social media sharing.
// It composites the current weather image with temperature and condition text.
func (s *Server) handleOGImage(w http.ResponseWriter, r *http.Request) {
	// Check cache first
	if data, ok := s.ogImageCache.Get(); ok {
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "public, max-age=300")
		if _, err := w.Write(data); err != nil {
			log.Printf("og-image: write cached response: %v", err)
		}
		return
	}

	// Get current weather data
	currentData, err := s.getCurrentData()
	if err != nil {
		log.Printf("og-image: failed to get current data: %v", err)
		http.Error(w, "Failed to get weather data", http.StatusInternalServerError)
		return
	}

	// Build OG image data
	ogData := imagegen.OGImageData{}
	if currentData.Primary != nil && currentData.Primary.Temp.Valid {
		ogData.Temperature = currentData.Primary.Temp.Float64
	}

	ogData.Condition = currentData.ConditionLabel

	// Get current weather image
	now := s.nowTime().In(s.loc)
	tod := forecast.GetTimeOfDay(now)
	smoke := smokeLevelFromReading(currentData.AirQuality)
	condition := forecast.ConditionWithTimeAndSmoke(currentData.BaseCondition, tod, smoke)

	var ogImage []byte

	if weatherImage, ok := s.imageCache.Get(condition); ok {
		ogImage, err = imagegen.GenerateOGImage(weatherImage, ogData)
	} else if weatherImage, ok := s.imageCache.GetAny(); ok {
		ogImage, err = imagegen.GenerateOGImage(weatherImage, ogData)
	} else {
		// No weather image available - generate fallback
		ogImage, err = imagegen.GenerateFallbackOGImage(ogData)
	}

	if err != nil {
		log.Printf("og-image: failed to generate: %v", err)
		http.Error(w, "Failed to generate OG image", http.StatusInternalServerError)
		return
	}

	// Cache the result
	s.ogImageCache.Set(ogImage)

	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=300")
	if _, err := w.Write(ogImage); err != nil {
		log.Printf("og-image: write response: %v", err)
	}
}

// conditionToReadable converts a weather condition to a human-readable string.
func conditionToReadable(condition forecast.WeatherCondition) string {
	switch condition {
	case forecast.ConditionClearWarm:
		return "Clear & Warm"
	case forecast.ConditionClearCool:
		return "Clear & Cool"
	case forecast.ConditionPartlyCloudy:
		return "Partly Cloudy"
	case forecast.ConditionMostlyCloudy:
		return "Mostly Cloudy"
	case forecast.ConditionLightRain:
		return "Light Rain"
	case forecast.ConditionHeavyRain:
		return "Heavy Rain"
	case forecast.ConditionStorm:
		return "Stormy"
	case forecast.ConditionFog:
		return "Foggy"
	case forecast.ConditionHot:
		return "Hot"
	case forecast.ConditionFrost:
		return "Frosty"
	default:
		return ""
	}
}

func (s *Server) generateAndCache(baseCondition forecast.WeatherCondition, tod forecast.TimeOfDay, smoke forecast.SmokeLevel, t time.Time, shape imagegen.Shape) {
	if s.imageGen == nil {
		return
	}

	condition := shape.CacheKey(forecast.ConditionWithTimeAndSmoke(baseCondition, tod, smoke))

	s.genMu.Lock()
	defer s.genMu.Unlock()

	// Check if already cached
	if _, ok := s.imageCache.Get(condition); ok {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	log.Printf("Background generating banner for condition: %s", condition)
	data, err := s.imageGen.Generate(ctx, baseCondition, tod, smoke, t, shape)
	if err != nil {
		log.Printf("Background banner generation failed: %v", err)
		return
	}

	if err := s.imageCache.Set(condition, data); err != nil {
		log.Printf("Failed to cache banner: %v", err)
	}
	log.Printf("Cached banner for condition: %s", condition)
}

// parseWeatherOverride parses a "condition" or "condition_time" string (e.g., "storm" or "storm_night")
// into a known condition and optional time-of-day value. Returns ok=false for unknown conditions.
func parseWeatherOverride(override string) (condition forecast.WeatherCondition, tod forecast.TimeOfDay, ok bool) {
	if override == "" {
		return "", "", false
	}

	// Try to split on known time suffixes
	times := []forecast.TimeOfDay{forecast.TimeDawn, forecast.TimeDay, forecast.TimeDusk, forecast.TimeNight}
	for _, t := range times {
		suffix := "_" + string(t)
		if strings.HasSuffix(override, suffix) {
			cond := forecast.WeatherCondition(strings.TrimSuffix(override, suffix))
			if !forecast.IsValidCondition(cond) {
				return "", "", false
			}
			return cond, t, true
		}
	}

	// No time suffix - validate whole string as condition
	cond := forecast.WeatherCondition(override)
	if !forecast.IsValidCondition(cond) {
		return "", "", false
	}
	return cond, "", true
}

func parseSmokeOverride(override string) (forecast.SmokeLevel, bool) {
	switch forecast.SmokeLevel(override) {
	case forecast.SmokeClear, forecast.SmokeHaze, forecast.SmokeVisible, forecast.SmokeDense:
		return forecast.SmokeLevel(override), true
	default:
		return "", false
	}
}

func smokeLevelFromReading(reading *ecowitt.AirQualityReading) forecast.SmokeLevel {
	if reading == nil {
		return forecast.SmokeClear
	}
	return forecast.SmokeLevelFromAirQuality(reading.RealTimeAQI, reading.HasRealTimeAQI, reading.PM25)
}

func (s *Server) getCurrentSmokeLevel(now time.Time) forecast.SmokeLevel {
	return smokeLevelFromReading(s.currentAirQuality(now))
}

// CurrentCondition returns the condition the hero, widget and banner image
// show now. The scheduler uses it to pre-generate the matching banner.
// It resolves the condition from the same inputs as getCurrentData, so banner
// and palette requests match the widget's key.
func (s *Server) CurrentCondition() forecast.WeatherCondition {
	now := s.nowTime()
	var primary *models.Observation
	if observations, err := s.latestObservations(now); err != nil {
		log.Printf("current condition: %v", err)
	} else {
		primary = observations.Primary
	}
	return forecast.CurrentCondition(s.currentNowInput(primary, now))
}

// currentNowInput gathers the current-condition inputs for both
// getCurrentData and CurrentCondition.
func (s *Server) currentNowInput(primary *models.Observation, now time.Time) forecast.NowInput {
	return nowInput(primary, s.smoothedTemp(primary, now), s.currentSkyHour(now))
}

// tempSmoothingWindow is how far back smoothedTemp averages the primary
// station's readings, so the hot, warm and frost thresholds don't flip the
// condition key on every 5-minute reading.
const tempSmoothingWindow = 30 * time.Minute

// smoothedTemp returns the mean of the primary station's instant readings over
// the last tempSmoothingWindow, falling back to its latest reading.
func (s *Server) smoothedTemp(primary *models.Observation, now time.Time) sql.NullFloat64 {
	if primary == nil {
		return sql.NullFloat64{}
	}
	obs, err := s.store.GetObservations(primary.StationID, now.Add(-tempSmoothingWindow), now)
	if err != nil {
		log.Printf("current condition: recent %s: %v", primary.StationID, err)
	}
	var sum float64
	var n int
	for _, o := range obs {
		if o.Temp.Valid && o.ObsType != models.ObsTypeHourlyAggregate && o.ObsType != models.ObsTypeDailyAggregate {
			sum += o.Temp.Float64
			n++
		}
	}
	if n > 0 {
		return sql.NullFloat64{Float64: sum / float64(n), Valid: true}
	}
	return primary.Temp
}

// currentSkyHour returns the hourly forecast for the current hour, from BOM
// or, when no BOM fetch is usable, Open-Meteo (see skyHours), or nil.
func (s *Server) currentSkyHour(now time.Time) *models.ForecastPeriod {
	hourStart := now.UTC().Truncate(time.Hour)
	hours := s.skyHours(now, hourStart.Add(time.Hour))
	if len(hours) == 0 || !hours[0].PeriodStart.Equal(hourStart) {
		return nil
	}
	return &hours[0]
}

// nowInput builds the current-condition inputs from current data only: the
// primary station's rain rate, its smoothed temperature, and the current
// forecast hour's sky (and its temperature when the station has none).
// Forecast narratives and the day's extremes are deliberately not inputs.
func nowInput(primary *models.Observation, temp sql.NullFloat64, hour *models.ForecastPeriod) forecast.NowInput {
	var in forecast.NowInput
	if primary != nil && primary.PrecipRate.Valid && primary.PrecipRate.Float64 > 0 {
		in.RainRateMMH = primary.PrecipRate.Float64
	}
	if temp.Valid {
		in.Temp, in.HasTemp = temp.Float64, true
	}
	if hour != nil {
		if c, ok := hour.Component(models.ForecastMetricTemperature); ok && c.Value.Valid && !in.HasTemp {
			in.Temp, in.HasTemp = c.Value.Float64, true
		}
		in.Sky, _ = periodSky(*hour)
	}
	return in
}
