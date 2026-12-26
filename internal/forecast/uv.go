package forecast

import (
	"math"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

// SunProtectionUV is the UV index from which sun protection is recommended
// (ARPANSA), which bounds BOM's "sun protection times".
const SunProtectionUV = 3.0

// DailyUV is one local day's UV forecast.
type DailyUV struct {
	Max      float64
	Category string
	PeakTime *time.Time // First hourly maximum, absent for daily-only or all-zero forecasts.
	// Start and End bound the hours with UV at or above SunProtectionUV;
	// nil when the day never reaches it.
	Start, End *time.Time
}

// UVCategory names a UV index's Australian risk category, using BOM's
// words: low (0-2), moderate (3-5), high (6-7), very high (8-10) and
// extreme (11+), after rounding.
func UVCategory(index float64) string {
	switch r := math.Round(index); {
	case r <= 2:
		return "low"
	case r <= 5:
		return "moderate"
	case r <= 7:
		return "high"
	case r <= 10:
		return "veryhigh"
	}
	return "extreme"
}

// DailyUVFromBOM reads BOM's daily UV forecast from a forecast row.
func DailyUVFromBOM(f *models.Forecast, loc *time.Location) (DailyUV, bool) {
	if f == nil || !f.UVMax.Valid {
		return DailyUV{}, false
	}
	uv := DailyUV{Max: f.UVMax.Float64, Category: f.UVCategory.String}
	if uv.Category == "" {
		uv.Category = UVCategory(uv.Max)
	}
	if f.UVStartTime.Valid {
		t := f.UVStartTime.Time.In(loc)
		uv.Start = &t
	}
	if f.UVEndTime.Valid {
		t := f.UVEndTime.Time.In(loc)
		uv.End = &t
	}
	return uv, true
}

// DailyUVFromHours summarises hourly UV index periods (sorted by start) into
// each local day's forecast, keyed by "2006-01-02". The sun-protection times
// are where the hourly curve crosses SunProtectionUV, interpolated linearly
// and rounded to 10 minutes as BOM publishes them.
func DailyUVFromHours(periods []models.ForecastPeriod, loc *time.Location) map[string]DailyUV {
	type point struct {
		at time.Time
		uv float64
	}
	days := map[string][]point{}
	var order []string
	for _, p := range periods {
		c, ok := p.Component(models.ForecastMetricUV)
		if !ok || !c.Value.Valid {
			continue
		}
		at := p.PeriodStart.In(loc)
		key := at.Format("2006-01-02")
		if _, seen := days[key]; !seen {
			order = append(order, key)
		}
		days[key] = append(days[key], point{at, c.Value.Float64})
	}

	cross := func(a, b point) time.Time {
		frac := (SunProtectionUV - a.uv) / (b.uv - a.uv)
		t := a.at.Add(time.Duration(frac * float64(b.at.Sub(a.at))))
		return t.Round(10 * time.Minute)
	}
	out := make(map[string]DailyUV, len(order))
	for _, key := range order {
		pts := days[key]
		uv := DailyUV{}
		first, last := -1, -1
		for i, p := range pts {
			if p.uv > uv.Max {
				uv.Max, uv.PeakTime = p.uv, &pts[i].at
			}
			if p.uv >= SunProtectionUV {
				if first < 0 {
					first = i
				}
				last = i
			}
		}
		uv.Category = UVCategory(uv.Max)
		if first >= 0 {
			start, end := pts[first].at, pts[last].at
			if first > 0 {
				start = cross(pts[first-1], pts[first])
			}
			if last+1 < len(pts) {
				end = cross(pts[last], pts[last+1])
			}
			uv.Start, uv.End = &start, &end
		}
		out[key] = uv
	}
	return out
}
