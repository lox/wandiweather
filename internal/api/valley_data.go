package api

import (
	"database/sql"
	"log"
	"math"
	"net/http"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

const (
	valleyHistory = 24 * time.Hour
	// brightestSunWindow is long enough to have seen the Sun at every time of
	// day, and short enough that its height has not changed much.
	brightestSunWindow = 21 * 24 * time.Hour
	// minBrightestSun (W/m²) is the least a clear sky must give before the
	// share that arrives says anything about cloud.
	minBrightestSun = 150.0
)

// ValleyResponse is the weather the 3D valley at /valley draws. What it shows
// for now and the hours ahead is the widget's, so the two agree.
type ValleyResponse struct {
	UpdatedAt  time.Time         `json:"updated_at"`
	Condition  WidgetCondition   `json:"condition"`
	Current    WidgetCurrent     `json:"current"`
	RainRate   float64           `json:"rain_rate"` // mm/h, steady between gauge tips
	Inversion  *WidgetInversion  `json:"inversion,omitempty"`
	AirQuality *WidgetAirQuality `json:"air_quality,omitempty"`
	Stations   []ValleyStation   `json:"stations"`
	// Readings are the primary station's last day, oldest first.
	Readings []ValleyReading `json:"readings"`
	// Past is the forecast cloud cover for the hours of that day.
	Past  []ValleyCloud         `json:"past"`
	Hours []HourlyForecastPoint `json:"hours"`
}

// ValleyStation places a station's fresh reading in the valley.
type ValleyStation struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Latitude  float64  `json:"lat"`
	Longitude float64  `json:"lon"`
	Temp      *float64 `json:"temp,omitempty"`
}

type ValleyReading struct {
	Time      time.Time `json:"time"`
	Temp      *float64  `json:"temp,omitempty"`
	Dewpoint  *float64  `json:"dewpoint,omitempty"`
	WindSpeed *float64  `json:"wind_speed,omitempty"`
	WindGust  *float64  `json:"wind_gust,omitempty"`
	WindDir   string    `json:"wind_dir,omitempty"`
	RainRate  *float64  `json:"rain_rate,omitempty"`
	RainTotal *float64  `json:"rain_total,omitempty"` // since midnight, mm
	// Sun is the sunlight as a share of the brightest at this time of day in
	// recent weeks, omitted when a clear sky would be too dim to judge by.
	Sun *float64 `json:"sun,omitempty"`
}

type ValleyCloud struct {
	Time       time.Time `json:"time"`
	CloudCover float64   `json:"cloud_cover"`
}

func (s *Server) handleAPIValley(w http.ResponseWriter, r *http.Request) {
	now := s.nowTime().In(s.loc)
	widget, err := s.getWidgetData(maxWidgetHourlyHours, true)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	rain, _ := widget.gauge.RainNow(now)
	resp := ValleyResponse{
		UpdatedAt:  widget.UpdatedAt,
		Condition:  widget.Condition,
		Current:    widget.Current,
		RainRate:   rain,
		Inversion:  widget.Inversion,
		AirQuality: widget.AirQuality,
		Stations:   []ValleyStation{},
		Readings:   []ValleyReading{},
		Past:       []ValleyCloud{},
		Hours:      widget.Hourly,
	}
	if err := s.addValleyHistory(&resp, widget.stations, now); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=60")
	if writeJSON(w, http.StatusOK, resp) {
		s.recordHourly(w, r, widget.sample)
	}
}

func (s *Server) addValleyHistory(resp *ValleyResponse, observations *stationObservations, now time.Time) error {
	for _, st := range observations.Stations {
		if st.ElevationTier == "reference" {
			continue // stands beside the primary station
		}
		vs := ValleyStation{ID: st.StationID, Name: st.Name, Latitude: st.Latitude, Longitude: st.Longitude}
		if obs := observations.Latest[st.StationID]; !observationIsStale(obs, now) {
			vs.Temp = nullable(obs.Temp)
		}
		resp.Stations = append(resp.Stations, vs)
	}

	start := now.Add(-valleyHistory)
	// End with the reading the widget saw: its numbers do not describe a newer one.
	var end time.Time
	if latest := observations.Latest[observations.PrimaryID]; latest != nil {
		end = latest.ObservedAt
	}
	readings, err := s.store.GetObservations(observations.PrimaryID, start, end)
	if err != nil {
		return err
	}
	brightest, err := s.store.BrightestSun(observations.PrimaryID, now.Add(-brightestSunWindow), now.Add(time.Second))
	if err != nil {
		return err
	}
	for _, o := range readings {
		if o.ObsType != models.ObsTypeInstant {
			continue
		}
		vr := ValleyReading{
			Time:      o.ObservedAt.In(s.loc),
			Temp:      nullable(o.Temp),
			Dewpoint:  nullable(o.Dewpoint),
			WindSpeed: nullable(o.WindSpeed),
			WindGust:  nullable(o.WindGust),
			RainRate:  nullable(o.PrecipRate),
			RainTotal: nullable(o.PrecipTotal),
		}
		if o.WindDir.Valid {
			vr.WindDir = windDirCompass(o.WindDir.Int64)
		}
		if clear := brightest[store.SunSlot(o.ObservedAt)]; o.SolarRadiation.Valid && clear >= minBrightestSun {
			share := math.Round(100*o.SolarRadiation.Float64/clear) / 100
			vr.Sun = &share
		}
		resp.Readings = append(resp.Readings, vr)
	}

	// The scene falls back to the forecast hours when past cloud is missing.
	past, err := s.store.CloudCover(models.SourceOpenMeteoECMWF, start.Truncate(time.Hour), now)
	if err != nil {
		log.Printf("valley: past cloud cover: %v", err)
	}
	for hour := start.Truncate(time.Hour); hour.Before(now); hour = hour.Add(time.Hour) {
		if pct, ok := past[hour.UTC()]; ok {
			resp.Past = append(resp.Past, ValleyCloud{Time: hour, CloudCover: pct})
		}
	}
	return nil
}

func nullable(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	return &v.Float64
}
