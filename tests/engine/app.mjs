// The whole app in the real map engine, with the globe on. The browser tests in tests/ui use a stand-in for the
// engine that draws no globe, and tests/engine/planet.mjs has the globe but no app: this is for what only shows
// with both. Run it when the engine version changes, or anything about the globe:
//
//   node tests/engine/app.mjs
//
// Needs the same as tests/engine/tiles.mjs. All services are made up (tests/ui/harness.mjs). Every satellite
// picture is plain green, and the ground is level.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve, open, ROOT } from '../ui/harness.mjs';
import * as fx from '../ui/fixtures.mjs';
import { png } from './png.mjs';
import { CONFIG } from '../../js/config.js';

let pw;
try { pw = await import('playwright'); } catch { pw = createRequire('/opt/npm-tools/')('playwright'); }
const chromium = pw.chromium || pw.default.chromium;
const { url: base, close } = await serve();
const cdn = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/'(https:\/\/cdn[^']+maplibre-gl@)'/)[1];
const code = {};
for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs']) code[f] = process.env.MAPLIBRE_DIR ? fs.readFileSync(path.join(process.env.MAPLIBRE_DIR, f), 'utf8') : await (await fetch(`${cdn}${CONFIG.maplibreVersion}/dist/${f}`)).text();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

const GREEN = png([40, 160, 60]), LEVEL = png([128, 0, 0]); // height 0 in the colours of the height tiles
const route = (context) => context.route((u) => /maplibre-gl(-worker)?\.mjs$/.test(u.pathname) || /openfreemap|arcgisonline|elevation-tiles/.test(u.hostname + u.pathname), (r) => {
  const { hostname, pathname } = new URL(r.request().url()), headers = { 'access-control-allow-origin': '*' };
  if (pathname.endsWith('.mjs')) return r.fulfill({ contentType: 'text/javascript', headers, body: code[pathname.split('/').pop()] });
  if (/arcgisonline/.test(hostname)) return r.fulfill({ contentType: 'image/png', headers, body: GREEN });
  if (/elevation/.test(pathname)) return r.fulfill({ contentType: 'image/png', headers, body: LEVEL });
  if (!pathname.includes('/styles/')) return r.fulfill({ status: 204, headers, body: '' });
  const style = fx.LIBERTY_STYLE();
  delete style.glyphs; delete style.sprite;
  style.sources.openmaptiles = { type: 'vector', tiles: ['https://tiles.openfreemap.org/{z}/{x}/{y}'], maxzoom: 14 };
  return r.fulfill({ contentType: 'application/json', headers, body: JSON.stringify(style) });
});

/** Opens Disha at a place, and waits until the globe has its pictures. */
async function start({ settings, center = [79, 20], zoom = 1.4, old = false, ...options } = {}) {
  const seed = { settings: { basemap: 'satellite', globe: true, theme: 'dark', ...settings }, view: { center, zoom, ts: Date.now() - (old ? 864e5 : 0) } };
  const init = `for (const [k, v] of Object.entries({ settings: ${JSON.stringify(seed.settings)}, lastview: ${JSON.stringify(seed.view)} })) if (!localStorage.getItem('disha:' + k)) localStorage.setItem('disha:' + k, JSON.stringify(v));
    window.__big = []; const put = WebGL2RenderingContext.prototype.texImage2D; // the big pictures, and how close the map was when they were made ready
    WebGL2RenderingContext.prototype.texImage2D = function (...a) { if (a[5]?.width >= 2048) __big.push(window.__disha?.map.map.getZoom()); return put.apply(this, a); };`;
  const o = await open(browser, base, { init, seedView: false, route, device: { viewport: { width: 330, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, ...options });
  await o.page.waitForFunction(() => window.__disha?.map?.map, null, { timeout: 30000 });
  await o.page.evaluate(() => {
    window.M = __disha.map.map;
    window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
    /** until the map has drawn nothing for a while */
    window.rest = async (ms = 500) => { let last = performance.now(); const t0 = last, on = () => { last = performance.now(); }; M.on('render', on); while (performance.now() - last < ms && performance.now() - t0 < 20000) await wait(40); M.off('render', on); return performance.now() - t0 < 20000; };
    window.go = async (o) => { M.easeTo({ duration: 300, ...o }); await wait(320); await rest(); };
  });
  return { ...o, see: (f, a) => o.page.evaluate(f, a), planet: () => o.page.waitForFunction(() => window.__disha.map.planet?.ready, null, { timeout: 30000 }) };
}

const serious = (errors) => errors.filter((e) => !/GL Driver Message|around a point/.test(e)); // what the engine only remarks

let failed = 0;
async function step(name, does) { try { await does(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${String(e.message).split('\n').slice(0, 5).join('\n      ')}`); } }

await step('it opens with the sunrise, turns to where you are, and prepares no big picture on the way there', async () => {
  const { see, errors, page, context } = await start({ zoom: 1.6, old: true });
  assert.ok(await see(async () => { for (let i = 0; i < 100 && !__disha.map.planet?.dawn?.from; i++) await wait(50); return !!__disha.map.planet?.dawn?.from; }), 'the sun comes up');
  await page.waitForFunction(() => M.getZoom() > 14.9 && !M.isMoving(), null, { timeout: 25000 });
  const got = await see(async () => { await rest(); return { big: __big.filter((z) => z > 4.3), waiting: __disha.map.planet.waiting.length, center: M.getCenter() }; });
  assert.deepEqual([got.big, got.waiting], [[], 0]);
  assert.ok(Math.abs(got.center.lng - fx.CENTER.lon) < 0.02);
  assert.deepEqual(serious(errors), []);
  await context.close();
});

await step('nobody touches it: nothing is drawn, in space and in the city, and a city needs no big pictures', async () => {
  for (const zoom of [1.4, 14]) {
    const { see, context } = await start({ zoom, permissions: [] });
    const n = await see(async () => { await wait(4500); await rest(); let n = 0; M.on('render', () => { n++; }); await wait(3000); return { n, big: __big.length }; });
    assert.ok(n.n <= 1, `zoom ${zoom}: ${n.n} pictures in 3 seconds`);
    assert.equal(n.big, zoom < 4 ? 4 : 0);
    await context.close();
  }
});

await step('abroad there is no fine ground: the coarser one is drawn in its place, and nobody calls it an error', async () => {
  const { see, errors, context } = await start({ settings: { basemap: 'map', globe: false }, center: [10, 46.5], zoom: 7.2, permissions: [] });
  const got = await see(async () => {
    await rest(800);
    const tm = M.style.tileManagers['disha-land'], drawn = tm.getRenderableIds().map((k) => tm._inViewTiles.getTileById(k)).filter((t) => t.hasData());
    return { zooms: [...new Set(drawn.map((t) => t.tileID.overscaledZ))], shapes: drawn.reduce((n, t) => n + Object.values(t.buckets).length, 0), errors: __disha.map.errorCount, failing: [...__disha.map.failing].filter((k) => k.startsWith('disha-land')) };
  });
  assert.deepEqual([got.zooms, got.errors, got.failing], [[5], 0, []]);
  assert.ok(got.shapes > 0);
  assert.deepEqual(serious(errors), []);
  await context.close();
});

{
  const o = await start({ permissions: [] }), { see, page } = o;
  await o.planet(); await see(() => rest());
  await step('pins round the back of Earth are not to be seen or tapped, the ones in front are', async () => {
    const got = await see(async () => {
      const { map } = __disha, look = (e) => { const c = getComputedStyle(e); return [+c.opacity, c.pointerEvents]; };
      map.setResults([{ id: 'a', name: 'Here', kind: 'cafe', lat: 20, lon: 79 }, { id: 'b', name: 'There', kind: 'cafe', lat: -10, lon: -90 }]);
      await go({ center: [79, 20.1] });
      const pins = () => [...map.markers.results.values()].map((m) => look(m.root)), first = pins();
      await go({ center: [-90, -10] }); const second = pins();
      map.setResults([]); await go({ center: [79, 20] });
      return { first, second };
    });
    assert.deepEqual([got.first[0][0], got.first[1]], [1, [0, 'none']]);
    assert.deepEqual([got.second[0], got.second[1][0]], [[0, 'none'], 1]);
  });
  await step('a finger held on empty space does nothing, on Earth it drops a pin', async () => {
    const hold = async (x, y) => { const cdp = await o.context.newCDPSession(page), send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }); await send('touchStart', [{ x, y }]); await page.waitForTimeout(750); await send('touchEnd', []); await page.waitForTimeout(400); };
    await hold(20, 150); assert.equal(await see(() => __disha.router.viewName), 'explore');
    await hold(150, 330); assert.equal(await see(() => __disha.router.viewName), 'place');
    await page.goBack(); await see(() => { M.jumpTo({ center: [79, 20], zoom: 1.4, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); return rest(); });
  });
  await step('the bar for the sun: Earth makes room, and is back in the middle afterwards, also after coming closer with it open', async () => {
    const middle = () => see(() => M.project(M.getCenter()).y);
    const at = await middle();
    await page.tap('#c-sun'); await see(() => rest()); assert.ok(await middle() < at - 40);
    await page.goBack(); await page.waitForTimeout(200); await see(() => rest()); assert.ok(Math.abs(await middle() - at) < 1);
    await page.tap('#c-sun'); await see(() => rest()); await see(() => go({ zoom: 5 })); await page.waitForTimeout(400);
    assert.equal(await page.locator('#sunbar').count(), 0);
    await see(() => go({ zoom: 1.4 })); assert.ok(Math.abs(await middle() - at) < 1);
  });
  await step('off and on again, and other looks in between: the planet is there each time', async () => {
    const got = await see(async () => {
      const set = (v) => __disha.map.setStyleOptions(v);
      for (const pause of [0, 60, 400]) for (const v of [{ globe: false }, { basemap: 'map' }, { globe: true }, { theme: 'light' }, { basemap: 'satellite' }, { theme: 'dark' }]) { set(v); await wait(pause); }
      for (let i = 0; i < 100 && !__disha.map.planet?.covers; i++) await wait(50);
      return { covers: __disha.map.planet.covers, rests: await rest() };
    });
    assert.deepEqual(got, { covers: true, rests: true });
  });
  await step('no errors', async () => assert.deepEqual(serious(o.errors), []));
  await o.context.close();
}

await step('with 3D terrain the ground is there while the planet fades into it', async () => {
  const { see, planet, context } = await start({ permissions: [], settings: { terrain3d: true } });
  await planet();
  const seen = await see(async () => {
    await wait(3500); await rest(); await go({ zoom: 2.5 }); // the engine draws the ground here, while the planet covers it
    const out = [], { gl } = M.painter.context, b = new Uint8Array(4);
    const on = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); out.push([+M.getZoom().toFixed(2), b[3], b[1]]); };
    M.on('render', on); M.easeTo({ zoom: 3.4, duration: 4000, easing: (t) => t }); await wait(4300); M.off('render', on);
    return out;
  });
  assert.ok(seen.length > 20);
  const holes = seen.filter(([, solid]) => solid < 250);
  assert.deepEqual(holes.slice(0, 3), [], `${holes.length} of ${seen.length} pictures have a hole`);
  assert.ok(seen.at(-1)[2] > 110, `the green ground at the end: ${seen.at(-1)}`);
  await context.close();
});

await browser.close();
close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
