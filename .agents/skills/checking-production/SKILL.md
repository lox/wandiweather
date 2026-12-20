---
name: checking-production
description: Diagnoses WandiWeather production alerts on OVH. Use for stale stations, forecasts, Ecowitt forwarding, missing observations or failing health checks.
---

# Check WandiWeather production

Identify which Gatus check fired. Inspect both the HTTP status and JSON, including on 503:

```sh
curl -sS --max-time 10 -w '\nHTTP %{http_code}\n' https://wandiweather.com/health
curl -sS --max-time 10 -w '\nHTTP %{http_code}\n' https://wandiweather.com/health/ecowitt
```

- `/health` degrades for stale primary observations or a stale live forecast source. Check `stations`, `forecasts` and `errors` separately. A stale auxiliary station alone does not cause a 503. See `handleHealth` in `internal/api/handlers_pages.go`.
- `/health/ecowitt` can return 200 with stale feeds. Check `IWANDI25.status` (kitchen, five minutes) and `IWANDI23.status` (study, ten minutes) independently. For console forwarding issues, distinguish a single silent device from both feeds stopping. Check the Wandi home automation side before attributing a gap to the OVH deployment.

Use `diagnosing-ovh-apps` when available. In a private owner-only WandiWeather orb, run `kubectl lox release`, `kubectl lox events` and `kubectl lox network` sequentially. Compare the onset with the running build, readiness and recent policy drops. A healthy pod does not prove the data is current.

For historical gaps, use the ingest queries in `AGENT.md` on an authorised consistent SQLite backup. Compare successive `observed_at` times per station with `LAG` and correlate gaps with `ingest_runs`. Keep the investigation read-only and never start a second poller. Recheck the original monitor's condition before reporting recovery.
