package forecast

import (
	"math"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

// HourlyCalibration contains paired errors by Melbourne clock hour.
type HourlyCalibration struct {
	loc     *time.Location
	bias    [24]temperatures
	samples [24]int
}

// LoadHourlyCalibration uses only completed hours, so the result can be reused
// until the next hour even as observations and model runs arrive.
func LoadHourlyCalibration(s *store.Store, station string, hour time.Time) (HourlyCalibration, error) {
	start := hour.Add(-31 * 24 * time.Hour)
	obs, err := s.TemperatureReadings(station, start, hour)
	if err != nil {
		return HourlyCalibration{}, err
	}
	ec, err := s.TemperatureRuns(models.SourceOpenMeteoECMWF, start, hour)
	if err != nil {
		return HourlyCalibration{}, err
	}
	uk, err := s.TemperatureRuns(models.SourceOpenMeteoUKMO, start, hour)
	if err != nil {
		return HourlyCalibration{}, err
	}
	return hourlyBias(hour, obs, ec, uk), nil
}

// HourlyModel pairs one issue's raw temperatures (UTC keys) and local residuals.
type HourlyModel struct {
	cal      HourlyCalibration
	issue    time.Time
	ec, uk   map[time.Time]float64
	residual temperatures
	fresh    bool
}

// Model compares a fresh station reading with the calibrated curve at issue
// time, interpolating so the morning warming trend isn't applied twice.
func (c HourlyCalibration) Model(issue time.Time, obs []store.TemperatureReading, ec, uk map[time.Time]float64) HourlyModel {
	m := HourlyModel{cal: c, issue: issue, ec: ec, uk: uk}
	now, ok := IssueTemperature(obs, issue)
	if !ok {
		return m
	}
	hour := issue.Truncate(time.Hour)
	base, ok := m.adjusted(hour)
	if !ok {
		return m
	}
	if f := issue.Sub(hour).Hours(); f > 0 {
		next, ok := m.adjusted(hour.Add(time.Hour))
		if !ok {
			return m
		}
		base.ec += f * (next.ec - base.ec)
		base.uk += f * (next.uk - base.uk)
	}
	m.residual = temperatures{now - base.ec, now - base.uk}
	m.fresh = true
	return m
}

func (m *HourlyModel) adjusted(target time.Time) (temperatures, bool) {
	e, okE := m.ec[target.UTC()]
	u, okU := m.uk[target.UTC()]
	if !okE || !okU || m.cal.loc == nil {
		return temperatures{}, false
	}
	h := target.In(m.cal.loc).Hour()
	if m.cal.samples[h] < 3 {
		return temperatures{}, false
	}
	return temperatures{e + m.cal.bias[h].ec, u + m.cal.bias[h].uk}, true
}

func (m *HourlyModel) local(target time.Time) (temperatures, bool) {
	p, ok := m.adjusted(target)
	lead := target.Sub(m.issue).Hours()
	if !ok || lead > 24 || target.Before(m.issue.Truncate(time.Hour)) {
		return temperatures{}, false
	}
	if lead < 4 {
		if !m.fresh {
			return temperatures{}, false
		}
		w := 1 - max(lead, 0)/4
		p.ec += w * m.residual.ec
		p.uk += w * m.residual.uk
	}
	return p, true
}

// IssueTemperature is the fresh station reading available when the forecast was made.
func IssueTemperature(obs []store.TemperatureReading, issue time.Time) (float64, bool) {
	return stationTemp(obs, issue, issue, 10*time.Minute)
}

// Temperature returns the displayed and unlimited blends, or nil for a raw fallback.
func (m *HourlyModel) Temperature(target time.Time) (displayed float64, uncapped *float64) {
	p, ok := m.local(target)
	if !ok {
		return 0, nil
	}
	return p.blend(m.ec[target.UTC()])
}

func (p temperatures) blend(raw float64) (float64, *float64) {
	uncapped := math.Round((p.ec+p.uk)/2*10) / 10
	return max(raw-4, min(raw+4, uncapped)), &uncapped
}
