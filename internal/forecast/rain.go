package forecast

import (
	"math"
	"time"
)

const (
	LightRainRateMMH = 2.5 // exclusive upper bound
	HeavyRainRateMMH = 7.6 // inclusive lower bound
	RecentRainWindow = 30 * time.Minute
)

// Gauge keeps the instantaneous reading separate from the rolling total.
// Without a baseline, a positive total is a lower bound and zero is unknown.
type Gauge struct {
	PrecipRate         *float64
	RecentRainMM       *float64
	UndatedMM          float64 // part of RecentRainMM accumulated across gaps
	RecentRainComplete bool
	LastRainAt         *time.Time
}

func (g Gauge) instant() float64 {
	if g.PrecipRate == nil {
		return 0
	}
	return *g.PrecipRate
}

// WatchRate uses a sustained rate for starts, falling back to instantaneous
// evidence only when the gauge history is incomplete.
func (g Gauge) WatchRate() float64 {
	if g.RecentRainMM == nil {
		return g.instant()
	}
	rate := *g.RecentRainMM / RecentRainWindow.Hours()
	if g.RecentRainComplete {
		return rate
	}
	return max(rate, g.instant())
}

// RainNow bridges the pauses between tips. A past shower can keep a watch
// open without making the current condition rainy.
func (g Gauge) RainNow(now time.Time) (float64, bool) {
	if g.instant() > 0 || (g.LastRainAt != nil && now.Sub(*g.LastRainAt) <= 15*time.Minute) {
		rate := g.instant()
		if g.RecentRainMM != nil {
			// Subtracting cumulative gauge totals can put 7.6 just below the
			// heavy band. Remove floating-point noise well below gauge resolution.
			mm := math.Round((*g.RecentRainMM-g.UndatedMM)*1e6) / 1e6
			rate = max(rate, mm/RecentRainWindow.Hours())
		}
		return rate, true
	}
	return 0, false
}

func (g Gauge) RecentRain() bool {
	return g.RecentRainMM != nil && *g.RecentRainMM > 0.05
}
