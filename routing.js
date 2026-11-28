// ===============================================================
// RIVISION – Routing um Gefahrenflächen herum (openrouteservice)
// ===============================================================
import L from 'leaflet';

// ---------------------------------------------------------------
// Konfiguration
// ---------------------------------------------------------------
// '/ors' leitet Vite an http://localhost:8080 weiter (vite.config.js)
const ORS_URL = '/ors/v2/directions';

// Gefahrenzonen aus dem Backend (darf vorerst fehlen)
const HAZARD_URL = '/api/hazards';

const COLORS = {
    flood: '#3b82f6',   // blau
    danger: '#ef4444',  // rot
    best: '#22c55e',    // grün
    other: '#9ca3af',   // grau
    start: '#3b82f6',
    goal: '#f59e0b'
};

// ---------------------------------------------------------------
// Zustand
// ---------------------------------------------------------------
let map;
let mode = null;                 // 'start' | 'goal' | null
let startMarker = null;
const goalMarkers = [];
let routeCalculated = false;     // wurde für die aktuellen Punkte schon gerechnet?

const sources = {
    flood:  { layer: null, polygons: [] },
    danger: { layer: null, polygons: [] }
};

const routeLayer = L.layerGroup();
const el = id => document.getElementById(id);

// ---------------------------------------------------------------
// Einstieg – wird von script.js mit der Karte aufgerufen
// ---------------------------------------------------------------
export function initRouting(leafletMap) {
    map = leafletMap;
    routeLayer.addTo(map);

    // Buttons
    el('btn-start').addEventListener('click', () => setMode('start'));
    el('btn-goal').addEventListener('click', () => setMode('goal'));
    el('btn-route').addEventListener('click', calculateRoutes);
    el('btn-reset').addEventListener('click', reset);

    // Layer-Checkboxen (nur Anzeige – gesperrt bleibt gesperrt)
    bindToggle('toggle-flood',  () => sources.flood.layer);
    bindToggle('toggle-danger', () => sources.danger.layer);
    bindToggle('toggle-route',  () => routeLayer);

    map.on('click', e => {
        if (mode === 'start') setStart(e.latlng);
        if (mode === 'goal') addGoal(e.latlng);
        setMode(null);
    });

    // Flood kommt NICHT beim Start, sondern als Antwort auf "Submit view"
    // (siehe setFloodData). Danger zones darf fehlen.
    loadSource('danger', HAZARD_URL, COLORS.danger, { optional: true });
    updateBlockedInfo();
}

// ---------------------------------------------------------------
// Flutdaten vom Backend übernehmen (Antwort auf "Submit view")
// Gibt die Anzahl der Sperrpolygone zurück.
// ---------------------------------------------------------------
export function setFloodData(geojson) {
    const count = applySource('flood', geojson, COLORS.flood);

    // Alte Routen passen nicht mehr zu den neuen Flutdaten
    clearRoute();
    if (startMarker && goalMarkers.length) {
        setStatus(`Flood data updated (${count} area${count === 1 ? '' : 's'}). Recalculate the route.`, 'warn');
    }
    return count;
}

function bindToggle(id, getLayer) {
    const box = el(id);
    if (!box) return;
    box.addEventListener('change', () => {
        const layer = getLayer();
        if (!layer) return;
        box.checked ? layer.addTo(map) : map.removeLayer(layer);
    });
}

// ---------------------------------------------------------------
// GeoJSON laden → Layer anzeigen + Sperrpolygone sammeln
// ---------------------------------------------------------------
async function loadSource(name, url, color, { optional = false } = {}) {
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        applySource(name, await res.json(), color);
    } catch (err) {
        if (optional) {
            console.info(`${name} nicht verfügbar (${err.message}) – wird übersprungen.`);
        } else {
            console.error(`${name} konnte nicht geladen werden:`, err);
            setStatus(`Could not load the ${name} layer. Check the browser console.`, 'error');
        }
    }
}

// GeoJSON anzeigen und Sperrpolygone übernehmen (ersetzt vorherige Daten)
function applySource(name, geojson, color) {
    if (!looksLikeWgs84(geojson)) {
        console.error(`${name}: Koordinaten außerhalb von ±180/±90 – vermutlich UTM o. Ä.`);
        throw new Error(`${name}: coordinates are not WGS84 (lng/lat)`);
    }

    // Alten Layer dieser Quelle entfernen
    if (sources[name].layer) map.removeLayer(sources[name].layer);

    const { polygons, skipped } = collectBlockingPolygons(geojson);
    sources[name].polygons = polygons;
    if (skipped) console.warn(`${name}: ${skipped} Feature(s) ohne Fläche (Punkt/Linie) übersprungen.`);

    const layer = L.geoJSON(geojson, {
        style: f => ({
            color,
            weight: 1.5,
            fillOpacity: isBlocking(f) ? 0.35 : 0.1,
            dashArray: isBlocking(f) ? null : '4 4'
        }),
        onEachFeature: (f, lyr) => {
            const p = f.properties ?? {};
            lyr.bindPopup(
                `<b>${p.label ?? p.name ?? name}</b><br>` +
                (p.category ? `Category: ${p.category}<br>` : '') +
                (isBlocking(f) ? 'Blocked for routing' : 'Warning only')
            );
        }
    });

    sources[name].layer = layer;
    const box = el(name === 'flood' ? 'toggle-flood' : 'toggle-danger');
    if (!box || box.checked) layer.addTo(map);

    console.log(`${name}: ${polygons.length} Sperrpolygon(e) geladen.`);
    updateBlockedInfo();
    return polygons.length;
}

// Ohne Feld "blocking" zählt jede Fläche als Sperre (sicherer Default)
function isBlocking(feature) {
    return feature.properties?.blocking !== false;
}

function collectBlockingPolygons(geojson) {
    const features = geojson.type === 'FeatureCollection' ? geojson.features
                   : geojson.type === 'Feature' ? [geojson]
                   : [{ type: 'Feature', properties: {}, geometry: geojson }];
    const polygons = [];
    let skipped = 0;

    for (const f of features) {
        if (!f.geometry || !isBlocking(f)) continue;
        const g = f.geometry;
        if (g.type === 'Polygon') polygons.push(g.coordinates);
        else if (g.type === 'MultiPolygon') polygons.push(...g.coordinates);
        else skipped++;
    }
    return { polygons, skipped };
}

function allBlockingPolygons() {
    return [...sources.flood.polygons, ...sources.danger.polygons];
}

function updateBlockedInfo() {
    const n = allBlockingPolygons().length;
    setStatus(n ? `${n} blocked area${n === 1 ? '' : 's'} will be avoided.` : 'No flood data yet. Run a simulation first.');
}

// Grobe Prüfung: GeoJSON muss lng/lat in Grad sein
function looksLikeWgs84(geojson) {
    let ok = true;
    const check = c => {
        if (typeof c[0] === 'number') {
            if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) ok = false;
        } else c.forEach(check);
    };
    const features = geojson.features ?? [geojson];
    for (const f of features.slice(0, 20)) {
        const g = f.geometry ?? f;
        if (g?.coordinates) check(g.coordinates);
    }
    return ok;
}

// ---------------------------------------------------------------
// Start / Ziele setzen
// ---------------------------------------------------------------
function setMode(next) {
    mode = next;
    map.getContainer().style.cursor = next ? 'crosshair' : '';
    el('btn-start').classList.toggle('active', next === 'start');
    el('btn-goal').classList.toggle('active', next === 'goal');
    if (next === 'start') setStatus('Click the map to place the start point.', 'active');
    if (next === 'goal') setStatus('Click the map to add a destination.', 'active');
}

function setStart(latlng) {
    // Neuer Start nach einer fertigen Route = neue Route:
    // alte Linien, Ergebnisse und Ziele verschwinden
    if (routeCalculated) {
        clearGoals();
    }
    clearRoute();

    if (startMarker) map.removeLayer(startMarker);
    startMarker = L.circleMarker(latlng, {
        radius: 8, color: '#fff', weight: 2, fillColor: COLORS.start, fillOpacity: 1
    }).bindTooltip('Start').addTo(map);
    warnIfBlocked(latlng, 'Start');
}

function addGoal(latlng) {
    // Alte Route passt nicht mehr zu den geänderten Zielen
    clearRoute();

    const nr = goalMarkers.length + 1;
    const marker = L.circleMarker(latlng, {
        radius: 8, color: '#fff', weight: 2, fillColor: COLORS.goal, fillOpacity: 1
    }).bindTooltip(`Destination ${nr}`).addTo(map);
    goalMarkers.push(marker);
    warnIfBlocked(latlng, `Destination ${nr}`);
}

// ---------------------------------------------------------------
// Routing: eine Anfrage pro Ziel, die schnellste sichere Route gewinnt
// ---------------------------------------------------------------
async function calculateRoutes() {
    if (!startMarker || goalMarkers.length === 0) {
        setStatus('Place a start point and at least one destination.', 'warn');
        return;
    }

    clearRoute();
    setStatus('Calculating routes…', 'active');
    el('btn-route').disabled = true;

    const profile = el('profile').value;
    const start = startMarker.getLatLng();
    const polygons = allBlockingPolygons();
    const avoid = polygons.length ? { type: 'MultiPolygon', coordinates: polygons } : null;

    const results = await Promise.all(goalMarkers.map(async (m, i) => {
        const goal = m.getLatLng();
        const body = {
            coordinates: [[start.lng, start.lat], [goal.lng, goal.lat]], // [lng, lat]!
            ...(avoid && { options: { avoid_polygons: avoid } })
        };

        try {
            const res = await fetch(`${ORS_URL}/${profile}/geojson`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error?.message ?? 'HTTP ' + res.status);

            const feature = data.features[0];
            return { nr: i + 1, feature, summary: feature.properties.summary };
        } catch (err) {
            console.warn(`Keine Route zu Ziel ${i + 1}:`, err.message);
            return { nr: i + 1, error: err.message };
        }
    }));

    el('btn-route').disabled = false;
    showResults(results);
    routeCalculated = true;
}

function showResults(results) {
    const ok = results.filter(r => !r.error);
    const best = ok.reduce((a, b) => (!a || b.summary.duration < a.summary.duration ? b : a), null);

    for (const r of ok) {
        if (r === best) continue;
        L.geoJSON(r.feature, { style: { color: COLORS.other, weight: 4, opacity: 0.8 } }).addTo(routeLayer);
    }
    if (best) {
        L.geoJSON(best.feature, { style: { color: COLORS.best, weight: 6 } }).addTo(routeLayer);
        el('toggle-route').checked = true;
        if (!map.hasLayer(routeLayer)) routeLayer.addTo(map);
    }

    el('route-results').innerHTML = results.map(r => {
        if (r.error) {
            return `<li class="route-item route-fail"><span class="r-name">Destination ${r.nr}</span>` +
                   `<span class="r-meta">No safe route</span></li>`;
        }
        const km = (r.summary.distance / 1000).toFixed(1);
        const isBest = r === best;
        return `<li class="route-item${isBest ? ' route-best' : ''}"><span class="r-name">Destination ${r.nr}</span>` +
               `<span class="r-meta">${km} km · ${formatDuration(r.summary.duration)}</span>` +
               (isBest ? '<span class="badge">Fastest</span>' : '') + '</li>';
    }).join('');

    setStatus(best ? `Fastest safe route: destination ${best.nr}.` : 'No safe route found. All destinations are cut off by blocked areas.', best ? 'ok' : 'error');
}

// ---------------------------------------------------------------
// Zurücksetzen
// ---------------------------------------------------------------
function reset() {
    if (startMarker) map.removeLayer(startMarker);
    startMarker = null;
    clearGoals();
    clearRoute();
    setMode(null);
    updateBlockedInfo();
}

// Nur die gezeichnete Route + Ergebnisliste entfernen
function clearRoute() {
    routeLayer.clearLayers();
    el('route-results').innerHTML = '';
    routeCalculated = false;
}

// Alle Ziel-Marker entfernen
function clearGoals() {
    goalMarkers.forEach(m => map.removeLayer(m));
    goalMarkers.length = 0;
}

// ---------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------
// kind: '' | 'active' | 'ok' | 'warn' | 'error' → Farbe/Symbol per CSS
function setStatus(text, kind = '') {
    const box = el('route-status');
    box.textContent = text;
    box.dataset.kind = kind;
}

// 3125 s → "52 min", 6240 s → "1 h 44 min"
function formatDuration(seconds) {
    const min = Math.round(seconds / 60);
    if (min < 60) return `${min} min`;
    return `${Math.floor(min / 60)} h ${min % 60} min`;
}

// Liegt Start/Ziel in einer Sperrfläche? Dann findet ORS keine Route.
function warnIfBlocked(latlng, name) {
    const p = [latlng.lng, latlng.lat];
    if (allBlockingPolygons().some(poly => pointInPolygon(p, poly))) {
        setStatus(`${name} is inside a blocked area. Move it to dry ground.`, 'error');
    }
}

// Ray-Casting: ungerade Anzahl Randschnitte = innen.
// poly[0] = äußerer Ring, poly[1..] = Löcher.
function pointInPolygon([x, y], poly) {
    const inRing = ring => {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    };
    return inRing(poly[0]) && !poly.slice(1).some(inRing);
}