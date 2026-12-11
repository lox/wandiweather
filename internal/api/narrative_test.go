package api

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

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
	if got := tonightNarrative("Clear.", &low); got != "Tonight: clear. Low 12°C." {
		t.Errorf("tonightNarrative = %q", got)
	}
	if got := tonightNarrative("", &low); got != "Tonight: low 12°C." {
		t.Errorf("tonightNarrative without hourly = %q", got)
	}
	if got := tonightNarrative("", nil); got != "" {
		t.Errorf("tonightNarrative without data = %q", got)
	}
}
