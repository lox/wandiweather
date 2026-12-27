package store

import (
	"database/sql"
	"fmt"
	"log"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

type migration struct {
	Version     int
	Description string
	SQL         string
	Apply       func(*sql.Tx) error
}

var migrations = []migration{
	{
		Version:     1,
		Description: "Initial schema",
		SQL: `
CREATE TABLE IF NOT EXISTS stations (
    station_id TEXT PRIMARY KEY,
    name TEXT,
    latitude REAL,
    longitude REAL,
    elevation REAL,
    elevation_tier TEXT,
    is_primary BOOLEAN DEFAULT FALSE,
    active BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id TEXT NOT NULL,
    observed_at DATETIME NOT NULL,
    temp REAL,
    humidity INTEGER,
    dewpoint REAL,
    pressure REAL,
    wind_speed REAL,
    wind_gust REAL,
    wind_dir INTEGER,
    precip_rate REAL,
    precip_total REAL,
    solar_radiation REAL,
    uv REAL,
    heat_index REAL,
    wind_chill REAL,
    qc_status INTEGER,
    raw_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(station_id, observed_at)
);

CREATE TABLE IF NOT EXISTS forecasts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fetched_at DATETIME NOT NULL,
    valid_date DATE NOT NULL,
    day_of_forecast INTEGER,
    temp_max REAL,
    temp_min REAL,
    humidity INTEGER,
    precip_chance INTEGER,
    precip_amount REAL,
    wind_speed REAL,
    wind_dir TEXT,
    narrative TEXT,
    raw_json TEXT,
    UNIQUE(fetched_at, valid_date)
);

CREATE TABLE IF NOT EXISTS daily_summaries (
    date DATE NOT NULL,
    station_id TEXT NOT NULL,
    temp_max REAL,
    temp_max_time DATETIME,
    temp_min REAL,
    temp_min_time DATETIME,
    temp_avg REAL,
    humidity_avg INTEGER,
    pressure_avg REAL,
    precip_total REAL,
    wind_max_gust REAL,
    inversion_detected BOOLEAN,
    inversion_strength REAL,
    PRIMARY KEY (date, station_id)
);

CREATE TABLE IF NOT EXISTS forecast_verification (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    forecast_id INTEGER REFERENCES forecasts(id),
    valid_date DATE,
    forecast_temp_max REAL,
    forecast_temp_min REAL,
    actual_temp_max REAL,
    actual_temp_min REAL,
    bias_temp_max REAL,
    bias_temp_min REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_obs_station_time ON observations(station_id, observed_at);
CREATE INDEX IF NOT EXISTS idx_obs_time ON observations(observed_at);
CREATE INDEX IF NOT EXISTS idx_forecasts_valid ON forecasts(valid_date);
`,
	},
	{
		Version:     2,
		Description: "Add source field to forecasts for BOM vs WU distinction",
		SQL: `
CREATE TABLE forecasts_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL DEFAULT 'wu',
    fetched_at DATETIME NOT NULL,
    valid_date DATE NOT NULL,
    day_of_forecast INTEGER,
    temp_max REAL,
    temp_min REAL,
    humidity INTEGER,
    precip_chance INTEGER,
    precip_amount REAL,
    wind_speed REAL,
    wind_dir TEXT,
    narrative TEXT,
    raw_json TEXT,
    UNIQUE(source, fetched_at, valid_date)
);

INSERT INTO forecasts_new (id, source, fetched_at, valid_date, day_of_forecast, temp_max, temp_min, humidity, precip_chance, precip_amount, wind_speed, wind_dir, narrative, raw_json)
SELECT id, 'wu', fetched_at, valid_date, day_of_forecast, temp_max, temp_min, humidity, precip_chance, precip_amount, wind_speed, wind_dir, narrative, raw_json
FROM forecasts;

DROP TABLE forecasts;

ALTER TABLE forecasts_new RENAME TO forecasts;

CREATE INDEX IF NOT EXISTS idx_forecasts_valid ON forecasts(valid_date);
`,
	},
	{
		Version:     3,
		Description: "Add precip_range column for BOM precipitation ranges",
		SQL: `
ALTER TABLE forecasts ADD COLUMN precip_range TEXT;
`,
	},
	{
		Version:     4,
		Description: "Reduce active stations to core set",
		SQL: `
UPDATE stations SET active = 0 
WHERE station_id NOT IN ('IWANDI23', 'IWANDI25', 'IBRIGH180', 'IVICTORI162');
`,
	},
	{
		Version:     5,
		Description: "Fix station elevations from Open-Elevation API",
		SQL: `
UPDATE stations SET elevation = 386, elevation_tier = 'local' WHERE station_id = 'IWANDI23';
UPDATE stations SET elevation = 386, elevation_tier = 'local' WHERE station_id = 'IWANDI25';
UPDATE stations SET elevation = 313, elevation_tier = 'local' WHERE station_id = 'IBRIGH180';
UPDATE stations SET elevation = 392, elevation_tier = 'local' WHERE station_id = 'IVICTORI162';
`,
	},
	{
		Version:     6,
		Description: "Add wind and precip to forecast verification",
		SQL: `
ALTER TABLE forecast_verification ADD COLUMN forecast_wind_speed REAL;
ALTER TABLE forecast_verification ADD COLUMN actual_wind_gust REAL;
ALTER TABLE forecast_verification ADD COLUMN bias_wind REAL;
ALTER TABLE forecast_verification ADD COLUMN forecast_precip REAL;
ALTER TABLE forecast_verification ADD COLUMN actual_precip REAL;
ALTER TABLE forecast_verification ADD COLUMN bias_precip REAL;
`,
	},
	{
		Version:     7,
		Description: "Add forecast correction stats table",
		SQL: `
CREATE TABLE IF NOT EXISTS forecast_correction_stats (
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    day_of_forecast INTEGER NOT NULL,
    regime TEXT NOT NULL DEFAULT 'all',
    window_days INTEGER NOT NULL,
    sample_size INTEGER NOT NULL,
    mean_bias REAL NOT NULL,
    mae REAL NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (source, target, day_of_forecast, regime)
);
`,
	},
	{
		Version:     8,
		Description: "Add regime columns to daily_summaries",
		SQL: `
ALTER TABLE daily_summaries ADD COLUMN regime_heatwave BOOLEAN;
ALTER TABLE daily_summaries ADD COLUMN regime_inversion BOOLEAN;
ALTER TABLE daily_summaries ADD COLUMN regime_clear_calm BOOLEAN;
`,
	},
	{
		Version:     9,
		Description: "Add nowcast_log table for morning nowcast tracking",
		SQL: `
CREATE TABLE IF NOT EXISTS nowcast_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date DATE NOT NULL,
    station_id TEXT NOT NULL,
    observed_morning REAL,
    forecast_morning REAL,
    delta REAL,
    adjustment REAL,
    forecast_max_raw REAL,
    forecast_max_corrected REAL,
    actual_max REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(date, station_id)
);
`,
	},
	{
		Version:     10,
		Description: "Add correction_performance table for monitoring",
		SQL: `
CREATE TABLE IF NOT EXISTS correction_performance (
    date DATE PRIMARY KEY,
    mae_raw REAL,
    mae_level0 REAL,
    mae_level1 REAL,
    mae_nowcast REAL,
    mae_level2 REAL
);
`,
	},
	{
		Version:     11,
		Description: "Add extended daily summary features for regime classification",
		SQL: `
-- Wind timing features
ALTER TABLE daily_summaries ADD COLUMN wind_mean_night REAL;
ALTER TABLE daily_summaries ADD COLUMN wind_mean_evening REAL;
ALTER TABLE daily_summaries ADD COLUMN wind_mean_afternoon REAL;
ALTER TABLE daily_summaries ADD COLUMN calm_fraction_night REAL;

-- Solar features
ALTER TABLE daily_summaries ADD COLUMN solar_integral REAL;
ALTER TABLE daily_summaries ADD COLUMN solar_max REAL;
ALTER TABLE daily_summaries ADD COLUMN solar_midday_avg REAL;

-- Moisture features
ALTER TABLE daily_summaries ADD COLUMN dewpoint_min REAL;
ALTER TABLE daily_summaries ADD COLUMN dewpoint_avg REAL;
ALTER TABLE daily_summaries ADD COLUMN dewpoint_depression_afternoon REAL;

-- Pressure trend
ALTER TABLE daily_summaries ADD COLUMN pressure_change_24h REAL;

-- Thermal behavior
ALTER TABLE daily_summaries ADD COLUMN temp_rise_9to12 REAL;
ALTER TABLE daily_summaries ADD COLUMN diurnal_range REAL;

-- Network gradient (midday)
ALTER TABLE daily_summaries ADD COLUMN midday_gradient REAL;
`,
	},
	{
		Version:     12,
		Description: "Add emergency_alerts table for VicEmergency data",
		SQL: `
CREATE TABLE IF NOT EXISTS emergency_alerts (
    id TEXT PRIMARY KEY,
    category TEXT,
    subcategory TEXT,
    name TEXT,
    status TEXT,
    location TEXT,
    distance_km REAL,
    severity INTEGER,
    lat REAL,
    lon REAL,
    headline TEXT,
    body TEXT,
    url TEXT,
    first_seen_at DATETIME NOT NULL,
    last_seen_at DATETIME NOT NULL,
    created_at DATETIME,
    updated_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_alerts_last_seen ON emergency_alerts(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_alerts_severity ON emergency_alerts(severity);
`,
	},
	{
		Version:     13,
		Description: "Add fire_danger_ratings table for CFA fire danger data",
		SQL: `
CREATE TABLE IF NOT EXISTS fire_danger_ratings (
    date DATE NOT NULL,
    district TEXT NOT NULL,
    rating TEXT NOT NULL,
    total_fire_ban BOOLEAN NOT NULL DEFAULT FALSE,
    fetched_at DATETIME NOT NULL,
    PRIMARY KEY (date, district)
);

CREATE INDEX IF NOT EXISTS idx_fdr_date ON fire_danger_ratings(date);
`,
	},
	{
		Version:     14,
		Description: "Add displayed_forecasts table for tracking corrected forecast accuracy",
		SQL: `
CREATE TABLE IF NOT EXISTS displayed_forecasts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    displayed_at TEXT NOT NULL,
    valid_date TEXT NOT NULL,
    day_of_forecast INTEGER NOT NULL,
    wu_forecast_id INTEGER,
    bom_forecast_id INTEGER,
    raw_temp_max REAL,
    raw_temp_min REAL,
    corrected_temp_max REAL,
    corrected_temp_min REAL,
    bias_applied_max REAL,
    bias_applied_min REAL,
    bias_day_used_max INTEGER,
    bias_day_used_min INTEGER,
    bias_samples_max INTEGER,
    bias_samples_min INTEGER,
    bias_fallback_max BOOLEAN,
    bias_fallback_min BOOLEAN,
    source_max TEXT,
    source_min TEXT,
    FOREIGN KEY (wu_forecast_id) REFERENCES forecasts(id),
    FOREIGN KEY (bom_forecast_id) REFERENCES forecasts(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_displayed_forecasts_unique
ON displayed_forecasts(valid_date, day_of_forecast, wu_forecast_id, bom_forecast_id);
`,
	},
	{
		Version:     15,
		Description: "Fix BOM forecast dates (were off by 1 day due to UTC/local timezone bug)",
		SQL: `
-- BOM forecasts with day_of_forecast >= 1 had incorrect valid_date
-- (used UTC date from start time instead of local Melbourne date)
-- Delete affected records and let them be re-fetched with correct dates
DELETE FROM forecasts WHERE source = 'bom' AND day_of_forecast >= 1;

-- Clear verification data computed from incorrect dates
DELETE FROM forecast_verification;

-- Clear bias stats computed from incorrect verification
DELETE FROM forecast_correction_stats;
`,
	},
	{
		Version:     16,
		Description: "Add ingest_runs table for audit trail",
		SQL: `
CREATE TABLE IF NOT EXISTS ingest_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at DATETIME NOT NULL,
    finished_at DATETIME,
    source TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    station_id TEXT,
    location_id TEXT,
    http_status INTEGER,
    response_size_bytes INTEGER,
    records_parsed INTEGER,
    records_stored INTEGER,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_ingest_runs_source_date ON ingest_runs(source, started_at);
CREATE INDEX IF NOT EXISTS idx_ingest_runs_success ON ingest_runs(success, started_at);
`,
	},
	{
		Version:     17,
		Description: "Add raw_payloads table for storing API responses",
		SQL: `
CREATE TABLE IF NOT EXISTS raw_payloads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ingest_run_id INTEGER REFERENCES ingest_runs(id),
    fetched_at DATETIME NOT NULL,
    source TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    station_id TEXT,
    location_id TEXT,
    payload_compressed BLOB NOT NULL,
    payload_hash TEXT NOT NULL,
    schema_version INTEGER DEFAULT 1,
    UNIQUE(payload_hash)
);

CREATE INDEX IF NOT EXISTS idx_raw_payloads_source_date ON raw_payloads(source, fetched_at);
CREATE INDEX IF NOT EXISTS idx_raw_payloads_ingest_run ON raw_payloads(ingest_run_id);
`,
	},
	{
		Version:     18,
		Description: "Add observation type for ML training (instant vs aggregate)",
		SQL: `
-- Add obs_type column: 'instant', 'hourly_aggregate', 'daily_aggregate'
ALTER TABLE observations ADD COLUMN obs_type TEXT DEFAULT 'instant';

-- Add aggregation period in minutes (NULL for instant, 60 for hourly, 1440 for daily)
ALTER TABLE observations ADD COLUMN aggregation_period_minutes INTEGER;

-- Backfill: observations from history endpoints are hourly aggregates
-- These come from fetchHistory which uses /all/1day or /hourly/7day endpoints
-- We can identify them by checking if they have hourly-aligned timestamps
-- For now, mark all existing as 'unknown' and let new ingests set properly
UPDATE observations SET obs_type = 'unknown' WHERE obs_type = 'instant';

CREATE INDEX IF NOT EXISTS idx_observations_type ON observations(obs_type);
`,
	},
	{
		Version:     19,
		Description: "Add parse_errors column to ingest_runs for tracking partial failures",
		SQL: `
ALTER TABLE ingest_runs ADD COLUMN parse_errors INTEGER DEFAULT 0;
`,
	},
	{
		Version:     20,
		Description: "Add location_id to forecasts for multi-location ML training (Phase 5)",
		SQL: `
-- Add location_id column to forecasts
ALTER TABLE forecasts ADD COLUMN location_id TEXT;

-- For WU forecasts: use geocode format "-36.794,146.977" (Wandiligong)
UPDATE forecasts SET location_id = '-36.794,146.977' WHERE source = 'wu' AND location_id IS NULL;

-- For BOM forecasts: use AAC code "VIC_PT075" (Wangaratta area)
UPDATE forecasts SET location_id = 'VIC_PT075' WHERE source = 'bom' AND location_id IS NULL;

-- Index for location queries
CREATE INDEX IF NOT EXISTS idx_forecasts_location ON forecasts(location_id, valid_date);
`,
	},
	{
		Version:     21,
		Description: "Add quality_flags to observations for ML data filtering (Phase 6)",
		SQL: `
-- Add quality_flags column: JSON array of flag strings
ALTER TABLE observations ADD COLUMN quality_flags TEXT;

-- Index for filtering by quality
CREATE INDEX IF NOT EXISTS idx_observations_quality ON observations(quality_flags);
`,
	},
	{
		Version:     22,
		Description: "Infer observation types from timestamp patterns (data quality fix)",
		SQL: `
-- No-op: original approach didn't account for timestamp format
-- Will be fixed in migration 23
`,
	},
	{
		Version:     23,
		Description: "Fix observation types using timestamp substring matching",
		SQL: `
-- Observations stored as "2025-12-19 14:00:00 +0000 UTC" format
-- Hourly observations from history endpoints have :00:00 at positions 12-19
-- Using SUBSTR to extract the time portion before the timezone

-- First, identify hourly-aligned timestamps (HH:00:00 pattern)
-- The fetchHistory endpoint returns observations at hourly boundaries
UPDATE observations 
SET obs_type = 'hourly_aggregate', 
    aggregation_period_minutes = 60
WHERE obs_type = 'unknown' 
  AND SUBSTR(observed_at, 15, 5) = '00:00';

-- Remaining unknown observations are likely instant readings
UPDATE observations 
SET obs_type = 'instant'
WHERE obs_type = 'unknown';
`,
	},
	{
		Version:     24,
		Description: "Store richer BOM forecast fields for daily API shadow ingest",
		SQL: `
ALTER TABLE forecasts ADD COLUMN precip_min REAL;
ALTER TABLE forecasts ADD COLUMN precip_max REAL;
ALTER TABLE forecasts ADD COLUMN precip_units TEXT;
ALTER TABLE forecasts ADD COLUMN narrative_short TEXT;
ALTER TABLE forecasts ADD COLUMN narrative_extended TEXT;
`,
	},
	{
		Version:     25,
		Description: "Ensure BOM daily API forecast columns exist after version conflict",
		Apply:       ensureBOMDailyAPIForecastColumns,
	},
	{
		Version:     26,
		Description: "Add Ecowitt air quality readings table",
		SQL: `
CREATE TABLE IF NOT EXISTS air_quality_readings (
    observed_at DATETIME PRIMARY KEY,
    pm25 REAL NOT NULL,
    real_time_aqi INTEGER,
    aqi_24h REAL,
    pm25_avg_24h REAL,
    source_field_key TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`,
	},
	{
		Version:     27,
		Description: "Add daypart precipitation timing to forecasts",
		SQL: `
ALTER TABLE forecasts ADD COLUMN precip_chance_day INTEGER;
ALTER TABLE forecasts ADD COLUMN precip_chance_night INTEGER;
ALTER TABLE forecasts ADD COLUMN precip_amount_day REAL;
ALTER TABLE forecasts ADD COLUMN precip_amount_night REAL;
`,
	},
	{
		Version:     28,
		Description: "Add normalized forecast component regime",
		Apply:       createForecastDataRegime,
	},
	{
		Version:     29,
		Description: "Add APNs push devices and Live Activity state tables",
		SQL: `
CREATE TABLE IF NOT EXISTS push_devices (
	device_id TEXT PRIMARY KEY,
	push_to_start_token TEXT NOT NULL DEFAULT '',
	sandbox INTEGER NOT NULL DEFAULT 0,
	rain_enabled INTEGER NOT NULL DEFAULT 1,
	rain_threshold_mmh REAL NOT NULL DEFAULT 1.0,
	smoke_enabled INTEGER NOT NULL DEFAULT 1,
	smoke_threshold_pm25 REAL NOT NULL DEFAULT 25.0,
	emergency_enabled INTEGER NOT NULL DEFAULT 1,
	emergency_radius_km REAL NOT NULL DEFAULT 25.0,
	frost_enabled INTEGER NOT NULL DEFAULT 0,
	frost_threshold_c REAL NOT NULL DEFAULT 2.0,
	frost_mode TEXT NOT NULL DEFAULT 'frost',
	updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS live_activities (
	device_id TEXT NOT NULL,
	event_kind TEXT NOT NULL,
	activity_token TEXT NOT NULL DEFAULT '',
	origin TEXT NOT NULL DEFAULT 'auto',
	state TEXT NOT NULL,
	started_at DATETIME NOT NULL,
	last_pushed_at DATETIME,
	condition_clear_since DATETIME,
	ended_at DATETIME,
	PRIMARY KEY (device_id, event_kind),
	FOREIGN KEY (device_id) REFERENCES push_devices(device_id) ON DELETE CASCADE
);
`,
	},
	{
		Version:     30,
		Description: "Track target primary station_id on displayed_forecasts",
		SQL: `
ALTER TABLE displayed_forecasts ADD COLUMN station_id TEXT;
UPDATE displayed_forecasts SET station_id = 'IWANDI23' WHERE station_id IS NULL;
`,
	},
	{
		Version:     31,
		Description: "Add BOM daily UV forecast columns to forecasts",
		Apply:       ensureBOMDailyUVColumns,
	},
	{
		Version:     32,
		Description: "Record APNs send failures on push_devices",
		SQL: `
ALTER TABLE push_devices ADD COLUMN apns_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE push_devices ADD COLUMN last_apns_error TEXT NOT NULL DEFAULT '';
ALTER TABLE push_devices ADD COLUMN last_apns_error_at DATETIME;
`,
	},
	{
		Version:     33,
		Description: "Bound the wait for a rotated Live Activity token",
		SQL:         `ALTER TABLE live_activities ADD COLUMN token_rejected_at DATETIME;`,
	},
	{
		Version:     34,
		Description: "Track displayed hourly temperatures against station readings",
		SQL: `
CREATE TABLE displayed_hourly_temperatures (
    station_id TEXT NOT NULL,
    issue_hour DATETIME NOT NULL,
    issued_at DATETIME NOT NULL,
    target DATETIME NOT NULL,
    ecmwf REAL NOT NULL,
    displayed REAL NOT NULL,
    blended BOOLEAN NOT NULL,
    observed REAL,
    PRIMARY KEY (station_id, target, issue_hour)
);`,
	},
	{
		Version:     35,
		Description: "Keep the hourly blend before the correction limit",
		SQL:         `ALTER TABLE displayed_hourly_temperatures ADD COLUMN uncapped REAL;`,
	},
	{
		Version:     36,
		Description: "Keep each served run for the next three-hour rain window",
		SQL: `CREATE TABLE displayed_rain (
    station_id TEXT NOT NULL,
    window_start DATETIME NOT NULL,
    fetched_at DATETIME NOT NULL,
    issued_at DATETIME NOT NULL,
    chance INTEGER NOT NULL,
    amount REAL NOT NULL,
    PRIMARY KEY (station_id, window_start, fetched_at)
);`,
	},
	{
		Version:     37,
		Description: "Align WU rain periods and queue historical rain checks",
		Apply:       alignWURainPeriods,
	},
	{
		Version:     38,
		Description: "Record which feed supplied the primary rain counter",
		SQL: `ALTER TABLE observations ADD COLUMN rain_source TEXT;
CREATE INDEX idx_ha_console ON raw_payloads(station_id, fetched_at)
WHERE source='ecowitt' AND endpoint='ha/observations';`,
	},
	{
		Version:     39,
		Description: "Pair served daily highs with a prospective morning hold",
		SQL: `CREATE TABLE high_shadow (
    station_id TEXT NOT NULL, local_date TEXT NOT NULL, version TEXT NOT NULL,
    morning_at DATETIME NOT NULL, morning REAL NOT NULL, morning_source TEXT NOT NULL, morning_raw REAL NOT NULL,
    afternoon_at DATETIME, afternoon REAL, afternoon_source TEXT, afternoon_raw REAL,
    daytime_floor REAL, observed REAL,
    held REAL GENERATED ALWAYS AS (CASE WHEN afternoon_at IS NOT NULL
        THEN max(morning, coalesce(round(daytime_floor), morning)) END) STORED,
    live_error REAL GENERATED ALWAYS AS (abs(afternoon - observed)),
    held_error REAL GENERATED ALWAYS AS (abs(held - observed)),
    PRIMARY KEY (station_id, local_date, version)
);`,
	},
}

func alignWURainPeriods(tx *sql.Tx) error {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		return err
	}
	// Rebuild from civil dates rather than adding an hour to legacy rows:
	// daily fallbacks started at midnight and migration 28 may already use 7 am.
	rows, err := tx.Query(`SELECT id, valid_date, period FROM forecast_periods WHERE source='wu' AND period IN ('day','night','daily')`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var periods []models.ForecastPeriod
	for rows.Next() {
		var p models.ForecastPeriod
		if err := rows.Scan(&p.ID, &p.ValidDate, &p.Period); err != nil {
			return err
		}
		periods = append(periods, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, p := range periods {
		start, evening, end := wuRainBounds(p.ValidDate, loc)
		switch p.Period {
		case "day":
			end = evening
		case "night":
			start = evening
		}
		if _, err := tx.Exec(`UPDATE forecast_periods SET period_start=?, period_end=? WHERE id=?`, start, end, p.ID); err != nil {
			return err
		}
	}
	_, err = tx.Exec(`ALTER TABLE forecast_verification ADD COLUMN rain_checked_at DATETIME;
		UPDATE forecast_verification SET actual_precip=NULL, bias_precip=NULL
		WHERE forecast_id IN (SELECT id FROM forecasts WHERE source='wu');
		DELETE FROM forecast_component_verification WHERE verification_kind='rain_occurrence' AND verifier_version='rain-occurrence-v1'
		AND forecast_component_id IN (SELECT c.id FROM forecast_components c JOIN forecast_periods p ON p.id=c.forecast_period_id
		WHERE p.source='wu' AND p.period IN ('day','night'));
		UPDATE observed_periods SET is_complete=FALSE WHERE period IN ('day','night');
		CREATE INDEX idx_observed_periods_station_start ON observed_periods(station_id,period_start,period);`)
	return err
}

func createForecastDataRegime(tx *sql.Tx) error {
	for _, column := range []string{"wu_forecast_id", "bom_forecast_id"} {
		if _, err := tx.Exec(fmt.Sprintf(`
			UPDATE displayed_forecasts
			SET %[1]s = NULL
			WHERE %[1]s IS NOT NULL
			  AND NOT EXISTS (
				SELECT 1 FROM forecasts WHERE forecasts.id = displayed_forecasts.%[1]s
			)
		`, column)); err != nil {
			return fmt.Errorf("repair displayed_forecasts.%s references: %w", column, err)
		}
	}

	if _, err := tx.Exec(`
CREATE TABLE forecast_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    forecast_id INTEGER REFERENCES forecasts(id),
    source TEXT NOT NULL CHECK (LENGTH(TRIM(source)) > 0),
    fetched_at DATETIME NOT NULL,
    valid_date DATE NOT NULL,
    day_of_forecast INTEGER NOT NULL CHECK (day_of_forecast >= 0),
    period TEXT NOT NULL CHECK (period IN ('daily', 'day', 'night', 'hourly')),
    period_start DATETIME NOT NULL,
    period_end DATETIME NOT NULL CHECK (period_end > period_start),
    is_night BOOLEAN NOT NULL DEFAULT FALSE,
    location_id TEXT,
    raw_period_key TEXT NOT NULL CHECK (LENGTH(TRIM(raw_period_key)) > 0)
);

CREATE UNIQUE INDEX idx_forecast_periods_unique
ON forecast_periods(source, fetched_at, period_start, period, COALESCE(location_id, ''));

CREATE INDEX idx_forecast_periods_lookup
ON forecast_periods(source, period, fetched_at, period_start);

CREATE INDEX idx_forecast_periods_forecast_id
ON forecast_periods(forecast_id);

CREATE TABLE forecast_components (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    forecast_period_id INTEGER NOT NULL REFERENCES forecast_periods(id) ON DELETE CASCADE,
    metric TEXT NOT NULL CHECK (LENGTH(TRIM(metric)) > 0),
    value REAL,
    value_min REAL,
    value_max REAL,
    value_text TEXT,
    unit TEXT,
    CHECK (
        (value_text IS NOT NULL AND LENGTH(TRIM(value_text)) > 0
            AND value IS NULL AND value_min IS NULL AND value_max IS NULL AND unit IS NULL)
        OR
        (value_text IS NULL AND unit IS NOT NULL AND (
            (value IS NOT NULL AND value_min IS NULL AND value_max IS NULL)
            OR
            (value IS NULL AND (value_min IS NOT NULL OR value_max IS NOT NULL))
        ))
    ),
    CHECK (value_min IS NULL OR value_max IS NULL OR value_max >= value_min),
    CHECK (metric NOT IN ('precip_chance', 'humidity') OR (
        (value IS NULL OR value BETWEEN 0 AND 100)
        AND (value_min IS NULL OR value_min BETWEEN 0 AND 100)
        AND (value_max IS NULL OR value_max BETWEEN 0 AND 100)
    )),
    CHECK (metric NOT IN ('precip_amount', 'wind_speed', 'wind_gust') OR (
        (value IS NULL OR value >= 0)
        AND (value_min IS NULL OR value_min >= 0)
        AND (value_max IS NULL OR value_max >= 0)
    )),
    UNIQUE(forecast_period_id, metric)
);

CREATE INDEX idx_forecast_components_metric
ON forecast_components(metric, forecast_period_id);

CREATE TABLE observed_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id TEXT NOT NULL,
    valid_date DATE NOT NULL,
    period TEXT NOT NULL CHECK (period IN ('daily', 'day', 'night')),
    period_start DATETIME NOT NULL,
    period_end DATETIME NOT NULL CHECK (period_end > period_start),
    precip_total REAL CHECK (precip_total >= 0),
    observation_count INTEGER NOT NULL CHECK (observation_count >= 0),
    coverage_minutes INTEGER NOT NULL CHECK (coverage_minutes >= 0),
    is_complete BOOLEAN NOT NULL DEFAULT FALSE CHECK (is_complete IN (0, 1)),
    computed_at DATETIME NOT NULL,
    UNIQUE(station_id, valid_date, period)
);

CREATE INDEX idx_observed_periods_date
ON observed_periods(valid_date, period);

CREATE TABLE forecast_component_verification (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    forecast_component_id INTEGER NOT NULL REFERENCES forecast_components(id) ON DELETE CASCADE,
    observed_period_id INTEGER NOT NULL REFERENCES observed_periods(id),
    verification_kind TEXT NOT NULL,
    actual_value REAL NOT NULL,
    forecast_threshold REAL NOT NULL CHECK (forecast_threshold >= 0),
    actual_threshold REAL NOT NULL CHECK (actual_threshold >= 0),
    verifier_version TEXT NOT NULL CHECK (LENGTH(TRIM(verifier_version)) > 0),
    hit_class TEXT NOT NULL CHECK (hit_class IN ('hit', 'false_alarm', 'miss', 'correct_dry')),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(forecast_component_id, observed_period_id, verification_kind, verifier_version)
);

CREATE INDEX idx_forecast_component_verification_stats
ON forecast_component_verification(verification_kind, created_at);
`); err != nil {
		return fmt.Errorf("create forecast data regime: %w", err)
	}

	rows, err := tx.Query(`
		SELECT id, source, fetched_at, valid_date, day_of_forecast,
		       precip_chance, precip_amount, precip_range,
		       precip_chance_day, precip_chance_night,
		       precip_amount_day, precip_amount_night,
		       precip_min, precip_max, precip_units, location_id
		FROM forecasts
	`)
	if err != nil {
		return fmt.Errorf("query forecasts for period backfill: %w", err)
	}

	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		return fmt.Errorf("load Melbourne timezone: %w", err)
	}
	for rows.Next() {
		var forecast models.Forecast
		if err := rows.Scan(
			&forecast.ID, &forecast.Source, &forecast.FetchedAt, &forecast.ValidDate,
			&forecast.DayOfForecast, &forecast.PrecipChance, &forecast.PrecipAmount,
			&forecast.PrecipRange, &forecast.PrecipChanceDay,
			&forecast.PrecipChanceNight, &forecast.PrecipAmountDay,
			&forecast.PrecipAmountNight, &forecast.PrecipMin,
			&forecast.PrecipMax, &forecast.PrecipUnits, &forecast.LocationID,
		); err != nil {
			return fmt.Errorf("scan forecast for period backfill: %w", err)
		}
		periods := forecastPeriodsForForecast(forecast, forecast.ID, loc)
		for _, period := range periods {
			if err := insertForecastPeriodTx(tx, period); err != nil {
				return fmt.Errorf("backfill forecast %d period %s: %w", forecast.ID, period.Period, err)
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("close forecast backfill rows: %w", err)
	}

	for _, column := range []string{
		"precip_chance_day",
		"precip_chance_night",
		"precip_amount_day",
		"precip_amount_night",
	} {
		if _, err := tx.Exec("ALTER TABLE forecasts DROP COLUMN " + column); err != nil {
			return fmt.Errorf("drop forecasts.%s: %w", column, err)
		}
	}
	return nil
}

type tableColumn struct {
	name       string
	definition string
}

func ensureForecastColumns(tx *sql.Tx, columns []tableColumn) error {
	rows, err := tx.Query("PRAGMA table_info(forecasts)")
	if err != nil {
		return fmt.Errorf("forecast table info: %w", err)
	}
	defer rows.Close()

	existing := make(map[string]bool)
	for rows.Next() {
		var cid int
		var name string
		var dataType string
		var notNull int
		var defaultValue sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &dataType, &notNull, &defaultValue, &pk); err != nil {
			return fmt.Errorf("scan forecast column: %w", err)
		}
		existing[name] = true
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate forecast columns: %w", err)
	}

	for _, column := range columns {
		if existing[column.name] {
			continue
		}
		if _, err := tx.Exec(fmt.Sprintf("ALTER TABLE forecasts ADD COLUMN %s %s", column.name, column.definition)); err != nil {
			return fmt.Errorf("add forecasts.%s: %w", column.name, err)
		}
	}

	return nil
}

func ensureBOMDailyAPIForecastColumns(tx *sql.Tx) error {
	return ensureForecastColumns(tx, []tableColumn{
		{name: "precip_min", definition: "REAL"},
		{name: "precip_max", definition: "REAL"},
		{name: "precip_units", definition: "TEXT"},
		{name: "narrative_short", definition: "TEXT"},
		{name: "narrative_extended", definition: "TEXT"},
	})
}

func ensureBOMDailyUVColumns(tx *sql.Tx) error {
	return ensureForecastColumns(tx, []tableColumn{
		{name: "uv_max", definition: "REAL"},
		{name: "uv_category", definition: "TEXT"},
		{name: "uv_start_time", definition: "DATETIME"},
		{name: "uv_end_time", definition: "DATETIME"},
	})
}

func (s *Store) Migrate() error {
	if err := s.ensureMigrationsTable(); err != nil {
		return fmt.Errorf("ensure migrations table: %w", err)
	}

	applied, err := s.getAppliedMigrations()
	if err != nil {
		return fmt.Errorf("get applied migrations: %w", err)
	}

	for _, m := range migrations {
		if applied[m.Version] {
			continue
		}

		log.Printf("migrations: applying %d - %s", m.Version, m.Description)

		tx, err := s.db.Begin()
		if err != nil {
			return fmt.Errorf("begin tx for migration %d: %w", m.Version, err)
		}

		if m.Apply != nil {
			if err := m.Apply(tx); err != nil {
				tx.Rollback()
				return fmt.Errorf("execute migration %d: %w", m.Version, err)
			}
		} else if _, err := tx.Exec(m.SQL); err != nil {
			tx.Rollback()
			return fmt.Errorf("execute migration %d: %w", m.Version, err)
		}

		if _, err := tx.Exec(
			"INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)",
			m.Version, m.Description, time.Now().UTC(),
		); err != nil {
			tx.Rollback()
			return fmt.Errorf("record migration %d: %w", m.Version, err)
		}

		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit migration %d: %w", m.Version, err)
		}

		log.Printf("migrations: completed %d", m.Version)
	}

	return nil
}

func (s *Store) ensureMigrationsTable() error {
	_, err := s.db.Exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version INTEGER PRIMARY KEY,
			description TEXT,
			applied_at DATETIME
		)
	`)
	return err
}

func (s *Store) getAppliedMigrations() (map[int]bool, error) {
	rows, err := s.db.Query("SELECT version FROM schema_migrations")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	applied := make(map[int]bool)
	for rows.Next() {
		var version int
		if err := rows.Scan(&version); err != nil {
			return nil, err
		}
		applied[version] = true
	}
	return applied, rows.Err()
}

func (s *Store) MigrationVersion() (int, error) {
	var version sql.NullInt64
	err := s.db.QueryRow("SELECT MAX(version) FROM schema_migrations").Scan(&version)
	if err != nil {
		return 0, err
	}
	if !version.Valid {
		return 0, nil
	}
	return int(version.Int64), nil
}
