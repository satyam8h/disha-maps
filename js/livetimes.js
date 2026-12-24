// Driving times that count the traffic right now, and a way around a jam.
//
// The routes stay Disha's own (Valhalla), with their steps, languages and road choices. TomTom is
// asked, through the relay in tools/traffic, how long each of those roads takes at this moment, and
// whether another road is clearly faster. That road is then asked for from Disha's own router, pinned
// to the same streets, and only used if the answer really is that road.
//
// The same answer carries the speed limits along the road, so they cost no question of their own.
//
// When the traffic service can't answer, or doesn't recognise a road, the usual time stays. A usual
// time is never shown as a live one.

import { CONFIG } from './config.js';
import { Cache, abortError, isAbort } from './net.js';
import { cumulative, encodePolyline, decodePolyline, pointAlong, snapToRoute } from './geo.js';
import { simplify, follows, pickPins, pinnedWaypoints, strayPins, maxPins } from './routelock.js';
import { differences } from './roadchoice.js';

const PAUSE_MS = 15 * 60 * 1000;   // how long the service is left alone after it refused
const MOST_POINTS = 2500;          // of a road, in one question
const MOST_ROUTES = 3;             // live times for one plan: the day's free questions are shared by everyone

const lengthOf = (coords) => { const c = cumulative(coords); return c[c.length - 1] || 0; };

/** The road as TomTom needs it: few points where it is straight, but never far apart. */
export function supportLine(coords) {
  const cum = cumulative(coords);
  const gap = Math.max(200, (cum[cum.length - 1] || 0) / MOST_POINTS);
  const thin = simplify(coords, Math.min(20, 4 * gap / 200));
  const out = [thin[0]];
  for (let i = 1; i < thin.length; i++) {
    const a = thin[i - 1], b = thin[i];
    const n = Math.floor(lengthOf([a, b]) / gap);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / (n + 1), a[1] + ((b[1] - a[1]) * k) / (n + 1)]);
    out.push(b);
  }
  return out;
}

/** One route from TomTom's answer: { seconds, delay, length, coords, progress: [[metres, seconds], ...], limits: [{ a, b, kmh }] }, or null. */
export function readTimes(r) {
  const seconds = r?.summary?.travelTimeInSeconds, length = r?.summary?.lengthInMeters;
  if (!(seconds > 0) || !(length > 0)) return null;
  const coords = [];
  for (const leg of r.legs || []) {
    const pts = leg.encodedPolyline ? decodePolyline(leg.encodedPolyline, leg.encodedPolylinePrecision || 5) : (leg.points || []).map((p) => [p.longitude, p.latitude]);
    coords.push(...(coords.length ? pts.slice(1) : pts));
  }
  if (coords.length < 2) return null;
  const progress = [[0, 0]];
  for (const p of r.progress || []) {
    const [d, s] = progress[progress.length - 1];
    if (p.distanceInMeters > d && p.travelTimeInSeconds >= s) progress.push([p.distanceInMeters, p.travelTimeInSeconds]);
  }
  const last = progress[progress.length - 1];
  if (last[0] < length) progress.push([length, Math.max(seconds, last[1])]);
  // (a and b: the places in `coords` where a limit starts and ends)
  const limits = (r.sections || []).filter((s) => s.sectionType === 'SPEED_LIMIT' && s.maxSpeedLimitInKmh >= 5 && s.maxSpeedLimitInKmh <= 200 && s.endPointIndex > s.startPointIndex && s.startPointIndex >= 0 && s.endPointIndex < coords.length)
    .map((s) => ({ a: s.startPointIndex, b: s.endPointIndex, kmh: Math.round(s.maxSpeedLimitInKmh) })).sort((x, y) => x.a - y.a);
  return { seconds, delay: Math.max(0, r.summary.trafficDelayInSeconds || 0), length, coords, progress, limits };
}

/** Do two maps' drawings show the same road? They differ by some metres, and at the very ends. */
export function alike(a, b) {
  const la = lengthOf(a), lb = lengthOf(b);
  if (Math.abs(la - lb) > Math.max(150, 0.05 * Math.max(la, lb))) return false;
  const ok = (f) => f.share <= 0.08 && f.worstRun <= 200;
  return ok(follows(a, b, { tol: 35 })) && ok(follows(b, a, { tol: 35 }));
}

/** Asks the relay. One for the whole app, so that a refusal is remembered. */
export class LiveTimes {
  constructor({ url = CONFIG.traffic.times, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now() } = {}) {
    Object.assign(this, { url, fetch, now });
    this.until = 0;
    this.cache = new Cache(12, 2 * 60 * 1000);
  }

  get paused() { return this.now() < this.until; }

  /**
   * How long does the road `coords` take now? better: also look for a faster way that leaves it
   * `after` metres on or later. Returns { road, better } (better may be null), or null for no answer.
   */
  async ask({ coords, better = false, after = 0, options = {}, limits = false, signal }) {
    if (this.paused || !coords || coords.length < 2) return null;
    const a = coords[0], b = coords[coords.length - 1];
    const avoid = [options.avoidTolls && 'tollRoads', options.avoidHighways && 'motorways', options.avoidFerries && 'ferries'].filter(Boolean);
    const body = JSON.stringify({ from: [a[1], a[0]], to: [b[1], b[0]], line: encodePolyline(supportLine(coords), 5), better, after: Math.round(after), avoid, limits });
    const known = this.cache.get(body);
    if (known) return known;
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    if (signal?.aborted) throw abortError(signal);
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 12000);
    try {
      // (plain text: a JSON type would make the browser ask for permission first, twice the requests)
      const res = await this.fetch(this.url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, signal: ctl.signal });
      if ([401, 403, 404, 429].includes(res.status)) this.until = this.now() + PAUSE_MS;
      if (!res.ok) return null;
      const routes = (await res.json())?.routes || [];
      const road = readTimes(routes[0]);
      if (!road || !alike(coords, road.coords)) return null; // another road's time would be worse than none
      const other = better ? readTimes(routes[1]) : null;
      return this.cache.set(body, { road, better: other && other.seconds < road.seconds ? other : null });
    } catch (e) {
      if (signal?.aborted) throw abortError(signal);
      if (!isAbort(e)) console.info('Live times:', e.message);
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
}

/**
 * Give a route its live time. The time is laid along the road where it is really spent, so what is left
 * during a drive drops by the jam once the jam is behind you. `from`: metres already driven.
 */
export function applyLive(route, live, { from = 0, at = Date.now() } = {}) {
  const total = route.cum[route.cum.length - 1];
  const scale = live.length / Math.max(1, total - from);
  const p = live.progress;
  let k = 1;
  const timeAt = (along) => { // asked in rising order
    const d = Math.min(live.length, Math.max(0, along - from) * scale);
    while (k < p.length - 1 && p[k][0] < d) k++;
    const [d0, t0] = p[k - 1], [d1, t1] = p[k];
    return t0 + (t1 - t0) * (d1 > d0 ? Math.min(1, (d - d0) / (d1 - d0)) : 1);
  };
  let t = 0;
  for (const st of route.steps) {
    if (st.typical === undefined) st.typical = st.duration || 0;
    const start = Math.max(st.startAlong, from), len = st.endAlong - start;
    if (len > 0) {
      const t0 = timeAt(start), t1 = timeAt(st.endAlong);
      st.duration = (t1 - t0) * ((st.endAlong - st.startAlong) / len); // (what is left of a step, scaled to all of it)
    }
    st.startTime = t;
    t += st.duration || 0;
  }
  route.duration = from > 0 ? t : live.seconds;
  route.live = { delay: live.delay, at };
  return applyLimits(route, live, from);
}

/**
 * Put the speed limits of TomTom's drawing of a road on ours: route.limits = [{ from, to, kmh }] in metres.
 * The two drawings differ in length by a little, so each end is looked up on our line, near where it
 * should be. What is known about the road before `from` stays.
 */
export function applyLimits(route, live, from = 0) {
  if (!live.limits?.length) return route;
  const { coords, cum } = route, total = cum[cum.length - 1];
  const theirs = cumulative(live.coords), end = theirs[theirs.length - 1] || 1;
  const scale = (total - from) / end;
  let seg = pointAlong(coords, cum, from).idx, last = from;
  const place = (i) => { // asked in rising order
    const guess = from + theirs[i] * scale;
    let hi = seg + 1;
    while (hi < coords.length - 1 && cum[hi] < guess + 400) hi++;
    while (seg < hi - 1 && cum[seg + 1] < Math.min(guess - 400, last)) seg++;
    const s = snapToRoute(coords, cum, live.coords[i][1], live.coords[i][0], seg, hi);
    const at = s && s.dist < 40 && Math.abs(s.along - guess) < 400 ? s.along : guess;
    last = Math.min(total, Math.max(last, at));
    return last;
  };
  const out = [];
  for (const l of live.limits) {
    const a = l.a === 0 ? from : place(l.a), b = l.b === live.coords.length - 1 ? total : place(l.b);
    const prev = out[out.length - 1];
    if (prev && prev.kmh === l.kmh && a - prev.to < 30) prev.to = b;
    else if (b - a > 5) out.push({ from: a, to: b, kmh: l.kmh });
  }
  const before = (route.limits || []).filter((l) => l.from < from).map((l) => ({ ...l, to: Math.min(l.to, from) }));
  route.limits = [...before, ...out];
  return route;
}

/** The road TomTom suggests, as a route from Disha's own router. Null if the router won't drive it. */
export async function asRoute({ road, start, end, mode, options, lang, signal, routeFn }) {
  const path = simplify(road.coords, 6);
  const cum = cumulative(path);
  const along = [0, cum[cum.length - 1]];
  const limit = maxPins(2);
  let segs = pickPins(path, cum, along, limit);
  for (let attempt = 0; attempt < 2; attempt++) {
    const waypoints = pinnedWaypoints([start, end], path, segs);
    if (Number.isFinite(start.heading)) waypoints[0].heading = start.heading;
    const { routes } = await routeFn({ waypoints, mode, options, lang, alternatives: false, signal });
    const got = routes[0];
    if (!got) return null;
    if (alike(road.coords, got.coords)) return got;
    const extra = strayPins(path, cum, along, got.coords, 15, segs);
    if (!extra.length) return null;
    segs = [...extra, ...segs].slice(0, limit).sort((x, y) => x - y);
  }
  return null;
}

/** Is a saving worth a change of road? One minute, or a twentieth of a long trip. */
export const worthIt = (saved, seconds, least = 60) => saved >= Math.max(least, seconds * 0.05);

/**
 * Live times for a new plan. The routes get their live time (those TomTom recognises), and a faster way
 * around a jam is added when there is one. Nothing is changed when `signal` is aborted.
 * Returns { state: 'live' | 'off', added: Route | null }.
 */
export async function planLive({ routes, stops, mode, options, lang, signal, routeFn, times, better = true, limits = false }) {
  const asked = routes.slice(0, MOST_ROUTES);
  const answers = await Promise.all(asked.map((r, i) => times.ask({ coords: r.coords, better: better && i === 0 && stops.length === 2, options, limits, signal })));
  if (signal?.aborted) throw abortError(signal);
  if (!answers.some(Boolean)) return { state: 'off', added: null };
  const at = Date.now();
  const way = answers[0]?.better;
  const best = Math.min(...answers.filter(Boolean).map((x) => x.road.seconds));
  let added = null;
  if (way && worthIt(best - way.seconds, best)) {
    try {
      added = await asRoute({ road: way, start: stops[0], end: stops[1], mode, options, lang, signal, routeFn });
    } catch (e) { if (isAbort(e)) throw e; }
    if (signal?.aborted) throw abortError(signal);
  }
  asked.forEach((r, i) => { if (answers[i]) applyLive(r, answers[i].road, { at }); });
  if (added) {
    const same = routes.find((r) => !differences(r, added).length);
    applyLive(same || added, way, { at });
    if (same) added = null;
  }
  return { state: 'live', added };
}

/** Which of these routes may be compared by time: the ones counted the same way as the best known. */
export function comparable(routes) {
  const live = routes.filter((r) => r.live);
  return live.length ? live : routes;
}
