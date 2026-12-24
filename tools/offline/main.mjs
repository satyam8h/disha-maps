// Makes offline/main-roads.bin: the main roads of India (motorways to secondary roads, and the tertiary roads
// that matter) for finding a way from city to city without internet. js/mainroads.js reads it.
//
//   osmium cat -f opl,add_metadata=false,locations_on_ways=true <roads.osm.pbf> | node tools/offline/main.mjs [out]
//
// All roads come in, because how close they lie together tells town from country; only the main ones go out.
// The file: 4 bytes with the length of the head; the head as JSON { v, made, credit, block, blocks: [[x, y, from, length], ...],
// names: [from, length] }; then the names and the blocks, each packed with gzip. A block holds the roads that begin in a
// square of 64 by 64 map tiles, so that a phone unpacks only what lies between two places.

import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { BLOCK, MainRoads, joined } from '../../js/mainroads.js';
import { findWay, spotsNear, weigh } from '../../js/roadfind.js';
import { latOf, lonOf } from '../../js/roadnet.js';

const out = process.argv[2] || new URL('../../offline/main-roads.bin', import.meta.url);
const SIZE = 16384 * 4096; // the world in units of 1/4096 of a zoom 14 tile: about half a metre
const ux = (lon) => Math.round(((lon + 180) / 360) * SIZE);
const uy = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return Math.round((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * SIZE); };
const metresAt = (y) => 40075016.686 / Math.cosh(Math.PI * (1 - (2 * y) / SIZE)) / SIZE;
const CL = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const NO = new Set(['no', 'private', 'permit', 'military', 'emergency', 'psv', 'agricultural', 'forestry', 'delivery', 'customers']);
const says = (t, keys) => { for (const k of keys) if (t[k] !== undefined) return NO.has(t[k]); return false; };
const unescape = (s) => s.replace(/%([0-9a-fA-F]+)%/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
const tagsOf = (s) => Object.fromEntries(s.split(',').filter(Boolean).map((kv) => kv.split('=').map(unescape)));

// ---- how many km of road there are, by square of 512 m or so ----
const CELL = 1024, X0 = ux(67), X1 = ux(98.5), Y0 = uy(38), Y1 = uy(5), W = Math.ceil((X1 - X0) / CELL), H = Math.ceil((Y1 - Y0) / CELL), km = new Float32Array(W * H);
/** Kinds of a way that the later parts need: bits of the first byte of a road. */
const LINK = 4, ONEWAY = 8, ROUND = 16, TOLL = 32, FAST = 64, BRIDGE = 128;

const ways = [], names = new Map([['\t\t', 0]]);
let seen = 0;
for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (line[0] !== 'w') continue;
  seen++;
  const a = line.indexOf(' T'), b = line.indexOf(' N');
  if (a < 0 || b < 0) continue;
  const n = line.indexOf(' ', b + 1), P = [], ids = [];
  for (const s of line.slice(b + 2, n < 0 ? undefined : n).split(',')) {
    const x = s.indexOf('x'), y = s.indexOf('y');
    if (x < 0 || y < 0 || y === s.length - 1) continue;
    ids.push(+s.slice(1, x)); P.push(ux(+s.slice(x + 1, y)), uy(+s.slice(y + 1)));
  }
  if (ids.length < 2) continue;
  const m = metresAt(P[1]);
  let len = 0;
  for (let i = 2; i < P.length; i += 2) len += Math.hypot(P[i] - P[i - 2], P[i + 1] - P[i - 1]);
  for (const i of [0, P.length - 2]) { const cx = Math.floor((P[i] - X0) / CELL), cy = Math.floor((P[i + 1] - Y0) / CELL); if (cx >= 0 && cy >= 0 && cx < W && cy < H) km[cy * W + cx] += (len * m) / 2000; }
  const end = line.indexOf(' ', a + 1), t = tagsOf(line.slice(a + 2, end < 0 ? undefined : end)), c = CL.indexOf(String(t.highway).replace('_link', ''));
  if (c < 0 || (NO.has(t.access) && !t.motor_vehicle && !t.motorcar)) continue;
  if (says(t, ['motorcar', 'motor_vehicle', 'vehicle'])) continue;
  const back = t.oneway === '-1', round = t.junction === 'roundabout' || t.junction === 'circular';
  if (back) { ids.reverse(); for (let i = 0, j = P.length - 2; i < j; i += 2, j -= 2) { const [x, y] = [P[i], P[i + 1]]; P[i] = P[j]; P[i + 1] = P[j + 1]; P[j] = x; P[j + 1] = y; } }
  const kind = (c === 4 ? 3 : c) | (t.highway.endsWith('_link') ? LINK : 0) | (back || t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || round || (c === 0 && t.oneway !== 'no') ? ONEWAY : 0) | (round ? ROUND : 0) | (t.toll === 'yes' ? TOLL : 0) | (t.expressway === 'yes' ? FAST : 0) | (t.bridge && t.bridge !== 'no' ? BRIDGE : 0);
  const nm = [(t['name:en'] || t.name || ''), t['name:hi'] || (/[\u0900-\u097f]/.test(t.name || '') ? t.name : ''), String(t.ref || '').split(';')[0]].map((s) => s.replace(/[\t\n]/g, ' ').trim()).join('\t');
  if (!names.has(nm)) names.set(nm, names.size);
  ways.push({ kind, more: (says(t, ['motorcycle']) ? 4 : 0) | (c === 4 ? 8 : 0), name: names.get(nm), ids: Float64Array.from(ids), P: Int32Array.from(P) });
}
console.log('ways', seen, 'main', ways.length, 'names', names.size);

// ---- where main roads meet ----
let all = 0;
for (const w of ways) all += w.ids.length;
const list = new Float64Array(all);
{ let i = 0; for (const w of ways) { list.set(w.ids, i); i += w.ids.length; } }
list.sort();
let N = 0;
for (let i = 0; i < all; i++) if (!i || list[i] !== list[i - 1]) list[N++] = list[i];
const ids = list.subarray(0, N), find = (id) => { let a = 0, b = N - 1; while (a < b) { const m = (a + b) >> 1; if (ids[m] < id) a = m + 1; else b = m; } return a; };
const nx = new Int32Array(N), ny = new Int32Array(N);
for (const w of ways) { w.at = Int32Array.from(w.ids, find); w.ids = null; w.at.forEach((v, i) => { nx[v] = w.P[2 * i]; ny[v] = w.P[2 * i + 1]; }); w.P = null; }

/** Town or country: as _density() in js/roadnet.js, km of road per km² within 2 km, times 0.7. */
const zoneAt = (v) => {
  const cx = Math.floor((nx[v] - X0) / CELL), cy = Math.floor((ny[v] - Y0) / CELL), cell = (CELL * metresAt(ny[v])) / 1000, r = 2 / cell;
  let sum = 0, n = 0;
  for (let dy = -Math.ceil(r); dy <= r; dy++) for (let dx = -Math.ceil(r); dx <= r; dx++) if (dx * dx + dy * dy <= r * r) { n++; const x = cx + dx, y = cy + dy; if (x >= 0 && y >= 0 && x < W && y < H) sum += km[y * W + x]; }
  const den = Math.round((sum / (n * cell * cell)) * 0.7);
  return den <= 3 ? 0 : den <= 8 ? 1 : 2;
};

// ---- cut at the junctions, and pieces that only continue each other made one ----
function toRoads(ways) {
const deg = new Uint8Array(N);
for (const w of ways) w.at.forEach((v, i) => { deg[v] = Math.min(200, deg[v] + (i && i < w.at.length - 1 ? 2 : 1)); });
const pieces = []; // { w: way, a: first index, b: last }
for (const w of ways) { let s = 0; for (let i = 1; i < w.at.length; i++) if (i === w.at.length - 1 || deg[w.at[i]] !== 2) { pieces.push({ w, a: s, b: i, zone: 0, done: false }); s = i; } }
const ends = new Map(), endOf = (p) => p.w.at[p.b], startOf = (p) => p.w.at[p.a];
for (const p of pieces) { p.zone = zoneAt(p.w.at[(p.a + p.b) >> 1]); for (const v of [startOf(p), endOf(p)]) if (deg[v] === 2) { if (!ends.has(v)) ends.set(v, []); ends.get(v).push(p); } }
const alike = (p, q) => p.w.kind === q.w.kind && p.w.more === q.w.more && p.w.name === q.w.name && p.zone === q.zone;
const next = (p, v) => { const l = ends.get(v); if (!l || l.length !== 2 || l[0] === l[1]) return null; const q = l[0] === p ? l[1] : l[0]; if (q.done || !alike(p, q)) return null; return !(p.w.kind & ONEWAY) || (endOf(p) === v) === (startOf(q) === v) ? q : null; };
const roads = [];
for (const p of pieces) {
  if (p.done) continue;
  p.done = true;
  let line = Array.from(p.w.at.subarray(p.a, p.b + 1));
  for (const forward of [true, false]) {
    let q = p, v = forward ? line[line.length - 1] : line[0], more = [];
    while ((q = next(q, v))) { q.done = true; let l = Array.from(q.w.at.subarray(q.a, q.b + 1)); if ((l[0] === v) !== forward) l.reverse(); if (forward) { for (let i = 1; i < l.length; i++) line.push(l[i]); v = l[l.length - 1]; } else { more.push(l.slice(0, -1)); v = l[0]; } }
    if (more.length) line = [...more.reverse().flat(), ...line];
  }
  if (line.length > 1) roads.push({ way: p.w, kind: p.w.kind, more: p.w.more, name: p.w.name, zone: p.zone, line });
}
console.log('pieces', pieces.length, 'roads', roads.length);
return roads;
}

/** The bends worth keeping: to 13 m, and to 2 m close to the junctions, where the direction of a road counts. */
function thin(line) {
  const n = line.length, keep = new Uint8Array(n), todo = [[0, n - 1]], m = metresAt(ny[line[0]]), from = new Float64Array(n);
  for (let i = 1; i < n; i++) from[i] = from[i - 1] + Math.hypot(nx[line[i]] - nx[line[i - 1]], ny[line[i]] - ny[line[i - 1]]) * m;
  const L = from[n - 1];
  keep[0] = keep[n - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), ax = nx[line[a]], ay = ny[line[a]], dx = nx[line[b]] - ax, dy = ny[line[b]] - ay, LL = dx * dx + dy * dy;
    let far = 0, at = -1;
    for (let k = a + 1; k < b; k++) {
      const px = nx[line[k]] - ax, py = ny[line[k]] - ay, s = LL ? Math.max(0, Math.min(1, (px * dx + py * dy) / LL)) : 0;
      const d = Math.hypot(px - s * dx, py - s * dy) * m * (Math.min(from[k], L - from[k]) < 40 ? 6 : 1);
      if (d > far) { far = d; at = k; }
    }
    if (far > 13) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  const bends = [];
  let x = nx[line[0]], y = ny[line[0]], short = 0;
  for (let i = 1; i < n - 1; i++) if (keep[i]) { const px = nx[line[i]], py = ny[line[i]]; bends.push([px, py]); short += Math.hypot(px - x, py - y) * m; x = px; y = py; }
  short += Math.hypot(nx[line[n - 1]] - x, ny[line[n - 1]] - y) * m;
  return { bends, longer: short ? Math.max(0, Math.min(255, Math.round((L / short - 1) * 1000))) : 0, km: L / 1000 };
}

// ---- packed ----
const put = (a, v) => { v = v < 0 ? -v * 2 - 1 : v * 2; while (v > 127) { a.push((v % 128) | 128); v = Math.floor(v / 128); } a.push(v); };
/** -> { file, order: the roads in the order in which they are in it } */
function pack(roads) {
const blocks = new Map(), order = [];
for (const r of roads) { const k = `${Math.floor(nx[r.line[0]] / BLOCK)},${Math.floor(ny[r.line[0]] / BLOCK)}`; if (!blocks.has(k)) blocks.set(k, []); blocks.get(k).push(r); }
const parts = [], index = [], gz = (b) => zlib.gzipSync(b, { level: 9 }), count = { nodes: 0, bends: 0 }, sum = {};
let at = 0;
const add = (buffer) => { parts.push(buffer); const o = [at, buffer.length]; at += buffer.length; return o; };
const table = add(gz(Buffer.from([...names.keys()].join('\n'))));
const square = (v) => { let x = (nx[v] & (BLOCK - 1)) >> 10, y = (ny[v] & (BLOCK - 1)) >> 10, k = 0; for (let i = 7; i >= 0; i--) k = k * 4 + (((x >> i) & 1) | (((y >> i) & 1) << 1)); return k; };
for (const [key, own] of [...blocks].sort()) {
  const [bx, by] = key.split(',').map(Number), no = new Map(), C = { head: [], node: [], kind: [], zone: [], ends: [], name: [], many: [], longer: [], bend: [] };
  own.sort((p, q) => square(p.line[0]) - square(q.line[0]) || p.name - q.name);
  order.push(...own);
  let px = bx * BLOCK, py = by * BLOCK, pa = 0, pn = 0;
  const node = (v) => { if (!no.has(v)) { no.set(v, no.size); put(C.node, nx[v] - px); put(C.node, ny[v] - py); px = nx[v]; py = ny[v]; } return no.get(v); };
  for (const r of own) {
    const { bends, longer, km: size } = thin(r.line), a = node(r.line[0]), b = node(r.line[r.line.length - 1]);
    const c = r.more & 8 ? 'tertiary' : CL[r.kind & 3]; sum[c] = (sum[c] || 0) + size;
    C.kind.push(r.kind); C.zone.push(r.zone | r.more);
    put(C.ends, a - pa); put(C.ends, b - a); pa = a; put(C.name, r.name - pn); pn = r.name; put(C.many, bends.length); C.longer.push(longer);
    let x = nx[r.line[0]], y = ny[r.line[0]];
    for (const [qx, qy] of bends) { const dx = Math.round((qx - x) / 8), dy = Math.round((qy - y) / 8); put(C.bend, dx); put(C.bend, dy); x += dx * 8; y += dy * 8; } // (in steps of 4 m)
    count.bends += bends.length;
  }
  count.nodes += no.size;
  put(C.head, no.size); put(C.head, own.length);
  const cols = [C.node, C.kind, C.zone, C.ends, C.name, C.many, C.longer, C.bend];
  for (const c of cols) put(C.head, c.length);
  index.push([bx, by, ...add(gz(Buffer.concat([C.head, ...cols].map((c) => Buffer.from(c)))))]);
}
const head = Buffer.from(JSON.stringify({ v: 1, made: new Date().toISOString().slice(0, 10), credit: 'Roads © OpenStreetMap contributors (ODbL).', names: table, blocks: index })), size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
console.log(JSON.stringify({ ...count, roads: roads.length, blocks: index.length, MB: +((at + head.length) / 1e6).toFixed(2), names: +(table[1] / 1e6).toFixed(2), km: Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, Math.round(v)])) }));
return { file: Buffer.concat([size, head, ...parts]), order };
}

// ---- which tertiary roads matter ----
// All of them would be twice the download. So: the ways from every town to the 25 nearest ones and to 8 far ones,
// and from the countryside (a place in every 16 by 16 km) to 4 towns near it. Only what these use stays.
const everything = toRoads(ways), full = pack(everything);
const { cities } = JSON.parse(fs.readFileSync(new URL('../../offline/cities.json', import.meta.url))), rules = JSON.parse(fs.readFileSync(new URL('../../offline/roads.json', import.meta.url)));
const towns = cities.filter((c) => c[2] >= 0).map(([, , , x, y, w, h]) => ({ lon: lonOf((x + w / 2) * 4096), lat: latOf((y + h / 2) * 4096) }));
const M = await MainRoads.open(new Blob([full.file])), g = await M.read(new Set(M.head.blocks.map(([x, y]) => `${x},${y}`)));
const net = joined(null, new Set(), g, await M.names(), rules), w = weigh(net, { mode: 'drive' }), used = new Uint8Array(net.E), far = (a, b) => Math.hypot((a.lon - b.lon) * Math.cos(a.lat / 57.3), a.lat - b.lat) * 111.3;
let trips = 0, none = 0, began = Date.now();
const from = (a, list) => {
  const starts = spotsNear(net, w, a);
  for (const b of list) { trips++; const way = findWay(net, w, starts, spotsNear(net, w, b)); if (way) for (const s of way.runs) used[s >> 1] = 1; else none++; }
  if (trips % 5000 < list.length) console.log(trips, 'trips', none, 'without a way', Math.round((Date.now() - began) / 1000), 's');
};
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647, spot = new Map();
for (const a of towns) { const near = towns.filter((b) => b !== a).sort((p, q) => far(a, p) - far(a, q)); from(a, [...near.slice(0, 25), ...Array.from({ length: 8 }, () => near[25 + Math.floor(random() * 400)])]); }
for (let e = 0; e < net.E; e++) if (net.cls[e] === 4 && !w.island[e]) { const v = net.from[e], k = `${Math.floor(net.nx[v] / 30000)},${Math.floor(net.ny[v] / 30000)}`; if (!spot.has(k)) spot.set(k, v); }
for (const v of spot.values()) { const a = { lon: lonOf(net.nx[v]), lat: latOf(net.ny[v]) }; from(a, towns.map((b) => [far(a, b), b]).sort((p, q) => p[0] - q[0]).slice(0, 4).map(([, b]) => b)); }
console.log(trips, 'trips', none, 'without a way');
const keep = new Set();
full.order.forEach((r, e) => { if (used[e] || !(r.more & 8)) keep.add(r); });
console.log('tertiary roads', full.order.filter((r) => r.more & 8).length, 'kept', full.order.filter((r) => r.more & 8 && keep.has(r)).length);
// (once more from the start: pieces between two that go become one)
const left = [...keep].map((r) => ({ kind: r.kind, more: r.more, name: r.name, at: Int32Array.from(r.line) }));
fs.writeFileSync(out, pack(toRoads(left)).file);
