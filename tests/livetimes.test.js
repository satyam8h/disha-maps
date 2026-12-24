import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTimes, supportLine, readTimes, alike, applyLive, applyLimits, asRoute, planLive, comparable, worthIt } from '../js/livetimes.js';
import { compareRoutes } from '../js/roadchoice.js';
import { NavSession } from '../js/navigation.js';
import { cumulative, encodePolyline, decodePolyline, pointAlong } from '../js/geo.js';
import relay from '../tools/traffic/worker.js';

// A small grid near Bengaluru: 0.001 degree is about 110 m.
const line = (...pts) => pts.flatMap((p, i) => (i === pts.length - 1 ? [p] : Array.from({ length: 10 }, (_, k) => [p[0] + (pts[i + 1][0] - p[0]) * k / 10, p[1] + (pts[i + 1][1] - p[1]) * k / 10])));
const A = [77.60, 12.97], B = [77.62, 12.97], C = [77.62, 12.99], D = [77.60, 12.99];
const EAST = line(A, B, C), NORTH = line(A, D, C);
const beside = (coords, by = 0.00006) => coords.map(([x, y]) => [x + by, y + by]); // the same road on another map

function route(coords, speed = 10, id = 'r') {
  const cum = cumulative(coords), total = cum[cum.length - 1], mid = cum[10];
  const step = (kind, a, b, i) => ({ kind, icon: 'x', text: kind, spoken: {}, street: `s${i}`, distance: b - a, duration: (b - a) / speed, startIdx: i, startAlong: a, endAlong: b });
  return { id, mode: 'drive', provider: 'valhalla', coords, cum, distance: total, duration: total / speed, steps: [step('start', 0, mid, 0), step('turn', mid, total, 10), step('arrive', total, total, coords.length - 1)], legs: [{ endIdx: coords.length - 1 }] };
}
/** TomTom's answer about a road: `speeds` for its first and second half, in m/s. */
function tomtom(coords, speeds, delay = 0) {
  const cum = cumulative(coords);
  let s = 0;
  const progress = coords.map((_, i) => { if (i) s += (cum[i] - cum[i - 1]) / speeds[i <= 10 ? 0 : 1]; return { pointIndex: i, distanceInMeters: Math.round(cum[i]), travelTimeInSeconds: Math.round(s) }; });
  return { summary: { travelTimeInSeconds: Math.round(s), lengthInMeters: Math.round(cum.at(-1)), trafficDelayInSeconds: delay }, legs: [{ encodedPolyline: encodePolyline(beside(coords), 5), encodedPolylinePrecision: 5 }], progress };
}
const answer = (...routes) => new Response(JSON.stringify({ routes }));
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

test('the road sent has points at most about 200 m apart and stays on the road', () => {
  const s = supportLine([A, B, C]);
  const cum = cumulative(s);
  for (let i = 1; i < s.length; i++) assert.ok(cum[i] - cum[i - 1] <= 205);
  assert.deepEqual([s[0], s.at(-1)], [A, C]);
  const long = supportLine([[77, 13], [77, 28]]); // about 1,660 km
  assert.ok(long.length < 2600);
});

test('the same road on two maps is recognised, another road is not', () => {
  assert.equal(alike(EAST, beside(EAST)), true);
  assert.equal(alike(EAST, NORTH), false);
  assert.equal(alike(EAST, EAST.slice().reverse()), false, 'the other direction');
  assert.equal(alike(EAST, EAST.slice(0, 15)), false, 'only a part of it');
});

test('the question: the ends, the road, what to avoid; no key and no address of a person', async () => {
  let asked;
  const times = new LiveTimes({ url: 'https://relay/times', fetch: async (url, init) => { asked = { url, init }; return answer(tomtom(EAST, [10, 5], 200)); } });
  const res = await times.ask({ coords: EAST, better: true, options: { avoidTolls: true, avoidHighways: false, avoidFerries: true } });
  const q = JSON.parse(asked.init.body);
  assert.deepEqual(q.from, [A[1], A[0]]);
  assert.deepEqual(q.to, [C[1], C[0]]);
  assert.deepEqual(q.avoid, ['tollRoads', 'ferries']);
  assert.equal(alike(decodePolyline(q.line, 5), EAST), true);
  assert.equal(asked.init.headers['Content-Type'], 'text/plain', 'no extra permission request');
  near(res.road.seconds, 2200 / 10 + 2200 / 5, 15);
  assert.equal(res.road.delay, 200);
  assert.equal(res.better, null);
});

test('the same question twice within two minutes is asked once', async () => {
  let n = 0;
  const times = new LiveTimes({ fetch: async () => { n++; return answer(tomtom(EAST, [10, 5])); } });
  await times.ask({ coords: EAST }); await times.ask({ coords: EAST });
  assert.equal(n, 1);
});

test('no answer when TomTom means another road, sends nonsense, or refuses; a refusal is left alone for a while', async () => {
  const one = async (res) => new LiveTimes({ fetch: async () => res }).ask({ coords: EAST });
  assert.equal(await one(answer(tomtom(NORTH, [10, 10]))), null);
  assert.equal(await one(answer()), null);
  assert.equal(await one(new Response('<html>')), null);
  assert.equal(await one(new Response(null, { status: 400 })), null);
  assert.equal(readTimes({ summary: {} }), null);
  let n = 0, now = 0;
  const times = new LiveTimes({ now: () => now, fetch: async () => { n++; return new Response(null, { status: 429 }); } });
  await times.ask({ coords: EAST }); await times.ask({ coords: EAST });
  assert.equal(n, 1);
  now = 16 * 60 * 1000; await times.ask({ coords: EAST });
  assert.equal(n, 2);
});

test('a cancelled question throws, a lost connection does not', async () => {
  const ctl = new AbortController();
  const times = new LiveTimes({ fetch: (u, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('x'), { name: 'AbortError' })))) });
  const p = times.ask({ coords: EAST, signal: ctl.signal });
  ctl.abort();
  await assert.rejects(p, { name: 'AbortError' });
  assert.equal(await new LiveTimes({ fetch: async () => { throw new TypeError('Failed to fetch'); } }).ask({ coords: EAST }), null);
});

test('the live time lies on the road where it is spent', () => {
  const r = route(EAST); // 10 m/s all the way
  const usual = r.duration;
  applyLive(r, readTimes(tomtom(EAST, [10, 2], 800))); // the second half is jammed
  near(r.steps[0].duration, r.steps[0].distance / 10, 5);
  near(r.steps[1].duration, r.steps[1].distance / 2, 10);
  near(r.steps[0].duration + r.steps[1].duration, r.duration, 2);
  assert.ok(r.duration > usual * 2.5);
  near(r.steps[1].typical, r.steps[1].distance / 10, 1);
  assert.equal(r.live.delay, 800);
});

test('during a drive, the time left counts only the traffic still ahead', () => {
  const r = route(EAST);
  const nav = new NavSession(r);
  const total = r.cum.at(-1), from = total * 0.25;
  const p = pointAlong(r.coords, r.cum, from).coord;
  const before = nav.update({ lat: p[1], lon: p[0], accuracy: 5, ts: 0 }).remainingTime;
  near(before, (total - from) / 10, 5);
  const ahead = { seconds: 1000, delay: 700, length: total - from, coords: [], progress: [[0, 0], [total - from, 1000]] };
  applyLive(r, ahead, { from });
  near(nav.update({ lat: p[1], lon: p[0], accuracy: 5, ts: 1000 }).remainingTime, 1000, 5);
  const q = pointAlong(r.coords, r.cum, from + (total - from) / 2).coord;
  near(nav.update({ lat: q[1], lon: q[0], accuracy: 5, ts: 300000 }).remainingTime, 500, 10);
});

test('a live time is never compared with a usual one', () => {
  const a = route(EAST, 10, 'a'), b = route(NORTH, 9, 'b');
  const usual = compareRoutes(a, b);
  applyLive(a, readTimes(tomtom(EAST, [1, 1])));
  const mixed = compareRoutes(a, b);
  near(mixed.a.time, usual.a.time, 1);
  near(mixed.b.time, usual.b.time, 1);
  assert.deepEqual(comparable([a, b]), [a]);
  applyLive(b, readTimes(tomtom(NORTH, [10, 10])));
  assert.ok(compareRoutes(a, b).a.time > usual.a.time * 5);
  assert.deepEqual(comparable([a, b]), [a, b]);
});

const stops = [{ lat: A[1], lon: A[0] }, { lat: C[1], lon: C[0] }];

test('a jam on the usual road: the way round is asked for from our own router, pinned, and added', async () => {
  const usual = route(EAST);
  const asked = [];
  const times = new LiveTimes({ fetch: async () => answer(tomtom(EAST, [10, 1], 1900), tomtom(NORTH, [9, 9])) });
  const routeFn = async (q) => { asked.push(q); return { routes: [route(NORTH, 10, 'n')] }; };
  const { state, added } = await planLive({ routes: [usual], stops, mode: 'drive', options: { avoidTolls: true }, lang: 'hi-IN', routeFn, times });
  assert.equal(state, 'live');
  assert.equal(added.id, 'n');
  assert.ok(added.live && added.duration < usual.duration);
  assert.equal(asked[0].lang, 'hi-IN');
  assert.deepEqual(asked[0].options, { avoidTolls: true });
  assert.ok(asked[0].waypoints.filter((w) => w.through && Number.isFinite(w.heading)).length >= 2);
});

test('the way round is left out when our router drives another road, or already on the list, or not worth it', async () => {
  const run = (better, routes, got) => planLive({ routes, stops, mode: 'drive', options: {}, lang: 'en-US', times: new LiveTimes({ fetch: async (u, i) => { const q = JSON.parse(i.body); return q.better ? answer(tomtom(EAST, [10, 3]), better) : answer(tomtom(decodePolyline(q.line, 5).length ? NORTH : NORTH, [9, 9])); } }), routeFn: async () => { if (!got) throw new Error('no router'); return { routes: [got] }; } });
  assert.equal((await run(tomtom(NORTH, [9, 9]), [route(EAST)], route(EAST))).added, null, 'another road');
  assert.equal((await run(tomtom(NORTH, [9, 9]), [route(EAST)], null)).added, null, 'router down');
  assert.equal((await run(tomtom(NORTH, [9, 9]), [route(EAST), route(NORTH)], route(NORTH))).added, null, 'already there');
  assert.equal((await run(tomtom(NORTH, [4.7, 4.7]), [route(EAST)], route(NORTH))).added, null, 'a few seconds');
  assert.equal(worthIt(100, 3600), false);
  assert.equal(worthIt(200, 3600), true);
});

test('no traffic answer: nothing about the routes changes', async () => {
  const r = route(EAST), copy = JSON.stringify(r);
  const res = await planLive({ routes: [r], stops, mode: 'drive', options: {}, lang: 'en-US', times: new LiveTimes({ fetch: async () => new Response(null, { status: 500 }) }), routeFn: async () => assert.fail() });
  assert.deepEqual(res, { state: 'off', added: null });
  assert.equal(JSON.stringify(r), copy);
});

test('a trip with stops gets live times, but no other road (it would skip the stops)', async () => {
  let q;
  const times = new LiveTimes({ fetch: async (u, i) => { q = JSON.parse(i.body); return answer(tomtom(EAST, [10, 5])); } });
  const r = route(EAST);
  await planLive({ routes: [r], stops: [stops[0], { lat: B[1], lon: B[0] }, stops[1]], mode: 'drive', options: {}, lang: 'en-US', times, routeFn: async () => assert.fail() });
  assert.equal(q.better, false);
  assert.ok(r.live);
});

test('during a drive the new road starts in the direction of travel', async () => {
  let first;
  const got = await asRoute({ road: readTimes(tomtom(EAST, [9, 9])), start: { ...stops[0], heading: 90 }, end: stops[1], mode: 'drive', options: {}, lang: 'en-US', routeFn: async (q) => { first = q.waypoints[0]; return { routes: [route(EAST)] }; } });
  assert.ok(got);
  assert.equal(first.heading, 90);
});

test('the relay asks TomTom about the road, keeps the key to itself, and refuses other sites', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: new URL(url), init }); return answer(tomtom(EAST, [10, 10])); };
  const body = { from: [12.97, 77.6], to: [12.99, 77.62], line: encodePolyline(EAST, 5), better: true, after: 700, avoid: ['tollRoads', 'nonsense'], limits: true };
  const post = (b, origin = 'https://satyam8h.github.io') => relay.fetch(new Request('https://relay.example/times', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b), headers: origin ? { Origin: origin } : {} }), { TOMTOM_API_KEY: 'K' });
  const res = await post(body);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://satyam8h.github.io');
  const { url, init } = calls[0];
  assert.equal(url.pathname, '/routing/1/calculateRoute/12.970000,77.600000:12.990000,77.620000/json');
  assert.equal(url.searchParams.get('key'), 'K');
  assert.equal(url.searchParams.get('alternativeType'), 'betterRoute');
  assert.equal(url.searchParams.get('minDeviationDistance'), '700');
  assert.deepEqual(url.searchParams.getAll('avoid'), ['tollRoads']);
  assert.deepEqual(url.searchParams.getAll('sectionType'), ['speedLimit']);
  await post({ ...body, limits: false });
  assert.equal(calls[1].url.searchParams.has('sectionType'), false, 'only when asked for');
  assert.deepEqual(url.searchParams.getAll('extendedRouteRepresentation'), ['distance', 'travelTime']);
  assert.deepEqual(JSON.parse(init.body), { encodedPolyline: body.line, encodedPolylinePrecision: 5 });
  calls.length = 0;
  assert.equal((await post(body, 'https://other.example')).status, 403);
  assert.equal((await post(body, null)).status, 403);
  for (const bad of ['{', { ...body, from: [1] }, { ...body, line: 'a b' }, { ...body, to: ['x', 2] }, 'x'.repeat(80000)]) assert.equal((await post(bad)).status, 400);
  assert.equal(calls.length, 0);
  const check = await relay.fetch(new Request('https://relay.example/check'), { TOMTOM_API_KEY: 'K' });
  assert.match(await check.text(), /^Working\./);
  globalThis.fetch = async (url) => answer({ ...tomtom(EAST, [10, 10]), sections: /lanes/.test(url) ? [{ sectionType: 'LANES' }] : [{ sectionType: 'SPEED_LIMIT', maxSpeedLimitInKmh: 50, startPointIndex: 0, endPointIndex: 20 }] });
  const limits = await (await relay.fetch(new Request('https://relay.example/check-limits'), { TOMTOM_API_KEY: 'K' })).text();
  assert.match(limits, /^Delhi: speed limits working \(50 km\/h\)\. Places with lane arrows: 1\.\n\nPanvel/);
  globalThis.fetch = async () => new Response('{"detailedError":{"message":"nope"}}', { status: 403 });
  assert.match(await (await relay.fetch(new Request('https://relay.example/check'), { TOMTOM_API_KEY: 'K' })).text(), /^Not working yet\. TomTom answered 403/);
});

const withLimits = (r, ...list) => ({ ...r, sections: list.map(([startPointIndex, endPointIndex, maxSpeedLimitInKmh]) => ({ sectionType: 'SPEED_LIMIT', startPointIndex, endPointIndex, maxSpeedLimitInKmh })) });

test('speed limits are laid on our own line where they belong, also from halfway', () => {
  const r = route(EAST), total = r.cum.at(-1), corner = r.cum[10];
  applyLive(r, readTimes(withLimits(tomtom(EAST, [10, 10]), [0, 10, 50], [10, 15, 30], [15, 20, 80])));
  assert.deepEqual(r.limits.map((l) => l.kmh), [50, 30, 80]);
  near(r.limits[0].to, corner, 15); near(r.limits[1].to, r.cum[15], 15); assert.equal(r.limits[2].to, total);
  // asked again after the corner: what was before stays, the rest is new
  const half = EAST.slice(10);
  applyLimits(r, readTimes(withLimits(tomtom(half, [10, 10]), [0, 10, 60])), corner);
  assert.deepEqual(r.limits.map((l) => l.kmh), [50, 60]);
  assert.equal(r.limits[1].to, total);
});

test('gaps in the limits stay gaps, neighbours with the same limit are one, nonsense is left out', () => {
  const r = route(EAST);
  applyLive(r, readTimes(withLimits(tomtom(EAST, [10, 10]), [0, 5, 40], [5, 8, 40], [12, 20, 60], [3, 3, 50], [0, 99, 50], [2, 4, 0])));
  assert.deepEqual(r.limits.map((l) => l.kmh), [40, 60]);
  near(r.limits[0].to, r.cum[8], 15); near(r.limits[1].from, r.cum[12], 15);
  assert.equal(applyLive(route(EAST), readTimes(tomtom(EAST, [10, 10]))).limits, undefined, 'an old relay sends none');
});

test('on a long road a limit starts where it starts, though the two maps differ in length', () => {
  const wavy = Array.from({ length: 2001 }, (_, i) => [77 + i * 0.0005, 13 + (i < 1000 ? Math.sin(i) * 0.00012 : 0)]); // ours has extra wiggles in its first half
  const flat = Array.from({ length: 1001 }, (_, i) => [77 + i * 0.001, 13]);
  const r = { coords: wavy, cum: cumulative(wavy) };
  applyLimits(r, { coords: flat, limits: [{ a: 0, b: 700, kmh: 80 }, { a: 700, b: 1000, kmh: 60 }] });
  near(r.limits[1].from, r.cum[1400], 60);
});
