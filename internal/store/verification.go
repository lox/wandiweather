package store

import (
	"database/sql"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

type DayActuals struct {
	TempMax   sql.NullFloat64
	TempMin   sql.NullFloat64
	WindGust  sql.NullFloat64
	PrecipSum sql.NullFloat64
}

func (s *Store) GetActualsForDate(stationID string, date time.Time) (*DayActuals, error) {
	localDate := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, s.loc)
	y, m, d := localDate.Date()

	startUTC := localDate.UTC()
	endUTC := time.Date(y, m, d+1, 0, 0, 0, 0, s.loc).UTC()

	var a DayActuals
	err := s.db.QueryRow(`
		SELECT MAX(temp), MIN(temp), MAX(wind_gust), MAX(precip_total)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ?
	`, stationID, startUTC, endUTC).Scan(&a.TempMax, &a.TempMin, &a.WindGust, &a.PrecipSum)
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (s *Store) InsertForecastVerification(v models.ForecastVerification) error {
	_, err := s.db.Exec(`
		INSERT INTO forecast_verification (
			forecast_id, valid_date, 
			forecast_temp_max, forecast_temp_min, actual_temp_max, actual_temp_min, bias_temp_max, bias_temp_min,
			forecast_wind_speed, actual_wind_gust, bias_wind,
			forecast_precip, actual_precip, bias_precip
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, v.ForecastID, v.ValidDate,
		v.ForecastTempMax, v.ForecastTempMin, v.ActualTempMax, v.ActualTempMin, v.BiasTempMax, v.BiasTempMin,
		v.ForecastWindSpeed, v.ActualWindGust, v.BiasWind,
		v.ForecastPrecip, v.ActualPrecip, v.BiasPrecip)
	return err
}

func (s *Store) HasVerificationForDate(validDate time.Time) (bool, error) {
	var count int
	dateStr := validDate.Format("2006-01-02")
	err := s.db.QueryRow(`SELECT COUNT(*) FROM forecast_verification WHERE SUBSTR(valid_date, 1, 10) = ?`, dateStr).Scan(&count)
	return count > 0, err
}

func (s *Store) ClearVerification() error {
	_, err := s.db.Exec(`DELETE FROM forecast_verification`)
	return err
}

func (s *Store) GetVerificationStats() (map[string]models.VerificationStats, error) {
	rows, err := s.db.Query(`
		SELECT 
			f.source,
			COUNT(*) as count,
			AVG(v.bias_temp_max) as avg_max_bias,
			AVG(v.bias_temp_min) as avg_min_bias,
			AVG(ABS(v.bias_temp_max)) as mae_max,
			AVG(ABS(v.bias_temp_min)) as mae_min,
			AVG(v.bias_wind) as avg_wind_bias,
			AVG(ABS(v.bias_wind)) as mae_wind,
			AVG(v.bias_precip) as avg_precip_bias,
			AVG(ABS(v.bias_precip)) as mae_precip
		FROM forecast_verification v
		JOIN forecasts f ON v.forecast_id = f.id
		WHERE v.bias_temp_max IS NOT NULL
		GROUP BY f.source
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string]models.VerificationStats)
	for rows.Next() {
		var source string
		var stats models.VerificationStats
		if err := rows.Scan(&source, &stats.Count, &stats.AvgMaxBias, &stats.AvgMinBias,
			&stats.MAEMax, &stats.MAEMin, &stats.AvgWindBias, &stats.MAEWind,
			&stats.AvgPrecipBias, &stats.MAEPrecip); err != nil {
			return nil, err
		}
		result[source] = stats
	}
	return result, rows.Err()
}

// GetDay1VerificationStats returns stats for day-1 (next-day) forecasts only, grouped by source.
// This is the most meaningful comparison between forecast sources.
func (s *Store) GetDay1VerificationStats() (map[string]models.VerificationStats, error) {
	rows, err := s.db.Query(`
		SELECT 
			f.source,
			COUNT(DISTINCT SUBSTR(v.valid_date, 1, 10)) as count,
			AVG(v.bias_temp_max) as avg_max_bias,
			AVG(v.bias_temp_min) as avg_min_bias,
			AVG(ABS(v.bias_temp_max)) as mae_max,
			AVG(ABS(v.bias_temp_min)) as mae_min,
			AVG(v.bias_wind) as avg_wind_bias,
			AVG(ABS(v.bias_wind)) as mae_wind,
			AVG(v.bias_precip) as avg_precip_bias,
			AVG(ABS(v.bias_precip)) as mae_precip
		FROM forecast_verification v
		JOIN forecasts f ON v.forecast_id = f.id
		WHERE v.bias_temp_max IS NOT NULL AND f.day_of_forecast = 1
		GROUP BY f.source
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string]models.VerificationStats)
	for rows.Next() {
		var source string
		var stats models.VerificationStats
		if err := rows.Scan(&source, &stats.Count, &stats.AvgMaxBias, &stats.AvgMinBias,
			&stats.MAEMax, &stats.MAEMin, &stats.AvgWindBias, &stats.MAEWind,
			&stats.AvgPrecipBias, &stats.MAEPrecip); err != nil {
			return nil, err
		}
		result[source] = stats
	}
	return result, rows.Err()
}

// VerificationHistoryRow includes source and lead time info for display
type VerificationHistoryRow struct {
	models.ForecastVerification
	Source        string
	DayOfForecast int
}

type BiasRow struct {
	Source        string
	DayOfForecast int
	AvgBiasMax    float64
	AvgBiasMin    float64
	MAEMax        float64
	MAEMin        float64
	CountMax      int
	CountMin      int
}

func (s *Store) GetBiasStatsFromVerification(windowDays int) ([]BiasRow, error) {
	cutoff := time.Now().In(s.loc).AddDate(0, 0, -windowDays).Format("2006-01-02")
	rows, err := s.db.Query(`
		SELECT 
			f.source,
			f.day_of_forecast,
			COALESCE(AVG(v.bias_temp_max), 0) as avg_bias_max,
			COALESCE(AVG(v.bias_temp_min), 0) as avg_bias_min,
			COALESCE(AVG(ABS(v.bias_temp_max)), 0) as mae_max,
			COALESCE(AVG(ABS(v.bias_temp_min)), 0) as mae_min,
			COUNT(v.bias_temp_max) as count_max,
			COUNT(v.bias_temp_min) as count_min
		FROM forecast_verification v
		JOIN forecasts f ON v.forecast_id = f.id
		WHERE SUBSTR(v.valid_date, 1, 10) >= ?
		  AND (v.bias_temp_max IS NOT NULL OR v.bias_temp_min IS NOT NULL)
		  AND (f.source != '`+models.SourceBOMDaily+`' OR f.location_id IS NULL OR f.location_id = '' OR f.location_id = ?)
		GROUP BY f.source, f.day_of_forecast
	`, cutoff, models.LocationBOMWandiligong)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []BiasRow
	for rows.Next() {
		var r BiasRow
		if err := rows.Scan(&r.Source, &r.DayOfForecast, &r.AvgBiasMax, &r.AvgBiasMin,
			&r.MAEMax, &r.MAEMin, &r.CountMax, &r.CountMin); err != nil {
			return nil, err
		}
		results = append(results, r)
	}
	return results, rows.Err()
}

type CorrectionStats struct {
	Source        string
	Target        string
	DayOfForecast int
	Regime        string
	WindowDays    int
	SampleSize    int
	MeanBias      float64
	MAE           float64
	UpdatedAt     time.Time
}

func (s *Store) UpsertCorrectionStats(stats CorrectionStats) error {
	_, err := s.db.Exec(`
		INSERT INTO forecast_correction_stats (source, target, day_of_forecast, regime, window_days, sample_size, mean_bias, mae, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(source, target, day_of_forecast, regime) DO UPDATE SET
			window_days = excluded.window_days,
			sample_size = excluded.sample_size,
			mean_bias = excluded.mean_bias,
			mae = excluded.mae,
			updated_at = excluded.updated_at
	`, stats.Source, stats.Target, stats.DayOfForecast, stats.Regime, stats.WindowDays, stats.SampleSize, stats.MeanBias, stats.MAE, stats.UpdatedAt)
	return err
}

// ReplaceCorrectionStatsForRegime atomically replaces all correction stats rows for a regime
// so stale rows for retired sources or relocated feeds do not linger.
func (s *Store) ReplaceCorrectionStatsForRegime(regime string, stats []CorrectionStats) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM forecast_correction_stats WHERE regime = ?`, regime); err != nil {
		return err
	}
	for _, st := range stats {
		if _, err := tx.Exec(`
			INSERT INTO forecast_correction_stats (source, target, day_of_forecast, regime, window_days, sample_size, mean_bias, mae, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, st.Source, st.Target, st.DayOfForecast, regime, st.WindowDays, st.SampleSize, st.MeanBias, st.MAE, st.UpdatedAt); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) GetCorrectionStats(source, target string, dayOfForecast int) (*CorrectionStats, error) {
	row := s.db.QueryRow(`
		SELECT source, target, day_of_forecast, regime, window_days, sample_size, mean_bias, mae, updated_at
		FROM forecast_correction_stats
		WHERE source = ? AND target = ? AND day_of_forecast = ? AND regime = 'all'
	`, source, target, dayOfForecast)

	var stats CorrectionStats
	err := row.Scan(&stats.Source, &stats.Target, &stats.DayOfForecast, &stats.Regime,
		&stats.WindowDays, &stats.SampleSize, &stats.MeanBias, &stats.MAE, &stats.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &stats, nil
}

func (s *Store) GetAllCorrectionStats() (map[string]map[string]map[int]*CorrectionStats, error) {
	rows, err := s.db.Query(`
		SELECT source, target, day_of_forecast, regime, window_days, sample_size, mean_bias, mae, updated_at
		FROM forecast_correction_stats
		WHERE regime = 'all'
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string]map[string]map[int]*CorrectionStats)
	for rows.Next() {
		var stats CorrectionStats
		if err := rows.Scan(&stats.Source, &stats.Target, &stats.DayOfForecast, &stats.Regime,
			&stats.WindowDays, &stats.SampleSize, &stats.MeanBias, &stats.MAE, &stats.UpdatedAt); err != nil {
			return nil, err
		}

		if result[stats.Source] == nil {
			result[stats.Source] = make(map[string]map[int]*CorrectionStats)
		}
		if result[stats.Source][stats.Target] == nil {
			result[stats.Source][stats.Target] = make(map[int]*CorrectionStats)
		}
		s := stats
		result[stats.Source][stats.Target][stats.DayOfForecast] = &s
	}
	return result, rows.Err()
}

func (s *Store) GetCorrectionStatsForRegime(source, target string, dayOfForecast int, regime string) (*CorrectionStats, error) {
	row := s.db.QueryRow(`
		SELECT source, target, day_of_forecast, regime, window_days, sample_size, mean_bias, mae, updated_at
		FROM forecast_correction_stats
		WHERE source = ? AND target = ? AND day_of_forecast = ? AND regime = ?
	`, source, target, dayOfForecast, regime)

	var stats CorrectionStats
	err := row.Scan(&stats.Source, &stats.Target, &stats.DayOfForecast, &stats.Regime,
		&stats.WindowDays, &stats.SampleSize, &stats.MeanBias, &stats.MAE, &stats.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &stats, nil
}

// VerificationWithRegime extends VerificationHistoryRow with regime data.
type VerificationWithRegime struct {
	VerificationHistoryRow
	Regime string // "heatwave", "inversion", "clear_calm", or ""
}

// GetBestLeadVerificationWithRegime returns day-1 verification history joined with daily_summaries
// to get regime classification for each day.
func (s *Store) GetBestLeadVerificationWithRegime(limit int) ([]VerificationWithRegime, error) {
	rows, err := s.db.Query(`
		SELECT v.id, v.forecast_id, v.valid_date, v.forecast_temp_max, v.forecast_temp_min,
		       v.actual_temp_max, v.actual_temp_min, v.bias_temp_max, v.bias_temp_min, v.created_at,
		       f.source, f.day_of_forecast,
		       ds.regime_heatwave, ds.regime_inversion, ds.regime_clear_calm
		FROM forecast_verification v
		JOIN forecasts f ON v.forecast_id = f.id
		LEFT JOIN daily_summaries ds ON ds.date >= SUBSTR(v.valid_date, 1, 10)
			AND ds.date < DATE(SUBSTR(v.valid_date, 1, 10), '+1 day')
		LEFT JOIN stations st ON ds.station_id = st.station_id AND st.is_primary = 1
		WHERE v.bias_temp_max IS NOT NULL 
		  AND f.source IN ('wu', '`+models.SourceBOMDaily+`')
		  AND f.day_of_forecast = 1
		  AND (ds.station_id IS NULL OR st.station_id IS NOT NULL)
		ORDER BY v.valid_date DESC, f.source
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []VerificationWithRegime
	for rows.Next() {
		var r VerificationWithRegime
		var heatwave, inversion, clearCalm sql.NullBool
		if err := rows.Scan(&r.ID, &r.ForecastID, &r.ValidDate, &r.ForecastTempMax, &r.ForecastTempMin,
			&r.ActualTempMax, &r.ActualTempMin, &r.BiasTempMax, &r.BiasTempMin, &r.CreatedAt,
			&r.Source, &r.DayOfForecast,
			&heatwave, &inversion, &clearCalm); err != nil {
			return nil, err
		}
		// Priority: heatwave > inversion > clear_calm
		if heatwave.Valid && heatwave.Bool {
			r.Regime = "heatwave"
		} else if inversion.Valid && inversion.Bool {
			r.Regime = "inversion"
		} else if clearCalm.Valid && clearCalm.Bool {
			r.Regime = "clear_calm"
		}
		results = append(results, r)
	}
	return results, rows.Err()
}

// RegimeStats holds MAE statistics for a specific regime, broken down by source.
type RainVerificationStats struct {
	Source      string
	Days        int
	Skipped     int
	RainDays    int
	Hits        int
	FalseAlarms int
	Misses      int
	CorrectDry  int
	MAEPrecip   float64
}

type RegimeStats struct {
	Regime    string
	WUMAEMax  float64
	WUMAEMin  float64
	BOMMAEMax float64
	BOMMAEMin float64
	WUDays    int
	BOMDays   int
}

// GetRegimeVerificationStats returns D+1 MAE grouped by regime and source.
func (s *Store) GetRegimeVerificationStats(windowDays int) ([]RegimeStats, error) {
	cutoff := time.Now().In(s.loc).AddDate(0, 0, -windowDays).Format("2006-01-02")
	rows, err := s.db.Query(`
		SELECT 
			CASE 
				WHEN ds.regime_heatwave = 1 THEN 'heatwave'
				WHEN ds.regime_inversion = 1 THEN 'inversion'
				WHEN ds.regime_clear_calm = 1 THEN 'clear_calm'
				ELSE 'normal'
			END as regime,
			f.source,
			COALESCE(AVG(ABS(v.bias_temp_max)), 0) as mae_max,
			COALESCE(AVG(ABS(v.bias_temp_min)), 0) as mae_min,
			COUNT(*) as count
		FROM forecast_verification v
		JOIN forecasts f ON v.forecast_id = f.id
		LEFT JOIN daily_summaries ds ON ds.date >= SUBSTR(v.valid_date, 1, 10)
			AND ds.date < DATE(SUBSTR(v.valid_date, 1, 10), '+1 day')
		LEFT JOIN stations st ON ds.station_id = st.station_id AND st.is_primary = 1
		WHERE SUBSTR(v.valid_date, 1, 10) >= ?
		  AND v.bias_temp_max IS NOT NULL
		  AND f.source IN ('wu', '`+models.SourceBOMDaily+`')
		  AND f.day_of_forecast = 1
		  AND (ds.station_id IS NULL OR st.station_id IS NOT NULL)
		GROUP BY regime, f.source
		ORDER BY 
			CASE regime
				WHEN 'heatwave' THEN 1
				WHEN 'inversion' THEN 2
				WHEN 'clear_calm' THEN 3
				ELSE 4
			END,
			f.source
	`, cutoff)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	// Aggregate by regime
	regimeMap := make(map[string]*RegimeStats)
	regimeOrder := []string{}
	for rows.Next() {
		var regime, source string
		var maeMax, maeMin float64
		var count int
		if err := rows.Scan(&regime, &source, &maeMax, &maeMin, &count); err != nil {
			return nil, err
		}
		if _, ok := regimeMap[regime]; !ok {
			regimeMap[regime] = &RegimeStats{Regime: regime}
			regimeOrder = append(regimeOrder, regime)
		}
		rs := regimeMap[regime]
		switch source {
		case models.SourceWU:
			rs.WUMAEMax = maeMax
			rs.WUMAEMin = maeMin
			rs.WUDays = count
		case models.SourceBOMDaily:
			rs.BOMMAEMax = maeMax
			rs.BOMMAEMin = maeMin
			rs.BOMDays = count
		}
	}

	var results []RegimeStats
	for _, regime := range regimeOrder {
		results = append(results, *regimeMap[regime])
	}
	return results, rows.Err()
}

// PendingRainDates includes historical checks invalidated by migration 37.
// Wait for the first polling cycle after the local 7 am close.
func (s *Store) PendingRainDates(now time.Time) ([]time.Time, error) {
	local := now.In(s.loc)
	cutoff := local.AddDate(0, 0, -1)
	_, _, closeAt := wuRainBounds(cutoff, s.loc)
	if now.Before(closeAt.Add(10 * time.Minute)) {
		cutoff = cutoff.AddDate(0, 0, -1)
	}
	// A rain-only forecast can have day/night components but no temperature verification.
	rows, err := s.db.Query(`SELECT substr(v.valid_date,1,10) AS day FROM forecast_verification v
		JOIN forecasts f ON f.id=v.forecast_id WHERE f.source='wu' AND v.rain_checked_at IS NULL
		AND substr(v.valid_date,1,10)<=?1
		UNION
		SELECT substr(p.valid_date,1,10) FROM forecast_periods p
		WHERE p.source='wu' AND p.period IN ('day','night') AND substr(p.valid_date,1,10)<=?1
		AND NOT EXISTS (SELECT 1 FROM observed_periods o WHERE o.period=p.period
			AND o.station_id=(SELECT station_id FROM stations WHERE is_primary=TRUE LIMIT 1)
			AND o.period_start=p.period_start)
		ORDER BY day DESC`, cutoff.Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var dates []time.Time
	for rows.Next() {
		var day string
		if err := rows.Scan(&day); err != nil {
			return nil, err
		}
		date, err := time.ParseInLocation(time.DateOnly, day, s.loc)
		if err != nil {
			return nil, err
		}
		dates = append(dates, date)
	}
	return dates, rows.Err()
}

// RecordWURain updates all leads together. A checked NULL means insufficient
// gauge coverage, distinct from both zero accumulation and a pending night.
func (s *Store) RecordWURain(date time.Time, actual sql.NullFloat64) error {
	_, err := s.db.Exec(`UPDATE forecast_verification SET actual_precip=?, bias_precip=forecast_precip-?, rain_checked_at=CURRENT_TIMESTAMP
		WHERE substr(valid_date,1,10)=? AND forecast_id IN (SELECT id FROM forecasts WHERE source='wu')`, actual, actual, date.Format(time.DateOnly))
	return err
}

func (s *Store) GetRainVerificationStats(windowDays int) ([]RainVerificationStats, error) {
	cutoff := time.Now().In(s.loc).AddDate(0, 0, -windowDays).Format("2006-01-02")
	// Group only after filtering. Otherwise SQLite can scan all verifications
	// for each forecast in source order to avoid sorting the small result.
	rows, err := s.db.Query(`
		WITH scored AS MATERIALIZED (
			SELECT
				f.source,
				v.actual_precip,
				CASE
					WHEN f.precip_min IS NOT NULL AND f.precip_max IS NOT NULL THEN (f.precip_min + f.precip_max) / 2.0
					ELSE v.forecast_precip
				END AS expected_precip,
				CASE
					WHEN f.precip_chance IS NOT NULL THEN (CASE WHEN f.precip_chance >= 30 THEN 1 ELSE 0 END)
					ELSE (CASE WHEN v.forecast_precip > 0.2 THEN 1 ELSE 0 END)
				END AS forecast_wet
			FROM forecast_verification v
			JOIN forecasts f ON v.forecast_id = f.id
			WHERE SUBSTR(v.valid_date, 1, 10) >= ?
			  AND v.forecast_precip IS NOT NULL
			  AND (v.actual_precip IS NOT NULL OR v.rain_checked_at IS NOT NULL)
			  AND f.source IN ('wu', '`+models.SourceBOMDaily+`')
			  AND f.day_of_forecast = 1
		)
		SELECT
			source,
			COUNT(actual_precip) as days,
			COUNT(*) - COUNT(actual_precip) as skipped,
			SUM(CASE WHEN actual_precip > 0.2 THEN 1 ELSE 0 END) as rain_days,
			SUM(CASE WHEN forecast_wet = 1 AND actual_precip > 0.2 THEN 1 ELSE 0 END) as hits,
			SUM(CASE WHEN forecast_wet = 1 AND actual_precip <= 0.2 THEN 1 ELSE 0 END) as false_alarms,
			SUM(CASE WHEN forecast_wet = 0 AND actual_precip > 0.2 THEN 1 ELSE 0 END) as misses,
			SUM(CASE WHEN forecast_wet = 0 AND actual_precip <= 0.2 THEN 1 ELSE 0 END) as correct_dry,
			COALESCE(AVG(CASE WHEN actual_precip > 0.2 THEN ABS(expected_precip - actual_precip) END), 0) as mae_precip
		FROM scored
		GROUP BY source
		ORDER BY source
	`, cutoff)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []RainVerificationStats
	for rows.Next() {
		var rs RainVerificationStats
		if err := rows.Scan(&rs.Source, &rs.Days, &rs.Skipped, &rs.RainDays, &rs.Hits, &rs.FalseAlarms, &rs.Misses, &rs.CorrectDry, &rs.MAEPrecip); err != nil {
			return nil, err
		}
		results = append(results, rs)
	}
	return results, rows.Err()
}

// CorrectedAccuracyStats holds accuracy stats for corrected forecasts.
type CorrectedAccuracyStats struct {
	History    []DisplayedDay
	Count      int
	AvgMaxBias sql.NullFloat64
	AvgMinBias sql.NullFloat64
	MAEMax     sql.NullFloat64
	MAEMin     sql.NullFloat64
}

type DisplayedDay struct {
	Date                             string
	Lead                             int
	High, Low, ActualHigh, ActualLow float64
}

// GetCorrectedAccuracyStats returns accuracy statistics for displayed (corrected) forecasts
// compared to actual observations from daily_summaries.
// Selects the earliest advance forecast per valid_date (preferring day_of_forecast = 1,
// then earliest displayed_at) so afternoon/evening observation clamping never leaks into
// accuracy metrics.
func (s *Store) GetCorrectedAccuracyStats(stationID string, days int) (*CorrectedAccuracyStats, error) {
	cutoff := time.Now().In(s.loc).AddDate(0, 0, -days).Format("2006-01-02")
	rows, err := s.db.Query(`
		WITH advance AS (
			SELECT df.*,
				ROW_NUMBER() OVER (
					PARTITION BY SUBSTR(df.valid_date, 1, 10)
					ORDER BY CASE WHEN df.day_of_forecast = 1 THEN 0 ELSE 1 END, df.displayed_at ASC
				) AS rn
			FROM displayed_forecasts df
			WHERE SUBSTR(df.valid_date, 1, 10) >= ?
			  AND (df.station_id IS NULL OR df.station_id = ?)
		)
		SELECT SUBSTR(advance.valid_date,1,10), advance.day_of_forecast,
			advance.corrected_temp_max, advance.corrected_temp_min, ds.temp_max, ds.temp_min,
			AVG(advance.corrected_temp_max - ds.temp_max) OVER (),
			AVG(advance.corrected_temp_min - ds.temp_min) OVER (),
			AVG(ABS(advance.corrected_temp_max - ds.temp_max)) OVER (),
			AVG(ABS(advance.corrected_temp_min - ds.temp_min)) OVER ()
		FROM advance
		JOIN daily_summaries ds ON SUBSTR(advance.valid_date, 1, 10) = SUBSTR(ds.date, 1, 10)
		WHERE advance.rn = 1
			AND ds.station_id = ?
			AND advance.corrected_temp_max IS NOT NULL
			AND advance.corrected_temp_min IS NOT NULL
			AND ds.temp_max IS NOT NULL
			AND ds.temp_min IS NOT NULL
		ORDER BY advance.valid_date DESC
	`, cutoff, stationID, stationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var stats CorrectedAccuracyStats
	for rows.Next() {
		var d DisplayedDay
		if err := rows.Scan(&d.Date, &d.Lead, &d.High, &d.Low, &d.ActualHigh, &d.ActualLow, &stats.AvgMaxBias, &stats.AvgMinBias, &stats.MAEMax, &stats.MAEMin); err != nil {
			return nil, err
		}
		stats.History = append(stats.History, d)
	}
	stats.Count = len(stats.History)
	return &stats, rows.Err()
}
