package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestValleyHistory(t *testing.T) {
	t.Parallel()
	st, loc := newMelbourneStore(t)
	now := time.Date(2026, 12, 20, 14, 50, 0, 0, loc)
	for _, s := range []models.Station{
		{StationID: "IWANDI25", Name: "Wandiligong", Latitude: -36.794, Longitude: 146.977, ElevationTier: "valley_floor", IsPrimary: true, Active: true},
		{StationID: "IWANDI23", Name: "Next door", ElevationTier: "reference", Active: true},
		{StationID: "IBRIGH180", Name: "Bright", ElevationTier: "valley_floor", Active: true},
	} {
		if err := st.UpsertStation(s); err != nil {
			t.Fatal(err)
		}
	}
	at := func(day, hour, minute int) time.Time { return time.Date(2026, 12, day, hour, minute, 0, 0, loc) }
	for _, o := range []struct {
		station string
		at      time.Time
		kind    string
		temp    float64
		sun     float64
	}{
		// The brightest quarter hours from 2:45 pm and 6:30 am in recent weeks.
		{"IWANDI25", at(10, 14, 59), models.ObsTypeInstant, 30, 900},
		{"IWANDI25", at(12, 14, 45), models.ObsTypeInstant, 28, 700},
		{"IWANDI25", at(12, 6, 30), models.ObsTypeInstant, 9, 140},
		// None of these say how bright a clear 2:45 pm is here and now.
		{"IWANDI25", at(12, 15, 0), models.ObsTypeInstant, 28, 1000},          // the next quarter hour
		{"IBRIGH180", at(12, 14, 50), models.ObsTypeInstant, 28, 1100},        // another place
		{"IWANDI25", at(12, 14, 50), models.ObsTypeHourlyAggregate, 28, 1150}, // the peak of a whole hour
		{"IWANDI25", now.AddDate(0, 0, -22), models.ObsTypeInstant, 28, 1200},

		{"IWANDI25", now.Add(-24*time.Hour - time.Minute), models.ObsTypeInstant, 1, 500}, // before the day shown
		{"IWANDI25", at(20, 6, 31), models.ObsTypeInstant, 11, 70},
		{"IWANDI25", at(20, 13, 0), models.ObsTypeHourlyAggregate, 2, 600}, // an average, not a reading
		{"IWANDI25", at(20, 14, 46), models.ObsTypeInstant, 22, 450},
		{"IWANDI23", at(20, 14, 46), models.ObsTypeInstant, 22, 450},
		{"IBRIGH180", at(20, 11, 0), models.ObsTypeInstant, 25, 450}, // stale by now
	} {
		if err := st.InsertObservation(models.Observation{StationID: o.station, ObservedAt: o.at.UTC(), ObsType: o.kind, Temp: nullF(o.temp), SolarRadiation: nullF(o.sun)}); err != nil {
			t.Fatal(err)
		}
	}
	// Each forecast run covers the hours after it. The newest that covers an
	// hour says what its cloud was.
	insertOpenMeteoHours(t, st, at(20, 10, 0), []omHour{{cloud: 10}, {cloud: 20}, {cloud: 30}, {cloud: 40}})
	insertOpenMeteoHours(t, st, at(20, 12, 0), []omHour{{cloud: 80}, {cloud: 90}, {cloud: 100}, {cloud: 60}})

	srv := NewServer(st, "8080", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/valley", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/valley = %d: %s", w.Code, w.Body)
	}
	var got ValleyResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}

	type reading struct {
		at   string
		temp float64
		sun  any
	}
	var readings []reading
	for _, r := range got.Readings {
		v := reading{at: r.Time.Format("15:04"), temp: *r.Temp}
		if r.Sun != nil {
			v.sun = *r.Sun
		}
		readings = append(readings, v)
	}
	// Even a clear 6:30 am is too dim to judge cloud by.
	if want := []reading{{"06:31", 11, nil}, {"14:46", 22, 0.5}}; !reflect.DeepEqual(readings, want) {
		t.Errorf("readings = %v, want %v", readings, want)
	}

	past := map[string]float64{}
	for _, p := range got.Past {
		past[p.Time.Format("15:04")] = p.CloudCover
	}
	if want := map[string]float64{"10:00": 10, "11:00": 20, "12:00": 80, "13:00": 90, "14:00": 100}; !reflect.DeepEqual(past, want) {
		t.Errorf("past cloud = %v, want %v", past, want)
	}
	if len(got.Hours) < 2 || got.Hours[1].CloudCover == nil || *got.Hours[1].CloudCover != 60 {
		t.Errorf("hours = %+v, want 60%% cloud at 3 pm", got.Hours)
	}

	temps := map[string]any{}
	for _, s := range got.Stations {
		temps[s.ID] = nil
		if s.Temp != nil {
			temps[s.ID] = *s.Temp
		}
	}
	// IWANDI23 stands beside the primary station, so it would only repeat it.
	if want := map[string]any{"IWANDI25": 22.0, "IBRIGH180": nil}; !reflect.DeepEqual(temps, want) {
		t.Errorf("stations = %v, want %v", temps, want)
	}
}
