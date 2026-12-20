// Keeping a chosen road in a link (js/routelock.js), checked against a small fake road network.
// The acceptance test from the Dec 2026 product research: two different chosen approaches to the
// same destination must either reopen correctly or report a mismatch, and never a false confirmation.

import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, encodePolyline, cumulative, bearing, haversine, angleDiff } from '../js/geo.js';
import { parseValhalla } from '../js/routing.js';
import { routeLink, parseLinkParams, linkStops } from '../js/places.js';
import {
  encodePath, decodePath, simplify, pathFor, fingerprint, formatRoad, parseRoad, pickPins, stopsAlong,
  pinnedWaypoints, follows, sameRoad, judge, lockRoad, followRoad,
} from '../js/routelock.js';

const BASE = 'https://satyam8h.github.io/disha-maps/';
const O = { lat: 12.9716, lon: 77.5946 };
/** A point x metres east and y metres north of O. */
const at = (x, y) => { const p = destination(O.lat, O.lon, 90, x); const q = destination(p.lat, p.lon, 0, y); return [q.lon, q.lat]; };

/** A road through `corners` with a point every 25 m, as a router draws it. */
function road(corners) {
  const out = [corners[0]];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1], b = corners[i];
    const d = haversine(a[1], a[0], b[1], b[0]);
    const n = Math.max(1, Math.round(d / 25));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** A Valhalla answer for a road through `corners`: one maneuver per straight piece. */
function trip(corners, { stretch = 1 } = {}) {
  const shape = road(corners);
  const cum = cumulative(shape);
  const idxOf = (c) => shape.findIndex((p) => p[0] === c[0] && p[1] === c[1]);
  const maneuvers = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const a = corners[i], b = corners[i + 1];
    const len = (haversine(a[1], a[0], b[1], b[0]) * stretch) / 1000;
    let type = 1;
    if (i > 0) {
      const p = corners[i - 1];
      const turn = angleDiff(bearing(p[1], p[0], a[1], a[0]), bearing(a[1], a[0], b[1], b[0]));
      type = turn > 0 ? 10 : 15;
    }
    maneuvers.push({ type, instruction: `Piece ${i}`, length: +len.toFixed(3), time: len * 100, begin_shape_index: idxOf(a), end_shape_index: idxOf(b) });
  }
  maneuvers.push({ type: 4, instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: shape.length - 1, end_shape_index: shape.length - 1 });
  const length = (cum[cum.length - 1] * stretch) / 1000;
  return { summary: { time: length * 100, length: +length.toFixed(3) }, legs: [{ shape: encodePolyline(shape, 6), maneuvers }] };
}

// Two ways from A to B, 2 km apart: straight through the market, or round by the ring road.
const A = at(0, 0), B = at(2000, 0);
const MARKET = [A, B];
const RING = [A, at(0, 600), at(2000, 600), B];
const ROADS = { market: MARKET, ring: RING };

/**
 * A fake router. With no through points it answers the market lane (fastest), plus the ring road as
 * an alternative when asked. With through points it answers the first road that passes every point
 * in its heading, or the market lane when none does (a router that cannot keep the road).
 */
function fakeRouter({ roads = ROADS, honour = true, stretch = {}, log = [] } = {}) {
  return async ({ waypoints, mode, alternatives }) => {
    log.push(waypoints);
    const pins = waypoints.filter((w) => w.through);
    let name = 'market';
    if (pins.length && honour) {
      const fits = Object.keys(roads).find((k) => {
        const line = road(roads[k]);
        return pins.every((p) => line.some((q, i) => i < line.length - 1
          && haversine(p.lat, p.lon, q[1], q[0]) < 30
          && Math.abs(angleDiff(p.heading, bearing(q[1], q[0], line[i + 1][1], line[i + 1][0]))) <= 35));
      });
      if (fits) name = fits;
    }
    const json = { trip: trip(roads[name], { stretch: stretch[name] || 1 }) };
    if (!pins.length && alternatives && roads.ring) json.alternates = [{ trip: trip(roads.ring, { stretch: stretch.ring || 1 }) }];
    const routes = parseValhalla(json, { mode });
    return { routes, provider: 'valhalla', dropped: [] };
  };
}

const stopsAB = linkStops([{ lat: A[1], lon: A[0] }, { lat: B[1], lon: B[0] }]);

// ---------------------------------------------------------------------------------------------

test('a path survives the trip through a link in URL-safe characters', () => {
  const line = road(RING);
  const path = encodePath(line);
  assert.match(path, /^[A-Za-z0-9_-]+$/);
  const back = decodePath(path);
  assert.equal(back.length, line.length);
  for (let i = 0; i < line.length; i++) assert.ok(haversine(line[i][1], line[i][0], back[i][1], back[i][0]) < 1.5);
  assert.equal(decodePath('not a path!'), null);
  assert.equal(decodePath(''), null);
  assert.equal(decodePath(null), null);
});

test('simplifying keeps the road within eps, and a long winding road still fits a link', () => {
  // 40 km of zigzag every 300 m
  const corners = [];
  for (let k = 0; k <= 130; k++) corners.push(at(k * 300, k % 2 ? 120 : 0));
  const line = road(corners);
  const simple = simplify(line, 6);
  const sc = cumulative(simple);
  for (const p of line) {
    let best = Infinity;
    for (let i = 0; i < simple.length - 1; i++) {
      // distance to the segment, sampled finely enough for a test
      for (let t = 0; t <= 1; t += 0.02) {
        const q = [simple[i][0] + (simple[i + 1][0] - simple[i][0]) * t, simple[i][1] + (simple[i + 1][1] - simple[i][1]) * t];
        best = Math.min(best, haversine(p[1], p[0], q[1], q[0]));
      }
    }
    assert.ok(best < 6 + 3, `point ${best.toFixed(1)} m away`);
  }
  assert.ok(sc[sc.length - 1] > 0);
  const fit = pathFor(line);
  assert.ok(fit && fit.path.length <= 1400, `path of ${fit && fit.path.length}`);
});

test('the fingerprint changes with the turns and their lengths, and only with them', () => {
  const [a] = parseValhalla({ trip: trip(RING) });
  const [b] = parseValhalla({ trip: trip(RING) });
  assert.equal(fingerprint(a), fingerprint(b));
  const [c] = parseValhalla({ trip: trip(RING, { stretch: 1.02 }) });
  assert.notEqual(fingerprint(a), fingerprint(c));
  const [d] = parseValhalla({ trip: trip(MARKET) });
  assert.notEqual(fingerprint(a), fingerprint(d));
  // The words of the instructions (the language) do not matter.
  const t2 = trip(RING);
  for (const m of t2.legs[0].maneuvers) m.instruction = `शब्द ${m.instruction}`;
  const [e] = parseValhalla({ trip: t2 });
  assert.equal(fingerprint(a), fingerprint(e));
});

test('road values are read back exactly, and damaged ones are refused', () => {
  const fit = pathFor(road(RING));
  const value = formatRoad({ eps: fit.eps, dist: 3200.4, sig: 'abc12', segs: [1, 2], path: fit.path });
  const r = parseRoad(value, stopsAB);
  assert.equal(r.eps, fit.eps);
  assert.equal(r.dist, 3200);
  assert.equal(r.sig, 'abc12');
  assert.deepEqual(r.segs, [1, 2]);
  assert.equal(r.path, fit.path);
  assert.equal(parseRoad(value.replace(/^1\./, '2.'), stopsAB), null, 'unknown version');
  assert.equal(parseRoad(value.replace('abc12', 'ABC!'), stopsAB), null, 'bad fingerprint');
  assert.equal(parseRoad(value.replace('.1-2.', '.1-999.'), stopsAB), null, 'pin outside the path');
  assert.equal(parseRoad('1.5.100.a..', stopsAB), null, 'no path');
  // A road that does not start and end at the link's stops is someone else's road.
  const far = linkStops([{ lat: 13.2, lon: 77.7 }, { lat: B[1], lon: B[0] }]);
  assert.equal(parseRoad(value, far), null);
});

test('pins are spread along the road, clear of every stop, with the road heading', () => {
  const ref = decodePath(pathFor(road(RING)).path);
  const cum = cumulative(ref);
  const along = stopsAlong(ref, cum, stopsAB);
  const segs = pickPins(ref, cum, along, 12);
  assert.ok(segs.length >= 3, `only ${segs.length} pins`);
  const wps = pinnedWaypoints(stopsAB, ref, segs);
  assert.deepEqual([wps[0].through, wps[wps.length - 1].through], [undefined, undefined]);
  const pins = wps.filter((w) => w.through);
  assert.equal(pins.length, segs.length);
  for (const p of pins) {
    assert.ok(haversine(p.lat, p.lon, A[1], A[0]) > 70 && haversine(p.lat, p.lon, B[1], B[0]) > 70);
    assert.ok(Number.isFinite(p.heading));
  }
  // in order along the road
  const order = pins.map((p) => { let best = 0, bd = Infinity; ref.forEach((q, i) => { const d = haversine(p.lat, p.lon, q[1], q[0]); if (d < bd) { bd = d; best = i; } }); return best; });
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
});

test('a stop in the middle keeps its pins on the right side of it', () => {
  const mid = linkStops([{ lat: A[1], lon: A[0] }, { lat: at(1000, 600)[1], lon: at(1000, 600)[0] }, { lat: B[1], lon: B[0] }]);
  const ref = decodePath(pathFor(road(RING)).path);
  const cum = cumulative(ref);
  const along = stopsAlong(ref, cum, mid);
  assert.ok(along[1] > 1500 && along[1] < 1700, `stop at ${along[1]}`);
  const wps = pinnedWaypoints(mid, ref, pickPins(ref, cum, along, 12));
  const stopAt = wps.findIndex((w, i) => i > 0 && !w.through);
  const before = wps.slice(1, stopAt), after = wps.slice(stopAt + 1, -1);
  assert.ok(before.every((w) => w.through) && after.every((w) => w.through));
  assert.ok(before.every((w) => w.lon <= mid[1].lon + 1e-9 || w.lat < mid[1].lat - 1e-4), 'a pin after the stop was put before it');
});

test('comparing roads: the same road matches; a parallel road, the wrong way and a detour do not', () => {
  const ring = road(RING);
  assert.equal(sameRoad(ring, ring).same, true);
  // a link's simplified copy against the router's dense line, both ways round
  const sparse = decodePath(pathFor(ring).path);
  assert.ok(sparse.length < ring.length / 10);
  assert.equal(sameRoad(sparse, ring, 4).same, true);
  assert.equal(sameRoad(ring, sparse, 4).same, true);
  // the same road drawn with GPS-like wobble of a few metres
  const wobble = ring.map(([x, y], i) => [x + (i % 2 ? 3e-5 : -3e-5), y]);
  assert.equal(sameRoad(ring, wobble).same, true);
  // a service road 30 m to the north along the top
  const service = road([A, at(0, 630), at(2000, 630), B]);
  assert.equal(sameRoad(ring, service).same, false);
  // driven the other way
  assert.equal(follows(ring, [...ring].reverse(), { tol: 20 }).share > 0.5, true);
  // an extra 300 m loop in the middle
  const loop = road([A, at(0, 600), at(900, 600), at(900, 900), at(1100, 900), at(1100, 600), at(2000, 600), B]);
  assert.equal(sameRoad(ring, loop).same, false);
});

// ---- the acceptance test ----

async function shareAndOpen(which, { senderRouter = fakeRouter(), openerRouter = fakeRouter() } = {}) {
  const { routes } = await senderRouter({ waypoints: stopsAB, mode: 'drive', alternatives: true });
  const chosen = routes[which === 'ring' ? 1 : 0];
  const lock = await lockRoad({ route: chosen, stops: stopsAB, mode: 'drive', options: {}, lang: 'en-US', routeFn: senderRouter });
  const url = routeLink([{ lat: A[1], lon: A[0], name: 'Home' }, { lat: B[1], lon: B[0], name: 'Venue' }], 'drive', BASE, { road: lock.ok ? lock.value : '' });
  const plan = parseLinkParams(new URL(url).search);
  if (!plan.route.road) return { lock, url, plan, opened: null, chosen };
  const opened = await followRoad({ road: plan.route.road, stops: linkStops(plan.route.waypoints), mode: plan.route.mode, options: {}, lang: 'hi-IN', routeFn: openerRouter });
  return { lock, url, plan, opened, chosen };
}

test('acceptance: two different chosen approaches to the same destination each reopen on their own road', async () => {
  const ring = await shareAndOpen('ring');
  const market = await shareAndOpen('market');
  assert.equal(ring.lock.ok, true, `ring road not locked: ${ring.lock.reason}`);
  assert.equal(market.lock.ok, true, `market lane not locked: ${market.lock.reason}`);
  // Before the fix these two links were identical.
  assert.notEqual(ring.url, market.url);
  assert.equal(ring.opened.verdict, 'same');
  assert.equal(market.opened.verdict, 'same');
  assert.equal(sameRoad(road(RING), ring.opened.route.coords).same, true, 'ring link opened on another road');
  assert.equal(sameRoad(road(MARKET), market.opened.route.coords).same, true, 'market link opened on another road');
  assert.ok(ring.url.length < 2000, `link is ${ring.url.length} characters`);
});

test('acceptance: a router that will not keep the road is reported as a mismatch, never as the shared road', async () => {
  const { opened } = await shareAndOpen('ring', { openerRouter: fakeRouter({ honour: false }) });
  assert.equal(opened.verdict, 'different');
});

test('acceptance: a road that looks the same on the map but differs in its turns is not confirmed', async () => {
  // The opener's map data has the ring road 2% longer: same line on a map, different road data.
  const { opened } = await shareAndOpen('ring', { openerRouter: fakeRouter({ stretch: { ring: 1.02 } }) });
  assert.equal(opened.verdict, 'unsure');
});

test('acceptance: a service road beside the shared road is not passed off as it', async () => {
  const roads = { market: MARKET, ring: [A, at(0, 615), at(2000, 615), B] }; // 15 m off: too close to tell on a map
  const { opened } = await shareAndOpen('ring', { openerRouter: fakeRouter({ roads }) });
  assert.notEqual(opened.verdict, 'same');
});

test('when the router will not keep the chosen road, nothing is locked and the link is a plain one', async () => {
  const stubborn = fakeRouter({ honour: false });
  const { lock, plan } = await shareAndOpen('ring', { senderRouter: async (args) => {
    if (!args.waypoints.some((w) => w.through)) return fakeRouter()(args);
    return stubborn(args);
  } });
  assert.equal(lock.ok, false);
  assert.equal(lock.reason, 'differs');
  assert.equal(plan.route.road, undefined);
});

test('a lock that cannot reach the router says so', async () => {
  const down = async (args) => {
    if (!args.waypoints.some((w) => w.through)) return fakeRouter()(args);
    const e = new Error('down'); e.kind = 'unavailable'; throw e;
  };
  const { lock } = await shareAndOpen('ring', { senderRouter: down });
  assert.deepEqual(lock, { ok: false, reason: 'unavailable' });
});

test('judge needs the road, its length and its turns to call it the same', async () => {
  const [ring] = parseValhalla({ trip: trip(RING) });
  const fit = pathFor(ring.coords);
  const value = formatRoad({ eps: fit.eps, dist: ring.distance, sig: fingerprint(ring), segs: [], path: fit.path });
  const roadInfo = parseRoad(value, stopsAB);
  assert.equal(judge(ring, roadInfo), 'same');
  const [market] = parseValhalla({ trip: trip(MARKET) });
  assert.equal(judge(market, roadInfo), 'different');
  assert.equal(judge(null, roadInfo), 'different');
  const [longer] = parseValhalla({ trip: trip(RING, { stretch: 1.03 }) });
  assert.equal(judge(longer, roadInfo), 'unsure');
});
