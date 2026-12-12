package api

import (
	"database/sql"
	"fmt"
	"log"
	"net/http"
	"sort"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

func (s *Server) renderTemplate(w http.ResponseWriter, name string, data any) bool {
	if err := s.tmpl.ExecuteTemplate(w, name, data); err != nil {
		log.Printf("template %s error: %v", name, err)
		return false
	}
	return true
}

func (s *Server) resolvePalette(r *http.Request) forecast.Palette {
	// The palette ignores smoke, so skip the air-quality lookup.
	now := s.nowTime()
	return s.resolvePaletteFor(r, s.currentNow(s.freshPrimary(now), nil, now).Base)
}

func (s *Server) resolvePaletteFor(r *http.Request, condition forecast.WeatherCondition) forecast.Palette {
	now := s.nowTime().In(s.loc)
	tod := forecast.GetTimeOfDay(now)

	// Check for override query param: ?weather=storm or ?weather=storm_night
	if override := r.URL.Query().Get("weather"); override != "" {
		if overrideCond, overrideTod, ok := parseWeatherOverride(override); ok {
			condition = overrideCond
			if overrideTod != "" {
				tod = overrideTod
			}
		}
	}

	return forecast.GetPalette(condition, tod)
}

func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	data, err := s.getCurrentData()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	weatherOverride := ""
	if raw := r.URL.Query().Get("weather"); raw != "" {
		if _, _, ok := parseWeatherOverride(raw); ok {
			weatherOverride = raw
		}
	}

	indexData := IndexData{
		CurrentData:     data,
		Palette:         s.resolvePaletteFor(r, data.BaseCondition),
		WeatherOverride: weatherOverride,
	}

	s.renderTemplate(w, "index.html", indexData)
}

func (s *Server) handleCurrentPartial(w http.ResponseWriter, r *http.Request) {
	data, err := s.getCurrentData()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.renderTemplate(w, "current.html", data)
}

func (s *Server) handleChartPartial(w http.ResponseWriter, r *http.Request) {
	end := s.nowTime()
	start := end.Add(-24 * time.Hour)

	stations, _ := s.store.GetActiveStations()
	colors := []string{"#4fc3f7", "#81c784", "#ffb74d", "#f48fb1"}

	chartData := ChartData{
		Labels: make([]string, 0),
		Series: make([]ChartSeries, 0),
	}

	// Every station shares one time axis: readings land in 5-minute slots
	// (the polling interval), and a station with no reading in a slot gets
	// null there, so a gap in one station doesn't shift the others.
	const slot = 5 * time.Minute
	readings := make([]map[time.Time]float64, len(stations))
	slotSet := map[time.Time]bool{}
	for i, st := range stations {
		obs, _ := s.store.GetObservations(st.StationID, start, end)
		readings[i] = map[time.Time]float64{}
		for _, o := range obs {
			if o.Temp.Valid {
				t := o.ObservedAt.Round(slot)
				readings[i][t] = o.Temp.Float64 // obs are ascending, so the latest wins
				slotSet[t] = true
			}
		}
	}
	slots := make([]time.Time, 0, len(slotSet))
	for t := range slotSet {
		slots = append(slots, t)
	}
	sort.Slice(slots, func(a, b int) bool { return slots[a].Before(slots[b]) })
	for _, t := range slots {
		chartData.Labels = append(chartData.Labels, t.In(s.loc).Format("3:04 PM"))
	}
	for i, st := range stations {
		series := ChartSeries{
			Name:  fmt.Sprintf("%s (%.0fm)", st.Name, st.Elevation),
			Data:  make([]*float64, len(slots)),
			Color: colors[i%len(colors)],
		}
		for j, t := range slots {
			if v, ok := readings[i][t]; ok {
				series.Data[j] = &v
			}
		}
		chartData.Series = append(chartData.Series, series)
	}

	if readings, err := s.store.GetAirQualityReadings(start, end); err != nil {
		log.Printf("chart partial: get air quality readings: %v", err)
	} else if len(readings) > 0 {
		aqChart := &AirQualityChartData{
			Labels: make([]string, 0, len(readings)),
			PM25:   make([]float64, 0, len(readings)),
			AQI:    make([]*float64, 0, len(readings)),
		}

		for _, reading := range readings {
			aqChart.Labels = append(aqChart.Labels, reading.ObservedAt.In(s.loc).Format("3:04 PM"))
			aqChart.PM25 = append(aqChart.PM25, reading.PM25)
			if reading.HasRealTimeAQI {
				aqi := float64(reading.RealTimeAQI)
				aqChart.AQI = append(aqChart.AQI, &aqi)
				aqChart.HasAQI = true
				continue
			}
			aqChart.AQI = append(aqChart.AQI, nil)
		}

		chartData.AirQuality = aqChart
	}

	s.renderTemplate(w, "chart.html", chartData)
}

func (s *Server) handleForecastPartial(w http.ResponseWriter, r *http.Request) {
	data, err := s.getForecastData()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	outlook := s.uvOutlook(s.nowTime())
	for i := range data.Days {
		d := &data.Days[i]
		if uv, ok := dayUV(d.BOM, outlook, d.Date, s.loc); ok {
			d.UVMax = &uv.Max
			d.UVCategory = uv.Category
		}
	}
	s.renderTemplate(w, "forecast.html", data)
}

func (s *Server) handleHourlyPartial(w http.ResponseWriter, r *http.Request) {
	now := s.nowTime().In(s.loc)
	// Keep the enclosing hour for rain, plus the next 24 forecast temperatures.
	hourly, err := s.getHourlyForecastData(now, defaultHourlyForecastHours+1, true)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	var history []store.TemperatureReading
	primary, err := s.store.GetPrimaryStation()
	if err == nil && primary != nil && primary.Active {
		history, err = s.store.TemperatureReadings(primary.StationID, now.Add(-hourlyHistory), now.Add(time.Nanosecond))
	}
	if err != nil {
		log.Printf("hourly history: %v", err)
	}
	view := buildHourlyPartialData(hourly, now, history)
	if s.renderTemplate(w, "hourly.html", view) {
		s.recordHourly(w, r, hourly.sample)
	}
}

func (s *Server) handleAccuracy(w http.ResponseWriter, r *http.Request) {
	data := &AccuracyData{
		Palette: s.resolvePalette(r),
	}

	// Get day-1 (next-day) stats for WU and BOM
	day1Stats, err := s.store.GetDay1VerificationStats()
	if err != nil {
		log.Printf("get day1 verification stats: %v", err)
	}
	if wuStats, ok := day1Stats[models.SourceWU]; ok {
		data.WUStats = &wuStats
	}
	if bomStats, ok := day1Stats[models.SourceBOMDaily]; ok {
		data.BOMStats = &bomStats
	}

	// Get corrected forecast accuracy stats
	primaryStation, _ := s.store.GetPrimaryStation()
	if primaryStation != nil {
		if corrStats, err := s.store.GetCorrectedAccuracyStats(primaryStation.StationID, 30); err != nil {
			log.Printf("get corrected accuracy stats: %v", err)
		} else if corrStats.Count > 0 {
			data.CorrectedStats = corrStats
		}
	}

	// Get day-1 history with regime data for chart and table (WU and BOM D+1)
	history, err := s.store.GetBestLeadVerificationWithRegime(30)
	if err != nil {
		log.Printf("get verification history with regime: %v", err)
	}

	// Build history rows and chart data
	// A source without a verified bias for a day is nil (null in the chart),
	// not 0, which would read as a perfect forecast.
	type chartPoint struct {
		wuMax, wuMin, bomMax, bomMin *float64
	}
	chartData := make(map[string]*chartPoint)
	var dates []string
	seenDates := make(map[string]bool)

	for _, h := range history {
		dateStr := h.ValidDate.Format("Jan 2")
		if !seenDates[dateStr] {
			seenDates[dateStr] = true
			dates = append(dates, dateStr)
			chartData[dateStr] = &chartPoint{}
		}

		// Build table row
		row := VerificationRow{
			Date:        dateStr,
			Source:      accuracySourceLabel(h.Source),
			Regime:      h.Regime,
			RegimeBadge: regimeBadge(h.Regime),
		}
		if h.ForecastTempMax.Valid {
			row.ForecastMax = h.ForecastTempMax.Float64
		}
		if h.ForecastTempMin.Valid {
			row.ForecastMin = h.ForecastTempMin.Float64
		}
		if h.ActualTempMax.Valid {
			row.ActualMax = h.ActualTempMax.Float64
		}
		if h.ActualTempMin.Valid {
			row.ActualMin = h.ActualTempMin.Float64
		}
		if h.BiasTempMax.Valid {
			row.BiasMax = h.BiasTempMax.Float64
			row.MaxBiasClass = biasClass(h.BiasTempMax.Float64)
		}
		data.History = append(data.History, row)

		// Build chart data
		pt := chartData[dateStr]
		switch h.Source {
		case models.SourceWU:
			pt.wuMax, pt.wuMin = nullFloatPtr(h.BiasTempMax), nullFloatPtr(h.BiasTempMin)
		case models.SourceBOMDaily:
			pt.bomMax, pt.bomMin = nullFloatPtr(h.BiasTempMax), nullFloatPtr(h.BiasTempMin)
		}
	}

	// Reverse dates for chronological chart order
	for i := len(dates) - 1; i >= 0; i-- {
		dateStr := dates[i]
		pt := chartData[dateStr]
		data.ChartLabels = append(data.ChartLabels, dateStr)
		data.ChartWUMax = append(data.ChartWUMax, pt.wuMax)
		data.ChartWUMin = append(data.ChartWUMin, pt.wuMin)
		data.ChartBOMMax = append(data.ChartBOMMax, pt.bomMax)
		data.ChartBOMMin = append(data.ChartBOMMin, pt.bomMin)
	}
	data.UniqueDays = len(dates)

	// Get lead time breakdown (30-day rolling window)
	biasStats, err := s.store.GetBiasStatsFromVerification(30)
	if err != nil {
		log.Printf("get bias stats: %v", err)
	}
	leadMap := make(map[int]*LeadTimeRow)
	for _, b := range biasStats {
		if _, ok := leadMap[b.DayOfForecast]; !ok {
			leadMap[b.DayOfForecast] = &LeadTimeRow{LeadTime: b.DayOfForecast}
		}
		lt := leadMap[b.DayOfForecast]
		switch b.Source {
		case models.SourceWU:
			lt.WUMAEMax = b.MAEMax
			lt.WUMAEMin = b.MAEMin
			lt.WUDays = b.CountMax
		case models.SourceBOMDaily:
			lt.BOMMAEMax = b.MAEMax
			lt.BOMMAEMin = b.MAEMin
			lt.BOMDays = b.CountMax
		}
	}
	for i := 1; i <= 5; i++ {
		if lt, ok := leadMap[i]; ok {
			data.LeadTimeData = append(data.LeadTimeData, *lt)
		}
	}

	// Get regime-based accuracy stats
	regimeStats, err := s.store.GetRegimeVerificationStats(30)
	if err != nil {
		log.Printf("get regime verification stats: %v", err)
	}
	for _, rs := range regimeStats {
		data.RegimeStats = append(data.RegimeStats, RegimeRow{
			Regime:    rs.Regime,
			Label:     regimeLabel(rs.Regime),
			Badge:     regimeBadge(rs.Regime),
			Color:     regimeColor(rs.Regime),
			WUMAEMax:  rs.WUMAEMax,
			WUMAEMin:  rs.WUMAEMin,
			BOMMAEMax: rs.BOMMAEMax,
			BOMMAEMin: rs.BOMMAEMin,
			WUDays:    rs.WUDays,
			BOMDays:   rs.BOMDays,
		})
	}

	if rainStats, err := s.store.GetRainVerificationStats(30); err != nil {
		log.Printf("get rain verification stats: %v", err)
	} else {
		for _, rs := range rainStats {
			d := RainStatsDisplay{
				Source:      accuracySourceLabel(rs.Source),
				Days:        rs.Days,
				RainDays:    rs.RainDays,
				Hits:        rs.Hits,
				FalseAlarms: rs.FalseAlarms,
				Misses:      rs.Misses,
				CorrectDry:  rs.CorrectDry,
				MAEPrecip:   rs.MAEPrecip,
			}
			if rs.Hits+rs.Misses > 0 {
				d.DetectionPct = float64(rs.Hits) / float64(rs.Hits+rs.Misses) * 100
			}
			if rs.FalseAlarms+rs.Hits > 0 {
				d.FalseAlarmPct = float64(rs.FalseAlarms) / float64(rs.FalseAlarms+rs.Hits) * 100
			}
			if rs.Days > 0 {
				d.AccuracyPct = float64(rs.Hits+rs.CorrectDry) / float64(rs.Days) * 100
			}
			switch {
			case d.DetectionPct > 80:
				d.DetectionClass = "good"
			case d.DetectionPct > 60:
				d.DetectionClass = "warn"
			default:
				d.DetectionClass = "bad"
			}
			switch {
			case d.FalseAlarmPct < 30:
				d.FalseAlarmClass = "good"
			case d.FalseAlarmPct < 50:
				d.FalseAlarmClass = "warn"
			default:
				d.FalseAlarmClass = "bad"
			}
			switch {
			case d.AccuracyPct > 80:
				d.AccuracyClass = "good"
			case d.AccuracyPct > 60:
				d.AccuracyClass = "warn"
			default:
				d.AccuracyClass = "bad"
			}
			data.RainStats = append(data.RainStats, d)
		}
	}

	s.renderTemplate(w, "accuracy.html", data)
}

type staticPageData struct {
	Palette forecast.Palette
}

func (s *Server) handlePrivacy(w http.ResponseWriter, r *http.Request) {
	s.renderTemplate(w, "privacy.html", staticPageData{
		Palette: s.resolvePalette(r),
	})
}

func (s *Server) handleApp(w http.ResponseWriter, r *http.Request) {
	s.renderTemplate(w, "app.html", staticPageData{
		Palette: s.resolvePalette(r),
	})
}

func (s *Server) handleSupport(w http.ResponseWriter, r *http.Request) {
	s.renderTemplate(w, "support.html", staticPageData{
		Palette: s.resolvePalette(r),
	})
}

func (s *Server) handleData(w http.ResponseWriter, r *http.Request) {
	data := DataPageData{
		Palette:   s.resolvePalette(r),
		UpdatedAt: s.nowTime().In(s.loc).Format("Jan 2, 3:04 PM"),
	}

	stats, err := s.store.GetDataHealthStats()
	if err != nil {
		log.Printf("get data health stats: %v", err)
	} else {
		data.SchemaVersion = stats.SchemaVersion
		data.TotalObservations = stats.TotalObservations
		data.TotalForecasts = stats.TotalForecasts
		data.RawPayloadCount = stats.RawPayloadCount
		data.RawPayloadSizeKB = stats.RawPayloadSizeKB
		data.DatabaseSizeMB = float64(stats.DatabaseSizeKB) / 1024.0
		data.ObsWithFlags = stats.ObsWithFlags
		data.CleanObservations = stats.CleanObservations
		data.ParseErrors24h = stats.ParseErrors24h
	}

	if health, err := s.store.GetIngestHealth(1); err != nil {
		log.Printf("get ingest health: %v", err)
	} else {
		data.IngestHealth = health
	}

	if obsTypes, err := s.store.GetObsTypeCounts(); err != nil {
		log.Printf("get obs types: %v", err)
	} else {
		data.ObsTypes = obsTypes
	}

	if coverage, err := s.store.GetForecastCoverage(); err != nil {
		log.Printf("get forecast coverage: %v", err)
	} else {
		data.ForecastCoverage = coverage
	}

	if errors, err := s.store.GetRecentIngestErrorsForDisplay(5); err != nil {
		log.Printf("get recent errors: %v", err)
	} else {
		data.RecentErrors = errors
	}

	s.renderTemplate(w, "data.html", data)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	stations, err := s.store.GetActiveStations()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": err.Error()})
		return
	}

	health := HealthStatus{
		Status:   "ok",
		Stations: make([]StationHealth, 0, len(stations)),
	}

	now := s.nowTime()

	for _, st := range stations {
		obs, err := s.store.GetLatestObservation(st.StationID)
		if err != nil {
			health.Errors = append(health.Errors, st.StationID+": "+err.Error())
			continue
		}

		sh := StationHealth{StationID: st.StationID}
		if obs != nil {
			sh.LastSeen = obs.ObservedAt
			sh.AgeMinutes = int(now.Sub(obs.ObservedAt).Minutes())
			sh.Stale = observationIsStale(obs, now)
		} else {
			sh.Stale = true
			sh.AgeMinutes = -1
		}

		if st.IsPrimary && sh.Stale {
			health.Status = "degraded"
		}
		health.Stations = append(health.Stations, sh)
	}

	// Alarm once an active live forecast source misses its refresh window.
	for _, src := range []struct {
		source string
		maxAge time.Duration
	}{
		{models.SourceOpenMeteoECMWF, hourlyForecastMaxAge}, // Open-Meteo ECMWF IFS (~6h runs + publish lag)
		{models.SourceOpenMeteoGFS, hourlyForecastMaxAge},   // Open-Meteo GFS UV (~6h runs); UV blanks without it
		{models.SourceWU, wuDailyForecastMaxAge},            // WU daily at 5am, 11am, 5pm, 11pm
	} {
		fetchedAt, err := s.store.LatestForecastFetch(src.source)
		if err != nil {
			health.Errors = append(health.Errors, src.source+": "+err.Error())
			continue
		}
		fh := ForecastSourceHealth{Source: src.source, LastFetched: fetchedAt, AgeMinutes: -1, Stale: true}
		if !fetchedAt.IsZero() {
			fh.AgeMinutes = int(now.Sub(fetchedAt).Minutes())
			fh.Stale = now.Sub(fetchedAt) > src.maxAge
		}
		if fh.Stale {
			health.Status = "degraded"
		}
		health.Forecasts = append(health.Forecasts, fh)
	}

	if len(health.Errors) > 0 {
		health.Status = "error"
	}

	status := http.StatusOK
	if health.Status != "ok" {
		status = http.StatusServiceUnavailable
	}
	writeJSON(w, status, health)
}

// Helper functions for accuracy page

func biasClass(bias float64) string {
	abs := bias
	if abs < 0 {
		abs = -abs
	}
	if abs <= 1 {
		return "good"
	}
	if abs <= 3 {
		return "ok"
	}
	return "bad"
}

func regimeBadge(regime string) string {
	switch regime {
	case "heatwave":
		return "🔥"
	case "inversion":
		return "🏔️"
	case "clear_calm":
		return "☀️"
	default:
		return ""
	}
}

func regimeLabel(regime string) string {
	switch regime {
	case "heatwave":
		return "Heatwave"
	case "inversion":
		return "Inversion"
	case "clear_calm":
		return "Clear/Calm"
	case "normal":
		return "Normal"
	default:
		return regime
	}
}

func regimeColor(regime string) string {
	switch regime {
	case "heatwave":
		return "#ff7043"
	case "inversion":
		return "#4fc3f7"
	case "clear_calm":
		return "#4ecdc4"
	default:
		return "#888"
	}
}

func nullFloatPtr(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	f := v.Float64
	return &f
}
