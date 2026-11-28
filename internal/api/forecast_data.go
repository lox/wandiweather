package api

import (
	"fmt"
	"log"
	"math"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
)

// getForecastData assembles the multi-day forecast data.
func (s *Server) getForecastData() (*ForecastData, error) {
	forecasts, err := s.store.GetLatestForecasts()
	if err != nil {
		return nil, err
	}

	stats, err := s.store.GetVerificationStats()
	if err != nil {
		log.Printf("get verification stats: %v", err)
	}

	correctionStats, err := s.store.GetAllCorrectionStats()
	if err != nil {
		log.Printf("get correction stats: %v", err)
	}

	loc := s.loc
	today := s.nowTime().In(loc)
	todayDate := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)

	dayMap := make(map[string]*ForecastDay)

	for _, fc := range forecasts["wu"] {
		key := fc.ValidDate.Format("2006-01-02")
		if dayMap[key] == nil {
			dayMap[key] = &ForecastDay{
				Date:    fc.ValidDate,
				DayName: fc.ValidDate.Weekday().String()[:3],
				DateStr: fc.ValidDate.Format("Jan 2"),
				IsToday: fc.ValidDate.Equal(todayDate),
			}
		}
		f := fc
		dayMap[key].WU = &f

		if fc.TempMax.Valid {
			if bias := forecast.LookupBias(correctionStats, "wu", "tmax", fc.DayOfForecast); bias != 0 {
				corrected := fc.TempMax.Float64 - bias
				dayMap[key].WUCorrectedMax = &corrected
			}
		}
		if fc.TempMin.Valid {
			if bias := forecast.LookupBias(correctionStats, "wu", "tmin", fc.DayOfForecast); bias != 0 {
				corrected := fc.TempMin.Float64 - bias
				dayMap[key].WUCorrectedMin = &corrected
			}
		}
	}

	for _, fc := range liveBOMForecasts(forecasts) {
		key := fc.ValidDate.Format("2006-01-02")
		if dayMap[key] == nil {
			dayMap[key] = &ForecastDay{
				Date:    fc.ValidDate,
				DayName: fc.ValidDate.Weekday().String()[:3],
				DateStr: fc.ValidDate.Format("Jan 2"),
				IsToday: fc.ValidDate.Equal(todayDate),
			}
		}
		f := fc
		dayMap[key].BOM = &f
		correctionSource := bomCorrectionSource(fc)

		if fc.TempMax.Valid {
			if bias := forecast.LookupBias(correctionStats, correctionSource, "tmax", fc.DayOfForecast); bias != 0 {
				corrected := fc.TempMax.Float64 - bias
				dayMap[key].BOMCorrectedMax = &corrected
			}
		}
		if fc.TempMin.Valid {
			if bias := forecast.LookupBias(correctionStats, correctionSource, "tmin", fc.DayOfForecast); bias != 0 {
				corrected := fc.TempMin.Float64 - bias
				dayMap[key].BOMCorrectedMin = &corrected
			}
		}
	}

	stations, _ := s.store.GetActiveStations()
	var primaryStationID string
	for _, st := range stations {
		if st.IsPrimary {
			primaryStationID = st.StationID
			break
		}
	}

	nowcaster := forecast.NewNowcaster(s.store, s.loc)
	biasCorrector := forecast.NewBiasCorrector(s.store)

	// Get today's observed stats and current temp for the shared helper
	var observedMax, observedMin float64
	var observedMaxValid, observedMinValid bool
	var currentTemp float64
	var hasCurrentTemp bool
	if primaryStationID != "" {
		if todayStats, err := s.store.GetTodayStatsExtended(primaryStationID, today); err == nil {
			if todayStats.MaxTemp.Valid {
				observedMax = todayStats.MaxTemp.Float64
				observedMaxValid = true
			}
			if todayStats.MinTemp.Valid {
				observedMin = todayStats.MinTemp.Float64
				observedMinValid = true
			}
		}
		// Get current temp from latest observation
		if obs, err := s.store.GetLatestObservation(primaryStationID); err == nil && obs != nil && obs.Temp.Valid {
			currentTemp = obs.Temp.Float64
			hasCurrentTemp = true
		}
	}

	var days []ForecastDay
	for i := 0; i < 5; i++ {
		date := todayDate.AddDate(0, 0, i)
		key := date.Format("2006-01-02")
		if day, ok := dayMap[key]; ok {
			if day.IsToday && primaryStationID != "" {
				// Use shared helper for consistent temperature computation
				tempInput := forecast.TodayTempInput{
					WUForecast:       day.WU,
					BOMForecast:      day.BOM,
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
					Hour:             today.Hour(),
					TempFalling:      false, // We don't have temp change rate here, safer to not assume
					LogNowcast:       false, // Don't log again, main display already logged
				}

				tempResult := forecast.ComputeTodayTemps(tempInput)

				if tempResult.HaveMax {
					day.DisplayMax = &tempResult.TempMax
				}
				if tempResult.HaveMin {
					day.DisplayMin = &tempResult.TempMin
				}
			}
			day.PrecipDisplay = buildPrecipDisplay(day, s.store)
			day.GeneratedNarrative = buildGeneratedNarrative(day)
			days = append(days, *day)
		}
	}

	populateRangeBars(days)

	data := &ForecastData{Days: days}
	if wuStats, ok := stats["wu"]; ok {
		data.WUStats = &wuStats
		data.HasStats = true
	}
	if bomStats, ok := stats["bom"]; ok {
		data.BOMStats = &bomStats
		data.HasStats = true
	}

	return data, nil
}

func dayTempBounds(day ForecastDay) (minVal, maxVal float64, ok bool) {
	var hasMin, hasMax bool

	switch {
	case day.DisplayMin != nil:
		minVal, hasMin = *day.DisplayMin, true
	case day.WUCorrectedMin != nil:
		minVal, hasMin = *day.WUCorrectedMin, true
	case day.WU != nil && day.WU.TempMin.Valid:
		minVal, hasMin = day.WU.TempMin.Float64, true
	case day.BOMCorrectedMin != nil:
		minVal, hasMin = *day.BOMCorrectedMin, true
	case day.BOM != nil && day.BOM.TempMin.Valid:
		minVal, hasMin = day.BOM.TempMin.Float64, true
	}

	switch {
	case day.DisplayMax != nil:
		maxVal, hasMax = *day.DisplayMax, true
	case day.WUCorrectedMax != nil:
		maxVal, hasMax = *day.WUCorrectedMax, true
	case day.WU != nil && day.WU.TempMax.Valid:
		maxVal, hasMax = day.WU.TempMax.Float64, true
	case day.BOMCorrectedMax != nil:
		maxVal, hasMax = *day.BOMCorrectedMax, true
	case day.BOM != nil && day.BOM.TempMax.Valid:
		maxVal, hasMax = day.BOM.TempMax.Float64, true
	}

	return minVal, maxVal, hasMin && hasMax && maxVal >= minVal
}

func populateRangeBars(days []ForecastDay) {
	var weekMin, weekMax float64
	haveBounds := false
	for i := range days {
		if days[i].WU != nil && days[i].WU.PrecipChance.Valid {
			days[i].EffectivePrecipPct = days[i].WU.PrecipChance.Int64
			days[i].HasPrecipChance = true
		} else if days[i].BOM != nil && days[i].BOM.PrecipChance.Valid {
			days[i].EffectivePrecipPct = days[i].BOM.PrecipChance.Int64
			days[i].HasPrecipChance = true
		}
		lo, hi, ok := dayTempBounds(days[i])
		if !ok {
			continue
		}
		loCopy, hiCopy := lo, hi
		days[i].EffectiveMin = &loCopy
		days[i].EffectiveMax = &hiCopy
		if !haveBounds {
			weekMin, weekMax, haveBounds = lo, hi, true
			continue
		}
		if lo < weekMin {
			weekMin = lo
		}
		if hi > weekMax {
			weekMax = hi
		}
	}
	if !haveBounds {
		return
	}
	span := weekMax - weekMin
	if span < 1 {
		span = 1
	}
	for i := range days {
		if days[i].EffectiveMin == nil || days[i].EffectiveMax == nil {
			continue
		}
		lo, hi := *days[i].EffectiveMin, *days[i].EffectiveMax
		left := ((lo - weekMin) / span) * 100
		width := ((hi - lo) / span) * 100
		if width < 10 {
			width = 10
		}
		if left+width > 100 {
			left = 100 - width
			if left < 0 {
				left = 0
			}
		}
		days[i].BarLeftPct = math.Round(left*10) / 10
		days[i].BarWidthPct = math.Round(width*10) / 10
		days[i].HasRangeBar = true
	}
}

// extractCondition extracts the weather condition from a WU narrative,
// stripping out temperature information.
func extractCondition(narrative string) string {
	s := strings.TrimSpace(narrative)
	if s == "" {
		return ""
	}

	parts := strings.Split(s, ".")
	var conditions []string
	for _, p := range parts {
		t := strings.TrimSpace(p)
		if t == "" {
			continue
		}
		lower := strings.ToLower(t)
		if strings.Contains(lower, "highs") || strings.Contains(lower, "lows") ||
			strings.Contains(lower, "°c") || strings.Contains(lower, "degrees") {
			continue
		}
		conditions = append(conditions, t)
	}

	if len(conditions) == 0 {
		return ""
	}
	return strings.Join(conditions, ". ")
}

// chooseCondition picks the best condition text from available forecasts.
// Prefers WU when it mentions storms/thunder (more specific), otherwise BOM.
func chooseCondition(day *ForecastDay) string {
	var wuCond, bomCond string

	if day.WU != nil && day.WU.Narrative.Valid {
		wuCond = extractCondition(day.WU.Narrative.String)
	}
	if day.BOM != nil && day.BOM.Narrative.Valid {
		bomCond = strings.TrimSpace(day.BOM.Narrative.String)
		bomCond = strings.TrimRight(bomCond, ".")
	}

	// Prefer WU if it mentions storms/thunder (more detailed)
	if wuCond != "" {
		lower := strings.ToLower(wuCond)
		if strings.Contains(lower, "storm") || strings.Contains(lower, "thunder") {
			return wuCond
		}
	}

	// Otherwise prefer BOM (cleaner condition-only text)
	if bomCond != "" {
		return bomCond
	}

	return wuCond
}

// chooseTemps returns the best available temps, preferring corrected values.
func chooseTemps(day *ForecastDay) (hi, lo float64, haveHi, haveLo bool) {
	// Max: prefer corrected WU, then corrected BOM, then raw
	if day.WUCorrectedMax != nil {
		hi, haveHi = *day.WUCorrectedMax, true
	} else if day.BOMCorrectedMax != nil {
		hi, haveHi = *day.BOMCorrectedMax, true
	} else if day.WU != nil && day.WU.TempMax.Valid {
		hi, haveHi = day.WU.TempMax.Float64, true
	} else if day.BOM != nil && day.BOM.TempMax.Valid {
		hi, haveHi = day.BOM.TempMax.Float64, true
	}

	// Min: prefer corrected WU, then corrected BOM, then raw
	if day.WUCorrectedMin != nil {
		lo, haveLo = *day.WUCorrectedMin, true
	} else if day.BOMCorrectedMin != nil {
		lo, haveLo = *day.BOMCorrectedMin, true
	} else if day.WU != nil && day.WU.TempMin.Valid {
		lo, haveLo = day.WU.TempMin.Float64, true
	} else if day.BOM != nil && day.BOM.TempMin.Valid {
		lo, haveLo = day.BOM.TempMin.Float64, true
	}

	return
}

// buildPrecipDisplay returns a display string for precipitation amount.
// Prefers the live BOM range (e.g. "0–5mm"), falls back to WU amount.
func buildPrecipDisplay(day *ForecastDay, store precipRangeLookup) string {
	if day.BOM != nil && day.BOM.PrecipRange.Valid {
		return formatPrecipRange(day.BOM.PrecipRange.String)
	}
	if store != nil {
		if day.BOM != nil && day.BOM.Source != "" {
			if r, err := store.GetLastForecastPrecipRange(day.BOM.Source, day.Date); err == nil && r != "" {
				return formatPrecipRange(r)
			}
		}
		if day.BOM == nil || day.BOM.Source != legacyBOMForecastSource {
			if r, err := store.GetLastForecastPrecipRange(legacyBOMForecastSource, day.Date); err == nil && r != "" {
				return formatPrecipRange(r)
			}
		}
	}
	if day.WU != nil && day.WU.PrecipAmount.Valid && day.WU.PrecipAmount.Float64 > 0 {
		return fmt.Sprintf("%.0fmm", day.WU.PrecipAmount.Float64)
	}
	return ""
}

// precipRangeLookup is the subset of store needed for precip display.
type precipRangeLookup interface {
	GetLastForecastPrecipRange(source string, validDate time.Time) (string, error)
}

// formatPrecipRange converts BOM's "25 to 60 mm" to compact "25–60mm".
func formatPrecipRange(s string) string {
	parts := strings.SplitN(s, " to ", 2)
	if len(parts) == 2 {
		hi := strings.TrimSuffix(strings.TrimSpace(parts[1]), " mm")
		return parts[0] + "–" + hi + "mm"
	}
	return s
}

// buildGeneratedNarrative creates a clean narrative with corrected temps.
func buildGeneratedNarrative(day *ForecastDay) string {
	cond := chooseCondition(day)
	hi, lo, haveHi, haveLo := chooseTemps(day)

	var parts []string

	if cond != "" {
		parts = append(parts, cond+".")
	}

	// Build temp phrase
	switch {
	case haveHi && haveLo:
		parts = append(parts, fmt.Sprintf("High %d°C, low %d°C.", int(math.Round(hi)), int(math.Round(lo))))
	case haveHi:
		parts = append(parts, fmt.Sprintf("High %d°C.", int(math.Round(hi))))
	case haveLo:
		parts = append(parts, fmt.Sprintf("Low %d°C.", int(math.Round(lo))))
	}

	if len(parts) == 0 {
		return ""
	}

	return strings.Join(parts, " ")
}

const (
	defaultHourlyForecastHours = 24
	maxHourlyForecastHours     = 72
	bomPrecipWindowHours       = 3
)

func (s *Server) getHourlyForecastData(now time.Time, hours int) (*HourlyForecastData, error) {
	start := now.UTC().Truncate(time.Hour)
	end := start.Add(time.Duration(maxHourlyForecastHours+1) * time.Hour)

	periods, err := s.store.GetLatestForecastPeriodsForLocation(
		liveBOMHourlyForecastSource,
		wandiligongBOMLocationID,
		"hourly",
		start,
		end,
		hours,
	)
	if err != nil {
		return nil, err
	}

	data := &HourlyForecastData{
		Source:       liveBOMHourlyForecastSource,
		LocationID:   wandiligongBOMLocationID,
		LocationName: wandiligongBOMLocationName,
		Hours:        make([]HourlyForecastPoint, 0, len(periods)),
	}

	for i, period := range periods {
		if i == 0 {
			fetchedAt := period.FetchedAt.In(s.loc)
			data.FetchedAt = &fetchedAt
		}
		data.Hours = append(data.Hours, buildHourlyForecastPoint(period, s.loc))
	}

	return data, nil
}

func buildHourlyForecastPoint(period models.ForecastPeriod, loc *time.Location) HourlyForecastPoint {
	point := HourlyForecastPoint{
		Time:    period.PeriodStart.In(loc),
		IsNight: period.IsNight,
	}

	hasPrecip := false
	for _, component := range period.Components {
		switch component.Metric {
		case models.ForecastMetricTemperature:
			if component.Value.Valid {
				v := component.Value.Float64
				point.Temp = &v
			}
		case models.ForecastMetricFeelsLike:
			if component.Value.Valid {
				v := component.Value.Float64
				point.FeelsLike = &v
			}
		case models.ForecastMetricDewpoint:
			if component.Value.Valid {
				v := component.Value.Float64
				point.Dewpoint = &v
			}
		case models.ForecastMetricHumidity:
			if component.Value.Valid {
				v := int(math.Round(component.Value.Float64))
				point.Humidity = &v
			}
		case models.ForecastMetricPrecipChance:
			if component.Value.Valid {
				v := int(math.Round(component.Value.Float64))
				point.PrecipChance = &v
				hasPrecip = true
			}
		case models.ForecastMetricPrecipAmount:
			if component.ValueMin.Valid {
				v := component.ValueMin.Float64
				point.PrecipMin = &v
				hasPrecip = true
			}
			if component.ValueMax.Valid {
				v := component.ValueMax.Float64
				point.PrecipMax = &v
				hasPrecip = true
			}
			if component.Value.Valid && !component.ValueMin.Valid && !component.ValueMax.Valid {
				v := component.Value.Float64
				point.PrecipMin = &v
				point.PrecipMax = &v
				hasPrecip = true
			}
		case models.ForecastMetricWindSpeed:
			if component.Value.Valid {
				v := component.Value.Float64
				point.WindSpeed = &v
			}
		case models.ForecastMetricWindGust:
			if component.Value.Valid {
				v := component.Value.Float64
				point.WindGust = &v
			}
		case models.ForecastMetricWindDir:
			if component.TextValue.Valid {
				point.WindDir = component.TextValue.String
			}
		}
	}

	if hasPrecip {
		point.PrecipWindowHours = bomPrecipWindowHours
		windowEnd := bomThreeHourWindowEnd(period.PeriodStart).In(loc)
		point.PrecipWindowEnd = &windowEnd
	}

	return point
}

func bomThreeHourWindowEnd(periodStart time.Time) time.Time {
	utc := periodStart.UTC()
	nextHour := ((utc.Hour() / bomPrecipWindowHours) + 1) * bomPrecipWindowHours
	return time.Date(utc.Year(), utc.Month(), utc.Day(), 0, 0, 0, 0, time.UTC).Add(time.Duration(nextHour) * time.Hour)
}
