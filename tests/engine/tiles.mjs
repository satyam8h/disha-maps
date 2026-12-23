// Runs js/tiles.js inside the real map engine, because it hooks into parts of MapLibre that are not
// public. Run it whenever the engine version changes, before anything else:
//
//   node tests/engine/tiles.mjs
//
// Needs Playwright and Chrome, like tests/ui (CHROME_PATH), and the engine itself: from the address
// in index.html, or from a folder named in MAPLIBRE_DIR. Both versions that Disha uses are tested: the
// current one, and the old one for phones that cannot run it. No map server is used. Every tile is
// one plain colour that says how detailed it is, so a pixel tells what is drawn there. First
// pictures (like satellite), then shapes and labels (like the normal map).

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

// ---- shape tiles: a square that fills the tile and a spot in its middle; both know their zoom level ----
const varint = (n) => { const out = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n & 127) | 128); return [...out, n]; };
const bytes = (field, b) => [...varint(field * 8 + 2), ...varint(b.length), ...b];
const number = (field, n) => [...varint(field * 8), ...varint(n)];
const zigzag = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
function shapeLayer(name, type, geometry, z) {
  const feature = [...bytes(2, [0, 0]), ...number(3, type), ...bytes(4, geometry.flatMap(varint))];
  return bytes(3, [...number(15, 2), ...bytes(1, Buffer.from(name)), ...bytes(2, feature), ...bytes(3, Buffer.from('z')), ...bytes(4, number(4, z)), ...number(5, 4096)]);
}
const pbf = (z) => Buffer.from([
  ...shapeLayer('land', 3, [9, zigzag(-64), zigzag(-64), 26, zigzag(4224), 0, 0, zigzag(4224), zigzag(-4224), 0, 15], z),
  ...shapeLayer('spot', 1, [9, zigzag(2048), zigzag(2048)], z),
]);

// ---- the page ----
const { url: base, close } = await serve();
const cdn = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/'(https:\/\/cdn[^']+maplibre-gl@)'/)[1];
const engineFile = async (version, name) => (process.env.MAPLIBRE_DIR ? fs.readFileSync(path.join(process.env.MAPLIBRE_DIR, name), 'utf8') : (await fetch(`${cdn}${version}/dist/${name}`)).text());
const ENGINES = {
  [CONFIG.maplibreVersion]: { files: ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs'], html: '<script type="module">import * as ml from "/engine/maplibre-gl.mjs"; window.maplibregl = ml;</script>' },
  [CONFIG.maplibreOld]: { files: ['maplibre-gl.js'], html: '<script src="/engine/maplibre-gl.js"></script>' },
};
const code = {};
for (const [version, { files }] of Object.entries(ENGINES)) for (const f of files) code[f] = await engineFile(version, f);
let engine; // the one being tested
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 400, height: 400 } });
const net = { hold: 99, waiting: [], fail: false, log: [] };
const letGo = () => { net.hold = 99; for (const go of net.waiting.splice(0)) go(); };
await context.route('**/engine-page', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><style>html,body,#m{margin:0;height:100%}</style><div id="m"></div>${ENGINES[engine].html}` }));
await context.route(/\/engine\/[\w.-]+(\?.*)?$/, (r) => r.fulfill({ contentType: 'text/javascript', body: code[new URL(r.request().url()).pathname.split('/').pop()] }));
await context.route('https://tiles.test/**', async (r) => {
  const { pathname } = new URL(r.request().url());
  const [z, x, y] = pathname.match(/\d+/g).map(Number);
  if (pathname.startsWith('/under/')) return r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png(UNDER) }).catch(() => {});
  net.log.push(`${z}/${x}/${y}`);
  if (net.fail) return r.abort();
  if (z >= net.hold) await new Promise((go) => net.waiting.push(go));
  if (pathname.endsWith('.pbf')) return r.fulfill({ contentType: 'application/x-protobuf', headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' }, body: pbf(z) }).catch(() => {});
  return r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' }, body: png(colour(z)) }).catch(() => {});
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const pictureStyle = (under) => ({
  sources: { sat: { type: 'raster', tiles: ['https://tiles.test/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19 }, under: { type: 'raster', tiles: ['https://tiles.test/under/{z}/{x}/{y}.png'], tileSize: 512, maxzoom: 2 } },
  layers: [...(under ? [{ id: 'under', type: 'raster', source: 'under', paint: { 'raster-fade-duration': 0 } }] : []), { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 200 } }],
});
const shapeStyle = () => ({
  sources: { shapes: { type: 'vector', tiles: ['https://tiles.test/shapes/{z}/{x}/{y}.pbf'], maxzoom: 14 } },
  layers: [
    { id: 'land', type: 'fill', source: 'shapes', 'source-layer': 'land', paint: { 'fill-antialias': false, 'fill-color': ['rgb', ['+', 20, ['*', 10, ['get', 'z']]], ['-', 200, ['*', 8, ['get', 'z']]], 40] } },
    { id: 'spots', type: 'symbol', source: 'shapes', 'source-layer': 'spot', layout: { 'icon-image': 'dot', 'icon-allow-overlap': true } },
  ],
});
async function start({ sources, layers }, { center = [77.2, 28.6], zoom = 13, projection = 'mercator' }) {
  letGo(); net.log.length = 0; net.fail = false;
  await page.goto(`${base}/engine-page`);
  await page.evaluate(async ({ center, zoom, projection, sources, layers }) => {
    window.tiles = await import('/js/tiles.js');
    const map = window.map = new maplibregl.Map({
      container: 'm', center, zoom, fadeDuration: 100, attributionControl: false, zoomLevelsToOverscale: undefined,
      style: { version: 8, projection: { type: projection }, sources, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ff00ff' } }, ...layers] },
    });
    map.on('error', () => {});
    const dot = () => { if (!map.hasImage('dot')) map.addImage('dot', { width: 8, height: 8, data: new Uint8Array(256).fill(255) }); };
    if (map.setMissingStyleImageResolver) map.setMissingStyleImageResolver(dot); else map.on('styleimagemissing', dot);
    // what is drawn in the next frame, near the middle of the screen (in the middle itself there can be a spot)
    window.middle = () => new Promise((done) => {
      map.once('render', () => { const gl = map.painter.context.gl, p = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth / 2 + 60, gl.drawingBufferHeight / 2 + 60, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); done([p[0], p[1], p[2]]); });
      map.triggerRepaint();
    });
    // the same for every frame, until the returned function is called
    window.watch = () => {
      const seen = []; const gl = map.painter.context.gl, p = new Uint8Array(4);
      const look = () => { gl.readPixels(gl.drawingBufferWidth / 2 + 60, gl.drawingBufferHeight / 2 + 60, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); seen.push([p[0], p[1], p[2]]); };
      map.on('render', look);
      return () => { map.off('render', look); return seen; };
    };
    await new Promise((r) => map.once('style.load', r));
  }, { center, zoom, projection, sources, layers });
}
async function open({ under = false, ...view } = {}) {
  await start(pictureStyle(under), view);
  return page.evaluate(({ under, levels }) => {
    const { map, tiles } = window;
    const ok = tiles.keepCoarse(map, 'sat', levels);
    return under ? ok && tiles.keepCoarse(map, 'under', [0]) && tiles.drawInGaps(map, 'under', 'sat') : ok;
  }, { under, levels: CONFIG.imagery.coarse });
}
async function openShapes(view, hold = 99) {
  // The middle of a zoom 14 tile and nearly that of a zoom 5 tile, so that their spots are on screen. The
  // zoom is half way between two levels, because the globe changes it a little when it moves.
  await start(shapeStyle(), { center: [73.136, 27.0493], zoom: 14.5, ...view });
  net.hold = hold;
  return page.evaluate((streets) => window.tiles.keepCoarse(window.map, 'shapes', streets.coarse, streets), CONFIG.streets);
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
for (engine of Object.keys(ENGINES)) for (const projection of ['mercator', 'globe']) {
  console.log(`MapLibre ${engine}, ${projection}`);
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
      const view = { center: [72.87, 19.07], zoom: 13, width: 400, height: 400 };
      const list = window.tiles.tilesInView(view, { tileSize: 256, maxzoom: 19, levels });
      window.tiles.lookAhead(window.map, 'sat', view);
      window.map.panBy([1, 0], { duration: 0 });
      return list.map((t) => `${t.z}/${t.x}/${t.y}`);
    }, { levels: CONFIG.imagery.coarse });
    await page.waitForFunction((n) => window.map.style.tileManagers.sat._inViewTiles.getAllTiles().filter((t) => t.hasData()).length > n && window.map.areTilesLoaded(), list.length, { timeout: 15000 });
    const before = net.log.length;
    const first = await page.evaluate(() => { const p = window.middle(); window.map.jumpTo({ center: [72.87, 19.07], zoom: 13 }); window.tiles.lookAhead(window.map, 'sat', null); return p; });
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

const inView = () => page.evaluate(() => { const tm = window.map.style.tileManagers.shapes; return { held: tm._inViewTiles.getAllTiles().map((t) => t.tileID.overscaledZ).sort((a, b) => a - b), drawn: [...new Set(tm.getRenderableIds().map((k) => tm.getTileByID(k).tileID.overscaledZ))] }; });
const spots = () => page.evaluate(() => [...new Set(window.map.queryRenderedFeatures({ layers: ['spots'] }).map((f) => f.properties.z))].sort((a, b) => a - b));
const allLoaded = () => page.evaluate(async () => { const { map, tiles } = window; const quiet = () => (map.loaded() && !map.isMoving() ? null : new Promise((r) => map.once('idle', r))); await quiet(); let n = 0; while (tiles.loadMore(map, 'shapes')) { n++; await quiet(); } return n; });
for (engine of Object.keys(ENGINES)) for (const projection of ['mercator', 'globe']) {
  console.log(`MapLibre ${engine}, ${projection}, shapes`);
  await step('the hooks fit this engine', async () => assert.equal(await openShapes({ projection }, 14), true));
  await step('one small coarse tile comes along and stands in, with its labels', async () => {
    await openShapes({ projection }, 14); // sharp here is zoom 14
    await becomes(colour(12), 'coarse tile');
    await page.waitForTimeout(300);
    const zooms = new Set(net.log.map((t) => +t.split('/')[0]));
    assert.deepEqual([...zooms].sort((a, b) => a - b), [12, 14]);
  });
  await step('the sharp ones take over, and the coarse one is not drawn any more', async () => {
    letGo(); await idle(); await becomes(colour(14), 'sharp tile'); await page.waitForTimeout(300);
    assert.deepEqual((await inView()).drawn, [14]);
  });
  await step('in quiet moments the other levels are loaded, out of sight and out of reach of a tap', async () => {
    assert.ok(await allLoaded() >= 2);
    const { held, drawn } = await inView();
    for (const z of CONFIG.streets.coarse) assert.ok(held.includes(z), `zoom ${z} among ${held}`);
    assert.deepEqual(drawn, [14]);
    assert.deepEqual(await page.evaluate(() => window.map.queryRenderedFeatures([200, 200], { layers: ['land'] }).map((f) => f.properties.z)), [14]);
    assert.deepEqual(await spots(), [14]);
    assert.ok(near(await middle(), colour(14)));
  });
  await step('a new place shows the best coarse tile from the first frame, labels too', async () => {
    net.hold = 0; // nothing arrives any more
    const seen = await page.evaluate(() => { const stop = window.watch(); window.map.panBy([1100, 0], { duration: 0 }); return new Promise((done) => setTimeout(() => done(stop()), 600)); });
    assert.ok(seen.length > 0 && seen.every((c) => near(c, colour(12))), JSON.stringify(seen.slice(0, 4)));
    await page.evaluate(() => window.map.panBy([0, 0], { duration: 0 })); await page.waitForTimeout(400);
  });
  await step('far away, where only the one tile of the whole world is there, that one stands in', async () => {
    await openShapes({ projection }); await allLoaded(); await becomes(colour(14), 'sharp tile');
    net.hold = 0;
    for (const zoom of [14.5, 12.5, 11.2]) {
      const seen = await page.evaluate((zoom) => { const stop = window.watch(); window.map.jumpTo({ center: [-60 - zoom, -10], zoom }); return new Promise((done) => setTimeout(() => done(stop()), 400)); }, zoom);
      assert.ok(seen.length > 0 && seen.every((c) => near(c, colour(0))), `zoom ${zoom} ${JSON.stringify(seen.slice(0, 4))}`);
    }
    await openShapes({ projection }); await allLoaded(); net.hold = 0;
  });
  await step('zooming out a long way always has something to draw', async () => {
    const seen = await page.evaluate(() => new Promise((done) => { const stop = window.watch(); window.map.once('moveend', () => done(stop())); window.map.easeTo({ zoom: 5.5, duration: 1200 }); }));
    assert.ok(seen.length > 3 && !seen.some((c) => near(c, NOTHING)), JSON.stringify(seen));
    assert.ok((await spots()).length > 0, 'labels of the coarse tiles');
  });
  await step('afterwards everything is sharp again, with only the sharp labels', async () => {
    letGo(); await idle(); await becomes(colour(5), 'sharp tile'); await page.waitForTimeout(400);
    assert.deepEqual(await spots(), [5]);
  });
  const land = (paint) => [{ id: 'land', type: 'fill', source: 'shapes', 'source-layer': 'land', paint: { 'fill-antialias': false, 'fill-color': paint } }];
  await step('a new look is changed in place: no download, never empty, first what is on screen', async () => {
    await openShapes({ projection }); await allLoaded(); await becomes(colour(14), 'sharp tile');
    net.log.length = 0;
    const from = shapeStyle().layers, to = [...land(['rgb', 10, ['*', 10, ['get', 'z']], 200]), { ...from[1], layout: { ...from[1].layout, visibility: 'none' } }];
    const { ok, seen, order, ready, all } = await page.evaluate(async ({ from, to }) => {
      const { map, tiles } = window; const { changeLayers, restHidden } = await import('/js/mapstyle.js');
      const tm = map.style.tileManagers.shapes, order = [];
      restHidden(map);
      map.on('sourcedata', (e) => { if (e.tile) order.push(tm.disha.onScreen.has(e.tile.tileID.key)); });
      const stop = window.watch();
      const ok = changeLayers(map, from, to); map.triggerRepaint();
      await new Promise((r) => map.once('render', r));
      const ready = [tiles.isReady(map, 'shapes')];
      while (!tiles.isReady(map, 'shapes')) await new Promise((r) => setTimeout(r, 5));
      ready.push(tiles.isReady(map, 'shapes'));
      const all = tm._inViewTiles.getAllTiles().length;
      const end = Date.now() + 8000; while (order.length < all && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
      map.triggerRepaint(); await new Promise((r) => map.once('render', r));
      return { ok, seen: stop(), order, ready, all };
    }, { from, to });
    assert.equal(ok, true);
    assert.deepEqual(ready, [false, true]);
    assert.ok(seen.every((c) => near(c, colour(14)) || near(c, [10, 140, 200])), JSON.stringify(seen));
    assert.ok(near(seen.at(-1), [10, 140, 200]));
    assert.equal(order.length, all, 'each tile once');
    assert.equal(order.lastIndexOf(true) < order.indexOf(false), true, `on screen first: ${order}`);
    assert.deepEqual(net.log, []);
    assert.deepEqual(await spots(), []);
  });
  await step('then the held tiles have the new look too, and hidden layers come back up to date', async () => {
    const from = [...land(['rgb', 10, ['*', 10, ['get', 'z']], 200])];
    net.hold = 0;
    const seen = await page.evaluate(() => new Promise((done) => { const stop = window.watch(); window.map.once('moveend', () => done(stop())); window.map.easeTo({ zoom: 9.5, duration: 800 }); }));
    assert.ok(seen.length > 3 && !seen.some((c) => near(c, NOTHING) || c[2] < 100), JSON.stringify(seen.slice(-4)));
    letGo();
    await page.evaluate(() => window.map.setLayoutProperty('land', 'visibility', 'none')); await becomes(NOTHING, 'hidden');
    await page.evaluate(async (from) => { const { changeLayers } = await import('/js/mapstyle.js'); window.map.jumpTo({ zoom: 13.5 }); changeLayers(window.map, [{ ...from[0], layout: { visibility: 'none' } }], [{ ...from[0], paint: { 'fill-antialias': false, 'fill-color': '#0000fa' } }]); }, from);
    await becomes([0, 0, 250], 'shown with a new colour');
    // and the map comes to rest: a hidden layer must not keep it drawing for ever
    await page.evaluate(() => window.map.setPaintProperty('spots', 'icon-opacity', 0.5));
    await idle(); await page.waitForTimeout(700);
    const frames = await page.evaluate(() => { let n = 0; window.map.on('render', () => { n++; }); return new Promise((r) => setTimeout(() => r(n), 500)); });
    assert.ok(frames <= 1, `${frames} frames at rest`);
  });
  await step('the globe is switched on and off in place', async () => {
    await openShapes({ projection }); await allLoaded(); await becomes(colour(14), 'sharp tile');
    net.hold = 0; net.log.length = 0;
    for (const type of ['globe', 'mercator', projection]) {
      const seen = await page.evaluate(async (type) => { const stop = window.watch(); window.map.setProjection({ type }); await new Promise((r) => setTimeout(r, 700)); return stop(); }, type);
      assert.ok(seen.every((c) => near(c, colour(14))), `${type} ${JSON.stringify(seen)}`);
    }
    letGo();
  });
  await step('no connection for a while: it all comes back, and nothing is left waiting that is not needed', async () => {
    await openShapes({ projection }); await idle();
    net.fail = true;
    await page.evaluate(() => { window.failing = new Set(); const { map } = window; map.on('error', (e) => { if (e.tile) window.failing.add(`shapes/${e.tile.tileID.key}`); }); map.jumpTo({ center: [-60.1, -10.1] }); });
    for (let i = 0; i < 4; i++) { await page.waitForTimeout(250); await page.evaluate(() => window.map.panBy([1, 0], { duration: 0 })); } // the engine tries coarser ones instead
    assert.ok(await page.evaluate(() => window.failing.size > 3));
    net.fail = false;
    const left = await page.evaluate(async () => {
      const { map, tiles } = window;
      const asked = tiles.retryFailed(map, window.failing);
      const wait = new Set(asked);
      map.on('sourcedata', (e) => { if (e.tile) wait.delete(`shapes/${e.tile.tileID.key}`); });
      await new Promise((r) => setTimeout(r, 1500));
      return { asked: asked.length, wait: [...wait] };
    });
    assert.ok(left.asked > 0);
    assert.deepEqual(left.wait, []);
    await becomes(colour(14), 'sharp tile');
  });
  await step('a flight only loads where it is going, and arrives at a sharp map', async () => {
    await openShapes({ projection }); await allLoaded();
    net.log.length = 0;
    const { first, ahead } = await page.evaluate(async ({ levels }) => {
      const { map, tiles } = window; const view = { center: [72.87, 19.07], zoom: 13.5, width: 400, height: 400 };
      const ahead = tiles.tilesInView(view, { tileSize: 512, maxzoom: 14, levels, overscale: true }).map((t) => `${t.z}/${t.x}/${t.y}`);
      const end = new Promise((r) => map.once('moveend', r));
      map.flyTo({ center: view.center, zoom: view.zoom, duration: 2000 }); tiles.lookAhead(map, 'shapes', view);
      await end; const first = window.middle(); tiles.lookAhead(map, 'shapes', null); return { first: await first, ahead };
    }, { levels: CONFIG.streets.coarse });
    assert.ok(near(first, colour(13)), `on arrival ${first}`);
    const onTheWay = net.log.filter((t) => !ahead.includes(t) && +t.split('/')[0] > 0);
    assert.ok(onTheWay.length <= 4, `on the way: ${onTheWay}`); // the first and last frame may still ask for a neighbour
  });
}
await step('no errors in the page', async () => assert.deepEqual(errors, []));

letGo();
await browser.close();
close();
console.log(`\n${total - failed}/${total} steps passed`);
process.exit(failed ? 1 : 0);
