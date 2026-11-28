// ===============================================================
// RIVISION – Überflutete Straßen (eigene Ebene, nur Anzeige)
// Linien aus dem Backend (GET /api/roads): OSM-Straßen, zugeschnitten
// auf die nassen Abschnitte. Das Routing nutzt weiter die
// Flutpolygone (routing.js), nicht diese Linien.
// ===============================================================
import L from 'leaflet';

// Straßen der letzten Simulation (beim Start, darf fehlen)
const ROADS_URL = '/api/roads';

// Hauptstraßen sind in den OSM-Kacheln schon orange/gelb → deutlich andere Töne
const COLORS = {
    impassable: '#e11d48',   // ab 0,3 m Wasser: unpassierbar
    wet: '#fb923c'           // nass, aber noch passierbar
};

let map;
let layer = null;
const el = id => document.getElementById(id);

// ---------------------------------------------------------------
// Einstieg – wird von script.js mit der Karte aufgerufen
// ---------------------------------------------------------------
export function initRoads(leafletMap) {
    map = leafletMap;

    // Eigene Ebene über Flut und Gefahrenzonen (overlayPane = 400)
    map.createPane('roads');
    map.getPane('roads').style.zIndex = 450;

    const box = el('toggle-roads');
    box?.addEventListener('change', () => {
        if (!layer) return;
        box.checked ? layer.addTo(map) : map.removeLayer(layer);
    });

    loadRoads(ROADS_URL).catch(err =>
        console.info(`Flooded roads nicht verfügbar (${err.message}) – wird übersprungen.`));
}

// ---------------------------------------------------------------
// Nach "Submit view": alte Straßen weg, neue aus simulation.roads_url.
// Gibt die Zusammenfassung zurück ({flooded_km, impassable_km, ...})
// oder null, wenn das Backend keine Straßen liefern konnte.
// ---------------------------------------------------------------
export async function setRoadsFromSimulation(data) {
    clearRoads();
    const sim = data?.simulation;
    if (!sim?.roads_url) {
        if (sim?.roads_error) console.warn('Flooded roads:', sim.roads_error);
        return null;
    }
    return loadRoads(sim.roads_url, sim.roads_summary);
}

async function loadRoads(url, summary = null) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const fc = await res.json();

    clearRoads();
    if (!fc.features?.length) return null;

    layer = L.geoJSON(fc, {
        pane: 'roads',
        style: f => ({
            color: f.properties.impassable ? COLORS.impassable : COLORS.wet,
            weight: 3,
            opacity: 0.95
        }),
        onEachFeature: (f, lyr) => lyr.bindPopup(popup(f.properties))
    });
    if (el('toggle-roads')?.checked ?? true) layer.addTo(map);

    return summary ?? fc.properties ?? null;
}

function clearRoads() {
    if (layer) map.removeLayer(layer);
    layer = null;
}

// ---------------------------------------------------------------
// Popup: Name, Wassertiefe, ab wann gesperrt
// ---------------------------------------------------------------
function popup(p) {
    const title = [p.ref, p.name].filter(Boolean).join(' · ') || 'Road';
    const depth = p.max_depth_m != null ? `${Number(p.max_depth_m).toFixed(2)} m` : '–';
    let when;
    if (p.impassable_from_min != null) when = `impassable after ${duration(p.impassable_from_min)}`;
    else if (p.impassable) when = 'impassable';
    else if (p.flooded_from_min != null) when = `flooded after ${duration(p.flooded_from_min)}, passable with care`;
    else when = 'passable with care';
    return `<b>${escapeHtml(title)}</b><br>max. water depth ${depth}<br>${when}`;
}

function duration(min) {
    return min < 120 ? `${Math.round(min)} min` : `${(min / 60).toFixed(1)} h`;
}

// Straßennamen kommen aus OpenStreetMap → nicht ungeprüft als HTML einsetzen
function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
