package api

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

type ecowittReport struct {
	StationID   string    `json:"station_id"`
	ObservedAt  time.Time `json:"observed_at"`
	Temperature *float64  `json:"temperature_c"`
	Humidity    *float64  `json:"humidity_pct"`
	Pressure    *float64  `json:"pressure_hpa"`
	Wind        *float64  `json:"wind_kmh"`
	Gust        *float64  `json:"gust_kmh"`
	Direction   *float64  `json:"wind_direction_deg"`
	RainRate    *float64  `json:"rain_rate_mm_h"`
	DailyRain   *float64  `json:"daily_rain_mm"`
	UV          *float64  `json:"uv_index"`
	Solar       *float64  `json:"solar_w_m2"`
}

func (p ecowittReport) valid(now time.Time) bool {
	age := now.Sub(p.ObservedAt)
	return (p.StationID == "IWANDI25" || p.StationID == "IWANDI23") &&
		age >= -time.Minute && age <= 5*time.Minute &&
		p.Temperature != nil && *p.Temperature >= -50 && *p.Temperature <= 60 &&
		p.Humidity != nil && *p.Humidity >= 0 && *p.Humidity <= 100
}

// Archive each report. The scheduler pairs WH40 rain with WU observations.
func (s *Server) handleEcowitt(w http.ResponseWriter, r *http.Request) {
	want, err := hex.DecodeString(os.Getenv("ECOWITT_FORWARD_SHA256"))
	if err != nil || len(want) != sha256.Size {
		http.NotFound(w, r)
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	got := sha256.Sum256([]byte(token))
	if !ok || len(token) != 64 || subtle.ConstantTimeCompare(got[:], want) != 1 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	if err != nil {
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		return
	}
	var report ecowittReport
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if dec.Decode(&report) != nil || dec.Decode(new(any)) != io.EOF || !report.valid(s.nowTime()) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if err := s.storeEcowittReport(report.StationID, body); err != nil {
		log.Printf("store Ecowitt report: %v", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) storeEcowittReport(station string, body []byte) error {
	run, err := s.store.StartIngestRun("ecowitt", "ha/observations", &station, nil)
	if err != nil {
		return err
	}
	id, err := s.store.StoreRawPayload(&run.ID, run.Source, run.Endpoint, &station, nil, body)
	run.RecordsParsed = sql.NullInt64{Int64: 1, Valid: true}
	run.RecordsStored.Valid = true
	if id != 0 {
		run.RecordsStored.Int64 = 1
	}
	run.Success = err == nil
	if err != nil {
		run.ErrorMessage = sql.NullString{String: err.Error(), Valid: true}
	}
	return errors.Join(err, s.store.CompleteIngestRun(run))
}

type consoleHealth struct {
	Status     string    `json:"status"`
	ObservedAt time.Time `json:"observed_at,omitzero"`
	RainAt     time.Time `json:"rain_at,omitzero"`
}

func (s *Server) handleEcowittHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	now := s.nowTime()
	feeds := make(map[string]consoleHealth)
	for id, limit := range map[string]time.Duration{"IWANDI25": 5 * time.Minute, "IWANDI23": 10 * time.Minute} {
		feed, err := s.consoleHealth(id, now, limit)
		if err != nil {
			log.Printf("Ecowitt health %s: %v", id, err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error"})
			return
		}
		feeds[id] = feed
	}
	writeJSON(w, http.StatusOK, feeds)
}

func (s *Server) consoleHealth(id string, now time.Time, limit time.Duration) (consoleHealth, error) {
	// Receipt order can differ from observation order. Include the minute of
	// clock skew accepted by the receiver before the freshness window.
	reports, err := s.store.ConsoleReports(id, now.Add(-limit-time.Minute), now)
	if err != nil {
		return consoleHealth{}, err
	}
	feed := consoleHealth{Status: "ok"}
	for _, body := range reports {
		var p ecowittReport
		if err := json.Unmarshal(body, &p); err != nil {
			return consoleHealth{}, err
		}
		if p.ObservedAt.After(feed.ObservedAt) {
			feed.ObservedAt = p.ObservedAt
		}
		if p.DailyRain != nil && *p.DailyRain >= 0 && p.RainRate != nil && *p.RainRate >= 0 && p.ObservedAt.After(feed.RainAt) {
			feed.RainAt = p.ObservedAt
		}
	}
	if now.Sub(feed.ObservedAt) > limit {
		feed.Status = "stale"
	} else if now.Sub(feed.RainAt) > limit {
		feed.Status = "rain_stale"
	}
	return feed, nil
}
