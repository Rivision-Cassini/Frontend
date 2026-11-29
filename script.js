
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import parseGeoraster from 'georaster';
import GeoRasterLayer from 'georaster-layer-for-leaflet';
import './style.css';
import { initRouting, setFloodData } from './routing.js';
import { initRoads, setRoadsFromSimulation } from './roads.js';
import { initParams, getScenario, peakMinutes, onParamsChange } from './params.js';
import { initTimeline, setTimelineFromSimulation } from './timeline.js';

const START_BOUNDS = [
    [48.96259, 6.10913],  // Südwest
    [50.95293, 8.51374]   // Nordost
];

const map = L.map('map').fitBounds(START_BOUNDS);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'basemap',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

L.control.scale({
    position: 'bottomright',
    metric: true,
    imperial: false
}).addTo(map);

const infoBox = document.getElementById('info-box');

//switch dark and light mode
const themeBtn = document.getElementById('theme-toggle');

function zeigeTheme() {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    themeBtn.setAttribute('aria-label', label);
    themeBtn.title = label;
}

themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch (e) {}
    zeigeTheme();
});

zeigeTheme();

initRouting(map);
initRoads(map);
initParams();
initTimeline(map);

const COG_URL =
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/36/Q/WD/2020/7/S2A_36QWD_20200701_0_L2A/TCI.tif';

function lonLatToTile(lon, lat, z) {
    const n = 2 ** z;
    const phi = lat * Math.PI / 180;
    const x = Math.floor((lon + 180) / 360 * n);
    const y = Math.floor((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2 * n);
    return { x, y };
}

function zeigeAusschnitt() {
    const c = map.getCenter();
    const z = map.getZoom();
    const b = map.getBounds();
    const tile = lonLatToTile(c.lng, c.lat, z);

    const ns = c.lat >= 0 ? 'N' : 'S';
    const ew = c.lng >= 0 ? 'E' : 'W';

    infoBox.textContent =
        `${Math.abs(c.lat).toFixed(5)}° ${ns}   ${Math.abs(c.lng).toFixed(5)}° ${ew}   Zoom ${z}`;
    infoBox.title =
        `Tile ${z}/${tile.x}/${tile.y}\n` +
        `NE ${b.getNorthEast().lat.toFixed(4)}, ${b.getNorthEast().lng.toFixed(4)}\n` +
        `SW ${b.getSouthWest().lat.toFixed(4)}, ${b.getSouthWest().lng.toFixed(4)}`;
}

map.on('moveend', zeigeAusschnitt);
zeigeAusschnitt(); 

parseGeoraster(COG_URL)
    .then(georaster => {
        console.log('GeoRaster geladen:', georaster);

        const layer = new GeoRasterLayer({
            georaster: georaster,
            opacity: 0.9,
            resolution: 128 
        });

        layer.addTo(map);
    })
    .catch(err => {
        console.error('Fehler beim Laden des COGs:', err);
        console.warn('Test-COG nicht geladen – Karte funktioniert trotzdem.');
    });

const VIEWPORT_URL = '/api/viewport';

const submitBtn = document.getElementById('btn-submit-view');
const submitStatus = document.getElementById('submit-status');

// Regionen mit Emulator im Backend (Ahr: Altenahr–Sinzig): dort antwortet
// /api/viewport in ~1 s, die Regler rechnen dann live beim Loslassen neu.
const EMULATOR_AREAS = [{ w: 6.96, s: 50.49, e: 7.26, n: 50.58 }];
let lastMethod = null;       // "emulator" | "simulation" der letzten Antwort
let running = null;          // AbortController der laufenden Anfrage
let runSeq = 0;              // nur das Ergebnis der neuesten Anfrage anzeigen

function inEmulatorArea() {
    const c = map.getCenter();
    return EMULATOR_AREAS.some(a => a.w <= c.lng && c.lng <= a.e && a.s <= c.lat && c.lat <= a.n);
}

async function runSimulation({ live = false } = {}) {
    const b = map.getBounds();
    const c = map.getCenter();

    const payload = {
        bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], // [West, Süd, Ost, Nord]
        center: [c.lng, c.lat],                                        // [lng, lat]
        zoom: map.getZoom(),
        ...getScenario(),                                              // Regler: inflow, roughness
        // live: immer Emulator (auch außerhalb des Trainingsbereichs, dann in_domain=false),
        // damit Loslassen eines Reglers nie eine minutenlange Simulation startet
        ...(live ? { mode: 'emulator' } : {})
    };

    running?.abort();                     // ältere Anfrage verwerfen
    const ctrl = new AbortController();
    running = ctrl;
    const seq = ++runSeq;
    const t0 = performance.now();

    submitBtn.disabled = !live;           // live: Button bleibt bedienbar
    submitStatus.textContent = live || inEmulatorArea() ? 'Updating flood map…' : 'Running simulation…';
    submitStatus.dataset.kind = 'active';

    try {
        const res = await fetch(VIEWPORT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: ctrl.signal
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);

        const data = await res.json();
        if (seq !== runSeq) return;       // inzwischen neuere Anfrage
        if (data?.type !== 'FeatureCollection' && data?.type !== 'Feature') {
            throw new Error('Response is not GeoJSON');
        }

        const sim = data.simulation ?? {};
        lastMethod = sim.method ?? 'simulation';
        const count = setFloodData(data);
        console.log('Flutdaten empfangen:', count, 'Fläche(n)', data);
    
        let roadsText = '';
        try {
            const s = await setRoadsFromSimulation(data);
            if (seq !== runSeq) return;
            if (s?.impassable_km != null) roadsText = ` ${Math.round(s.impassable_km)} km of roads impassable`;
            if (s?.cut_off_km > 0) roadsText += `${roadsText ? ' ·' : ''} ${Math.round(s.cut_off_km)} km cut off`;
            if (roadsText) roadsText += '.';
        } catch (err) {
            console.warn('Überflutete Straßen nicht geladen:', err);
        }

        const areas = `${count} flooded area${count === 1 ? '' : 's'} on the map.`;
        if (lastMethod === 'emulator') {
            const secs = sim.summary?.runtime_s ?? (performance.now() - t0) / 1000;
            const outside = sim.summary?.in_domain === false ? ' Outside the trained range – less reliable.' : '';
            submitStatus.textContent = `Emulator · ${secs.toFixed(1)} s · ${areas}${roadsText}${outside}`;
            submitStatus.dataset.kind = outside ? 'warn' : 'ok';
        } else {
            submitStatus.textContent = `Simulation complete. ${areas}${roadsText}`;
            submitStatus.dataset.kind = 'ok';
        }

        // Flutverlauf für den Zeitregler (Emulator: nur das Maximum)
        setTimelineFromSimulation(data, { startMin: peakMinutes() })
            .catch(err => console.warn('Flutverlauf nicht geladen:', err));
    } catch (err) {
        if (err.name === 'AbortError' || seq !== runSeq) return;   // von neuerer Anfrage abgelöst
        console.error('Simulation fehlgeschlagen:', err);
        submitStatus.textContent = `Simulation failed: ${err.message}. Check that the backend is running.`;
        submitStatus.dataset.kind = 'error';
    } finally {
        if (seq === runSeq) {
            submitBtn.disabled = false;
            running = null;
        }
    }
}

submitBtn.addEventListener('click', () => runSimulation());

// Regler live: nur wo der Emulator antwortet (Kartenmitte im Ahr-Gebiet, ~1 s).
// Sonst wäre jede Änderung eine Simulation von Minuten – dort bleibt es beim Button.
onParamsChange(() => {
    if (inEmulatorArea()) runSimulation({ live: true });
});