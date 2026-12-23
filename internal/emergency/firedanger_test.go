package emergency

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestClient_FetchFromGeoJSON(t *testing.T) {
	// Realistic VicEmergency events-geojson.json payload:
	// - Mallee has a Total Fire Ban, North East does not
	// - Central has "NO FORECAST" (normalizes to "NO RATING")
	// - Includes a cfa-fdrtfb district feature right at Wandiligong coordinates (must not leak into Alerts)
	// - Includes one nearby bushfire warning within radius
	const payload = `{
		"type": "FeatureCollection",
		"properties": {
			"lastUpdated": "2026-12-03T11:29:00.359Z",
			"conditions": {
				"fdr": {
					"Central": "NO FORECAST",
					"Mallee": "EXTREME",
					"North East": "HIGH"
				},
				"tfb": {
					"Central": "NO - RESTRICTIONS MAY APPLY",
					"Mallee": "YES - TOTAL FIRE BAN IN FORCE",
					"North East": "NO - RESTRICTIONS MAY APPLY"
				},
				"forecasts": [
					{
						"date": "2026-12-03T13:00:00.000Z",
						"fdr": {
							"Central": "NO FORECAST",
							"Mallee": "HIGH",
							"North East": "MODERATE"
						},
						"tfb": {
							"Central": "NO - RESTRICTIONS MAY APPLY",
							"Mallee": "NO - RESTRICTIONS MAY APPLY",
							"North East": "NO - RESTRICTIONS MAY APPLY"
						}
					},
					{
						"date": "2026-12-02T13:00:00.000Z",
						"fdr": {
							"Central": "NO FORECAST",
							"Mallee": "EXTREME",
							"North East": "HIGH"
						},
						"tfb": {
							"Central": "NO - RESTRICTIONS MAY APPLY",
							"Mallee": "YES - TOTAL FIRE BAN IN FORCE",
							"North East": "NO - RESTRICTIONS MAY APPLY"
						}
					}
				]
			}
		},
		"features": [
			{
				"type": "Feature",
				"geometry": {
					"type": "GeometryCollection",
					"geometries": [
						{"type": "Point", "coordinates": [146.977, -36.794]}
					]
				},
				"properties": {
					"feedType": "incident",
					"sourceOrg": "VIC/CFA",
					"sourceFeed": "cfa-fdrtfb",
					"id": "tfb/North East/03-12-2026",
					"category1": "Fire",
					"category2": "Total Fire Ban",
					"location": "North East",
					"status": "TOTAL FIRE BAN IN FORCE"
				}
			},
			{
				"type": "Feature",
				"geometry": {
					"type": "GeometryCollection",
					"geometries": [
						{
							"type": "Polygon",
							"coordinates": [[[146.955, -36.725], [146.965, -36.725], [146.965, -36.735], [146.955, -36.725]]]
						},
						{
							"type": "Point",
							"coordinates": [146.960, -36.730]
						}
					]
				},
				"properties": {
					"feedType": "warning",
					"sourceOrg": "VIC/CFA",
					"sourceId": 987654,
					"sourceFeed": "cop-cap",
					"id": "warn-123",
					"category1": "Fire",
					"category2": "Bushfire",
					"name": "Watch and Act",
					"status": "Going",
					"location": "Bright",
					"size": "10 ha",
					"sizeFmt": ["10 ha", "Small"]
				}
			}
		]
	}`

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(payload))
	}))
	defer srv.Close()

	melb, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}

	// North East: HIGH, no TFB; dates converted to Melbourne calendar days and sorted ascending.
	neClient := NewClient(-36.794, 146.977, DefaultRadiusKM, "North East", melb)
	neClient.eventsURL = srv.URL

	feed, err := neClient.Fetch(context.Background())
	if err != nil {
		t.Fatalf("Fetch failed: %v", err)
	}

	if len(feed.Alerts) != 1 || feed.Alerts[0].ID != "warn-123" {
		t.Fatalf("Alerts = %+v, want only warn-123 (cfa-fdrtfb must be excluded)", feed.Alerts)
	}
	if len(feed.Shadow) != 1 || feed.Shadow[0].ID != "warn-123" || feed.Shadow[0].Scope != "regional" || feed.Shadow[0].Name != "Watch and Act" || feed.Shadow[0].Hazard != "Bushfire" {
		t.Fatalf("shadow should exclude district bans and use the fire polygon, got %+v", feed.Shadow)
	}

	if len(feed.FireDanger) != 2 {
		t.Fatalf("len(FireDanger) = %d, want 2", len(feed.FireDanger))
	}
	if got := feed.FireDanger[0]; got.Date.Format("2006-01-02") != "2026-12-03" || got.Rating != RatingHigh || got.TotalFireBan || got.District != "North East" {
		t.Errorf("FireDanger[0] = %+v, want 2026-12-03 HIGH TFB=false North East", got)
	}
	if got := feed.FireDanger[1]; got.Date.Format("2006-01-02") != "2026-12-04" || got.Rating != RatingModerate || got.TotalFireBan {
		t.Errorf("FireDanger[1] = %+v, want 2026-12-04 MODERATE TFB=false", got)
	}

	// Mallee: EXTREME with TFB=true on 2026-12-03, HIGH with TFB=false on 2026-12-04.
	malleeClient := NewClient(-36.794, 146.977, DefaultRadiusKM, "Mallee", melb)
	malleeClient.eventsURL = srv.URL
	malleeFeed, err := malleeClient.Fetch(context.Background())
	if err != nil {
		t.Fatalf("Mallee Fetch failed: %v", err)
	}
	if !malleeFeed.FireDanger[0].TotalFireBan || malleeFeed.FireDanger[0].Rating != RatingExtreme {
		t.Errorf("Mallee[0] = %+v, want EXTREME TFB=true", malleeFeed.FireDanger[0])
	}
	if malleeFeed.FireDanger[1].TotalFireBan {
		t.Errorf("Mallee[1] = %+v, want TFB=false", malleeFeed.FireDanger[1])
	}

	// Central: "NO FORECAST" normalizes to RatingNone ("NO RATING"); nil loc defaults to Melbourne.
	centralClient := NewClient(-36.794, 146.977, DefaultRadiusKM, "Central", nil)
	centralClient.eventsURL = srv.URL
	centralFeed, err := centralClient.Fetch(context.Background())
	if err != nil {
		t.Fatalf("Central Fetch failed: %v", err)
	}
	if centralFeed.FireDanger[0].Rating != RatingNone || centralFeed.FireDanger[0].TotalFireBan {
		t.Errorf("Central[0] = %+v, want NO RATING TFB=false", centralFeed.FireDanger[0])
	}
}

func TestExtractFireDanger_EdgeCases(t *testing.T) {
	melb, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}

	t.Run("AEST winter UTC midnight converts to Melbourne calendar date", func(t *testing.T) {
		props := GeoJSONProperties{
			Conditions: &Conditions{
				Forecasts: []ConditionForecast{
					{
						// 2026-07-14T14:00:00Z == 2026-07-15 00:00:00 AEST (+10:00)
						Date: "2026-07-14T14:00:00.000Z",
						FDR:  map[string]string{"North East": "NO FORECAST"},
						TFB:  map[string]string{"North East": "NO - CAN I OR CAN'T I?"},
					},
				},
			},
		}
		got := extractFireDanger(props, "North East", melb)
		if len(got) != 1 || got[0].Date.Format("2006-01-02") != "2026-07-15" || got[0].Rating != RatingNone || got[0].TotalFireBan {
			t.Fatalf("got = %+v, want 2026-07-15 NO RATING TFB=false", got)
		}
	})

	t.Run("falls back to top-level conditions when forecasts array is empty", func(t *testing.T) {
		props := GeoJSONProperties{
			LastUpdated: "2026-01-27T01:00:00.000Z", // 2026-01-27 12:00 AEDT
			Conditions: &Conditions{
				FDR: map[string]string{"North East": "CATASTROPHIC"},
				TFB: map[string]string{"North East": "YES - TOTAL FIRE BAN IN FORCE"},
			},
		}
		got := extractFireDanger(props, "North East", melb)
		if len(got) != 1 || got[0].Date.Format("2006-01-02") != "2026-01-27" || got[0].Rating != RatingCatastrophic || !got[0].TotalFireBan {
			t.Fatalf("got = %+v, want 2026-01-27 CATASTROPHIC TFB=true", got)
		}
	})
}
