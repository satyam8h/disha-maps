// The size of every map tile in and around India, read from the index of OpenFreeMap's weekly planet file.
// No tiles are downloaded, only the index pages for this part of the world, one after the other.
//   node tools/offline/index.mjs <out folder>      (needs npm's pmtiles 4.5; takes about half a minute)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { FetchSource, SharedPromiseCache, findTile, zxyToTileId } from 'pmtiles';

const out = process.argv[2];
const BOX = [68, 6, 97.5, 37.5]; // west, south, east, north
const agent = 'DishaMaps-offline-sizes/1 (+https://github.com/satyam8h/disha-maps)';
const list = (await (await fetch('https://btrfs.openfreemap.com/files.txt', { headers: { 'User-Agent': agent } })).text()).split('\n').map((s) => s.trim()).filter(Boolean);
const newest = list.filter((f) => /areas\/planet\/[^/]+\/tiles\.pmtiles$/.test(f)).sort().at(-1);
const url = newest.startsWith('http') ? newest : `https://btrfs.openfreemap.com/${newest.replace(/^\.?\//, '')}`;
console.log('reading the index of', url);
const source = new FetchSource(url, new Headers({ 'User-Agent': agent }));
let asked = 0, bytes = 0;
const { getBytes } = source;
source.getBytes = async function counted(...a) {
  for (let n = 1; ; n++) {
    try { asked++; const r = await getBytes.apply(this, a); bytes += r.data.byteLength; return r; } catch (e) { if (n === 5) throw e; console.log('again', String(e)); await new Promise((r) => setTimeout(r, n * 3000)); }
  }
};
const cache = new SharedPromiseCache(30);
const header = await cache.getHeader(source);
const xOf = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const yOf = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const meta = { file: url, unit: 16, zooms: {} };
for (let z = 0; z <= 14; z++) {
  const x0 = xOf(BOX[0], z), x1 = xOf(BOX[2], z), y0 = yOf(BOX[3], z), y1 = yOf(BOX[1], z);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const ids = new Float64Array(w * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ids[(y - y0) * w + (x - x0)] = zxyToTileId(z, x, y);
  const order = Uint32Array.from(ids.keys()).sort((a, b) => ids[a] - ids[b]); // the order of the file
  const sizes = new Uint16Array(w * h);
  let clipped = 0, none = 0, sum = 0;
  let leaf = null, leafAt = -1;
  const root = await cache.getDirectory(source, header.rootDirectoryOffset, header.rootDirectoryLength, header);
  for (const k of order) {
    const id = ids[k];
    let entry = findTile(root, id);
    for (let depth = 0; entry && entry.runLength === 0 && depth < 4; depth++) {
      const at = header.leafDirectoryOffset + entry.offset;
      if (depth === 0) { if (at !== leafAt) { leaf = await cache.getDirectory(source, at, entry.length, header); leafAt = at; } entry = findTile(leaf, id); } else entry = findTile(await cache.getDirectory(source, at, entry.length, header), id);
    }
    if (!entry) { none++; continue; }
    sum += entry.length;
    const v = Math.max(1, Math.ceil(entry.length / 16));
    if (v > 65535) clipped++;
    sizes[k] = Math.min(65535, v);
  }
  fs.writeFileSync(path.join(out, `z${z}.u16.gz`), zlib.gzipSync(Buffer.from(sizes.buffer), { level: 9 }));
  meta.zooms[z] = { x0, y0, w, h, none, clipped, mb: +(sum / 1e6).toFixed(1) };
  console.log(z, JSON.stringify(meta.zooms[z]), 'asked', asked, 'MB', (bytes / 1e6).toFixed(1));
}
meta.read = { requests: asked, mb: +(bytes / 1e6).toFixed(1) };
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(meta, null, 1));
