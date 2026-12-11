package forecast

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// WeatherCondition represents a categorized weather state for image generation.
type WeatherCondition string

const (
	ConditionClearWarm    WeatherCondition = "clear_warm"
	ConditionClearCool    WeatherCondition = "clear_cool"
	ConditionPartlyCloudy WeatherCondition = "partly_cloudy"
	ConditionMostlyCloudy WeatherCondition = "mostly_cloudy"
	ConditionLightRain    WeatherCondition = "light_rain"
	ConditionHeavyRain    WeatherCondition = "heavy_rain"
	ConditionStorm        WeatherCondition = "storm"
	ConditionFog          WeatherCondition = "fog"
	ConditionHot          WeatherCondition = "hot"
	ConditionFrost        WeatherCondition = "frost"
)

// IsValidCondition reports whether c is one of the known base weather conditions.
func IsValidCondition(c WeatherCondition) bool {
	_, ok := conditionPrompts[c]
	return ok
}

// TimeOfDay represents the lighting period.
type TimeOfDay string

const (
	TimeDay   TimeOfDay = "day"
	TimeDusk  TimeOfDay = "dusk"
	TimeNight TimeOfDay = "night"
	TimeDawn  TimeOfDay = "dawn"
)

// SmokeLevel represents how much smoke haze should influence the banner scene.
type SmokeLevel string

const (
	SmokeClear   SmokeLevel = "clear"
	SmokeHaze    SmokeLevel = "haze"
	SmokeVisible SmokeLevel = "smoke"
	SmokeDense   SmokeLevel = "dense_smoke"
)

const (
	// Wandiligong coordinates (matching primary station IWANDI23).
	wandiligongLat = -36.794
	wandiligongLon = 146.977

	// Standard solar elevation thresholds (degrees):
	// -0.833° is official sunrise/sunset (upper limb at horizon plus atmospheric refraction),
	// -6.0° is civil twilight (dawn/dusk boundary).
	sunriseElevationDeg       = -0.833
	civilTwilightElevationDeg = -6.0
)

// GetTimeOfDay returns the time-of-day category for Wandiligong based on
// astronomical solar elevation (civil twilight at -6° and sunrise/sunset at -0.833°).
func GetTimeOfDay(t time.Time) TimeOfDay {
	elevation, hourAngle := solarPosition(t, wandiligongLat, wandiligongLon)
	switch {
	case elevation >= sunriseElevationDeg:
		return TimeDay
	case elevation >= civilTwilightElevationDeg:
		if hourAngle < 0 {
			return TimeDawn
		}
		return TimeDusk
	default:
		return TimeNight
	}
}

// solarPosition returns the geometric solar elevation angle and solar hour angle
// (both in degrees) at instant t for the given latitude/longitude using NOAA solar
// equations. Negative hourAngle means solar morning (sun rising); non-negative means
// solar afternoon (sun setting).
func solarPosition(t time.Time, lat, lon float64) (elevationDeg, hourAngleDeg float64) {
	u := t.UTC()
	jd := float64(u.Unix())/86400.0 + float64(u.Nanosecond())/86400e9 + 2440587.5
	jc := (jd - 2451545.0) / 36525.0

	l0 := math.Mod(280.46646+jc*(36000.76983+0.0003032*jc), 360.0)
	if l0 < 0 {
		l0 += 360.0
	}
	m := 357.52911 + jc*(35999.05029-0.0001537*jc)
	e := 0.016708634 - jc*(0.000042037+0.0000001267*jc)

	l0Rad := l0 * math.Pi / 180.0
	mRad := m * math.Pi / 180.0

	center := math.Sin(mRad)*(1.914602-jc*(0.004817+0.000014*jc)) +
		math.Sin(2*mRad)*(0.019993-0.000101*jc) +
		math.Sin(3*mRad)*0.000289

	sunLon := l0 + center
	omegaRad := (125.04 - 1934.136*jc) * math.Pi / 180.0
	appLonRad := (sunLon - 0.00569 - 0.00478*math.Sin(omegaRad)) * math.Pi / 180.0

	eps0 := 23.0 + (26.0+(21.448-jc*(46.815+jc*(0.00059-jc*0.001813)))/60.0)/60.0
	epsRad := (eps0 + 0.00256*math.Cos(omegaRad)) * math.Pi / 180.0

	dec := math.Asin(math.Sin(epsRad) * math.Sin(appLonRad))

	y := math.Tan(epsRad / 2.0)
	y *= y
	eqTime := 4.0 * (180.0 / math.Pi) * (y*math.Sin(2*l0Rad) -
		2*e*math.Sin(mRad) +
		4*e*y*math.Sin(mRad)*math.Cos(2*l0Rad) -
		0.5*y*y*math.Sin(4*l0Rad) -
		1.25*e*e*math.Sin(2*mRad))

	utcMin := float64(u.Hour()*60+u.Minute()) + float64(u.Second())/60.0 + float64(u.Nanosecond())/60e9
	tst := math.Mod(utcMin+eqTime+4.0*lon, 1440.0)
	if tst < 0 {
		tst += 1440.0
	}
	ha := tst/4.0 - 180.0

	latRad := lat * math.Pi / 180.0
	sinAlt := math.Sin(latRad)*math.Sin(dec) + math.Cos(latRad)*math.Cos(dec)*math.Cos(ha*math.Pi/180.0)
	sinAlt = math.Max(-1.0, math.Min(1.0, sinAlt))

	return math.Asin(sinAlt) * 180.0 / math.Pi, ha
}

// MoonPhase represents the current lunar phase.
type MoonPhase string

const (
	MoonNew            MoonPhase = "new"
	MoonWaxingCrescent MoonPhase = "waxing_crescent"
	MoonFirstQuarter   MoonPhase = "first_quarter"
	MoonWaxingGibbous  MoonPhase = "waxing_gibbous"
	MoonFull           MoonPhase = "full"
	MoonWaningGibbous  MoonPhase = "waning_gibbous"
	MoonLastQuarter    MoonPhase = "last_quarter"
	MoonWaningCrescent MoonPhase = "waning_crescent"
)

// LunarCycle is approximately 29.53 days.
const LunarCycle = 29.53

// GetMoonPhase calculates the moon phase for a given date.
// Uses a known new moon as reference (January 6, 2000 18:14 UTC).
func GetMoonPhase(t time.Time) MoonPhase {
	// Reference new moon: January 6, 2000 18:14 UTC
	ref := time.Date(2000, 1, 6, 18, 14, 0, 0, time.UTC)

	// Days since reference
	days := t.Sub(ref).Hours() / 24

	// Position in current cycle (0 to ~29.53)
	pos := days - float64(int(days/LunarCycle))*LunarCycle
	if pos < 0 {
		pos += LunarCycle
	}

	// Divide cycle into 8 phases
	phase := int((pos / LunarCycle) * 8)

	switch phase {
	case 0:
		return MoonNew
	case 1:
		return MoonWaxingCrescent
	case 2:
		return MoonFirstQuarter
	case 3:
		return MoonWaxingGibbous
	case 4:
		return MoonFull
	case 5:
		return MoonWaningGibbous
	case 6:
		return MoonLastQuarter
	default:
		return MoonWaningCrescent
	}
}

// MoonIllumination returns approximate illumination percentage (0-100).
func MoonIllumination(t time.Time) int {
	ref := time.Date(2000, 1, 6, 18, 14, 0, 0, time.UTC)
	days := t.Sub(ref).Hours() / 24
	pos := days - float64(int(days/LunarCycle))*LunarCycle
	if pos < 0 {
		pos += LunarCycle
	}

	// Illumination follows a cosine curve
	// 0 at new moon, 100 at full moon
	angle := (pos / LunarCycle) * 2 * math.Pi
	illumination := (1 - math.Cos(angle)) / 2 * 100
	return int(illumination)
}

// MoonDescription returns a human-readable description and prompt hint for the moon.
func MoonDescription(phase MoonPhase) (name string, prompt string) {
	switch phase {
	case MoonNew:
		return "New Moon", "No visible moon, very dark sky, stars prominent"
	case MoonWaxingCrescent:
		return "Waxing Crescent", "Thin crescent moon visible"
	case MoonFirstQuarter:
		return "First Quarter", "Half moon visible"
	case MoonWaxingGibbous:
		return "Waxing Gibbous", "Nearly full moon, bright moonlight"
	case MoonFull:
		return "Full Moon", "Bright full moon illuminating the landscape"
	case MoonWaningGibbous:
		return "Waning Gibbous", "Nearly full moon, bright moonlight"
	case MoonLastQuarter:
		return "Last Quarter", "Half moon visible"
	case MoonWaningCrescent:
		return "Waning Crescent", "Thin crescent moon visible"
	default:
		return "Moon", "Moon visible in sky"
	}
}

// Thresholds for the current condition, applied to the current temperature,
// never to the day's forecast or observed extremes.
const (
	// HotTempC is the temperature at or above which it is hot now.
	HotTempC = 35.0
	// FrostTempC is the screen temperature at or below which frost is likely.
	FrostTempC = 2.0
	// WarmTempC splits a clear sky into clear_warm and clear_cool.
	WarmTempC = 25.0
)

// HeavyRainRateMMH is the station rain rate at which current rain counts as
// heavy (the Bureau of Meteorology's heavy-rain intensity).
const HeavyRainRateMMH = 7.6

// NowInput holds the current data that describes the weather now.
type NowInput struct {
	// RainRateMMH is the primary station's observed rain rate.
	RainRateMMH float64
	// Temp is the current temperature, smoothed over the last half hour so
	// keys don't flap at the thresholds; HasTemp is false when unknown.
	Temp    float64
	HasTemp bool
	// Sky is the cloud condition for the current hour (ConditionPartlyCloudy,
	// ConditionMostlyCloudy or ConditionFog), or "" for a clear or unknown sky.
	Sky WeatherCondition
}

// CurrentCondition describes the weather now. Rain comes only from the
// station's rain rate, heat and frost only from the current temperature, and
// the sky from the current hour's forecast sky (see SkyFromBOMIcon). Fog and
// overcast win over frost: cloud cover prevents frost, and fog is what you see.
func CurrentCondition(in NowInput) WeatherCondition {
	switch {
	case in.RainRateMMH >= HeavyRainRateMMH:
		return ConditionHeavyRain
	case in.RainRateMMH > 0:
		return ConditionLightRain
	case in.HasTemp && in.Temp >= HotTempC:
		return ConditionHot
	case in.Sky == ConditionFog, in.Sky == ConditionMostlyCloudy:
		return in.Sky
	case in.HasTemp && in.Temp <= FrostTempC:
		return ConditionFrost
	case in.Sky == ConditionPartlyCloudy:
		return in.Sky
	}
	if in.HasTemp && in.Temp >= WarmTempC {
		return ConditionClearWarm
	}
	return ConditionClearCool
}

// SkyFromBOMIcon maps a BOM hourly icon_descriptor to the sky it implies:
// ConditionPartlyCloudy, ConditionMostlyCloudy, ConditionFog, or "" for a
// clear sky. Rain and storm icons are a forecast for the hour, not
// observed rain, so they only imply cloud. ok is false for an empty or
// unknown icon.
func SkyFromBOMIcon(icon string) (sky WeatherCondition, ok bool) {
	switch strings.ToLower(strings.TrimSpace(icon)) {
	case "sunny", "clear", "mostly_sunny", "hazy", "wind", "windy", "dust", "dusty", "frost":
		return "", true
	case "partly_cloudy":
		return ConditionPartlyCloudy, true
	case "cloudy", "shower", "showers", "light_shower", "heavy_shower", "rain", "light_rain",
		"storm", "storms", "snow", "cyclone", "tropicalcyclone":
		return ConditionMostlyCloudy, true
	case "fog":
		return ConditionFog, true
	}
	return "", false
}

// Cloud cover (%) thresholds for SkyFromCloudCover.
const (
	MostlyCloudyCoverPct = 70.0
	PartlyCloudyCoverPct = 30.0
)

// SkyFromCloudCover maps a model's hourly cloud cover (%) to a sky:
// ConditionMostlyCloudy from 70%, ConditionPartlyCloudy from 30%, else ""
// for clear. Cloud cover can't indicate fog.
func SkyFromCloudCover(pct float64) WeatherCondition {
	switch {
	case pct >= MostlyCloudyCoverPct:
		return ConditionMostlyCloudy
	case pct >= PartlyCloudyCoverPct:
		return ConditionPartlyCloudy
	}
	return ""
}

// ConditionWithTime combines a weather condition with time of day for cache keys.
func ConditionWithTime(condition WeatherCondition, tod TimeOfDay) WeatherCondition {
	return WeatherCondition(fmt.Sprintf("%s_%s", condition, tod))
}

// ConditionWithTimeAndSmoke combines weather, time of day, and smoke level for image cache keys.
func ConditionWithTimeAndSmoke(condition WeatherCondition, tod TimeOfDay, smoke SmokeLevel) WeatherCondition {
	if smoke == "" {
		smoke = SmokeClear
	}
	return WeatherCondition(fmt.Sprintf("%s_%s_%s", condition, tod, smoke))
}

// SmokeLevelFromAirQuality derives a visual smoke band from the latest air quality reading.
// AQI is preferred when present; PM2.5 is used as a fallback.
func SmokeLevelFromAirQuality(aqi int, hasAQI bool, pm25 float64) SmokeLevel {
	if hasAQI {
		switch {
		case aqi > 150:
			return SmokeDense
		case aqi > 100:
			return SmokeVisible
		case aqi > 50:
			return SmokeHaze
		default:
			return SmokeClear
		}
	}

	switch {
	case pm25 > 55:
		return SmokeDense
	case pm25 > 35:
		return SmokeVisible
	case pm25 > 12:
		return SmokeHaze
	default:
		return SmokeClear
	}
}

// baseStylePrompt defines the consistent visual style for all generated images.
const baseStylePrompt = `Serene watercolor landscape painting of Wandiligong valley in the Australian Alps.
Rolling green hills with eucalyptus trees, distant mountains in soft purple haze.
Style: impressionistic watercolor, soft gradients, muted earth tones, peaceful and minimal.
Wide panoramic composition suitable for a website header banner.
No text, no people, no buildings, no animals.`

// conditionPrompts maps each weather condition to specific visual elements (time-neutral).
var conditionPrompts = map[WeatherCondition]string{
	ConditionClearWarm:    "Warm temperature, clear sky, no clouds, vibrant green grass and trees.",
	ConditionClearCool:    "Cool temperature, clear sky, no clouds, crisp air feeling.",
	ConditionPartlyCloudy: "Scattered clouds drifting across sky, patches of clear sky visible.",
	ConditionMostlyCloudy: "Overcast, heavy cloud cover, soft diffused light, muted colors.",
	ConditionLightRain:    "Light rain falling, wet glistening foliage, grey sky, fresh feeling.",
	ConditionHeavyRain:    "Heavy rain, dark grey clouds, dramatic atmosphere, wet surfaces.",
	ConditionStorm:        "Dramatic stormy sky, dark threatening clouds, wind in trees.",
	ConditionFog:          "Mist floating through valley, ethereal atmosphere, soft edges, mysterious.",
	ConditionHot:          "Very hot, dry golden grass, heat shimmer effect.",
	ConditionFrost:        "Cold, frost on grass, cold blue tones, bare trees, crisp air.",
}

// timePrompts adds lighting context for each time of day.
var timePrompts = map[TimeOfDay]string{
	TimeDawn:  "Early dawn, soft pink and orange glow on horizon, cool blue shadows, quiet stillness before sunrise.",
	TimeDay:   "Midday, bright daylight, full sun high in sky, clear visibility, warm natural lighting.",
	TimeDusk:  "Sunset, golden hour, warm orange and pink sky, sun setting behind mountains, long shadows, peaceful evening.",
	TimeNight: "NIGHTTIME SCENE. Dark night sky, no sunlight. Moon visible. Stars scattered across deep blue-black sky. Landscape lit only by soft silvery moonlight. Dark silhouettes of trees and hills. Nocturnal, peaceful, quiet night atmosphere.",
}

var smokePrompts = map[SmokeLevel]string{
	SmokeHaze:    "A faint woodsmoke haze lingers in the valley, slightly softening the distant ridgelines.",
	SmokeVisible: "Visible woodsmoke hangs through the valley, reducing distant visibility and muting contrast.",
	SmokeDense:   "Heavy woodsmoke fills the valley with a dense brown-grey veil, strongly reducing visibility and muting contrast.",
}

// BuildPrompt creates the full image generation prompt for a weather condition.
func BuildPrompt(condition WeatherCondition) string {
	conditionDesc, ok := conditionPrompts[condition]
	if !ok {
		conditionDesc = conditionPrompts[ConditionClearCool]
	}
	return fmt.Sprintf("%s\n\nWeather: %s", baseStylePrompt, conditionDesc)
}

// BuildPromptWithTime creates the full image generation prompt including time of day.
func BuildPromptWithTime(condition WeatherCondition, tod TimeOfDay) string {
	conditionDesc, ok := conditionPrompts[condition]
	if !ok {
		conditionDesc = conditionPrompts[ConditionClearCool]
	}
	timeDesc := timePrompts[tod]

	// Put time of day FIRST and emphasize it strongly
	return fmt.Sprintf("%s\n\n%s\n\nWeather conditions: %s", timeDesc, baseStylePrompt, conditionDesc)
}

// BuildPromptWithTimeAndMoon creates prompt including moon phase for night scenes.
func BuildPromptWithTimeAndMoon(condition WeatherCondition, tod TimeOfDay, moon MoonPhase) string {
	return BuildPromptWithTimeAndMoonAndSmoke(condition, tod, moon, SmokeClear)
}

// BuildPromptWithTimeAndMoonAndSmoke creates a prompt including moon phase and smoke haze.
func BuildPromptWithTimeAndMoonAndSmoke(condition WeatherCondition, tod TimeOfDay, moon MoonPhase, smoke SmokeLevel) string {
	conditionDesc, ok := conditionPrompts[condition]
	if !ok {
		conditionDesc = conditionPrompts[ConditionClearCool]
	}

	timeDesc := timePrompts[tod]

	// For night, add moon phase info
	if tod == TimeNight {
		_, moonPrompt := MoonDescription(moon)
		timeDesc = fmt.Sprintf("NIGHTTIME SCENE. %s. Dark night sky, no sunlight. Stars scattered across deep blue-black sky. Landscape lit by moonlight. Dark silhouettes of trees and hills. Nocturnal, peaceful atmosphere.", moonPrompt)
	}

	prompt := fmt.Sprintf("%s\n\n%s\n\nWeather conditions: %s", timeDesc, baseStylePrompt, conditionDesc)
	if smokePrompt, ok := smokePrompts[smoke]; ok {
		prompt += "\n\nAir quality: " + smokePrompt
	}
	return prompt
}
