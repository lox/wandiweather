package api

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestEcowittForwarding(t *testing.T) {
	st, loc := newMelbourneStore(t)
	now := time.Date(2026, 12, 13, 14, 20, 16, 0, loc)
	token := strings.Repeat("ab", 32)
	body := `{"station_id":"IWANDI25","observed_at":"2026-12-13T14:20:12+11:00","temperature_c":35.5,"humidity_pct":29,"uv_index":2,"daily_rain_mm":0}`
	s := NewServer(st, "", loc, nil, t.TempDir())
	s.now = func() time.Time { return now }
	handler := s.Handler()
	post := func(auth, payload string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/ecowitt", strings.NewReader(payload))
		r.Header.Set("Authorization", auth)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("got HTTP %d, want %d", w.Code, want)
		}
	}
	auth := "Bearer " + token
	t.Setenv("ECOWITT_FORWARD_SHA256", "")
	post(auth, body, 404)
	t.Setenv("ECOWITT_FORWARD_SHA256", fmt.Sprintf("%x", sha256.Sum256([]byte(token))))
	post("", body, 401)
	post("Bearer "+strings.Repeat("ac", 32), body, 401)
	post(auth+"x", body, 401)
	post(token, body, 401)
	post(auth, body+strings.Repeat(" ", 4096), 413)
	for _, invalid := range []string{
		strings.Replace(body, "daily_rain_mm", "daily_rain_piezo", 1),
		body + `{}`, strings.Replace(body, "IWANDI25", "ISMOKO2", 1),
		strings.Replace(body, "14:20:12", "14:15:15", 1),
		strings.Replace(body, "14:20:12", "15:20:12", 1),
		strings.Replace(body, "35.5", "null", 1), strings.Replace(body, ":29", ":129", 1),
	} {
		post(auth, invalid, 400)
	}
	for _, station := range []string{"IWANDI25", "IWANDI23"} {
		payload := strings.Replace(body, "IWANDI25", station, 1)
		post(auth, payload, 204)
		post(auth, payload, 204)
		p, err := st.GetRawPayloadByHash(fmt.Sprintf("%x", sha256.Sum256([]byte(payload))))
		if err != nil || p == nil || p.StationID.String != station || !p.IngestRunID.Valid {
			t.Fatalf("missing audited payload for %s: %v", station, err)
		}
		if obs, err := st.GetLatestObservation(station); err != nil || obs != nil {
			t.Fatalf("shadow report reached live observations: %v, %v", obs, err)
		}
	}
	runs, err := st.GetIngestHealth(1)
	if err != nil || len(runs) != 1 || runs[0].SuccessRuns != 4 || runs[0].TotalRecords != 2 {
		t.Fatalf("unexpected audit totals: %+v, %v", runs, err)
	}
}

func TestEcowittHealth(t *testing.T) {
	st, loc := newMelbourneStore(t)
	s := NewServer(st, "", loc, nil, t.TempDir())
	start := time.Now().UTC().Truncate(time.Second)
	now := start
	s.now = func() time.Time { return now }
	h := s.Handler()
	token := strings.Repeat("ab", 32)
	t.Setenv("ECOWITT_FORWARD_SHA256", fmt.Sprintf("%x", sha256.Sum256([]byte(token))))
	post := func(id string, at time.Time, rain string) {
		t.Helper()
		body := fmt.Sprintf(`{"station_id":%q,"observed_at":%q,"temperature_c":21,"humidity_pct":50,"daily_rain_mm":0,"rain_rate_mm_h":%s}`, id, at.Format(time.RFC3339), rain)
		r := httptest.NewRequest("POST", "/api/ecowitt", strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 204 {
			t.Fatalf("upload: %d", w.Code)
		}
	}
	check := func(kitchen, study string) {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/health/ecowitt", nil))
		var feeds map[string]struct{ Status string }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &feeds) != nil || feeds["IWANDI25"].Status != kitchen || feeds["IWANDI23"].Status != study {
			t.Fatalf("want %s/%s, got %d %.500s", kitchen, study, w.Code, w.Body.String())
		}
	}
	check("stale", "stale")
	post("IWANDI25", start, "0")
	studyAt := start.Add(-4*time.Minute - 30*time.Second)
	post("IWANDI23", studyAt, "0")
	now = start.Add(5 * time.Minute)
	post("IWANDI25", start, "0")
	check("ok", "ok")
	now = now.Add(time.Second)
	check("stale", "ok")
	post("IWANDI25", now, "null")
	check("rain_stale", "ok")
	now = studyAt.Add(10 * time.Minute)
	post("IWANDI25", now, "0")
	post("IWANDI25", now.Add(-5*time.Minute), "null")
	check("ok", "ok")
	now = now.Add(time.Second)
	check("ok", "stale")
	post("IWANDI23", now, "0")
	check("ok", "ok")
}
