package api

import (
	"fmt"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
)

const (
	defaultWidgetHourlyHours = 12
	maxWidgetHourlyHours     = 48
	defaultWidgetImageWidth  = 640
)

// WidgetResponse is a compact, flat JSON payload tailored for native iOS/watchOS
// apps, WidgetKit timelines, Live Activities, and Shortcuts.
type WidgetResponse struct {
	Location   string                `json:"location"`
	UpdatedAt  time.Time             `json:"updated_at"`
	Condition  WidgetCondition       `json:"condition"`
	Palette    WidgetPalette         `json:"palette"`
	ImageURL   string                `json:"image_url"`
	Current    WidgetCurrent         `json:"current"`
	Today      *WidgetToday          `json:"today,omitempty"`
	Inversion  *WidgetInversion      `json:"inversion,omitempty"`
	AirQuality *WidgetAirQuality     `json:"air_quality,omitempty"`
	FireDanger *WidgetFireDanger     `json:"fire_danger,omitempty"`
	Alerts     []WidgetAlert         `json:"alerts"`
	Hourly     []HourlyForecastPoint `json:"hourly"`
	Daily      []WidgetDailyDay      `json:"daily"`
	Moon       *WidgetMoon           `json:"moon,omitempty"`
}

type WidgetCondition struct {
	Key       string `json:"key"`
	Base      string `json:"base"`
	TimeOfDay string `json:"time_of_day"`
	Smoke     string `json:"smoke"`
	Label     string `json:"label"`
	IsNight   bool   `json:"is_night"`
	SFSymbol  string `json:"sf_symbol"`
}

type WidgetPalette struct {
	Background string `json:"background"`
	Card       string `json:"card"`
	CardBorder string `json:"card_border"`
	Text       string `json:"text"`
	TextMuted  string `json:"text_muted"`
	Accent     string `json:"accent"`
	AccentAlt  string `json:"accent_alt"`
}

type WidgetCurrent struct {
	Temp           *float64 `json:"temp,omitempty"`
	ValleyTemp     *float64 `json:"valley_temp,omitempty"`
	FeelsLike      *float64 `json:"feels_like,omitempty"`
	TempChangeRate *float64 `json:"temp_change_rate,omitempty"`
	Humidity       *int64   `json:"humidity,omitempty"`
	Dewpoint       *float64 `json:"dewpoint,omitempty"`
	Pressure       *float64 `json:"pressure,omitempty"`
	WindSpeed      *float64 `json:"wind_speed,omitempty"`
	WindGust       *float64 `json:"wind_gust,omitempty"`
	WindDir        string   `json:"wind_dir,omitempty"`
	UV             *float64 `json:"uv,omitempty"`
	PrecipRate     *float64 `json:"precip_rate,omitempty"`
	PrecipToday    *float64 `json:"precip_today,omitempty"`
	IsRaining      bool     `json:"is_raining"`
}

type WidgetToday struct {
	ForecastMin       *float64   `json:"forecast_min,omitempty"`
	ForecastMax       *float64   `json:"forecast_max,omitempty"`
	ObservedMin       *float64   `json:"observed_min,omitempty"`
	ObservedMax       *float64   `json:"observed_max,omitempty"`
	ObservedMinTime   string     `json:"observed_min_time,omitempty"`
	ObservedMaxTime   string     `json:"observed_max_time,omitempty"`
	ObservedMaxUV     *float64   `json:"observed_max_uv,omitempty"`
	ObservedMaxUVTime string     `json:"observed_max_uv_time,omitempty"`
	ForecastUVMax     *float64   `json:"forecast_uv_max,omitempty"`
	UVCategory        string     `json:"uv_category,omitempty"`
	UVStartTime       *time.Time `json:"uv_start_time,omitempty"`
	UVEndTime         *time.Time `json:"uv_end_time,omitempty"`
	PrecipChance      int64      `json:"precip_chance"`
	PrecipDisplay     string     `json:"precip_display,omitempty"`
	Narrative         string     `json:"narrative,omitempty"`
	// Period is which part of the day Narrative describes: "today",
	// "rest_of_today" or "tonight". ForecastMin and ForecastMax stay today's.
	Period             string   `json:"period,omitempty"`
	PeriodLabel        string   `json:"period_label,omitempty"`
	TonightLow         *float64 `json:"tonight_low,omitempty"`
	TomorrowHigh       *float64 `json:"tomorrow_high,omitempty"`
	PeriodPrecipChance *int     `json:"period_precip_chance,omitempty"`
	NowcastApplied     bool     `json:"nowcast_applied"`
	Rain7d             *float64 `json:"rain_7d,omitempty"`
	Rain30d            *float64 `json:"rain_30d,omitempty"`
}

type WidgetInversion struct {
	Active    bool            `json:"active"`
	Strength  float64         `json:"strength"`
	ValleyAvg float64         `json:"valley_avg"`
	MidAvg    float64         `json:"mid_avg"`
	UpperAvg  float64         `json:"upper_avg"`
	Stations  []WidgetStation `json:"stations,omitempty"`
}

type WidgetStation struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Elevation float64  `json:"elevation"`
	Tier      string   `json:"tier"`
	Temp      *float64 `json:"temp,omitempty"`
}

type WidgetAirQuality struct {
	PM25          float64   `json:"pm25"`
	AQI           *int      `json:"aqi,omitempty"`
	Category      string    `json:"category"`
	CategoryClass string    `json:"category_class"`
	HasWarning    bool      `json:"has_warning"`
	ObservedAt    time.Time `json:"observed_at"`
}

type WidgetFireDanger struct {
	Rating       string `json:"rating"`
	CSSClass     string `json:"css_class"`
	TotalFireBan bool   `json:"total_fire_ban"`
	District     string `json:"district"`
}

type WidgetAlert struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Category    string  `json:"category"`
	SubCategory string  `json:"sub_category,omitempty"`
	Status      string  `json:"status,omitempty"`
	Location    string  `json:"location,omitempty"`
	DistanceKM  float64 `json:"distance_km"`
	Severity    int     `json:"severity"`
	Urgent      bool    `json:"urgent"`
	Headline    string  `json:"headline,omitempty"`
	URL         string  `json:"url,omitempty"`
}

type WidgetDailyDay struct {
	Date          string   `json:"date"`
	DayName       string   `json:"day_name"`
	DateStr       string   `json:"date_str"`
	IsToday       bool     `json:"is_today"`
	TempMin       *float64 `json:"temp_min,omitempty"`
	TempMax       *float64 `json:"temp_max,omitempty"`
	PrecipChance  *int64   `json:"precip_chance,omitempty"`
	PrecipDisplay string   `json:"precip_display,omitempty"`
	Narrative     string   `json:"narrative,omitempty"`
	UVMax         *float64 `json:"uv_max,omitempty"`
	UVCategory    string   `json:"uv_category,omitempty"`
}

type WidgetMoon struct {
	Phase        string `json:"phase"`
	Illumination int    `json:"illumination"`
	Emoji        string `json:"emoji"`
}

func (s *Server) handleAPIWidget(w http.ResponseWriter, r *http.Request) {
	hours := defaultWidgetHourlyHours
	if rawHours := r.URL.Query().Get("hours"); rawHours != "" {
		parsed, err := strconv.Atoi(rawHours)
		if err != nil || parsed <= 0 || parsed > maxWidgetHourlyHours {
			http.Error(w, "invalid hours", http.StatusBadRequest)
			return
		}
		hours = parsed
	}

	resp, err := s.getWidgetData(hours)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Cache-Control", "public, max-age=60")
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) getWidgetData(hourlyHours int) (*WidgetResponse, error) {
	now := s.nowTime().In(s.loc)

	observations, err := s.gatherObservations(now)
	if err != nil {
		return nil, err
	}
	// One outlook feeds both today and daily, so they cannot disagree.
	outlook, err := s.buildOutlook(now, observations)
	if err != nil {
		log.Printf("widget: build outlook: %v", err)
	}
	current, err := s.buildCurrentData(now, observations, outlook)
	if err != nil {
		return nil, err
	}

	baseCondition := current.BaseCondition
	tod := forecast.GetTimeOfDay(now)
	smoke := smokeLevelFromReading(current.AirQuality)
	condKey := string(forecast.ConditionWithTimeAndSmoke(baseCondition, tod, smoke))
	palette := forecast.GetPalette(baseCondition, tod)

	updatedAt := current.LastUpdated
	if updatedAt.IsZero() {
		updatedAt = now
	}

	resp := &WidgetResponse{
		Location:  "Wandiligong",
		UpdatedAt: updatedAt,
		Condition: WidgetCondition{
			Key:       condKey,
			Base:      string(baseCondition),
			TimeOfDay: string(tod),
			Smoke:     string(smoke),
			Label:     current.ConditionLabel,
			IsNight:   current.IsNight,
			SFSymbol:  conditionSFSymbol(baseCondition, current.IsNight, smoke, current.HasPrecipRate),
		},
		Palette: WidgetPalette{
			Background: palette.Background,
			Card:       palette.Card,
			CardBorder: palette.CardBorder,
			Text:       palette.Text,
			TextMuted:  palette.TextMuted,
			Accent:     palette.Accent,
			AccentAlt:  palette.AccentAlt,
		},
		ImageURL: fmt.Sprintf("/weather-image?w=%d&format=jpg&k=%s", defaultWidgetImageWidth, condKey),
		Alerts:   make([]WidgetAlert, 0, len(current.Alerts)),
		Hourly:   make([]HourlyForecastPoint, 0),
		Daily:    make([]WidgetDailyDay, 0),
	}

	// Current observations
	wc := WidgetCurrent{
		FeelsLike:      current.FeelsLike,
		TempChangeRate: current.TempChangeRate,
		WindDir:        current.WindDirCompass,
		IsRaining:      current.HasPrecipRate,
	}
	if current.HasValleyTemp {
		vt := current.ValleyTemp
		wc.ValleyTemp = &vt
	}
	if current.Primary != nil {
		obs := current.Primary
		if obs.Temp.Valid {
			v := obs.Temp.Float64
			wc.Temp = &v
		}
		if obs.Humidity.Valid {
			v := obs.Humidity.Int64
			wc.Humidity = &v
		}
		if obs.Dewpoint.Valid {
			v := obs.Dewpoint.Float64
			wc.Dewpoint = &v
		}
		if obs.Pressure.Valid {
			v := obs.Pressure.Float64
			wc.Pressure = &v
		}
		if obs.WindSpeed.Valid {
			v := obs.WindSpeed.Float64
			wc.WindSpeed = &v
		}
		if obs.WindGust.Valid {
			v := obs.WindGust.Float64
			wc.WindGust = &v
		}
		if obs.UV.Valid {
			v := obs.UV.Float64
			wc.UV = &v
		}
		if current.HasPrecipRate {
			v := current.PrecipRate
			wc.PrecipRate = &v
		}
		if obs.PrecipTotal.Valid {
			v := obs.PrecipTotal.Float64
			wc.PrecipToday = &v
		}
	}
	if wc.Temp == nil && wc.ValleyTemp != nil {
		v := *wc.ValleyTemp
		wc.Temp = &v
	}
	if current.TodayStats != nil && current.TodayStats.HasRain {
		v := current.TodayStats.RainTotal
		wc.PrecipToday = &v
	}
	resp.Current = wc

	// Today summary
	if current.TodayForecast != nil || current.TodayStats != nil || current.RainHistory != nil {
		wt := &WidgetToday{}
		if current.TodayForecast != nil {
			minT := current.TodayForecast.TempMin
			maxT := current.TodayForecast.TempMax
			wt.ForecastMin = &minT
			wt.ForecastMax = &maxT
			wt.ForecastUVMax = current.TodayForecast.UVMax
			wt.UVCategory = current.TodayForecast.UVCategory
			wt.UVStartTime = current.TodayForecast.UVStartTime
			wt.UVEndTime = current.TodayForecast.UVEndTime
			wt.PrecipChance = current.TodayForecast.PrecipChance
			wt.PrecipDisplay = current.TodayForecast.PrecipDisplay
			wt.Narrative = current.TodayForecast.Narrative
			wt.Period = current.TodayForecast.Period
			wt.PeriodLabel = current.TodayForecast.PeriodLabel
			wt.TonightLow = current.TodayForecast.TonightLow
			wt.TomorrowHigh = current.TodayForecast.TomorrowHigh
			wt.PeriodPrecipChance = current.TodayForecast.PeriodPrecipChance
			wt.NowcastApplied = current.TodayForecast.NowcastApplied
		}
		if current.TodayStats != nil {
			if current.TodayStats.MinTempValid {
				v := current.TodayStats.MinTemp
				wt.ObservedMin = &v
				wt.ObservedMinTime = current.TodayStats.MinTempTime
			}
			if current.TodayStats.MaxTempValid {
				v := current.TodayStats.MaxTemp
				wt.ObservedMax = &v
				wt.ObservedMaxTime = current.TodayStats.MaxTempTime
			}
			if current.TodayStats.MaxUVValid {
				v := current.TodayStats.MaxUV
				wt.ObservedMaxUV = &v
				wt.ObservedMaxUVTime = current.TodayStats.MaxUVTime
			}
		}
		if current.RainHistory != nil {
			r7 := current.RainHistory.Week
			r30 := current.RainHistory.Month
			wt.Rain7d = &r7
			wt.Rain30d = &r30
		}
		resp.Today = wt
	}

	// Inversion & elevation stations
	if current.Inversion != nil {
		inv := &WidgetInversion{
			Active:    current.Inversion.Active,
			Strength:  current.Inversion.Strength,
			ValleyAvg: current.Inversion.ValleyAvg,
			MidAvg:    current.Inversion.MidAvg,
			UpperAvg:  current.Inversion.UpperAvg,
			Stations:  make([]WidgetStation, 0, len(current.AllStations)),
		}
		for _, sr := range current.AllStations {
			ws := WidgetStation{
				ID:        sr.Station.StationID,
				Name:      sr.Station.Name,
				Elevation: sr.Station.Elevation,
				Tier:      sr.Station.ElevationTier,
			}
			if sr.Obs != nil && sr.Obs.Temp.Valid {
				v := sr.Obs.Temp.Float64
				ws.Temp = &v
			}
			inv.Stations = append(inv.Stations, ws)
		}
		resp.Inversion = inv
	}

	// Air quality
	if current.AirQuality != nil {
		aq := &WidgetAirQuality{
			PM25:          current.AirQuality.PM25,
			Category:      current.AirQuality.Category,
			CategoryClass: current.AirQuality.CategoryClass,
			HasWarning:    current.HasAirWarning,
			ObservedAt:    current.AirQuality.ObservedAt.In(s.loc),
		}
		if current.AirQuality.HasRealTimeAQI {
			aqi := current.AirQuality.RealTimeAQI
			aq.AQI = &aqi
		}
		resp.AirQuality = aq
	}

	// Fire danger
	if current.FireDanger != nil {
		resp.FireDanger = &WidgetFireDanger{
			Rating:       string(current.FireDanger.Rating),
			CSSClass:     current.FireDanger.Rating.CSSClass(),
			TotalFireBan: current.FireDanger.TotalFireBan,
			District:     current.FireDanger.District,
		}
	}

	// Alerts
	for _, a := range current.Alerts {
		resp.Alerts = append(resp.Alerts, WidgetAlert{
			ID:          a.ID,
			Name:        a.Name,
			Category:    a.Category,
			SubCategory: a.SubCategory,
			Status:      a.Status,
			Location:    a.Location,
			DistanceKM:  a.Distance,
			Severity:    a.Severity,
			Urgent:      a.IsUrgent(),
			Headline:    a.Headline,
			URL:         a.URL,
		})
	}

	// Hourly forecast (BOM)
	if hourly, err := s.getHourlyForecastData(now, hourlyHours); err == nil && hourly != nil {
		resp.Hourly = hourly.Hours
	}

	// Multi-day forecast (up to 5 days)
	if outlook != nil {
		fc := s.buildForecastData(now, outlook)
		limit := min(5, len(fc.Days))
		uvOutlook := s.uvOutlook(now)
		for _, d := range fc.Days[:limit] {
			wd := WidgetDailyDay{
				Date:          d.Date.Format("2006-01-02"),
				DayName:       d.DayName,
				DateStr:       d.DateStr,
				IsToday:       d.IsToday,
				TempMin:       d.EffectiveMin,
				TempMax:       d.EffectiveMax,
				PrecipDisplay: d.PrecipDisplay,
				Narrative:     d.GeneratedNarrative,
			}
			if d.HasPrecipChance {
				p := d.EffectivePrecipPct
				wd.PrecipChance = &p
			}
			if uv, ok := dayUV(d.BOM, uvOutlook, d.Date, s.loc); ok {
				wd.UVMax = &uv.Max
				wd.UVCategory = uv.Category
			}
			resp.Daily = append(resp.Daily, wd)
		}
	}

	// Moon
	if current.Moon != nil {
		resp.Moon = &WidgetMoon{
			Phase:        current.Moon.Phase,
			Illumination: current.Moon.Illumination,
			Emoji:        current.Moon.Emoji,
		}
	}

	return resp, nil
}

func conditionSFSymbol(cond forecast.WeatherCondition, isNight bool, smoke forecast.SmokeLevel, isRaining bool) string {
	if isRaining {
		if cond == forecast.ConditionStorm {
			return "cloud.bolt.rain.fill"
		}
		if cond == forecast.ConditionHeavyRain {
			return "cloud.heavyrain.fill"
		}
		return "cloud.rain.fill"
	}
	if smoke == forecast.SmokeVisible || smoke == forecast.SmokeDense {
		return "smoke.fill"
	}
	switch cond {
	case forecast.ConditionStorm:
		return "cloud.bolt.rain.fill"
	case forecast.ConditionHeavyRain:
		return "cloud.heavyrain.fill"
	case forecast.ConditionLightRain:
		return "cloud.drizzle.fill"
	case forecast.ConditionFog:
		return "cloud.fog.fill"
	case forecast.ConditionFrost:
		return "snowflake"
	case forecast.ConditionHot:
		if isNight {
			return "moon.stars.fill"
		}
		return "sun.max.trianglebadge.exclamationmark.fill"
	case forecast.ConditionMostlyCloudy:
		return "cloud.fill"
	case forecast.ConditionPartlyCloudy:
		if isNight {
			return "cloud.moon.fill"
		}
		return "cloud.sun.fill"
	default:
		if isNight {
			return "moon.stars.fill"
		}
		return "sun.max.fill"
	}
}
