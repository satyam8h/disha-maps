// Material for the question "can routes be found with the saved map?": the road layers of the tiles of a few
// places, the real roads from OpenStreetMap, and the routes that the online router gives.
//   node roads.mjs tiles <out>            the tiles, cut down to their road layers; and pairs of places
//   node roads.mjs online <out>           asks Valhalla, once a second
//   node roads.mjs config                 the boxes for osmium extract
//   node roads.mjs truth <name> <opl> <out>
//   node roads.mjs main <opl> <out>       all main roads of India, as small as they get
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { boxTiles, roadTiles, blockBox } from '../../js/offline.js';
import { decodePolyline } from '../../js/geo.js';
import { valhallaBody } from '../../js/routing.js';

const [, , what, ...args] = process.argv;
const UA = { 'user-agent': 'DishaMaps-test/1 (+https://github.com/satyam8h/disha-maps)' };
const { cities } = JSON.parse(fs.readFileSync('offline/cities.json'));
const CITIES = ['Jaipur', 'Hosur', 'Bengaluru', 'Shimla'];
const boxOf = (name) => { const [, , , x, y, w, h] = cities.find((c) => c[0] === name); return blockBox(x, y, w, h); };
const TRIP = JSON.parse(fs.readFileSync(new URL('./trip.json', import.meta.url)));
const tripLine = decodePolyline(TRIP.shape, 6);
const tilesFor = (name) => (name === 'Trip' ? roadTiles(tripLine, [tripLine[0], tripLine[tripLine.length - 1]]) : boxTiles(boxOf(name))).filter(([z]) => z === 14);
const boxes = () => Object.fromEntries([...CITIES.map((c) => [c, boxOf(c)]), ['Trip', tilesFor('Trip').reduce((b, [z, x, y]) => { const q = blockBox(x, y, 1, 1); return [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; }, [180, 90, -180, -90])]]);

/** Keeps only some layers of a tile: a tile is just its layers, one after the other. */
function cut(b, names) {
  const out = []; let p = 0;
  const v = () => { let r = 0, m = 1, x; do { x = b[p++]; r += (x & 127) * m; m *= 128; } while (x & 128); return r; };
  while (p < b.length) { const start = p; v(); const n = v(), end = p + n; let name = ''; while (p < end) { const t = v(); if (t >> 3 === 1) { const l = v(); name = b.subarray(p, p + l).toString(); break; } if ((t & 7) === 2) { const l = v(); p += l; } else v(); } p = end; if (names.includes(name)) out.push(b.subarray(start, end)); }
  return Buffer.concat(out);
}

if (what === 'config') console.log(JSON.stringify({ directory: args[0], extracts: Object.entries(boxes()).map(([n, bbox]) => ({ output: `${n}.osm.pbf`, bbox })) }));

if (what === 'tiles') {
  const out = args[0], url = (await (await fetch('https://tiles.openfreemap.org/planet')).json()).tiles[0];
  for (const name of [...CITIES, 'Trip']) {
    const tiles = tilesFor(name), parts = [], list = []; let i = 0, whole = 0, cutTo = 0;
    await Promise.all([0, 1, 2, 3].map(async () => { while (i < tiles.length) { const [z, x, y] = tiles[i++]; let r; for (let n = 0; n < 5; n++) { try { r = await fetch(url.replace('{z}', z).replace('{x}', x).replace('{y}', y), { headers: UA }); if (r.ok) break; } catch { /* again */ } await new Promise((ok) => setTimeout(ok, 2000)); } const b = Buffer.from(await r.arrayBuffer()), c = cut(b, ['transportation', 'transportation_name']); whole += b.length; cutTo += c.length; list.push([x, y, c]); } }));
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [x, y, c] of list) { const h = Buffer.alloc(12); h.writeUInt32LE(x, 0); h.writeUInt32LE(y, 4); h.writeUInt32LE(c.length, 8); parts.push(h, c); }
    fs.writeFileSync(path.join(out, `${name}.tiles.gz`), zlib.gzipSync(Buffer.concat(parts), { level: 9 }));
    console.log(name, 'tiles', tiles.length, 'whole MB', (whole / 1e6).toFixed(1), 'roads MB', (cutTo / 1e6).toFixed(1));
  }
}

/** Pairs of places to go between: spots on roads, picked by chance, but the same ones each time. */
async function makePairs(out) {
  const { layer } = await import('./mvt.mjs'); let seed = 20261224; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pairs = [], far = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180), a[1] - b[1]) * 111.2;
  const spots = {};
  for (const name of [...CITIES, 'Trip']) {
    const b = zlib.gunzipSync(fs.readFileSync(path.join(out, `${name}.tiles.gz`))), list = []; let p = 0;
    while (p < b.length) { const x = b.readUInt32LE(p), y = b.readUInt32LE(p + 4), n = b.readUInt32LE(p + 8); p += 12; for (const f of layer(b.subarray(p, p + n), 'transportation').features) if (f.type === 2 && ['minor', 'tertiary', 'secondary', 'primary'].includes(f.tags.class) && f.tags.access !== 'no') for (const l of f.lines) { const v = l[Math.floor(l.length / 2)]; if (v[0] < 0 || v[1] < 0 || v[0] > 4095 || v[1] > 4095) continue; list.push([((x + v[0] / 4096) / 16384) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + v[1] / 4096)) / 16384))) * 180) / Math.PI]); } p += n; }
    spots[name] = list;
  }
  const want = { Jaipur: { drive: 40, moto: 12, walk: 12, bike: 6 }, Bengaluru: { drive: 40, moto: 12, walk: 12, bike: 6 }, Shimla: { drive: 40, moto: 12, walk: 12, bike: 6 }, Hosur: { drive: 20 } }, reach = { drive: [1, 25], moto: [1, 20], walk: [0.4, 4], bike: [1, 9] };
  for (const [name, modes] of Object.entries(want)) for (const [mode, n] of Object.entries(modes)) { const box = boxOf(name), inner = ([lon, lat]) => lon > box[0] + 0.02 && lon < box[2] - 0.02 && lat > box[1] + 0.02 && lat < box[3] - 0.02, ok = spots[name].filter(inner); let made = 0; while (made < n) { const a = ok[Math.floor(rnd() * ok.length)], c = ok[Math.floor(rnd() * ok.length)], d = far(a, c); if (d < reach[mode][0] || d > reach[mode][1]) continue; pairs.push({ place: name, mode, from: a.map((v) => +v.toFixed(6)), to: c.map((v) => +v.toFixed(6)) }); made++; } }
  const end = tripLine[tripLine.length - 1]; for (let i = 0; i < 15; i++) { const a = spots.Trip[Math.floor(rnd() * spots.Trip.length)]; pairs.push({ place: 'Trip', mode: 'drive', from: a.map((v) => +v.toFixed(6)), to: end.map((v) => +v.toFixed(6)) }); }
  return pairs;
}

if (what === 'online') {
  const out = args[0], pairs = await makePairs(out);
  const res = []; let bad = 0;
  for (const p of pairs) {
    const body = valhallaBody([{ lat: p.from[1], lon: p.from[0] }, { lat: p.to[1], lon: p.to[0] }], p.mode, {}, 'en-US', false);
    const t = Date.now(); let json = null, status = 0;
    for (let n = 0; n < 3 && !json; n++) { try { const r = await fetch(`https://valhalla1.openstreetmap.de/route?json=${encodeURIComponent(JSON.stringify(body))}`, { headers: UA }); status = r.status; json = await r.json(); if (status === 429 || status >= 500) { json = null; await new Promise((ok) => setTimeout(ok, 8000)); } } catch { await new Promise((ok) => setTimeout(ok, 5000)); } }
    if (!json?.trip) bad++;
    res.push({ ...p, status, ms: Date.now() - t, error: json?.error, summary: json?.trip?.summary, shape: json?.trip?.legs?.[0]?.shape, maneuvers: json?.trip?.legs?.[0]?.maneuvers?.map((m) => ({ type: m.type, names: m.street_names, length: m.length, time: m.time, at: m.begin_shape_index, text: m.instruction, exit: m.roundabout_exit_count })) });
    await new Promise((ok) => setTimeout(ok, 1100));
  }
  fs.writeFileSync(path.join(out, 'online.json.gz'), zlib.gzipSync(JSON.stringify(res)));
  console.log('asked', res.length, 'without a route', bad);
}

const unescape = (s) => s.replace(/%([0-9a-fA-F]+)%/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
const tagsOf = (s) => Object.fromEntries(s.split(',').filter(Boolean).map((kv) => kv.split('=').map(unescape)));
const lines = (f) => readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
const KEEP = /^(highway|oneway|junction|name|name:en|name:hi|ref|maxspeed|access|motor_vehicle|motorcar|motorcycle|vehicle|bicycle|foot|service|surface|tracktype|smoothness|bridge|tunnel|layer|lanes|toll|oneway:.*|construction|area|destination|barrier|restriction.*|type|except|route|living_street|width|motorroad|traffic_signals|access:conditional|motor_vehicle:conditional|bollard|locked)$/;

if (what === 'truth') {
  const [name, opl, out] = args, nodes = new Map(), ways = [], rel = [], points = [];
  for await (const l of lines(opl)) {
    const f = l.split(' '), id = f[0].slice(1), get = (c) => f.find((x, i) => i && x[0] === c)?.slice(1) || '';
    const tags = Object.fromEntries(Object.entries(tagsOf(get('T'))).filter(([k]) => KEEP.test(k)));
    if (l[0] === 'n') { nodes.set(id, [Math.round(+get('x') * 1e7), Math.round(+get('y') * 1e7)]); if (tags.barrier || tags.highway) points.push([id, tags]); }
    else if (l[0] === 'w') { if (tags.highway) ways.push({ id: +id, tags, n: get('N').split(',').map((x) => x.slice(1)) }); }
    else if (l[0] === 'r' && tags.type === 'restriction') rel.push({ id: +id, tags, m: get('M').split(',').map((x) => { const [, t, ref, role] = /^([nwr])(\d+)@(.*)$/.exec(x) || []; return [t, +ref, role]; }) });
  }
  const at = new Map(), xy = []; for (const w of ways) { w.n = w.n.filter((id) => nodes.has(id)).map((id) => { if (!at.has(id)) { at.set(id, xy.length / 2); xy.push(...nodes.get(id)); } return at.get(id); }); }
  fs.writeFileSync(path.join(out, `${name}.truth.json.gz`), zlib.gzipSync(JSON.stringify({ xy, ways, restrictions: rel, points: points.filter(([id]) => at.has(id)).map(([id, t]) => [at.get(id), t]), viaNodes: Object.fromEntries(rel.flatMap((r) => r.m.filter((m) => m[0] === 'n').map((m) => [m[1], at.get(String(m[1]))]))) }), { level: 9 }));
  console.log(name, 'ways', ways.length, 'points', xy.length / 2, 'restrictions', rel.length, 'gz MB', (fs.statSync(path.join(out, `${name}.truth.json.gz`)).size / 1e6).toFixed(1));
}

if (what === 'main') {
  const [opl, out] = args, CAP = 30e6; const ids = new Float64Array(CAP), lon = new Int32Array(CAP), lat = new Int32Array(CAP), uses = new Uint8Array(CAP); let n = 0; const ways = [];
  const find = (id) => { let a = 0, b = n - 1; while (a <= b) { const m = (a + b) >> 1; if (ids[m] === id) return m; if (ids[m] < id) a = m + 1; else b = m - 1; } return -1; };
  for await (const l of lines(opl)) {
    if (l[0] === 'n') { const f = l.split(' '); ids[n] = +f[0].slice(1); for (const x of f) { if (x[0] === 'x') lon[n] = Math.round(+x.slice(1) * 1e5); else if (x[0] === 'y') lat[n] = Math.round(+x.slice(1) * 1e5); } n++; }
    else if (l[0] === 'w') { const f = l.split(' '), tags = tagsOf(f.find((x) => x[0] === 'T')?.slice(1) || ''), refs = (f.find((x) => x[0] === 'N')?.slice(1) || '').split(',').map((x) => find(+x.slice(1))).filter((i) => i >= 0); if (refs.length > 1) { ways.push([tags, Int32Array.from(refs)]); refs.forEach((r, i) => { uses[r] = Math.min(250, uses[r] + (i === 0 || i === refs.length - 1 ? 2 : 1)); }); } }
  }
  const CL = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], km = {};
  for (const upto of [3, 4, 5]) {
    const names = new Map(), node = new Map(), head = [], geo = []; let edges = 0, kept = 0, pn = [0, 0];
    const put = (a, v) => { v = v < 0 ? -v * 2 - 1 : v * 2; while (v > 127) { a.push((v % 128) | 128); v = Math.floor(v / 128); } a.push(v); };
    for (const [tags, refs] of ways) {
      const cl = CL.indexOf(tags.highway.replace('_link', '')); if (cl < 0 || cl >= upto) continue;
      const nm = tags.ref || tags['name:en'] || tags.name || ''; if (!names.has(nm)) names.set(nm, names.size);
      let start = 0;
      for (let i = 1; i < refs.length; i++) {
        if (i < refs.length - 1 && uses[refs[i]] < 2) continue;
        // the line between two junctions, thinned out to 15 m
        const pts = []; for (let k = start; k <= i; k++) pts.push([lon[refs[k]], lat[refs[k]]]);
        let len = 0; for (let k = 1; k < pts.length; k++) len += Math.hypot((pts[k][0] - pts[k - 1][0]) * Math.cos(pts[k][1] * 1.745e-7), pts[k][1] - pts[k - 1][1]) * 1.113;
        km[tags.highway] = (km[tags.highway] || 0) + (upto === 5 ? len / 1000 : 0);
        const keep = [0, pts.length - 1], todo = [[0, pts.length - 1]];
        while (todo.length) { const [a, b] = todo.pop(); let far = 0, at = -1; const dx = pts[b][0] - pts[a][0], dy = pts[b][1] - pts[a][1], L = Math.hypot(dx, dy) || 1; for (let k = a + 1; k < b; k++) { const d = Math.abs((pts[k][0] - pts[a][0]) * dy - (pts[k][1] - pts[a][1]) * dx) / L; if (d > far) { far = d; at = k; } } if (far > 13) { keep.push(at); todo.push([a, at], [at, b]); } }
        keep.sort((a, b) => a - b);
        const ends = [refs[start], refs[i]].map((r) => { if (!node.has(r)) { node.set(r, node.size); put(geo, lon[r] - pn[0]); put(geo, lat[r] - pn[1]); pn = [lon[r], lat[r]]; } return node.get(r); });
        const oneway = tags.oneway === 'yes' || tags.junction === 'roundabout' || (tags.highway === 'motorway' && tags.oneway !== 'no') ? 1 : 0;
        head.push(cl * 4 + (tags.highway.endsWith('_link') ? 2 : 0) + oneway); put(head, ends[0] - edges); put(head, ends[1] - ends[0]); put(head, names.get(nm)); put(head, Math.round(len / 5)); head.push(keep.length - 2 > 255 ? 255 : keep.length - 2);
        let q = pts[0]; for (const k of keep.slice(1, -1)) { put(geo, pts[k][0] - q[0]); put(geo, pts[k][1] - q[1]); q = pts[k]; kept++; }
        edges++; start = i;
      }
    }
    const raw = [Buffer.from(head), Buffer.from(geo), Buffer.from([...names.keys()].join('\n'))], g = raw.map((b) => zlib.gzipSync(b, { level: 9 }).length);
    console.log('India', CL.slice(0, upto).join('+'), { junctions: node.size, edges, bends: kept, names: names.size, rawMB: +(raw.reduce((s, b) => s + b.length, 0) / 1e6).toFixed(1), gzMB: +(g.reduce((s, b) => s + b, 0) / 1e6).toFixed(1), linksOnlyMB: +((g[0] + g[2]) / 1e6).toFixed(1) });
  }
  console.log('km', JSON.stringify(Object.fromEntries(Object.entries(km).map(([k, v]) => [k, Math.round(v)]))));
}
