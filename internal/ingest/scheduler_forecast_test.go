package ingest

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestIngestBOMHourlyForecastsMarksStorageFailuresUnsuccessful(t *testing.T) {
	forecastTime := time.Now().UTC().Add(24 * time.Hour).Truncate(time.Hour)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{
			"data": [{
				"time": %q,
				"relative_humidity": 101
			}]
		}`, forecastTime.Format(time.RFC3339))
	}))
	t.Cleanup(server.Close)

	_, forecastStore, _ := setupDailyJobsTest(t)
	client := NewBOMHourlyAPIClient("r32wbd")
	client.baseURL = server.URL
	client.client = server.Client()
	scheduler := &Scheduler{
		store:        forecastStore,
		bomHourlyAPI: client,
	}

	scheduler.ingestBOMHourlyForecasts()

	runs, err := forecastStore.GetRecentIngestErrors(10)
	if err != nil {
		t.Fatalf("GetRecentIngestErrors: %v", err)
	}
	if len(runs) != 1 {
		t.Fatalf("failed ingest runs = %d, want 1", len(runs))
	}
	if runs[0].Source != models.SourceBOMHourly || !runs[0].ErrorMessage.Valid {
		t.Fatalf("failed ingest run = %+v", runs[0])
	}
}

func TestNewSchedulerPausesBOMAndRunsOpenMeteo(t *testing.T) {
	_, forecastStore, _ := setupDailyJobsTest(t)
	scheduler := NewScheduler(forecastStore, nil, nil, nil, time.UTC)
	if scheduler.bomHourlyAPI != nil {
		t.Fatalf("scheduler BOM hourly = %v, want nil while BOM app API blocks automated clients", scheduler.bomHourlyAPI)
	}
	if scheduler.bomDailyAPI != nil {
		t.Fatalf("scheduler BOM daily = %v, want nil while BOM app API blocks automated clients", scheduler.bomDailyAPI)
	}
	var sources []string
	for _, c := range scheduler.openMeteo {
		sources = append(sources, c.Source())
	}
	if len(sources) != 3 || sources[0] != "open_meteo_ecmwf_ifs" || sources[1] != "open_meteo_ukmo_seamless" || sources[2] != "open_meteo_gfs_seamless" {
		t.Fatalf("openMeteo sources = %v, want [open_meteo_ecmwf_ifs open_meteo_ukmo_seamless open_meteo_gfs_seamless]", sources)
	}
}

func TestIngestBOMDailyForecastsStoresDailyAPI(t *testing.T) {
	forecastDate := time.Now().UTC().Add(24 * time.Hour).Truncate(24 * time.Hour)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{
			"data": [{
				"date": %q,
				"temp_max": 24,
				"temp_min": 11,
				"short_text": "Sunny.",
				"rain": {"chance": 5, "amount": {"min": 0, "max": null, "units": "mm"}}
			}]
		}`, forecastDate.Format(time.RFC3339))
	}))
	t.Cleanup(server.Close)

	_, forecastStore, _ := setupDailyJobsTest(t)
	client := NewBOMDailyAPIClient("r3811m")
	client.baseURL = server.URL
	client.client = server.Client()
	scheduler := &Scheduler{
		store:       forecastStore,
		bomDailyAPI: client,
	}

	scheduler.ingestBOMDailyForecasts()

	latest, err := forecastStore.GetLatestForecasts()
	if err != nil {
		t.Fatalf("GetLatestForecasts: %v", err)
	}
	if len(latest[models.SourceBOMDaily]) != 1 {
		t.Fatalf("bom_daily_api forecasts = %d, want 1", len(latest[models.SourceBOMDaily]))
	}
	if len(latest["bom"]) != 0 {
		t.Fatalf("legacy bom forecasts = %d, want 0", len(latest["bom"]))
	}
}
