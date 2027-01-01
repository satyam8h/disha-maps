import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OfflineMaps, Sizes, RULES, boxTiles, countTiles, roadTiles, tilesOf, blockBox, partsOf, tooLong } from '../js/offline.js';
import { findCities } from '../js/ui/views/offline.js';
import { packTrip, unpackTrip, tripMap } from '../js/savedtrip.js';
import { Connection } from '../js/connection.js';
import { loadPoints, pointFiles, forgetRoadAlerts } from '../js/roadalerts.js';
import { parseValhalla } from '../js/routing.js';
import { applyLive } from '../js/livetimes.js';
import { NavSession, Simulator } from '../js/navigation.js';
import { encodePolyline, decodePolyline } from '../js/geo.js';
import { getJSON, setJSON } from '../js/storage.js';
import { isAbort } from '../js/net.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const JAIPUR = [75.66, 26.76, 75.92, 27.02];
const keys = (tiles) => tiles.map((t) => t.join('/'));
const nap = (ms = 0) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => setJSON('offline', []));

// ---- which tiles ----

test('a box: every tile that touches it, from the whole world down, each once', () => {
  const tiles = boxTiles(JAIPUR);
  assert.equal(tiles.length, 282); // (counted on the real map before this was built)
  assert.equal(countTiles(JAIPUR), 282);
  assert.equal(new Set(keys(tiles)).size, 282);
  assert.deepEqual(tiles[0], [0, 0, 0]);
  assert.ok(tiles.every(([z], i) => !i || z >= tiles[i - 1][0]), 'coarse ones first');
  assert.ok(tiles.some(([z, x, y]) => z === 14 && x === 11643 && y === 6919), 'the middle of Jaipur');
});

test('a block of squares and its box mean the same tiles', () => {
  const box = blockBox(11635, 6913, 14, 15);
  const sharp = boxTiles(box).filter(([z]) => z === 14);
  assert.equal(sharp.length, 14 * 15);
  assert.deepEqual([Math.min(...sharp.map((t) => t[1])), Math.min(...sharp.map((t) => t[2])), Math.max(...sharp.map((t) => t[1])), Math.max(...sharp.map((t) => t[2]))], [11635, 6913, 11648, 6927]);
});

test('a road: the squares it goes through, all around them, and everything above', () => {
  const line = [[75.7873, 26.9124], [75.2, 26.7], [74.6399, 26.4499]];
  const tiles = new Set(keys(roadTiles(line)));
  const at = (lon, lat, z = 14) => [Math.floor(((lon + 180) / 360) * 2 ** z), Math.floor((0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * 2 ** z)];
  for (let k = 0; k < 2; k++) for (let i = 0; i <= 500; i++) {
    const lon = line[k][0] + ((line[k + 1][0] - line[k][0]) * i) / 500, lat = line[k][1] + ((line[k + 1][1] - line[k][1]) * i) / 500, [x, y] = at(lon, lat);
    assert.ok(tiles.has(`14/${x}/${y}`));
    // (where it only cuts a corner, what lies beyond is not needed)
    if ([[0.003, 0], [-0.003, 0], [0, 0.003], [0, -0.003]].some(([a, b]) => String(at(lon + a, lat + b)) !== String([x, y]))) continue;
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) assert.ok(tiles.has(`14/${x + dx}/${y + dy}`));
  }
  for (const id of tiles) { const [z, x, y] = id.split('/').map(Number); if (z) assert.ok(tiles.has(`${z - 1}/${x >> 1}/${y >> 1}`), `what is above ${id}`); }
  assert.ok(tiles.size < 700, `${tiles.size}: a strip, not the box around it`);
  // more around the places where someone arrives
  const [x, y] = at(74.6399, 26.4499);
  assert.ok(!tiles.has(`14/${x - 2}/${y + 2}`));
  assert.ok(keys(roadTiles(line, [[74.6399, 26.4499]])).includes(`14/${x - 2}/${y + 2}`));
});

test('one download is 3,000 tiles and 50 MB at most, and a trip may take two', () => {
  assert.deepEqual(RULES, { atOnce: 4, tiles: 3000, bytes: 50e6 }); // openfreemap.org/tos
  assert.equal(partsOf(3000, 49), 1);
  assert.equal(partsOf(3001, 20), 2);
  assert.equal(partsOf(1000, 51), 2);
  assert.equal(tooLong(6000, 90), false);
  assert.equal(tooLong(6001, 20), true);
});

// ---- the lists that come with the app ----

const data = (f) => JSON.parse(fs.readFileSync(path.join(root, 'offline', f), 'utf8'));
const sizes = new Sizes(data('sizes.json'));

test('sizes: about right for a city and for the country, and unknown far away', () => {
  const about = (box) => sizes.of(boxTiles(box));
  assert.ok(Math.abs(about(JAIPUR) - 8.2) < 1.2, `Jaipur ${about(JAIPUR)}`); // measured: 6.69 MB of map, 1.7 of places
  assert.ok(about([76.84, 28.30, 77.58, 28.88]) > 34 && about([76.84, 28.30, 77.58, 28.88]) < 48, 'Delhi and around it: 32 MB of map, 8 to 9 MB of places');
  assert.ok(sizes.placesOf(boxTiles(JAIPUR)) > 0.8 && sizes.placesOf(boxTiles(JAIPUR)) < 2.5, `places in Jaipur ${sizes.placesOf(boxTiles(JAIPUR))}`);
  assert.ok(about([75.1, 27.5, 75.2, 27.6]) < 4);
  assert.equal(about([2.2, 48.8, 2.4, 48.9]), null, 'Paris is not in the table');
});

test('the city list: every entry can be saved in one download, has a Hindi name and a believable size', () => {
  const { states, cities, map } = data('cities.json');
  assert.match(map, /^20\d{6}$/);
  assert.ok(cities.length > 800, `${cities.length}`);
  const seen = new Set();
  for (const [name, hi, state, x, y, w, h, mb] of cities) {
    assert.ok(name && /[ऀ-ॿ]/.test(hi), `${name} ${hi}`);
    assert.ok(state === -1 || states[state], name);
    const id = `${name}|${state}`;
    assert.ok(!seen.has(id), `${name} is there twice`);
    seen.add(id);
    const box = blockBox(x, y, w, h);
    assert.ok(box[0] > 68 && box[1] > 6 && box[2] < 97.6 && box[3] < 37.6, `${name} is in India`);
    assert.ok(countTiles(box) <= RULES.tiles && mb * 1e6 < RULES.bytes * 0.8, `${name}: ${countTiles(box)} tiles, ${mb} MB`);
    const about = sizes.of(boxTiles(box));
    assert.ok(about / mb > 0.6 && about / mb < 1.6, `${name}: ${mb} MB in the list, ${about.toFixed(1)} by the table`);
  }
  assert.equal(cities[0][0], 'Delhi');
  for (const name of ['Jaipur', 'Sikar', 'Leh', 'Manali', 'Itanagar', 'Port Blair', 'Goa']) assert.ok(cities.some((c) => c[0] === name), name);
  assert.ok(fs.statSync(path.join(root, 'offline/cities.json')).size < 90000);
});

test('finding a city: by the start of its name, old names, Hindi, or its state', () => {
  const list = data('cities.json');
  const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u093c]/g, '').replace(/\u0901/g, '\u0902').trim();
  const cities = list.cities.map(([name, hi, s, , , , , , also = '']) => ({ name, state: list.states[s] || null, words: [name, hi, ...also.split(' ')].filter(Boolean).map(plain) }));
  const first = (q) => findCities(cities, q)[0]?.name;
  assert.equal(first('jaip'), 'Jaipur');
  assert.equal(first(' BANGALORE '), 'Bengaluru');
  assert.equal(first('allahabad'), 'Prayagraj');
  assert.equal(first('जयपुर'), 'Jaipur');
  assert.equal(first('रांची'), 'Ranchi', 'the list writes राँची');
  assert.equal(first('gurgaon'), 'Gurugram');
  assert.ok(findCities(cities, 'rajasthan').length > 25);
  assert.deepEqual(findCities(cities, 'qqq'), []);
  assert.deepEqual(findCities(cities, '  '), []);
});

// ---- saving, with a made-up network and store ----

const V1 = '20261220_080001_pt', V2 = '20261227_080001_pt';
const PLANET = 'https://tiles.openfreemap.org/planet';
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const urlOf = (r) => (typeof r === 'string' ? new URL(r).href : r.url);

function fakeCaches({ full = () => false } = {}) {
  const stores = {};
  return {
    stores,
    open: async (name) => {
      const at = () => (stores[name] ||= new Map());
      at();
      return {
        match: async (r) => at().get(urlOf(r))?.clone(),
        put: async (r, res) => {
          if (full(name, urlOf(r))) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
          const copy = new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
          await nap();
          at().set(urlOf(r), copy);
        },
        keys: async () => [...at().keys()].map((url) => ({ url })),
        delete: async (r) => at().delete(urlOf(r)),
      };
    },
    keys: async () => Object.keys(stores),
    delete: async (name) => { const had = name in stores; delete stores[name]; return had; },
    match: async (r) => Object.values(stores).map((s) => s.get(urlOf(r))).find(Boolean)?.clone(),
  };
}

/** A map service that counts. `answer` may fail (null: no connection) or change an answer. */
function world({ version = V1, answer = () => undefined, ...rest } = {}) {
  const w = { version, answer, asked: [], now: 0, most: 0, line: 'wifi', waits: [] };
  const own = (url) => {
    if (url === PLANET) return JSON.stringify({ tiles: [`${PLANET}/${w.version}/{z}/{x}/{y}.pbf`] });
    if (url === STYLE) return JSON.stringify({ sprite: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm', glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf' });
    return `${url} of ${w.version}`;
  };
  w.caches = fakeCaches(rest);
  w.fetch = async (url, { cache, signal } = {}) => {
    assert.equal(cache, 'no-store', 'the sign for the service worker');
    if (signal?.aborted) throw signal.reason;
    w.now++; w.most = Math.max(w.most, w.now);
    try {
      await new Promise((ok, no) => { const t = setTimeout(ok, 1); signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true }); });
      w.asked.push(url);
      const say = w.answer(url, w);
      if (say === null) throw new TypeError('Failed to fetch');
      return say instanceof Response ? say : new Response(say ?? own(url));
    } finally { w.now--; }
  };
  w.open = () => new OfflineMaps({ caches: w.caches, fetch: w.fetch, wait: async (ms, signal) => { w.waits.push(ms); if (signal?.aborted) throw signal.reason; }, locks: null, line: () => w.line, points: async () => ['https://alerts.test/index.json', 'https://alerts.test/7_2.json'], dense: true });
  w.tiles = () => w.asked.filter((u) => /planet.*\.pbf$/.test(u));
  return w;
}
const TOWN = { kind: 'city', key: 'city:Town', name: 'Town', box: [75.70, 26.88, 75.79, 26.95], mb: 3 };
const count = countTiles(TOWN.box);
const settled = async (maps) => { while (maps.running) { await maps.running; await nap(); } };
const quiet = async (fn) => { const { warn } = console; console.warn = () => {}; try { return await fn(); } finally { console.warn = warn; } };

test('a map is saved whole: tiles by their place, the style, icons and letters; at most 4 requests at a time', async () => {
  const w = world(), maps = w.open(), told = [];
  Object.assign(maps.env, { letters: ['https://disha.test/fonts/anek/latin-m.woff2'], land: async (tiles) => { assert.equal(tiles.length, count); return ['https://disha.test/land/3/5/3.pbf']; } });
  maps.on('saved', (m) => told.push(m.name));
  const id = await maps.save(TOWN);
  assert.equal(maps.find(id).count, count);
  await settled(maps);
  const m = maps.find(id);
  assert.deepEqual(told, ['Town']);
  assert.equal(m.job, undefined);
  assert.equal(m.ver, V1);
  assert.ok(Date.now() - m.at < 5000);
  assert.ok(w.most <= 4 && w.most > 1, `${w.most} at once`);
  assert.equal(w.tiles().length, count);
  const store = w.caches.stores[m.store];
  assert.equal(store.size, count + 1);
  const [z, x, y] = boxTiles(TOWN.box).at(-1);
  const tile = store.get(`${PLANET}/${z}/${x}/${y}.pbf`);
  assert.equal(tile.headers.get('x-disha-map'), V1);
  assert.equal(await tile.clone().text(), `${PLANET}/${V1}/${z}/${x}/${y}.pbf of ${V1}`);
  assert.equal(m.bytes, [...await Promise.all([...store.values()].map(async (r) => (await r.clone().arrayBuffer()).byteLength))].reduce((a, b) => a + b, 0));
  const look = [...w.caches.stores['area-look'].keys()];
  assert.ok(look.includes(STYLE) && look.includes(PLANET));
  assert.ok(look.includes('https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.png'));
  assert.ok(look.includes('https://disha.test/fonts/anek/latin-m.woff2'), look.join(' '));
  assert.ok(store.has('https://disha.test/land/3/5/3.pbf'), 'the ground under it');
  assert.ok(m.store.startsWith('area-') && !m.store.startsWith('disha-'), 'an app update must not take it for one of its own old stores');
  // and it is in the list that outlives this page
  assert.deepEqual(getJSON('offline').map((q) => [q.id, q.name, q.store]), [[id, 'Town', m.store]]);
});

test('tiles that are on the phone already, in this version, are not downloaded again', async () => {
  const w = world(), [z, x, y] = boxTiles(TOWN.box).at(-1);
  const seen = await w.caches.open('disha-tiles-1');
  await seen.put(`${PLANET}/${z}/${x}/${y}.pbf`, new Response('seen', { headers: { 'x-disha-map': V1 } }));
  await seen.put(`${PLANET}/${z}/${x - 1}/${y}.pbf`, new Response('old', { headers: { 'x-disha-map': '20261213_080001_pt' } }));
  const maps = w.open();
  await maps.save(TOWN);
  await settled(maps);
  assert.equal(w.tiles().length, count - 1);
  await maps.save({ ...TOWN, key: 'city:Next', name: 'Next', box: [75.72, 26.88, 75.79, 26.95] });
  await settled(maps);
  assert.ok(w.tiles().length <= count, 'the next town lies in the first one');
  assert.equal(maps.maps.filter((m) => m.store).length, 2);
});

test('the connection goes: it waits, tries again, stops, and later goes on where it was', async () => {
  let down = false;
  const w = world({ answer: (url, me) => { if (/14\//.test(url) && me.tiles().length > 20) down = true; return down ? null : undefined; } });
  const maps = w.open(), stopped = [];
  maps.on('stopped', (m) => stopped.push(m.job.why));
  const id = await maps.save(TOWN);
  await settled(maps);
  const { job } = maps.find(id);
  assert.deepEqual([job.go, job.why, stopped], [false, 'net', ['net']]);
  assert.ok(job.got > 10 && job.got < count);
  assert.deepEqual(w.waits.slice(0, 1), [1000], 'with a pause between two tries');
  // Disha is closed and opened again, with internet
  down = false; w.answer = () => undefined;
  const before = w.tiles().length, there = w.caches.stores[job.store].size;
  const later = w.open();
  assert.deepEqual(await later.start(), []);
  await settled(later);
  assert.ok(later.find(id).store);
  assert.equal(w.tiles().length - before, count - there, 'only what was missing');
});

test('one short hiccup is not worth a word', async () => {
  let n = 0;
  const w = world({ answer: (url) => (/14\//.test(url) && ++n === 7 ? null : /14\//.test(url) && n === 12 ? new Response('', { status: 503 }) : undefined) });
  const maps = w.open(), stopped = [];
  maps.on('stopped', (m) => stopped.push(m));
  const id = await maps.save(TOWN);
  await settled(maps);
  assert.ok(maps.find(id).store);
  assert.deepEqual(stopped, []);
});

test('begun on Wi-Fi, it does not go on by itself with mobile data', async () => {
  const w = world({ answer: () => null });
  const maps = w.open();
  const id = await maps.save(TOWN);
  await settled(maps);
  w.answer = () => undefined;
  w.line = 'cellular';
  maps.back();
  await settled(maps);
  assert.deepEqual([maps.find(id).job.go, maps.find(id).job.why], [false, 'cell']);
  const again = w.open();
  await again.start(); // also not when Disha opens
  await settled(again);
  assert.equal(again.find(id).job.why, 'cell');
  again.go(id); // but when someone says so
  await settled(again);
  assert.ok(again.find(id).store);
});

test('pause, go on, cancel and delete', async () => {
  const w = world(), maps = w.open();
  const id = await maps.save(TOWN);
  while ((maps.find(id).job?.got || 0) < 15) await nap(1);
  maps.pause(id);
  await settled(maps);
  const { job } = maps.find(id);
  assert.deepEqual([job.go, job.why], [false, 'user']);
  maps.back();
  await settled(maps);
  assert.equal(maps.find(id).job.why, 'user', 'a pause lasts until someone ends it');
  maps.go(id); maps.pause(id); maps.go(id); // (quick fingers)
  await settled(maps);
  assert.ok(maps.find(id).store, 'complete');
  const other = await maps.save({ ...TOWN, key: 'city:Other', name: 'Other', box: [80.1, 20.1, 80.2, 20.2] });
  while ((maps.find(other).job?.got || 0) < 5) await nap(1);
  const { store } = maps.find(other).job;
  await maps.cancel(other);
  assert.equal(maps.find(other), null);
  await nap(20);
  assert.ok(!(store in w.caches.stores), 'and no late tile brings it back');
  assert.ok('area-look' in w.caches.stores);
  await maps.remove(id);
  assert.deepEqual(Object.keys(w.caches.stores), []);
  assert.deepEqual(getJSON('offline'), []);
});

test('several maps are loaded one after the other', async () => {
  const w = world(), maps = w.open(), order = [];
  maps.on('saved', (m) => order.push(m.name));
  await maps.save(TOWN);
  await maps.save({ ...TOWN, key: 'b', name: 'Second', box: [80.1, 20.1, 80.15, 20.15] });
  await maps.save({ ...TOWN, key: 'c', name: 'Third', box: [77.1, 15.1, 77.15, 15.15] });
  await settled(maps);
  assert.equal(order.length, 3);
  assert.equal(order[0], 'Town');
  assert.ok(w.most <= 4, 'also with three maps waiting');
});

test('after 3,000 tiles it waits for a person to go on', async () => {
  const w = world(), maps = w.open(), stopped = [];
  maps.on('stopped', (m) => stopped.push(m.job.why));
  const line = encodePolyline([[72.8, 19.1], [77.2, 28.6]], 5); // Mumbai to Delhi, as the crow flies
  assert.ok(tilesOf({ line, spots: [] }).length > 3000);
  const id = await maps.save({ kind: 'trip', key: 'trip:x', name: 'Delhi', line, spots: [], trip: { v: 1 } });
  await settled(maps);
  assert.deepEqual(stopped, ['part']);
  assert.equal(w.tiles().length, 3000);
  maps.back();
  await settled(maps);
  assert.equal(w.tiles().length, 3000, 'nothing by itself');
  maps.go(id);
  await settled(maps);
  assert.ok(maps.find(id).store);
  assert.equal(w.tiles().length, maps.find(id).count);
});

test('an update: the old map works until the new one is complete', async () => {
  const w = world(), maps = w.open();
  const id = await maps.save(TOWN);
  await settled(maps);
  const old = maps.find(id).store;
  w.version = V2;
  maps.again(id);
  while ((maps.find(id).job?.got || 0) < 10) await nap(1);
  assert.equal(maps.find(id).store, old);
  assert.equal(w.caches.stores[old].size, count);
  await maps.cancel(id); // changed my mind
  assert.deepEqual([maps.find(id).store, maps.find(id).ver, maps.find(id).job], [old, V1, undefined]);
  maps.again(id);
  await settled(maps);
  const m = maps.find(id);
  assert.notEqual(m.store, old);
  assert.equal(m.ver, V2);
  assert.ok(!(old in w.caches.stores));
  assert.equal(Object.keys(w.caches.stores).filter((n) => /^area-(?!look)/.test(n)).length, 1);
});

test('a full phone: it stops, keeps what it has, and says why', async () => {
  let room = 30;
  const w = world({ full: (name) => name !== 'area-look' && room-- <= 0 }), maps = w.open();
  const id = await quiet(async () => { const n = await maps.save(TOWN); await settled(maps); return n; });
  assert.deepEqual([maps.find(id).job.go, maps.find(id).job.why], [false, 'full']);
  room = 1e9;
  maps.go(id);
  await settled(maps);
  assert.ok(maps.find(id).store);
});

test('the phone deleted a map: Disha notices when it opens, and can save it again', async () => {
  const w = world(), maps = w.open();
  const id = await maps.save(TOWN);
  await settled(maps);
  for (const name of Object.keys(w.caches.stores)) delete w.caches.stores[name];
  await (await w.caches.open('area-orphan')).put('https://x.test/', new Response('left over'));
  await (await w.caches.open('disha-tiles-1')).put('https://x.test/', new Response('not ours'));
  const later = w.open(), before = w.tiles().length;
  assert.deepEqual((await later.start()).map((m) => m.name), ['Town']);
  await settled(later);
  assert.equal(w.tiles().length, before, 'it only says so');
  assert.deepEqual(Object.keys(w.caches.stores), ['disha-tiles-1'], 'and clears what belongs to nothing');
  assert.deepEqual(await w.open().start(), [], 'once');
  later.again(id);
  await settled(later);
  assert.ok(later.find(id).store && !later.find(id).lost);
});

test('open sea has no tile, and that is fine; no map at all is not', async () => {
  const none = new Response('', { status: 404 });
  const w = world({ answer: (url) => (/\/14\//.test(url) && !/fonts/.test(url) ? none.clone() : undefined) }), maps = w.open();
  const id = await maps.save(TOWN);
  await settled(maps);
  assert.equal(w.caches.stores[maps.find(id).store].size, count);
  const broken = world({ answer: (url) => (/planet\/.*pbf/.test(url) ? none.clone() : undefined) }), other = broken.open();
  const bad = await other.save({ ...TOWN, key: 'z' });
  await settled(other);
  assert.equal(other.find(bad).job.why, 'busy');
  assert.ok(broken.tiles().length <= 4, 'and it gives up at once');
});

test('two pages of Disha: the second one takes over the list of the first', async () => {
  const w = world(), one = w.open(), two = w.open();
  const id = await one.save(TOWN);
  await settled(one);
  assert.equal(two.find(id), null);
  two.sync(); // (the browser tells the page that the list has changed)
  assert.ok(two.find(id).store);
});

// ---- trips ----

const lat = 28.6139, pts = Array.from({ length: 60 }, (_, i) => [77.2 + i * 0.002, lat + (i > 30 ? (i - 30) * 0.002 : 0)]);
const makeRoute = () => parseValhalla({ trip: { summary: { time: 700, length: 12, has_toll: true }, legs: [{ shape: encodePolyline(pts, 6), maneuvers: [
  { type: 2, instruction: 'Drive east on Ring Road.', verbal_pre_transition_instruction: 'Drive east on Ring Road.', street_names: ['Ring Road'], length: 6, time: 300, begin_shape_index: 0 },
  { type: 15, instruction: 'Turn left onto Park Street.', verbal_transition_alert_instruction: 'Turn left onto Park Street.', street_names: ['Park Street'], length: 6, time: 400, begin_shape_index: 30 },
  { type: 4, instruction: 'You have arrived.', length: 0, time: 0, begin_shape_index: 59 },
] }] } }, { mode: 'drive' })[0];
const stops = [{ isMe: true, lat, lon: 77.2, name: 'Your location' }, { lat: pts[59][1], lon: pts[59][0], name: 'India Gate', kind: 'attraction', tags: { a: 1 } }];

test('a saved route comes back as it was, without the traffic and limits of that moment', () => {
  const route = makeRoute();
  const usual = route.duration;
  applyLive(route, { seconds: 1400, delay: 700, length: route.distance, coords: route.coords, progress: [[0, 0], [route.distance, 1400]], limits: [{ a: 0, b: 30, kmh: 50 }] });
  assert.notEqual(route.duration, usual);
  const back = unpackTrip(JSON.parse(JSON.stringify(packTrip({ route, waypoints: stops, mode: 'drive' }))));
  assert.deepEqual(back.route.coords, decodePolyline(encodePolyline(route.coords, 6), 6));
  assert.equal(Math.round(back.route.duration), 700);
  assert.deepEqual([back.route.live, back.route.limits], [undefined, undefined]);
  assert.deepEqual([back.route.distance, back.route.via, back.route.hasToll], [route.distance, route.via, true]);
  assert.deepEqual(back.route.steps.map((s) => [s.text, s.icon, Math.round(s.startAlong)]), route.steps.map((s) => [s.text, s.icon, Math.round(s.startAlong)]));
  assert.deepEqual([back.mode, back.waypoints[0].isMe, back.waypoints[1].name, back.waypoints[1].tags], ['drive', true, 'India Gate', undefined]);
  // and it can be driven
  const nav = new NavSession(back.route, { mode: 'drive' }), sim = new Simulator(back.route, { mode: 'drive' });
  const said = [];
  let st;
  for (let i = 0; i < 4000 && !st?.arrived; i++) { st = nav.update(sim.tick(1000)); said.push(...st.prompts.map((p) => p.text)); }
  assert.ok(st.arrived && said.some((s) => /turn left onto Park Street/i.test(s)), said.join(' | '));
  for (const junk of [null, {}, { v: 2 }, { v: 1, route: {} }, { v: 1, route: { shape: '??', steps: [{}] }, waypoints: stops }]) assert.equal(unpackTrip(junk), null);
});

test('a trip is saved with its route and the crossings on the way, and an update keeps both', async () => {
  const w = world(), maps = w.open(), route = makeRoute();
  const what = tripMap({ route, waypoints: stops, mode: 'drive' });
  assert.deepEqual([what.name, what.from, what.kind], ['India Gate', '', 'trip']);
  const id = await maps.save({ ...what, trip: packTrip({ route, waypoints: stops, mode: 'drive' }) });
  assert.equal((await maps.trip(id)).route.steps.length, 3, 'at once, not only when the map is complete');
  await settled(maps);
  const store = w.caches.stores[maps.find(id).store];
  assert.ok(store.has('https://alerts.test/7_2.json'));
  assert.equal(maps.maps[0].trip, undefined, 'the route is not in the small list');
  w.version = V2;
  maps.again(id);
  await settled(maps);
  assert.equal(maps.find(id).ver, V2);
  assert.equal((await maps.trip(id)).waypoints[1].name, 'India Gate');
  // the same trip again takes the place of the first
  assert.equal(await maps.save({ ...tripMap({ route, waypoints: stops, mode: 'drive' }), trip: packTrip({ route, waypoints: stops, mode: 'drive' }) }), id);
  await settled(maps);
  assert.equal(maps.maps.length, 1);
});

test('road alerts come from the saved copy when there is no internet', async () => {
  const line = [[77.2, 28.6], [77.3, 28.6]];
  const { fetch: real, caches: had } = globalThis;
  const w = fakeCaches();
  const base = 'https://satyam8h.github.io/disha-live-data/places/v1/alerts/';
  const answers = { [`${base}index.json`]: { v: 1, size: 1, squares: '77_28' }, [`${base}77_28.json`]: { x: [2860000, 7725000] } };
  try {
    globalThis.caches = w;
    globalThis.fetch = async (url) => new Response(JSON.stringify(answers[url]));
    forgetRoadAlerts();
    assert.deepEqual(await pointFiles(line), Object.keys(answers));
    const store = await w.open('area-trip');
    for (const [url, body] of Object.entries(answers)) await store.put(url, new Response(JSON.stringify(body)));
    globalThis.fetch = async () => { throw new TypeError('no internet'); };
    forgetRoadAlerts();
    assert.deepEqual((await loadPoints(line)).x, [2860000, 7725000]);
    delete w.stores['area-trip'];
    forgetRoadAlerts();
    await assert.rejects(loadPoints(line));
  } finally { globalThis.fetch = real; if (had) globalThis.caches = had; else delete globalThis.caches; forgetRoadAlerts(); }
});

// ---- is there internet? ----

test('the browser is believed when it says there is no internet, and checked when it says there is', async () => {
  const nav = { onLine: true }, seen = [];
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
  let works = true, asked = 0;
  const c = new Connection({ nav, win, doc, every: 15, fetch: async (url, o) => { asked++; assert.deepEqual([o.method, o.cache], ['HEAD', 'no-store']); if (!works) throw new TypeError('Failed to fetch'); return new Response(null, { status: 404 }); } });
  c.on('change', (offline) => seen.push(offline));
  assert.equal(c.offline, false);
  assert.equal(await c.check(), true, 'any answer is an answer');
  works = false; // the Android app in airplane mode: onLine still says yes
  assert.equal(await c.check(), false);
  assert.equal(c.offline, true);
  await nap(40);
  assert.ok(asked >= 4, 'it keeps asking');
  works = true;
  await nap(40);
  assert.equal(c.offline, false);
  assert.deepEqual(seen, [true, false]);
  const before = asked;
  await nap(40);
  assert.equal(asked, before, 'and then stops');
  nav.onLine = false;
  win.dispatchEvent(new Event('offline'));
  assert.equal(c.offline, true);
  nav.onLine = true;
  win.dispatchEvent(new Event('online'));
  await nap(5);
  assert.equal(c.offline, false);
  assert.ok(!isAbort(null));
});
