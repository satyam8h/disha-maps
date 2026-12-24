// Finds the best way in a road network of this phone (js/roadnet.js). Runs in a worker.
//
// A run is a road taken in one direction. The search goes from run to run, because turns take time too: a
// way with many small turns would otherwise look as good as the main road. It is A*, with the time at the
// highest speed in a straight line as the least that is left.
// The speeds are those of the online router for India, and so are, about, the costs of turns.

import { DRIVABLE, F, metresAt } from './roadnet.js';

// km/h where offline/roads.json is missing: country, suburb, town; motorway to service road, then ramps
const SPEEDS = [
  [71, 41, 26, 19, 17, 11, 5, 8, 37, 15, 16, 15, 15],
  [65, 30, 22, 19, 17, 13, 6, 10, 20, 15, 15, 15, 15],
  [42, 25, 20, 18, 16, 13, 8, 10, 26, 14, 13, 14, 16],
];
const MOTORWAY = 0, TRUNK = 1, PRIMARY = 2, TERTIARY = 4, MINOR = 5, SERVICE = 6, TRACK = 7, FOOTWAY = 9, STEPS = 10, PEDESTRIAN = 12;
const ENTER_PRIVATE = 300; // seconds that a gate, a society or a campus has to be worth
const ENTER_SERVICE = 15;

/**
 * What each road costs, for one way of travelling: `sec` the time, `cost` the time as it is felt, Infinity
 * where it is not allowed; `dir` 1 along its points, -1 against them, 0 both ways.
 */
export function weigh(net, { mode = 'drive', options = {}, speeds = null } = {}) {
  const { E, cls, flags, len, den } = net, table = speeds || SPEEDS;
  const sec = new Float32Array(E), cost = new Float32Array(E), dir = new Int8Array(E), motor = mode === 'drive' || mode === 'moto', shut = mode === 'drive' ? 1 : 2;
  let fast = 0;
  for (let e = 0; e < E; e++) {
    const c = cls[e], f = flags[e], zone = (net.tables?.[net.area[e]] || table)[den[e] <= 3 ? 0 : den[e] <= 8 ? 1 : 2];
    let v = 0, k = 1, no = false;
    if (motor) {
      no = c > DRIVABLE || !!(net.shut[e] & shut) || (mode === 'moto' && c === MOTORWAY);
      // The tiles do not tell the two kinds of small roads apart: the mean of both.
      v = f & F.ramp && c <= TERTIARY ? zone[8 + c] || 15 : c === MINOR ? (zone[5] + zone[6]) / 2 : zone[Math.min(c, TRACK)] || 10;
      if (c === TRACK) v = zone[7];
      if (c === SERVICE) v = zone[7];
      if (f & F.unpaved) v *= 0.75;
      if (mode === 'moto') v = Math.min(v, 45);
      if (c === TRACK) k = 3;
      if (f & (F.aisle | F.driveway)) k = 1.6;
      if (f & F.private) k *= 1.5;
      if (options.avoidTolls && f & F.toll) k *= 8;
      if (options.avoidHighways && (c === MOTORWAY || (c === TRUNK && f & F.expressway))) k *= 8;
      dir[e] = f & F.oneway ? 1 : net.turned[e];
    } else if (mode === 'walk') {
      no = c === MOTORWAY || !!(f & F.nofoot) || (c === TRUNK && !!(f & F.expressway));
      v = c === STEPS ? 2.5 : 5.1;
      if (f & F.private) k = 4;
      if (c <= PRIMARY) k *= 1.15;
    } else {
      no = c === MOTORWAY || !!(f & F.nobike);
      v = c === STEPS ? 2 : c === FOOTWAY || c === PEDESTRIAN ? 6 : c === TRACK || f & F.unpaved ? 12 : 18;
      k = c <= TRUNK ? 1.4 : c === PRIMARY ? 1.2 : c === STEPS ? 3 : 1;
      if (f & F.private) k *= 4;
      dir[e] = c === FOOTWAY ? 0 : f & F.oneway ? 1 : net.turned[e];
    }
    sec[e] = no ? Infinity : len[e] / (v / 3.6);
    cost[e] = sec[e] * k;
    if (!no && len[e] > 30 && len[e] / cost[e] > fast) fast = len[e] / cost[e];
  }
  return { mode, motor, sec, cost, dir, fast: fast || 10, bar: motor ? shut : 0, island: islands(net, cost) };
}

/** Which roads hang together with nothing but a few others? A path in a park, or a road that is cut off by the edge of the saved map. */
function islands(net, cost) {
  const up = new Int32Array(net.N).map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, size = new Float32Array(net.N), out = new Uint8Array(net.E);
  for (let e = 0; e < net.E; e++) if (cost[e] < Infinity) { const a = root(net.from[e]), b = root(net.to[e]); if (a !== b) up[a] = b; }
  let all = 0;
  for (let e = 0; e < net.E; e++) if (cost[e] < Infinity) { size[root(net.from[e])] += net.len[e]; all += net.len[e]; }
  const least = Math.min(20000, all * 0.03);
  for (let e = 0; e < net.E; e++) if (cost[e] < Infinity && size[root(net.from[e])] < least) out[e] = 1;
  return out;
}

/** May this run be taken at all? */
export const open = (w, s) => w.cost[s >> 1] < Infinity && (w.dir[s >> 1] === 0 || (w.dir[s >> 1] === 1) === !(s & 1));

// What a turn costs, by its angle in 256 steps, and how long it takes: [cost, seconds]. Written for driving
// on the left, where a right turn crosses the other side; `left` false looks the other way.
const turnCosts = (left) => {
  const cost = new Float32Array(256), secs = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = ((i < 128 ? i : i - 256) * 360) / 256, across = left ? a > 0 : a < 0, m = Math.abs(a);
    cost[i] = m < 20 ? 0 : m < 50 ? 2 : m < 140 ? (across ? 9 : 5) : m < 165 ? (across ? 13 : 8) : 45;
    secs[i] = m < 20 ? 0 : m < 50 ? 1 : m < 140 ? (across ? 7 : 4) : m < 165 ? 9 : 20;
  }
  return { cost, secs };
};
const KEEP_LEFT = turnCosts(true), KEEP_RIGHT = turnCosts(false);
const turnsOf = (net) => (net.keepRight ? KEEP_RIGHT : KEEP_LEFT);
/** The turn from one run into the next, in 256 steps: 0 straight on, 64 right, 192 left. */
export const turnOf = (net, from, to) => (net.leave[to] - net.leave[from ^ 1] - 128) & 255;

/** A queue of numbers, the cheapest first. */
class Queue {
  constructor(n = 8192) { this.k = new Float32Array(n); this.v = new Int32Array(n); this.n = 0; this.key = 0; }
  push(k, v) {
    if (this.n === this.k.length) { const a = new Float32Array(this.n * 2), b = new Int32Array(this.n * 2); a.set(this.k); b.set(this.v); this.k = a; this.v = b; }
    const K = this.k, V = this.v;
    let i = this.n++;
    while (i) { const p = (i - 1) >> 2; if (K[p] <= k) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = k; V[i] = v;
  }
  pop() {
    const K = this.k, V = this.v, top = V[0], n = --this.n;
    this.key = K[0];
    if (n) {
      const k = K[n], v = V[n];
      let i = 0;
      for (;;) {
        let c = 4 * i + 1;
        if (c >= n) break;
        const end = Math.min(c + 4, n);
        for (let j = c + 1; j < end; j++) if (K[j] < K[c]) c = j;
        if (K[c] >= k) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = k; V[i] = v;
    }
    return top;
  }
}

/**
 * Where a way may begin or end near a place: [{ s: the run, t: how far along that run (0 to 1), x, y, off: metres
 * from the place }]. With a heading (degrees), runs that go another way come last, or not at all if `strict`.
 * Roads that lead nowhere (see islands) only count with `any`.
 */
export function spotsNear(net, w, { lat, lon, heading }, { strict = false, any = false } = {}) {
  // (where only the main roads are known, the next one may be far)
  const hits = net.near(lon, lat, (e) => w.cost[e] < Infinity && (any || !w.island[e]), net.wide ? 25000 : undefined);
  if (!hits.length) return [];
  const aimed = Number.isFinite(heading), out = [], to = aimed ? (heading / 360) * 256 : 0;
  for (const h of hits.slice(0, 40)) {
    if (h.d > hits[0].d + (aimed ? 30 : 15)) break;
    for (const back of [0, 1]) {
      const s = 2 * h.e + back;
      if (!open(w, s)) continue;
      let off = h.d;
      if (aimed) { const d = Math.abs(((h.bearing + back * 128 - to + 128 + 512) % 256) - 128); if (d > 34) { if (strict) continue; off += 400; } } // (34 steps are 48 degrees)
      out.push({ s, t: back ? 1 - h.t : h.t, x: h.x, y: h.y, off });
    }
  }
  return out.sort((a, b) => a.off - b.off).slice(0, 12);
}

/**
 * The cheapest way from one of the spots `starts` to one of `goals`.
 * @param avoid a Set of roads not to use  @returns { runs, from: spot, to: spot, cost } or null
 */
export function findWay(net, w, starts, goals, { avoid = null, prune = true } = {}) {
  if (!starts.length || !goals.length) return null;
  const { first, out, nx, ny, cls, flags, bar, ban, E } = net, { cost, motor } = w, turn = turnsOf(net).cost, SPOT = 2 * E; // (numbers from SPOT on are the starts)
  if (!net.reached) { net.reached = new Float32Array(SPOT + 32).fill(Infinity); net.came = new Int32Array(SPOT + 32); }
  const D = net.reached, P = net.came, q = new Queue(), touched = [], runOf = (i) => (i < SPOT ? i : starts[i - SPOT].s);
  const away = (spot, list) => (spot.off - list[0].off) * (motor ? 0.5 : 0.8); // seconds for being further from the place
  const ends = new Map(goals.map((g) => [g.s, g])), goalRoads = new Set(goals.map((g) => g.s >> 1));
  const gx = goals[0].x, gy = goals[0].y, ax = starts[0].x, ay = starts[0].y, m = metresAt(ay), least = m / w.fast;
  const wideGoal = Math.max(...goals.map((g) => Math.hypot(g.x - gx, g.y - gy))), left = (v) => Math.max(0, Math.hypot(nx[v] - gx, ny[v] - gy) - wideGoal) * least;
  // On a longer trip, small roads only matter near its two ends, and on a very long one secondary roads too.
  const pruned = prune && motor && Math.hypot(ax - gx, ay - gy) * m > 14000, near = (6000 / m) ** 2, mid = (25000 / m) ** 2, wide = (120000 / m) ** 2;
  let best = Infinity, end = -1;
  const arrive = (i, d) => { if (d < best) { best = d; end = i; } };
  starts.slice(0, 32).forEach((a, k) => {
    const c = cost[a.s >> 1], i = SPOT + k, d = away(a, starts) + (1 - a.t) * c, g = ends.get(a.s);
    if (avoid?.has(a.s >> 1)) return;
    D[i] = d; P[i] = -1; touched.push(i);
    if (g && g.t >= a.t) arrive(i, d - (1 - g.t) * c + away(g, goals));
    q.push(d + left(net.endOf(a.s)), i);
  });
  while (q.n) {
    const i = q.pop();
    if (q.key >= best) break;
    const s = runOf(i), d = D[i], v = net.endOf(s), e = s >> 1;
    if (q.key > d + left(v) + 0.01 + d * 1e-5) continue; // (it was reached in a better way since)
    const came = (net.leave[s ^ 1] + 128) & 255, bans = motor ? ban.get(s) : null;
    let smallest = DRIVABLE + 9;
    if (pruned && cls[e] <= TERTIARY) { const r = Math.min((nx[v] - ax) ** 2 + (ny[v] - ay) ** 2, (nx[v] - gx) ** 2 + (ny[v] - gy) ** 2); if (r > near) smallest = r > wide && cls[e] <= PRIMARY ? PRIMARY : r > mid ? TERTIARY - 1 : TERTIARY; }
    for (let j = first[v]; j < first[v + 1]; j++) {
      const t = out[j], f = t >> 1, c = cost[f];
      if (!(c < Infinity) || cls[f] > smallest || (w.dir[f] !== 0 && (w.dir[f] === 1) === !!(t & 1)) || avoid?.has(f)) continue;
      if (bar[f] & w.bar && !goalRoads.has(f)) continue;
      if (bans && bans.some(([b, moto]) => b === t && !(moto && w.mode === 'moto'))) continue;
      let n = d + c;
      if (t === (s ^ 1)) n += first[v + 1] - first[v] > 1 ? 60 : 15; else if (motor) n += turn[(net.leave[t] - came) & 255]; else n += turn[(net.leave[t] - came) & 255] * 0.3;
      if (motor) { if (flags[f] & F.private && !(flags[e] & F.private)) n += ENTER_PRIVATE; else if (cls[f] === SERVICE && cls[e] < SERVICE) n += ENTER_SERVICE; }
      if (n >= D[t]) continue;
      if (D[t] === Infinity) touched.push(t);
      D[t] = n; P[t] = i;
      const g = ends.get(t);
      if (g) arrive(t, n - (1 - g.t) * c + away(g, goals));
      q.push(n + left(net.endOf(t)), t);
    }
  }
  let way = null;
  if (end >= 0) {
    const list = [];
    for (let i = end; i !== -1; i = P[i]) list.push(i);
    list.reverse();
    const runs = list.map(runOf);
    way = { runs, from: starts[list[0] - SPOT], to: ends.get(runs[runs.length - 1]), cost: best };
  }
  for (const i of touched) D[i] = Infinity;
  return way || (pruned ? findWay(net, w, starts, goals, { avoid, prune: false }) : null);
}

/** Time and length of each run of a way (the first and the last one only in part). */
export function measure(net, w, { runs, from, to }) {
  const secs = turnsOf(net).secs;
  return runs.map((s, i) => {
    const part = Math.max(0, (i === runs.length - 1 ? to.t : 1) - (i ? 0 : from.t));
    const wait = i && w.motor ? secs[turnOf(net, runs[i - 1], s)] : 0;
    return { dist: part * net.len[s >> 1], sec: part * w.sec[s >> 1] + wait };
  });
}

/** Other good ways: the same search with the roads of the first ones made dearer. */
export function otherWays(net, w, starts, goals, best, { most = 2, avoid = null } = {}) {
  const sizeOf = (way) => measure(net, w, way).reduce((n, p) => ({ dist: n.dist + p.dist, sec: n.sec + p.sec }), { dist: 0, sec: 0 });
  const out = [], cost = w.cost.slice(), all = [best], first = sizeOf(best);
  for (let n = 0; n < most + 1 && out.length < most; n++) {
    for (const s of all[all.length - 1].runs.slice(1, -1)) cost[s >> 1] *= 1.5; // (every way uses the road where it begins)
    const way = findWay(net, { ...w, cost }, starts, goals, { avoid });
    if (!way) break;
    all.push(way);
    const parts = measure(net, w, way), size = sizeOf(way);
    if (size.sec > first.sec * 1.35 + 60 || size.dist > first.dist * 1.6 + 300) continue;
    const same = Math.max(...[best, ...out].map((o) => { const has = new Set(o.runs); return parts.reduce((n, p, i) => n + (has.has(way.runs[i]) ? p.dist : 0), 0) / size.dist; }));
    // it should be another way, not the first one with a loop in it
    const has = new Set(best.runs), leaves = way.runs.filter((s, i) => i && !has.has(s) && has.has(way.runs[i - 1])).length;
    if (same < 0.75 && leaves <= 3) out.push(way);
  }
  return out;
}
