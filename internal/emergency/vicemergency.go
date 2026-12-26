package emergency

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/htmlutil"
	"github.com/lox/wandiweather/internal/httputil"
)

const (
	eventsURL = "https://emergency.vic.gov.au/public/events-geojson.json"

	// Default radius in km to search for alerts around Wandiligong
	// 15km covers the immediate valley (Wandiligong, Bright, Harrietville)
	DefaultRadiusKM = 15.0

	// MaxWatchRadiusKM is the maximum radius persisted for user-configurable
	// Live Activity watches (15 / 25 / 50 km).
	MaxWatchRadiusKM = 50.0
)

// Persisted and exposed in /api/widget. New codes must not renumber existing levels.
const (
	SeverityEmergency = iota
	SeverityWatchAct
	SeverityAdvice
	SeverityCommunity
	SeverityUnknown
	SeverityWarning
)

// Alert represents a processed emergency alert relevant to our location.
type Alert struct {
	ID          string
	Category    string // e.g., "Fire", "Met", "Flood"
	SubCategory string // e.g., "Bushfire", "Extreme Heat"
	Name        string // e.g., "Emergency Warning", "Watch & Act"
	Status      string // e.g., "Going", "Under Control"
	Location    string
	Distance    float64 // km from Wandiligong
	Severity    int
	Created     time.Time
	Updated     time.Time
	Headline    string
	Body        string
	Text        string
	URL         string
	Lat         float64
	Lon         float64
}

// Feed holds filtered local emergency alerts and district fire danger forecasts
// extracted from a single VicEmergency GeoJSON fetch.
type Feed struct {
	Alerts     []Alert
	FireDanger []FireDangerForecast
	Shadow     []Decision `json:"-"`
}

// Client fetches VicEmergency alerts and fire danger ratings from events-geojson.json.
type Client struct {
	httpClient   *http.Client
	eventsURL    string
	centerLat    float64
	centerLon    float64
	radiusKM     float64
	fireDistrict string
	loc          *time.Location
}

// NewClient creates a new VicEmergency client centered on a location and fire district.
func NewClient(lat, lon, radiusKM float64, fireDistrict string, loc *time.Location) *Client {
	if fireDistrict == "" {
		fireDistrict = DefaultFireDistrict
	}
	if loc == nil {
		loc = melbourneLocation()
	}
	return &Client{
		httpClient:   httputil.NewClient(),
		eventsURL:    eventsURL,
		centerLat:    lat,
		centerLon:    lon,
		radiusKM:     radiusKM,
		fireDistrict: fireDistrict,
		loc:          loc,
	}
}

// Fetch retrieves fresh alerts and district fire danger forecasts from VicEmergency.
func (c *Client) Fetch(ctx context.Context) (*Feed, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", c.eventsURL, nil)
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}
	req.Header.Set("User-Agent", "WandiWeather/1.0 (weather site for Wandiligong)")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch events: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("unexpected status: %d", resp.StatusCode)
	}

	var geoJSON GeoJSON
	if err := json.NewDecoder(resp.Body).Decode(&geoJSON); err != nil {
		return nil, fmt.Errorf("decode geojson: %w", err)
	}

	alerts := c.filterAlerts(geoJSON.Features)
	return &Feed{
		Alerts:     alerts,
		Shadow:     c.shadow(geoJSON.Features, alerts),
		FireDanger: extractFireDanger(geoJSON.Properties, c.fireDistrict, c.loc),
	}, nil
}

// District bans come from conditions, never a marker or warning polygon.
func (p Properties) candidate() bool {
	return (p.FeedType == "warning" || p.FeedType == "incident") && p.SourceFeed != "cfa-fdrtfb" && !strings.EqualFold(p.Category2, "Total Fire Ban")
}

func (p Properties) alertID() string {
	if p.ID != "" {
		return string(p.ID)
	}
	return string(p.SourceID)
}

// filterAlerts processes GeoJSON features and returns relevant alerts.
func (c *Client) filterAlerts(features []Feature) []Alert {
	var alerts []Alert
	seen := make(map[string]bool)

	for _, f := range features {
		if !f.Properties.candidate() {
			continue
		}

		// Skip if already seen (dedupe by ID)
		id := f.Properties.alertID()
		if seen[id] {
			continue
		}

		// Get coordinates
		lat, lon := extractCoordinates(f.Geometry)
		if lat == 0 && lon == 0 {
			continue
		}

		// Calculate distance
		dist := haversine(c.centerLat, c.centerLon, lat, lon)

		// Strict radius filter - only show truly local alerts
		if dist > c.radiusKM {
			continue
		}

		seen[id] = true

		alert := Alert{
			ID:          id,
			Category:    f.Properties.Category1,
			SubCategory: f.Properties.Category2,
			Name:        f.Properties.Name,
			Status:      f.Properties.Status,
			Location:    f.Properties.Location,
			Distance:    dist,
			Severity:    parseSeverity(f.Properties.Name, f.Properties.SourceTitle),
			Headline:    f.Properties.WebHeadline,
			Body:        htmlutil.ToText(f.Properties.WebBody),
			Text:        f.Properties.Text,
			URL:         buildURL(id),
			Lat:         lat,
			Lon:         lon,
		}

		if alert.Severity == SeverityWarning && (alert.Name == "" || strings.EqualFold(alert.Name, "Warning")) && f.Properties.SourceTitle != "" {
			alert.Name = f.Properties.SourceTitle
		}
		if t, err := time.Parse(time.RFC3339, f.Properties.Created); err == nil {
			alert.Created = t
		}
		if t, err := time.Parse(time.RFC3339, f.Properties.Updated); err == nil {
			alert.Updated = t
		}

		alerts = append(alerts, alert)
	}

	// Store every issue so a later poll can correct a missing issue time.
	// CurrentAlerts selects the visible issues after those corrections land.
	return alerts
}

var bomBulletin = regexp.MustCompile(`^(IDV[0-9]{5})/[^/]+$`)

// A new BOM issue has a new VicEmergency ID. IDV21037 is a single severe
// weather bulletin whose districts can change. Other products can carry
// simultaneous warnings for distinct locations (e.g. marine wind zones).
func (a Alert) bulletinKey() string {
	if a.Category != "Met" || a.Status != "Warning" || a.Created.IsZero() {
		return ""
	}
	m := bomBulletin.FindStringSubmatch(a.ID)
	if m == nil {
		return ""
	}
	if m[1] == "IDV21037" {
		return m[1]
	}
	if a.Location == "" || a.Name == "" {
		return ""
	}
	return m[1] + "/" + a.Location + "/" + a.Name
}

// CurrentAlerts removes older issues in place, both within a poll and across
// the store's freshness window. Never use arrival order to infer supersession.
func CurrentAlerts(alerts []Alert) []Alert {
	latest := make(map[string]time.Time)
	for _, a := range alerts {
		if key := a.bulletinKey(); key != "" && a.Created.After(latest[key]) {
			latest[key] = a.Created
		}
	}
	alerts = slices.DeleteFunc(alerts, func(a Alert) bool {
		issued, ok := latest[a.bulletinKey()]
		return ok && a.Created.Before(issued)
	})
	// Keep issuer warnings prominent, behind explicit Watch and Act alerts.
	sort.Slice(alerts, func(i, j int) bool {
		if alerts[i].IsUrgent() != alerts[j].IsUrgent() {
			return alerts[i].IsUrgent()
		}
		if alerts[i].Severity != alerts[j].Severity {
			return alerts[i].Severity < alerts[j].Severity
		}
		return alerts[i].Distance < alerts[j].Distance
	})

	return alerts
}

var emergencyWarning = regexp.MustCompile(`\bemergency\b`)
var watchAndAct = regexp.MustCompile(`(?i)\bwatch(?:\s*&\s*|\s+and\s+)act\b`)

// parseSeverity maps alert names to severity levels.
func parseSeverity(name, sourceTitle string) int {
	check := strings.ToLower(name + " " + sourceTitle)
	switch {
	case emergencyWarning.MatchString(check):
		return SeverityEmergency
	case watchAndAct.MatchString(name) || watchAndAct.MatchString(sourceTitle):
		return SeverityWatchAct
	case strings.Contains(check, "warning"):
		return SeverityWarning
	case strings.Contains(check, "advice"):
		return SeverityAdvice
	case strings.Contains(check, "community"):
		return SeverityCommunity
	default:
		return SeverityUnknown
	}
}

// buildURL constructs the VicEmergency detail URL for an alert.
func buildURL(id string) string {
	if id == "" {
		return "https://emergency.vic.gov.au"
	}
	return fmt.Sprintf("https://emergency.vic.gov.au/respond/#!/warning/%s/moreinfo", id)
}

// haversine calculates the distance in km between two coordinates.
func haversine(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371 // Earth radius in km

	dLat := (lat2 - lat1) * math.Pi / 180
	dLon := (lon2 - lon1) * math.Pi / 180

	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180)*math.Cos(lat2*math.Pi/180)*
			math.Sin(dLon/2)*math.Sin(dLon/2)

	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))

	return R * c
}

// extractCoordinates gets the first point coordinates from geometry.
func extractCoordinates(g *Geometry) (lat, lon float64) {
	if g == nil {
		return 0, 0
	}

	switch g.Type {
	case "Point":
		var point Coords
		if json.Unmarshal(g.Coordinates, &point) == nil && len(point) >= 2 {
			// GeoJSON is [lon, lat]
			return point[1], point[0]
		}
	case "GeometryCollection":
		for _, geom := range g.Geometries {
			if lat, lon := extractCoordinates(&geom); lat != 0 || lon != 0 {
				return lat, lon
			}
		}
	}
	return 0, 0
}

// SeverityName returns a human-readable severity label.
func (a Alert) SeverityName() string {
	switch a.Severity {
	case SeverityEmergency:
		return "Emergency Warning"
	case SeverityWatchAct:
		return "Watch and Act"
	case SeverityWarning:
		if a.Name != "" {
			return a.Name
		}
		return "Warning"
	case SeverityAdvice:
		return "Advice"
	case SeverityCommunity:
		return "Community Information"
	default:
		return "Alert"
	}
}

// SeverityClass returns a CSS class for styling.
func (a Alert) SeverityClass() string {
	switch a.Severity {
	case SeverityEmergency:
		return "alert-emergency"
	case SeverityWatchAct:
		return "alert-watch"
	case SeverityAdvice:
		return "alert-advice"
	default:
		return "alert-info"
	}
}

// IsUrgent keeps warnings visible without assigning an Australian Warning System level.
func (a Alert) IsUrgent() bool {
	return a.Severity <= SeverityWatchAct || a.Severity == SeverityWarning
}
