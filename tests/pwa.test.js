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
