// Hot Spring Finder — app.js
// Static, no build step. MapLibre GL JS renders ~10k points as a WebGL circle
// layer; all filtering is done with MapLibre filter expressions (fast) and
// mirrored in JS only to count visible springs.

// ---------------------------------------------------------------- theme --
(function () {
  if (localStorage.getItem("theme") === "dark") document.body.classList.add("dark");
})();
document.getElementById("theme-toggle").addEventListener("click", function () {
  var isDark = document.body.classList.toggle("dark");
  localStorage.setItem("theme", isDark ? "dark" : "light");
});

// ----------------------------------------------------------------- utils --
var mobileQuery = window.matchMedia("(max-width: 900px)");
function isMobile() { return mobileQuery.matches; }

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function haversineMi(lon1, lat1, lon2, lat2) {
  var R = 3958.8;
  var p1 = (lat1 * Math.PI) / 180, p2 = (lat2 * Math.PI) / 180;
  var dp = p2 - p1, dl = ((lon2 - lon1) * Math.PI) / 180;
  var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

var stateNames = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
var regionNames = null;
try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) { /* older browser */ }
function countryName(code) {
  if (!code) return "";
  if (regionNames) { try { return regionNames.of(code) || code; } catch (e) { return code; } }
  return code;
}

// ------------------------------------------------------------------ data --
var SOURCE_LABEL = { noaa: "NOAA/NGDC", osm: "OpenStreetMap" };
var CLASS_LABEL = { W: "Warm", H: "Hot", B: "Boiling" };

function springName(p) {
  return p.name || (p.kind === "bath" ? "Hot spring bath" : "Hot Spring");
}

function hasTemp(p) { return typeof p.temp_f === "number"; }
function tempUnknown(p) { return !hasTemp(p) && !p.temp_class; }

function tempText(p) {
  if (hasTemp(p)) return p.temp_f + " °F / " + p.temp_c + " °C";
  if (p.temp_class) return CLASS_LABEL[p.temp_class] + " (no measurement)";
  return "Unknown";
}

function locationText(p) {
  var parts = [];
  if (p.state && stateNames[p.state]) parts.push(stateNames[p.state]);
  if (p.country) parts.push(p.country === "US" ? "USA" : countryName(p.country));
  return parts.join(", ");
}

function displayName(p) {
  var n = esc(springName(p));
  if (p.name_en) n += ' <span class="name-en">(' + esc(p.name_en) + ")</span>";
  return n;
}

// Compact popup (hover on desktop, tap on mobile)
function buildPopupHTML(p) {
  var html = "<strong>" + displayName(p) + "</strong>";
  html += "<br><b>Temperature:</b> " + esc(tempText(p));
  var loc = locationText(p);
  if (loc) html += "<br>" + esc(loc);
  if (p.fee) html += "<br><b>Fee:</b> " + esc(p.fee);
  return html;
}

// Full details (sidebar / bottom sheet)
function buildDetailsHTML(p, coords, distanceMi) {
  var rows = [];
  rows.push(["Temperature", esc(tempText(p))]);
  rows.push(["Type", p.kind === "bath" ? "Bath / onsen (developed)" : "Natural spring"]);
  var loc = locationText(p);
  if (loc) rows.push(["Location", esc(loc)]);
  if (typeof distanceMi === "number") {
    rows.push(["Distance", distanceMi.toFixed(1) + " mi (" + (distanceMi * 1.609).toFixed(1) + " km)"]);
  }
  if (p.fee) rows.push(["Fee", esc(p.fee)]);
  if (p.opening_hours) rows.push(["Hours", esc(p.opening_hours)]);
  if (p.website) {
    var url = /^https?:\/\//i.test(p.website) ? p.website : "http://" + p.website;
    rows.push(["Website", '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(p.website.replace(/^https?:\/\//i, "").replace(/\/$/, "")) + "</a>"]);
  }
  if (p.wikipedia) {
    var m = /^([a-z\-]+):(.+)$/.exec(p.wikipedia);
    var wurl = m ? "https://" + m[1] + ".wikipedia.org/wiki/" + encodeURIComponent(m[2].replace(/ /g, "_")) : null;
    rows.push(["Wikipedia", wurl ? '<a href="' + esc(wurl) + '" target="_blank" rel="noopener">' + esc(m[2]) + "</a>" : esc(p.wikipedia)]);
  }
  if (p.usgs_quad) rows.push(["USGS quad", esc(p.usgs_quad)]);
  var src = SOURCE_LABEL[p.source] || p.source;
  if (p.osm_id) {
    src += (p.source === "noaa" ? " + " : " ") +
      '<a href="https://www.openstreetmap.org/' + esc(p.osm_id) + '" target="_blank" rel="noopener">OSM ' + esc(p.osm_id) + "</a>";
  }
  rows.push(["Source", src]);
  rows.push(["Coordinates", coords[1].toFixed(4) + ", " + coords[0].toFixed(4)]);

  var html = '<div class="spring-meta">';
  rows.forEach(function (r) { html += "<div><b>" + r[0] + ":</b> " + r[1] + "</div>"; });
  return html + "</div>";
}

// ------------------------------------------------------------------- map --
var STREET_STYLE = "https://tiles.openfreemap.org/styles/liberty";
var SATELLITE_STYLE = {
  version: 8,
  sources: {
    satellite: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      attribution: "Tiles &copy; Esri &mdash; Source: Esri, NASA, USGS",
    },
  },
  layers: [{ id: "satellite", type: "raster", source: "satellite" }],
};
var HOME = { center: [-100, 39], zoom: isMobile() ? 2.6 : 4 };

var map = new maplibregl.Map({
  container: "map",
  style: STREET_STYLE,
  center: HOME.center,
  zoom: HOME.zoom,
  attributionControl: {
    compact: isMobile(),
    customAttribution: 'Springs: NOAA/NGDC &middot; &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors (ODbL)',
  },
});
map.addControl(new maplibregl.NavigationControl(), "top-left");

// Layer switcher control
function LayerSwitcher() {}
LayerSwitcher.prototype.onAdd = function (map) {
  this._container = document.createElement("div");
  this._container.className = "maplibregl-ctrl layer-switcher";
  var streetBtn = document.createElement("button");
  streetBtn.textContent = "Street";
  streetBtn.className = "layer-btn active";
  var satBtn = document.createElement("button");
  satBtn.textContent = "Satellite";
  satBtn.className = "layer-btn";
  streetBtn.addEventListener("click", function () {
    map.setStyle(STREET_STYLE);
    streetBtn.classList.add("active");
    satBtn.classList.remove("active");
  });
  satBtn.addEventListener("click", function () {
    map.setStyle(SATELLITE_STYLE);
    satBtn.classList.add("active");
    streetBtn.classList.remove("active");
  });
  this._container.appendChild(streetBtn);
  this._container.appendChild(satBtn);
  return this._container;
};
LayerSwitcher.prototype.onRemove = function () { this._container.remove(); };
map.addControl(new LayerSwitcher(), "top-right");

// ----------------------------------------------------------------- state --
var allFeatures = [];
var byId = {};
var geojsonData = null;
var currentFilter = null;
var currentPopup = null;
var hoveredId = null;
var selectedId = null;

var filterState = {
  unit: "temp_f",
  min: 32, max: 212,
  codes: ["W", "H", "B"],
  sources: ["noaa", "osm"],
  showUnknown: true,
  ids: null, // array of spring ids from search / near-me, or null
};

var UNKNOWN_EXPR = ["all", ["!", ["has", "temp_f"]], ["!", ["has", "temp_class"]]];

function addSpringsLayer() {
  if (!geojsonData || map.getSource("hot-springs")) return;
  map.addSource("hot-springs", { type: "geojson", data: geojsonData, generateId: true });
  map.addLayer({
    id: "hot-springs",
    type: "circle",
    source: "hot-springs",
    paint: {
      "circle-radius": [
        "interpolate", ["linear"], ["zoom"],
        2, ["case", ["boolean", ["feature-state", "hover"], false], 6, 3],
        8, ["case", ["boolean", ["feature-state", "hover"], false], 9, 6],
      ],
      "circle-color": [
        "case",
        UNKNOWN_EXPR, "#4caf50",
        ["==", ["get", "temp_class"], "W"], "#67a9cf",
        ["==", ["get", "temp_class"], "H"], "#ef8a62",
        ["==", ["get", "temp_class"], "B"], "#b2182b",
        ["interpolate", ["linear"], ["to-number", ["get", "temp_f"], 100],
          50, "#2166ac", 90, "#67a9cf", 120, "#f7f7f7", 150, "#ef8a62", 200, "#b2182b"],
      ],
      "circle-stroke-color": ["case", ["boolean", ["feature-state", "hover"], false], "#fff", "rgba(0,0,0,0.3)"],
      "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 2.5, 1],
      "circle-opacity": 0.9,
    },
  });
  if (currentFilter) map.setFilter("hot-springs", currentFilter);
}

// Fetch the data immediately (in parallel with the map style); add the layer
// once both are ready (see style.load below).
var styleReady = false;
fetch("hot_springs.geojson")
  .then(function (r) { return r.json(); })
  .then(function (data) {
    geojsonData = data;
    allFeatures = data.features;
    allFeatures.forEach(function (f) { byId[f.properties.id] = f; });
    if (styleReady) addSpringsLayer();
    applyFilters();
  })
  .catch(function () {
    document.getElementById("search-results").innerHTML = "<div>Could not load spring data.</div>";
  });

// Fires once the base style is parsed, and again after every setStyle()
// (Street <-> Satellite), so the springs layer is (re)added in both cases.
map.on("style.load", function () {
  styleReady = true;
  addSpringsLayer();
});

// --------------------------------------------------------------- filters --
function setMapFilter(filter) {
  currentFilter = filter;
  if (map.getLayer("hot-springs")) map.setFilter("hot-springs", filter);
}

function buildFilterExpr() {
  var s = filterState;
  var tempAny = ["any",
    ["all", ["has", s.unit], [">=", ["to-number", ["get", s.unit]], s.min], ["<=", ["to-number", ["get", s.unit]], s.max]],
    ["in", ["coalesce", ["get", "temp_class"], ""], ["literal", s.codes]],
  ];
  if (s.showUnknown) tempAny.push(UNKNOWN_EXPR);
  var expr = ["all", ["in", ["get", "source"], ["literal", s.sources]], tempAny];
  if (s.ids) expr.push(["in", ["get", "id"], ["literal", s.ids]]);
  return expr;
}

// JS mirror of buildFilterExpr, used for the visible count
function passesFilter(p, idSet) {
  var s = filterState;
  if (s.sources.indexOf(p.source) < 0) return false;
  if (idSet && !idSet[p.id]) return false;
  if (hasTemp(p)) {
    var v = p[s.unit];
    if (v >= s.min && v <= s.max) return true;
  }
  if (p.temp_class && s.codes.indexOf(p.temp_class) >= 0) return true;
  if (tempUnknown(p) && s.showUnknown) return true;
  return false;
}

function applyFilters() {
  setMapFilter(buildFilterExpr());
  var idSet = null;
  if (filterState.ids) {
    idSet = {};
    filterState.ids.forEach(function (id) { idSet[id] = true; });
  }
  var n = 0;
  for (var i = 0; i < allFeatures.length; i++) {
    if (passesFilter(allFeatures[i].properties, idSet)) n++;
  }
  var text = allFeatures.length ? n.toLocaleString() + " of " + allFeatures.length.toLocaleString() + " springs" : "";
  document.querySelectorAll(".result-count").forEach(function (el) { el.textContent = text; });
}

// ----------------------------------------------------- hover / selection --
function setHover(id, on) {
  if (id === null || id === undefined) return;
  map.setFeatureState({ source: "hot-springs", id: id }, { hover: on });
}

map.on("mousemove", "hot-springs", function (e) {
  if (!e.features.length) return;
  map.getCanvas().style.cursor = "pointer";
  var feature = e.features[0];
  if (hoveredId !== null && hoveredId !== feature.id && hoveredId !== selectedId) setHover(hoveredId, false);
  hoveredId = feature.id;
  setHover(hoveredId, true);
  if (isMobile()) return; // no hover popups on touch layouts
  if (currentPopup) currentPopup.remove();
  currentPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false })
    .setLngLat(feature.geometry.coordinates.slice())
    .setHTML(buildPopupHTML(feature.properties))
    .addTo(map);
});

map.on("mouseleave", "hot-springs", function () {
  map.getCanvas().style.cursor = "";
  if (hoveredId !== null && hoveredId !== selectedId) setHover(hoveredId, false);
  hoveredId = null;
  if (currentPopup && !currentPopup.options.closeButton) {
    currentPopup.remove();
    currentPopup = null;
  }
});

map.on("click", function () {
  if (selectedId !== null) {
    setHover(selectedId, false);
    selectedId = null;
  }
});

map.on("click", "hot-springs", function (e) {
  if (!e.features || !e.features.length) return;
  var feature = e.features[0];
  if (selectedId !== null && selectedId !== feature.id) setHover(selectedId, false);
  selectedId = feature.id;
  setHover(selectedId, true);
  showDetails(feature);
  if (isMobile()) {
    if (currentPopup) currentPopup.remove();
    currentPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, offset: 8 })
      .setLngLat(feature.geometry.coordinates.slice())
      .setHTML(buildPopupHTML(feature.properties) +
        '<br><a href="#" class="popup-details" data-id="' + esc(feature.properties.id) + '">Details</a>')
      .addTo(map);
  }
});

document.addEventListener("click", function (e) {
  var a = e.target.closest(".popup-details");
  if (!a) return;
  e.preventDefault();
  var f = byId[a.getAttribute("data-id")];
  if (f) { showDetails(f); openSheet(); }
});

function showDetails(feature, distanceMi) {
  var p = feature.properties;
  var coords = feature.geometry.coordinates;
  document.getElementById("search-results").innerHTML =
    '<ul class="result-list"><li>' +
    '<span class="result-title">' + displayName(p) + "</span>" +
    buildDetailsHTML(p, coords, distanceMi) + "</li></ul>";
}

// ---------------------------------------------------------------- search --
var MAX_RESULTS = 60;

function renderResultList(items, note) {
  // items: [{feature, distanceMi}]
  var html = note ? '<div class="results-note">' + note + "</div>" : "";
  html += '<ul class="result-list">';
  items.forEach(function (it) {
    var p = it.feature.properties;
    html += '<li><a href="#" class="result-title result-link" data-id="' + esc(p.id) + '">' + displayName(p) + "</a>" +
      buildDetailsHTML(p, it.feature.geometry.coordinates, it.distanceMi) + "</li>";
  });
  return html + "</ul>";
}

document.getElementById("search-results").addEventListener("click", function (e) {
  var a = e.target.closest(".result-link");
  if (!a) return;
  e.preventDefault();
  focusSpring(a.getAttribute("data-id"));
});

function fitToFeatures(features, padding) {
  if (!features.length) return;
  if (features.length === 1) {
    map.flyTo({ center: features[0].geometry.coordinates, zoom: 11 });
    return;
  }
  var c0 = features[0].geometry.coordinates;
  var bounds = new maplibregl.LngLatBounds(c0, c0);
  features.forEach(function (f) { bounds.extend(f.geometry.coordinates); });
  map.fitBounds(bounds, { padding: padding || 60, maxZoom: 12 });
}

function doSearch() {
  var query = document.getElementById("search").value.trim().toLowerCase();
  var resultsDiv = document.getElementById("search-results");
  if (!query) {
    resultsDiv.innerHTML = "";
    filterState.ids = null;
    applyFilters();
    return;
  }
  var matches = allFeatures.filter(function (f) {
    var p = f.properties;
    return (p.name && p.name.toLowerCase().indexOf(query) >= 0) ||
      (p.name_en && p.name_en.toLowerCase().indexOf(query) >= 0);
  });
  if (!matches.length) {
    resultsDiv.innerHTML = "<div>No matches found.</div>";
    filterState.ids = ["__none__"];
    applyFilters();
    return;
  }
  filterState.ids = matches.map(function (f) { return f.properties.id; });
  applyFilters();
  fitToFeatures(matches, isMobile() ? 40 : 60);
  var shown = matches.slice(0, MAX_RESULTS).map(function (f) { return { feature: f }; });
  var note = matches.length > MAX_RESULTS
    ? "Showing first " + MAX_RESULTS + " of " + matches.length.toLocaleString() + " matches. Narrow the search or zoom the map."
    : matches.length + (matches.length === 1 ? " match" : " matches");
  resultsDiv.innerHTML = renderResultList(shown, note);
  resultsDiv.scrollTop = 0;
}

window.focusSpring = function (id) {
  var feature = byId[id];
  if (!feature) return;
  var coords = feature.geometry.coordinates;
  if (isMobile()) closeSheet();
  map.flyTo({ center: coords, zoom: 12 });
  map.once("moveend", function () {
    if (currentPopup) currentPopup.remove();
    currentPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, offset: 8 })
      .setLngLat(coords)
      .setHTML(buildPopupHTML(feature.properties))
      .addTo(map);
  });
};

function resetMapView() {
  map.flyTo({ center: HOME.center, zoom: HOME.zoom });
}

document.getElementById("search-btn").addEventListener("click", doSearch);
document.getElementById("search").addEventListener("keydown", function (e) {
  if (e.key === "Enter") { doSearch(); e.target.blur(); }
});

var searchInput = document.getElementById("search");
var clearBtn = document.getElementById("search-clear");
searchInput.addEventListener("input", function () {
  clearBtn.style.display = searchInput.value.length > 0 ? "block" : "none";
});
clearBtn.addEventListener("click", function () {
  searchInput.value = "";
  clearBtn.style.display = "none";
  doSearch();
  resetMapView();
  searchInput.focus();
});

// --------------------------------------------------------------- near me --
var userLocMarker = null;
var userLoc = null;
var watching = false;

function updateUserDot(pos) {
  userLoc = [pos.coords.longitude, pos.coords.latitude];
  if (userLocMarker) {
    userLocMarker.setLngLat(userLoc);
  } else {
    var dot = document.createElement("div");
    dot.className = "user-location-dot";
    userLocMarker = new maplibregl.Marker({ element: dot }).setLngLat(userLoc).addTo(map);
  }
}

function startLocationWatch() {
  if (watching || !navigator.geolocation) return;
  watching = true;
  navigator.geolocation.watchPosition(updateUserDot, function () {}, { enableHighAccuracy: true });
}

// Show the blue dot without prompting: only if permission was already granted
// (or the Permissions API is unavailable, where the old always-on behaviour stays).
if (navigator.geolocation) {
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: "geolocation" }).then(function (st) {
      if (st.state === "granted") startLocationWatch();
    }).catch(startLocationWatch);
  } else {
    startLocationWatch();
  }
}

function nearMe() {
  var resultsDiv = document.getElementById("search-results");
  if (!navigator.geolocation) {
    resultsDiv.innerHTML = "<div>Geolocation is not supported by this browser.</div>";
    return;
  }
  resultsDiv.innerHTML = "<div>Finding your location…</div>";
  openSheet();
  navigator.geolocation.getCurrentPosition(function (pos) {
    updateUserDot(pos);
    startLocationWatch();
    var lon = pos.coords.longitude, lat = pos.coords.latitude;
    var ranked = allFeatures.map(function (f) {
      var c = f.geometry.coordinates;
      return { feature: f, distanceMi: haversineMi(lon, lat, c[0], c[1]) };
    });
    ranked.sort(function (a, b) { return a.distanceMi - b.distanceMi; });
    var nearest = ranked.slice(0, 10);
    searchInput.value = "";
    clearBtn.style.display = "none";
    filterState.ids = nearest.map(function (it) { return it.feature.properties.id; });
    applyFilters();
    var bounds = new maplibregl.LngLatBounds(userLoc, userLoc);
    nearest.forEach(function (it) { bounds.extend(it.feature.geometry.coordinates); });
    map.fitBounds(bounds, { padding: isMobile() ? 40 : 60, maxZoom: 12 });
    resultsDiv.innerHTML = renderResultList(nearest, "10 springs nearest to you");
    resultsDiv.scrollTop = 0;
  }, function (err) {
    resultsDiv.innerHTML = "<div>Could not get your location" +
      (err && err.code === 1 ? " (permission denied)." : ".") + "</div>";
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}
document.getElementById("near-btn").addEventListener("click", nearMe);
document.getElementById("fab-near").addEventListener("click", nearMe);

// ------------------------------------------------------------- bottom sheet --
var sheet = document.getElementById("sheet");
var fabSheet = document.getElementById("fab-sheet");
function openSheet() {
  if (!isMobile()) return;
  sheet.classList.add("open");
  document.body.classList.add("sheet-open");
  fabSheet.setAttribute("aria-expanded", "true");
}
function closeSheet() {
  sheet.classList.remove("open");
  document.body.classList.remove("sheet-open");
  fabSheet.setAttribute("aria-expanded", "false");
}
fabSheet.addEventListener("click", openSheet);
document.getElementById("sheet-close").addEventListener("click", closeSheet);
// Swipe down on the handle closes the sheet
(function () {
  var startY = null;
  var header = document.querySelector(".sheet-header");
  header.addEventListener("touchstart", function (e) { startY = e.touches[0].clientY; }, { passive: true });
  header.addEventListener("touchend", function (e) {
    if (startY !== null && e.changedTouches[0].clientY - startY > 40) closeSheet();
    startY = null;
  });
})();
if (mobileQuery.addEventListener) {
  mobileQuery.addEventListener("change", function () {
    if (!isMobile()) closeSheet();
    map.resize();
  });
}

// ---------------------------------------------------------------- legend --
var legendEl = document.getElementById("legend");
document.getElementById("legend-header").addEventListener("click", function (e) {
  e.stopPropagation();
  legendEl.classList.toggle("collapsed");
});

// ---------------------------------------------------- temperature filter --
var rangeDisplay = document.getElementById("temp-range-display");

$("#temp-slider").ionRangeSlider({
  type: "double",
  grid: true,
  min: 32, max: 212, from: 32, to: 212,
  postfix: " °F",
  onStart: updateDisplay,
  onChange: function (val) {
    updateDisplay(val);
    filterState.min = val.from;
    filterState.max = val.to;
    applyFilters();
  },
});
var sliderInstance = $("#temp-slider").data("ionRangeSlider");

function updateDisplay(data) {
  var symbol = filterState.unit === "temp_c" ? "°C" : "°F";
  rangeDisplay.textContent = data.from + "–" + data.to + " " + symbol;
}

function readCheckboxes(name) {
  return Array.from(document.querySelectorAll('input[name="' + name + '"]:checked')).map(function (cb) { return cb.value; });
}

document.querySelectorAll('input[name="temp-unit"]').forEach(function (radio) {
  radio.addEventListener("change", function () {
    if (!radio.checked) return;
    var isC = radio.value === "temp_c";
    var curFrom = sliderInstance.result.from, curTo = sliderInstance.result.to;
    var newFrom = isC ? Math.round(((curFrom - 32) * 5) / 9) : Math.round((curFrom * 9) / 5 + 32);
    var newTo = isC ? Math.round(((curTo - 32) * 5) / 9) : Math.round((curTo * 9) / 5 + 32);
    filterState.unit = radio.value;
    sliderInstance.update({
      min: isC ? 0 : 32, max: isC ? 100 : 212,
      from: newFrom, to: newTo,
      postfix: isC ? " °C" : " °F",
    });
    filterState.min = sliderInstance.result.from;
    filterState.max = sliderInstance.result.to;
    updateDisplay(sliderInstance.result);
    applyFilters();
  });
});

document.querySelectorAll('input[name="temp-code"]').forEach(function (cb) {
  cb.addEventListener("change", function () {
    filterState.codes = readCheckboxes("temp-code");
    applyFilters();
  });
});
document.querySelectorAll('input[name="source"]').forEach(function (cb) {
  cb.addEventListener("change", function () {
    filterState.sources = readCheckboxes("source");
    applyFilters();
  });
});
document.getElementById("show-unknown").addEventListener("change", function (e) {
  filterState.showUnknown = e.target.checked;
  applyFilters();
});

document.getElementById("temp-reset-btn").addEventListener("click", function () {
  document.querySelector('input[name="temp-unit"][value="temp_f"]').checked = true;
  sliderInstance.update({ min: 32, max: 212, from: 32, to: 212, postfix: " °F", grid: true });
  document.querySelectorAll('input[name="temp-code"], input[name="source"], #show-unknown').forEach(function (cb) { cb.checked = true; });
  searchInput.value = "";
  clearBtn.style.display = "none";
  document.getElementById("search-results").innerHTML = "";
  filterState = { unit: "temp_f", min: 32, max: 212, codes: ["W", "H", "B"], sources: ["noaa", "osm"], showUnknown: true, ids: null };
  updateDisplay(sliderInstance.result);
  applyFilters();
  resetMapView();
});
