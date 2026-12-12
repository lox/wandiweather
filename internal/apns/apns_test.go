package apns

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/store"
	_ "modernc.org/sqlite"
)

func generateTestP8(t *testing.T) ([]byte, *ecdsa.PrivateKey) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate p256 key: %v", err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatalf("marshal pkcs8: %v", err)
	}
	pemBytes := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
	return pemBytes, key
}

func openTestStore(t *testing.T) *store.Store {
	t.Helper()
	st, _ := openTestStoreDB(t)
	return st
}

func openTestStoreDB(t *testing.T) (*store.Store, *sql.DB) {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	st := store.New(db, time.UTC)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return st, db
}

func TestClientSignsValidES256JWTAndHandlesTokenInvalidation(t *testing.T) {
	pemBytes, privKey := generateTestP8(t)

	var gotAuth, gotPushType, gotTopic, gotPath string
	var gotBody []byte
	statusToReturn := http.StatusOK
	respBody := ""

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("authorization")
		gotPushType = r.Header.Get("apns-push-type")
		gotTopic = r.Header.Get("apns-topic")
		gotPath = r.URL.Path
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(statusToReturn)
		_, _ = w.Write([]byte(respBody))
	}))
	defer srv.Close()

	fixedNow := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	client, err := NewClient(Config{
		KeyID:          "KEY1234567",
		TeamID:         "A49UDW9T42",
		BundleID:       "com.wandiweather.app",
		PrivateKeyPEM:  pemBytes,
		ProductionHost: srv.URL,
		SandboxHost:    srv.URL,
		HTTPClient:     srv.Client(),
		Now:            func() time.Time { return fixedNow },
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	payload := []byte(`{"aps":{"event":"start"}}`)
	if err := client.SendLiveActivity(context.Background(), "deadbeef00112233", false, payload); err != nil {
		t.Fatalf("SendLiveActivity: %v", err)
	}

	if gotPath != "/3/device/deadbeef00112233" {
		t.Fatalf("path = %q, want /3/device/deadbeef00112233", gotPath)
	}
	if gotPushType != "liveactivity" {
		t.Fatalf("apns-push-type = %q, want liveactivity", gotPushType)
	}
	if gotTopic != "com.wandiweather.app.push-type.liveactivity" {
		t.Fatalf("apns-topic = %q, want com.wandiweather.app.push-type.liveactivity", gotTopic)
	}
	if string(gotBody) != string(payload) {
		t.Fatalf("body = %q, want %q", gotBody, payload)
	}

	// Verify ES256 JWT signature cryptographically using public key.
	tok := strings.TrimPrefix(gotAuth, "bearer ")
	parts := strings.Split(tok, ".")
	if len(parts) != 3 {
		t.Fatalf("expected 3 JWT segments, got %d", len(parts))
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		t.Fatalf("invalid raw ES256 signature len=%d err=%v", len(sig), err)
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	rInt := new(big.Int).SetBytes(sig[:32])
	sInt := new(big.Int).SetBytes(sig[32:])
	if !ecdsa.Verify(&privKey.PublicKey, digest[:], rInt, sInt) {
		t.Fatal("ES256 JWT signature failed verification")
	}

	// 410 Unregistered maps to ErrInvalidToken.
	statusToReturn = http.StatusGone
	respBody = `{"reason":"Unregistered"}`
	err = client.SendLiveActivity(context.Background(), "deadbeef00112233", false, payload)
	if !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken for 410, got %v", err)
	}
}

type recordedPush struct {
	token   string
	sandbox bool
	event   string
	kind    string
	state   ContentState
}

type fakeSender struct {
	pushes []recordedPush
	err    error
}

func (f *fakeSender) SendLiveActivity(_ context.Context, token string, sandbox bool, payload []byte) error {
	if f.err != nil {
		return f.err
	}
	var env apnsEnvelope
	if err := json.Unmarshal(payload, &env); err != nil {
		return err
	}
	kind := ""
	if env.APS.Attributes != nil {
		kind = env.APS.Attributes.EventKind
	}
	f.pushes = append(f.pushes, recordedPush{
		token:   token,
		sandbox: sandbox,
		event:   env.APS.Event,
		kind:    kind,
		state:   env.APS.ContentState,
	})
	return nil
}

func TestEvaluatorLifecycleStartUpdateHysteresisEndAndCooldown(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }

	if err := st.UpsertPushDevice(store.PushDevice{
		DeviceID:           "lox-iphone",
		PushToStartToken:   "aabbccdd11223344",
		RainEnabled:        true,
		RainThresholdMMH:   1.0,
		SmokeEnabled:       true,
		SmokeThresholdPM25: 25.0,
		EmergencyEnabled:   true,
		EmergencyRadiusKM:  25.0,
		FrostEnabled:       false,
		FrostThresholdC:    2.0,
		FrostMode:          "frost",
		UpdatedAt:          now,
	}); err != nil {
		t.Fatalf("UpsertPushDevice: %v", err)
	}

	temp := 18.0
	rate := 3.4
	total := 12.5
	rainSnap := WeatherSnapshot{
		Location:          "Wandiligong",
		UpdatedAt:         now,
		Temp:              &temp,
		Gauge:             forecast.Gauge{PrecipRate: &rate},
		PrecipToday:       &total,
		TodayPrecipChance: 80,
		RainEasingLabel:   "10pm",
	}

	// 1. Trigger crossed -> sends APNs event: "start"
	if err := eval.Evaluate(context.Background(), rainSnap); err != nil {
		t.Fatalf("Evaluate start: %v", err)
	}
	if len(sender.pushes) != 1 || sender.pushes[0].event != "start" || sender.pushes[0].kind != EventKindRain {
		t.Fatalf("expected 1 start push for rain, got %+v", sender.pushes)
	}
	if got := sender.pushes[0].state.Subtitle; got != "Forecast to ease around 10pm" {
		t.Fatalf("expected easing subtitle, got %q", got)
	}

	// 2. iOS reports per-activity update token (preserves origin="auto" from starting row)
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "", nil, now.Add(5*time.Second), 0); err != nil {
		t.Fatalf("SetLiveActivityToken: %v", err)
	}
	// Simulate app relaunch / token rotation while active: must preserve origin="auto"
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "", nil, now.Add(2*time.Minute), 0); err != nil {
		t.Fatalf("SetLiveActivityToken rotation: %v", err)
	}
	acts, _ := st.ListLiveActivitiesForDevice("lox-iphone")
	if len(acts) != 1 || acts[0].Origin != "auto" {
		t.Fatalf("expected origin=auto preserved across token rotation, got %+v", acts)
	}

	// 3. 5 minutes later, still raining -> sends APNs event: "update"
	now = now.Add(5 * time.Minute)
	rate = 2.1
	rainSnap.UpdatedAt = now
	if err := eval.Evaluate(context.Background(), rainSnap); err != nil {
		t.Fatalf("Evaluate update: %v", err)
	}
	if len(sender.pushes) != 2 || sender.pushes[1].event != "update" || sender.pushes[1].token != "9988776655443322" {
		t.Fatalf("expected update push on activity token, got %+v", sender.pushes)
	}

	// 4. Rain stops -> hysteresis starts (must NOT end immediately)
	now = now.Add(5 * time.Minute)
	dryRate := 0.0
	drySnap := rainSnap
	drySnap.PrecipRate = &dryRate
	drySnap.TodayPrecipChance = 15
	drySnap.UpdatedAt = now
	if err := eval.Evaluate(context.Background(), drySnap); err != nil {
		t.Fatalf("Evaluate dry 1: %v", err)
	}
	if len(sender.pushes) != 2 {
		t.Fatalf("expected no end push before hysteresis, got %+v", sender.pushes)
	}

	// 5. Still dry 16 minutes later -> sends APNs event: "end"
	now = now.Add(16 * time.Minute)
	drySnap.UpdatedAt = now
	if err := eval.Evaluate(context.Background(), drySnap); err != nil {
		t.Fatalf("Evaluate dry end: %v", err)
	}
	if len(sender.pushes) != 3 || sender.pushes[2].event != "end" {
		t.Fatalf("expected end push after hysteresis, got %+v", sender.pushes)
	}

	// 6. Rain restarts 10 minutes later (within 60-min cooldown) -> must NOT re-start
	now = now.Add(10 * time.Minute)
	rainSnap.UpdatedAt = now
	if err := eval.Evaluate(context.Background(), rainSnap); err != nil {
		t.Fatalf("Evaluate cooldown: %v", err)
	}
	if len(sender.pushes) != 3 {
		t.Fatalf("expected cooldown to block restart, got %+v", sender.pushes)
	}

	// 7. After cooldown (55 more minutes = 65 min total) -> starts again
	now = now.Add(55 * time.Minute)
	rainSnap.UpdatedAt = now
	if err := eval.Evaluate(context.Background(), rainSnap); err != nil {
		t.Fatalf("Evaluate post-cooldown: %v", err)
	}
	if len(sender.pushes) != 4 || sender.pushes[3].event != "start" {
		t.Fatalf("expected restart after cooldown, got %+v", sender.pushes)
	}
}

func TestManualPinReceivesUpdatesWithoutAutoEndingWhenDry(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }

	// User manually pins Rain Watch while dry (no prior "starting" row).
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "1122334455667788", "manual", nil, now, 0); err != nil {
		t.Fatalf("SetLiveActivityToken: %v", err)
	}

	temp := 18.0
	zero := 0.0
	drySnap := WeatherSnapshot{Location: "Wandiligong", UpdatedAt: now, Temp: &temp, Gauge: forecast.Gauge{PrecipRate: &zero}}

	// Even 30 minutes later while dry, manual pin gets an update rather than auto-ending.
	now = now.Add(30 * time.Minute)
	drySnap.UpdatedAt = now
	if err := eval.Evaluate(context.Background(), drySnap); err != nil {
		t.Fatalf("Evaluate manual: %v", err)
	}
	if len(sender.pushes) != 1 || sender.pushes[0].event != "update" {
		t.Fatalf("expected manual pin to receive update, not end; got %+v", sender.pushes)
	}
}

func TestBuildContentStateUsesSmokoAndOmitsProgressScaleOnAlertsAndInversion(t *testing.T) {
	now := time.Date(2026, 11, 28, 21, 0, 0, 0, time.UTC)
	tVal := 1.2
	invSnap := WeatherSnapshot{
		Location:          "Wandiligong",
		UpdatedAt:         now,
		Temp:              &tVal,
		HasInversion:      true,
		InversionActive:   true,
		InversionStrength: 5.2,
		ValleyAvg:         1.2,
		UpperAvg:          6.4,
		UpperStationName:  "Smoko",
		UpperStationElev:  464,
	}
	invState := BuildContentState(EventKindInversion, invSnap, now)
	if !strings.Contains(invState.Subtitle, "Smoko") || strings.Contains(invState.Subtitle, "Harrietville") {
		t.Fatalf("unexpected inversion subtitle: %q", invState.Subtitle)
	}
	if invState.ScaleLabel != nil || invState.ScaleFraction != nil {
		t.Fatalf("expected no scale bar on inversion state, got %v / %v", invState.ScaleLabel, invState.ScaleFraction)
	}

	emSnap := WeatherSnapshot{
		Location:  "Wandiligong",
		UpdatedAt: now,
		Temp:      &tVal,
		Alerts: []AlertSummary{{
			Name:       "Advice",
			Location:   "Ovens River to Bright",
			Status:     "Minor",
			DistanceKM: 7.2,
			Severity:   2,
		}},
	}
	emState := BuildContentState(EventKindEmergency, emSnap, now)
	if emState.ScaleLabel != nil || emState.ScaleFraction != nil {
		t.Fatalf("expected no scale bar on emergency state, got %v / %v", emState.ScaleLabel, emState.ScaleFraction)
	}

}

// Rain Watch content must describe what's happening now, from the same
// smoothed gauge signal that keeps the activity running (Dec 7: light rain
// between tips read "50% rain window ahead" and the ended card "Rain chance 80%").
func TestRainContentStateDescribesNowFromGaugeHistory(t *testing.T) {
	now := time.Date(2026, 12, 6, 17, 30, 0, 0, time.UTC)
	f := func(v float64) *float64 { return &v }
	at := func(d time.Duration) *time.Time { v := now.Add(-d); return &v }
	base := WeatherSnapshot{UpdatedAt: now, Temp: f(17), Gauge: forecast.Gauge{PrecipRate: f(0), RecentRainMM: f(0)}, PrecipToday: f(2.3),
		TodayPrecipChance: 80, NextWetChance: 50, NextWetRange: "0–1mm", NextWetStartLabel: "8am", RainEasingLabel: "7am"}

	cases := []struct {
		name                                string
		mod                                 func(*WeatherSnapshot)
		headline, subtitle, primary, symbol string
		scale                               bool
	}{
		{"between tips is still raining", func(s *WeatherSnapshot) {
			s.RecentRainMM, s.LastRainAt = f(0.2), at(10*time.Minute)
		}, "Light rain · 0.4 mm/h", "Forecast to ease around 7am", "0.4mm/h", "cloud.drizzle.fill", false},
		{"a fresh tip excludes the outage accumulation", func(s *WeatherSnapshot) {
			s.RecentRainMM, s.UndatedMM, s.LastRainAt = f(4.2), 4, at(5*time.Minute)
		}, "Light rain · 0.4 mm/h", "Forecast to ease around 7am", "0.4mm/h", "cloud.drizzle.fill", false},
		{"instant rate above smoothed rate wins", func(s *WeatherSnapshot) {
			s.PrecipRate, s.RecentRainMM, s.LastRainAt = f(9.1), f(1.0), at(0)
		}, "Heavy rain · 9.1 mm/h", "Forecast to ease around 7am", "9.1mm/h", "cloud.heavyrain.fill", false},
		{"no tip for 20 minutes is eased", func(s *WeatherSnapshot) {
			s.RecentRainMM, s.LastRainAt, s.LastRainLabel = f(0.2), at(20*time.Minute), "4:12am"
		}, "Rain has eased", "Last rain 4:12am · 2.3 mm today", "Eased", "cloud.fill", false},
		{"forecast rain says when", func(s *WeatherSnapshot) {
			s.NextWetMinMM, s.NextWetRange = 5, "5–10mm"
		}, "Heavy rain from 8am", "50% chance · 5–10 mm forecast", "50%", "cloud.heavyrain.fill", true},
		{"stopped ignores today's past chance", func(s *WeatherSnapshot) {
			s.NextWetChance, s.LastRainAt, s.LastRainLabel = 0, at(2*time.Hour), "6:42am"
		}, "Rain has stopped", "Last rain 6:42am · 2.3 mm today", "Dry", "cloud.fill", false},
		{"dry day manual pin", func(s *WeatherSnapshot) {
			s.NextWetChance, s.PrecipToday = 0, f(0)
		}, "Dry now", "No rain recorded today", "Dry", "cloud.fill", false},
		{"no station data is not dry", func(s *WeatherSnapshot) {
			s.NextWetChance, s.PrecipToday, s.PrecipRate, s.RecentRainMM = 0, nil, nil, nil
		}, "Rain Watch", "Waiting for station data", "–", "cloud.fill", false},
		{"daily total without fresh readings is not stopped", func(s *WeatherSnapshot) {
			s.NextWetChance, s.RecentRainMM = 0, nil
		}, "Rain Watch", "Waiting for station data", "–", "cloud.fill", false},
		{"later heavy window supplies its own timing and odds", func(s *WeatherSnapshot) {
			s.NextWetChance, s.NextWetRange, s.NextWetStartLabel = 40, "0–1mm", ""
			s.NextHeavyRainChance, s.NextHeavyRainMinMM, s.NextHeavyRainRange, s.NextHeavyRainStartLabel = 80, 5, "5–10mm", "3pm"
		}, "Heavy rain from 3pm", "80% chance · 5–10 mm forecast", "80%", "cloud.heavyrain.fill", true},
		{"tip without rate data", func(s *WeatherSnapshot) {
			s.PrecipRate, s.RecentRainMM, s.LastRainAt = nil, nil, at(5*time.Minute)
		}, "Raining", "Forecast to ease around 7am", "–", "cloud.drizzle.fill", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			snap := base
			tc.mod(&snap)
			cs := BuildContentState(EventKindRain, snap, now)
			if cs.Headline != tc.headline || cs.Subtitle != tc.subtitle || cs.PrimaryMetricValue != tc.primary || cs.SFSymbol != tc.symbol {
				t.Fatalf("got %q / %q / %q / %q", cs.Headline, cs.Subtitle, cs.PrimaryMetricValue, cs.SFSymbol)
			}
			if (cs.ScaleLabel != nil) != tc.scale {
				t.Fatalf("scale label = %v, want present=%v", cs.ScaleLabel, tc.scale)
			}
			if len([]rune(cs.Headline)) > 26 || len([]rune(cs.Subtitle)) > 34 {
				t.Fatalf("text too long for the Lock Screen: %q / %q", cs.Headline, cs.Subtitle)
			}
		})
	}
}

func TestEmergencyTriggerIgnoresCommunityInfoAndHonorsRadius(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }

	if err := st.UpsertPushDevice(store.PushDevice{
		DeviceID:          "dev-1",
		PushToStartToken:  "aabbccdd11223344",
		EmergencyEnabled:  true,
		EmergencyRadiusKM: 25.0,
		UpdatedAt:         now,
	}); err != nil {
		t.Fatalf("UpsertPushDevice: %v", err)
	}

	// Community Information (severity 3) and Unknown (4) within 5 km must NOT trigger.
	lowSevSnap := WeatherSnapshot{
		Location:  "Wandiligong",
		UpdatedAt: now,
		Alerts: []AlertSummary{
			{ID: "c1", Name: "Community Information", DistanceKM: 4.0, Severity: 3},
			{ID: "u1", Name: "Other", DistanceKM: 2.0, Severity: 4},
			{ID: "far", Name: "Watch & Act", DistanceKM: 35.0, Severity: 1, Urgent: true},
		},
	}
	if err := eval.Evaluate(context.Background(), lowSevSnap); err != nil {
		t.Fatalf("Evaluate low severity: %v", err)
	}
	if len(sender.pushes) != 0 {
		t.Fatalf("expected 0 pushes for Community/Unknown/out-of-radius alerts, got %+v", sender.pushes)
	}

	// Advice (severity 2) at 20 km IS within 25 km radius -> triggers Emergency Live Activity.
	adviceSnap := WeatherSnapshot{
		Location:  "Wandiligong",
		UpdatedAt: now,
		Alerts: []AlertSummary{
			{ID: "a1", Name: "Advice", Location: "Myrtleford", DistanceKM: 20.0, Severity: 2},
		},
	}
	if err := eval.Evaluate(context.Background(), adviceSnap); err != nil {
		t.Fatalf("Evaluate advice: %v", err)
	}
	if len(sender.pushes) != 1 || sender.pushes[0].kind != EventKindEmergency {
		t.Fatalf("expected 1 emergency start for 20 km Advice, got %+v", sender.pushes)
	}
}

func TestFrostTriggerFiresAtZeroDegrees(t *testing.T) {
	dev := store.PushDevice{FrostEnabled: true, FrostThresholdC: 2.0, FrostMode: "frost"}
	snap := WeatherSnapshot{HasInversion: true, ValleyAvg: 0.0, UpperAvg: 4.5}
	if !matchesTrigger(dev, EventKindInversion, snap) {
		t.Fatal("expected 0.0°C valley average with HasInversion=true to trigger frost watch")
	}
	if matchesTrigger(dev, EventKindInversion, WeatherSnapshot{}) {
		t.Fatal("expected empty snapshot without readings not to trigger frost watch")
	}
}

func registerRainDevice(t *testing.T, st *store.Store, now time.Time) {
	t.Helper()
	if err := st.UpsertPushDevice(store.PushDevice{
		DeviceID:         "lox-iphone",
		PushToStartToken: "aabbccdd11223344",
		RainEnabled:      true,
		RainThresholdMMH: 1.0,
		UpdatedAt:        now,
	}); err != nil {
		t.Fatalf("UpsertPushDevice: %v", err)
	}
}

func lightRainSnap(now time.Time, recentMM float64) WeatherSnapshot {
	temp := 17.0
	zero := 0.0 // tipping bucket between tips
	return WeatherSnapshot{Location: "Wandiligong", UpdatedAt: now, Temp: &temp, Gauge: forecast.Gauge{PrecipRate: &zero, RecentRainMM: &recentMM, RecentRainComplete: true}}
}

// Dec 7: light rain tipped every 10-15 minutes, so the instantaneous rate read 0
// for 15 minutes at a time and the Rain Watch ended while it was still raining.
func TestRainWatchUsesRecentRainNotInstantaneousRate(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	registerRainDevice(t, st, now)

	// 0.4 mm in 30 minutes is 0.8 mm/h: below the 1.0 mm/h threshold, no start.
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0.4)); err != nil {
		t.Fatal(err)
	}
	if len(sender.pushes) != 0 {
		t.Fatalf("expected no start below threshold, got %+v", sender.pushes)
	}

	// 0.6 mm in 30 minutes (1.2 mm/h) starts it even though the rate reads 0.
	now = now.Add(5 * time.Minute)
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0.6)); err != nil {
		t.Fatal(err)
	}
	if len(sender.pushes) != 1 || sender.pushes[0].event != "start" || sender.pushes[0].kind != EventKindRain {
		t.Fatalf("expected rain start from recent rain, got %+v", sender.pushes)
	}
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "auto", nil, now, 0); err != nil {
		t.Fatal(err)
	}

	// For the next hour light rain keeps falling below the start threshold with
	// the rate at 0: the activity keeps getting updates and never ends.
	for i := 0; i < 12; i++ {
		now = now.Add(5 * time.Minute)
		if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0.2)); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range sender.pushes {
		if p.event == "end" {
			t.Fatalf("Rain Watch ended during light rain: %+v", sender.pushes)
		}
	}
	if sender.pushes[len(sender.pushes)-1].event != "update" {
		t.Fatalf("expected updates during light rain, got %+v", sender.pushes)
	}

	// Rain stops: nothing in the last 30 minutes. Ends after the hysteresis.
	n := len(sender.pushes)
	for i := 0; i < 4; i++ {
		now = now.Add(5 * time.Minute)
		if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0)); err != nil {
			t.Fatal(err)
		}
	}
	if last := sender.pushes[len(sender.pushes)-1]; len(sender.pushes) <= n || last.event != "end" {
		t.Fatalf("expected end after rain stopped, got %+v", sender.pushes[n:])
	}
}

// Dec 7: iOS reported the token for push-started activities late or never. The
// server used to end 'starting' rows after 15 minutes while it was still
// raining, so a late token was useless and no end push was possible.
func TestStartingActivityOutlivesSlowTokenAndRecordsFailures(t *testing.T) {
	st, db := openTestStoreDB(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	registerRainDevice(t, st, now)

	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
		t.Fatal(err)
	}
	if len(sender.pushes) != 1 || sender.pushes[0].event != "start" {
		t.Fatalf("expected start, got %+v", sender.pushes)
	}

	// 40 minutes of rain with no token: the row stays 'starting', no repeat start.
	for i := 0; i < 8; i++ {
		now = now.Add(5 * time.Minute)
		if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
			t.Fatal(err)
		}
	}
	acts, _ := st.ListLiveActivitiesForDevice("lox-iphone")
	if len(acts) != 1 || acts[0].State != "starting" || len(sender.pushes) != 1 {
		t.Fatalf("expected starting row kept without repeat start, got %+v pushes %+v", acts, sender.pushes)
	}

	// The token finally arrives (next app wake): the server updates the activity.
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "auto", nil, now, 0); err != nil {
		t.Fatal(err)
	}
	now = now.Add(5 * time.Minute)
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
		t.Fatal(err)
	}
	if last := sender.pushes[len(sender.pushes)-1]; last.event != "update" || last.token != "9988776655443322" {
		t.Fatalf("expected update on late token, got %+v", sender.pushes)
	}
	acts, _ = st.ListLiveActivitiesForDevice("lox-iphone")
	if acts[0].Origin != "auto" {
		t.Fatalf("origin = %q, want auto", acts[0].Origin)
	}

	// An update send failure is recorded on the device.
	sender.err = errors.New("apns: status 500: InternalServerError")
	now = now.Add(5 * time.Minute)
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
		t.Fatal(err)
	}
	var failures int
	var lastErr string
	if err := db.QueryRow(`SELECT apns_failures, last_apns_error FROM push_devices WHERE device_id = 'lox-iphone'`).Scan(&failures, &lastErr); err != nil {
		t.Fatal(err)
	}
	if failures != 1 || !strings.Contains(lastErr, "update rain") || !strings.Contains(lastErr, "InternalServerError") {
		t.Fatalf("failures=%d last=%q, want one recorded update failure", failures, lastErr)
	}
}

func TestStartingActivityWithoutTokenEndsWhenRainClearsAndRecordsIt(t *testing.T) {
	st, db := openTestStoreDB(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	registerRainDevice(t, st, now)

	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		now = now.Add(5 * time.Minute)
		if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0)); err != nil {
			t.Fatal(err)
		}
	}
	acts, _ := st.ListLiveActivitiesForDevice("lox-iphone")
	if len(acts) != 1 || acts[0].State != "ended" {
		t.Fatalf("expected starting row ended after rain cleared, got %+v", acts)
	}
	if len(sender.pushes) != 1 {
		t.Fatalf("expected no end push without a token, got %+v", sender.pushes)
	}
	var lastErr string
	if err := db.QueryRow(`SELECT last_apns_error FROM push_devices WHERE device_id = 'lox-iphone'`).Scan(&lastErr); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(lastErr, "no activity token") {
		t.Fatalf("last_apns_error = %q, want missing-token record", lastErr)
	}
}

func TestDismissBeforeManualTokenHonorsCooldownAndProtectsReplacement(t *testing.T) {
	st := openTestStore(t)
	now := time.Now().UTC()
	registerRainDevice(t, st, now)
	dismiss := func(at time.Time) {
		t.Helper()
		if err := st.DismissManualActivity("lox-iphone", EventKindRain, at); err != nil {
			t.Fatal(err)
		}
	}
	dismiss(now)
	for _, elapsed := range []time.Duration{time.Minute, 2 * time.Hour} {
		ok, err := st.TryMarkLiveActivityStarting("lox-iphone", EventKindRain, now.Add(elapsed), time.Hour)
		if err != nil || ok != (elapsed > time.Hour) {
			t.Fatalf("reservation at %v: %v, %v", elapsed, ok, err)
		}
	}
	dismiss(now.Add(3 * time.Hour))
	if rows, err := st.ListLiveActivitiesForDevice("lox-iphone"); err != nil || len(rows) != 1 || rows[0].State != "starting" {
		t.Fatalf("late manual dismissal cleared replacement: %v %v", rows, err)
	}
}

func TestReplacementWatchRejectsLateCallbacksAndWaitsForRotation(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 123456789, time.UTC)
	registerRainDevice(t, st, now)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	tick := func(after time.Duration) {
		t.Helper()
		now = now.Add(after)
		if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1)); err != nil {
			t.Fatal(err)
		}
	}
	callback := func(at time.Time, token string) {
		t.Helper()
		if err := st.UpdateStartedActivity("lox-iphone", EventKindRain, at, token, now); err != nil {
			t.Fatal(err)
		}
	}
	first := now
	tick(0)
	callback(first, "")
	tick(2 * time.Hour)
	second := now
	callback(first, "old")
	if rows, err := st.ListLiveActivitiesForDevice("lox-iphone"); err != nil || len(rows) != 1 || rows[0].State != "starting" || rows[0].ActivityToken != "" {
		t.Fatalf("old token claimed replacement: %v %v", rows, err)
	}
	callback(first, "")
	callback(second, "new")
	sender.err = ErrInvalidToken
	tick(5 * time.Minute)
	sender.err = nil
	callback(second, "rotated")
	if ended, err := st.EndLiveActivityIfTokenMatches("lox-iphone", EventKindRain, "new", now); err != nil || ended {
		t.Fatalf("stale expiry freed the rotated watch: %v %v", ended, err)
	}
	tick(5 * time.Minute)
	if len(sender.pushes) != 3 || sender.pushes[2].token != "rotated" || sender.pushes[2].event != "update" {
		t.Fatalf("replacement did not get the update: %+v", sender.pushes)
	}
	sender.err = ErrInvalidToken
	tick(5 * time.Minute)
	sender.err = nil
	callback(second, "rotated") // same token must not extend the wait
	tick(10 * time.Minute)
	rows, err := st.ListLiveActivitiesForDevice("lox-iphone")
	if err != nil || len(rows) != 1 || rows[0].State != "ended" {
		t.Fatalf("rejected token blocked the next watch: %v %v", rows, err)
	}
}

func TestStartPayloadRequestsUpdateToken(t *testing.T) {
	b, err := MarshalStartPayload(time.Unix(0, 0), EventKindRain, "", ContentState{})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"input-push-token":1`) {
		t.Fatalf("start payload missing input-push-token: %s", b)
	}
	u, _ := MarshalUpdatePayload(time.Unix(0, 0), ContentState{})
	if strings.Contains(string(u), "input-push-token") {
		t.Fatalf("update payload should not carry input-push-token: %s", u)
	}
}

// A Rain Watch that iOS never confirmed can stay pending for hours; it must not
// stop an Emergency Watch from starting.
func TestEmergencyStartsBesideUnconfirmedRainWatch(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	if err := st.UpsertPushDevice(store.PushDevice{
		DeviceID: "lox-iphone", PushToStartToken: "aabbccdd11223344",
		RainEnabled: true, RainThresholdMMH: 1.0, EmergencyEnabled: true, EmergencyRadiusKM: 25, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Hour)
	tfb := lightRainSnap(now, 1.0)
	tfb.TotalFireBan = true
	if err := eval.Evaluate(context.Background(), tfb); err != nil {
		t.Fatal(err)
	}
	if len(sender.pushes) != 2 || sender.pushes[1].event != "start" || sender.pushes[1].kind != EventKindEmergency {
		t.Fatalf("expected emergency start beside pending rain, got %+v", sender.pushes)
	}

	// Once the rain watch is confirmed, it holds the slot as before.
	st2 := openTestStore(t)
	sender2 := &fakeSender{}
	eval2 := NewEvaluator(st2, sender2)
	eval2.now = func() time.Time { return now }
	if err := st2.UpsertPushDevice(store.PushDevice{
		DeviceID: "lox-iphone", PushToStartToken: "aabbccdd11223344",
		RainEnabled: true, RainThresholdMMH: 1.0, EmergencyEnabled: true, EmergencyRadiusKM: 25, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if err := st2.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "auto", nil, now, 0); err != nil {
		t.Fatal(err)
	}
	if err := eval2.Evaluate(context.Background(), tfb); err != nil {
		t.Fatal(err)
	}
	for _, p := range sender2.pushes {
		if p.event == "start" {
			t.Fatalf("expected no start beside a confirmed watch, got %+v", sender2.pushes)
		}
	}
}

// After a gauge gap the 30-minute total is only a lower bound, so a heavy
// instantaneous rate must still start Rain Watch.
func TestRainStartsOnInstantRateWithPartialGaugeHistory(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	registerRainDevice(t, st, now)
	snap := lightRainSnap(now, 0.2)
	rate := 2.0
	snap.PrecipRate = &rate
	// With a complete window the smoothed 0.4 mm/h decides: a spike doesn't start it.
	if err := eval.Evaluate(context.Background(), snap); err != nil {
		t.Fatal(err)
	}
	if len(sender.pushes) != 0 {
		t.Fatalf("spike over complete history started a watch: %+v", sender.pushes)
	}
	snap.RecentRainComplete = false
	if err := eval.Evaluate(context.Background(), snap); err != nil {
		t.Fatal(err)
	}
	if len(sender.pushes) != 1 || sender.pushes[0].event != "start" {
		t.Fatalf("expected start on instantaneous rate, got %+v", sender.pushes)
	}
}

// A late token upload from the new app must not reopen a watch the server ended.
func TestAutoTokenDoesNotReopenEndedActivity(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	registerRainDevice(t, st, now)
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "auto", nil, now, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := st.EndLiveActivityIfTokenMatches("lox-iphone", EventKindRain, "9988776655443322", now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "auto", nil, now.Add(2*time.Hour), 0); err != nil {
		t.Fatal(err)
	}
	acts, _ := st.ListLiveActivitiesForDevice("lox-iphone")
	if len(acts) != 1 || acts[0].State != "ended" {
		t.Fatalf("auto token reopened ended row: %+v", acts)
	}
	// A manual pin and an origin-less upload from shipped apps still reopen it.
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "1122334455667788", "", nil, now.Add(3*time.Hour), 0); err != nil {
		t.Fatal(err)
	}
	acts, _ = st.ListLiveActivitiesForDevice("lox-iphone")
	if acts[0].State != "active" {
		t.Fatalf("origin-less token should reactivate, got %+v", acts)
	}
}

// A token arriving during the clear hysteresis keeps the clear timer running.
func TestLateTokenKeepsClearTimer(t *testing.T) {
	st := openTestStore(t)
	now := time.Date(2026, 12, 6, 16, 27, 0, 0, time.UTC)
	sender := &fakeSender{}
	eval := NewEvaluator(st, sender)
	eval.now = func() time.Time { return now }
	registerRainDevice(t, st, now)
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 1.0)); err != nil {
		t.Fatal(err)
	}
	now = now.Add(5 * time.Minute)
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0)); err != nil { // clear timer starts
		t.Fatal(err)
	}
	if err := st.SetLiveActivityToken("lox-iphone", EventKindRain, "9988776655443322", "auto", nil, now.Add(time.Minute), 0); err != nil {
		t.Fatal(err)
	}
	now = now.Add(16 * time.Minute)
	if err := eval.Evaluate(context.Background(), lightRainSnap(now, 0)); err != nil {
		t.Fatal(err)
	}
	if last := sender.pushes[len(sender.pushes)-1]; last.event != "end" {
		t.Fatalf("expected end 16 min after rain cleared, got %+v", sender.pushes)
	}
}
