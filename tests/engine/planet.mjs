// Runs js/planet.js, the planet of the globe view, inside the real map engine. Run it when the engine
// version changes, or the planet:
//
//   node tests/engine/planet.mjs
//
// Needs the same as tests/engine/tiles.mjs: Playwright, Chrome, and the engine from the address in
// index.html or from the folder named in MAPLIBRE_DIR. Both versions that Disha uses are tested.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve, ROOT } from '../ui/harness.mjs';
import { CONFIG } from '../../js/config.js';

let pw;
try { pw = await import('playwright'); } catch { pw = createRequire('/opt/npm-tools/')('playwright'); }
const chromium = pw.chromium || pw.default.chromium;
const { url: base, close } = await serve();
const cdn = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/'(https:\/\/cdn[^']+maplibre-gl@)'/)[1];
const engineFile = async (version, name) => (process.env.MAPLIBRE_DIR ? fs.readFileSync(path.join(process.env.MAPLIBRE_DIR, name), 'utf8') : (await fetch(`${cdn}${version}/dist/${name}`)).text());
const ENGINES = {
  [CONFIG.maplibreVersion]: { files: ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs'], html: '<script type="module">import * as ml from "/engine/maplibre-gl.mjs"; window.maplibregl = ml;</script>' },
  [CONFIG.maplibreOld]: { files: ['maplibre-gl.js'], html: '<script src="/engine/maplibre-gl.js"></script>' },
};
const code = {};
for (const [version, { files }] of Object.entries(ENGINES)) for (const f of files) code[f] = await engineFile(version, f);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

let failed = 0;
async function step(name, does) {
  try { await does(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
}

for (const [engine, { html }] of Object.entries(ENGINES)) {
  const context = await browser.newContext({ viewport: { width: 300, height: 500 }, deviceScaleFactor: 1 });
  await context.route('**/engine-page', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><style>html,body,#m{margin:0;height:100%}</style><div id="m"></div>${html}` }));
  await context.route(/\/engine\/[\w.-]+(\?.*)?$/, (r) => r.fulfill({ contentType: 'text/javascript', body: code[new URL(r.request().url()).pathname.split('/').pop()] }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/engine-page`);
  await page.waitForFunction(() => window.maplibregl);
  await page.evaluate(async () => {
    window.P = await import('/js/planet.js');
    const line = { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[60, 20], [100, 20]] } } };
    window.map = new maplibregl.Map({
      container: 'm', center: [79, 20], zoom: 0.6, fadeDuration: 0, attributionControl: false, maxPitch: 80, canvasContextAttributes: { preserveDrawingBuffer: true },
      style: { version: 8, projection: { type: 'globe' }, sources: { line }, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#ff00ff' } }, { id: 'route', type: 'line', source: 'line', paint: { 'line-color': '#00ff00', 'line-width': 8 } }] },
    });
    await new Promise((r) => map.once('idle', r));
    window.pixels = () => { const c = map.getCanvas(), gl = c.getContext('webgl2'), out = new Uint8Array(c.width * c.height * 4); map.redraw(); gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, out); return out; };
    window.pixel = (lon, lat) => { const p = map.project([lon, lat]); const c = map.getCanvas(), all = pixels(), i = ((c.height - 1 - Math.round(p.y)) * c.width + Math.round(p.x)) * 4; return [...all.slice(i, i + 4)]; };
    window.add = async (options) => { window.planet = new P.PlanetLayer({ base: '/globe/', ...options }); map.addLayer(planet, 'route'); for (let i = 0; i < 200 && !planet.ready && !planet.failed; i++) await new Promise((r) => setTimeout(r, 50)); };
    window.quiet = async () => { for (let i = 0; i < 300; i++) { let drew = false; const on = () => { drew = true; }; map.on('render', on); await new Promise((r) => setTimeout(r, 300)); map.off('render', on); if (!drew && !planet.waiting.length) return true; } return false; };
    window.before = pixels();
  });

  await step(`${engine}: Earth in space`, async () => {
    await page.evaluate(() => add({ earth: true }));
    assert.equal(await page.evaluate(() => quiet()), true, 'the map goes quiet once the pictures are there');
    const got = await page.evaluate(() => ({ failed: planet.failed, covers: planet.covers, corner: [...pixels().slice(0, 4)], desert: pixel(20, 22), sea: pixel(65, 12), route: pixel(80, 20) }));
    assert.equal(got.failed, false);
    assert.equal(got.covers, true, 'the map under it need not be drawn');
    assert.ok(Math.max(...got.corner.slice(0, 3)) < 40 && got.corner[3] === 255, `space is dark and solid: ${got.corner}`);
    assert.ok(got.desert[0] > got.desert[2] + 20, `the Sahara is sandy: ${got.desert}`);
    assert.ok(got.sea[2] > got.sea[0] + 20, `the Arabian Sea is blue: ${got.sea}`);
    assert.ok(got.route[1] > 200 && got.route[0] < 60, `routes are drawn on top: ${got.route}`);
  });

  await step(`${engine}: lies exactly on the map, from any side`, async () => {
    const worst = await page.evaluate(() => {
      let most = 0;
      for (const view of [{ center: [79, 20], zoom: 1 }, { center: [-60, -35], zoom: 2.4, bearing: 140 }, { center: [77, 28], zoom: 4, pitch: 70, bearing: 30 }, { center: [77, 28], zoom: 8.5, pitch: 78 }, { center: [10, 60], zoom: 1.5, padding: { top: 90, bottom: 200, left: 30, right: 0 } }]) {
        map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, ...view }); map.redraw();
        const { now } = planet, c = map.getCenter(), far = 20 / 2 ** map.getZoom();
        if (!now) throw new Error(`nothing drawn at ${JSON.stringify(view)}`);
        for (const [x, y] of [[0, 0], [far, 0], [0, far / 2], [-far, -far / 2]]) {
          const at = [c.lng + x, c.lat + y], w = P.axes(at[1], at[0], 0)[2], axis = (i) => now.turn.slice(i * 3, i * 3 + 3).reduce((s, v, k) => s + v * w[k], -now.at[i]);
          const p = map.project(at), z = -axis(2);
          most = Math.max(most, Math.hypot(now.middle[0] + axis(0) / z * now.f - p.x, map.getCanvas().height - now.middle[1] - axis(1) / z * now.f - p.y));
        }
      }
      map.jumpTo({ center: [79, 20], zoom: 0.6, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      return most;
    });
    assert.ok(worst < 0.1, `off by up to ${worst.toFixed(3)} pixels`);
  });

  await step(`${engine}: turned, the stars leave trails and the light stays behind; let go, all comes to rest`, async () => {
    const got = await page.evaluate(async () => {
      const deg = (a, b) => Math.acos(Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0))) * 180 / Math.PI;
      map.jumpTo({ center: [79, 20], zoom: 0.6 }); await quiet();
      const still = pixels(), light = [...planet.sun];
      for (let i = 1; i <= 30; i++) { map.jumpTo({ center: [79 + i * 3, 20] }); planet.last = performance.now() - 16; map.redraw(); }
      const lag = deg(planet.now.sun, [-0.64, 0.46, 0.62].map((v, _, a) => v / Math.hypot(...a))), trails = JSON.stringify(planet.now.past) !== JSON.stringify(planet.now.sky);
      const went = await quiet(), rest = JSON.stringify(planet.now.past) === JSON.stringify(planet.now.sky);
      map.jumpTo({ center: [79, 20] }); const jumped = JSON.stringify(planet.now?.past) === JSON.stringify(planet.now?.sky);
      await quiet(); const again = pixels();
      return { lag, trails, went, rest, jumped, light: deg(light, planet.sun), off: still.reduce((n, v, i) => n + Math.abs(v - again[i]), 0) / still.length };
    });
    assert.ok(got.trails, 'trails while it turns');
    assert.ok(got.lag > 10 && got.lag < 24.5, `the light is ${got.lag} degrees behind`);
    assert.ok(got.went && got.rest, 'at rest the stars are round, and the map goes quiet');
    assert.ok(got.jumped, 'a jump leaves no trail');
    assert.ok(got.light < 0.1 && got.off < 0.2, `the same picture as before: ${got.light}, ${got.off}`);
  });

  await step(`${engine}: on a slow phone it is drawn coarser while it moves, in the same place, and sharp at rest`, async () => {
    const got = await page.evaluate(() => {
      const { isMoving } = map, sharp = pixels(), steps = [planet.ease(), planet.ease(), planet.ease()];
      map.isMoving = () => true;
      const coarse = pixels(), small = planet.now.small;
      map.isMoving = isMoving; planet.detail = 1;
      const again = pixels();
      planet.step = 0;
      const off = (a) => sharp.reduce((n, v, i) => n + Math.abs(v - a[i]), 0) / sharp.length;
      return { steps, small, coarse: off(coarse), again: off(again) };
    });
    assert.deepEqual(got.steps, [true, true, false], 'after that the whole map steps down');
    assert.equal(got.small, 0.5);
    assert.ok(got.coarse > 0 && got.coarse < 4, `looks the same: ${got.coarse}`);
    assert.ok(got.again < 0.5, `sharp again: ${got.again}`);
  });

  await step(`${engine}: fades into the map on the way in, and rests when only the map is seen`, async () => {
    const got = await page.evaluate(() => [1, 3, 6].map((zoom) => { map.jumpTo({ zoom }); const p = pixel(79, 21); return { earth: planet.now?.earth ?? null, covers: planet.covers, p }; }));
    assert.equal(got[0].earth, 1);
    assert.ok(got[1].earth > 0 && got[1].earth < 1 && !got[1].covers, `half way: ${JSON.stringify(got[1])}`);
    assert.deepEqual([got[2].earth, got[2].covers, got[2].p], [null, false, [255, 0, 255, 255]], 'only the map');
  });

  await step(`${engine}: the drawn map keeps its colours, with space around it`, async () => {
    const got = await page.evaluate(() => { map.jumpTo({ zoom: 0.6 }); planet.setEarth(false); return { middle: pixel(79, 26), corner: [...pixels().slice(0, 4)], covers: planet.covers }; });
    assert.equal(got.covers, false);
    assert.ok(got.middle[0] > 245 && got.middle[2] > 245, `the map in the middle: ${got.middle}`);
    assert.ok(Math.max(...got.corner.slice(0, 3)) < 40 && got.corner[3] === 255, `space: ${got.corner}`);
  });

  await step(`${engine}: says where Dhruv Tara is, in step with the map, and when it is gone`, async () => {
    const got = await page.evaluate(() => {
      let star; planet.onNorth = (at) => { star = at; };
      const see = (view) => { map.jumpTo({ center: [79, 20], zoom: 0.6, bearing: 0, pitch: 0, ...view }); map.redraw(); return star; };
      const out = { up: see({}), pole: map.project([79, 89.9]), turned: see({ bearing: 90 }), south: see({ center: [79, -60] }), close: see({ zoom: 5 }) };
      see({}); map.removeLayer(P.PLANET_ID); out.removed = star;
      return out;
    });
    assert.ok(Math.abs(got.up.x - 150) < 0.5 && got.up.y < got.pole.y - 8 && got.up.show === 1, `above the pole: ${JSON.stringify(got.up)}`);
    assert.ok(got.turned.x < 75 && Math.abs(got.turned.y - 250) < 0.5, `north is on the left: ${JSON.stringify(got.turned)}`);
    assert.deepEqual([got.south, got.close, got.removed], [null, null, null]);
    await page.evaluate(() => add({ earth: false }));
  });

  await step(`${engine}: a sunrise, once, and then exactly the usual picture`, async () => {
    const got = await page.evaluate(async () => {
      map.removeLayer(P.PLANET_ID); map.jumpTo({ center: [79, 20], zoom: 0.6, bearing: 0, pitch: 0 });
      const said = [], first = [];
      await add({ earth: true, dawn: true, onDawn: (s) => { said.push(s); if (s === 'start') setTimeout(() => first.push(planet.sun[2] !== undefined && planet.now.dawn ? 'night' : 'day')); } });
      await quiet();
      const after = pixels(), left = [!!planet.dawn, !!planet.programs.dawn];
      map.removeLayer(P.PLANET_ID); await add({ earth: true }); await quiet();
      const usual = pixels(), off = after.reduce((n, v, i) => n + Math.abs(v - usual[i]), 0) / after.length;
      map.removeLayer(P.PLANET_ID); map.jumpTo({ zoom: 5 });
      const close = []; await add({ earth: true, dawn: true, onDawn: (s) => close.push(s) }); map.jumpTo({ zoom: 2.9 }); map.redraw();
      const broken = []; map.removeLayer(P.PLANET_ID); await Promise.race([add({ earth: true, base: '/not-there/', dawn: true, onDawn: (s) => broken.push(s) }), new Promise((r) => setTimeout(r, 1500))]);
      map.removeLayer(P.PLANET_ID); map.jumpTo({ zoom: 0.6 }); await add({ earth: false });
      return { said, first, left, off, close, broken };
    });
    assert.deepEqual([got.said, got.first, got.left], [['start', 'light'], ['night'], [false, false]]);
    assert.ok(got.off < 0.2, `the usual picture: ${got.off}`);
    assert.deepEqual([got.close, got.broken], [['none'], ['none']], 'none close by, nor without pictures, and it says so');
  });

  await step(`${engine}: the real sun and today's clouds, and back`, async () => {
    const got = await page.evaluate(async () => {
      map.removeLayer(P.PLANET_ID); map.jumpTo({ center: [79, 20], zoom: 0.6, bearing: 0, pitch: 0 });
      const real = window.fetch, told = [], space = [];
      let answer = 'fresh';
      window.fetch = async (url, o) => {
        if (!/matteason/.test(url)) return real(url, o);
        if (answer === 'none') throw new TypeError('offline');
        const c = new OffscreenCanvas(2048, 1024), x = c.getContext('2d'); x.fillStyle = '#555'; x.fillRect(0, 0, 2048, 1024); x.fillStyle = '#fff'; x.fillRect(1400, 380, 60, 60); // a storm at 71° E, 18° N
        return new Response(await c.convertToBlob({ type: 'image/png' }), { headers: { 'last-modified': new Date(Date.now() - (answer === 'old' ? 40 : 2) * 36e5).toUTCString() } });
      };
      const light = (lon, lat) => { const p = pixel(lon, lat); return p[0] + p[1] + p[2]; };
      await add({ earth: true, onClouds: (c) => told.push(c && c.ok), onSpace: (s) => space.push(s) }); await quiet();
      const usual = pixels(), out = { best: light(68.6, 17.7) };
      planet.setSun(Date.UTC(2026, 11, 24, 6, 45)); await quiet(); out.noon = light(76, 14); out.storm = light(68.6, 17.7);
      planet.setSun(Date.UTC(2026, 11, 24, 18, 45)); await quiet(); out.night = light(76, 14);
      planet.setSun(null); await quiet();
      const back = pixels(); out.off = usual.reduce((n, v, i) => n + Math.abs(v - back[i]), 0) / back.length;
      map.jumpTo({ zoom: 5 }); map.redraw(); out.space = space.slice(); out.told = told.slice();
      for (answer of ['old', 'none']) { map.removeLayer(P.PLANET_ID); map.jumpTo({ zoom: 0.6 }); told.length = 0; await add({ earth: true, sun: 'now', onClouds: (c) => told.push(c && c.ok) }); await quiet(); out[answer] = [told.slice(), !!planet.tex.today, planet.failed]; }
      window.fetch = real; map.removeLayer(P.PLANET_ID); await add({ earth: false });
      return out;
    });
    assert.ok(got.noon > got.night * 3, `India at noon and at night: ${JSON.stringify(got)}`);
    assert.ok(got.storm > got.best + 150, `the storm is there: ${got.storm}, ${got.best}`);
    assert.ok(got.off < 0.2, `back to the usual picture: ${got.off}`);
    assert.deepEqual([got.told, got.space], [[null, true], [true, false]]);
    assert.deepEqual([got.old, got.none], [[[null, false], false, false], [[null, false], false, false]], 'too old, or none: the usual clouds');
  });

  await step(`${engine}: the sharp pictures come when Earth is about to be seen, and go when it has been away for a while`, async () => {
    const got = await page.evaluate(async () => {
      const real = { fetch: window.fetch, setTimeout: window.setTimeout }, wait = (ms) => new Promise((r) => real.setTimeout.call(window, r, ms)), out = {};
      const asked = [], sizes = () => Object.entries(planet.tex).map(([name, t]) => `${name} ${t.width}`).sort().join(', '), sharp = () => asked.filter((n) => /^(day|relief|clouds|lights)\.webp/.test(n)).length;
      window.fetch = (url, o) => { asked.push(String(url).split('/').pop()); return real.fetch.call(window, url, o); };
      window.setTimeout = (does, ms, ...a) => real.setTimeout.call(window, does, ms === P.AWAY_MS ? 700 : ms, ...a);
      map.removeLayer(P.PLANET_ID); map.jumpTo({ center: [79, 20], zoom: 13 });
      window.planet = new P.PlanetLayer({ base: '/globe/', earth: true }); map.addLayer(planet, 'route');
      await wait(900); out.city = sharp();
      map.jumpTo({ zoom: 5.5 }); await wait(700); out.country = sharp();
      map.jumpTo({ zoom: 0.6 }); await wait(200); await quiet(); out.space = [sharp(), sizes()];
      map.jumpTo({ zoom: 13 }); await wait(300); map.jumpTo({ zoom: 0.6 }); await quiet(); out.short = [sharp(), sizes()];
      map.jumpTo({ zoom: 13 }); await wait(1800); out.long = [sharp(), sizes(), planet.waiting.length];
      map.jumpTo({ zoom: 0.6 }); await wait(200); await quiet(); out.back = [sharp(), sizes()];
      Object.assign(window, real);
      return out;
    });
    assert.deepEqual([got.city, got.country], [0, 0], 'not in the city, nor over a country');
    assert.match(got.space[1], /clouds 4096, day 4096, lights 4096, milkyway \d+, relief 2048/);
    assert.deepEqual(got.short, got.space, 'a short look at the city changes nothing');
    assert.match(got.long[1], /clouds 512, day 640, lights 1024, milkyway \d+, relief 512/);
    assert.deepEqual([got.long[0], got.long[2]], [4, 0]);
    assert.deepEqual(got.back, [8, got.space[1]], 'and sharp again');
  });

  await step(`${engine}: comes back after the phone threw the drawing away`, async () => {
    const ok = await page.evaluate(async () => {
      map.once('style.load', () => add({ earth: true })); // as MapView does
      const lose = map.getCanvas().getContext('webgl2').getExtension('WEBGL_lose_context');
      lose.loseContext(); await new Promise((r) => setTimeout(r, 200)); lose.restoreContext();
      for (let i = 0; i < 200 && !(planet.ready && planet.covers); i++) await new Promise((r) => setTimeout(r, 50));
      return planet.ready && planet.covers && !planet.failed && pixels()[3] === 255 && pixel(20, 22)[0] > pixel(20, 22)[2];
    });
    assert.equal(ok, true);
  });

  await step(`${engine}: taken away, the map is drawn exactly as before`, async () => {
    const differs = await page.evaluate(async () => { map.removeLayer(P.PLANET_ID); await new Promise((r) => map.once('idle', r)); const now = pixels(); return before.reduce((n, v, i) => n + (Math.abs(v - now[i]) > 1), 0); });
    assert.equal(differs, 0, `${differs} values differ`);
  });

  await step(`${engine}: without the internet the map stays, and the planet comes softly when that is back`, async () => {
    const got = await page.evaluate(async () => {
      const real = window.fetch, earth = [];
      let up = false;
      window.fetch = (url, o) => (up ? real.call(window, url, o) : Promise.reject(new TypeError('offline')));
      window.planet = new P.PlanetLayer({ base: '/globe/', earth: true }); map.addLayer(planet, 'route');
      await new Promise((r) => setTimeout(r, 1000));
      const now = pixels(), differs = before.reduce((n, v, i) => n + (Math.abs(v - now[i]) > 1), 0);
      const see = () => { if (planet.now) earth.push(planet.now.earth); };
      map.on('render', see);
      up = true; window.dispatchEvent(new Event('online'));
      for (let i = 0; i < 200 && !planet.covers; i++) await new Promise((r) => setTimeout(r, 50));
      map.off('render', see); window.fetch = real;
      return { differs, earth, covers: planet.covers };
    });
    assert.equal(got.differs, 0, `${got.differs} values differ`);
    assert.equal(got.covers, true, 'it came');
    assert.ok(got.earth[0] < 0.3 && got.earth.length > 3 && got.earth.every((v, i) => !i || v >= got.earth[i - 1]), `softly: ${got.earth.map((v) => v.toFixed(2))}`);
  });
  await step(`${engine}: no errors on the page`, async () => assert.deepEqual(errors, []));
  await context.close();
}
await browser.close();
close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
