package forecast

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

// Outlook is the daily forecast, built once per request. It is the one home
// of daily source precedence: the Today card, the 5-day table, /api/forecast
// and the widget's today and daily blocks all read their temperatures, rain
// chance, rain amount and text from it, so they cannot disagree.
type Outlook struct {
	// Days holds every date with a WU or BOM daily row, keyed "2006-01-02".
	Days map[string]*Day
	// TodayDate is today's local date at midnight UTC, as forecasts store it.
	TodayDate time.Time
	// TodayTemps is today's high and low from ComputeTodayTemps (forecasts
	// corrected, then bounded by what the station has observed). It can hold
	// an observed low even without forecasts.
	TodayTemps TodayTempResult
	// HaveTodayTemps reports whether a source forecasts a temperature today,
	// which the Today card needs.
	HaveTodayTemps bool
}

// Day is one date of the outlook: the latest WU and BOM daily rows and their
// bias-corrected temperatures. The JSON field names are part of /api/forecast.
type Day struct {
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
	// DisplayMax and DisplayMin are today's temps from ComputeTodayTemps;
	// they are nil on other days.
	DisplayMax *float64 `json:"display_max,omitempty"`
	DisplayMin *float64 `json:"display_min,omitempty"`
	// wuNightText marks today's WU narrative as WU's night text, which WU
	// substitutes for the day part from mid-afternoon.
	wuNightText bool
}

// OutlookInput is what BuildOutlook needs.
type OutlookInput struct {
	// Forecasts is the latest daily row per source and date (stale BOM rows
	// already dropped).
	Forecasts       map[string][]models.Forecast
	CorrectionStats map[string]map[string]map[int]*store.CorrectionStats
	// Now is the local time.
	Now time.Time
	// Today carries the observed inputs for today's temps (current temp,
	// observed max and min, trend, primary station, bias corrector and
	// nowcaster). BuildOutlook fills in the forecasts, stats and hour.
	Today TodayTempInput
	// WUIsNightText reports whether today's WU row carries WU's night text.
	// Nil means never.
	WUIsNightText func(*models.Forecast) bool
}

// BuildOutlook groups the forecasts by date, bias-corrects them, and computes
// today's temps once.
func BuildOutlook(in OutlookInput) *Outlook {
	now := in.Now
	o := &Outlook{
		Days:      make(map[string]*Day),
		TodayDate: time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC),
	}
	for _, src := range []string{models.SourceWU, models.SourceBOMDaily} {
		for _, fc := range in.Forecasts[src] {
			d := o.day(fc.ValidDate)
			f := fc
			maxC, minC := correctedTemps(in.CorrectionStats, src, &f)
			if src == models.SourceWU {
				d.WU, d.WUCorrectedMax, d.WUCorrectedMin = &f, maxC, minC
			} else {
				d.BOM, d.BOMCorrectedMax, d.BOMCorrectedMin = &f, maxC, minC
			}
		}
	}

	today := o.Today()
	if today == nil {
		return o
	}
	if in.WUIsNightText != nil {
		today.wuNightText = in.WUIsNightText(today.WU)
	}
	tin := in.Today
	tin.WUForecast, tin.BOMForecast = withTemps(today.WU), withTemps(today.BOM)
	tin.CorrectionStats = in.CorrectionStats
	tin.Hour = now.Hour()
	o.TodayTemps = ComputeTodayTemps(tin)
	o.HaveTodayTemps = today.HasTemps()
	if o.TodayTemps.HaveMax {
		v := o.TodayTemps.TempMax
		today.DisplayMax = &v
	}
	if o.TodayTemps.HaveMin {
		v := o.TodayTemps.TempMin
		today.DisplayMin = &v
	}
	return o
}

func (o *Outlook) day(date time.Time) *Day {
	key := date.Format("2006-01-02")
	if d := o.Days[key]; d != nil {
		return d
	}
	d := &Day{
		Date:    date,
		DayName: date.Weekday().String()[:3],
		DateStr: date.Format("Jan 2"),
		IsToday: date.Equal(o.TodayDate),
	}
	o.Days[key] = d
	return d
}

// Day returns the outlook for the date i days from today, or nil.
func (o *Outlook) Day(i int) *Day {
	return o.Days[o.TodayDate.AddDate(0, 0, i).Format("2006-01-02")]
}

// Today returns today's outlook, or nil without forecasts for today.
func (o *Outlook) Today() *Day { return o.Day(0) }

// Tomorrow returns tomorrow's outlook, whose low is tonight's low.
func (o *Outlook) Tomorrow() *Day { return o.Day(1) }

func correctedTemps(stats map[string]map[string]map[int]*store.CorrectionStats, source string, fc *models.Forecast) (maxC, minC *float64) {
	if fc.TempMax.Valid {
		if bias := LookupBiasWithFallback(stats, source, "tmax", fc.DayOfForecast); bias.DayUsed >= 0 {
			v := fc.TempMax.Float64 - bias.Bias
			maxC = &v
		}
	}
	if fc.TempMin.Valid {
		if bias := LookupBiasWithFallback(stats, source, "tmin", fc.DayOfForecast); bias.DayUsed >= 0 {
			v := fc.TempMin.Float64 - bias.Bias
			minC = &v
		}
	}
	return maxC, minC
}

func withTemps(fc *models.Forecast) *models.Forecast {
	if fc != nil && (fc.TempMax.Valid || fc.TempMin.Valid) {
		return fc
	}
	return nil
}

// HasTemps reports whether either source forecasts a temperature this day.
func (d *Day) HasTemps() bool {
	return withTemps(d.WU) != nil || withTemps(d.BOM) != nil
}

// Temps returns the day's high and low: today's display temps first, then the
// preferred source (BOM for the high, WU for the low), bias-corrected when
// stats exist and raw otherwise, then the other source the same way.
func (d *Day) Temps() (hi, lo float64, haveHi, haveLo bool) {
	switch {
	case d.DisplayMax != nil:
		hi, haveHi = *d.DisplayMax, true
	case d.BOMCorrectedMax != nil:
		hi, haveHi = *d.BOMCorrectedMax, true
	case d.BOM != nil && d.BOM.TempMax.Valid:
		hi, haveHi = d.BOM.TempMax.Float64, true
	case d.WUCorrectedMax != nil:
		hi, haveHi = *d.WUCorrectedMax, true
	case d.WU != nil && d.WU.TempMax.Valid:
		hi, haveHi = d.WU.TempMax.Float64, true
	}

	switch {
	case d.DisplayMin != nil:
		lo, haveLo = *d.DisplayMin, true
	case d.WUCorrectedMin != nil:
		lo, haveLo = *d.WUCorrectedMin, true
	case d.WU != nil && d.WU.TempMin.Valid:
		lo, haveLo = d.WU.TempMin.Float64, true
	case d.BOMCorrectedMin != nil:
		lo, haveLo = *d.BOMCorrectedMin, true
	case d.BOM != nil && d.BOM.TempMin.Valid:
		lo, haveLo = d.BOM.TempMin.Float64, true
	}
	return
}

// PrecipChance returns the day's rain chance and its source, or an empty source if unknown.
func (d *Day) PrecipChance() (int64, string) {
	if d.BOM != nil && d.BOM.PrecipChance.Valid {
		return d.BOM.PrecipChance.Int64, models.SourceBOMDaily
	}
	if d.WU != nil && d.WU.PrecipChance.Valid {
		return d.WU.PrecipChance.Int64, models.SourceWU
	}
	return 0, ""
}

// PrecipRangeLookup finds the last BOM rain range forecast for a date.
type PrecipRangeLookup interface {
	GetLastForecastPrecipRange(source string, validDate time.Time) (string, error)
}

// Precip returns the day's display and numeric amount from the live BOM range
// (e.g. "0–5mm"), then the last BOM range for the date, then WU's amount.
// The boolean distinguishes a known amount (including zero)
// from a missing amount, even when both have an empty compact label.
func (d *Day) Precip(lookup PrecipRangeLookup) (string, float64, bool) {
	if d.BOM != nil && d.BOM.PrecipRange.Valid && strings.TrimSpace(d.BOM.PrecipRange.String) != "" {
		label, amount := formatPrecipRange(d.BOM.PrecipRange.String)
		if d.BOM.PrecipAmount.Valid {
			amount = d.BOM.PrecipAmount.Float64
		}
		return label, amount, true
	}
	if lookup != nil {
		source := models.SourceBOMDaily
		if d.BOM != nil && d.BOM.Source != "" {
			source = d.BOM.Source
		}
		if r, err := lookup.GetLastForecastPrecipRange(source, d.Date); err == nil && strings.TrimSpace(r) != "" {
			label, amount := formatPrecipRange(r)
			return label, amount, true
		}
	}
	if d.WU != nil && d.WU.PrecipAmount.Valid {
		mm := d.WU.PrecipAmount.Float64
		if _, source := d.PrecipChance(); mm > 0 && mm < 1 && source != "" {
			return "<1mm", mm, true
		}
		if mm >= 0.5 {
			return fmt.Sprintf("%.0fmm", mm), mm, true
		}
		return "", mm, true
	}
	return "", 0, false
}

// formatPrecipRange converts BOM's "25 to 60 mm" to compact "25–60mm" and
// omits zero-rain ranges such as "0 mm" or "0 to 0 mm".
func formatPrecipRange(s string) (string, float64) {
	trimmed := strings.TrimSpace(s)
	parts := strings.SplitN(trimmed, " to ", 2)
	if len(parts) == 2 {
		loStr := strings.TrimSpace(parts[0])
		hiStr := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(parts[1]), "mm"))
		lo, err1 := strconv.ParseFloat(loStr, 64)
		hi, err2 := strconv.ParseFloat(hiStr, 64)
		if err1 == nil && err2 == nil && lo <= 0 && hi <= 0 {
			return "", 0
		}
		return loStr + "–" + hiStr + "mm", hi
	}
	valStr := strings.TrimSpace(strings.TrimSuffix(trimmed, "mm"))
	if v, err := strconv.ParseFloat(valStr, 64); err == nil {
		if v <= 0 {
			return "", 0
		}
		return valStr + "mm", v
	}
	return trimmed, 0
}

// Condition is the day's condition text: WU's when it mentions storms or
// thunder (more specific), otherwise BOM's, otherwise WU's.
func (d *Day) Condition() string {
	var wuCond, bomCond string
	if d.WU != nil && d.WU.Narrative.Valid && !d.wuNightText {
		wuCond = conditionFromWU(d.WU.Narrative.String)
	}
	if d.BOM != nil && d.BOM.Narrative.Valid {
		bomCond = strings.TrimRight(strings.TrimSpace(d.BOM.Narrative.String), ".")
	}
	if wuCond != "" {
		lower := strings.ToLower(wuCond)
		if strings.Contains(lower, "storm") || strings.Contains(lower, "thunder") {
			return wuCond
		}
	}
	if bomCond != "" {
		return bomCond
	}
	return wuCond
}

// conditionFromWU drops the temperature sentences from a WU narrative.
func conditionFromWU(narrative string) string {
	var conditions []string
	for _, p := range strings.Split(strings.TrimSpace(narrative), ".") {
		t := strings.TrimSpace(p)
		if t == "" {
			continue
		}
		lower := strings.ToLower(t)
		if strings.Contains(lower, "highs") || strings.Contains(lower, "lows") ||
			strings.Contains(lower, "°c") || strings.Contains(lower, "degrees") {
			continue
		}
		conditions = append(conditions, t)
	}
	return strings.Join(conditions, ". ")
}

// Narrative is the day's text with its corrected temps, e.g.
// "Mostly sunny. High 35°C, low 11°C."
func (d *Day) Narrative() string {
	hi, lo, haveHi, haveLo := d.Temps()
	var parts []string
	if cond := d.Condition(); cond != "" {
		parts = append(parts, cond+".")
	}
	switch {
	case haveHi && haveLo:
		parts = append(parts, fmt.Sprintf("High %d°C, low %d°C.", int(math.Round(hi)), int(math.Round(lo))))
	case haveHi:
		parts = append(parts, fmt.Sprintf("High %d°C.", int(math.Round(hi))))
	case haveLo:
		parts = append(parts, fmt.Sprintf("Low %d°C.", int(math.Round(lo))))
	}
	return strings.Join(parts, " ")
}

// RestOfTodayNarrative is the day's text without the low, which is behind us
// by the afternoon.
func (d *Day) RestOfTodayNarrative() string {
	hi, _, haveHi, _ := d.Temps()
	var parts []string
	if cond := d.Condition(); cond != "" {
		parts = append(parts, cond+".")
	}
	if haveHi {
		parts = append(parts, fmt.Sprintf("High %d°C.", int(math.Round(hi))))
	}
	return strings.Join(parts, " ")
}
