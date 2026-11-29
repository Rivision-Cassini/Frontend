// ===============================================================
// RIVISION – Szenario-Regler für die Simulation
// Spitzenabfluss, Dauer der Hochwasserwelle, Rauheit. Werden mit
// "Run flood simulation" ans Backend geschickt (inflow, roughness).
// Jede Änderung ist eine neue Simulation (gleiche Werte → Cache).
// ===============================================================

// Form der Welle wie im Backend-Standard (Ahr, Juli 2021): Basisabfluss
// 20 m³/s, Scheitel nach 8 h. Die Regler ändern Höhe und Breite.
const Q_BASE_M3S = 20;
const T_PEAK_H = 8;

const PARAMS = [
    { id: 'param-qpeak', out: 'out-qpeak', fmt: v => `${Math.round(v)} m³/s` },
    { id: 'param-width', out: 'out-width', fmt: v => `${Number(v).toFixed(1)} h` },
    { id: 'param-rough', out: 'out-rough', fmt: v => `× ${Number(v).toFixed(2)}` }
];

const el = id => document.getElementById(id);

export function initParams() {
    for (const p of PARAMS) {
        const input = el(p.id);
        if (!input) continue;
        const show = () => { el(p.out).textContent = p.fmt(input.value); };
        input.addEventListener('input', show);
        show();
    }
}

// Beim Loslassen eines Reglers (change, nicht input), 300 ms entprellt
export function onParamsChange(callback, delayMs = 300) {
    let t = null;
    for (const p of PARAMS) {
        el(p.id)?.addEventListener('change', () => {
            clearTimeout(t);
            t = setTimeout(callback, delayMs);
        });
    }
}

// Teil der Anfrage an /api/viewport (Felder wie POST /api/simulations)
export function getScenario() {
    const q = Number(el('param-qpeak')?.value ?? 950);
    const width = Number(el('param-width')?.value ?? 3);
    const rough = Number(el('param-rough')?.value ?? 1);
    return {
        inflow: { hydrograph: { q_peak_m3s: q, q_base_m3s: Q_BASE_M3S, t_peak_h: T_PEAK_H, width_h: width } },
        roughness: { scale: rough }
    };
}

// Ungefähr wann die Flut am größten ist (Scheitel + Wellendauer), in Minuten –
// dort startet der Zeitregler nach einer Simulation.
export function peakMinutes() {
    return (T_PEAK_H + Number(el('param-width')?.value ?? 3)) * 60;
}
