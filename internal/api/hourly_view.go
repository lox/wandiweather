package api

import (
	"fmt"
	"math"
	"strings"
	"time"
)

const (
	hourlyChartViewWidth  = 440.0
	hourlyChartViewHeight = 162.0
	hourlyChartPadL       = 14.0
	hourlyChartPadR       = 14.0
	hourlyTempTopY        = 22.0
	hourlyTempBottomY     = 72.0
	hourlyRainBottomY     = 136.0
	hourlyRainMaxH        = 36.0
	hourlyAxisLabelY      = 152.0

	// hourlyForecastMaxAge is how old the live hourly fetch may get before the
	// card, /api/hourly, and /health mark it stale. Open-Meteo ECMWF IFS runs
	// every 6 hours with up to an 8-hour gap between published runs, so 14 hours
	// avoids false alarms while catching a missed pair of cycles.
	hourlyForecastMaxAge = 14 * time.Hour
)

// HourlyPartialData holds server-rendered chart geometry and summaries for /partials/hourly.
type HourlyPartialData struct {
	HasData             bool
	Stale               bool
	Title               string
	SourceMeta          string
	SummaryReadout      string
	RainWindowLabel     string
	RainWindowAriaLabel string
	ViewBox             string
	ViewHeight          float64
	RainBaselineY       float64
	AxisLabelY          float64
	TempLinePath        string
	TempAreaPath        string
	Points              []HourlyChartPoint
	RainBlocks          []HourlyRainBlock
	WetBlocks           []HourlyRainBlock
	AxisTicks           []HourlyAxisTick
	Callouts            []HourlyTempCallout
	MidnightX           *float64
}

// HourlyChartPoint represents one hour plotted along the chart X axis.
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
	Anchor     string
}

// HourlyTempCallout is a direct temperature annotation above the curve.
type HourlyTempCallout struct {
	X     float64
	Y     float64
	Label string
	Kind  string // "peak", "trough", "now", "end"
}

func buildHourlyPartialData(data *HourlyForecastData) HourlyPartialData {
	if data == nil || len(data.Hours) == 0 {
		return HourlyPartialData{}
	}

	hours := data.Hours
	n := len(hours)
	plotW := hourlyChartViewWidth - hourlyChartPadL - hourlyChartPadR
	slotW := plotW / float64(n)

	minTemp, maxTemp := math.Inf(1), math.Inf(-1)
	hasAnyTemp := false
	minIdx, maxIdx := -1, -1
	for i, h := range hours {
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
	if hasAnyTemp {
		if span := scaleMax - scaleMin; span < 4 {
			pad := (4 - span) / 2
			scaleMin -= pad
			scaleMax += pad
		}
	}

	tempY := func(temp float64) float64 {
		if !hasAnyTemp || scaleMax == scaleMin {
			return (hourlyTempTopY + hourlyTempBottomY) / 2
		}
		ratio := (temp - scaleMin) / (scaleMax - scaleMin)
		return hourlyTempBottomY - ratio*(hourlyTempBottomY-hourlyTempTopY)
	}

	precipWindowHours := bomPrecipWindowHours
	if data.Source != "" && data.Source != liveBOMHourlyForecastSource {
		precipWindowHours = 1
	}
	for _, h := range hours {
		if h.PrecipWindowHours > 0 {
			precipWindowHours = h.PrecipWindowHours
			break
		}
	}

	// Group contiguous hours sharing one precipitation window (1h for Open-Meteo, 3h for BOM).
	blocks := make([]HourlyRainBlock, 0, (n/precipWindowHours)+2)
	hourBlockIdx := make([]int, n)
	for i := 0; i < n; {
		winKey := hourlyWindowKey(hours[i], precipWindowHours)
		j := i + 1
		for j < n && hourlyWindowKey(hours[j], precipWindowHours) == winKey {
			j++
		}

		chance := 0
		var pMin, pMax *float64
		for k := i; k < j; k++ {
			if hours[k].PrecipChance != nil && *hours[k].PrecipChance > chance {
				chance = *hours[k].PrecipChance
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
		isWet := chance >= 20 || hasAmount

		rawX := hourlyChartPadL + float64(i)*slotW
		rawW := float64(j-i) * slotW
		gap := 1.5
		if rawW <= 6 {
			gap = 0.5
		}
		barX := rawX + gap
		barW := math.Max(2, rawW-2*gap)
		barH := 0.0
		if chance > 0 {
			barH = math.Max(4, (float64(chance)/100.0)*hourlyRainMaxH)
		} else if hasAmount {
			barH = 8
		}
		barY := hourlyRainBottomY - barH

		label := formatRainWindowLabel(hours[i].Time, hours[i].PrecipWindowEnd, hours[j-1].Time.Add(time.Hour), i == 0)
		readout := buildRainBlockReadout(label, chance, amountDisplay, hasAmount, precipWindowHours)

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

	points := make([]HourlyChartPoint, n)
	var validPts []svgPoint
	var midnightX *float64
	for i, h := range hours {
		slotX := hourlyChartPadL + float64(i)*slotW
		cx := slotX + slotW/2
		pt := HourlyChartPoint{
			Index:      i,
			X:          round1(cx),
			SlotX:      round1(slotX),
			SlotWidth:  round1(slotW),
			IsCurrent:  i == 0,
			BlockIndex: hourBlockIdx[i],
		}
		if h.Temp != nil {
			pt.HasTemp = true
			pt.TempY = round1(tempY(*h.Temp))
			validPts = append(validPts, svgPoint{x: cx, y: pt.TempY})
		}
		block := blocks[hourBlockIdx[i]]
		pt.Readout = buildHourReadout(h, i == 0, block)
		points[i] = pt

		if i > 0 && h.Time.Hour() == 0 && midnightX == nil {
			mx := round1(slotX)
			midnightX = &mx
		}
	}

	linePath, areaPath := buildSmoothTempPaths(validPts, hourlyTempBottomY+10)
	callouts := buildHourlyCallouts(points, hours, minIdx, maxIdx)
	axisTicks := buildHourlyAxisTicks(points, hours, midnightX)

	var wetBlocks []HourlyRainBlock
	peakChance := 0
	var peakAmount string
	for _, b := range blocks {
		if b.IsWet {
			wetBlocks = append(wetBlocks, b)
		}
		if b.Chance > peakChance || (b.Chance == peakChance && b.HasAmount && peakAmount == "") {
			peakChance = b.Chance
			peakAmount = b.AmountDisplay
		}
	}

	summary := buildHourlySummary(hasAnyTemp, minTemp, maxTemp, len(wetBlocks) > 0, peakChance, peakAmount, precipWindowHours)
	sourceMeta := formatHourlySourceMeta(data.Source, data.FetchedAt, data.Stale)
	rainWindowLabel := fmt.Sprintf("%dh rain", precipWindowHours)
	rainWindowAriaLabel := fmt.Sprintf("%d-hour rain windows", precipWindowHours)
	if precipWindowHours == 1 {
		rainWindowAriaLabel = "Hourly rain windows"
	}

	return HourlyPartialData{
		HasData:             true,
		Stale:               data.Stale,
		Title:               fmt.Sprintf("Next %d Hours", n),
		SourceMeta:          sourceMeta,
		SummaryReadout:      summary,
		RainWindowLabel:     rainWindowLabel,
		RainWindowAriaLabel: rainWindowAriaLabel,
		ViewBox:             fmt.Sprintf("0 0 %.0f %.0f", hourlyChartViewWidth, hourlyChartViewHeight),
		ViewHeight:          hourlyChartViewHeight,
		RainBaselineY:       hourlyRainBottomY,
		AxisLabelY:          hourlyAxisLabelY,
		TempLinePath:        linePath,
		TempAreaPath:        areaPath,
		Points:              points,
		RainBlocks:          blocks,
		WetBlocks:           wetBlocks,
		AxisTicks:           axisTicks,
		Callouts:            callouts,
		MidnightX:           midnightX,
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

func buildHourlyCallouts(points []HourlyChartPoint, hours []HourlyForecastPoint, minIdx, maxIdx int) []HourlyTempCallout {
	if len(points) == 0 || minIdx < 0 || maxIdx < 0 {
		return nil
	}

	type candidate struct {
		idx  int
		kind string
	}
	candidates := []candidate{
		{idx: maxIdx, kind: "peak"},
		{idx: minIdx, kind: "trough"},
		{idx: 0, kind: "now"},
		{idx: len(points) - 1, kind: "end"},
	}

	var callouts []HourlyTempCallout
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

func buildHourlyAxisTicks(points []HourlyChartPoint, hours []HourlyForecastPoint, midnightX *float64) []HourlyAxisTick {
	if len(points) == 0 {
		return nil
	}

	var ticks []HourlyAxisTick
	addTick := func(x float64, label string, isDayBreak bool, anchor string) {
		for _, existing := range ticks {
			if math.Abs(existing.X-x) < 34 {
				return
			}
		}
		ticks = append(ticks, HourlyAxisTick{
			X:          round1(x),
			Label:      label,
			IsDayBreak: isDayBreak,
			Anchor:     anchor,
		})
	}

	// Reserve midnight weekday label first so day rollover always wins collisions.
	midnightIdx := -1
	if midnightX != nil {
		for i, h := range hours {
			if i > 0 && h.Time.Hour() == 0 {
				midnightIdx = i
				addTick(points[i].X, h.Time.Format("Mon"), true, "middle")
				break
			}
		}
	}

	// Always include Now at index 0.
	addTick(points[0].X, "Now", false, "start")

	step := 3
	if len(points) <= 12 {
		step = 2
	}
	for i := step; i < len(points); i += step {
		if i == midnightIdx {
			continue
		}
		anchor := "middle"
		if i == len(points)-1 {
			anchor = "end"
		}
		addTick(points[i].X, formatCompactHour(hours[i].Time), false, anchor)
	}

	return ticks
}

func formatHourlySourceMeta(source string, fetchedAt *time.Time, stale bool) string {
	label := "BOM"
	fallback := "BOM Wandiligong"
	switch source {
	case "open_meteo_ecmwf_ifs":
		label = "ECMWF · Open-Meteo"
		fallback = label
	case "open_meteo_ukmo_seamless":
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

func hourlyWindowKey(h HourlyForecastPoint, windowHours int) string {
	if h.PrecipWindowEnd != nil {
		return h.PrecipWindowEnd.UTC().Format(time.RFC3339)
	}
	if windowHours == 1 {
		return h.Time.Add(time.Hour).UTC().Format(time.RFC3339)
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

func buildRainBlockReadout(windowLabel string, chance int, amountDisplay string, hasAmount bool, windowHours int) string {
	if hasAmount {
		if windowHours == 1 {
			return fmt.Sprintf("%s · %d%% rain · %s", windowLabel, chance, amountDisplay)
		}
		return fmt.Sprintf("%s · %d%% rain · %s (%dh total)", windowLabel, chance, amountDisplay, windowHours)
	}
	return fmt.Sprintf("%s · %d%% chance of rain", windowLabel, chance)
}

func buildHourReadout(h HourlyForecastPoint, isNow bool, block HourlyRainBlock) string {
	var parts []string
	if isNow {
		parts = append(parts, fmt.Sprintf("Now (%s)", h.Time.Format("3 PM")))
	} else {
		parts = append(parts, h.Time.Format("Mon 3 PM"))
	}

	if h.Temp != nil {
		tempPart := fmt.Sprintf("%.0f°", math.Round(*h.Temp))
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

func buildHourlySummary(hasTemp bool, minTemp, maxTemp float64, hasRain bool, peakChance int, peakAmount string, windowHours int) string {
	var parts []string
	if hasTemp {
		parts = append(parts, fmt.Sprintf("%.0f°–%.0f°", math.Round(minTemp), math.Round(maxTemp)))
	}
	if hasRain {
		if peakAmount != "" {
			parts = append(parts, fmt.Sprintf("Rain up to %d%% (%s / %dh)", peakChance, peakAmount, windowHours))
		} else {
			parts = append(parts, fmt.Sprintf("Rain up to %d%%", peakChance))
		}
	} else {
		parts = append(parts, "Dry next 24h")
	}
	return strings.Join(parts, " · ")
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}
