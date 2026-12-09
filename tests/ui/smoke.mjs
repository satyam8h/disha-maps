// Browser smoke test: drives the real UI in headless Chrome against a stubbed map library and
// fake services (see harness.mjs). It checks that every flow works and nothing throws. It cannot
// check how the map itself looks, real data, GPS hardware, or voice output.
//
//   node tests/ui/smoke.mjs          screenshots go to $SHOTS (default ./screenshots)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serve, launch, open, waitBoot, newState, PHONE, DESKTOP } from './harness.mjs';
import * as fx from './fixtures.mjs';

const SHOTS = process.env.SHOTS || './screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let currentErrors = [];
async function step(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log(`  ok   ${name}`); }
  catch (e) { results.push({ name, ok: false, err: e }); console.log(`  FAIL ${name}\n       ${String(e.message || e).split('\n').slice(0, 6).join('\n       ')}`); }
}

// Wait out CSS transitions first so the picture shows the settled screen, not a cross-fade.
const shot = async (page, name) => { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.innerText || '', sel);
const view = (page) => page.evaluate(() => window.__disha?.router.viewName);
const stubCalls = (page, name) => page.evaluate((n) => window.__stub.calls[n] || 0, name);
const settle = (page, ms = 250) => page.waitForTimeout(ms);
const rowsIn = (page, sel) => page.locator(`${sel} .item`).count();
const pill = (page, label) => page.locator('#panel .pill', { hasText: label }).first();
const mapPoint = (page, lon, lat) => page.evaluate(([x, y]) => { const p = window.__stub.maps[0].project([x, y]); const r = document.getElementById('map').getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, [lon, lat]);

async function fresh(browser, base, opts = {}) {
  const o = await open(browser, base, opts);
  await waitBoot(o.page);
  await settle(o.page, 350);
  currentErrors = o.errors;
  return o;
}

async function searchAndOpen(page, query, rowText) {
  await page.click('#q');
  await page.fill('#q', query);
  await page.locator('#suggest .item', { hasText: rowText }).first().waitFor({ timeout: 5000 });
  await page.locator('#suggest .item', { hasText: rowText }).first().click();
  await page.locator('#panel .view-title', { hasText: rowText }).waitFor({ timeout: 5000 });
  await settle(page, 400);
}

// ------------------------------------------------------------------------------------------------

const server = await serve();
const browser = await launch();
const base = server.url;

try {
  // ============================================================================================
  console.log('\nPhone · boot');
  {
    const { page, errors, state, context } = await fresh(browser, base);
    await step('app starts: splash gone, one map, 12 category chips, explore shortcuts', async () => {
      assert.equal(await page.evaluate(() => { const b = document.getElementById('boot'); return !b || b.classList.contains('done'); }), true);
      assert.equal(await page.evaluate(() => window.__stub.maps.length), 1);
      assert.equal(await page.locator('#chips .chip').count(), 12);
      for (const t of ['Set home', 'Set work', 'Saved', 'Measure']) assert.ok((await text(page, '#panel-scroll')).includes(t), `missing ${t}`);
      assert.equal(await view(page), 'explore');
    });
    await step('India time zone starts over India; light theme; metric units', async () => {
      const c = await page.evaluate(() => window.__stub.maps[0].getCenter());
      assert.ok(c.lng > 60 && c.lng < 100 && c.lat > 5 && c.lat < 35, `center ${JSON.stringify(c)}`);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
      assert.equal(await page.evaluate(() => window.__disha.settings().units), 'metric');
    });
    await step('style layers and overlays were added (route, iso, measure, POI)', async () => {
      const ids = await page.evaluate(() => window.__stub.maps[0]._layers.map((l) => l.id));
      for (const id of ['d-route', 'd-route-alt', 'd-iso-fill', 'd-measure-line', 'disha-poi', 'disha-imagery', 'disha-hillshade', 'disha-rail', 'd-route-arrows']) assert.ok(ids.includes(id), `layer ${id} missing`);
    });
    await step('attribution names OpenFreeMap, OpenMapTiles and OpenStreetMap, links are safe', async () => {
      const t = await text(page, '#attrib');
      for (const w of ['OpenFreeMap', 'OpenMapTiles', 'OpenStreetMap']) assert.ok(t.includes(w), `attribution lacks ${w}`);
      const rels = await page.$$eval('#attrib a', (as) => as.map((a) => a.rel));
      assert.ok(rels.every((r) => /noopener/.test(r)));
    });
    await step('scale bar and attribution do not overlap', async () => {
      const a = await page.locator('#attrib').boundingBox(), s = await page.locator('#scale').boundingBox();
      assert.ok(a && s);
      assert.ok(s.y + s.height <= a.y + 1, `scale ${JSON.stringify(s)} overlaps attribution ${JSON.stringify(a)}`);
    });
    await shot(page, '01-explore-phone');
    await step('no console errors during boot', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · search → place → directions → navigation');
  {
    const { page, errors, state, context } = await fresh(browser, base);

    await step('empty search shows nearby categories', async () => {
      await page.click('#q');
      await settle(page);
      const t = await text(page, '#suggest');
      assert.ok(t.includes('Restaurants') && t.includes('Pharmacies'), t);
      assert.equal(await page.evaluate(() => document.getElementById('top').classList.contains('searching')), true);
    });
    await step('typing searches Photon near the map, results listed with distance', async () => {
      await page.fill('#q', 'cubbon');
      await page.locator('#suggest .item', { hasText: 'Cubbon Park' }).first().waitFor();
      const t = await text(page, '#suggest');
      assert.ok(/\d+ ?m|\d+(\.\d)? ?km/.test(t), `no distance in: ${t}`);
      assert.ok(state.requests.some((r) => /photon\.komoot\.io\/api/.test(r)));
      await shot(page, '02-search');
    });
    await step('Back closes the search overlay without leaving the app', async () => {
      await page.goBack();
      await settle(page, 300);
      assert.equal(await page.evaluate(() => document.getElementById('suggest').hidden), true);
      assert.equal(await view(page), 'explore');
      assert.ok(page.url().startsWith(base));
    });
    await step('picking a result opens the place card with hours, wiki text, plus code', async () => {
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      assert.equal(await view(page), 'place');
      const t = await text(page, '#panel-scroll');
      for (const w of ['Directions', 'Start', 'Save', 'Share', 'Reach']) assert.ok(t.includes(w), `place lacks ${w}`);
      assert.ok(/well-known green space/.test(t), 'wikipedia summary missing');
      assert.ok(/Open|Closed/.test(t), 'no open/closed status');
      assert.ok(/[0-9A-Z]{8}\+[0-9A-Z]{2,3}/.test(t), 'no plus code');
      assert.equal(await page.inputValue('#q'), 'Cubbon Park');
      assert.equal(await page.locator('.mk-pin:not(.sm)').count(), 1, 'selected-place pin');
      await shot(page, '03-place');
    });
    await step('the camera moved to the place (fit with the UI padding, not double-padded)', async () => {
      const calls = await page.evaluate(() => window.__stub.log.filter((l) => l[0] === 'easeTo' || l[0] === 'flyTo').length);
      assert.ok(calls > 0);
      const m = await mapPoint(page, 77.5929, 12.9763);
      const box = await page.locator('#map').boundingBox();
      const panelTop = await page.evaluate(() => document.getElementById('panel').getBoundingClientRect().top);
      assert.ok(m.x > 0 && m.x < box.width && m.y > 0 && m.y < panelTop, `place at ${JSON.stringify(m)} not inside the free area (panel top ${panelTop})`);
    });
    await step('Directions from the place: route planned from my location, alternates listed', async () => {
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 6000 });
      assert.equal(await view(page), 'directions');
      assert.ok(state.requests.some((r) => /valhalla1\.openstreetmap\.de\/route/.test(r)));
      assert.ok((await page.locator('#panel .route').count()) >= 2, 'alternate route missing');
      const t = await text(page, '#panel-scroll');
      assert.ok(t.includes('Your location') && t.includes('Cubbon Park'));
      assert.ok(/Fastest/.test(t));
      assert.ok(await stubCalls(page, 'setData:d-route') > 0, 'route not drawn');
      assert.ok(await page.locator('.mk-bubble').count() >= 2, 'time bubbles');
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true, 'search bar hidden while planning');
      await shot(page, '04-directions');
    });
    await step('switching to Walk re-plans with the pedestrian profile', async () => {
      const before = state.requests.filter((r) => /valhalla.*\/route/.test(r)).length;
      await page.locator('#panel .mode', { hasText: /min|Walk/ }).nth(2).click();
      await page.waitForFunction(() => document.querySelector('#panel .mode.on')?.getAttribute('title') === 'Walk', null, { timeout: 4000 });
      // the routing server is called at most once a second, so the request follows a moment later
      for (let i = 0; i < 40 && state.requests.filter((r) => /valhalla.*\/route/.test(r)).length <= before; i++) await page.waitForTimeout(100);
      assert.ok(state.requests.filter((r) => /valhalla.*\/route/.test(r)).length > before, 'no new routing request for Walk');
      await page.waitForFunction(() => document.querySelector('#panel .route .time')?.textContent && !document.querySelector('#panel .route[aria-busy]'), null, { timeout: 5000 });
    });
    await step('back to Drive, then the steps list expands', async () => {
      await page.locator('#panel .mode').first().click();
      await settle(page, 700);
      await page.locator('#panel .setting', { hasText: 'Steps' }).click();
      await page.locator('#panel .steps').waitFor();
      const t = await text(page, '#panel .steps');
      assert.ok(/Turn (left|right) onto Residency Road/.test(t) && /arrived/i.test(t), t);
    });
    await step('Preview starts a simulated drive: banner, ETA, speed, voice prompt', async () => {
      await page.locator('#panel .btn', { hasText: 'Preview' }).first().click();
      await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 4000 });
      await page.waitForFunction(() => window.__spoken.length > 1, null, { timeout: 12000 });
      const spoken = await page.evaluate(() => window.__spoken);
      assert.ok(spoken.slice(1).some((s) => /Residency Road|Church Street/.test(s)), JSON.stringify(spoken));
      const t = await text(page, '#nav');
      assert.ok(/Simulated drive/.test(t) && /km\/h/.test(t));
      assert.equal(await page.evaluate(() => document.getElementById('panel').hidden), true, 'panel hidden in nav');
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true);
      assert.equal(await page.evaluate(() => document.getElementById('controls').hidden), true);
      assert.equal(await view(page), 'directions');
      await shot(page, '05-nav');
    });
    await step('speed bubble, simulation bar and attribution do not overlap', async () => {
      await settle(page, 600); // let the overlay slide finish
      const sp = await page.locator('.nav-speed').boundingBox(), sim = await page.locator('.nav-sim').boundingBox();
      const at = await page.locator('#attrib').boundingBox(), bar = await page.locator('.nav-bottom').boundingBox();
      const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      const J = JSON.stringify;
      assert.ok(!hit(sp, sim), `speed vs sim bar ${J(sp)} ${J(sim)}`);
      assert.ok(!hit(at, sp), `attribution vs speed ${J(at)} ${J(sp)}`);
      assert.ok(!hit(at, sim), `attribution vs sim ${J(at)} ${J(sim)}`);
      assert.ok(!hit(at, bar) && !hit(sp, bar) && !hit(sim, bar), 'something overlaps the ETA bar');
    });
    await step('the puck follows the route and the covered part of the line is greyed', async () => {
      await page.locator('.nav-sim button', { hasText: '8×' }).click();
      await page.waitForFunction(() => window.__stub.calls['paint:d-route:line-gradient'] > 2, null, { timeout: 12000 });
      assert.ok(await page.locator('.mk-me.nav').count() === 1);
    });
    await step('arriving shows the arrival card; Done returns to planning with the sheet back', async () => {
      await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 30000 });
      await shot(page, '06-arrived');
      await page.locator('#nav .nav-arrive button').first().click();
      await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 4000 });
      assert.equal(await page.evaluate(() => document.getElementById('controls').hidden), false);
      assert.equal(await page.evaluate(() => document.getElementById('panel').hidden), false);
      assert.equal(await page.evaluate(() => window.__disha.navActive), false);
      assert.equal(await page.evaluate(() => document.getElementById('app').classList.contains('navigating')), false);
    });
    await step('Preview again, then End asks for confirmation and really ends', async () => {
      await page.locator('#panel .btn', { hasText: 'Preview' }).first().click();
      await page.locator('#nav .nav-top').waitFor({ state: 'visible' });
      await page.locator('#nav .nav-bottom .btn.danger').click();
      await page.locator('#modal .btn.danger').waitFor({ state: 'visible', timeout: 3000 });
      await page.locator('#modal .btn.danger').click();
      await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 4000 });
      assert.equal(await page.evaluate(() => window.__disha.navActive), false);
    });
    await step('Back walks back through directions → place → home', async () => {
      await page.goBack(); await settle(page, 350);
      assert.equal(await view(page), 'place');
      await page.goBack(); await settle(page, 350);
      assert.equal(await view(page), 'explore');
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), false, 'search bar back');
      assert.ok(page.url().startsWith(base));
    });
    await step('no console errors in the whole flow', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · save, saved list, home, settings, layers');
  {
    const { page, errors, context } = await fresh(browser, base);
    await step('Save is one tap (to Favorites, with a Change action); tapping Saved opens the list picker', async () => {
      await searchAndOpen(page, 'third wave', 'Third Wave Coffee');
      await pill(page, 'Save').click();
      await settle(page, 200);
      assert.ok(/Saved to Favorites/.test(await text(page, '#toasts')));
      assert.ok(/Change/.test(await text(page, '#toasts')));
      assert.ok((await text(page, '#panel .pills')).includes('Saved'));
      await pill(page, 'Saved').click();
      await page.locator('#modal').waitFor({ state: 'visible' });
      const t = await text(page, '#modal');
      assert.ok(/Favorites/.test(t) && /Want to go/.test(t) && /New list/.test(t), t);
      await shot(page, '06b-list-picker');
      await page.locator('#modal button', { hasText: 'Want to go' }).first().click();
      await settle(page, 200);
      const done = page.locator('#modal button', { hasText: 'Done' }).first();
      if (await done.isVisible().catch(() => false)) await done.click();
      await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
      const lists = await page.evaluate(() => JSON.parse(localStorage.getItem('disha:saved')).places[0].lists);
      assert.deepEqual([...lists].sort(), ['fav', 'want']);
    });
    await step('the Saved screen lists it, with Home/Work rows and list tabs', async () => {
      await page.locator('#panel .view-head button[aria-label="Close"], #panel .view-head .icon-btn').last().click();
      await settle(page, 400);
      assert.equal(await view(page), 'explore');
      await page.getByRole('button', { name: 'Saved' }).last().click();
      await page.locator('#panel .view-title', { hasText: 'Saved' }).waitFor();
      const t = await text(page, '#panel-scroll');
      assert.ok(t.includes('Third Wave Coffee') && /Home/.test(t) && /Work/.test(t) && /Favorites/.test(t), t);
      await shot(page, '07-saved');
    });
    await step('removing from Saved empties the list', async () => {
      await page.locator('#panel .del').first().click();
      await settle(page, 200);
      assert.ok(/Nothing here yet/.test(await text(page, '#panel-scroll')));
    });
    await step('Set home: pick mode in the search box, choose a result, it shows up as Home', async () => {
      await page.goBack(); await settle(page, 300);
      await page.getByRole('button', { name: 'Set home' }).click();
      await page.locator('#q').waitFor();
      await page.fill('#q', 'apollo');
      await page.locator('#suggest .item', { hasText: 'Apollo Pharmacy' }).first().click();
      await page.waitForFunction(() => document.querySelector('#panel-scroll')?.innerText.includes('Home') && !document.querySelector('#panel-scroll')?.innerText.includes('Set home'), null, { timeout: 4000 });
    });
    await step('the menu opens Settings; Dark theme restyles the map in place', async () => {
      await page.click('#sb-menu');
      await page.locator('#panel .view-title', { hasText: 'Settings' }).waitFor();
      const before = await stubCalls(page, 'setStyle');
      await page.locator('#panel .segmented button', { hasText: 'Dark' }).click();
      await settle(page, 400);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      assert.ok((await stubCalls(page, 'setStyle')) > before, 'map style not rebuilt');
      assert.equal(await page.evaluate(() => document.querySelector('meta[name="theme-color"]').content), '#14161a');
      // overlays must be back after the style swap
      await page.waitForFunction(() => window.__stub.maps[0].getLayer('d-route') && window.__stub.maps[0].hasImage('disha-route-arrow'), null, { timeout: 3000 });
      await shot(page, '08-settings-dark');
    });
    await step('units, railway and 3D buildings toggles persist and apply', async () => {
      await page.locator('#panel .segmented button', { hasText: 'Miles' }).click();
      await page.locator('#panel .setting', { hasText: 'Railway lines' }).click();
      await page.locator('#panel .setting', { hasText: '3D buildings' }).click();
      await settle(page, 200);
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('disha:settings')));
      assert.equal(stored.units, 'imperial'); assert.equal(stored.rail, true); assert.equal(stored.buildings3d, false);
      const log = await page.evaluate(() => window.__stub.log.filter((l) => l[0].startsWith('layout:')).map((l) => `${l[0]}=${l[1]}`));
      assert.ok(log.includes('layout:disha-rail:visibility=visible'), log.join(','));
      assert.ok(log.includes('layout:building-3d:visibility=none'), log.join(','));
      assert.ok(/Railway/.test(await text(page, '#attrib')), 'railway attribution');
    });
    await step('theme set to Auto follows the system colour scheme', async () => {
      await page.locator('#panel .segmented button', { hasText: 'Auto' }).first().click();
      await page.emulateMedia({ colorScheme: 'light' }); await settle(page, 300);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
      await page.emulateMedia({ colorScheme: 'dark' }); await settle(page, 300);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      await page.emulateMedia({ colorScheme: 'light' }); await settle(page, 300);
    });
    await step('export produces a GeoJSON download; clear-all resets settings', async () => {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 4000 }), page.locator('#panel .setting', { hasText: 'Export saved places' }).click()]);
      assert.match(dl.suggestedFilename(), /\.geojson$/);
      await page.locator('#panel .setting', { hasText: 'Clear all data' }).click();
      await page.locator('#modal .btn.danger').click();
      await settle(page, 400);
      const stored = await page.evaluate(() => localStorage.getItem('disha:settings'));
      assert.equal(stored, null);
      assert.equal(await page.evaluate(() => window.__disha.settings().units), 'metric');
    });
    await step('Layers dialog: Satellite swaps the basemap and credits Esri; Default restores', async () => {
      await page.goBack(); await settle(page, 300);
      await page.click('#c-layers');
      await page.locator('#modal .layer-opt').first().waitFor();
      await shot(page, '09-layers');
      const before = await stubCalls(page, 'setStyle');
      await page.locator('#modal .layer-opt', { hasText: 'Satellite' }).click();
      await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
      await settle(page, 300);
      assert.ok((await stubCalls(page, 'setStyle')) > before);
      assert.ok(/Esri/.test(await text(page, '#attrib')));
      const vis = await page.evaluate(() => window.__stub.maps[0].getLayer('disha-imagery').layout.visibility);
      assert.equal(vis, 'visible');
      await shot(page, '10-satellite');
      await page.click('#c-layers');
      await page.locator('#modal .layer-opt', { hasText: 'Default' }).click();
      await settle(page, 400);
      assert.ok(!/Esri/.test(await text(page, '#attrib')));
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · map gestures, categories, measuring, location');
  {
    const { page, errors, state, context } = await fresh(browser, base);
    await step('tapping a POI icon on the map opens that place and loads its details by name', async () => {
      await page.evaluate(({ c }) => {
        window.__stub.features = (geom, layers) => (layers.includes('disha-poi') ? [{ layer: { id: 'disha-poi' }, geometry: { type: 'Point', coordinates: [c.lon, c.lat] }, properties: { class: 'cafe', name: 'Third Wave Coffee' } }] : []);
        window.__stub.maps[0].jumpTo({ center: [c.lon, c.lat], zoom: 17 });
      }, { c: { lon: 77.5948, lat: 12.9722 } });
      await settle(page, 300);
      const p = await mapPoint(page, 77.5948, 12.9722);
      await page.touchscreen.tap(p.x, p.y);
      await page.locator('#panel .view-title', { hasText: 'Third Wave Coffee' }).waitFor({ timeout: 5000 });
      await page.waitForFunction(() => /80 4000 1234|Call/.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 5000 });
      assert.ok(state.requests.some((r) => /overpass/.test(r)), 'no overpass lookup');
      assert.ok(/Church Street/.test(await text(page, '#panel-scroll')) || /Open|Closed/.test(await text(page, '#panel-scroll')));
    });
    await step('tapping empty map closes the place card (back to explore)', async () => {
      await page.evaluate(() => { window.__stub.features = null; });
      await page.touchscreen.tap(60, 200);
      await page.waitForFunction(() => window.__disha.router.viewName === 'explore', null, { timeout: 3000 });
    });
    await step('right-click / long-press drops a pin and reverse-geocodes the address', async () => {
      await page.evaluate(() => document.querySelector('#map .maplibregl-canvas-container').dispatchEvent(new MouseEvent('contextmenu', { clientX: 200, clientY: 300, bubbles: true, cancelable: true })));
      await page.locator('#panel .view-title', { hasText: 'Dropped pin' }).waitFor({ timeout: 4000 });
      await page.waitForFunction(() => /2nd Cross Road/.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 5000 });
      assert.ok(state.requests.some((r) => /nominatim\.openstreetmap\.org\/reverse/.test(r)));
      assert.equal(await page.locator('.mk-pin:not(.sm)').count(), 1);
      await shot(page, '11-dropped-pin');
    });
    await step('a long-press without a valid position is ignored, camera untouched', async () => {
      const before = await page.evaluate(() => JSON.stringify(window.__disha.map.view().center));
      await page.evaluate(() => document.querySelector('#map .maplibregl-canvas-container').dispatchEvent(new Event('contextmenu', { bubbles: true, cancelable: true })));
      await settle(page, 300);
      assert.equal(await view(page), 'place', 'the earlier pin is still the open place');
      assert.equal(await page.evaluate(() => JSON.stringify(window.__disha.map.view().center)), before);
    });
    await step('a real touch long-press (560 ms) drops a pin too', async () => {
      await page.goBack(); await settle(page, 300);
      await page.evaluate(() => {
        const el = document.querySelector('#map .maplibregl-canvas-container');
        const t = new Touch({ identifier: 7, target: el, clientX: 150, clientY: 260 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
      });
      await settle(page, 900);
      await page.locator('#panel .view-title', { hasText: 'Dropped pin' }).waitFor({ timeout: 3000 });
      await page.goBack(); await settle(page, 300);
    });
    await step('a category chip searches near me and lists results with pins', async () => {
      await page.locator('#chips .chip', { hasText: 'Coffee' }).click();
      await page.locator('#panel .view-title', { hasText: 'Coffee' }).waitFor({ timeout: 6000 });
      await page.locator('#panel .item').first().waitFor({ timeout: 6000 });
      const n = await rowsIn(page, '#panel');
      assert.ok(n >= 1, 'no result rows');
      assert.equal(await page.locator('.mk-pin.sm').count(), n, 'one pin per row');
      assert.ok(/\d+ places?/.test(await text(page, '#panel .view-sub')) || n > 0);
      assert.equal(await page.evaluate(() => document.querySelector('#chips .chip.on')?.textContent.trim()), 'Coffee');
      await shot(page, '12-category');
    });
    await step('tapping a result pin opens the place; Back returns to the list', async () => {
      await page.locator('.mk-pin.sm').first().dispatchEvent('click');
      await page.waitForFunction(() => window.__disha.router.viewName === 'place', null, { timeout: 3000 });
      await page.goBack(); await settle(page, 400);
      assert.equal(await view(page), 'results');
    });
    await step('moving the map offers "Search this area"', async () => {
      await page.evaluate(() => { const m = window.__stub.maps[0]; m._center = { lng: m._center.lng + 0.05, lat: m._center.lat + 0.03 }; m.fire('movestart', { originalEvent: {} }); m.fire('moveend', { originalEvent: {} }); });
      try { await page.locator('.search-area').waitFor({ state: 'visible', timeout: 3000 }); }
      catch (e) { throw new Error(`${e.message.split('\n')[0]} | ${JSON.stringify(await page.evaluate(() => ({ view: window.__disha.router.viewName, areas: document.querySelectorAll('.search-area').length, vis: [...document.querySelectorAll('.search-area')].map((a) => a.getBoundingClientRect().toJSON()), z: window.__stub.maps[0].getZoom(), pins: document.querySelectorAll('.mk-pin.sm').length, params: { center: window.__disha.router.cur.st.params.center, places: (window.__disha.router.cur.st.params.places || []).length, noFit: window.__disha.router.cur.st.params.noFit }, v: window.__disha.map.view() })))}`); }
      await page.locator('.search-area').click();
      await settle(page, 800);
      assert.ok(state.requests.filter((r) => /overpass/.test(r)).length >= 2);
    });
    await step('Measure: banner replaces the search bar, two taps give a distance, Done restores', async () => {
      await page.locator('#panel .view-head .icon-btn').last().click(); // close results → home
      await settle(page, 400);
      await page.getByRole('button', { name: 'Measure' }).click();
      await page.locator('.map-banner').waitFor();
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true);
      await page.touchscreen.tap(100, 250); await settle(page, 150);
      await page.touchscreen.tap(300, 250); await settle(page, 300);
      const t = await text(page, '.map-banner');
      assert.ok(/\d/.test(t) && /(m|km)/.test(t) && !/Tap the map/.test(t), t);
      assert.equal(await page.locator('.mk-measure').count(), 2);
      await shot(page, '13-measure');
      await page.locator('.map-banner button', { hasText: 'Done' }).click();
      assert.equal(await page.locator('.map-banner').count(), 0);
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), false);
      assert.equal(await page.locator('.mk-measure').count(), 0);
    });
    await step('tilt button toggles 3D, compass button appears and resets north', async () => {
      await page.click('#c-tilt'); await settle(page, 300);
      assert.ok(await page.evaluate(() => window.__stub.maps[0].getPitch()) > 50);
      assert.equal(await page.evaluate(() => document.getElementById('c-compass').hidden), false);
      assert.equal(await text(page, '#c-tilt'), '2D');
      await page.click('#c-compass'); await settle(page, 300);
      assert.equal(await page.evaluate(() => window.__stub.maps[0].getPitch()), 0);
      assert.equal(await page.evaluate(() => document.getElementById('c-compass').hidden), true);
    });
    await step('locate: first tap flies to me and shows the puck; second tap follows heading; third returns', async () => {
      await page.click('#c-locate');
      await page.waitForFunction(() => document.querySelector('.mk-me'), null, { timeout: 5000 });
      await settle(page, 400);
      const c = await page.evaluate(() => window.__stub.maps[0].getCenter());
      assert.ok(Math.abs(c.lat - fx.CENTER.lat) < 0.002 && Math.abs(c.lng - fx.CENTER.lon) < 0.002, JSON.stringify(c));
      assert.ok(await page.evaluate(() => window.__stub.maps[0].getZoom()) >= 15);
      await page.click('#c-locate'); await settle(page, 300);
      assert.ok(await page.evaluate(() => document.getElementById('c-locate').getAttribute('aria-label')).then((l) => /Stop rotating/.test(l)));
      await page.click('#c-locate'); await settle(page, 300);
      assert.ok(await page.evaluate(() => document.getElementById('c-locate').getAttribute('aria-label')).then((l) => /Rotate the map/.test(l)));
    });
    await step('panning the map by hand stops following my location', async () => {
      await page.evaluate(() => { const m = window.__stub.maps[0]; m.fire('movestart', { originalEvent: {} }); });
      await settle(page, 100);
      assert.ok(await page.evaluate(() => document.getElementById('c-locate').getAttribute('aria-label')).then((l) => /Show my location/.test(l)));
    });
    await step('a dragged sheet snaps: pull the handle up to full, down to peek', async () => {
      const grab = await page.locator('#panel .grab').boundingBox();
      const start = { x: grab.x + grab.width / 2, y: grab.y + grab.height / 2 };
      const snap = () => page.evaluate(() => document.getElementById('panel').dataset.snap);
      await page.mouse.move(start.x, start.y); await page.mouse.down();
      for (let i = 1; i <= 40; i++) await page.mouse.move(start.x, start.y - i * 14);
      await page.mouse.up(); await settle(page, 500);
      assert.equal(await snap(), 'full');
      const g2 = await page.locator('#panel .grab').boundingBox();
      await page.mouse.move(g2.x + g2.width / 2, g2.y + 10); await page.mouse.down();
      for (let i = 1; i <= 50; i++) await page.mouse.move(g2.x + g2.width / 2, g2.y + 10 + i * 14);
      await page.mouse.up(); await settle(page, 500);
      assert.equal(await snap(), 'peek');
    });
    await step('a quick flick upwards on the handle also opens the sheet', async () => {
      const g = await page.locator('#panel .grab').boundingBox();
      await page.mouse.move(g.x + g.width / 2, g.y + 10); await page.mouse.down();
      for (let i = 1; i <= 6; i++) await page.mouse.move(g.x + g.width / 2, g.y + 10 - i * 22, { steps: 1 });
      const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}#${e.id}.${e.className}` : 'none'; }, [g.x + g.width / 2, g.y + 10]);
      const mid = under + ' ' + await page.evaluate(() => `${document.getElementById('panel').dataset.snap} h=${Math.round(document.getElementById('panel').getBoundingClientRect().height)} drag=${JSON.stringify(window.__disha.panel.drag && { started: window.__disha.panel.drag.started })} grab=${JSON.stringify(document.querySelector('#panel .grab').getBoundingClientRect().toJSON())}`);
      await page.mouse.up(); await settle(page, 500);
      const snap = await page.evaluate(() => document.getElementById('panel').dataset.snap);
      assert.notEqual(snap, 'peek', `mid-drag: ${mid} | grab-box-at-start: ${JSON.stringify(g)}`);
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · parked car');
  {
    const { page, errors, context } = await fresh(browser, base);
    const park = () => page.evaluate(() => JSON.parse(localStorage.getItem('disha:parking') || 'null'));
    const quick = (label) => page.locator('#panel .quick button', { hasText: label });
    await step('Park here saves my spot, puts a badge on the map, and the shortcut becomes My car', async () => {
      assert.equal(await park(), null);
      await quick('Park here').click();
      await page.waitForFunction(() => document.querySelector('.mk-park'), null, { timeout: 5000 });
      const p = await park();
      assert.ok(Math.abs(p.lat - fx.CENTER.lat) < 0.001 && Math.abs(p.lon - fx.CENTER.lon) < 0.001, JSON.stringify(p));
      assert.ok(/Parking saved/.test(await text(page, '#toasts')), await text(page, '#toasts'));
      assert.equal(await quick('My car').count(), 1);
    });
    await step('My car opens the parked car: age, walking actions, and the badge steps aside', async () => {
      await quick('My car').click();
      await page.waitForFunction(() => window.__disha.router.viewName === 'place', null, { timeout: 4000 });
      await settle(page, 300);
      assert.equal(await text(page, '#panel .view-title'), 'Parked car');
      assert.ok((await text(page, '#panel .view-sub')).includes('Parked just now'), await text(page, '#panel .view-sub'));
      for (const l of ['Walk back', 'Start', 'Share', 'Clear']) assert.equal(await pill(page, l).count(), 1, l);
      assert.equal(await pill(page, 'Save').count(), 0);
      assert.equal(await page.evaluate(() => document.querySelector('.mk-park').classList.contains('hide')), true);
      await shot(page, '15-parked-car');
    });
    await step('standing on the car says so instead of drawing a zero-length route', async () => {
      await pill(page, 'Walk back').click();
      await page.waitForFunction(() => /same place/.test(document.getElementById('panel').innerText), null, { timeout: 6000 });
      await page.evaluate(() => window.__disha.router.back()); await settle(page, 400);
    });
    await step('Walk back plans a walking route and leaves the usual travel mode alone', async () => {
      // the car is a few blocks away from where I am standing
      await page.evaluate(() => window.__disha.parkHere({ lat: 12.9746, lon: 77.5978 }));
      await page.evaluate(() => window.__disha.router.back()); await settle(page, 400);
      await quick('My car').click(); await settle(page, 400);
      await pill(page, 'Walk back').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      assert.equal(await page.evaluate(() => document.querySelector('#panel .mode.on')?.getAttribute('title')), 'Walk');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('disha:settings') || '{}').mode || 'drive'), 'drive');
    });
    await step('Clear forgets the spot: badge gone, shortcut says Park here again', async () => {
      await page.evaluate(() => window.__disha.router.back()); await settle(page, 400);
      assert.equal(await view(page), 'place');
      await pill(page, 'Clear').click(); await settle(page, 400);
      assert.equal(await park(), null);
      assert.equal(await page.locator('.mk-park').count(), 0);
      assert.equal(await view(page), 'explore');
      assert.equal(await quick('Park here').count(), 1);
    });
    await step('tapping the badge opens the parked car; a dropped pin offers Park here', async () => {
      // park somewhere on the visible part of the map (above the sheet), then tap its badge
      await page.evaluate(() => { const m = window.__stub.maps[0]; const ll = m.unproject({ x: 195, y: 150 }); window.__disha.parkHere({ lat: ll.lat, lon: ll.lng }); });
      await page.waitForFunction(() => document.querySelector('.mk-park'), null, { timeout: 3000 });
      await page.click('.mk-park'); await settle(page, 400);
      assert.equal(await text(page, '#panel .view-title'), 'Parked car');
      await page.evaluate(() => window.__disha.router.back()); await settle(page, 400);
      await page.evaluate(() => window.__disha.openPlace({ id: 'p:12.98000,77.60000', name: 'Dropped pin', address: '', lat: 12.98, lon: 77.6, kind: 'generic', label: 'Dropped pin', isPin: true, source: 'pin' }, { fly: false, remember: false }));
      await settle(page, 500);
      await pill(page, 'Park here').click(); await settle(page, 200);
      const p = await park();
      assert.ok(Math.abs(p.lat - 12.98) < 1e-6 && Math.abs(p.lon - 77.6) < 1e-6, JSON.stringify(p));
    });
    await step('app shortcut ?go=parking walks back to the car; ?go=home without a home says so', async () => {
      await page.evaluate(() => localStorage.setItem('disha:parking', JSON.stringify({ lat: 12.975, lon: 77.595, address: '', ts: Date.now() })));
      await page.goto(new URL('/?go=parking', base).href);
      await waitBoot(page); await settle(page, 600);
      assert.equal(await view(page), 'directions');
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      assert.equal(await page.evaluate(() => document.querySelector('#panel .mode.on')?.getAttribute('title')), 'Walk');
      await page.goto(new URL('/?go=home', base).href);
      await waitBoot(page); await settle(page, 600);
      assert.equal(await view(page), 'explore');
      assert.ok(/Set your home/.test(await text(page, '#toasts')), await text(page, '#toasts'));
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · weather and air quality');
  {
    const state = newState();
    const { page, errors, context } = await fresh(browser, base, { state });
    const chips = () => page.locator('#wx .wx-chip');
    const setting = (k, v) => page.evaluate(async ([key, val]) => { (await import('/js/storage.js')).setSetting(key, val); }, [k, v]);
    await step('zoomed out to a whole country: no chips and no weather request', async () => {
      await page.waitForTimeout(2600);
      assert.equal(await page.evaluate(() => document.getElementById('wx').hidden), true);
      assert.ok(!state.requests.some((r) => /open-meteo/.test(r)), 'asked for weather at country zoom');
    });
    await step('a temperature chip and an AQI chip appear under the search bar', async () => {
      await page.click('#c-locate');
      await page.waitForFunction(() => document.querySelectorAll('#wx .wx-chip').length === 2, null, { timeout: 9000 });
      assert.equal((await chips().nth(0).innerText()).trim(), '29°');
      assert.equal((await chips().nth(1).innerText()).trim(), 'AQI 164');
      assert.ok(state.requests.some((r) => /api\.open-meteo\.com\/v1\/forecast/.test(r)));
      assert.ok(state.requests.some((r) => /air-quality-api\.open-meteo\.com/.test(r)));
      assert.equal(await page.evaluate(() => document.getElementById('wx').hidden), false);
      await shot(page, '16-weather-chips');
    });
    await step('tapping a chip opens the details card, and Done closes it', async () => {
      await chips().nth(1).click();
      await page.locator('#modal .wx-card').waitFor({ timeout: 3000 });
      const t = await text(page, '#modal');
      for (const want of ['Partly cloudy', 'feels like 32°', 'Humidity', '52%', 'Chance of rain today', '164', 'Unhealthy', 'US AQI', 'Open-Meteo']) assert.ok(t.includes(want), `${want} missing in: ${t}`);
      await shot(page, '17-weather-card');
      await page.locator('#modal .btn', { hasText: 'Done' }).click();
      await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
    });
    await step('miles setting switches to Fahrenheit and mph', async () => {
      await setting('units', 'imperial');
      await page.waitForFunction(() => document.querySelector('#wx .wx-chip')?.innerText.trim() === '85°', null, { timeout: 3000 });
      await chips().nth(0).click();
      await page.locator('#modal .wx-card').waitFor({ timeout: 3000 });
      assert.ok(/8 mph/.test(await text(page, '#modal')), await text(page, '#modal'));
      await page.locator('#modal .btn', { hasText: 'Done' }).click();
      await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
      await setting('units', 'metric');
    });
    await step('searching hides the chips; turning the setting off removes them, on brings them back', async () => {
      await page.click('#q'); await settle(page, 300);
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('wx')).display), 'none');
      await page.goBack(); await settle(page, 300);
      await setting('weather', false);
      await page.waitForFunction(() => document.getElementById('wx').hidden, null, { timeout: 3000 });
      await setting('weather', true);
      await page.waitForFunction(() => document.querySelectorAll('#wx .wx-chip').length === 2, null, { timeout: 5000 });
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();

    const down = newState();
    down.fail.weather = 99;
    const o = await fresh(browser, base, { state: down });
    await step('weather service down: no chips, no error toast, nothing broken', async () => {
      await o.page.click('#c-locate');
      await o.page.waitForTimeout(4500);
      assert.ok(down.requests.some((r) => /open-meteo/.test(r)), 'never asked');
      assert.equal(await o.page.evaluate(() => document.getElementById('wx').hidden), true);
      assert.equal(await o.page.locator('#wx .wx-chip').count(), 0);
      assert.equal(await text(o.page, '#toasts'), '');
      assert.equal(await view(o.page), 'explore');
      assert.deepEqual(o.errors, []);
    });
    await o.context.close();

    const small = await fresh(browser, base, { device: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, colorScheme: 'dark' });
    await step('320 px wide, dark: both chips fit and nothing overflows', async () => {
      await small.page.click('#c-locate');
      await small.page.waitForFunction(() => document.querySelectorAll('#wx .wx-chip').length === 2, null, { timeout: 9000 });
      const fits = await small.page.evaluate(() => { const r = document.getElementById('wx').getBoundingClientRect(); return r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth + 1; });
      assert.equal(fits, true);
      await shot(small.page, '18-weather-small-dark');
    });
    await small.context.close();
  }

  // ============================================================================================
  console.log('\nPhone · inside the Android app (bridge hooks)');
  {
    const { page, errors, context } = await fresh(browser, base);
    // stand in for the app's JavaScript bridge, then start over so the page sees it from the beginning
    await context.addInitScript(() => {
      window.__calls = [];
      window.DishaAndroid = {
        keepAwake: (on) => window.__calls.push(['keepAwake', on]),
        navActive: (on) => window.__calls.push(['navActive', on]),
        speak: (text, lang, interrupt) => { window.__calls.push(['speak', text, lang, interrupt]); return true; },
        stopSpeaking: () => window.__calls.push(['stopSpeaking']),
        setBars: () => {}, share: () => {},
      };
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitBoot(page); await settle(page, 400);
    const calls = (name) => page.evaluate((n) => window.__calls.filter((c) => c[0] === n), name);

    await step('a location handed over by the app opens as a place; junk is refused', async () => {
      assert.equal(await page.evaluate(() => window.dishaOpenLink('?ll=12.98,77.6&name=Test%20Cafe&z=17')), true);
      await page.waitForFunction(() => window.__disha.router.viewName === 'place', null, { timeout: 4000 });
      await settle(page, 300);
      assert.equal(await text(page, '#panel .view-title'), 'Test Cafe');
      assert.equal(await page.evaluate(() => window.dishaOpenLink('?foo=bar')), false);
      assert.equal(await page.evaluate(() => window.dishaOpenLink('')), false);
      assert.equal(await page.evaluate(() => window.dishaOpenLink('?q=' + 'x'.repeat(3000))), false);
      assert.equal(await page.evaluate(() => window.dishaOpenLink('?q=coffee')), true);
      await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 4000 });
      assert.deepEqual(errors, []);
    });

    await step('a shared pin with no name opens as a shared place with Directions', async () => {
      await page.evaluate(() => window.dishaOpenLink('?ll=12.9352,77.6245&z=17'));
      await page.waitForFunction(() => window.__disha.router.viewName === 'place', null, { timeout: 4000 });
      await settle(page, 400);
      assert.equal(await text(page, '#panel .view-title'), 'Shared place');
      assert.equal(await pill(page, 'Directions').count(), 1);
    });

    await step('starting real navigation tells the app, and the phone does the talking', async () => {
      await page.evaluate(() => { window.__calls.length = 0; });
      await page.evaluate(() => window.__disha.router.back());
      await settle(page, 300);
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      await page.locator('#panel .btn', { hasText: 'Start' }).first().click();
      await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 4000 });
      assert.deepEqual(await calls('navActive'), [['navActive', true]]);
      assert.ok((await calls('keepAwake')).some((c) => c[1] === true));
      await page.waitForFunction(() => window.__calls.some((c) => c[0] === 'speak'), null, { timeout: 8000 });
      const first = (await calls('speak'))[0];
      assert.equal(first[2], 'en-US');
      assert.equal(await page.evaluate(() => window.__spoken.length), 0, 'the browser voice must stay quiet when the phone speaks');
    });

    await step('GPS readings pushed by the app (screen off) drive guidance', async () => {
      // a point 20% of the way along the route, as the app would push it from the phone's GPS
      const at = await page.evaluate(() => { const r = window.__disha.dir.routes[0]; const goal = r.cum[r.cum.length - 1] * 0.2; let i = 0; while (i < r.cum.length - 1 && r.cum[i] < goal) i++; return { lon: r.coords[i][0], lat: r.coords[i][1] }; });
      await page.evaluate((t) => window.dishaFix(t.lat, t.lon, 5, 9, 90, Date.now() + 60000), at);
      const last = await page.evaluate(() => window.__disha.loc.last);
      assert.ok(Math.abs(last.lat - at.lat) < 1e-9 && Math.abs(last.lon - at.lon) < 1e-9, JSON.stringify(last));
      await page.waitForFunction(() => window.__calls.some((c) => c[0] === 'speak' && /Turn right onto Residency Road/.test(c[1])), null, { timeout: 5000 });
      // an older reading arriving late changes nothing
      await page.evaluate(() => window.dishaFix(1, 1, 5, 9, 90, Date.now() - 600000));
      assert.ok(Math.abs((await page.evaluate(() => window.__disha.loc.last.lat)) - at.lat) < 1e-9);
      assert.equal(await page.evaluate(() => window.__spoken.length), 0);
    });

    await step('a location shared during navigation does not interrupt it', async () => {
      assert.equal(await page.evaluate(() => window.dishaOpenLink('?ll=12.98,77.6&name=Elsewhere')), true);
      await settle(page, 300);
      assert.ok(/Finish navigation first/.test(await text(page, '#toasts')), await text(page, '#toasts'));
      assert.equal(await page.evaluate(() => window.__disha.navActive), true);
      assert.equal(await page.evaluate(() => document.getElementById('nav').hidden), false);
    });

    await step('ending navigation tells the app and silences the phone voice', async () => {
      await page.locator('#nav .nav-bottom .btn.danger').click();
      await page.locator('#modal .btn.danger').waitFor({ state: 'visible', timeout: 3000 });
      await page.locator('#modal .btn.danger').click();
      await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 4000 });
      assert.deepEqual((await calls('navActive')).map((c) => c[1]), [true, false]);
      assert.ok((await calls('stopSpeaking')).length >= 1);
      assert.ok((await calls('keepAwake')).some((c) => c[1] === false));
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · when services fail');
  {
    const state = newState();
    const { page, errors, context } = await fresh(browser, base, { state });
    await step('search service down: friendly message, no crash', async () => {
      state.fail.photon = 5;
      await page.click('#q');
      await page.fill('#q', 'cubbon');
      await page.locator('#suggest .suggest-hint').waitFor({ timeout: 5000 });
      assert.ok(/reach the search service|No matches/.test(await text(page, '#suggest')), await text(page, '#suggest'));
      await page.goBack(); await settle(page, 300);
      state.fail.photon = 0;
    });
    await step('routing service down: error with Retry, then Retry works', async () => {
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      state.fail.valhalla = 6;
      await pill(page, 'Directions').click();
      await page.locator('#panel .notice.err').waitFor({ timeout: 8000 });
      const t = await text(page, '#panel .notice.err');
      assert.ok(t.length > 10, t);
      await shot(page, '14-route-error');
      state.fail.valhalla = 0;
      await page.locator('#panel .notice.err button').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
    });
    await step('Overpass down: category search shows an error state, not an endless spinner', async () => {
      await page.goBack(); await settle(page, 300); await page.goBack(); await settle(page, 300);
      state.fail.overpass = 10;
      await page.locator('#chips .chip', { hasText: 'Fuel' }).click();
      await page.waitForFunction(() => !document.querySelector('#panel .skel') && /No matches|Couldn|trouble|Try again|again/i.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 15000 });
      await shot(page, '15-results-error');
    });
    await step('no uncaught errors while services were failing', async () => {
      const bad = errors.filter((e) => /^pageerror/.test(e));
      assert.deepEqual(bad, []);
    });
    await context.close();

    const s2 = newState(); s2.fail.style = 2;
    const o = await open(browser, base, { state: s2 });
    await waitBoot(o.page); await settle(o.page, 500);
    await step('map style unavailable: falls back to a simple map and tells the person', async () => {
      assert.ok(/simpler map/i.test(await text(o.page, '#toasts')), await text(o.page, '#toasts'));
      assert.equal(await o.page.evaluate(() => window.__disha.map.degraded), true);
      assert.deepEqual(o.errors.filter((e) => /^pageerror/.test(e)), []);
    });
    await o.context.close();
  }

  // ============================================================================================
  console.log('\nDeep links');
  {
    let o = await open(browser, base, { path: '/?ll=12.9716,77.5946&name=Test%20Spot&z=17' });
    await waitBoot(o.page); await settle(o.page, 500);
    await step('?ll= opens that place and centres on it', async () => {
      assert.equal(await view(o.page), 'place');
      assert.ok((await text(o.page, '#panel .view-title')).includes('Test Spot'));
      assert.equal(new URL(o.page.url()).search, '', 'address bar tidied');
      assert.equal(await o.page.evaluate(() => window.__stub.maps[0].getZoom()) > 14, true);
      assert.deepEqual(o.errors, []);
    });
    await o.context.close();

    o = await open(browser, base, { path: '/?route=12.9716,77.5946;12.9763,77.5929&mode=walk' });
    await waitBoot(o.page); await settle(o.page, 600);
    await step('?route= opens directions in the requested mode and plans', async () => {
      assert.equal(await view(o.page), 'directions');
      await o.page.locator('#panel .route').first().waitFor({ timeout: 6000 });
      assert.equal(await o.page.evaluate(() => document.querySelector('#panel .mode.on')?.getAttribute('title')), 'Walk');
      assert.deepEqual(o.errors, []);
    });
    await o.context.close();

    o = await open(browser, base, { path: '/?q=coffee' });
    await waitBoot(o.page); await settle(o.page, 600);
    await step('?q= runs that search', async () => {
      assert.equal(await view(o.page), 'results');
      assert.ok(/coffee/i.test(await text(o.page, '#panel .view-title')));
      assert.deepEqual(o.errors, []);
    });
    await o.context.close();

    o = await open(browser, base, { path: '/?place=garbage&q=' });
    await waitBoot(o.page); await settle(o.page, 400);
    await step('a malformed link is ignored safely', async () => {
      assert.equal(await view(o.page), 'explore');
      assert.deepEqual(o.errors, []);
    });
    await o.context.close();
  }

  // ============================================================================================
  console.log('\nHostile data (names come from the open web)');
  {
    const { page, errors, context } = await fresh(browser, base);
    await step('markup in a place name is shown as text, never run', async () => {
      await page.evaluate(() => { window.__xss = 0; });
      const evil = '<img src=x onerror="window.__xss=1">Evil <b>Cafe</b>';
      await page.evaluate((name) => window.__disha.openPlace({ id: 'n1', name, address: '"><script>window.__xss=2</script>', lat: 12.97, lon: 77.59, kind: 'cafe', label: 'Cafe', osmType: null, osmId: null }, { remember: true }), evil);
      await settle(page, 600);
      const html = await page.evaluate(() => document.querySelector('#panel-scroll').innerHTML);
      assert.ok(!/<img[^>]+onerror/i.test(html.replace(/&lt;/g, '')), 'tag leaked into DOM');
      assert.equal(await page.evaluate(() => window.__xss), 0);
      assert.ok((await text(page, '#panel .view-title')).includes('<img'), 'name should appear literally');
      await page.goBack(); await settle(page, 300);
      assert.equal(await page.evaluate(() => window.__xss), 0);
      const recents = await text(page, '#panel-scroll');
      assert.ok(recents.includes('Evil'), 'in recents as text');
    });
    await step('no errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nDesktop layout');
  {
    const { page, errors, context } = await fresh(browser, base, { device: DESKTOP });
    await step('left column is 392px; zoom buttons visible; chips sit beside it, not on top', async () => {
      const panel = await page.locator('#panel').boundingBox();
      assert.ok(Math.abs(panel.width - 392) < 2, `panel ${panel.width}`);
      assert.equal(await page.locator('.zoom-pair').isVisible(), true);
      const chip = await page.locator('#chips .chip').first().boundingBox();
      assert.ok(chip.x >= panel.x + panel.width, `chips at ${chip.x} overlap panel ending ${panel.x + panel.width}`);
      await shot(page, '20-desktop-explore');
    });
    await step('"/" focuses search, Escape closes it', async () => {
      await page.keyboard.press('/');
      await page.waitForFunction(() => document.activeElement?.id === 'q');
      await settle(page, 200);
      assert.equal(await page.evaluate(() => document.getElementById('suggest').hidden), false);
      await page.keyboard.press('Escape'); await settle(page, 400);
      assert.equal(await page.evaluate(() => document.getElementById('suggest').hidden), true);
    });
    await step('keyboard: arrows move through suggestions, Enter opens one', async () => {
      await page.click('#q');
      await page.fill('#q', 'cubbon');
      await page.locator('#suggest .item', { hasText: 'Cubbon Park' }).first().waitFor();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.locator('#panel .view-title', { hasText: 'Cubbon Park' }).waitFor({ timeout: 5000 });
      await settle(page, 400);
      await shot(page, '21-desktop-place');
    });
    await step('zoom in/out buttons change the zoom by one level', async () => {
      const z0 = await page.evaluate(() => window.__stub.maps[0].getZoom());
      await page.click('#c-zin'); await settle(page, 300);
      const z1 = await page.evaluate(() => window.__stub.maps[0].getZoom());
      assert.ok(Math.abs(z1 - z0 - 1) < 0.01, `${z0} → ${z1}`);
      await page.click('#c-zout'); await settle(page, 300);
      assert.ok(Math.abs((await page.evaluate(() => window.__stub.maps[0].getZoom())) - z0) < 0.01);
    });
    await step('the place sits in the free map area, right of the panel', async () => {
      const m = await mapPoint(page, 77.5929, 12.9763);
      assert.ok(m.x > 392 + 12 && m.x < 1280 && m.y > 0 && m.y < 800, JSON.stringify(m));
    });
    await step('directions + navigation fit the desktop layout', async () => {
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 6000 });
      await shot(page, '22-desktop-directions');
      await page.locator('#panel .btn', { hasText: 'Preview' }).first().click();
      await page.locator('#nav .nav-top').waitFor({ state: 'visible' });
      await settle(page, 1500);
      const top = await page.locator('.nav-top').boundingBox(), bar = await page.locator('.nav-bottom').boundingBox();
      assert.ok(top.width <= 421 && bar.width <= 421);
      await shot(page, '23-desktop-nav');
      await page.locator('#nav .nav-bottom .btn.danger').click();
      await page.locator('#modal .btn.danger').click();
      await settle(page, 400);
    });
    await step('dark theme on desktop', async () => {
      await page.emulateMedia({ colorScheme: 'dark' }); await settle(page, 400);
      await shot(page, '24-desktop-dark');
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · dark + RTL-safe + small screen');
  {
    const { page, errors, context } = await fresh(browser, base, { device: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, colorScheme: 'dark' });
    await step('320×568 dark: nothing overflows horizontally', async () => {
      const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(over, false);
      await shot(page, '30-small-dark');
      await searchAndOpen(page, 'third wave', 'Third Wave Coffee');
      await shot(page, '31-small-place-dark');
      const sw = await page.evaluate(() => [...document.querySelectorAll('#panel *')].filter((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX === 'visible').map((e) => e.className || e.tagName).slice(0, 5));
      assert.deepEqual(sw, [], `overflowing elements: ${sw}`);
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (failed.length) { console.log('\nFAILED:'); failed.forEach((f) => console.log(` - ${f.name}`)); process.exit(1); }
