package ingest

import (
	"database/sql"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

type kitchenFeed struct{ at time.Time }

func (f *kitchenFeed) RoundTrip(*http.Request) (*http.Response, error) {
	body := fmt.Sprintf(`{"observations":[{"stationID":"IWANDI25","obsTimeUtc":%q,"uv":3,"metric":{"temp":17,"precipTotal":2.31,"precipRate":0.61}}]}`, f.at.UTC().Format(time.RFC3339))
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestPrimaryBucketRain(t *testing.T) {
	_, st, loc := setupDailyJobsTest(t)
	feed := &kitchenFeed{}
	s := NewScheduler(st, &PWS{client: &http.Client{Transport: feed}}, nil, []string{"IWANDI25"}, loc)
	for _, id := range []string{"IWANDI23", "IWANDI25"} {
		if err := st.UpsertStation(models.Station{StationID: id, Active: true}); err != nil {
			t.Fatal(err)
		}
	}
	at := time.Date(2026, 12, 14, 4, 19, 8, 0, loc)
	reading := func(id string, when time.Time, total, rate float64) models.Observation {
		return models.Observation{StationID: id, ObservedAt: when, Temp: sql.NullFloat64{Float64: 17, Valid: true}, PrecipTotal: sql.NullFloat64{Float64: total, Valid: true}, PrecipRate: sql.NullFloat64{Float64: rate, Valid: true}}
	}
	insert := func(o models.Observation) {
		t.Helper()
		if err := st.InsertObservation(o); err != nil {
			t.Fatal(err)
		}
	}
	primary := func(when time.Time) models.Observation {
		t.Helper()
		feed.at = when
		s.ingestObservations()
		got, err := st.GetLatestObservation("IWANDI25")
		if err != nil || got == nil || !got.ObservedAt.Equal(when) || got.Temp.Float64 != 17 || got.UV.Float64 != 3 || !strings.Contains(got.RawJSON, `"precipRate":0.61`) {
			t.Fatalf("primary: %+v %v", got, err)
		}
		t.Logf("%s source=%q total=%v rate=%v temp=%g UV=%g", when.Format(time.DateTime), got.RainSource, got.PrecipTotal, got.PrecipRate, got.Temp.Float64, got.UV.Float64)
		return *got
	}
	// Keep the old counter for the deployment day, even across a restart.
	yesterday := at.AddDate(0, 0, -1)
	insert(reading("IWANDI25", yesterday.Add(-time.Hour), 2, 0))
	insert(reading("IWANDI23", yesterday, 1, 0))
	if o := primary(yesterday); o.PrecipTotal.Float64 != 2.31 {
		t.Fatal("switched counters mid-day")
	}
	id := "IWANDI25"
	body := fmt.Sprintf(`{"station_id":"IWANDI25","observed_at":%q,"daily_rain_mm":2.1,"rain_rate_mm_h":1.8}`, at.Add(-16*time.Second).Format(time.RFC3339))
	if _, err := st.StoreRawPayload(nil, "ecowitt", "ha/observations", &id, nil, []byte(body)); err != nil {
		t.Fatal(err)
	}
	insert(reading("IWANDI23", at, 2.01, 1.19))
	if o := primary(at); o.RainSource != "ecowitt_IWANDI25" || o.PrecipTotal.Float64 != 2.1 || o.PrecipRate.Float64 != 1.8 {
		t.Fatalf("expected WH40: %+v", o)
	}
	// A WU fallback rounded through inches must not look like another tip.
	next := at.Add(5 * time.Minute)
	insert(reading("IWANDI23", next, 2.11, 0))
	if o := primary(next); o.RainSource != "wu_IWANDI23" || o.PrecipTotal.Float64 != 2.1 || !o.PrecipRate.Valid || o.PrecipRate.Float64 != 0 {
		t.Fatalf("fallback: %+v", o)
	}
	if mm, _, _, _, err := st.RainSince(id, at, next); err != nil || math.Abs(mm) > 1e-8 {
		t.Fatalf("phantom rain: %v, %v", mm, err)
	}
	for _, when := range []time.Time{at.Add(10 * time.Minute), at.Add(15 * time.Minute)} {
		if when == at.Add(15*time.Minute) {
			insert(reading("IWANDI23", when, 1.5, 0.6))
		}
		if o := primary(when); o.PrecipTotal.Valid || o.PrecipRate.Valid {
			t.Fatalf("stale or backwards counter: %+v", o)
		}
	}
	study := "IWANDI23"
	recovered := at.Add(20 * time.Minute)
	body = fmt.Sprintf(`{"station_id":"IWANDI23","observed_at":%q,"daily_rain_mm":2.2,"rain_rate_mm_h":0.6}`, recovered.Format(time.RFC3339))
	if _, err := st.StoreRawPayload(nil, "ecowitt", "ha/observations", &study, nil, []byte(body)); err != nil {
		t.Fatal(err)
	}
	if o := primary(recovered); o.RainSource != "ecowitt_IWANDI23" || o.PrecipTotal.Float64 != 2.2 {
		t.Fatalf("study recovery: %+v", o)
	}
	midnight := time.Date(2026, 12, 15, 0, 0, 15, 0, loc)
	insert(reading("IWANDI23", midnight.Add(-30*time.Second), 2.21, 0.61))
	if o := primary(midnight); o.PrecipTotal.Valid {
		t.Fatal("carried yesterday's rain across midnight")
	}
	insert(reading("IWANDI23", midnight.Add(5*time.Minute), 0.1, 0.61))
	if o := primary(midnight.Add(5 * time.Minute)); o.PrecipTotal.Float64 != 0.1 {
		t.Fatal("lost first tip after midnight")
	}
}
