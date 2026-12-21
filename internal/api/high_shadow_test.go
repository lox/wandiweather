package api

import (
	"database/sql"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/ingest"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

func TestHighShadow(t *testing.T) {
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
	if err := s.UpsertStation(models.Station{StationID: "IWANDI25", Active: true, IsPrimary: true}); err != nil {
		t.Fatal(err)
	}
	srv := NewServer(s, "", loc, nil, t.TempDir())
	day := time.Now().In(loc).AddDate(0, 0, 1)
	day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, loc)
	at := func(h, m int) time.Time { return time.Date(day.Year(), day.Month(), day.Day(), h, m, 0, 0, loc) }
	serve := func(issue time.Time, high float64) {
		t.Helper()
		if err := s.InsertForecast(models.Forecast{Source: models.SourceWU, ValidDate: day, FetchedAt: issue.Add(-time.Minute).UTC(), TempMax: sql.NullFloat64{Valid: true, Float64: high}}); err != nil {
			t.Fatal(err)
		}
		srv.now = func() time.Time { return issue.UTC() }
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/api/current", nil))
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	read := func(h, m int, v float64) {
		t.Helper()
		stamp := at(h, m).UTC()
		if _, err := db.Exec(`INSERT INTO observations(station_id,observed_at,created_at,temp,qc_status,raw_json,obs_type) VALUES ('IWANDI25',?,?,?,1,'{}','instant')`, stamp, stamp, v); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want sql.NullFloat64) {
		t.Helper()
		var morning, live, hold float64
		var actual, liveError, heldError sql.NullFloat64
		if err := db.QueryRow(`SELECT morning, afternoon, held, observed, live_error, held_error FROM high_shadow`).Scan(&morning, &live, &hold, &actual, &liveError, &heldError); err != nil {
			t.Fatal(err)
		}
		t.Logf("morning=%g afternoon=%g held=%g observed=%v errors=%v/%v", morning, live, hold, actual, liveError, heldError)
		if liveError.Valid != want.Valid || heldError.Valid != want.Valid || (want.Valid && (liveError.Float64 != 5 || heldError.Float64 != 3)) {
			t.Fail()
		}
		if morning != 32 || live != 30 || hold != 32 || actual != want {
			t.Fail()
		}
	}
	serve(at(7, 1), 32)
	serve(at(7, 5), 34)
	for h := 9; h < 14; h++ {
		read(h, 0, 28)
		read(h, 30, 29)
	}
	serve(at(14, 1), 30)
	check(sql.NullFloat64{})
	read(14, 2, 35)
	serve(at(14, 5), 36)
	for h := 14; h < 21; h++ {
		read(h, 15, 31)
		read(h, 30, 31)
		read(h, 50, 31)
	}
	jobs := ingest.NewDailyJobs(s)
	if err := jobs.RunAll(day); err != nil {
		t.Fatal(err)
	}
	check(sql.NullFloat64{}) // 13:30 to 14:02 is too long.
	read(14, 0, 29)
	if err := jobs.RunAll(day.AddDate(0, 0, 1)); err != nil {
		t.Fatal(err)
	}
	check(sql.NullFloat64{Valid: true, Float64: 35})

	// Only a clean daytime reading received by the issue can raise the hold.
	day = day.AddDate(0, 0, 1)
	serve(at(7, 2), 22)
	read(8, 59, 29)
	read(9, 0, 24)
	if _, err := db.Exec(`INSERT INTO observations(station_id,observed_at,created_at,temp,qc_status,raw_json,obs_type) VALUES ('IWANDI25',?,?,27,1,'{}','instant')`, at(13, 55).UTC(), at(14, 5).UTC()); err != nil {
		t.Fatal(err)
	}
	read(14, 1, 28) // SQLite cannot tell which came first in this second.
	serve(at(14, 1).Add(time.Millisecond), 26)
	var held float64
	if err := db.QueryRow(`SELECT held FROM high_shadow WHERE local_date=?`, day.Format(time.DateOnly)).Scan(&held); err != nil || held != 24 {
		t.Fatalf("held=%g, want 24: %v", held, err)
	}
}
