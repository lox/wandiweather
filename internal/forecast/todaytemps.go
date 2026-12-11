package forecast

import (
	"log"
	"math"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

// TodayTempInput contains all the inputs needed to compute today's display temperatures.
type TodayTempInput struct {
	WUForecast       *models.Forecast
	BOMForecast      *models.Forecast
	CorrectionStats  map[string]map[string]map[int]*store.CorrectionStats
	BiasCorrector    *BiasCorrector
	Nowcaster        *Nowcaster
	PrimaryStationID string
	CurrentTemp      float64
	HasCurrentTemp   bool
	// ObservedMax is today's daytime max: the highest reading since
	// BOMDayStartHour, not since midnight.
	ObservedMax      float64
	ObservedMaxValid bool
	// ObservedMin is today's lowest reading since midnight.
	ObservedMin      float64
	ObservedMinValid bool
	// MorningLowPassed replaces the forecast low with ObservedMin: today's
	// low has passed (MorningLowPassed) and the station read through it.
	MorningLowPassed bool
	Hour             int
	TempFalling      bool // true if temp is falling > 0.5°C/hr
	LogNowcast       bool // whether to log nowcast to DB
}

// TodayTempResult contains the computed display temperatures and explanation.
type TodayTempResult struct {
	TempMax           float64
	TempMin           float64
	TempMaxPreNowcast float64 // max temp before nowcast adjustment (for UI "revised from" display)
	NowcastApplied    bool
	NowcastAdjustment float64
	Explanation       TempExplanation
	HaveMax           bool
	HaveMin           bool
}

// TempExplanation tracks how the forecast was calculated.
type TempExplanation struct {
	MaxSource       string  // "bom" or "wu"
	MaxRaw          float64 // raw forecast value
	MaxBiasApplied  float64 // bias correction applied
	MaxBiasDayUsed  int     // which day's bias was used (-1 if none)
	MaxBiasSamples  int     // how many samples the bias is based on
	MaxBiasFallback bool    // true if fallback day was used
	MaxNowcast      float64 // nowcast adjustment (if any)
	MaxFinal        float64 // final displayed value
	MinSource       string
	MinRaw          float64
	MinBiasApplied  float64
	MinBiasDayUsed  int  // which day's bias was used (-1 if none)
	MinBiasSamples  int  // how many samples the bias is based on
	MinBiasFallback bool // true if fallback day was used
	MinObserved     bool // the morning low has passed: MinFinal is observed
	// MinForecast is the forecast low before observations replace or cap
	// it, which accuracy tracking logs.
	MinForecast float64
	MinFinal    float64
}

// BiasLookupResult contains the bias correction and metadata about how it was determined.
type BiasLookupResult struct {
	Bias       float64
	DayUsed    int  // which day's stats were used (-1 if none)
	Samples    int  // sample size the bias is based on
	IsFallback bool // true if a fallback day was used
}

// LookupBiasWithFallback returns the bias correction for a source/target/day,
// falling back to nearby days if the exact day doesn't have enough samples.
func LookupBiasWithFallback(stats map[string]map[string]map[int]*store.CorrectionStats, source, target string, dayOfForecast int) BiasLookupResult {
	if stats == nil || stats[source] == nil || stats[source][target] == nil {
		return BiasLookupResult{DayUsed: -1}
	}

	targetStats := stats[source][target]

	// First, try the exact day
	if s := targetStats[dayOfForecast]; s != nil && s.SampleSize >= minBiasSamples {
		bias := s.MeanBias
		if bias > MaxBiasCorrection {
			bias = MaxBiasCorrection
		} else if bias < -MaxBiasCorrection {
			bias = -MaxBiasCorrection
		}
		return BiasLookupResult{
			Bias:       bias,
			DayUsed:    dayOfForecast,
			Samples:    s.SampleSize,
			IsFallback: false,
		}
	}

	// Fallback: find the nearest day with sufficient samples
	// Search nearby days (prefer closer days, then lower days on tie)
	searchOrder := []int{}
	for delta := 1; delta <= 14; delta++ {
		// Try lower day first (prefer earlier lead times on tie)
		if dayOfForecast-delta >= 0 {
			searchOrder = append(searchOrder, dayOfForecast-delta)
		}
		if dayOfForecast+delta <= 14 {
			searchOrder = append(searchOrder, dayOfForecast+delta)
		}
	}

	for _, day := range searchOrder {
		if s := targetStats[day]; s != nil && s.SampleSize >= minBiasSamples {
			bias := s.MeanBias
			if bias > MaxBiasCorrection {
				bias = MaxBiasCorrection
			} else if bias < -MaxBiasCorrection {
				bias = -MaxBiasCorrection
			}
			return BiasLookupResult{
				Bias:       bias,
				DayUsed:    day,
				Samples:    s.SampleSize,
				IsFallback: true,
			}
		}
	}

	return BiasLookupResult{DayUsed: -1}
}

// LookupBias returns just the bias value for a source/target/day (convenience wrapper).
func LookupBias(stats map[string]map[string]map[int]*store.CorrectionStats, source, target string, dayOfForecast int) float64 {
	return LookupBiasWithFallback(stats, source, target, dayOfForecast).Bias
}

func sourceForBOMCorrection(f *models.Forecast) string {
	if f != nil && f.Source != "" {
		return f.Source
	}
	return "bom"
}

// ComputeTodayTemps calculates today's display temperatures using standardized logic:
// - Max temp: prefer BOM (with sanity checks), apply bias correction + nowcast, use observed as floor
// - Min temp: prefer WU, apply bias correction, use observed as ceiling
func ComputeTodayTemps(input TodayTempInput) TodayTempResult {
	result := TodayTempResult{}
	exp := &result.Explanation

	wuForecast := input.WUForecast
	bomForecast := input.BOMForecast
	bomCorrectionSource := sourceForBOMCorrection(bomForecast)

	// MAX TEMP: prefer BOM (better accuracy), but fall back to WU if BOM is unreasonable
	// "Unreasonable" = current temp already exceeds BOM forecast by >3°C, or BOM differs from WU by >10°C
	useBOMMax := bomForecast != nil && bomForecast.TempMax.Valid
	if useBOMMax && input.HasCurrentTemp && input.CurrentTemp > bomForecast.TempMax.Float64+3 {
		useBOMMax = false // Current temp already exceeds BOM forecast
	}
	if useBOMMax && wuForecast != nil && wuForecast.TempMax.Valid {
		if math.Abs(wuForecast.TempMax.Float64-bomForecast.TempMax.Float64) > 10 {
			useBOMMax = false // WU and BOM differ by more than 10°C, one is likely wrong
		}
	}

	if useBOMMax {
		exp.MaxSource = "bom"
		exp.MaxRaw = bomForecast.TempMax.Float64
		result.TempMax = bomForecast.TempMax.Float64
		result.HaveMax = true

		biasResult := LookupBiasWithFallback(input.CorrectionStats, bomCorrectionSource, "tmax", bomForecast.DayOfForecast)
		if biasResult.DayUsed >= 0 {
			exp.MaxBiasApplied = biasResult.Bias
			exp.MaxBiasDayUsed = biasResult.DayUsed
			exp.MaxBiasSamples = biasResult.Samples
			exp.MaxBiasFallback = biasResult.IsFallback
			result.TempMax = bomForecast.TempMax.Float64 - biasResult.Bias
		} else {
			exp.MaxBiasDayUsed = -1
		}
		result.TempMaxPreNowcast = math.Round(result.TempMax)

		// Nowcast using BOM as base
		if bomForecast.DayOfForecast == 0 && input.PrimaryStationID != "" && input.BiasCorrector != nil && input.Nowcaster != nil {
			biasMax := input.BiasCorrector.GetCorrection(bomCorrectionSource, "tmax", 0)
			nowcast, err := input.Nowcaster.ComputeNowcast(input.PrimaryStationID, bomForecast.TempMax.Float64, biasMax)
			if err == nil && nowcast != nil {
				exp.MaxNowcast = nowcast.Adjustment
				result.TempMax = nowcast.CorrectedMax
				result.NowcastApplied = true
				result.NowcastAdjustment = nowcast.Adjustment
				if input.LogNowcast {
					if err := input.Nowcaster.LogNowcast(input.PrimaryStationID, bomForecast.TempMax.Float64, nowcast); err != nil {
						log.Printf("forecast: log nowcast: %v", err)
					}
				}
			}
		}
		result.TempMax = math.Round(result.TempMax)
		exp.MaxFinal = result.TempMax
	} else if wuForecast != nil && wuForecast.TempMax.Valid {
		// Fallback to WU if BOM unavailable
		exp.MaxSource = "wu"
		exp.MaxRaw = wuForecast.TempMax.Float64
		result.TempMax = wuForecast.TempMax.Float64
		result.HaveMax = true

		biasResult := LookupBiasWithFallback(input.CorrectionStats, "wu", "tmax", wuForecast.DayOfForecast)
		if biasResult.DayUsed >= 0 {
			exp.MaxBiasApplied = biasResult.Bias
			exp.MaxBiasDayUsed = biasResult.DayUsed
			exp.MaxBiasSamples = biasResult.Samples
			exp.MaxBiasFallback = biasResult.IsFallback
			result.TempMax = wuForecast.TempMax.Float64 - biasResult.Bias
		} else {
			exp.MaxBiasDayUsed = -1
		}
		result.TempMaxPreNowcast = math.Round(result.TempMax)
		result.TempMax = math.Round(result.TempMax)
		exp.MaxFinal = result.TempMax
	}

	// Use observed max as floor if it exceeds the corrected forecast
	if result.HaveMax && input.ObservedMaxValid && input.ObservedMax > result.TempMax {
		result.TempMax = math.Round(input.ObservedMax)
		exp.MaxFinal = result.TempMax
	}

	// After ~3 PM local time, if temp is falling, just use observed max
	// The day's max has likely already occurred
	if result.HaveMax && input.Hour >= 15 && input.TempFalling && input.ObservedMaxValid && input.ObservedMax > 0 {
		result.TempMax = math.Round(input.ObservedMax)
		exp.MaxFinal = result.TempMax
	}

	// Sanity check: if the corrected forecast exceeds both the raw forecast
	// AND the observed max by more than 3°C, the correction is likely wrong.
	if result.HaveMax && input.ObservedMaxValid {
		rawMax := exp.MaxRaw
		observedMax := input.ObservedMax
		correctedMax := result.TempMax
		if correctedMax > rawMax+3 && correctedMax > observedMax+3 {
			if observedMax > rawMax {
				result.TempMax = math.Round(observedMax)
			} else {
				result.TempMax = math.Round(rawMax)
			}
			exp.MaxFinal = result.TempMax
			exp.MaxBiasApplied = 0 // Mark that correction was rejected
		}
	}

	// MIN TEMP: prefer WU (better accuracy)
	if wuForecast != nil && wuForecast.TempMin.Valid {
		exp.MinSource = "wu"
		exp.MinRaw = wuForecast.TempMin.Float64
		result.TempMin = wuForecast.TempMin.Float64
		result.HaveMin = true

		biasResult := LookupBiasWithFallback(input.CorrectionStats, "wu", "tmin", wuForecast.DayOfForecast)
		if biasResult.DayUsed >= 0 {
			exp.MinBiasApplied = biasResult.Bias
			exp.MinBiasDayUsed = biasResult.DayUsed
			exp.MinBiasSamples = biasResult.Samples
			exp.MinBiasFallback = biasResult.IsFallback
			result.TempMin = wuForecast.TempMin.Float64 - biasResult.Bias
		} else {
			exp.MinBiasDayUsed = -1
		}
		result.TempMin = math.Round(result.TempMin)
		exp.MinFinal = result.TempMin
	} else if bomForecast != nil && bomForecast.TempMin.Valid {
		// Fallback to BOM if WU unavailable
		exp.MinSource = "bom"
		exp.MinRaw = bomForecast.TempMin.Float64
		result.TempMin = bomForecast.TempMin.Float64
		result.HaveMin = true

		biasResult := LookupBiasWithFallback(input.CorrectionStats, bomCorrectionSource, "tmin", bomForecast.DayOfForecast)
		if biasResult.DayUsed >= 0 {
			exp.MinBiasApplied = biasResult.Bias
			exp.MinBiasDayUsed = biasResult.DayUsed
			exp.MinBiasSamples = biasResult.Samples
			exp.MinBiasFallback = biasResult.IsFallback
			result.TempMin = bomForecast.TempMin.Float64 - biasResult.Bias
		} else {
			exp.MinBiasDayUsed = -1
		}
		result.TempMin = math.Round(result.TempMin)
		exp.MinFinal = result.TempMin
	}

	exp.MinForecast = result.TempMin

	// Once the morning low has passed, today's low is the observed one, warmer
	// or colder than forecast, unless a still-warm morning would put it above
	// today's high (a front still to come); the daytime max fixes that from
	// 9 AM. Otherwise the observed min is a ceiling (can't predict higher
	// than what we've already seen).
	observedMin := math.Round(input.ObservedMin)
	switch {
	case input.ObservedMinValid && input.MorningLowPassed && (!result.HaveMax || observedMin <= result.TempMax):
		result.TempMin = observedMin
		result.HaveMin = true
		exp.MinFinal = result.TempMin
		exp.MinObserved = true
	case result.HaveMin && input.ObservedMinValid && input.ObservedMin < result.TempMin:
		result.TempMin = observedMin
		exp.MinFinal = result.TempMin
	}

	return result
}

// BOMDayStartHour is the local hour BOM's 24-hour maximum and minimum
// periods start and end (9 AM). Today's high counts readings from then, as
// BOM's daily forecast max is the daytime high: a warm reading after
// midnight ahead of a change (24° at 12:52 AM on 2026-12-07, against a 22°
// forecast and a 25° afternoon) is not today's high, and pre-dawn readings
// only set the high on such nights. Today's low counts as passed by then.
const BOMDayStartHour = 9

// MorningLowPassed reports whether today's low is behind us at local time
// now: from an hour after sunrise (the low usually comes around sunrise), or
// from 9 AM at the latest, until midnight.
func MorningLowPassed(now time.Time) bool {
	return now.Hour() >= BOMDayStartHour || GetTimeOfDay(now.Add(-time.Hour)) == TimeDay
}

// Sunrise returns sunrise at Wandiligong on t's local date, to the minute.
func Sunrise(t time.Time) time.Time {
	y, m, d := t.Date()
	at := time.Date(y, m, d, 3, 0, 0, 0, t.Location())
	for i := 0; i < 8*60 && GetTimeOfDay(at) != TimeDay; i++ {
		at = at.Add(time.Minute)
	}
	return at
}
