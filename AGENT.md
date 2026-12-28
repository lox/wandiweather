# Agent Instructions

## Commands

Uses [mise](https://mise.jdx.dev/) for toolchain and task management:

```bash
mise run dev       # Run local dev server with hot reload (no API polling)
mise run run       # Run server with polling enabled
mise run build     # Build the binary
mise run test      # Run all tests and go vet
mise run lint      # Run staticcheck
mise run check     # Run build, test, and lint
mise run once      # Run single ingestion and exit
mise run daily     # Run daily jobs manually
```

## iOS Releases

Upload TestFlight and App Store builds with `ios/scripts/testflight.sh <build-number>`, never a plain signed `xcodebuild archive`, which creates a new Apple Development certificate on every fresh Mac and can pick a beta Xcode on `macos-27` satellites. The script automatically selects a release (GM) Xcode and refuses beta builds. See `ios/RELEASING.md`.

## Production Commands

Use `checking-production` for alerts and stale data. After Buildkite publishes a signed image, run `kubectl lox release` then `kubectl lox events` in a private owner-only WandiWeather orb. Only an operator with a configured kubeconfig should pass `wandiweather` as an argument. Keep a single poller. For data analysis use a consistent SQLite backup, never separate live database and WAL downloads.

## Project Structure

- `cmd/wandiweather/main.go` - Entry point, station config, CLI flags
- `internal/api/server.go` - Routes; handlers live in `internal/api/handlers_*.go`
- `internal/api/templates/` - HTML templates (HTMX)
- `internal/api/static/` - Favicons and touch icon
- `internal/ingest/` - Weather data ingestion (PWS, forecasts, BOM, Open-Meteo)
- `internal/ingest/pws.go` - PWS current observations and history
- `internal/ingest/forecast.go` - WU forecast fetching (`Fetch5Day`)
- `internal/ingest/bom.go` - BOM daily and hourly clients (polling paused)
- `internal/ingest/openmeteo.go` - Open-Meteo hourly forecasts and UV
- `internal/ingest/daily.go` - Daily jobs (summaries, verification, cleanup)
- `internal/ingest/scheduler.go` - Scheduler with cron-based forecast timing
- `internal/forecast/` - Forecast correction (bias, regimes, nowcast)
- `internal/emergency/` - VicEmergency alerts, fire danger, Total Fire Ban
- `internal/imagegen/` - Watercolor banners (OpenAI `gpt-image-2.6-flare`) and OG images
- `internal/apns/` - APNs Live Activity pushes
- `internal/ecowitt/` - Ecowitt air quality client
- `internal/store/` - SQLite storage and migrations
- `internal/store/ingest.go` - Ingest audit trail (`ingest_runs` table)
- `internal/store/raw_payloads.go` - Raw API response storage
- `internal/models/` - Data structures
- `internal/valley/` - 3D valley at `/valley`: embedded ES modules (`web/js`) and generated model data (`web/model`, never edit by hand)
- `tools/valley/` - Python pipeline that builds that model data
- `ios/` - SwiftUI app, WidgetKit widgets, Live Activities (XcodeGen `project.yml`)
- `docs/FORECASTS.md` - Forecast sources, precedence, and corrections
- `docs/VALLEY.md` - 3D valley sources, what is real, weather rules, rebuilding
- `docs/plans/` - Active implementation plans
- `docs/pws/` - Weather Underground API reference

## Where Each Concept Lives

Each concept is computed in one place; every surface (web page, `/api/*`, widget JSON, images, APNs) reads it from there. Change the rule in its home, not in a surface.

| Concept | Home |
|---------|------|
| Source and location identifiers | `internal/models/sources.go` |
| Station readings for a request (primary, staleness, today's stats) | `internal/api/observations.go` (`stationObservations`) |
| Live hourly temperature | `internal/forecast/hourly.go` (`HourlyModel.Temperature`) blends ECMWF and UKMO. `applyLocalHourly` in `internal/api/local_hourly.go` keeps raw ECMWF when the blend is unavailable. |
| Served hourly forecasts | `Server.recordHourly` in `internal/api/local_hourly.go` records responses for verification. `internal/forecast/hourly_shadow.go` replays models separately. |
| Daily outlook: source precedence for temps, rain chance, rain amount and text; today's high/low; tonight's low and tomorrow's high | `internal/forecast/outlook.go` (`BuildOutlook`, built once per request by `Server.buildOutlook`) |
| Today's high/low rule (bias correction, observed floor/ceiling) | `internal/forecast/todaytemps.go` (`ComputeTodayTemps`, called only by `BuildOutlook`) |
| Today card period and tonight's hourly summary | `todayPeriod` and `tonightSummary` in `internal/api/forecast_data.go`. Never parse the narrative for current conditions. |
| Weather now: condition, label, SF Symbol, banner key, palette, smoke, night | `internal/forecast/now.go` (`forecast.Now`, built by `Server.currentNow`). Banners use `CurrentNow`; scheduler prewarming uses `PrewarmNow` with stored air quality. |
| Rain between gauge tips vs sustained rain | `Server.rainGauge` in `internal/api/handlers_images.go` gathers readings. `forecast.Gauge` in `internal/forecast/rain.go` separates `RainNow` (display), `WatchRate` (start) and `RecentRain` (hold). |
| Live Activity triggers, priority, cooldown and end decisions | `internal/apns/evaluator.go`. `Watches` shares the evaluator's device filters and triggers. A cleared trigger alone never tells iOS to end a card. |
| Live Activity text and metrics | `BuildContentState` in `internal/apns/payload.go` feeds pushes and `/api/push/status?content=1&device_id=…`. `ios/WandiWeather/WeatherStore.swift` uses the response for previews and pins. |
| Push-start identity and token rotation | `internal/store/push.go` matches the reservation's `started_at` to the instance ID in ActivityKit attributes. Preserve kind-only callbacks from older builds. |
| Accuracy log of the displayed forecast | `Server.logDisplayedForecast` in `internal/api/current_data.go` |
| Daily UV | `internal/forecast/uv.go`, `dayUV` in `internal/api/forecast_sources.go` |
| Weather in the 3D valley | `internal/api/valley_data.go` passes on the widget's condition, current and hours. `internal/valley/web/js/weather.js` turns them into sky, cloud, fog and rain. |
| Animals in the 3D valley | `internal/valley/web/js/wildlife.js` decides where they live and what they do; `fauna.js` holds their shape, size and plumage. Eagles are separate, in `eagles.js`. |
| Public landmarks in the 3D valley | `internal/valley/web/js/landmarks.js` lists them, and `joinery.js` has the parts they are built from. Never add detail to a private house: see [docs/VALLEY.md](docs/VALLEY.md#public-landmarks). |

`/api/widget` is a public contract (installed iOS builds, Home Assistant): add fields, never rename, remove or retype them.

## Key Tables

| Table | Purpose |
|-------|---------|
| `observations` | PWS readings with `obs_type` and `quality_flags` for ML filtering |
| `forecasts` | WU and BOM daily forecasts with `source` and `location_id` |
| `forecast_periods` | Open-Meteo and BOM hourly forecasts, WU day/night periods and daily precipitation periods |
| `displayed_hourly_temperatures` | First served temperature per station, issue hour and target, raw ECMWF and observed temperature |
| `daily_summaries` | Computed daily stats with regime flags |
| `forecast_verification` | Bias tracking per forecast |
| `ingest_runs` | Audit trail for all API fetches |
| `raw_payloads` | Compressed raw API responses (90-day retention) |

## Conventions

- Use stdlib where possible (net/http, html/template, database/sql)
- Templates use HTMX for interactivity
- Append numbered migrations in `internal/store/migrations.go`.
- Stations defined in `cmd/wandiweather/main.go`; `IWANDI25` is the primary (ground-truth) station and `IWANDI23` a reference station excluded from valley averaging
- All ingest operations log to `ingest_runs` for auditing
- Raw API payloads stored compressed for ML training/debugging

## Testing

- For forecast changes, run `go test ./internal/api -run 'TestSurfacesAgree|TestRainBetweenGaugeTips|TestStaleReadingIsNotNow'`. For refactors, run `WANDI_SNAPSHOT_DIR=/tmp/before go test -count=1 ./internal/api -run '^TestAPISnapshots$'` on the base and repeat with `/tmp/after` on the branch. Use empty directories, identical scenarios and the same Melbourne date. Inspect `diff -ru /tmp/before /tmp/after` for changes to current, forecast, hourly and widget responses.
- Before adding a test, name the observable behavior it protects, a credible regression it catches, and an expected result justified independently of the implementation.
- Write small, fast, deterministic unit tests using in-memory SQLite and `httptest` rather than live upstream APIs; use integration or E2E tests when isolated tests cannot establish the interaction.
- Assert contracts and externally visible outcomes rather than internal structure, and never duplicate production logic in test expectations or mocks.
- Delete temporary development scaffolding before committing, and never delete or weaken a failing test just to pass CI.

## Scheduling

Forecast fetching uses `robfig/cron` for fixed-time collection (Melbourne timezone):

| Time | Purpose |
|------|---------|
| 5am  | **Critical**: Captures full day-0 forecast with temp_min before sunrise |
| 11am | Mid-morning update |
| 5pm  | Evening update |
| 11pm | Night update |
| 6am  | Daily jobs (summaries, verification) |
| :20 hourly | Check for new Open-Meteo runs: ECMWF and UKMO (live temperature blend), GFS (UV). The scheduler remembers the last run in memory. |

Observations poll every 5 minutes. Alerts and fire danger poll every 5 minutes (VicEmergency events feed, North East district).

## Data Collection (ML-Ready)

The system is designed for future ML-based forecast correction:

1. **Audit Trail**: Every API fetch logged with HTTP status, response size, record counts
2. **Raw Payloads**: Compressed JSON/XML stored for re-parsing if needed
3. **Observation Types**: `obs_type` column distinguishes instant vs aggregated readings
4. **Parse Errors**: Tracked separately from fatal errors for data quality monitoring
5. **Location IDs**: Forecasts tagged with geocode (WU) or geohash (BOM) for multi-location
6. **Quality Flags**: Observations validated and flagged for out-of-range values

## Environment

- `PWS_API_KEY` - Weather Underground API key (required when polling)
- Optional [banner authentication](README.md#banner-authentication): Kubernetes workload identity or `OPENAI_API_KEY`
- `ECOWITT_API_KEY`, `ECOWITT_APP_KEY`, `ECOWITT_MAC` - Enable air quality (optional)
- `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_KEY_B64` or `APNS_KEY_PATH`, `APNS_BUNDLE_ID` - Enable Live Activity pushes (optional)

## Database

SQLite with WAL mode. Schema managed via migrations.

```bash
# Check current schema version
sqlite3 data/wandiweather.db "SELECT MAX(version) FROM schema_migrations"

# Check ingest health (last 24h)
sqlite3 data/wandiweather.db "SELECT source, endpoint, COUNT(*), SUM(success) FROM ingest_runs WHERE started_at > datetime('now', '-1 day') GROUP BY source, endpoint"

# Check raw payload storage
sqlite3 data/wandiweather.db "SELECT source, COUNT(*), SUM(LENGTH(payload_compressed))/1024 as kb FROM raw_payloads GROUP BY source"
```
