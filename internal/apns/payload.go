package apns

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"
)

const (
	EventKindRain      = "rain"
	EventKindSmoke     = "smoke"
	EventKindEmergency = "emergency"
	EventKindInversion = "inversion"
)

// Attributes mirrors Swift's WandiWeatherActivityAttributes for APNs push-to-start.
type Attributes struct {
	Location  string `json:"location"`
	EventKind string `json:"eventKind"`
}

// ContentState mirrors Swift's WandiWeatherActivityAttributes.ContentState 1:1.
// Uses Unix epoch seconds (updatedAtUnix) to avoid ActivityKit's Apple-epoch Date ambiguity.
type ContentState struct {
	TempText             string   `json:"tempText"`
	Headline             string   `json:"headline"`
	Subtitle             string   `json:"subtitle"`
	PrimaryMetricLabel   string   `json:"primaryMetricLabel"`
	PrimaryMetricValue   string   `json:"primaryMetricValue"`
	SecondaryMetricLabel string   `json:"secondaryMetricLabel"`
	SecondaryMetricValue string   `json:"secondaryMetricValue"`
	SFSymbol             string   `json:"sfSymbol"`
	AccentHex            string   `json:"accentHex"`
	ScaleLabel           *string  `json:"scaleLabel,omitempty"`
	ScaleFraction        *float64 `json:"scaleFraction,omitempty"`
	UpdatedAtUnix        int64    `json:"updatedAtUnix"`
	Source               string   `json:"source"`
}

// WeatherSnapshot is the slim weather view Evaluator needs from the server
// to evaluate watch triggers and build APNs Live Activity payloads.
type WeatherSnapshot struct {
	Location   string
	UpdatedAt  time.Time
	Temp       *float64
	ValleyTemp *float64
	PrecipRate *float64
	// RecentRainMM is the rain the primary gauge recorded over the last
	// RecentRainWindow, or nil when gauge history is unavailable. Watches use
	// it instead of PrecipRate, which reads 0 between tips in light rain.
	RecentRainMM        *float64
	PrecipToday         *float64
	IsRaining           bool
	TodayPrecipChance   int64
	TodayPrecipRange    string
	TodayNarrative      string
	NextWetChance       int
	NextWetMinMM        float64
	NextWetRange        string
	NextHeavyRainChance int
	NextHeavyRainMinMM  float64
	RainEasingLabel     string // e.g. "~10pm" when a dry hour follows active rain

	HasInversion      bool
	InversionActive   bool
	InversionStrength float64
	ValleyAvg         float64
	UpperAvg          float64
	UpperStationName  string
	UpperStationElev  int

	HasAirQuality bool
	PM25          float64
	AQI           *int
	AQICategory   string

	FireDangerRating string
	FireDistrict     string
	TotalFireBan     bool

	Alerts []AlertSummary
}

// AlertSummary carries the alert fields needed for Emergency Live Activities.
type AlertSummary struct {
	ID         string
	Name       string
	Category   string
	Status     string
	Location   string
	DistanceKM float64
	Severity   int
	Urgent     bool
	Headline   string
}

type apnsEnvelope struct {
	APS apnsBody `json:"aps"`
}

type apnsBody struct {
	Timestamp      int64        `json:"timestamp"`
	Event          string       `json:"event"` // "start", "update", "end"
	InputPushToken int          `json:"input-push-token,omitempty"`
	StaleDate      int64        `json:"stale-date,omitempty"`
	DismissalDate  int64        `json:"dismissal-date,omitempty"`
	AttributesType string       `json:"attributes-type,omitempty"`
	Attributes     *Attributes  `json:"attributes,omitempty"`
	ContentState   ContentState `json:"content-state"`
	Alert          *apnsAlert   `json:"alert,omitempty"`
}

type apnsAlert struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

// MarshalStartPayload encodes an APNs push-to-start Live Activity payload.
func MarshalStartPayload(now time.Time, kind string, location string, state ContentState) ([]byte, error) {
	if location == "" {
		location = "Wandiligong"
	}
	env := apnsEnvelope{
		APS: apnsBody{
			Timestamp:      now.UTC().Unix(),
			Event:          "start",
			InputPushToken: 1, // iOS 18+: issue an update push token for this activity.
			StaleDate:      now.UTC().Add(30 * time.Minute).Unix(),
			AttributesType: "WandiWeatherActivityAttributes",
			Attributes: &Attributes{
				Location:  location,
				EventKind: kind,
			},
			ContentState: state,
			Alert: &apnsAlert{
				Title: "Wandiligong · " + eventTitle(kind),
				Body:  state.Headline,
			},
		},
	}
	return json.Marshal(env)
}

// MarshalUpdatePayload encodes an APNs Live Activity update payload.
func MarshalUpdatePayload(now time.Time, state ContentState) ([]byte, error) {
	env := apnsEnvelope{
		APS: apnsBody{
			Timestamp:    now.UTC().Unix(),
			Event:        "update",
			StaleDate:    now.UTC().Add(30 * time.Minute).Unix(),
			ContentState: state,
		},
	}
	return json.Marshal(env)
}

// MarshalEndPayload encodes an APNs Live Activity end payload with a short
// post-end dismissal grace period.
func MarshalEndPayload(now time.Time, state ContentState) ([]byte, error) {
	env := apnsEnvelope{
		APS: apnsBody{
			Timestamp:     now.UTC().Unix(),
			Event:         "end",
			DismissalDate: now.UTC().Add(15 * time.Minute).Unix(),
			ContentState:  state,
		},
	}
	return json.Marshal(env)
}

// BuildContentState constructs a Live Activity ContentState matching the Swift client.
func BuildContentState(kind string, snap WeatherSnapshot, now time.Time) ContentState {
	ts := snap.UpdatedAt
	if ts.IsZero() {
		ts = now
	}
	tempText := "--°"
	if snap.Temp != nil {
		tempText = fmt.Sprintf("%.0f°", math.Round(*snap.Temp))
	} else if snap.ValleyTemp != nil {
		tempText = fmt.Sprintf("%.0f°", math.Round(*snap.ValleyTemp))
	}

	switch kind {
	case EventKindRain:
		rate := 0.0
		if snap.PrecipRate != nil {
			rate = *snap.PrecipRate
		}
		total := 0.0
		if snap.PrecipToday != nil {
			total = *snap.PrecipToday
		}
		var headline string
		if snap.IsRaining || rate > 0 {
			if snap.RainEasingLabel != "" {
				headline = fmt.Sprintf("Raining %.1f mm/h · easing %s", rate, snap.RainEasingLabel)
			} else {
				headline = fmt.Sprintf("Raining %.1f mm/h in Wandi", rate)
			}
		} else if snap.NextWetChance > 0 {
			headline = fmt.Sprintf("%d%% rain window ahead", snap.NextWetChance)
		} else {
			headline = "Rain cleared in Wandi"
		}

		var subtitle string
		if snap.NextWetRange != "" {
			subtitle = fmt.Sprintf("%.1f mm today · 3h BOM window %s", total, snap.NextWetRange)
		} else if snap.TodayPrecipRange != "" {
			subtitle = fmt.Sprintf("%.1f mm today · forecast %s", total, snap.TodayPrecipRange)
		} else if snap.TodayNarrative != "" {
			subtitle = snap.TodayNarrative
		} else {
			subtitle = fmt.Sprintf("%.1f mm today in Wandiligong", total)
		}

		primaryLabel := "Chance"
		primaryVal := fmt.Sprintf("%d%%", maxInt(snap.NextWetChance, int(snap.TodayPrecipChance)))
		if snap.IsRaining || rate > 0 {
			primaryLabel = "Rate"
			primaryVal = fmt.Sprintf("%.1fmm/h", rate)
		}

		todayChance := int(snap.TodayPrecipChance)
		chance := maxInt(snap.NextWetChance, todayChance)
		var scaleLabel *string
		var scaleFrac *float64
		if chance > 0 {
			lbl := fmt.Sprintf("Rain chance %d%%", chance)
			if !snap.IsRaining && rate == 0 && snap.NextWetChance > 0 && todayChance > snap.NextWetChance {
				lbl = fmt.Sprintf("Today's rain chance %d%%", chance)
			}
			frac := clamp(float64(chance)/100.0, 0.05, 1.0)
			scaleLabel = &lbl
			scaleFrac = &frac
		}

		return ContentState{
			TempText:             tempText,
			Headline:             headline,
			Subtitle:             subtitle,
			PrimaryMetricLabel:   primaryLabel,
			PrimaryMetricValue:   primaryVal,
			SecondaryMetricLabel: "Today",
			SecondaryMetricValue: fmt.Sprintf("%.1fmm", total),
			SFSymbol:             "cloud.rain.fill",
			AccentHex:            "#38bdf8",
			ScaleLabel:           scaleLabel,
			ScaleFraction:        scaleFrac,
			UpdatedAtUnix:        ts.UTC().Unix(),
			Source:               "apns",
		}

	case EventKindSmoke:
		cat := snap.AQICategory
		if cat == "" {
			cat = "Clear"
		}
		aqiText := "—"
		aqiVal := 0
		if snap.AQI != nil {
			aqiVal = *snap.AQI
			aqiText = fmt.Sprintf("%d", aqiVal)
		}
		headline := fmt.Sprintf("Air Quality: %s", cat)
		if snap.PM25 >= 25 {
			headline = "Smoke rising · close windows"
		}
		subtitle := fmt.Sprintf("Ecowitt valley · PM2.5 %.0f µg/m³", math.Round(snap.PM25))
		if snap.AQI != nil {
			subtitle = fmt.Sprintf("Ecowitt valley · PM2.5 %.0f µg/m³ (AQI %d)", math.Round(snap.PM25), *snap.AQI)
		}
		lbl := fmt.Sprintf("AQI %s · %s", aqiText, cat)
		frac := clamp(float64(aqiVal)/200.0, 0.05, 1.0)
		if snap.AQI == nil {
			frac = clamp(snap.PM25/100.0, 0.05, 1.0)
		}
		return ContentState{
			TempText:             tempText,
			Headline:             headline,
			Subtitle:             subtitle,
			PrimaryMetricLabel:   "PM2.5",
			PrimaryMetricValue:   fmt.Sprintf("%.0f", math.Round(snap.PM25)),
			SecondaryMetricLabel: "AQI",
			SecondaryMetricValue: aqiText,
			SFSymbol:             "smoke.fill",
			AccentHex:            "#fb923c",
			ScaleLabel:           &lbl,
			ScaleFraction:        &frac,
			UpdatedAtUnix:        ts.UTC().Unix(),
			Source:               "apns",
		}

	case EventKindEmergency:
		if len(snap.Alerts) > 0 {
			a := snap.Alerts[0]
			loc := a.Location
			if loc == "" {
				loc = "Nearby"
			}
			status := a.Status
			if status == "" {
				status = "Active"
			}
			sub := fmt.Sprintf("%.0f km away · %s", math.Round(a.DistanceKM), status)
			if a.Headline != "" {
				sub = a.Headline
			}
			return ContentState{
				TempText:             tempText,
				Headline:             fmt.Sprintf("%s · %s", a.Name, loc),
				Subtitle:             sub,
				PrimaryMetricLabel:   "Dist",
				PrimaryMetricValue:   fmt.Sprintf("%.0fkm", math.Round(a.DistanceKM)),
				SecondaryMetricLabel: "Status",
				SecondaryMetricValue: status,
				SFSymbol:             "exclamationmark.triangle.fill",
				AccentHex:            "#ef4444",
				UpdatedAtUnix:        ts.UTC().Unix(),
				Source:               "apns",
			}
		}
		rating := titleRating(snap.FireDangerRating)
		district := snap.FireDistrict
		if district == "" {
			district = "North East"
		}
		headline := "Fire Danger: " + rating
		tfbVal := "No"
		if snap.TotalFireBan {
			headline = "Total Fire Ban · " + rating
			tfbVal = "YES"
		}
		return ContentState{
			TempText:             tempText,
			Headline:             headline,
			Subtitle:             district + " district · No urgent VicEmergency alerts",
			PrimaryMetricLabel:   "Rating",
			PrimaryMetricValue:   rating,
			SecondaryMetricLabel: "TFB",
			SecondaryMetricValue: tfbVal,
			SFSymbol:             "flame.fill",
			AccentHex:            "#ef4444",
			UpdatedAtUnix:        ts.UTC().Unix(),
			Source:               "apns",
		}

	default: // inversion / frost
		valley := snap.ValleyAvg
		if !snap.HasInversion {
			if snap.ValleyTemp != nil {
				valley = *snap.ValleyTemp
			} else if snap.Temp != nil {
				valley = *snap.Temp
			}
		}
		upperName := snap.UpperStationName
		if upperName == "" {
			upperName = "Upper"
		}
		upperText := "—"
		if snap.HasInversion {
			upperText = fmt.Sprintf("%.1f°", snap.UpperAvg)
		}
		headline := fmt.Sprintf("Valley %.1f° vs %s %s", valley, upperName, upperText)
		if valley <= 2.0 && snap.HasInversion && snap.InversionActive {
			headline = fmt.Sprintf("Frost risk · Valley %.1f° (+%.1f° inv)", valley, snap.InversionStrength)
		} else if valley <= 2.0 {
			headline = fmt.Sprintf("Frost risk · Valley floor %.1f°C", valley)
		} else if snap.HasInversion && snap.InversionActive {
			headline = fmt.Sprintf("Valley Inversion +%.1f°C", snap.InversionStrength)
		}
		subtitle := fmt.Sprintf("Wandi floor %.1f° vs %s %s", valley, upperName, upperText)
		if snap.HasInversion && snap.UpperStationElev > 0 {
			subtitle = fmt.Sprintf("Wandi floor %.1f° vs %s %.1f° (%d m)", valley, upperName, snap.UpperAvg, snap.UpperStationElev)
		}
		return ContentState{
			TempText:             tempText,
			Headline:             headline,
			Subtitle:             subtitle,
			PrimaryMetricLabel:   "Valley",
			PrimaryMetricValue:   fmt.Sprintf("%.1f°", valley),
			SecondaryMetricLabel: upperName,
			SecondaryMetricValue: upperText,
			SFSymbol:             "snowflake",
			AccentHex:            "#818cf8",
			UpdatedAtUnix:        ts.UTC().Unix(),
			Source:               "apns",
		}
	}
}

func eventTitle(kind string) string {
	switch kind {
	case EventKindRain:
		return "Rain Watch"
	case EventKindSmoke:
		return "Smoke Watch"
	case EventKindEmergency:
		return "VicEmergency"
	case EventKindInversion:
		return "Frost / Inversion"
	default:
		return "Weather"
	}
}

func titleRating(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "Moderate"
	}
	lower := strings.ToLower(raw)
	return strings.ToUpper(lower[:1]) + lower[1:]
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
