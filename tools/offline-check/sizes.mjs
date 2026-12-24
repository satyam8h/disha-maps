// How big would saved areas be? Reads only the index of OpenFreeMap's weekly planet file, which holds the
// size of every tile, with a few hundred small range requests. No tiles are downloaded.
//   node sizes.mjs <out folder>
import fs from 'node:fs';
import path from 'node:path';
import { FetchSource, SharedPromiseCache, findTile, zxyToTileId } from 'pmtiles';
import { AREAS, ROADS, boxTiles, roadTiles, squareKm } from './areas.mjs';

const out = process.argv[2];
const agent = 'DishaMaps-offline-check/1 (+https://github.com/satyam8h/disha-maps)';
const get = (url) => fetch(url, { headers: { 'User-Agent': agent } });

const list = (await (await get('https://btrfs.openfreemap.com/files.txt')).text()).split('\n').map((s) => s.trim()).filter(Boolean);
console.log('files listed:', list.length, list.filter((f) => /planet/.test(f)).slice(-6));
const newest = list.filter((f) => /areas\/planet\/[^/]+\/tiles\.pmtiles$/.test(f)).sort().at(-1);
if (!newest) throw new Error('No planet file in the PMTiles format');
const url = newest.startsWith('http') ? newest : `https://btrfs.openfreemap.com/${newest.replace(/^\.?\//, '')}`;
console.log('reading the index of', url);

const source = new FetchSource(url, new Headers({ 'User-Agent': agent }));
let asked = 0, bytes = 0;
const { getBytes } = source;
source.getBytes = async function counted(...a) { asked++; const r = await getBytes.apply(this, a); bytes += r.data.byteLength; return r; };
const cache = new SharedPromiseCache(4000);
const header = await cache.getHeader(source);
console.log('tiles to zoom', header.maxZoom, 'packed with', header.tileCompression, '(2 is gzip)', 'root index', header.rootDirectoryLength, 'bytes');

async function sizeOf([z, x, y]) {
  const id = zxyToTileId(z, x, y);
  let at = header.rootDirectoryOffset, length = header.rootDirectoryLength;
  for (let depth = 0; depth < 4; depth++) {
    const entry = findTile(await cache.getDirectory(source, at, length, header), id);
    if (!entry) return 0;
    if (entry.runLength > 0) return entry.length;
    at = header.leafDirectoryOffset + entry.offset; length = entry.length;
  }
  throw new Error('index too deep');
}
async function measure(tiles, workers = 4) {
  const sizes = new Array(tiles.length);
  let i = 0;
  await Promise.all(Array.from({ length: workers }, async () => { while (i < tiles.length) { const k = i++; sizes[k] = await sizeOf(tiles[k]); } }));
  const mb = (n) => +(n / 1e6).toFixed(2);
  const sharp = sizes.filter((s, k) => tiles[k][0] === 14 && s).sort((a, b) => a - b);
  const at = (q) => Math.round((sharp[Math.min(sharp.length - 1, Math.floor(sharp.length * q))] || 0) / 1000);
  const byZoom = {};
  tiles.forEach(([z], k) => { byZoom[z] = (byZoom[z] || 0) + sizes[k]; });
  return { tiles: tiles.length, empty: sizes.filter((s) => !s).length, mb: mb(sizes.reduce((a, b) => a + b, 0)), z14: { tiles: sharp.length, mb: mb(sharp.reduce((a, b) => a + b, 0)), middleKB: at(0.5), highKB: at(0.9), mostKB: at(1) }, mbByZoom: Object.fromEntries(Object.entries(byZoom).map(([z, n]) => [z, mb(n)])) };
}

// Is this the same data as the map's? Take one tile and look for a name in it.
const { gunzipSync } = await import('node:zlib');

const result = { file: url, areas: {}, roads: {} };
const save = () => fs.writeFileSync(path.join(out, 'sizes.json'), JSON.stringify(result, null, 1));
for (const [name, box] of Object.entries(AREAS)) {
  const r = await measure(boxTiles(box));
  result.areas[name] = { km2: Math.round(squareKm(box)), ...r };
  console.log(`${name}: ${r.tiles} tiles, ${r.mb} MB (zoom 14: ${r.z14.tiles} tiles, ${r.z14.mb} MB; one tile ${r.z14.middleKB} KB, busy ones ${r.z14.highKB} to ${r.z14.mostKB} KB)`);
  save();
}
const { decode } = { decode(str) { const pts = []; let i = 0, lat = 0, lon = 0; const next = () => { let s = 0, r = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; }; while (i < str.length) { lat += next(); lon += next(); pts.push([lat / 1e6, lon / 1e6]); } return pts; } };
for (const [name, ends] of Object.entries(ROADS)) {
  const ask = { locations: ends.map(([lat, lon]) => ({ lat, lon })), costing: 'auto', directions_type: 'none' };
  const trip = (await (await get(`https://valhalla1.openstreetmap.de/route?json=${encodeURIComponent(JSON.stringify(ask))}`)).json()).trip;
  if (!trip) { console.log(name, 'no route'); continue; }
  const r = await measure(roadTiles(trip.legs.flatMap((l) => decode(l.shape))));
  result.roads[name] = { km: Math.round(trip.summary.length), ...r };
  console.log(`${name}: ${Math.round(trip.summary.length)} km, ${r.tiles} tiles, ${r.mb} MB`);
  save();
  await new Promise((s) => setTimeout(s, 1500));
}
const [z, x, y] = [14, Math.floor(((75.8267 + 180) / 360) * 2 ** 14), Math.floor(((1 - Math.asinh(Math.tan((26.9239 * Math.PI) / 180)) / Math.PI) / 2) * 2 ** 14)];
{
  const tid = zxyToTileId(z, x, y);
  let at = header.rootDirectoryOffset, length = header.rootDirectoryLength, e;
  for (;;) { e = findTile(await cache.getDirectory(source, at, length, header), tid); if (!e || e.runLength) break; at = header.leafDirectoryOffset + e.offset; length = e.length; }
  const tile = gunzipSync(Buffer.from((await source.getBytes(header.tileDataOffset + e.offset, e.length)).data));
  result.check = { place: 'Hawa Mahal, Jaipur', tile: `${z}/${x}/${y}`, packed: e.length, unpacked: tile.length, hasName: tile.includes('Hawa Mahal') };
  console.log('check', JSON.stringify(result.check));
}
result.read = { requests: asked, mb: +(bytes / 1e6).toFixed(1) };
save();
console.log('read', asked, 'pieces of the index,', result.read.mb, 'MB');
