// Trial: finds ways in the network that roadgraph.mjs makes. State = a road taken in one direction (edge * 2 + 1 if
// against its points), so that turns can cost something.
import { CLASSES, F } from './roadgraph.js';
export const S26 = 16384 * 4096;
export const uxOf = (lon) => ((lon + 180) / 360) * S26, uyOf = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * S26; };
export const lonOf = (x) => (x / S26) * 360 - 180, latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / S26))) * 180) / Math.PI;
const metresAt = (y) => (40075016.686 / Math.cosh(Math.PI * (1 - (2 * y) / S26))) / S26; // metres per unit

// km/h for motorway, trunk, primary, secondary, tertiary, unclassified, residential, service (openstreetmap speeds, India)
export const SPEEDS = { urban: { way: [42, 25, 20, 18, 16, 13, 8, 10], link: [26, 14, 13, 14, 16] }, suburban: { way: [65, 30, 22, 19, 17, 13, 6, 10], link: [20, 15, 15, 15, 15] }, rural: { way: [71, 41, 26, 19, 17, 11, 5, 8], link: [37, 15, 16, 15, 15] } };
export const STATES = {
  RJ: { urban: { way: [null, 24, 21, 20, 18, 14, 9, 11], link: [null, 12, 15, 12, 18] }, suburban: { way: [null, 27, 23, 20, 18, 14, 9, 11], link: [null, 12, 14, 16, 18] }, rural: { way: [null, 49, 29, 23, 18, 14, 10, 11], link: [null, 17, 17, 16, 17] } },
  KA: { urban: { way: [52, 24, 19, 18, 16, 13, 5, 12], link: [15, 15, 14, 13, 15] }, suburban: { way: [64, 35, 25, 19, 16, 13, 5, 12], link: [16, 15, 9, 13, 15] }, rural: { way: [60, 46, 26, 19, 16, 13, 5, 8], link: [18, 15, 16, 12, 15] } },
  TN: { urban: { way: [36, 24, 20, 18, 16, 11, 5, 10], link: [20, 17, 13, 13, 17] }, suburban: { way: [44, 31, 24, 19, 16, 11, 5, 10], link: [20, 14, 13, 15, 15] }, rural: { way: [48, 48, 27, 22, 18, 11, 5, 8], link: [null, 15, 13, 14, 15] } },
  HP: { urban: { way: [null, null, null, null, null, null, null, null], link: [] }, suburban: { way: [null, 22, null, 30, 24, null, 9, null], link: [null, 17] }, rural: { way: [null, 32, 25, 19, 19, 12, 9, 11], link: [16, 14, 12, 10, 8] } },
};

export class Net {
  constructor(g) {
    Object.assign(this, g); const E = this.E = g.from.length, N = this.N = g.nx.length;
    // roads at each junction
    const first = new Uint32Array(N + 1); for (let e = 0; e < E; e++) { first[g.from[e] + 1]++; first[g.to[e] + 1]++; } for (let i = 0; i < N; i++) first[i + 1] += first[i];
    const at = first.slice(0, N), out = new Uint32Array(2 * E); for (let e = 0; e < E; e++) { out[at[g.from[e]]++] = 2 * e; out[at[g.to[e]]++] = 2 * e + 1; }
    this.first = first; this.out = out;
    // which way each road leaves its two ends: 256 steps
    const leave = this.leave = new Uint8Array(2 * E);
    const far = (e, back) => { // a point some metres along, for an honest angle
      const a = g.shape[e], b = g.shape[e + 1], n = b - a, sx = back ? g.nx[g.to[e]] : g.nx[g.from[e]], sy = back ? g.ny[g.to[e]] : g.ny[g.from[e]], ex = back ? g.nx[g.from[e]] : g.nx[g.to[e]], ey = back ? g.ny[g.from[e]] : g.ny[g.to[e]];
      let x = sx, y = sy, left = 24; // units: about 13 m
      for (let i = 0; i <= n; i++) { const j = back ? b - 1 - i : a + i, px = i < n ? g.px[j] : ex, py = i < n ? g.py[j] : ey, d = Math.hypot(px - x, py - y); if (d >= left) { x += ((px - x) * left) / d; y += ((py - y) * left) / d; break; } left -= d; x = px; y = py; }
      return (Math.round((Math.atan2(x - sx, sy - y) / (2 * Math.PI)) * 256) + 256) & 255; };
    for (let e = 0; e < E; e++) { leave[2 * e] = far(e, false); leave[2 * e + 1] = far(e, true); }
    this._density(); this._squares();
  }
  /** Town or country? As the online service does: km of road per km2 within 2 km, times 0.7. */
  _density() {
    const g = this, m = metresAt(g.ny[0] || S26 / 2.2), cell = 250 / m; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < g.N; i++) { if (g.nx[i] < x0) x0 = g.nx[i]; if (g.nx[i] > x1) x1 = g.nx[i]; if (g.ny[i] < y0) y0 = g.ny[i]; if (g.ny[i] > y1) y1 = g.ny[i]; }
    const W = Math.floor((x1 - x0) / cell) + 1, H = Math.floor((y1 - y0) / cell) + 1, sum = new Float32Array((W + 1) * (H + 1));
    const box = new Float32Array(W * H); for (let e = 0; e < g.E; e++) { if (g.cls[e] > 6) continue; for (const v of [g.from[e], g.to[e]]) box[Math.floor((g.ny[v] - y0) / cell) * W + Math.floor((g.nx[v] - x0) / cell)] += g.len[e] / 2000; }
    // rows of a circle with a radius of 2 km = 8 squares
    const row = new Float64Array((W + 1) * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) row[y * (W + 1) + x + 1] = row[y * (W + 1) + x] + box[y * W + x];
    const den = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let d = -8; d <= 8; d++) { const yy = y + d; if (yy < 0 || yy >= H) continue; const w = Math.round(Math.sqrt(64 - d * d)), a = Math.max(0, x - w), b = Math.min(W, x + w + 1); s += row[yy * (W + 1) + b] - row[yy * (W + 1) + a]; } den[y * W + x] = Math.min(15, Math.round((s / (Math.PI * 4)) * 0.7)); }
    this.den = new Uint8Array(g.E); for (let e = 0; e < g.E; e++) { const v = g.from[e]; this.den[e] = den[Math.floor((g.ny[v] - y0) / cell) * W + Math.floor((g.nx[v] - x0) / cell)]; }
  }
  /** For "which road is here?": the roads by square of 512 units, about 270 m. */
  _squares() {
    const g = this; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; const see = (X, Y) => { for (let i = 0; i < X.length; i++) { if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; } }; see(g.nx, g.ny); see(g.px, g.py);
    const cx0 = x0 >> 9, cy0 = y0 >> 9, W = (x1 >> 9) - cx0 + 1, H = (y1 >> 9) - cy0 + 1, head = new Int32Array(W * H).fill(-1); let next = new Int32Array(g.E * 2), road = new Int32Array(g.E * 2), n = 0;
    const last = new Int32Array(W * H).fill(-1), put = (c, e) => { if (last[c] === e) return; last[c] = e; if (n === next.length) { const a = new Int32Array(n * 2), b = new Int32Array(n * 2); a.set(next); b.set(road); next = a; road = b; } next[n] = head[c]; road[n] = e; head[c] = n++; };
    for (let e = 0; e < g.E; e++) { let x = g.nx[g.from[e]], y = g.ny[g.from[e]]; const end = g.shape[e + 1]; for (let i = g.shape[e]; i <= end; i++) { const px = i < end ? g.px[i] : g.nx[g.to[e]], py = i < end ? g.py[i] : g.ny[g.to[e]], a = (x < px ? x : px) >> 9, b = (x < px ? px : x) >> 9, c = (y < py ? y : py) >> 9, d = (y < py ? py : y) >> 9; for (let cx = a; cx <= b; cx++) for (let cy = c; cy <= d; cy++) put((cy - cy0) * W + cx - cx0, e); x = px; y = py; } }
    const none = []; this.squares = { get: (k) => { const cx = Math.floor(k / 262144) - cx0, cy = (k % 262144) - cy0; if (cx < 0 || cy < 0 || cx >= W || cy >= H) return none; const l = []; for (let i = head[cy * W + cx]; i >= 0; i = next[i]) l.push(road[i]); return l; }, has: (k) => { const cx = Math.floor(k / 262144) - cx0, cy = (k % 262144) - cy0; return cx >= 0 && cy >= 0 && cx < W && cy < H && head[cy * W + cx] >= 0; } };
  }
  /** The nearest roads to a point: { e, t (0..1 along), d (m), x, y } sorted by distance. */
  near(lon, lat, ok, reach = 400) {
    const X = uxOf(lon), Y = uyOf(lat), m = metresAt(Y), R = reach / m, seen = new Set(), hits = [];
    const look = (r) => { for (let cx = (X - r) >> 9; cx <= (X + r) >> 9; cx++) for (let cy = (Y - r) >> 9; cy <= (Y + r) >> 9; cy++) for (const e of this.squares.get(cx * 262144 + cy) || []) { if (seen.has(e) || !ok(e)) continue; seen.add(e); const h = this._on(e, X, Y); h.d *= m; hits.push(h); } };
    for (let r = 60 / m; ; r *= 2.5) { look(Math.min(r, R)); const best = hits.reduce((a, h) => Math.min(a, h.d), Infinity); if (best <= Math.min(r, R) * m || r >= R) break; }
    return hits.filter((h) => h.d <= reach).sort((a, b) => a.d - b.d);
  }
  _on(e, X, Y) { const g = this; let x = g.nx[g.from[e]], y = g.ny[g.from[e]], run = 0, best = Infinity, at = 0, bx = x, by = y; for (let i = g.shape[e]; i <= g.shape[e + 1]; i++) { const px = i < g.shape[e + 1] ? g.px[i] : g.nx[g.to[e]], py = i < g.shape[e + 1] ? g.py[i] : g.ny[g.to[e]], dx = px - x, dy = py - y, L = Math.hypot(dx, dy), t = L ? Math.max(0, Math.min(1, ((X - x) * dx + (Y - y) * dy) / (L * L))) : 0, qx = x + t * dx, qy = y + t * dy, d = Math.hypot(qx - X, qy - Y); if (d < best) { best = d; at = run + t * L; bx = qx; by = qy; } run += L; x = px; y = py; } return { e, t: run ? at / run : 0, d: best, x: bx, y: by }; }
  /** The points of a road, in the direction of travel. */
  points(s) { const e = s >> 1, g = this, p = [[g.nx[g.from[e]], g.ny[g.from[e]]]]; for (let i = g.shape[e]; i < g.shape[e + 1]; i++) p.push([g.px[i], g.py[i]]); p.push([g.nx[g.to[e]], g.ny[g.to[e]]]); return s & 1 ? p.reverse() : p; }
}

// ---- what a way costs ----
const pick = (tab, kind, den, c, fallback) => { const z = den <= 3 ? 'rural' : den <= 8 ? 'suburban' : 'urban'; return tab?.[z]?.[kind]?.[c] ?? SPEEDS[z][kind][c] ?? fallback; };
/** Seconds and cost per road and direction for one way of travelling (Infinity: not allowed). */
export function costs(net, { mode = 'drive', state = null, avoidTolls = false, avoidHighways = false } = {}) {
  const sec = new Float32Array(net.E), cost = new Float32Array(net.E), tab = STATES[state], back = new Uint8Array(net.E);
  for (let e = 0; e < net.E; e++) {
    const c = net.cls[e], f = net.flags[e]; let v, k = 1, no = false;
    if (mode === 'drive' || mode === 'moto') {
      if (c > 7) no = true; else {
        // the map does not say which small roads are "unclassified" and which "residential": a mean of the two
        const i = c <= 4 ? c : c === 5 ? -1 : 7;
        v = f & F.ramp && c <= 4 ? pick(tab, 'link', net.den[e], c, 20) : i < 0 ? 0.5 * (pick(tab, 'way', net.den[e], 5, 13) + pick(tab, 'way', net.den[e], 6, 8)) : pick(tab, 'way', net.den[e], i, 10);
        if (f & F.unpaved) v *= 0.75;
        if (c === 7) k = 3; if (f & (F.aisle | F.driveway)) k = 1.6; if (f & F.private) k *= 1.5;
        if (mode === 'moto') { v = Math.min(v, 45); if (c === 0) no = true; }
        if (avoidTolls && f & F.toll) k *= 8; if (avoidHighways && (c === 0 || (c === 1 && f & F.expressway))) k *= 8;
      }
      back[e] = f & F.oneway ? 0 : 1; // 0: only along its points, 1: both ways, 2: only against them
      if (net.circle && net.circle[e]) back[e] = net.circle[e] > 0 ? 0 : 2;
    } else if (mode === 'walk') { v = c === 10 ? 2.5 : 5.1; no = c === 0 || !!(f & F.nofoot) || (c === 1 && !!(f & F.expressway)); if (f & F.private) k = 4; if (c <= 2) k *= 1.15; back[e] = 1; } else { v = c === 10 ? 2 : c === 9 || c === 12 ? 6 : c === 7 || f & F.unpaved ? 12 : 18; no = c === 0 || !!(f & F.nobike); if (c <= 1) k = 1.4; else if (c === 2) k = 1.2; if (c === 10) k = 3; if (f & F.private) k *= 4; back[e] = f & F.oneway && c !== 9 ? 0 : 1; }
    if (net.shut && net.shut[e] & (mode === 'drive' ? 1 : mode === 'moto' ? 2 : 0)) no = true;
    sec[e] = no ? Infinity : net.len[e] / (v / 3.6); cost[e] = sec[e] * k;
  }
  return { sec, cost, back, mode };
}
// seconds for a turn, by angle in 256 steps (India drives on the left: right turns cross the traffic)
const TURN = new Float32Array(256), TURNSEC = new Float32Array(256);
for (let i = 0; i < 256; i++) { const a = i < 128 ? i : i - 256, d = (a * 360) / 256, m = Math.abs(d); TURN[i] = m < 20 ? 0 : m < 50 ? 2 : m < 140 ? (d > 0 ? 9 : 5) : m < 165 ? (d > 0 ? 13 : 8) : 45; TURNSEC[i] = m < 20 ? 0 : m < 50 ? 1 : m < 140 ? (d > 0 ? 7 : 4) : m < 165 ? 9 : 20; }

/** A queue of numbered things by cost. */
class Queue { constructor(n = 4096) { this.k = new Float32Array(n); this.v = new Int32Array(n); this.n = 0; }
  push(k, v) { if (this.n === this.k.length) { const a = new Float32Array(this.n * 2), b = new Int32Array(this.n * 2); a.set(this.k); b.set(this.v); this.k = a; this.v = b; } const K = this.k, V = this.v; let i = this.n++; while (i) { const p = (i - 1) >> 2; if (K[p] <= k) break; K[i] = K[p]; V[i] = V[p]; i = p; } K[i] = k; V[i] = v; }
  pop() { const K = this.k, V = this.v, top = V[0]; this.key = K[0]; const n = --this.n; if (n) { const k = K[n], v = V[n]; let i = 0; for (;;) { let c = 4 * i + 1; if (c >= n) break; const end = Math.min(c + 4, n); for (let j = c + 1; j < end; j++) if (K[j] < K[c]) c = j; if (K[c] >= k) break; K[i] = K[c]; V[i] = V[c]; i = c; } K[i] = k; V[i] = v; } return top; } }

/** The best way between two points. -> { sec, dist, states, line } or null */
export function route(net, w, from, to, { heading = null, prune = true, turns = true } = {}) {
  const usable = (e) => w.cost[e] < Infinity, A = net.near(from[0], from[1], usable), B = net.near(to[0], to[1], usable); if (!A.length || !B.length) return null;
  if (!net.D || net.D.length !== 2 * net.E) { net.D = new Float32Array(2 * net.E).fill(Infinity); net.P = new Int32Array(2 * net.E); net.seen = []; }
  const { D, P, first, out, nx, ny, leave } = net, { cost, back } = w, q = new Queue(), touched = [];
  const a0 = A[0], b0 = B[0], m = metresAt(uyOf(from[1]));
  // candidates: the nearest road, and others that are hardly further away
  const as = A.filter((h) => h.d <= a0.d + 15).slice(0, 6), bs = B.filter((h) => h.d <= b0.d + 15).slice(0, 6);
  const goal = new Map(); for (const h of bs) for (const dir of [0, 1]) if (back[h.e] === 1 || dir === (back[h.e] === 2 ? 1 : 0)) goal.set(2 * h.e + dir, (1 - (dir ? 1 - h.t : h.t)) * cost[h.e] - (h.d - b0.d) * 1);
  // the fastest that anything here can go: for the lower bound
  if (!w.fast) { let v = 0; for (let e = 0; e < net.E; e++) if (cost[e] < Infinity && cost[e] > 0) { const x = net.len[e] / cost[e]; if (x > v && net.len[e] > 30) v = x; } w.fast = v; }
  const gx = b0.x, gy = b0.y, slack = m / w.fast, H = (v) => { const dx = nx[v] - gx, dy = ny[v] - gy; return Math.sqrt(dx * dx + dy * dy) * slack; };
  const ax = a0.x, ay = a0.y, total = Math.hypot(ax - gx, ay - gy) * m, near2 = (6000 / m) ** 2, mid2 = (25000 / m) ** 2, pruned = prune && total > 14000 && (w.mode === 'drive' || w.mode === 'moto');
  let best = Infinity, end = -1, popped = 0;
  const reach = (s, d, p) => { if (d >= D[s]) return; if (D[s] === Infinity) touched.push(s); D[s] = d; P[s] = p; const g = goal.get(s); if (g !== undefined && p !== -2) { const all = d - g; if (all < best) { best = all; end = s; } } const e = s >> 1, v = s & 1 ? net.from[e] : net.to[e]; q.push(d + H(v), s); };
  for (const h of as) for (const dir of [0, 1]) { if (back[h.e] !== 1 && dir !== (back[h.e] === 2 ? 1 : 0)) continue; const rest = dir ? h.t : 1 - h.t, s = 2 * h.e + dir, d = rest * cost[h.e] + (h.d - a0.d) * 1; // straight there along the same road?
    for (const b of bs) if (b.e === h.e && (dir ? b.t <= h.t : b.t >= h.t)) { const c = Math.abs(b.t - h.t) * cost[h.e]; if (c < best) { best = c; end = s; } }
    if (d < D[s]) { if (D[s] === Infinity) touched.push(s); D[s] = d; P[s] = -2; const e = h.e, v = dir ? net.from[e] : net.to[e]; q.push(d + H(v), s); } }
  while (q.n) {
    const s = q.pop(); if (q.key >= best) break; const d = D[s], e = s >> 1, v = s & 1 ? net.from[e] : net.to[e]; if (q.key > d + H(v) + 0.01 * (1 + d * 1e-3)) continue; popped++;
    const inb = (leave[s ^ 1] + 128) & 255; // the direction we arrive in
    const ban = net.hasBan && net.hasBan[s] && w.mode !== 'walk' && w.mode !== 'bike' ? net.ban.get(s) : null; let open = 1; // are smaller roads still of interest here?
    if (pruned) { const dx = nx[v] - ax, dy = ny[v] - ay, ex = nx[v] - gx, ey = ny[v] - gy, r = Math.min(dx * dx + dy * dy, ex * ex + ey * ey); if (r > near2) open = r > mid2 ? 3 : 2; }
    for (let i = first[v]; i < first[v + 1]; i++) { const t = out[i], f = t >> 1; if (back[f] !== 1 && (t & 1) !== (back[f] === 2 ? 1 : 0)) continue; const c = cost[f]; if (!(c < Infinity)) continue; if (open > 1 && net.cls[f] > (open === 3 ? 3 : 4) && net.cls[e] <= 4) continue;
      let n = d + c; if (t === (s ^ 1)) { if (first[v + 1] - first[v] > 1) n += 60; else n += 15; } else if (turns) n += TURN[(leave[t] - inb) & 255];
      if (ban && ban.some((b) => b[0] === t && !(b[1] && w.mode === 'moto'))) continue; if (net.flags[f] & 8 && !(net.flags[e] & 8)) n += 300;
      if (n < D[t]) reach(t, n, s); }
  }
  let res = null;
  if (end >= 0) { const states = []; let s = end; for (let i = 0; i < 1e6; i++) { states.push(s); if (P[s] === -2) break; s = P[s]; } states.reverse(); res = finish(net, w, states, as, bs, popped); }
  for (const s of touched) D[s] = Infinity;
  if (!res && pruned) return route(net, w, from, to, { heading, prune: false, turns });
  return res;
}
function finish(net, w, states, as, bs, popped) {
  const h0 = as.find((h) => h.e === states[0] >> 1), h1 = bs.find((h) => h.e === states[states.length - 1] >> 1), line = [], turnsAt = []; let sec = 0, dist = 0;
  states.forEach((s, i) => { const e = s >> 1; let part = 1; if (i === 0) part -= s & 1 ? 1 - h0.t : h0.t; if (i === states.length - 1) part -= s & 1 ? h1.t : 1 - h1.t; part = Math.max(0, part); sec += part * w.sec[e]; dist += part * net.len[e]; if (i) { const p = states[i - 1], a = (net.leave[s] - ((net.leave[p ^ 1] + 128) & 255)) & 255; if (w.mode === 'drive' || w.mode === 'moto') sec += TURNSEC[a]; turnsAt.push(a); } });
  // the line, cut at both ends
  states.forEach((s, i) => { let p = net.points(s); if (i === 0) p = cutFrom(p, h0.x, h0.y); if (i === states.length - 1) p = cutTo(p, h1.x, h1.y); for (const q of i ? p.slice(1) : p) line.push(q); });
  return { sec, dist, states, line, popped, turnsAt };
}
const closest = (p, x, y) => { let b = Infinity, at = 0, t0 = 0; for (let i = 0; i + 1 < p.length; i++) { const dx = p[i + 1][0] - p[i][0], dy = p[i + 1][1] - p[i][1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - p[i][0]) * dx + (y - p[i][1]) * dy) / L)) : 0, d = Math.hypot(p[i][0] + t * dx - x, p[i][1] + t * dy - y); if (d < b) { b = d; at = i; t0 = t; } } return [at, t0]; };
const cutFrom = (p, x, y) => { const [i] = closest(p, x, y); return [[x, y], ...p.slice(i + 1)]; }, cutTo = (p, x, y) => { const [i] = closest(p, x, y); return [...p.slice(0, i + 1), [x, y]]; };
