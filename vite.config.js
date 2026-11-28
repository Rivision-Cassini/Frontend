import { defineConfig } from 'vite';

export default defineConfig({
    // Kein SPA-Fallback: Fehlende Dateien geben 404 statt index.html.
    // Sonst hält georaster die index.html für eine Overview-Datei (*.tif.ovr).
    appType: 'mpa',

    // Anfragen leitet Vite an die lokalen Dienste weiter.
    // Für den Browser ist es derselbe Server → kein CORS-Problem.
    server: {
        proxy: {
            '/ors': 'http://localhost:8080',  // openrouteservice (Docker)
            '/api': 'http://localhost:8000'   // dein Backend – Port anpassen
        }
    }
});