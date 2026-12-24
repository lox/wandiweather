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
						temp = 16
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
	// The corrected pair averages 13°, plus 3° of station adjustment. Only 14° is served.
	if err := db.QueryRow(`SELECT count(*) FROM displayed_hourly_temperatures WHERE (blended AND uncapped=16) OR (NOT blended AND uncapped IS NULL)`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("uncapped blend and raw fallback: %d: %v", n, err)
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

func TestHourlyPeakComparison(t *testing.T) {
	t.Parallel()
	issue := time.Date(2026, 12, 7, 14, 0, 0, 0, time.UTC)
	obs := []store.TemperatureReading{
		{ObservedAt: issue.Add(-5 * time.Minute), CreatedAt: issue, Temp: 28},
		{ObservedAt: issue, CreatedAt: issue.Add(time.Minute), Temp: 31}, // arrived too late
	}
	var checks []store.HourlyCheck
	for i, free := range []float64{32, 35, 31, 29, 26, 23} {
		at := issue.Add(time.Duration(i+1) * time.Hour)
		checks = append(checks, store.HourlyCheck{
			Issued: issue, Observed: sql.NullFloat64{Float64: 34, Valid: true},
			DisplayedTemperature: store.DisplayedTemperature{Target: at, Blended: true, ECMWF: 28, Displayed: min(32, free), Uncapped: &free},
		})
		for m := 0; m < 60; m += 15 {
			obs = append(obs, store.TemperatureReading{ObservedAt: at.Add(time.Duration(m) * time.Minute), Temp: 34})
		}
	}
	// The capped curve first hits 32° at 3 PM, but the uncapped peak is at 4 PM.
	days := summarizeHourly(time.UTC, checks, obs).Peaks[14]
	if len(days) != 1 || days[0].AtIssue == nil || *days[0].AtIssue != 28 || days[0].UncappedPeak == nil || *days[0].UncappedPeak != 35 {
		t.Fatalf("want a 28° baseline and 35° uncapped high: %+v", days)
	}
	checks[2].Uncapped = nil
	if days := summarizeHourly(time.UTC, checks, obs).Peaks[14]; len(days) != 1 || days[0].UncappedPeak != nil {
		t.Fatal("a partial uncapped curve must not count for or against the limit")
	}
}

func TestHourlyRainSummary(t *testing.T) {
	st, loc := newMelbourneStore(t)
	now := time.Date(2026, 12, 24, 7, 1, 0, 0, loc)
	hours := make([]omHour, 27)
	hours[0].chance = 12 // Only the last hour of the 5–8 am block is still visible.
	hours[1].chance = 8
	insertOpenMeteoHours(t, st, now, hours)
	srv := NewServer(st, "", loc, nil, t.TempDir())
	srv.SetNowFunc(func() time.Time { return now })
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/partials/hourly", nil))
	body := w.Body.String()
	if !strings.Contains(body, "Rain chance up to 12%") || !strings.Contains(body, "Now–8 AM · 12% chance of rain") {
		t.Error("hourly headline and first rain bar should both report 12%")
	}
	if strings.Contains(body, `class="hourly-rain-chip`) {
		t.Error("low chances should not trigger wet weather chips")
	}
}

func TestHourlyHistory(t *testing.T) {
	t.Parallel()
	st, loc := newMelbourneStore(t)
	now := time.Date(2026, 12, 12, 20, 30, 0, 0, loc)
	if err := st.UpsertStation(models.Station{StationID: "IWANDI25", ElevationTier: "valley_floor", Active: true, IsPrimary: true}); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertStation(models.Station{StationID: "IBRIGH180", ElevationTier: "valley_floor", Active: true}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertObservation(models.Observation{StationID: "IBRIGH180", ObservedAt: now, Temp: sql.NullFloat64{Float64: 26, Valid: true}}); err != nil {
		t.Fatal(err)
	}
	for age, temp := range map[int]float64{361: 42, 240: 39, 9: 21, 4: 20} {
		if err := st.InsertObservation(models.Observation{StationID: "IWANDI25", ObservedAt: now.Add(-time.Duration(age) * time.Minute), Temp: sql.NullFloat64{Float64: temp, Valid: true}}); err != nil {
			t.Fatal(err)
		}
	}
	hours := make([]omHour, 27)
	for i := range hours {
		hours[i].temp = 15
	}
	hours[0] = omHour{temp: 40, chance: 70} // Past temperature, still the current rain window.
	hours[24].temp = 37
	insertOpenMeteoHours(t, st, now, hours)
	srv := NewServer(st, "", loc, nil, t.TempDir())
	srv.SetNowFunc(func() time.Time { return now })
	card := func() string {
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/partials/hourly", nil))
		return w.Body.String()
	}
	body := card()
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/api/widget?hours=25&history=1", nil))
	var widget WidgetResponse
	if err := json.Unmarshal(w.Body.Bytes(), &widget); err != nil {
		t.Fatal(err)
	}
	if widget.HistoryGapSeconds != 600 {
		t.Fatalf("expected ten-minute freshness limit, got %ds", widget.HistoryGapSeconds)
	}
	if len(widget.History) != 3 || widget.History[0].Temp != 39 || widget.History[2].Temp != 20 || !widget.History[2].Time.Equal(now.Add(-4*time.Minute)) {
		t.Fatalf("expected six hours of primary readings ending at 20°: %+v", widget.History)
	}
	if len(widget.Hourly) != 25 || *widget.Hourly[0].PrecipChance != 70 || *widget.Hourly[24].Temp != 37 {
		t.Fatal("expected current rain and the 24th future temperature")
	}
	header := httptest.NewRecorder()
	srv.Handler().ServeHTTP(header, httptest.NewRequest("GET", "/partials/current", nil))
	if !strings.Contains(header.Body.String(), `<div class="temp-now">20<span`) || !strings.Contains(header.Body.String(), `<span>20°`) {
		t.Error("header and top bar should show the station's 20°, not the valley's 23°")
	}
	for _, want := range []string{"4:30 PM · 39° · Observed", "8:26 PM · 20° · Observed", "Next 24h · 15°–37° · Rain up to 70%", "Now–11 PM", "Sun 8 PM · 37° · Forecast", `class="hourly-dot is-current"`} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %s", want)
		}
	}
	if strings.Contains(body, "42°") || strings.Contains(body, "40°") {
		t.Error("included an older observation or elapsed forecast")
	}
	if !strings.Contains(body, "l0 0 M") {
		t.Error("isolated 39° reading should draw a dot before the gap")
	}
	now = now.Add(15 * time.Minute)
	if body := card(); !strings.Contains(body, "Last reading 8:26 PM") || strings.Contains(body, "hourly-dot is-current") {
		t.Error("outage should leave the last reading behind Now")
	}
}
