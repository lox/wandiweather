package forecast

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

// GFS's Dec 12 2026 curve for Wandiligong: the peak, category and the
// times the curve crosses UV 3 (sun protection) come from these hours.
func TestDailyUVFromHours(t *testing.T) {
	mel, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	day := func(d, h int) time.Time { return time.Date(2026, 12, d, h, 0, 0, 0, mel) }
	var periods []models.ForecastPeriod
	add := func(at time.Time, uv float64) {
		periods = append(periods, models.ForecastPeriod{PeriodStart: at.UTC(), Components: []models.ForecastComponent{
			{Metric: models.ForecastMetricUV, Value: sql.NullFloat64{Float64: uv, Valid: true}},
		}})
	}
	// 7 AM local is 8 PM UTC the day before: it must count towards Dec 12.
	for _, p := range []struct {
		h  int
		uv float64
	}{{6, 0}, {7, 0.3}, {8, 1.3}, {9, 3.15}, {12, 7.35}, {14, 9.45}, {15, 8.8}, {18, 3.8}, {19, 1.95}, {20, 0.6}} {
		add(day(12, p.h), p.uv)
	}
	// A dull Dec 13 that never needs sun protection.
	add(day(13, 12), 2.4)
	add(day(13, 13), 1.0)

	got := DailyUVFromHours(periods, mel)
	if len(got) != 2 {
		t.Fatalf("days = %d (%v), want 2", len(got), got)
	}
	d12 := got["2026-12-12"]
	if d12.Max != 9.45 || d12.Category != "veryhigh" {
		t.Fatalf("Dec 12 = %.2f %q, want 9.45 veryhigh", d12.Max, d12.Category)
	}
	// 1.3 at 8:00 to 3.15 at 9:00 crosses 3 at 8:55, rounded to 9:00;
	// 3.8 at 18:00 to 1.95 at 19:00 crosses at 18:26, rounded to 18:30.
	if d12.Start == nil || d12.End == nil || !d12.Start.Equal(day(12, 9)) || !d12.End.Equal(day(12, 18).Add(30*time.Minute)) {
		t.Fatalf("Dec 12 sun protection = %v to %v, want 9:00 to 18:30", d12.Start, d12.End)
	}
	d13 := got["2026-12-13"]
	if d13.Max != 2.4 || d13.Category != "low" || d13.Start != nil || d13.End != nil {
		t.Fatalf("Dec 13 = %+v, want 2.4 low with no sun protection times", d13)
	}
}

func TestUVCategoryRoundsToAustralianBands(t *testing.T) {
	for _, tt := range []struct {
		uv   float64
		want string
	}{{2.4, "low"}, {2.5, "moderate"}, {5.4, "moderate"}, {5.6, "high"}, {7.6, "veryhigh"}, {10.4, "veryhigh"}, {10.5, "extreme"}} {
		if got := UVCategory(tt.uv); got != tt.want {
			t.Errorf("UVCategory(%v) = %q, want %q", tt.uv, got, tt.want)
		}
	}
}
