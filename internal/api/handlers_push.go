package api

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/lox/wandiweather/internal/apns"
	"github.com/lox/wandiweather/internal/store"
)

const (
	maxPushBodyBytes = 8 * 1024
	maxDeviceIDLen   = 128
	maxHexTokenLen   = 512
)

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
	Sandbox          bool                `json:"sandbox"`
	Watches          *pushWatchesPayload `json:"watches,omitempty"`
}

type pushActivityTokenRequest struct {
	DeviceID      string `json:"device_id"`
	EventKind     string `json:"event_kind"`
	ActivityToken string `json:"activity_token"`
	Sandbox       bool   `json:"sandbox"`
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

	existing, err := s.store.GetPushDevice(req.DeviceID)
	if err != nil {
		http.Error(w, "storage error", http.StatusInternalServerError)
		return
	}

	dev := store.PushDevice{
		DeviceID:           req.DeviceID,
		PushToStartToken:   req.PushToStartToken,
		Sandbox:            req.Sandbox,
		RainEnabled:        true,
		RainThresholdMMH:   1.0,
		SmokeEnabled:       true,
		SmokeThresholdPM25: 25.0,
		EmergencyEnabled:   true,
		EmergencyRadiusKM:  25.0,
		FrostEnabled:       false,
		FrostThresholdC:    2.0,
		FrostMode:          "frost",
		UpdatedAt:          s.nowTime().UTC(),
	}
	if existing != nil {
		dev.RainEnabled = existing.RainEnabled
		dev.RainThresholdMMH = existing.RainThresholdMMH
		dev.SmokeEnabled = existing.SmokeEnabled
		dev.SmokeThresholdPM25 = existing.SmokeThresholdPM25
		dev.EmergencyEnabled = existing.EmergencyEnabled
		dev.EmergencyRadiusKM = existing.EmergencyRadiusKM
		dev.FrostEnabled = existing.FrostEnabled
		dev.FrostThresholdC = existing.FrostThresholdC
		dev.FrostMode = existing.FrostMode
	}

	if wcfg := req.Watches; wcfg != nil {
		if wcfg.RainEnabled != nil {
			dev.RainEnabled = *wcfg.RainEnabled
		}
		if wcfg.RainThresholdMMH != nil {
			dev.RainThresholdMMH = clampFloat(*wcfg.RainThresholdMMH, 0.2, 50.0)
		}
		if wcfg.SmokeEnabled != nil {
			dev.SmokeEnabled = *wcfg.SmokeEnabled
		}
		if wcfg.SmokeThresholdPM25 != nil {
			dev.SmokeThresholdPM25 = clampFloat(*wcfg.SmokeThresholdPM25, 5.0, 250.0)
		}
		if wcfg.EmergencyEnabled != nil {
			dev.EmergencyEnabled = *wcfg.EmergencyEnabled
		}
		if wcfg.EmergencyRadiusKM != nil {
			dev.EmergencyRadiusKM = clampFloat(*wcfg.EmergencyRadiusKM, 5.0, 150.0)
		}
		if wcfg.FrostEnabled != nil {
			dev.FrostEnabled = *wcfg.FrostEnabled
		}
		if wcfg.FrostThresholdC != nil {
			dev.FrostThresholdC = clampFloat(*wcfg.FrostThresholdC, -10.0, 15.0)
		}
		if wcfg.FrostMode != nil {
			mode := strings.TrimSpace(*wcfg.FrostMode)
			if mode == "frost" || mode == "inversion" {
				dev.FrostMode = mode
			}
		}
	}

	if err := s.store.UpsertPushDevice(dev); err != nil {
		http.Error(w, "failed to save push registration", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":              true,
		"apns_configured": s.pushEnabled,
		"has_start_token": dev.PushToStartToken != "" || (existing != nil && existing.PushToStartToken != ""),
	})
}

func (s *Server) handleAPIPushActivityToken(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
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

	if err := s.store.SetLiveActivityToken(req.DeviceID, req.EventKind, req.ActivityToken, req.Sandbox, s.nowTime().UTC()); err != nil {
		http.Error(w, "failed to save activity token", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":              true,
		"apns_configured": s.pushEnabled,
	})
}

func (s *Server) handleAPIPushDismiss(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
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
// store queries that back GET /api/widget.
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
	if w.Today != nil {
		snap.TodayPrecipChance = w.Today.PrecipChance
		snap.TodayPrecipRange = w.Today.PrecipDisplay
		snap.TodayNarrative = w.Today.Narrative
	}

	// Next significant rain window and easing time from BOM hourly points.
	for i, pt := range w.Hourly {
		chance := 0
		if pt.PrecipChance != nil {
			chance = *pt.PrecipChance
		}
		if snap.NextWetChance == 0 && chance >= 35 {
			snap.NextWetChance = chance
			if pt.PrecipMin != nil {
				snap.NextWetMinMM = *pt.PrecipMin
			}
			if pt.PrecipMin != nil && pt.PrecipMax != nil && *pt.PrecipMax > 0 {
				if *pt.PrecipMin == *pt.PrecipMax {
					snap.NextWetRange = fmt.Sprintf("%.0fmm", *pt.PrecipMax)
				} else {
					snap.NextWetRange = fmt.Sprintf("%.0f–%.0fmm", *pt.PrecipMin, *pt.PrecipMax)
				}
			}
		}
		if snap.IsRaining && snap.RainEasingLabel == "" && i > 0 && chance < 30 && !pt.Time.IsZero() {
			snap.RainEasingLabel = "~" + strings.ToLower(pt.Time.In(s.loc).Format("3pm"))
		}
	}

	if w.Inversion != nil {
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

	for _, a := range w.Alerts {
		snap.Alerts = append(snap.Alerts, apns.AlertSummary{
			ID:         a.ID,
			Name:       a.Name,
			Category:   a.Category,
			Status:     a.Status,
			Location:   a.Location,
			DistanceKM: a.DistanceKM,
			Severity:   a.Severity,
			Urgent:     a.Urgent,
			Headline:   a.Headline,
		})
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
