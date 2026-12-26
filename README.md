# WandiWeather

Hyperlocal weather for Wandiligong and Bright, Victoria. The web dashboard and iOS app combine local station readings with [hourly and daily forecasts](docs/FORECASTS.md).

> 🤖  **Note:** This project was ["vibe engineered"](https://simonwillison.net/2025/Oct/7/vibe-engineering/) with [Amp](https://ampcode.com) and Claude Opus 4.5 and others as part of my ongoing effort to demonstrate that AI-assisted development can produce high-quality software when paired with rigorous design documentation, comprehensive tests, and careful human review.

## Features

- **Live conditions** from local stations, polled every 5 minutes:
  - `IWANDI25`: Wandiligong primary station (WH90 + WH40), the ground truth
  - `IWANDI23`: Wandiligong reference station (WH26 + WH40), excluded from valley averaging
  - `IBRIGH180`: Bright (valley floor)
  - `ISMOKO2`: Smoko (upper station, used for inversion detection)
- **Daily outlook** from Weather Underground (WU) while Bureau of Meteorology (BOM) polling is paused. Local forecast errors inform temperature corrections, and station readings constrain today's high and low.
- **Hourly temperatures** blend ECMWF and UKMO equally for the next 24 hours after [local calibration](docs/FORECASTS.md#hourly-temperatures) against `IWANDI25`. Missing inputs and later hours fall back to ECMWF.
- **Hourly rain** uses ECMWF in three-hour windows. NOAA GFS supplies UV. Open-Meteo provides all three models.
- **Fire danger rating and Total Fire Ban** for the North East district, plus nearby emergency warnings, from VicEmergency's structured feed
- **Air quality** from an Ecowitt sensor (optional)
- **Forecast accuracy tracking** on `/accuracy`, which compares WU and BOM at D+1
- **Watercolor banner images** for the current conditions, generated with OpenAI `gpt-image-2.6-flare` and cached on disk
- **The valley in 3D** on `/valley`: [walk or fly through a mapped model](docs/VALLEY.md) of Wandiligong under its live weather
- **Postcard-style HTMX dashboard** with Glass Arch favicons
- **Native iOS app** with Home Screen and Lock Screen widgets (including UV), and Live Activities over APNs (see [iOS App](#ios-app))
- **ML-ready data collection**: an audit trail of every fetch (`ingest_runs`) and compressed raw payloads (`raw_payloads`)

## Quick Start

Requires [mise](https://mise.jdx.dev/) for toolchain and task management.

```bash
# Install the pinned toolchain
mise trust
mise install

# Set your Weather Underground API key
export PWS_API_KEY=your_key_here

# Run local dev server with hot reload
mise run dev
```

Visit http://localhost:8080. Settings can also go in a `.env` file (see `.env.example`).

## Configuration

| Variable | Required | Purpose |
|----------|----------|---------|
| `PWS_API_KEY` | Yes, when polling | Weather Underground API key |
| `PORT` | No | HTTP port (default `8080`) |
| `OPENAI_API_KEY` | No | Generate watercolor banners with an API key instead of workload identity |
| `OPENAI_IDENTITY_PROVIDER_ID`, `OPENAI_SERVICE_ACCOUNT_ID`, `OPENAI_K8S_TOKEN_PATH` | No | Generate banners with [Kubernetes workload identity](#banner-authentication). Set all three together. |
| `ECOWITT_API_KEY`, `ECOWITT_APP_KEY` (or `ECOWITT_APPLICATION_KEY`), `ECOWITT_MAC` | No | Enables Ecowitt air quality; all three are needed |
| `DISABLE_CURRENT_AIR_QUALITY` | No | The Docker image sets `1` to hide current WH41 readings and smoke while collection and history continue. Set `0` and restart to restore them once the sensor is reliable. |
| `ECOWITT_FORWARD_SHA256` | No | Hex SHA-256 digest of Home Assistant's bearer token. Without it `POST /api/ecowitt` returns 404. |
| `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_KEY_B64` or `APNS_KEY_PATH`, `APNS_BUNDLE_ID` | No | Enables Live Activity push delivery |

### Banner authentication

Choose one credential source. For [OpenAI federation](https://developers.openai.com/api/docs/guides/workload-identity-federation/kubernetes), use the two OpenAI IDs and the path to a projected token with audience `https://api.openai.com/v1`. Mount the directory read-only, without `subPath`, so the SDK can read a fresh token on each exchange. The app calls `auth.openai.com` and `api.openai.com` directly. Federation ignores `OPENAI_BASE_URL` and never falls back to an API key.

Missing, incomplete or mixed credentials disable generation. If exchange fails, cached banners and weather collection remain available. An uncached request without a fallback returns 503. The next generation attempt can recover without a restart after token rotation or an outage.

### Home Assistant station feed

Send one JSON report per console per minute over HTTPS to `POST /api/ecowitt` with `Authorization: Bearer <token>`. Keep the random 64-character hex token on Home Assistant. Hash the token text without a newline for the server.

Include `station_id` (`IWANDI25` kitchen or `IWANDI23` study), `observed_at` (RFC 3339, the earlier of the temperature and humidity `last_reported` times), `temperature_c` and `humidity_pct`. This timestamp records receipt by Home Assistant, not the forwarding time. The server rejects reports more than five minutes old or one minute ahead.

Optional numeric fields: `pressure_hpa` (absolute), `wind_kmh`, `gust_kmh`, `wind_direction_deg`, `rain_rate_mm_h` and `daily_rain_mm` (WH40 only), `uv_index`, `solar_w_m2`. Omit unavailable values or use null. A 204 means the report was accepted, including exact repeats. Check `ecowitt` / `ha/observations` in `ingest_runs` and `raw_payloads` for comparison.

WU still supplies the primary observation, including temperature and UV. For rain the scheduler picks the closest eligible kitchen WH40 report, then tries study WH40, then WU `IWANDI23`. Check `observations.rain_source` on `IWANDI25` for the selected feed or `wh40_unavailable` (both rain fields missing). A repeat poll can fill missing rain without changing the other fields. A day already using the old gauge stays on it until Melbourne midnight.

**Rollback:** If today's Melbourne observations already include WH40 rain, stop polling before midnight. Run the piezo-only build with `--no-poll` and resume only after WU serves an `IWANDI25` observation dated on the new Melbourne day, before any WH40 readings are stored for that day. The clock alone isn't enough: WU can still serve yesterday's reading. For an urgent rollback, pause polling immediately. Current conditions will go stale during the pause, but mixing counters can make a drop look like new rain.

## Tasks

Tasks are defined in `mise.toml`:

| Command | Description |
|---------|-------------|
| `mise run dev` | Run local dev server with hot reload (no API polling) |
| `mise run run` | Run server with polling enabled |
| `mise run build` | Build the binary |
| `mise run test` | Run all tests and `go vet` |
| `mise run lint` | Run `staticcheck` |
| `mise run check` | Run build, test, and lint |
| `mise run once` | Run single ingestion and exit |
| `mise run daily` | Run daily jobs manually |

## CLI Flags

| Flag | Description |
|------|-------------|
| `--db` | Path to SQLite database (default: `data/wandiweather.db`) |
| `--port` | HTTP server port (default: `8080`, or `$PORT`) |
| `--no-poll` | Disable API polling (server only) |
| `--once` | Ingest once and exit |
| `--backfill` | Backfill 7-day observation history |
| `--air-quality-backfill-days` | Backfill Ecowitt air quality history for the last N days (max 90) and exit |
| `--daily` | Run daily jobs and exit |
| `--backfill-daily` | Backfill all daily summaries and verification |

## Schedule

All times are Melbourne time.

| When | Job |
|------|-----|
| Every 5 minutes | PWS observations, VicEmergency alerts and fire danger, air quality |
| 5am, 11am, 5pm, 11pm | WU daily forecast; 5am captures today's minimum before sunrise |
| :20 hourly | Check Open-Meteo for new ECMWF, UKMO and GFS runs |
| 6am | Daily summaries and temperature verification, including the hourly experiment |
| 7:10am | Check WU rain after the 7am close and catch up on ungraded dates |

Observations, air quality and VicEmergency each poll at startup and every five minutes. A slow poll never overlaps its next run. The four stations share a four-minute request budget in order, one minute each.

On the private debug listener, compare `wandiweather_poll_started_timestamp_seconds` and `wandiweather_poll_finished_timestamp_seconds` by `source`. A newer start means the poll is still running. A finish includes failed attempts, so check `/data` for errors and `/health` for freshness.

## Web Routes

| Route | Description |
|-------|-------------|
| `/` | Dashboard (HTMX partials under `/partials/*`) |
| `/accuracy` | Forecast accuracy |
| `/valley` | The valley in 3D, drawn in the browser. Needs WebGL2. |
| `/data` | Data collection and ingest health |
| `/privacy`, `/support` | Privacy policy and support pages for the iOS app |
| `/health` | Station and forecast freshness. Prometheus `/metrics` is on `--debug-addr` only. |
| `/health/ecowitt` | Home Assistant feeds by station ID. Check each JSON `status` for `ok`, not just HTTP 200. |
| `/api/current`, `/api/forecast`, `/api/hourly`, `/api/history`, `/api/stations`, `/api/air-quality` | JSON APIs |
| `/api/widget` | Compact payload for the iOS app and widgets |
| `/api/valley` | The widget's weather plus a day of `IWANDI25` readings, for the 3D valley |
| `/api/push/*` | Device and Live Activity token registration for APNs |
| `/weather-image`, `/og-image` | Generated banner and Open Graph images |

`/health/ecowitt` reports `stale` after 5 minutes for Kitchen (`IWANDI25`)
or 10 minutes for Study (`IWANDI23`). `rain_stale` means observations are
fresh but none in that window supplied both WH40 total and rate. Zero counts.
`observed_at` and `rain_at` use station time, not upload time, and are omitted
when no matching report was received within the window plus one minute.
An HTTP error means feed health is unknown. `/health` remains independent.

## iOS App

`ios/` holds a native SwiftUI app for iOS 18, distributed through TestFlight. It reads `/api/widget` and includes:

- the app itself (`ios/WandiWeather`), with a Valley tab for conditions and forecasts and a Watches tab for valley alerts
- WidgetKit widgets (`ios/WandiWeatherWidgets`) for the Home Screen and Lock Screen, including a UV Lock Screen widget and a refresh control
- Live Activities, which the server updates with APNs pushes when APNs is configured

The Xcode project is generated from `ios/project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen).

## Architecture

```
cmd/wandiweather/     # Entry point, station config, CLI flags
internal/
  api/                # HTTP handlers, templates, static assets
  apns/               # Live Activity push client and trigger evaluator
  ecowitt/            # Ecowitt air quality client
  emergency/          # VicEmergency alerts, fire danger, Total Fire Ban
  forecast/           # Bias correction, regimes, nowcast
  imagegen/           # Watercolor banner and OG image generation
  ingest/             # PWS, WU, BOM, Open-Meteo ingestion + scheduling
  models/             # Data structures
  store/              # SQLite storage + migrations
  valley/             # 3D valley: viewer and model data
ios/                  # SwiftUI app, widgets, Live Activities
data/                 # SQLite database and image cache
docs/                 # Forecast and 3D valley notes, active plans, WU API reference
tools/valley/         # Builds the 3D valley's model data (Python)
```

## Deployment

Buildkite publishes signed images from `main` to the private OVH registry. A successful publish confirms registry delivery. Check the node's release status separately for rollout or rollback.

- Pull requests run `go test -trimpath -vet=all ./...` and `staticcheck ./...` concurrently, and verify the `linux/amd64` Docker image build when image-relevant files change.
- After checks pass, `ovh-publish` builds linux/amd64, skips superseded revisions, signs with AWS KMS and publishes over Tailscale using short-lived Buildkite identities. The node verifies the signature and replaces the single SQLite writer.
- After publishing, the build starts `ops-pins`, which opens a pull request in `lox/ops` to pin that image. That is a trial of the next delivery path. The node does not wait for it.
- The Dockerfile is a multi-stage Go build (`golang:1.25.5-bookworm` -> `debian:bookworm-slim`).
