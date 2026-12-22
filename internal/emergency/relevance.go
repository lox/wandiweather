package emergency

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/lox/wandiweather/internal/models"
	"github.com/peterstace/simplefeatures/geom"
)

// Decision compares one issuer feature with the live ingestion result. A nil
// LiveKM means no alert with this ID survived the live marker filter.
type Decision struct {
	ID          string   `json:"id"`
	Hazard      string   `json:"hazard"`
	Status      string   `json:"status"`
	Action      string   `json:"action,omitempty"`
	Name        string   `json:"name,omitempty"`
	CAPSeverity string   `json:"cap_severity,omitempty"`
	Response    string   `json:"response,omitempty"`
	Scope       string   `json:"scope"`
	Reason      string   `json:"reason"`
	Review      string   `json:"review,omitempty"`
	DistanceKM  *float64 `json:"distance_km,omitempty"`
	LiveKM      *float64 `json:"live_km"`
	LiveLevel   string   `json:"live_level,omitempty"`
}

func (c *Client) shadow(features []Feature, live []Alert) []Decision {
	byID := make(map[string]Alert, len(live))
	for _, a := range live {
		byID[a.ID] = a
	}
	var decisions []Decision
	for _, f := range features {
		p := f.Properties
		if !p.candidate() {
			continue
		}
		d := Decision{
			ID: p.alertID(), Hazard: cmp.Or(p.SourceTitle, p.Category2, p.Name, p.Category1),
			Name: p.Name, Status: p.Status, Action: p.Action,
		}
		if p.CAP != nil {
			d.Hazard = cmp.Or(p.CAP.Event, d.Hazard)
			d.CAPSeverity, d.Response = p.CAP.Severity, p.CAP.ResponseType
		}
		if a, ok := byID[d.ID]; ok {
			d.LiveKM = &a.Distance
			d.LiveLevel = a.SeverityName()
		}
		var footprint coverage
		footprint.inspect(f.Geometry, c.centerLon, c.centerLat)
		switch {
		case footprint.inside:
			d.Scope, d.Reason = "local", "station in affected area"
			if restriction := outsideRestriction(p); restriction != "" {
				d.Scope, d.Reason = "regional", "station in affected area; "+restriction
				if strings.HasSuffix(strings.TrimSpace(p.WebHeadline), "...") {
					d.Review = "truncated excerpt; verify full BOM bulletin before changing delivery"
				}
			}
		case footprint.invalid:
			d.Scope, d.Reason = "local", "uncertain geometry; keep visible"
		case footprint.area:
			d.Scope, d.Reason = "regional", "station outside affected area"
		case footprint.points == 1 && p.pointIncident():
			km := haversine(c.centerLat, c.centerLon, footprint.point.Y, footprint.point.X)
			d.DistanceKM = &km
			d.Scope, d.Reason = "nearby", "point incident within watch radius"
			if km > c.radiusKM {
				continue
			}
		default:
			d.Scope, d.Reason = "local", "no reliable warning area; keep visible"
		}
		decisions = append(decisions, d)
	}
	return decisions
}

func (p Properties) pointIncident() bool {
	// BOM warnings can be tagged as incidents, with a point for the map label.
	if p.FeedType != "incident" || p.CAP != nil || p.Action != "" || strings.EqualFold(p.SourceOrg, "AU/BOM") {
		return false
	}
	labels := strings.ToLower(strings.Join([]string{p.Name, p.Status, p.SourceTitle, p.Category2}, " "))
	return !strings.Contains(labels, "warning") && !strings.Contains(labels, "watch") && !strings.Contains(labels, "advice") && !strings.Contains(labels, "emergency")
}

type coverage struct {
	area, inside, invalid bool
	points                int
	point                 geom.XY
}

// A valid hit is positive evidence even when another polygon is broken. Only
// infer exclusion if every area is usable. Intersects includes ring boundaries.
func (a *coverage) inspect(g *Geometry, lon, lat float64) {
	if g == nil {
		a.invalid = true
		return
	}
	if g.Type == "GeometryCollection" {
		if len(g.Geometries) == 0 {
			a.invalid = true
		}
		for i := range g.Geometries {
			a.inspect(&g.Geometries[i], lon, lat)
		}
		return
	}
	if g.Type != "Point" && g.Type != "Polygon" && g.Type != "MultiPolygon" || bytes.Contains(g.Coordinates, []byte("null")) {
		a.invalid = true
		return
	}
	raw, err := json.Marshal(g)
	if err != nil {
		a.invalid = true
		return
	}
	shape, err := geom.UnmarshalGeoJSON(raw)
	if err != nil {
		a.invalid = true
		return
	}
	lo, hi, ok := shape.Envelope().MinMaxXYs()
	// Reject empty, swapped and placeholder coordinates from this Australian feed.
	if !ok || lo.X < 110 || hi.X > 155 || lo.Y < -45 || hi.Y > -9 {
		a.invalid = true
		return
	}
	if g.Type == "Point" {
		a.points++
		a.point = lo
		return
	}
	a.area = true
	station := geom.NewPointXY(lon, lat).AsGeometry()
	for _, polygon := range shape.Dump() {
		if polygon.IsEmpty() {
			a.invalid = true
		} else if geom.Intersects(polygon, station) {
			a.inside = true
		}
	}
}

// Match whole, single-hazard BOM statements. An isolated altitude in a gust
// report or a list of example towns cannot rule out impacts in the valley.
var alpineWinds = regexp.MustCompile(`(?i)^damaging winds(?: averaging \d+ to \d+ km/h with peak gusts up to \d+ km/h)? ` +
	`are possible over alpine peaks above (\d,?\d{3}) (?:metres|m)(?: this morning)?(?:, and are expected to ease during the afternoon)?\.` +
	`(?: Locations which may be affected include (?-i:[A-Z][a-z]+(?:,? (?:and )?[A-Z][a-z]+)*))?\.?` +
	`(?: Sustained winds of \d+ ?km/h and a gust of \d+(?:\.\.\.)?)?$`)
var otherCatchment = regexp.MustCompile(`(?i)^(?:(?:minor|moderate|major) )?flood warning for (?:the )?(Yarra|Barwon|Glenelg) River catchment$`)

func outsideRestriction(p Properties) string {
	if p.SourceOrg != "AU/BOM" || p.Status != "Warning" || p.Action != "" || p.CAP != nil || p.SourceTitle != "" && p.SourceTitle != p.Name {
		return ""
	}
	headline := strings.Join(strings.Fields(p.WebHeadline), " ")
	if strings.Contains(strings.ToLower(p.Location+" "+headline), "wandiligong") {
		return ""
	}
	if (p.WebBody != "" && strings.Join(strings.Fields(p.WebBody), " ") != headline) || p.Text != "" {
		return ""
	}
	if m := otherCatchment.FindStringSubmatch(p.Name); m != nil && (headline == "" || strings.EqualFold(headline, p.Name)) {
		if p.Location != "" && !strings.EqualFold(p.Location, m[1]+" River Catchment") {
			return ""
		}
		return m[1] + " River catchment only, outside Ovens"
	}
	if !strings.EqualFold(p.Name, "Severe Weather Warning for DAMAGING WINDS") {
		return ""
	}
	m := alpineWinds.FindStringSubmatch(headline)
	if m == nil {
		return ""
	}
	limit, err := strconv.Atoi(strings.ReplaceAll(m[1], ",", ""))
	if err != nil || limit <= models.WandiligongElevationM || limit > 2228 {
		return ""
	}
	return fmt.Sprintf("alpine peaks above %d m; station %d m", limit, models.WandiligongElevationM)
}
