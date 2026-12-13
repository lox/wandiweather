package api

import (
	"log"
	"math"
	"net/http"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

const localBlend = "local_blend"

type hourlySample struct {
	station string
	issue   time.Time
	points  []store.DisplayedTemperature
	rain    *store.DisplayedRain
}

// Cache only the historical fit. Current observations and provider runs may
// change within the hour. SQLite enforces deduplication across restarts.
type localHourly struct {
	disabled bool
	mu       sync.Mutex
	hour     time.Time
	station  string
	fit      forecast.HourlyCalibration
	recorded map[time.Time]bool
	rain     store.DisplayedRain
}

func (s *Server) hourlyFit(station string, hour time.Time) (forecast.HourlyCalibration, error) {
	c := &s.hourly
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.station != station || !hour.Equal(c.hour) {
		fit, err := forecast.LoadHourlyCalibration(s.store, station, hour)
		if err != nil {
			return forecast.HourlyCalibration{}, err
		}
		c.fit, c.hour, c.station = fit, hour, station
		c.recorded = make(map[time.Time]bool)
		c.rain = store.DisplayedRain{}
	}
	return c.fit, nil
}

func (s *Server) hourlyModel(now time.Time, station string, points []HourlyForecastPoint) (forecast.HourlyModel, error) {
	hour := now.Truncate(time.Hour)
	fit, err := s.hourlyFit(station, hour)
	if err != nil {
		return forecast.HourlyModel{}, err
	}
	periods, err := s.store.GetLatestForecastPeriodsForLocation(models.SourceOpenMeteoUKMO, models.LocationWandiligong, "hourly", hour.UTC(), hour.Add(25*time.Hour).UTC(), 25)
	if err != nil {
		return forecast.HourlyModel{}, err
	}
	if len(periods) == 0 || periods[0].FetchedAt.After(now) || now.Sub(periods[0].FetchedAt) > hourlyForecastMaxAge {
		return forecast.HourlyModel{}, nil
	}
	uk := make(map[time.Time]float64, len(periods))
	for _, p := range periods {
		if c, ok := p.Component(models.ForecastMetricTemperature); ok && c.Value.Valid {
			uk[p.PeriodStart.UTC()] = c.Value.Float64
		}
	}
	ec := make(map[time.Time]float64, len(points))
	for _, p := range points {
		if p.Temp != nil {
			ec[p.Time.UTC()] = *p.Temp
		}
	}
	obs, err := s.store.TemperatureReadings(station, now.Add(-10*time.Minute), now.Add(time.Second))
	if err != nil {
		return forecast.HourlyModel{}, err
	}
	return fit.Model(now, obs, ec, uk), nil
}

func (s *Server) applyLocalHourly(now time.Time, data *HourlyForecastData, points []HourlyForecastPoint) {
	if s.hourly.disabled {
		return
	}
	primary, err := s.store.GetPrimaryStation()
	if err != nil {
		log.Printf("hourly primary station: %v", err)
		return
	}
	if primary == nil || !primary.Active {
		return
	}
	data.sample = hourlySample{station: primary.StationID, issue: now}
	next := bomThreeHourWindowEnd(now)
	for _, p := range data.Hours {
		if p.Time.Equal(next) && p.PrecipWindowHours == 3 && p.PrecipChance != nil && p.PrecipMax != nil {
			data.sample.rain = &store.DisplayedRain{Start: next, Fetched: *data.FetchedAt, Chance: *p.PrecipChance, Amount: *p.PrecipMax}
			break
		}
	}
	model, err := s.hourlyModel(now, primary.StationID, points)
	if err != nil {
		log.Printf("hourly calibration: %v", err)
		return
	}
	for i := range data.Hours {
		p := &data.Hours[i]
		if p.Temp == nil || p.Time.Sub(now) > 24*time.Hour {
			continue
		}
		raw := *p.Temp
		temp, uncapped := model.Temperature(p.Time)
		if uncapped != nil {
			p.Temp = &temp
			p.TempSource = localBlend
			// Preserve ECMWF's wind and humidity contribution to apparent temperature.
			if p.FeelsLike != nil {
				v := math.Round((*p.FeelsLike+temp-raw)*10) / 10
				p.FeelsLike = &v
			}
			if p.Dewpoint != nil && temp != raw {
				if p.Humidity != nil && *p.Humidity > 0 && *p.Humidity <= 100 {
					// Magnus approximation at the provider's relative humidity.
					gamma := math.Log(float64(*p.Humidity)/100) + 17.62*temp/(243.12+temp)
					dew := math.Round(10*243.12*gamma/(17.62-gamma)) / 10
					p.Dewpoint = &dew
				} else if *p.Dewpoint > temp {
					p.Dewpoint = nil
				}
			}
		}
		if p.Time.After(now) {
			data.sample.points = append(data.sample.points, store.DisplayedTemperature{Target: p.Time, ECMWF: raw, Displayed: *p.Temp, Blended: uncapped != nil, Uncapped: uncapped})
		}
	}
}

func (s *Server) recordHourly(w http.ResponseWriter, r *http.Request, sample hourlySample) {
	if r.Method != http.MethodGet || sample.station == "" {
		return
	}
	c := &s.hourly
	c.mu.Lock()
	// A response can finish after the cache rolls over. SQLite still deduplicates it.
	var recorded map[time.Time]bool
	rain := sample.rain
	if sample.station == c.station && sample.issue.Truncate(time.Hour).Equal(c.hour) {
		recorded = c.recorded
		if rain != nil && *rain == c.rain {
			rain = nil
		}
	}
	var pending []store.DisplayedTemperature
	for _, p := range sample.points {
		if !recorded[p.Target] {
			pending = append(pending, p)
		}
	}
	c.mu.Unlock()
	if (len(pending) == 0 && rain == nil) || r.Context().Err() != nil || http.NewResponseController(w).Flush() != nil {
		return
	}
	if rain != nil {
		if err := s.store.RecordRain(sample.station, sample.issue, *rain); err != nil {
			log.Printf("record hourly rain: %v", err)
		} else {
			c.mu.Lock()
			if sample.station == c.station {
				c.rain = *rain
			}
			c.mu.Unlock()
		}
	}
	if len(pending) == 0 {
		return
	}
	if err := s.store.RecordHourly(sample.station, sample.issue, pending); err != nil {
		log.Printf("record hourly temperatures: %v", err)
		return
	}
	if recorded != nil {
		// The captured map belongs to this issue hour even if the fit has changed.
		c.mu.Lock()
		defer c.mu.Unlock()
		for _, p := range pending {
			recorded[p.Target] = true
		}
	}
}
