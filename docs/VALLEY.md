# The 3D valley

`/valley` draws Wandiligong as it is now: walk it, fly it, or drag the time strip from a day ago to two days ahead. Go serves the page and its data from one binary, with no JavaScript build step.

## What is surveyed and what is guessed

The model covers 10 km by 18 km at full detail, from Bright to the head of Morses Creek, with the ranges beyond at lower detail.

| Part | Source | Trust |
|------|--------|-------|
| Ground shape | Vicmap 10 m elevation | Bright station stands at 312 m in the model, 313 m on record. Banks and cuttings narrower than 10 m are missing. |
| Trees | Meta and WRI canopy height at 1 m, worked out from satellite photos of February 2019, or December 2016 in the eastern quarter | 657,388 crowns stand where the photos show them. 1.8 million more fill the same closed forest. Pines are grown forward, and harvested and replanted blocks follow the satellite pass of 22 December 2026. |
| Ground colour | Sentinel-2, six two-month composites and the latest clear pass | 10 m pixels. Roofs and tree shadows are painted over with the open ground around them, and evergreen trees keep their summer colour. Grass, stones and leaf shapes are drawn in. |
| Buildings | Overture outlines, about half with heights | Position and shape are mapped. Walls, roofs, windows and verandas are typical, not real. |
| Creeks | OpenStreetMap for Morses, its west branch, Growlers and Snowy; Vicmap for the rest | Position and direction are mapped, then moved a few metres where a road would run through the water. Width, speed, bars and stones are typical. |
| Roads, bridges, dams | OpenStreetMap | Position is mapped. A way that crosses a flowing creek with no bridge mapped gets a plain one. The two swing bridges follow photos. |
| Fences, grass, undergrowth, fallen wood | None | Fences follow Vicmap property lines. The rest is a guess from photos, placed by land cover. |
| Sun, Moon, stars | Computed | Sun and Moon within 0.1° of PyEphem while they are up. |

Vicmap's 1 m LiDAR and aerial photos would be better, but their licences do not allow this use.

## Weather

`GET /api/valley` ([`valley_data.go`](../internal/api/valley_data.go)) is the only source. Its `condition`, `current` and `hours` are the widget's, so the words and numbers match the front page. It adds a day of `IWANDI25` readings, the cloud forecast for those hours and each station's position.

[`weather.js`](../internal/valley/web/js/weather.js) turns that into a scene. Readings hold until now, then the forecast eases in and takes over once the last reading is an hour old. If the station has been quiet that long, the page says so. With no forecast either, the page draws a fair day and says there is no live weather.

- **Cloud by day** comes from the station's light sensor. `readings[].sun` is the sunlight as a share of the brightest at that time of day in the last three weeks, so ridges and nearby trees cancel out. The share is left out when a clear sky would give under 150 W/m².
- **Cloud at night and ahead** comes from ECMWF.
- **Cloud height** follows the gap between temperature and dewpoint. **Fog** needs still, saturated air under a low Sun.
- **Rain** uses the same between-tips rate as the front page.

Individual clouds are invented. Their amount, height and drift are not.

## Rebuilding the model

`tools/valley` downloads the sources, puts them in one metre grid around 36.78°S 146.98°E (GDA2020 / MGA zone 55) and writes `internal/valley/web/model`. Never edit those files by hand. A rebuild from cached downloads takes four minutes and gives identical files.

```bash
# Name steps, such as "features trees", to rebuild only those.
uv run --python 3.13 --with-requirements tools/valley/requirements.txt python -I tools/valley/build.py
```

Run one build at a time: the steps share `manifest.json`. Downloads and slow steps are kept in `~/geo/cache` (2.5 GB). Delete a source there to fetch it again.

`features.json.gz` derives from OpenStreetMap and Overture, so it stays under the [ODbL](https://opendatacommons.org/licenses/odbl/). The help panel on the page credits every source.

## Working on the viewer

`mise run dev` serves the page and rebuilds when a script changes; reload to see it. Assets live under a hash of their contents, so browsers keep them for good.

The page needs WebGL2 with float render targets, and a real GPU. It picks its own detail level and keeps adjusting, and touch screens get smaller textures. The address keeps your place: `#east,north,height,bearing,tilt`. Add `?still` to stop the frame loop for screenshots; `window.valley` is the viewer.

Browsers on Windows translate the shaders to Direct3D, whose compiler refuses some GLSL that other systems accept, such as writing to an array at a computed index or `textureLod` on a shadow map. Look at shader changes on Windows too.

[`three-entry.js`](../tools/valley/three-entry.js) lists the parts of three.js in use and how to rebuild the vendored bundle.
