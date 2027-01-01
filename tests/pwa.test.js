import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

function appFiles() {
  const m = swSource.match(/const APP_FILES = (\[[\s\S]*?\]);/);
  assert.ok(m, 'APP_FILES not found in sw.js');
  return vm.runInNewContext(m[1]);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(path.relative(root, p).split(path.sep).join('/'));
  }
  return out;
}

test('every file in the precache list exists', () => {
  for (const f of appFiles()) {
    if (f === './') continue;
    assert.ok(fs.existsSync(path.join(root, f)), `sw.js lists ${f} but it does not exist`);
  }
});

test('every app module is in the precache list (otherwise it breaks offline)', () => {
  const listed = new Set(appFiles());
  for (const f of walk(path.join(root, 'js')).map((x) => `js/${x.replace(/^js\//, '')}`)) {
    assert.ok(listed.has(f), `${f} is missing from APP_FILES in sw.js`);
  }
  for (const f of ['index.html', 'manifest.webmanifest', 'css/app.css']) assert.ok(listed.has(f), `${f} missing`);
});

test('the world files in the list are exactly the ones in world/, and match the map settings', async () => {
  const src = swSource.match(/const range = [\s\S]*?const WORLD_FILES = [\s\S]*?;\n/)[0];
  const listed = [...vm.runInNewContext(`${src}; WORLD_FILES`)].sort();
  const real = walk(path.join(root, 'world')).filter((f) => !f.endsWith('.md')).sort();
  const ground = ['land/index.json', 'roads/index.json', ...walk(path.join(root, 'land')).filter((f) => /^land\/[0-2]\//.test(f))], letters = ['latin-m', 'latin-s', 'latin-b', 'dev-m'].map((n) => `fonts/anek/${n}.woff2`);
  assert.deepEqual(listed, [...real, ...ground, ...letters].sort(), 'and the ground from far away, and the letters that every map needs');
  const { CONFIG } = await import('../js/config.js');
  for (const { path: p, maxzoom } of [CONFIG.world.satellite, CONFIG.world.sea]) {
    const [, dir, ext] = p.match(/^world\/([a-z]+)\/\{z\}\/\{x\}\/\{y\}\.([a-z]+)$/);
    const zooms = real.filter((f) => f.startsWith(`world/${dir}/`) && f.endsWith(`.${ext}`)).map((f) => +f.split('/')[2]);
    assert.equal(Math.max(...zooms), maxzoom);
    assert.equal(zooms.length, [...Array(maxzoom + 1).keys()].reduce((n, z) => n + 4 ** z, 0), 'no tile missing');
  }
  const bytes = listed.reduce((n, f) => n + zlib.gzipSync(fs.readFileSync(path.join(root, f))).length, 0); // (as GitHub Pages sends them)
  assert.ok(bytes < 1000 * 1024, `the world is ${Math.round(bytes / 1024)} KB; every phone downloads all of it`);
});

test('an app update keeps the saved world', () => {
  assert.match(swSource, /const WORLD = 'disha-world-\d+';/, 'its own number, not VERSION');
  assert.match(swSource, /const keep = new Set\(\[[^\]]*\bWORLD\b[^\]]*\]\)/);
});

test('the pictures of the globe are saved when they are first used, and an app update keeps them', () => {
  assert.match(swSource, /const GLOBE = 'disha-globe-\d+';/, 'its own number, not VERSION');
  assert.match(swSource, /const keep = new Set\(\[[^\]]*\bGLOBE\b[^\]]*\]\)/);
  assert.match(swSource, /pathname\.includes\('\/globe\/'\) \? cacheFirst\(request, GLOBE\)/);
});

test('satellite pictures go straight to the browser: not stored by the app, and cancelled when swiped past', async () => {
  const { CONFIG } = await import('../js/config.js');
  const hosts = vm.runInNewContext(swSource.match(/const TILE_HOSTS = (new Set\(\[[\s\S]*?\]\));/)[1]);
  assert.ok(hosts.has('tiles.openfreemap.org'));
  for (const t of CONFIG.imagery.tiles) assert.ok(!hosts.has(new URL(t.replace(/[{}]/g, '')).hostname));
});

test('manifest is valid and its icons exist', () => {
  const man = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(man.display, 'standalone');
  assert.ok(man.name && man.short_name && man.start_url);
  assert.ok(man.icons.some((i) => i.purpose === 'maskable'));
  for (const i of man.icons) assert.ok(fs.existsSync(path.join(root, i.src)), `${i.src} missing`);
});

test('index.html references only files that exist', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:href|src)="((?!https?:|#|data:)[^"]+)"/g)) {
    assert.ok(fs.existsSync(path.join(root, m[1])), `index.html references ${m[1]}`);
  }
});

test('the service worker never touches search, routing or details hosts', () => {
  for (const host of ['photon.komoot.io', 'nominatim.openstreetmap.org', 'valhalla1.openstreetmap.de', 'overpass-api.de', 'wikipedia.org']) {
    assert.ok(!swSource.includes(host), `sw.js must not mention ${host}`);
  }
});

test('sw.js VERSION is stamped for the current app files (run: node tools/stamp-sw.mjs)', async () => {
  const { appHash } = await import('../tools/stamp-sw.mjs');
  const v = swSource.match(/const VERSION = '([^']*)'/)[1];
  assert.equal(v, `h${appHash(swSource)}`, 'app files changed: run node tools/stamp-sw.mjs and commit sw.js');
});

// ---- the service worker at work, with a made-up network and store ----
function runWorker({ network, stores = {}, source = swSource }) {
  const handlers = {};
  const timers = [];
  const key = (r) => (typeof r === 'string' ? new URL(r, 'https://disha.test/').href : r.url);
  const open = async (name) => {
    const data = stores[name] ||= new Map();
    return {
      match: async (r) => data.get(key(r))?.clone(),
      put: async (r, res) => {
        const copy = new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
        data.delete(key(r)); // like the browser: saved again means last in the list
        data.set(key(r), copy);
      },
      add: async (r) => { const res = await network(new Request(key(r))); if (!res.ok) throw new Error('not ok'); data.set(key(r), res); },
      keys: async () => [...data.keys()].map((url) => ({ url })),
      delete: async (r) => data.delete(key(r)),
    };
  };
  const caches = {
    open, keys: async () => Object.keys(stores), delete: async (n) => delete stores[n],
    match: async (r, { cacheName } = {}) => (cacheName ? [stores[cacheName]] : Object.values(stores)).map((s) => s?.get(key(r))).find(Boolean)?.clone(),
  };
  const self = { addEventListener: (type, fn) => { handlers[type] = fn; }, location: new URL('https://disha.test/sw.js'), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  class Req extends Request { constructor(r, o) { super(typeof r === 'string' ? new URL(r, 'https://disha.test/').href : r, o); } }
  // Short waits (between two renewals) take no time; the long one (tidying up) is started by quiet().
  const later = (fn, ms) => { if (ms < 5000) return setTimeout(fn, 0); timers[0] = fn; return 1; };
  new Function('self', 'caches', 'fetch', 'setTimeout', 'clearTimeout', 'Request', source)(self, caches, network, later, () => { timers.length = 0; }, Req);
  const run = async (type, data) => { const kept = []; handlers[type]({ data, waitUntil: (p) => kept.push(p) }); await Promise.all(kept); };
  return {
    stores,
    /** What the page gets for this address, and a promise for the work that goes on after it. */
    ask(url, options) {
      const kept = [];
      let answer;
      handlers.fetch({ request: new Request(url, options), respondWith: (p) => { answer = p; }, waitUntil: (p) => kept.push(p) });
      return { answer, after: async () => { for (const p of kept) await p; } };
    },
    async use(url) { const { answer, after } = this.ask(url); const text = await (await answer).text(); await after(); return text; },
    install: () => run('install'),
    activate: () => run('activate'),
    tell: (data) => run('message', data),
    async quiet() { await timers[0]?.(); for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); },
    saved: (url) => Object.values(stores).some((s) => s.has(url)),
  };
}
const libraryFiles = () => [...vm.runInNewContext(swSource.match(/const MAPLIBRE = (\[[\s\S]*?\]);/)[1])];
const tile = (version, place = '14/11705/6832') => `https://tiles.openfreemap.org/planet/${version}/${place}.pbf`;
const SAVED_TILE = 'https://tiles.openfreemap.org/planet/14/11705/6832.pbf';
/** A network that answers with "<address> #<how often>", and keeps count. */
function echo({ down = () => false } = {}) {
  const asked = [];
  const network = async (r) => {
    const url = r.url || r;
    if (down(url)) throw new TypeError('no internet');
    asked.push(url);
    return new Response(`${url} #${asked.filter((u) => u === url).length}`, { headers: { 'content-encoding': 'gzip' } });
  };
  return { asked, network };
}
const TILE = 'https://tiles.openfreemap.org/planet/20261216_001001_pt/14/11705/6832.pbf';
/** A download in pieces that notices when it is stopped. */
function download(pieces, { fail = false } = {}) {
  const log = { sent: 0, stopped: false };
  const network = async (request, { signal } = {}) => {
    log.asked = (log.asked || 0) + 1;
    signal?.addEventListener('abort', () => { log.stopped = true; });
    return new Response(new ReadableStream({
      pull(out) {
        if (log.stopped) return out.error(new Error('stopped'));
        if (log.sent === pieces) return fail ? out.error(new Error('connection lost')) : out.close();
        log.sent++;
        out.enqueue(new Uint8Array([log.sent]));
      },
    }, { highWaterMark: 0 }), { headers: { 'content-type': 'application/x-protobuf', 'content-encoding': 'gzip' } });
  };
  return { log, network };
}

test('service worker: a map tile is handed on whole and saved, and then needs no network', async () => {
  const { log, network } = download(3);
  const sw = runWorker({ network });
  const first = sw.ask(TILE);
  const res = await first.answer;
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 2, 3]);
  assert.equal(res.headers.get('content-encoding'), null, 'it is unpacked already');
  await first.after();
  assert.ok(sw.saved(SAVED_TILE));
  const again = await sw.ask(TILE).answer;
  assert.deepEqual([...new Uint8Array(await again.arrayBuffer())], [1, 2, 3]);
  assert.equal(log.asked, 1);
});

test('service worker: when the map no longer wants a tile, its download stops and nothing is saved', async () => {
  const { log, network } = download(1000);
  const sw = runWorker({ network });
  const { answer, after } = sw.ask(TILE);
  const reader = (await answer).body.getReader();
  await reader.read();
  await reader.cancel();
  await after();
  assert.equal(log.stopped, true);
  assert.ok(log.sent < 10, `${log.sent} of 1000 pieces`);
  assert.equal(sw.saved(SAVED_TILE), false);
});

test('service worker: a tile that breaks off is an error for the map, and is not saved', async () => {
  const { network } = download(2, { fail: true });
  const sw = runWorker({ network });
  const { answer, after } = sw.ask(TILE);
  await assert.rejects((await answer).arrayBuffer());
  await after();
  assert.equal(sw.saved(SAVED_TILE), false);
});

test('service worker: an answer that is not a tile is passed on as it is', async () => {
  const sw = runWorker({ network: async () => new Response('gone', { status: 404 }) });
  const res = await sw.ask(TILE).answer;
  assert.equal(res.status, 404);
  assert.equal(sw.saved(SAVED_TILE), false);
});

test('an app update keeps the saved map, and brings along what the previous versions saved', async () => {
  const old = (text) => new Response(text, { headers: { 'content-encoding': 'gzip' } });
  const [LIB, ...rest] = libraryFiles();
  const stores = {
    'disha-shell-h000': new Map([['https://disha.test/js/app.js', old('old app')]]),
    'disha-map-h000': new Map([[LIB, old('the library')], ...rest.map((u) => [u, old('more of it')])]),
    'disha-tiles-h000': new Map([
      ['https://tiles.openfreemap.org/styles/liberty', old('style')],
      [tile('20261220_080001_pt'), old('newer')],
      [tile('20261213_001001_pt'), old('older')],
      [tile('20261213_001001_pt', '12/2926/1708'), old('coarse')],
      ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/1/1/1.png', old('heights')],
    ]),
  };
  let internet = true;
  const { asked, network } = echo({ down: (u) => !internet || /jsdelivr/.test(u) });
  const sw = runWorker({ network, stores });
  await sw.install();
  await sw.activate();
  assert.deepEqual(Object.keys(stores).filter((n) => /-h000$/.test(n)), [], 'the old stores are gone');
  internet = false;
  asked.length = 0;
  assert.equal(await sw.use(tile('20261220_080001_pt')), 'newer');
  assert.equal(await sw.use(tile('20261220_080001_pt', '12/2926/1708')), 'coarse');
  assert.equal(await sw.use('https://tiles.openfreemap.org/styles/liberty'), 'style');
  assert.equal(await sw.use('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/1/1/1.png'), 'heights');
  assert.equal(await sw.use(LIB), 'the library', 'also when the CDN could not be reached during the update');
  assert.deepEqual(asked, []);

  // And the update after this one, whatever its VERSION.
  internet = true;
  const next = runWorker({ network, stores, source: swSource.replace(/const VERSION = '[^']*'/, "const VERSION = 'hnext'") });
  await next.install();
  await next.activate();
  internet = false;
  assert.ok(Object.keys(stores).includes('disha-shell-hnext'));
  assert.equal(await next.use(tile('20261220_080001_pt')), 'newer');
  assert.equal(await next.use(LIB), 'the library');
});

test('the page, the settings and the service worker all mean the same versions of the map library', async () => {
  const { CONFIG } = await import('../js/config.js');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, new RegExp(`var V = '${CONFIG.maplibreVersion}', OLD = '${CONFIG.maplibreOld}';`));
  const styles = [...html.matchAll(/maplibre-gl@([\d.]+)\/dist\/maplibre-gl\.css/g)].map((m) => m[1]);
  assert.deepEqual(styles, Array(3).fill(CONFIG.maplibreVersion));
  assert.equal(swSource.match(/const MAPFILES = 'disha-map-([\d.]+)'/)[1], CONFIG.maplibreVersion, 'a new library gets a store of its own');
  const files = libraryFiles();
  for (const f of files) assert.ok(f.includes(`/maplibre-gl@${CONFIG.maplibreVersion}/dist/`), f);
  assert.deepEqual(files.map((f) => f.split('/').pop()).sort(), ['maplibre-gl-worker.mjs', 'maplibre-gl.css', 'maplibre-gl.mjs'], 'everything the page asks for');
});

test('an update is only taken together with its map library; until then the phone keeps what works', async () => {
  const stores = { 'disha-shell-h000': new Map([['https://disha.test/js/app.js', new Response('old app')]]), 'disha-map-5.24.0': new Map([['https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.js', new Response('old library')]]) };
  const before = [...Object.keys(stores)];
  const { network } = echo({ down: (u) => /jsdelivr|unpkg/.test(u) });
  const sw = runWorker({ network, stores });
  await assert.rejects(sw.install()); // so the browser throws this version away, and asks again another time
  for (const name of before) assert.equal(stores[name].size, 1, `${name} is untouched`);
});

test('the map library is saved from the second address when the first one does not answer', async () => {
  let internet = true;
  const { asked, network } = echo({ down: (u) => !internet || /jsdelivr/.test(u) });
  const sw = runWorker({ network });
  await sw.install();
  internet = false;
  for (const f of libraryFiles()) assert.match(await sw.use(f), /^https:\/\/unpkg\.com\/maplibre-gl@[\d.]+\/dist\/maplibre-gl.* #1$/);
  assert.equal(asked.filter((u) => /unpkg/.test(u)).length, libraryFiles().length);
});

test('a phone that needs the old map library has it saved after using it once', async () => {
  const { CONFIG } = await import('../js/config.js');
  const { asked, network } = echo();
  const sw = runWorker({ network });
  const url = `https://cdn.jsdelivr.net/npm/maplibre-gl@${CONFIG.maplibreOld}/dist/maplibre-gl.js`;
  await sw.use(url);
  await sw.use(url);
  assert.equal(asked.length, 1);
  // The browser hides from the service worker what a plain script tag gets, so that could not be saved.
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /createElement\('script'\);[\s\S]{0,200}s\.crossOrigin = 'anonymous';/);
});

test('a new version of the map data: the saved tile is used at once, and renewed afterwards', async () => {
  const { asked, network } = echo();
  const sw = runWorker({ network });
  const a = tile('20261213_001001_pt'), b = tile('20261220_080001_pt');
  await sw.use(a);
  assert.equal(await sw.use(b), `${a} #1`, 'no waiting');
  assert.deepEqual(asked, [a, b]);
  assert.equal(await sw.use(b), `${b} #1`, 'the new one');
  assert.equal(await sw.use(a), `${b} #1`, 'never back to an older one');
  assert.deepEqual(asked, [a, b]);
});

test('coarse tiles are renewed once a month, not every week', async () => {
  const { asked, network } = echo();
  const sw = runWorker({ network });
  const place = '8/182/106';
  await sw.use(tile('20261201_001001_pt', place));
  await sw.use(tile('20261208_001001_pt', place));
  await sw.use(tile('20261229_001001_pt', place));
  assert.equal(asked.length, 1);
  await sw.use(tile('20270105_001001_pt', place));
  assert.equal(asked.length, 2);
});

test('without internet an old tile stays, and is renewed another time', async () => {
  let down = false;
  const { network } = echo({ down: () => down });
  const sw = runWorker({ network });
  const a = tile('20261213_001001_pt'), b = tile('20261220_080001_pt');
  await sw.use(a);
  down = true;
  assert.equal(await sw.use(b), `${a} #1`);
  assert.equal(await sw.use(b), `${a} #1`);
  down = false;
  await sw.use(b);
  assert.equal(await sw.use(b), `${b} #1`);
});

test('renewing waits while the map itself is still waiting for a tile', async () => {
  let release;
  const slow = tile('20261220_080001_pt', '14/1/1');
  const { asked, network } = echo();
  const sw = runWorker({ network: async (r, o) => { if ((r.url || r) === slow) await new Promise((ok) => { release = ok; }); return network(r, o); } });
  await sw.use(tile('20261213_001001_pt'));
  const waiting = sw.use(slow);
  const { answer, after } = sw.ask(tile('20261220_080001_pt'));
  await answer;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(asked.length, 1, 'nothing extra on the line');
  release();
  await waiting;
  await after();
  assert.equal(asked.at(-1), tile('20261220_080001_pt'));
});

test('the style and the description of the map: the saved copy at once, a fresh one for next time', async () => {
  let status = 200;
  const { network } = echo();
  const sw = runWorker({ network: async (r) => (status === 200 ? network(r) : new Response('broken', { status })) });
  for (const url of ['https://tiles.openfreemap.org/styles/liberty', 'https://tiles.openfreemap.org/planet']) {
    status = 200;
    assert.equal(await sw.use(url), `${url} #1`);
    assert.equal(await sw.use(url), `${url} #1`);
    assert.equal(await sw.use(url), `${url} #2`);
    status = 503;
    assert.equal(await sw.use(url), `${url} #3`, 'a server error does not reach the map');
    assert.equal(await sw.use(url), `${url} #3`, 'and is not saved');
  }
});

test('letters are downloaded once', async () => {
  const { asked, network } = echo();
  const sw = runWorker({ network });
  const url = 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf';
  await sw.use(url);
  await sw.use(url);
  assert.equal(asked.length, 1);
});

test('the store stays within its limit, and keeps the places that are looked at often', async () => {
  const { network } = echo();
  const sw = runWorker({ network });
  const at = (i) => tile('20261220_080001_pt', `14/${i}/1`);
  const home = 'https://tiles.openfreemap.org/planet/14/0/1.pbf';
  for (let round = 0; round < 4; round++) {
    for (let i = 1; i <= 300; i++) await sw.use(at(round * 300 + i));
    await sw.use(at(0));
    await sw.quiet();
    assert.ok(sw.stores['disha-tiles-1'].size <= 700, `${sw.stores['disha-tiles-1'].size} tiles`);
    assert.ok(sw.stores['disha-tiles-1'].has(home), `home is gone after round ${round}`);
  }
  assert.ok(sw.stores['disha-tiles-1'].size > 600, 'no more thrown away than needed');
  assert.ok(!sw.saved('https://tiles.openfreemap.org/planet/14/1/1.pbf'), 'the oldest went');
  assert.ok(sw.saved('https://tiles.openfreemap.org/planet/14/1200/1.pbf'), 'the newest stayed');
});

test('a place that was looked at again outlives the ones saved after it', async () => {
  const { network } = echo();
  const sw = runWorker({ network });
  const at = (i) => tile('20261220_080001_pt', `14/${i}/1`);
  for (let i = 0; i <= 600; i++) await sw.use(at(i));
  await sw.quiet();
  await sw.use(at(0));
  await sw.quiet();
  for (let i = 601; i <= 900; i++) await sw.use(at(i));
  await sw.quiet();
  assert.ok(sw.saved('https://tiles.openfreemap.org/planet/14/0/1.pbf'));
  assert.ok(!sw.saved('https://tiles.openfreemap.org/planet/14/1/1.pbf'));
});

test('the first visit is saved afterwards, only from the map servers, and only what is missing', async () => {
  const { asked, network } = echo();
  const sw = runWorker({ network });
  await sw.use(tile('20261220_080001_pt'));
  asked.length = 0;
  const style = 'https://tiles.openfreemap.org/styles/liberty';
  await sw.tell({ keep: [tile('20261220_080001_pt'), style, 'https://example.com/search?q=home'] });
  assert.deepEqual(asked, [style]);
  await sw.tell({ something: 'else' });
  await sw.tell(null);
  assert.ok(sw.saved(style));
});

test('when the browser store does not work, the map still loads', async () => {
  const { network } = echo();
  const sw = runWorker({ network, source: `caches = { ...caches, open: async () => { throw new Error('no store'); } };${swSource}` });
  assert.match(await sw.use(TILE), /#1$/);
  assert.match(await sw.use('https://tiles.openfreemap.org/styles/liberty'), /#1$/);
});

// ---- maps that someone saved for use without internet: js/offline.js puts them there ----
test('the ground: what is saved for good first, then what was seen, then a saved map, then the network; within a limit', async () => {
  const at = (z, x, y) => `https://disha.test/land/${z}/${x}/${y}.pbf`;
  const sw = runWorker({ network: async (url) => new Response(`from the network: ${url}`), stores: { 'disha-world-1': new Map([[at(1, 0, 0), new Response('far')]]), 'area-abc': new Map([[at(9, 1, 1), new Response('saved map')]]) } });
  assert.equal(await sw.use(at(1, 0, 0)), 'far');
  assert.equal(await sw.use(at(9, 1, 1)), 'saved map');
  await sw.use(at(9, 2, 2));
  assert.ok(sw.stores['disha-land-1'].has(at(9, 2, 2)));
});

const savedTile = (text, version) => new Response(text, { headers: { 'x-disha-map': version, 'content-type': 'application/x-protobuf' } });
const withArea = (version = '20261220_080001_pt') => ({ 'area-look': new Map([['https://tiles.openfreemap.org/styles/liberty', new Response('the style')], ['https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf', new Response('letters')]]), 'area-abc': new Map([[SAVED_TILE, savedTile('saved', version)]]) });

test('a saved map works without internet, also after an app update', async () => {
  const stores = withArea();
  const { asked, network } = echo({ down: () => true });
  const sw = runWorker({ network, stores });
  assert.equal(await sw.use(tile('20261220_080001_pt')), 'saved');
  assert.equal(await sw.use('https://tiles.openfreemap.org/styles/liberty'), 'the style');
  assert.equal(await sw.use('https://tiles.openfreemap.org/fonts/Noto Sans Bold/0-255.pbf'), 'letters');
  await assert.rejects(sw.use(tile('20261220_080001_pt', '14/1/1')), 'what is not saved still needs the internet');
  const next = runWorker({ network, stores, source: swSource.replace(/const VERSION = '[^']*'/, "const VERSION = 'hnext'") });
  await next.activate();
  assert.deepEqual(Object.keys(stores).filter((n) => n.startsWith('area-')), ['area-look', 'area-abc']);
  assert.equal(await next.use(tile('20261220_080001_pt')), 'saved');
  assert.deepEqual(asked, []);
});

test('the worker only reads saved maps: an old tile is renewed in its own store, and tidying passes them by', async () => {
  const stores = withArea('20261213_001001_pt');
  const { asked, network } = echo();
  const sw = runWorker({ network, stores });
  const url = tile('20261220_080001_pt');
  assert.equal(await sw.use(url), 'saved', 'at once');
  assert.deepEqual(asked, [url]);
  assert.equal(await sw.use(url), `${url} #1`, 'the new one, from now on');
  assert.equal(await stores['area-abc'].get(SAVED_TILE).clone().text(), 'saved');
  stores['area-big'] = new Map(Array.from({ length: 2000 }, (_, i) => [`https://tiles.openfreemap.org/planet/14/${i}/1.pbf`, savedTile('x', '1')]));
  await sw.quiet();
  assert.equal(stores['area-big'].size, 2000);
});

test('a map that is being saved goes past the worker, which would keep a second copy', () => {
  const sw = runWorker({ network: echo().network });
  assert.equal(sw.ask(TILE, { cache: 'no-store' }).answer, undefined);
  assert.ok(sw.ask(TILE).answer);
});

test('"Clear all data" and the worker know the saved maps by the same name', () => {
  const pwa = fs.readFileSync(path.join(root, 'js/pwa.js'), 'utf8'), offline = fs.readFileSync(path.join(root, 'js/offline.js'), 'utf8');
  assert.match(offline, /const PREFIX = 'area-';/);
  assert.match(swSource, /startsWith\('area-'\)/);
  const named = new RegExp(pwa.match(/names\.filter\(\(n\) => \/(.+?)\/\.test/)[1]);
  for (const n of ['area-abc', 'area-look', 'disha-tiles-1', 'disha-extra-1']) assert.ok(named.test(n), n);
  for (const n of ['disha-shell-h1', 'disha-map-6.23.1', 'other-area-1']) assert.ok(!named.test(n), n);
});
