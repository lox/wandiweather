package api

import (
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

const (
	liveBOMForecastSource       = "bom_daily_api"
	liveBOMHourlyForecastSource = "bom_hourly_api"
	// Retained for open consolidation PRs (#48, #50, #54) until step 2 removes duplicate BOM location constants.
	wandiligongBOMLocationID = "r32wbd"

	// Open-Meteo ECMWF IFS is the live hourly source while BOM's app API blocks automated requests.
	liveHourlyForecastSource = "open_meteo_ecmwf_ifs"
	liveHourlyLocationID     = "-36.794,146.977"
	liveHourlyLocationName   = "Wandiligong"

	// bomDailyForecastMaxAge prevents stale BOM daily rows (e.g. during an API outage)
	// from overriding fresher WU forecasts or getting fresh-trained bias added on top.
	bomDailyForecastMaxAge = 24 * time.Hour

	// wuDailyForecastMaxAge is the /health freshness limit for WU daily forecasts
	// (fetched at 5am, 11am, 5pm, 11pm — 6h cadence plus 2h grace).
	wuDailyForecastMaxAge = 8 * time.Hour
)

func accuracySourceLabel(source string) string {
	if source == liveBOMForecastSource {
		return "bom"
	}
	return source
}

// latestFreshForecasts loads the latest forecast per source/date and drops stale
// BOM daily rows so fresh WU forecasts take over cleanly during a BOM outage.
func (s *Server) latestFreshForecasts(now time.Time) (map[string][]models.Forecast, error) {
	forecasts, err := s.store.GetLatestForecasts()
	if err != nil {
		return nil, err
	}
	bomRows := forecasts[liveBOMForecastSource]
	if len(bomRows) == 0 {
		return forecasts, nil
	}
	fresh := make([]models.Forecast, 0, len(bomRows))
	for _, fc := range bomRows {
		if fc.FetchedAt.IsZero() || now.Sub(fc.FetchedAt) <= bomDailyForecastMaxAge {
			fresh = append(fresh, fc)
		}
	}
	if len(fresh) == 0 {
		delete(forecasts, liveBOMForecastSource)
	} else {
		forecasts[liveBOMForecastSource] = fresh
	}
	return forecasts, nil
}

type freshPrecipRangeLookup struct {
	store        *store.Store
	minFetchedAt time.Time
}

func (l freshPrecipRangeLookup) GetLastForecastPrecipRange(source string, validDate time.Time) (string, error) {
	return l.store.GetLastForecastPrecipRangeSince(source, validDate, l.minFetchedAt)
}

func (s *Server) freshPrecipLookup(now time.Time) precipRangeLookup {
	if s.store == nil {
		return nil
	}
	return freshPrecipRangeLookup{
		store:        s.store,
		minFetchedAt: now.Add(-bomDailyForecastMaxAge),
	}
}
