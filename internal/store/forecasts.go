package store

import (
	"database/sql"
	"fmt"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

const forecastSelectColumns = `id, source, fetched_at, valid_date, day_of_forecast,
	       temp_max, temp_min, humidity, precip_chance, precip_amount, precip_range,
	       precip_min, precip_max, precip_units,
	       wind_speed, wind_dir, narrative, narrative_short, narrative_extended,
	       uv_max, uv_category, uv_start_time, uv_end_time, location_id`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanForecast(scanner rowScanner, f *models.Forecast) error {
	return scanner.Scan(
		&f.ID,
		&f.Source,
		&f.FetchedAt,
		&f.ValidDate,
		&f.DayOfForecast,
		&f.TempMax,
		&f.TempMin,
		&f.Humidity,
		&f.PrecipChance,
		&f.PrecipAmount,
		&f.PrecipRange,
		&f.PrecipMin,
		&f.PrecipMax,
		&f.PrecipUnits,
		&f.WindSpeed,
		&f.WindDir,
		&f.Narrative,
		&f.NarrativeShort,
		&f.NarrativeExtended,
		&f.UVMax,
		&f.UVCategory,
		&f.UVStartTime,
		&f.UVEndTime,
		&f.LocationID,
	)
}

func (s *Store) InsertForecast(f models.Forecast) error {
	source := f.Source
	if source == "" {
		source = models.SourceWU
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin forecast insert: %w", err)
	}
	defer tx.Rollback()

	_, err = tx.Exec(`
		INSERT INTO forecasts (
			source, fetched_at, valid_date, day_of_forecast,
			temp_max, temp_min, humidity, precip_chance, precip_amount, precip_range,
			precip_min, precip_max, precip_units,
			wind_speed, wind_dir, narrative, narrative_short, narrative_extended,
			uv_max, uv_category, uv_start_time, uv_end_time,
			raw_json, location_id
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(source, fetched_at, valid_date) DO NOTHING
	`, source, f.FetchedAt, f.ValidDate, f.DayOfForecast,
		f.TempMax, f.TempMin, f.Humidity, f.PrecipChance, f.PrecipAmount, f.PrecipRange,
		f.PrecipMin, f.PrecipMax, f.PrecipUnits,
		f.WindSpeed, f.WindDir, f.Narrative, f.NarrativeShort, f.NarrativeExtended,
		f.UVMax, f.UVCategory, f.UVStartTime, f.UVEndTime,
		f.RawJSON, f.LocationID)
	if err != nil {
		return err
	}
	var forecastID int64
	if err := tx.QueryRow(`
		SELECT id FROM forecasts
		WHERE source = ? AND fetched_at = ? AND valid_date = ?
	`, source, f.FetchedAt, f.ValidDate).Scan(&forecastID); err != nil {
		return fmt.Errorf("resolve inserted forecast: %w", err)
	}
	f.Source = source
	if err := s.insertForecastPeriodsForForecast(tx, f, forecastID); err != nil {
		return fmt.Errorf("insert forecast periods: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit forecast insert: %w", err)
	}
	return nil
}

func (s *Store) GetForecastsForDate(validDate time.Time) ([]models.Forecast, error) {
	dateStr := validDate.Format("2006-01-02")
	rows, err := s.db.Query(`
		SELECT `+forecastSelectColumns+`
		FROM forecasts
		WHERE SUBSTR(valid_date, 1, 10) = ?
		ORDER BY fetched_at DESC
	`, dateStr)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var forecasts []models.Forecast
	for rows.Next() {
		var f models.Forecast
		if err := scanForecast(rows, &f); err != nil {
			return nil, err
		}
		forecasts = append(forecasts, f)
	}
	return forecasts, rows.Err()
}

// GetVerificationForecasts returns the earliest forecast for each (source, day_of_forecast) combination
// that was fetched before the valid date started. This ensures we verify against advance predictions,
// not same-day adjustments, and captures complete data (e.g., BOM min temps before they're dropped).
func (s *Store) GetVerificationForecasts(validDate time.Time) ([]models.Forecast, error) {
	dateStr := validDate.Format("2006-01-02")
	// Cut-off: start of valid date in local time, converted to UTC for comparison
	cutoff := time.Date(validDate.Year(), validDate.Month(), validDate.Day(), 0, 0, 0, 0, s.loc).UTC()

	rows, err := s.db.Query(`
		WITH ranked AS (
			SELECT `+forecastSelectColumns+`,
			       ROW_NUMBER() OVER (
			           PARTITION BY source, day_of_forecast
			           ORDER BY
			               CASE WHEN source = '`+models.SourceBOMDaily+`' AND location_id = ? THEN 0 ELSE 1 END,
			               fetched_at ASC
			       ) AS rn
			FROM forecasts
			WHERE SUBSTR(valid_date, 1, 10) = ?
			  AND fetched_at < ?
			  AND temp_max IS NOT NULL
		)
		SELECT `+forecastSelectColumns+`
		FROM ranked
		WHERE rn = 1
		ORDER BY source, day_of_forecast
	`, models.LocationBOMWandiligong, dateStr, cutoff)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var forecasts []models.Forecast
	for rows.Next() {
		var f models.Forecast
		if err := scanForecast(rows, &f); err != nil {
			return nil, err
		}
		forecasts = append(forecasts, f)
	}
	return forecasts, rows.Err()
}

// GetLastForecastPrecipRange returns the most recent precip_range for a source/date.
// Used as fallback when the current live forecast has dropped the range.
func (s *Store) GetLastForecastPrecipRange(source string, validDate time.Time) (string, error) {
	return s.GetLastForecastPrecipRangeSince(source, validDate, time.Time{})
}

// GetLastForecastPrecipRangeSince returns the most recent precip_range for a source/date
// fetched at or after minFetchedAt (or any age when minFetchedAt is zero).
func (s *Store) GetLastForecastPrecipRangeSince(source string, validDate, minFetchedAt time.Time) (string, error) {
	dateStr := validDate.Format("2006-01-02")
	var result sql.NullString
	var fetchedAt time.Time
	err := s.db.QueryRow(`
		SELECT precip_range, fetched_at FROM forecasts
		WHERE source = ?
		  AND SUBSTR(valid_date, 1, 10) = ?
		  AND precip_range IS NOT NULL AND precip_range != ''
		ORDER BY fetched_at DESC
		LIMIT 1
	`, source, dateStr).Scan(&result, &fetchedAt)
	if err == sql.ErrNoRows || !result.Valid {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !minFetchedAt.IsZero() && fetchedAt.Before(minFetchedAt) {
		return "", nil
	}
	return result.String, nil
}

func (s *Store) GetLatestForecasts() (map[string][]models.Forecast, error) {
	today := time.Now().UTC().Format("2006-01-02")
	// Get the most recent forecast with valid temp data for each source/date combination
	// This ensures we don't lose earlier forecasts when a later fetch has NULL temps
	// Note: explicitly list columns to avoid loading raw_json which can be large
	rows, err := s.db.Query(`
		WITH ranked AS (
			SELECT `+forecastSelectColumns+`,
			       ROW_NUMBER() OVER (
				           PARTITION BY source, SUBSTR(valid_date, 1, 10)
				           ORDER BY 
			               CASE WHEN temp_max IS NOT NULL OR temp_min IS NOT NULL THEN 0 ELSE 1 END,
			               fetched_at DESC
			       ) as rn
			FROM forecasts
			WHERE SUBSTR(valid_date, 1, 10) >= ?
		)
		SELECT `+forecastSelectColumns+`
			FROM ranked
			WHERE rn = 1
		ORDER BY valid_date, source
	`, today)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string][]models.Forecast)
	for rows.Next() {
		var f models.Forecast
		if err := scanForecast(rows, &f); err != nil {
			return nil, err
		}
		result[f.Source] = append(result[f.Source], f)
	}
	return result, rows.Err()
}

type NowcastLog struct {
	ID                   int64
	Date                 time.Time
	StationID            string
	ObservedMorning      sql.NullFloat64
	ForecastMorning      sql.NullFloat64
	Delta                sql.NullFloat64
	Adjustment           sql.NullFloat64
	ForecastMaxRaw       sql.NullFloat64
	ForecastMaxCorrected sql.NullFloat64
	ActualMax            sql.NullFloat64
	CreatedAt            time.Time
}

func (s *Store) UpsertNowcastLog(log NowcastLog) error {
	_, err := s.db.Exec(`
		INSERT INTO nowcast_log (date, station_id, observed_morning, forecast_morning, delta, adjustment, forecast_max_raw, forecast_max_corrected, actual_max)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(date, station_id) DO UPDATE SET
			observed_morning = excluded.observed_morning,
			forecast_morning = excluded.forecast_morning,
			delta = excluded.delta,
			adjustment = excluded.adjustment,
			forecast_max_raw = excluded.forecast_max_raw,
			forecast_max_corrected = excluded.forecast_max_corrected,
			actual_max = excluded.actual_max
	`, log.Date, log.StationID, log.ObservedMorning, log.ForecastMorning, log.Delta, log.Adjustment,
		log.ForecastMaxRaw, log.ForecastMaxCorrected, log.ActualMax)
	return err
}

func (s *Store) GetNowcastLog(stationID string, date time.Time) (*NowcastLog, error) {
	dateStr := date.Format("2006-01-02")
	row := s.db.QueryRow(`
		SELECT id, date, station_id, observed_morning, forecast_morning, delta, adjustment, 
		       forecast_max_raw, forecast_max_corrected, actual_max, created_at
		FROM nowcast_log
		WHERE station_id = ? AND SUBSTR(date, 1, 10) = ?
	`, stationID, dateStr)

	var log NowcastLog
	err := row.Scan(&log.ID, &log.Date, &log.StationID, &log.ObservedMorning, &log.ForecastMorning,
		&log.Delta, &log.Adjustment, &log.ForecastMaxRaw, &log.ForecastMaxCorrected, &log.ActualMax, &log.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &log, nil
}

func (s *Store) UpdateNowcastActualMax(stationID string, date time.Time, actualMax float64) error {
	dateStr := date.Format("2006-01-02")
	_, err := s.db.Exec(`
		UPDATE nowcast_log SET actual_max = ? WHERE station_id = ? AND SUBSTR(date, 1, 10) = ?
	`, actualMax, stationID, dateStr)
	return err
}

// UpsertDisplayedForecast logs a displayed forecast with correction metadata.
// Uses ON CONFLICT DO NOTHING to avoid duplicates when the same forecast is shown multiple times.
func (s *Store) UpsertDisplayedForecast(df models.DisplayedForecast) error {
	_, err := s.db.Exec(`
		INSERT INTO displayed_forecasts (
			displayed_at, valid_date, day_of_forecast, station_id,
			wu_forecast_id, bom_forecast_id,
			raw_temp_max, raw_temp_min,
			corrected_temp_max, corrected_temp_min,
			bias_applied_max, bias_applied_min,
			bias_day_used_max, bias_day_used_min,
			bias_samples_max, bias_samples_min,
			bias_fallback_max, bias_fallback_min,
			source_max, source_min
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(valid_date, day_of_forecast, wu_forecast_id, bom_forecast_id) DO NOTHING
	`, df.DisplayedAt, df.ValidDate.Format("2006-01-02"), df.DayOfForecast, df.StationID,
		df.WUForecastID, df.BOMForecastID,
		df.RawTempMax, df.RawTempMin,
		df.CorrectedTempMax, df.CorrectedTempMin,
		df.BiasAppliedMax, df.BiasAppliedMin,
		df.BiasDayUsedMax, df.BiasDayUsedMin,
		df.BiasSamplesMax, df.BiasSamplesMin,
		df.BiasFallbackMax, df.BiasFallbackMin,
		df.SourceMax, df.SourceMin)
	return err
}
