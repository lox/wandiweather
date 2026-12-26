package api

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/store"
	_ "modernc.org/sqlite"
)

func TestWatchContentUsesDeviceRadiusAndSeverity(t *testing.T) {
	now := time.Now().UTC()
	s := seedScenario(t, scenarios[0], now, now)
	for _, a := range []emergency.Alert{
		{ID: "1", Name: "Advice", Location: "Bright", Severity: emergency.SeverityAdvice, Distance: 20},
		{ID: "2", Name: "Information", Location: "Wandi", Severity: emergency.SeverityAdvice + 1, Distance: 1},
	} {
		if err := s.store.UpsertAlert(a, now); err != nil {
			t.Fatal(err)
		}
	}
	for id, radius := range map[string]float64{"near": 15, "far": 25} {
		if err := s.store.UpsertPushDevice(store.PushDevice{DeviceID: id, EmergencyEnabled: true, EmergencyRadiusKM: radius, UpdatedAt: now}); err != nil {
			t.Fatal(err)
		}
		v := getJSON(t, s, "/api/push/status?content=1&device_id="+id)
		watch := field(v, "watches", "emergency")
		if field(watch, "trigger_holds") != (id == "far") || (field(watch, "content_state", "headline") == "Advice · Bright") != (id == "far") {
			t.Fatalf("%s: %v", id, watch)
		}
	}
}

func TestBOMWarningStaysVisibleAndTriggersWatch(t *testing.T) {
	now := time.Now().UTC()
	s := seedScenario(t, scenarios[0], now, now)
	if err := s.store.UpsertPushDevice(store.PushDevice{DeviceID: "near", EmergencyEnabled: true, EmergencyRadiusKM: 15, UpdatedAt: now}); err != nil {
		t.Fatal(err)
	}
	// The first row represents an existing installation before its next poll.
	wind := emergency.Alert{ID: "IDV21037/wind", Name: "Severe Weather Warning", Location: "North East", Distance: 10, Severity: emergency.SeverityWatchAct}
	if err := s.store.UpsertAlert(wind, now); err != nil {
		t.Fatal(err)
	}
	wind.Severity = emergency.SeverityWarning
	if err := s.store.UpsertAlert(wind, now); err != nil {
		t.Fatal(err)
	}
	watch := field(getJSON(t, s, "/api/push/status?content=1&device_id=near"), "watches", "emergency")
	if field(watch, "trigger_holds") != true || field(watch, "content_state", "headline") != "Severe Weather Warning · North East" {
		t.Fatalf("watch: %v", watch)
	}
	for _, a := range []emergency.Alert{
		{ID: "advice", Name: "Advice", Severity: emergency.SeverityAdvice, Distance: 2},
		{ID: "fire", Name: "Watch and Act", Severity: emergency.SeverityWatchAct, Distance: 14},
	} {
		if err := s.store.UpsertAlert(a, now); err != nil {
			t.Fatal(err)
		}
	}
	alerts, _ := field(getJSON(t, s, "/api/widget"), "alerts").([]any)
	if len(alerts) != 3 || field(alerts[0], "id") != "fire" || field(alerts[1], "severity") != float64(emergency.SeverityWarning) || field(alerts[1], "urgent") != true {
		t.Fatalf("widget alerts: %v", alerts)
	}
}

func TestPushRegisterActivityTokenAndDismissFlow(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	loc, _ := time.LoadLocation("Australia/Melbourne")
	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	srv := NewServer(st, "0", loc, nil, t.TempDir())
	srv.SetPushEnabled(true)
	h := srv.Handler()

	// 1. Register push-to-start token + watch preferences (sandbox=true)
	regBody := `{
		"device_id": "lox-iphone-1",
		"push_to_start_token": "aabbccdd1122334455667788",
		"sandbox": true,
		"watches": {
			"rain_enabled": true,
			"rain_threshold_mmh": 3.0,
			"smoke_enabled": true,
			"smoke_threshold_pm25": 40,
			"emergency_enabled": true,
			"emergency_radius_km": 15,
			"frost_enabled": true,
			"frost_threshold_c": 0,
			"frost_mode": "frost"
		}
	}`
	req := httptest.NewRequest(http.MethodPost, "/api/push/register", bytes.NewBufferString(regBody))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("register status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var regResp struct {
		OK             bool `json:"ok"`
		APNSConfigured bool `json:"apns_configured"`
		HasStartToken  bool `json:"has_start_token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &regResp); err != nil {
		t.Fatalf("decode register resp: %v", err)
	}
	if !regResp.OK || !regResp.APNSConfigured || !regResp.HasStartToken {
		t.Fatalf("unexpected register resp: %+v", regResp)
	}

	// 2. Preference-only update without token must preserve existing start token
	prefBody := `{"device_id":"lox-iphone-1","watches":{"rain_enabled":false}}`
	req2 := httptest.NewRequest(http.MethodPost, "/api/push/register", bytes.NewBufferString(prefBody))
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("pref update status = %d, body = %s", rec2.Code, rec2.Body.String())
	}
	dev, err := st.GetPushDevice("lox-iphone-1")
	if err != nil || dev == nil {
		t.Fatalf("GetPushDevice: %v", err)
	}
	if dev.PushToStartToken != "aabbccdd1122334455667788" {
		t.Fatalf("start token wiped on pref-only update: got %q", dev.PushToStartToken)
	}
	if !dev.Sandbox {
		t.Fatal("expected sandbox=true preserved when omitted from partial update")
	}
	if dev.RainEnabled {
		t.Fatal("expected rain_enabled=false after pref update")
	}
	if dev.SmokeThresholdPM25 != 40 {
		t.Fatalf("expected smoke_threshold_pm25=40 preserved, got %v", dev.SmokeThresholdPM25)
	}

	// 3. Report per-activity push token
	actBody := `{"device_id":"lox-iphone-1","event_kind":"rain","activity_token":"99887766554433221100"}`
	req3 := httptest.NewRequest(http.MethodPost, "/api/push/activity-token", bytes.NewBufferString(actBody))
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusOK {
		t.Fatalf("activity-token status = %d, body = %s", rec3.Code, rec3.Body.String())
	}

	// Status reports each watch's server state, without changing anything.
	statuses := func() map[string]string {
		t.Helper()
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/push/status?device_id=lox-iphone-1", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Activities map[string]string `json:"activities"`
		}
		if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
			t.Fatalf("decode status resp: %v", err)
		}
		return resp.Activities
	}
	if got := statuses(); got["rain"] != "active" {
		t.Fatalf("statuses = %v, want rain active", got)
	}

	// An upgraded client dismissing a legacy card only knows its token.
	stale := `{"device_id":"lox-iphone-1","event_kind":"rain","activity_token":"11223344556677889900"}`
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/push/dismiss", bytes.NewBufferString(stale)))
	if rec.Code != http.StatusOK || statuses()["rain"] != "active" {
		t.Fatalf("stale dismissal: %d, statuses %v", rec.Code, statuses())
	}

	// 4. Dismiss clears token and marks ended
	disBody := `{"device_id":"lox-iphone-1","event_kind":"rain"}`
	req4 := httptest.NewRequest(http.MethodPost, "/api/push/dismiss", bytes.NewBufferString(disBody))
	rec4 := httptest.NewRecorder()
	h.ServeHTTP(rec4, req4)
	if rec4.Code != http.StatusOK {
		t.Fatalf("dismiss status = %d, body = %s", rec4.Code, rec4.Body.String())
	}
	acts, err := st.ListLiveActivitiesForDevice("lox-iphone-1")
	if err != nil || len(acts) != 1 || acts[0].State != "ended" || acts[0].ActivityToken != "" {
		t.Fatalf("expected ended activity with cleared token, got %+v (err=%v)", acts, err)
	}
	if got := statuses(); got["rain"] != "ended" {
		t.Fatalf("statuses after dismiss = %v, want rain ended", got)
	}

	// 5. Reject malformed hex tokens and unknown event kinds
	badReq := httptest.NewRequest(http.MethodPost, "/api/push/register", bytes.NewBufferString(`{"device_id":"lox","push_to_start_token":"not-hex!"}`))
	badRec := httptest.NewRecorder()
	h.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid token, got %d", badRec.Code)
	}

	badKind := httptest.NewRequest(http.MethodPost, "/api/push/activity-token", bytes.NewBufferString(`{"device_id":"lox","event_kind":"tornado","activity_token":"aabbccdd11223344"}`))
	badKindRec := httptest.NewRecorder()
	h.ServeHTTP(badKindRec, badKind)
	if badKindRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid event_kind, got %d", badKindRec.Code)
	}
}
