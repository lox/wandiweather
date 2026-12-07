package ingest

import (
	"database/sql"
	"sort"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

func TestValidateObservation(t *testing.T) {
	tests := []struct {
		name      string
		obs       *models.Observation
		wantFlags []string
	}{
		{
			name: "valid observation - no flags",
			obs: &models.Observation{
				Temp:           sql.NullFloat64{Float64: 25.0, Valid: true},
				Humidity:       sql.NullInt64{Int64: 60, Valid: true},
				WindDir:        sql.NullInt64{Int64: 180, Valid: true},
				WindSpeed:      sql.NullFloat64{Float64: 15.0, Valid: true},
				Pressure:       sql.NullFloat64{Float64: 1013.0, Valid: true},
				SolarRadiation: sql.NullFloat64{Float64: 500.0, Valid: true},
				PrecipRate:     sql.NullFloat64{Float64: 0.0, Valid: true},
				PrecipTotal:    sql.NullFloat64{Float64: 5.0, Valid: true},
			},
			wantFlags: nil,
		},
		{
			name: "temp too cold",
			obs: &models.Observation{
				Temp: sql.NullFloat64{Float64: -15.0, Valid: true},
			},
			wantFlags: []string{FlagTempOutOfRange},
		},
		{
			name: "temp too hot",
			obs: &models.Observation{
				Temp: sql.NullFloat64{Float64: 55.0, Valid: true},
			},
			wantFlags: []string{FlagTempOutOfRange},
		},
		{
			name: "temp at cold boundary - valid",
			obs: &models.Observation{
				Temp: sql.NullFloat64{Float64: -10.0, Valid: true},
			},
			wantFlags: nil,
		},
		{
			name: "temp at hot boundary - valid",
			obs: &models.Observation{
				Temp: sql.NullFloat64{Float64: 50.0, Valid: true},
			},
			wantFlags: nil,
		},
		{
			name: "lower sensor boundaries - valid",
			obs: &models.Observation{
				Humidity:       sql.NullInt64{Int64: 0, Valid: true},
				WindDir:        sql.NullInt64{Int64: 0, Valid: true},
				WindSpeed:      sql.NullFloat64{Float64: 0.0, Valid: true},
				Pressure:       sql.NullFloat64{Float64: 900.0, Valid: true},
				SolarRadiation: sql.NullFloat64{Float64: 0.0, Valid: true},
			},
			wantFlags: nil,
		},
		{
			name: "upper sensor boundaries - valid",
			obs: &models.Observation{
				Humidity:  sql.NullInt64{Int64: 100, Valid: true},
				WindDir:   sql.NullInt64{Int64: 360, Valid: true},
				WindSpeed: sql.NullFloat64{Float64: 200.0, Valid: true},
				Pressure:  sql.NullFloat64{Float64: 1100.0, Valid: true},
			},
			wantFlags: nil,
		},
		{
			name: "humidity negative",
			obs: &models.Observation{
				Humidity: sql.NullInt64{Int64: -5, Valid: true},
			},
			wantFlags: []string{FlagHumidityInvalid},
		},
		{
			name: "humidity over 100",
			obs: &models.Observation{
				Humidity: sql.NullInt64{Int64: 105, Valid: true},
			},
			wantFlags: []string{FlagHumidityInvalid},
		},
		{
			name: "wind direction negative",
			obs: &models.Observation{
				WindDir: sql.NullInt64{Int64: -10, Valid: true},
			},
			wantFlags: []string{FlagWindDirInvalid},
		},
		{
			name: "wind direction over 360",
			obs: &models.Observation{
				WindDir: sql.NullInt64{Int64: 400, Valid: true},
			},
			wantFlags: []string{FlagWindDirInvalid},
		},
		{
			name: "wind speed negative",
			obs: &models.Observation{
				WindSpeed: sql.NullFloat64{Float64: -5.0, Valid: true},
			},
			wantFlags: []string{FlagWindSpeedUnlikely},
		},
		{
			name: "wind speed over 200",
			obs: &models.Observation{
				WindSpeed: sql.NullFloat64{Float64: 250.0, Valid: true},
			},
			wantFlags: []string{FlagWindSpeedUnlikely},
		},
		{
			name: "pressure too low",
			obs: &models.Observation{
				Pressure: sql.NullFloat64{Float64: 850.0, Valid: true},
			},
			wantFlags: []string{FlagPressureOutOfRange},
		},
		{
			name: "pressure too high",
			obs: &models.Observation{
				Pressure: sql.NullFloat64{Float64: 1150.0, Valid: true},
			},
			wantFlags: []string{FlagPressureOutOfRange},
		},
		{
			name: "solar radiation negative",
			obs: &models.Observation{
				SolarRadiation: sql.NullFloat64{Float64: -10.0, Valid: true},
			},
			wantFlags: []string{FlagSolarNegative},
		},
		{
			name: "precip rate negative",
			obs: &models.Observation{
				PrecipRate: sql.NullFloat64{Float64: -1.0, Valid: true},
			},
			wantFlags: []string{FlagPrecipNegative},
		},
		{
			name: "precip total negative",
			obs: &models.Observation{
				PrecipTotal: sql.NullFloat64{Float64: -2.0, Valid: true},
			},
			wantFlags: []string{FlagPrecipNegative},
		},
		{
			name: "multiple flags - temp and humidity",
			obs: &models.Observation{
				Temp:     sql.NullFloat64{Float64: 60.0, Valid: true},
				Humidity: sql.NullInt64{Int64: 150, Valid: true},
			},
			wantFlags: []string{FlagTempOutOfRange, FlagHumidityInvalid},
		},
		{
			name: "null fields - no flags",
			obs: &models.Observation{
				Temp:     sql.NullFloat64{Valid: false},
				Humidity: sql.NullInt64{Valid: false},
			},
			wantFlags: nil,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ValidateObservation(tt.obs)
			sort.Strings(got)
			want := append([]string(nil), tt.wantFlags...)
			sort.Strings(want)
			if len(got) != len(want) {
				t.Errorf("ValidateObservation() = %v, want %v", got, want)
				return
			}
			for i := range want {
				if got[i] != want[i] {
					t.Errorf("ValidateObservation() = %v, want %v", got, want)
					return
				}
			}
		})
	}
}

func TestParseForecastsPreservesDaypartRainTiming(t *testing.T) {
	jsonData := []byte(`{
	"validTimeLocal": ["2025-01-20T07:00:00+1100", "2025-01-21T07:00:00+1100"],
	"calendarDayTemperatureMax": [28.0, 30.0],
	"calendarDayTemperatureMin": [15.0, 18.0],
	"narrative": ["Showers tonight", "Rain easing"],
	"daypart": [{
		"precipChance": [10, 70, 80, 30],
		"qpf": [0.0, 4.5, 8.0, 1.0],
		"windSpeed": [15, 10, 20, 12],
		"windDirectionCardinal": ["N", "NE", "NW", "W"]
	}]
	}`)

	forecasts, result, err := parseForecasts(jsonData, "-36.794,146.977", time.Date(2025, 1, 19, 20, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatalf("parseForecasts: %v", err)
	}
	if result.RecordCount != 2 {
		t.Fatalf("RecordCount = %d, want 2", result.RecordCount)
	}
	if len(forecasts) != 2 {
		t.Fatalf("len(forecasts) = %d, want 2", len(forecasts))
	}

	first := forecasts[0]
	if !first.PrecipChanceDay.Valid || first.PrecipChanceDay.Int64 != 10 {
		t.Fatalf("first.PrecipChanceDay = %+v, want 10", first.PrecipChanceDay)
	}
	if !first.PrecipChanceNight.Valid || first.PrecipChanceNight.Int64 != 70 {
		t.Fatalf("first.PrecipChanceNight = %+v, want 70", first.PrecipChanceNight)
	}
	if !first.PrecipAmountDay.Valid || first.PrecipAmountDay.Float64 != 0 {
		t.Fatalf("first.PrecipAmountDay = %+v, want 0", first.PrecipAmountDay)
	}
	if !first.PrecipAmountNight.Valid || first.PrecipAmountNight.Float64 != 4.5 {
		t.Fatalf("first.PrecipAmountNight = %+v, want 4.5", first.PrecipAmountNight)
	}
	if !first.PrecipChance.Valid || first.PrecipChance.Int64 != 70 {
		t.Fatalf("first.PrecipChance = %+v, want aggregate max 70", first.PrecipChance)
	}
	if !first.PrecipAmount.Valid || first.PrecipAmount.Float64 != 4.5 {
		t.Fatalf("first.PrecipAmount = %+v, want aggregate 4.5", first.PrecipAmount)
	}
	if !first.TempMin.Valid || first.TempMin.Float64 != 15.0 {
		t.Fatalf("first.TempMin = %+v, want 15.0", first.TempMin)
	}
	if !forecasts[1].TempMax.Valid || forecasts[1].TempMax.Float64 != 30.0 {
		t.Fatalf("forecasts[1].TempMax = %+v, want 30.0", forecasts[1].TempMax)
	}
}

func TestParsePrecipRange(t *testing.T) {
	tests := []struct {
		input   string
		wantVal float64
		wantOk  bool
	}{
		{"0 to 5 mm", 5, true},
		{"0 to 1 mm", 1, true},
		{"0 to 20 mm", 20, true},
		{"1 to 5 mm", 5, true},
		{"0.5 to 2.5 mm", 2.5, true},
		{"0 mm", 0, true},
		{"5 mm", 5, true},
		{"", 0, false},
		{"unknown", 0, false},
	}

	for _, tt := range tests {
		t.Run(tt.input, func(t *testing.T) {
			got := parsePrecipRange(tt.input)
			if got.Valid != tt.wantOk {
				t.Errorf("parsePrecipRange(%q).Valid = %v, want %v", tt.input, got.Valid, tt.wantOk)
			}
			if got.Valid && got.Float64 != tt.wantVal {
				t.Errorf("parsePrecipRange(%q).Float64 = %v, want %v", tt.input, got.Float64, tt.wantVal)
			}
		})
	}
}
