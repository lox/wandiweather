package api

import (
	"log"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

type accuracyCache struct {
	sync.Mutex
	station string
	hour    time.Time
	report  *hourlyReport
}

type hourlyReport struct {
	All, Short, Long comparison
	Lead, Hour       [24]comparison
	Peaks            map[int][]peakDay
	First, Last      string
}

func (r *hourlyReport) ready() bool {
	return r.Short.Days >= 7 && r.Long.Days >= 7
}

func (d *AccuracyData) ShowScores() bool {
	return d.Hourly.All.Count > 0 && (d.Replay || d.Hourly.ready())
}

type comparison struct {
	Count, Days            int
	Blend, Raw             float64
	BlendWithin, RawWithin int
	dates                  map[string]bool
}

func (c *comparison) add(date string, blend, raw float64) {
	if c.dates == nil {
		c.dates = make(map[string]bool)
	}
	c.dates[date] = true
	c.Days = len(c.dates)
	c.Count++
	c.Blend += blend
	c.Raw += raw
	if math.Abs(blend) <= 2 {
		c.BlendWithin++
	}
	if math.Abs(raw) <= 2 {
		c.RawWithin++
	}
}

func (c comparison) BlendPct() float64  { return 100 * float64(c.BlendWithin) / float64(c.Count) }
func (c comparison) RawPct() float64    { return 100 * float64(c.RawWithin) / float64(c.Count) }
func (c comparison) BlendMiss() float64 { return c.Blend / float64(c.Count) }
func (c comparison) RawMiss() float64   { return c.Raw / float64(c.Count) }

type peakDay struct {
	Date, Issued          string
	AtIssue, UncappedPeak *float64
	Curve                 [][4]float64 // local hour, blend, raw ECMWF, matched reading
	Trace                 [][2]float64 // local minutes after midnight, station temperature
}

func summarizeHourly(loc *time.Location, checks []store.HourlyCheck, obs []store.TemperatureReading) *hourlyReport {
	report := &hourlyReport{Peaks: make(map[int][]peakDay)}
	curves := make(map[time.Time][]store.HourlyCheck)
	var dates []string
	for _, c := range checks {
		if !c.Blended || !c.Observed.Valid {
			continue
		}
		target, issue := c.Target.In(loc), c.Issued.In(loc)
		lead := int(target.Sub(issue.Truncate(time.Hour)) / time.Hour)
		if lead < 1 || lead > 24 {
			continue
		}
		date := target.Format(time.DateOnly)
		if !report.All.dates[date] {
			dates = append(dates, date)
		}
		b, r := c.Displayed-c.Observed.Float64, c.ECMWF-c.Observed.Float64
		report.Hour[target.Hour()].add(date, b, r)
		group := &report.Short
		if lead >= 4 {
			group = &report.Long
		}
		for _, s := range []*comparison{&report.All, group, &report.Lead[lead-1]} {
			s.add(date, math.Abs(b), math.Abs(r))
		}
		if (issue.Hour() == 7 || issue.Hour() == 14) && date == issue.Format(time.DateOnly) && target.Hour() >= 9 && target.Hour() <= 20 {
			curves[issue] = append(curves[issue], c)
		}
	}
	if len(dates) == 0 {
		return report
	}
	slices.Sort(dates)
	report.First, report.Last = dates[0], dates[len(dates)-1]
	traces := make(map[string][][2]float64)
	for _, o := range obs {
		at := o.ObservedAt.In(loc)
		if at.Hour() < 9 || at.Hour() > 20 {
			continue
		}
		date := at.Format(time.DateOnly)
		traces[date] = append(traces[date], [2]float64{float64(at.Hour()*60 + at.Minute()), o.Temp})
	}
	// Never splice two responses from the same issue hour into a peak.
	for issue, curve := range curves {
		first := max(9, issue.Hour()+1)
		if len(curve) != 21-first {
			continue
		}
		date := issue.Format(time.DateOnly)
		trace := traces[date]
		for len(trace) > 0 && trace[0][0] < float64(first*60) {
			trace = trace[1:]
		}
		if len(trace) == 0 || trace[0][0] > float64(first*60+15) || trace[len(trace)-1][0] < 20*60+45 {
			continue
		}
		complete := true
		for i := 1; i < len(trace); i++ {
			if trace[i][0]-trace[i-1][0] > 30 {
				complete = false
				break
			}
		}
		if complete {
			h := issue.Hour()
			day := peakDay{Date: date, Issued: issue.Format("3:04 PM"), Trace: trace}
			if temp, ok := forecast.IssueTemperature(obs, issue); ok && h == 14 {
				day.AtIssue = &temp
			}
			// The limit can move the peak to a different hour. Compare whole curves.
			day.UncappedPeak = curve[0].Uncapped
			for _, c := range curve {
				day.Curve = append(day.Curve, [4]float64{float64(c.Target.In(loc).Hour()), c.Displayed, c.ECMWF, c.Observed.Float64})
				if day.UncappedPeak != nil && (c.Uncapped == nil || *c.Uncapped > *day.UncappedPeak) {
					day.UncappedPeak = c.Uncapped
				}
			}
			report.Peaks[h] = append(report.Peaks[h], day)
		}
	}
	for _, days := range report.Peaks {
		slices.SortFunc(days, func(a, b peakDay) int { return strings.Compare(a.Date, b.Date) })
	}
	return report
}

func (s *Server) accuracyHourly(data *AccuracyData, station, source string) error {
	now := s.nowTime().In(s.loc)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, s.loc)
	start := today.AddDate(0, 0, -29)
	checks, err := s.store.HourlyChecks(station, start)
	if err != nil {
		return err
	}
	data.Recorded = len(checks)
	for _, c := range checks {
		if !c.Blended {
			data.Fallbacks++
		}
	}
	var obs []store.TemperatureReading
	if len(checks) > 0 {
		obs, err = s.store.TemperatureReadings(station, start, now)
		if err != nil {
			return err
		}
	}
	served := summarizeHourly(s.loc, checks, obs)
	data.Served = served
	data.Hourly = served
	if source == "served" || (source != "replay" && served.ready()) {
		return nil
	}
	replay, err := s.accuracyReplay(station, today.AddDate(0, 0, -13), now)
	if err != nil {
		log.Printf("accuracy replay: %v", err)
		data.ReplayUnavailable = true
		return nil
	}
	if replay.All.Count > 0 || source == "replay" {
		data.Hourly = replay
		data.Replay = true
	}
	return nil
}

func (s *Server) accuracyReplay(station string, start, now time.Time) (*hourlyReport, error) {
	// Wait for the entire station matching window before including an hour.
	hour := now.Add(-5 * time.Minute).Truncate(time.Hour)
	cache := &s.replay
	cache.Lock()
	defer cache.Unlock()
	if cache.station == station && cache.hour.Equal(hour) && cache.report != nil {
		return cache.report, nil
	}
	from := start.Add(-32 * 24 * time.Hour)
	obs, err := s.store.TemperatureReadings(station, from, now)
	if err != nil {
		return nil, err
	}
	ec, err := s.store.TemperatureRuns(models.SourceOpenMeteoECMWF, from, now)
	if err != nil {
		return nil, err
	}
	uk, err := s.store.TemperatureRuns(models.SourceOpenMeteoUKMO, from, now)
	if err != nil {
		return nil, err
	}
	pairs := forecast.ReplayHourly(start, hour.Add(time.Hour), obs, ec, uk)
	cache.report = summarizeHourly(s.loc, pairs, obs)
	cache.station, cache.hour = station, hour
	return cache.report, nil
}
