// Choosing roads: where two routes differ, and keeping or avoiding a stretch of road.
//
// Comparing: every 20 m of one route is matched to the other, in order and in the same direction.
// Runs that do not match are the stretches where they differ, between a split and a rejoin point.
// For each, Disha counts the turns a driver has to make in it and estimates the time; the
// difference in time comes from the router's typical speeds, so it is shown as an estimate.
//
// A road choice is a directional stretch: "keep" (go this way) or "avoid" (stay off it), for one
// way of travelling. It is stored as the road itself (a simplified path), where it starts and ends,
// and the direction of travel there:
//
//   { id, kind: 'keep'|'avoid', mode, name, instead, path, approach: [lon, lat, heading],
//     exit: [lon, lat, heading], length, created, active }
//
// A remembered choice is used only on trips that come to it the same way: a kept road when the
// trip passes its start and its end in the stored direction, an avoided road when the trip would
// drive it in that direction. It never changes a trip the other way, and it is never shared.
// Planning asks the router to pass the kept road (through points with headings) and to stay off
// the avoided one, then checks the answer; a choice that did not hold is reported, not hidden.
//
// Pure functions apart from planWithChoices, which takes the routing function as an argument.

import { cumulative, pointAlong, sliceLine, snapToRoute, haversine, bearing, angleDiff, clamp } from './geo.js';
import { follows, simplify, encodePath, decodePath } from './routelock.js';

/** The manoeuvres a driver has to make: turning, a U-turn, a roundabout, taking or keeping on a ramp. */
export const TURN_KINDS = new Set(['turn', 'uturn', 'roundabout', 'ramp']);

const RAD = Math.PI / 180;

/** A grid of a line's segments, to find the parts of the line near a point quickly. */
export class LineIndex {
  constructor(coords, cell = 60) {
    this.coords = coords;
    this.cum = cumulative(coords);
    const mid = coords[coords.length >> 1][1];
    this.kx = 111320 * Math.cos(mid * RAD);
    this.ky = 110540;
    this.cell = cell;
    this.grid = new Map();
    for (let i = 0; i < coords.length - 1; i++) {
      const [x1, y1] = this.xy(coords[i]), [x2, y2] = this.xy(coords[i + 1]);
      const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (cell / 2)));
      const seen = new Set();
      for (let k = 0; k <= n; k++) {
        const key = this.key(x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!this.grid.has(key)) this.grid.set(key, []);
        this.grid.get(key).push(i);
      }
    }
  }

  xy([lon, lat]) { return [lon * this.kx, lat * this.ky]; }
  key(x, y) { return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`; }

  /** Segments within `tol` metres of a point: [{ idx, t, dist, along, heading }], nearest first. */
  near(lon, lat, tol) {
    const [x, y] = this.xy([lon, lat]);
    const ids = new Set();
    const r = Math.ceil(tol / this.cell);
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for (let i = -r - 1; i <= r + 1; i++) for (let j = -r - 1; j <= r + 1; j++) for (const id of this.grid.get(`${cx + i},${cy + j}`) || []) ids.add(id);
    const out = [];
    for (const i of ids) {
      const [x1, y1] = this.xy(this.coords[i]), [x2, y2] = this.xy(this.coords[i + 1]);
      const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? clamp(((x - x1) * dx + (y - y1) * dy) / l2, 0, 1) : 0;
      const dist = Math.hypot(x1 + t * dx - x, y1 + t * dy - y);
      if (dist > tol) continue;
      const a = this.coords[i], b = this.coords[i + 1];
      out.push({ idx: i, t, dist, along: this.cum[i] + t * (this.cum[i + 1] - this.cum[i]), heading: bearing(a[1], a[0], b[1], b[0]) });
    }
    return out.sort((p, q) => p.dist - q.dist);
  }

  /**
   * Where the line passes a point heading a given way: the match with the least distance along the
   * line at or after `after` metres. Null if it never does.
   */
  pass(lon, lat, heading, { tol = 25, after = 0, spread = 50 } = {}) {
    let best = null;
    for (const c of this.near(lon, lat, tol)) {
      if (c.along < after - 5) continue;
      if (Number.isFinite(heading) && Math.abs(angleDiff(c.heading, heading)) > spread) continue;
      if (!best || c.along < best.along) best = c;
    }
    return best;
  }
}

/** The heading of a line around `at` metres (from 15 m before to 15 m after), steady through corners. */
function chord(coords, cum, at, back = 15, ahead = 15) {
  const a = pointAlong(coords, cum, at - back).coord, b = pointAlong(coords, cum, at + ahead).coord;
  return bearing(a[1], a[0], b[1], b[0]);
}

const total = (route) => route.cum[route.cum.length - 1];

// ---------------------------------------------------------------------------------------------
// comparing two routes

/**
 * Where route `b` differs from route `a`. Returns the stretches, longest first:
 *   [{ a: { from, to }, b: { from, to }, split: [lon, lat], rejoin: [lon, lat] }]
 * with metres along each route. Empty when they are the same road.
 */
export function differences(a, b, { tol = 15, step = 20, minLength = 60 } = {}) {
  const idx = new LineIndex(b.coords);
  const ta = total(a), tb = total(b);
  const samples = [];
  let bAt = 0;
  for (let d = 0; ; d += step) {
    const at = Math.min(d, ta);
    const p = pointAlong(a.coords, a.cum, at).coord;
    const m = idx.pass(p[0], p[1], chord(a.coords, a.cum, at), { tol, after: bAt, spread: 60 });
    if (m) bAt = m.along;
    samples.push({ at, shared: !!m, bAt: m ? m.along : null });
    if (at >= ta) break;
  }
  const out = [];
  let last = { at: 0, bAt: 0 };
  let start = null;
  for (const s of samples) {
    if (!s.shared) { if (!start) start = last; continue; }
    if (start) { out.push({ a: { from: start.at, to: s.at }, b: { from: start.bAt, to: s.bAt } }); start = null; }
    last = s;
  }
  if (start) out.push({ a: { from: start.at, to: ta }, b: { from: start.bAt, to: tb } });
  return out
    .filter((d) => d.a.to - d.a.from >= minLength || d.b.to - d.b.from >= minLength)
    .map((d) => ({ ...d, split: pointAlong(a.coords, a.cum, d.a.from).coord, rejoin: pointAlong(a.coords, a.cum, d.a.to).coord }))
    .sort((x, y) => Math.max(y.a.to - y.a.from, y.b.to - y.b.from) - Math.max(x.a.to - x.a.from, x.b.to - x.b.from));
}

/** Seconds the router expects for part of a route, from its steps' times. An estimate. */
export function timeBetween(route, from, to, typical = false) {
  let s = 0;
  for (const st of route.steps) {
    const len = st.endAlong - st.startAlong;
    if (len <= 0) continue;
    const overlap = Math.min(st.endAlong, to) - Math.max(st.startAlong, from);
    if (overlap > 0) s += ((typical ? st.typical ?? st.duration : st.duration) || 0) * (overlap / len);
  }
  return s;
}

/** The manoeuvres a driver makes from `from` to `to` metres (the one that turns into it included). */
export function turnsBetween(route, from, to) {
  return route.steps.filter((st) => TURN_KINDS.has(st.kind) && st.startAlong >= from - 5 && st.startAlong <= to + 5).length;
}

/** The street that carries most of a part of a route, or ''. */
export function mainStreet(route, from, to) {
  const by = new Map();
  for (const st of route.steps) {
    const overlap = Math.min(st.endAlong, to) - Math.max(st.startAlong, from);
    if (overlap > 0 && st.street) by.set(st.street, (by.get(st.street) || 0) + overlap);
  }
  let best = '', most = 0;
  for (const [name, m] of by) if (m > most) { best = name; most = m; }
  return best;
}

function part(route, from, to, typical) {
  return { from, to, length: to - from, time: timeBetween(route, from, to, typical), turns: turnsBetween(route, from, to), street: mainStreet(route, from, to) };
}

/**
 * How route `b` differs from route `a`, where it differs most: the two parts side by side, and how
 * many other places they differ. Null when they are the same road.
 */
export function compareRoutes(a, b) {
  const diffs = differences(a, b);
  if (!diffs.length) return null;
  const d = diffs[0];
  const typical = !(a.live && b.live); // a live time and a usual one don't compare, two usual ones do
  return { a: part(a, d.a.from, d.a.to, typical), b: part(b, d.b.from, d.b.to, typical), split: d.split, rejoin: d.rejoin, more: diffs.length - 1, diff: d };
}

// ---------------------------------------------------------------------------------------------
// stretches and choices

/** Does `route` drive along `coords` (a stretch), in that direction? */
export function contains(route, coords, { tol = 20 } = {}) {
  if (!route || !coords || coords.length < 2) return false;
  const cum = cumulative(coords);
  const len = cum[cum.length - 1];
  const idx = new LineIndex(route.coords);
  const start = pointAlong(coords, cum, Math.min(10, len / 4)).coord;
  const heading = chord(coords, cum, Math.min(15, len / 2), 0, Math.min(30, len));
  const tried = new Set();
  for (const c of idx.near(start[0], start[1], tol)) {
    if (Math.abs(angleDiff(c.heading, heading)) > 60 || tried.has(c.idx)) continue;
    tried.add(c.idx);
    const f = follows(coords, route.coords, { tol, from: Math.max(0, c.idx - 1) });
    if (f.share <= 0.05 && f.worstRun <= 40) return true;
  }
  return false;
}

/** Points on a stretch that pin it (midpoints of its longer straight pieces), with headings. */
export function stretchPins(coords, { spacing = 600, max = 5, clearance = 25 } = {}) {
  const simple = simplify(coords, 3);
  const cum = cumulative(simple);
  const len = cum[cum.length - 1];
  const cands = [];
  for (let i = 0; i < simple.length - 1; i++) {
    const segLen = cum[i + 1] - cum[i];
    const mid = (cum[i] + cum[i + 1]) / 2;
    if (segLen < 30 || mid < clearance || mid > len - clearance) continue;
    cands.push({ i, segLen, mid });
  }
  const want = clamp(Math.round(len / spacing), 1, max);
  const out = [];
  for (let k = 0; k < want; k++) {
    const lo = (len * k) / want, hi = (len * (k + 1)) / want;
    let best = null;
    for (const c of cands) if (c.mid >= lo && c.mid < hi && (!best || c.segLen > best.segLen)) best = c;
    if (!best) continue;
    const a = simple[best.i], b = simple[best.i + 1];
    out.push({ lat: (a[1] + b[1]) / 2, lon: (a[0] + b[0]) / 2, heading: bearing(a[1], a[0], b[1], b[0]), at: best.mid });
  }
  if (!out.length) {
    // a short or winding stretch: its middle
    const p = pointAlong(coords, cumulative(coords), len / 2);
    out.push({ lat: p.coord[1], lon: p.coord[0], heading: p.bearing, at: len / 2 });
  }
  return out;
}

/** A road choice from where `alt` differs from `base` (`diff` from differences()). */
export function makeChoice(kind, mode, base, alt, diff) {
  const coords = kind === 'keep' ? sliceLine(alt.coords, alt.cum, diff.b.from, diff.b.to) : sliceLine(base.coords, base.cum, diff.a.from, diff.a.to);
  const pathEps = [3, 6, 10, 20, 40].find((e) => encodePath(simplify(coords, e)).length <= 1400) ?? 40;
  // The way the trip comes in and goes out; none where the stretch starts or ends with the trip
  // itself (there is no road before the start or after the end to tell a direction by).
  const headingIn = diff.a.from >= 40 ? Math.round(chord(base.coords, base.cum, diff.a.from, 40, 0)) : null;
  const headingOut = total(base) - diff.a.to >= 40 ? Math.round(chord(base.coords, base.cum, diff.a.to, 0, 40)) : null;
  const keepStreet = mainStreet(alt, diff.b.from, diff.b.to), baseStreet = mainStreet(base, diff.a.from, diff.a.to);
  return {
    id: `rc${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
    kind, mode,
    name: kind === 'keep' ? keepStreet : baseStreet,
    instead: kind === 'keep' ? baseStreet : keepStreet,
    path: encodePath(simplify(coords, pathEps)),
    approach: [+diff.split[0].toFixed(6), +diff.split[1].toFixed(6), headingIn],
    exit: [+diff.rejoin[0].toFixed(6), +diff.rejoin[1].toFixed(6), headingOut],
    length: Math.round(kind === 'keep' ? diff.b.to - diff.b.from : diff.a.to - diff.a.from),
    created: Date.now(),
    active: true,
  };
}

/** A stored choice in working form (decoded road), or null if it is damaged. */
export function readChoice(c) {
  if (!c || (c.kind !== 'keep' && c.kind !== 'avoid') || !Array.isArray(c.approach) || !Array.isArray(c.exit)) return null;
  const coords = decodePath(c.path);
  if (!coords) return null;
  return { ...c, coords };
}

/**
 * What a choice means for a route: 'kept' (it already drives the kept road), 'clear' (it does not
 * drive the avoided road), 'needs' (planning must change for it) or 'n/a' (the trip does not come
 * that way, or comes the other way).
 */
export function checkChoice(choice, route) {
  const c = choice.coords ? choice : readChoice(choice);
  if (!c) return 'n/a';
  if (c.kind === 'avoid') return contains(route, c.coords) ? 'needs' : 'n/a';
  const idx = new LineIndex(route.coords);
  const inn = idx.pass(c.approach[0], c.approach[1], c.approach[2], { tol: 30 });
  if (!inn) return 'n/a';
  const out = idx.pass(c.exit[0], c.exit[1], c.exit[2], { tol: 30, after: inn.along + 10 });
  if (!out) return 'n/a';
  return contains(route, c.coords) ? 'kept' : 'needs';
}

/** Insert pins (each with `at`, metres along the reference route) between the stops they fall between. */
export function interleave(stops, stopAt, pins) {
  const sorted = pins.slice().sort((p, q) => p.at - q.at);
  const out = [];
  stops.forEach((w, k) => {
    out.push(Number.isFinite(w.heading) ? { lat: w.lat, lon: w.lon, heading: w.heading } : { lat: w.lat, lon: w.lon });
    if (k === stops.length - 1) return;
    for (const p of sorted) {
      if (p.at > stopAt[k] && (p.at < stopAt[k + 1] || (k === stops.length - 2 && p.at <= stopAt[k + 1]))) {
        out.push(Number.isFinite(p.heading) ? { lat: p.lat, lon: p.lon, through: true, heading: p.heading } : { lat: p.lat, lon: p.lon, through: true });
      }
    }
  });
  return out;
}

/** Metres along a route at which each stop is reached: the start, the end of each leg. */
export function stopAlongs(route) {
  const legs = route.legs && route.legs.length ? route.legs : [{ endIdx: route.coords.length - 1 }];
  return [0, ...legs.map((l) => route.cum[Math.min(l.endIdx, route.coords.length - 1)])];
}

/** Does a route follow a choice? (A tap: passes through the spot, or leaves `before` around it.) */
function holds(c, route, before, diffs) {
  if (c.kind === 'keep') return contains(route, c.coords);
  if (c.kind === 'avoid') return !contains(route, c.coords);
  if (c.kind === 'via') return snapToRoute(route.coords, route.cum, c.lat, c.lon).dist <= 35;
  const at = snapToRoute(before.coords, before.cum, c.lat, c.lon).along;
  return diffs.some((d) => d.a.from - 30 <= at && at <= d.a.to + 30);
}

/** Where a route differs from `before` for a choice that holds. */
function diffFor(c, route, before, diffs) {
  if (c.kind === 'via') { const at = snapToRoute(route.coords, route.cum, c.lat, c.lon).along; return diffs.find((d) => d.b.from - 30 <= at && at <= d.b.to + 30) || null; }
  if (c.kind === 'block') { const at = snapToRoute(before.coords, before.cum, c.lat, c.lon).along; return diffs.find((d) => d.a.from - 30 <= at && at <= d.a.to + 30) || null; }
  return diffs[0] || null;
}

/**
 * Ask the router for a route between `stops` that follows every choice in `needs` (placed using
 * `before`, the route being changed), and check that it does. Returns { route, diffs } or
 * { reason: 'noroute'|'unavailable'|'differs', which } (which: the choices that did not hold).
 */
async function attempt({ stops, mode, options, lang, signal, routeFn, before, needs }) {
  const stopAt = stopAlongs(before);
  const idx = new LineIndex(before.coords);
  const pins = [], exclude = [];
  for (const c of needs) {
    if (c.kind === 'keep') {
      const at = idx.pass(c.approach[0], c.approach[1], c.approach[2], { tol: 30 })?.along ?? 0;
      for (const p of stretchPins(c.coords)) pins.push({ ...p, at: at + 1 });
    } else if (c.kind === 'via') {
      pins.push({ lat: c.lat, lon: c.lon, at: snapToRoute(before.coords, before.cum, c.lat, c.lon).along });
    } else if (c.kind === 'avoid') {
      for (const p of stretchPins(c.coords, { spacing: 800, max: 3 })) exclude.push({ lat: p.lat, lon: p.lon });
    } else if (c.kind === 'block') {
      exclude.push(...(c.pins || [{ lat: c.lat, lon: c.lon }])); // (pins: a stretch to stay off, not only one spot)
    }
  }
  const waypoints = interleave(stops, stopAt, pins);
  if (waypoints.length > 20) return { reason: 'unavailable', which: needs };
  let route;
  try {
    ({ routes: [route] } = await routeFn({ waypoints, mode, options, lang, alternatives: false, exclude, signal }));
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.code === 20)) throw e;
    return { reason: e && e.kind === 'noroute' ? 'noroute' : 'unavailable', which: needs };
  }
  const diffs = differences(before, route);
  const which = needs.filter((c) => !holds(c, route, before, diffs));
  return which.length ? { reason: 'differs', which } : { route, diffs };
}

/**
 * Plan a trip with road choices. `base` is the ordinary first route between `stops`. Choices are
 * remembered ones ({ kind: 'keep'|'avoid', coords, approach, exit, ... }) and taps on the map for
 * this trip ({ kind: 'via'|'block', lat, lon }). Remembered choices are applied first; a tap is then
 * judged against the route they give (the one on screen), and the remembered choices are kept while
 * the tap is followed.
 *
 * Returns { route, changed, applied, kept, failed, skipped, before }:
 *   route    the route to show: changed, or `base` when nothing had to change or it failed
 *   applied  choices the route follows that changed it, each { choice, diff } (diff: where it differs
 *            from the route before that choice: `base` for remembered ones, `before` for a tap)
 *   kept     remembered choices `base` already follows
 *   failed   choices that could not be followed, each { choice, reason: 'noroute'|'unavailable'|'differs' }
 *   skipped  choices that do not concern this trip, taps on roads the trip does not use included
 *   before   the route a tap changed (what its difference is measured from)
 */
export async function planWithChoices({ stops, mode, options, lang, signal, routeFn, base, choices }) {
  const ask = { stops, mode, options, lang, signal, routeFn };
  const remembered = choices.filter((c) => c.kind === 'keep' || c.kind === 'avoid');
  const taps = choices.filter((c) => c.kind === 'via' || c.kind === 'block');

  // 1. remembered choices, against the ordinary route
  const needs = [], kept = [], skipped = [];
  for (const c of remembered) {
    // A road tip is joined to the trip wherever it starts ("force"); other choices only where the
    // trip comes that way.
    const st = c.force ? (contains(base, c.coords) ? 'kept' : 'needs') : checkChoice(c, base);
    if (st === 'needs') needs.push(c);
    else if (st === 'kept') kept.push(c);
    else skipped.push(c);
  }
  let res = { route: base, changed: false, applied: [], kept, failed: [], skipped, before: base };
  if (needs.length) {
    const a = await attempt({ ...ask, before: base, needs });
    // All or nothing: a route that follows only some of them is not what anyone chose.
    if (a.route) res = { ...res, route: a.route, changed: true, applied: needs.map((c) => ({ choice: c, diff: diffFor(c, a.route, base, a.diffs) })) };
    else res = { ...res, failed: needs.map((c) => ({ choice: c, reason: a.reason })) };
  }
  if (!taps.length) return res;

  // 2. the taps, against the route on screen
  const shown = res.route;
  const tapNeeds = [];
  for (const c of taps) {
    const onIt = snapToRoute(shown.coords, shown.cum, c.lat, c.lon).dist <= 25;
    ((c.kind === 'via') === onIt ? res.skipped : tapNeeds).push(c);
  }
  if (!tapNeeds.length) return res;
  const keepToo = [...res.applied.map((x) => x.choice), ...res.kept];
  const a = await attempt({ ...ask, before: shown, needs: [...keepToo, ...tapNeeds] });
  if (!a.route) {
    // The tap could not be followed (or not without losing a remembered choice): say so, keep the rest.
    return { ...res, failed: [...res.failed, ...tapNeeds.map((c) => ({ choice: c, reason: a.reason }))] };
  }
  return {
    ...res,
    route: a.route,
    changed: true,
    applied: [...res.applied, ...tapNeeds.map((c) => ({ choice: c, diff: diffFor(c, a.route, shown, a.diffs) }))],
    before: shown,
  };
}

// ---------------------------------------------------------------------------------------------
// carrying choices through a trip

/**
 * The part of a kept stretch still ahead of someone who has come `along` metres along `route` (the
 * route being driven, which follows the stretch). Null when the stretch is behind them.
 * A rejoin is only ever forward: the part starts at least `margin` metres past where they left.
 */
export function aheadOf(coords, route, along, { margin = 40 } = {}) {
  const cum = cumulative(coords);
  const len = cum[cum.length - 1];
  const idx = new LineIndex(route.coords);
  const first = idx.pass(coords[0][0], coords[0][1], chord(coords, cum, 0, 0, Math.min(30, len)), { tol: 30 });
  const startAt = first ? first.along : 0;
  if (along + margin <= startAt) return coords; // not reached yet: all of it
  // reached: the part past the point where they were
  const here = pointAlong(route.coords, route.cum, along + margin).coord;
  const s = snapToRoute(coords, cum, here[1], here[0]);
  if (s.dist > 40 || len - s.along < 40) return null;
  return sliceLine(coords, cum, s.along, len);
}

/** Has `route` turned back on itself before reaching `point` (a rejoin that is not forward)? */
export function turnsBack(route, point, fix) {
  const s = snapToRoute(route.coords, route.cum, point.lat, point.lon);
  const crow = haversine(fix.lat, fix.lon, point.lat, point.lon);
  return s.along > crow * 2.5 + 400;
}

/** The part of a line from `share` (0..1) of its length to its end. */
function tailOf(coords, share) {
  if (share <= 0) return coords;
  const cum = cumulative(coords);
  const len = cum[cum.length - 1];
  return sliceLine(coords, cum, len * share, len);
}

/**
 * A new route from where someone left the route they were driving. It keeps to the parts of the
 * kept roads still ahead, only going forward, and stays off the avoided ones. To rejoin a kept road
 * it first tries all of what is left of it, then only its second half (joining it further on). When
 * that cannot be done it takes the usual way and says which choice was lost:
 *   'back'  getting back to the kept road would mean turning back
 *   'keep'  the router could not keep to it from here
 *   'avoid' from here there is no way that stays off an avoided road
 *
 * start    { lat, lon, heading? } where the new route begins (heading: the way they are moving)
 * route    the route they were driving, and `along` how far along it they got
 * rest     the stops still to come, and `restAt` the metres along `route` at which each is reached
 * keeps    [lon, lat] lines; avoids: [{ coords, pins: [{ lat, lon }] }]
 * ask(waypoints, exclude) asks the router and resolves to a route; it may throw.
 * Returns { route, lost, kept }.
 */
export async function rerouteWithChoices({ start, route, along, rest, restAt, keeps = [], avoids = [], ask }) {
  const stops = [start, ...rest];
  const ahead = keeps.map((k) => aheadOf(k, route, along)).filter(Boolean);
  const exclude = avoids.flatMap((a) => a.pins);
  let lost = null;
  const isAbort = (e) => e && (e.name === 'AbortError' || e.code === 20);
  for (const share of ahead.length ? [0, 0.5] : exclude.length ? [0] : []) {
    let why = null;
    try {
      const parts = ahead.map((part) => tailOf(part, share));
      const pins = parts.flatMap((part) => stretchPins(part))
        .map((p) => ({ ...p, at: snapToRoute(route.coords, route.cum, p.lat, p.lon).along }))
        .filter((p) => p.at > along);
      const got = await ask(interleave(stops, [along, ...restAt], pins), exclude);
      const first = pins.slice().sort((p, q) => p.at - q.at)[0];
      if (!parts.every((part) => contains(got, part))) why = 'keep';
      else if (first && turnsBack(got, first, start)) why = 'back';
      else if (avoids.some((a) => contains(got, a.coords))) why = 'avoid';
      else return { route: got, lost: null, kept: ahead.length > 0 };
    } catch (e) {
      if (isAbort(e)) throw e;
      why = ahead.length ? 'keep' : 'avoid';
    }
    lost = lost || why;
  }
  let got;
  try { got = await ask(stops, exclude); } catch (e) {
    if (isAbort(e) || !exclude.length) throw e;
    got = await ask(stops, []);
    lost = lost || 'avoid';
  }
  if (avoids.some((a) => contains(got, a.coords))) lost = 'avoid';
  return { route: got, lost, kept: false };
}
