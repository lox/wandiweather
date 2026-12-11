package ingest

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestParseOpenMeteoForecastAlignsPrecedingHourFields(t *testing.T) {
	// 12:00-15:00 UTC on 28 Nov is 23:00-02:00 AEDT, crossing local midnight.
	start := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	body := fmt.Sprintf(`{"hourly": {
		"time": [%d, %d, %d, %d],
		"temperature_2m": [15.1, 14.2, 13.3, 12.4],
		"apparent_temperature": [14.0, 13.0, 12.0, 11.0],
		"dew_point_2m": [10.0, 9.5, 9.0, 8.5],
		"relative_humidity_2m": [70, 72, 74, 76],
		"precipitation_probability": [5, 40, 90, 10],
		"precipitation": [0.0, 0.4, 2.6, 0.1],
		"wind_speed_10m": [6.0, 7.0, 8.0, 9.0],
		"wind_gusts_10m": [11.0, 22.0, 33.0, 44.0],
		"wind_direction_10m": [350, 200, 90, 0],
		"cloud_cover": [12, 55, 100, 3],
		"is_day": [0, 0, 0, 1]
	}}`, start.Unix(), start.Add(time.Hour).Unix(), start.Add(2*time.Hour).Unix(), start.Add(3*time.Hour).Unix())

	fetchedAt := time.Date(2026, 11, 28, 11, 30, 0, 0, time.UTC) // 22:30 AEDT on 28 Nov
	periods, result, err := parseOpenMeteoForecast([]byte(body), "open_meteo_ecmwf_ifs", fetchedAt)
	if err != nil {
		t.Fatalf("parseOpenMeteoForecast: %v", err)
	}
	if result.RecordCount != 3 || len(periods) != 3 {
		t.Fatalf("periods = %d (record count %d), want 3: the last timestamp only closes the previous hour", len(periods), result.RecordCount)
	}

	first := periods[0]
	if !first.PeriodStart.Equal(start) || !first.PeriodEnd.Equal(start.Add(time.Hour)) {
		t.Fatalf("first period = %s-%s", first.PeriodStart, first.PeriodEnd)
	}
	if first.Source != "open_meteo_ecmwf_ifs" || first.LocationID.String != "-36.794,146.977" || first.Period != "hourly" || !first.IsNight {
		t.Fatalf("first period identity = %+v", first)
	}
	if first.DayOfForecast != 0 || periods[1].DayOfForecast != 1 {
		t.Fatalf("day of forecast = %d, %d; want 0 then 1 after Melbourne midnight", first.DayOfForecast, periods[1].DayOfForecast)
	}

	want := []struct {
		temp, chance, rain, gust, cloud float64
		dir                             string
	}{
		{15.1, 40, 0.4, 22, 12, "N"},
		{14.2, 90, 2.6, 33, 55, "SSW"},
		{13.3, 10, 0.1, 44, 100, "E"},
	}
	for i, w := range want {
		got := componentsByMetric(periods[i])
		if got[models.ForecastMetricTemperature].Value.Float64 != w.temp {
			t.Errorf("period %d temperature = %v, want %v (instant at period start)", i, got[models.ForecastMetricTemperature].Value, w.temp)
		}
		if got[models.ForecastMetricPrecipChance].Value.Float64 != w.chance {
			t.Errorf("period %d precip chance = %v, want %v", i, got[models.ForecastMetricPrecipChance].Value, w.chance)
		}
		if got[models.ForecastMetricPrecipAmount].Value.Float64 != w.rain || got[models.ForecastMetricPrecipAmount].Unit.String != models.ForecastUnitMillimetres {
			t.Errorf("period %d precip amount = %+v, want %v mm (labelled at period end)", i, got[models.ForecastMetricPrecipAmount], w.rain)
		}
		if got[models.ForecastMetricWindGust].Value.Float64 != w.gust {
			t.Errorf("period %d gust = %v, want %v", i, got[models.ForecastMetricWindGust].Value, w.gust)
		}
		if c := got[models.ForecastMetricCloudCover]; c.Value.Float64 != w.cloud || c.Unit.String != models.ForecastUnitPercent {
			t.Errorf("period %d cloud cover = %+v, want %v%% (instant at period start)", i, c, w.cloud)
		}
		if got[models.ForecastMetricWindDir].TextValue.String != w.dir {
			t.Errorf("period %d wind direction = %q, want %q", i, got[models.ForecastMetricWindDir].TextValue.String, w.dir)
		}
	}
}

func TestParseOpenMeteoForecastSkipsHoursBeyondModelHorizon(t *testing.T) {
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	body := fmt.Sprintf(`{"hourly": {
		"time": [%d, %d, %d],
		"temperature_2m": [20.0, null, null],
		"precipitation": [null, 0.0, null]
	}}`, start.Unix(), start.Add(time.Hour).Unix(), start.Add(2*time.Hour).Unix())

	periods, _, err := parseOpenMeteoForecast([]byte(body), "open_meteo_ukmo_seamless", start)
	if err != nil {
		t.Fatalf("parseOpenMeteoForecast: %v", err)
	}
	if len(periods) != 1 || !periods[0].PeriodStart.Equal(start) {
		t.Fatalf("periods = %+v, want only the first hour", periods)
	}
}

func TestIngestOpenMeteoForecastStoresEachModelRunOnce(t *testing.T) {
	runTime := time.Date(2026, 11, 28, 0, 0, 0, 0, time.UTC)
	var currentRun atomic.Int64
	currentRun.Store(runTime.Unix())
	var forecastFetches atomic.Int32
	periodStart := time.Now().UTC().Add(time.Hour).Truncate(time.Hour)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/data/ukmo_global_deterministic_10km/static/meta.json":
			_, _ = fmt.Fprintf(w, `{"last_run_initialisation_time": %d}`, currentRun.Load())
		case "/v1/forecast":
			if got := r.URL.Query().Get("models"); got != "ukmo_seamless" {
				t.Errorf("models = %q", got)
			}
			// The current 3-hour rain window needs the run's past hours.
			if got := r.URL.Query().Get("past_hours"); got != "2" {
				t.Errorf("past_hours = %q, want 2", got)
			}
			fetches := forecastFetches.Add(1)
			_, _ = fmt.Fprintf(w, `{"hourly": {"time": [%d, %d], "temperature_2m": [%d, 0], "precipitation": [0, 1.5], "cloud_cover": [87, 40]}}`,
				periodStart.Unix(), periodStart.Add(time.Hour).Unix(), 10+fetches)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)

	_, forecastStore, _ := setupDailyJobsTest(t)
	client := NewOpenMeteoClient("ukmo_seamless", "ukmo_global_deterministic_10km")
	client.baseURL = server.URL
	client.client = server.Client()
	scheduler := &Scheduler{store: forecastStore, openMeteo: []*OpenMeteoClient{client}}

	scheduler.ingestOpenMeteoForecasts()
	scheduler.ingestOpenMeteoForecasts()
	if got := forecastFetches.Load(); got != 1 {
		t.Fatalf("forecast fetches for one model run = %d, want 1", got)
	}

	currentRun.Store(runTime.Add(6 * time.Hour).Unix())
	scheduler.ingestOpenMeteoForecasts()
	if got := forecastFetches.Load(); got != 2 {
		t.Fatalf("forecast fetches after a new model run = %d, want 2", got)
	}

	periods, err := forecastStore.GetLatestForecastPeriods("open_meteo_ukmo_seamless", "hourly", periodStart.Add(-time.Hour), periodStart.Add(2*time.Hour), 10)
	if err != nil {
		t.Fatalf("GetLatestForecastPeriods: %v", err)
	}
	if len(periods) != 1 {
		t.Fatalf("latest periods = %d, want 1", len(periods))
	}
	got := componentsByMetric(periods[0])
	if got[models.ForecastMetricTemperature].Value.Float64 != 12 || got[models.ForecastMetricPrecipAmount].Value.Float64 != 1.5 || got[models.ForecastMetricCloudCover].Value.Float64 != 87 {
		t.Fatalf("latest period components = %+v, want the second run's values", got)
	}
	if runs, err := forecastStore.GetRecentIngestErrors(10); err != nil || len(runs) != 0 {
		t.Fatalf("ingest errors = %+v, %v", runs, err)
	}
}

func TestIngestOpenMeteoForecastRecordsMetadataFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/v1/forecast") {
			t.Errorf("forecast fetched without run metadata")
		}
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
	}))
	t.Cleanup(server.Close)

	_, forecastStore, _ := setupDailyJobsTest(t)
	client := NewOpenMeteoClient("ecmwf_ifs", "ecmwf_ifs")
	client.baseURL = server.URL
	client.client = server.Client()
	scheduler := &Scheduler{store: forecastStore, openMeteo: []*OpenMeteoClient{client}}

	scheduler.ingestOpenMeteoForecasts()

	runs, err := forecastStore.GetRecentIngestErrors(10)
	if err != nil {
		t.Fatalf("GetRecentIngestErrors: %v", err)
	}
	if len(runs) != 1 || runs[0].Source != "open_meteo_ecmwf_ifs" || !strings.Contains(runs[0].ErrorMessage.String, "status 503") {
		t.Fatalf("failed ingest runs = %+v", runs)
	}
}

func componentsByMetric(period models.ForecastPeriod) map[string]models.ForecastComponent {
	out := make(map[string]models.ForecastComponent, len(period.Components))
	for _, component := range period.Components {
		out[component.Metric] = component
	}
	return out
}

// The UV client asks GFS for UV with a day of past hours, so today's
// morning is in every run, and stores the index as a UV component.
func TestOpenMeteoUVClientFetchesGFSUV(t *testing.T) {
	start := time.Now().UTC().Truncate(time.Hour).Add(time.Hour)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("models") != "gfs_seamless" || q.Get("hourly") != "uv_index" || q.Get("past_hours") != "24" {
			t.Errorf("query = %v, want gfs_seamless uv_index with 24 past hours", q)
		}
		_, _ = fmt.Fprintf(w, `{"hourly": {"time": [%d, %d], "uv_index": [9.45, 8.8]}}`, start.Unix(), start.Add(time.Hour).Unix())
	}))
	t.Cleanup(server.Close)

	client := NewOpenMeteoUVClient()
	client.baseURL = server.URL
	client.client = server.Client()
	periods, _, _, err := client.FetchForecastPeriods()
	if err != nil {
		t.Fatalf("FetchForecastPeriods: %v", err)
	}
	if client.Source() != models.SourceOpenMeteoGFS {
		t.Fatalf("source = %q, want %q", client.Source(), models.SourceOpenMeteoGFS)
	}
	if len(periods) != 1 {
		t.Fatalf("periods = %d, want 1", len(periods))
	}
	if uv := componentsByMetric(periods[0])[models.ForecastMetricUV]; !uv.Value.Valid || uv.Value.Float64 != 9.45 {
		t.Fatalf("UV component = %+v, want 9.45 at the period start", uv)
	}
}
