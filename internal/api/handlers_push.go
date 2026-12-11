package api

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/apns"
	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/store"
)

const (
	maxPushBodyBytes     = 8 * 1024
	maxDeviceIDLen       = 128
	maxHexTokenLen       = 512
	maxRegisteredDevices = 10000
	pushRateLimitPerMin  = 30
)

// pushRateLimiter is a lightweight per-IP fixed-window limiter for /api/push/*.
type pushRateLimiter struct {
	mu      sync.Mutex
	buckets map[string]ipBucket
}

type ipBucket struct {
	count int
	reset time.Time
}

func (l *pushRateLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.buckets == nil {
		l.buckets = make(map[string]ipBucket)
	}
	// Periodically prune expired buckets to keep map bounded.
	if len(l.buckets) > 1024 {
		for k, b := range l.buckets {
			if now.After(b.reset) {
				delete(l.buckets, k)
			}
		}
	}
	b := l.buckets[ip]
	if now.After(b.reset) {
		b = ipBucket{count: 0, reset: now.Add(time.Minute)}
	}
	if b.count >= pushRateLimitPerMin {
		return false
	}
	b.count++
	l.buckets[ip] = b
	return true
}

func clientIP(r *http.Request) string {
	if fwd := strings.TrimSpace(r.Header.Get("Fly-Client-IP")); fwd != "" {
		return fwd
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if first, _, ok := strings.Cut(xff, ","); ok {
			return strings.TrimSpace(first)
		}
		return xff
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

type pushWatchesPayload struct {
	RainEnabled        *bool    `json:"rain_enabled,omitempty"`
	RainThresholdMMH   *float64 `json:"rain_threshold_mmh,omitempty"`
	SmokeEnabled       *bool    `json:"smoke_enabled,omitempty"`
	SmokeThresholdPM25 *float64 `json:"smoke_threshold_pm25,omitempty"`
	EmergencyEnabled   *bool    `json:"emergency_enabled,omitempty"`
	EmergencyRadiusKM  *float64 `json:"emergency_radius_km,omitempty"`
	FrostEnabled       *bool    `json:"frost_enabled,omitempty"`
	FrostThresholdC    *float64 `json:"frost_threshold_c,omitempty"`
	FrostMode          *string  `json:"frost_mode,omitempty"`
}

type pushRegisterRequest struct {
	DeviceID         string              `json:"device_id"`
	PushToStartToken string              `json:"push_to_start_token"`
	Sandbox          *bool               `json:"sandbox,omitempty"`
	Watches          *pushWatchesPayload `json:"watches,omitempty"`
}

type pushActivityTokenRequest struct {
	DeviceID      string `json:"device_id"`
	EventKind     string `json:"event_kind"`
	ActivityToken string `json:"activity_token"`
	Origin        string `json:"origin,omitempty"` // "manual" on explicit pin, empty to preserve
	Sandbox       *bool  `json:"sandbox,omitempty"`
}

type pushDismissRequest struct {
	DeviceID  string `json:"device_id"`
	EventKind string `json:"event_kind,omitempty"`
}

func (s *Server) handleAPIPushRegister(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.pushLimiter.allow(clientIP(r), s.nowTime()) {
		http.Error(w, "rate limit exceeded", http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxPushBodyBytes)
	var req pushRegisterRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}

	req.DeviceID = strings.TrimSpace(req.DeviceID)
	req.PushToStartToken = strings.TrimSpace(req.PushToStartToken)
	if req.DeviceID == "" || len(req.DeviceID) > maxDeviceIDLen {
		http.Error(w, "invalid device_id", http.StatusBadRequest)
		return
	}
	if req.PushToStartToken != "" && !isValidHexToken(req.PushToStartToken) {
		http.Error(w, "invalid push_to_start_token", http.StatusBadRequest)
		return
	}

	patch := store.PushDevicePatch{
		DeviceID:         req.DeviceID,
		PushToStartToken: req.PushToStartToken,
		Sandbox:          req.Sandbox,
		UpdatedAt:        s.nowTime().UTC(),
	}
	if wcfg := req.Watches; wcfg != nil {
		patch.RainEnabled = wcfg.RainEnabled
		if wcfg.RainThresholdMMH != nil {
			v := clampFloat(*wcfg.RainThresholdMMH, 0.2, 50.0)
			patch.RainThresholdMMH = &v
		}
		patch.SmokeEnabled = wcfg.SmokeEnabled
		if wcfg.SmokeThresholdPM25 != nil {
			v := clampFloat(*wcfg.SmokeThresholdPM25, 5.0, 250.0)
			patch.SmokeThresholdPM25 = &v
		}
		patch.EmergencyEnabled = wcfg.EmergencyEnabled
		if wcfg.EmergencyRadiusKM != nil {
			v := clampFloat(*wcfg.EmergencyRadiusKM, 5.0, emergency.MaxWatchRadiusKM)
			patch.EmergencyRadiusKM = &v
		}
		patch.FrostEnabled = wcfg.FrostEnabled
		if wcfg.FrostThresholdC != nil {
			v := clampFloat(*wcfg.FrostThresholdC, -10.0, 15.0)
			patch.FrostThresholdC = &v
		}
		if wcfg.FrostMode != nil {
			mode := strings.TrimSpace(*wcfg.FrostMode)
			if mode == "frost" || mode == "inversion" {
				patch.FrostMode = &mode
			}
		}
	}

	saved, err := s.store.ApplyPushDevicePatch(patch, maxRegisteredDevices)
	if err != nil {
		if errors.Is(err, store.ErrDeviceCapReached) {
			http.Error(w, "device limit reached", http.StatusTooManyRequests)
			return
		}
		http.Error(w, "failed to save push registration", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":              true,
		"apns_configured": s.pushEnabled,
		"has_start_token": saved.PushToStartToken != "",
	})
}

func (s *Server) handleAPIPushActivityToken(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.pushLimiter.allow(clientIP(r), s.nowTime()) {
		http.Error(w, "rate limit exceeded", http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxPushBodyBytes)
	var req pushActivityTokenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}

	req.DeviceID = strings.TrimSpace(req.DeviceID)
	req.EventKind = strings.TrimSpace(req.EventKind)
	req.ActivityToken = strings.TrimSpace(req.ActivityToken)
	req.Origin = strings.TrimSpace(req.Origin)
	if req.DeviceID == "" || len(req.DeviceID) > maxDeviceIDLen {
		http.Error(w, "invalid device_id", http.StatusBadRequest)
		return
	}
	if !isValidEventKind(req.EventKind) {
		http.Error(w, "invalid event_kind", http.StatusBadRequest)
		return
	}
	if !isValidHexToken(req.ActivityToken) {
		http.Error(w, "invalid activity_token", http.StatusBadRequest)
		return
	}
	if req.Origin != "" && req.Origin != "manual" && req.Origin != "auto" {
		http.Error(w, "invalid origin", http.StatusBadRequest)
		return
	}

	if err := s.store.SetLiveActivityToken(req.DeviceID, req.EventKind, req.ActivityToken, req.Origin, req.Sandbox, s.nowTime().UTC(), maxRegisteredDevices); err != nil {
		if errors.Is(err, store.ErrDeviceCapReached) {
			http.Error(w, "device limit reached", http.StatusTooManyRequests)
			return
		}
		http.Error(w, "failed to save activity token", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":              true,
		"apns_configured": s.pushEnabled,
	})
}

// handleAPIPushStatus reports the server's state for each of a device's Live
// Activities ("starting", "active" or "ended"), so the app ends an
// auto-started activity only once the server has ended it. It changes nothing.
func (s *Server) handleAPIPushStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.pushLimiter.allow(clientIP(r), s.nowTime()) {
		http.Error(w, "rate limit exceeded", http.StatusTooManyRequests)
		return
	}
	deviceID := strings.TrimSpace(r.URL.Query().Get("device_id"))
	if deviceID == "" || len(deviceID) > maxDeviceIDLen {
		http.Error(w, "invalid device_id", http.StatusBadRequest)
		return
	}
	acts, err := s.store.ListLiveActivitiesForDevice(deviceID)
	if err != nil {
		http.Error(w, "failed to load live activities", http.StatusInternalServerError)
		return
	}
	states := make(map[string]string, len(acts))
	for _, a := range acts {
		states[a.EventKind] = a.State
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "activities": states})
}

func (s *Server) handleAPIPushDismiss(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.pushLimiter.allow(clientIP(r), s.nowTime()) {
		http.Error(w, "rate limit exceeded", http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxPushBodyBytes)
	var req pushDismissRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	req.DeviceID = strings.TrimSpace(req.DeviceID)
	req.EventKind = strings.TrimSpace(req.EventKind)
	if req.DeviceID == "" || len(req.DeviceID) > maxDeviceIDLen {
		http.Error(w, "invalid device_id", http.StatusBadRequest)
		return
	}
	if req.EventKind != "" && !isValidEventKind(req.EventKind) {
		http.Error(w, "invalid event_kind", http.StatusBadRequest)
		return
	}

	if err := s.store.MarkLiveActivityDismissed(req.DeviceID, req.EventKind, s.nowTime().UTC()); err != nil {
		http.Error(w, "failed to record dismissal", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
}

// BuildPushSnapshot builds a live apns.WeatherSnapshot by reusing the same
// store queries that back GET /api/widget, plus full MaxWatchRadiusKM alerts.
func (s *Server) BuildPushSnapshot() (apns.WeatherSnapshot, error) {
	w, err := s.getWidgetData(12)
	if err != nil {
		return apns.WeatherSnapshot{}, err
	}
	snap := apns.WeatherSnapshot{
		Location:    w.Location,
		UpdatedAt:   w.UpdatedAt,
		Temp:        w.Current.Temp,
		ValleyTemp:  w.Current.ValleyTemp,
		PrecipRate:  w.Current.PrecipRate,
		PrecipToday: w.Current.PrecipToday,
		IsRaining:   w.Current.IsRaining,
	}
	now := s.nowTime()
	if stations, err := s.store.GetActiveStations(); err == nil && len(stations) > 0 && stations[0].IsPrimary {
		id := stations[0].StationID
		if mm, _, ok, err := s.store.RainSince(id, now.Add(-apns.RecentRainWindow), now); err != nil {
			log.Printf("apns: recent rain: %v", err)
		} else if ok || mm > 0 {
			// Without a baseline a positive amount is still a lower bound on
			// the window's rain; an incomplete zero stays unknown.
			snap.RecentRainMM = &mm
			snap.RecentRainComplete = ok
		}
		if _, last, _, err := s.store.RainSince(id, now.Add(-3*time.Hour), now); err == nil && !last.IsZero() {
			snap.LastRainAt = &last
			snap.LastRainLabel = strings.ToLower(last.In(s.loc).Format("3:04pm"))
		}
	}
	if w.Today != nil {
		snap.TodayPrecipChance = w.Today.PrecipChance
		snap.TodayPrecipRange = w.Today.PrecipDisplay
		snap.TodayNarrative = w.Today.Narrative
	}

	// Track both the first >=35% wet window (display) and the strongest heavy-rain
	// window (so an early light shower never hides a heavier front 2 hours later).
	// A forecast row's label is empty when it covers the current hour.
	startLabel := func(t time.Time) string {
		if t.IsZero() || !t.After(now) {
			return ""
		}
		return strings.ToLower(t.In(s.loc).Format("3pm"))
	}
	rangeLabel := func(pt HourlyForecastPoint) string {
		if pt.PrecipMin == nil || pt.PrecipMax == nil || *pt.PrecipMax <= 0 {
			return ""
		}
		if *pt.PrecipMin == *pt.PrecipMax {
			// Open-Meteo 3-hour totals are often under 1 mm; don't round them to 0.
			if *pt.PrecipMax < 1 {
				return fmt.Sprintf("%.1fmm", *pt.PrecipMax)
			}
			return fmt.Sprintf("%.0fmm", *pt.PrecipMax)
		}
		return fmt.Sprintf("%.0f–%.0fmm", *pt.PrecipMin, *pt.PrecipMax)
	}
	for _, pt := range w.Hourly {
		chance := 0
		if pt.PrecipChance != nil {
			chance = *pt.PrecipChance
		}
		minMM := 0.0
		if pt.PrecipMin != nil {
			minMM = *pt.PrecipMin
		}
		if snap.NextWetChance == 0 && chance >= 35 {
			snap.NextWetChance = chance
			snap.NextWetStartLabel = startLabel(pt.Time)
			snap.NextWetMinMM = minMM
			snap.NextWetRange = rangeLabel(pt)
		}
		if chance >= 75 && minMM >= 5.0 && (minMM > snap.NextHeavyRainMinMM || (minMM == snap.NextHeavyRainMinMM && chance > snap.NextHeavyRainChance)) {
			snap.NextHeavyRainChance = chance
			snap.NextHeavyRainMinMM = minMM
			snap.NextHeavyRainRange = rangeLabel(pt)
			snap.NextHeavyRainStartLabel = startLabel(pt.Time)
		}
		if snap.RainEasingLabel == "" && chance < 30 && startLabel(pt.Time) != "" {
			snap.RainEasingLabel = startLabel(pt.Time)
		}
	}

	if w.Inversion != nil {
		snap.HasInversion = true
		snap.InversionActive = w.Inversion.Active
		snap.InversionStrength = w.Inversion.Strength
		snap.ValleyAvg = w.Inversion.ValleyAvg
		snap.UpperAvg = w.Inversion.UpperAvg
		for _, st := range w.Inversion.Stations {
			if st.Tier == "upper" {
				snap.UpperStationName = st.Name
				snap.UpperStationElev = int(st.Elevation)
				break
			}
		}
	}

	if w.AirQuality != nil {
		snap.HasAirQuality = true
		snap.PM25 = w.AirQuality.PM25
		snap.AQI = w.AirQuality.AQI
		snap.AQICategory = w.AirQuality.Category
	}

	if w.FireDanger != nil {
		snap.FireDangerRating = w.FireDanger.Rating
		snap.FireDistrict = w.FireDanger.District
		snap.TotalFireBan = w.FireDanger.TotalFireBan
	}

	// Read full stored alerts (up to MaxWatchRadiusKM = 50 km) so per-device
	// 15 / 25 / 50 km watch radii all work accurately.
	if alerts, err := s.store.GetActiveAlerts(30 * time.Minute); err == nil {
		for _, a := range alerts {
			snap.Alerts = append(snap.Alerts, apns.AlertSummary{
				ID:         a.ID,
				Name:       a.Name,
				Category:   a.Category,
				Status:     a.Status,
				Location:   a.Location,
				DistanceKM: a.Distance,
				Severity:   a.Severity,
				Urgent:     a.IsUrgent(),
				Headline:   a.Headline,
			})
		}
	}

	return snap, nil
}

func isValidEventKind(kind string) bool {
	switch kind {
	case apns.EventKindRain, apns.EventKindSmoke, apns.EventKindEmergency, apns.EventKindInversion:
		return true
	default:
		return false
	}
}

func isValidHexToken(tok string) bool {
	if len(tok) < 16 || len(tok) > maxHexTokenLen || len(tok)%2 != 0 {
		return false
	}
	_, err := hex.DecodeString(tok)
	return err == nil
}

func clampFloat(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
