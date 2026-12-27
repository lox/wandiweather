package forecast

import (
	"math"
	"time"

	"github.com/lox/wandiweather/internal/store"
)

// DaytimeHigh verifies P2 against the full clean 09:00–20:59 trace, not
// hourly samples. Require both endpoints within 15 minutes and gaps ≤30m.
func DaytimeHigh(day time.Time, obs []store.TemperatureReading) (float64, bool) {
	start := time.Date(day.Year(), day.Month(), day.Day(), BOMDayStartHour, 0, 0, 0, day.Location())
	end := start.Add(12 * time.Hour)
	prev, limit := start, 15*time.Minute
	high := math.Inf(-1)
	for _, o := range obs {
		if o.ObservedAt.Before(start) || !o.ObservedAt.Before(end) {
			continue
		}
		if o.ObservedAt.Sub(prev) > limit {
			return 0, false
		}
		high = max(high, o.Temp)
		prev, limit = o.ObservedAt, 30*time.Minute
	}
	return high, end.Sub(prev) <= 15*time.Minute
}
