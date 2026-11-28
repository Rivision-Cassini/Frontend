// ---------------------------------------------------------------
// Imports (statt <script>-Tags von unpkg)
// ---------------------------------------------------------------
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import parseGeoraster from 'georaster';
import GeoRasterLayer from 'georaster-layer-for-leaflet';
import './style.css';
import { initRouting, setFloodData } from './routing.js';
import { initRoads, setRoadsFromSimulation } from './roads.js';

// ---------------------------------------------------------------
// Startansicht: Rheinland-Pfalz (dort liegt auch dein Routing-Graph)
// [Südwest], [Nordost] jeweils als [lat, lng]
// ---------------------------------------------------------------
const START_BOUNDS = [
    [48.96259, 6.10913],  // Südwest
    [50.95293, 8.51374]   // Nordost
];

const map = L.map('map').fitBounds(START_BOUNDS);

// Hintergrundkarte: OpenStreetMap, ohne API-Key.
// Den gedämpften Look (hell/dunkel) macht ein CSS-Filter auf der Klasse "basemap"
// (siehe style.css) – er wirkt nur auf diese Kacheln, nicht auf Flut, Routen oder COG.
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'basemap',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

// Maßstab unten rechts (nur metrisch)
L.control.scale({
    position: 'bottomright',
    metric: true,
    imperial: false
}).addTo(map);

const infoBox = document.getElementById('info-box');

// ---------------------------------------------------------------
// Light / Dark Mode umschalten
// (Startwert setzt das kleine Skript im <head> der index.html)
// ---------------------------------------------------------------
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

// Routing, Flood-Layer und Danger zones (siehe routing.js)
initRouting(map);
initRoads(map);   // überflutete Straßen (siehe roads.js)

// ---------------------------------------------------------------
// Test-COG: Sentinel-2 True-Color-Bild (Element84 / AWS Open Data)
// Öffentlich, CORS erlaubt, als COG abgelegt.
// ---------------------------------------------------------------
const COG_URL =
    'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/36/Q/WD/2020/7/S2A_36QWD_20200701_0_L2A/TCI.tif';

// ---------------------------------------------------------------
// Welche XYZ-Kachel liegt unter dem Kartenzentrum? (Web-Mercator)
// ---------------------------------------------------------------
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

    // Kompakte Statuszeile; Tile und Ausschnitt stehen im Tooltip
    infoBox.textContent =
        `${Math.abs(c.lat).toFixed(5)}° ${ns}   ${Math.abs(c.lng).toFixed(5)}° ${ew}   Zoom ${z}`;
    infoBox.title =
        `Tile ${z}/${tile.x}/${tile.y}\n` +
        `NE ${b.getNorthEast().lat.toFixed(4)}, ${b.getNorthEast().lng.toFixed(4)}\n` +
        `SW ${b.getSouthWest().lat.toFixed(4)}, ${b.getSouthWest().lng.toFixed(4)}`;
}

map.on('moveend', zeigeAusschnitt);
zeigeAusschnitt(); // sofort füllen, die Karte steht ja schon am Ziel

// ---------------------------------------------------------------
// COG laden – der Browser holt per HTTP-Range-Request nur die
// Bildteile, die gerade sichtbar sind.
// ---------------------------------------------------------------
parseGeoraster(COG_URL)
    .then(georaster => {
        console.log('GeoRaster geladen:', georaster);

        const layer = new GeoRasterLayer({
            georaster: georaster,
            opacity: 0.9,
            resolution: 128 // kleiner = schneller, größer = schärfer
        });

        layer.addTo(map);
    })
    .catch(err => {
        console.error('Fehler beim Laden des COGs:', err);
        console.warn('Test-COG nicht geladen – Karte funktioniert trotzdem.');
    });

// ---------------------------------------------------------------
// Button "Submit view":
// 1. schickt den sichtbaren Ausschnitt ans Backend
// 2. das Backend simuliert die Flut
// 3. die Antwort (GeoJSON) wird zum Flood-Layer und zur Sperrfläche fürs Routing
// '/api' wird von Vite an dein Backend weitergeleitet (vite.config.js)
// ---------------------------------------------------------------
const VIEWPORT_URL = '/api/viewport';

const submitBtn = document.getElementById('btn-submit-view');
const submitStatus = document.getElementById('submit-status');

submitBtn.addEventListener('click', async () => {
    const b = map.getBounds();
    const c = map.getCenter();

    const payload = {
        bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], // [West, Süd, Ost, Nord]
        center: [c.lng, c.lat],                                        // [lng, lat]
        zoom: map.getZoom()
    };

    submitBtn.disabled = true;
    submitStatus.textContent = 'Running simulation…';
    submitStatus.dataset.kind = 'active';

    try {
        const res = await fetch(VIEWPORT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);

        const data = await res.json();
        if (data?.type !== 'FeatureCollection' && data?.type !== 'Feature') {
            throw new Error('Response is not GeoJSON');
        }

        const count = setFloodData(data);
        console.log('Flutdaten empfangen:', count, 'Fläche(n)', data);

        // Überflutete Straßen dieser Simulation (fehlen sie, bleibt nur die Flut)
        let roadsText = '';
        try {
            const s = await setRoadsFromSimulation(data);
            if (s?.impassable_km != null) roadsText = ` ${Math.round(s.impassable_km)} km of roads impassable.`;
        } catch (err) {
            console.warn('Überflutete Straßen nicht geladen:', err);
        }
        submitStatus.textContent = `Simulation complete. ${count} flooded area${count === 1 ? '' : 's'} on the map.${roadsText}`;
        submitStatus.dataset.kind = 'ok';
    } catch (err) {
        console.error('Simulation fehlgeschlagen:', err);
        submitStatus.textContent = `Simulation failed: ${err.message}. Check that the backend is running.`;
        submitStatus.dataset.kind = 'error';
    } finally {
        submitBtn.disabled = false;
    }
});