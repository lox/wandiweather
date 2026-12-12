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
	now := s.nowTime()
	obs, err := s.gatherObservations(now)
	if err != nil {
		return nil, err
	}
	outlook, err := s.buildOutlook(now, obs)
	if err != nil {
		log.Printf("build outlook: %v", err)
	}
	return s.buildCurrentData(now, obs, outlook)
}

// buildCurrentData aggregates current weather data from gathered readings
// and the request's outlook (nil when forecasts could not be loaded).
func (s *Server) buildCurrentData(now time.Time, observations *stationObservations, outlook *forecast.Outlook) (*CurrentData, error) {
	data := &CurrentData{
		Stations:    make(map[string]*models.Observation),
		StationMeta: make(map[string]models.Station),
		Primary:     observations.Primary,
	}

	var valleyTemps, valleyElevs, midTemps, upperTemps, upperElevs []float64
	primaryStationID := observations.PrimaryID

	for _, st := range observations.Stations {
		data.StationMeta[st.StationID] = st
		if st.StationID == primaryStationID {
			data.PrimaryElev = st.Elevation
		}

		obs := observations.Latest[st.StationID]
		if obs == nil {
			continue
		}

		if st.StationID == primaryStationID {
			data.LastUpdated = obs.ObservedAt.In(s.loc)
		}

		if observationIsStale(obs, now) {
			continue
		}

		data.Stations[st.StationID] = obs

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
	data.IsNight = forecast.GetTimeOfDay(now) == forecast.TimeNight

	// Add moon phase data
	phase := forecast.GetMoonPhase(now)
	phaseName, _ := forecast.MoonDescription(phase)
	data.Moon = &MoonData{
		Phase:        phaseName,
		Illumination: forecast.MoonIllumination(now),
		Emoji:        moonEmoji(phase),
	}

	statsStationID := observations.StatsStationID()

	if todayStats := observations.TodayStats; todayStats != nil {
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

	if rate := observations.TempChangeRate; rate.Valid {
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
	if outlook != nil && outlook.HaveTodayTemps {
		data.TodayForecast = s.todayForecast(outlook, now)
		s.logDisplayedForecast(outlook, statsStationID, now)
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

// todayForecast is the Today card: today's temps, rain and UV from the
// outlook, and the text for the part of the day that is left.
func (s *Server) todayForecast(outlook *forecast.Outlook, now time.Time) *TodayForecast {
	day := outlook.Today()
	temps := outlook.TodayTemps
	tf := &TodayForecast{
		TempMax:           temps.TempMax,
		TempMin:           temps.TempMin,
		TempMaxPreNowcast: temps.TempMaxPreNowcast,
		NowcastApplied:    temps.NowcastApplied,
		NowcastAdjustment: temps.NowcastAdjustment,
		Explanation:       temps.Explanation,
		PrecipAmount:      day.PrecipAmount(),
		PrecipDisplay:     day.PrecipDisplay(s.freshPrecipLookup(now)),
	}
	if chance, ok := day.PrecipChance(); ok {
		tf.PrecipChance = chance
		tf.HasPrecip = chance > 10
	}
	if uv, ok := dayUV(day.BOM, s.uvOutlook(now), outlook.TodayDate, s.loc); ok {
		tf.UVMax = &uv.Max
		tf.UVCategory = uv.Category
		tf.UVStartTime = uv.Start
		tf.UVEndTime = uv.End
	}

	tf.Period = todayPeriod(now)
	switch tf.Period {
	case periodToday:
		tf.Narrative = day.Narrative()
	case periodRestOfToday:
		tf.Narrative = day.RestOfTodayNarrative()
	case periodTonight:
		// Tonight's low and tomorrow's high are tomorrow in the outlook.
		if tomorrow := outlook.Tomorrow(); tomorrow != nil {
			hi, lo, haveHi, haveLo := tomorrow.Temps()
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
			tf.Narrative = day.RestOfTodayNarrative()
		}
	}
	tf.PeriodLabel = periodLabel(tf.Period)
	return tf
}

// logDisplayedForecast records the Today card's temps for accuracy
// tracking: the displayed_forecasts row for today's WU and BOM rows (the
// first display wins) and any nowcast applied.
func (s *Server) logDisplayedForecast(outlook *forecast.Outlook, statsStationID string, now time.Time) {
	temps := outlook.TodayTemps
	if temps.Nowcast != nil {
		bom := outlook.Today().BOM
		if err := forecast.NewNowcaster(s.store, s.loc).LogNowcast(statsStationID, bom.TempMax.Float64, temps.Nowcast); err != nil {
			log.Printf("api: log nowcast: %v", err)
		}
	}

	day := outlook.Today()
	wu, bom := day.WU, day.BOM
	if wu == nil || bom == nil || !(wu.TempMax.Valid || wu.TempMin.Valid) || !(bom.TempMax.Valid || bom.TempMin.Valid) {
		return
	}
	exp := temps.Explanation
	df := models.DisplayedForecast{
		DisplayedAt:      now.UTC(),
		ValidDate:        outlook.TodayDate,
		DayOfForecast:    bom.DayOfForecast,
		StationID:        sql.NullString{String: statsStationID, Valid: statsStationID != ""},
		WUForecastID:     sql.NullInt64{Int64: wu.ID, Valid: true},
		BOMForecastID:    sql.NullInt64{Int64: bom.ID, Valid: true},
		RawTempMax:       sql.NullFloat64{Float64: exp.MaxRaw, Valid: exp.MaxSource != ""},
		RawTempMin:       sql.NullFloat64{Float64: exp.MinRaw, Valid: exp.MinSource != ""},
		CorrectedTempMax: sql.NullFloat64{Float64: exp.MaxFinal, Valid: exp.MaxSource != ""},
		CorrectedTempMin: sql.NullFloat64{Float64: exp.MinForecast, Valid: exp.MinSource != ""},
		BiasAppliedMax:   sql.NullFloat64{Float64: exp.MaxBiasApplied, Valid: exp.MaxBiasDayUsed >= 0},
		BiasAppliedMin:   sql.NullFloat64{Float64: exp.MinBiasApplied, Valid: exp.MinBiasDayUsed >= 0},
		BiasDayUsedMax:   sql.NullInt64{Int64: int64(exp.MaxBiasDayUsed), Valid: exp.MaxBiasDayUsed >= 0},
		BiasDayUsedMin:   sql.NullInt64{Int64: int64(exp.MinBiasDayUsed), Valid: exp.MinBiasDayUsed >= 0},
		BiasSamplesMax:   sql.NullInt64{Int64: int64(exp.MaxBiasSamples), Valid: exp.MaxBiasDayUsed >= 0},
		BiasSamplesMin:   sql.NullInt64{Int64: int64(exp.MinBiasSamples), Valid: exp.MinBiasDayUsed >= 0},
		BiasFallbackMax:  sql.NullBool{Bool: exp.MaxBiasFallback, Valid: exp.MaxBiasDayUsed >= 0},
		BiasFallbackMin:  sql.NullBool{Bool: exp.MinBiasFallback, Valid: exp.MinBiasDayUsed >= 0},
		SourceMax:        sql.NullString{String: exp.MaxSource, Valid: exp.MaxSource != ""},
		SourceMin:        sql.NullString{String: exp.MinSource, Valid: exp.MinSource != ""},
	}
	if err := s.store.UpsertDisplayedForecast(df); err != nil {
		log.Printf("api: log displayed forecast: %v", err)
	}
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
