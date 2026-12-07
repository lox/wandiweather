package api

import (
	"database/sql"
	"log"
	"sort"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

var staleObservationThreshold = 60 * time.Minute

func observationIsStale(obs *models.Observation, now time.Time) bool {
	if obs == nil {
		return true
	}
	return now.Sub(obs.ObservedAt) > staleObservationThreshold
}

func airQualityIsStale(reading *ecowitt.AirQualityReading, now time.Time) bool {
	if reading == nil {
		return true
	}
	return now.Sub(reading.ObservedAt) > staleObservationThreshold
}

// currentAirQuality resolves the freshest air-quality reading available to the
// dashboard and hero image, preferring live data only when it is fresh and more
// useful than the stored fallback.
func (s *Server) currentAirQuality(now time.Time) *ecowitt.AirQualityReading {
	var best *ecowitt.AirQualityReading

	if reading, err := s.store.GetLatestAirQualityReading(); err != nil {
		log.Printf("get stored air quality: %v", err)
	} else if !airQualityIsStale(reading, now) {
		best = reading
	}

	if s.airQuality == nil {
		return best
	}

	reading, err := s.airQuality.CurrentAirQuality()
	if err != nil {
		log.Printf("get current air quality: %v", err)
	}
	if !airQualityIsStale(reading, now) && (best == nil || reading.ObservedAt.After(best.ObservedAt) || (reading.ObservedAt.Equal(best.ObservedAt) && airQualityDetailScore(reading) > airQualityDetailScore(best))) {
		best = reading
	}

	return best
}

// getCurrentData aggregates all current weather data for display.
func (s *Server) getCurrentData() (*CurrentData, error) {
	stations, err := s.store.GetActiveStations()
	if err != nil {
		return nil, err
	}

	data := &CurrentData{
		Stations:    make(map[string]*models.Observation),
		StationMeta: make(map[string]models.Station),
	}

	now := s.nowTime()
	var valleyTemps, valleyElevs, midTemps, upperTemps, upperElevs []float64
	var primaryStationID string

	for _, st := range stations {
		data.StationMeta[st.StationID] = st
		if st.IsPrimary {
			primaryStationID = st.StationID
			data.PrimaryElev = st.Elevation
		}

		obs, err := s.store.GetLatestObservation(st.StationID)
		if err != nil {
			log.Printf("get latest %s: %v", st.StationID, err)
			continue
		}
		if obs == nil {
			continue
		}

		if st.IsPrimary {
			data.LastUpdated = obs.ObservedAt.In(s.loc)
		}

		if observationIsStale(obs, now) {
			continue
		}

		data.Stations[st.StationID] = obs

		if st.IsPrimary {
			data.Primary = obs
		}

		reading := StationReading{Station: st, Obs: obs}
		data.AllStations = append(data.AllStations, reading)
		switch st.ElevationTier {
		case "valley_floor", "local":
			data.ValleyFloor = append(data.ValleyFloor, reading)
			if obs.Temp.Valid {
				valleyTemps = append(valleyTemps, obs.Temp.Float64)
				if st.Elevation > 0 {
					valleyElevs = append(valleyElevs, st.Elevation)
				}
			}
		case "mid_slope":
			data.MidSlope = append(data.MidSlope, reading)
			if obs.Temp.Valid {
				midTemps = append(midTemps, obs.Temp.Float64)
			}
		case "upper":
			data.Upper = append(data.Upper, reading)
			if obs.Temp.Valid {
				upperTemps = append(upperTemps, obs.Temp.Float64)
				if st.Elevation > 0 {
					upperElevs = append(upperElevs, st.Elevation)
				}
			}
		}
	}

	if len(valleyTemps) > 0 {
		data.ValleyTemp = median(valleyTemps)
		data.HasValleyTemp = true
		data.Inversion = computeInversionStatus(valleyTemps, valleyElevs, midTemps, upperTemps, upperElevs)
	}

	loc := s.loc
	now = now.In(loc)
	todayDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	data.IsNight = forecast.GetTimeOfDay(now) == forecast.TimeNight

	// Add moon phase data
	phase := forecast.GetMoonPhase(now)
	phaseName, _ := forecast.MoonDescription(phase)
	data.Moon = &MoonData{
		Phase:        phaseName,
		Illumination: forecast.MoonIllumination(now),
		Emoji:        moonEmoji(phase),
	}

	statsStationID := primaryStationID
	if statsStationID == "" {
		statsStationID = "IWANDI25"
	}

	todayStats, err := s.store.GetTodayStatsExtended(statsStationID, now)
	if err == nil {
		ts := &TodayStats{}
		if todayStats.MinTemp.Valid {
			ts.MinTemp = todayStats.MinTemp.Float64
			ts.MinTempValid = true
		}
		if todayStats.MaxTemp.Valid {
			ts.MaxTemp = todayStats.MaxTemp.Float64
			ts.MaxTempValid = true
		}
		if todayStats.MinTempTime.Valid {
			ts.MinTempTime = todayStats.MinTempTime.Time.In(loc).Format("3:04 PM")
		}
		if todayStats.MaxTempTime.Valid {
			ts.MaxTempTime = todayStats.MaxTempTime.Time.In(loc).Format("3:04 PM")
		}
		if todayStats.RainTotal.Valid && todayStats.RainTotal.Float64 > 0 {
			ts.RainTotal = todayStats.RainTotal.Float64
			ts.HasRain = true
		}
		if todayStats.MaxWind.Valid || todayStats.MaxGust.Valid {
			ts.MaxWind = todayStats.MaxWind.Float64
			ts.MaxGust = todayStats.MaxGust.Float64
			ts.HasWind = true
		}
		if todayStats.MaxUV.Valid {
			ts.MaxUV = todayStats.MaxUV.Float64
			ts.MaxUVValid = true
		}
		if todayStats.MaxUVTime.Valid {
			ts.MaxUVTime = todayStats.MaxUVTime.Time.In(loc).Format("3:04 PM")
		}
		data.TodayStats = ts
	}

	if rate, err := s.store.GetTempChangeRate(statsStationID); err == nil && rate.Valid {
		data.TempChangeRate = &rate.Float64
	}

	if rh, err := s.store.GetRainHistory(statsStationID); err == nil {
		data.RainHistory = rh
	}

	if data.Primary != nil {
		if data.Primary.Temp.Valid {
			temp := data.Primary.Temp.Float64
			if temp >= 27 && data.Primary.HeatIndex.Valid {
				data.FeelsLike = &data.Primary.HeatIndex.Float64
			} else if temp <= 10 && data.Primary.WindChill.Valid {
				data.FeelsLike = &data.Primary.WindChill.Float64
			}
		}
		if data.Primary.WindDir.Valid {
			data.WindDirCompass = windDirCompass(data.Primary.WindDir.Int64)
		}
		if data.Primary.PrecipRate.Valid && data.Primary.PrecipRate.Float64 > 0 {
			data.HasPrecipRate = true
			data.PrecipRate = data.Primary.PrecipRate.Float64
		}
	}

	data.AirQuality = s.currentAirQuality(now)
	if data.AirQuality != nil {
		switch data.AirQuality.CategoryClass {
		case "poor", "unhealthy", "severe", "hazardous":
			data.HasAirWarning = true
		}
	}

	data.BaseCondition = forecast.CurrentCondition(s.currentNowInput(data.Primary, now))
	forecasts, err := s.latestFreshForecasts(now)
	if err == nil {
		correctionStats, _ := s.store.GetAllCorrectionStats()
		nowcaster := forecast.NewNowcaster(s.store, s.loc)
		biasCorrector := forecast.NewBiasCorrector(s.store)

		todayStr := todayDate.Format("2006-01-02")

		// Find today's forecasts from both sources
		// Prefer forecasts that have valid temp data (skip day-0 entries with NULL temps)
		var wuForecast, bomForecast *models.Forecast
		for _, fc := range forecasts["wu"] {
			if fc.ValidDate.Format("2006-01-02") == todayStr && (fc.TempMax.Valid || fc.TempMin.Valid) {
				f := fc
				wuForecast = &f
				break
			}
		}
		for _, fc := range forecasts[liveBOMForecastSource] {
			if fc.ValidDate.Format("2006-01-02") == todayStr && (fc.TempMax.Valid || fc.TempMin.Valid) {
				f := fc
				bomForecast = &f
				break
			}
		}

		if wuForecast != nil || bomForecast != nil {
			bomHours := s.nightBOMHours(now)

			// Build input for shared temperature computation
			var currentTemp float64
			var hasCurrentTemp bool
			if data.Primary != nil && data.Primary.Temp.Valid {
				currentTemp = data.Primary.Temp.Float64
				hasCurrentTemp = true
			}

			var observedMin float64
			var observedMinValid bool
			if data.TodayStats != nil {
				observedMin = data.TodayStats.MinTemp
				observedMinValid = data.TodayStats.MinTempValid
			}
			observedMax, observedMaxValid := s.daytimeMax(statsStationID, now)

			tempInput := forecast.TodayTempInput{
				WUForecast:       wuForecast,
				BOMForecast:      bomForecast,
				CorrectionStats:  correctionStats,
				BiasCorrector:    biasCorrector,
				Nowcaster:        nowcaster,
				PrimaryStationID: primaryStationID,
				CurrentTemp:      currentTemp,
				HasCurrentTemp:   hasCurrentTemp,
				ObservedMax:      observedMax,
				ObservedMaxValid: observedMaxValid,
				ObservedMin:      observedMin,
				ObservedMinValid: observedMinValid,
				MorningLowPassed: s.morningLowObserved(statsStationID, now),
				NightHours:       forecast.NightHoursFor(bomHours, now),
				Hour:             now.Hour(),
				TempFalling:      data.TempChangeRate != nil && *data.TempChangeRate < -0.5,
				LogNowcast:       true, // Log nowcast for the main display
			}

			tempResult := forecast.ComputeTodayTemps(tempInput)

			tf := &TodayForecast{
				TempMax:           tempResult.TempMax,
				TempMin:           tempResult.TempMin,
				TempMaxPreNowcast: tempResult.TempMaxPreNowcast,
				NowcastApplied:    tempResult.NowcastApplied,
				NowcastAdjustment: tempResult.NowcastAdjustment,
				Explanation:       tempResult.Explanation,
			}

			// Prefer BOM daily rain chance/amount (Wandiligong), falling back to WU
			if chance, ok := chooseDailyPrecipChance(bomForecast, wuForecast); ok {
				tf.PrecipChance = chance
				tf.HasPrecip = chance > 10
			}
			if bomForecast != nil && bomForecast.PrecipAmount.Valid {
				tf.PrecipAmount = bomForecast.PrecipAmount.Float64
			} else if wuForecast != nil && wuForecast.PrecipAmount.Valid {
				tf.PrecipAmount = wuForecast.PrecipAmount.Float64
			}
			if bomForecast != nil {
				if bomForecast.UVMax.Valid {
					v := bomForecast.UVMax.Float64
					tf.UVMax = &v
				}
				if bomForecast.UVCategory.Valid {
					tf.UVCategory = bomForecast.UVCategory.String
				}
				if bomForecast.UVStartTime.Valid {
					t := bomForecast.UVStartTime.Time.In(loc)
					tf.UVStartTime = &t
				}
				if bomForecast.UVEndTime.Valid {
					t := bomForecast.UVEndTime.Time.In(loc)
					tf.UVEndTime = &t
				}
			}

			// Build narrative
			day := &ForecastDay{Date: todayDate, WU: wuForecast, BOM: bomForecast, wuNightText: s.wuIsNightText(wuForecast)}
			tf.PrecipDisplay = buildPrecipDisplay(day, s.freshPrecipLookup(now))
			if tempResult.HaveMax {
				day.DisplayMax = &tf.TempMax
			}
			if tempResult.HaveMin {
				day.DisplayMin = &tf.TempMin
			}
			s.setTodayPeriodNarrative(tf, day, forecasts, correctionStats, bomHours, now)

			data.TodayForecast = tf

			// Log displayed forecast for accuracy tracking
			if wuForecast != nil && bomForecast != nil {
				dayOfForecast := bomForecast.DayOfForecast
				df := models.DisplayedForecast{
					DisplayedAt:   now.UTC(),
					ValidDate:     todayDate,
					DayOfForecast: dayOfForecast,
					StationID:     sql.NullString{String: statsStationID, Valid: statsStationID != ""},
				}
				exp := tf.Explanation
				df.WUForecastID = sql.NullInt64{Int64: wuForecast.ID, Valid: true}
				df.BOMForecastID = sql.NullInt64{Int64: bomForecast.ID, Valid: true}
				df.RawTempMax = sql.NullFloat64{Float64: exp.MaxRaw, Valid: exp.MaxSource != ""}
				df.RawTempMin = sql.NullFloat64{Float64: exp.MinRaw, Valid: exp.MinSource != ""}
				df.CorrectedTempMax = sql.NullFloat64{Float64: exp.MaxFinal, Valid: exp.MaxSource != ""}
				df.CorrectedTempMin = sql.NullFloat64{Float64: exp.MinForecast, Valid: exp.MinSource != ""}
				df.BiasAppliedMax = sql.NullFloat64{Float64: exp.MaxBiasApplied, Valid: exp.MaxBiasDayUsed >= 0}
				df.BiasAppliedMin = sql.NullFloat64{Float64: exp.MinBiasApplied, Valid: exp.MinBiasDayUsed >= 0}
				df.BiasDayUsedMax = sql.NullInt64{Int64: int64(exp.MaxBiasDayUsed), Valid: exp.MaxBiasDayUsed >= 0}
				df.BiasDayUsedMin = sql.NullInt64{Int64: int64(exp.MinBiasDayUsed), Valid: exp.MinBiasDayUsed >= 0}
				df.BiasSamplesMax = sql.NullInt64{Int64: int64(exp.MaxBiasSamples), Valid: exp.MaxBiasDayUsed >= 0}
				df.BiasSamplesMin = sql.NullInt64{Int64: int64(exp.MinBiasSamples), Valid: exp.MinBiasDayUsed >= 0}
				df.BiasFallbackMax = sql.NullBool{Bool: exp.MaxBiasFallback, Valid: exp.MaxBiasDayUsed >= 0}
				df.BiasFallbackMin = sql.NullBool{Bool: exp.MinBiasFallback, Valid: exp.MinBiasDayUsed >= 0}
				df.SourceMax = sql.NullString{String: exp.MaxSource, Valid: exp.MaxSource != ""}
				df.SourceMin = sql.NullString{String: exp.MinSource, Valid: exp.MinSource != ""}

				if err := s.store.UpsertDisplayedForecast(df); err != nil {
					log.Printf("api: log displayed forecast: %v", err)
				}
			}
		}
	}

	// Get emergency alerts from database (populated by scheduler up to MaxWatchRadiusKM),
	// filtering to DefaultRadiusKM for web and widget valley display.
	if alerts, err := s.store.GetActiveAlerts(30 * time.Minute); err != nil {
		log.Printf("get active alerts: %v", err)
	} else {
		for _, a := range alerts {
			if a.Distance > emergency.DefaultRadiusKM {
				continue
			}
			data.Alerts = append(data.Alerts, a)
			if a.IsUrgent() {
				data.UrgentAlerts = append(data.UrgentAlerts, a)
			}
		}
	}

	// Get today's fire danger rating
	if fdr, err := s.store.GetTodayFireDanger(s.loc); err == nil {
		data.FireDanger = fdr
	}

	data.ConditionLabel = currentConditionLabel(data.BaseCondition, forecast.GetTimeOfDay(now), smokeLevelFromReading(data.AirQuality), data.PrecipRate)

	return data, nil
}

// setTodayPeriodNarrative sets the Today card's period and its text: today's
// forecast in the morning, the rest of today in the afternoon, and tonight
// (sky and rain from the BOM hourly forecast, tonight's low and tomorrow's
// high from the 5-day outlook) in the evening.
func (s *Server) setTodayPeriodNarrative(tf *TodayForecast, day *ForecastDay, forecasts map[string][]models.Forecast, correctionStats map[string]map[string]map[int]*store.CorrectionStats, bomHours []models.ForecastPeriod, now time.Time) {
	tf.Period = todayPeriod(now)
	switch tf.Period {
	case periodToday:
		tf.Narrative = buildGeneratedNarrative(day)
	case periodRestOfToday:
		tf.Narrative = restOfTodayNarrative(day)
	case periodTonight:
		if tomorrow := buildForecastDayMap(forecasts, correctionStats, bomHours, now)[now.AddDate(0, 0, 1).Format("2006-01-02")]; tomorrow != nil {
			hi, lo, haveHi, haveLo := chooseTemps(tomorrow)
			if haveLo {
				tf.TonightLow = &lo
			}
			if haveHi {
				tf.TomorrowHigh = &hi
			}
		}
		summary, maxChance := tonightSummary(s.tonightHours(now), now, s.loc)
		if maxChance >= 0 {
			tf.PeriodPrecipChance = &maxChance
		}
		tf.Narrative = tonightNarrative(summary, tf.TonightLow)
		if tf.Narrative == "" {
			// Nothing describes tonight; keep describing the rest of today.
			tf.Period = periodRestOfToday
			tf.Narrative = restOfTodayNarrative(day)
		}
	}
	tf.PeriodLabel = periodLabel(tf.Period)
}

// lightRainRateMMH is the upper bound of light rain (Bureau of Meteorology).
const lightRainRateMMH = 2.5

// currentConditionLabel describes the sky now from the same inputs, in the
// same precedence, as the condition key and conditionSFSymbol, so the label
// never contradicts the icon. Rain is described from the station's rain rate
// (mm/h). A clear sky reads "Clear" while the sun is down, without the
// warm/cool wording. Forecast wording belongs on the Today card.
func currentConditionLabel(cond forecast.WeatherCondition, tod forecast.TimeOfDay, smoke forecast.SmokeLevel, rainRate float64) string {
	if rainRate > 0 {
		switch {
		case rainRate >= forecast.HeavyRainRateMMH:
			return "Heavy Rain"
		case rainRate < lightRainRateMMH:
			return "Light Rain"
		}
		return "Raining"
	}
	if smoke == forecast.SmokeVisible || smoke == forecast.SmokeDense {
		return "Smoky"
	}
	if tod != forecast.TimeDay && (cond == forecast.ConditionClearWarm || cond == forecast.ConditionClearCool) {
		return "Clear"
	}
	return conditionToReadable(cond)
}

func windDirCompass(deg int64) string {
	dirs := [16]string{"N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"}
	normalized := ((deg % 360) + 360) % 360
	idx := int((float64(normalized)+11.25)/22.5) % 16
	return dirs[idx]
}

func airQualityDetailScore(reading *ecowitt.AirQualityReading) int {
	if reading == nil {
		return 0
	}

	score := 0
	if reading.HasRealTimeAQI {
		score++
	}
	if reading.HasAQI24H {
		score++
	}
	if reading.HasPM25Avg24H {
		score++
	}
	return score
}

// moonEmoji returns the appropriate moon phase emoji.
func moonEmoji(phase forecast.MoonPhase) string {
	switch phase {
	case forecast.MoonNew:
		return "🌑"
	case forecast.MoonWaxingCrescent:
		return "🌒"
	case forecast.MoonFirstQuarter:
		return "🌓"
	case forecast.MoonWaxingGibbous:
		return "🌔"
	case forecast.MoonFull:
		return "🌕"
	case forecast.MoonWaningGibbous:
		return "🌖"
	case forecast.MoonLastQuarter:
		return "🌗"
	case forecast.MoonWaningCrescent:
		return "🌘"
	default:
		return "🌙"
	}
}

const (
	standardLapseRateCPerKm    = 6.5
	inversionStrengthThreshold = 2.0
)

func computeInversionStatus(valleyTemps, valleyElevs, midTemps, upperTemps, upperElevs []float64) *InversionStatus {
	if len(valleyTemps) == 0 || len(upperTemps) == 0 {
		return nil
	}

	valleyAvg := avg(valleyTemps)
	midAvg := avg(midTemps)
	upperAvg := avg(upperTemps)
	expectedDiff := 0.0
	if len(valleyElevs) > 0 && len(upperElevs) > 0 {
		if elevDiff := avg(upperElevs) - avg(valleyElevs); elevDiff > 0 {
			// Standard environmental lapse rate: upper stations are normally cooler.
			expectedDiff = -(elevDiff / 1000.0) * standardLapseRateCPerKm
		}
	}
	actualDiff := upperAvg - valleyAvg
	strength := actualDiff - expectedDiff

	return &InversionStatus{
		Active:    actualDiff > 0 && strength > inversionStrengthThreshold,
		Strength:  strength,
		ValleyAvg: valleyAvg,
		MidAvg:    midAvg,
		UpperAvg:  upperAvg,
	}
}

// avg calculates the average of a slice of floats.
func avg(vals []float64) float64 {
	if len(vals) == 0 {
		return 0
	}
	sum := 0.0
	for _, v := range vals {
		sum += v
	}
	return sum / float64(len(vals))
}

// median calculates the median of a slice of floats.
func median(vals []float64) float64 {
	if len(vals) == 0 {
		return 0
	}
	sorted := make([]float64, len(vals))
	copy(sorted, vals)
	sort.Float64s(sorted)
	n := len(sorted)
	if n%2 == 0 {
		return (sorted[n/2-1] + sorted[n/2]) / 2
	}
	return sorted[n/2]
}
