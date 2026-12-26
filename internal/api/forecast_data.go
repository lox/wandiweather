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
	now := s.nowTime()
	observations, err := s.gatherObservations(now)
	if err != nil {
		return nil, err
	}
	outlook, err := s.buildOutlook(now, observations)
	if err != nil {
		return nil, err
	}
	return s.buildForecastData(now, outlook), nil
}

// buildOutlook builds the request's daily outlook from the latest fresh
// forecasts, the correction stats and the gathered readings.
func (s *Server) buildOutlook(now time.Time, observations *stationObservations) (*forecast.Outlook, error) {
	forecasts, err := s.latestFreshForecasts(now)
	if err != nil {
		return nil, err
	}
	correctionStats, err := s.store.GetAllCorrectionStats()
	if err != nil {
		log.Printf("get correction stats: %v", err)
	}
	return forecast.BuildOutlook(forecast.OutlookInput{
		Forecasts:       forecasts,
		CorrectionStats: correctionStats,
		Now:             now.In(s.loc),
		Today: observations.withObservations(forecast.TodayTempInput{
			BiasCorrector: forecast.NewBiasCorrector(s.store),
			Nowcaster:     forecast.NewNowcaster(s.store, s.loc),
		}),
		WUIsNightText: s.wuIsNightText,
	}), nil
}

// buildForecastData lays out the next five days of the outlook.
func (s *Server) buildForecastData(now time.Time, outlook *forecast.Outlook) *ForecastData {
	stats, err := s.store.GetVerificationStats()
	if err != nil {
		log.Printf("get verification stats: %v", err)
	}

	precipLookup := s.freshPrecipLookup(now)
	var days []ForecastDay
	for i := 0; i < 5; i++ {
		if day := outlook.Day(i); day != nil {
			display, amount, known := day.Precip(precipLookup)
			d := ForecastDay{
				Day:                *day,
				SFSymbol:           dailySymbol(day.Condition()),
				PrecipDisplay:      display,
				GeneratedNarrative: day.Narrative(),
			}
			if chance, source := day.PrecipChance(); source != "" {
				d.EffectivePrecipPct = &chance
			} else if known && display == "" {
				d.PrecipDisplay = fmt.Sprintf("%gmm", math.Round(amount*10)/10)
			}
			hi, lo, haveHi, haveLo := day.Temps()
			// Independently corrected bounds may conflict as a pair even
			// though Tonight can still use the low on its own.
			if haveHi && haveLo && hi < lo {
				d.GeneratedNarrative = day.Condition()
				haveHi, haveLo = false, false
			}
			if haveHi {
				d.EffectiveMax = &hi
			}
			if haveLo {
				d.EffectiveMin = &lo
			}
			days = append(days, d)
		}
	}

	sourceMeta := "WU bias-corrected"
	for _, d := range outlook.Days {
		if d.BOM != nil {
			sourceMeta = "BOM + WU bias-corrected"
			break
		}
	}
	data := &ForecastData{Days: days, SourceMeta: sourceMeta}
	if wuStats, ok := stats[models.SourceWU]; ok {
		data.WUStats = &wuStats
		data.HasStats = true
	}
	if bomStats, ok := stats[models.SourceBOMDaily]; ok {
		data.BOMStats = &bomStats
		data.HasStats = true
	}
	return data
}

func dailySymbol(condition string) string {
	c := strings.ToLower(condition)
	switch {
	case strings.Contains(c, "thunder"), strings.Contains(c, "storm"):
		return "cloud.bolt.rain.fill"
	case strings.Contains(c, "snow"):
		return "cloud.snow.fill"
	case strings.Contains(c, "shower"), strings.Contains(c, "rain"), strings.Contains(c, "drizzle"):
		return "cloud.rain.fill"
	case strings.Contains(c, "partly cloudy"), strings.Contains(c, "mostly sunny"), strings.Contains(c, "sun and clouds"):
		return "cloud.sun.fill"
	case strings.Contains(c, "cloud"), strings.Contains(c, "overcast"):
		return "cloud.fill"
	case strings.Contains(c, "sunny"), c == "clear":
		return "sun.max.fill"
	}
	return ""
}

func (d ForecastDay) RainLabel() string {
	amount := strings.Replace(d.PrecipDisplay, "mm", " mm", 1)
	if d.EffectivePrecipPct == nil {
		if amount == "" {
			return "Rain unavailable"
		}
		return amount
	}
	label := fmt.Sprintf("%d%% rain", *d.EffectivePrecipPct)
	if amount != "" {
		label += " · " + amount
	}
	return label
}

const (
	defaultHourlyForecastHours = 24
	maxHourlyForecastHours     = 72
	bomPrecipWindowHours       = 3
)

func (s *Server) getHourlyForecastData(now time.Time, hours int, localTemps bool) (*HourlyForecastData, error) {
	start := now.UTC().Truncate(time.Hour)
	// Start from the enclosing 3-hour UTC window boundary and fetch up to 2 trailing
	// hours so both the first and final 3-hour rain blocks have all 3 hours available
	// before trimming back to [start, start+hours).
	leadHours := start.Hour() % bomPrecipWindowHours
	winStart := start.Add(-time.Duration(leadHours) * time.Hour)
	fetchLimit := hours + leadHours + bomPrecipWindowHours - 1
	end := start.Add(time.Duration(maxHourlyForecastHours+bomPrecipWindowHours) * time.Hour)

	periods, err := s.store.GetLatestForecastPeriodsForLocation(
		models.SourceOpenMeteoECMWF,
		models.LocationWandiligong,
		"hourly",
		winStart,
		end,
		fetchLimit,
	)
	if err != nil {
		return nil, err
	}

	data := &HourlyForecastData{
		Source:       models.SourceOpenMeteoECMWF,
		LocationID:   models.LocationWandiligong,
		LocationName: liveHourlyLocationName,
		Hours:        make([]HourlyForecastPoint, 0, len(periods)),
	}

	allPoints := make([]HourlyForecastPoint, 0, len(periods))
	for _, period := range periods {
		allPoints = append(allPoints, buildHourlyForecastPoint(period, s.loc))
	}

	if data.Source != models.SourceBOMHourly {
		aggregateThreeHourPrecip(allPoints, s.loc)
	}

	for i, pt := range allPoints {
		if pt.Time.Before(start) {
			continue
		}
		if data.FetchedAt == nil {
			fetchedAt := periods[i].FetchedAt.In(s.loc)
			data.FetchedAt = &fetchedAt
			data.Stale = now.Sub(fetchedAt) > hourlyForecastMaxAge
		}
		data.Hours = append(data.Hours, pt)
		if len(data.Hours) >= hours {
			break
		}
	}

	if localTemps && data.FetchedAt != nil && !data.Stale && !data.FetchedAt.After(now) {
		s.applyLocalHourly(now.In(s.loc), data, allPoints)
	}
	return data, nil
}

// aggregateThreeHourPrecip rolls complete 3-hour UTC-aligned blocks of 1-hour
// Open-Meteo precipitation into the same 3-hour windows BOM used (max chance,
// summed mm). Incomplete edge blocks keep their 1-hour values so partial sums
// are never published as full 3-hour totals.
func aggregateThreeHourPrecip(points []HourlyForecastPoint, loc *time.Location) {
	type windowAgg struct {
		end         time.Time
		count       int
		hasChance   bool
		maxChance   int
		hasAmount   bool
		amountCount int
		sumMM       float64
	}
	aggs := make(map[int64]*windowAgg)
	for _, pt := range points {
		winEnd := bomThreeHourWindowEnd(pt.Time)
		key := winEnd.Unix()
		agg := aggs[key]
		if agg == nil {
			agg = &windowAgg{end: winEnd.In(loc)}
			aggs[key] = agg
		}
		agg.count++
		if pt.PrecipChance != nil {
			agg.hasChance = true
			if *pt.PrecipChance > agg.maxChance {
				agg.maxChance = *pt.PrecipChance
			}
		}
		if pt.PrecipMax != nil {
			agg.hasAmount = true
			agg.amountCount++
			agg.sumMM += *pt.PrecipMax
		}
	}
	for i := range points {
		winEnd := bomThreeHourWindowEnd(points[i].Time)
		agg := aggs[winEnd.Unix()]
		if agg == nil || agg.count != bomPrecipWindowHours || (!agg.hasChance && !agg.hasAmount) {
			continue
		}
		if agg.hasAmount && agg.amountCount != bomPrecipWindowHours {
			continue
		}
		points[i].PrecipWindowHours = bomPrecipWindowHours
		we := agg.end
		points[i].PrecipWindowEnd = &we
		if agg.hasChance {
			c := agg.maxChance
			points[i].PrecipChance = &c
		}
		if agg.hasAmount {
			sum := math.Round(agg.sumMM*10) / 10
			points[i].PrecipMin = &sum
			points[i].PrecipMax = &sum
		}
	}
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
		case models.ForecastMetricCloudCover:
			if component.Value.Valid {
				v := int(math.Round(component.Value.Float64))
				point.CloudCover = &v
			}
		}
	}

	if hasPrecip {
		if period.Source == models.SourceBOMHourly {
			point.PrecipWindowHours = bomPrecipWindowHours
			windowEnd := bomThreeHourWindowEnd(period.PeriodStart).In(loc)
			point.PrecipWindowEnd = &windowEnd
		} else {
			point.PrecipWindowHours = 1
			windowEnd := period.PeriodStart.Add(time.Hour).In(loc)
			point.PrecipWindowEnd = &windowEnd
		}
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
)

// wuIsNightText reports whether a WU forecast row's narrative is WU's night
// text. From mid-afternoon WU's 5-day API drops day 0's day part and returns
// the night text as the day's narrative, so the row is stored with a night
// part and no day part. A row with neither (no daypart data) is not flagged.
func (s *Server) wuIsNightText(wu *models.Forecast) bool {
	if wu == nil || wu.ID == 0 {
		return false
	}
	kinds, err := s.store.ForecastPeriodKinds(wu.ID)
	if err != nil {
		log.Printf("wu day part %d: %v", wu.ID, err)
		return false
	}
	return kinds["night"] && !kinds["day"]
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
	return nightSkyIndex(sky), true
}

// nightSkyIndex returns the index in nightSkies for a sky condition.
func nightSkyIndex(sky forecast.WeatherCondition) int {
	switch sky {
	case forecast.ConditionPartlyCloudy:
		return 2
	case forecast.ConditionMostlyCloudy:
		return 3
	case forecast.ConditionFog:
		return 4
	}
	return 0
}

// periodSky returns the sky an hourly period describes: from BOM's
// icon_descriptor, or from Open-Meteo's cloud_cover (see
// forecast.SkyFromCloudCover). ok is false when it has neither, or an
// unknown icon.
func periodSky(p models.ForecastPeriod) (sky forecast.WeatherCondition, ok bool) {
	if c, has := p.Component(models.ForecastMetricIcon); has {
		sky, ok = forecast.SkyFromBOMIcon(c.TextValue.String)
		if !ok {
			log.Printf("unknown BOM icon_descriptor %q, treating the sky as clear", c.TextValue.String)
		}
		return sky, ok
	}
	if c, has := p.Component(models.ForecastMetricCloudCover); has && c.Value.Valid {
		return forecast.SkyFromCloudCover(c.Value.Float64), true
	}
	return "", false
}

// tonightSummary describes tonight from hourly periods (BOM, or Open-Meteo
// during a BOM outage) running from now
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
		} else if sky, ok := periodSky(h); ok {
			counts[nightSkyIndex(sky)]++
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

// tonightNarrative joins tonight's sky and rain summary with tonight's low,
// led by "Tonight:" so it reads as tonight where shipped iOS builds show it
// untitled beside today's high and low.
func tonightNarrative(summary string, low *float64) string {
	parts := []string{}
	if summary != "" {
		parts = append(parts, summary)
	}
	if low != nil {
		parts = append(parts, fmt.Sprintf("Low %d°C.", int(math.Round(*low))))
	}
	if len(parts) == 0 {
		return ""
	}
	text := strings.Join(parts, " ")
	return "Tonight: " + strings.ToLower(text[:1]) + text[1:]
}

// tonightHours returns the hourly sky periods from the current hour to
// tomorrow morning (see skyHours).
func (s *Server) tonightHours(now time.Time) []models.ForecastPeriod {
	local := now.In(s.loc)
	end := time.Date(local.Year(), local.Month(), local.Day()+1, tonightEndHour, 0, 0, 0, s.loc)
	return s.skyHours(now, end)
}

// skyHours returns hourly periods from the current hour until end that
// describe the sky: BOM hourly (icon_descriptor) when its latest fetch is
// usable, otherwise Open-Meteo ECMWF (cloud_cover), or nil without either.
func (s *Server) skyHours(now, end time.Time) []models.ForecastPeriod {
	if hours := s.latestHours(models.SourceBOMHourly, models.LocationBOMWandiligong, now, end); hours != nil {
		return hours
	}
	return s.latestHours(models.SourceOpenMeteoECMWF, models.LocationWandiligong, now, end)
}

// latestHours returns a source's latest hourly periods from the current hour
// until end, or nil when that fetch is older than bomHourlyMaxAge.
func (s *Server) latestHours(source, locationID string, now, end time.Time) []models.ForecastPeriod {
	start := now.UTC().Truncate(time.Hour)
	periods, err := s.store.GetLatestForecastPeriodsForLocation(
		source, locationID, "hourly", start, end.UTC(), maxHourlyForecastHours)
	if err != nil {
		log.Printf("%s hourly: %v", source, err)
		return nil
	}
	if len(periods) == 0 || now.Sub(periods[0].FetchedAt) > bomHourlyMaxAge {
		return nil
	}
	return periods
}

// morningLowObserved reports whether today's low has passed and the station
// read through it, with a reading in the hour before sunrise, so a station
// that stopped overnight doesn't turn a midnight reading into the low.
func (s *Server) morningLowObserved(stationID string, now time.Time) bool {
	if !forecast.MorningLowPassed(now) {
		return false
	}
	sunrise := forecast.Sunrise(now.In(s.loc))
	r, err := s.store.GetMaxTemp(stationID, sunrise.Add(-time.Hour), sunrise)
	if err != nil {
		log.Printf("readings before sunrise %s: %v", stationID, err)
		return false
	}
	return r.Valid
}

// daytimeMax returns a station's highest reading today from BOM's 9 AM day
// start, which ComputeTodayTemps uses as a floor on today's high.
func (s *Server) daytimeMax(stationID string, now time.Time) (float64, bool) {
	local := now.In(s.loc)
	y, m, d := local.Date()
	start := time.Date(y, m, d, forecast.BOMDayStartHour, 0, 0, 0, s.loc)
	end := time.Date(y, m, d+1, 0, 0, 0, 0, s.loc)
	max, err := s.store.GetMaxTemp(stationID, start, end)
	if err != nil {
		log.Printf("daytime max %s: %v", stationID, err)
		return 0, false
	}
	return max.Float64, max.Valid
}

// bomHourlyMaxAge is how old the latest hourly fetch (BOM, then Open-Meteo)
// may be before the current sky and tonight's summary stop using it. Each
// fetch covers days ahead, so an older fetch's forecast for this hour still
// beats assuming a clear sky during an outage.
const bomHourlyMaxAge = 24 * time.Hour
