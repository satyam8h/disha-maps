// Makes the two files that Disha's "Offline maps" screen loads, from what index.mjs and places.sh collected:
//   offline/cities.json   India's cities and larger towns, the area to save for each, and its size:
//     [name, in Hindi, state (-1: this is a whole state), x, y, w, h, MB, other names]. The area is a block
//     of map squares of zoom 14: x and y of the north-west one, then how many to the east and to the south.
//   offline/sizes.json    about how much map there is in every part of India, for areas and trips of one's own
//   node tools/offline/make.mjs <collected> <out folder>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SKIP, ONLY, NAMES, ALSO, TRAVEL, FIRST, METRO, HINDI, STATES } from './names.mjs';

const [, , from, out] = process.argv;
const read = (f) => fs.readFileSync(path.join(from, f));
const meta = JSON.parse(read('index.json'));
const Z = [];
for (let z = 0; z <= 14; z++) { const b = zlib.gunzipSync(read(`z${z}.u16.gz`)); Z[z] = { ...meta.zooms[z], d: new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }; }
const version = /planet\/(\d{8})/.exec(meta.file)[1];
const xOf = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const yOf = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
/** The size of one tile, in bytes. */
const size = (z, x, y) => { const g = Z[z], i = x - g.x0, j = y - g.y0; return i < 0 || j < 0 || i >= g.w || j >= g.h ? 0 : g.d[j * g.w + i] * meta.unit; };
/** Everything a saved area of zoom 14 squares holds: them, and all coarser tiles above them. */
function weigh([x0, y0, x1, y1]) {
  let bytes = 0, tiles = 0;
  for (let z = 0; z <= 14; z++) for (let x = x0 >> (14 - z); x <= x1 >> (14 - z); x++) for (let y = y0 >> (14 - z); y <= y1 >> (14 - z); y++) { bytes += size(z, x, y); tiles++; }
  return { mb: bytes / 1e6, tiles };
}

// ---- cities ----
const { places, states } = JSON.parse(read('places.json'));
const people = (p) => +String(p.population || '').replace(/[^0-9]/g, '') || 0;
const latin = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const HALF = 6; // 13 x 13 squares: 28 to 31 km, the town and what is around it

/** Starts with a plain square and lets each side go outwards while there is still city at its edge. */
function areaOf(p, most) {
  const cx = xOf(p.lon, 14), cy = yOf(p.lat, 14);
  const around = [];
  for (let i = -30; i <= 30; i++) for (let j = -30; j <= 30; j++) { const v = size(14, cx + i, cy + j); if (v > 200) around.push(v); }
  around.sort((a, b) => a - b);
  const busy = Math.max(9000, 2.5 * (around[around.length >> 1] || 0)); // much more map than the country around it
  let r = [cx - HALF, cy - HALF, cx + HALF, cy + HALF];
  for (let grew = true; grew;) {
    grew = false;
    for (const side of [0, 1, 2, 3]) {
      const [x0, y0, x1, y1] = r;
      const across = side % 2 ? x1 - x0 + 1 : y1 - y0 + 1, deep = side % 2 ? y1 - y0 + 1 : x1 - x0 + 1;
      if (deep >= most) continue;
      let hot = 0;
      for (let k = 0; k < across; k++) if (size(14, side === 0 ? x0 : side === 2 ? x1 : x0 + k, side === 1 ? y0 : side === 3 ? y1 : y0 + k) >= busy) hot++;
      if (hot < Math.max(2, across * 0.14)) continue;
      const wider = [...r];
      wider[side] += side < 2 ? -1 : 1;
      if (weigh(wider).mb > 38) continue;
      r = wider; grew = true;
    }
  }
  return r;
}

const known = new Map(states.filter((s) => s.code).map((s) => [s.name, STATES[s.name] || [s.name, s.hi]]));
known.set('Arunachal Pradesh', STATES['Arunachal Pradesh']); // (its outline is broken in the source at times)
const arunachal = (p) => !p.state && p.lat > 26.6 && p.lon > 91.55 && p.lon < 97.5;
const inIndia = places.filter((p) => p.state || arunachal(p)).map((p) => ({ ...p, state: known.has(p.state) ? p.state : arunachal(p) ? 'Arunachal Pradesh' : p.lon > 79 && p.lon < 80.5 && p.lat < 13 ? 'Puducherry' : p.state, en: latin(p['name:en'] || p.name) }));
const wanted = inIndia.filter((p) => {
  if (!p.en || SKIP.has(p.en) || !known.has(p.state)) return false;
  if (ONLY[p.en] && Math.hypot(p.lat - ONLY[p.en][0], p.lon - ONLY[p.en][1]) > 0.3) return false;
  return p.place === 'city' || people(p) >= 50000 || ['4', '5'].includes(p.capital) || TRAVEL.has(p.en);
});
const done = [];
for (const p of wanted.sort((a, b) => METRO.has(b.en) - METRO.has(a.en) || people(b) - people(a))) {
  const [name, ...renamed] = NAMES[p.en] || [p.en];
  if (done.some((d) => d.name === name && Math.hypot(d.lat - p.lat, d.lon - p.lon) < 0.2)) continue;
  const x = xOf(p.lon, 14), y = yOf(p.lat, 14);
  const part = done.some((d) => d.metro && x >= d.r[0] && x <= d.r[2] && y >= d.r[1] && y <= d.r[3]); // of a bigger city
  const r = areaOf(p, METRO.has(p.en) ? 33 : part ? 2 * HALF + 1 : people(p) >= 1e6 ? 21 : 15);
  const others = [p.alt_name, p['alt_name:en'], p.old_name, p['old_name:en'], p.short_name].flatMap((s) => String(s || '').split(';')).map(latin).filter((s) => /^[A-Za-z .-]{3,30}$/.test(s));
  const also = [...new Set([...renamed, ...others, name === 'Srinagar' && p.state !== 'Jammu and Kashmir' ? '' : ALSO[p.en] || ALSO[name] || ''].join(' ').split(' '))].filter((s) => s && s.toLowerCase() !== name.toLowerCase()).join(' ');
  done.push({ name, hi: HINDI[name] || p['name:hi'] || '', state: p.state, r, ...weigh(r), also, lat: p.lat, lon: p.lon, people: people(p), metro: METRO.has(p.en) });
}
const goa = [xOf(73.66, 14), yOf(15.81, 14), xOf(74.35, 14), yOf(14.88, 14)];
done.push({ name: 'Goa', hi: 'गोवा', state: 'Goa', r: goa, ...weigh(goa), also: '', people: 1.4e6, whole: true });
const place = (c) => { const i = FIRST.indexOf(c.name); return i < 0 || (c.name === 'Srinagar' && c.state !== 'Jammu and Kashmir') ? 999 : i; };
done.sort((a, b) => place(a) - place(b) || b.people - a.people || (a.name < b.name ? -1 : 1));
const stateList = [...new Set(done.map((c) => c.state))].sort();
const cities = done.map((c) => [c.name, c.hi, c.whole ? -1 : stateList.indexOf(c.state), c.r[0], c.r[1], c.r[2] - c.r[0] + 1, c.r[3] - c.r[1] + 1, +c.mb.toFixed(1), ...(c.also ? [c.also] : [])]);
const lines = (list) => `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
fs.writeFileSync(path.join(out, 'cities.json'), `{"v":1,"map":"${version}",\n"states":${lines(stateList.map((s) => known.get(s)))},\n"cities":${lines(cities)}}\n`);

// ---- sizes ----
// For each square of zoom 11 (about 17 km): the weight of its tile and of everything sharper in it, as a
// logarithm. Four steps double it, so a step is a fifth.
const g = Z[11], sum = new Float64Array(g.w * g.h);
for (let z = 11; z <= 14; z++) { const s = z - 11, q = Z[z]; for (let j = 0; j < q.h; j++) for (let i = 0; i < q.w; i++) { const x = ((q.x0 + i) >> s) - g.x0, y = ((q.y0 + j) >> s) - g.y0; if (x >= 0 && y >= 0 && x < g.w && y < g.h) sum[y * g.w + x] += q.d[j * q.w + i] * meta.unit; } }
const cells = Buffer.from(Array.from(sum, (v) => (v ? Math.max(1, Math.round(4 * Math.log2(v / 256))) : 0)));
const coarse = Array.from({ length: 11 }, (_, z) => Math.round(done.reduce((n, c) => n + size(z, (c.r[0] + c.r[2]) >> (15 - z), (c.r[1] + c.r[3]) >> (15 - z)), 0) / done.length / 1000));
fs.writeFileSync(path.join(out, 'sizes.json'), `${JSON.stringify({ v: 1, map: version, zoom: 11, x: g.x0, y: g.y0, w: g.w, h: g.h, coarse, cells: cells.toString('base64') })}\n`);

const kb = (f) => { const b = fs.readFileSync(path.join(out, f)); return `${f} ${Math.round(b.length / 1000)} KB (${Math.round(zlib.gzipSync(b).length / 1000)} packed)`; };
console.log(`${cities.length} cities and towns in ${stateList.length} states; ${done.filter((c) => !c.hi).length} without a Hindi name: ${done.filter((c) => !c.hi).map((c) => c.name).join(', ')}`);
console.log('largest:', [...done].sort((a, b) => b.mb - a.mb).slice(0, 14).map((c) => `${c.name} ${c.mb.toFixed(1)} MB, ${c.tiles} tiles`).join('; '));
console.log(kb('cities.json'), kb('sizes.json'), 'coarse KB', coarse.join(' '));
