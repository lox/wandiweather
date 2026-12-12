package api

import (
	"database/sql"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

// scenario is a seeded day of station readings and forecasts that the
// cross-surface tests and the snapshot harness serve through the real
// handlers. Dates are relative to today because some store reads still use
// the wall clock rather than the server's.
type scenario struct {
	name string
	// temp is IWANDI25's temperature at a local time.
	temp func(local time.Time) float64
	// offlineFrom, when set, is the local hour offset from today's midnight
	// (negative for yesterday) after which IWANDI25 stops reporting.
	offlineFrom *time.Duration
	// wu and bom are {min, max} for today and the next four days.
	wu, bom [5][2]float64
	// rainChance is the hourly rain chance at a local time, and rainMM the
	// hourly rain amount (none when nil).
	rainChance func(local time.Time) float64
	rainMM     func(local time.Time) float64
	// cloudCover is the hourly cloud cover (%) at a local time, which sets
	// the "now" and tonight sky while BOM hourly is unavailable.
	cloudCover func(local time.Time) float64
}

func hours(h float64) *time.Duration {
	d := time.Duration(h * float64(time.Hour))
	return &d
}

// diurnal is a smooth day: lo at 6 AM, hi at 3 PM.
func diurnal(lo, hi float64) func(time.Time) float64 {
	return func(t time.Time) float64 {
		h := float64(t.Hour()) + float64(t.Minute())/60
		phase := math.Cos((h - 15) / 24 * 2 * math.Pi)
		return math.Round((lo+(hi-lo)*(phase+1)/2)*10) / 10
	}
}

var scenarios = []scenario{
	{
		name:       "clear_day",
		temp:       diurnal(9, 27),
		wu:         [5][2]float64{{8, 27}, {9, 28}, {11, 30}, {12, 24}, {7, 20}},
		bom:        [5][2]float64{{9, 26}, {10, 27}, {12, 29}, {13, 23}, {8, 21}},
		rainChance: func(time.Time) float64 { return 5 },
		cloudCover: func(time.Time) float64 { return 10 },
	},
	{
		// BOM and WU disagree on the low, and showers arrive overnight.
		name: "wet_night",
		temp: diurnal(14, 23),
		wu:   [5][2]float64{{7, 24}, {8, 22}, {10, 25}, {11, 26}, {9, 21}},
		bom:  [5][2]float64{{11, 22}, {12, 21}, {11, 24}, {12, 25}, {10, 22}},
		rainChance: func(t time.Time) float64 {
			if t.Hour() >= 20 || t.Hour() < 6 {
				return 70
			}
			return 20
		},
		rainMM: func(t time.Time) float64 {
			if t.Hour() >= 20 || t.Hour() < 6 {
				return 1.2
			}
			return 0
		},
		cloudCover: func(t time.Time) float64 {
			if t.Hour() >= 18 || t.Hour() < 6 {
				return 90
			}
			return 50
		},
	},
	{
		// IWANDI25 went quiet at 11 PM last night on 30°, above BOM's
		// max + 3, so a surface that reads the stale reading as "now"
		// falls back from BOM's max to WU's.
		name:        "station_offline",
		temp:        func(time.Time) float64 { return 30 },
		offlineFrom: hours(-1),
		wu:          [5][2]float64{{14, 23}, {13, 24}, {12, 22}, {11, 21}, {10, 20}},
		bom:         [5][2]float64{{15, 25}, {14, 25}, {13, 23}, {12, 22}, {11, 21}},
		rainChance:  func(time.Time) float64 { return 10 },
		cloudCover:  func(time.Time) float64 { return 40 },
	},
}

// seedScenario fills an in-memory store with sc on the local date of day
// and returns a server whose clock is pinned to now.
func seedScenario(t testing.TB, sc scenario, day, now time.Time) *Server {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	loc := day.Location()
	st := store.New(db, loc)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	for _, s := range []models.Station{
		{StationID: "IWANDI25", Name: "Wandiligong", Elevation: 386, ElevationTier: "local", IsPrimary: true, Active: true},
		{StationID: "IBRIGH180", Name: "Bright Upper", Elevation: 720, ElevationTier: "upper", Active: true},
	} {
		if err := st.UpsertStation(s); err != nil {
			t.Fatalf("UpsertStation: %v", err)
		}
	}

	y, m, d := day.Date()
	midnight := time.Date(y, m, d, 0, 0, 0, 0, loc)
	fetched := midnight.Add(-time.Hour)

	for at := midnight.Add(-24 * time.Hour); !at.After(now); at = at.Add(10 * time.Minute) {
		if sc.offlineFrom != nil && !at.Before(midnight.Add(*sc.offlineFrom)) {
			break
		}
		temp := sc.temp(at)
		for _, o := range []models.Observation{
			{StationID: "IWANDI25", Temp: sql.NullFloat64{Float64: temp, Valid: true}},
			{StationID: "IBRIGH180", Temp: sql.NullFloat64{Float64: temp - 2, Valid: true}},
		} {
			o.ObservedAt = at.UTC()
			o.ObsType = models.ObsTypeInstant
			o.Humidity = sql.NullInt64{Int64: 60, Valid: true}
			o.PrecipRate = sql.NullFloat64{Float64: 0, Valid: true}
			o.PrecipTotal = sql.NullFloat64{Float64: 0, Valid: true}
			if err := st.InsertObservation(o); err != nil {
				t.Fatalf("InsertObservation: %v", err)
			}
		}
	}

	for i := 0; i < 5; i++ {
		valid := time.Date(y, m, d+i, 0, 0, 0, 0, time.UTC)
		for _, f := range []models.Forecast{
			{Source: "wu", TempMin: nullF(sc.wu[i][0]), TempMax: nullF(sc.wu[i][1]),
				Narrative: sql.NullString{String: "Partly cloudy.", Valid: true}},
			{Source: "bom_daily_api", TempMin: nullF(sc.bom[i][0]), TempMax: nullF(sc.bom[i][1]),
				Narrative:    sql.NullString{String: "Partly cloudy", Valid: true},
				LocationID:   sql.NullString{String: "r32wbd", Valid: true},
				PrecipChance: sql.NullInt64{Int64: int64(sc.rainChance(midnight.AddDate(0, 0, i).Add(21 * time.Hour))), Valid: true}},
		} {
			f.FetchedAt = fetched.UTC()
			f.ValidDate = valid
			f.DayOfForecast = i
			if err := st.InsertForecast(f); err != nil {
				t.Fatalf("InsertForecast %s: %v", f.Source, err)
			}
		}
	}

	// Day-1 bias stats, so every day's temps go through bias correction
	// (day 1 exactly, the other days by fallback). The biases differ per
	// source and target so a precedence mix-up changes the output.
	for _, c := range []store.CorrectionStats{
		{Source: "wu", Target: "tmax", MeanBias: -2.6},
		{Source: "wu", Target: "tmin", MeanBias: 1.3},
		{Source: "bom_daily_api", Target: "tmax", MeanBias: -1.4},
		{Source: "bom_daily_api", Target: "tmin", MeanBias: 0.7},
	} {
		c.DayOfForecast, c.Regime, c.WindowDays, c.SampleSize, c.UpdatedAt = 1, "all", 30, 14, fetched.UTC()
		if err := st.UpsertCorrectionStats(c); err != nil {
			t.Fatalf("UpsertCorrectionStats: %v", err)
		}
	}

	// Hourly forecasts come from Open-Meteo ECMWF, the live hourly source
	// since BOM blocked automated requests (Dec 2026).
	for h := 0; h < 96; h++ {
		start := midnight.Add(time.Duration(h) * time.Hour)
		components := []models.ForecastComponent{
			{Metric: models.ForecastMetricTemperature, Value: nullF(sc.temp(start)),
				Unit: sql.NullString{String: models.ForecastUnitCelsius, Valid: true}},
			{Metric: models.ForecastMetricPrecipChance, Value: nullF(sc.rainChance(start)),
				Unit: sql.NullString{String: models.ForecastUnitPercent, Valid: true}},
			{Metric: models.ForecastMetricCloudCover, Value: nullF(sc.cloudCover(start)),
				Unit: sql.NullString{String: models.ForecastUnitPercent, Valid: true}},
		}
		if sc.rainMM != nil {
			components = append(components, models.ForecastComponent{
				Metric: models.ForecastMetricPrecipAmount, Value: nullF(sc.rainMM(start)),
				Unit: sql.NullString{String: models.ForecastUnitMillimetres, Valid: true}})
		}
		if err := st.InsertForecastPeriod(models.ForecastPeriod{
			Source:       "open_meteo_ecmwf_ifs",
			FetchedAt:    fetched.UTC(),
			ValidDate:    time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC),
			Period:       "hourly",
			PeriodStart:  start.UTC(),
			PeriodEnd:    start.Add(time.Hour).UTC(),
			IsNight:      start.Hour() >= 20 || start.Hour() < 6,
			LocationID:   sql.NullString{String: "-36.794,146.977", Valid: true},
			RawPeriodKey: start.UTC().Format(time.RFC3339),
			Components:   components,
		}); err != nil {
			t.Fatalf("InsertForecastPeriod: %v", err)
		}
	}

	srv := NewServer(st, "0", loc, nil, t.TempDir())
	srv.now = func() time.Time { return now }
	return srv
}

func nullF(v float64) sql.NullFloat64 { return sql.NullFloat64{Float64: v, Valid: true} }

// getJSON serves path and decodes it generically, so the tests keep working
// as endpoints gain fields.
func getJSON(t testing.TB, srv *Server, path string) any {
	t.Helper()
	w := httptest.NewRecorder()
	srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET %s = %d: %s", path, w.Code, w.Body.String())
	}
	var v any
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %s: %v", path, err)
	}
	return v
}

// field walks v by object keys and returns the value, or nil.
func field(v any, keys ...string) any {
	for _, k := range keys {
		m, ok := v.(map[string]any)
		if !ok {
			return nil
		}
		v = m[k]
	}
	return v
}

// findItem returns the first element of the array at v whose key is true.
func findItem(v any, key string) any {
	items, _ := v.([]any)
	for _, it := range items {
		if b, _ := field(it, key).(bool); b {
			return it
		}
	}
	return nil
}
