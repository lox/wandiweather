package api

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestExtractCondition(t *testing.T) {
	tests := []struct {
		name      string
		narrative string
		want      string
	}{
		{
			name:      "WU with temps",
			narrative: "Partly cloudy. Highs 28 to 30°C and lows 12 to 14°C.",
			want:      "Partly cloudy",
		},
		{
			name:      "WU thunderstorms",
			narrative: "Thunderstorms developing in the afternoon. Highs 27 to 29°C and lows 14 to 16°C.",
			want:      "Thunderstorms developing in the afternoon",
		},
		{
			name:      "WU generally clear",
			narrative: "Generally clear. Highs 32 to 34°C and lows 17 to 19°C.",
			want:      "Generally clear",
		},
		{
			name:      "BOM simple",
			narrative: "Mostly sunny.",
			want:      "Mostly sunny",
		},
		{
			name:      "empty",
			narrative: "",
			want:      "",
		},
		{
			name:      "only temps",
			narrative: "Highs 28 to 30°C and lows 12 to 14°C.",
			want:      "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := extractCondition(tt.narrative)
			if got != tt.want {
				t.Errorf("extractCondition(%q) = %q, want %q", tt.narrative, got, tt.want)
			}
		})
	}
}

func TestChooseCondition(t *testing.T) {
	tests := []struct {
		name string
		day  *ForecastDay
		want string
	}{
		{
			name: "prefer BOM when no storms",
			day: &ForecastDay{
				WU: &models.Forecast{
					Narrative: sql.NullString{String: "Partly cloudy. Highs 28 to 30°C.", Valid: true},
				},
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Mostly sunny.", Valid: true},
				},
			},
			want: "Mostly sunny",
		},
		{
			name: "prefer WU when storms",
			day: &ForecastDay{
				WU: &models.Forecast{
					Narrative: sql.NullString{String: "Thunderstorms in the afternoon. Highs 28 to 30°C.", Valid: true},
				},
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Possible storm.", Valid: true},
				},
			},
			want: "Thunderstorms in the afternoon",
		},
		{
			name: "WU only",
			day: &ForecastDay{
				WU: &models.Forecast{
					Narrative: sql.NullString{String: "Partly cloudy. Highs 28 to 30°C.", Valid: true},
				},
			},
			want: "Partly cloudy",
		},
		{
			name: "BOM only",
			day: &ForecastDay{
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Sunny.", Valid: true},
				},
			},
			want: "Sunny",
		},
		{
			name: "neither",
			day:  &ForecastDay{},
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := chooseCondition(tt.day)
			if got != tt.want {
				t.Errorf("chooseCondition() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestChooseTemps(t *testing.T) {
	ptr := func(f float64) *float64 { return &f }

	tests := []struct {
		name     string
		day      *ForecastDay
		wantHi   float64
		wantLo   float64
		wantHave bool
	}{
		{
			name: "display temps take precedence over corrected and raw",
			day: &ForecastDay{
				DisplayMax:     ptr(31),
				DisplayMin:     ptr(9),
				WUCorrectedMax: ptr(35),
				WUCorrectedMin: ptr(11),
				WU: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 29, Valid: true},
					TempMin: sql.NullFloat64{Float64: 10, Valid: true},
				},
			},
			wantHi:   31,
			wantLo:   9,
			wantHave: true,
		},
		{
			name: "corrected BOM beats corrected WU for max while corrected WU beats corrected BOM for min",
			day: &ForecastDay{
				BOMCorrectedMax: ptr(28),
				BOMCorrectedMin: ptr(12),
				WUCorrectedMax:  ptr(31),
				WUCorrectedMin:  ptr(9),
			},
			wantHi:   28,
			wantLo:   9,
			wantHave: true,
		},
		{
			name: "corrected BOM beats raw WU for max while raw WU beats corrected BOM for min",
			day: &ForecastDay{
				BOMCorrectedMax: ptr(33),
				BOMCorrectedMin: ptr(12),
				WU: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 29, Valid: true},
					TempMin: sql.NullFloat64{Float64: 10, Valid: true},
				},
			},
			wantHi:   33,
			wantLo:   10,
			wantHave: true,
		},
		{
			// Dec 6 2026, after BOM daily moved to r32wbd and had no
			// correction stats yet: WU 23 + 4.07 correction showed 27 while
			// BOM forecast 22.
			name: "raw BOM beats corrected WU for max when BOM has no correction stats",
			day: &ForecastDay{
				WUCorrectedMax: ptr(27.07),
				WUCorrectedMin: ptr(11),
				BOM: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 22, Valid: true},
					TempMin: sql.NullFloat64{Float64: 8, Valid: true},
				},
				WU: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 23, Valid: true},
					TempMin: sql.NullFloat64{Float64: 10, Valid: true},
				},
			},
			wantHi:   22,
			wantLo:   11,
			wantHave: true,
		},
		{
			name: "raw BOM beats raw WU for max while raw WU beats raw BOM for min",
			day: &ForecastDay{
				BOM: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 28, Valid: true},
					TempMin: sql.NullFloat64{Float64: 13, Valid: true},
				},
				WU: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 32, Valid: true},
					TempMin: sql.NullFloat64{Float64: 10, Valid: true},
				},
			},
			wantHi:   28,
			wantLo:   10,
			wantHave: true,
		},
		{
			name: "raw WU temps when no correction",
			day: &ForecastDay{
				WU: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 29, Valid: true},
					TempMin: sql.NullFloat64{Float64: 10, Valid: true},
				},
			},
			wantHi:   29,
			wantLo:   10,
			wantHave: true,
		},
		{
			name: "fallback to BOM",
			day: &ForecastDay{
				BOM: &models.Forecast{
					TempMax: sql.NullFloat64{Float64: 34, Valid: true},
					TempMin: sql.NullFloat64{Float64: 13, Valid: true},
				},
			},
			wantHi:   34,
			wantLo:   13,
			wantHave: true,
		},
		{
			name:     "no temps",
			day:      &ForecastDay{},
			wantHave: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hi, lo, haveHi, haveLo := chooseTemps(tt.day)
			if tt.wantHave {
				if !haveHi || !haveLo {
					t.Errorf("chooseTemps() missing temps, haveHi=%v haveLo=%v", haveHi, haveLo)
				}
				if hi != tt.wantHi {
					t.Errorf("chooseTemps() hi = %v, want %v", hi, tt.wantHi)
				}
				if lo != tt.wantLo {
					t.Errorf("chooseTemps() lo = %v, want %v", lo, tt.wantLo)
				}
				minVal, maxVal, ok := dayTempBounds(*tt.day)
				if !ok || minVal != tt.wantLo || maxVal != tt.wantHi {
					t.Errorf("dayTempBounds() = (%v, %v, %v), want (%v, %v, true)", minVal, maxVal, ok, tt.wantLo, tt.wantHi)
				}
			} else {
				if haveHi || haveLo {
					t.Errorf("chooseTemps() should not have temps")
				}
				if _, _, ok := dayTempBounds(*tt.day); ok {
					t.Errorf("dayTempBounds() should return ok=false when temps are missing")
				}
			}
		})
	}
}

func TestBuildGeneratedNarrative(t *testing.T) {
	ptr := func(f float64) *float64 { return &f }

	tests := []struct {
		name string
		day  *ForecastDay
		want string
	}{
		{
			name: "full narrative with corrected temps",
			day: &ForecastDay{
				WUCorrectedMax: ptr(35),
				WUCorrectedMin: ptr(10.5),
				WU: &models.Forecast{
					Narrative: sql.NullString{String: "Partly cloudy. Highs 28 to 30°C.", Valid: true},
				},
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Mostly sunny.", Valid: true},
				},
			},
			want: "Mostly sunny. High 35°C, low 11°C.",
		},
		{
			name: "storms from WU",
			day: &ForecastDay{
				WU: &models.Forecast{
					Narrative: sql.NullString{String: "Thunderstorms developing. Highs 28 to 30°C.", Valid: true},
					TempMax:   sql.NullFloat64{Float64: 28, Valid: true},
					TempMin:   sql.NullFloat64{Float64: 16, Valid: true},
				},
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Possible storm.", Valid: true},
				},
			},
			want: "Thunderstorms developing. High 28°C, low 16°C.",
		},
		{
			name: "only max temp",
			day: &ForecastDay{
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Sunny.", Valid: true},
					TempMax:   sql.NullFloat64{Float64: 35, Valid: true},
				},
			},
			want: "Sunny. High 35°C.",
		},
		{
			name: "no data",
			day:  &ForecastDay{},
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := buildGeneratedNarrative(tt.day)
			if got != tt.want {
				t.Errorf("buildGeneratedNarrative() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestBuildPrecipDisplayFallsBackToLiveBOMSource(t *testing.T) {
	store := fakePrecipRangeLookup{
		ranges: map[string]string{
			"bom_daily_api": "3 to 8 mm",
			"bom":           "0 to 1 mm",
		},
	}

	got := buildPrecipDisplay(&ForecastDay{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
		BOM:  &models.Forecast{Source: "bom_daily_api"},
	}, store)
	if got != "3–8mm" {
		t.Fatalf("buildPrecipDisplay() = %q, want daily API range", got)
	}

	got = buildPrecipDisplay(&ForecastDay{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
	}, store)
	if got != "3–8mm" {
		t.Fatalf("buildPrecipDisplay(nil BOM) = %q, want daily API range", got)
	}

	store.ranges["bom_daily_api"] = ""
	got = buildPrecipDisplay(&ForecastDay{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
		BOM:  &models.Forecast{Source: "bom_daily_api"},
		WU:   &models.Forecast{PrecipAmount: sql.NullFloat64{Float64: 4, Valid: true}},
	}, store)
	if got != "4mm" {
		t.Fatalf("buildPrecipDisplay() = %q, want WU fallback when daily API range missing", got)
	}

	// Explicit BOM dry day ("0 mm") must omit precip display and not fall back to stale ranges or WU.
	store.ranges["bom_daily_api"] = "3 to 8 mm"
	got = buildPrecipDisplay(&ForecastDay{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
		BOM: &models.Forecast{
			Source:      "bom_daily_api",
			PrecipRange: sql.NullString{String: "0 mm", Valid: true},
		},
		WU: &models.Forecast{PrecipAmount: sql.NullFloat64{Float64: 4, Valid: true}},
	}, store)
	if got != "" {
		t.Fatalf("buildPrecipDisplay(0 mm) = %q, want empty string", got)
	}
}

func TestFormatPrecipRangeAndDailyPrecipChance(t *testing.T) {
	rangeCases := []struct {
		in   string
		want string
	}{
		{"", ""},
		{"0 mm", ""},
		{"0 to 0 mm", ""},
		{"0 to 1 mm", "0–1mm"},
		{"3 to 8 mm", "3–8mm"},
		{"5 mm", "5mm"},
		{"< 1 mm", "< 1 mm"},
	}
	for _, tc := range rangeCases {
		if got := formatPrecipRange(tc.in); got != tc.want {
			t.Errorf("formatPrecipRange(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	// BOM precip chance takes precedence over WU, with WU fallback when BOM is absent.
	bomWet := &models.Forecast{PrecipChance: sql.NullInt64{Int64: 60, Valid: true}}
	wuDry := &models.Forecast{PrecipChance: sql.NullInt64{Int64: 13, Valid: true}}
	if got, ok := chooseDailyPrecipChance(bomWet, wuDry); !ok || got != 60 {
		t.Fatalf("chooseDailyPrecipChance(BOM 60, WU 13) = (%d, %v), want (60, true)", got, ok)
	}
	if got, ok := chooseDailyPrecipChance(&models.Forecast{}, wuDry); !ok || got != 13 {
		t.Fatalf("chooseDailyPrecipChance(empty BOM, WU 13) = (%d, %v), want (13, true)", got, ok)
	}
}

type fakePrecipRangeLookup struct {
	ranges map[string]string
}

func (f fakePrecipRangeLookup) GetLastForecastPrecipRange(source string, _ time.Time) (string, error) {
	return f.ranges[source], nil
}

// The Today card switches to tonight at 6 PM, or at sunset when that comes
// first (winter), and back to today at midnight.
func TestTodayPeriod(t *testing.T) {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}
	for _, tt := range []struct {
		at   time.Time
		want string
	}{
		{time.Date(2026, 12, 6, 0, 30, 0, 0, loc), periodToday},
		{time.Date(2026, 12, 6, 11, 59, 0, 0, loc), periodToday},
		{time.Date(2026, 12, 6, 12, 0, 0, 0, loc), periodRestOfToday},
		// Summer: sunset is about 8:50 PM, so 6 PM switches.
		{time.Date(2026, 12, 6, 17, 59, 0, 0, loc), periodRestOfToday},
		{time.Date(2026, 12, 6, 18, 0, 0, 0, loc), periodTonight},
		{time.Date(2026, 12, 6, 23, 59, 0, 0, loc), periodTonight},
		// Winter: sunset (about 5:10 PM) comes before 6 PM.
		{time.Date(2026, 6, 21, 16, 45, 0, 0, loc), periodRestOfToday},
		{time.Date(2026, 6, 21, 17, 30, 0, 0, loc), periodTonight},
	} {
		if got := todayPeriod(tt.at); got != tt.want {
			t.Errorf("todayPeriod(%s) = %q, want %q", tt.at.Format("Jan 2 15:04"), got, tt.want)
		}
	}
}

func TestTonightSummary(t *testing.T) {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("load tz: %v", err)
	}
	now := time.Date(2026, 12, 6, 21, 30, 0, 0, loc)
	hours := func(spec ...any) []models.ForecastPeriod {
		var out []models.ForecastPeriod
		start := now.UTC().Truncate(time.Hour)
		for i := 0; i < len(spec); i += 2 {
			p := models.ForecastPeriod{PeriodStart: start.Add(time.Duration(i/2) * time.Hour)}
			p.Components = []models.ForecastComponent{
				{Metric: models.ForecastMetricIcon, TextValue: sql.NullString{String: spec[i].(string), Valid: true}},
				{Metric: models.ForecastMetricPrecipChance, Value: sql.NullFloat64{Float64: float64(spec[i+1].(int)), Valid: true}},
			}
			out = append(out, p)
		}
		return out
	}
	for _, tt := range []struct {
		name       string
		hours      []models.ForecastPeriod
		want       string
		wantChance int
	}{
		{"none", nil, "", -1},
		{"clear", hours("clear", 0, "sunny", 0, "mostly_sunny", 0), "Clear.", 0},
		{"mostly clear", hours("mostly_sunny", 0, "mostly_sunny", 5, "clear", 0), "Mostly clear.", 5},
		// Ties resolve to the cloudier sky.
		{"tie goes cloudier", hours("clear", 0, "partly_cloudy", 0), "Partly cloudy.", 0},
		// Below 30% rain isn't mentioned.
		{"slight chance", hours("cloudy", 20, "cloudy", 25), "Cloudy.", 25},
		{"showers soon", hours("shower", 40, "shower", 40, "cloudy", 10), "Cloudy. Chance of showers.", 40},
		// From 9 PM, a 11 PM shower is under two hours away.
		{"showers soon after a dry hour", hours("partly_cloudy", 0, "partly_cloudy", 0, "shower", 60), "Partly cloudy. Showers likely.", 60},
		// Dec 6 from 9 PM: rain icons count as cloud; first wet hour 2 AM.
		{"Dec 6", hours("mostly_sunny", 5, "mostly_sunny", 5, "cloudy", 10, "cloudy", 10, "cloudy", 10, "shower", 60, "shower", 60, "shower", 60, "shower", 50),
			"Cloudy. Showers likely after midnight.", 60},
		{"storms", hours("storm", 70, "storm", 70), "Cloudy. Storms likely.", 70},
		{"fog", hours("clear", 0, "fog", 0, "fog", 0), "Fog.", 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, chance := tonightSummary(tt.hours, now, loc)
			if got != tt.want || chance != tt.wantChance {
				t.Errorf("tonightSummary = %q, %d; want %q, %d", got, chance, tt.want, tt.wantChance)
			}
		})
	}

	// At 6:30 PM, a shower from 9 PM starts later tonight.
	evening := time.Date(2026, 12, 6, 18, 30, 0, 0, loc)
	var evHours []models.ForecastPeriod
	for i, icon := range []string{"partly_cloudy", "partly_cloudy", "partly_cloudy", "shower"} {
		chance := 0
		if icon == "shower" {
			chance = 40
		}
		evHours = append(evHours, models.ForecastPeriod{
			PeriodStart: evening.UTC().Truncate(time.Hour).Add(time.Duration(i) * time.Hour),
			Components: []models.ForecastComponent{
				{Metric: models.ForecastMetricIcon, TextValue: sql.NullString{String: icon, Valid: true}},
				{Metric: models.ForecastMetricPrecipChance, Value: sql.NullFloat64{Float64: float64(chance), Valid: true}},
			},
		})
	}
	if got, _ := tonightSummary(evHours, evening, loc); got != "Partly cloudy. Chance of showers later tonight." {
		t.Errorf("tonightSummary at 6:30 PM = %q", got)
	}

	low := 12.4
	if got := tonightNarrative("Clear.", &low); got != "Clear. Low 12°C." {
		t.Errorf("tonightNarrative = %q", got)
	}
	if got := tonightNarrative("", &low); got != "Low 12°C." {
		t.Errorf("tonightNarrative without hourly = %q", got)
	}
}
