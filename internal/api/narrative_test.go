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
