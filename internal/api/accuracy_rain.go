package api

import (
	"math"

	"github.com/lox/wandiweather/internal/store"
)

type rainBand struct {
	Label      string
	Count, Wet int
}

type rainReport struct {
	Checked, Skipped, Revised int
	Hits, Wet, FalseAlarms    int
	MAE                       float64
	Bands                     []rainBand
}

func summarizeRain(checks []store.RainCheck) *rainReport {
	r := &rainReport{Bands: []rainBand{{Label: "0–29%"}, {Label: "30–59%"}, {Label: "60–100%"}}}
	for _, c := range checks {
		if c.Observed == nil {
			r.Skipped++
			continue
		}
		r.Checked++
		if c.Revised {
			r.Revised++
		}
		r.MAE += math.Abs(c.Amount - *c.Observed)
		band := &r.Bands[min(c.Chance/30, 2)]
		band.Count++
		if *c.Observed > 0.2 {
			band.Wet++
			r.Wet++
			if c.Chance >= 30 {
				r.Hits++
			}
		} else if c.Chance >= 30 {
			r.FalseAlarms++
		}
	}
	if r.Checked > 0 {
		r.MAE /= float64(r.Checked)
	}
	return r
}
