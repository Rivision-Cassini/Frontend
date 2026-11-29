// ===============================================================
// RIVISION – Zeitregler: Flutverlauf einer Simulation
// Das Backend liefert pro 15 min ein transparentes PNG der Wassertiefe
// (GET /api/simulations/{id} → frames[], bounds). Der Regler blendet
// das Bild zum gewählten Zeitpunkt ein; ▶ spielt den Verlauf ab.
// ===============================================================
import L from 'leaflet';

const PLAY_MS = 250;          // Bildwechsel beim Abspielen

let map;
let overlay = null;
let frames = [];
let bounds = null;
let timer = null;
let loadSeq = 0;              // nur die neueste Simulation anzeigen
const el = id => document.getElementById(id);

export function initTimeline(leafletMap) {
    map = leafletMap;

    // Über der Flutfläche (overlayPane = 400), unter den Straßen (450)
    map.createPane('timeline');
    map.getPane('timeline').style.zIndex = 420;
    map.getPane('timeline').style.pointerEvents = 'none';

    el('time-slider').addEventListener('input', e => { stop(); show(Number(e.target.value)); });
    el('btn-play').addEventListener('click', () => (timer ? stop() : play()));

    const box = el('toggle-timeline');
    box?.addEventListener('change', () => {
        if (!overlay) return;
        box.checked ? overlay.addTo(map) : map.removeLayer(overlay);
    });
}

// Nach "Run flood simulation": Bilder der neuen Simulation laden.
// startMin: Zeitpunkt, bei dem der Regler anfangs steht (Minuten).
export async function setTimelineFromSimulation(data, { startMin } = {}) {
    const seq = ++loadSeq;
    const url = data?.simulation?.url;
    if (!url) { clear(); return; }
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const job = await res.json();
    if (seq !== loadSeq) return;                              // inzwischen neuere Simulation
    clear();
    if (!job.frames?.length || !job.bounds) return;

    frames = job.frames;
    bounds = job.bounds;
    frames.forEach(f => { new Image().src = f.url; });      // vorladen → flüssiges Abspielen

    // Emulator: ein Bild (maximale Tiefe, t_min null) → kein Schieber, kein Abspielen
    const series = frames.length > 1 && frames.every(f => f.t_min != null);
    el('timeline-row').hidden = !series;
    const slider = el('time-slider');
    slider.max = frames.length - 1;
    el('timeline').hidden = false;
    show(series && startMin != null ? nearest(startMin) : frames.length - 1);
}

function show(i) {
    const f = frames[i];
    if (!f) return;
    el('time-slider').value = i;
    el('out-time').textContent = f.t_min == null ? 'Maximum' : `t = ${(f.t_min / 60).toFixed(1)} h`;
    if (!overlay) {
        overlay = L.imageOverlay(f.url, bounds, { pane: 'timeline', opacity: 0.85 });
        if (el('toggle-timeline')?.checked ?? true) overlay.addTo(map);
    } else {
        overlay.setUrl(f.url);
    }
}

function nearest(min) {
    let best = 0;
    frames.forEach((f, i) => { if (Math.abs(f.t_min - min) < Math.abs(frames[best].t_min - min)) best = i; });
    return best;
}

function play() {
    if (!frames.length) return;
    const btn = el('btn-play');
    btn.textContent = '❚❚';
    btn.setAttribute('aria-label', 'Pause');
    timer = setInterval(() => {
        const next = (Number(el('time-slider').value) + 1) % frames.length;
        show(next);
    }, PLAY_MS);
}

function stop() {
    clearInterval(timer);
    timer = null;
    const btn = el('btn-play');
    btn.textContent = '▶';
    btn.setAttribute('aria-label', 'Play');
}

function clear() {
    stop();
    if (overlay) map.removeLayer(overlay);
    overlay = null;
    frames = [];
    el('timeline').hidden = true;
}
