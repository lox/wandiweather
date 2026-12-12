package apns

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
)

const (
	EventKindRain      = "rain"
	EventKindSmoke     = "smoke"
	EventKindEmergency = "emergency"
	EventKindInversion = "inversion"
)

// Attributes mirrors Swift's WandiWeatherActivityAttributes for APNs push-to-start.
type Attributes struct {
	InstanceID string `json:"instanceID"`
	Location   string `json:"location"`
	EventKind  string `json:"eventKind"`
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
	forecast.Gauge
	PrecipToday         *float64
	TodayPrecipChance   int64
	TodayPrecipRange    string
	TodayNarrative      string
	NextWetChance       int
	NextWetMinMM        float64
	NextWetRange        string
	NextHeavyRainChance int
	NextHeavyRainMinMM  float64
	// NextHeavyRainRange and NextHeavyRainStartLabel describe the same heavy
	// window as NextHeavyRainChance ("5–10mm", "3pm", or "" when current).
	NextHeavyRainRange      string
	NextHeavyRainStartLabel string
	// RainEasingLabel is the first forecast hour after this one under 30%
	// rain chance, such as "10pm".
	RainEasingLabel string
	// NextWetStartLabel is when the first wet forecast hour (NextWetChance)
	// starts, such as "3pm", or "" when it is the current hour.
	NextWetStartLabel string
	// LastRainLabel is the last tip in three hours, formatted locally.
	LastRainLabel string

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
				InstanceID: now.UTC().Format(time.RFC3339Nano),
				Location:   location,
				EventKind:  kind,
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

	waiting := func(symbol, accent string) ContentState {
		return ContentState{
			TempText: tempText, Headline: eventTitle(kind), Subtitle: "Waiting for station data",
			PrimaryMetricValue: "–", SecondaryMetricValue: "–", SFSymbol: symbol,
			AccentHex: accent, UpdatedAtUnix: ts.Unix(), Source: "apns",
		}
	}
	switch kind {
	case EventKindRain:
		return rainContentState(snap, now, tempText, ts)

	case EventKindSmoke:
		if !snap.HasAirQuality {
			return waiting("smoke.fill", "#fb923c")
		}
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
		if rating == "" && !snap.TotalFireBan {
			state := waiting("exclamationmark.triangle.fill", "#ef4444")
			state.Subtitle = "Waiting for fire danger data"
			return state
		}
		district := snap.FireDistrict
		if district == "" {
			district = "North East"
		}
		headline := "Fire Danger: " + rating
		tfbVal := "No"
		if snap.TotalFireBan {
			headline = "Total Fire Ban · " + rating
			if rating == "" {
				headline, rating = "Total Fire Ban", "–"
			}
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
		if !snap.HasInversion && snap.ValleyTemp == nil && snap.Temp == nil {
			return waiting("snowflake", "#818cf8")
		}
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
		return ""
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

// rainIntensity follows the NWS rain-rate bands, matching the current
// condition's light/heavy split at 7.6 mm/h.
func rainIntensity(rateMMH float64) (word, symbol string) {
	switch {
	case rateMMH >= forecast.HeavyRainRateMMH:
		return "Heavy", "cloud.heavyrain.fill"
	case rateMMH >= forecast.LightRainRateMMH:
		return "Moderate", "cloud.rain.fill"
	default:
		return "Light", "cloud.drizzle.fill"
	}
}

// rainContentState describes Rain Watch in one of four states: raining now,
// eased (no tip for 15 minutes but rain in the last 30), rain expected, or
// stopped. Shipped apps render these strings as they are, so headlines stay
// under about 26 characters and subtitles under about 34 to avoid truncation.
func rainContentState(snap WeatherSnapshot, now time.Time, tempText string, ts time.Time) ContentState {
	rate, raining := snap.RainNow(now)
	total := 0.0
	if snap.PrecipToday != nil {
		total = *snap.PrecipToday
	}
	todayText := fmt.Sprintf("%.1fmm", total)

	cs := ContentState{
		TempText:             tempText,
		SecondaryMetricLabel: "Today",
		SecondaryMetricValue: todayText,
		AccentHex:            "#38bdf8",
		UpdatedAtUnix:        ts.UTC().Unix(),
		Source:               "apns",
	}

	switch {
	case raining:
		word, symbol := rainIntensity(rate)
		cs.SFSymbol = symbol
		cs.Headline = fmt.Sprintf("%s rain · %.1f mm/h", word, rate)
		cs.PrimaryMetricLabel = "Rate"
		cs.PrimaryMetricValue = fmt.Sprintf("%.1fmm/h", rate)
		if rate <= 0 {
			// The gauge tipped but no rate is available, such as after a gap.
			cs.Headline = "Raining"
			cs.PrimaryMetricValue = "–"
		}
		cs.Subtitle = "No break in the forecast yet"
		if snap.RainEasingLabel != "" {
			cs.Subtitle = "Forecast to ease around " + snap.RainEasingLabel
		}

	case snap.RecentRain():
		cs.SFSymbol = "cloud.fill"
		cs.Headline = "Rain has eased"
		cs.Subtitle = fmt.Sprintf("%.1f mm today", total)
		if snap.LastRainLabel != "" {
			cs.Subtitle = fmt.Sprintf("Last rain %s · %.1f mm today", snap.LastRainLabel, total)
		}
		cs.PrimaryMetricLabel = "Now"
		cs.PrimaryMetricValue = "Eased"

	case snap.NextWetChance > 0 || snap.NextHeavyRainChance > 0:
		// Timing, odds and amounts all come from one forecast window: the heavy
		// one when it triggered the watch, otherwise the first wet one.
		chance, rng, start := snap.NextWetChance, snap.NextWetRange, snap.NextWetStartLabel
		heavy := snap.NextWetMinMM >= 5
		if snap.NextHeavyRainChance > 0 {
			chance, rng, start, heavy = snap.NextHeavyRainChance, snap.NextHeavyRainRange, snap.NextHeavyRainStartLabel, true
		}
		when := "this hour"
		if start != "" {
			when = "from " + start
		}
		cs.SFSymbol = "cloud.rain.fill"
		cs.Headline = "Rain likely " + when
		if heavy {
			cs.SFSymbol = "cloud.heavyrain.fill"
			cs.Headline = "Heavy rain " + when
		}
		cs.Subtitle = fmt.Sprintf("%d%% chance", chance)
		if rng != "" {
			cs.Subtitle += " · " + strings.Replace(rng, "mm", " mm", 1) + " forecast"
		}
		cs.PrimaryMetricLabel = "Chance"
		cs.PrimaryMetricValue = fmt.Sprintf("%d%%", chance)
		lbl := fmt.Sprintf("Rain chance %d%%", chance)
		frac := clamp(float64(chance)/100.0, 0.05, 1.0)
		cs.ScaleLabel = &lbl
		cs.ScaleFraction = &frac

	case snap.RecentRainMM == nil:
		// No fresh gauge readings, such as when the station is offline; a
		// daily total alone doesn't show it is dry now.
		cs.SFSymbol = "cloud.fill"
		cs.Headline = "Rain Watch"
		cs.Subtitle = "Waiting for station data"
		cs.PrimaryMetricLabel = "Now"
		cs.PrimaryMetricValue = "–"

	case total == 0 && snap.LastRainAt == nil:
		// A manual pin on a dry day. Forecast coverage may be partial, so make
		// no claim about the hours ahead.
		cs.SFSymbol = "cloud.fill"
		cs.Headline = "Dry now"
		cs.Subtitle = "No rain recorded today"
		cs.PrimaryMetricLabel = "Now"
		cs.PrimaryMetricValue = "Dry"

	default:
		cs.SFSymbol = "cloud.fill"
		cs.Headline = "Rain has stopped"
		cs.Subtitle = fmt.Sprintf("%.1f mm today", total)
		if snap.LastRainLabel != "" {
			cs.Subtitle = fmt.Sprintf("Last rain %s · %.1f mm today", snap.LastRainLabel, total)
		}
		cs.PrimaryMetricLabel = "Now"
		cs.PrimaryMetricValue = "Dry"
	}
	return cs
}
