package api

import (
	"log"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

const (
	liveHourlyLocationName = "Wandiligong"

	// bomDailyForecastMaxAge prevents stale BOM daily rows (e.g. during an API outage)
	// from overriding fresher WU forecasts or getting fresh-trained bias added on top.
	bomDailyForecastMaxAge = 24 * time.Hour

	// wuDailyForecastMaxAge is the /health freshness limit for WU daily forecasts
	// (fetched at 5am, 11am, 5pm, 11pm — 6h cadence plus 2h grace).
	wuDailyForecastMaxAge = 8 * time.Hour
)

func accuracySourceLabel(source string) string {
	if source == models.SourceBOMDaily {
		return models.SourceBOMLegacy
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
	bomRows := forecasts[models.SourceBOMDaily]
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
		delete(forecasts, models.SourceBOMDaily)
	} else {
		forecasts[models.SourceBOMDaily] = fresh
	}
	return forecasts, nil
}

// uvOutlook returns each local day's UV forecast from the latest Open-Meteo
// GFS fetch, keyed by "2006-01-02", or nil when that fetch is over
// bomHourlyMaxAge old.
func (s *Server) uvOutlook(now time.Time) map[string]forecast.DailyUV {
	local := now.In(s.loc)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, s.loc)
	periods, err := s.store.GetLatestForecastPeriodsForLocation(
		models.SourceOpenMeteoGFS, models.LocationWandiligong, "hourly", start.UTC(), start.AddDate(0, 0, 7).UTC(), 7*24)
	if err != nil {
		log.Printf("uv outlook: %v", err)
		return nil
	}
	if len(periods) == 0 || now.Sub(periods[0].FetchedAt) > bomHourlyMaxAge {
		return nil
	}
	return forecast.DailyUVFromHours(periods, s.loc)
}

// dayUV is a day's UV forecast: BOM's when its (fresh) daily row has one,
// otherwise Open-Meteo GFS's from outlook.
func dayUV(bom *models.Forecast, outlook map[string]forecast.DailyUV, date time.Time, loc *time.Location) (forecast.DailyUV, bool) {
	if uv, ok := forecast.DailyUVFromBOM(bom, loc); ok {
		return uv, true
	}
	uv, ok := outlook[date.Format("2006-01-02")]
	return uv, ok
}

type freshPrecipRangeLookup struct {
	store        *store.Store
	minFetchedAt time.Time
}

func (l freshPrecipRangeLookup) GetLastForecastPrecipRange(source string, validDate time.Time) (string, error) {
	return l.store.GetLastForecastPrecipRangeSince(source, validDate, l.minFetchedAt)
}

func (s *Server) freshPrecipLookup(now time.Time) forecast.PrecipRangeLookup {
	if s.store == nil {
		return nil
	}
	return freshPrecipRangeLookup{
		store:        s.store,
		minFetchedAt: now.Add(-bomDailyForecastMaxAge),
	}
}
