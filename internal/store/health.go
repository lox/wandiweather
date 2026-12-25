package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

// LatestForecastFetch returns when the newest forecast from source was
// fetched across both forecast_periods and forecasts, or the zero time when
// there is none. Daily sources (like WU) always write to forecasts and may not
// have forecast_periods rows when precipitation fields are absent; hourly
// sources write only to forecast_periods.
func (s *Store) LatestForecastFetch(source string) (time.Time, error) {
	var latest time.Time
	for _, q := range []string{
		`SELECT fetched_at FROM forecast_periods WHERE source = ? ORDER BY fetched_at DESC LIMIT 1`,
		`SELECT fetched_at FROM forecasts WHERE source = ? ORDER BY fetched_at DESC LIMIT 1`,
	} {
		var fetchedAt time.Time
		err := s.db.QueryRow(q, source).Scan(&fetchedAt)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return time.Time{}, err
		}
		if fetchedAt.After(latest) {
			latest = fetchedAt
		}
	}
	return latest, nil
}

// DataHealthStats contains data quality metrics for the /data page.
type DataHealthStats struct {
	SchemaVersion     int
	TotalObservations int64
	TotalForecasts    int64
	RawPayloadCount   int64
	RawPayloadSizeKB  int64
	ObsWithFlags      int64
	CleanObservations int64
	ParseErrors24h    int64
	DatabaseSizeKB    int64
}

// GetDataHealthStats returns aggregated data quality metrics.
func (s *Store) GetDataHealthStats() (*DataHealthStats, error) {
	stats := &DataHealthStats{}

	if err := s.db.QueryRow("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").Scan(&stats.SchemaVersion); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow("SELECT COUNT(*) FROM observations").Scan(&stats.TotalObservations); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow("SELECT COUNT(*) FROM forecasts").Scan(&stats.TotalForecasts); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow("SELECT COUNT(*), COALESCE(SUM(LENGTH(payload_compressed))/1024, 0) FROM raw_payloads").
		Scan(&stats.RawPayloadCount, &stats.RawPayloadSizeKB); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow("SELECT COUNT(*) FROM observations WHERE quality_flags IS NOT NULL AND quality_flags != '' AND quality_flags != '[]'").
		Scan(&stats.ObsWithFlags); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM observations 
		WHERE qc_status IN (0, 1) 
		AND (quality_flags IS NULL OR quality_flags = '' OR quality_flags = '[]')
		AND obs_type IN ('instant', 'hourly_aggregate')`).
		Scan(&stats.CleanObservations); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow("SELECT COALESCE(SUM(parse_errors), 0) FROM ingest_runs WHERE started_at > datetime('now', '-1 day')").
		Scan(&stats.ParseErrors24h); err != nil {
		return nil, err
	}

	var pageCount, pageSize int64
	if err := s.db.QueryRow("PRAGMA page_count").Scan(&pageCount); err != nil {
		return nil, err
	}
	if err := s.db.QueryRow("PRAGMA page_size").Scan(&pageSize); err != nil {
		return nil, err
	}
	stats.DatabaseSizeKB = (pageCount * pageSize) / 1024

	return stats, nil
}

// ObsTypeCount represents observation type distribution.
type ObsTypeCount struct {
	Type    string
	Count   int64
	Percent float64
}

// GetObsTypeCounts returns observation counts by type.
func (s *Store) GetObsTypeCounts() ([]ObsTypeCount, error) {
	rows, err := s.db.Query(`
		SELECT obs_type, COUNT(*) as cnt,
			ROUND(100.0 * COUNT(*) / (SELECT COUNT(*) FROM observations), 2) as pct
		FROM observations 
		GROUP BY obs_type
		ORDER BY cnt DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []ObsTypeCount
	for rows.Next() {
		var r ObsTypeCount
		if err := rows.Scan(&r.Type, &r.Count, &r.Percent); err != nil {
			return nil, err
		}
		results = append(results, r)
	}
	return results, rows.Err()
}

// ForecastCoverage represents forecast counts by source and location.
type ForecastCoverage struct {
	Source     string
	LocationID string
	Count      int64
}

// GetForecastCoverage returns forecast counts by source and location.
func (s *Store) GetForecastCoverage() ([]ForecastCoverage, error) {
	rows, err := s.db.Query(`
		SELECT source, COALESCE(location_id, 'unknown') as loc, COUNT(*)
		FROM forecasts 
		GROUP BY source, location_id
		ORDER BY source, loc
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []ForecastCoverage
	for rows.Next() {
		var r ForecastCoverage
		if err := rows.Scan(&r.Source, &r.LocationID, &r.Count); err != nil {
			return nil, err
		}
		results = append(results, r)
	}
	return results, rows.Err()
}

// RecentIngestError represents a failed ingest run for display.
type RecentIngestError struct {
	Source       string
	Endpoint     string
	StartedAt    string
	ErrorMessage string
}

// GetRecentIngestErrorsForDisplay returns recent errors formatted for display.
func (s *Store) GetRecentIngestErrorsForDisplay(limit int) ([]RecentIngestError, error) {
	rows, err := s.db.Query(`
		SELECT source, endpoint, started_at, COALESCE(error_message, '')
		FROM ingest_runs
		WHERE success = FALSE AND error_message IS NOT NULL AND error_message != ''
		ORDER BY started_at DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []RecentIngestError
	for rows.Next() {
		var r RecentIngestError
		var startedAt time.Time
		if err := rows.Scan(&r.Source, &r.Endpoint, &startedAt, &r.ErrorMessage); err != nil {
			return nil, err
		}
		r.StartedAt = startedAt.Format("Jan 2 15:04")
		// Older transport errors include the full request URL, including API keys.
		if strings.Contains(r.ErrorMessage, "://") {
			r.ErrorMessage = "Request failed (URL withheld)"
		}
		if len(r.ErrorMessage) > 200 {
			r.ErrorMessage = r.ErrorMessage[:200] + "..."
		}
		results = append(results, r)
	}
	return results, rows.Err()
}
