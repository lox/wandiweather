package emergency

import (
	"sort"
	"strings"
	"time"
)

// DefaultFireDistrict is the CFA fire weather district covering Wandiligong and Alpine Shire.
const DefaultFireDistrict = "North East"

// FireDangerRating represents Australian Fire Danger Rating System levels.
type FireDangerRating string

const (
	RatingNone         FireDangerRating = "NO RATING"
	RatingModerate     FireDangerRating = "MODERATE"
	RatingHigh         FireDangerRating = "HIGH"
	RatingExtreme      FireDangerRating = "EXTREME"
	RatingCatastrophic FireDangerRating = "CATASTROPHIC"
)

// Severity returns a numeric severity for sorting (higher = more dangerous).
func (r FireDangerRating) Severity() int {
	switch r {
	case RatingCatastrophic:
		return 4
	case RatingExtreme:
		return 3
	case RatingHigh:
		return 2
	case RatingModerate:
		return 1
	default:
		return 0
	}
}

// CSSClass returns the CSS class for styling.
func (r FireDangerRating) CSSClass() string {
	switch r {
	case RatingCatastrophic:
		return "fdr-catastrophic"
	case RatingExtreme:
		return "fdr-extreme"
	case RatingHigh:
		return "fdr-high"
	case RatingModerate:
		return "fdr-moderate"
	default:
		return "fdr-none"
	}
}

// FireDangerForecast represents fire danger and Total Fire Ban status for one day.
type FireDangerForecast struct {
	Date         time.Time
	Rating       FireDangerRating
	TotalFireBan bool
	District     string
}

func parseFireDangerRating(raw string) FireDangerRating {
	switch upper := strings.ToUpper(strings.TrimSpace(raw)); upper {
	case "", "NO RATING", "NO FORECAST":
		return RatingNone
	case string(RatingModerate):
		return RatingModerate
	case string(RatingHigh):
		return RatingHigh
	case string(RatingExtreme):
		return RatingExtreme
	case string(RatingCatastrophic):
		return RatingCatastrophic
	default:
		return FireDangerRating(upper)
	}
}

func parseTotalFireBan(raw string) bool {
	upper := strings.ToUpper(strings.TrimSpace(raw))
	return upper == "YES" || strings.HasPrefix(upper, "YES ") || strings.HasPrefix(upper, "YES-")
}

func parseConditionDate(raw string, loc *time.Location) (time.Time, bool) {
	if raw == "" {
		return time.Time{}, false
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, raw); err == nil {
			local := t.In(loc)
			return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc), true
		}
	}
	if t, err := time.ParseInLocation("2006-01-02", raw, loc); err == nil {
		return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, loc), true
	}
	return time.Time{}, false
}

// extractFireDanger extracts district fire danger forecasts from VicEmergency's
// top-level properties.conditions block.
func extractFireDanger(props GeoJSONProperties, district string, loc *time.Location) []FireDangerForecast {
	if props.Conditions == nil || district == "" {
		return nil
	}
	if loc == nil {
		loc = melbourneLocation()
	}

	var forecasts []FireDangerForecast
	for _, day := range props.Conditions.Forecasts {
		date, ok := parseConditionDate(day.Date, loc)
		if !ok {
			continue
		}
		rawFDR, hasFDR := day.FDR[district]
		rawTFB, hasTFB := day.TFB[district]
		if !hasFDR && !hasTFB {
			continue
		}
		forecasts = append(forecasts, FireDangerForecast{
			Date:         date,
			Rating:       parseFireDangerRating(rawFDR),
			TotalFireBan: parseTotalFireBan(rawTFB),
			District:     district,
		})
	}

	// Fall back to current conditions if the forecasts array is absent/empty.
	if len(forecasts) == 0 {
		rawFDR, hasFDR := props.Conditions.FDR[district]
		rawTFB, hasTFB := props.Conditions.TFB[district]
		if hasFDR || hasTFB {
			date, ok := parseConditionDate(props.LastUpdated, loc)
			if !ok {
				now := time.Now().In(loc)
				date = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
			}
			forecasts = append(forecasts, FireDangerForecast{
				Date:         date,
				Rating:       parseFireDangerRating(rawFDR),
				TotalFireBan: parseTotalFireBan(rawTFB),
				District:     district,
			})
		}
	}

	sort.Slice(forecasts, func(i, j int) bool {
		return forecasts[i].Date.Before(forecasts[j].Date)
	})

	return forecasts
}

func melbourneLocation() *time.Location {
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		return time.FixedZone("AEST", 10*3600)
	}
	return loc
}
