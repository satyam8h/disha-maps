import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RoadMaker, F, xOf, yOf } from '../js/roadnet.js';
import { applyRules, speedsAt } from '../js/roadrules.js';
import { answer } from '../js/roadworker.js';
import { PhoneRoutes } from '../js/phoneroutes.js';
import { fetchRoutes, RouteError } from '../js/routing.js';
import { onPhone } from '../js/onphone.js';
import { limiter } from '../js/net.js';
import { CONFIG } from '../js/config.js';
import { haversine } from '../js/geo.js';
import { makeTile } from './fixtures/tile.mjs';

limiter('routing', CONFIG.throttle.routing).gap = 0;
// A small town. Everything is in steps of 0.001 degrees (about 100 m) from its middle, which is on the corner
// of four tiles, so that every road has to be joined across an edge.
const LON = (11642 / 16384) * 360 - 180, LAT = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 6921) / 16384))) * 180) / Math.PI;
const at = (x, y, more) => ({ lon: LON + x / 1000, lat: LAT + y / 1000, ...more });
const road = (cls, points, tags = {}, name = '') => {
  const path = points.map(([x, y]) => [LON + x / 1000, LAT + y / 1000]);
  return [{ layer: 'transportation', tags: { class: cls, ...tags }, path }, ...(name ? [{ layer: 'transportation_name', tags: { class: cls, ...(typeof name === 'string' ? { name } : name) }, path }] : [])];
};
const town = (roads) => { const maker = new RoadMaker(), things = roads.flat(); for (const x of [11641, 11642]) for (const y of [6920, 6921]) maker.addTile(makeTile(things, [14, x, y]), x, y); return maker.finish(); };
const ways = (net, from, to, more = {}) => answer(net, { waypoints: [from, to], mode: 'drive', lang: 'en-US', ...more });
const way = (...a) => ways(...a)[0];
const passes = (r, x, y, near = 25) => { const p = at(x, y); return r.coords.some(([lon, lat], i) => { const q = r.coords[i + 1] || [lon, lat]; for (let k = 0; k <= 20; k++) if (haversine(p.lat, p.lon, lat + ((q[1] - lat) * k) / 20, lon + ((q[0] - lon) * k) / 20) < near) return true; return false; }); };
const said = (r) => r.steps.map((s) => s.text);

// A block: a main road along the south, a side street up on the east, a lane back along the north.
const BLOCK = [road('primary', [[-5, 0.5], [5, 0.5]], {}, { name: 'Station Road', 'name:hi': 'स्टेशन रोड' }), road('tertiary', [[3, 0.5], [3, 6.5]], {}, 'Temple Street'), road('minor', [[-4, 6.5], [3, 6.5]], {}, 'North Lane'), road('minor', [[-4, 0.5], [-4, 6.5]])];

test('roads are joined where they touch, also in the middle of a line and across the edges of tiles', () => {
  const net = town(BLOCK), r = way(net, at(-2, 0.5), at(-3, 6.5));
  assert.equal(net.E, 5, 'pieces that only continue each other are one road');
  assert.ok(passes(r, -4, 3) && !passes(r, 3, 3), 'the short way round');
  assert.ok(Math.abs(r.distance - (haversine(LAT, LON, LAT, LON + 0.003) + haversine(LAT, LON, LAT + 0.006, LON))) < 25, `${r.distance} m`);
  assert.ok(r.duration > 60 && r.duration < 600);
  assert.deepEqual([r.coords[0], r.coords[r.coords.length - 1]].map(([lon, lat]) => [Math.round((lon - LON) * 1000), Math.round((lat - LAT) * 10000) / 10]), [[-2, 0.5], [-3, 6.5]]);
});

test('roads that cross meet, unless one is a bridge', () => {
  const cross = (tags) => town([road('secondary', [[-3, 1], [3, 1]]), road('secondary', [[1, -2], [1, 4]], tags), road('minor', [[-3, 1], [-3, -2], [1, -2]])]);
  assert.ok(!passes(way(cross({}), at(-2, 1), at(1, 3)), -3, -1));
  assert.ok(passes(way(cross({ brunnel: 'bridge', layer: 1 }), at(-2, 1), at(1, 3)), -3, -1), 'under the bridge there is no way up');
  // both right on the edge between two tiles, where the lines are cut
  const edge = town([road('secondary', [[-3, 0], [3, 0]]), road('secondary', [[1, -2], [1, 4]], { brunnel: 'bridge', layer: 1 }), road('minor', [[-3, 0], [-3, -2], [1, -2]])]);
  assert.ok(passes(way(edge, at(-2, 0), at(1, 3)), -3, -1));
});

test('one-way streets, in the direction of the line and against it', () => {
  const net = (oneway) => town([road('secondary', [[-3, 1], [3, 1]], { oneway }), road('minor', [[-3, 1], [-3, 4], [3, 4], [3, 1]])]);
  for (const [oneway, east, west] of [[1, false, true], [-1, true, false], [0, false, false]]) {
    const n = net(oneway);
    assert.equal(passes(way(n, at(-2.9, 1.2), at(2.9, 1.2)), 0, 4), east, `east with oneway=${oneway}`);
    assert.equal(passes(way(n, at(2.9, 1.2), at(-2.9, 1.2)), 0, 4), west, `west with oneway=${oneway}`);
    assert.ok(!passes(way(n, at(2.9, 1.2), at(-2.9, 1.2), { mode: 'walk' }), 0, 4), 'on foot it does not matter');
  }
  // just past the place on a one-way street: once around the block
  const back = way(net(1), at(1, 1), at(-1, 1));
  assert.ok(back && back.distance > 1300 && passes(back, 0, 4), 'round the block, not nothing');
});

test('who may go where: motorways, footpaths, private roads', () => {
  const net = town([road('motorway', [[-3, 1], [3, 1]], { oneway: 1 }), road('minor', [[-3, 1], [-3, 4], [3, 4], [3, 1]]), road('path', [[-3, 4], [3, 1.02]], { subclass: 'footway' }), road('service', [[0, 4], [0, 7]], { access: 'no' })]);
  assert.ok(passes(way(net, at(-3, 2), at(3, 2)), 0, 1));
  assert.ok(passes(way(net, at(-3, 2), at(3, 2), { mode: 'moto' }), 0, 4));
  assert.ok(passes(way(net, at(-3, 3.9), at(3, 1.2), { mode: 'walk' }), 0, 2.5), 'the footpath');
  assert.ok(way(net, at(-3, 3), at(0, 6)), 'a private road can still be the destination');
});

test('settings: tolls and highways are avoided when there is another way, and a road can be left out', () => {
  const net = town([road('trunk', [[-3, 1], [3, 1]], { toll: 1, expressway: 1 }), road('tertiary', [[-3, 1], [-3, 4], [3, 4], [3, 1]])]);
  const ask = (options, exclude) => way(net, at(-3, 2), at(3, 2), { options, exclude });
  assert.ok(passes(ask({}), 0, 1) && ask({}).flags.toll);
  for (const o of ['avoidTolls', 'avoidHighways']) assert.ok(passes(ask({ [o]: true }), 0, 4) && !ask({ [o]: true }).flags.toll, o);
  assert.ok(passes(ask({}, [at(0, 1)]), 0, 4), 'the road that was tapped to avoid');
});

test('the steps in English and in Hindi, with names, and where the destination is', () => {
  const net = town(BLOCK), r = way(net, at(-3, 0.5), at(-2, 6.7));
  assert.deepEqual(said(way(net, at(1, 0.5), at(2, 6.3))), ['Head east on Station Road', 'Turn left onto Temple Street', 'Turn left onto North Lane', 'Your destination is on the left']);
  assert.deepEqual(said(way(net, at(1, 0.5), at(2, 6.3), { lang: 'hi-IN' })), ['स्टेशन रोड पर पूर्व की ओर चलें', 'Temple Street पर बाएँ मुड़ें', 'North Lane पर बाएँ मुड़ें', 'आपकी मंज़िल बाईं ओर है']);
  assert.deepEqual(r.steps.map((s) => [s.kind, s.icon]), [['depart', 'depart'], ['turn', 'turn-right'], ['arrive', 'flag']]);
  assert.equal(r.steps[1].spoken.pre.slice(0, 10), 'Turn right');
  assert.equal(r.steps[2].spoken.pre, 'You have arrived at your destination. It is on the left.');
  assert.ok(Math.abs(r.steps.reduce((n, s) => n + s.distance, 0) - r.distance) < 0.01);
});

test('a road that only bends needs no words; a fork does', () => {
  const net = town([road('secondary', [[-4, 1], [-1, 1], [-1, 3], [2, 3]], {}, 'Main Road'), road('secondary', [[2, 3], [5, 4.6]], {}, 'Upper Road'), road('secondary', [[2, 3], [5, 1.4]], {}, 'Lower Road')]);
  assert.deepEqual(said(way(net, at(-3, 1), at(4.5, 4.33))).slice(0, 2), ['Head east on Main Road', 'Bear left onto Upper Road']);
});

// ---- offline/roads.json ----

/** Rules for this town, packed as tools/offline/roads.mjs does it. */
function rulesFor({ closed = [], round = [], blocked = [], turns = [] }) {
  const put = (a, v) => { v = v < 0 ? -v * 2 - 1 : v * 2; while (v > 127) { a.push((v % 128) | 128); v = Math.floor(v / 128); } a.push(v); };
  const u = ([x, y]) => [Math.round(xOf(LON + x / 1000)), Math.round(yOf(LAT + y / 1000))], pack = (list, one) => { const a = []; let p = [0, 0]; for (const it of list) { const q = one(a, it, (v) => { put(a, v[0] - p[0]); put(a, v[1] - p[1]); }); p = q; } return Buffer.from(a).toString('base64'); };
  const line = (a, [k, pts], first) => { const P = pts.map(u); first(P[0]); a.push(k); put(a, P.length); for (let i = 1; i < P.length; i++) { put(a, P[i][0] - P[i - 1][0]); put(a, P[i][1] - P[i - 1][1]); } return P[0]; };
  return { v: 1, box: [68, 6, 97.5, 37.2], closed: pack(closed, line), round: pack(round.map((p) => [0, p]), line), blocked: pack(blocked, (a, [k, p], first) => { first(u(p)); a.push(k); return u(p); }), turns: pack(turns, (a, [k, p, f, t], first) => { first(u(p)); a.push(k, f.length, ...f, t.length, ...t); return u(p); }), speeds: { IN: [0, 1, 2].map(() => [70, 40, 30, 25, 20, 14, 10, 12, 20, 20, 20, 20, 20]) }, towns: {} };
}
const N = 0, E = 64, S = 128, W = 192;

test('closed roads, and bollards, for cars only or for everyone', () => {
  const roads = [road('secondary', [[-3, 1], [3, 1]]), road('minor', [[-3, 1], [-3, 4], [3, 4], [3, 1]])];
  const north = (mode, rules) => passes(way(applyRules(town(roads), rulesFor(rules)), at(-3, 2), at(3, 2), { mode }), 0, 4);
  assert.deepEqual(['drive', 'moto', 'walk'].map((m) => north(m, {})), [false, false, false]);
  assert.deepEqual(['drive', 'moto', 'walk'].map((m) => north(m, { closed: [[1, [[-3, 1], [3, 1]]]] })), [true, false, false]);
  assert.deepEqual(['drive', 'moto'].map((m) => north(m, { closed: [[3, [[3, 1], [-3, 1]]]] })), [true, true]);
  assert.deepEqual(['drive', 'moto'].map((m) => north(m, { blocked: [[1, [0.5, 1]]] })), [true, false]);
  assert.ok(way(applyRules(town(roads), rulesFor({ blocked: [[3, [0.5, 1]]] })), at(-3, 2), at(0, 1)), 'up to the bollard one may go');
});

test('forbidden turns, also the "only" kind, and two-wheelers that may', () => {
  const roads = [road('secondary', [[-3, 1], [3, 1]]), road('secondary', [[0, 1], [0, 3]]), road('secondary', [[0.8, 1], [0.8, 3], [0, 3]])];
  const right = (kind, from, to, mode = 'drive') => passes(way(applyRules(town(roads), rulesFor({ turns: [[kind, [0, 1], from, to]] })), at(-2, 1), at(0, 2.8), { mode }), 0.8, 2);
  assert.equal(right(0, [E], [N]), false, 'forbidden for who comes from the east');
  assert.equal(right(0, [W], [N]), true);
  assert.equal(right(2, [W], [N], 'moto'), false);
  assert.equal(right(1, [W], [E]), true, 'only straight on');
  void S;
});

test('a roundabout without a direction in the tiles is driven as it is drawn, and its exits are counted', () => {
  const ring = Array.from({ length: 13 }, (_, i) => { const a = (i / 12) * 2 * Math.PI; return [Math.sin(a) * 0.4, 2 + Math.cos(a) * 0.36]; }); // clockwise
  const arms = [road('tertiary', [[-3, 2], [-0.4, 2]], {}, 'West Road'), road('tertiary', [[0.4, 2], [3, 2]], {}, 'East Road'), road('tertiary', [[0, 2.36], [0, 5]], {}, 'North Road'), road('tertiary', [[0, 1.64], [0, -1]], {}, 'South Road')];
  const net = applyRules(town([road('tertiary', ring), ...arms]), rulesFor({ round: [ring] }));
  assert.ok(net.round.some(Boolean) && !(net.flags[net.round.indexOf(1)] & F.oneway));
  assert.deepEqual(said(way(net, at(-2, 2), at(0, 4)))[1], 'At the roundabout, take the 1st exit onto North Road');
  assert.deepEqual(said(way(net, at(-2, 2), at(2, 2)))[1], 'At the roundabout, take the 2nd exit onto East Road');
  const right = way(net, at(-2, 2), at(0, 0), { lang: 'hi' });
  assert.equal(right.steps[1].text, 'गोलचक्कर से South Road के लिए तीसरा निकास लें');
  assert.equal(right.steps[1].roundaboutExit, 3);
});

test('stops on the way, and points to pass without turning round', () => {
  const net = town(BLOCK), r = answer(net, { waypoints: [at(-3, 0.5), at(3, 3), at(-1, 6.5)], mode: 'drive', lang: 'en-US' })[0];
  assert.equal(r.legs.length, 2);
  assert.deepEqual(r.steps.filter((s) => s.kind === 'waypoint').map((s) => [s.text, s.waypointIndex]), [['Arrive at stop 1', 1]]);
  const through = answer(net, { waypoints: [at(-3, 0.5), at(3, 3, { through: true, heading: 0 }), at(-1, 6.5)], mode: 'drive', lang: 'en-US' })[0];
  assert.equal(through.legs.length, 1);
  assert.ok(passes(through, 3, 3) && !through.steps.some((s) => s.kind === 'waypoint' || s.kind === 'uturn'));
  // someone who drives west is not told to turn round first
  const moving = answer(net, { waypoints: [at(0, 0.5, { heading: 270 }), at(0, 6.5)], mode: 'drive', lang: 'en-US' })[0];
  assert.match(moving.steps[0].text, /west/);
});

test('other ways to choose from are really other ways', () => {
  const net = town([road('secondary', [[-5, 1], [5, 1]]), road('secondary', [[-5, 1], [-5, 4], [5, 4], [5, 1]]), road('minor', [[-5, 1], [-5, -3], [5, -3], [5, 1]])]);
  const all = ways(net, at(-5, 1.3), at(5, 1.3), { alternatives: true });
  assert.ok(all.length >= 2);
  assert.ok(passes(all[0], 0, 1) && passes(all[1], 0, 4));
  assert.equal(ways(net, at(-5, 1.3), at(5, 1.3)).length, 1);
});

test('nothing near, or no way there: an empty answer', () => {
  const net = town([road('minor', [[-5, 1], [-4, 1]]), road('minor', [[4, 1], [5, 1]])]);
  assert.deepEqual(ways(net, at(-4.5, 1), at(4.5, 1)), []);
  assert.deepEqual(ways(net, at(-4.5, 1), at(0, -60)), []);
  assert.deepEqual(ways(new RoadMaker().finish(), at(0, 0), at(1, 1)), []);
});

test('the real file for India can be read, and knows the speeds of each state', () => {
  const file = new URL('../offline/roads.json', import.meta.url), data = JSON.parse(fs.readFileSync(file));
  assert.ok(fs.statSync(file).size < 700e3);
  assert.doesNotThrow(() => applyRules(town(BLOCK), data));
  const [country, suburb, city] = speedsAt(data, 75.79, 26.91);
  assert.deepEqual([country, suburb, city].map((z) => z.length), [13, 13, 13]);
  assert.equal(city[3], data.speeds.RJ[2][3]);
  assert.ok([country, suburb, city].flat().every((v) => v > 0));
  assert.deepEqual(speedsAt(data, 10, 50), data.speeds.IN);
});

// ---- from the app's side ----

const BOX = [LON - 0.012, LAT - 0.012, LON + 0.012, LAT + 0.012];
/** A phone with this town saved. The worker is a stand-in that answers at once with the real code. */
function phone({ offline = true, maps = [{ id: 'a', store: 'area-a', box: BOX }], roads = BLOCK } = {}) {
  const jobs = [], net = town(roads);
  const worker = () => ({ terminate() { jobs.push('stopped'); }, postMessage({ id, job, ask }) { jobs.push(job); queueMicrotask(() => this.onmessage({ data: { id, routes: ask ? answer(net, ask) : [] } })); } });
  const p = new PhoneRoutes({ maps }, { offline: () => offline, failed: () => jobs.push('failed'), worker, caches: null });
  onPhone.routes = p;
  return { p, jobs };
}
const plan = (more = {}) => fetchRoutes({ waypoints: [at(-3, 0.5), at(1, 6.5)].map(({ lat, lon }) => ({ lat, lon })), mode: 'drive', alternatives: false, ...more });
const down = () => { globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); }; };

test('without internet, fetchRoutes finds the way on the phone', async (t) => {
  t.after(() => { onPhone.routes = null; });
  const asked = []; globalThis.fetch = async (u) => { asked.push(u); throw new TypeError('Failed to fetch'); };
  const { p, jobs } = phone();
  const { routes, provider, dropped } = await plan({ options: { avoidTolls: true, avoidHills: true }, mode: 'walk' });
  assert.deepEqual([provider, routes[0].provider, routes[0].mode, dropped], ['phone', 'phone', 'walk', ['avoidHills']]);
  assert.ok(routes[0].cum && routes[0].id && routes[0].steps[1].startAlong > 0, 'a complete route');
  assert.equal(asked.length, 0, 'nobody else is asked');
  assert.equal(jobs[0].key, 'area-a');
  assert.ok(jobs[0].parts[0].tiles.length >= 4);
  p.stop();
});

test('without internet and outside the saved maps, it says so', async (t) => {
  t.after(() => { onPhone.routes = null; });
  phone();
  const far = plan({ waypoints: [at(0, 0.5), at(500, 0)] });
  await assert.rejects(far, (e) => e instanceof RouteError && e.kind === 'notsaved');
  phone({ roads: [road('minor', [[-5, 0.5], [-2, 0.5]]), road('minor', [[0, 6.5], [2, 6.5]])] });
  await assert.rejects(plan(), (e) => e.kind === 'nophoneroute');
});

test('when the router does not answer, the phone takes over; when it says there is no way, that counts', async (t) => {
  t.after(() => { onPhone.routes = null; });
  down();
  const { jobs } = phone({ offline: false });
  assert.equal((await plan()).provider, 'phone');
  assert.ok(jobs.includes('failed'), 'and it is checked whether it is the internet');
  assert.equal((await plan({ mode: 'moto' })).provider, 'phone', 'also for two-wheelers, which the backup server does not know');
  globalThis.fetch = async () => new Response(JSON.stringify({ error_code: 442 }), { status: 400 });
  await assert.rejects(plan(), (e) => e.kind === 'noroute');
});

test('two saved maps that only together hold the trip', () => {
  const west = { id: 'w', store: 'area-w', box: [LON - 0.05, LAT - 0.01, LON - 0.001, LAT + 0.01] }, east = { id: 'e', store: 'area-e', box: [LON - 0.02, LAT - 0.01, LON + 0.05, LAT + 0.01] };
  const { p } = phone({ maps: [west, east, { id: 'x', box: BOX, job: {} }] });
  assert.ok(p.covers([at(-40, 0), at(40, 0)]));
  assert.ok(!p.covers([at(-40, 0), at(90, 0)]) && !p.covers([{ lat: NaN, lon: NaN }, at(0, 0)]));
  const { parts } = p._job(p._mapsFor([at(-40, 0), at(40, 0)]));
  const all = parts.flatMap((x) => x.tiles);
  assert.equal(new Set(all).size, all.length, 'each tile once');
});

test('a question that is no longer needed is dropped, and the worker is started again after a stop', async (t) => {
  t.after(() => { onPhone.routes = null; });
  const { p, jobs } = phone(), ctl = new AbortController();
  const q = plan({ signal: ctl.signal }); ctl.abort();
  await assert.rejects(q, (e) => e.name === 'AbortError');
  p.stop();
  assert.ok(jobs.includes('stopped'));
  assert.equal((await plan()).provider, 'phone');
  p.stop();
});
