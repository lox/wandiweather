package ingest

import (
	"database/sql"
	"encoding/json"
	"log"
	"math"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

const bucketUnavailable = "wh40_unavailable"

// The kitchen WU upload carries WH90 piezo rain even when the console displays
// WH40. Select a single bucket reading before any surface computes deltas.
func (s *Scheduler) applyBucketRain(obs *models.Observation, includeStudyWU bool) {
	legacy, floor, err := s.store.RainCounterDay(obs.StationID, obs.ObservedAt)
	if legacy && err == nil {
		return
	}
	obs.PrecipTotal, obs.PrecipRate = sql.NullFloat64{}, sql.NullFloat64{}
	obs.RainSource = bucketUnavailable
	if err != nil {
		log.Printf("rain counter: %v", err)
		return
	}
	from, to := obs.ObservedAt.Add(-2*time.Minute), obs.ObservedAt.Add(time.Minute)
	var best time.Time
	consider := func(source string, at time.Time, total, rate float64) {
		if at.Before(from) || at.After(to) || at.In(s.loc).YearDay() != obs.ObservedAt.In(s.loc).YearDay() || total < 0 || rate < 0 {
			return
		}
		// WU converts through inches (e.g. 2.11 mm for 21 tips). A backwards
		// step would be interpreted as a reset by RainSince.
		total = math.Round(total*10) / 10
		if total < floor || (!best.IsZero() && obs.ObservedAt.Sub(at).Abs() >= obs.ObservedAt.Sub(best).Abs()) {
			return
		}
		best = at
		obs.RainSource = source
		obs.PrecipTotal = sql.NullFloat64{Float64: total, Valid: true}
		obs.PrecipRate = sql.NullFloat64{Float64: math.Round(rate*10) / 10, Valid: true}
	}
	for _, id := range []string{"IWANDI25", "IWANDI23"} {
		// The receiver accepts clocks one minute ahead and uploads five minutes late.
		reports, err := s.store.ConsoleReports(id, from.Add(-time.Minute), to.Add(5*time.Minute))
		if err != nil {
			log.Printf("WH40 %s: %v", id, err)
			continue
		}
		for _, body := range reports {
			var report struct {
				At    time.Time `json:"observed_at"`
				Total *float64  `json:"daily_rain_mm"`
				Rate  *float64  `json:"rain_rate_mm_h"`
			}
			if err := json.Unmarshal(body, &report); err != nil {
				log.Printf("WH40 %s: %v", id, err)
				continue
			}
			if report.Total != nil && report.Rate != nil {
				consider("ecowitt_"+id, report.At, *report.Total, *report.Rate)
			}
		}
		if !best.IsZero() {
			return
		}
	}
	if !includeStudyWU {
		return
	}
	readings, err := s.store.GetObservations("IWANDI23", from, to)
	if err != nil {
		log.Printf("WH40 WU fallback: %v", err)
		return
	}
	for _, study := range readings {
		if study.ObsType == models.ObsTypeInstant && study.PrecipTotal.Valid && study.PrecipRate.Valid {
			consider("wu_IWANDI23", study.ObservedAt, study.PrecipTotal.Float64, study.PrecipRate.Float64)
		}
	}
}
