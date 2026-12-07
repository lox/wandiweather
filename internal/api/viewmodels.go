package api

import (
	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
	"time"
)

// CurrentData contains all the data needed to render the current conditions view.
type CurrentData struct {
	Primary        *models.Observation
	ValleyTemp     float64
	TempChangeRate *float64
	FeelsLike      *float64
	Stations       map[string]*models.Observation
	StationMeta    map[string]models.Station
	AllStations    []StationReading
	ValleyFloor    []StationReading
	MidSlope       []StationReading
	Upper          []StationReading
	Inversion      *InversionStatus
	TodayForecast  *TodayForecast
	TodayStats     *TodayStats
	RainHistory    *store.RainHistory
	AirQuality     *ecowitt.AirQualityReading
	LastUpdated    time.Time
	Moon           *MoonData
	Alerts         []emergency.Alert
	UrgentAlerts   []emergency.Alert
	FireDanger     *emergency.FireDangerForecast
	HasValleyTemp  bool                      `json:"-"`
	BaseCondition  forecast.WeatherCondition `json:"-"`
	ConditionLabel string                    `json:"-"`
	IsNight        bool                      `json:"-"`
	WindDirCompass string                    `json:"-"`
	PrimaryElev    float64                   `json:"-"`
	HasPrecipRate  bool                      `json:"-"`
	PrecipRate     float64                   `json:"-"`
	HasAirWarning  bool                      `json:"-"`
}

// MoonData contains moon phase information for display.
type MoonData struct {
	Phase        string // e.g., "Waxing Gibbous"
	Illumination int    // 0-100 percentage
	Emoji        string // 🌑🌒🌓🌔🌕🌖🌗🌘
}

// IndexData wraps CurrentData with additional page-level data.
type IndexData struct {
	*CurrentData
	Palette         forecast.Palette
	WeatherOverride string // Optional override for testing (e.g., "storm_night")
}

// TodayForecast contains the processed forecast for today.
type TodayForecast struct {
	TempMax           float64
	TempMin           float64
	TempMaxPreNowcast float64 // max temp before nowcast adjustment (for UI "revised from" display)
	NowcastApplied    bool
	NowcastAdjustment float64
	PrecipChance      int64
	PrecipAmount      float64
	PrecipDisplay     string
	Narrative         string
	// Period is which part of the day Narrative describes: "today",
	// "rest_of_today" or "tonight"; PeriodLabel is its title.
	Period      string
	PeriodLabel string
	// TonightLow and TomorrowHigh are set in the tonight period, from the
	// same values as tomorrow in the 5-day outlook.
	TonightLow   *float64
	TomorrowHigh *float64
	// PeriodPrecipChance is the highest BOM hourly rain chance tonight.
	PeriodPrecipChance *int
	HasPrecip          bool
	UVMax              *float64
	UVCategory         string
	UVStartTime        *time.Time
	UVEndTime          *time.Time
	Explanation        forecast.TempExplanation
}

// TonightRainChance returns PeriodPrecipChance, or 0 without one.
func (tf *TodayForecast) TonightRainChance() int {
	if tf.PeriodPrecipChance == nil {
		return 0
	}
	return *tf.PeriodPrecipChance
}

// TodayStats contains observed statistics for today.
type TodayStats struct {
	MinTemp      float64
	MaxTemp      float64
	MinTempValid bool
	MaxTempValid bool
	MinTempTime  string
	MaxTempTime  string
	RainTotal    float64
	HasRain      bool
	MaxWind      float64
	MaxGust      float64
	HasWind      bool
	MaxUV        float64
	MaxUVValid   bool
	MaxUVTime    string
}

// StationReading pairs a station with its latest observation.
type StationReading struct {
	Station models.Station
	Obs     *models.Observation
}

// InversionStatus indicates whether a temperature inversion is active.
type InversionStatus struct {
	Active    bool
	Strength  float64
	ValleyAvg float64
	MidAvg    float64
	UpperAvg  float64
}

// ForecastData contains multi-day forecast information.
type ForecastData struct {
	Days       []ForecastDay
	SourceMeta string
	WUStats    *models.VerificationStats
	BOMStats   *models.VerificationStats
	HasStats   bool
}

// HourlyForecastData contains upcoming hourly forecast points for Wandiligong.
type HourlyForecastData struct {
	Source       string                `json:"source"`
	LocationID   string                `json:"location_id"`
	LocationName string                `json:"location_name"`
	FetchedAt    *time.Time            `json:"fetched_at,omitempty"`
	Stale        bool                  `json:"stale"`
	Hours        []HourlyForecastPoint `json:"hours"`
}

// HourlyForecastPoint represents one hourly forecast interval.
// BOM precipitation values apply to the enclosing 3-hour window ending at PrecipWindowEnd.
type HourlyForecastPoint struct {
	Time              time.Time  `json:"time"`
	IsNight           bool       `json:"is_night"`
	Temp              *float64   `json:"temp,omitempty"`
	FeelsLike         *float64   `json:"feels_like,omitempty"`
	Dewpoint          *float64   `json:"dewpoint,omitempty"`
	Humidity          *int       `json:"humidity,omitempty"`
	UV                *float64   `json:"uv,omitempty"`
	PrecipChance      *int       `json:"precip_chance,omitempty"`
	PrecipMin         *float64   `json:"precip_min,omitempty"`
	PrecipMax         *float64   `json:"precip_max,omitempty"`
	PrecipWindowHours int        `json:"precip_window_hours,omitempty"`
	PrecipWindowEnd   *time.Time `json:"precip_window_end,omitempty"`
	WindSpeed         *float64   `json:"wind_speed,omitempty"`
	WindGust          *float64   `json:"wind_gust,omitempty"`
	WindDir           string     `json:"wind_dir,omitempty"`
}

// ForecastDay represents a single day's forecast.
type ForecastDay struct {
	Date            time.Time
	DayName         string
	DateStr         string
	IsToday         bool
	WU              *models.Forecast
	BOM             *models.Forecast
	WUCorrectedMax  *float64 `json:"wu_corrected_max,omitempty"`
	WUCorrectedMin  *float64 `json:"wu_corrected_min,omitempty"`
	BOMCorrectedMax *float64 `json:"bom_corrected_max,omitempty"`
	BOMCorrectedMin *float64 `json:"bom_corrected_min,omitempty"`
	DisplayMax      *float64 `json:"display_max,omitempty"`
	DisplayMin      *float64 `json:"display_min,omitempty"`
	// CloudyNightMin is the low of a night forecast cloudy or wet (the
	// warmer raw low), which skips WU's clear-night correction.
	CloudyNightMin     *float64 `json:"cloudy_night_min,omitempty"`
	GeneratedNarrative string   `json:"generated_narrative"`
	PrecipDisplay      string   `json:"precip_display,omitempty"`
	BarLeftPct         float64  `json:"-"`
	BarWidthPct        float64  `json:"-"`
	HasRangeBar        bool     `json:"-"`
	EffectiveMin       *float64 `json:"-"`
	EffectiveMax       *float64 `json:"-"`
	EffectivePrecipPct int64    `json:"-"`
	HasPrecipChance    bool     `json:"-"`
	// wuNightText marks today's WU narrative as WU's night text, which WU
	// substitutes for the day part from mid-afternoon.
	wuNightText bool
}

// ChartData contains data for the dashboard charts.
type ChartData struct {
	Labels     []string             `json:"labels"`
	Series     []ChartSeries        `json:"series"`
	AirQuality *AirQualityChartData `json:"air_quality,omitempty"`
}

// ChartSeries represents a single series in the chart.
type ChartSeries struct {
	Name  string    `json:"name"`
	Data  []float64 `json:"data"`
	Color string    `json:"color"`
}

// AirQualityChartData contains the 24-hour Ecowitt chart series.
type AirQualityChartData struct {
	Labels []string   `json:"labels"`
	PM25   []float64  `json:"pm25"`
	AQI    []*float64 `json:"aqi,omitempty"`
	HasAQI bool       `json:"has_aqi"`
}

// AccuracyData contains forecast verification statistics.
type AccuracyData struct {
	Palette        forecast.Palette
	WUStats        *models.VerificationStats
	BOMStats       *models.VerificationStats
	CorrectedStats *store.CorrectedAccuracyStats
	UniqueDays     int
	History        []VerificationRow
	ChartLabels    []string
	ChartWUMax     []float64
	ChartWUMin     []float64
	ChartBOMMax    []float64
	ChartBOMMin    []float64
	LeadTimeData   []LeadTimeRow
	RegimeStats    []RegimeRow
	RainStats      []RainStatsDisplay
}

// VerificationRow represents a single verification entry.
type VerificationRow struct {
	Date         string
	Source       string
	ForecastMax  float64
	ForecastMin  float64
	ActualMax    float64
	ActualMin    float64
	BiasMax      float64
	MaxBiasClass string
	Regime       string
	RegimeBadge  string
}

// RegimeRow represents regime-based accuracy statistics.
type RegimeRow struct {
	Regime    string
	Label     string
	Badge     string
	Color     string
	WUMAEMax  float64
	WUMAEMin  float64
	BOMMAEMax float64
	BOMMAEMin float64
	WUDays    int
	BOMDays   int
}

// LeadTimeRow represents accuracy by forecast lead time.
type LeadTimeRow struct {
	LeadTime  int
	WUMAEMax  float64
	WUMAEMin  float64
	BOMMAEMax float64
	BOMMAEMin float64
	WUDays    int
	BOMDays   int
}

type RainStatsDisplay struct {
	Source          string
	Days            int
	RainDays        int
	Hits            int
	FalseAlarms     int
	Misses          int
	CorrectDry      int
	DetectionPct    float64
	FalseAlarmPct   float64
	AccuracyPct     float64
	MAEPrecip       float64
	DetectionClass  string
	FalseAlarmClass string
	AccuracyClass   string
}

// DataPageData contains data health and statistics.
type DataPageData struct {
	Palette           forecast.Palette
	SchemaVersion     int
	TotalObservations int64
	TotalForecasts    int64
	RawPayloadCount   int64
	RawPayloadSizeKB  int64
	DatabaseSizeMB    float64
	IngestHealth      []store.IngestHealthSummary
	ObsTypes          []store.ObsTypeCount
	ForecastCoverage  []store.ForecastCoverage
	RecentErrors      []store.RecentIngestError
	ObsWithFlags      int64
	CleanObservations int64
	ParseErrors24h    int64
	UpdatedAt         string
}

// HealthStatus represents the health check response.
type HealthStatus struct {
	Status    string                 `json:"status"`
	Stations  []StationHealth        `json:"stations"`
	Forecasts []ForecastSourceHealth `json:"forecasts"`
	Errors    []string               `json:"errors,omitempty"`
}

// ForecastSourceHealth reports how fresh one displayed forecast source is.
type ForecastSourceHealth struct {
	Source      string    `json:"source"`
	LastFetched time.Time `json:"last_fetched"`
	AgeMinutes  int       `json:"age_minutes"`
	Stale       bool      `json:"stale"`
}

// StationHealth represents the health of a single station.
type StationHealth struct {
	StationID  string    `json:"station_id"`
	LastSeen   time.Time `json:"last_seen"`
	AgeMinutes int       `json:"age_minutes"`
	Stale      bool      `json:"stale"`
}
