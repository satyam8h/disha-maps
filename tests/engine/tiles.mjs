// Runs js/tiles.js inside the real map engine, because it hooks into parts of MapLibre that are not
// public. Run it whenever the engine version changes, before anything else:
//
//   node tests/engine/tiles.mjs
//
// Needs Playwright and Chrome, like tests/ui (CHROME_PATH), and the engine itself: from the address
// in index.html, or from a file named in MAPLIBRE_JS. No map server is used. Every tile is one
// plain colour that says how detailed it is, so a pixel tells what is drawn there.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { serve, ROOT } from '../ui/harness.mjs';
import { CONFIG } from '../../js/config.js';

let pw;
try { pw = await import('playwright'); } catch { pw = createRequire('/opt/npm-tools/')('playwright'); }
const chromium = pw.chromium || pw.default.chromium;

// ---- tiles of one colour ----
const crcTable = [...Array(256).keys()].map((n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
  return out;
}
function png([r, g, b], size = 256) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(size).fill(Buffer.from([r, g, b])))]);
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const colour = (z) => [20 + z * 10, 200 - z * 8, 40]; // green, more red the sharper; never the pink background
const NOTHING = [255, 0, 255];
const UNDER = [0, 0, 250]; // the layer below, which only shows in gaps

// ---- the page ----
const { url: base, close } = await serve();
const engineUrl = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/'(https:\/\/cdn[^']+maplibre-gl@)'/)[1] + CONFIG.maplibreVersion + '/dist/maplibre-gl.js';
const engine = process.env.MAPLIBRE_JS ? fs.readFileSync(process.env.MAPLIBRE_JS, 'utf8') : await (await fetch(engineUrl)).text();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 400, height: 400 } });
const net = { hold: 99, waiting: [], fail: false, log: [] };
const letGo = () => { net.hold = 99; for (const go of net.waiting.splice(0)) go(); };
await context.route('**/engine-page', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><style>html,body,#m{margin:0;height:100%}</style><div id="m"></div><script src="/engine.js"></script>' }));
await context.route('**/engine.js', (r) => r.fulfill({ contentType: 'text/javascript', body: engine }));
await context.route('https://tiles.test/**', async (r) => {
  const { pathname } = new URL(r.request().url());
  const [z, x, y] = pathname.match(/\d+/g).map(Number);
  if (pathname.startsWith('/under/')) return r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png(UNDER) }).catch(() => {});
  net.log.push(`${z}/${x}/${y}`);
  if (net.fail) return r.abort();
  if (z >= net.hold) await new Promise((go) => net.waiting.push(go));
  return r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' }, body: png(colour(z)) }).catch(() => {});
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

async function open({ center = [77.2, 28.6], zoom = 13, projection = 'mercator', under = false } = {}) {
  letGo(); net.log.length = 0; net.fail = false;
  await page.goto(`${base}/engine-page`);
  return page.evaluate(async ({ center, zoom, projection, under, levels }) => {
    const tiles = window.tiles = await import('/js/tiles.js');
    const map = window.map = new maplibregl.Map({
      container: 'm', center, zoom, fadeDuration: 0, attributionControl: false,
      style: { version: 8, projection: { type: projection }, sources: { sat: { type: 'raster', tiles: ['https://tiles.test/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19 }, under: { type: 'raster', tiles: ['https://tiles.test/under/{z}/{x}/{y}.png'], tileSize: 512, maxzoom: 2 } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ff00ff' } }, ...(under ? [{ id: 'under', type: 'raster', source: 'under', paint: { 'raster-fade-duration': 0 } }] : []), { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 200 } }] },
    });
    map.on('error', () => {});
    // what is drawn in the middle of the screen in the next frame
    window.middle = () => new Promise((done) => {
      map.once('render', () => { const gl = map.painter.context.gl, p = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); done([p[0], p[1], p[2]]); });
      map.triggerRepaint();
    });
    // the same for every frame, until the returned function is called
    window.watch = () => {
      const seen = []; const gl = map.painter.context.gl, p = new Uint8Array(4);
      const look = () => { gl.readPixels(gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); seen.push([p[0], p[1], p[2]]); };
      map.on('render', look);
      return () => { map.off('render', look); return seen; };
    };
    await new Promise((r) => map.once('style.load', r));
    const ok = tiles.keepCoarse(map, 'sat', levels);
    return under ? ok && tiles.keepCoarse(map, 'under', [0]) && tiles.drawInGaps(map, 'under', 'sat') : ok;
  }, { center, zoom, projection, under, levels: CONFIG.imagery.coarse });
}
const middle = () => page.evaluate(() => window.middle());
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 6);
async function becomes(want, what, ms = 8000) {
  const end = Date.now() + ms;
  let got;
  do { got = await middle(); if (near(got, want)) return; await page.waitForTimeout(40); } while (Date.now() < end);
  assert.fail(`${what}: expected ${want}, got ${got}`);
}
const idle = () => page.waitForFunction(() => window.map.loaded() && window.map.areTilesLoaded(), null, { timeout: 15000 });

let failed = 0, total = 0;
async function step(name, fn) {
  total++;
  try { await fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${String(e.message).split('\n').slice(0, 3).join('\n       ')}`); }
}

// ---- the checks ----
console.log(`MapLibre ${CONFIG.maplibreVersion}${process.env.MAPLIBRE_JS ? ` (${process.env.MAPLIBRE_JS})` : ''}`);
for (const projection of ['mercator', 'globe']) {
  console.log(projection);
  await step('the hooks fit this engine', async () => {
    net.hold = 14;
    assert.equal(await open({ projection }), true);
  });
  await step('while the sharp tiles are on their way, the coarse ones are there', async () => {
    net.hold = 14; // sharp here is zoom 14
    await open({ projection }); net.hold = 14;
    await page.evaluate(() => window.map.jumpTo({ center: [77.5, 28.2] }));
    await becomes(colour(11), 'coarse tile');
  });
  await step('the sharp one replaces it, and the coarse ones stay loaded', async () => {
    letGo(); await idle();
    await becomes(colour(14), 'sharp tile');
    const zooms = await page.evaluate(() => [...new Set(window.map.style.tileManagers.sat._inViewTiles.getAllTiles().map((t) => t.tileID.canonical.z))].sort((a, b) => a - b));
    for (const z of [5, 8, 11, 14]) assert.ok(zooms.includes(z), `zoom ${z} among ${zooms}`);
  });
  await step('the next place still shows the coarse tile, also after it has been faded over once', async () => {
    await page.waitForTimeout(400); // the fade over the first place is finished
    net.hold = 14;
    await page.evaluate(() => window.map.jumpTo({ center: [77.5, 28.262] })); // new sharp tiles, same coarse one
    await becomes(colour(11), 'coarse tile');
    await page.waitForTimeout(500);
    assert.ok(near(await middle(), colour(11)), 'and it stays');
  });
  await step('back at a place seen before, it is sharp from the first frame', async () => {
    letGo(); await idle(); await page.waitForTimeout(400);
    const first = await page.evaluate(() => { const p = window.middle(); window.map.jumpTo({ center: [77.5, 28.2] }); return p; });
    assert.ok(near(first, colour(14)), `first frame ${first}`);
  });
  await step('the end of a flight is loaded before the camera gets there', async () => {
    const list = await page.evaluate(({ levels }) => {
      const list = window.tiles.tilesInView({ center: [72.87, 19.07], zoom: 13, width: 400, height: 400 }, { tileSize: 256, maxzoom: 19, levels });
      window.tiles.lookAhead(window.map, 'sat', list);
      window.map.panBy([1, 0], { duration: 0 });
      return list.map((t) => `${t.z}/${t.x}/${t.y}`);
    }, { levels: CONFIG.imagery.coarse });
    await page.waitForFunction((n) => window.map.style.tileManagers.sat._inViewTiles.getAllTiles().filter((t) => t.hasData()).length > n && window.map.areTilesLoaded(), list.length, { timeout: 15000 });
    const before = net.log.length;
    const first = await page.evaluate(() => { const p = window.middle(); window.map.jumpTo({ center: [72.87, 19.07], zoom: 13 }); window.tiles.lookAhead(window.map, 'sat', []); return p; });
    assert.ok(near(first, colour(14)), `first frame ${first}`);
    await page.waitForTimeout(300);
    const late = net.log.slice(before).filter((t) => list.includes(t));
    assert.deepEqual(late, [], 'nothing of it had to be fetched on arrival');
  });
  await step('no connection: there is a gap, and the engine keeps running', async () => {
    await open({ projection, center: [10, 50] }); await idle();
    net.fail = true;
    await page.evaluate(() => window.map.jumpTo({ center: [-60, -10] }));
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.tiles.hasGap(window.map, 'sat')), true);
    assert.ok(near(await middle(), NOTHING));
  });
  await step('connection back: failed tiles come when asked for again, without moving', async () => {
    net.fail = false;
    const n = await page.evaluate(() => { const bad = window.map.style.tileManagers.sat._inViewTiles.getAllTiles().filter((t) => t.state === 'errored').map((t) => `sat/${t.tileID.key}`); return window.tiles.retryFailed(window.map, new Set(bad)).length; });
    assert.ok(n > 0);
    await becomes(colour(14), 'sharp tile');
    assert.equal(await page.evaluate(() => window.tiles.hasGap(window.map, 'sat')), false);
  });
  await step('zooming out a long way always has something to draw', async () => {
    await open({ projection, zoom: 16 }); await idle(); await page.waitForTimeout(300);
    net.hold = 6; // from here on only the coarsest level may still arrive
    const seen = await page.evaluate(() => new Promise((done) => {
      const stop = window.watch();
      window.map.once('moveend', () => done(stop()));
      window.map.easeTo({ zoom: 7, duration: 900 });
    }));
    assert.ok(seen.length > 3 && !seen.some((c) => near(c, NOTHING)), `${seen.length} frames`);
  });
  const drawn = () => page.evaluate(() => new Promise((done) => { window.map.once('render', () => done(window.map.style.tileManagers.under.getVisibleCoordinates().length)); window.map.triggerRepaint(); }));
  await step('the layer below is not drawn while there is no gap', async () => {
    assert.equal(await open({ projection, under: true }), true);
    await idle(); await page.waitForTimeout(800);
    assert.equal(await drawn(), 0);
    await becomes(colour(14), 'sharp tile');
  });
  await step('it covers a gap in the same frame the gap opens in', async () => {
    net.hold = 0; // nothing arrives any more
    const seen = await page.evaluate(() => { const stop = window.watch(); window.map.jumpTo({ center: [-60, -10] }); return new Promise((done) => setTimeout(() => done(stop()), 500)); });
    assert.ok(seen.length > 0 && seen.every((c) => near(c, UNDER)), JSON.stringify(seen));
    assert.ok(await drawn() > 0);
  });
  await step('what closes the gap fades in over it, and then it is not drawn any more', async () => {
    await page.waitForTimeout(700); // no frames are drawn while the tiles are on their way
    await page.evaluate(() => { window.stopWatching = window.watch(); });
    letGo(); await idle(); await becomes(colour(14), 'sharp tile');
    const seen = await page.evaluate(() => window.stopWatching());
    const background = seen.filter(([r]) => r > colour(14)[0] + 6); // only the pink has this much red
    assert.deepEqual(background, []);
    await page.waitForTimeout(700);
    assert.equal(await drawn(), 0);
  });
}
await step('no errors in the page', async () => assert.deepEqual(errors, []));

letGo();
await browser.close();
close();
console.log(`\n${total - failed}/${total} steps passed`);
process.exit(failed ? 1 : 0);
