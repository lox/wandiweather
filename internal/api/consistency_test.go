package api

import (
	"fmt"
	"html"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/apns"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
)

func TestRainBetweenGaugeTips(t *testing.T) {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	y, m, d := time.Now().In(loc).Date()
	tip := time.Date(y, m, d, 12, 1, 0, 0, loc)
	for _, age := range []time.Duration{15 * time.Minute, 15*time.Minute + time.Second} {
		now := tip.Add(age)
		sc := scenarios[0]
		sc.offlineFrom = hours(12.01)
		s := seedScenario(t, sc, now, now)
		for _, at := range []time.Time{tip, now} {
			if err := s.store.InsertObservation(models.Observation{StationID: "IWANDI25", ObservedAt: at.UTC(), ObsType: models.ObsTypeInstant, Temp: nullF(20), PrecipRate: nullF(0), PrecipTotal: nullF(0.2)}); err != nil {
				t.Fatal(err)
			}
		}
		w := getJSON(t, s, "/api/widget")
		snap, err := s.BuildPushSnapshot()
		if err != nil {
			t.Fatal(err)
		}
		headline := apns.BuildContentState(apns.EventKindRain, snap, now).Headline
		status := getJSON(t, s, "/api/push/status?device_id=pin&content=1")
		if pin := field(status, "watches", "rain", "content_state", "headline"); pin != headline {
			t.Errorf("pin %v, APNs %q", pin, headline)
		}
		wet := age == 15*time.Minute
		want := "Rain has eased"
		if wet {
			want = "Light rain · 0.4 mm/h"
		}
		label := field(w, "condition", "label")
		t.Logf("%s: %v, is_raining=%v, %s", age, label, field(w, "current", "is_raining"), headline)
		if falling := field(getJSON(t, s, "/api/valley"), "rain_rate"); (falling == 0.4) != wet || (falling == 0.0) == wet {
			t.Errorf("the 3D valley draws %v mm/h, want wet=%t at 0.4 mm/h", falling, wet)
		}
		if (label == "Light Rain") != wet || field(w, "current", "is_raining") != wet || headline != want || field(w, "current", "precip_rate") != nil {
			t.Errorf("want wet=%t, no instantaneous rate and %q", wet, want)
		}
		checkSurfacesAgree(t, s, sc.name)
	}
}

// knownDivergences lists scenario/check pairs that disagree on main today and
// that a consolidation step fixes. A listed check that passes fails the test,
// so the entry is removed in the PR that fixes it.
var knownDivergences = map[string]string{}

// TestSurfacesAgree checks that every surface showing the same fact shows the
// same value: today's high and low on the Today card (/api/current), the
// widget's today and its 5-day Today row; the condition key, label and banner
// key; the weather of now in the 3D valley; and, once the Today card switches
// to tonight, tonight's low against tomorrow's low in the outlook.
func TestSurfacesAgree(t *testing.T) {
	t.Parallel()
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	day := time.Now().In(loc)
	y, m, d := day.Date()

	for _, sc := range scenarios {
		for _, hm := range [][2]int{{7, 0}, {9, 30}, {14, 0}, {17, 0}, {21, 30}} {
			now := time.Date(y, m, d, hm[0], hm[1], 0, 0, loc)
			name := fmt.Sprintf("%s/%02d%02d", sc.name, hm[0], hm[1])
			t.Run(name, func(t *testing.T) {
				t.Parallel()
				srv := seedScenario(t, sc, day, now)
				checkSurfacesAgree(t, srv, sc.name)
			})
		}
	}
}

func checkSurfacesAgree(t *testing.T, srv *Server, scenarioName string) {
	t.Helper()
	current := getJSON(t, srv, "/api/current")
	widget := getJSON(t, srv, "/api/widget")

	failures := map[string]string{}
	fail := func(check, format string, args ...any) {
		failures[check] = fmt.Sprintf(format, args...)
	}

	// Today's high and low.
	card := field(current, "TodayForecast")
	today := field(widget, "today")
	row := findItem(field(widget, "daily"), "is_today")
	if card != nil {
		for _, c := range []struct{ name, cardKey, todayKey, rowKey string }{
			{"today_high", "TempMax", "forecast_max", "temp_max"},
			{"today_low", "TempMin", "forecast_min", "temp_min"},
		} {
			cv, tv, rv := field(card, c.cardKey), field(today, c.todayKey), field(row, c.rowKey)
			if cv != tv || cv != rv {
				fail(c.name, "Today card %v, widget today %v, 5-day Today row %v", cv, tv, rv)
			}
		}
	}

	// Tonight's low is tomorrow's low in the outlook.
	if low := field(today, "tonight_low"); low != nil {
		days, _ := field(widget, "daily").([]any)
		var tomorrow any
		for i, dd := range days {
			if b, _ := field(dd, "is_today").(bool); b && i+1 < len(days) {
				tomorrow = field(days[i+1], "temp_min")
			}
		}
		if low != tomorrow {
			fail("tonight_low", "tonight_low %v, tomorrow's outlook low %v", low, tomorrow)
		}
	}

	// The condition: one key for the widget, banner image and hero label.
	cond := field(widget, "condition")
	key, _ := field(cond, "key").(string)
	label, _ := field(cond, "label").(string)
	if err := srv.imageCache.Set(forecast.WeatherCondition(key), []byte("png")); err != nil {
		t.Fatalf("seed image cache: %v", err)
	}
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/weather-image?k="+key, nil))
	if cc := w.Header().Get("Cache-Control"); cc != "public, max-age=3600" {
		fail("banner_key", "widget key %q is not the banner's condition (Cache-Control %q)", key, cc)
	}
	if got := srv.CurrentNow().Key(); string(got) != key {
		fail("scheduler_key", "scheduler pre-generates %q, widget key %q", got, key)
	}
	w = httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/partials/current", nil))
	if label != "" && !strings.Contains(w.Body.String(), `<div class="hero-cond-main">`+html.EscapeString(label)+`</div>`) {
		fail("hero_label", "hero doesn't show the widget label %q", label)
	}

	// The 3D valley is drawn under the widget's weather.
	valley := getJSON(t, srv, "/api/valley")
	for _, key := range []string{"condition", "current", "inversion"} {
		if v, w := field(valley, key), field(widget, key); !reflect.DeepEqual(v, w) {
			fail("valley_"+key, "valley %v, widget %v", v, w)
		}
	}

	for _, check := range []string{"today_high", "today_low", "tonight_low", "banner_key", "scheduler_key", "hero_label", "valley_condition", "valley_current", "valley_inversion"} {
		why, known := knownDivergences[scenarioName+"/"+check]
		msg, failed := failures[check]
		switch {
		case failed && known:
			t.Logf("known divergence %s (%s): %s", check, why, msg)
		case failed:
			t.Errorf("%s: %s", check, msg)
		case known:
			t.Errorf("%s now agrees; remove %q from knownDivergences", check, scenarioName+"/"+check)
		}
	}
}

// A primary reading older than an hour is not "now": IWANDI25 went silent at
// 11 PM on 30°, which as a current temperature would exceed BOM's max of 25
// by more than 3° and drop today's high to WU's 23. Every surface keeps 25.
func TestStaleReadingIsNotNow(t *testing.T) {
	t.Parallel()
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	day := time.Now().In(loc)
	y, m, d := day.Date()
	var offline scenario
	for _, sc := range scenarios {
		if sc.name == "station_offline" {
			offline = sc
		}
	}
	srv := seedScenario(t, offline, day, time.Date(y, m, d, 14, 0, 0, 0, loc))
	current := getJSON(t, srv, "/api/current")
	widget := getJSON(t, srv, "/api/widget")
	for name, v := range map[string]any{
		"Today card":      field(current, "TodayForecast", "TempMax"),
		"widget today":    field(widget, "today", "forecast_max"),
		"5-day Today row": field(findItem(field(widget, "daily"), "is_today"), "temp_max"),
	} {
		// BOM's 25 less its -1.4 bias, rounded.
		if v != 26.0 {
			t.Errorf("%s high = %v, want 26 (BOM's corrected max)", name, v)
		}
	}
}
