// Trial: a road network made from the road lines of map tiles (zoom 14, OpenMapTiles schema).
// Tiles hold lines, not junctions. Where roads meet has to be worked out:
//  - lines that share a point meet there (the ends of roads, and corners);
//  - a road that ends on the middle of another one meets it, even though that one has no point there: tiles
//    leave out points on straight pieces;
//  - lines that cross meet, unless one is a bridge or a tunnel.
// Each tile is worked out on its own, cut exactly at its edges, and then joined with its neighbours.

export const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path', 'footway', 'steps', 'cycleway', 'pedestrian', 'busway', 'living'];
const CLASS_NO = new Map(CLASSES.map((c, i) => [c, i]));
export const F = { oneway: 1, ramp: 2, toll: 4, private: 8, unpaved: 16, bridge: 32, tunnel: 64, nofoot: 128, nobike: 256, aisle: 512, driveway: 1024, expressway: 2048, alley: 4096 };
const SIZE = 4096;
const TOL = 2.05; // how far off a line a point may be and still count as on it: a tile's own rounding
const CELL = 128, COLS = SIZE / CELL + 1;
const utf8 = new TextDecoder();

// Growing typed arrays. Written out once for each kind: a shared one is several times slower, as the engine then has to
// ask each time which kind it has.
class Ints { constructor(n = 1024) { this.a = new Int32Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Int32Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Floats { constructor(n = 1024) { this.a = new Float32Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Float32Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Bytes { constructor(n = 1024) { this.a = new Uint8Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Uint8Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Shorts { constructor(n = 1024) { this.a = new Uint16Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Uint16Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }
class Signs { constructor(n = 1024) { this.a = new Int8Array(n); this.n = 0; } push(v) { if (this.n === this.a.length) this.more(); this.a[this.n++] = v; } more() { const b = new Int8Array(this.n * 2); b.set(this.a); this.a = b; } done() { return this.a.slice(0, this.n); } }

export class GraphMaker {
  constructor() {
    this.nx = new Ints(4096); this.ny = new Ints(4096);           // junctions, in units of 1/4096 tile
    this.from = new Ints(4096); this.to = new Ints(4096);         // roads between them
    this.cls = new Bytes(4096); this.flags = new Shorts(4096); this.len = new Floats(4096);
    this.shape = new Ints(4096); this.px = new Ints(16384); this.py = new Ints(16384); // the bends of each road
    this.edges = new Map();  // open ends at the edges of tiles: "h|v" + position -> [node, along, class, inward...]
    this.stats = { tiles: 0, lines: 0, points: 0, onLine: 0, crossed: 0, joined: 0, loose: 0 };
    this.hash = new Int32Array(1 << 15).fill(-1); this.touched = new Ints(4096);
    this.cellHead = new Int32Array(COLS * COLS).fill(-1);
  }

  addTile(bytes, tx, ty) {
    const lines = readRoads(bytes);
    if (!lines) return;
    this.stats.tiles++;
    const { X, Y, start, cls, flags, level } = lines, L = cls.length;
    this.stats.lines += L; this.stats.points += X.length;
    // ---- the points, each spot once ----
    const vx = new Ints(2048), vy = new Ints(2048), at = new Int32Array(X.length), { hash, touched } = this;
    const idOf = (x, y) => {
      let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) & 32767;
      for (;;) { const v = hash[h]; if (v < 0) { hash[h] = vx.n; touched.push(h); vx.push(x); vy.push(y); return vx.n - 1; } if (vx.a[v] === x && vy.a[v] === y) return v; h = (h + 1) & 32767; }
    };
    for (let i = 0; i < X.length; i++) at[i] = idOf(X[i], Y[i]);
    const own = vx.n; // points of the lines themselves; crossings come after them
    // is a point the end of some line? and at which levels is it?
    const isEnd = new Uint8Array(own), use = new Uint8Array(own), lv = new Int8Array(own).fill(-99), mixed = new Uint8Array(own);
    for (let l = 0; l < L; l++) { isEnd[at[start[l]]] = 1; isEnd[at[start[l + 1] - 1]] = 1; for (let i = start[l]; i < start[l + 1]; i++) { const v = at[i]; if (use[v] < 9) use[v]++; if (lv[v] === -99) lv[v] = level[l]; else if (lv[v] !== level[l]) mixed[v] = 1; } }
    // a point of a bridge right above a point of the road below: two points, unless one of the lines ends there
    const edge = (v) => vx.a[v] <= 0 || vy.a[v] <= 0 || vx.a[v] >= SIZE || vy.a[v] >= SIZE;
    let twins = null; for (let l = 0; l < L; l++) for (let i = start[l]; i < start[l + 1]; i++) { const v = at[i]; if (v >= own || !mixed[v] || lv[v] === level[l] || (isEnd[v] && !edge(v))) continue; const k = v * 16 + level[l] + 8; twins ||= new Map(); if (!twins.has(k)) { twins.set(k, vx.n); vx.push(vx.a[v]); vy.push(vy.a[v]); } at[i] = twins.get(k); }
    // ---- the pieces of line, by square ----
    const S = X.length, segLine = new Int32Array(S).fill(-1), { cellHead } = this, cellSeg = new Ints(8192), cellNext = new Ints(8192), used = [];
    for (let l = 0; l < L; l++) for (let i = start[l]; i < start[l + 1] - 1; i++) {
      segLine[i] = l;
      const x0 = (Math.min(X[i], X[i + 1]) - 3) >> 7, x1 = (Math.max(X[i], X[i + 1]) + 3) >> 7, y0 = (Math.min(Y[i], Y[i + 1]) - 3) >> 7, y1 = (Math.max(Y[i], Y[i + 1]) + 3) >> 7;
      for (let cy = Math.max(0, y0); cy <= Math.min(COLS - 1, y1); cy++) for (let cx = Math.max(0, x0); cx <= Math.min(COLS - 1, x1); cx++) { const c = cy * COLS + cx; if (cellHead[c] < 0) used.push(c); cellNext.push(cellHead[c]); cellSeg.push(i); cellHead[c] = cellSeg.n - 1; }
    }
    // ---- points that lie on the middle of another line ----
    const splitHead = new Int32Array(S).fill(-1), splitNext = new Ints(1024), splitT = new Floats(1024), splitV = new Ints(1024);
    const split = (s, t, v) => { splitNext.push(splitHead[s]); splitT.push(t); splitV.push(v); splitHead[s] = splitT.n - 1; };
    for (let v = 0; v < own; v++) {
      const x = vx.a[v], y = vy.a[v], c = Math.min(COLS - 1, y >> 7) * COLS + Math.min(COLS - 1, x >> 7);
      for (let k = cellHead[c]; k >= 0; k = cellNext.a[k]) {
        const s = cellSeg.a[k], ax = X[s], ay = Y[s], dx = X[s + 1] - ax, dy = Y[s + 1] - ay;
        if (at[s] === v || at[s + 1] === v) continue;
        const LL = dx * dx + dy * dy; if (!LL) continue;
        const t = ((x - ax) * dx + (y - ay) * dy) / LL; if (t <= 0 || t >= 1) continue;
        const ex = ax + t * dx - x, ey = ay + t * dy - y; if (ex * ex + ey * ey > TOL * TOL) continue;
        // on a bridge, or under one: only what is on the same level meets - except a road that ends right there
        if ((!mixed[v] || !isEnd[v] || edge(v)) && lv[v] !== level[segLine[s]] && !(isEnd[v] === 1 && use[v] === 1 && !edge(v))) continue;
        split(s, t, v); this.stats.onLine++;
      }
    }
    // ---- lines that cross without a point there ----
    for (const c of used) {
      for (let k = cellHead[c]; k >= 0; k = cellNext.a[k]) for (let m = cellNext.a[k]; m >= 0; m = cellNext.a[m]) {
        const s = cellSeg.a[k], q = cellSeg.a[m];
        if (level[segLine[s]] !== level[segLine[q]]) continue;
        if (at[s] === at[q] || at[s] === at[q + 1] || at[s + 1] === at[q] || at[s + 1] === at[q + 1]) continue;
        const ax = X[s], ay = Y[s], bx = X[s + 1] - ax, by = Y[s + 1] - ay, cx = X[q], cy = Y[q], dx = X[q + 1] - cx, dy = Y[q + 1] - cy;
        const det = bx * dy - by * dx; if (!det) continue;
        const t = ((cx - ax) * dy - (cy - ay) * dx) / det, u = ((cx - ax) * by - (cy - ay) * bx) / det;
        if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
        const px = ax + t * bx, py = ay + t * by;
        if ((Math.min(COLS - 1, py >> 7) * COLS + Math.min(COLS - 1, px >> 7)) !== c) continue; // (each pair once)
        // near a point of either line it is that point that joins them
        const lb = Math.hypot(bx, by), ld = Math.hypot(dx, dy);
        if (t * lb < TOL || (1 - t) * lb < TOL || u * ld < TOL || (1 - u) * ld < TOL) continue;
        const v = idOf(Math.round(px), Math.round(py)); split(s, t, v); split(q, u, v); this.stats.crossed++;
      }
    }
    for (const c of used) cellHead[c] = -1;
    // ---- each line as a row of points, the new ones included ----
    const N = vx.n, deg = new Uint8Array(N), row = new Ints(X.length + 64), rowStart = new Int32Array(L + 1);
    for (let l = 0; l < L; l++) {
      rowStart[l] = row.n;
      const put = (v) => { if (row.n > rowStart[l] && row.a[row.n - 1] === v) return; row.push(v); };
      for (let i = start[l]; i < start[l + 1]; i++) {
        put(at[i]);
        if (i === start[l + 1] - 1 || splitHead[i] < 0) continue;
        const list = []; for (let k = splitHead[i]; k >= 0; k = splitNext.a[k]) list.push([splitT.a[k], splitV.a[k]]);
        if (list.length > 1) list.sort((a, b) => a[0] - b[0]);
        for (const [, v] of list) put(v);
      }
      for (let i = rowStart[l]; i < row.n; i++) deg[row.a[i]] = Math.min(200, deg[row.a[i]] + (i === rowStart[l] || i === row.n - 1 ? 1 : 2));
    }
    rowStart[L] = row.n;
    // a point where a line goes over another one at another level without either ending there is no junction: rare, and left
    const isBorder = (v) => vx.a[v] <= 0 || vy.a[v] <= 0 || vx.a[v] >= SIZE || vy.a[v] >= SIZE;
    const node = new Int32Array(N).fill(-1), gx = tx * SIZE, gy = ty * SIZE;
    const nodeOf = (v) => { if (node[v] < 0) { node[v] = this.nx.n; this.nx.push(gx + vx.a[v]); this.ny.push(gy + vy.a[v]); } return node[v]; };
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 0.5)) / 16384))), metres = (40075016.686 * Math.cos(lat)) / (16384 * SIZE);
    // ---- from junction to junction ----
    for (let l = 0; l < L; l++) {
      const a = rowStart[l], b = rowStart[l + 1]; if (b - a < 2) continue;
      let s = a, len = 0; const first = () => { this.shape.push(this.px.n); };
      first();
      for (let i = a + 1; i < b; i++) {
        const v = row.a[i], p = row.a[i - 1];
        len += Math.hypot(vx.a[v] - vx.a[p], vy.a[v] - vy.a[p]);
        if (i < b - 1 && deg[v] === 2) { this.px.push(gx + vx.a[v]); this.py.push(gy + vy.a[v]); continue; }
        this.from.push(nodeOf(row.a[s])); this.to.push(nodeOf(v)); this.cls.push(cls[l]); this.flags.push(flags[l]); this.len.push(len * metres);
        s = i; len = 0; if (i < b - 1) first();
      }
      for (const v of [row.a[a], row.a[b - 1]]) if (isBorder(v)) this._open(tx, ty, vx.a[v], vy.a[v], nodeOf(v), cls[l], level[l]);
    }
    for (let i = 0; i < touched.n; i++) hash[touched.a[i]] = -1; touched.n = 0;
  }

  /** A road that goes on in the next tile. */
  _open(tx, ty, x, y, node, cls, level) {
    const put = (key, along, side) => { if (!this.edges.has(key)) this.edges.set(key, []); this.edges.get(key).push({ along, side, node, cls, level }); };
    if (x <= 0) put(`v${tx},${ty}`, y, 1); else if (x >= SIZE) put(`v${tx + 1},${ty}`, y, 0);
    if (y <= 0) put(`h${tx},${ty}`, x, 1); else if (y >= SIZE) put(`h${tx},${ty + 1}`, x, 0);
  }

  finish() {
    // ---- join the tiles: the nearest open end on the other side, of the same kind of road first ----
    const same = new Int32Array(this.nx.n).map((_, i) => i);
    const root = (i) => { while (same[i] !== i) i = same[i] = same[same[i]]; return i; };
    for (const list of this.edges.values()) {
      const left = list.filter((o) => o.side === 0), right = list.filter((o) => o.side === 1), pairs = [];
      for (const a of left) for (const b of right) { const d = Math.abs(a.along - b.along); if (d <= 4) pairs.push([d + (a.cls === b.cls ? 0 : 2.5) + (a.level === b.level ? 0 : 5), a, b]); }
      pairs.sort((p, q) => p[0] - q[0]);
      for (const [, a, b] of pairs) { if (a.done && b.done && root(a.node) !== root(b.node)) continue; if (a.done || b.done) { if (Math.abs(a.along - b.along) > 1 || a.level !== b.level) continue; } a.done = b.done = true; same[root(a.node)] = root(b.node); this.stats.joined++; }
      this.stats.loose += list.filter((o) => !o.done).length;
    }
    // ---- number the junctions afresh, and leave out the ones that only join two pieces of one road ----
    const E = this.from.n, from = this.from.a.slice(0, E).map(root), to = this.to.a.slice(0, E).map(root);
    return pack({ nx: this.nx.done(), ny: this.ny.done(), from, to, cls: this.cls.done(), flags: this.flags.done(), len: this.len.done(), shape: this.shape.done(), px: this.px.done(), py: this.py.done(), stats: this.stats });
  }
}

/** Merges roads that only continue each other, and drops junctions nobody uses. */
function pack(g) {
  const E = g.from.length, N = g.nx.length, deg = new Int32Array(N), a1 = new Int32Array(N).fill(-1), a2 = new Int32Array(N).fill(-1);
  for (let e = 0; e < E; e++) for (const v of [g.from[e], g.to[e]]) { deg[v]++; if (a1[v] < 0) a1[v] = e; else a2[v] = e; }
  const through = (v) => { if (deg[v] !== 2 || a1[v] === a2[v] || a2[v] < 0) return false; const a = a1[v], b = a2[v]; if (g.cls[a] !== g.cls[b] || g.flags[a] !== g.flags[b]) return false; return !(g.flags[a] & F.oneway) || (g.to[a] === v) !== (g.to[b] === v); };
  const done = new Uint8Array(E), num = new Int32Array(N).fill(-1), nx = new Ints(N / 2 + 8), ny = new Ints(N / 2 + 8), from = new Ints(E), to = new Ints(E), cls = new Bytes(E), flags = new Shorts(E), len = new Floats(E), shape = new Ints(E + 1), px = new Ints(g.px.length + 8), py = new Ints(g.px.length + 8);
  const no = (v) => { if (num[v] < 0) { num[v] = nx.n; nx.push(g.nx[v]); ny.push(g.ny[v]); } return num[v]; };
  const bends = (e, back) => { const a = g.shape[e], b = e + 1 < E ? g.shape[e + 1] : g.px.length; if (back) for (let i = b - 1; i >= a; i--) { px.push(g.px[i]); py.push(g.py[i]); } else for (let i = a; i < b; i++) { px.push(g.px[i]); py.push(g.py[i]); } };
  for (let e0 = 0; e0 < E; e0++) {
    if (done[e0]) continue;
    // go back to where this road begins
    let e = e0, v = g.from[e], guard = 0;
    while (through(v) && guard++ < E) { const n = a1[v] === e ? a2[v] : a1[v]; if (n === e0) break; e = n; v = g.from[e] === v ? g.to[e] : g.from[e]; }
    const begin = v; let sum = 0; const oneway = g.flags[e] & F.oneway; let flip = oneway && g.from[e] !== v; const parts = [];
    for (;;) { done[e] = 1; const back = g.from[e] !== v; parts.push([e, back]); sum += g.len[e]; v = back ? g.from[e] : g.to[e]; if (!through(v)) break; const n = a1[v] === e ? a2[v] : a1[v]; if (done[n]) break; e = n; }
    let A = begin, B = v; if (flip) { parts.reverse(); parts.forEach((p) => { p[1] = !p[1]; }); [A, B] = [B, A]; }
    shape.push(px.n);
    parts.forEach(([p, back], i) => { if (i) { const j = back ? g.to[p] : g.from[p]; px.push(g.nx[j]); py.push(g.ny[j]); } bends(p, back); });
    from.push(no(A)); to.push(no(B)); cls.push(g.cls[e0]); flags.push(g.flags[e0]); len.push(sum);
  }
  shape.push(px.n);
  return { nx: nx.done(), ny: ny.done(), from: from.done(), to: to.done(), cls: cls.done(), flags: flags.done(), len: len.done(), shape: shape.done(), px: px.done(), py: py.done(), stats: g.stats };
}

// ---------------------------------------------------------------------------------------------
// reading a tile

/** The road lines of a tile, cut at its edges. -> flat arrays, or null */
export function readRoads(b) {
  let p = 0;
  const varint = () => { let x = b[p++]; if (x < 128) return x; let v = x & 127, m = 128; do { x = b[p++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v; };
  const skip = (t) => { if (t === 0) varint(); else if (t === 2) { const n = varint(); p += n; } else if (t === 5) p += 4; else if (t === 1) p += 8; else throw new Error('Not a map tile'); };
  let end = -1, from = 0;
  while (p < b.length && end < 0) {
    const t = varint(); if (t !== 26) { skip(t & 7); continue; }
    const n = varint(), e = p + n; from = p;
    while (p < e) { const q = varint(); if (q === 10) { const l = varint(); if (l === 14 && utf8.decode(b.subarray(p, p + l)) === 'transportation') end = e; break; } skip(q & 7); }
    p = e;
  }
  if (end < 0) return null;
  // keys and values first: they come after the features in the file
  const keys = [], values = [], feats = []; p = from;
  while (p < end) { const q = varint(); if (q === 18) { const n = varint(); feats.push(p, p + n); p += n; } else if (q === 26) { const l = varint(); keys.push(utf8.decode(b.subarray(p, p + l))); p += l; } else if (q === 34) { const n = varint(), e = p + n; let v = null; while (p < e) { const w = varint(); if (w === 10) { const l = varint(); v = utf8.decode(b.subarray(p, p + l)); p += l; } else if ((w & 7) === 0) { const x = varint(); v = w >> 3 === 6 ? (x % 2 ? -(x + 1) / 2 : x / 2) : x; } else skip(w & 7); } values.push(v); p = e; } else skip(q & 7); }
  const K = Object.fromEntries(keys.map((k, i) => [k, i]));
  const X = new Ints(4096), Y = new Ints(4096), start = new Ints(512), cls = new Bytes(512), flags = new Shorts(512), level = new Signs(512);
  for (let i = 0; i < feats.length; i += 2) {
    p = feats[i]; const e = feats[i + 1]; let type = 0, gs = 0, ge = 0, ts = 0, te = 0;
    while (p < e) { const q = varint(); if (q === 18) { const n = varint(); ts = p; te = p + n; p += n; } else if (q === 24) type = varint(); else if (q === 34) { const n = varint(); gs = p; ge = p + n; p += n; } else skip(q & 7); }
    if (type !== 2) continue;
    let c = '', sub = '', fl = 0, lay = null, one = 0; p = ts;
    while (p < te) { const k = varint(), v = values[varint()];
      if (k === K.class) c = v; else if (k === K.subclass) sub = v; else if (k === K.oneway) one = v; else if (k === K.ramp && v) fl |= F.ramp; else if (k === K.toll && v) fl |= F.toll; else if (k === K.access && v === 'no') fl |= F.private; else if (k === K.surface && v === 'unpaved') fl |= F.unpaved;
      else if (k === K.brunnel) fl |= v === 'bridge' ? F.bridge : v === 'tunnel' ? F.tunnel : 0; else if (k === K.layer) lay = v; else if (k === K.foot && (v === 'no' || v === 'private')) fl |= F.nofoot; else if (k === K.bicycle && v === 'no') fl |= F.nobike; else if (k === K.expressway && v) fl |= F.expressway;
      else if (k === K.service) fl |= v === 'parking_aisle' ? F.aisle : v === 'driveway' ? F.driveway : v === 'alley' ? F.alley : 0; }
    if (c === 'path') c = CLASS_NO.has(sub) ? sub : 'path';
    const no = CLASS_NO.get(c); if (no === undefined) continue;
    if (one) fl |= F.oneway;
    // (a layer without a bridge or a tunnel is mostly a slip of the mapper: roads on the ground meet)
    const lvl = fl & F.bridge ? (lay ?? 1) : fl & F.tunnel ? (lay ?? -1) : 0;
    // ---- the lines, cut at the edges of the tile ----
    let x = 0, y = 0, open = false, px = 0, py = 0; p = gs;
    const begin = (ax, ay) => { start.push(X.n); cls.push(no); flags.push(fl); level.push(lvl); X.push(ax); Y.push(ay); open = true; };
    const lineFrom = X.n, firstLine = start.n;
    while (p < ge) { const cmd = varint(), id = cmd & 7, times = cmd >> 3; if (id === 7) continue;
      for (let j = 0; j < times; j++) { const dx = varint(), dy = varint(); px = x; py = y; x += dx & 1 ? -(dx + 1) / 2 : dx / 2; y += dy & 1 ? -(dy + 1) / 2 : dy / 2;
        if (id === 1) { open = false; continue; }
        const inA = px >= 0 && px <= SIZE && py >= 0 && py <= SIZE, inB = x >= 0 && x <= SIZE && y >= 0 && y <= SIZE;
        if (inA && inB) { if (!open) begin(px, py); X.push(x); Y.push(y); continue; }
        // Liang-Barsky
        let t0 = 0, t1 = 1; const ux = x - px, uy = y - py; let hit = true;
        for (const [d, q] of [[-ux, px], [ux, SIZE - px], [-uy, py], [uy, SIZE - py]]) { if (d === 0) { if (q < 0) hit = false; } else { const r = q / d; if (d < 0) { if (r > t0) t0 = r; } else if (r < t1) t1 = r; } }
        if (!hit || t0 >= t1) { open = false; continue; }
        const ax = Math.round(px + t0 * ux), ay = Math.round(py + t0 * uy), bx = Math.round(px + t1 * ux), by = Math.round(py + t1 * uy);
        if (!open) begin(ax, ay); if (bx !== ax || by !== ay) { X.push(bx); Y.push(by); }
        if (!inB) open = false;
      } }
    if (one === -1) { // against the line: turn it round
      const marks = [...start.a.subarray(firstLine, start.n), X.n]; for (let q = 0; q + 1 < marks.length; q++) { X.a.subarray(marks[q], marks[q + 1]).reverse(); Y.a.subarray(marks[q], marks[q + 1]).reverse(); }
    }
  }
  if (!start.n) return null;
  start.push(X.n);
  return { X: X.done(), Y: Y.done(), start: start.done(), cls: cls.done(), flags: flags.done(), level: level.done() };
}
