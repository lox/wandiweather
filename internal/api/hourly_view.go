package api

import (
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
)

const (
	hourlyChartViewWidth  = 440.0
	hourlyChartViewHeight = 212.0
	hourlyHistory         = 6 * time.Hour
	hourlyGap             = 10 * time.Minute
	hourlyChartPadL       = 14.0
	hourlyChartPadR       = 14.0
	hourlyTempTopY        = 22.0
	hourlyTempBottomY     = 120.0
	hourlyRainBottomY     = 186.0
	hourlyRainMaxH        = 36.0
	hourlyAxisLabelY      = 204.0

	// hourlyForecastMaxAge is how old the live hourly fetch may get before the
	// card, /api/hourly, and /health mark it stale. Open-Meteo ECMWF IFS runs
	// every 6 hours with up to an 8-hour gap between published runs, so 14 hours
	// avoids false alarms while catching a missed pair of cycles.
	hourlyForecastMaxAge = 14 * time.Hour
)

// HourlyPartialData holds server-rendered chart geometry and summaries for /partials/hourly.
type HourlyPartialData struct {
	HasData        bool
	Stale          bool
	Title          string
	SourceMeta     string
	SummaryReadout string
	ViewBox        string
	ViewHeight     float64
	RainBaselineY  float64
	AxisLabelY     float64
	TempLinePath   string
	TempAreaPath   string
	ObservedPath   string
	LastReading    string
	NowX           float64
	FocusIndex     int
	Points         []HourlyChartPoint
	RainBlocks     []HourlyRainBlock
	WetBlocks      []HourlyRainBlock
	AxisTicks      []HourlyAxisTick
	Callouts       []HourlyTempCallout
	MidnightX      *float64
}

// HourlyChartPoint represents a station reading or forecast on the time axis.
type HourlyChartPoint struct {
	Index      int
	X          float64
	SlotX      float64
	SlotWidth  float64
	TempY      float64
	HasTemp    bool
	IsCurrent  bool
	BlockIndex int
	Readout    string
}

// HourlyRainBlock aggregates contiguous hourly points that share one BOM 3-hour rain window.
type HourlyRainBlock struct {
	Index         int
	X             float64
	Width         float64
	BarY          float64
	BarHeight     float64
	LabelX        float64
	LabelY        float64
	ShowBarLabel  bool
	Label         string
	Chance        int
	AmountDisplay string
	HasAmount     bool
	IsWet         bool
	Readout       string
}

// HourlyAxisTick is a single bottom X-axis time label.
type HourlyAxisTick struct {
	X          float64
	Label      string
	IsDayBreak bool
}

// HourlyTempCallout is a direct temperature annotation above the curve.
type HourlyTempCallout struct {
	X     float64
	Y     float64
	Label string
	Kind  string // "peak", "trough", "observed"
}

func buildHourlyPartialData(data *HourlyForecastData, now time.Time, history []store.TemperatureReading) HourlyPartialData {
	hours := data.Hours
	end := now.Add(defaultHourlyForecastHours * time.Hour)
	for len(hours) > 0 && hours[len(hours)-1].Time.After(end) {
		hours = hours[:len(hours)-1]
	}
	n := len(hours)
	if n == 0 {
		return HourlyPartialData{}
	}
	start := now
	if len(history) > 0 {
		start = now.Add(-hourlyHistory)
	}
	plotW := hourlyChartViewWidth - hourlyChartPadL - hourlyChartPadR
	x := func(t time.Time) float64 {
		return hourlyChartPadL + plotW*float64(t.Sub(start))/float64(end.Sub(start))
	}
	first := 0
	if !hours[0].Time.After(now) {
		first++
	}
	future := hours[first:]
	if len(future) == 0 {
		return HourlyPartialData{}
	}

	minTemp, maxTemp := math.Inf(1), math.Inf(-1)
	hasAnyTemp := false
	minIdx, maxIdx := -1, -1
	for i, h := range future {
		if h.Temp == nil {
			continue
		}
		v := *h.Temp
		hasAnyTemp = true
		if v < minTemp {
			minTemp = v
			minIdx = i
		}
		if v > maxTemp {
			maxTemp = v
			maxIdx = i
		}
	}

	// Keep scale expressive without exaggerating flat 1-2°C periods.
	scaleMin, scaleMax := minTemp, maxTemp
	for _, reading := range history {
		scaleMin = min(scaleMin, reading.Temp)
		scaleMax = max(scaleMax, reading.Temp)
	}
	if hasAnyTemp || len(history) > 0 {
		if span := scaleMax - scaleMin; span < 4 {
			pad := (4 - span) / 2
			scaleMin -= pad
			scaleMax += pad
		}
	}

	tempY := func(temp float64) float64 {
		ratio := (temp - scaleMin) / (scaleMax - scaleMin)
		return hourlyTempBottomY - ratio*(hourlyTempBottomY-hourlyTempTopY)
	}

	// Group contiguous hours sharing one 3-hour precipitation window.
	blocks := make([]HourlyRainBlock, 0, (n/bomPrecipWindowHours)+2)
	hourBlockIdx := make([]int, n)
	lowPeak := 0
	rainKnown := true
	for i := 0; i < n; {
		winKey := hourlyWindowKey(hours[i])
		j := i + 1
		for j < n && hourlyWindowKey(hours[j]) == winKey {
			j++
		}

		chance := 0
		var pMin, pMax *float64
		for k := i; k < j; k++ {
			if hours[k].PrecipChance != nil {
				chance = max(chance, *hours[k].PrecipChance)
			} else if hours[k].Time.Before(end) {
				rainKnown = false
			}
			if hours[k].PrecipMin != nil && (pMin == nil || *hours[k].PrecipMin > *pMin) {
				v := *hours[k].PrecipMin
				pMin = &v
			}
			if hours[k].PrecipMax != nil && (pMax == nil || *hours[k].PrecipMax > *pMax) {
				v := *hours[k].PrecipMax
				pMax = &v
			}
		}

		amountDisplay, hasAmount := formatHourlyRainRange(pMin, pMax)
		// A rain window starting exactly at the right edge is outside the summary.
		inRange := hours[i].Time.Before(end)
		isWet := inRange && (chance >= 20 || hasAmount)
		if inRange && !isWet {
			lowPeak = max(lowPeak, chance)
		}

		rawX := max(x(now), x(hours[i].Time))
		rawW := min(x(end), x(hours[j-1].Time.Add(time.Hour))) - rawX
		gap := min(1.5, max(0, rawW)/4)
		barX := rawX + gap
		barW := max(0, rawW-2*gap)
		barH := 0.0
		if rawW > 0 && chance > 0 {
			barH = math.Max(4, (float64(chance)/100.0)*hourlyRainMaxH)
		} else if rawW > 0 && hasAmount {
			barH = 8
		}
		barY := hourlyRainBottomY - barH

		label := formatRainWindowLabel(hours[i].Time, hours[i].PrecipWindowEnd, hours[j-1].Time.Add(time.Hour), !hours[i].Time.After(now))
		readout := buildRainBlockReadout(label, chance, amountDisplay, hasAmount)

		blockIdx := len(blocks)
		for k := i; k < j; k++ {
			hourBlockIdx[k] = blockIdx
		}

		blocks = append(blocks, HourlyRainBlock{
			Index:         blockIdx,
			X:             round1(barX),
			Width:         round1(barW),
			BarY:          round1(barY),
			BarHeight:     round1(barH),
			LabelX:        round1(barX + barW/2),
			LabelY:        round1(barY - 4),
			ShowBarLabel:  isWet && rawW >= 26 && chance >= 20,
			Label:         label,
			Chance:        chance,
			AmountDisplay: amountDisplay,
			HasAmount:     hasAmount,
			IsWet:         isWet,
			Readout:       readout,
		})
		i = j
	}

	points := make([]HourlyChartPoint, 0, len(history)+len(future))
	var observed strings.Builder
	var lastReading string
	var callouts []HourlyTempCallout
	var validPts []svgPoint
	peak := 0
	for i, r := range history {
		at := r.ObservedAt.In(now.Location())
		cx, cy := round1(x(at)), round1(tempY(r.Temp))
		cmd := "L"
		if i == 0 || at.Sub(history[i-1].ObservedAt) > hourlyGap {
			cmd = "M"
		}
		fmt.Fprintf(&observed, "%s%.1f %.1f ", cmd, cx, cy)
		if cmd == "M" && (i+1 == len(history) || history[i+1].ObservedAt.Sub(at) > hourlyGap) {
			// A zero-length stroke with round caps draws a single isolated reading.
			observed.WriteString("l0 0 ")
		}
		if r.Temp > history[peak].Temp {
			peak = i
		}
		latest := i == len(history)-1
		fresh := latest && now.Sub(at) <= hourlyGap
		if latest {
			callouts = append(callouts, HourlyTempCallout{X: cx + 15, Y: cy - 9, Label: fmt.Sprintf("%.0f°", r.Temp), Kind: "observed"})
			if !fresh {
				lastReading = at.Format("3:04 PM")
			} else if future[0].Temp != nil && future[0].Time.Sub(now) <= time.Hour {
				validPts = append(validPts, svgPoint{cx, cy})
			}
		}
		points = append(points, HourlyChartPoint{
			Index: i, X: cx, TempY: cy, HasTemp: true, IsCurrent: fresh, BlockIndex: -1,
			Readout: fmt.Sprintf("%s · %s° · Observed", at.Format("3:04 PM"), trimZero(r.Temp)),
		})
	}
	if len(history) > 0 && points[len(history)-1].X-points[peak].X > 35 {
		callouts = append(callouts, HourlyTempCallout{X: points[peak].X, Y: points[peak].TempY - 9, Label: fmt.Sprintf("%.0f°", history[peak].Temp), Kind: "observed"})
	}
	var linePath, areaPath string
	flush := func() {
		line, area := buildSmoothTempPaths(validPts, hourlyTempBottomY+10)
		linePath += line
		areaPath += area
		validPts = nil
	}
	for i, h := range future {
		cx := x(h.Time)
		pt := HourlyChartPoint{
			Index:      len(points),
			X:          round1(cx),
			BlockIndex: hourBlockIdx[first+i],
		}
		if h.Temp == nil || (i > 0 && h.Time.Sub(future[i-1].Time) > time.Hour) {
			flush()
		}
		if h.Temp != nil {
			pt.HasTemp = true
			pt.TempY = round1(tempY(*h.Temp))
			validPts = append(validPts, svgPoint{x: cx, y: pt.TempY})
		}
		pt.Readout = buildHourReadout(h, blocks[pt.BlockIndex])
		points = append(points, pt)
	}
	flush()
	halfHour := plotW * 0.5 / end.Sub(start).Hours()
	for i, p := range points {
		left, right := p.X-halfHour, p.X+halfHour
		if i > 0 {
			left = max(left, (points[i-1].X+p.X)/2)
		}
		if i+1 < len(points) {
			right = min(right, (points[i+1].X+p.X)/2)
		}
		points[i].SlotX, points[i].SlotWidth = round1(left), round1(right-left)
	}
	callouts = buildHourlyCallouts(callouts, points[len(history):], future, minIdx, maxIdx)
	axisTicks, midnightX := buildHourlyAxisTicks(start, now, end, x)

	var wetBlocks []HourlyRainBlock
	var wetPeak HourlyRainBlock
	for _, b := range blocks {
		if !b.IsWet {
			continue
		}
		wetBlocks = append(wetBlocks, b)
		if b.Chance > wetPeak.Chance || (b.Chance == wetPeak.Chance && b.HasAmount && !wetPeak.HasAmount) {
			wetPeak = b
		}
	}

	summary := buildHourlySummary(hasAnyTemp, minTemp, maxTemp, wetPeak, rainKnown, lowPeak)
	title := fmt.Sprintf("Next %d Hours", len(future))
	if len(history) > 0 {
		title = "Hourly"
		summary = fmt.Sprintf("Next %dh · %s", len(future), summary)
	}
	sourceMeta := formatHourlySourceMeta(data.Source, data.FetchedAt, data.Stale)
	var blended, raw bool
	for _, h := range future {
		if h.TempSource == localBlend {
			blended = true
		} else if h.Temp != nil {
			raw = true
		}
	}
	if blended {
		label := "Local blend"
		if raw {
			label += " + ECMWF"
		}
		sourceMeta = label + " · " + data.FetchedAt.Format("3:04 PM")
	}

	return HourlyPartialData{
		HasData:        true,
		FocusIndex:     max(0, len(history)-1),
		Stale:          data.Stale,
		Title:          title,
		ObservedPath:   observed.String(),
		LastReading:    lastReading,
		NowX:           round1(x(now)),
		SourceMeta:     sourceMeta,
		SummaryReadout: summary,
		ViewBox:        fmt.Sprintf("0 0 %.0f %.0f", hourlyChartViewWidth, hourlyChartViewHeight),
		ViewHeight:     hourlyChartViewHeight,
		RainBaselineY:  hourlyRainBottomY,
		AxisLabelY:     hourlyAxisLabelY,
		TempLinePath:   linePath,
		TempAreaPath:   areaPath,
		Points:         points,
		RainBlocks:     blocks,
		WetBlocks:      wetBlocks,
		AxisTicks:      axisTicks,
		Callouts:       callouts,
		MidnightX:      midnightX,
	}
}

type svgPoint struct {
	x float64
	y float64
}

// buildSmoothTempPaths builds a monotone cubic Hermite path (Fritsch-Carlson) so the
// temperature curve is smooth and never overshoots local highs or lows.
func buildSmoothTempPaths(pts []svgPoint, baselineY float64) (string, string) {
	if len(pts) == 0 {
		return "", ""
	}
	if len(pts) == 1 {
		p := pts[0]
		line := fmt.Sprintf("M %.1f %.1f", p.x, p.y)
		return line, ""
	}

	n := len(pts)
	slopes := make([]float64, n-1)
	dx := make([]float64, n-1)
	for i := 0; i < n-1; i++ {
		dx[i] = pts[i+1].x - pts[i].x
		if dx[i] != 0 {
			slopes[i] = (pts[i+1].y - pts[i].y) / dx[i]
		}
	}

	tangents := make([]float64, n)
	tangents[0] = slopes[0]
	tangents[n-1] = slopes[n-2]
	for i := 1; i < n-1; i++ {
		if slopes[i-1]*slopes[i] <= 0 {
			tangents[i] = 0
		} else {
			tangents[i] = (slopes[i-1] + slopes[i]) / 2
		}
	}
	for i := 0; i < n-1; i++ {
		if slopes[i] == 0 {
			tangents[i] = 0
			tangents[i+1] = 0
			continue
		}
		a := tangents[i] / slopes[i]
		b := tangents[i+1] / slopes[i]
		if mag := math.Hypot(a, b); mag > 3 {
			scale := 3 / mag
			tangents[i] = scale * a * slopes[i]
			tangents[i+1] = scale * b * slopes[i]
		}
	}

	var line strings.Builder
	fmt.Fprintf(&line, "M %.1f %.1f", pts[0].x, pts[0].y)
	for i := 0; i < n-1; i++ {
		c1x := pts[i].x + dx[i]/3
		c1y := pts[i].y + tangents[i]*dx[i]/3
		c2x := pts[i+1].x - dx[i]/3
		c2y := pts[i+1].y - tangents[i+1]*dx[i]/3
		fmt.Fprintf(&line, " C %.1f %.1f, %.1f %.1f, %.1f %.1f", c1x, c1y, c2x, c2y, pts[i+1].x, pts[i+1].y)
	}

	lineStr := line.String()
	areaStr := fmt.Sprintf("%s L %.1f %.1f L %.1f %.1f Z",
		lineStr, pts[n-1].x, baselineY, pts[0].x, baselineY)
	return lineStr, areaStr
}

func buildHourlyCallouts(callouts []HourlyTempCallout, points []HourlyChartPoint, hours []HourlyForecastPoint, minIdx, maxIdx int) []HourlyTempCallout {
	if len(points) == 0 || minIdx < 0 || maxIdx < 0 {
		return callouts
	}

	type candidate struct {
		idx  int
		kind string
	}
	candidates := []candidate{
		{idx: maxIdx, kind: "peak"},
		{idx: minIdx, kind: "trough"},
	}

	const minSpacingX = 42.0
	for _, cand := range candidates {
		if cand.idx < 0 || cand.idx >= len(points) || !points[cand.idx].HasTemp || hours[cand.idx].Temp == nil {
			continue
		}
		x := points[cand.idx].X
		tooClose := false
		for _, placed := range callouts {
			if math.Abs(placed.X-x) < minSpacingX {
				tooClose = true
				break
			}
		}
		if tooClose {
			continue
		}
		y := math.Max(14, points[cand.idx].TempY-9)
		if cand.kind == "trough" && minIdx != maxIdx {
			y = points[cand.idx].TempY + 13
		}
		callouts = append(callouts, HourlyTempCallout{
			X:     x,
			Y:     round1(y),
			Label: fmt.Sprintf("%.0f°", math.Round(*hours[cand.idx].Temp)),
			Kind:  cand.kind,
		})
	}
	return callouts
}

func buildHourlyAxisTicks(start, now, end time.Time, x func(time.Time) float64) ([]HourlyAxisTick, *float64) {
	var ticks []HourlyAxisTick
	addTick := func(x float64, label string, isDayBreak bool) {
		x = max(20, min(hourlyChartViewWidth-20, x))
		for _, existing := range ticks {
			if math.Abs(existing.X-x) < 39 {
				return
			}
		}
		ticks = append(ticks, HourlyAxisTick{
			X:          round1(x),
			Label:      label,
			IsDayBreak: isDayBreak,
		})
	}

	addTick(x(now), "Now", true)
	midnight := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, now.Location())
	var midnightX *float64
	if !midnight.After(end) {
		mx := x(midnight)
		midnightX = &mx
		addTick(mx, midnight.Format("Mon"), true)
	}
	for t := start.Truncate(time.Hour); !t.After(end); t = t.Add(time.Hour) {
		if t.Before(start) || t.Hour()%3 != 0 {
			continue
		}
		label := formatCompactHour(t)
		if t.Hour() == 0 {
			label = t.Format("Mon")
		}
		addTick(x(t), label, t.Hour() == 0)
	}
	return ticks, midnightX
}

func formatHourlySourceMeta(source string, fetchedAt *time.Time, stale bool) string {
	label := "BOM"
	fallback := "BOM Wandiligong"
	switch source {
	case models.SourceOpenMeteoECMWF:
		label = "ECMWF · Open-Meteo"
		fallback = label
	case models.SourceOpenMeteoUKMO:
		label = "UKMO · Open-Meteo"
		fallback = label
	}
	if fetchedAt == nil {
		return fallback
	}
	if stale {
		return fmt.Sprintf("%s · not updated since %s", label, fetchedAt.Format("Mon 3:04 PM"))
	}
	return fmt.Sprintf("%s · %s", label, fetchedAt.Format("3:04 PM"))
}

func hourlyWindowKey(h HourlyForecastPoint) string {
	if h.PrecipWindowEnd != nil {
		return h.PrecipWindowEnd.UTC().Format(time.RFC3339)
	}
	return bomThreeHourWindowEnd(h.Time).UTC().Format(time.RFC3339)
}

func formatHourlyRainRange(minVal, maxVal *float64) (string, bool) {
	hasMin := minVal != nil && *minVal >= 0.05
	hasMax := maxVal != nil && *maxVal >= 0.05
	if !hasMin && !hasMax {
		return "", false
	}
	lo := 0.0
	if minVal != nil {
		lo = *minVal
	}
	if hasMax && (minVal == nil || lo != *maxVal) {
		return fmt.Sprintf("%s–%smm", trimZero(lo), trimZero(*maxVal)), true
	}
	if hasMax {
		return fmt.Sprintf("%smm", trimZero(*maxVal)), true
	}
	return fmt.Sprintf("%smm", trimZero(lo)), true
}

func trimZero(v float64) string {
	if math.Abs(v-math.Round(v)) < 0.05 {
		return fmt.Sprintf("%.0f", math.Round(v))
	}
	return fmt.Sprintf("%.1f", v)
}

func formatCompactHour(t time.Time) string {
	return t.Format("3 PM")
}

func formatRainWindowLabel(start time.Time, windowEnd *time.Time, fallbackEnd time.Time, isFirst bool) string {
	end := fallbackEnd
	if windowEnd != nil {
		end = *windowEnd
	}
	if isFirst {
		return fmt.Sprintf("Now–%s", end.Format("3 PM"))
	}
	startHour := start.Format("3")
	endStr := end.Format("3 PM")
	if start.Format("PM") == end.Format("PM") {
		return fmt.Sprintf("%s–%s", startHour, endStr)
	}
	return fmt.Sprintf("%s–%s", start.Format("3 PM"), endStr)
}

func buildRainBlockReadout(windowLabel string, chance int, amountDisplay string, hasAmount bool) string {
	if hasAmount {
		return fmt.Sprintf("%s · %d%% rain · %s (3h total)", windowLabel, chance, amountDisplay)
	}
	return fmt.Sprintf("%s · %d%% chance of rain", windowLabel, chance)
}

func buildHourReadout(h HourlyForecastPoint, block HourlyRainBlock) string {
	parts := []string{h.Time.Format("Mon 3 PM")}

	if h.Temp != nil {
		tempPart := trimZero(*h.Temp) + "° · Forecast"
		if h.FeelsLike != nil && math.Abs(math.Round(*h.FeelsLike)-math.Round(*h.Temp)) >= 2 {
			tempPart += fmt.Sprintf(" (feels %.0f°)", math.Round(*h.FeelsLike))
		}
		parts = append(parts, tempPart)
	}

	if block.IsWet {
		if block.HasAmount {
			parts = append(parts, fmt.Sprintf("%d%% · %s (%s)", block.Chance, block.AmountDisplay, block.Label))
		} else {
			parts = append(parts, fmt.Sprintf("%d%% rain (%s)", block.Chance, block.Label))
		}
	} else if h.PrecipChance != nil && *h.PrecipChance > 0 {
		parts = append(parts, fmt.Sprintf("%d%% rain", *h.PrecipChance))
	} else if h.PrecipChance == nil {
		parts = append(parts, "Rain unavailable")
	} else {
		parts = append(parts, "Dry")
	}

	if h.WindSpeed != nil && *h.WindSpeed > 0 {
		windPart := fmt.Sprintf("%.0f km/h", math.Round(*h.WindSpeed))
		if h.WindDir != "" {
			windPart = h.WindDir + " " + windPart
		}
		parts = append(parts, windPart)
	}

	return strings.Join(parts, " · ")
}

func buildHourlySummary(hasTemp bool, minTemp, maxTemp float64, peak HourlyRainBlock, rainKnown bool, lowPeak int) string {
	var parts []string
	if hasTemp {
		parts = append(parts, fmt.Sprintf("%.0f°–%.0f°", math.Round(minTemp), math.Round(maxTemp)))
	}
	switch {
	case peak.HasAmount:
		parts = append(parts, fmt.Sprintf("Rain up to %d%% (%s / 3h)", peak.Chance, peak.AmountDisplay))
	case peak.IsWet:
		parts = append(parts, fmt.Sprintf("Rain up to %d%%", peak.Chance))
	case !rainKnown:
		parts = append(parts, "Rain unavailable")
	case lowPeak > 0:
		parts = append(parts, fmt.Sprintf("Rain chance up to %d%%", lowPeak))
	default:
		parts = append(parts, "Dry")
	}
	return strings.Join(parts, " · ")
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}
