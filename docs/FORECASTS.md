# Forecast System

The hourly curve and daily outlook answer different questions. **Hourly** predicts the temperature at each hour and rain in three-hour windows. **Daily** estimates the high and low independently, so the hourly peak can differ from the Today high.

## Hourly temperatures

The web and iPhone cards show six hours of primary station readings before Now. A reading no more than ten minutes old anchors the forecast line. Older readings stop at their timestamps, with a gap before the forecast. The range covers only future hourly temperatures. Rain includes the window already in progress.

The iPhone requests `/api/widget?hours=25&history=1`: the enclosing hour for rain and the next 24 temperatures. `history=1` adds `history` (each reading's `time` and `temp`, omitted when empty) and `history_gap_seconds` for both line breaks and freshness. Without history the chart shows forecasts only.

The website, app and widgets use the same [local blend](../internal/forecast/hourly.go) through 24 hours ahead. Each model learns its typical error at each Melbourne hour from the last 30 days at `IWANDI25`. For the first four hours, the difference between the latest reading and each corrected curve fades linearly to zero. We average the two estimates and limit the change to ±4°C from ECMWF. Feels-like shifts by the same amount. Rain, wind and humidity stay on ECMWF.

Each hour falls back to raw ECMWF if either run is older than 14 hours, a model value is missing or there are fewer than three paired samples for the hour. Leads under four hours also need a reading no older than ten minutes. `/api/hourly` keeps its base `source`; both it and `/api/widget` mark blended points with `temp_source: "local_blend"`. Set `DISABLE_LOCAL_HOURLY=1` and restart to restore raw ECMWF without stopping the [daily replay](#accuracy).

## Sources

| Source | Provider | Notes |
|--------|----------|-------|
| `wu` | Weather Underground | 5-day daily forecast (`Fetch5Day()`) |
| `bom_daily_api` | Bureau of Meteorology API | 7-day daily forecast for Wandiligong (`r32wbd`); shown as `BOM` |
| `bom_hourly_api` | Bureau of Meteorology API | Hourly forecast for Wandiligong (`r32wbd`); feeds the current sky and tonight's text. Stores each hour's `icon_descriptor`. Paused since BOM's API started returning 403 (Dec 9), so both fall back to Open-Meteo (see below) |
| `open_meteo_ecmwf_ifs`, `open_meteo_ukmo_seamless` | Open-Meteo | ECMWF IFS supplies the hourly baseline and fallback cloud cover for now and tonight. UKMO contributes to the temperature blend. |
| `open_meteo_gfs_seamless` | Open-Meteo (NOAA GFS) | Hourly `uv_index` only, with 24 past hours so today is whole; the only UV forecast while BOM is paused. `forecast.DailyUVFromHours` turns it into each day's UV max, category and sun-protection times (where the curve crosses UV 3). A fresh BOM daily row's own UV still wins (`dayUV` in `internal/api/forecast_sources.go`) |

The legacy BOM FTP/XML feed for Wangaratta (`bom`) was retired; its historical rows remain in SQLite.

## Front Page Forecast

BOM polling is paused. Once BOM daily forecasts are more than 24 hours old, Weather Underground (WU) supplies the daily temperatures and rain, and Open-Meteo GFS supplies UV. When fresh BOM forecasts are available, the daily outlook uses these preferences:

| Variable | Source | Reason |
|----------|--------|--------|
| Max temp | BOM | More accurate for highs (WU runs cold) |
| Min temp | WU | More accurate for overnight lows |
| Rain chance and amount | BOM, falling back to WU | BOM gives amount ranges; dry days omit `0 mm` |

The same precedence applies to Today and Days 1-4. The preferred source is bias-corrected when it has correction stats and raw otherwise; it still wins over the other source's corrected value, so a source without stats yet (such as `bom_daily_api` after the r32wbd switch) does not hand the high to WU.

Corrections applied:
1. **Bias correction**: Historical verification stats adjust raw forecasts.
2. **Observed temperatures** (day 0 only, IWANDI25):
   - Today's high has the **daytime max** as a floor: the highest reading from 9 AM, when BOM's maximum period starts. A warm reading after midnight ahead of a change (24° at 12:52 AM on 2026-12-07, BOM 22) isn't the day's high. After 3 PM with the temperature falling the high is the daytime max. The Today card, widget and 5-day Today row use the same station trend for that rule.
   - Today's low is the **observed low** (lowest since midnight) once the morning low has passed: an hour after sunrise, or 9 AM at the latest (the end of BOM's minimum period). This needs a reading in the hour before sunrise, so a station that stopped overnight doesn't turn a midnight reading into the low, and the observed low never goes above today's high (a still-warm morning ahead of a front keeps the forecast low until the 9 AM daytime max catches up). Otherwise the observed min is a ceiling on the forecast low. On 2026-12-07 at 7 AM the card showed Low 5° beside an observed 16°.
   - The "So far" pill and `/api/widget` `observed_max`/`observed_min` stay calendar-day values.
3. **Nowcasting** is **not applied**: `nowcastEnabled = false` in `nowcast.go` until it is validated against `nowcast_log`. When enabled it would adjust day 0's max from the 10–11 AM average at IWANDI25.

`/accuracy` prefers the first day-1 forecast shown for each date and otherwise uses the earliest saved forecast. `displayed_forecasts.corrected_temp_min` logs the forecast low before observations replace or cap it, so an observed low is never graded as a forecast. Graded highs and lows (`daily_summaries`) are still calendar-day values.

**Hidden explanation**: Click "Bias calc" on the Today card to see calculation details.

## Now vs forecast periods

Two pieces of text are kept separate, as BOM, Apple and WU/TWC do. Daily forecast narratives are never parsed for the current condition.

### Now (condition key, icon, label, banner and palette)

For observed rain, [the scheduler](../internal/ingest/rain.go) pairs IWANDI25 with a WH40 total and rate from one report, never the kitchen WU piezo backup. It accepts reports from two minutes before to one minute after the primary reading on the same Melbourne day. It rejects falling totals and rounds to 0.1 mm so switching to WU IWANDI23 cannot turn inch conversion noise into a tip. Hourly kitchen backfills omit rain.

The web hero, `/api/widget`, `/api/current`, images and scheduler use [`forecast.Now`](../internal/forecast/now.go). [`Server.currentNow`](../internal/api/handlers_images.go) gathers the inputs. Scheduler prewarming reads stored air quality so it never needs a live Ecowitt call. First match wins:

| Step | Source | Result |
|------|--------|--------|
| Rain | Fresh IWANDI25 observation with a positive instantaneous rate or a dated tip in the last 15 minutes | `heavy_rain` at 7.6 mm/h or more, else `light_rain` above 0 |
| Heat | Current temperature 35° or more | `hot` |
| Fog or overcast | Current hour of `bom_hourly_api` `icon_descriptor` | `fog`, or `mostly_cloudy` (cloudy, and rain/storm icons, which only imply cloud) |
| Frost | Current temperature 2° or less (cloud prevents frost, so it ranks below fog and overcast) | `frost` |
| Partly cloudy | Current BOM hour | `partly_cloudy`, otherwise clear |
| Clear sky | Current temperature 25° or more | `clear_warm`, else `clear_cool` |

- Current temperature is the mean of IWANDI25's readings over the last 30 minutes (so keys don't flap at 35°, 25° and 2°), falling back to its latest reading, then the BOM hourly temperature for this hour; never the day's max or min.
- The latest BOM hourly fetch is used when it is under 24 hours old (each fetch covers about 3 days). Without one (as during the BOM outage since Dec 9), the current hour's `open_meteo_ecmwf_ifs` `cloud_cover` sets the sky: 70% or more is `mostly_cloudy`, 30–70% `partly_cloudy`. Cloud cover can't show fog. With neither, or with an unknown BOM icon (logged), the sky counts as clear.
- Time of day is astronomical (solar elevation). While the sun is down a clear sky is labelled "Clear", without the warm/cool wording.
- Keys stay within `{condition}_{dawn|day|dusk|night}_{smoke}` for the existing conditions, so no new banners or palettes are needed. `storm` is only reachable through the `?weather=` override.

### Rain now and Rain Watch answer different questions

[`forecast.Gauge`](../internal/forecast/rain.go) keeps a brief pause between tips from looking like the end of a shower. With one 0.2 mm tip eight minutes ago and a zero instantaneous rate, the display shows 0.4 mm/h. It uses the higher of the instantaneous rate and the 30-minute rate, excluding accumulation across gaps from the latter. Once the tip is more than 15 minutes old, zero instantaneous rain no longer counts as rain now.

An enabled Rain Watch can start even when the gauge is dry if the next wet or heavy-rain forecast gives at least a 75% chance and a minimum of 5 mm. The separate gauge trigger compares the device threshold with the 30-minute rate. Incomplete history also allows instantaneous evidence.

An existing watch can stay open below the start threshold while recent rain remains. The [evaluator](../internal/apns/evaluator.go) applies the clear delay before ending an automatic watch. Manual pins survive a cleared trigger.

Pushes, previews and pins use [the same server-built content](../internal/apns/payload.go). The app requests `/api/push/status?content=1&device_id=…` before replacing a pin. If the request fails, the existing card stays put. A push-started card carries its reservation timestamp so a late callback cannot dismiss its replacement.

### UV now and forecast peak

The web and iPhone show the primary station’s measured UV separately from today’s forecast peak. In `/api/widget`, `current.uv` includes a measured zero. `current.uv_valid_until` marks the end of the reading’s one-hour lifetime. A stale reading keeps its expiry but loses its value. A missing reading has neither field. The circular UV widget shows only the measurement, or a dash and the reason it’s unavailable.

`today.forecast_uv_max` is the predicted peak. `today.uv_peak_time` is the first hour that reaches the highest positive GFS value in Melbourne time. A daily-only BOM forecast has no peak time. The sun-protection window is separate.

### Five-day outlook

The website and iOS app show the high and low independently. A missing temperature displays as “—”. The rain line keeps small chances and 0% distinct from missing data. It shows the amount alone when only the amount is known, and “Rain unavailable” when neither value is available. Expand a day for the narrative and UV forecast.

Each `/api/widget` daily entry can include `condition` from `Day.Condition()` and `sf_symbol` for a recognised condition. Older responses without these fields still show the day, temperatures and rain.

### Forecast period (Today card, `today.narrative`)

| Period | When (local) | Text |
|--------|--------------|------|
| `today` | midnight to noon | BOM day-0 text (WU when it names storms), "High X°C, low Y°C." (the low is observed once the morning low has passed) |
| `rest_of_today` | noon to the evening switch | Same text, "High X°C." |
| `tonight` | earlier of 6 PM and sunset, to midnight | "Tonight: " then sky and rain from the BOM hourly icons and chances until 6 AM, "Low Z°C." (shipped iOS builds show it untitled) |

- Tonight's low and tomorrow's high are tomorrow's values from the 5-day outlook, so the card and the outlook agree. Tonight's sky and rain chance come from the same hourly source as the current sky (BOM, else Open-Meteo cloud cover and rain chance); the rain chance is the highest hourly chance until 6 AM; the text says "Chance of showers" from 30% and "Showers likely" from 60% ("storms" with a storm icon), with "later tonight" or "after midnight" when they start more than 2 hours away.
- From mid-afternoon WU drops day 0's day part and returns its night text as the narrative. A WU row stored with a `night` period but no `day` period is treated as night text and ignored for today's text (Today card and the 5-day Today row).
- Tonight's text drops whichever of the hourly summary or tomorrow's low is missing, and falls back to the rest-of-today text only when both are.
- `/api/widget` `today` adds `period`, `period_label`, `tonight_low`, `tomorrow_high` and `period_precip_chance`; `forecast_min`/`forecast_max` stay today's. Shipped iOS builds show `today.narrative` verbatim (hourly card header, Live Activity rain subtitle fallback), so they switch to tonight's text without an update.

[`BuildOutlook`](../internal/forecast/outlook.go) chooses daily sources, temperatures and text. [`todayPeriod` and `tonightSummary`](../internal/api/forecast_data.go) select the period and describe tonight. [`current_data.go`](../internal/api/current_data.go) combines them for the Today card.

## Accuracy

**Daily high shadow (P2).** Migration 39 adds `high_shadow`, separate from the displayed forecasts and bias training. The earliest successful `GET /api/current` by issue time in each Melbourne window (07:00–07:14 and 14:00–14:14) supplies the source, raw high and served high. At the afternoon issue, `today-v1/hold-v1` keeps the morning display unless a higher clean primary reading since 9 am raises it (rounded to whole degrees). Only readings observed by issue time and received before the issue second qualify. Without a reading, keep the morning high. No morning, no pair. No serving path reads the result.

The 6 am job scores ungraded pairs from the past seven days against the clean 9 am–8:59 pm maximum, requiring gaps ≤30 minutes and endpoints within 15 minutes. Compare `live_error` and `held_error` only where `observed` is present. Count missing dates against coverage. Bump `highVersion` if either rule changes.

Use the first 60 consecutive Melbourne dates starting the first full day after deployment, without interim adoption. Require one version, ≥30 paired IWANDI25 dates, ≥10 revisions, ≥5 highs below 30°C and at least one upward revision. Require ≥0.5°C lower MAE, a paired day-bootstrap 95% interval favouring the hold, no additional ≥4°C misses and at most 0.2°C worse MAE on increases. Otherwise defer. Promotion requires separate approval.

We score the first fresh ECMWF forecast served for the **next full three-hour rain window**. Later revisions and windows already in progress never get another vote. The chance is the highest hourly chance, not the probability of any rain across three hours. We compare the summed amount with primary gauge readings at or up to ten minutes before each boundary. Gaps over ten minutes and unexpected counter drops disqualify a window. At Melbourne midnight we count the new day's total from zero.

WU's **next-day rain** covers 7 am to 7 pm and 7 pm to 7 am Melbourne time. Both halves need reliable gauge coverage. We score accumulation above 0.2 mm, so drops detected without measurable accumulation don't count as a wet day. BOM keeps calendar-day verification. The 6 am job leaves WU rain pending. At 7:10 am and on scheduler startup we recheck ungraded dates, including historical scores invalidated by migration 37. This preserves the original forecast and temperature scores. No manual `--backfill-daily` is needed.

`/accuracy` compares the local blend and raw ECMWF against the same primary station reading, excluding raw fallbacks. It defaults to served forecasts once both lead ranges (1–3 and 4–24 hours) have seven distinct target days in the last 30 days. Until then it shows a labelled 14-day historical replay when available. `?source=served` and `?source=replay` select either sample directly. Daily and rain history still compare WU and BOM (`bom_daily_api`) at D+1.

Peak comparisons require a single issue with every forecast hour from 9 am (7 am issue) or 3 pm (2 pm issue) through 8 pm. The station trace runs through 8:59 pm. Days with gaps over 30 minutes or more than 15 minutes missing at either end are excluded. Served peak averages need 14 complete days per issue time.

At 2 pm we measure additional warming to the 3–8:59 pm peak relative to the latest clean station temperature available at issue (at most ten minutes old). A cooler peak counts as zero warming. To check the ±4°C limit, we take the maximum of each complete curve separately, since limiting one hour can move the peak. We compare absolute errors to the station high. Raw fallbacks and older served rows have no uncapped value and never count as unchanged.

For hourly verification, [`recordHourly`](../internal/api/local_hourly.go) samples eligible future temperatures up to 24 hours ahead from successful GET responses on the site, `/api/hourly` and `/api/widget`. `DISABLE_LOCAL_HOURLY=1` disables sampling as well as blending. [`RecordHourly`](../internal/store/displayed_hourly.go) keeps the first value per station, issue hour and target alongside raw ECMWF and whether the blend applied. This measures what people saw separately from the model replay below.

The 6 am job replays yesterday's hourly temperatures in Melbourne time. Search for `daily: hourly shadow` in the logs. Each line reports matched issue/target pairs and mean absolute error in °C for raw ECMWF and UKMO, each locally corrected model, their equal blend and the blend capped at ±4°C from ECMWF. The 1–3 and 4–24 hour groups overlap in target hours. Zero pairs means no comparison was possible.

At each issue hour, [the replay](../internal/forecast/hourly_shadow.go) uses the latest fetch from each model (maximum age 14 hours). It learns each model's average error at each local hour over the preceding 30 days, requiring three samples available by issue time. Only the 1–3 hour forecasts need a current primary station reading (maximum age 10 minutes). The remaining difference from the station fades to zero at four hours. Verification uses the nearest clean instant reading within five minutes of the target.

## Database Tables

- `displayed_hourly_temperatures` - First recorded temperature per station, issue hour and target, alongside raw ECMWF. The daily job fills in the observed temperature unless the forecast was issued within five minutes of the target or no clean reading was available.
- `displayed_rain` - First response per station, upcoming three-hour window and ECMWF fetch, including the displayed chance and amount.
- `forecasts` - Raw daily forecast data with `source` column (`wu`, `bom_daily_api`, legacy `bom`)
- `forecast_periods` - Open-Meteo and BOM hourly forecasts, WU day/night periods and daily precipitation periods
- `forecast_verification` - Compares forecasts to actual observations
- `forecast_correction_stats` - Bias correction coefficients by source/day
- `ingest_runs` - Audit trail for all forecast fetches (HTTP status, parse errors)
- `raw_payloads` - Compressed raw JSON/XML for re-parsing (90-day retention)

## Key Files

- [`internal/ingest/forecast.go`](../internal/ingest/forecast.go) - WU forecast fetching (`Fetch5Day`)
- [`internal/ingest/bom.go`](../internal/ingest/bom.go) - BOM daily and hourly forecast fetching via API
- [`internal/ingest/openmeteo.go`](../internal/ingest/openmeteo.go) - Open-Meteo hourly forecasts and UV
- [`internal/ingest/daily.go`](../internal/ingest/daily.go) - Daily verification job
- [`internal/forecast/outlook.go`](../internal/forecast/outlook.go) - Daily outlook: per-field source precedence, built once per request
- [`internal/forecast/todaytemps.go`](../internal/forecast/todaytemps.go) - Today's high and low
- [`internal/forecast/nowcast.go`](../internal/forecast/nowcast.go) - Nowcasting logic (disabled)
- [`internal/forecast/correction.go`](../internal/forecast/correction.go) - Bias correction

## Data Collection for ML

All forecast fetches are logged to `ingest_runs` with:
- HTTP status, response size, record counts
- Parse errors (tracked separately from fatal errors)
- Linked to compressed raw payload in `raw_payloads`

This enables future ML model training by preserving raw API responses for re-parsing.
