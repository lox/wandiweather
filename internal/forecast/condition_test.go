package forecast

import (
	"strings"
	"testing"
	"time"
)

func TestBuildPrompt(t *testing.T) {
	prompt := BuildPrompt(ConditionStorm)

	if prompt == "" {
		t.Error("BuildPrompt() returned empty string")
	}

	// Should contain base style
	if len(prompt) < 100 {
		t.Error("BuildPrompt() returned unexpectedly short prompt")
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

func TestMoonDescription(t *testing.T) {
	tests := []struct {
		phase    MoonPhase
		wantName string
	}{
		{MoonNew, "New Moon"},
		{MoonFull, "Full Moon"},
		{MoonFirstQuarter, "First Quarter"},
		{MoonLastQuarter, "Last Quarter"},
	}

	for _, tt := range tests {
		t.Run(string(tt.phase), func(t *testing.T) {
			name, prompt := MoonDescription(tt.phase)
			if name != tt.wantName {
				t.Errorf("MoonDescription().name = %q, want %q", name, tt.wantName)
			}
			if prompt == "" {
				t.Error("MoonDescription().prompt should not be empty")
			}
		})
	}
}

func TestConditionWithTime(t *testing.T) {
	tests := []struct {
		condition WeatherCondition
		tod       TimeOfDay
		want      WeatherCondition
	}{
		{ConditionClearWarm, TimeDay, "clear_warm_day"},
		{ConditionStorm, TimeNight, "storm_night"},
		{ConditionFog, TimeDawn, "fog_dawn"},
	}

	for _, tt := range tests {
		t.Run(string(tt.want), func(t *testing.T) {
			got := ConditionWithTime(tt.condition, tt.tod)
			if got != tt.want {
				t.Errorf("ConditionWithTime() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestConditionWithTimeAndSmoke(t *testing.T) {
	tests := []struct {
		condition WeatherCondition
		tod       TimeOfDay
		smoke     SmokeLevel
		want      WeatherCondition
	}{
		{ConditionClearWarm, TimeDay, SmokeClear, "clear_warm_day_clear"},
		{ConditionMostlyCloudy, TimeDusk, SmokeHaze, "mostly_cloudy_dusk_haze"},
		{ConditionFog, TimeNight, SmokeDense, "fog_night_dense_smoke"},
	}

	for _, tt := range tests {
		t.Run(string(tt.want), func(t *testing.T) {
			got := ConditionWithTimeAndSmoke(tt.condition, tt.tod, tt.smoke)
			if got != tt.want {
				t.Errorf("ConditionWithTimeAndSmoke() = %v, want %v", got, tt.want)
			}
		})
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

func TestBuildPromptWithTime(t *testing.T) {
	prompt := BuildPromptWithTime(ConditionClearWarm, TimeNight)
	if prompt == "" {
		t.Error("BuildPromptWithTime() returned empty string")
	}

	if len(prompt) < 200 {
		t.Error("BuildPromptWithTime() returned unexpectedly short prompt")
	}

	// Verify night prompt contains night-specific keywords
	if !strings.Contains(prompt, "NIGHT") {
		t.Error("Night prompt should contain 'NIGHT'")
	}
}

func TestBuildPromptWithTimeAndMoon(t *testing.T) {
	prompt := BuildPromptWithTimeAndMoon(ConditionClearCool, TimeNight, MoonFull)
	if prompt == "" {
		t.Error("BuildPromptWithTimeAndMoon() returned empty string")
	}

	dayPrompt := BuildPromptWithTimeAndMoon(ConditionClearWarm, TimeDay, MoonFull)
	if dayPrompt == "" {
		t.Error("BuildPromptWithTimeAndMoon() for day returned empty string")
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
}

func TestBuildPrompt_UnknownCondition(t *testing.T) {
	prompt := BuildPrompt(WeatherCondition("unknown_condition"))
	if prompt == "" {
		t.Error("BuildPrompt with unknown condition should still return a prompt")
	}
}

func TestCurrentCondition(t *testing.T) {
	tests := []struct {
		name string
		in   NowInput
		want WeatherCondition
	}{
		// Dec 6 4:30 PM: 36° and dry; the forecast's showers don't matter.
		{"hot now", NowInput{Temp: 36, HasTemp: true, Sky: ConditionMostlyCloudy}, ConditionHot},
		{"just below hot", NowInput{Temp: 34.9, HasTemp: true}, ConditionClearWarm},
		// Dec 6 9:30 PM: 19° after a 36° max is not hot.
		{"cool evening after a hot day", NowInput{Temp: 19, HasTemp: true}, ConditionClearCool},
		{"warm boundary", NowInput{Temp: 25, HasTemp: true}, ConditionClearWarm},
		{"frost now", NowInput{Temp: 2, HasTemp: true, Sky: ConditionPartlyCloudy}, ConditionFrost},
		{"no frost above 2°", NowInput{Temp: 2.1, HasTemp: true}, ConditionClearCool},
		{"sky from current hour", NowInput{Temp: 30, HasTemp: true, Sky: ConditionPartlyCloudy}, ConditionPartlyCloudy},
		{"fog", NowInput{Temp: 8, HasTemp: true, Sky: ConditionFog}, ConditionFog},
		{"station light rain", NowInput{RainRateMMH: 0.4, Temp: 30, HasTemp: true}, ConditionLightRain},
		{"station rain just below heavy", NowInput{RainRateMMH: 7.5}, ConditionLightRain},
		{"station heavy rain", NowInput{RainRateMMH: 7.6}, ConditionHeavyRain},
		{"station rain beats hot", NowInput{RainRateMMH: 1, Temp: 38, HasTemp: true}, ConditionLightRain},
		{"no data", NowInput{}, ConditionClearCool},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := CurrentCondition(tt.in); got != tt.want {
				t.Errorf("CurrentCondition(%+v) = %v, want %v", tt.in, got, tt.want)
			}
		})
	}
}

func TestSkyFromBOMIcon(t *testing.T) {
	tests := []struct {
		icon   string
		want   WeatherCondition
		wantOK bool
	}{
		{"sunny", "", true},
		{"mostly_sunny", "", true},
		{"clear", "", true},
		{"hazy", "", true},
		{"partly_cloudy", ConditionPartlyCloudy, true},
		{"cloudy", ConditionMostlyCloudy, true},
		// A forecast shower or storm only implies cloud; rain comes from the station.
		{"shower", ConditionMostlyCloudy, true},
		{"storm", ConditionMostlyCloudy, true},
		{"fog", ConditionFog, true},
		{"", "", false},
		{"unknown_icon", "", false},
	}
	for _, tt := range tests {
		got, ok := SkyFromBOMIcon(tt.icon)
		if got != tt.want || ok != tt.wantOK {
			t.Errorf("SkyFromBOMIcon(%q) = %q, %v; want %q, %v", tt.icon, got, ok, tt.want, tt.wantOK)
		}
	}
}
