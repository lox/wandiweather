package ingest

import (
	"database/sql"
	"encoding/json"
	"log"
	"math"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

// The kitchen WU upload carries WH90 piezo rain even when the console displays
// WH40. Select a single bucket reading before any surface computes deltas.
func (s *Scheduler) applyBucketRain(obs *models.Observation) {
	legacy, floor, err := s.store.RainCounterDay(obs.StationID, obs.ObservedAt)
	if legacy && err == nil {
		return
	}
	obs.PrecipTotal, obs.PrecipRate = sql.NullFloat64{}, sql.NullFloat64{}
	obs.RainSource = "wh40_unavailable"
	if err != nil {
		log.Printf("rain counter: %v", err)
		return
	}
	use := func(source string, at time.Time, total, rate float64) bool {
		// WU converts through inches (e.g. 2.11 mm for 21 tips). A backwards
		// step would be interpreted as a reset by RainSince.
		delta := obs.ObservedAt.Sub(at)
		if delta < -time.Minute || delta > 2*time.Minute || at.In(s.loc).YearDay() != obs.ObservedAt.In(s.loc).YearDay() || total < 0 || rate < 0 {
			return false
		}
		total = math.Round(total*10) / 10
		if total < floor {
			return false
		}
		obs.RainSource = source
		obs.PrecipTotal = sql.NullFloat64{Float64: total, Valid: true}
		obs.PrecipRate = sql.NullFloat64{Float64: math.Round(rate*10) / 10, Valid: true}
		return true
	}
	for _, id := range []string{"IWANDI25", "IWANDI23"} {
		body, err := s.store.LatestConsoleReport(id)
		if err != nil {
			log.Printf("WH40 %s: %v", id, err)
			continue
		}
		if body == nil {
			continue
		}
		var report struct {
			At    time.Time `json:"observed_at"`
			Total *float64  `json:"daily_rain_mm"`
			Rate  *float64  `json:"rain_rate_mm_h"`
		}
		if err := json.Unmarshal(body, &report); err != nil {
			log.Printf("WH40 %s: %v", id, err)
			continue
		}
		if report.Total != nil && report.Rate != nil && use("ecowitt_"+id, report.At, *report.Total, *report.Rate) {
			return
		}
	}
	study, err := s.store.GetLatestObservation("IWANDI23")
	if err != nil {
		log.Printf("WH40 WU fallback: %v", err)
		return
	}
	if study != nil && study.ObsType == models.ObsTypeInstant && study.PrecipTotal.Valid && study.PrecipRate.Valid {
		use("wu_IWANDI23", study.ObservedAt, study.PrecipTotal.Float64, study.PrecipRate.Float64)
	}
}
