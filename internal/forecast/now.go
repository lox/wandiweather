package forecast

// LightRainRateMMH is the upper bound of light rain (Bureau of Meteorology).
const LightRainRateMMH = 2.5

// Now is the weather now, built once per request by NewNow. The hero label,
// /api/current, the widget's condition block, the banner and OG images, the
// page palette and the scheduler's pre-generated banner all read it, so the
// label, icon, image key and palette cannot disagree.
type Now struct {
	Base      WeatherCondition
	TimeOfDay TimeOfDay
	Smoke     SmokeLevel
	// RainRateMMH is the primary station's rain rate, 0 when dry or unknown.
	RainRateMMH float64
}

// NewNow describes the weather now from the current inputs, the time of
// day and the smoke level.
func NewNow(in NowInput, tod TimeOfDay, smoke SmokeLevel) Now {
	if smoke == "" {
		smoke = SmokeClear
	}
	return Now{Base: CurrentCondition(in), TimeOfDay: tod, Smoke: smoke, RainRateMMH: in.RainRateMMH}
}

// Key is the banner image cache key, e.g. "clear_warm_day_clear".
func (n Now) Key() WeatherCondition {
	return ConditionWithTimeAndSmoke(n.Base, n.TimeOfDay, n.Smoke)
}

// IsNight reports whether the sun is well down (not dawn or dusk).
func (n Now) IsNight() bool { return n.TimeOfDay == TimeNight }

// IsRaining reports whether the station is recording rain now.
func (n Now) IsRaining() bool { return n.RainRateMMH > 0 }

// Palette is the page and widget colour palette.
func (n Now) Palette() Palette { return GetPalette(n.Base, n.TimeOfDay) }

func (n Now) smoky() bool { return n.Smoke == SmokeVisible || n.Smoke == SmokeDense }

// Label describes the sky now, in the same precedence as SFSymbol, so the
// label never contradicts the icon: station rain first (by rate), then
// visible smoke, then the condition. A clear sky reads "Clear" while the sun
// is down, without the warm/cool wording. Forecast wording belongs on the
// Today card.
func (n Now) Label() string {
	if n.IsRaining() {
		switch {
		case n.RainRateMMH >= HeavyRainRateMMH:
			return "Heavy Rain"
		case n.RainRateMMH < LightRainRateMMH:
			return "Light Rain"
		}
		return "Raining"
	}
	if n.smoky() {
		return "Smoky"
	}
	if n.TimeOfDay != TimeDay && (n.Base == ConditionClearWarm || n.Base == ConditionClearCool) {
		return "Clear"
	}
	return ConditionName(n.Base)
}

// SFSymbol is the iOS SF Symbol for the weather now.
func (n Now) SFSymbol() string {
	night := n.IsNight()
	if n.IsRaining() {
		switch n.Base {
		case ConditionStorm:
			return "cloud.bolt.rain.fill"
		case ConditionHeavyRain:
			return "cloud.heavyrain.fill"
		}
		return "cloud.rain.fill"
	}
	if n.smoky() {
		return "smoke.fill"
	}
	switch n.Base {
	case ConditionStorm:
		return "cloud.bolt.rain.fill"
	case ConditionHeavyRain:
		return "cloud.heavyrain.fill"
	case ConditionLightRain:
		return "cloud.drizzle.fill"
	case ConditionFog:
		return "cloud.fog.fill"
	case ConditionFrost:
		return "snowflake"
	case ConditionHot:
		if night {
			return "moon.stars.fill"
		}
		return "sun.max.trianglebadge.exclamationmark.fill"
	case ConditionMostlyCloudy:
		return "cloud.fill"
	case ConditionPartlyCloudy:
		if night {
			return "cloud.moon.fill"
		}
		return "cloud.sun.fill"
	default:
		if night {
			return "moon.stars.fill"
		}
		return "sun.max.fill"
	}
}

// ConditionName is a condition's readable name, e.g. "Partly Cloudy".
func ConditionName(c WeatherCondition) string {
	switch c {
	case ConditionClearWarm:
		return "Clear & Warm"
	case ConditionClearCool:
		return "Clear & Cool"
	case ConditionPartlyCloudy:
		return "Partly Cloudy"
	case ConditionMostlyCloudy:
		return "Mostly Cloudy"
	case ConditionLightRain:
		return "Light Rain"
	case ConditionHeavyRain:
		return "Heavy Rain"
	case ConditionStorm:
		return "Stormy"
	case ConditionFog:
		return "Foggy"
	case ConditionHot:
		return "Hot"
	case ConditionFrost:
		return "Frosty"
	default:
		return ""
	}
}
