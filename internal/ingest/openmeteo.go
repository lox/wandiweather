package ingest

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/models"
)

const (
	openMeteoBaseURL = "https://api.open-meteo.com"
	// Wandiligong, matching the WU geocode location ID.
	openMeteoLatitude  = "-36.794"
	openMeteoLongitude = "146.977"
	// 168 hourly periods. Open-Meteo labels precipitation and gusts by the end of
	// the hour, so the last period needs one extra hour of data.
	openMeteoForecastHours = 169
	openMeteoHourlyFields  = "temperature_2m,apparent_temperature,dew_point_2m,relative_humidity_2m," +
		"precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,is_day"
)

// OpenMeteoClient fetches one pinned Open-Meteo model as shadow hourly
// forecast periods. Open-Meteo data is CC BY 4.0: credit Open-Meteo and the
// model provider wherever these values are displayed.
type OpenMeteoClient struct {
	model     string
	metaModel string
	// hourlyFields and pastHours default to openMeteoHourlyFields and 2.
	hourlyFields string
	pastHours    int
	baseURL      string
	client       *http.Client
	// lastRun is the most recent model run stored, so each run is ingested once.
	lastRun time.Time
}

// NewOpenMeteoClient pins a forecast model. metaModel names the underlying
// dataset whose run metadata reports when a new run is available, because
// "seamless" model names have no metadata of their own.
func NewOpenMeteoClient(model, metaModel string) *OpenMeteoClient {
	return &OpenMeteoClient{
		model:        model,
		metaModel:    metaModel,
		hourlyFields: openMeteoHourlyFields,
		// Without past hours a run starts at its fetch hour, so the
		// current 3-hour UTC rain window would be partial until the next run.
		pastHours: 2,
		baseURL:   openMeteoBaseURL,
		// IPv6 to api.open-meteo.com can hang, as with the BOM API.
		client: newIPv4HTTPClient(nil),
	}
}

func (c *OpenMeteoClient) Source() string {
	return models.SourceOpenMeteoPrefix + c.model
}

func (c *OpenMeteoClient) Endpoint() string {
	return "v1/forecast?models=" + c.model
}

func (c *OpenMeteoClient) MetaEndpoint() string {
	return fmt.Sprintf("data/%s/static/meta.json", c.metaModel)
}

func (c *OpenMeteoClient) LocationID() string {
	return models.LocationWandiligong
}

// NewOpenMeteoUVClient fetches NOAA GFS hourly UV index, the only UV forecast
// since BOM blocked automated requests. It fetches a day of past hours so
// today's peak and sun-protection times are whole whenever the run arrives.
func NewOpenMeteoUVClient() *OpenMeteoClient {
	c := NewOpenMeteoClient("gfs_seamless", "ncep_gfs013")
	c.hourlyFields = "uv_index"
	c.pastHours = 24
	return c
}

// LatestRun returns the initialisation time of the newest available model run
// and the raw metadata body.
func (c *OpenMeteoClient) LatestRun() (time.Time, string, error) {
	body, status, err := c.get(c.MetaEndpoint())
	if err != nil {
		return time.Time{}, "", fmt.Errorf("fetch %s run metadata: %w", c.metaModel, err)
	}
	if status != http.StatusOK {
		return time.Time{}, string(body), fmt.Errorf("fetch %s run metadata: status %d: %s", c.metaModel, status, truncateBody(body))
	}
	var meta struct {
		LastRunInitialisationTime int64 `json:"last_run_initialisation_time"`
	}
	if err := json.Unmarshal(body, &meta); err != nil {
		return time.Time{}, string(body), fmt.Errorf("unmarshal %s run metadata: %w", c.metaModel, err)
	}
	if meta.LastRunInitialisationTime <= 0 {
		return time.Time{}, string(body), fmt.Errorf("%s run metadata has no last run time", c.metaModel)
	}
	return time.Unix(meta.LastRunInitialisationTime, 0).UTC(), string(body), nil
}

func (c *OpenMeteoClient) FetchForecastPeriods() ([]models.ForecastPeriod, string, *FetchResult, error) {
	result := &FetchResult{}
	query := url.Values{
		"latitude":       {openMeteoLatitude},
		"longitude":      {openMeteoLongitude},
		"models":         {c.model},
		"hourly":         {c.hourlyFields},
		"forecast_hours": {fmt.Sprint(openMeteoForecastHours)},
		"past_hours":     {fmt.Sprint(c.pastHours)},
		"timezone":       {"GMT"},
		"timeformat":     {"unixtime"},
	}
	body, status, err := c.get("v1/forecast?" + query.Encode())
	if err != nil {
		result.Error = fmt.Errorf("fetch %s forecast: %w", c.model, err)
		return nil, "", result, result.Error
	}
	result.HTTPStatus = status
	result.ResponseSize = len(body)
	if status != http.StatusOK {
		result.Error = fmt.Errorf("fetch %s forecast: status %d: %s", c.model, status, truncateBody(body))
		return nil, string(body), result, result.Error
	}

	periods, parseResult, err := parseOpenMeteoForecast(body, c.Source(), time.Now().UTC())
	mergeFetchResult(result, parseResult)
	if err != nil {
		result.Error = err
		return nil, string(body), result, err
	}
	return periods, string(body), result, nil
}

func (c *OpenMeteoClient) get(path string) ([]byte, int, error) {
	resp, err := c.client.Get(strings.TrimRight(c.baseURL, "/") + "/" + path)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, resp.StatusCode, fmt.Errorf("read body: %w", err)
	}
	return body, resp.StatusCode, nil
}

type openMeteoResponse struct {
	Hourly struct {
		Time        []int64    `json:"time"`
		Temperature []*float64 `json:"temperature_2m"`
		Apparent    []*float64 `json:"apparent_temperature"`
		Dewpoint    []*float64 `json:"dew_point_2m"`
		Humidity    []*float64 `json:"relative_humidity_2m"`
		PrecipProb  []*float64 `json:"precipitation_probability"`
		Precip      []*float64 `json:"precipitation"`
		WindSpeed   []*float64 `json:"wind_speed_10m"`
		WindGust    []*float64 `json:"wind_gusts_10m"`
		WindDir     []*float64 `json:"wind_direction_10m"`
		CloudCover  []*float64 `json:"cloud_cover"`
		UV          []*float64 `json:"uv_index"`
		IsDay       []*float64 `json:"is_day"`
	} `json:"hourly"`
}

// parseOpenMeteoForecast converts Open-Meteo hourly arrays into periods that
// start at each timestamp T and end at T+1h, like BOM hourly periods.
// Instantaneous fields are read at T. Precipitation, its probability, and
// gusts describe the preceding hour, so the period reads them at T+1h.
func parseOpenMeteoForecast(body []byte, source string, fetchedAt time.Time) ([]models.ForecastPeriod, *FetchResult, error) {
	result := &FetchResult{}
	var data openMeteoResponse
	if err := json.Unmarshal(body, &data); err != nil {
		return nil, result, fmt.Errorf("unmarshal open-meteo forecast: %w", err)
	}
	mel, err := melbourneLocation()
	if err != nil {
		return nil, result, fmt.Errorf("load Melbourne timezone: %w", err)
	}
	fetchedLocal := fetchedAt.In(mel)
	fetchedDate := time.Date(fetchedLocal.Year(), fetchedLocal.Month(), fetchedLocal.Day(), 0, 0, 0, 0, time.UTC)

	h := data.Hourly
	at := func(values []*float64, i int) sql.NullFloat64 {
		if i < 0 || i >= len(values) {
			return sql.NullFloat64{}
		}
		return nullFloat64(values[i])
	}

	var periods []models.ForecastPeriod
	var parseErrors []string
	for i := 0; i+1 < len(h.Time); i++ {
		start := time.Unix(h.Time[i], 0).UTC()
		if h.Time[i+1]-h.Time[i] != 3600 {
			parseErrors = append(parseErrors, fmt.Sprintf("time[%d]=%d is not followed by the next hour", i, h.Time[i]))
			continue
		}
		localStart := start.In(mel)
		validDate := time.Date(localStart.Year(), localStart.Month(), localStart.Day(), 0, 0, 0, 0, time.UTC)
		dayOfForecast := int(validDate.Sub(fetchedDate) / (24 * time.Hour))
		if dayOfForecast < 0 {
			continue
		}
		isDay := at(h.IsDay, i)
		period := models.ForecastPeriod{
			Source:        source,
			FetchedAt:     fetchedAt,
			ValidDate:     validDate,
			DayOfForecast: dayOfForecast,
			Period:        "hourly",
			PeriodStart:   start,
			PeriodEnd:     start.Add(time.Hour),
			IsNight:       isDay.Valid && isDay.Float64 == 0,
			LocationID:    sql.NullString{String: models.LocationWandiligong, Valid: true},
			RawPeriodKey:  start.Format(time.RFC3339),
		}
		none := sql.NullFloat64{}
		appendNumericForecastComponent(&period, models.ForecastMetricTemperature, at(h.Temperature, i), none, none, models.ForecastUnitCelsius)
		appendNumericForecastComponent(&period, models.ForecastMetricFeelsLike, at(h.Apparent, i), none, none, models.ForecastUnitCelsius)
		appendNumericForecastComponent(&period, models.ForecastMetricDewpoint, at(h.Dewpoint, i), none, none, models.ForecastUnitCelsius)
		appendNumericForecastComponent(&period, models.ForecastMetricHumidity, at(h.Humidity, i), none, none, models.ForecastUnitPercent)
		appendNumericForecastComponent(&period, models.ForecastMetricPrecipChance, at(h.PrecipProb, i+1), none, none, models.ForecastUnitPercent)
		appendNumericForecastComponent(&period, models.ForecastMetricPrecipAmount, at(h.Precip, i+1), none, none, models.ForecastUnitMillimetres)
		appendNumericForecastComponent(&period, models.ForecastMetricWindSpeed, at(h.WindSpeed, i), none, none, models.ForecastUnitKilometresPerHour)
		appendNumericForecastComponent(&period, models.ForecastMetricWindGust, at(h.WindGust, i+1), none, none, models.ForecastUnitKilometresPerHour)
		appendNumericForecastComponent(&period, models.ForecastMetricCloudCover, at(h.CloudCover, i), none, none, models.ForecastUnitPercent)
		appendNumericForecastComponent(&period, models.ForecastMetricUV, at(h.UV, i), none, none, models.ForecastUnitIndex)
		if dir := at(h.WindDir, i); dir.Valid {
			period.Components = append(period.Components, models.ForecastComponent{
				Metric:    models.ForecastMetricWindDir,
				TextValue: sql.NullString{String: compassPoint(dir.Float64), Valid: true},
			})
		}
		// Hours beyond the model's horizon come back as nulls.
		if len(period.Components) == 0 {
			continue
		}
		periods = append(periods, period)
	}

	result.RecordCount = len(periods)
	if len(parseErrors) > 0 {
		result.ParseErrors = len(parseErrors)
		result.ParseError = fmt.Sprintf("%d parse errors: %s", len(parseErrors), parseErrors[0])
	}
	return periods, result, nil
}

var compassPoints = [...]string{"N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"}

// compassPoint converts degrees to the 16-point text BOM uses for wind direction.
func compassPoint(degrees float64) string {
	index := int(math.Round(math.Mod(math.Mod(degrees, 360)+360, 360)/22.5)) % len(compassPoints)
	return compassPoints[index]
}
