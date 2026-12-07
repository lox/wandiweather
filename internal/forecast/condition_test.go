package forecast

import (
	"strings"
	"testing"
	"time"
)

func TestExtractCondition(t *testing.T) {
	tests := []struct {
		name      string
		narrative string
		tempMax   float64
		tempMin   float64
		want      WeatherCondition
	}{
		{
			name:      "hot day overrides narrative",
			narrative: "Partly cloudy",
			tempMax:   38,
			tempMin:   22,
			want:      ConditionHot,
		},
		{
			name:      "frost overrides narrative",
			narrative: "Clear skies",
			tempMax:   8,
			tempMin:   -2,
			want:      ConditionFrost,
		},
		{
			name:      "thunderstorm detection",
			narrative: "Thunderstorms developing in the afternoon",
			tempMax:   28,
			tempMin:   18,
			want:      ConditionStorm,
		},
		{
			name:      "storm detection",
			narrative: "Severe storms possible",
			tempMax:   30,
			tempMin:   20,
			want:      ConditionStorm,
		},
		{
			name:      "heavy rain",
			narrative: "Heavy rain expected",
			tempMax:   20,
			tempMin:   15,
			want:      ConditionHeavyRain,
		},
		{
			name:      "light rain - showers",
			narrative: "Scattered showers",
			tempMax:   22,
			tempMin:   14,
			want:      ConditionLightRain,
		},
		{
			name:      "light rain - drizzle",
			narrative: "Light drizzle in the morning",
			tempMax:   18,
			tempMin:   12,
			want:      ConditionLightRain,
		},
		{
			name:      "fog",
			narrative: "Morning fog clearing",
			tempMax:   20,
			tempMin:   10,
			want:      ConditionFog,
		},
		{
			name:      "mist",
			narrative: "Mist and low cloud",
			tempMax:   18,
			tempMin:   12,
			want:      ConditionFog,
		},
		{
			name:      "mostly cloudy",
			narrative: "Mostly cloudy with little sun",
			tempMax:   22,
			tempMin:   14,
			want:      ConditionMostlyCloudy,
		},
		{
			name:      "overcast",
			narrative: "Overcast skies",
			tempMax:   20,
			tempMin:   12,
			want:      ConditionMostlyCloudy,
		},
		{
			name:      "partly cloudy",
			narrative: "Partly cloudy",
			tempMax:   26,
			tempMin:   16,
			want:      ConditionPartlyCloudy,
		},
		{
			name:      "mix of sun and clouds",
			narrative: "A mix of sun and clouds",
			tempMax:   24,
			tempMin:   14,
			want:      ConditionPartlyCloudy,
		},
		{
			name:      "clear warm - sunny warm day",
			narrative: "Sunny and pleasant",
			tempMax:   28,
			tempMin:   18,
			want:      ConditionClearWarm,
		},
		{
			name:      "clear cool - sunny cool day",
			narrative: "Sunny",
			tempMax:   18,
			tempMin:   8,
			want:      ConditionClearCool,
		},
		{
			name:      "WU style narrative",
			narrative: "Partly cloudy. Highs 28 to 30°C and lows 12 to 14°C.",
			tempMax:   29,
			tempMin:   13,
			want:      ConditionPartlyCloudy,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ExtractCondition(tt.narrative, tt.tempMax, tt.tempMin)
			if got != tt.want {
				t.Errorf("ExtractCondition() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestGetTimeOfDay(t *testing.T) {
	melb, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load Australia/Melbourne: %v", err)
	}

	tests := []struct {
		name string
		at   time.Time
		want TimeOfDay
	}{
		// Summer solstice (Dec 21, AEDT UTC+11): dawn ~05:19, sunrise ~05:50, sunset ~20:31, dusk ends ~21:02
		{"summer midnight", time.Date(2026, 12, 21, 0, 30, 0, 0, melb), TimeNight},
		{"summer before civil dawn", time.Date(2026, 12, 21, 5, 10, 0, 0, melb), TimeNight},
		{"summer dawn", time.Date(2026, 12, 21, 5, 35, 0, 0, melb), TimeDawn},
		{"summer after sunrise", time.Date(2026, 12, 21, 6, 0, 0, 0, melb), TimeDay},
		{"summer midday", time.Date(2026, 12, 21, 13, 0, 0, 0, melb), TimeDay},
		{"summer 5pm still day", time.Date(2026, 12, 21, 17, 5, 0, 0, melb), TimeDay},
		{"summer before sunset", time.Date(2026, 12, 21, 20, 15, 0, 0, melb), TimeDay},
		{"summer dusk", time.Date(2026, 12, 21, 20, 45, 0, 0, melb), TimeDusk},
		{"summer after civil dusk", time.Date(2026, 12, 21, 21, 15, 0, 0, melb), TimeNight},

		// Winter solstice (Jun 21, AEST UTC+10): dawn ~06:56, sunrise ~07:25, sunset ~17:03, dusk ends ~17:32
		{"winter pre-dawn at 6:45am", time.Date(2026, 6, 21, 6, 45, 0, 0, melb), TimeNight},
		{"winter dawn", time.Date(2026, 6, 21, 7, 10, 0, 0, melb), TimeDawn},
		{"winter after sunrise", time.Date(2026, 6, 21, 7, 40, 0, 0, melb), TimeDay},
		{"winter before sunset", time.Date(2026, 6, 21, 16, 50, 0, 0, melb), TimeDay},
		{"winter dusk", time.Date(2026, 6, 21, 17, 15, 0, 0, melb), TimeDusk},
		{"winter night by 5:45pm", time.Date(2026, 6, 21, 17, 45, 0, 0, melb), TimeNight},

		// Autumn equinox (Mar 21, AEDT UTC+11): dawn ~06:50, sunrise ~07:16, sunset ~19:23, dusk ends ~19:49
		{"autumn equinox dawn", time.Date(2026, 3, 21, 7, 5, 0, 0, melb), TimeDawn},
		{"autumn equinox day at 6pm", time.Date(2026, 3, 21, 18, 0, 0, 0, melb), TimeDay},
		{"autumn equinox dusk", time.Date(2026, 3, 21, 19, 35, 0, 0, melb), TimeDusk},
		{"autumn equinox night", time.Date(2026, 3, 21, 20, 0, 0, 0, melb), TimeNight},

		// Spring equinox (Sep 23, AEST UTC+10): dawn ~05:35, sunrise ~06:01, sunset ~18:10, dusk ends ~18:35
		{"spring equinox dawn", time.Date(2026, 9, 23, 5, 50, 0, 0, melb), TimeDawn},
		{"spring equinox dusk", time.Date(2026, 9, 23, 18, 20, 0, 0, melb), TimeDusk},
		{"spring equinox night", time.Date(2026, 9, 23, 18, 50, 0, 0, melb), TimeNight},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := GetTimeOfDay(tt.at); got != tt.want {
				t.Errorf("GetTimeOfDay(%s) = %v, want %v", tt.at.Format(time.RFC3339), got, tt.want)
			}
			// Physical instant must produce the same result regardless of attached Location.
			if gotUTC := GetTimeOfDay(tt.at.UTC()); gotUTC != tt.want {
				t.Errorf("GetTimeOfDay(%s UTC) = %v, want %v", tt.at.UTC().Format(time.RFC3339), gotUTC, tt.want)
			}
		})
	}
}

func TestGetMoonPhase(t *testing.T) {
	tests := []struct {
		name string
		date time.Time
		want MoonPhase
	}{
		{
			name: "known new moon - Jan 6 2000",
			date: time.Date(2000, 1, 6, 18, 14, 0, 0, time.UTC),
			want: MoonNew,
		},
		{
			name: "approx full moon - Jan 21 2000 (15 days after new)",
			date: time.Date(2000, 1, 21, 18, 14, 0, 0, time.UTC),
			want: MoonFull,
		},
		{
			name: "waxing crescent - Jan 10 2000 (4 days after new)",
			date: time.Date(2000, 1, 10, 18, 14, 0, 0, time.UTC),
			want: MoonWaxingCrescent,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := GetMoonPhase(tt.date)
			if got != tt.want {
				t.Errorf("GetMoonPhase() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestMoonIllumination(t *testing.T) {
	newMoon := time.Date(2000, 1, 6, 18, 14, 0, 0, time.UTC)
	newIllum := MoonIllumination(newMoon)
	if newIllum > 5 {
		t.Errorf("New moon illumination = %d%%, want ~0%%", newIllum)
	}

	fullMoon := time.Date(2000, 1, 21, 18, 14, 0, 0, time.UTC)
	fullIllum := MoonIllumination(fullMoon)
	if fullIllum < 95 {
		t.Errorf("Full moon illumination = %d%%, want ~100%%", fullIllum)
	}
}

func TestSmokeLevelFromAirQuality(t *testing.T) {
	tests := []struct {
		name   string
		aqi    int
		hasAQI bool
		pm25   float64
		want   SmokeLevel
	}{
		{name: "clear from AQI", aqi: 35, hasAQI: true, pm25: 6, want: SmokeClear},
		{name: "haze from AQI", aqi: 72, hasAQI: true, pm25: 18, want: SmokeHaze},
		{name: "smoke from AQI", aqi: 139, hasAQI: true, pm25: 51, want: SmokeVisible},
		{name: "dense smoke from AQI", aqi: 188, hasAQI: true, pm25: 77, want: SmokeDense},
		{name: "pm25 fallback haze", aqi: 0, hasAQI: false, pm25: 18, want: SmokeHaze},
		{name: "pm25 fallback smoke", aqi: 0, hasAQI: false, pm25: 51, want: SmokeVisible},
		{name: "pm25 fallback dense smoke", aqi: 0, hasAQI: false, pm25: 80, want: SmokeDense},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := SmokeLevelFromAirQuality(tt.aqi, tt.hasAQI, tt.pm25)
			if got != tt.want {
				t.Errorf("SmokeLevelFromAirQuality() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestBuildPromptWithTimeAndMoonAndSmoke(t *testing.T) {
	prompt := BuildPromptWithTimeAndMoonAndSmoke(ConditionMostlyCloudy, TimeDusk, MoonFull, SmokeVisible)
	if prompt == "" {
		t.Fatal("BuildPromptWithTimeAndMoonAndSmoke() returned empty string")
	}
	if !strings.Contains(prompt, "Visible woodsmoke hangs through the valley") {
		t.Fatalf("expected smoke prompt detail, got %q", prompt)
	}

	clearPrompt := BuildPromptWithTimeAndMoonAndSmoke(ConditionClearCool, TimeDay, MoonFull, SmokeClear)
	if strings.Contains(clearPrompt, "woodsmoke") {
		t.Fatalf("clear-air prompt should not mention woodsmoke, got %q", clearPrompt)
	}

	nightPrompt := BuildPromptWithTimeAndMoonAndSmoke(ConditionClearCool, TimeNight, MoonFull, SmokeClear)
	if !strings.Contains(nightPrompt, "Bright full moon") {
		t.Fatalf("night prompt should include moon phase guidance, got %q", nightPrompt)
	}
}

func TestCurrentCondition_RainOnlyFromStation(t *testing.T) {
	tests := []struct {
		name      string
		narrative string
		tempMax   float64
		tempMin   float64
		rainRate  float64
		want      WeatherCondition
	}{
		// 2026-12-06 16:30: WU's night part said showers while IWANDI25 read
		// 36° with no rain; ExtractCondition alone gave light_rain.
		{"forecast showers, dry station, hot observed", "Showers late at night. Low 16°C.", 36, 16, 0, ConditionHot},
		{"forecast showers, dry station", "Showers late at night. Low 16°C.", 20, 16, 0, ConditionPartlyCloudy},
		{"forecast storms keep their cloud wording", "Mostly cloudy with thunderstorms.", 24, 14, 0, ConditionMostlyCloudy},
		{"forecast heavy rain with fog", "Fog then heavy rain.", 15, 8, 0, ConditionFog},
		{"forecast clear, station light rain", "Generally clear. High 30C.", 30, 14, 0.4, ConditionLightRain},
		{"station rain just below heavy", "Sunny.", 30, 14, 7.5, ConditionLightRain},
		{"station heavy rain", "Sunny.", 30, 14, 7.6, ConditionHeavyRain},
		{"station rain beats hot", "Sunny.", 38, 20, 1, ConditionLightRain},
		{"dry forecast unchanged", "Partly cloudy.", 22, 10, 0, ConditionPartlyCloudy},
		{"clear warm unchanged", "Generally clear.", 30, 14, 0, ConditionClearWarm},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := CurrentCondition(tt.narrative, tt.tempMax, tt.tempMin, tt.rainRate); got != tt.want {
				t.Errorf("CurrentCondition() = %v, want %v", got, tt.want)
			}
		})
	}
}
