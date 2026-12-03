package forecast

import (
	"database/sql"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"

	_ "modernc.org/sqlite"
)

func TestCapCorrection(t *testing.T) {
	tests := []struct {
		name       string
		correction float64
		limit      float64
		want       float64
	}{
		{"within positive limit", 5.0, 8.0, 5.0},
		{"within negative limit", -5.0, 8.0, -5.0},
		{"at positive limit", 8.0, 8.0, 8.0},
		{"at negative limit", -8.0, 8.0, -8.0},
		{"exceeds positive limit", 12.0, 8.0, 8.0},
		{"exceeds negative limit", -12.0, 8.0, -8.0},
		{"zero correction", 0.0, 8.0, 0.0},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := capCorrection(tt.correction, tt.limit)
			if got != tt.want {
				t.Errorf("capCorrection(%v, %v) = %v, want %v", tt.correction, tt.limit, got, tt.want)
			}
		})
	}
}

func TestTotalCorrectionClamping(t *testing.T) {
	tests := []struct {
		name             string
		rawMax           float64
		biasMax          float64
		nowcastAdj       float64
		wantCorrectedMax float64
	}{
		{
			name:             "no clamping needed - small positive correction",
			rawMax:           25.0,
			biasMax:          0.0,
			nowcastAdj:       3.0,
			wantCorrectedMax: 28.0,
		},
		{
			name:             "no clamping needed - small negative correction",
			rawMax:           25.0,
			biasMax:          0.0,
			nowcastAdj:       -3.0,
			wantCorrectedMax: 22.0,
		},
		{
			name:             "clamp large positive correction to +10",
			rawMax:           20.0,
			biasMax:          -8.0,
			nowcastAdj:       4.0,
			wantCorrectedMax: 30.0,
		},
		{
			name:             "clamp large negative correction to -10",
			rawMax:           30.0,
			biasMax:          8.0,
			nowcastAdj:       -4.0,
			wantCorrectedMax: 20.0,
		},
		{
			name:             "exactly at +10 limit - no clamp",
			rawMax:           20.0,
			biasMax:          -6.0,
			nowcastAdj:       4.0,
			wantCorrectedMax: 30.0,
		},
		{
			name:             "exactly at -10 limit - no clamp",
			rawMax:           30.0,
			biasMax:          6.0,
			nowcastAdj:       -4.0,
			wantCorrectedMax: 20.0,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			adjustment := capCorrection(tt.nowcastAdj, maxAdjustment)
			correctedMax := tt.rawMax - tt.biasMax + adjustment

			totalCorrection := correctedMax - tt.rawMax
			if totalCorrection > maxTotalCorrection {
				correctedMax = tt.rawMax + maxTotalCorrection
			} else if totalCorrection < -maxTotalCorrection {
				correctedMax = tt.rawMax - maxTotalCorrection
			}

			if correctedMax != tt.wantCorrectedMax {
				t.Errorf("correctedMax = %v, want %v", correctedMax, tt.wantCorrectedMax)
			}
		})
	}
}

func TestNowcastAdjustmentCapped(t *testing.T) {
	tests := []struct {
		name       string
		adjustment float64
		want       float64
	}{
		{"within limit", 3.0, 3.0},
		{"exceeds positive limit", 6.0, maxAdjustment},
		{"exceeds negative limit", -6.0, -maxAdjustment},
		{"exactly at limit", maxAdjustment, maxAdjustment},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := capCorrection(tt.adjustment, maxAdjustment)
			if got != tt.want {
				t.Errorf("capCorrection(%v, maxAdjustment) = %v, want %v", tt.adjustment, got, tt.want)
			}
		})
	}
}

func TestBiasCorrectorComputeStatsClearsStaleWangarattaBOMStats(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	st := store.New(db, time.UTC)
	if err := st.Migrate(); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	// Seed a stale Wangaratta correction stats row (simulating pre-cutover prod state).
	if err := st.UpsertCorrectionStats(store.CorrectionStats{
		Source:        "bom_daily_api",
		Target:        "tmax",
		DayOfForecast: 1,
		Regime:        "all",
		WindowDays:    30,
		SampleSize:    30,
		MeanBias:      1.2,
	}); err != nil {
		t.Fatalf("seed stale BOM stats: %v", err)
	}

	// Only Wangaratta r3811m verification exists for bom_daily_api, plus WU verification.
	yesterday := time.Now().UTC().Truncate(24*time.Hour).AddDate(0, 0, -1)
	if err := st.InsertForecast(models.Forecast{
		Source:        "bom_daily_api",
		FetchedAt:     yesterday.Add(-12 * time.Hour),
		ValidDate:     yesterday,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 30, Valid: true},
		LocationID:    sql.NullString{String: "r3811m", Valid: true},
	}); err != nil {
		t.Fatalf("insert bom forecast: %v", err)
	}
	if err := st.InsertForecast(models.Forecast{
		Source:        "wu",
		FetchedAt:     yesterday.Add(-12 * time.Hour),
		ValidDate:     yesterday,
		DayOfForecast: 1,
		TempMax:       sql.NullFloat64{Float64: 26, Valid: true},
	}); err != nil {
		t.Fatalf("insert wu forecast: %v", err)
	}
	fcs, err := st.GetForecastsForDate(yesterday)
	if err != nil {
		t.Fatalf("GetForecastsForDate: %v", err)
	}
	for _, fc := range fcs {
		bias := 1.0
		if fc.Source == "bom_daily_api" {
			bias = 4.0
		}
		if err := st.InsertForecastVerification(models.ForecastVerification{
			ForecastID:  fc.ID,
			ValidDate:   yesterday,
			BiasTempMax: sql.NullFloat64{Float64: bias, Valid: true},
		}); err != nil {
			t.Fatalf("InsertForecastVerification: %v", err)
		}
	}

	bc := NewBiasCorrector(st)
	if err := bc.ComputeStats(30); err != nil {
		t.Fatalf("ComputeStats: %v", err)
	}

	bomStats, err := st.GetCorrectionStats("bom_daily_api", "tmax", 1)
	if err != nil {
		t.Fatalf("GetCorrectionStats bom: %v", err)
	}
	if bomStats != nil {
		t.Fatalf("expected stale bom_daily_api stats to be cleared, got %+v", bomStats)
	}

	wuStats, err := st.GetCorrectionStats("wu", "tmax", 1)
	if err != nil || wuStats == nil || wuStats.MeanBias != 1.0 {
		t.Fatalf("wu stats = %+v (err=%v), want MeanBias 1.0", wuStats, err)
	}
}
