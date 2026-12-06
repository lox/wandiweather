package api

import (
	"fmt"
	"log"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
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

	dayMap := buildForecastDayMap(forecasts, correctionStats, today)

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
	if bomStats, ok := stats[liveBOMForecastSource]; ok {
		data.BOMStats = &bomStats
		data.HasStats = true
	}

	return data, nil
}

// buildForecastDayMap groups the latest WU and BOM daily forecasts by date
// (YYYY-MM-DD) with their bias-corrected temperatures, as the 5-day outlook
// shows them.
func buildForecastDayMap(forecasts map[string][]models.Forecast, correctionStats map[string]map[string]map[int]*store.CorrectionStats, now time.Time) map[string]*ForecastDay {
	todayDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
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
			if bias := forecast.LookupBiasWithFallback(correctionStats, "wu", "tmax", fc.DayOfForecast); bias.DayUsed >= 0 {
				corrected := fc.TempMax.Float64 - bias.Bias
				dayMap[key].WUCorrectedMax = &corrected
			}
		}
		if fc.TempMin.Valid {
			if bias := forecast.LookupBiasWithFallback(correctionStats, "wu", "tmin", fc.DayOfForecast); bias.DayUsed >= 0 {
				corrected := fc.TempMin.Float64 - bias.Bias
				dayMap[key].WUCorrectedMin = &corrected
			}
		}
	}

	for _, fc := range forecasts[liveBOMForecastSource] {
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

		if fc.TempMax.Valid {
			if bias := forecast.LookupBiasWithFallback(correctionStats, liveBOMForecastSource, "tmax", fc.DayOfForecast); bias.DayUsed >= 0 {
				corrected := fc.TempMax.Float64 - bias.Bias
				dayMap[key].BOMCorrectedMax = &corrected
			}
		}
		if fc.TempMin.Valid {
			if bias := forecast.LookupBiasWithFallback(correctionStats, liveBOMForecastSource, "tmin", fc.DayOfForecast); bias.DayUsed >= 0 {
				corrected := fc.TempMin.Float64 - bias.Bias
				dayMap[key].BOMCorrectedMin = &corrected
			}
		}
	}

	if day, ok := dayMap[todayDate.Format("2006-01-02")]; ok {
		day.wuNightText = wuDay0IsNightText(now)
	}
	return dayMap
}

func dayTempBounds(day ForecastDay) (minVal, maxVal float64, ok bool) {
	hi, lo, haveHi, haveLo := chooseTemps(&day)
	return lo, hi, haveLo && haveHi && hi >= lo
}

func chooseDailyPrecipChance(bom, wu *models.Forecast) (int64, bool) {
	if bom != nil && bom.PrecipChance.Valid {
		return bom.PrecipChance.Int64, true
	}
	if wu != nil && wu.PrecipChance.Valid {
		return wu.PrecipChance.Int64, true
	}
	return 0, false
}

func populateRangeBars(days []ForecastDay) {
	var weekMin, weekMax float64
	haveBounds := false
	for i := range days {
		if chance, ok := chooseDailyPrecipChance(days[i].BOM, days[i].WU); ok {
			days[i].EffectivePrecipPct = chance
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

	if day.WU != nil && day.WU.Narrative.Valid && !day.wuNightText {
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

// chooseTemps returns the best available temps, matching ComputeTodayTemps:
// display temps first, then the preferred source (BOM for max, WU for min),
// bias-corrected when stats exist and raw otherwise, then the other source
// the same way.
func chooseTemps(day *ForecastDay) (hi, lo float64, haveHi, haveLo bool) {
	switch {
	case day.DisplayMax != nil:
		hi, haveHi = *day.DisplayMax, true
	case day.BOMCorrectedMax != nil:
		hi, haveHi = *day.BOMCorrectedMax, true
	case day.BOM != nil && day.BOM.TempMax.Valid:
		hi, haveHi = day.BOM.TempMax.Float64, true
	case day.WUCorrectedMax != nil:
		hi, haveHi = *day.WUCorrectedMax, true
	case day.WU != nil && day.WU.TempMax.Valid:
		hi, haveHi = day.WU.TempMax.Float64, true
	}

	switch {
	case day.DisplayMin != nil:
		lo, haveLo = *day.DisplayMin, true
	case day.WUCorrectedMin != nil:
		lo, haveLo = *day.WUCorrectedMin, true
	case day.WU != nil && day.WU.TempMin.Valid:
		lo, haveLo = day.WU.TempMin.Float64, true
	case day.BOMCorrectedMin != nil:
		lo, haveLo = *day.BOMCorrectedMin, true
	case day.BOM != nil && day.BOM.TempMin.Valid:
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
		source := liveBOMForecastSource
		if day.BOM != nil && day.BOM.Source != "" {
			source = day.BOM.Source
		}
		if r, err := store.GetLastForecastPrecipRange(source, day.Date); err == nil && r != "" {
			return formatPrecipRange(r)
		}
	}
	if day.WU != nil && day.WU.PrecipAmount.Valid && day.WU.PrecipAmount.Float64 >= 0.5 {
		return fmt.Sprintf("%.0fmm", day.WU.PrecipAmount.Float64)
	}
	return ""
}

// precipRangeLookup is the subset of store needed for precip display.
type precipRangeLookup interface {
	GetLastForecastPrecipRange(source string, validDate time.Time) (string, error)
}

// formatPrecipRange converts BOM's "25 to 60 mm" to compact "25–60mm" and
// omits zero-rain ranges such as "0 mm" or "0 to 0 mm".
func formatPrecipRange(s string) string {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return ""
	}
	parts := strings.SplitN(trimmed, " to ", 2)
	if len(parts) == 2 {
		loStr := strings.TrimSpace(parts[0])
		hiStr := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(parts[1]), "mm"))
		if lo, err1 := strconv.ParseFloat(loStr, 64); err1 == nil {
			if hi, err2 := strconv.ParseFloat(hiStr, 64); err2 == nil && lo <= 0 && hi <= 0 {
				return ""
			}
		}
		return loStr + "–" + hiStr + "mm"
	}
	valStr := strings.TrimSpace(strings.TrimSuffix(trimmed, "mm"))
	if v, err := strconv.ParseFloat(valStr, 64); err == nil {
		if v <= 0 {
			return ""
		}
		return valStr + "mm"
	}
	return trimmed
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
		case models.ForecastMetricUV:
			if component.Value.Valid {
				v := component.Value.Float64
				point.UV = &v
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

// Forecast periods the Today card describes, like BOM's "Rest of today" and
// "Tonight".
const (
	periodToday       = "today"
	periodRestOfToday = "rest_of_today"
	periodTonight     = "tonight"

	// restOfTodayHour is when the morning low is behind us.
	restOfTodayHour = 12
	// tonightHour is the latest local hour the card switches to tonight;
	// it switches at sunset when that comes first.
	tonightHour = 18
	// tonightEndHour is the local hour tonight's hourly summary runs to.
	tonightEndHour = 6
	// wuNightTextHour is when WU's 5-day API drops today's day part and
	// returns the night text as day 0's narrative.
	wuNightTextHour = 15
)

// wuDay0IsNightText reports whether WU's day-0 narrative is its night text.
func wuDay0IsNightText(now time.Time) bool {
	return now.Hour() >= wuNightTextHour
}

// todayPeriod returns the part of the local day the Today card describes:
// today until noon, the rest of today until the earlier of 6 PM and sunset,
// then tonight until midnight.
func todayPeriod(now time.Time) string {
	h := now.Hour()
	switch {
	case h >= tonightHour, h >= restOfTodayHour && forecast.GetTimeOfDay(now) != forecast.TimeDay:
		return periodTonight
	case h >= restOfTodayHour:
		return periodRestOfToday
	default:
		return periodToday
	}
}

func periodLabel(period string) string {
	switch period {
	case periodRestOfToday:
		return "Rest of today"
	case periodTonight:
		return "Tonight"
	default:
		return "Today"
	}
}

// restOfTodayNarrative is today's text without the low, which is behind us
// by the afternoon.
func restOfTodayNarrative(day *ForecastDay) string {
	cond := chooseCondition(day)
	hi, _, haveHi, _ := chooseTemps(day)
	var parts []string
	if cond != "" {
		parts = append(parts, cond+".")
	}
	if haveHi {
		parts = append(parts, fmt.Sprintf("High %d°C.", int(math.Round(hi))))
	}
	return strings.Join(parts, " ")
}

// Night sky wording, ordered from clearest to cloudiest so ties in
// tonightSummary resolve to the cloudier sky.
var nightSkies = []string{"Clear", "Mostly clear", "Partly cloudy", "Cloudy", "Fog"}

// nightSkyFromBOMIcon returns the index in nightSkies for a BOM hourly icon.
func nightSkyFromBOMIcon(icon string) (int, bool) {
	if strings.EqualFold(strings.TrimSpace(icon), "mostly_sunny") {
		return 1, true
	}
	sky, ok := forecast.SkyFromBOMIcon(icon)
	if !ok {
		return 0, false
	}
	switch sky {
	case forecast.ConditionPartlyCloudy:
		return 2, true
	case forecast.ConditionMostlyCloudy:
		return 3, true
	case forecast.ConditionFog:
		return 4, true
	}
	return 0, true
}

// tonightSummary describes tonight from BOM hourly periods running from now
// to tomorrow morning: the most common sky, then showers or storms when an
// hour's rain chance reaches 30%, with their timing when they start more
// than two hours from now. maxChance is the highest hourly rain chance, or
// -1 without rain chances.
func tonightSummary(hours []models.ForecastPeriod, now time.Time, loc *time.Location) (text string, maxChance int) {
	counts := make([]int, len(nightSkies))
	maxChance = -1
	var firstWet time.Time
	storm := false
	for _, h := range hours {
		if c, ok := h.Component(models.ForecastMetricIcon); ok {
			if i, ok := nightSkyFromBOMIcon(c.TextValue.String); ok {
				counts[i]++
			}
			if strings.Contains(strings.ToLower(c.TextValue.String), "storm") {
				storm = true
			}
		}
		if c, ok := h.Component(models.ForecastMetricPrecipChance); ok && c.Value.Valid {
			chance := int(math.Round(c.Value.Float64))
			if chance > maxChance {
				maxChance = chance
			}
			if chance >= 30 && firstWet.IsZero() {
				firstWet = h.PeriodStart
			}
		}
	}

	var parts []string
	best := -1
	for i, n := range counts {
		if n > 0 && (best < 0 || n >= counts[best]) {
			best = i
		}
	}
	if best >= 0 {
		parts = append(parts, nightSkies[best]+".")
	}

	if maxChance >= 30 {
		kind := "showers"
		if storm {
			kind = "storms"
		}
		rain := "Chance of " + kind
		if maxChance >= 60 {
			rain = strings.ToUpper(kind[:1]) + kind[1:] + " likely"
		}
		if firstWet.Sub(now) >= 2*time.Hour {
			if local := firstWet.In(loc); local.Day() != now.In(loc).Day() {
				rain += " after midnight"
			} else {
				rain += " later tonight"
			}
		}
		parts = append(parts, rain+".")
	}
	return strings.Join(parts, " "), maxChance
}

// tonightNarrative joins tonight's sky and rain summary with tonight's low.
func tonightNarrative(summary string, low *float64) string {
	parts := []string{}
	if summary != "" {
		parts = append(parts, summary)
	}
	if low != nil {
		parts = append(parts, fmt.Sprintf("Low %d°C.", int(math.Round(*low))))
	}
	return strings.Join(parts, " ")
}

// tonightHours returns the latest BOM hourly periods from the current hour
// to tomorrow morning, or nil when the latest fetch is stale.
func (s *Server) tonightHours(now time.Time) []models.ForecastPeriod {
	local := now.In(s.loc)
	end := time.Date(local.Year(), local.Month(), local.Day()+1, tonightEndHour, 0, 0, 0, s.loc)
	return s.latestBOMHours(now, end)
}

// latestBOMHours returns the latest BOM hourly periods from the current hour
// until end, or nil when that fetch is older than bomHourlyMaxAge.
func (s *Server) latestBOMHours(now, end time.Time) []models.ForecastPeriod {
	start := now.UTC().Truncate(time.Hour)
	periods, err := s.store.GetLatestForecastPeriodsForLocation(
		liveBOMHourlyForecastSource, wandiligongBOMLocationID, "hourly", start, end.UTC(), maxHourlyForecastHours)
	if err != nil {
		log.Printf("bom hourly: %v", err)
		return nil
	}
	if len(periods) == 0 || now.Sub(periods[0].FetchedAt) > bomHourlyMaxAge {
		return nil
	}
	return periods
}

// bomHourlyMaxAge is how old the latest BOM hourly fetch may be before the
// current sky and tonight's summary stop using it (it is fetched hourly).
const bomHourlyMaxAge = 6 * time.Hour
