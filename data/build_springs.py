#!/usr/bin/env python3
"""Build hot_springs.geojson from NOAA + OpenStreetMap.

Usage (from the repo root, no third-party packages needed):
    python data/build_springs.py            # uses cached downloads if present
    python data/build_springs.py --refresh  # re-download Overpass + boundaries

Inputs
  data/noaa_thermal_springs.geojson   NOAA/NGDC "Thermal Springs List for the
                                      United States" (1,661 springs, frozen).
  Overpass API (overpass-api.de)      natural=hot_spring, bath:type=hot_spring,
                                      hot_spring=yes, public_bath onsen. Worldwide.
  Natural Earth (GitHub raw)          50m countries + 110m US states, used only
                                      to fill country / state for OSM points.
Downloads land in data/cache/ (git-ignored).

Output
  hot_springs.geojson at the repo root, one Point per spring with properties:
    id, name, name_en, source (noaa|osm), kind (spring|bath), temp_f, temp_c,
    temp_class (W|H|B|null), state, country, noaa_id, osm_id, website,
    opening_hours, fee, wikipedia, usgs_quad.
  Missing values are omitted (not null) to keep the file small.

De-duplication
  Each NOAA point absorbs at most one OSM point within DEDUP_NOAA_M (nearest
  compatible name, or a lone unnamed neighbour); NOAA wins, OSM tags fill gaps. OSM-vs-OSM duplicates (same name
  within DEDUP_OSM_M, or node+way pair within DEDUP_OSM_UNNAMED_M) are
  collapsed, nodes preferred over ways. See same_osm_feature().
"""
import argparse
import json
import math
import os
import re
import sys
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
CACHE = os.path.join(DATA, "cache")
NOAA_FILE = os.path.join(DATA, "noaa_thermal_springs.geojson")
OUT_FILE = os.path.join(ROOT, "hot_springs.geojson")

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OVERPASS_QUERY = """[out:json][timeout:180];
(
  nwr["natural"="hot_spring"];
  nwr["bath:type"="hot_spring"];
  nwr["hot_spring"="yes"];
  nwr["amenity"="public_bath"]["bath:type"~"hot_spring|onsen"];
);
out center;
"""
NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
NE_COUNTRIES = "ne_50m_admin_0_countries.geojson"
NE_STATES = "ne_110m_admin_1_states_provinces.geojson"
USER_AGENT = "hotspringfinder.com data build (github.com/llama-with-thumbs/hot-springs-map)"

DEDUP_NOAA_M = 300.0
DEDUP_OSM_M = 150.0
DEDUP_OSM_UNNAMED_M = 30.0


# ---------------------------------------------------------------- download --
def fetch(url, dest, data=None, refresh=False):
    if os.path.exists(dest) and not refresh:
        return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT})
    print(f"  downloading {url} ...", file=sys.stderr)
    with urllib.request.urlopen(req, timeout=300) as r, open(dest, "wb") as f:
        f.write(r.read())
    return dest


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------- geometry --
def haversine_m(lon1, lat1, lon2, lat2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def point_in_ring(x, y, ring):
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y):
            xint = (xj - xi) * (y - yi) / (yj - yi) + xi
            if x < xint:
                inside = not inside
        j = i
    return inside


def point_in_polygon(x, y, polygon):
    if not point_in_ring(x, y, polygon[0]):
        return False
    return not any(point_in_ring(x, y, hole) for hole in polygon[1:])


class RegionIndex:
    """Point-in-polygon lookup over a GeoJSON FeatureCollection, with a
    nearest-vertex fallback for points just off the coast."""

    def __init__(self, fc, label_fn):
        self.polys = []  # (bbox, polygon, label)
        for feat in fc["features"]:
            label = label_fn(feat["properties"])
            if not label:
                continue
            g = feat["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for poly in polys:
                xs = [p[0] for p in poly[0]]
                ys = [p[1] for p in poly[0]]
                self.polys.append(((min(xs), min(ys), max(xs), max(ys)), poly, label))

    def lookup(self, x, y, max_fallback_m=50000):
        for (x0, y0, x1, y1), poly, label in self.polys:
            if x0 <= x <= x1 and y0 <= y <= y1 and point_in_polygon(x, y, poly):
                return label
        best, best_d = None, max_fallback_m
        for (x0, y0, x1, y1), poly, label in self.polys:
            if x < x0 - 1 or x > x1 + 1 or y < y0 - 1 or y > y1 + 1:
                continue
            for px, py in poly[0]:
                d = haversine_m(x, y, px, py)
                if d < best_d:
                    best, best_d = label, d
        return best


# --------------------------------------------------------------- normalise --
def clean(v):
    if v is None:
        return None
    if isinstance(v, str):
        v = v.strip()
        if v == "" or v.lower() == "null":
            return None
    return v


def f_to_c(f):
    return round((f - 32) * 5 / 9, 1)


def c_to_f(c):
    return round(c * 9 / 5 + 32, 1)


_NUM = re.compile(r"\d+(?:[.,]\d+)?")


def parse_osm_temperature(raw):
    """Return (temp_c, temp_class). OSM values are free text."""
    if not raw:
        return None, None
    s = raw.strip().lower()
    nums = [float(n.replace(",", ".")) for n in _NUM.findall(s)]
    if nums:
        v = max(nums)  # NOAA convention: max surface temperature
        is_f = "f" in s.replace("°", "") and "c" not in s.replace("°", "")
        if not is_f and v > 100:
            is_f = True  # no unit, above boiling: almost certainly Fahrenheit
        c = f_to_c(v) if is_f else v
        if -5 <= c <= 105:
            return round(c, 1), None
        return None, None
    if "boil" in s:
        return None, "B"
    if "hot" in s:
        return None, "H"
    if "warm" in s or "tepid" in s:
        return None, "W"
    return None, None


def noaa_features(fc):
    out = []
    for i, f in enumerate(fc["features"], start=1):
        p = f["properties"]
        lon, lat = f["geometry"]["coordinates"][:2]
        props = {
            "id": f"noaa-{i:04d}",
            "noaa_id": f"noaa-{i:04d}",
            "source": "noaa",
            "kind": "spring",
            "country": "US",
        }
        name = clean(p.get("Spring Name"))
        if name:
            props["name"] = name.title() if name.isupper() else name
        sc = clean(p.get("SC"))
        if sc:
            props["state"] = sc
        tf, tc = clean(p.get("TF")), clean(p.get("TC"))
        if isinstance(tf, (int, float)):
            props["temp_f"] = tf
            props["temp_c"] = tc if isinstance(tc, (int, float)) else f_to_c(tf)
        elif isinstance(tc, (int, float)):
            props["temp_c"] = tc
            props["temp_f"] = c_to_f(tc)
        elif tf in ("W", "H", "B"):
            props["temp_class"] = tf
        quad = clean(p.get("USGS Quadrangle"))
        if quad:
            props["usgs_quad"] = quad
        out.append({"lon": lon, "lat": lat, "props": props, "rank": 0})
    return out


def osm_features(raw):
    out = []
    for e in raw["elements"]:
        t = e.get("tags", {})
        if "lat" in e:
            lon, lat = e["lon"], e["lat"]
        elif "center" in e:
            lon, lat = e["center"]["lon"], e["center"]["lat"]
        else:
            continue
        osm_id = f"{e['type']}/{e['id']}"
        is_bath = t.get("amenity") == "public_bath" or (
            t.get("bath:type") in ("onsen", "hot_spring", "thermal") and t.get("natural") != "hot_spring")
        props = {
            "id": f"osm-{e['type'][0]}{e['id']}",
            "osm_id": osm_id,
            "source": "osm",
            "kind": "bath" if is_bath else "spring",
        }
        name = clean(t.get("name"))
        name_en = clean(t.get("name:en"))
        if name:
            props["name"] = name
        if name_en and name_en != name:
            props["name_en"] = name_en
        if not name and name_en:
            props["name"] = name_en
        tc, tclass = parse_osm_temperature(t.get("temperature") or t.get("water:temperature"))
        if tc is not None:
            props["temp_c"] = tc
            props["temp_f"] = c_to_f(tc)
        elif tclass:
            props["temp_class"] = tclass
        for key in ("website", "opening_hours", "fee", "wikipedia"):
            v = clean(t.get(key))
            if v:
                props[key] = v[:200]
        if "website" not in props:
            v = clean(t.get("contact:website"))
            if v:
                props["website"] = v[:200]
        # nodes rank above ways/relations when collapsing duplicates
        out.append({"lon": lon, "lat": lat, "props": props,
                    "rank": {"node": 1, "way": 2, "relation": 3}[e["type"]]})
    return out


# ------------------------------------------------------------------- dedup --
class Grid:
    def __init__(self, cell=0.01):
        self.cell = cell
        self.cells = defaultdict(list)

    def key(self, lon, lat):
        return (int(math.floor(lon / self.cell)), int(math.floor(lat / self.cell)))

    def add(self, item):
        self.cells[self.key(item["lon"], item["lat"])].append(item)

    def near(self, lon, lat, radius_m):
        kx, ky = self.key(lon, lat)
        span = int(math.ceil(radius_m / (self.cell * 111000))) + 1
        for dx in range(-span, span + 1):
            for dy in range(-span, span + 1):
                for it in self.cells.get((kx + dx, ky + dy), ()):
                    d = haversine_m(lon, lat, it["lon"], it["lat"])
                    if d <= radius_m:
                        yield d, it


def merge_props(keep, extra):
    """Fill gaps in keep from extra; never overwrite."""
    for k, v in extra["props"].items():
        if k in ("id", "source", "kind", "noaa_id"):
            continue
        if k not in keep["props"]:
            keep["props"][k] = v


def same_osm_feature(a, b, dist_m):
    """Two OSM elements describe one spring if they share a name (within
    DEDUP_OSM_M), or one is unnamed and they are different element types very
    close together (a node for the spring + a way for its pool). Two unnamed
    elements are never merged: geyser basins have many distinct unnamed pools."""
    na, nb = a["props"].get("name"), b["props"].get("name")
    if na and nb:
        return na.casefold() == nb.casefold()
    if na or nb:
        return dist_m <= DEDUP_OSM_UNNAMED_M and a["rank"] != b["rank"]
    return False


def dedup_osm(items):
    items = sorted(items, key=lambda it: (it["rank"], not it["props"].get("name")))
    grid = Grid()
    kept = []
    dropped = 0
    for it in items:
        dup = None
        for d, other in grid.near(it["lon"], it["lat"], DEDUP_OSM_M):
            if same_osm_feature(it, other, d):
                dup = other
                break
        if dup:
            merge_props(dup, it)
            dropped += 1
        else:
            grid.add(it)
            kept.append(it)
    return kept, dropped


_STOP = {"hot", "warm", "spring", "springs", "the", "pool", "pools", "group"}


def name_key(name):
    toks = re.findall(r"[a-z0-9]+", (name or "").casefold())
    return " ".join(t for t in toks if t not in _STOP)


def noaa_osm_same(noaa_it, osm_it):
    """Named OSM point describes the NOAA spring if the names agree once
    generic words (hot/spring/s) are stripped, or either name is generic."""
    a, b = noaa_it["props"].get("name"), osm_it["props"].get("name")
    if not a or not b:
        return True
    ka, kb = name_key(a), name_key(b)
    return ka == kb or (ka and ka in kb) or (kb and kb in ka)


def dedup_against_noaa(noaa, osm):
    """Each NOAA point absorbs at most one OSM point within DEDUP_NOAA_M:
    the nearest with a compatible name; or, if the NOAA point has exactly one
    unnamed OSM neighbour, that one. Dense fields (Yellowstone basins have
    100+ mapped pools around one NOAA 'group' point) are left intact."""
    grid = Grid()
    for it in noaa:
        grid.add(it)
    cands = defaultdict(list)
    for it in osm:
        best = None
        for d, other in grid.near(it["lon"], it["lat"], DEDUP_NOAA_M):
            if best is None or d < best[0]:
                best = (d, other)
        if best:
            cands[id(best[1])].append((best[0], best[1], it))
    merged_ids = set()
    for group in cands.values():
        group.sort(key=lambda g: g[0])
        noaa_it = group[0][1]
        named = [g for g in group if g[2]["props"].get("name") and noaa_osm_same(noaa_it, g[2])]
        if named:
            pick = named[0][2]
        elif len(group) == 1:
            pick = group[0][2]
        else:
            continue
        merge_props(noaa_it, pick)
        merged_ids.add(id(pick))
    kept = [it for it in osm if id(it) not in merged_ids]
    return kept, len(merged_ids)


# -------------------------------------------------------------------- main --
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="re-download Overpass and boundary files")
    args = ap.parse_args()

    print("Loading NOAA ...", file=sys.stderr)
    noaa = noaa_features(load_json(NOAA_FILE))

    print("Loading OSM ...", file=sys.stderr)
    osm_path = fetch(OVERPASS_URL, os.path.join(CACHE, "overpass.json"),
                     data=("data=" + urllib.request.quote(OVERPASS_QUERY)).encode(), refresh=args.refresh)
    osm_raw = load_json(osm_path)
    osm = osm_features(osm_raw)
    osm_total = len(osm)

    print("Loading boundaries ...", file=sys.stderr)
    countries = RegionIndex(load_json(fetch(NE_BASE + NE_COUNTRIES, os.path.join(CACHE, NE_COUNTRIES), refresh=args.refresh)),
                            lambda p: (p.get("ISO_A2_EH") if p.get("ISO_A2_EH") != "-99" else None)
                            or (p.get("ISO_A2") if p.get("ISO_A2") != "-99" else None))
    states = RegionIndex(load_json(fetch(NE_BASE + NE_STATES, os.path.join(CACHE, NE_STATES), refresh=args.refresh)),
                         lambda p: p.get("postal"))

    print("Reverse geocoding OSM points ...", file=sys.stderr)
    for it in osm:
        c = countries.lookup(it["lon"], it["lat"])
        if c:
            it["props"]["country"] = c
        if c == "US":
            s = states.lookup(it["lon"], it["lat"])
            if s:
                it["props"]["state"] = s

    osm, osm_self_dups = dedup_osm(osm)
    osm, osm_merged = dedup_against_noaa(noaa, osm)

    features = []
    for it in noaa + osm:
        features.append({
            "type": "Feature",
            "properties": it["props"],
            "geometry": {"type": "Point", "coordinates": [round(it["lon"], 5), round(it["lat"], 5)]},
        })
    features.sort(key=lambda f: (f["properties"]["source"], f["properties"].get("name") or "~"))

    fc = {
        "type": "FeatureCollection",
        "name": "hot_springs",
        "attribution": "NOAA/NGDC Thermal Springs List (public domain); (c) OpenStreetMap contributors, ODbL 1.0",
        "generated_from": {
            "osm_timestamp": osm_raw.get("osm3s", {}).get("timestamp_osm_base"),
            "noaa_file": os.path.basename(NOAA_FILE),
        },
        "features": features,
    }
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump(fc, f, ensure_ascii=False, separators=(",", ":"))

    n_osm = sum(1 for f in features if f["properties"]["source"] == "osm")
    n_temp = sum(1 for f in features if "temp_c" in f["properties"])
    n_us = sum(1 for f in features if f["properties"].get("country") == "US")
    print(f"NOAA springs:                 {len(noaa)}")
    print(f"OSM elements fetched:         {osm_total}")
    print(f"  OSM-vs-OSM duplicates:      -{osm_self_dups}")
    print(f"  merged into NOAA (<{DEDUP_NOAA_M:.0f} m): -{osm_merged}")
    print(f"OSM springs kept:             {n_osm}")
    print(f"TOTAL features:               {len(features)}  (US: {n_us}, with temperature: {n_temp})")
    print(f"Wrote {OUT_FILE} ({os.path.getsize(OUT_FILE) / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
