// Keeping a chosen road in a route link.
//
// A route link used to carry only the stops, so whoever opened it got the road the router picked
// that day, not the one that was chosen. A link can now also carry the road itself ("rr"):
//
//   rr = 1.<eps>.<length>.<fingerprint>.<pinned segments>.<path>
//
//   path         the chosen road, simplified to within <eps> metres, as a URL-safe polyline
//   pinned       segments of that path whose midpoints the route must pass, each with its heading so
//                the right carriageway is used (Valhalla "through" points: no stop, no U-turn)
//   length       the road's length in metres
//   fingerprint  a hash of the road's turns and their lengths, which the router gives the same way
//                for the same road, in any language
//
// Before sharing, the sender's phone asks the router for a route through the pinned points and checks
// that the answer is the chosen road; the fingerprint is taken from that answer. Opening the link asks
// the same question again and checks the answer against the path, in order, both ways and with
// headings. Only a matching fingerprint and length make it "the same road". A route that looks like it
// on the map but differs in its turns is "not confirmed"; anything else is "different", and the
// ordinary route is offered separately.
//
// Pure functions apart from lockRoad and followRoad, which take the routing function as an argument.

import { decodePolyline, encodePolyline, cumulative, pointAlong, snapToRoute, haversine, bearing, angleDiff, clamp } from './geo.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const MAX_PATH = 1400;        // characters of path in a link
const MAX_PINS = 10;          // through points, at most
const MAX_LOCATIONS = 20;     // stops + through points in one routing request
const MIN_PIN_SEGMENT = 40;   // metres: shorter pieces sit too close to junctions to pin safely
const STOP_CLEARANCE = 80;    // metres between a pin and a stop
const PIN_SPACING = 700;      // metres of road per pin, before the cap

// ---------------------------------------------------------------------------------------------
// encoding

/** A [lon, lat] line as a polyline (precision 5, about a metre) in URL-safe characters. */
export function encodePath(coords) {
  const s = encodePolyline(coords, 5);
  let out = '';
  for (let i = 0; i < s.length; i++) out += B64[s.charCodeAt(i) - 63];
  return out;
}

/** The reverse of encodePath. Returns null for anything that is not a sensible line. */
export function decodePath(str) {
  if (typeof str !== 'string' || !str || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  let s = '';
  for (const ch of str) s += String.fromCharCode(B64.indexOf(ch) + 63);
  let coords;
  try { coords = decodePolyline(s, 5); } catch { return null; }
  if (coords.length < 2 || coords.some(([lon, lat]) => !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)) return null;
  return coords;
}

/** Douglas–Peucker: keep the fewest points that stay within `eps` metres of the line. */
export function simplify(coords, eps) {
  const n = coords.length;
  if (n <= 2) return coords.slice();
  const mid = coords[n >> 1][1];
  const kx = 111320 * Math.cos(mid * Math.PI / 180), ky = 110540;
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const ax = coords[i][0] * kx, ay = coords[i][1] * ky;
    const dx = coords[j][0] * kx - ax, dy = coords[j][1] * ky - ay, len2 = dx * dx + dy * dy;
    let best = -1, bestD = 0;
    for (let k = i + 1; k < j; k++) {
      const px = coords[k][0] * kx - ax, py = coords[k][1] * ky - ay;
      const t = len2 > 0 ? clamp((px * dx + py * dy) / len2, 0, 1) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > bestD) { bestD = d; best = k; }
    }
    if (best >= 0 && bestD > eps) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return coords.filter((_, k) => keep[k]);
}

/** The chosen road as a link-sized path: the finest simplification that fits. Null if none does. */
export function pathFor(coords) {
  for (const eps of [4, 6, 9, 14, 20, 30, 45, 70, 100]) {
    const path = encodePath(simplify(coords, eps));
    if (path.length <= MAX_PATH) return { eps, path };
  }
  return null;
}

/** A hash of the road's turns and their lengths, plus its total length. */
export function fingerprint(route) {
  let h = 0x811c9dc5;
  const add = (str) => { for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } };
  for (const s of route.steps || []) add(`${s.kind}|${s.icon}|${s.flip ? 1 : 0}|${s.roundaboutExit || 0}|${Math.round((s.distance || 0) / 10)};`);
  add(`#${Math.round((route.distance || 0) / 10)}`);
  return (h >>> 0).toString(36);
}

/** The "rr" link value. */
export function formatRoad({ eps, dist, sig, segs, path }) {
  return ['1', eps, Math.round(dist), sig, segs.join('-'), path].join('.');
}

/**
 * Read an "rr" link value. `stops` are the link's stops; the road must start and end near them.
 * Returns { eps, dist, sig, segs, path, ref } or null when the value is damaged or does not fit.
 */
export function parseRoad(value, stops = []) {
  const parts = String(value || '').split('.');
  if (parts.length !== 6 || parts[0] !== '1') return null;
  const eps = Number(parts[1]), dist = Number(parts[2]), sig = parts[3], path = parts[5];
  if (!(eps >= 1 && eps <= 200) || !(dist > 0 && dist < 5e6) || !/^[0-9a-z]{1,8}$/.test(sig) || path.length > 4 * MAX_PATH) return null;
  const segs = parts[4] ? parts[4].split('-').map(Number) : [];
  const ref = decodePath(path);
  if (!ref || segs.length > MAX_PINS || segs.some((i) => !Number.isInteger(i) || i < 0 || i >= ref.length - 1)) return null;
  if (stops.length >= 2) {
    const a = stops[0], b = stops[stops.length - 1], s = ref[0], e = ref[ref.length - 1];
    if (!Number.isFinite(a.lat) || !Number.isFinite(b.lat)) return null;
    // The router starts and ends on the road nearest each stop, so allow for a walk to the road.
    if (haversine(a.lat, a.lon, s[1], s[0]) > 500 || haversine(b.lat, b.lon, e[1], e[0]) > 500) return null;
  }
  return { eps, dist, sig, segs, path, ref };
}

// ---------------------------------------------------------------------------------------------
// pinning

/** Where each stop falls along the path: the first at 0, the last at the end, the rest in order. */
export function stopsAlong(ref, cum, stops) {
  const out = [0];
  let from = 0;
  for (const w of stops.slice(1, -1)) {
    const s = snapToRoute(ref, cum, w.lat, w.lon, from);
    out.push(s.along);
    from = s.idx;
  }
  out.push(cum[cum.length - 1]);
  return out;
}

/** Pieces of the path that could be pinned: long enough, and clear of every stop. */
function candidates(cum, along) {
  const out = [];
  for (let i = 0; i < cum.length - 1; i++) {
    const len = cum[i + 1] - cum[i];
    if (len < MIN_PIN_SEGMENT) continue;
    const mid = (cum[i] + cum[i + 1]) / 2;
    if (along.some((s) => Math.abs(s - mid) < STOP_CLEARANCE)) continue;
    out.push({ i, len, mid });
  }
  return out;
}

export const maxPins = (stops) => Math.max(0, Math.min(MAX_PINS, MAX_LOCATIONS - stops));

/** Pins spread along the road: the longest straight piece in each equal share of it. */
export function pickPins(ref, cum, along, limit) {
  const total = cum[cum.length - 1];
  const cands = candidates(cum, along);
  const want = clamp(Math.round(total / PIN_SPACING), 1, Math.max(1, limit));
  const out = [];
  for (let k = 0; k < want && out.length < limit; k++) {
    const lo = (total * k) / want, hi = (total * (k + 1)) / want;
    let best = null;
    for (const c of cands) if (c.mid >= lo && c.mid < hi && (!best || c.len > best.len)) best = c;
    if (best) out.push(best.i);
  }
  return out;
}

/** The midpoint of path segment i, and the heading along it. */
function pinAt(ref, i) {
  const a = ref[i], b = ref[i + 1];
  return { lat: (a[1] + b[1]) / 2, lon: (a[0] + b[0]) / 2, heading: bearing(a[1], a[0], b[1], b[0]) };
}

/** The stops with the pins placed between them, in order: the waypoints to ask the router for. */
export function pinnedWaypoints(stops, ref, segs) {
  const cum = cumulative(ref);
  const along = stopsAlong(ref, cum, stops);
  const pins = [...new Set(segs)].map((i) => ({ ...pinAt(ref, i), at: (cum[i] + cum[i + 1]) / 2 })).sort((a, b) => a.at - b.at);
  const out = [];
  stops.forEach((w, k) => {
    out.push({ lat: w.lat, lon: w.lon });
    if (k === stops.length - 1) return;
    for (const p of pins) if (p.at > along[k] && p.at < along[k + 1]) out.push({ lat: p.lat, lon: p.lon, through: true, heading: p.heading });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// comparing

/** Heading of a line around `at` metres, from 15 m before to 15 m after: steady through corners. */
function chordBearing(coords, cum, at) {
  const a = pointAlong(coords, cum, at - 15).coord, b = pointAlong(coords, cum, at + 15).coord;
  return bearing(a[1], a[0], b[1], b[0]);
}

/**
 * How closely line `b` follows line `a`, in order and in the same direction. Every `step` metres of `a`
 * is looked for on `b`, only ever moving forward along `b`. A sample is off when it is more than
 * `tol` metres from `b` or heads more than 60° away from it (the other carriageway, a road crossing).
 * Returns { share, worstRun }: the fraction of samples off, and the longest stretch off, in metres.
 * `from` is the segment of `b` to start looking at (for a short `a` somewhere along a long `b`).
 */
export function follows(a, b, { tol, step = 20, from = 0 } = {}) {
  const ca = cumulative(a), cb = cumulative(b);
  const total = ca[ca.length - 1];
  const lastB = cb[cb.length - 1];
  let cursor = clamp(from, 0, Math.max(0, b.length - 2));
  let off = 0, n = 0, run = 0, worstRun = 0;
  for (let d = 0; d <= total + 1e-6; d += step) {
    const p = pointAlong(a, ca, d);
    // segments from the cursor's own through those starting within reach of its end
    const reach = cb[Math.min(cursor + 1, b.length - 1)] + 4 * step + 4 * tol + 150;
    let to = Math.min(cursor + 2, b.length - 1);
    while (to < b.length - 1 && cb[to] < reach) to++;
    const s = snapToRoute(b, cb, p.coord[1], p.coord[0], cursor, to);
    let bad = !s || s.dist > tol;
    if (!bad) {
      const ha = chordBearing(a, ca, d), hb = chordBearing(b, cb, s.along);
      const short = total < 40 || lastB < 40;
      if (!short && Math.abs(angleDiff(ha, hb)) > 60) bad = true;
      else cursor = s.idx;
    }
    n++;
    if (bad) { off++; run += step; worstRun = Math.max(worstRun, run); } else run = 0;
  }
  return { share: n ? off / n : 1, worstRun };
}

/** Is `coords` the road `ref` (simplified to `eps`), checked both ways? */
export function sameRoad(ref, coords, eps = 0) {
  const tol = 20 + eps;
  const there = follows(ref, coords, { tol });
  const back = follows(coords, ref, { tol });
  const ok = (x) => x.share <= 0.03 && x.worstRun <= 40;
  return { same: ok(there) && ok(back), there, back };
}

const lengthMatches = (a, b) => Math.abs(a - b) <= Math.max(30, b * 0.005);

/** 'same' | 'unsure' | 'different': is `route` the road in a parsed link? */
export function judge(route, road) {
  if (!route || !sameRoad(road.ref, route.coords, road.eps).same) return 'different';
  return lengthMatches(route.distance, road.dist) && fingerprint(route) === road.sig ? 'same' : 'unsure';
}

/** Pieces of `ref` where `coords` leaves it: one pin for each stretch, the longest piece in it. */
export function strayPins(ref, cum, along, coords, eps, taken) {
  const tol = 20 + eps;
  const cc = cumulative(coords);
  const cands = candidates(cum, along).filter((c) => !taken.includes(c.i));
  const away = cands.filter((c) => {
    const p = pinAt(ref, c.i);
    const s = snapToRoute(coords, cc, p.lat, p.lon);
    return !s || s.dist > tol;
  });
  // group neighbouring stray pieces into stretches and keep the longest piece of each
  const out = [];
  let group = [];
  const flush = () => { if (group.length) out.push(group.reduce((x, y) => (y.len > x.len ? y : x)).i); group = []; };
  for (const c of away) {
    if (group.length && c.mid - group[group.length - 1].mid > 400) flush();
    group.push(c);
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// asking the router

/**
 * Before sharing: pin the chosen `route` so a link reopens on it. `stops` must be exactly the stops the
 * link will carry (already rounded). `routeFn` is routing.js fetchRoutes.
 * Returns { ok: true, value, route } with the "rr" value, or { ok: false, reason }:
 * 'long' (too long and winding for a link) | 'differs' (the router would not keep it) |
 * 'noroute' | 'unavailable'.
 */
export async function lockRoad({ route, stops, mode, options, lang, signal, routeFn }) {
  const fit = pathFor(route.coords);
  if (!fit) return { ok: false, reason: 'long' };
  const ref = decodePath(fit.path); // exactly what the person opening the link will have
  const cum = cumulative(ref);
  const along = stopsAlong(ref, cum, stops);
  const limit = maxPins(stops.length);
  let segs = pickPins(ref, cum, along, limit);
  for (let attempt = 0; attempt < 3; attempt++) {
    let got;
    try {
      const { routes } = await routeFn({ waypoints: pinnedWaypoints(stops, ref, segs), mode, options, lang, alternatives: false, signal });
      got = routes[0];
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.code === 20)) throw e;
      return { ok: false, reason: e && e.kind === 'noroute' ? 'noroute' : 'unavailable' };
    }
    if (got && sameRoad(route.coords, got.coords, 0).same && lengthMatches(got.distance, route.distance)) {
      const value = formatRoad({ eps: fit.eps, dist: got.distance, sig: fingerprint(got), segs, path: fit.path });
      return { ok: true, value, route: got };
    }
    // Pin the stretches where the answer left the chosen road, and ask again.
    const extra = got ? strayPins(ref, cum, along, got.coords, fit.eps, segs) : [];
    if (!extra.length) break;
    const keep = segs.filter((i) => !extra.includes(i));
    segs = [...extra, ...keep].slice(0, limit).sort((x, y) => x - y);
  }
  return { ok: false, reason: 'differs' };
}

/**
 * Opening a link with a road: ask for the pinned route and judge it.
 * Returns { route, verdict } where verdict is 'same' | 'unsure' | 'different', or throws what the
 * router threw (a RouteError) when it could not answer.
 */
export async function followRoad({ road, stops, mode, options, lang, signal, routeFn }) {
  const { routes } = await routeFn({ waypoints: pinnedWaypoints(stops, road.ref, road.segs), mode, options, lang, alternatives: false, signal });
  const route = routes[0];
  return { route, verdict: judge(route, road) };
}
