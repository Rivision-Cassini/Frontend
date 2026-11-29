import L from 'leaflet';


const ROADS_URL = '/api/roads';

// Main roads
const COLORS = {
    impassable: '#e11d48',   // ab 0,3 m Wasser: unpassierbar
    wet: '#fb923c',          // nass, aber noch passierbar
    cut_off: '#7c3aed'       // trocken, aber jeder Weg nach draußen ist unpassierbar
};

// properties.kind: impassable | wet | cut_off (ältere Antworten ohne kind: über impassable)
function kindOf(p) {
    return p.kind ?? (p.cut_off ? 'cut_off' : p.impassable ? 'impassable' : 'wet');
}

let map;
let layer = null;
let loadSeq = 0;              // nur die Straßen der neuesten Anfrage anzeigen
const el = id => document.getElementById(id);

//entry point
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
    const seq = ++loadSeq;
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const fc = await res.json();
    if (seq !== loadSeq) return null;                         // inzwischen neuere Anfrage

    clearRoads();
    if (!fc.features?.length) return null;

    layer = L.geoJSON(fc, {
        pane: 'roads',
        style: f => ({
            color: COLORS[kindOf(f.properties)] ?? COLORS.wet,
            weight: 3,
            opacity: 0.95
        }),
        onEachFeature: (f, lyr) => lyr.bindPopup(popup(f.properties))
    });
    if (el('toggle-roads')?.checked ?? true) layer.addTo(map);

    // Zusammenfassung: Collection-Properties, ergänzt um simulation.roads_summary
    return { ...(fc.properties ?? {}), ...(summary ?? {}) };
}

function clearRoads() {
    if (layer) map.removeLayer(layer);
    layer = null;
}

function popup(p) {
    const title = [p.ref, p.name].filter(Boolean).join(' · ') || 'Road';
    if (kindOf(p) === 'cut_off') return `<b>${escapeHtml(title)}</b> – cut off (all access roads flooded)`;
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

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
