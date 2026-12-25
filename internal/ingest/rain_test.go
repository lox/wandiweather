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
	"github.com/lox/wandiweather/internal/store"
)

type kitchenFeed struct {
	at          time.Time
	onStudy     func()
	retry       bool
	studyFailed bool
}

func (f *kitchenFeed) RoundTrip(req *http.Request) (*http.Response, error) {
	body := fmt.Sprintf(`{"observations":[{"stationID":"IWANDI25","obsTimeUtc":%q,"uv":3,"metric":{"temp":17,"precipTotal":2.31,"precipRate":0.61}}]}`, f.at.UTC().Format(time.RFC3339))
	if f.retry {
		body = strings.Replace(body, `"temp":17`, `"temp":22`, 1)
	}
	if req.URL.Query().Get("stationId") == "IWANDI23" {
		f.onStudy()
		if f.studyFailed {
			return &http.Response{StatusCode: http.StatusNotFound, Body: http.NoBody}, nil
		}
		body = fmt.Sprintf(`{"observations":[{"stationID":"IWANDI23","obsTimeUtc":%q,"metric":{"temp":21,"precipTotal":0.21,"precipRate":1.19}}]}`, f.at.UTC().Format(time.RFC3339))
	}
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestPrimaryBucketRain(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	report := func(id string, when time.Time, total, rate float64) {
		t.Helper()
		body := fmt.Sprintf(`{"station_id":%q,"observed_at":%q,"daily_rain_mm":%g,"rain_rate_mm_h":%g}`, id, when.Format(time.RFC3339), total, rate)
		seq, err := st.StoreRawPayload(nil, "ecowitt", "ha/observations", &id, nil, []byte(body))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`UPDATE raw_payloads SET fetched_at=? WHERE id=?`, when.UTC(), seq); err != nil {
			t.Fatal(err)
		}
	}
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
		s.ingestObservations(t.Context())
		got, err := st.GetLatestObservation("IWANDI25")
		if err != nil || got == nil || !got.ObservedAt.Equal(when) || got.Temp.Float64 != 17 || got.UV.Float64 != 3 || !strings.Contains(got.RawJSON, `"temp":17,"precipTotal":2.31,"precipRate":0.61`) {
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
	report(id, at.Add(-16*time.Second), 2.1, 1.8)
	report(id, at.Add(44*time.Second), 2.2, 1.2)
	report(id, at.Add(2*time.Minute), 2.2, 0.6)
	insert(reading("IWANDI23", at, 2.01, 1.19))
	if o := primary(at); o.RainSource != "ecowitt_IWANDI25" || o.PrecipTotal.Float64 != 2.1 || o.PrecipRate.Float64 != 1.8 {
		t.Fatalf("expected WH40: %+v", o)
	}
	// A WU fallback rounded through inches must not look like another tip.
	next := at.Add(5 * time.Minute)
	insert(reading("IWANDI23", next, 2.11, 0))
	insert(reading("IWANDI23", next.Add(2*time.Minute), 2.21, 0.6))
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
	if o := primary(recovered); o.RainSource != "wh40_unavailable" {
		t.Fatalf("premature recovery: %+v", o)
	}
	report(study, recovered, 2.2, 0.6)
	report(study, recovered.Add(2*time.Minute), 2.4, 1.2)
	feed.retry = true
	if o := primary(recovered); o.RainSource != "ecowitt_IWANDI23" || o.PrecipTotal.Float64 != 2.2 {
		t.Fatalf("study recovery: %+v", o)
	}
	feed.retry = false
	midnight := time.Date(2026, 12, 15, 0, 0, 15, 0, loc)
	insert(reading("IWANDI23", midnight.Add(-30*time.Second), 2.21, 0.61))
	if o := primary(midnight); o.PrecipTotal.Valid {
		t.Fatal("carried yesterday's rain across midnight")
	}
	insert(reading("IWANDI23", midnight.Add(5*time.Minute), 0.1, 0.61))
	if o := primary(midnight.Add(5 * time.Minute)); o.PrecipTotal.Float64 != 0.1 {
		t.Fatal("lost first tip after midnight")
	}
	s.stationIDs = []string{id, study}
	insert(reading(study, midnight.Add(9*time.Minute), 0.1, 0))
	feed.onStudy = func() {
		o, err := st.GetLatestObservation(id)
		if err != nil || o == nil || !o.ObservedAt.Equal(feed.at) || o.Temp.Float64 != 17 || o.PrecipTotal.Valid {
			t.Errorf("before study responds: %+v %v", o, err)
		}
	}
	if o := primary(midnight.Add(10 * time.Minute)); o.RainSource != "wu_IWANDI23" || o.PrecipTotal.Float64 != 0.2 || o.PrecipRate.Float64 != 1.2 {
		t.Errorf("same-poll study fallback: %+v", o)
	}
	feed.studyFailed = true
	feed.onStudy = func() { report(id, feed.at, 0.3, 0.6) }
	if o := primary(midnight.Add(15 * time.Minute)); o.RainSource != "ecowitt_IWANDI25" || o.PrecipTotal.Float64 != 0.3 {
		t.Fatalf("late HA report during failed study request: %+v", o)
	}
}
