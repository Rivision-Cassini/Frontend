const map = L.map('map').setView([0, 0], 2);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const infoBox = document.getElementById('info-box');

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

    infoBox.textContent =
        `Zoom:   ${z}\n` +
        `Center: ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}\n` +
        `Tile:   ${z}/${tile.x}/${tile.y}\n` +
        `NE:     ${b.getNorthEast().lat.toFixed(4)}, ${b.getNorthEast().lng.toFixed(4)}\n` +
        `SW:     ${b.getSouthWest().lat.toFixed(4)}, ${b.getSouthWest().lng.toFixed(4)}`;
}

map.on('moveend', zeigeAusschnitt);

// ---------------------------------------------------------------
// COG laden – der Browser holt per HTTP-Range-Request nur die
// Bildteile, die gerade sichtbar sind.
// ---------------------------------------------------------------
infoBox.textContent = 'Loading COG…';

parseGeoraster(COG_URL)
    .then(georaster => {
        console.log('GeoRaster geladen:', georaster);

        const layer = new GeoRasterLayer({
            georaster: georaster,
            opacity: 0.9,
            resolution: 128 // kleiner = schneller, größer = schärfer
        });

        layer.addTo(map);
        map.fitBounds(layer.getBounds()); // löst auch 'moveend' aus → Info-Box füllt sich
    })
    .catch(err => {
        console.error('Fehler beim Laden des COGs:', err);
        infoBox.textContent = 'Error loading COG (see console, F12)';
    });
