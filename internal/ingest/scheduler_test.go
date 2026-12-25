package ingest

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/store"
)

type pollTransport func(*http.Request) (*http.Response, error)

func (f pollTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSlowStationLeavesTimeForOthers(t *testing.T) {
	_, st, loc := setupDailyJobsTest(t)
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		pws := &PWS{client: &http.Client{Transport: pollTransport(func(r *http.Request) (*http.Response, error) {
			if r.URL.Query().Get("stationId") == "IWANDI25" {
				return (&kitchenFeed{at: time.Now()}).RoundTrip(r)
			}
			select {
			case <-r.Context().Done():
				return nil, r.Context().Err()
			case <-time.After(5 * time.Minute):
				t.Fatal("station request outlived the poll interval")
				return nil, context.DeadlineExceeded
			}
		})}}
		s := NewScheduler(st, pws, nil, []string{"a", "b", "c", "IWANDI25"}, loc)
		s.ingestObservations(t.Context())
		got, err := st.GetLatestObservation("IWANDI25")
		if err != nil || got == nil || !got.ObservedAt.Equal(start.Add(3*time.Minute)) {
			t.Fatalf("want fourth station after three one-minute timeouts, got %+v, err %v", got, err)
		}
	})
}

func TestLivePollIsolation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		db, err := sql.Open("sqlite", ":memory:")
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		db.SetMaxOpenConns(1)
		st := store.New(db, time.UTC)
		if err := st.Migrate(); err != nil {
			t.Fatal(err)
		}
		pws := &PWS{client: &http.Client{Transport: pollTransport(func(r *http.Request) (*http.Response, error) {
			return (&kitchenFeed{at: time.Now()}).RoundTrip(r)
		})}}
		s := NewScheduler(st, pws, nil, []string{"IWANDI25"}, time.UTC)
		s.openMeteo = nil
		s.SetEmergencyClient(emergency.NewClient(-36.794, 146.977, 50, "", time.UTC))
		original := http.DefaultTransport
		defer func() { http.DefaultTransport = original }()
		ctx, cancel := context.WithCancel(t.Context())
		defer func() { cancel(); synctest.Wait() }()
		var emergencyCalls int
		http.DefaultTransport = pollTransport(func(r *http.Request) (*http.Response, error) {
			emergencyCalls++
			// Simulate work that ignores its request deadline.
			<-ctx.Done()
			return nil, ctx.Err()
		})
		go s.Run(ctx)
		time.Sleep(10 * time.Minute)
		synctest.Wait()
		if emergencyCalls != 1 {
			t.Errorf("started %d emergency polls while the first was blocked", emergencyCalls)
		}
		got, err := st.GetLatestObservation("IWANDI25")
		if err != nil || got == nil || !got.ObservedAt.Equal(time.Now()) {
			t.Fatalf("want a fresh reading after two ticks at %v, got %+v, err %v", time.Now(), got, err)
		}
	})
}

// Fetch errors reach the logs and the ingest audit, and WU takes its key in the URL.
func TestConnectionErrorsOmitAPIKey(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		client := &http.Client{Transport: pollTransport(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("connection refused")
		})}
		_, _, _, forecastErr := (&ForecastClient{apiKey: "secret-key", client: client}).Fetch5Day()
		_, historyErr := (&PWS{apiKey: "secret-key", client: client}).FetchHistory7Day("IWANDI25")
		for name, err := range map[string]error{"forecast": forecastErr, "history": historyErr} {
			if err == nil || !strings.Contains(err.Error(), "connection refused") || strings.Contains(err.Error(), "secret-key") {
				t.Errorf("%s: want the connection failure without the key, got %v", name, err)
			}
		}
	})
}
