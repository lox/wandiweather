package forecast

import (
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/store"
)

func TestHourlyShadow(t *testing.T) {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, loc)
	issue := day.Add(-time.Hour)
	var obs []store.TemperatureReading
	var ec, uk []store.TemperatureRun
	observe := func(at, arrived time.Time, temp float64) {
		obs = append(obs, store.TemperatureReading{ObservedAt: at, CreatedAt: arrived, Temp: temp})
	}
	for i := 3; i >= 0; i-- {
		at := issue.AddDate(0, 0, -i)
		target := at.Add(time.Hour)
		later := at.Add(4 * time.Hour)
		ec = append(ec, store.TemperatureRun{Fetched: at.UTC(), Temps: map[time.Time]float64{at.UTC(): 10, target.UTC(): 12, later.UTC(): 9}})
		uk = append(uk, store.TemperatureRun{Fetched: at.UTC(), Temps: map[time.Time]float64{at.UTC(): 14, target.UTC(): 13, later.UTC(): 15}})
		if i > 0 {
			observe(at, at, 12)
			observe(target, target, 11)
			observe(later, later, 10)
		} else {
			observe(at.Add(-10*time.Minute), at, 16)
			observe(at, at.Add(time.Second), 30)
			observe(target, target, 13)
			observe(later, later, 11.5)
			uk[len(uk)-1].Temps[later.UTC()] = 19
		}
	}
	ec = append(ec, store.TemperatureRun{Fetched: issue.Add(time.Second).UTC(), Temps: map[time.Time]float64{day.UTC(): 40}})
	// Both models learn 12 at 23:00 and 11 at midnight. The station is
	// 4 degrees warmer at issue, so the one-hour forecast is 11+3 = 14.
	short, long := HourlyShadow(day, obs, ec, uk)
	if short != (ShadowScore{Count: 1, RawEC: 1, RawUK: 0, LocalEC: 1, LocalUK: 1, Blend: 1, Capped: 1}) {
		t.Fatalf("short %+v long %+v", short, long)
	}
	// At four hours the residual expires. Local forecasts are 10 and 14,
	// so their blend predicts 12 against 11.5 observed.
	if long != (ShadowScore{Count: 1, RawEC: 2.5, RawUK: 7.5, LocalEC: 1.5, LocalUK: 2.5, Blend: 0.5, Capped: 0.5}) {
		t.Fatalf("long %+v", long)
	}
	if s, l := HourlyShadow(day, obs, ec[1:], uk); s.Count+l.Count != 0 {
		t.Fatal("scored with only two historical samples")
	}
	obs[1].CreatedAt = obs[1].ObservedAt.Add(2 * time.Minute)
	if s, _ := HourlyShadow(day, obs, ec, uk); s != short {
		t.Errorf("lost history received before calibration: %+v", s)
	}
	obs[len(obs)-4].CreatedAt = issue.Add(time.Second)
	if s, l := HourlyShadow(day, obs, ec, uk); s.Count != 0 || l != long {
		t.Fatalf("late reading should only exclude short leads: %+v %+v", s, l)
	}
}

func TestLocalHourlyTemperature(t *testing.T) {
	at := time.Date(2026, 12, 7, 13, 0, 0, 0, time.UTC)
	calibration := HourlyCalibration{loc: time.UTC}
	for h := range calibration.samples {
		calibration.samples[h] = 3
	}
	e, u := map[time.Time]float64{}, map[time.Time]float64{}
	for i := 0; i <= 25; i++ {
		target := at.Add(time.Duration(i) * time.Hour)
		e[target] = 10
		u[target] = 14
	}
	e[at.Add(time.Hour)] = 14
	u[at.Add(time.Hour)] = 18
	// At 13:30 the interpolated model is 14. A 16 degree reading adds
	// 7/8 of the two-degree residual at 14:00, never the full warming trend.
	now := at.Add(30 * time.Minute)
	obs := []store.TemperatureReading{{ObservedAt: now, CreatedAt: now, Temp: 16}}
	m := calibration.Model(now, obs, e, u)
	if got, free := m.Temperature(at.Add(time.Hour)); free == nil || got != 17.8 || *free != got {
		t.Fatalf("next hour %v", got)
	}
	// At 15:00 only 5/8 of the residual remains on a 12 degree base.
	if got, free := m.Temperature(at.Add(2 * time.Hour)); free == nil || got != 13.3 {
		t.Fatalf("second hour %v", got)
	}
	for _, delta := range []float64{-12, 12} {
		target := at.Add(5 * time.Hour)
		u[target] = 10 + delta
		want := 6.0
		if delta > 0 {
			want = 14
		}
		if got, free := m.Temperature(target); free == nil || got != want || *free != 10+delta/2 {
			t.Fatalf("capped %v want %v, expected uncapped %v", got, want, 10+delta/2)
		}
	}
	if _, free := m.Temperature(at.Add(25 * time.Hour)); free != nil {
		t.Fatal("extrapolated beyond 24 hours")
	}
	stale := calibration.Model(now.Add(11*time.Minute), obs, e, u)
	if _, free := stale.Temperature(at.Add(time.Hour)); free != nil {
		t.Fatal("used stale reading")
	}
	if _, free := stale.Temperature(at.Add(6 * time.Hour)); free == nil {
		t.Fatal("lost long lead without current station")
	}
}
