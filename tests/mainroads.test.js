import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MainRoads, joined } from '../js/mainroads.js';
import { MainFile, MAIN_STORE } from '../js/mainfile.js';
import { PhoneRoutes } from '../js/phoneroutes.js';
import { RoadMaker, lonOf } from '../js/roadnet.js';
import { answer } from '../js/roadworker.js';
import { haversine } from '../js/geo.js';
import { makeTile } from './fixtures/tile.mjs';

// The same spot as in phoneroutes.test.js: the corner of four tiles, steps of 0.001 degrees around it.
const LON = (11642 / 16384) * 360 - 180, LAT = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 6921) / 16384))) * 180) / Math.PI;
const at = (x, y, more) => ({ lon: LON + x / 1000, lat: LAT + y / 1000, ...more });
const TILES = new Set([11641, 11642].flatMap((x) => [6920, 6921].map((y) => x * 16384 + y)));
const rules = JSON.parse(fs.readFileSync(new URL('../offline/roads.json', import.meta.url)));

/** Runs the real tool on a few roads: [tags, [id of the point, x, y], ...] */
function build(ways) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'main-')), 'main.bin');
  const opl = ways.map(([tags, ...pts], i) => `w${i + 1} T${Object.entries(tags).map(([k, v]) => `${k}=${String(v).replace(/[ ,=%]/g, (c) => `%${c.codePointAt(0).toString(16)}%`)}`).join(',')} N${pts.map(([id, x, y]) => `n${id}x${LON + x / 1000}y${LAT + y / 1000}`).join(',')}`).join('\n');
  const r = spawnSync(process.execPath, [new URL('../tools/offline/main.mjs', import.meta.url).pathname, file], { input: opl, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return MainRoads.open(new Blob([fs.readFileSync(file)]));
}
const NH = { highway: 'trunk', name: 'Jaipur Road', 'name:hi': 'जयपुर रोड', ref: 'NH48', oneway: 'no' };
// a trunk road from west to east through the town, a crossing far to the east, and there a one-way pair to the north
const LAND = [
  [NH, [1, -300, 2], [2, -100, 2], [3, 0, 2]], [NH, [3, 0, 2], [4, 100, 2], [5, 300, 2]],
  [{ highway: 'secondary', name: 'Up Road', oneway: 'yes' }, [5, 300, 2], [6, 300, 200]], [{ highway: 'secondary', name: 'Down Road', oneway: 'yes' }, [6, 300, 200], [7, 310, 100], [5, 300, 2]],
  [{ highway: 'primary', name: 'Far Road' }, [6, 300, 200], [8, 600, 200]], [{ highway: 'tertiary' }, [5, 300, 2], [9, 500, 2]], [{ highway: 'primary', motor_vehicle: 'no' }, [1, -300, 2], [6, 300, 200]],
];
let land = null;
const wide = async (points, own = null) => { land ||= await build(LAND); return joined(own, own ? TILES : new Set(), await land.read(land.between(points)), await land.names(), rules); };
const ask = (net, from, to, more = {}) => answer(net, { waypoints: [from, to], mode: 'drive', lang: 'en-US', ...more })[0];
const near = (r, x, y, m = 40) => { const p = at(x, y); return r.coords.some(([lon, lat], i) => { const q = r.coords[i + 1] || [lon, lat]; for (let k = 0; k <= 400; k++) if (haversine(p.lat, p.lon, lat + ((q[1] - lat) * k) / 400, lon + ((q[0] - lon) * k) / 400) < m) return true; return false; }); };
const said = (r) => r.steps.map((s) => s.text);

test('a way over main roads alone, across squares, with names, one-way streets and how far away it begins', async () => {
  const a = at(-250, 0), b = at(580, 198), net = await wide([a, b]), r = ask(net, a, b);
  assert.ok(near(r, 300, 100) && !near(r, 310, 100), 'up on the one-way street that goes up');
  assert.deepEqual(said(r).slice(0, 3), ['Head east on Jaipur Road', 'Turn left onto Up Road', 'Turn right onto Far Road']);
  assert.ok(near(ask(net, b, a), 310, 100), 'and down on the other one');
  assert.equal(r.wide, true);
  assert.ok(Math.abs(r.gaps[0] - 222) < 12 && Math.abs(r.gaps[1] - 222) < 12, String(r.gaps));
  assert.ok(Math.abs(r.distance / 1000 - (haversine(a.lat, a.lon, a.lat, at(300, 0).lon) + haversine(LAT, LON, LAT + 0.198, LON) + haversine(b.lat, at(300, 0).lon, b.lat, b.lon)) / 1000) < 3, `${r.distance} m`);
  assert.deepEqual(said(ask(net, a, b, { lang: 'hi' }))[0], 'जयपुर रोड पर पूर्व की ओर चलें');
  assert.ok(!near(ask(net, a, b), 0, 101), 'a closed road is not in it');
});

test('only what lies between two places is read', async () => {
  land ||= await build(LAND);
  assert.ok(land.head.blocks.length >= 2);
  assert.ok(land.between([at(-300, 0), at(-290, 0)], 1, 1000).size < land.head.blocks.length);
  assert.equal(land.between([at(9000, 0)]).size, 0);
});

/** The town with every road: the trunk road, and a lane to a house. */
const town = () => {
  const road = (cls, pts, name) => { const p = pts.map(([x, y]) => [LON + x / 1000, LAT + y / 1000]); return [{ layer: 'transportation', tags: { class: cls }, path: p }, ...(name ? [{ layer: 'transportation_name', tags: { class: cls, name }, path: p }] : [])]; };
  const things = [...road('trunk', [[-60, 2], [60, 2]], 'Jaipur Road'), ...road('minor', [[5, 2], [5, 9], [12, 9]], 'House Lane'), ...road('minor', [[-60, 3.5], [60, 3.5]], 'Service Lane')], maker = new RoadMaker();
  for (const t of TILES) maker.addTile(makeTile(things, [14, Math.floor(t / 16384), t % 16384]), Math.floor(t / 16384), t % 16384);
  return maker.finish();
};

test('the main roads and a saved map become one network, joined where the map ends', async () => {
  const a = at(11, 9.2), b = at(580, 198), own = town(), net = await wide([a, b], own), r = ask(net, a, b);
  assert.deepEqual(said(r).slice(0, 4), ['Head west on House Lane', 'Turn left onto Jaipur Road', 'Turn left onto Up Road', 'Turn right onto Far Road']);
  assert.ok(r.gaps[0] < 40, 'it begins at the house');
  assert.ok(near(r, 300, 100) && near(r, 100, 2));
  const back = ask(net, b, a);
  assert.match(said(back)[said(back).length - 2], /House Lane/);
  // each stretch of road is there once: the trunk road inside the map comes from the map
  const inside = Array.from({ length: net.E }, (_, e) => e).filter((e) => net.cls[e] === 1 && [...net.points(2 * e)].some(([x]) => Math.abs(lonOf(x) - LON) < 0.02));
  assert.ok(inside.every((e) => e < own.E), 'none from the main roads');
  // through the town without a stop at its edges
  const through = ask(net, at(-250, 2), at(250, 2));
  assert.deepEqual(said(through).length, 2, said(through).join(' | '));
  assert.ok(Math.abs(through.distance - haversine(LAT, LON - 0.25, LAT, LON + 0.25)) < 300);
});

test('which maps are used: saved maps that touch, or else the main roads with what is saved around the places', async () => {
  const jobs = [], box = (x, y, r = 12) => [LON + (x - r) / 1000, LAT + (y - r) / 1000, LON + (x + r) / 1000, LAT + (y + r) / 1000];
  const worker = (found) => () => ({ terminate() {}, postMessage({ id, job, ask: q }) { jobs.push(job); queueMicrotask(() => this.onmessage({ data: { id, routes: q ? found(job) : [] } })); } });
  const route = { coords: [[75, 26], [75.1, 26]], steps: [{ startIdx: 0, duration: 5, text: '', street: '' }], distance: 1, duration: 5, flags: {}, legs: [], wide: true, gaps: [0, 900] };
  const make = (maps, there, found = (job) => (job.main ? [route] : [])) => new PhoneRoutes({ maps }, { main: { there, url: 'https://x/main.bin', saved: { at: 5 } }, worker: worker(found), caches: null });
  const A = { id: 'a', store: 'area-a', box: box(0, 0) }, B = { id: 'b', store: 'area-b', box: box(900, 0) }, NEXT = { id: 'c', store: 'area-c', box: box(20, 0) };
  const from = at(0, 0), to = at(900, 0);
  assert.ok(!make([A], false).covers([from, to]), 'without the file: only inside a map');
  let p = make([A, B], true);
  assert.ok(p.covers([from, to]) && p.covers([at(300, 0), at(500, 0)], 'moto') && !p.covers([at(300, 0), at(500, 0)], 'walk'));
  assert.ok(!p.covers([from, { lat: 51.5, lon: -0.1 }]), 'only in India');
  const [r] = await p.find({ waypoints: [from, to], mode: 'drive' });
  assert.deepEqual([r.provider, r.wide, r.gaps, jobs.length], ['phone', true, [0, 900], 1], 'two maps far apart: at once with the main roads');
  assert.deepEqual([jobs[0].parts.map((x) => x.store), jobs[0].main.store, jobs[0].points.length], [['area-a', 'area-b'], MAIN_STORE, 2]);
  assert.ok(jobs[0].close.length && jobs[0].close.every((t) => jobs[0].parts.some((x) => x.tiles.includes(t))));
  p.stop(); jobs.length = 0;
  p = make([A, NEXT], true);
  await p.find({ waypoints: [from, at(20, 0)], mode: 'drive' });
  assert.deepEqual(jobs.map((j) => !!j.main), [false, true], 'maps side by side come first, then the main roads');
  p.stop(); jobs.length = 0;
  assert.deepEqual(await p.find({ waypoints: [from, at(20, 0)], mode: 'walk' }), []);
  assert.deepEqual(jobs.map((j) => !!j.main), [false]);
  p.stop();
});

test('getting the file: progress, no internet, a full phone, cancel, delete', async () => {
  const stores = new Map(), caches = { open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n); return { put: async (k, v) => { if (caches.full) throw new Error('Quota'); m.set(k, v); }, match: async (k) => m.get(k) }; }, has: async (n) => stores.has(n), delete: async (n) => stores.delete(n) };
  const body = (n = 4) => new Response(new ReadableStream({ async pull(c) { if (n--) c.enqueue(new Uint8Array(1000)); else c.close(); } }), { headers: { 'content-length': '4000' } });
  const answers = { ok: async (u) => (u.endsWith('.bin') ? body() : new Response('{}')), down: async () => { throw new TypeError('Failed to fetch'); }, missing: async () => new Response('', { status: 404 }), slow: (u, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('Aborted')))) };
  const f = new MainFile({ caches, fetch: (...a) => answers[now](...a), base: 'https://disha.test/maps/' }), seen = [];
  let now = 'down';
  f.on('change', () => seen.push(f.share));
  assert.deepEqual([await f.get(), f.why, f.there, f.busy], [false, 'net', false, false]);
  now = 'missing'; assert.equal(await f.get(), false); assert.equal(f.why, 'net');
  now = 'ok'; caches.full = true; assert.equal(await f.get(), false); assert.equal(f.why, 'full');
  caches.full = false; seen.length = 0;
  assert.equal(await f.get(), true);
  assert.deepEqual([f.there, f.saved.bytes, f.why], [true, 4000, '']);
  assert.ok(seen.includes(0.5) && seen[seen.length - 1] === null, JSON.stringify(seen));
  assert.deepEqual([...stores.get(MAIN_STORE).keys()], ['https://disha.test/maps/offline/cities.json', 'https://disha.test/maps/offline/main-roads.bin']);
  now = 'slow'; const again = f.get(); f.cancel();
  assert.deepEqual([await again, f.there, f.why], [false, true, ''], 'an update that is stopped leaves the old one');
  await f.start(); assert.ok(f.there);
  stores.clear(); await f.start(); assert.ok(!f.there, 'the phone deleted it');
  now = 'ok'; await f.get(); await f.remove();
  assert.deepEqual([f.there, stores.has(MAIN_STORE)], [false, false]);
});
