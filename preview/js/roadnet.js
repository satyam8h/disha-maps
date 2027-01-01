// A road network from the map tiles that are saved on this phone, for finding a way without internet.
// Runs in a worker (js/roadworker.js); js/roadfind.js finds ways in it.
//
// The sharpest tiles (zoom 14, OpenMapTiles schema) hold every road, but as lines to draw: where roads meet
// has to be worked out.
//  - Lines that share a point meet there.
//  - A road that ends on the middle of another one meets it. The other one often has no point there, as
//    tiles leave out the points on straight pieces.
//  - Lines that cross meet, unless one of them is a bridge or a tunnel.
// Each tile is worked out by itself, cut exactly at its edges, and then joined to the ones next to it.
// Checked against OpenStreetMap itself in Jaipur, Bengaluru, Hosur, Shimla and along Jaipur–Ajmer: the best
// way is the same in 98 of 100 trips, and one-way streets are right in more than 99.9% of cases.
//
// Everything is in units of 1/4096 of a zoom 14 tile, counted from the top left of the world: about half a
// metre. Bearings are in 256 steps, 0 is north, 64 is east.

/** The kinds of road. Up to 7 are for driving. */
export const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path', 'footway', 'steps', 'cycleway', 'pedestrian', 'busway'];
export const DRIVABLE = 7;
const CLASS_NO = new Map(CLASSES.map((c, i) => [c, i]));
/** What else the tiles say about a road. */
export const F = { oneway: 1, ramp: 2, toll: 4, private: 8, unpaved: 16, bridge: 32, tunnel: 64, nofoot: 128, nobike: 256, aisle: 512, driveway: 1024, expressway: 2048 };

const SIZE = 4096, ZOOM = 14, WORLD = SIZE * 2 ** ZOOM;
const TOL = 2.05;               // a point this close to a line is on it: the tile's own rounding
const COLS = SIZE / 128 + 1;    // the pieces of line are looked up by square of 128 units
const utf8 = new TextDecoder();

export const xOf = (lon) => ((lon + 180) / 360) * WORLD;
export const yOf = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD; };
export const lonOf = (x) => (x / WORLD) * 360 - 180;
export const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
/** How many metres a unit is, at this height on the map. */
export const metresAt = (y) => 40075016.686 / Math.cosh(Math.PI * (1 - (2 * y) / WORLD)) / WORLD;
export const bearingOf = (dx, dy) => (Math.round((Math.atan2(dx, -dy) / (2 * Math.PI)) * 256) + 256) & 255;

// Growing lists of numbers. Written out for each kind: one that is shared by all is several times slower,
// because the engine then has to ask each time which kind it has.
class Ints { constructor(n = 1024) { this.a = new Int32Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Int32Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Floats { constructor(n = 1024) { this.a = new Float32Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Float32Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Bytes { constructor(n = 1024) { this.a = new Uint8Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Uint8Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Shorts { constructor(n = 1024) { this.a = new Uint16Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Uint16Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Signs { constructor(n = 1024) { this.a = new Int8Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Int8Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }

// ---------------------------------------------------------------------------------------------
// reading a tile (Mapbox Vector Tile). One function with plain variables: this is where the time goes.

/** The roads of a tile, cut at its edges, and the lines that carry their names. */
export function readTile(b) {
  let p = 0;
  const varint = () => { let x = b[p++]; if (x < 128) return x; let v = x & 127, m = 128; do { x = b[p++]; v += (x & 127) * m; m *= 128; } while (x & 128 && p <= b.length); return v; };
  const skip = (type) => { if (type === 0) varint(); else if (type === 2) { const n = varint(); p += n; } else if (type === 5) p += 4; else if (type === 1) p += 8; else throw new Error('Not a map tile'); };
  const text = () => { const n = varint(), s = utf8.decode(b.subarray(p, p + n)); p += n; return s; };
  let roads = null, names = [];
  while (p < b.length) {
    const tag = varint();
    if (tag !== 26) { skip(tag & 7); continue; }
    const n = varint(), from = p, end = p + n;
    let name = '';
    while (p < end) { const f = varint(); if (f === 10) { name = text(); break; } skip(f & 7); }
    if (name === 'transportation' || name === 'transportation_name') {
      // what the features point to comes after them
      const keys = [], values = [], feats = [];
      p = from;
      while (p < end) {
        const f = varint();
        if (f === 18) { const m = varint(); feats.push(p, p + m); p += m; } else if (f === 26) keys.push(text()); else if (f === 34) {
          const m = varint(), e = p + m;
          let v = null;
          while (p < e) { const w = varint(); if (w === 10) v = text(); else if ((w & 7) === 0) { const x = varint(); v = w >> 3 === 6 ? (x % 2 ? -(x + 1) / 2 : x / 2) : x; } else skip(w & 7); }
          values.push(v);
        } else skip(f & 7);
      }
      if (name === 'transportation') roads = readRoads(keys, values, feats); else names = readNames(keys, values, feats);
    }
    p = end;
  }
  return { roads, names };

  function readRoads(keys, values, feats) {
    const K = Object.fromEntries(keys.map((k, i) => [k, i]));
    const X = new Ints(4096), Y = new Ints(4096), start = new Ints(512), cls = new Bytes(512), flags = new Shorts(512), level = new Signs(512);
    for (let i = 0; i < feats.length; i += 2) {
      const end = feats[i + 1];
      let type = 0, gs = 0, ge = 0, ts = 0, te = 0;
      p = feats[i];
      while (p < end) { const f = varint(); if (f === 18) { const n = varint(); ts = p; p += n; te = p; } else if (f === 24) type = varint(); else if (f === 34) { const n = varint(); gs = p; p += n; ge = p; } else skip(f & 7); }
      if (type !== 2) continue;
      let c = '', sub = '', fl = 0, layer = null, one = 0;
      p = ts;
      while (p < te) {
        const k = varint(), v = values[varint()];
        if (k === K.class) c = v; else if (k === K.subclass) sub = v; else if (k === K.oneway) one = v;
        else if (k === K.ramp) fl |= v ? F.ramp : 0; else if (k === K.toll) fl |= v ? F.toll : 0; else if (k === K.expressway) fl |= v ? F.expressway : 0;
        else if (k === K.access) fl |= v === 'no' ? F.private : 0; else if (k === K.surface) fl |= v === 'unpaved' ? F.unpaved : 0;
        else if (k === K.brunnel) fl |= v === 'bridge' ? F.bridge : v === 'tunnel' ? F.tunnel : 0; else if (k === K.layer) layer = v;
        else if (k === K.foot) fl |= v === 'no' || v === 'private' ? F.nofoot : 0; else if (k === K.bicycle) fl |= v === 'no' ? F.nobike : 0;
        else if (k === K.service) fl |= v === 'parking_aisle' ? F.aisle : v === 'driveway' ? F.driveway : 0;
      }
      if (c === 'path' && CLASS_NO.has(sub)) c = sub;
      const no = CLASS_NO.get(c);
      if (no === undefined) continue; // rails, ferries, piers, and roads that are still being built
      if (one) fl |= F.oneway;
      // (a layer without a bridge or tunnel is mostly a slip of the mapper: roads on the ground do meet)
      const lvl = fl & F.bridge ? layer ?? 1 : fl & F.tunnel ? layer ?? -1 : 0;
      const firstLine = start.n;
      let x = 0, y = 0, open = false;
      const begin = (ax, ay) => { start.push(X.n); cls.push(no); flags.push(fl); level.push(lvl); X.push(ax); Y.push(ay); open = true; };
      p = gs;
      while (p < ge) {
        const cmd = varint(), id = cmd & 7, times = cmd >> 3;
        if (id === 7) continue;
        for (let j = 0; j < times; j++) {
          const dx = varint(), dy = varint(), px = x, py = y;
          x += dx & 1 ? -(dx + 1) / 2 : dx / 2; y += dy & 1 ? -(dy + 1) / 2 : dy / 2;
          if (id === 1) { open = false; continue; }
          const inA = px >= 0 && px <= SIZE && py >= 0 && py <= SIZE, inB = x >= 0 && x <= SIZE && y >= 0 && y <= SIZE;
          if (inA && inB) { if (!open) begin(px, py); X.push(x); Y.push(y); continue; }
          let t0 = 0, t1 = 1, hit = true; // the part inside (Liang and Barsky)
          const ux = x - px, uy = y - py;
          for (const [d, q] of [[-ux, px], [ux, SIZE - px], [-uy, py], [uy, SIZE - py]]) { if (d === 0) { if (q < 0) hit = false; } else { const r = q / d; if (d < 0) { if (r > t0) t0 = r; } else if (r < t1) t1 = r; } }
          if (!hit || t0 >= t1) { open = false; continue; }
          const ax = Math.round(px + t0 * ux), ay = Math.round(py + t0 * uy), bx = Math.round(px + t1 * ux), by = Math.round(py + t1 * uy);
          if (!open) begin(ax, ay);
          if (bx !== ax || by !== ay) { X.push(bx); Y.push(by); }
          if (!inB) open = false;
        }
      }
      if (one === -1) { // one way against the line: turn it round
        const marks = [...start.a.subarray(firstLine, start.n), X.n];
        for (let q = 0; q + 1 < marks.length; q++) { X.a.subarray(marks[q], marks[q + 1]).reverse(); Y.a.subarray(marks[q], marks[q + 1]).reverse(); }
      }
    }
    if (!start.n) return null;
    start.push(X.n);
    return { X: X.done(), Y: Y.done(), start: start.done(), cls: cls.done(), flags: flags.done(), level: level.done() };
  }

  function readNames(keys, values, feats) {
    const out = [];
    for (let i = 0; i < feats.length; i += 2) {
      const end = feats[i + 1], t = {};
      let gs = 0, ge = 0, type = 0;
      p = feats[i];
      while (p < end) {
        const f = varint();
        if (f === 18) { const n = varint(), e = p + n; while (p < e) { const k = keys[varint()]; t[k] = values[varint()]; } } else if (f === 24) type = varint(); else if (f === 34) { const n = varint(); gs = p; p += n; ge = p; } else skip(f & 7);
      }
      const c = CLASS_NO.get(t.class);
      if (type !== 2 || c === undefined || c > DRIVABLE || !(t.name || t.ref)) continue;
      const lines = [];
      let x = 0, y = 0, line = null;
      p = gs;
      while (p < ge) {
        const cmd = varint(), id = cmd & 7, times = cmd >> 3;
        if (id === 7) continue;
        for (let j = 0; j < times; j++) { const dx = varint(), dy = varint(); x += dx & 1 ? -(dx + 1) / 2 : dx / 2; y += dy & 1 ? -(dy + 1) / 2 : dy / 2; if (id === 1) lines.push((line = [])); line?.push(x, y); }
      }
      out.push({ c, name: t['name:en'] || t.name_en || t['name:latin'] || t.name || '', hi: t['name:hi'] || '', ref: String(t.ref || '').split(';')[0], lines });
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// from lines to a network

export class RoadMaker {
  constructor() {
    this.nx = new Ints(4096); this.ny = new Ints(4096);     // junctions
    this.from = new Ints(4096); this.to = new Ints(4096);   // the roads between them
    this.cls = new Bytes(4096); this.flags = new Shorts(4096); this.len = new Floats(4096);
    this.shape = new Ints(4096); this.px = new Ints(16384); this.py = new Ints(16384); // where each road bends
    this.edges = new Map();                                 // roads that go on in the next tile
    this.named = [];
    this.hash = new Int32Array(1 << 15).fill(-1); this.touched = new Ints(4096);
    this.cellHead = new Int32Array(COLS * COLS).fill(-1);
  }

  addTile(bytes, tx, ty) {
    const { roads, names } = readTile(bytes);
    for (const n of names) this.named.push({ ...n, tx, ty });
    if (roads) this._add(roads, tx, ty);
  }

  _add({ X, Y, start, cls, flags, level }, tx, ty) {
    const L = cls.length;
    // ---- the points, each spot once ----
    let size = 1 << 15;
    while (size < X.length * 2) size *= 2; // (never full, however busy the tile)
    if (this.hash.length < size) this.hash = new Int32Array(size).fill(-1);
    const vx = new Ints(2048), vy = new Ints(2048), at = new Int32Array(X.length), { hash, touched } = this, mask = hash.length - 1;
    const idOf = (x, y) => {
      let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) & mask;
      for (;;) { const v = hash[h]; if (v < 0) { hash[h] = vx.n; touched.push(h); vx.push(x); vy.push(y); return vx.n - 1; } if (vx.a[v] === x && vy.a[v] === y) return v; h = (h + 1) & mask; }
    };
    for (let i = 0; i < X.length; i++) at[i] = idOf(X[i], Y[i]);
    const own = vx.n; // (crossings come after these)
    // is a point the end of some line? on which level is it, or on several?
    const isEnd = new Uint8Array(own), use = new Uint8Array(own), lv = new Int8Array(own).fill(-99), mixed = new Uint8Array(own);
    for (let l = 0; l < L; l++) {
      isEnd[at[start[l]]] = 1; isEnd[at[start[l + 1] - 1]] = 1;
      for (let i = start[l]; i < start[l + 1]; i++) { const v = at[i]; if (use[v] < 9) use[v]++; if (lv[v] === -99) lv[v] = level[l]; else if (lv[v] !== level[l]) mixed[v] = 1; }
    }
    const atEdge = (v) => vx.a[v] <= 0 || vy.a[v] <= 0 || vx.a[v] >= SIZE || vy.a[v] >= SIZE;
    // A point of a bridge right above a point of the road below: two points, unless one of the lines ends there.
    // (An end at the edge of the tile is none: that is only where the line was cut.)
    let twins = null;
    for (let l = 0; l < L; l++) for (let i = start[l]; i < start[l + 1]; i++) {
      const v = at[i];
      if (v >= own || !mixed[v] || lv[v] === level[l] || (isEnd[v] && !atEdge(v))) continue;
      const k = v * 16 + level[l] + 8;
      twins ||= new Map();
      if (!twins.has(k)) { twins.set(k, vx.n); vx.push(vx.a[v]); vy.push(vy.a[v]); }
      at[i] = twins.get(k);
    }
    // ---- the pieces of line, by square ----
    const S = X.length, segLine = new Int32Array(S).fill(-1), { cellHead } = this, cellSeg = new Ints(8192), cellNext = new Ints(8192), used = [];
    for (let l = 0; l < L; l++) for (let i = start[l]; i < start[l + 1] - 1; i++) {
      segLine[i] = l;
      const x0 = (Math.min(X[i], X[i + 1]) - 3) >> 7, x1 = (Math.max(X[i], X[i + 1]) + 3) >> 7, y0 = (Math.min(Y[i], Y[i + 1]) - 3) >> 7, y1 = (Math.max(Y[i], Y[i + 1]) + 3) >> 7;
      for (let cy = Math.max(0, y0); cy <= Math.min(COLS - 1, y1); cy++) for (let cx = Math.max(0, x0); cx <= Math.min(COLS - 1, x1); cx++) { const c = cy * COLS + cx; if (cellHead[c] < 0) used.push(c); cellNext.push(cellHead[c]); cellSeg.push(i); cellHead[c] = cellSeg.n - 1; }
    }
    const squareOf = (x, y) => Math.min(COLS - 1, y >> 7) * COLS + Math.min(COLS - 1, x >> 7);
    // ---- points that lie on the middle of another line ----
    const splitHead = new Int32Array(S).fill(-1), splitNext = new Ints(1024), splitT = new Floats(1024), splitV = new Ints(1024);
    const split = (s, t, v) => { splitNext.push(splitHead[s]); splitT.push(t); splitV.push(v); splitHead[s] = splitT.n - 1; };
    for (let v = 0; v < own; v++) {
      const x = vx.a[v], y = vy.a[v];
      for (let k = cellHead[squareOf(x, y)]; k >= 0; k = cellNext.a[k]) {
        const s = cellSeg.a[k], ax = X[s], ay = Y[s], dx = X[s + 1] - ax, dy = Y[s + 1] - ay, LL = dx * dx + dy * dy;
        if (at[s] === v || at[s + 1] === v || !LL) continue;
        const t = ((x - ax) * dx + (y - ay) * dy) / LL;
        if (t <= 0 || t >= 1) continue;
        const ex = ax + t * dx - x, ey = ay + t * dy - y;
        if (ex * ex + ey * ey > TOL * TOL) continue;
        // on a bridge or under one, only what is on the same level meets; except a road that ends right there
        if ((!mixed[v] || !isEnd[v] || atEdge(v)) && lv[v] !== level[segLine[s]] && !(isEnd[v] && use[v] === 1 && !atEdge(v))) continue;
        split(s, t, v);
      }
    }
    // ---- lines that cross without a point there ----
    for (const c of used) for (let k = cellHead[c]; k >= 0; k = cellNext.a[k]) for (let m = cellNext.a[k]; m >= 0; m = cellNext.a[m]) {
      const s = cellSeg.a[k], q = cellSeg.a[m];
      if (level[segLine[s]] !== level[segLine[q]] || at[s] === at[q] || at[s] === at[q + 1] || at[s + 1] === at[q] || at[s + 1] === at[q + 1]) continue;
      const ax = X[s], ay = Y[s], bx = X[s + 1] - ax, by = Y[s + 1] - ay, cx = X[q], cy = Y[q], dx = X[q + 1] - cx, dy = Y[q + 1] - cy, det = bx * dy - by * dx;
      if (!det) continue;
      const t = ((cx - ax) * dy - (cy - ay) * dx) / det, u = ((cx - ax) * by - (cy - ay) * bx) / det;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
      const px = ax + t * bx, py = ay + t * by;
      if (squareOf(px, py) !== c) continue; // (each pair once)
      const lb = Math.hypot(bx, by), ld = Math.hypot(dx, dy);
      if (t * lb < TOL || (1 - t) * lb < TOL || u * ld < TOL || (1 - u) * ld < TOL) continue; // it is a point of theirs that joins them
      const v = idOf(Math.round(px), Math.round(py));
      split(s, t, v); split(q, u, v);
    }
    for (const c of used) cellHead[c] = -1;
    // ---- each line as a row of points, with the new ones ----
    const N = vx.n, deg = new Uint8Array(N), row = new Ints(X.length + 64), rowStart = new Int32Array(L + 1);
    for (let l = 0; l < L; l++) {
      rowStart[l] = row.n;
      const put = (v) => { if (row.n === rowStart[l] || row.a[row.n - 1] !== v) row.push(v); };
      for (let i = start[l]; i < start[l + 1]; i++) {
        put(at[i]);
        if (i === start[l + 1] - 1 || splitHead[i] < 0) continue;
        const list = [];
        for (let k = splitHead[i]; k >= 0; k = splitNext.a[k]) list.push([splitT.a[k], splitV.a[k]]);
        if (list.length > 1) list.sort((a, b) => a[0] - b[0]);
        for (const [, v] of list) put(v);
      }
      for (let i = rowStart[l]; i < row.n; i++) deg[row.a[i]] = Math.min(200, deg[row.a[i]] + (i === rowStart[l] || i === row.n - 1 ? 1 : 2));
    }
    rowStart[L] = row.n;
    // ---- from junction to junction ----
    const node = new Int32Array(N).fill(-1), gx = tx * SIZE, gy = ty * SIZE, metres = metresAt(gy + SIZE / 2);
    const nodeOf = (v) => { if (node[v] < 0) { node[v] = this.nx.n; this.nx.push(gx + vx.a[v]); this.ny.push(gy + vy.a[v]); } return node[v]; };
    for (let l = 0; l < L; l++) {
      const a = rowStart[l], b = rowStart[l + 1];
      if (b - a < 2) continue;
      let s = a, len = 0;
      this.shape.push(this.px.n);
      for (let i = a + 1; i < b; i++) {
        const v = row.a[i], p = row.a[i - 1];
        len += Math.hypot(vx.a[v] - vx.a[p], vy.a[v] - vy.a[p]);
        if (i < b - 1 && deg[v] === 2) { this.px.push(gx + vx.a[v]); this.py.push(gy + vy.a[v]); continue; }
        this.from.push(nodeOf(row.a[s])); this.to.push(nodeOf(v)); this.cls.push(cls[l]); this.flags.push(flags[l]); this.len.push(len * metres);
        s = i; len = 0;
        if (i < b - 1) this.shape.push(this.px.n);
      }
      for (const v of [row.a[a], row.a[b - 1]]) if (atEdge(v)) this._goesOn(tx, ty, vx.a[v], vy.a[v], nodeOf(v), cls[l], level[l]);
    }
    for (let i = 0; i < touched.n; i++) hash[touched.a[i]] = -1;
    touched.n = 0;
  }

  _goesOn(tx, ty, x, y, node, cls, level) {
    const put = (key, along, side) => { if (!this.edges.has(key)) this.edges.set(key, []); this.edges.get(key).push({ along, side, node, cls, level, done: false }); };
    if (x <= 0) put(`v${tx},${ty}`, y, 1); else if (x >= SIZE) put(`v${tx + 1},${ty}`, y, 0);
    if (y <= 0) put(`h${tx},${ty}`, x, 1); else if (y >= SIZE) put(`h${tx},${ty + 1}`, x, 0);
  }

  /** All tiles are in: joins them. -> RoadNet */
  finish() {
    const same = new Int32Array(this.nx.n).map((_, i) => i);
    const root = (i) => { while (same[i] !== i) i = same[i] = same[same[i]]; return i; };
    for (const list of this.edges.values()) { // the nearest end on the other side, of the same kind of road first
      const left = list.filter((o) => o.side === 0), right = list.filter((o) => o.side === 1), pairs = [];
      for (const a of left) for (const b of right) { const d = Math.abs(a.along - b.along); if (d <= 4) pairs.push([d + (a.cls === b.cls ? 0 : 2.5) + (a.level === b.level ? 0 : 5), a, b]); }
      pairs.sort((p, q) => p[0] - q[0]);
      for (const [, a, b] of pairs) {
        if (a.done && b.done && root(a.node) !== root(b.node)) continue;
        if ((a.done || b.done) && (Math.abs(a.along - b.along) > 1 || a.level !== b.level)) continue;
        a.done = b.done = true;
        same[root(a.node)] = root(b.node);
      }
    }
    const E = this.from.n;
    const g = packed({ nx: this.nx.a, ny: this.ny.a, from: this.from.a.slice(0, E).map(root), to: this.to.a.slice(0, E).map(root), cls: this.cls.a, flags: this.flags.a, len: this.len.a, shape: this.shape.a, px: this.px.a, py: this.py.a, bends: this.px.n });
    return new RoadNet(g, this.named);
  }
}

/** Makes one road of pieces that only continue each other, and leaves out junctions that nobody uses. */
function packed(g) {
  const E = g.from.length, N = g.nx.length, deg = new Int32Array(N), a1 = new Int32Array(N).fill(-1), a2 = new Int32Array(N).fill(-1);
  for (let e = 0; e < E; e++) for (const v of [g.from[e], g.to[e]]) { deg[v]++; if (a1[v] < 0) a1[v] = e; else a2[v] = e; }
  const through = (v) => {
    const a = a1[v], b = a2[v];
    if (deg[v] !== 2 || a === b || b < 0 || g.cls[a] !== g.cls[b] || g.flags[a] !== g.flags[b]) return false;
    return !(g.flags[a] & F.oneway) || (g.to[a] === v) !== (g.to[b] === v);
  };
  const done = new Uint8Array(E), num = new Int32Array(N).fill(-1), nx = new Ints(N / 2 + 8), ny = new Ints(N / 2 + 8);
  const from = new Ints(E + 1), to = new Ints(E + 1), cls = new Bytes(E + 1), flags = new Shorts(E + 1), len = new Floats(E + 1), shape = new Ints(E + 2), px = new Ints(g.bends + 8), py = new Ints(g.bends + 8);
  const no = (v) => { if (num[v] < 0) { num[v] = nx.n; nx.push(g.nx[v]); ny.push(g.ny[v]); } return num[v]; };
  const bends = (e, back) => { const a = g.shape[e], b = e + 1 < E ? g.shape[e + 1] : g.bends; if (back) for (let i = b - 1; i >= a; i--) { px.push(g.px[i]); py.push(g.py[i]); } else for (let i = a; i < b; i++) { px.push(g.px[i]); py.push(g.py[i]); } };
  const other = (v, e) => (a1[v] === e ? a2[v] : a1[v]);
  for (let e0 = 0; e0 < E; e0++) {
    if (done[e0]) continue;
    let e = e0, v = g.from[e], guard = 0; // back to where this road begins
    while (through(v) && guard++ < E) { const n = other(v, e); if (n === e0) break; e = n; v = g.from[e] === v ? g.to[e] : g.from[e]; }
    const flip = !!(g.flags[e] & F.oneway) && g.from[e] !== v, begin = v, parts = [];
    let sum = 0;
    for (;;) {
      const back = g.from[e] !== v;
      done[e] = 1; parts.push([e, back]); sum += g.len[e];
      v = back ? g.from[e] : g.to[e];
      if (!through(v)) break;
      const n = other(v, e);
      if (done[n]) break;
      e = n;
    }
    if (flip) { parts.reverse(); for (const p of parts) p[1] = !p[1]; }
    shape.push(px.n);
    parts.forEach(([p, back], i) => { if (i) { const j = back ? g.to[p] : g.from[p]; px.push(g.nx[j]); py.push(g.ny[j]); } bends(p, back); });
    from.push(no(flip ? v : begin)); to.push(no(flip ? begin : v)); cls.push(g.cls[e0]); flags.push(g.flags[e0]); len.push(sum);
  }
  shape.push(px.n);
  return { nx: nx.done(), ny: ny.done(), from: from.done(), to: to.done(), cls: cls.done(), flags: flags.done(), len: len.done(), shape: shape.done(), px: px.done(), py: py.done() };
}

// ---------------------------------------------------------------------------------------------

/**
 * The finished network. Road e goes from junction from[e] to to[e] by way of the bends shape[e] to
 * shape[e + 1]. Taking a road in one direction is a "run": e * 2 along its points, e * 2 + 1 against them.
 */
export class RoadNet {
  /** @param known what is known already, instead of working it out from the lines with names: see joined() in js/mainroads.js */
  constructor(g, named = [], known = null) {
    Object.assign(this, g);
    const E = (this.E = g.from.length), N = (this.N = g.nx.length);
    // the runs that leave each junction
    const first = new Uint32Array(N + 1);
    for (let e = 0; e < E; e++) { first[g.from[e] + 1]++; first[g.to[e] + 1]++; }
    for (let i = 0; i < N; i++) first[i + 1] += first[i];
    const at = first.slice(0, N), out = new Uint32Array(2 * E);
    for (let e = 0; e < E; e++) { out[at[g.from[e]]++] = 2 * e; out[at[g.to[e]]++] = 2 * e + 1; }
    this.first = first; this.out = out;
    // in which direction each run sets out: to the point about 13 m along it
    this.leave = new Uint8Array(2 * E);
    for (let s = 0; s < 2 * E; s++) this.leave[s] = this._setsOut(s);
    // what js/roadrules.js knows better than the tiles
    this.shut = new Uint8Array(E);   // closed: 1 to cars, 2 to two-wheelers
    this.bar = new Uint8Array(E);    // something in the middle of the road, for the same
    this.round = new Uint8Array(E);  // part of a roundabout
    this.turned = new Int8Array(E);  // one way after all: 1 along its points, -1 against them
    this.ban = new Map();            // run -> [[run that may not follow, allowed for two-wheelers], ...]
    this._bySquare();
    if (known) { Object.assign(this, known); return; }
    this._density();
    this._names(named);
  }

  /** The junction where a run ends. */
  endOf(s) { return s & 1 ? this.from[s >> 1] : this.to[s >> 1]; }
  startOf(s) { return s & 1 ? this.to[s >> 1] : this.from[s >> 1]; }

  /** The points of a run, in the direction of travel. */
  points(s) {
    const e = s >> 1, out = [[this.nx[this.from[e]], this.ny[this.from[e]]]];
    for (let i = this.shape[e]; i < this.shape[e + 1]; i++) out.push([this.px[i], this.py[i]]);
    out.push([this.nx[this.to[e]], this.ny[this.to[e]]]);
    return s & 1 ? out.reverse() : out;
  }

  _setsOut(s) {
    const e = s >> 1, back = s & 1, a = this.shape[e], b = this.shape[e + 1], n = b - a, v = this.startOf(s), w = this.endOf(s), sx = this.nx[v], sy = this.ny[v];
    let x = sx, y = sy, left = 24;
    for (let i = 0; i <= n; i++) {
      const j = back ? b - 1 - i : a + i, px = i < n ? this.px[j] : this.nx[w], py = i < n ? this.py[j] : this.ny[w], d = Math.hypot(px - x, py - y);
      if (d >= left) { x += ((px - x) * left) / d; y += ((py - y) * left) / d; break; }
      left -= d; x = px; y = py;
    }
    return bearingOf(x - sx, y - sy);
  }

  /** The roads by square of 512 units (about 270 m; more for a whole country), for "which road is here?". */
  _bySquare() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [X, Y] of [[this.nx, this.ny], [this.px, this.py]]) for (let i = 0; i < X.length; i++) { if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; }
    this.box = [x0, y0, x1, y1];
    if (!this.E) { this.sq = null; return; }
    let z = 9;
    while (((x1 - x0) >> z) * ((y1 - y0) >> z) > 3e6) z++;
    const cx0 = x0 >> z, cy0 = y0 >> z, W = (x1 >> z) - cx0 + 1, H = (y1 >> z) - cy0 + 1;
    const head = new Int32Array(W * H).fill(-1), last = new Int32Array(W * H).fill(-1), next = new Ints(this.E * 2), road = new Ints(this.E * 2);
    for (let e = 0; e < this.E; e++) {
      const end = this.shape[e + 1];
      let x = this.nx[this.from[e]], y = this.ny[this.from[e]];
      for (let i = this.shape[e]; i <= end; i++) {
        const px = i < end ? this.px[i] : this.nx[this.to[e]], py = i < end ? this.py[i] : this.ny[this.to[e]];
        for (let cx = Math.min(x, px) >> z; cx <= Math.max(x, px) >> z; cx++) for (let cy = Math.min(y, py) >> z; cy <= Math.max(y, py) >> z; cy++) {
          const c = (cy - cy0) * W + cx - cx0;
          if (last[c] === e) continue;
          last[c] = e; next.push(head[c]); road.push(e); head[c] = next.n - 1;
        }
        x = px; y = py;
      }
    }
    this.sq = { z, cx0, cy0, W, H, head, next: next.done(), road: road.done() };
  }

  /** The roads that come through the squares of a box. */
  within(x0, y0, x1, y1) {
    const q = this.sq, out = new Set();
    if (!q) return out;
    for (let cy = Math.max(0, (Math.floor(y0) >> q.z) - q.cy0); cy <= Math.min(q.H - 1, (Math.ceil(y1) >> q.z) - q.cy0); cy++) for (let cx = Math.max(0, (Math.floor(x0) >> q.z) - q.cx0); cx <= Math.min(q.W - 1, (Math.ceil(x1) >> q.z) - q.cx0); cx++) for (let i = q.head[cy * q.W + cx]; i >= 0; i = q.next[i]) out.add(q.road[i]);
    return out;
  }

  /** The spot on a road that is closest to a point: { e, t: 0 to 1 along it, d: how far, x, y, bearing there } */
  spotOn(e, X, Y) {
    const end = this.shape[e + 1];
    let x = this.nx[this.from[e]], y = this.ny[this.from[e]], run = 0, d = Infinity, at = 0, bx = x, by = y, bearing = 0;
    for (let i = this.shape[e]; i <= end; i++) {
      const px = i < end ? this.px[i] : this.nx[this.to[e]], py = i < end ? this.py[i] : this.ny[this.to[e]], dx = px - x, dy = py - y, L = Math.hypot(dx, dy);
      const t = L ? Math.max(0, Math.min(1, ((X - x) * dx + (Y - y) * dy) / (L * L))) : 0, qx = x + t * dx, qy = y + t * dy, far = Math.hypot(qx - X, qy - Y);
      if (L && far < d) { d = far; at = run + t * L; bx = qx; by = qy; bearing = bearingOf(dx, dy); }
      run += L; x = px; y = py;
    }
    return { e, t: run ? at / run : 0, d, x: bx, y: by, bearing };
  }

  /** The roads around a place, the closest first, as spots with their distance in metres. */
  near(lon, lat, ok, reach = 3000) {
    const X = xOf(lon), Y = yOf(lat), m = metresAt(Y);
    let hits = [];
    for (let r = 60; ; r *= 2.5) {
      const by = Math.min(r, reach);
      hits = [];
      for (const e of this.within(X - by / m, Y - by / m, X + by / m, Y + by / m)) if (ok(e)) { const h = this.spotOn(e, X, Y); h.d *= m; if (h.d <= by) hits.push(h); }
      if (hits.length || r >= reach) break;
    }
    return hits.sort((a, b) => a.d - b.d);
  }

  /** Town or country, as the online router tells them apart: km of road per km² within 2 km, times 0.7, at most 15. */
  _density() {
    const [x0, y0, x1, y1] = this.box, E = this.E;
    this.den = new Uint8Array(E);
    if (!E) return;
    const cell = 250 / metresAt((y0 + y1) / 2), W = Math.floor((x1 - x0) / cell) + 1, H = Math.floor((y1 - y0) / cell) + 1, sum = new Float64Array((W + 1) * H), square = (v) => Math.floor((this.ny[v] - y0) / cell) * (W + 1) + Math.floor((this.nx[v] - x0) / cell);
    for (let e = 0; e < E; e++) if (this.cls[e] < DRIVABLE) { sum[square(this.from[e]) + 1] += this.len[e] / 2000; sum[square(this.to[e]) + 1] += this.len[e] / 2000; }
    for (let y = 0; y < H; y++) for (let x = 1; x <= W; x++) sum[y * (W + 1) + x] += sum[y * (W + 1) + x - 1]; // so that a row of squares is one subtraction
    const wide = Array.from({ length: 17 }, (_, i) => Math.round(Math.sqrt(64 - (i - 8) ** 2))), den = new Uint8Array((W + 1) * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let km = 0;
      for (let d = -8; d <= 8; d++) if (y + d >= 0 && y + d < H) km += sum[(y + d) * (W + 1) + Math.min(W, x + wide[d + 8] + 1)] - sum[(y + d) * (W + 1) + Math.max(0, x - wide[d + 8])];
      den[y * (W + 1) + x] = Math.min(15, Math.round((km / (Math.PI * 4)) * 0.7));
    }
    for (let e = 0; e < E; e++) this.den[e] = den[square(this.from[e])];
  }

  /** The middle of every road, by square, so that lines from elsewhere can find the roads they lie on. */
  _middles() {
    const mx = new Int32Array(this.E), my = new Int32Array(this.E), [x0, y0, x1, y1] = this.box, cx0 = x0 >> 7, cy0 = y0 >> 7, W = (x1 >> 7) - cx0 + 1, H = (y1 >> 7) - cy0 + 1;
    const head = new Int32Array(Math.max(0, W * H)).fill(-1), next = new Int32Array(this.E);
    for (let e = 0; e < this.E; e++) {
      if (this.cls[e] > DRIVABLE) continue;
      const end = this.shape[e + 1], ax = this.nx[this.from[e]], ay = this.ny[this.from[e]], zx = this.nx[this.to[e]], zy = this.ny[this.to[e]];
      let half = 0, x = ax, y = ay;
      for (let i = this.shape[e]; i <= end; i++) { const px = i < end ? this.px[i] : zx, py = i < end ? this.py[i] : zy; half += Math.hypot(px - x, py - y); x = px; y = py; }
      half /= 2; x = ax; y = ay;
      for (let i = this.shape[e]; i <= end; i++) { const px = i < end ? this.px[i] : zx, py = i < end ? this.py[i] : zy, L = Math.hypot(px - x, py - y); if (half <= L && L) { x += ((px - x) * half) / L; y += ((py - y) * half) / L; break; } half -= L; x = px; y = py; }
      mx[e] = Math.round(x); my[e] = Math.round(y);
      const c = ((my[e] >> 7) - cy0) * W + (mx[e] >> 7) - cx0;
      next[e] = head[c]; head[c] = e;
    }
    return { mx, my, cx0, cy0, W, H, head, next };
  }

  /** Calls found(road, how far off, bearing of the line) for each road whose middle lies on this piece of line. */
  onLine(x0, y0, x1, y1, off, found) {
    const m = (this.mid ||= this._middles()), dx = x1 - x0, dy = y1 - y0, LL = dx * dx + dy * dy;
    if (!LL) return;
    for (let cy = Math.max(0, (Math.floor(Math.min(y0, y1) - off) >> 7) - m.cy0); cy <= Math.min(m.H - 1, (Math.floor(Math.max(y0, y1) + off) >> 7) - m.cy0); cy++) for (let cx = Math.max(0, (Math.floor(Math.min(x0, x1) - off) >> 7) - m.cx0); cx <= Math.min(m.W - 1, (Math.floor(Math.max(x0, x1) + off) >> 7) - m.cx0); cx++) for (let e = m.head[cy * m.W + cx]; e >= 0; e = m.next[e]) {
      const px = m.mx[e] - x0, py = m.my[e] - y0, t = Math.max(0, Math.min(1, (px * dx + py * dy) / LL)), d = Math.hypot(t * dx - px, t * dy - py);
      if (d <= off) found(e, d, bearingOf(dx, dy));
    }
  }

  /** Which road has which name: the lines with names lie on top of the roads. */
  _names(named) {
    this.names = [{ name: '', hi: '', ref: '' }];
    this.name = new Uint32Array(this.E);
    const best = new Float32Array(this.E).fill(9), ids = new Map();
    for (const { c, name, hi, ref, lines, tx, ty } of named) {
      const key = `${name}|${ref}|${hi}`;
      let id = ids.get(key);
      if (id === undefined) { id = this.names.length; ids.set(key, id); this.names.push({ name, hi, ref }); }
      const gx = tx * SIZE, gy = ty * SIZE;
      for (const l of lines) for (let i = 2; i < l.length; i += 2) this.onLine(gx + l[i - 2], gy + l[i - 1], gx + l[i], gy + l[i + 1], 2.6, (e, d) => { if (this.cls[e] === c && d < best[e]) { best[e] = d; this.name[e] = id; } });
    }
  }
}
