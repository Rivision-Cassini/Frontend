import { defineConfig } from 'vite';

export default defineConfig({
    // Kein SPA-Fallback: Fehlende Dateien geben 404 statt index.html.
    // Sonst hält georaster die index.html für eine Overview-Datei (*.tif.ovr).
    appType: 'mpa'
});