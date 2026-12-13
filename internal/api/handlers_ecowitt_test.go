package api

import (
	"crypto/sha256"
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
