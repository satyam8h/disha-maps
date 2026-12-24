import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadAlerts, onRoute, squaresOf, leadOf, spokenAlert, limitAt, isOver, loadPoints, forgetRoadAlerts } from '../js/roadalerts.js';
import { cumulative } from '../js/geo.js';
import { CONFIG } from '../js/config.js';

// A straight road east near Bengaluru; 0.001 degree is about 108 m.
const ROAD = Array.from({ length: 101 }, (_, i) => [77.6 + i * 0.001, 12.97]);
const route = { coords: ROAD, cum: cumulative(ROAD) };
const at = (i, up = 0) => [Math.round((12.97 + up) * 1e5), Math.round((77.6 + i * 0.001) * 1e5)];
const none = { x: [], t: [], b: [], r: [] };

test('only what is on the road counts, in driving order, and rows of points are one thing', () => {
  const hits = onRoute(ROAD, {
    x: [...at(50), ...at(50.3), ...at(20, 0.0005)],     // two tracks; a crossing on the next street, 55 m away
    t: [...at(80, 0.0001), ...at(80), ...at(80, 0.0002)], // three booths side by side
    b: [...at(10), ...at(10.5), ...at(11), ...at(30)],
    r: [...at(49), ...at(65)],                           // the first belongs to the crossing
  });
  assert.deepEqual(hits.map((h) => [h.kind, h.count]), [['breaker', 3], ['breaker', 1], ['crossing', 2], ['rumble', 1], ['toll', 1]]);
  assert.ok(Math.abs(hits[2].along - route.cum[50]) < 5);
});

test('tolls are for cars, and nobody on foot gets alerts', () => {
  const p = { ...none, t: at(80), x: at(50) };
  assert.deepEqual(onRoute(ROAD, p, { mode: 'moto' }).map((h) => h.kind), ['crossing']);
  assert.equal(new RoadAlerts(route, { mode: 'walk' }).on, false);
});

test('a road that passes a crossing twice warns twice', () => {
  const there = ROAD.slice(0, 60), back = [...there].reverse().map(([x, y]) => [x, y]);
  assert.equal(onRoute([...there, ...back], { ...none, x: at(20) }).length, 2);
});

test('a drive: shown in time, said once, gone when passed', async () => {
  const a = new RoadAlerts(route, { load: async () => ({ ...none, x: at(50) }) });
  await a.fill(0);
  const x = route.cum[50], v = 20; // 72 km/h: 280 m ahead
  assert.equal(leadOf('crossing', v), 280);
  assert.equal(a.next(x - 300, v), null);
  const n = a.next(x - 270, v);
  assert.deepEqual([n.kind, Math.round(n.dist), n.say], ['crossing', 270, true]);
  a.said(n);
  assert.equal(a.next(x - 200, v).say, false);
  assert.ok(a.next(x, v));
  assert.equal(a.next(x + 12, v), null);
});

test('a street full of speed breakers is spoken about once', async () => {
  const a = new RoadAlerts(route, { load: async () => ({ ...none, b: [...at(10), ...at(12), ...at(14), ...at(17), ...at(20), ...at(60)] }) });
  await a.fill(0);
  let said = 0;
  for (let d = 0; d < route.cum[100]; d += 8) { const n = a.next(d, 8); if (n?.say) { said++; a.said(n); } }
  assert.equal(said, 2);
});

test('the next stretch is loaded on the way, and a failure is tried again later, quietly', async () => {
  const long = Array.from({ length: 1501 }, (_, i) => [77 + i * 0.001, 13]);
  const r = { coords: long, cum: cumulative(long) };
  let calls = 0, clock = 0, broken = true;
  const a = new RoadAlerts(r, { now: () => clock, load: async () => { calls++; if (broken) throw new Error('offline'); return none; } });
  await a.fill(0); await a.fill(10);
  assert.equal(calls, 1);
  broken = false; clock = 61000;
  await a.fill(20); assert.equal(calls, 2);
  await a.fill(1000); assert.equal(calls, 2);
  await a.fill(40000); assert.equal(calls, 3);
  assert.ok(a.known > 95000);
});

test('squares, files and the backup address', async (t) => {
  forgetRoadAlerts();
  const real = globalThis.fetch, own = CONFIG.alerts.data;
  CONFIG.alerts.data = [...own, 'https://backup.example/'];
  t.after(() => { globalThis.fetch = real; CONFIG.alerts.data = own; forgetRoadAlerts(); });
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(url);
    if (!url.includes('backup.')) return new Response('no', { status: 404 });
    return new Response(JSON.stringify(url.endsWith('index.json') ? { v: 1, size: 0.5, squares: '155_25 1_1' } : { x: at(50) }));
  };
  assert.deepEqual(squaresOf([[77.6, 12.97], [78.1, 12.97]], 0.5), ['155_25', '156_25']);
  assert.deepEqual((await loadPoints([[77.6, 12.97], [78.1, 12.97]])).x, at(50));
  assert.equal(asked.length, 3, 'two indexes and only the square that exists');
  await loadPoints(ROAD);
  assert.equal(asked.length, 3, 'kept');
});

test('no question at all for a road outside India', async () => {
  let asked = 0;
  const far = [[-0.1, 51.5], [-0.1, 51.6]];
  await new RoadAlerts({ coords: far, cum: cumulative(far) }, { load: async () => { asked++; return none; } }).fill(0);
  assert.equal(asked, 0);
});

test('words in English and Hindi; other voices stay silent', () => {
  assert.equal(spokenAlert({ kind: 'crossing', count: 2, dist: 287 }, 'en-US'), 'Railway crossing in 300 meters.');
  assert.equal(spokenAlert({ kind: 'toll', count: 1, dist: 990 }, 'en-IN'), 'Toll plaza in one kilometer.');
  assert.equal(spokenAlert({ kind: 'breaker', count: 3, dist: 40 }, 'en-US'), 'Speed breakers ahead.');
  assert.equal(spokenAlert({ kind: 'crossing', count: 1, dist: 300 }, 'hi-IN'), '300 मीटर आगे रेलवे फाटक है।');
  assert.equal(spokenAlert({ kind: 'crossing', count: 1, dist: 300 }, 'fr-FR'), null);
});

test('the limit here, and when a speed is over it', () => {
  const r = { limits: [{ from: 0, to: 100, kmh: 50 }, { from: 200, to: 300, kmh: 80 }] };
  assert.deepEqual([0, 99, 150, 250, 300].map((d) => limitAt(r, d)), [50, 50, null, 80, null]);
  assert.equal(limitAt({}, 5), null);
  assert.equal(isOver(53 / 3.6, 50), false);
  assert.equal(isOver(55 / 3.6, 50), true);
  assert.equal(isOver(NaN, 50), false);
});
