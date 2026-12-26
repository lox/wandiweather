package store

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func (s *Store) InsertObservation(obs models.Observation) error {
	obsType := obs.ObsType
	if obsType == "" {
		obsType = models.ObsTypeInstant
	}
	_, err := s.db.Exec(`
		INSERT INTO observations (station_id, observed_at, temp, humidity, dewpoint, pressure, wind_speed, wind_gust, wind_dir, precip_rate, precip_total, solar_radiation, uv, heat_index, wind_chill, qc_status, raw_json, obs_type, aggregation_period_minutes, quality_flags, rain_source)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULLIF(?, ''))
		ON CONFLICT(station_id, observed_at) DO UPDATE SET
			precip_total = excluded.precip_total, precip_rate = excluded.precip_rate, rain_source = excluded.rain_source
		WHERE observations.rain_source = 'wh40_unavailable'
		  AND excluded.rain_source IS NOT NULL AND excluded.precip_total IS NOT NULL AND excluded.precip_rate IS NOT NULL
	`, obs.StationID, obs.ObservedAt.UTC(), obs.Temp, obs.Humidity, obs.Dewpoint, obs.Pressure, obs.WindSpeed, obs.WindGust, obs.WindDir, obs.PrecipRate, obs.PrecipTotal, obs.SolarRadiation, obs.UV, obs.HeatIndex, obs.WindChill, obs.QCStatus, obs.RawJSON, obsType, obs.AggregationPeriod, obs.QualityFlags, obs.RainSource)
	return err
}

func (s *Store) GetLatestObservation(stationID string) (*models.Observation, error) {
	row := s.db.QueryRow(`
		SELECT id, station_id, observed_at, temp, humidity, dewpoint, pressure, wind_speed, wind_gust, wind_dir, precip_rate, precip_total, solar_radiation, uv, heat_index, wind_chill, qc_status, raw_json, created_at, obs_type, aggregation_period_minutes, quality_flags, COALESCE(rain_source, '')
		FROM observations
		WHERE station_id = ?
		ORDER BY observed_at DESC
		LIMIT 1
	`, stationID)

	var obs models.Observation
	var obsType sql.NullString
	err := row.Scan(&obs.ID, &obs.StationID, &obs.ObservedAt, &obs.Temp, &obs.Humidity, &obs.Dewpoint, &obs.Pressure, &obs.WindSpeed, &obs.WindGust, &obs.WindDir, &obs.PrecipRate, &obs.PrecipTotal, &obs.SolarRadiation, &obs.UV, &obs.HeatIndex, &obs.WindChill, &obs.QCStatus, &obs.RawJSON, &obs.CreatedAt, &obsType, &obs.AggregationPeriod, &obs.QualityFlags, &obs.RainSource)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	obs.ObsType = obsType.String
	return &obs, nil
}

func (s *Store) GetObservations(stationID string, start, end time.Time) ([]models.Observation, error) {
	rows, err := s.db.Query(`
		SELECT id, station_id, observed_at, temp, humidity, dewpoint, pressure, wind_speed, wind_gust, wind_dir, precip_rate, precip_total, solar_radiation, uv, heat_index, wind_chill, qc_status, raw_json, created_at, obs_type, aggregation_period_minutes, quality_flags, COALESCE(rain_source, '')
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at <= ?
		ORDER BY observed_at ASC
	`, stationID, start.UTC(), end.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var observations []models.Observation
	for rows.Next() {
		var obs models.Observation
		var obsType sql.NullString
		if err := rows.Scan(&obs.ID, &obs.StationID, &obs.ObservedAt, &obs.Temp, &obs.Humidity, &obs.Dewpoint, &obs.Pressure, &obs.WindSpeed, &obs.WindGust, &obs.WindDir, &obs.PrecipRate, &obs.PrecipTotal, &obs.SolarRadiation, &obs.UV, &obs.HeatIndex, &obs.WindChill, &obs.QCStatus, &obs.RawJSON, &obs.CreatedAt, &obsType, &obs.AggregationPeriod, &obs.QualityFlags, &obs.RainSource); err != nil {
			return nil, err
		}
		obs.ObsType = obsType.String
		observations = append(observations, obs)
	}
	return observations, rows.Err()
}

// GetCleanObservations returns observations suitable for ML training:
// - Good QC status (0 or 1)
// - No quality flags set
// - Known observation type (instant or hourly_aggregate)
func (s *Store) GetCleanObservations(stationID string, start, end time.Time) ([]models.Observation, error) {
	rows, err := s.db.Query(`
		SELECT id, station_id, observed_at, temp, humidity, dewpoint, pressure, wind_speed, wind_gust, wind_dir, precip_rate, precip_total, solar_radiation, uv, heat_index, wind_chill, qc_status, raw_json, created_at, obs_type, aggregation_period_minutes, quality_flags, COALESCE(rain_source, '')
		FROM observations
		WHERE station_id = ?
		  AND observed_at >= ? AND observed_at <= ?
		  AND qc_status IN (0, 1)
		  AND (quality_flags IS NULL OR quality_flags = '' OR quality_flags = '[]')
		  AND obs_type IN ('instant', 'hourly_aggregate')
		ORDER BY observed_at ASC
	`, stationID, start.UTC(), end.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var observations []models.Observation
	for rows.Next() {
		var obs models.Observation
		var obsType sql.NullString
		if err := rows.Scan(&obs.ID, &obs.StationID, &obs.ObservedAt, &obs.Temp, &obs.Humidity, &obs.Dewpoint, &obs.Pressure, &obs.WindSpeed, &obs.WindGust, &obs.WindDir, &obs.PrecipRate, &obs.PrecipTotal, &obs.SolarRadiation, &obs.UV, &obs.HeatIndex, &obs.WindChill, &obs.QCStatus, &obs.RawJSON, &obs.CreatedAt, &obsType, &obs.AggregationPeriod, &obs.QualityFlags, &obs.RainSource); err != nil {
			return nil, err
		}
		obs.ObsType = obsType.String
		observations = append(observations, obs)
	}
	return observations, rows.Err()
}

func (s *Store) ComputeDailySummary(stationID string, date time.Time) (*models.DailySummary, error) {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		return nil, fmt.Errorf("load Melbourne timezone: %w", err)
	}

	localDate := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, loc)

	y, m, d := localDate.Date()

	dayStart := localDate.UTC()
	dayEnd := time.Date(y, m, d+1, 0, 0, 0, 0, loc).UTC()

	nightStart := time.Date(y, m, d-1, 18, 0, 0, 0, loc).UTC() // 6pm previous day
	nightEnd := time.Date(y, m, d, 6, 0, 0, 0, loc).UTC()      // 6am

	eveningStart := time.Date(y, m, d-1, 18, 0, 0, 0, loc).UTC() // 6pm previous day
	eveningEnd := localDate.UTC()                                // midnight

	afternoonStart := time.Date(y, m, d, 12, 0, 0, 0, loc).UTC()
	afternoonEnd := time.Date(y, m, d, 18, 0, 0, 0, loc).UTC()

	middayStart := time.Date(y, m, d, 11, 0, 0, 0, loc).UTC()
	middayEnd := time.Date(y, m, d, 15, 0, 0, 0, loc).UTC()

	time9am := time.Date(y, m, d, 9, 0, 0, 0, loc).UTC()
	time12pm := time.Date(y, m, d, 12, 0, 0, 0, loc).UTC()

	var summary models.DailySummary
	summary.Date = time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, time.UTC)
	summary.StationID = stationID

	row := s.db.QueryRow(`
		SELECT 
			MAX(temp) as temp_max,
			MIN(temp) as temp_min,
			AVG(temp) as temp_avg,
			AVG(humidity) as humidity_avg,
			AVG(pressure) as pressure_avg,
			MAX(precip_total) as precip_total,
			MAX(wind_gust) as wind_max_gust
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ?
	`, stationID, dayStart, dayEnd)

	if err := row.Scan(&summary.TempMax, &summary.TempMin, &summary.TempAvg, &summary.HumidityAvg, &summary.PressureAvg, &summary.PrecipTotal, &summary.WindMaxGust); err != nil {
		return nil, err
	}

	if summary.TempMax.Valid {
		if err := s.db.QueryRow(`SELECT observed_at FROM observations WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL ORDER BY temp DESC, observed_at ASC LIMIT 1`,
			stationID, dayStart, dayEnd).Scan(&summary.TempMaxTime); err != nil && err != sql.ErrNoRows {
			return nil, fmt.Errorf("lookup max temp time: %w", err)
		}
	}
	if summary.TempMin.Valid {
		if err := s.db.QueryRow(`SELECT observed_at FROM observations WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL ORDER BY temp ASC, observed_at ASC LIMIT 1`,
			stationID, dayStart, dayEnd).Scan(&summary.TempMinTime); err != nil && err != sql.ErrNoRows {
			return nil, fmt.Errorf("lookup min temp time: %w", err)
		}
	}

	if summary.TempMax.Valid && summary.TempMin.Valid {
		summary.DiurnalRange = sql.NullFloat64{Float64: summary.TempMax.Float64 - summary.TempMin.Float64, Valid: true}
	}

	// 1.5 m/s expressed in km/h (WU metric observations report wind_speed in km/h).
	const calmThresholdKMH = 5.4

	if err := s.db.QueryRow(`
		SELECT AVG(wind_speed)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND wind_speed IS NOT NULL
	`, stationID, nightStart, nightEnd).Scan(&summary.WindMeanNight); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("wind mean night: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT AVG(wind_speed)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND wind_speed IS NOT NULL
	`, stationID, eveningStart, eveningEnd).Scan(&summary.WindMeanEvening); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("wind mean evening: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT AVG(wind_speed)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND wind_speed IS NOT NULL
	`, stationID, afternoonStart, afternoonEnd).Scan(&summary.WindMeanAfternoon); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("wind mean afternoon: %w", err)
	}

	var calmCount, totalCount sql.NullInt64
	if err := s.db.QueryRow(`
		SELECT 
			SUM(CASE WHEN wind_speed < ? THEN 1 ELSE 0 END),
			COUNT(*)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND wind_speed IS NOT NULL
	`, calmThresholdKMH, stationID, nightStart, nightEnd).Scan(&calmCount, &totalCount); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("calm fraction night: %w", err)
	}
	if totalCount.Valid && totalCount.Int64 > 0 {
		summary.CalmFractionNight = sql.NullFloat64{Float64: float64(calmCount.Int64) / float64(totalCount.Int64), Valid: true}
	}

	if err := s.db.QueryRow(`
		SELECT SUM(solar_radiation * 300) / 1000000.0
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND solar_radiation IS NOT NULL
	`, stationID, dayStart, dayEnd).Scan(&summary.SolarIntegral); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("solar integral: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT MAX(solar_radiation)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND solar_radiation IS NOT NULL
	`, stationID, dayStart, dayEnd).Scan(&summary.SolarMax); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("solar max: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT AVG(solar_radiation)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND solar_radiation IS NOT NULL
	`, stationID, middayStart, middayEnd).Scan(&summary.SolarMiddayAvg); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("solar midday avg: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT MIN(dewpoint)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND dewpoint IS NOT NULL
	`, stationID, dayStart, dayEnd).Scan(&summary.DewpointMin); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("dewpoint min: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT AVG(dewpoint)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND dewpoint IS NOT NULL
	`, stationID, dayStart, dayEnd).Scan(&summary.DewpointAvg); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("dewpoint avg: %w", err)
	}

	if err := s.db.QueryRow(`
		SELECT AVG(temp - dewpoint)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL AND dewpoint IS NOT NULL
	`, stationID, afternoonStart, afternoonEnd).Scan(&summary.DewpointDepressionAfternoon); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("dewpoint depression afternoon: %w", err)
	}

	yesterdayStart := time.Date(y, m, d-1, 0, 0, 0, 0, loc).UTC()
	yesterdayEnd := localDate.UTC()
	var yesterdayPressureAvg sql.NullFloat64
	if err := s.db.QueryRow(`
		SELECT AVG(pressure)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND pressure IS NOT NULL
	`, stationID, yesterdayStart, yesterdayEnd).Scan(&yesterdayPressureAvg); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("yesterday pressure avg: %w", err)
	}
	if summary.PressureAvg.Valid && yesterdayPressureAvg.Valid {
		summary.PressureChange24h = sql.NullFloat64{Float64: summary.PressureAvg.Float64 - yesterdayPressureAvg.Float64, Valid: true}
	}

	var temp9am, temp12pm sql.NullFloat64
	time9amUnix := time9am.Unix()
	time12pmUnix := time12pm.Unix()
	if err := s.db.QueryRow(`
		SELECT temp
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL
		ORDER BY ABS(strftime('%s', substr(observed_at, 1, 19)) - ?)
		LIMIT 1
	`, stationID, dayStart, dayEnd, time9amUnix).Scan(&temp9am); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("temp at 9am: %w", err)
	}
	if err := s.db.QueryRow(`
		SELECT temp
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL
		ORDER BY ABS(strftime('%s', substr(observed_at, 1, 19)) - ?)
		LIMIT 1
	`, stationID, dayStart, dayEnd, time12pmUnix).Scan(&temp12pm); err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("temp at 12pm: %w", err)
	}
	if temp9am.Valid && temp12pm.Valid {
		summary.TempRise9to12 = sql.NullFloat64{Float64: temp12pm.Float64 - temp9am.Float64, Valid: true}
	}

	return &summary, nil
}

func (s *Store) UpsertDailySummary(ds models.DailySummary) error {
	_, err := s.db.Exec(`
		INSERT INTO daily_summaries (date, station_id, temp_max, temp_max_time, temp_min, temp_min_time, 
		    temp_avg, humidity_avg, pressure_avg, precip_total, wind_max_gust, 
		    inversion_detected, inversion_strength, regime_heatwave, regime_inversion, regime_clear_calm,
		    wind_mean_night, wind_mean_evening, wind_mean_afternoon, calm_fraction_night,
		    solar_integral, solar_max, solar_midday_avg,
		    dewpoint_min, dewpoint_avg, dewpoint_depression_afternoon,
		    pressure_change_24h, temp_rise_9to12, diurnal_range, midday_gradient)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(date, station_id) DO UPDATE SET
			temp_max = excluded.temp_max,
			temp_max_time = excluded.temp_max_time,
			temp_min = excluded.temp_min,
			temp_min_time = excluded.temp_min_time,
			temp_avg = excluded.temp_avg,
			humidity_avg = excluded.humidity_avg,
			pressure_avg = excluded.pressure_avg,
			precip_total = excluded.precip_total,
			wind_max_gust = excluded.wind_max_gust,
			inversion_detected = excluded.inversion_detected,
			inversion_strength = excluded.inversion_strength,
			regime_heatwave = excluded.regime_heatwave,
			regime_inversion = excluded.regime_inversion,
			regime_clear_calm = excluded.regime_clear_calm,
			wind_mean_night = excluded.wind_mean_night,
			wind_mean_evening = excluded.wind_mean_evening,
			wind_mean_afternoon = excluded.wind_mean_afternoon,
			calm_fraction_night = excluded.calm_fraction_night,
			solar_integral = excluded.solar_integral,
			solar_max = excluded.solar_max,
			solar_midday_avg = excluded.solar_midday_avg,
			dewpoint_min = excluded.dewpoint_min,
			dewpoint_avg = excluded.dewpoint_avg,
			dewpoint_depression_afternoon = excluded.dewpoint_depression_afternoon,
			pressure_change_24h = excluded.pressure_change_24h,
			temp_rise_9to12 = excluded.temp_rise_9to12,
			diurnal_range = excluded.diurnal_range,
			midday_gradient = excluded.midday_gradient
	`, ds.Date, ds.StationID, ds.TempMax, ds.TempMaxTime, ds.TempMin, ds.TempMinTime,
		ds.TempAvg, ds.HumidityAvg, ds.PressureAvg, ds.PrecipTotal, ds.WindMaxGust,
		ds.InversionDetected, ds.InversionStrength, ds.RegimeHeatwave, ds.RegimeInversion, ds.RegimeClearCalm,
		ds.WindMeanNight, ds.WindMeanEvening, ds.WindMeanAfternoon, ds.CalmFractionNight,
		ds.SolarIntegral, ds.SolarMax, ds.SolarMiddayAvg,
		ds.DewpointMin, ds.DewpointAvg, ds.DewpointDepressionAfternoon,
		ds.PressureChange24h, ds.TempRise9to12, ds.DiurnalRange, ds.MiddayGradient)
	return err
}

func (s *Store) GetDailySummaries(stationID string, start, end time.Time) ([]models.DailySummary, error) {
	rows, err := s.db.Query(`
		SELECT date, station_id, temp_max, temp_max_time, temp_min, temp_min_time, temp_avg, humidity_avg, pressure_avg, precip_total, wind_max_gust, inversion_detected, inversion_strength
		FROM daily_summaries
		WHERE station_id = ? AND SUBSTR(date, 1, 10) >= ? AND SUBSTR(date, 1, 10) <= ?
		ORDER BY date ASC
	`, stationID, start.Format("2006-01-02"), end.Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var summaries []models.DailySummary
	for rows.Next() {
		var ds models.DailySummary
		if err := rows.Scan(&ds.Date, &ds.StationID, &ds.TempMax, &ds.TempMaxTime, &ds.TempMin, &ds.TempMinTime, &ds.TempAvg, &ds.HumidityAvg, &ds.PressureAvg, &ds.PrecipTotal, &ds.WindMaxGust, &ds.InversionDetected, &ds.InversionStrength); err != nil {
			return nil, err
		}
		summaries = append(summaries, ds)
	}
	return summaries, rows.Err()
}

func (s *Store) GetObservationDates(stationID string) ([]time.Time, error) {
	rows, err := s.db.Query(`SELECT DISTINCT SUBSTR(observed_at, 1, 10) as date FROM observations WHERE station_id = ? ORDER BY date ASC`, stationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var dates []time.Time
	for rows.Next() {
		var dateStr string
		if err := rows.Scan(&dateStr); err != nil {
			return nil, err
		}
		date, err := time.Parse("2006-01-02", dateStr)
		if err != nil {
			return nil, fmt.Errorf("parse observation date %q: %w", dateStr, err)
		}
		dates = append(dates, date)
	}
	return dates, rows.Err()
}

func (s *Store) GetOvernightMinByTier(date time.Time) (map[string]float64, error) {
	localDate := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, s.loc)
	y, m, d := localDate.Date()

	startUTC := time.Date(y, m, d-1, 21, 0, 0, 0, s.loc).UTC() // 9pm previous day
	endUTC := time.Date(y, m, d, 5, 0, 0, 0, s.loc).UTC()      // 5am

	rows, err := s.db.Query(`
		SELECT s.elevation_tier, MIN(o.temp) as min_temp
		FROM observations o
		JOIN stations s ON o.station_id = s.station_id
		WHERE s.active = TRUE
		  AND o.temp IS NOT NULL
		  AND o.observed_at >= ? AND o.observed_at < ?
		GROUP BY s.elevation_tier
	`, startUTC, endUTC)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string]float64)
	for rows.Next() {
		var tier string
		var minTemp float64
		if err := rows.Scan(&tier, &minTemp); err != nil {
			return nil, err
		}
		result[tier] = minTemp
	}
	return result, rows.Err()
}

func (s *Store) GetMiddayTempByTier(date time.Time) (map[string]float64, error) {
	localDate := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, s.loc)

	middayStart := localDate.Add(11 * time.Hour).UTC()
	middayEnd := localDate.Add(15 * time.Hour).UTC()

	rows, err := s.db.Query(`
		SELECT s.elevation_tier, AVG(o.temp) as avg_temp
		FROM observations o
		JOIN stations s ON o.station_id = s.station_id
		WHERE s.active = TRUE
		  AND o.temp IS NOT NULL
		  AND o.observed_at >= ? AND o.observed_at < ?
		GROUP BY s.elevation_tier
	`, middayStart, middayEnd)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := make(map[string]float64)
	for rows.Next() {
		var tier string
		var avgTemp float64
		if err := rows.Scan(&tier, &avgTemp); err != nil {
			return nil, err
		}
		result[tier] = avgTemp
	}
	return result, rows.Err()
}

type TodayStatsResult struct {
	MinTemp     sql.NullFloat64
	MaxTemp     sql.NullFloat64
	MinTempTime sql.NullTime
	MaxTempTime sql.NullTime
	RainTotal   sql.NullFloat64
	MaxWind     sql.NullFloat64
	MaxGust     sql.NullFloat64
	MaxUV       sql.NullFloat64
	MaxUVTime   sql.NullTime
}

func (s *Store) GetTodayStatsExtended(stationID string, localDate time.Time) (*TodayStatsResult, error) {
	y, m, d := localDate.In(s.loc).Date()
	dayStart := time.Date(y, m, d, 0, 0, 0, 0, s.loc)
	startUTC := dayStart.UTC()
	endUTC := time.Date(y, m, d+1, 0, 0, 0, 0, s.loc).UTC()

	result := &TodayStatsResult{}

	err := s.db.QueryRow(`
		SELECT MIN(temp), MAX(temp), MAX(precip_total), MAX(wind_speed), MAX(wind_gust), MAX(uv)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ?
	`, stationID, startUTC, endUTC).Scan(&result.MinTemp, &result.MaxTemp, &result.RainTotal, &result.MaxWind, &result.MaxGust, &result.MaxUV)
	if err != nil {
		return nil, err
	}

	if result.MinTemp.Valid {
		if err := s.db.QueryRow(`
			SELECT observed_at FROM observations
			WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL
			ORDER BY temp ASC, observed_at ASC LIMIT 1
		`, stationID, startUTC, endUTC).Scan(&result.MinTempTime); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}

	if result.MaxTemp.Valid {
		if err := s.db.QueryRow(`
			SELECT observed_at FROM observations
			WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND temp IS NOT NULL
			ORDER BY temp DESC, observed_at ASC LIMIT 1
		`, stationID, startUTC, endUTC).Scan(&result.MaxTempTime); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}

	if result.MaxUV.Valid && result.MaxUV.Float64 > 0 {
		if err := s.db.QueryRow(`
			SELECT observed_at FROM observations
			WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND uv IS NOT NULL
			ORDER BY uv DESC, observed_at ASC LIMIT 1
		`, stationID, startUTC, endUTC).Scan(&result.MaxUVTime); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}

	return result, nil
}

// GetMaxTemp returns a station's highest temperature observed in [start, end).
func (s *Store) GetMaxTemp(stationID string, start, end time.Time) (sql.NullFloat64, error) {
	var max sql.NullFloat64
	err := s.db.QueryRow(`
		SELECT MAX(temp) FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ?
	`, stationID, start.UTC(), end.UTC()).Scan(&max)
	return max, err
}

func (s *Store) GetTempChangeRate(stationID string) (sql.NullFloat64, error) {
	var result sql.NullFloat64
	oneHourAgo := time.Now().UTC().Add(-1 * time.Hour)

	var oldestTemp, newestTemp sql.NullFloat64
	var oldestTime, newestTime time.Time

	err := s.db.QueryRow(`
		SELECT temp, observed_at FROM observations
		WHERE station_id = ? AND observed_at >= ? AND temp IS NOT NULL
		ORDER BY observed_at ASC LIMIT 1
	`, stationID, oneHourAgo).Scan(&oldestTemp, &oldestTime)
	if err != nil || !oldestTemp.Valid {
		return result, nil
	}

	err = s.db.QueryRow(`
		SELECT temp, observed_at FROM observations
		WHERE station_id = ? AND temp IS NOT NULL
		ORDER BY observed_at DESC LIMIT 1
	`, stationID).Scan(&newestTemp, &newestTime)
	if err != nil || !newestTemp.Valid {
		return result, nil
	}

	hoursDiff := newestTime.Sub(oldestTime).Hours()
	if hoursDiff < 0.25 {
		return result, nil
	}

	rate := (newestTemp.Float64 - oldestTemp.Float64) / hoursDiff
	if rate > -0.2 && rate < 0.2 {
		return result, nil
	}
	result = sql.NullFloat64{Float64: rate, Valid: true}
	return result, nil
}

func (s *Store) GetRecentDailySummaries(stationID string, days int) ([]models.DailySummary, error) {
	rows, err := s.db.Query(`
		SELECT date, station_id, temp_max, temp_max_time, temp_min, temp_min_time, temp_avg, 
		       humidity_avg, pressure_avg, precip_total, wind_max_gust, inversion_detected, inversion_strength,
		       regime_heatwave, regime_inversion, regime_clear_calm
		FROM daily_summaries
		WHERE station_id = ?
		ORDER BY date DESC
		LIMIT ?
	`, stationID, days)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanDailySummaries(rows)
}

// GetPreviousDailySummaries returns up to N daily summaries strictly before beforeDate.
// Used during daily summary computation and backfill so regime classification never reads
// the current or future dates.
func (s *Store) GetPreviousDailySummaries(stationID string, beforeDate time.Time, days int) ([]models.DailySummary, error) {
	dateStr := beforeDate.Format("2006-01-02")
	rows, err := s.db.Query(`
		SELECT date, station_id, temp_max, temp_max_time, temp_min, temp_min_time, temp_avg, 
		       humidity_avg, pressure_avg, precip_total, wind_max_gust, inversion_detected, inversion_strength,
		       regime_heatwave, regime_inversion, regime_clear_calm
		FROM daily_summaries
		WHERE station_id = ? AND SUBSTR(date, 1, 10) < ?
		ORDER BY date DESC
		LIMIT ?
	`, stationID, dateStr, days)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanDailySummaries(rows)
}

func scanDailySummaries(rows *sql.Rows) ([]models.DailySummary, error) {
	var summaries []models.DailySummary
	for rows.Next() {
		var ds models.DailySummary
		if err := rows.Scan(&ds.Date, &ds.StationID, &ds.TempMax, &ds.TempMaxTime, &ds.TempMin, &ds.TempMinTime,
			&ds.TempAvg, &ds.HumidityAvg, &ds.PressureAvg, &ds.PrecipTotal, &ds.WindMaxGust,
			&ds.InversionDetected, &ds.InversionStrength,
			&ds.RegimeHeatwave, &ds.RegimeInversion, &ds.RegimeClearCalm); err != nil {
			return nil, err
		}
		summaries = append(summaries, ds)
	}
	return summaries, rows.Err()
}

func (s *Store) GetMorningObservations(stationID string, date time.Time) ([]models.Observation, error) {
	localDate := date.In(s.loc)
	morningStart := time.Date(localDate.Year(), localDate.Month(), localDate.Day(), 9, 0, 0, 0, s.loc)
	morningEnd := time.Date(localDate.Year(), localDate.Month(), localDate.Day(), 11, 0, 0, 0, s.loc)

	return s.GetObservations(stationID, morningStart.UTC(), morningEnd.UTC())
}

// GetTodayRegime returns the regime for today (or most recent day with regime data).
func (s *Store) GetTodayRegime(stationID string, today time.Time) (string, error) {
	dateStr := today.Format("2006-01-02")
	row := s.db.QueryRow(`
		SELECT regime_heatwave, regime_inversion, regime_clear_calm
		FROM daily_summaries
		WHERE station_id = ? AND SUBSTR(date, 1, 10) = ?
	`, stationID, dateStr)

	var heatwave, inversion, clearCalm sql.NullBool
	err := row.Scan(&heatwave, &inversion, &clearCalm)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}

	// Priority: heatwave > inversion > clear_calm
	if heatwave.Valid && heatwave.Bool {
		return "heatwave", nil
	}
	if inversion.Valid && inversion.Bool {
		return "inversion", nil
	}
	if clearCalm.Valid && clearCalm.Bool {
		return "clear_calm", nil
	}
	return "", nil
}

// SunSlot is the quarter hour of the UTC day that t falls in.
func SunSlot(t time.Time) int {
	t = t.UTC()
	return t.Hour()*4 + t.Minute()/15
}

// BrightestSun returns the strongest solar radiation (W/m²) a station recorded
// in each SunSlot over [start, end). A few weeks of it stands for a clear sky
// at that station, with its ridges, nearby trees and sensor error included.
func (s *Store) BrightestSun(stationID string, start, end time.Time) ([96]float64, error) {
	var brightest [96]float64
	rows, err := s.db.Query(`
		SELECT CAST(strftime('%s', substr(observed_at, 1, 19)) AS INTEGER) % 86400 / 900 AS slot, MAX(solar_radiation)
		FROM observations
		WHERE station_id = ? AND observed_at >= ? AND observed_at < ? AND solar_radiation IS NOT NULL
		  AND obs_type = 'instant' -- backfilled rows hold the peak of a whole hour
		GROUP BY slot
	`, stationID, start.UTC(), end.UTC())
	if err != nil {
		return brightest, err
	}
	defer rows.Close()
	for rows.Next() {
		var slot int
		var sun float64
		if err := rows.Scan(&slot, &sun); err != nil {
			return brightest, err
		}
		brightest[slot] = sun
	}
	return brightest, rows.Err()
}

// RainHistory contains rainfall totals for different time periods.
type RainHistory struct {
	Week  float64
	Month float64
	Year  float64
}

// GetRainHistory returns total rainfall for the past 7 days, 30 days, and 365 days
// from daily_summaries.
func (s *Store) GetRainHistory(stationID string) (*RainHistory, error) {
	now := time.Now().In(s.loc)
	weekCutoff := now.AddDate(0, 0, -7).Format("2006-01-02")
	monthCutoff := now.AddDate(0, 0, -30).Format("2006-01-02")
	yearCutoff := now.AddDate(0, 0, -365).Format("2006-01-02")
	result := &RainHistory{}
	err := s.db.QueryRow(`
		SELECT
			COALESCE(SUM(CASE WHEN SUBSTR(date, 1, 10) >= ? THEN precip_total ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN SUBSTR(date, 1, 10) >= ? THEN precip_total ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN SUBSTR(date, 1, 10) >= ? THEN precip_total ELSE 0 END), 0)
		FROM daily_summaries
		WHERE station_id = ? AND SUBSTR(date, 1, 10) >= ?
	`, weekCutoff, monthCutoff, yearCutoff, stationID, yearCutoff).Scan(&result.Week, &result.Month, &result.Year)
	if err != nil {
		return nil, err
	}
	return result, nil
}

// RainSince returns the rain a station's cumulative gauge recorded between
// since and until, using the last reading in the 15 minutes before since as the
// baseline, and lastRainAt, the last rise between readings at most 15 minutes
// apart. A longer gap can measure a total but cannot date the tip. A reset
// (midnight) contributes the new value. ok is false without both a baseline
// and a reading in the last 15 minutes, such as when the station was offline; mm then
// holds only the increases between readings inside the window.
func (s *Store) RainSince(stationID string, since, until time.Time) (mm, undatedMM float64, lastRainAt time.Time, ok bool, err error) {
	var prev float64
	var n int
	var hasBaseline bool
	var lastAt time.Time
	err = s.db.QueryRow(`
		SELECT observed_at, precip_total FROM observations
		WHERE station_id = ? AND observed_at <= ? AND observed_at >= ? AND precip_total IS NOT NULL
		ORDER BY observed_at DESC LIMIT 1
	`, stationID, since.UTC(), since.Add(-15*time.Minute).UTC()).Scan(&lastAt, &prev)
	switch {
	case err == nil:
		n = 1
		hasBaseline = true
	case !errors.Is(err, sql.ErrNoRows):
		return 0, 0, time.Time{}, false, fmt.Errorf("query rain baseline: %w", err)
	}

	rows, err := s.db.Query(`
		SELECT observed_at, precip_total FROM observations
		WHERE station_id = ? AND observed_at > ? AND observed_at <= ? AND precip_total IS NOT NULL
		ORDER BY observed_at
	`, stationID, since.UTC(), until.UTC())
	if err != nil {
		return 0, 0, time.Time{}, false, fmt.Errorf("query recent rain: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var at time.Time
		var total float64
		if err := rows.Scan(&at, &total); err != nil {
			return 0, 0, time.Time{}, false, err
		}
		if n > 0 {
			rose := total - prev
			if total < prev {
				rose = total
			}
			if rose > 0 {
				mm += rose
				if at.Sub(lastAt) <= 15*time.Minute {
					lastRainAt = at
				} else {
					undatedMM += rose
					lastRainAt = time.Time{}
				}
			}
		}
		prev = total
		lastAt = at
		n++
	}
	if err := rows.Err(); err != nil {
		return 0, 0, time.Time{}, false, err
	}
	fresh := !lastAt.IsZero() && until.Sub(lastAt) <= 15*time.Minute
	return mm, undatedMM, lastRainAt, hasBaseline && n >= 2 && fresh, nil
}
