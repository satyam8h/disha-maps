// The main roads of India, for a way from city to city without internet: offline/main-roads.bin, which
// tools/offline/main.mjs makes. Runs in the road worker (js/roadworker.js).
//
// In the saved maps every road is known. Between them only motorways, trunk, primary and secondary roads are, and the
// tertiary roads that some good way between two places needs.
// Here the two are made one network: the main roads end where a saved map begins, and are joined there to
// the same road in the map. js/roadfind.js and js/roadsteps.js then need not know the difference.

import { F, RoadNet, lonOf, latOf, metresAt, xOf, yOf } from './roadnet.js';
import { applyTurns, speedsAt } from './roadrules.js';

/** The roads come in squares of 64 by 64 map tiles of zoom 14. */
export const BLOCK = 64 * 4096;
const LINK = 4, ONEWAY = 8, ROUND = 16, TOLL = 32, FAST = 64, BRIDGE = 128;
const SMALL = 8; // (in the second byte) a tertiary road
const TILE = 4096, DEN = [0, 6, 12]; // country, suburb, town, as RoadNet counts them

const unpack = async (blob) => new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

export class MainRoads {
  /** @param blob the whole file; only the parts that are needed are read from it */
  static async open(blob) {
    const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true), m = new MainRoads();
    m.head = JSON.parse(await blob.slice(4, 4 + size).text());
    if (m.head.v !== 1) throw new Error('Another kind of main roads');
    m.blob = blob; m.at = 4 + size;
    return m;
  }

  _part([from, length]) { return unpack(this.blob.slice(this.at + from, this.at + from + length)); }

  async names() {
    return (this._names ||= new TextDecoder().decode(await this._part(this.head.names)).split('\n').map((s) => { const [name, hi, ref] = s.split('\t'); return { name, hi, ref }; }));
  }

  /** The squares that a way between these places may come through: up to a quarter longer than the straight line, and 60 km more. */
  between(points, times = 1.25, metres = 60000) {
    const P = (points.length > 1 ? points : [points[0], points[0]]).map((p) => [xOf(p.lon), yOf(p.lat)]), out = new Set();
    for (const [bx, by] of this.head.blocks) {
      const from = ([x, y]) => Math.hypot(Math.max(bx * BLOCK - x, 0, x - (bx + 1) * BLOCK), Math.max(by * BLOCK - y, 0, y - (by + 1) * BLOCK));
      for (let i = 1; i < P.length; i++) { const [a, b] = [P[i - 1], P[i]], more = metres / metresAt((a[1] + b[1]) / 2); if (from(a) + from(b) <= Math.hypot(a[0] - b[0], a[1] - b[1]) * times + more) { out.add(`${bx},${by}`); break; } }
    }
    return out;
  }

  /** Reads squares. -> { nx, ny, from, to, kind, zone, name, longer, shape, px, py } */
  async read(keys) {
    const list = this.head.blocks.filter(([x, y]) => keys.has(`${x},${y}`)), raw = await Promise.all(list.map(([, , from, length]) => this._part([from, length])));
    const heads = raw.map((b) => { const r = reader(b), h = Array.from({ length: 10 }, () => r.number()); return { nodes: h[0], roads: h[1], cols: h.slice(2), at: r.p }; });
    const total = (f) => heads.reduce((n, h) => n + f(h), 0), N = total((h) => h.nodes), E = total((h) => h.roads);
    const g = { nx: new Int32Array(N), ny: new Int32Array(N), from: new Int32Array(E), to: new Int32Array(E), kind: new Uint8Array(E), zone: new Uint8Array(E), name: new Uint32Array(E), longer: new Uint8Array(E), shape: new Int32Array(E + 1) };
    const many = new Int32Array(E), num = new Int32Array(N), far = new Map(); // (junctions of the next square, by place)
    let n0 = 0, e0 = 0;
    const firsts = [];
    raw.forEach((b, k) => { // junctions and roads
      const h = heads[k], [bx, by] = list[k], cols = [];
      let p = h.at;
      for (const c of h.cols) { cols.push(b.subarray(p, p + c)); p += c; }
      const node = reader(cols[0]), ends = reader(cols[3]), name = reader(cols[4]), count = reader(cols[5]);
      let x = bx * BLOCK, y = by * BLOCK, a = 0, nm = 0;
      for (let i = 0; i < h.nodes; i++) {
        x += node.number(); y += node.number(); g.nx[n0 + i] = x; g.ny[n0 + i] = y; num[n0 + i] = n0 + i;
      }
      g.kind.set(cols[1], e0); g.zone.set(cols[2], e0); g.longer.set(cols[6], e0);
      for (let i = 0; i < h.roads; i++) { a += ends.number(); g.from[e0 + i] = n0 + a; g.to[e0 + i] = n0 + a + ends.number(); nm += name.number(); g.name[e0 + i] = nm; many[e0 + i] = count.number(); }
      firsts.push([n0, e0, cols[7]]);
      n0 += h.nodes; e0 += h.roads;
    });
    // A junction outside its own square is there a second time, in the other one
    const place = (i) => g.nx[i] * 67108864 + g.ny[i], out = (i, k) => Math.floor(g.nx[i] / BLOCK) !== list[k][0] || Math.floor(g.ny[i] / BLOCK) !== list[k][1];
    firsts.forEach(([n], k) => { for (let i = n; i < n + heads[k].nodes; i++) if (out(i, k)) far.set(place(i), -1); });
    if (far.size) {
      firsts.forEach(([n], k) => { for (let i = n; i < n + heads[k].nodes; i++) if (!out(i, k) && far.has(place(i))) far.set(place(i), i); });
      firsts.forEach(([n], k) => { for (let i = n; i < n + heads[k].nodes; i++) if (out(i, k)) { const j = far.get(place(i)); if (j < 0) far.set(place(i), i); else num[i] = j; } });
      for (let e = 0; e < E; e++) { g.from[e] = num[g.from[e]]; g.to[e] = num[g.to[e]]; }
    }
    for (let e = 0; e < E; e++) g.shape[e + 1] = g.shape[e] + many[e];
    g.px = new Int32Array(g.shape[E]); g.py = new Int32Array(g.shape[E]);
    firsts.forEach(([n, e1, col], k) => {
      const r = reader(col), h = heads[k];
      for (let e = e1; e < e1 + h.roads; e++) { let x = g.nx[g.from[e]], y = g.ny[g.from[e]]; for (let i = g.shape[e]; i < g.shape[e + 1]; i++) { x += r.number() * 8; y += r.number() * 8; g.px[i] = x; g.py[i] = y; } }
    });
    return g;
  }
}

/** Numbers as the tool packs them. */
function reader(b) {
  const r = { p: 0, number() { let v = 0, m = 1, x; do { x = b[r.p++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v & 1 ? -(v + 1) / 2 : v / 2; } };
  return r;
}

/**
 * One network of the roads in saved maps and the main roads around them.
 * @param own a RoadNet of the saved tiles, with its rules, or null  @param tiles a Set of x * 2^14 + y, the saved ones
 * @param g from read()  @param names from names()  @param rules offline/roads.json, for the speeds
 */
export function joined(own, tiles, g, names, rules) {
  const E0 = own?.E || 0, N0 = own?.N || 0, inside = (x, y) => tiles.has(Math.floor(x / TILE) * 16384 + Math.floor(y / TILE));
  const nx = own ? Array.from(own.nx) : [], ny = own ? Array.from(own.ny) : [];
  const add = { from: [], to: [], cls: [], flags: [], len: [], shape: [], px: [], py: [], e: [] };
  // ---- the loose ends of the saved map, where its roads are cut off ----
  const loose = new Map(), hash = (x, y) => `${x >> 7},${y >> 7}`;
  if (own) for (let v = 0; v < N0; v++) {
    const x = nx[v], y = ny[v];
    if (own.first[v + 1] - own.first[v] !== 1 || (x % TILE && y % TILE)) continue;
    const e = own.out[own.first[v]] >> 1;
    if (own.cls[e] > 4) continue;
    const k = hash(x, y);
    if (!loose.has(k)) loose.set(k, []);
    loose.get(k).push({ v, x, y, c: own.cls[e], one: !!(own.flags[e] & F.oneway), leaves: own.to[e] === v });
  }
  const num = new Map(), taken = new Set();
  const node = (i) => { if (!num.has(i)) { num.set(i, nx.length); nx.push(g.nx[i]); ny.push(g.ny[i]); } return num.get(i); };
  /** The end of a main road at the edge of a saved map: the loose end there of the same road, or a point of its own. */
  const joint = (x, y, c, one, arrives) => {
    let best = null, near = 60; // about 28 m
    for (let cx = (x >> 7) - 1; cx <= (x >> 7) + 1; cx++) for (let cy = (y >> 7) - 1; cy <= (y >> 7) + 1; cy++) for (const o of loose.get(`${cx},${cy}`) || []) {
      if (o.one !== one || (one && o.leaves === arrives)) continue; // (a one-way road goes on in the same direction)
      const d = Math.hypot(o.x - x, o.y - y) + Math.abs(o.c - c) * 20 + (taken.has(o.v) ? 15 : 0);
      if (d < near) { near = d; best = o; }
    }
    if (best) { taken.add(best.v); return best.v; }
    nx.push(x); ny.push(y);
    return nx.length - 1;
  };
  const flagsOf = (k) => (k & LINK ? F.ramp : 0) | (k & ONEWAY ? F.oneway : 0) | (k & TOLL ? F.toll : 0) | (k & FAST ? F.expressway : 0) | (k & BRIDGE ? F.bridge : 0);
  const classOf = (e) => (g.zone[e] & SMALL ? 4 : g.kind[e] & 3);
  const road = (e, from, to, bends) => {
    const m = metresAt(ny[from]), longer = 1 + g.longer[e] / 1000;
    let x = nx[from], y = ny[from], len = 0;
    add.shape.push(add.px.length);
    for (let i = 0; i < bends.length; i += 2) { len += Math.hypot(bends[i] - x, bends[i + 1] - y); x = bends[i]; y = bends[i + 1]; add.px.push(x); add.py.push(y); }
    len += Math.hypot(nx[to] - x, ny[to] - y);
    add.from.push(from); add.to.push(to); add.cls.push(classOf(e)); add.flags.push(flagsOf(g.kind[e])); add.len.push(len * m * longer); add.e.push(e);
  };
  for (let e = 0; e < g.from.length; e++) {
    const P = [g.nx[g.from[e]], g.ny[g.from[e]]];
    for (let i = g.shape[e]; i < g.shape[e + 1]; i++) P.push(g.px[i], g.py[i]);
    P.push(g.nx[g.to[e]], g.ny[g.to[e]]);
    const bends = P.slice(2, -2);
    if (!tiles.size) { road(e, node(g.from[e]), node(g.to[e]), bends); continue; }
    // ---- cut where it goes into a saved map ----
    const c = classOf(e), one = !!(g.kind[e] & ONEWAY);
    let start = inside(P[0], P[1]) ? -1 : node(g.from[e]), row = [];
    for (let i = 2; i < P.length; i += 2) {
      const ax = P[i - 2], ay = P[i - 1], dx = P[i] - ax, dy = P[i + 1] - ay, cuts = [];
      for (const [a, d] of [[ax, dx], [ay, dy]]) if (d) for (let q = Math.floor(Math.min(a, a + d) / TILE) + 1; q * TILE <= Math.max(a, a + d); q++) cuts.push((q * TILE - a) / d);
      cuts.sort((p, q) => p - q);
      cuts.push(1);
      let t0 = 0;
      for (const t of cuts) { // the piece from t0 to t lies in one tile
        if (t <= t0) continue;
        const mx = ax + ((t0 + t) / 2) * dx, my = ay + ((t0 + t) / 2) * dy, x = Math.round(ax + t0 * dx), y = Math.round(ay + t0 * dy);
        if (inside(mx, my)) { if (start >= 0) { road(e, start, joint(x, y, c, one, true), row); start = -1; } } else if (start < 0) { start = joint(x, y, c, one, false); row = []; }
        t0 = t;
      }
      if (start >= 0 && i < P.length - 2) row.push(P[i], P[i + 1]);
    }
    if (start >= 0) road(e, start, node(g.to[e]), row);
  }
  // ---- together ----
  const E = E0 + add.from.length, B0 = own ? own.px.length : 0;
  const both = (Type, a, b, n = b.length, f = (v) => v) => { const o = new Type(E0 + n); if (a) o.set(a.subarray(0, E0)); for (let i = 0; i < n; i++) o[E0 + i] = f(b[i], i); return o; };
  const px = new Int32Array(B0 + add.px.length), py = new Int32Array(px.length);
  if (own) { px.set(own.px); py.set(own.py); }
  px.set(add.px, B0); py.set(add.py, B0);
  add.shape.push(add.px.length);
  const net = {
    nx: Int32Array.from(nx), ny: Int32Array.from(ny), from: both(Int32Array, own?.from, add.from), to: both(Int32Array, own?.to, add.to), cls: both(Uint8Array, own?.cls, add.cls), flags: both(Uint16Array, own?.flags, add.flags), len: both(Float32Array, own?.len, add.len),
    shape: both(Int32Array, own?.shape, add.shape, add.shape.length, (v) => v + B0), px, py,
  };
  const kept = own?.names || [{ name: '', hi: '', ref: '' }], ids = new Map(), all = kept.slice(), known = new Map(kept.map((n, i) => [`${n.name}|${n.ref}`, i]));
  const nameId = (i) => { if (!ids.has(i)) { const n = names[i] || names[0], k = `${n.name}|${n.ref}`; let id = known.get(k); if (id === undefined) { id = all.length; all.push(n); known.set(k, id); } ids.set(i, id); } return ids.get(i); };
  const area = areasOf(net, E, rules);
  const made = new RoadNet(net, [], {
    names: all, name: both(Uint32Array, own?.name, add.e, E - E0, (e) => nameId(g.name[e])), den: both(Uint8Array, own?.den, add.e, E - E0, (e) => DEN[g.zone[e] & 3]),
    round: both(Uint8Array, own?.round, add.e, E - E0, (e) => (g.kind[e] & ROUND ? 1 : 0)), shut: both(Uint8Array, own?.shut, add.e, E - E0, (e) => (g.zone[e] & 4 ? 2 : 0)),
    bar: both(Uint8Array, own?.bar, add.e, E - E0, () => 0), turned: both(Int8Array, own?.turned, add.e, E - E0, () => 0), ban: own ? new Map(own.ban) : new Map(), wide: true, ...area,
  });
  applyTurns(made, rules, E0);
  return made;
}

/** The usual speeds differ by state: which of `tables` counts for each road. Looked up by square of about 20 km. */
function areasOf(g, E, rules) {
  const tables = [], area = new Uint8Array(E), squares = new Map(), byText = new Map();
  for (let e = 0; e < E; e++) {
    const x = g.nx[g.from[e]], y = g.ny[g.from[e]], k = Math.floor(x / 40960) * 4096 + Math.floor(y / 40960);
    if (!squares.has(k)) {
      const table = speedsAt(rules, lonOf(x), latOf(y)), text = JSON.stringify(table);
      if (!byText.has(text)) { byText.set(text, tables.length); tables.push(table); }
      squares.set(k, byText.get(text));
    }
    area[e] = squares.get(k);
  }
  return { tables, area };
}
