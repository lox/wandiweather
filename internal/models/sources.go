package models

// Forecast source identifiers, as stored in forecasts.source,
// forecast_periods.source, ingest_runs.source and correction stats. These
// strings are persisted, so changing one orphans existing rows.
const (
	// SourceWU is Weather Underground (daily 5-day forecasts and PWS
	// observations).
	SourceWU = "wu"
	// SourceBOMDaily is BOM's daily forecast API. Paused since BOM blocked
	// automated requests on Dec 9 2026; old rows remain.
	SourceBOMDaily = "bom_daily_api"
	// SourceBOMHourly is BOM's hourly forecast API (paused, as SourceBOMDaily).
	SourceBOMHourly = "bom_hourly_api"
	// SourceBOMLegacy is the source name of BOM daily rows stored before
	// SourceBOMDaily, and the label accuracy pages use for BOM.
	SourceBOMLegacy = "bom"
	// SourceOpenMeteoECMWF is Open-Meteo's ECMWF IFS hourly model, the live
	// hourly source.
	SourceOpenMeteoECMWF = "open_meteo_ecmwf_ifs"
	// SourceOpenMeteoUKMO contributes to the local hourly temperature blend.
	SourceOpenMeteoUKMO = "open_meteo_ukmo_seamless"
	// SourceOpenMeteoGFS is Open-Meteo's NOAA GFS model, fetched only for
	// hourly UV index: the other models return no UV.
	SourceOpenMeteoGFS = "open_meteo_gfs_seamless"
	// SourceOpenMeteoPrefix starts every Open-Meteo source name.
	SourceOpenMeteoPrefix = "open_meteo_"
)

// WandiligongElevationM is the primary station elevation above sea level.
const WandiligongElevationM = 386

// Forecast location identifiers, as stored in location_id.
const (
	// LocationWandiligong is the "lat,lon" geocode WU and Open-Meteo rows use.
	LocationWandiligong = "-36.794,146.977"
	// LocationBOMWandiligong is BOM's 6-character geohash for Wandiligong.
	LocationBOMWandiligong = "r32wbd"
)
