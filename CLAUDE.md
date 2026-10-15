# Hot Springs Map — context for Claude

## What it is
Static single-page map of hot springs at hotspringfinder.com (GitHub Pages,
`master`, CNAME). Vanilla JS + **MapLibre GL JS 4.7.1** (not Leaflet — switched
in commit dfeeece) + Ion.RangeSlider/jQuery, all from CDNs. Flat layout:
`index.html`, `app.js`, `styles.css`, `hot_springs.geojson`, `data/`.

## How to run / deploy
- Run: `python -m http.server 8000` in the repo root, open localhost:8000.
- Deploy: push `master`; Pages serves the root. No build, no npm, no tests.
- Branch `rework-2026-10` holds the Oct 2026 rework (OSM data + mobile); merge
  to master to ship.

## Data pipeline
- `data/noaa_thermal_springs.geojson` = frozen NOAA/NGDC Thermal Springs List
  (1,661 US springs, 1980s, no ids; `noaa-NNNN` ids are row order).
- `python data/build_springs.py [--refresh]` → downloads Overpass
  (natural=hot_spring, bath:type=hot_spring/onsen, hot_spring=yes, worldwide)
  and Natural Earth boundaries into `data/cache/` (git-ignored), merges, writes
  `hot_springs.geojson`. ~35 s Overpass + 6 s build. Needs a User-Agent
  (set in script); Overpass returns 406 without one.
- Dedup: OSM same-name pairs <150 m and node+way pairs <30 m collapse; each
  NOAA point absorbs at most one OSM point <300 m. Unnamed clusters (Yellowstone)
  are kept on purpose.
- Properties: id, name, name_en, source (noaa|osm), kind (spring|bath), temp_f,
  temp_c, temp_class (W|H|B), state, country (ISO2), noaa_id, osm_id, website,
  opening_hours, fee, wikipedia, usgs_quad. Missing = key absent, never null.

## Key decisions (don't relitigate)
- MapLibre WebGL circle layer, no clustering: 10k points render fine; filters
  are MapLibre expressions (`buildFilterExpr`) mirrored in JS only for counts.
- Mobile (<900px) = full-screen map + bottom sheet + FABs; desktop unchanged.
- Geolocation never prompts on load; blue dot appears only if permission was
  already granted or after "Near me".
- US grey-out overlay removed (data is worldwide now). Hover popups desktop only.
- OSM attribution (ODbL) stays in the sidebar footer and map attribution.

## Gotchas
- Overpass `nwr` hot springs include mass imports (Iraq ~1k, Syria, Libya);
  OSM `temperature` is free text — `parse_osm_temperature` takes the max, °C
  unless F/">100" implies °F.
- OSM names are escaped with `esc()` before innerHTML; keep it that way.
- Windows: run Python with `PYTHONUTF8=1`; no jq here.
- favicon.png (1.4 MB) and image.png (4.9 MB) are oversized; untouched.

## State as of 2026-10-14
Branch `rework-2026-10` committed, not pushed: 10,089 springs (1,661 NOAA +
8,428 OSM), mobile bottom sheet, source/unknown-temp filters, Near me.
Verified by headless-Chrome CDP screenshots at 390x844 / 768x1024 / 1366x800
(script: scratchpad shoot.mjs; `--screenshot` alone is useless: min window
width ~540px and virtual time starves the GeoJSON worker). No real-phone test yet.

## Next step
Open the branch on a phone and desktop, fix what breaks, merge to master.

Vlad's working rules: see ~/.claude/CLAUDE.md.
