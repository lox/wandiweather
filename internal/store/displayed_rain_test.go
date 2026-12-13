package store

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestRainChecks(t *testing.T) {
	s := setupTestStore(t)
	// 23:00 AEDT to 02:00, then 02:00 to 04:00 across the autumn clock change.
	start := time.Date(2026, 4, 4, 12, 0, 0, 0, time.UTC)
	for i := range 5 {
		at := start.Add(time.Duration(i) * 3 * time.Hour)
		if err := s.RecordRain("primary", at.Add(-time.Hour), DisplayedRain{Start: at, Fetched: at.Add(-2 * time.Hour), Chance: 60, Amount: 2}); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 145 {
		if i == 84 || i == 85 {
			continue
		} // 15-minute outage in window three
		total := 0.2
		switch {
		case i == 144:
			total = 0 // Unexpected drop at the very end of window four.
		case i >= 37:
			total = 1.4
		case i >= 12:
			total = 1.2 // After midnight the new total exceeds yesterday's.
		case i >= 6:
			total = 0.6
		}
		if err := s.InsertObservation(models.Observation{StationID: "primary", ObservedAt: start.Add(time.Duration(i) * 5 * time.Minute), PrecipTotal: sql.NullFloat64{Float64: total, Valid: true}}); err != nil {
			t.Fatal(err)
		}
	}
	checks, err := s.RainChecks("primary", start, start.Add(13*time.Hour))
	if err != nil || len(checks) != 4 {
		t.Fatalf("finished checks = %+v, %v", checks, err)
	}
	for i, want := range []float64{1.6, 0.2} {
		if got := checks[i].Observed; got == nil || *got != want {
			t.Fatalf("window %d: want %.1f mm, got %v", i, want, got)
		}
	}
	if checks[2].Observed != nil || checks[3].Observed != nil {
		t.Fatal("scored a gauge outage or unexpected reset")
	}
}
