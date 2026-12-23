import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  assert.deepEqual(listed, real);
  const { CONFIG } = await import('../js/config.js');
  for (const { path: p, maxzoom } of [CONFIG.world.satellite, CONFIG.world.sea]) {
    const [, dir, ext] = p.match(/^world\/([a-z]+)\/\{z\}\/\{x\}\/\{y\}\.([a-z]+)$/);
    const zooms = real.filter((f) => f.startsWith(`world/${dir}/`) && f.endsWith(`.${ext}`)).map((f) => +f.split('/')[2]);
    assert.equal(Math.max(...zooms), maxzoom);
    assert.equal(zooms.length, [...Array(maxzoom + 1).keys()].reduce((n, z) => n + 4 ** z, 0), 'no tile missing');
  }
  const bytes = real.reduce((n, f) => n + fs.statSync(path.join(root, f)).size, 0);
  assert.ok(bytes < 400 * 1024, `the world is ${Math.round(bytes / 1024)} KB; every phone downloads all of it`);
});

test('an app update keeps the saved world', () => {
  assert.match(swSource, /const WORLD = 'disha-world-\d+';/, 'its own number, not VERSION');
  assert.match(swSource, /const keep = new Set\(\[[^\]]*\bWORLD\b[^\]]*\]\)/);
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
function runWorker({ network }) {
  const handlers = {};
  const stores = {};
  const open = async (name) => {
    const data = stores[name] ||= new Map();
    const key = (r) => (typeof r === 'string' ? r : r.url);
    return { match: async (r) => data.get(key(r))?.clone(), put: async (r, res) => { data.set(key(r), res); }, keys: async () => [...data.keys()].map((url) => ({ url })), delete: async (r) => data.delete(key(r)) };
  };
  const self = { addEventListener: (type, fn) => { handlers[type] = fn; }, location: new URL('https://disha.test/sw.js') };
  new Function('self', 'caches', 'fetch', swSource)(self, { open, keys: async () => Object.keys(stores) }, network);
  return {
    stores,
    /** What the page gets for this address, and a promise for the work that goes on after it. */
    ask(url) {
      const kept = [];
      let answer;
      handlers.fetch({ request: new Request(url), respondWith: (p) => { answer = p; }, waitUntil: (p) => kept.push(p) });
      return { answer, after: () => Promise.all(kept) };
    },
    saved: (url) => Object.values(stores).some((s) => s.has(url)),
  };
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
  assert.ok(sw.saved(TILE));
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
  assert.equal(sw.saved(TILE), false);
});

test('service worker: a tile that breaks off is an error for the map, and is not saved', async () => {
  const { network } = download(2, { fail: true });
  const sw = runWorker({ network });
  const { answer, after } = sw.ask(TILE);
  await assert.rejects((await answer).arrayBuffer());
  await after();
  assert.equal(sw.saved(TILE), false);
});

test('service worker: an answer that is not a tile is passed on as it is', async () => {
  const sw = runWorker({ network: async () => new Response('gone', { status: 404 }) });
  const res = await sw.ask(TILE).answer;
  assert.equal(res.status, 404);
  assert.equal(sw.saved(TILE), false);
});
