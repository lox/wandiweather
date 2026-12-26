package emergency

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWarningShadow(t *testing.T) {
	const shell = `[[146,-38],[148,-38],[148,-36],[146,-36],[146,-38]]`
	const hole = `[[146.5,-37],[147,-37],[147,-36.5],[146.5,-36.5],[146.5,-37]]`
	const area = `{"type":"Polygon","coordinates":[` + shell + `]}`
	const marker = `{"type":"Point","coordinates":[146.977,-36.704]}`
	const far = `{"type":"Point","coordinates":[145,-38]}`
	const wind = "Severe Weather Warning for DAMAGING WINDS"
	const alpine = "DAMAGING WINDS are possible over alpine peaks above 1,500 metres this morning."
	c := NewClient(-36.794, 146.977, MaxWatchRadiusKM, "", nil)
	for _, tt := range []struct {
		name, geometry, kind, title, headline, want string
		live                                        bool
	}{
		{"fire beyond marker cutoff", `{"type":"GeometryCollection","geometries":[` + far + `,` + area + `]}`, "warning", "Emergency Warning", "Bushfire - leave now", "local", false},
		{"storm without marker", `{"type":"MultiPolygon","coordinates":[[` + shell + `]]}`, "warning", "Severe Thunderstorm Warning", "", "local", false},
		{"empty member beside exclusion", `{"type":"MultiPolygon","coordinates":[[],[` + shell + `,` + hole + `]]}`, "warning", "Emergency Warning", "", "local", false},
		{"empty member beside hit", `{"type":"MultiPolygon","coordinates":[[],[` + shell + `]]}`, "incident", wind, alpine, "regional", false},
		{"excluded despite marker", `{"type":"GeometryCollection","geometries":[` + marker + `,{"type":"Polygon","coordinates":[` + shell + `,` + hole + `]}]}`, "warning", "Watch & Act", "", "regional", true},
		{"nearby fire", marker, "incident", "Bushfire", "", "nearby", true},
		{"distant fire", far, "incident", "Bushfire", "", "", false},
		{"edge", `{"type":"Polygon","coordinates":[[[146.977,-37],[148,-37],[148,-36],[146.977,-36],[146.977,-37]]]}`, "warning", "Emergency Warning", "", "local", false},
		{"null ordinate", `{"type":"Polygon","coordinates":[[[144,-38],[145,null],[144,-37],[144,-38]]]}`, "warning", "Emergency Warning", "", "local", false},
		{"warning marker alone", far, "warning", "Emergency Warning", "", "local", false},
		{"missing area", `null`, "warning", "Watch and Act", "", "local", false},
		{"broken area beside exclusion", `{"type":"GeometryCollection","geometries":[{"type":"Polygon","coordinates":[` + shell + `,` + hole + `]},{"type":"Polygon","coordinates":[[[147,-36],[147,-36]]]}]}`, "warning", "Emergency Warning", "", "local", false},
		{"bow tie", `{"type":"Polygon","coordinates":[[[144,-38],[145,-37],[144,-37],[145,-38],[144,-38]]]}`, "warning", "Emergency Warning", "", "local", false},
		{"alpine only", area, "incident", wind, alpine, "regional", false},
		{"town explicitly named", area, "incident", wind, alpine + " Locations which may be affected include Wandiligong.", "local", false},
		{"observed gust", area, "incident", wind, "A gust was recorded above 1500 metres.", "local", false},
		{"conflicting flood text", area, "warning", "Flood Warning for the Yarra River Catchment", "Ovens River also affected", "local", false},
		{"valley also affected", area, "incident", wind, alpine + " Damaging winds are also possible in the valleys.", "local", false},
		{"unrelated catchment", area, "warning", "Flood Warning for the Yarra River Catchment", "", "regional", false},
		{"local catchment", area, "warning", "Flood Warning for the Ovens River Catchment", "", "local", false},
		{"mixed catchment", area, "warning", "Flood Warning for the Yarra River Catchment and Ovens River", "", "local", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var f Feature
			if err := json.Unmarshal([]byte(`{"geometry":`+tt.geometry+`}`), &f); err != nil {
				t.Fatal(err)
			}
			f.Properties = Properties{ID: "test", FeedType: tt.kind, Name: tt.title, WebHeadline: tt.headline, Status: "Going"}
			if tt.title == wind || strings.HasPrefix(tt.title, "Flood Warning") {
				f.Properties.SourceOrg = "AU/BOM"
				f.Properties.Status = "Warning"
			}
			features := []Feature{f}
			live := c.filterAlerts(features)
			decisions := c.shadow(features, live)
			if tt.want == "" && len(decisions) == 0 {
				return
			}
			if len(decisions) != 1 {
				t.Fatalf("decisions: %+v", decisions)
			}
			d := decisions[0]
			if d.Scope != tt.want || d.Hazard != tt.title || d.Status != f.Properties.Status || d.Reason == "" || (d.LiveKM != nil) != tt.live {
				t.Fatalf("got %+v", d)
			}
			if tt.want == "nearby" && (d.DistanceKM == nil || *d.DistanceKM < 9.9 || *d.DistanceKM > 10.1) {
				t.Fatal("want 10 km incident")
			}
			if tt.want != "nearby" && d.DistanceKM != nil {
				t.Fatal("used marker for warning")
			}
		})
	}
}

func TestWarningShadowKeepsIssuerAction(t *testing.T) {
	const payload = `{"features":[
		{"properties":{"feedType":"incident","sourceId":"fire","name":"Emergency Warning","action":"Leave Now","cap":{"event":"Bushfire","severity":"Extreme","responseType":"Evacuate"}},"geometry":{"type":"Point","coordinates":[145,-38]}},
		{"properties":{"feedType":"incident","id":"wind","sourceOrg":"AU/BOM","name":"Severe Weather Warning for DAMAGING WINDS","status":"Warning","webHeadline":"DAMAGING WINDS averaging 65 to 80 km/h with peak gusts up to 110 km/h are possible over alpine peaks above 1500 metres this morning, and are expected to ease during the afternoon.\nLocations which may be affected include Falls Creek, Mt Hotham and Mt Buller.\nSustained winds of 90km/h and a gust of 1..."},"geometry":{"type":"GeometryCollection","geometries":[{"type":"Polygon","coordinates":[[[148,-36],[148,-36]]]},{"type":"Polygon","coordinates":[[[146,-37],[148,-37],[147,-36],[146,-37]]]},{"type":"Point","coordinates":[146.977,-36.757]}]}}
	]}`
	var feed GeoJSON
	if err := json.Unmarshal([]byte(payload), &feed); err != nil {
		t.Fatal(err)
	}
	c := NewClient(-36.794, 146.977, MaxWatchRadiusKM, "", nil)
	live := c.filterAlerts(feed.Features)
	d := c.shadow(feed.Features, live)
	const windTitle = "Severe Weather Warning for DAMAGING WINDS"
	if len(live) != 1 || live[0].ID != "wind" || live[0].SeverityName() != windTitle || !live[0].IsUrgent() || len(d) != 2 {
		t.Fatalf("live=%+v shadow=%+v", live, d)
	}
	if fire := d[0]; fire.ID != "fire" || fire.Scope != "local" || fire.Hazard != "Bushfire" || fire.Name != "Emergency Warning" || fire.Action != "Leave Now" || fire.Response != "Evacuate" || fire.CAPSeverity != "Extreme" {
		t.Fatalf("fire: %+v", fire)
	}
	if wind := d[1]; wind.Scope != "regional" || wind.Status != "Warning" || wind.Action != "" || wind.LiveLevel != windTitle || !strings.Contains(wind.Reason, "1500 m") || !strings.Contains(wind.Review, "truncated") {
		t.Fatalf("wind: %+v", wind)
	}
	feed.Features[1].Properties = Properties{FeedType: "warning", SourceOrg: "AU/BOM", Status: "Warning", Name: "Flood Warning for the Yarra River Catchment", Location: "Ovens River"}
	if got := c.shadow(feed.Features[1:], nil); len(got) != 1 || got[0].Scope != "local" {
		t.Fatalf("conflicting issuer location: %+v", got)
	}
}
