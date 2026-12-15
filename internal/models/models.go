package models

import (
	"database/sql"
	"time"
)

type Station struct {
	StationID     string
	Name          string
	Latitude      float64
	Longitude     float64
	Elevation     float64
	ElevationTier string // "valley_floor", "mid_slope", "upper", "reference"
	IsPrimary     bool
	Active        bool
}

type Observation struct {
	ID             int64
	StationID      string
	ObservedAt     time.Time
	Temp           sql.NullFloat64
	Humidity       sql.NullInt64
	Dewpoint       sql.NullFloat64
	Pressure       sql.NullFloat64
	WindSpeed      sql.NullFloat64
	WindGust       sql.NullFloat64
	WindDir        sql.NullInt64
	PrecipRate     sql.NullFloat64
	PrecipTotal    sql.NullFloat64
	RainSource     string `json:",omitempty"`
	SolarRadiation sql.NullFloat64
	UV             sql.NullFloat64
	HeatIndex      sql.NullFloat64
	WindChill      sql.NullFloat64
	QCStatus       int
	RawJSON        string
	CreatedAt      time.Time

	// Observation type for ML training data quality
	// Values: "instant", "hourly_aggregate", "daily_aggregate", "unknown"
	ObsType           string
	AggregationPeriod sql.NullInt64 // Minutes: NULL for instant, 60 for hourly, 1440 for daily

	// Quality flags for ML data filtering (Phase 6)
	// JSON array of flag strings: ["temp_out_of_range", "humidity_invalid", etc.]
	QualityFlags sql.NullString
}

// Observation type constants
const (
	ObsTypeInstant         = "instant"
	ObsTypeHourlyAggregate = "hourly_aggregate"
	ObsTypeDailyAggregate  = "daily_aggregate"
	ObsTypeUnknown         = "unknown"
)

type Forecast struct {
	ID            int64
	Source        string // "wu", "bom_daily_api" (or legacy "bom")
	FetchedAt     time.Time
	ValidDate     time.Time
	DayOfForecast int
	TempMax       sql.NullFloat64
	TempMin       sql.NullFloat64
	Humidity      sql.NullInt64
	PrecipChance  sql.NullInt64
	PrecipAmount  sql.NullFloat64
	PrecipRange   sql.NullString // BOM format: "1 to 5 mm"
	// Daypart fields are transient ingest values persisted as forecast components.
	PrecipChanceDay   sql.NullInt64
	PrecipChanceNight sql.NullInt64
	PrecipAmountDay   sql.NullFloat64
	PrecipAmountNight sql.NullFloat64
	PrecipMin         sql.NullFloat64
	PrecipMax         sql.NullFloat64
	PrecipUnits       sql.NullString
	WindSpeed         sql.NullFloat64
	WindDir           sql.NullString
	Narrative         sql.NullString
	NarrativeShort    sql.NullString
	NarrativeExtended sql.NullString
	UVMax             sql.NullFloat64
	UVCategory        sql.NullString
	UVStartTime       sql.NullTime
	UVEndTime         sql.NullTime
	RawJSON           string
	LocationID        sql.NullString // Geocode (WU) or geohash (BOM)
}

type ForecastPeriod struct {
	ID            int64
	ForecastID    sql.NullInt64
	Source        string
	FetchedAt     time.Time
	ValidDate     time.Time
	DayOfForecast int
	Period        string
	PeriodStart   time.Time
	PeriodEnd     time.Time
	IsNight       bool
	LocationID    sql.NullString
	RawPeriodKey  string
	Components    []ForecastComponent
}

const (
	ForecastMetricPrecipChance = "precip_chance"
	ForecastMetricPrecipAmount = "precip_amount"
	ForecastMetricTemperature  = "temperature"
	ForecastMetricFeelsLike    = "feels_like"
	ForecastMetricDewpoint     = "dewpoint"
	ForecastMetricHumidity     = "humidity"
	ForecastMetricWindSpeed    = "wind_speed"
	ForecastMetricWindGust     = "wind_gust"
	ForecastMetricWindDir      = "wind_direction"
	ForecastMetricUV           = "uv"
	ForecastMetricCloudCover   = "cloud_cover"
	// ForecastMetricIcon is BOM's hourly icon_descriptor (text_value), such
	// as "mostly_sunny" or "shower".
	ForecastMetricIcon = "icon_descriptor"
)

const (
	ForecastUnitPercent           = "percent"
	ForecastUnitMillimetres       = "mm"
	ForecastUnitCelsius           = "celsius"
	ForecastUnitKilometresPerHour = "km/h"
	ForecastUnitIndex             = "index"
)

type ForecastComponent struct {
	ID               int64
	ForecastPeriodID int64
	Metric           string
	Value            sql.NullFloat64
	ValueMin         sql.NullFloat64
	ValueMax         sql.NullFloat64
	TextValue        sql.NullString
	Unit             sql.NullString
}

func (p ForecastPeriod) Component(metric string) (ForecastComponent, bool) {
	for _, component := range p.Components {
		if component.Metric == metric {
			return component, true
		}
	}
	return ForecastComponent{}, false
}

type DailySummary struct {
	Date              time.Time
	StationID         string
	TempMax           sql.NullFloat64
	TempMaxTime       sql.NullTime
	TempMin           sql.NullFloat64
	TempMinTime       sql.NullTime
	TempAvg           sql.NullFloat64
	HumidityAvg       sql.NullFloat64
	PressureAvg       sql.NullFloat64
	PrecipTotal       sql.NullFloat64
	WindMaxGust       sql.NullFloat64
	InversionDetected sql.NullBool
	InversionStrength sql.NullFloat64
	RegimeHeatwave    sql.NullBool
	RegimeInversion   sql.NullBool
	RegimeClearCalm   sql.NullBool

	// Extended features for regime classification
	WindMeanNight               sql.NullFloat64
	WindMeanEvening             sql.NullFloat64
	WindMeanAfternoon           sql.NullFloat64
	CalmFractionNight           sql.NullFloat64
	SolarIntegral               sql.NullFloat64
	SolarMax                    sql.NullFloat64
	SolarMiddayAvg              sql.NullFloat64
	DewpointMin                 sql.NullFloat64
	DewpointAvg                 sql.NullFloat64
	DewpointDepressionAfternoon sql.NullFloat64
	PressureChange24h           sql.NullFloat64
	TempRise9to12               sql.NullFloat64
	DiurnalRange                sql.NullFloat64
	MiddayGradient              sql.NullFloat64
}

type ForecastVerification struct {
	ID                int64
	ForecastID        int64
	ValidDate         time.Time
	ForecastTempMax   sql.NullFloat64
	ForecastTempMin   sql.NullFloat64
	ActualTempMax     sql.NullFloat64
	ActualTempMin     sql.NullFloat64
	BiasTempMax       sql.NullFloat64
	BiasTempMin       sql.NullFloat64
	ForecastWindSpeed sql.NullFloat64
	ActualWindGust    sql.NullFloat64
	BiasWind          sql.NullFloat64
	ForecastPrecip    sql.NullFloat64
	ActualPrecip      sql.NullFloat64
	BiasPrecip        sql.NullFloat64
	CreatedAt         time.Time
}

type ObservedPeriod struct {
	ID               int64
	StationID        string
	ValidDate        time.Time
	Period           string
	PeriodStart      time.Time
	PeriodEnd        time.Time
	PrecipTotal      sql.NullFloat64
	ObservationCount int
	CoverageMinutes  int
	IsComplete       bool
	ComputedAt       time.Time
}

const (
	ForecastVerificationRainOccurrence = "rain_occurrence"
	ForecastVerifierRainOccurrenceV1   = "rain-occurrence-v1"
)

type ForecastComponentVerification struct {
	ID                  int64
	ForecastComponentID int64
	ObservedPeriodID    int64
	VerificationKind    string
	ValidDate           time.Time
	Source              string
	DayOfForecast       int
	Period              string
	Metric              string
	ForecastValue       sql.NullFloat64
	ForecastValueMin    sql.NullFloat64
	ForecastValueMax    sql.NullFloat64
	ActualValue         sql.NullFloat64
	ForecastThreshold   float64
	ActualThreshold     float64
	VerifierVersion     string
	HitClass            string
	CreatedAt           time.Time
}

type VerificationStats struct {
	Count         int
	AvgMaxBias    sql.NullFloat64
	AvgMinBias    sql.NullFloat64
	MAEMax        sql.NullFloat64
	MAEMin        sql.NullFloat64
	AvgWindBias   sql.NullFloat64
	MAEWind       sql.NullFloat64
	AvgPrecipBias sql.NullFloat64
	MAEPrecip     sql.NullFloat64
}

type DisplayedForecast struct {
	ID               int64
	DisplayedAt      time.Time
	ValidDate        time.Time
	DayOfForecast    int
	StationID        sql.NullString
	WUForecastID     sql.NullInt64
	BOMForecastID    sql.NullInt64
	RawTempMax       sql.NullFloat64
	RawTempMin       sql.NullFloat64
	CorrectedTempMax sql.NullFloat64
	CorrectedTempMin sql.NullFloat64
	BiasAppliedMax   sql.NullFloat64
	BiasAppliedMin   sql.NullFloat64
	BiasDayUsedMax   sql.NullInt64
	BiasDayUsedMin   sql.NullInt64
	BiasSamplesMax   sql.NullInt64
	BiasSamplesMin   sql.NullInt64
	BiasFallbackMax  sql.NullBool
	BiasFallbackMin  sql.NullBool
	SourceMax        sql.NullString
	SourceMin        sql.NullString
}
