// Makes offline/roads.json: what a phone needs to find a way by itself and cannot read from the map tiles
// (js/roadrules.js reads it). For all of India, from OpenStreetMap:
//   closed   roads that are closed to cars, to two-wheelers or to both, though the tiles show them as open
//   blocked  bollards, blocks and the like in the middle of a road
//   round    roundabouts, each piece in the direction in which it is driven
//   turns    forbidden turns at junctions
// and the usual speeds per state and kind of road, from github.com/OpenStreetMapSpeeds/schema (MIT licence).
//
//   node tools/offline/roads.mjs <rules.opl> <default_speeds.json>      (roads.sh makes the first one)

import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';

const [, , opl, speedsFile] = process.argv;
const SIZE = 16384 * 4096; // the world in units of 1/4096 of a zoom 14 tile: about half a metre
const ux = (lon) => Math.round(((lon + 180) / 360) * SIZE);
const uy = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return Math.round((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * SIZE); };
const NO = new Set(['no', 'private', 'permit', 'military', 'emergency', 'psv', 'agricultural', 'forestry', 'delivery', 'customers']);
const DRIVE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|service|track)(_link)?$/;
const says = (t, keys) => { for (const k of keys) if (t[k] !== undefined) return NO.has(t[k]); return false; };
const unescape = (s) => s.replace(/%([0-9a-fA-F]+)%/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
const tagsOf = (s) => Object.fromEntries(s.split(',').filter(Boolean).map((kv) => kv.split('=').map(unescape)));

const ways = new Map(), rules = [], posts = [], count = {};
const add = (k) => { count[k] = (count[k] || 0) + 1; };
for await (const line of readline.createInterface({ input: fs.createReadStream(opl), crlfDelay: Infinity })) {
  const f = line.split(' '), get = (c) => f.find((x, i) => i && x[0] === c)?.slice(1) || '';
  const t = tagsOf(get('T'));
  if (line[0] === 'n') { if (t.barrier) posts.push([ux(+get('x')), uy(+get('y')), t]); }
  else if (line[0] === 'w') {
    if (!t.highway) continue;
    const pts = get('N').split(',').map((s) => /^n(\d+)x([-\d.]+)y([-\d.]+)$/.exec(s)).filter(Boolean).map((m) => [ux(+m[2]), uy(+m[3]), m[1]]);
    if (pts.length > 1) ways.set(f[0].slice(1), { t, pts });
  } else if (line[0] === 'r' && t.type === 'restriction') rules.push({ t, m: get('M').split(',').map((s) => /^([nwr])(\d+)@(.*)$/.exec(s)).filter(Boolean).map((m) => ({ type: m[1], id: m[2], role: m[3] })) });
}

/** Leaves out the points that a line hardly needs. */
function thin(p, off) {
  const keep = new Uint8Array(p.length), todo = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], L = Math.hypot(dx, dy);
    let far = 0, at = -1;
    for (let k = a + 1; k < b; k++) { const d = L ? Math.abs((p[k][0] - p[a][0]) * dy - (p[k][1] - p[a][1]) * dx) / L : Math.hypot(p[k][0] - p[a][0], p[k][1] - p[a][1]); if (d > far) { far = d; at = k; } }
    if (far > off) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

const closed = [], round = [], turns = [], blocked = [];
for (const { t, pts } of ways.values()) {
  if (!DRIVE.test(t.highway)) continue;
  const car = says(t, ['motorcar', 'motor_vehicle', 'vehicle']), moto = says(t, ['motorcycle', 'motor_vehicle', 'vehicle']);
  if ((car || moto) && !NO.has(t.access)) { add('closed'); closed.push([(car ? 1 : 0) | (moto ? 2 : 0), thin(pts, 2)]); }
  if (t.junction === 'roundabout' || t.junction === 'circular') { add('round'); round.push([0, thin(t.oneway === '-1' ? [...pts].reverse() : pts, 2.6)]); }
}
/** The direction, in 256 steps, in which a road leaves a junction: to the point about 13 m along it. */
function leaves(pts, i, step) {
  let [x, y] = pts[i], left = 24;
  const [vx, vy] = pts[i];
  for (let k = i + step; k >= 0 && k < pts.length; k += step) {
    const d = Math.hypot(pts[k][0] - x, pts[k][1] - y);
    if (d >= left) { x += ((pts[k][0] - x) * left) / d; y += ((pts[k][1] - y) * left) / d; break; }
    left -= d; [x, y] = pts[k];
  }
  return (Math.round((Math.atan2(x - vx, vy - y) / (2 * Math.PI)) * 256) + 256) & 255;
}
for (const { t, m } of rules) {
  const via = m.filter((x) => x.role === 'via'), from = ways.get(m.find((x) => x.role === 'from')?.id), to = ways.get(m.find((x) => x.role === 'to')?.id);
  const kind = t.restriction || t['restriction:motorcar'] || '';
  if (!kind || !from || !to || via.length !== 1 || via[0].type !== 'n') { add('turns left out'); continue; }
  const ends = (w) => { const i = w.pts.findIndex((p) => p[2] === via[0].id); return i < 0 ? null : { p: w.pts[i], dirs: [i > 0 && leaves(w.pts, i, -1), i < w.pts.length - 1 && leaves(w.pts, i, 1)].filter((d) => d !== false) }; };
  const a = ends(from), b = ends(to);
  if (!a || !b) { add('turns left out'); continue; }
  add('turns');
  turns.push([a.p[0], a.p[1], a.dirs, b.dirs, (kind.startsWith('only') ? 1 : 0) | (/motorcycle/.test(t.except || '') ? 2 : 0) | (kind.includes('u_turn') ? 64 : 0)]);
}
for (const [x, y, t] of posts) {
  if (/^(yes|permissive|designated|destination)$/.test(t.motor_vehicle || t.vehicle || t.access || '')) continue;
  const both = ['block', 'jersey_barrier', 'debris', 'planter', 'log', 'stile', 'turnstile', 'full-height_turnstile', 'kissing_gate', 'motorcycle_barrier'].includes(t.barrier);
  if (both || ['bollard', 'cycle_barrier', 'chain'].includes(t.barrier)) { add('blocked'); blocked.push([x, y, both ? 3 : 1]); }
}

// ---- packed: numbers as small steps from the one before, like in a map tile ----
const put = (a, v) => { v = v < 0 ? -v * 2 - 1 : v * 2; while (v > 127) { a.push((v % 128) | 128); v = Math.floor(v / 128); } a.push(v); };
const near = (a, b) => (a[0] >> 16) - (b[0] >> 16) || a[1] - b[1];
function lines(list) {
  const out = [];
  let px = 0, py = 0;
  for (const [k, p] of list.sort((a, b) => near(a[1][0], b[1][0]))) {
    put(out, p[0][0] - px); put(out, p[0][1] - py); out.push(k); put(out, p.length);
    for (let i = 1; i < p.length; i++) { put(out, p[i][0] - p[i - 1][0]); put(out, p[i][1] - p[i - 1][1]); }
    [px, py] = p[0];
  }
  return out;
}
function spots(list, more) {
  const out = [];
  let px = 0, py = 0;
  for (const s of list.sort(near)) { put(out, s[0] - px); put(out, s[1] - py); more(out, s); [px, py] = s; }
  return out;
}
const b64 = (a) => Buffer.from(a).toString('base64');

// ---- speeds: per state, for country, suburb and town: the 8 kinds of road, and 5 kinds of ramp ----
const CODE = { 'Andaman and Nicobar': 'AN', 'Andhra Pradesh': 'AP', 'Arunachal Pradesh': 'AR', Assam: 'AS', Bihar: 'BR', Chandigarh: 'CH', Chhattisgarh: 'CT', 'Daman and Diu, Dadra and Nagar Haveli': 'DD', Delhi: 'DL', Goa: 'GA', Gujarat: 'GJ', Haryana: 'HR', 'Himachal Pradesh': 'HP', 'Jammu and Kashmir': 'JK', Jharkhand: 'JH', Karnataka: 'KA', Kerala: 'KL', Ladakh: 'JK', 'Madhya Pradesh': 'MP', Maharashtra: 'MH', Manipur: 'MN', Meghalaya: 'ML', Mizoram: 'MZ', Nagaland: 'NL', Odisha: 'OR', Puducherry: 'PY', Punjab: 'PB', Rajasthan: 'RJ', Sikkim: 'SK', 'Tamil Nadu': 'TN', Telangana: 'TG', Tripura: 'TR', 'Uttar Pradesh': 'UP', Uttarakhand: 'UT', 'West Bengal': 'WB' };
const table = JSON.parse(fs.readFileSync(speedsFile)).filter((s) => s['iso3166-1'] === 'IN'), speeds = {};
for (const s of table) speeds[s['iso3166-2'] || 'IN'] = ['rural', 'suburban', 'urban'].map((zone) => [...s[zone].way, ...s[zone].link_turning].map((v) => v || 0));
const { states, cities } = JSON.parse(fs.readFileSync(new URL('../../offline/cities.json', import.meta.url)));
const towns = {};
for (const [, , st, x, y, w, h] of cities) { const c = CODE[states[st]?.[0]]; if (speeds[c]) (towns[c] ||= []).push([Math.round(x + w / 2), Math.round(y + h / 2)]); }

const data = {
  v: 1, made: new Date().toISOString().slice(0, 10), credit: 'Roads © OpenStreetMap contributors (ODbL). Speeds © 2021 OpenStreetMapSpeeds (MIT licence, github.com/OpenStreetMapSpeeds/schema).', box: [68, 6, 97.5, 37.2],
  closed: b64(lines(closed)), round: b64(lines(round)), blocked: b64(spots(blocked, (a, s) => a.push(s[2]))),
  turns: b64(spots(turns, (a, [, , f, t, k]) => a.push(k, f.length, ...f, t.length, ...t))),
  speeds, towns,
};
const file = new URL('../../offline/roads.json', import.meta.url), text = JSON.stringify(data);
fs.writeFileSync(file, text);
console.log(JSON.stringify(count), (text.length / 1000).toFixed(0), 'KB,', (zlib.gzipSync(text).length / 1000).toFixed(0), 'KB packed; per part', Object.entries(data).map(([k, v]) => `${k} ${(JSON.stringify(v).length / 1000).toFixed(0)}`).join(', '));
