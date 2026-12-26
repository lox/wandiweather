# Reviewing warning relevance

Every five minutes the poller logs `warning_shadow` followed by JSON for each warning and nearby incident. These are proposals. Only the existing marker filter writes alerts used by the web page, iOS, widgets and APNs. North East Total Fire Bans still come directly from district conditions. There is no activation switch.

Start with a copy of the application logs. This selects every flagged excerpt, warnings the live filter missed locally and alerts that would move to regional information:

```sh
sed -n 's/^.*warning_shadow //p' server.log | jq -c 'select(
  .review != null or
  (.scope == "local" and (.live_km == null or .live_km > 15)) or
  (.scope == "regional" and .live_km != null)
)'
```

Compare each `id` and `reason` with the issuer’s map and bulletin. `live_km` is the marker distance at ingestion, not proof of delivery. The web and widget cutoff is 15 km and watches can reach 50 km. Only genuine point incidents get a proposed `distance_km`. Check `live_level` against the issuer’s `name`, `status`, `action` and CAP fields. For example, BOM’s damaging winds warning above 1,500 m should be regional at 386 m even though the live banner still shows the warning.

Live warnings without an explicit action level keep their title and remain eligible for emergency watches (`severity: 5`, `urgent: true` in `/api/widget`). Severity codes are identifiers, not sort weights. Among active alerts inside the 50 km ingestion radius, the newest issue of BOM severe weather product IDV21037 replaces older issues even when the districts change. Other Victorian BOM weather products also need a matching area and title. Missing or tied issue times do not establish replacement. A new marker beyond 50 km does not cancel a stored warning, which can remain visible for 30 minutes after its last sighting.

Before changing delivery, review uncertain local cases and every proposed downgrade of an urgent alert. A `review` field flags a truncated excerpt: verify the full BOM bulletin before accepting the proposal. A broken polygon cannot establish exclusion. Only narrow BOM alpine wind wording and explicit single-catchment flood titles for the Yarra, Barwon or Glenelg can override coverage. Other wording stays visible. Station readings never rule out danger. Logs repeat each poll and expire with application logs, so retain examples for review.
