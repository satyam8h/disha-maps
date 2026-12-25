// Adds what our own places weigh to the sizes that "Offline maps" shows: a saved map brings the places in it along
// (js/ownplaces.js, placesOn), in Mumbai 7 MB of them.
//   offline/cities.json  every size becomes that of the map (from make.mjs) and of exactly the files its places come in
//   offline/sizes.json   gets `places`: the same squares as `cells`, how much of our files belongs to each
//   node tools/offline/places-sizes.mjs <places/v1 folder> <places/more/v2 folder> <offline folder>
// `map` in cities.json says that it was done: the size of the map alone is kept as a tenth value, so this can run again.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CONFIG } from '../../js/config.js';
import { placesOn } from '../../js/ownplaces.js';
import { Sizes, boxTiles, blockBox } from '../../js/offline.js';

const [, , v1, v2, out] = process.argv;
const packed = new Map(); // a file -> [its content, how large it is on the way]
function file(url) {
  const [root, base] = url.startsWith(CONFIG.places.more) ? [v2, CONFIG.places.more] : [v1, CONFIG.places.data];
  const name = path.join(root, url.slice(base.length));
  let hit = packed.get(name);
  if (!hit) { const b = fs.readFileSync(name); packed.set(name, hit = [b, name.endsWith('.gz') ? b.length : zlib.gzipSync(b).length]); if (packed.size > 1500) packed.delete(packed.keys().next().value); }
  return hit;
}
let bytes = 0;
globalThis.fetch = async (url) => new Response(file(String(url))[0]);
const get = async (url) => { const [b, n] = file(url); bytes += n; return new Uint8Array(b).buffer; };

// ---- squares: every file's weight, shared out among its places ----
const sizes = JSON.parse(fs.readFileSync(path.join(out, 'sizes.json')));
const sum = new Float64Array(sizes.w * sizes.h), up = 2 ** sizes.zoom;
for (const [root, list] of [[v1, (f) => /^[a-z]+\/\d+_\d+_\d+\.json$/.test(f)], [v2, (f) => /^all\/.*\.gz$/.test(f)]]) {
  for (const f of fs.readdirSync(root, { recursive: true }).filter(list)) {
    const raw = fs.readFileSync(path.join(root, f)), gz = f.endsWith('.gz');
    const { p } = JSON.parse(gz ? zlib.gunzipSync(raw) : raw), each = (gz ? raw.length : zlib.gzipSync(raw).length) / Math.max(1, p.length);
    for (const [, lat, lon] of p) {
      const x = Math.floor(((lon + 180) / 360) * up) - sizes.x, y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * up) - sizes.y;
      if (x >= 0 && y >= 0 && x < sizes.w && y < sizes.h) sum[y * sizes.w + x] += each;
    }
  }
}
sizes.places = Buffer.from(Uint8Array.from(sum, (b) => (b < 256 ? 0 : Math.min(255, Math.max(1, Math.round(4 * Math.log2(b / 256))))))).toString('base64');

// ---- cities ----
const all = JSON.parse(fs.readFileSync(path.join(out, 'cities.json'))), table = new Sizes(sizes);
const off = [];
for (const c of all.cities) {
  const [name, , , x, y, w, h, mb] = c, map = c[9] ?? mb;
  const clip = new Set();
  for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) clip.add(i * 2 ** 14 + j);
  bytes = 0;
  await placesOn(clip, { get });
  while (c.length < 9) c.push('');
  c[9] = map;
  c[7] = +(map + bytes / 1e6).toFixed(1);
  off.push([name, bytes / 1e6, table.placesOf(boxTiles(blockBox(x, y, w, h)))]);
}
fs.writeFileSync(path.join(out, 'sizes.json'), JSON.stringify(sizes));
fs.writeFileSync(path.join(out, 'cities.json'), JSON.stringify(all));
const r = off.map(([, real, about]) => about / Math.max(0.02, real)).sort((a, b) => a - b);
console.log(off.length, 'cities, places in MB, real and from the squares:', off.filter((_, i) => i % 90 === 0).map((o) => `${o[0]} ${o[1].toFixed(2)} ${o[2].toFixed(2)}`).join(' | '));
console.log('squares / real: 10%', r[Math.floor(r.length * 0.1)].toFixed(2), 'middle', r[r.length >> 1].toFixed(2), '90%', r[Math.floor(r.length * 0.9)].toFixed(2));
