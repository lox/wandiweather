package ingest

import (
	"database/sql"
	"fmt"
	"log"
	"math"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

type DailyJobs struct {
	store *store.Store
}

func NewDailyJobs(store *store.Store) *DailyJobs {
	return &DailyJobs{store: store}
}

const rawPayloadRetentionDays = 90

const (
	rainVerificationThreshold       = 0.2
	rainChanceVerificationThreshold = 30.0
)

func (d *DailyJobs) RunAll(forDate time.Time) error {
	log.Printf("daily: running jobs for %s", forDate.Format("2006-01-02"))

	var errs []error

	if err := d.ComputeDailySummaries(forDate); err != nil {
		log.Printf("daily: summaries error: %v", err)
		errs = append(errs, fmt.Errorf("summaries: %w", err))
	}

	if err := d.VerifyForecasts(forDate); err != nil {
		log.Printf("daily: verification error: %v", err)
		errs = append(errs, fmt.Errorf("verification: %w", err))
	}
	if err := d.VerifyPendingRain(time.Now()); err != nil {
		errs = append(errs, fmt.Errorf("rain verification: %w", err))
	}

	if err := d.verifyHourly(forDate); err != nil {
		log.Printf("daily: hourly verification error: %v", err)
		errs = append(errs, fmt.Errorf("hourly verification: %w", err))
	}

	corrector := forecast.NewBiasCorrector(d.store)
	if err := corrector.ComputeStats(30); err != nil {
		log.Printf("daily: correction stats error: %v", err)
		errs = append(errs, fmt.Errorf("correction stats: %w", err))
	}

	if deleted, err := d.store.CleanupOldRawPayloads(rawPayloadRetentionDays); err != nil {
		log.Printf("daily: cleanup raw payloads error: %v", err)
	} else if deleted > 0 {
		log.Printf("daily: cleaned up %d old raw payloads (>%d days)", deleted, rawPayloadRetentionDays)
	}

	if deleted, err := d.store.CleanupStalePushDevices(90); err != nil {
		log.Printf("daily: cleanup stale push devices error: %v", err)
	} else if deleted > 0 {
		log.Printf("daily: cleaned up %d stale push devices (>90 days)", deleted)
	}

	if err := d.store.VacuumDatabase(); err != nil {
		log.Printf("daily: vacuum database error: %v", err)
	} else {
		log.Println("daily: database vacuumed")
	}

	d.LogIngestHealth()

	if len(errs) > 0 {
		return fmt.Errorf("daily jobs had %d errors", len(errs))
	}
	return nil
}

func (d *DailyJobs) verifyHourly(date time.Time) error {
	primary, err := d.store.GetPrimaryStation()
	if err != nil {
		return err
	}
	if primary == nil {
		return fmt.Errorf("no primary station")
	}
	day := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, date.Location())
	// Include the previous day's issues, their 30-day history and one
	// extra day for the fetch and observation preceding the first hour.
	start, end := day.Add(-32*24*time.Hour), day.AddDate(0, 0, 1)
	obs, err := d.store.TemperatureReadings(primary.StationID, start, end)
	if err != nil {
		return fmt.Errorf("observations: %w", err)
	}
	if err := d.logHourlyShadow(primary.StationID, day, start, end, obs); err != nil {
		log.Printf("daily: hourly shadow error: %v", err)
	}
	// Reuse the hourly archive to catch missed jobs and late observations.
	for offset := range 7 {
		target := day.AddDate(0, 0, -offset)
		if high, ok := forecast.DaytimeHigh(target, obs); ok {
			if err := d.store.RecordHighActual(primary.StationID, target, high); err != nil {
				log.Printf("daily: high shadow error: %v", err)
			}
		}
	}
	return d.store.RecordHourlyActuals(primary.StationID, forecast.HourlyActuals(day, obs))
}

func (d *DailyJobs) logHourlyShadow(station string, day, start, end time.Time, obs []store.TemperatureReading) error {
	ec, err := d.store.TemperatureRuns(models.SourceOpenMeteoECMWF, start, end)
	if err != nil {
		return fmt.Errorf("ECMWF: %w", err)
	}
	uk, err := d.store.TemperatureRuns(models.SourceOpenMeteoUKMO, start, end)
	if err != nil {
		return fmt.Errorf("UKMO: %w", err)
	}
	short, long := forecast.HourlyShadow(day, obs, ec, uk)
	logScore := func(lead string, s forecast.ShadowScore) {
		if s.Count == 0 {
			log.Printf("daily: hourly shadow date=%s station=%s lead=%s pairs=0", day.Format(time.DateOnly), station, lead)
			return
		}
		n := float64(s.Count)
		log.Printf("daily: hourly shadow date=%s station=%s lead=%s pairs=%d MAE_C ecmwf=%.3f ukmo=%.3f local_ecmwf=%.3f local_ukmo=%.3f blend=%.3f capped=%.3f", day.Format(time.DateOnly), station, lead, s.Count, s.RawEC/n, s.RawUK/n, s.LocalEC/n, s.LocalUK/n, s.Blend/n, s.Capped/n)
	}
	logScore("1-3h", short)
	logScore("4-24h", long)
	return nil
}

func (d *DailyJobs) VerifyPendingRain(now time.Time) error {
	dates, err := d.store.PendingRainDates(now)
	if err != nil {
		return err
	}
	for _, date := range dates {
		if err := d.VerifyRainTiming(date); err != nil {
			return fmt.Errorf("rain for %s: %w", date.Format(time.DateOnly), err)
		}
	}
	if len(dates) > 0 {
		log.Printf("daily: rechecked WU rain for %d dates", len(dates))
	}
	return nil
}

// VerifyRainTiming computes primary-station period actuals and verifies WU's
// day/night rain signals. Incomplete observation windows are persisted for
// coverage diagnostics but are not scored.
func (d *DailyJobs) VerifyRainTiming(forDate time.Time) error {
	primary, err := d.store.GetPrimaryStation()
	if err != nil {
		return err
	}
	if primary == nil {
		log.Println("daily: no primary station configured for rain timing verification")
		return nil
	}

	observed := make(map[string]*models.ObservedPeriod, 3)
	for _, periodName := range []string{"daily", "day", "night"} {
		period, err := d.store.ComputeObservedRainPeriod(primary.StationID, forDate, periodName)
		if err != nil {
			return fmt.Errorf("compute observed %s period: %w", periodName, err)
		}
		if err := d.store.UpsertObservedPeriod(*period); err != nil {
			return fmt.Errorf("upsert observed %s period: %w", periodName, err)
		}
		stored, err := d.store.GetObservedPeriod(primary.StationID, forDate, periodName)
		if err != nil {
			return fmt.Errorf("reload observed %s period: %w", periodName, err)
		}
		observed[periodName] = stored
		if stored != nil && !stored.IsComplete {
			if err := d.store.DeleteForecastComponentVerifications(
				stored.ID,
				models.ForecastVerificationRainOccurrence,
				models.ForecastVerifierRainOccurrenceV1,
			); err != nil {
				return fmt.Errorf("clear incomplete %s verification: %w", periodName, err)
			}
		}
	}

	periods, err := d.store.GetRainTimingVerificationPeriods(forDate)
	if err != nil {
		return err
	}
	for _, period := range periods {
		actual := observed[period.Period]
		if actual == nil || !actual.IsComplete || !actual.PrecipTotal.Valid {
			continue
		}
		component, ok := rainSignalComponent(period)
		if !ok {
			continue
		}

		forecastRain := componentPredictsRain(component)
		actualRain := actual.PrecipTotal.Float64 > rainVerificationThreshold
		hitClass := classifyRainSignal(forecastRain, actualRain)
		if err := d.store.UpsertForecastComponentVerification(models.ForecastComponentVerification{
			ForecastComponentID: component.ID,
			ObservedPeriodID:    actual.ID,
			VerificationKind:    models.ForecastVerificationRainOccurrence,
			ActualValue:         actual.PrecipTotal,
			ForecastThreshold:   rainForecastThreshold(component),
			ActualThreshold:     rainVerificationThreshold,
			VerifierVersion:     models.ForecastVerifierRainOccurrenceV1,
			HitClass:            hitClass,
		}); err != nil {
			return fmt.Errorf("upsert %s rain verification for component %d: %w", period.Period, component.ID, err)
		}
	}

	var total sql.NullFloat64
	day, night := observed["day"], observed["night"]
	if day.IsComplete && night.IsComplete {
		total = sql.NullFloat64{Valid: true, Float64: math.Round((day.PrecipTotal.Float64+night.PrecipTotal.Float64)*1000) / 1000}
	}
	return d.store.RecordWURain(forDate, total)
}

func rainSignalComponent(period models.ForecastPeriod) (models.ForecastComponent, bool) {
	if chance, ok := period.Component(models.ForecastMetricPrecipChance); ok {
		return chance, true
	}
	return period.Component(models.ForecastMetricPrecipAmount)
}

func componentPredictsRain(component models.ForecastComponent) bool {
	threshold := rainForecastThreshold(component)
	for _, value := range []sql.NullFloat64{component.Value, component.ValueMin, component.ValueMax} {
		if value.Valid && value.Float64 >= threshold {
			return true
		}
	}
	return false
}

func rainForecastThreshold(component models.ForecastComponent) float64 {
	if component.Metric == models.ForecastMetricPrecipChance {
		return rainChanceVerificationThreshold
	}
	return rainVerificationThreshold
}

func classifyRainSignal(forecastRain, actualRain bool) string {
	switch {
	case forecastRain && actualRain:
		return "hit"
	case forecastRain:
		return "false_alarm"
	case actualRain:
		return "miss"
	default:
		return "correct_dry"
	}
}

// LogIngestHealth logs a summary of ingest health for the last 24 hours.
func (d *DailyJobs) LogIngestHealth() {
	health, err := d.store.GetIngestHealth(1)
	if err != nil {
		log.Printf("daily: failed to get ingest health: %v", err)
		return
	}

	if len(health) == 0 {
		log.Println("daily: no ingest runs in the last 24 hours")
		return
	}

	var totalRuns, successRuns, failedRuns int
	var totalRecords, totalParseErrors int64
	for _, h := range health {
		totalRuns += h.TotalRuns
		successRuns += h.SuccessRuns
		failedRuns += h.FailedRuns
		totalRecords += h.TotalRecords
		totalParseErrors += h.TotalParseErrors
	}

	if failedRuns > 0 || totalParseErrors > 0 {
		log.Printf("daily: ingest health (24h): %d runs (%d ok, %d failed), %d records, %d parse errors",
			totalRuns, successRuns, failedRuns, totalRecords, totalParseErrors)
	} else {
		log.Printf("daily: ingest health (24h): %d runs (%d ok), %d records",
			totalRuns, successRuns, totalRecords)
	}
}

func (d *DailyJobs) ComputeDailySummaries(forDate time.Time) error {
	stations, err := d.store.GetActiveStations()
	if err != nil {
		return err
	}

	overnightMins, err := d.store.GetOvernightMinByTier(forDate)
	if err != nil {
		log.Printf("daily: failed to get overnight mins: %v", err)
	}

	// Without both a valley and an upper overnight minimum the inversion is
	// unknown, not absent, so the flag and inversion regime are stored as NULL.
	var inversionDetected, inversionKnown bool
	var inversionStrength float64
	if valleyMin, ok := overnightMins["valley_floor"]; ok {
		if upperMin, ok := overnightMins["upper"]; ok {
			inversionKnown = true
			inversionStrength = upperMin - valleyMin
			inversionDetected = inversionStrength > 1.0
			if inversionDetected {
				log.Printf("daily: inversion detected on %s: valley=%.1f°C upper=%.1f°C strength=%.1f°C",
					forDate.Format("2006-01-02"), valleyMin, upperMin, inversionStrength)
			}
		}
	}

	var middayGradient float64
	var middayGradientKnown bool
	middayTemps, err := d.store.GetMiddayTempByTier(forDate)
	if err != nil {
		log.Printf("daily: failed to get midday temps: %v", err)
	} else {
		if valleyTemp, ok := middayTemps["valley_floor"]; ok {
			if upperTemp, ok := middayTemps["upper"]; ok {
				middayGradient = upperTemp - valleyTemp
				middayGradientKnown = true
				log.Printf("daily: midday gradient for %s: valley=%.1f°C upper=%.1f°C gradient=%.1f°C",
					forDate.Format("2006-01-02"), valleyTemp, upperTemp, middayGradient)
			}
		}
	}

	var primaryStation *models.Station
	for _, st := range stations {
		if st.IsPrimary {
			primaryStation = &st
			break
		}
	}

	var prevDays []models.DailySummary
	if primaryStation != nil {
		prevDays, _ = d.store.GetPreviousDailySummaries(primaryStation.StationID, forDate, 2)
	}

	forecasts, _ := d.store.GetForecastsForDate(forDate)
	var todayForecast *models.Forecast
	for _, fc := range forecasts {
		if fc.Source == models.SourceWU {
			todayForecast = &fc
			break
		}
	}

	computed := 0
	for _, station := range stations {
		summary, err := d.store.ComputeDailySummary(station.StationID, forDate)
		if err != nil {
			log.Printf("daily: compute summary %s: %v", station.StationID, err)
			continue
		}
		if summary == nil || !summary.TempMax.Valid {
			continue
		}

		if station.ElevationTier == "valley_floor" || station.ElevationTier == "local" {
			summary.InversionDetected = sql.NullBool{Bool: inversionDetected, Valid: inversionKnown}
			summary.InversionStrength = sql.NullFloat64{Float64: inversionStrength, Valid: inversionDetected}
			summary.MiddayGradient = sql.NullFloat64{Float64: middayGradient, Valid: middayGradientKnown}
		}

		if station.IsPrimary {
			regimes := forecast.ClassifyRegime(todayForecast, summary, prevDays)
			summary.RegimeHeatwave = sql.NullBool{Bool: regimes.Heatwave, Valid: true}
			summary.RegimeInversion = sql.NullBool{Bool: regimes.InversionNight, Valid: summary.InversionDetected.Valid}
			summary.RegimeClearCalm = sql.NullBool{Bool: regimes.ClearCalm, Valid: true}

			if regimes.Heatwave || regimes.InversionNight {
				log.Printf("daily: regime for %s: heatwave=%v inversion=%v",
					forDate.Format("2006-01-02"), regimes.Heatwave, regimes.InversionNight)
			}
		}

		if err := d.store.UpsertDailySummary(*summary); err != nil {
			log.Printf("daily: upsert summary %s: %v", station.StationID, err)
			continue
		}
		computed++
	}

	log.Printf("daily: computed %d summaries for %s", computed, forDate.Format("2006-01-02"))
	return nil
}

func (d *DailyJobs) VerifyForecasts(forDate time.Time) error {
	hasVerification, err := d.store.HasVerificationForDate(forDate)
	if err != nil {
		return err
	}
	if hasVerification {
		log.Printf("daily: verification already exists for %s", forDate.Format("2006-01-02"))
		return nil
	}

	primary, err := d.store.GetPrimaryStation()
	if err != nil {
		return err
	}
	if primary == nil {
		log.Println("daily: no primary station configured")
		return nil
	}

	actuals, err := d.store.GetActualsForDate(primary.StationID, forDate)
	if err != nil {
		return err
	}
	if !actuals.TempMax.Valid || !actuals.TempMin.Valid {
		log.Printf("daily: no actuals for %s on %s", primary.StationID, forDate.Format("2006-01-02"))
		return nil
	}

	if actuals.TempMax.Valid {
		if err := d.store.UpdateNowcastActualMax(primary.StationID, forDate, actuals.TempMax.Float64); err != nil {
			log.Printf("daily: update nowcast actual: %v", err)
		}
	}

	// Use GetVerificationForecasts which returns earliest forecast per (source, day_of_forecast)
	// fetched before the valid date started. This ensures we verify advance predictions,
	// not same-day adjustments, and captures complete data (e.g., BOM min temps).
	forecasts, err := d.store.GetVerificationForecasts(forDate)
	if err != nil {
		return err
	}

	validDate := time.Date(forDate.Year(), forDate.Month(), forDate.Day(), 0, 0, 0, 0, time.UTC)

	verified := 0
	for _, fc := range forecasts {
		// Each forecast is already unique per (source, day_of_forecast) from the query
		v := models.ForecastVerification{
			ForecastID:     fc.ID,
			ValidDate:      validDate,
			ActualTempMax:  actuals.TempMax,
			ActualTempMin:  actuals.TempMin,
			ActualWindGust: actuals.WindGust,
			ActualPrecip:   actuals.PrecipSum,
		}

		if fc.TempMax.Valid {
			v.ForecastTempMax = fc.TempMax
			v.BiasTempMax = sql.NullFloat64{
				Float64: fc.TempMax.Float64 - actuals.TempMax.Float64,
				Valid:   true,
			}
		}
		if fc.TempMin.Valid {
			v.ForecastTempMin = fc.TempMin
			v.BiasTempMin = sql.NullFloat64{
				Float64: fc.TempMin.Float64 - actuals.TempMin.Float64,
				Valid:   true,
			}
		}
		if fc.WindSpeed.Valid && actuals.WindGust.Valid {
			v.ForecastWindSpeed = fc.WindSpeed
			v.BiasWind = sql.NullFloat64{
				Float64: fc.WindSpeed.Float64 - actuals.WindGust.Float64,
				Valid:   true,
			}
		}
		if fc.Source == models.SourceWU {
			// The 6 am job has a complete calendar day, but WU's night is still open.
			v.ForecastPrecip = fc.PrecipAmount
			v.ActualPrecip = sql.NullFloat64{}
		} else if fc.PrecipAmount.Valid && actuals.PrecipSum.Valid {
			v.ForecastPrecip = fc.PrecipAmount
			v.BiasPrecip = sql.NullFloat64{
				Float64: fc.PrecipAmount.Float64 - actuals.PrecipSum.Float64,
				Valid:   true,
			}
		}

		if err := d.store.InsertForecastVerification(v); err != nil {
			log.Printf("daily: insert verification: %v", err)
			continue
		}

		log.Printf("daily: verified %s day-%d forecast for %s: temp bias=%.1f/%.1f°C",
			fc.Source, fc.DayOfForecast, forDate.Format("2006-01-02"),
			v.BiasTempMax.Float64, v.BiasTempMin.Float64)
		verified++
	}

	log.Printf("daily: verified %d forecasts for %s", verified, forDate.Format("2006-01-02"))
	return nil
}

func (d *DailyJobs) BackfillSummaries() error {
	log.Println("daily: backfilling all daily summaries")

	stations, err := d.store.GetActiveStations()
	if err != nil {
		return err
	}

	if len(stations) == 0 {
		log.Println("daily: no active stations found")
		return nil
	}

	log.Printf("daily: found %d active stations, using %s for date range", len(stations), stations[0].StationID)

	dates, err := d.store.GetObservationDates(stations[0].StationID)
	if err != nil {
		return err
	}

	log.Printf("daily: found %d dates to backfill", len(dates))

	for _, date := range dates {
		if err := d.ComputeDailySummaries(date); err != nil {
			log.Printf("daily: backfill %s: %v", date.Format("2006-01-02"), err)
		}
	}

	return nil
}

func (d *DailyJobs) BackfillVerification() error {
	log.Println("daily: backfilling forecast verification")

	// Clear existing verification to re-run with updated methodology
	if err := d.store.ClearVerification(); err != nil {
		return fmt.Errorf("clear verification: %w", err)
	}
	log.Println("daily: cleared existing verification records")

	primary, err := d.store.GetPrimaryStation()
	if err != nil {
		return err
	}
	if primary == nil {
		log.Println("daily: no primary station")
		return nil
	}

	dates, err := d.store.GetObservationDates(primary.StationID)
	if err != nil {
		return err
	}

	for _, date := range dates {
		if date.After(time.Now().Add(-24 * time.Hour)) {
			continue
		}
		if err := d.VerifyForecasts(date); err != nil {
			log.Printf("daily: verify %s: %v", date.Format("2006-01-02"), err)
		}
	}
	if err := d.VerifyPendingRain(time.Now()); err != nil {
		return err
	}

	corrector := forecast.NewBiasCorrector(d.store)
	if err := corrector.ComputeStats(30); err != nil {
		log.Printf("daily: correction stats error: %v", err)
	}

	return nil
}
