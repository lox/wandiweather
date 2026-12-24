package forecast

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestDayTemps(t *testing.T) {
	ptr := func(f float64) *float64 { return &f }

	tests := []struct {
		name     string
		day      *Day
		wantHi   float64
		wantLo   float64
		wantHave bool
	}{
		{
			name: "display temps take precedence over corrected and raw",
			day: &Day{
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
			day: &Day{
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
			day: &Day{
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
			day: &Day{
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
			day: &Day{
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
			day: &Day{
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
			day: &Day{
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
			day:      &Day{},
			wantHave: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hi, lo, haveHi, haveLo := tt.day.Temps()
			if tt.wantHave {
				if !haveHi || !haveLo {
					t.Errorf("Temps() missing temps, haveHi=%v haveLo=%v", haveHi, haveLo)
				}
				if hi != tt.wantHi {
					t.Errorf("Temps() hi = %v, want %v", hi, tt.wantHi)
				}
				if lo != tt.wantLo {
					t.Errorf("Temps() lo = %v, want %v", lo, tt.wantLo)
				}
			} else {
				if haveHi || haveLo {
					t.Errorf("Temps() should not have temps")
				}
			}
		})
	}
}

func TestDayNarrative(t *testing.T) {
	ptr := func(f float64) *float64 { return &f }

	tests := []struct {
		name string
		day  *Day
		want string
	}{
		{
			name: "full narrative with corrected temps",
			day: &Day{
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
			day: &Day{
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
			day: &Day{
				BOM: &models.Forecast{
					Narrative: sql.NullString{String: "Sunny.", Valid: true},
					TempMax:   sql.NullFloat64{Float64: 35, Valid: true},
				},
			},
			want: "Sunny. High 35°C.",
		},
		{
			name: "WU fallback when BOM absent",
			day: &Day{
				WU: &models.Forecast{
					Narrative: sql.NullString{String: "Partly cloudy. Highs 28 to 30°C.", Valid: true},
					TempMin:   sql.NullFloat64{Float64: 12, Valid: true},
				},
			},
			want: "Partly cloudy. Low 12°C.",
		},
		{
			name: "no data",
			day:  &Day{},
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := tt.day.Narrative()
			if got != tt.want {
				t.Errorf("Narrative() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestDayPrecipDisplay(t *testing.T) {
	store := fakePrecipRangeLookup{
		ranges: map[string]string{
			"bom_daily_api": "3 to 8 mm",
			"bom":           "0 to 1 mm",
		},
	}

	got, _, _ := (&Day{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
		BOM:  &models.Forecast{Source: "bom_daily_api"},
	}).Precip(store)
	if got != "3–8mm" {
		t.Fatalf("PrecipDisplay() = %q, want daily API range", got)
	}

	got, _, _ = (&Day{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
	}).Precip(store)
	if got != "3–8mm" {
		t.Fatalf("PrecipDisplay(nil BOM) = %q, want daily API range", got)
	}

	store.ranges["bom_daily_api"] = ""
	got, _, _ = (&Day{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
		BOM:  &models.Forecast{Source: "bom_daily_api"},
		WU:   &models.Forecast{PrecipAmount: sql.NullFloat64{Float64: 4, Valid: true}},
	}).Precip(store)
	if got != "4mm" {
		t.Fatalf("PrecipDisplay() = %q, want WU fallback when daily API range missing", got)
	}

	// Explicit BOM dry day ("0 mm") must omit precip display and not fall back to stale ranges or WU.
	store.ranges["bom_daily_api"] = "3 to 8 mm"
	got, _, _ = (&Day{
		Date: time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC),
		BOM: &models.Forecast{
			Source:      "bom_daily_api",
			PrecipRange: sql.NullString{String: "0 mm", Valid: true},
		},
		WU: &models.Forecast{PrecipAmount: sql.NullFloat64{Float64: 4, Valid: true}},
	}).Precip(store)
	if got != "" {
		t.Fatalf("PrecipDisplay(0 mm) = %q, want empty string", got)
	}
}

func TestLightDailyRain(t *testing.T) {
	d := Day{WU: &models.Forecast{PrecipChance: sql.NullInt64{Int64: 57, Valid: true}}}
	for mm, want := range map[float64]string{0: "", 0.44: "<1mm", 0.99: "<1mm", 1: "1mm"} {
		d.WU.PrecipAmount = sql.NullFloat64{Float64: mm, Valid: true}
		if label, amount, known := d.Precip(nil); !known || label != want || amount != mm {
			t.Errorf("%g mm: got %q, %g, %t; want %q with unchanged amount", mm, label, amount, known, want)
		}
	}
}

func TestFormatPrecipRangeAndDayPrecipChance(t *testing.T) {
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
		if got, _ := formatPrecipRange(tc.in); got != tc.want {
			t.Errorf("formatPrecipRange(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	// BOM precip chance takes precedence over WU, with WU fallback when BOM is absent.
	bomWet := &models.Forecast{PrecipChance: sql.NullInt64{Int64: 60, Valid: true}}
	wuDry := &models.Forecast{PrecipChance: sql.NullInt64{Int64: 13, Valid: true}}
	if got, source := (&Day{BOM: bomWet, WU: wuDry}).PrecipChance(); source != models.SourceBOMDaily || got != 60 {
		t.Fatalf("PrecipChance(BOM 60, WU 13) = (%d, %q), want 60 from BOM", got, source)
	}
	if got, source := (&Day{BOM: &models.Forecast{}, WU: wuDry}).PrecipChance(); source != models.SourceWU || got != 13 {
		t.Fatalf("PrecipChance(empty BOM, WU 13) = (%d, %q), want 13 from WU", got, source)
	}
}

type fakePrecipRangeLookup struct {
	ranges map[string]string
}

func (f fakePrecipRangeLookup) GetLastForecastPrecipRange(source string, _ time.Time) (string, error) {
	return f.ranges[source], nil
}

// Once the morning low has passed, today's outlook shows the observed low
// even when no source forecasts a temperature for today, but the Today card
// (HaveTodayTemps) has nothing to show.
func TestOutlookKeepsObservedLowWithoutForecastTemps(t *testing.T) {
	loc, _ := time.LoadLocation("Australia/Melbourne")
	now := time.Date(2026, 12, 12, 14, 0, 0, 0, loc)
	today := time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC)
	o := BuildOutlook(OutlookInput{
		Forecasts: map[string][]models.Forecast{
			models.SourceWU: {{Source: models.SourceWU, ValidDate: today,
				Narrative: sql.NullString{String: "Sunny.", Valid: true}}},
		},
		Now: now,
		Today: TodayTempInput{
			ObservedMin: 9.4, ObservedMinValid: true, MorningLowPassed: true,
		},
	})
	if o.HaveTodayTemps {
		t.Error("HaveTodayTemps = true without forecast temps")
	}
	d := o.Today()
	if d == nil || d.DisplayMin == nil || *d.DisplayMin != 9 {
		t.Fatalf("today's DisplayMin = %v, want observed 9", d)
	}
	if got := d.Narrative(); got != "Sunny. Low 9°C." {
		t.Errorf("Narrative() = %q, want %q", got, "Sunny. Low 9°C.")
	}
}

// The rain amount comes from the same row as the rain display, whether or
// not that row forecasts a temperature.
func TestDayPrecipAmountMatchesDisplaySource(t *testing.T) {
	d := &Day{
		BOM: &models.Forecast{
			PrecipRange:  sql.NullString{String: "3 to 8 mm", Valid: true},
			PrecipAmount: sql.NullFloat64{Float64: 5, Valid: true},
		},
		WU: &models.Forecast{TempMax: sql.NullFloat64{Float64: 28, Valid: true}},
	}
	got, mm, known := d.Precip(nil)
	if !known || got != "3–8mm" {
		t.Fatalf("PrecipDisplay = %q, want 3–8mm", got)
	}
	if mm != 5 {
		t.Errorf("PrecipAmount = %v, want BOM's 5", mm)
	}
	d.BOM = nil
	d.WU.PrecipAmount = sql.NullFloat64{Float64: 4, Valid: true}
	for r, want := range map[string]float64{"0 mm": 0, "3 to 8 mm": 8} {
		lookup := fakePrecipRangeLookup{ranges: map[string]string{models.SourceBOMDaily: r}}
		if label, amount, known := d.Precip(lookup); !known || amount != want || (label == "") != (want == 0) {
			t.Errorf("stored %s: got %q, %v mm; want %v mm", r, label, amount, want)
		}
	}
}
