package forecast

import (
	"math"
	"sort"
	"time"

	"github.com/lox/wandiweather/internal/store"
)

// ShadowScore accumulates absolute temperature errors over identical issue/target pairs.
type ShadowScore struct {
	Count                                 int
	RawEC, RawUK, LocalEC, LocalUK, Blend float64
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

// HourlyShadow scores forecasts targeting one local day, split at the end
// of the station adjustment (1–3 hours versus 4–24 hours). Inputs are ordered
// clean observations and fetches covering 30 days before the earliest issue.
func HourlyShadow(day time.Time, obs []store.TemperatureReading, ec, uk []store.TemperatureRun) (short, long ShadowScore) {
	end := day.AddDate(0, 0, 1)
	for issue := day.Add(-24 * time.Hour); issue.Before(end); issue = issue.Add(time.Hour) {
		now, ok := stationTemp(obs, issue, issue, 10*time.Minute)
		if !ok {
			continue
		}
		e, u := runAt(ec, issue), runAt(uk, issue)
		e0, okE := e[issue.UTC()]
		u0, okU := u[issue.UTC()]
		if !okE || !okU {
			continue
		}
		bias, n := hourlyBias(issue, obs, ec, uk)
		h := issue.Hour()
		if n[h] < 3 {
			continue
		}
		for lead := 1; lead <= 24; lead++ {
			target := issue.Add(time.Duration(lead) * time.Hour)
			if target.Before(day) || !target.Before(end) || n[target.Hour()] < 3 {
				continue
			}
			rawE, okE := e[target.UTC()]
			rawU, okU := u[target.UTC()]
			if !okE || !okU {
				continue
			}
			actual, ok := stationTemp(obs, target, end.Add(6*time.Hour), 5*time.Minute)
			if !ok {
				continue
			}
			// Fade only the residual after local calibration, avoiding double correction.
			w := max(0, 1-float64(lead)/4)
			localE := rawE + bias[target.Hour()].ec + w*(now-e0-bias[h].ec)
			localU := rawU + bias[target.Hour()].uk + w*(now-u0-bias[h].uk)
			score := &long
			if lead < 4 {
				score = &short
			}
			score.Count++
			score.RawEC += math.Abs(rawE - actual)
			score.RawUK += math.Abs(rawU - actual)
			score.LocalEC += math.Abs(localE - actual)
			score.LocalUK += math.Abs(localU - actual)
			score.Blend += math.Abs((localE+localU)/2 - actual)
		}
	}
	return short, long
}

// Learn one error per past hour from the run available at that hour, never
// from a later fetch containing retrospective values for the same time.
func hourlyBias(issue time.Time, obs []store.TemperatureReading, ec, uk []store.TemperatureRun) (bias [24]temperatures, n [24]int) {
	for t := issue.Add(-30 * 24 * time.Hour); t.Before(issue); t = t.Add(time.Hour) {
		e, okE := runAt(ec, t)[t.UTC()]
		u, okU := runAt(uk, t)[t.UTC()]
		if !okE || !okU {
			continue
		}
		if _, ok := stationTemp(obs, t, t, 10*time.Minute); !ok {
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
	return bias, n
}
