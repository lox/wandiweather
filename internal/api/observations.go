package api

import (
	"database/sql"
	"log"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

// fallbackStatsStationID is the station today's stats read when no active
// station is marked primary (production always has one).
const fallbackStatsStationID = "IWANDI25"

// stationObservations is what the stations have reported, gathered once per
// request. The hero, /api/current, the widget, the 5-day Today row, the
// banner condition and Rain Watch read the primary station from here, so they
// share one staleness rule: a reading older than staleObservationThreshold is
// not "now".
type stationObservations struct {
	Stations []models.Station
	// PrimaryID is the primary station, or "" when none is configured.
	PrimaryID string
	// Latest is each station's latest reading, however old.
	Latest map[string]*models.Observation
	// Primary is the primary station's latest reading, or nil when it is
	// missing or stale.
	Primary *models.Observation

	// The primary station's day so far (fallbackStatsStationID without a
	// primary). Filled by gatherObservations, not latestObservations.
	TodayStats       *store.TodayStatsResult
	DaytimeMax       sql.NullFloat64
	MorningLowPassed bool
	TempChangeRate   sql.NullFloat64
}

// StatsStationID is the station whose day-so-far readings stand for "today".
func (o *stationObservations) StatsStationID() string {
	if o.PrimaryID != "" {
		return o.PrimaryID
	}
	return fallbackStatsStationID
}

// latestObservations loads the active stations and each one's latest reading.
func (s *Server) latestObservations(now time.Time) (*stationObservations, error) {
	stations, err := s.store.GetActiveStations()
	if err != nil {
		return nil, err
	}
	o := &stationObservations{Stations: stations, Latest: make(map[string]*models.Observation, len(stations))}
	for _, st := range stations {
		if st.IsPrimary && o.PrimaryID == "" {
			o.PrimaryID = st.StationID
		}
		obs, err := s.store.GetLatestObservation(st.StationID)
		if err != nil {
			log.Printf("get latest %s: %v", st.StationID, err)
			continue
		}
		if obs != nil {
			o.Latest[st.StationID] = obs
		}
	}
	if obs := o.Latest[o.PrimaryID]; o.PrimaryID != "" && !observationIsStale(obs, now) {
		o.Primary = obs
	}
	return o, nil
}

// gatherObservations is latestObservations plus the primary station's day so
// far: today's stats, the daytime max, whether the morning low has been
// observed, and the temperature trend.
func (s *Server) gatherObservations(now time.Time) (*stationObservations, error) {
	o, err := s.latestObservations(now)
	if err != nil {
		return nil, err
	}
	now = now.In(s.loc)
	id := o.StatsStationID()
	if stats, err := s.store.GetTodayStatsExtended(id, now); err == nil {
		o.TodayStats = stats
	}
	if max, ok := s.daytimeMax(id, now); ok {
		o.DaytimeMax = sql.NullFloat64{Float64: max, Valid: true}
	}
	o.MorningLowPassed = s.morningLowObserved(id, now)
	if rate, err := s.store.GetTempChangeRate(id); err == nil {
		o.TempChangeRate = rate
	}
	return o, nil
}

// withObservations fills the observed fields of a ComputeTodayTemps input:
// the current temperature only from a fresh primary reading, the observed
// max and min, and the trend.
func (o *stationObservations) withObservations(in forecast.TodayTempInput) forecast.TodayTempInput {
	if o.Primary != nil && o.Primary.Temp.Valid {
		in.CurrentTemp, in.HasCurrentTemp = o.Primary.Temp.Float64, true
	}
	in.ObservedMax, in.ObservedMaxValid = o.DaytimeMax.Float64, o.DaytimeMax.Valid
	if o.TodayStats != nil && o.TodayStats.MinTemp.Valid {
		in.ObservedMin, in.ObservedMinValid = o.TodayStats.MinTemp.Float64, true
	}
	in.MorningLowPassed = o.MorningLowPassed
	in.TempFalling = o.TempChangeRate.Valid && o.TempChangeRate.Float64 < -0.5
	in.PrimaryStationID = o.PrimaryID
	return in
}
