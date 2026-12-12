package forecast

import (
	"math"
	"sort"
	"time"

	"github.com/lox/wandiweather/internal/store"
)

// ShadowScore accumulates absolute temperature errors over identical issue/target pairs.
type ShadowScore struct {
	Count                                         int
	RawEC, RawUK, LocalEC, LocalUK, Blend, Capped float64
}

type temperatures struct{ ec, uk float64 }

func runAt(runs []store.TemperatureRun, at time.Time) map[time.Time]float64 {
	i := sort.Search(len(runs), func(i int) bool { return runs[i].Fetched.After(at) })
	if i == 0 || at.Sub(runs[i-1].Fetched) > 14*time.Hour {
		return nil
	}
	return runs[i-1].Temps
}

// stationTemp chooses the nearest reading already received by cutoff. A tie
// goes to the earlier reading because the archive is ordered by observed time.
func stationTemp(obs []store.TemperatureReading, at, cutoff time.Time, tolerance time.Duration) (float64, bool) {
	i := sort.Search(len(obs), func(i int) bool { return !obs[i].ObservedAt.Before(at.Add(-tolerance)) })
	var temp float64
	best := tolerance + 1
	for _, o := range obs[i:] {
		if o.ObservedAt.After(at.Add(tolerance)) {
			break
		}
		if o.ObservedAt.After(cutoff) || o.CreatedAt.After(cutoff) {
			continue
		}
		if delta := o.ObservedAt.Sub(at).Abs(); delta < best {
			temp, best = o.Temp, delta
		}
	}
	return temp, best <= tolerance
}

// HourlyActuals selects one verification reading per local clock hour.
func HourlyActuals(day time.Time, obs []store.TemperatureReading) map[time.Time]float64 {
	end := day.AddDate(0, 0, 1)
	actuals := make(map[time.Time]float64)
	for t := day; t.Before(end); t = t.Add(time.Hour) {
		if temp, ok := stationTemp(obs, t, end.Add(6*time.Hour), 5*time.Minute); ok {
			actuals[t.UTC()] = temp
		}
	}
	return actuals
}

// HourlyShadow scores forecasts targeting one local day, split at the end
// of the station adjustment (1–3 hours versus 4–24 hours). Inputs are ordered
// clean observations and fetches covering 30 days before the earliest issue.
func HourlyShadow(day time.Time, obs []store.TemperatureReading, ec, uk []store.TemperatureRun) (short, long ShadowScore) {
	end := day.AddDate(0, 0, 1)
	actuals := HourlyActuals(day, obs)
	for issue := day.Add(-24 * time.Hour); issue.Before(end); issue = issue.Add(time.Hour) {
		e, u := runAt(ec, issue), runAt(uk, issue)
		if len(e) == 0 || len(u) == 0 {
			continue
		}
		model := hourlyBias(issue, obs, ec, uk).Model(issue, obs, e, u)
		for lead := 1; lead <= 24; lead++ {
			target := issue.Add(time.Duration(lead) * time.Hour)
			actual, ok := actuals[target.UTC()]
			if !ok {
				continue
			}
			local, ok := model.local(target)
			if !ok {
				continue
			}
			score := &long
			if lead < 4 {
				score = &short
			}
			score.Count++
			score.RawEC += math.Abs(e[target.UTC()] - actual)
			score.RawUK += math.Abs(u[target.UTC()] - actual)
			score.LocalEC += math.Abs(local.ec - actual)
			score.LocalUK += math.Abs(local.uk - actual)
			score.Blend += math.Abs((local.ec+local.uk)/2 - actual)
			score.Capped += math.Abs(local.capped(e[target.UTC()]) - actual)
		}
	}
	return short, long
}

// Learn one error per past hour from the run available at that hour, never
// from a later fetch containing retrospective values for the same time.
func hourlyBias(issue time.Time, obs []store.TemperatureReading, ec, uk []store.TemperatureRun) HourlyCalibration {
	var bias [24]temperatures
	var n [24]int
	for t := issue.Add(-30 * 24 * time.Hour); t.Before(issue); t = t.Add(time.Hour) {
		e, okE := runAt(ec, t)[t.UTC()]
		u, okU := runAt(uk, t)[t.UTC()]
		if !okE || !okU {
			continue
		}
		actual, ok := stationTemp(obs, t, issue, 5*time.Minute)
		if !ok {
			continue
		}
		h := t.Hour()
		n[h]++
		bias[h].ec += actual - e
		bias[h].uk += actual - u
	}
	for h, count := range n {
		if count > 0 {
			bias[h].ec /= float64(count)
			bias[h].uk /= float64(count)
		}
	}
	return HourlyCalibration{loc: issue.Location(), bias: bias, samples: n}
}
