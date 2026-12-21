package store

import (
	"testing"
	"time"
)

func TestHighShadowOutOfOrder(t *testing.T) {
	s := setupTestStore(t)
	// Later requests finish first. Without any clean readings the first
	// afternoon issue must still freeze the earliest morning high.
	for _, sample := range []struct{ hour, minute, high int }{
		{7, 4, 21}, {7, 1, 23}, {14, 4, 28}, {14, 1, 26},
	} {
		issue := time.Date(2026, 12, 7, sample.hour, sample.minute, 0, 0, s.loc)
		high := float64(sample.high)
		if err := s.RecordHighShadow("primary", issue, "wu", high, high, 9); err != nil {
			t.Fatal(err)
		}
	}
	var live, held float64
	if err := s.db.QueryRow(`SELECT afternoon, held FROM high_shadow WHERE daytime_floor IS NULL`).Scan(&live, &held); err != nil || live != 26 || held != 23 {
		t.Fatalf("live=%g held=%g, want 26/23: %v", live, held, err)
	}
}
