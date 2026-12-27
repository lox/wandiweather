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
	issued         time.Time
	station        string
	Primary        *models.Observation
	UVValidUntil   *time.Time `json:"-"`
	UVNowCategory  string     `json:"-"`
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
	HasValleyTemp  bool `json:"-"`
	// Now is the weather now; BaseCondition, ConditionLabel and IsNight
	// are read from it.
	Now            forecast.Now              `json:"-"`
	BaseCondition  forecast.WeatherCondition `json:"-"`
	ConditionLabel string                    `json:"-"`
	IsNight        bool                      `json:"-"`
	WindDirCompass string                    `json:"-"`
	PrimaryElev    float64                   `json:"-"`
	HasPrecipRate  bool                      `json:"-"`
	PrecipRate     float64                   `json:"-"`
	HasAirWarning  bool                      `json:"-"`
}

// DisplayTemp keeps the web header and widget on the same station as the hourly trace.
func (c *CurrentData) DisplayTemp() *float64 {
	if c.Primary != nil && c.Primary.Temp.Valid {
		return &c.Primary.Temp.Float64
	}
	if c.HasValleyTemp {
		return &c.ValleyTemp
	}
	return nil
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
	RainNote          string `json:"-"`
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
	UVPeakTime         *time.Time `json:",omitempty"`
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
	sample       hourlySample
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
	TempSource        string     `json:"temp_source,omitempty"`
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
	CloudCover        *int       `json:"cloud_cover,omitempty"`
}

// ForecastDay represents a single day's forecast.
type ForecastDay struct {
	// Day is the outlook's day; its fields are promoted into the JSON and
	// templates.
	forecast.Day
	GeneratedNarrative string   `json:"generated_narrative"`
	PrecipDisplay      string   `json:"precip_display,omitempty"`
	SFSymbol           string   `json:"-"`
	EffectiveMin       *float64 `json:"-"`
	EffectiveMax       *float64 `json:"-"`
	EffectivePrecipPct *int64   `json:"-"`
	// UVMax and UVCategory are the day's UV forecast for the 5-day card.
	UVMax      *float64 `json:"-"`
	UVCategory string   `json:"-"`
}

// ChartData contains data for the dashboard charts.
type ChartData struct {
	Labels     []string             `json:"labels"`
	Series     []ChartSeries        `json:"series"`
	AirQuality *AirQualityChartData `json:"air_quality,omitempty"`
}

// ChartSeries represents a single series in the chart.
type ChartSeries struct {
	Name  string     `json:"name"`
	Data  []*float64 `json:"data"` // null where the station has no reading
	Color string     `json:"color"`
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
	Palette                   forecast.Palette
	Station                   string
	Hourly, Served            *hourlyReport
	Recorded, Fallbacks       int
	Replay, ReplayUnavailable bool
	WUStats                   *models.VerificationStats
	BOMStats                  *models.VerificationStats
	CorrectedStats            *store.CorrectedAccuracyStats
	History                   []VerificationRow
	ChartLabels               []string
	ChartWUMax                []*float64
	ChartBOMMax               []*float64
	LeadTimeData              []LeadTimeRow
	RegimeStats               []RegimeRow
	RainStats                 []RainStatsDisplay
	WindowRain                *rainReport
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
	RegimeBadge  string
}

// RegimeRow represents regime-based accuracy statistics.
type RegimeRow struct {
	Label     string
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
	Source      string
	Days        int
	Skipped     int
	RainDays    int
	Hits        int
	FalseAlarms int
	Misses      int
	CorrectDry  int
	Correct     int
	MAEPrecip   float64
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
