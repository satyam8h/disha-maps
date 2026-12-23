// Makes world/sea: the sea and the big lakes of the whole world as five vector tiles, zoom 0 and 1.
//
//   npm install --no-save @maplibre/geojson-vt@6 @maplibre/vt-pbf@4
//   node tools/world/make-sea.mjs ne_50m_ocean.geojson ne_50m_lakes.geojson world/sea
//
// The two files are Natural Earth's (geojson/ in github.com/nvkelso/natural-earth-vector), which is
// in the public domain. The map's own tiles use the same coastline when zoomed far out.

import fs from 'node:fs';
import path from 'node:path';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';

const [oceanFile, lakeFile, outDir] = process.argv.slice(2);

const PIXEL = 1 / 4096 ** 2; // one screen pixel at zoom 3, as a part of the world
const SMALLEST_LAKE = 6 * PIXEL;
const SMALLEST_ISLAND = 0.5 * PIXEL;

const mercatorY = (lat) => { const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
function area(ring) {
  let a = 0;
  for (let i = 0; i + 1 < ring.length; i++) a += ring[i][0] / 360 * mercatorY(ring[i + 1][1]) - ring[i + 1][0] / 360 * mercatorY(ring[i][1]);
  return Math.abs(a / 2);
}

const features = [];
for (const [file, smallest] of [[oceanFile, 0], [lakeFile, SMALLEST_LAKE]]) {
  for (const { geometry: g } of JSON.parse(fs.readFileSync(file, 'utf8')).features) {
    for (const [outline, ...islands] of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      if (area(outline) < smallest) continue;
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outline, ...islands.filter((r) => area(r) >= SMALLEST_ISLAND)] } });
    }
  }
}

let total = 0;
for (const [zoom, extent, tolerance] of [[0, 8192, 4], [1, 4096, 2]]) { // the single tile for zoom 0 is made finer
  const index = new GeoJSONVT({ type: 'FeatureCollection', features }, { maxZoom: 5, indexMaxZoom: 1, indexMaxPoints: 0, extent, buffer: extent / 64, tolerance });
  for (let x = 0; x < 2 ** zoom; x++) for (let y = 0; y < 2 ** zoom; y++) {
    const water = index.getTile(zoom, x, y).features.map((f) => ({ type: f.type, geometry: f.geometry, tags: {} }));
    const file = path.join(outDir, `${zoom}/${x}/${y}.pbf`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, fromGeojsonVt({ water: { features: water } }, { version: 2, extent }));
    total += fs.statSync(file).size;
  }
}
console.log(`${Math.round(total / 1024)} KB`);
