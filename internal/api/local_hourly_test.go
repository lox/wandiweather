package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"html"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

func TestLocalHourlyResponses(t *testing.T) {
	t.Setenv("DISABLE_LOCAL_HOURLY", "")
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	s := store.New(db, loc)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertStation(models.Station{StationID: "primary", IsPrimary: true, Active: true}); err != nil {
		t.Fatal(err)
	}
	issue := time.Date(2026, 12, 7, 11, 0, 0, 0, loc) // 00 UTC, a rain window boundary
	for days := 3; days >= 0; days-- {
		at := issue.AddDate(0, 0, -days)
		for i := range 3 {
			target := at.Add(time.Duration(i) * time.Hour)
			if days > 0 || i == 0 {
				v := 12
				if days == 0 {
					v = 16
				}
				if _, err := db.Exec(`INSERT INTO observations(station_id,observed_at,created_at,temp,qc_status,raw_json,obs_type) VALUES ('primary',?,?,?,1,'{}','instant')`, target.UTC(), target.UTC(), v); err != nil {
					t.Fatal(err)
				}
			}
			for source, temp := range map[string]float64{models.SourceOpenMeteoECMWF: 10, models.SourceOpenMeteoUKMO: 14} {
				if days == 0 && source == models.SourceOpenMeteoUKMO {
					if i == 2 {
						continue
					}
					if i == 1 {
						temp = 12
					}
				}
				period := models.ForecastPeriod{
					Source: source, Period: "hourly", FetchedAt: at.Add(-time.Minute).UTC(), ValidDate: at,
					PeriodStart: target.UTC(), PeriodEnd: target.Add(time.Hour).UTC(),
					LocationID: sql.NullString{String: models.LocationWandiligong, Valid: true}, RawPeriodKey: target.String(),
				}
				for metric, val := range map[string]float64{models.ForecastMetricTemperature: temp, models.ForecastMetricFeelsLike: temp - 2, models.ForecastMetricPrecipChance: 70, models.ForecastMetricDewpoint: temp, models.ForecastMetricHumidity: 100} {
					unit := models.ForecastUnitCelsius
					if metric == models.ForecastMetricPrecipChance || metric == models.ForecastMetricHumidity {
						unit = models.ForecastUnitPercent
					}
					period.Components = append(period.Components, models.ForecastComponent{Metric: metric, Value: sql.NullFloat64{Float64: val, Valid: true}, Unit: sql.NullString{String: unit, Valid: true}})
				}
				if err := s.InsertForecastPeriod(period); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
	srv := NewServer(s, "", loc, nil, t.TempDir())
	srv.now = func() time.Time { return issue.UTC() }
	get := func(path string) string {
		t.Helper()
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	if _, err := srv.BuildPushSnapshot(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	srv.Handler().ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(ctx, "GET", "/api/hourly", nil))
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM displayed_hourly_temperatures`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("internal or cancelled reads recorded %d: %v", n, err)
	}
	// Calibrated 12 and 10, plus three quarters of the 4 degree residual.
	for _, path := range []string{"/api/hourly", "/api/widget"} {
		var resp struct{ Hours, Hourly []HourlyForecastPoint }
		if err := json.Unmarshal([]byte(get(path)), &resp); err != nil {
			t.Fatal(err)
		}
		points := append(resp.Hours, resp.Hourly...)
		if len(points) != 3 || points[1].Dewpoint == nil || *points[1].Dewpoint != 14 {
			t.Fatalf("%s: saturated air must have dew point equal to temperature", path)
		}
		if len(points) != 3 || *points[1].Temp != 14 || *points[1].FeelsLike != 12 || *points[1].PrecipChance != 70 || points[1].PrecipWindowHours != 3 || points[1].TempSource != "local_blend" || points[2].TempSource != "" || *points[2].Temp != 10 || *points[2].FeelsLike != 8 {
			t.Fatalf("%s: %s", path, get(path))
		}
	}
	if body := html.UnescapeString(get("/partials/hourly")); !strings.Contains(body, "Local blend + ECMWF · 10:59 AM") {
		t.Fatalf("missing mixed forecast label: %s", body)
	}
	if err := db.QueryRow(`SELECT count(*) FROM displayed_hourly_temperatures WHERE ecmwf=10 AND ((displayed=14 AND blended) OR (displayed=10 AND NOT blended))`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("recorded %d: %v", n, err)
	}
	t.Setenv("DISABLE_LOCAL_HOURLY", "1")
	srv = NewServer(s, "", loc, nil, t.TempDir())
	srv.now = func() time.Time { return issue }
	if strings.Contains(get("/api/hourly"), "local_blend") || strings.Contains(get("/partials/hourly"), "Local blend") {
		t.Fatal("rollback still blending")
	}
	t.Setenv("DISABLE_LOCAL_HOURLY", "")
	if _, err := db.Exec(`DELETE FROM forecast_periods WHERE source=? AND fetched_at>=?`, models.SourceOpenMeteoUKMO, issue.Add(-time.Hour).UTC()); err != nil {
		t.Fatal(err)
	}
	srv = NewServer(s, "", loc, nil, t.TempDir())
	srv.now = func() time.Time { return issue }
	if strings.Contains(get("/api/hourly"), "local_blend") {
		t.Fatal("used stale UKMO")
	}
}
