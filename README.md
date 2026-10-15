# Hot Springs Finder

**Live:** https://hotspringfinder.com/

Interactive map of **10,000+ hot springs worldwide**. Search by name, filter by
temperature and source, find the 10 springs nearest to you. Static site, no
backend, no build step.

## Features

- Search by name (incl. English alt-names for non-Latin scripts)
- Temperature filter: dual-handle slider (°F / °C) + Warm / Hot / Boiling classes
- Source filter (NOAA / OpenStreetMap) and a "temperature unknown" toggle
- **Near me**: 10 nearest springs with distance (asks for location only when pressed)
- Phone layout: full-screen map, bottom sheet for search and filters
- Street / Satellite base layers, dark mode

## Data

| Source | Count | Notes |
|---|---|---|
| NOAA/NGDC Thermal Springs List (US, 1980s, public domain) | 1,661 | `data/noaa_thermal_springs.geojson`, frozen |
| OpenStreetMap via Overpass (worldwide, ODbL) | 8,428 | `natural=hot_spring`, `bath:type=hot_spring/onsen`, `hot_spring=yes` |
| **Merged** `hot_springs.geojson` | **10,089** | OSM points duplicating a NOAA spring are merged into it |

Regenerate: `python data/build_springs.py --refresh` (needs only Python 3,
downloads to `data/cache/`). See the script docstring for the property schema
and de-duplication rules.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors,
[ODbL](https://opendatacommons.org/licenses/odbl/). Base map tiles by
[OpenFreeMap](https://openfreemap.org/); satellite imagery by Esri.

## Run locally

```bash
git clone https://github.com/llama-with-thumbs/hot-springs-map.git
cd hot-springs-map
python -m http.server 8000   # then open http://localhost:8000
```

## Tech

MapLibre GL JS, Ion.RangeSlider (+ jQuery), vanilla HTML/CSS/JS, GitHub Pages.
Code is MIT licensed (see LICENSE); data licenses as above.

![Screenshot](image.png)
