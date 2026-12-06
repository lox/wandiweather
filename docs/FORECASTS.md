# Forecast System

> **Last updated**: December 5, 2026

## Sources

| Source | Provider | Notes |
|--------|----------|-------|
| `wu` | Weather Underground | 5-day daily forecast (`Fetch5Day()`) |
| `bom_daily_api` | Bureau of Meteorology API | 7-day daily forecast for Wandiligong (`r32wbd`); shown as `BOM` |
| `bom_hourly_api` | Bureau of Meteorology API | Hourly forecast for Wandiligong (`r32wbd`); feeds the hourly card and `/api/hourly` |
| `open_meteo_ecmwf_ifs`, `open_meteo_ukmo_seamless` | Open-Meteo | Shadow hourly forecasts, stored for comparison only. Includes hourly `cloud_cover` (%), collected to evaluate an hourly sky condition against IWANDI25 solar radiation |

The legacy BOM FTP/XML feed for Wangaratta (`bom`) was retired; its historical rows remain in SQLite.

## Front Page Forecast

The main page (`/`) displays a **hybrid forecast** using the best source for each variable:

| Variable | Source | Reason |
|----------|--------|--------|
| Max temp | BOM | More accurate for highs (WU runs cold) |
| Min temp | WU | More accurate for overnight lows |
| Rain chance and amount | BOM, falling back to WU | BOM gives amount ranges; dry days omit `0 mm` |

The same precedence applies to Today and Days 1-4. The preferred source is bias-corrected when it has correction stats and raw otherwise; it still wins over the other source's corrected value, so a source without stats yet (such as `bom_daily_api` after the r32wbd switch) does not hand the high to WU.

Corrections applied:
1. **Bias correction**: Historical verification stats adjust raw forecasts
2. **Nowcasting** (day-0 only): Morning observations from primary station (IWANDI25) adjust max temp prediction

**Hidden explanation**: Click "Today's Forecast" header to see calculation details.

Code: [`internal/api/current_data.go`](../internal/api/current_data.go) and [`internal/api/forecast_data.go`](../internal/api/forecast_data.go).

## Accuracy

Live accuracy is on `/accuracy`, which compares WU and BOM (`bom_daily_api`) at D+1 against the primary station.

## Database Tables

- `forecasts` - Raw daily forecast data with `source` column (`wu`, `bom_daily_api`, legacy `bom`)
- `forecast_periods` - Provider-neutral hourly and day/night forecast periods (BOM hourly, Open-Meteo)
- `forecast_verification` - Compares forecasts to actual observations
- `forecast_correction_stats` - Bias correction coefficients by source/day
- `ingest_runs` - Audit trail for all forecast fetches (HTTP status, parse errors)
- `raw_payloads` - Compressed raw JSON/XML for re-parsing (90-day retention)

## Key Files

- [`internal/ingest/forecast.go`](../internal/ingest/forecast.go) - WU forecast fetching (`Fetch5Day`)
- [`internal/ingest/bom.go`](../internal/ingest/bom.go) - BOM daily and hourly forecast fetching via API
- [`internal/ingest/openmeteo.go`](../internal/ingest/openmeteo.go) - Open-Meteo shadow forecasts
- [`internal/ingest/daily.go`](../internal/ingest/daily.go) - Daily verification job
- [`internal/forecast/nowcast.go`](../internal/forecast/nowcast.go) - Nowcasting logic
- [`internal/forecast/correction.go`](../internal/forecast/correction.go) - Bias correction

## Data Collection for ML

All forecast fetches are logged to `ingest_runs` with:
- HTTP status, response size, record counts
- Parse errors (tracked separately from fatal errors)
- Linked to compressed raw payload in `raw_payloads`

This enables future ML model training by preserving raw API responses for re-parsing.
