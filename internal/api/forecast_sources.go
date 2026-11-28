package api

const (
	liveBOMForecastSource       = "bom_daily_api"
	liveBOMHourlyForecastSource = "bom_hourly_api"
	wandiligongBOMLocationID    = "r32wbd"
	wandiligongBOMLocationName  = "Wandiligong"
)

func accuracySourceLabel(source string) string {
	if source == liveBOMForecastSource {
		return "bom"
	}
	return source
}
