# Forecast System

> **Last updated**: December 6, 2026

## Sources

| Source | Provider | Notes |
|--------|----------|-------|
| `wu` | Weather Underground | 5-day daily forecast (`Fetch5Day()`) |
| `bom_daily_api` | Bureau of Meteorology API | 7-day daily forecast for Wandiligong (`r32wbd`); shown as `BOM` |
| `bom_hourly_api` | Bureau of Meteorology API | Hourly forecast for Wandiligong (`r32wbd`); feeds the hourly card, `/api/hourly`, the current sky and tonight's text. Stores each hour's `icon_descriptor` |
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
2. **Nowcasting** (day-0 only, currently switched off by `nowcastEnabled` in `nowcast.go`): Morning observations from primary station (IWANDI25) adjust max temp prediction. Today's observed max always acts as a floor on the high.

**Hidden explanation**: Click "Bias calc" on the Today card to see calculation details.

## Now vs forecast periods

Two pieces of text are kept separate, as BOM, Apple and WU/TWC do. Daily forecast narratives are never parsed for the current condition.

### Now (condition key, icon, label, banner and palette)

Used by the web hero, `/api/widget` `condition`, `/api/current`, `/weather-image`, the OG image and the scheduler's banner pre-generation, all through one resolver (`nowInput` in `internal/api/handlers_images.go`, `forecast.CurrentCondition`). First match wins:

| Step | Source | Result |
|------|--------|--------|
| Rain | IWANDI25 rain rate (fresh observation) | `heavy_rain` at 7.6 mm/h or more, else `light_rain` above 0 |
| Heat | Current temperature 35° or more | `hot` |
| Frost | Current temperature 2° or less | `frost` |
| Sky | Current hour of `bom_hourly_api` `icon_descriptor` | `fog`, `mostly_cloudy` (cloudy, and rain/storm icons, which only imply cloud), `partly_cloudy`, or clear |
| Clear sky | Current temperature 25° or more | `clear_warm`, else `clear_cool` |

- Current temperature is IWANDI25's fresh reading, falling back to the BOM hourly temperature for this hour; never the day's max or min.
- The BOM hourly fetch is used when it is under 6 hours old. Without it the sky counts as clear. Open-Meteo `cloud_cover` is not used yet; it can become the fallback (or primary) sky after its evaluation.
- Time of day is astronomical (solar elevation). While the sun is down a clear sky is labelled "Clear", without the warm/cool wording.
- Keys stay within `{condition}_{dawn|day|dusk|night}_{smoke}` for the existing conditions, so no new banners or palettes are needed. `storm` is only reachable through the `?weather=` override.

### Forecast period (Today card, `today.narrative`)

| Period | When (local) | Text |
|--------|--------------|------|
| `today` | midnight to noon | BOM day-0 text (WU when it names storms), "High X°C, low Y°C." |
| `rest_of_today` | noon to the evening switch | Same text, "High X°C." |
| `tonight` | earlier of 6 PM and sunset, to midnight | Sky and rain from the BOM hourly icons and chances until 6 AM, "Low Z°C." |

- Tonight's low and tomorrow's high are tomorrow's values from the 5-day outlook, so the card and the outlook agree. Tonight's rain chance is the highest BOM hourly chance until 6 AM; the text says "Chance of showers" from 30% and "Showers likely" from 60% ("storms" with a storm icon), with "later tonight" or "after midnight" when they start more than 2 hours away.
- From 3 PM WU's day-0 narrative is its night text, so it is ignored for today's text (Today card and the 5-day Today row).
- Without hourly data or tomorrow's low, tonight falls back to the rest-of-today text.
- `/api/widget` `today` adds `period`, `period_label`, `tonight_low`, `tomorrow_high` and `period_precip_chance`; `forecast_min`/`forecast_max` stay today's. Shipped iOS builds show `today.narrative` verbatim (hourly card header, Live Activity rain subtitle fallback), so they switch to tonight's text without an update.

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
