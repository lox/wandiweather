package api

import (
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
)

func writeJSON(w http.ResponseWriter, status int, v any) bool {
	w.Header().Set("Content-Type", "application/json")
	if status != http.StatusOK {
		w.WriteHeader(status)
	}
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("api: write json response: %v", err)
		return false
	}
	return true
}

func (s *Server) handleAPICurrent(w http.ResponseWriter, r *http.Request) {
	data, err := s.getCurrentData()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !writeJSON(w, http.StatusOK, data) || r.Method != http.MethodGet || data.station == "" || data.TodayForecast == nil {
		return
	}
	exp := data.TodayForecast.Explanation
	if exp.MaxSource != "" {
		if err := s.store.RecordHighShadow(data.station, data.issued, exp.MaxSource, exp.MaxRaw, exp.MaxFinal, forecast.BOMDayStartHour); err != nil {
			log.Printf("api: high shadow: %v", err)
		}
	}
}

func (s *Server) handleAPIHistory(w http.ResponseWriter, r *http.Request) {
	stationID := r.URL.Query().Get("station")
	if stationID == "" {
		stationID = fallbackStatsStationID
		if primary, err := s.store.GetPrimaryStation(); err == nil && primary != nil {
			stationID = primary.StationID
		}
	}

	hours := 24
	end := s.nowTime()
	start := end.Add(-time.Duration(hours) * time.Hour)

	observations, err := s.store.GetObservations(stationID, start, end)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusOK, observations)
}

func (s *Server) handleAPIAirQuality(w http.ResponseWriter, r *http.Request) {
	hours := 24
	if rawHours := r.URL.Query().Get("hours"); rawHours != "" {
		parsed, err := strconv.Atoi(rawHours)
		if err != nil || parsed <= 0 {
			http.Error(w, "invalid hours", http.StatusBadRequest)
			return
		}
		hours = parsed
	}

	end := s.nowTime()
	start := end.Add(-time.Duration(hours) * time.Hour)

	readings, err := s.store.GetAirQualityReadings(start, end)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusOK, readings)
}

func (s *Server) handleAPIStations(w http.ResponseWriter, r *http.Request) {
	stations, err := s.store.GetActiveStations()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, stations)
}

func (s *Server) handleAPIForecast(w http.ResponseWriter, r *http.Request) {
	data, err := s.getForecastData()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleAPIHourly(w http.ResponseWriter, r *http.Request) {
	hours := defaultHourlyForecastHours
	if rawHours := r.URL.Query().Get("hours"); rawHours != "" {
		parsed, err := strconv.Atoi(rawHours)
		if err != nil || parsed <= 0 || parsed > maxHourlyForecastHours {
			http.Error(w, "invalid hours", http.StatusBadRequest)
			return
		}
		hours = parsed
	}

	data, err := s.getHourlyForecastData(s.nowTime(), hours, true)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if writeJSON(w, http.StatusOK, data) {
		s.recordHourly(w, r, data.sample)
	}
}
