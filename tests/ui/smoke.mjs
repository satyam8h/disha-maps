// Browser smoke test: drives the real UI in headless Chrome against a stubbed map library and
// fake services (see harness.mjs). It checks that every flow works and nothing throws. It cannot
// check how the map itself looks, real data, GPS hardware, or voice output.
//
//   node tests/ui/smoke.mjs          screenshots go to $SHOTS (default ./screenshots)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serve, launch, open, waitBoot, newState, PHONE, DESKTOP } from './harness.mjs';
import * as fx from './fixtures.mjs';
import HI from '../../js/i18n-hi.js';
import { CONFIG } from '../../js/config.js';
import { LOOKS, ink } from '../../js/looks.js';

const NIGHT_WATER = ink(LOOKS[CONFIG.look].dark.water);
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
// The phone moves along the last stretch of the route being navigated to its end, the way a real GPS
// reports it, then stands still there (no new readings: the app must still notice the arrival).
async function approachEnd(page, context) {
  const pts = await page.evaluate(async () => {
    const { pointAlong } = await import('/js/geo.js');
    const r = window.__disha.navigator.route, total = r.cum[r.cum.length - 1];
    return [150, 110, 70, 40, 15, 0].map((d) => { const p = pointAlong(r.coords, r.cum, Math.max(0, total - d)).coord; return { lon: p[0], lat: p[1] }; });
  });
  for (const c of pts) { await context.setGeolocation({ latitude: c.lat, longitude: c.lon, accuracy: 5 }); await page.waitForTimeout(250); }
}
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
    await step('a DIGIPIN opens its spot, on Enter too, and the card shows and copies the same code, with no network', async () => {
      await context.grantPermissions(['geolocation', 'clipboard-read', 'clipboard-write']);
      await page.route(/photon\.komoot|nominatim|overpass/, (r) => r.abort());
      await page.fill('#q', 'digipin 4p3-jk8-c83m');
      const row = page.locator('#suggest .item').first();
      await row.waitFor();
      assert.match(await row.innerText(), /4P3 JK8C 83M[\s\S]*Go to this DIGIPIN/);
      await shot(page, '02a-digipin-search');
      await page.press('#q', 'Enter');
      const code = page.locator('#panel .kv', { hasText: 'DIGIPIN' });
      await code.waitFor({ timeout: 5000 });
      assert.match(await code.innerText(), /4P3 JK8C 83M/);
      await page.evaluate(() => { document.getElementById('panel-scroll').scrollTop = 0; });
      await code.click();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '4P3JK8C83M');
      await shot(page, '02b-digipin-card');
      await page.unroute(/photon\.komoot|nominatim|overpass/);
      await page.goBack();
      await settle(page, 400);
      await page.click('#q');
      await settle(page);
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
      assert.ok(/4P3 [2-9CFJKLMPT]{4} [2-9CFJKLMPT]{3}/.test(t), 'no DIGIPIN');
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
      await page.locator('#panel .route').nth(1).waitFor({ timeout: 4000 }).catch(() => {}); // (the second one can come a moment later)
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
      // a long trip on a narrow phone: the words in the bar need two rows, and what stands above it moves up
      const eta = await page.evaluate(() => { const e = document.querySelector('.nav-rem'), was = e.textContent; e.textContent = '10 hr 45 min · 1,240 km'; return was; });
      await settle(page, 200);
      const now = {};
      for (const [k, q] of [['bar', '.nav-bottom'], ['speed', '.nav-speed'], ['buttons', '.nav-fabs'], ['credits', '#mapinfo']]) now[k] = await page.locator(q).boundingBox();
      assert.ok(now.bar.height > bar.height + 8, `two rows: ${J(now.bar)}`);
      for (const k of ['speed', 'buttons', 'credits']) assert.ok(!hit(now[k], now.bar), `${k} ${J(now[k])} under the bar ${J(now.bar)}`);
      await page.evaluate((was) => { document.querySelector('.nav-rem').textContent = was; }, eta);
    });
    await step('the puck follows the route and the covered part of the line is greyed', async () => {
      await page.locator('.nav-sim button', { hasText: '8×' }).click();
      await page.waitForFunction(() => window.__stub.calls['paint:d-route:line-gradient'] > 2, null, { timeout: 12000 });
      assert.ok(await page.locator('.mk-me.nav').count() === 1);
    });
    await step('arriving shows the arrival card; Done returns to planning with the sheet back', async () => {
      await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 30000 });
      await shot(page, '06-arrived');
      await page.locator('#nav .nav-arrive .btn.primary', { hasText: 'Done' }).click();
      await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 4000 });
      assert.equal(await page.evaluate(() => document.getElementById('controls').hidden), false);
      assert.equal(await page.evaluate(() => document.getElementById('panel').hidden), false);
      assert.equal(await page.evaluate(() => window.__disha.navActive), false);
      assert.equal(await page.evaluate(() => document.getElementById('app').classList.contains('navigating')), false);
    });
    await step('Preview again, then End asks for confirmation and really ends, with the map flat and north up', async () => {
      await page.locator('#panel .btn', { hasText: 'Preview' }).first().click();
      await page.locator('#nav .nav-top').waitFor({ state: 'visible' });
      await page.waitForFunction(() => window.__stub.maps[0].getPitch() > 20, null, { timeout: 5000 });
      await page.locator('#nav .nav-bottom .btn.danger').click();
      await page.locator('#modal .btn.danger').waitFor({ state: 'visible', timeout: 3000 });
      await page.locator('#modal .btn.danger').click();
      await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 4000 });
      assert.equal(await page.evaluate(() => window.__disha.navActive), false);
      await settle(page, 300);
      assert.deepEqual(await page.evaluate(() => { const m = window.__stub.maps[0]; return [Math.abs(Math.round(m.getBearing())), Math.round(m.getPitch())]; }), [0, 0]);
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
      assert.equal(await stubCalls(page, 'setStyle'), before, 'changed in place, not built again');
      assert.equal(await page.evaluate(() => window.__stub.maps[0].getLayer('water').paint['fill-color']), NIGHT_WATER);
      assert.equal(await page.locator('.map-before').count(), 1, 'the old look stays on top while the new one is prepared');
      await page.waitForFunction(() => !document.querySelector('.map-before'), null, { timeout: 3000 });
      assert.equal(await page.evaluate(() => document.querySelector('meta[name="theme-color"]').content), '#17181c');
      // overlays are still there, in their dark colours
      assert.equal(await page.evaluate(() => window.__stub.maps[0].getLayer('d-route-casing').paint['line-color']), '#2a0f1b');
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
    await step('live traffic: off at first, on from Map layers, credited, remembered', async () => {
      const layer = () => page.evaluate(() => window.__stub.maps[0].getLayer('disha-traffic').layout.visibility);
      assert.equal(await layer(), 'none');
      assert.ok(!/TomTom/.test(await text(page, '#attrib')));
      const set = await page.evaluate(() => window.__stub.calls.setStyle || 0);
      await page.evaluate(() => document.querySelector('#c-layers').click());
      await page.locator('#modal .setting', { hasText: 'Live traffic' }).click();
      await settle(page, 200);
      assert.equal(await layer(), 'visible');
      assert.ok(/TomTom/.test(await text(page, '#attrib')), 'credit');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('disha:settings')).traffic), true);
      assert.equal(await page.evaluate(() => window.__stub.calls.setStyle || 0), set, 'changed in place');
      await shot(page, '08b-traffic-switch');
      await page.locator('#modal .setting', { hasText: 'Live traffic' }).click();
      assert.equal(await layer(), 'none');
      await page.locator('#modal .btn', { hasText: 'Done' }).click();
      await settle(page, 400);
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
      assert.equal(await stubCalls(page, 'setStyle'), before, 'changed in place');
      assert.ok(/Esri/.test(await text(page, '#attrib')));
      const vis = await page.evaluate(() => window.__stub.maps[0].getLayer('disha-imagery').layout.visibility);
      assert.equal(vis, 'visible');
      // where there is no close satellite photo, nobody is told that the connection is bad
      const failing = (source, z, n) => page.evaluate(([source, z, n]) => { const m = window.__stub.maps[0]; for (let i = 0; i < n; i++) m.fire('error', { sourceId: source, error: new Error('Failed to fetch'), tile: { tileID: { key: `${z}/${i}`, canonical: { z, x: i, y: 0 } } } }); }, [source, z, n]);
      await failing('disha-imagery', 19, 8); await failing('disha-imagery', 19, 8); await settle(page, 200);
      assert.ok(!/trouble loading/.test(await page.evaluate(() => document.body.innerText)), 'no false alarm');
      assert.ok(/NASA/.test(await text(page, '#attrib')), 'the world picture under it is credited too');
      assert.equal(await page.evaluate(() => window.__stub.maps[0].getLayer('disha-world').layout.visibility), 'visible');
      await shot(page, '10-satellite');
      await page.click('#c-layers');
      await page.locator('#modal .layer-opt', { hasText: 'Default' }).click();
      await settle(page, 400);
      assert.ok(!/Esri|NASA/.test(await text(page, '#attrib')));
      assert.equal(await page.evaluate(() => window.__stub.maps[0].getLayer('disha-world').layout.visibility), 'none');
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
        window.__pins = 0; window.__disha.map.on('longpress', () => { window.__pins++; });
        const el = document.querySelector('#map .maplibregl-canvas-container');
        const t = new Touch({ identifier: 7, target: el, clientX: 150, clientY: 260 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
      });
      await settle(page, 900);
      await page.locator('#panel .view-title', { hasText: 'Dropped pin' }).waitFor({ timeout: 3000 });
      assert.equal(await page.evaluate(() => window.__pins), 1, 'the map library reports a held finger as well: still one pin');
      // Letting go after a second is not a tap on the shop underneath, also if the browser calls it a click.
      await page.evaluate(() => {
        const el = document.querySelector('#map .maplibregl-canvas-container');
        const c = window.__disha.map.view().center;
        window.__stub.features = (geom, layers) => (layers.includes('disha-poi') ? [{ layer: { id: 'disha-poi' }, geometry: { type: 'Point', coordinates: c }, properties: { class: 'cafe', name: 'Shop Underneath' } }] : []);
        el.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [], bubbles: true }));
        el.dispatchEvent(new MouseEvent('click', { clientX: 150, clientY: 260, bubbles: true }));
      });
      await settle(page, 300);
      await page.evaluate(() => { window.__stub.features = null; });
      assert.match(await text(page, '#panel .view-title'), /Dropped pin/);
    });
    await step('holding a finger on a pin does not drop another one', async () => {
      await page.evaluate(() => {
        const el = document.querySelector('.mk .mk-pin');
        const t = new Touch({ identifier: 8, target: el, clientX: 150, clientY: 260 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
      });
      await settle(page, 900);
      await page.evaluate(() => { document.querySelector('.mk .mk-pin').dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [], bubbles: true })); });
      assert.equal(await page.evaluate(() => window.__pins), 1);
      await page.goBack(); await settle(page, 300);
    });
    // ---- far away, a press means the area under the finger ----
    const press = async (zoom, [lon, lat], label = null) => {
      await page.evaluate(({ zoom, lon, lat, label }) => {
        window.__stub.features = label && ((geom, layers) => (layers.includes(label.layer) ? [{ layer: { id: label.layer }, geometry: { type: 'Point', coordinates: [lon, lat] }, properties: label.own ? { en: label.name, own: label.own } : { name: label.name, name_en: label.name } }] : []));
        window.__stub.maps[0].jumpTo({ center: [lon, lat], zoom });
      }, { zoom, lon, lat, label });
      await settle(page, 300);
      const p = await mapPoint(page, lon, lat);
      await page.evaluate(({ x, y }) => document.querySelector('#map .maplibregl-canvas-container').dispatchEvent(new MouseEvent('contextmenu', { clientX: x, clientY: y, bubbles: true, cancelable: true })), p);
    };
    const onMap = () => page.evaluate(() => {
      const map = window.__stub.maps[0], of = (id) => map.getSource(id)._s.data.features;
      return { outline: of('d-area').length, name: of('d-area-name')[0]?.properties.text || '', shown: map.getLayer('d-area-line').layout.visibility, zoom: map.getZoom() };
    });
    for (const [zoom, title, kind, sees] of [[4.65, 'Bihar', 'State', [5, 6.6]], [8, 'Patna', 'District', [7, 9]], [11.4, 'Patna', 'City', [9.5, 11.4]]]) {
      await step(`a long press at zoom ${zoom} selects the ${kind.toLowerCase()}: outline and name, no pin, all of it in view`, async () => {
        await press(zoom, [85.18, 25.6]);
        await page.locator('#panel .view-title', { hasText: title }).waitFor({ timeout: 6000 });
        await settle(page, 400);
        const m = await onMap();
        assert.deepEqual([m.outline, m.name, m.shown], [1, title, 'visible']);
        assert.ok(m.zoom > sees[0] && m.zoom < sees[1], `zoom ${m.zoom}`);
        assert.equal(await page.locator('.mk-pin:not(.sm)').count(), 0);
        const card = await text(page, '#panel');
        assert.ok(card.includes(kind) && /बिहार|पटना/.test(card) && /Pin exact spot/.test(card), card);
        assert.equal(/Plus code/.test(card), kind === 'City', 'a code for one spot is not for a whole state');
        assert.equal(await page.inputValue('#q'), title);
        await shot(page, `11-area-${kind.toLowerCase()}`);
      });
    }
    await step('"Pin exact spot" pins the spot that was pressed, close enough to see it', async () => {
      await page.locator('#panel .pill', { hasText: 'Pin exact spot' }).click();
      await page.locator('#panel .view-title', { hasText: 'Dropped pin' }).waitFor({ timeout: 4000 });
      await page.waitForFunction(() => /25\.6\d+° N, 85\.1[78]\d+° E/.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 4000 });
      const m = await onMap();
      assert.deepEqual([m.outline, m.name, m.shown], [0, '', 'none']);
      assert.ok(m.zoom > 16);
      assert.equal(await page.locator('.mk-pin:not(.sm)').count(), 1);
    });
    await step('a tap on the name of a state selects the state and does not dive down to a street', async () => {
      await press(4.65, [85.91, 25.64], { layer: 'label_state_own_1', name: 'Bihar', own: 'बिहार' });
      await page.locator('#panel .view-title', { hasText: 'Bihar' }).waitFor({ timeout: 6000 });
      await page.goBack(); await settle(page, 400);
      await page.evaluate(() => window.__stub.maps[0].jumpTo({ center: [85.91, 25.64], zoom: 4.65 }));
      await settle(page, 300);
      const p = await mapPoint(page, 85.91, 25.64);
      await page.touchscreen.tap(p.x, p.y);
      await page.locator('#panel .view-title', { hasText: 'Bihar' }).waitFor({ timeout: 6000 });
      await page.waitForFunction(() => window.__stub.maps[0].getSource('d-area')._s.data.features.length === 1, null, { timeout: 6000 });
      await settle(page, 400);
      const m = await onMap();
      assert.ok(m.zoom > 5 && m.zoom < 6.6, `zoom ${m.zoom}`);
      assert.equal(await page.locator('.mk-pin:not(.sm)').count(), 0);
      assert.ok(!/Pin exact spot/.test(await text(page, '#panel')));
      await page.evaluate(() => { window.__stub.features = null; });
    });
    await step('Back from directions finds the area as it was, and closing it clears the map', async () => {
      await page.evaluate(() => window.__disha.router.open('saved', {}));
      await settle(page, 300);
      assert.equal((await onMap()).outline, 0);
      await page.goBack(); await settle(page, 500);
      assert.match(await text(page, '#panel .view-title'), /Bihar/);
      assert.equal((await onMap()).outline, 1);
      await page.goBack(); await settle(page, 300);
      const m = await onMap();
      assert.deepEqual([m.outline, m.name], [0, '']);
    });
    await step('a press on the sea, or without an answer, is a pin as before', async () => {
      await press(5, [66, 15]);
      await page.locator('#panel .view-title', { hasText: 'Dropped pin' }).waitFor({ timeout: 6000 });
      assert.equal(await page.locator('.mk-pin:not(.sm)').count(), 1);
      state.fail.nominatim = 1;
      await press(5, [84.2, 26.1]);
      await page.locator('.toast', { hasText: 'here is the exact spot' }).waitFor({ timeout: 6000 });
      assert.match(await text(page, '#panel .view-title'), /Dropped pin/);
      await page.goBack(); await settle(page, 300);
      await page.evaluate(({ c }) => window.__stub.maps[0].jumpTo({ center: [c.lon, c.lat], zoom: 17 }), { c: { lon: 77.5948, lat: 12.9722 } });
      await settle(page, 300);
    });
    await step('a category chip searches near me and lists results with pins', async () => {
      await page.locator('#chips .chip', { hasText: 'Coffee' }).click();
      await page.locator('#panel .view-title', { hasText: 'Coffee' }).waitFor({ timeout: 6000 });
      await page.locator('.mk-pin.sm').first().waitFor({ timeout: 6000 }); // the grey rows shown while it searches are rows too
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
    await step('zoomed in to one street, a category still looks 2 km around, and finding places does not offer "Search this area"', async () => {
      const asked = [];
      const note = (r) => { if (/overpass/.test(r.url())) asked.push(decodeURIComponent(r.postData() || '')); };
      page.on('request', note);
      await page.evaluate(() => { const m = window.__stub.maps[0]; m._zoom = 18.5; });
      await page.locator('#chips .chip', { hasText: 'Coffee' }).click();
      await page.locator('#panel .item').first().waitFor({ timeout: 9000 });
      await settle(page, 1200);
      page.off('request', note);
      assert.match(asked[0], /around:2000,/);
      assert.equal(await page.locator('.search-area').count(), 0);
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
  console.log('\nPhone · opening where you are');
  {
    const centre = () => page0.evaluate(() => window.__disha.map.view());
    let page0 = null;
    const near = (v, lat, lon, tol = 0.02) => Math.abs(v.center[1] - lat) < tol && Math.abs(v.center[0] - lon) < tol;
    const waitView = (page, fn, arg, timeout = 6000) => page.waitForFunction(fn, arg, { timeout });
    const ONE = { lat: fx.CENTER.lat, lon: fx.CENTER.lon };
    // A real first visit reports "prompt"; headless Chrome reports "denied" for a permission nobody granted.
    const PROMPT = `try { const q = navigator.permissions.query.bind(navigator.permissions); navigator.permissions.query = (d) => (d && d.name === 'geolocation' ? Promise.resolve({ state: 'prompt' }) : q(d)); } catch (e) {}`;

    // 1. first run, location already allowed: straight to the person
    {
      const o = await fresh(browser, base, { seedView: false });
      page0 = o.page;
      await step('first run with location allowed opens at your position, not over the country', async () => {
        await waitView(o.page, (c) => { const v = window.__disha.map.view(); return v.zoom >= 15 && Math.abs(v.center[1] - c.lat) < 0.02 && Math.abs(v.center[0] - c.lon) < 0.02; }, ONE);
        assert.equal(await o.page.locator('.askcard').count(), 0);
        assert.ok(await o.page.evaluate(() => !!document.querySelector('.mk-me')), 'blue dot missing');
        await shot(o.page, '19-opens-at-me');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // 2. first run, location not yet allowed: a card, once
    {
      const o = await fresh(browser, base, { seedView: false, permissions: [], init: PROMPT });
      page0 = o.page;
      await step('first run without permission shows the "See where you are" card and leaves the map alone', async () => {
        await o.page.locator('.askcard').waitFor({ timeout: 4000 });
        const t = await text(o.page, '.askcard');
        assert.ok(/See where you are/.test(t) && /Use my location/.test(t) && /Not now/.test(t), t);
        assert.ok((await centre()).zoom < 6, 'the map should not move yet');
        assert.equal(await o.page.evaluate(() => document.getElementById('panel').dataset.snap), 'half');
        await shot(o.page, '20-ask-card');
      });
      await step('Not now dismisses the card for good', async () => {
        await o.page.locator('.askcard .btn', { hasText: 'Not now' }).click();
        await settle(o.page, 300);
        assert.equal(await o.page.locator('.askcard').count(), 0);
        await o.page.reload({ waitUntil: 'domcontentloaded' });
        await waitBoot(o.page); await settle(o.page, 900);
        assert.equal(await o.page.locator('.askcard').count(), 0);
        assert.equal(await o.page.evaluate(() => localStorage.getItem('disha:locask')), 'true');
      });
      await o.context.close();
    }

    // 2b. location blocked: respected, no card, no nagging
    {
      const o = await fresh(browser, base, { seedView: false, permissions: [] });
      page0 = o.page;
      await step('location blocked in the browser: no card, the map stays put', async () => {
        await o.page.waitForTimeout(2200);
        assert.equal(await o.page.locator('.askcard').count(), 0);
        assert.ok((await centre()).zoom < 6);
        assert.equal(await text(o.page, '#toasts'), '');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // 2c. Explore nearby with no location yet, the sheet pulled all the way up (as people often have it)
    {
      // A phone whose first position comes late, or never: answers after `ms`, with a position or a timeout.
      const GEO = (ok, ms) => `(() => { const g = navigator.geolocation; g.watchPosition = () => 1; g.clearWatch = () => {};
        g.getCurrentPosition = (yes, no) => setTimeout(() => ${ok}
          ? yes({ coords: { latitude: ${fx.CENTER.lat}, longitude: ${fx.CENTER.lon}, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() })
          : no({ code: 3, message: 'Timeout expired', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), ${ms}); })();`;
      const pullUp = async (page) => { await page.evaluate(() => window.__disha.panel.setSnap('full')); await settle(page, 450); };
      const tapCategory = (page, name) => page.locator('#panel .cats button', { hasText: name }).click();
      const toastOnScreen = async (page, want) => {
        const box = page.locator('#toasts .toast', { hasText: want });
        await box.waitFor({ state: 'visible', timeout: 4000 });
        const b = await box.boundingBox(), vh = page.viewportSize().height;
        assert.ok(b && b.y >= 0 && b.y + b.height <= vh, `the message is off the screen: ${JSON.stringify(b)} in ${vh}`);
      };
      const snap = (page) => page.evaluate(() => document.getElementById('panel').dataset.snap);
      {
        const o = await fresh(browser, base, { seedView: false, permissions: [] });
        await step('location blocked, sheet pulled up: a category tap explains on screen and lowers the sheet', async () => {
          await pullUp(o.page);
          await tapCategory(o.page, 'Coffee');
          await toastOnScreen(o.page, 'Zoom in on the map to search there. Or allow location for this site');
          await o.page.waitForFunction(() => document.getElementById('panel').dataset.snap === 'half', null, { timeout: 3000 });
          assert.equal(await view(o.page), 'explore');
          await shot(o.page, '18b-nearby-no-location');
          assert.deepEqual(o.errors, []);
        });
        await o.context.close();
      }
      {
        const o = await fresh(browser, base, { seedView: false, permissions: [], init: PROMPT + GEO(false, 1500) });
        await step('a slow location that never comes: "Finding your location…" at once, then a way on with Try again', async () => {
          await pullUp(o.page);
          await tapCategory(o.page, 'Restaurants');
          await toastOnScreen(o.page, 'Finding your location…');
          await toastOnScreen(o.page, 'Couldn’t find your location. Zoom in on the map to search there, or try again.');
          assert.equal(await snap(o.page), 'half');
          await o.page.locator('#toasts .toast-action', { hasText: 'Try again' }).click();
          await toastOnScreen(o.page, 'Finding your location…');
          assert.deepEqual(o.errors, []);
        });
        await o.context.close();
      }
      {
        const o = await fresh(browser, base, { seedView: false, permissions: [], init: PROMPT + GEO(true, 1200) });
        await step('a slow location that comes: the wait is shown, then the results open and the message goes', async () => {
          await pullUp(o.page);
          await tapCategory(o.page, 'Coffee');
          await toastOnScreen(o.page, 'Finding your location…');
          await o.page.locator('#panel .view-title', { hasText: 'Coffee' }).waitFor({ timeout: 6000 });
          assert.equal(await o.page.locator('#toasts .toast', { hasText: 'Finding your location' }).count(), 0, 'the waiting message stayed');
          assert.deepEqual(o.errors, []);
        });
        await o.context.close();
      }
    }

    // 3. the card's button asks, and then goes to the person
    {
      const o = await fresh(browser, base, { seedView: false, permissions: [], init: PROMPT });
      page0 = o.page;
      await step('Use my location asks for permission and flies to you', async () => {
        await o.page.locator('.askcard').waitFor({ timeout: 4000 });
        await o.context.grantPermissions(['geolocation']);
        await o.page.locator('.askcard .btn', { hasText: 'Use my location' }).click();
        await waitView(o.page, (c) => { const v = window.__disha.map.view(); return v.zoom >= 15 && Math.abs(v.center[1] - c.lat) < 0.02; }, ONE);
        assert.equal(await o.page.locator('.askcard').count(), 0);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // 4. a returning person: fresh view kept, stale view replaced
    {
      const delhi = (ageMs) => `try { localStorage.setItem('disha:lastview', JSON.stringify({ center: [77.209, 28.6139], zoom: 12, ts: Date.now() - ${ageMs} })); } catch (e) {}`;
      const kept = await fresh(browser, base, { seedView: false, init: delhi(5 * 60 * 1000) });
      page0 = kept.page;
      await step('a map you were just looking at stays where you left it', async () => {
        await kept.page.waitForTimeout(2500);
        const v = await centre();
        assert.ok(near(v, 28.6139, 77.209, 0.05) && Math.abs(v.zoom - 12) < 0.5, JSON.stringify(v));
      });
      await kept.context.close();
      const old = await fresh(browser, base, { seedView: false, init: delhi(3 * 3600 * 1000) });
      page0 = old.page;
      await step('a map from hours ago gives way to where you are now', async () => {
        await waitView(old.page, (c) => { const v = window.__disha.map.view(); return v.zoom >= 15 && Math.abs(v.center[1] - c.lat) < 0.02; }, ONE);
      });
      await old.context.close();
    }

    // 5. a link keeps its own destination
    {
      const o = await open(browser, base, { seedView: false, path: '/?ll=12.9352,77.6245&z=17&name=Koramangala%20Cafe' });
      page0 = o.page;
      await waitBoot(o.page);
      await step('opening a link goes to the link, not to you', async () => {
        await o.page.waitForTimeout(2500);
        const v = await centre();
        assert.ok(near(v, 12.9352, 77.6245, 0.01), JSON.stringify(v));
        assert.equal(await text(o.page, '#panel .view-title'), 'Koramangala Cafe');
      });
      await o.context.close();
    }

    // 6. inside the Android app the app's own permission decides
    {
      const bridge = (allowed) => `window.DishaAndroid = { hasLocationPermission: () => ${allowed}, keepAwake() {}, setBars() {}, navActive() {} };`;
      const yes = await fresh(browser, base, { seedView: false, init: bridge(true) });
      page0 = yes.page;
      await step('the Android app says location is allowed: opens at your position', async () => {
        await waitView(yes.page, (c) => { const v = window.__disha.map.view(); return v.zoom >= 15 && Math.abs(v.center[1] - c.lat) < 0.02; }, ONE);
      });
      await yes.context.close();
      const no = await fresh(browser, base, { seedView: false, init: bridge(false) });
      page0 = no.page;
      await step('the Android app says location is not allowed: shows the card even if the browser would allow it', async () => {
        await no.page.locator('.askcard').waitFor({ timeout: 4000 });
        assert.ok((await centre()).zoom < 6);
      });
      await no.context.close();
      const blocked = await fresh(browser, base, { seedView: true, permissions: [], init: bridge(false) });
      page0 = blocked.page;
      await step('a blocked location in the app points to the phone settings, not browser settings', async () => {
        await blocked.page.click('#c-locate');
        await blocked.page.locator('#toasts .toast').waitFor({ timeout: 5000 });
        const t = await text(blocked.page, '#toasts');
        assert.ok(/Settings/.test(t) && /Disha/.test(t) && !/browser/i.test(t), t);
      });
      await blocked.context.close();
    }
  }

  // ============================================================================================
  console.log('\nPhone · voice search');
  {
    // A stand-in recogniser. It answers like the real one does: interim words first, then the final text.
    const FAKE = `(() => {
      window.__voice = { starts: 0, lang: null, next: { type: 'result', text: 'cubbon park' } };
      class FakeSR {
        start() {
          const v = window.__voice, n = v.next; v.starts++; v.lang = this.lang;
          const say = (t, f) => this.onresult && this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: f })] });
          setTimeout(() => {
            if (n.type === 'result') { say(n.text.slice(0, 3), false); setTimeout(() => say(n.text, true), 500); }
            else if (n.type === 'error') { this.onerror && this.onerror({ error: n.code }); this.onend && this.onend(); }
            else if (n.type === 'silence') { this.onend && this.onend(); }
          }, 150);
        }
        stop() { this.onend && this.onend(); }
        abort() {}
      }
      window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
    })();`;
    const NONE = `Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true }); Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true });`;
    const bridge = (extra = '') => `window.__voice = { native: null }; window.DishaAndroid = { keepAwake() {}, setBars() {}, navActive() {}, ${extra} };`;
    const mic = (page) => page.locator('#sb-mic');
    const next = (page, n) => page.evaluate((x) => { window.__voice.next = x; }, n);
    const toast = (page) => page.locator('#toasts .toast').last();
    const settingOf = (page, k, v) => page.evaluate(async ([key, val]) => { (await import('/js/storage.js')).setSetting(key, val); }, [k, v]);

    // ---- in a browser that can listen ----
    {
      const o = await fresh(browser, base, { init: FAKE });
      const page = o.page;
      await step('the mic shows in the search bar; typing swaps it for the X, clearing brings it back', async () => {
        assert.equal(await mic(page).isVisible(), true);
        assert.equal(await page.locator('#sb-clear').isVisible(), false);
        await shot(page, '21-mic');
        await page.click('#q'); await page.fill('#q', 'cub');
        assert.equal(await mic(page).isVisible(), false);
        assert.equal(await page.locator('#sb-clear').isVisible(), true);
        await page.locator('#sb-clear').click(); await settle(page, 200);
        assert.equal(await mic(page).isVisible(), true);
        await page.goBack(); await settle(page, 400);
        assert.equal(await view(page), 'explore');
      });
      await step('tap the mic, say a place: it listens, shows what it hears, then searches', async () => {
        await next(page, { type: 'result', text: 'cubbon park' });
        await mic(page).click();
        assert.ok(await page.evaluate(() => document.getElementById('sb-mic').classList.contains('listening')));
        assert.equal(await page.inputValue('#q').then(() => page.getAttribute('#q', 'placeholder')), 'Listening…');
        await page.waitForFunction(() => document.getElementById('q').placeholder === 'cub', null, { timeout: 3000 });
        await shot(page, '22-listening');
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 4000 });
        assert.equal(await text(page, '#panel .view-title'), 'cubbon park');
        assert.equal(await page.evaluate(() => document.getElementById('sb-mic').classList.contains('listening')), false);
        assert.equal(await page.getAttribute('#q', 'placeholder'), 'Search Disha');
        assert.equal(await page.evaluate(() => window.__voice.lang), await page.evaluate(() => navigator.language)); // the browser's own en-IN is kept
        assert.deepEqual(o.errors, []);
      });
      await step('Back from the results returns to the map', async () => {
        await page.goBack(); await settle(page, 500);
        assert.equal(await view(page), 'explore');
        assert.equal(await page.evaluate(() => document.getElementById('suggest').hidden), true);
      });
      await step('saying a kind of place opens that category', async () => {
        await next(page, { type: 'result', text: 'coffee' });
        await mic(page).click();
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 4000 });
        assert.equal(await page.evaluate(() => document.querySelector('#chips .chip.on')?.textContent.trim()), 'Coffee');
        await page.goBack(); await settle(page, 500);
      });
      await step('nothing heard: a friendly note, and the map is left alone', async () => {
        await next(page, { type: 'silence' });
        await mic(page).click();
        await toast(page).waitFor({ timeout: 3000 });
        assert.match(await toast(page).innerText(), /Didn’t catch that/);
        assert.equal(await view(page), 'explore');
        assert.equal(await page.evaluate(() => document.getElementById('sb-mic').classList.contains('listening')), false);
      });
      await step('a blocked microphone says so', async () => {
        await next(page, { type: 'error', code: 'not-allowed' });
        await mic(page).click();
        await page.waitForFunction(() => /microphone/i.test(document.getElementById('toasts').innerText), null, { timeout: 3000 });
      });
      await step('tapping the mic again while listening finishes early', async () => {
        await next(page, { type: 'hold' });
        await mic(page).click();
        assert.ok(await page.evaluate(() => document.getElementById('sb-mic').classList.contains('listening')));
        await mic(page).click();
        await page.waitForFunction(() => !document.getElementById('sb-mic').classList.contains('listening'), null, { timeout: 3000 });
        assert.equal(await page.evaluate(() => window.__voice.starts), await page.evaluate(() => window.__voice.starts));
      });
      await step('the speaking language from Settings is what it listens for', async () => {
        await settingOf(page, 'voiceLang', 'hi-IN');
        await next(page, { type: 'result', text: 'cubbon park' });
        await mic(page).click();
        await page.waitForFunction(() => window.__voice.lang === 'hi-IN', null, { timeout: 3000 });
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 4000 });
        await settingOf(page, 'voiceLang', 'en-US');
      });
      await step('no console errors', async () => assert.deepEqual(o.errors, []));
      await o.context.close();
    }

    // ---- choosing a starting point by voice ----
    {
      const o = await fresh(browser, base, { init: FAKE });
      const page = o.page;
      await step('choosing a starting point shows the search box so you can type, and puts it away afterwards', async () => {
        await page.evaluate(() => window.__disha.directionsTo(null));
        await page.waitForFunction(() => window.__disha.router.viewName === 'directions', null, { timeout: 4000 });
        assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true, 'search bar tucked away in directions');
        await page.locator('#panel .wp').first().click();
        await page.waitForFunction(() => !document.getElementById('suggest').hidden, null, { timeout: 3000 });
        assert.equal(await page.locator('#q').isVisible(), true, 'the box must be on screen');
        assert.equal(await page.getAttribute('#q', 'placeholder'), 'Choose starting point');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'q', 'and ready for typing');
        await shot(page, '23-pick-start');
        await page.fill('#q', 'cubbon');
        await page.locator('#suggest .item', { hasText: 'Cubbon Park' }).first().click();
        await page.waitForFunction(() => document.getElementById('suggest').hidden, null, { timeout: 3000 });
        await page.waitForFunction(() => /Cubbon Park/.test(document.querySelector('#panel .wp .txt')?.textContent || ''), null, { timeout: 4000 });
        assert.equal(await view(page), 'directions');
        assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true, 'search bar tucked away again');
        assert.deepEqual(o.errors, []);
      });
      await step('picking a starting point by voice: the words fill the box and suggestions appear, nothing is chosen for you', async () => {
        await page.locator('#panel .wp').first().click();
        await page.waitForFunction(() => !document.getElementById('suggest').hidden, null, { timeout: 3000 });
        await next(page, { type: 'result', text: 'apollo' });
        await mic(page).click();
        await page.waitForFunction(() => document.getElementById('q').value === 'apollo', null, { timeout: 4000 });
        await page.locator('#suggest .item', { hasText: 'Apollo Pharmacy' }).first().waitFor({ timeout: 5000 });
        assert.equal(await view(page), 'directions');
        assert.equal(await page.evaluate(() => document.getElementById('suggest').hidden), false);
        assert.deepEqual(o.errors, []);
      });
      await step('Back out of the list returns to directions with the box tucked away', async () => {
        await page.goBack(); await settle(page, 500);
        assert.equal(await view(page), 'directions');
        assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true);
        assert.equal(await page.evaluate(() => document.getElementById('suggest').hidden), true);
      });
      await o.context.close();
    }

    // ---- in the Android app: the phone's own recogniser ----
    {
      const o = await fresh(browser, base, { init: bridge("hasVoiceSearch() { return true; }, startVoiceSearch(lang, prompt) { window.__voice.native = [lang, prompt]; setTimeout(() => window.dishaVoiceResult && window.dishaVoiceResult('Cubbon Park.'), 200); }") });
      const page = o.page;
      await step('the app: the mic asks the phone to listen and the answer arrives through the page', async () => {
        assert.equal(await mic(page).isVisible(), true);
        await mic(page).click();
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 4000 });
        assert.deepEqual(await page.evaluate(() => window.__voice.native), [await page.evaluate(() => navigator.language), 'Search Disha']);
        assert.equal(await text(page, '#panel .view-title'), 'Cubbon Park');
        assert.equal(await page.evaluate(() => typeof window.dishaVoiceResult), 'undefined');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();

      const c = await fresh(browser, base, { init: bridge("hasVoiceSearch() { return true; }, startVoiceSearch() { setTimeout(() => window.dishaVoiceError && window.dishaVoiceError('cancelled'), 150); }") });
      await step('the app: closing the phone’s listening dialog is quiet', async () => {
        await mic(c.page).click();
        await c.page.waitForFunction(() => !document.getElementById('sb-mic').classList.contains('listening'), null, { timeout: 3000 });
        await settle(c.page, 300);
        assert.equal(await text(c.page, '#toasts'), '');
        assert.equal(await view(c.page), 'explore');
      });
      await c.context.close();

      const n = await fresh(browser, base, { init: bridge("hasVoiceSearch() { return true; }, startVoiceSearch() { setTimeout(() => window.dishaVoiceError && window.dishaVoiceError('network'), 150); }") });
      await step('the app: no internet for the recogniser says so', async () => {
        await mic(n.page).click();
        await n.page.waitForFunction(() => /internet/i.test(document.getElementById('toasts').innerText), null, { timeout: 3000 });
      });
      await n.context.close();
    }

    // ---- where there is no way to listen: no mic ----
    {
      const a = await fresh(browser, base, { init: bridge("hasVoiceSearch() { return false; }, startVoiceSearch() {}") + FAKE });
      await step('the app says the phone has no recogniser: no mic', async () => {
        assert.equal(await mic(a.page).isVisible(), false);
      });
      await a.context.close();
      const b = await fresh(browser, base, { init: bridge('speak() { return false; }') + FAKE });
      await step('an older app without the voice bridge: no mic, even though the page has a recogniser object', async () => {
        assert.equal(await mic(b.page).isVisible(), false);
      });
      await b.context.close();
      const c = await fresh(browser, base, { init: NONE });
      await step('a browser with no speech recognition: no mic, and the search bar still works', async () => {
        assert.equal(await mic(c.page).isVisible(), false);
        await c.page.click('#q'); await c.page.fill('#q', 'cubbon');
        await c.page.locator('#suggest .item', { hasText: 'Cubbon Park' }).first().waitFor({ timeout: 5000 });
        assert.deepEqual(c.errors, []);
      });
      await c.context.close();
    }
  }

  // ============================================================================================
  console.log('\nPhone · closed roads and road works');
  {
    const o = await fresh(browser, base);
    const page = o.page;
    const on = () => page.evaluate(() => (window.__disha.map.closures || []).map((a) => [a.kind, a.both]));
    await step('off at first; a relay without them: said once, and the map goes on', async () => {
      assert.deepEqual(await on(), []);
      await page.evaluate(() => window.__disha.map.goTo(77.5946, 12.9716, { zoom: 14, duration: 0 }));
      await page.evaluate(() => document.querySelector('#c-layers').click());
      await page.locator('#modal .setting', { hasText: 'Closed roads' }).click();
      await page.locator('#toast, .toast', { hasText: 'Closed roads can’t be shown' }).first().waitFor({ timeout: 8000 });
      await page.locator('#modal .btn', { hasText: 'Done' }).click();
      assert.ok(/TomTom/.test(await text(page, '#attrib')));
    });
    await step('signs on the map, both directions as one; a tap says since when, and that it may be over', async () => {
      const a = [[77.5940, 12.9716], [77.5952, 12.9716]];
      o.state.closures = [{ id: 'TTI-1', cat: 8, line: a }, { id: 'TTI-2', cat: 8, line: [...a].reverse() }, { id: 'TTI-3', cat: 6, line: a }, { id: 'TTI-4', cat: 9, line: [[77.5900, 12.9750], [77.5910, 12.9750]] }];
      await page.evaluate(() => { window.__disha.closures.until = 0; window.__disha.map.emit('moveend', window.__disha.map.view()); });
      await page.waitForFunction(() => window.__disha.map.closures?.length === 2, null, { timeout: 8000 });
      assert.deepEqual((await on()).sort(), [['closed', true], ['works', false]]);
      await page.evaluate(() => window.__disha.map.emit('closure', window.__disha.map.closures.find((c) => c.both)));
      await page.locator('#modal', { hasText: 'Between First Road and Second Road' }).waitFor({ timeout: 8000 });
      assert.match(await text(page, '#modal'), /Road may be closed[\s\S]*Reported for about 7 months\. That is long ago, so it may be over by now\.[\s\S]*In both directions/);
      await shot(page, '23a-closed-road');
      await page.locator('#modal .btn', { hasText: 'OK' }).click();
      await settle(page, 400);
    });
    await step('on a route: said, tagged, credited, with a way around', async () => {
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      const line = await page.evaluate(() => { const r = window.__disha.dir.routes[0], n = r.coords.length; return r.coords.slice(Math.floor(n * 0.4), Math.floor(n * 0.6) + 2); });
      o.state.closures = [{ id: 'TTI-9', cat: 8, line }];
      await page.evaluate(() => { window.__disha.closures.pieces.map.clear(); window.__disha.dir.routes.forEach((r) => { r.closures = null; }); });
      await page.locator('#panel .mode').nth(2).click(); await settle(page, 1200);
      await page.locator('#panel .mode').nth(0).click();
      await page.locator('#panel .notice', { hasText: 'may be closed' }).first().waitFor({ timeout: 8000 });
      assert.match(await text(page, '#panel'), /from the start\.[\s\S]*Find a way around[\s\S]*May be closed[\s\S]*Closed roads and road works © TomTom/);
      await shot(page, '23b-closed-on-route');
      await page.locator('#panel .notice button', { hasText: 'Find a way around' }).click();
      await page.locator('#panel .notice', { hasText: /stays off the road that may be closed|no way around that road/ }).waitFor({ timeout: 12000 });
    });
    await step('no console errors', async () => assert.deepEqual(o.errors, []));
    await o.context.close();
  }

  console.log('\nPhone · live traffic in driving times');
  {
    const planTo = async (page, directions = 'Directions') => {
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, directions).click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
    };
    const minutes = (s) => { const m = /(?:(\d+) ?h(?:r)? ?)?(\d+) ?min/.exec(s); return (+(m[1] || 0)) * 60 + +m[2]; };
    {
      const o = await fresh(browser, base);
      const page = o.page;
      await step('a relay that knows no times yet: usual times, said so, and everything else works', async () => {
        await planTo(page);
        await page.locator('#panel .live-note', { hasText: 'Usual times' }).waitFor({ timeout: 8000 });
        assert.equal(await page.locator('#panel .route').count(), 2);
        assert.ok(!/Traffic:/.test(await text(page, '#panel')));
        const n = o.state.asked.length;
        await page.locator('#panel .mode').nth(2).click();
        await page.waitForFunction(() => document.querySelector('#panel .mode.on')?.getAttribute('title') === 'Walk' && document.querySelector('#panel .route .time') && !document.querySelector('#panel .route[aria-busy]'), null, { timeout: 8000 });
        await settle(page, 400);
        assert.equal(o.state.asked.length, n, 'walking has no traffic');
        assert.equal(await page.locator('#panel .live-note').count(), 0);
      });
      await step('no console errors', async () => assert.deepEqual(o.errors, []));
      await o.context.close();
    }
    {
      const o = await fresh(browser, base);
      const page = o.page;
      o.state.traffic = { jam: true };
      await step('a jam on the usual way: the faster way goes first, with live times', async () => {
        await planTo(page);
        await page.locator('#panel .live-note', { hasText: 'Times count the traffic' }).waitFor({ timeout: 12000 });
        const cards = await page.locator('#panel .route').allInnerTexts();
        assert.equal(cards.length, 3, cards.join('|'));
        assert.match(cards[0], /No traffic delay/);
        assert.match(cards[0], /Fastest/);
        assert.match(cards[1], /Traffic: \+\d+ min/);
        assert.ok(minutes(cards[0]) < minutes(cards[1]), cards.join('|'));
        assert.match(await text(page, '#panel'), /The usual way is slower right now\. This one is about \d+ min faster\./);
        assert.equal(await page.locator('#panel .route').first().getAttribute('aria-pressed'), 'true');
        assert.equal(o.state.asked.length, 2, 'one question for each road');
        await shot(page, '24a-traffic-route');
      });
      await step('a route picked by hand stays picked', async () => {
        await page.locator('#panel .route').nth(1).click();
        assert.equal(await page.locator('#panel .route').nth(1).getAttribute('aria-pressed'), 'true');
        assert.ok(!/The usual way is slower/.test(await text(page, '#panel')));
      });
      await step('Settings can turn it off', async () => {
        const n = o.state.asked.length;
        await page.evaluate(() => { const s = window.__disha.settings(); return import('/js/storage.js').then((m) => m.setSetting('liveTimes', false)); });
        await page.locator('#panel .mode').nth(2).click(); await settle(page, 1500);
        await page.locator('#panel .mode').nth(0).click(); await settle(page, 2000);
        await page.locator('#panel .route .time').first().waitFor({ timeout: 8000 });
        assert.equal(await page.locator('#panel .live-note').count(), 0);
        assert.equal(o.state.asked.length, n);
      });
      await step('no console errors', async () => assert.deepEqual(o.errors, []));
      await o.context.close();
    }
    {
      // Speed limits and what is on the road ahead, on a simulated drive (45 km/h).
      const drive = async (lang) => {
        const o = await fresh(browser, base, lang === 'hi' ? { locale: 'hi-IN' } : {});
        const page = o.page;
        if (lang === 'hi') await page.evaluate(() => import('/js/storage.js').then((m) => m.setSetting('voiceLang', 'hi-IN')));
        o.state.traffic = { limits: [30, 60] };
        await planTo(page, lang === 'hi' ? HI.Directions : 'Directions');
        await page.waitForFunction(() => window.__disha.dir?.routes?.[0]?.limits, null, { timeout: 12000 });
        const spots = await page.evaluate(async () => {
          const { pointAlong } = await import('/js/geo.js');
          const r = window.__disha.dir.routes.find((x) => x.id === window.__disha.dir.selectedId) || window.__disha.dir.routes[0];
          const total = r.cum[r.cum.length - 1];
          return { total, limits: r.limits, at: [0.35, 0.36, 0.75].map((k) => { const c = pointAlong(r.coords, r.cum, total * k).coord; return [Math.round(c[1] * 1e5), Math.round(c[0] * 1e5)]; }) };
        });
        const [b1, b2, x] = spots.at;
        o.state.alerts = (file) => (file === 'index.json' ? { v: 1, size: 0.5, squares: '155_25 155_26' } : { b: [...b1, ...b2], x });
        await page.locator('#panel .btn.go, #panel .btn', { hasText: lang === 'hi' ? HI.Preview : 'Preview' }).first().click();
        await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 4000 });
        return { o, page, spots };
      };
      const { o, page } = await drive('en');
      await step('the speed limit shows next to the speed, red when over it, with a note that it is a guide', async () => {
        assert.ok(o.state.asked.every((q) => q.limits === true));
        await page.locator('.nav-limit').waitFor({ timeout: 6000 });
        assert.equal(await text(page, '.nav-limit'), '30');
        await page.locator('.nav-speed.over').waitFor({ timeout: 6000 });
        assert.match(await text(page, '.nav-notice'), /guide.*road signs/);
        const box = async (s) => page.locator(s).boundingBox();
        const [sp, li, sim] = [await box('.nav-speed'), await box('.nav-limit'), await box('.nav-sim')];
        const credit = await box('#attrib');
        const puck = await box('.mk-me.nav');
        assert.ok(li.x >= sp.x + sp.width && sim.y + sim.height <= sp.y, JSON.stringify([sp, li, sim]));
        assert.ok(credit.x >= li.x + li.width && credit.x + credit.width <= (await box('.nav-fabs')).x, 'the map credit stays readable');
        assert.ok(puck.y + puck.height <= sim.y + 2, 'the position stays visible');
        await shot(page, '24c-limit-over');
      });
      await step('speed breakers and a railway crossing: shown with the distance, spoken once each', async () => {
        await page.locator('.nav-sim button', { hasText: '2×' }).click();
        await page.locator('.nav-alert', { hasText: 'Speed breaker' }).waitFor({ timeout: 40000 });
        await shot(page, '24d-breaker');
        await page.locator('.nav-alert', { hasText: 'Railway crossing' }).waitFor({ timeout: 60000 });
        await shot(page, '24e-crossing');
        await page.locator('.nav-alert').waitFor({ state: 'hidden', timeout: 20000 });
        await page.locator('.nav-limit', { hasText: '60' }).waitFor({ timeout: 40000 });
        assert.equal(await page.locator('.nav-speed.over').count(), 0);
        const spoken = await page.evaluate(() => window.__spoken);
        assert.equal(spoken.filter((s) => /^Speed breaker/.test(s)).length, 1, JSON.stringify(spoken));
        assert.equal(spoken.filter((s) => /^Railway crossing in/.test(s)).length, 1, JSON.stringify(spoken));
      });
      await step('no console errors', async () => assert.deepEqual(o.errors, []));
      await o.context.close();

      const hi = await drive('hi');
      await step('the same in Hindi, on the screen and spoken', async () => {
        await hi.page.locator('.nav-sim button', { hasText: '4×' }).click();
        await hi.page.locator('.nav-alert', { hasText: HI['Railway crossing'] }).waitFor({ timeout: 60000 });
        await shot(hi.page, '24f-crossing-hindi');
        await hi.page.waitForFunction(() => window.__spoken.some((s) => /आगे रेलवे फाटक है/.test(s)), null, { timeout: 10000 });
      });
      await step('switched off in Settings: no limit, no alerts, nothing asked', async () => {
        await hi.page.evaluate(() => { window.__disha.navigator.end(); return import('/js/storage.js').then((m) => m.setSetting('roadAlerts', false)); });
        await settle(hi.page, 900);
        await hi.page.locator('#panel .btn', { hasText: HI.Preview }).first().click();
        await hi.page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 4000 });
        await settle(hi.page, 2500);
        assert.equal(await hi.page.locator('.nav-limit:visible, .nav-alert:visible').count(), 0);
      });
      await step('no console errors', async () => assert.deepEqual(hi.o.errors, []));
      await hi.o.context.close();
    }
    {
      // The road was clear when the trip started; the jam comes during the drive.
      const DEST = { lat: 12.9916, lon: 77.6346 }; // 4 km east, 2 km north
      const o = await fresh(browser, base);
      const page = o.page;
      o.state.traffic = { jam: false };
      await page.goto(`${base}/?route=me;${DEST.lat},${DEST.lon}`, { waitUntil: 'domcontentloaded' });
      const nav = (f) => page.evaluate(f);
      await step('while driving, a faster way is offered, and only used when tapped', async () => {
        await page.evaluate(async () => { const { CONFIG } = await import('/js/config.js'); CONFIG.nav.liveEveryMs = 1500; CONFIG.nav.liveSoonestMs = 500; });
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        await page.locator('#panel .live-note', { hasText: 'Times count the traffic' }).waitFor({ timeout: 12000 });
        await page.locator('#panel .btn', { hasText: 'Start' }).first().click();
        await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 5000 });
        const start = await nav(() => { const n = window.__disha.navigator; return { id: n.route.id, left: n.state ? n.state.remainingTime : n.route.duration, at: n.route.coords[0], len: n.route.distance }; });
        o.state.traffic = { jam: true };
        const lat = start.at[1];
        const to = async (f) => { await o.context.setGeolocation({ latitude: lat, longitude: start.at[0] + (DEST.lon - start.at[0]) * f, accuracy: 5 }); await page.waitForTimeout(500); };
        for (const f of [0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08]) { await to(f); if (await page.locator('#nav .nav-offer').isVisible()) break; }
        await page.locator('#nav .nav-offer').waitFor({ state: 'visible', timeout: 8000 });
        const st = await nav(() => { const n = window.__disha.navigator; return { id: n.route.id, left: n.route.steps.reduce((s, x) => s + x.duration, 0) }; });
        assert.equal(st.id, start.id, 'nothing changes by itself');
        assert.ok(st.left > start.left * 1.3, 'the arrival time counts the jam');
        assert.match(await text(page, '#nav .nav-offer'), /Faster way: saves about \d+ min/);
        await settle(page, 300);
        await shot(page, '24b-faster-way');
        await page.locator('#nav .nav-offer .yes').click();
        const after = await nav(() => { const n = window.__disha.navigator; return { id: n.route.id, keeps: n.keeps.length, left: n.state.remainingTime, off: n.state.offRoute }; });
        assert.notEqual(after.id, start.id);
        assert.ok(after.keeps > 0 && !after.off && after.left < st.left, JSON.stringify(after));
        assert.equal(await page.locator('#nav .nav-offer').isVisible(), false);
      });
      await step('no console errors', async () => assert.deepEqual(o.errors, []));
      await o.context.close();
    }
  }

  console.log('\nPhone · trip extras (share arrival time, parking at the end)');
  {
    const BRIDGE = `window.__shared = []; window.DishaAndroid = { keepAwake() {}, setBars() {}, navActive() {}, share(title, text) { window.__shared.push([title, text]); } };`;
    const DEST = { lat: 12.9763, lon: 77.5929 };   // Cubbon Park in the fixtures
    const nearDest = (p, tol = 0.0008) => p && Math.abs(p.lat - DEST.lat) < tol && Math.abs(p.lon - DEST.lon) < tol;
    const parking = (page) => page.evaluate(async () => (await import('/js/storage.js')).getParking());
    const toNav = async (page, { walk = false, preview = false } = {}) => {
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      if (walk) {
        await page.locator('#panel .mode').nth(2).click();
        await page.waitForFunction(() => document.querySelector('#panel .mode.on')?.getAttribute('title') === 'Walk', null, { timeout: 4000 });
        await page.waitForFunction(() => document.querySelector('#panel .route .time')?.textContent && !document.querySelector('#panel .route[aria-busy]'), null, { timeout: 8000 });
      }
      await page.locator('#panel .btn', { hasText: preview ? 'Preview' : 'Start' }).first().click();
      await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 5000 });
    };
    const reachEnd = (o) => approachEnd(o.page, o.context);

    // ---- by car, with the app's share sheet ----
    {
      const o = await fresh(browser, base, { init: BRIDGE });
      const page = o.page;
      await step('during navigation a share button sends the arrival time and a link to the destination', async () => {
        await toNav(page);
        assert.equal(await page.locator('#nav .nav-share').isVisible(), true);
        await shot(page, '24-nav-share');
        await page.locator('#nav .nav-share').click();
        await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 3000 });
        const [title, body] = await page.evaluate(() => window.__shared[0]);
        assert.equal(title, 'My arrival time');
        assert.match(body, /^On my way to Cubbon Park\. I should arrive around \d{1,2}:\d{2}\s?(am|pm) \(\d+ min to go\)\.\n/i, body);
        assert.match(body, /ll=12\.97\d+%2C77\.59\d+/, body);
        assert.doesNotMatch(body, /Your location/);
      });
      await step('arriving by car offers parking, and the share button goes away', async () => {
        await reachEnd(o);
        await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 8000 });
        const labels = await page.locator('#nav .nav-arrive .btn').allInnerTexts();
        assert.deepEqual(labels.map((t) => t.trim()), ['I’ve parked here', 'Find parking nearby', 'Done']);
        assert.equal(await page.locator('#nav .nav-share').isVisible(), false);
        await shot(page, '25-arrived-drive');
      });
      await step('Find parking nearby ends the trip and lists parking around the destination', async () => {
        await page.locator('#nav .nav-arrive .btn', { hasText: 'Find parking nearby' }).click();
        await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 5000 });
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 6000 });
        assert.equal(await text(page, '#panel .view-title'), 'Parking');
        // the search is made around the destination (the map then fits whatever it finds)
        const c = await page.evaluate(() => window.__disha.router.cur.st.params.center);
        assert.ok(Math.abs(c[1] - DEST.lat) < 0.004 && Math.abs(c[0] - DEST.lon) < 0.004, JSON.stringify(c));
        assert.equal(await page.evaluate(() => window.__disha.navActive), false);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // ---- "I've parked here" with a real position ----
    {
      const o = await fresh(browser, base, { init: BRIDGE });
      const page = o.page;
      await step('I’ve parked here saves where the car is and finishes the trip', async () => {
        await toNav(page);
        await reachEnd(o);
        await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 8000 });
        await page.locator('#nav .nav-arrive .btn', { hasText: 'I’ve parked here' }).click();
        await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 6000 });
        assert.ok(nearDest(await parking(page)), JSON.stringify(await parking(page)));
        assert.match(await text(page, '#toasts'), /Parking saved/);
        assert.equal(await page.locator('.mk-park').count(), 1);
        assert.equal(await page.evaluate(() => window.__disha.navActive), false);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // ---- on foot: no parking offers ----
    {
      const o = await fresh(browser, base, { init: BRIDGE });
      const page = o.page;
      await step('arriving on foot has just Done', async () => {
        await toNav(page, { walk: true });
        await reachEnd(o);
        await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 8000 });
        const labels = await page.locator('#nav .nav-arrive .btn').allInnerTexts();
        assert.deepEqual(labels.map((t) => t.trim()), ['Done']);
        assert.equal(await page.locator('#nav .nav-arrive').getByText('parked').count(), 0);
        assert.ok(!/\bnull\b/.test(await text(page, '#nav .nav-arrive')), 'the card shows the word null');
      });
      await o.context.close();
    }

    // ---- a preview drive: nothing real to share, and the destination stands in for the car ----
    {
      const o = await fresh(browser, base, { init: BRIDGE });
      const page = o.page;
      await step('a preview has no share button, and I’ve parked here uses the destination', async () => {
        await toNav(page, { preview: true });
        assert.equal(await page.locator('#nav .nav-share').isVisible(), false);
        await page.locator('.nav-sim button', { hasText: '8×' }).click();
        await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 30000 });
        await page.locator('#nav .nav-arrive .btn', { hasText: 'I’ve parked here' }).click();
        await page.waitForFunction(() => document.getElementById('nav').hidden, null, { timeout: 6000 });
        assert.ok(nearDest(await parking(page)), JSON.stringify(await parking(page)));
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // ---- in a browser without a share sheet: the message and link are copied together ----
    {
      const o = await fresh(browser, base, { permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], init: `try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch (e) {}` });
      const page = o.page;
      await step('without a share sheet the whole message is copied', async () => {
        await toNav(page);
        await page.locator('#nav .nav-share').click();
        await page.waitForFunction(() => /Message copied/.test(document.getElementById('toasts').innerText), null, { timeout: 4000 });
        const clip = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(clip, /^On my way to Cubbon Park\..*\n.*ll=12\.97/s, clip);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
  }

  // ============================================================================================
  console.log('\nPhone · Hindi interface');
  {
    // A stand-in speech recogniser that records which language it was asked to listen for.
    const FAKE_SR = `(() => {
      window.__voice = { starts: 0, lang: null, next: { type: 'result', text: 'पेट्रोल पंप' } };
      class FakeSR {
        start() {
          const v = window.__voice, n = v.next; v.starts++; v.lang = this.lang;
          const say = (t, f) => this.onresult && this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: f })] });
          setTimeout(() => { say(n.text.slice(0, 3), false); setTimeout(() => say(n.text, true), 300); }, 100);
        }
        stop() { this.onend && this.onend(); }
        abort() {}
      }
      window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
    })();`;

    // English that is data and not interface: names from the fixtures, the services' own names and
    // units. Any other Latin word on screen in Hindi is a sentence that was never translated.
    const DATA = /\b(?:OpenStreetMap contributors|ESA WorldCover|Copernicus Sentinel|CC BY|PMGSY|GODL-India|ODbL|Google, Microsoft, VIDA|GeoNames|DataMeet|Natural Earth|Maxar|Richmond Road|Residency Road|Disha|Third Wave Coffee|Cubbon Park|Lalbagh Botanical Garden|Apollo Pharmacy|Indian Oil Petrol Pump|Bengaluru City Junction|State Bank ATM|State Bank of India|Truffles|Church Street|MG Road|Indian Railways|Bengaluru|Karnataka|India|Shivajinagar|Cross Road|Burger|American|OpenStreetMap|Open-Meteo|TomTom|Wikipedia|Wikidata|OpenFreeMap|Photon|Nominatim|Valhalla|OSRM|FOSSGIS|Overpass|Esri|NASA|GeoJSON|AQI|US AQI|PM2\.5|OpenRailwayMap|MapLibre|Google Maps|English|EV|cubbon|truf|example\.com|am|pm)\b|[0-9A-Z]{4,8}\+[0-9A-Z]{2,}|\b4P3 [2-9CFJKLMPT]{4} [2-9CFJKLMPT]{3}\b|\b\d+(?:st|nd|rd|th)\b/gi;
    const leftovers = (page, { skip = '' } = {}) => page.evaluate(([dataSrc, skipSel]) => {
      const data = new RegExp(dataSrc, 'gi');
      const out = new Set();
      const note = (s, where) => { const rest = s.replace(data, ' ').replace(/[^A-Za-z]+/g, ' ').trim(); if (/[A-Za-z]{2,}/.test(rest)) out.add(`${where}: ${s.trim()}`); };
      const shown = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { if (e.hidden) return false; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return true; };
      const skipped = (el) => /^(SCRIPT|STYLE|NOSCRIPT|OPTION|SVG|PATH)$/i.test(el.tagName) || (skipSel && el.closest(skipSel));
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || skipped(el) || !shown(el) || !n.nodeValue.trim()) continue;
        note(n.nodeValue, `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}`);
      }
      for (const el of document.querySelectorAll('[aria-label],[placeholder],[title],[alt]')) {
        if (skipped(el) || !shown(el)) continue;
        for (const a of ['aria-label', 'placeholder', 'title', 'alt']) { const v = el.getAttribute(a); if (v) note(v, `@${a}`); }
      }
      return [...out];
    }, [DATA.source, ['#attrib', skip].filter(Boolean).join(', ')]); // the map credits are a licence text and stay as the data providers wrote them
    const noEnglish = async (page, where, opts) => assert.deepEqual(await leftovers(page, opts), [], `English left on ${where}`);
    const hiText = (page) => page.evaluate(() => document.getElementById('panel').innerText);
    const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), key);
    const bootAgain = async (page) => { await page.waitForLoadState('domcontentloaded'); await waitBoot(page); await settle(page, 350); };
    const openSettings = async (page, title) => { await page.click('#sb-menu'); await page.locator('#panel .view-title', { hasText: title }).waitFor({ timeout: 4000 }); };

    // ---- a Hindi phone ----
    {
      const o = await fresh(browser, base, { locale: 'hi-IN', init: FAKE_SR });
      const page = o.page;
      await step('a phone set to Hindi opens the app in Hindi without being asked', async () => {
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'hi');
        assert.equal(await page.locator('#q').getAttribute('placeholder'), HI['Search Disha']);
        assert.equal(await page.locator('#sb-dir').getAttribute('aria-label'), HI['Directions']);
        assert.equal(await page.locator('#c-locate').getAttribute('aria-label'), HI['Show my location']);
        assert.equal(await page.locator('#sb-mic').getAttribute('aria-label'), HI['Search by voice']);
        assert.match(await hiText(page), new RegExp(HI['Set home']));
        await shot(page, '30-hindi-explore');
      });
      await step('nothing on the first screen is left in English', async () => { await noEnglish(page, 'the first screen'); });
      await step('the search screen is in Hindi too', async () => {
        await page.click('#q');
        await settle(page, 400);
        await noEnglish(page, 'the search screen');
        await shot(page, '31-hindi-search');
        await page.fill('#q', 'cubbon');
        await page.locator('#suggest .item', { hasText: 'Cubbon Park' }).first().waitFor({ timeout: 5000 });
        await noEnglish(page, 'search suggestions');
        await page.fill('#q', '');
        await page.keyboard.press('Escape');
        await settle(page, 300);
      });
      await step('typing a category in Hindi finds it, and the results are in Hindi', async () => {
        await page.click('#q');
        await page.fill('#q', 'पेट्रोल पंप');
        const row = page.locator('#suggest .item').first();
        await row.waitFor({ timeout: 4000 });
        assert.match(await row.innerText(), new RegExp(`${HI.Fuel}[\\s\\S]*${HI['Search nearby']}`));
        await row.click();
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 5000 });
        await page.locator('#panel .item', { hasText: 'Indian Oil Petrol Pump' }).first().waitFor({ timeout: 8000 });
        assert.equal(await text(page, '#panel .view-title'), HI.Fuel);
        assert.match(await text(page, '#panel .view-sub'), /^\d+ स्थान/);
        assert.match(await text(page, '#panel .item'), new RegExp(HI['Fuel station']));
        await noEnglish(page, 'the results list');
        await shot(page, '32-hindi-results');
        await page.locator('#panel .view-head .icon-btn').first().click().catch(() => {});
      });
      await step('"near me" in Hindi is understood', async () => {
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
        await page.click('#q');
        await page.fill('#q', 'मेरे पास एटीएम');
        const row = page.locator('#suggest .item').first();
        await row.waitFor({ timeout: 4000 });
        const t = await row.innerText();
        assert.ok(t.includes(HI.ATMs) && t.includes(HI['Search near you']), t);
        await page.fill('#q', '');
        await page.keyboard.press('Escape');
      });
      await step('a place sheet and its hours are in Hindi', async () => {
        await searchAndOpen(page, 'truf', 'Truffles');
        const t = await hiText(page);
        assert.match(t, new RegExp(HI.Restaurant));
        assert.match(t, /(खुला|जल्द बंद होगा|बंद) · /); // open, closing soon or closed, whatever the clock says
        assert.ok(t.includes(HI.Directions), t);
        await noEnglish(page, 'a place sheet', { skip: '.wiki, .hero, .kv .s-sub' });
        await shot(page, '33-hindi-place');
      });
      await step('directions are in Hindi: modes, times and distances', async () => {
        await pill(page, HI.Directions).click();
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        assert.equal(await page.locator('#panel .mode').first().getAttribute('title'), HI.Drive);
        const t = await hiText(page);
        assert.match(t, /\d+ (मिनट|घंटे|घंटा)/);
        assert.match(t, /\d+(\.\d)? (किमी|मी)/);
        await noEnglish(page, 'the route list', { skip: '.steps, .step, .route-via' });
        await shot(page, '34-hindi-directions');
      });
      await step('navigation is in Hindi', async () => {
        await page.locator('#panel .btn', { hasText: HI.Preview }).first().click();
        await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 5000 });
        await settle(page, 400);
        // the turn text itself comes from the routing service (asked for in the instruction language)
        await noEnglish(page, 'the navigation bar', { skip: '.nav-instr, .nav-street, .nav-then, .nav-next' });
        await shot(page, '35-hindi-nav');
        await page.evaluate(() => window.__disha.nav && window.__disha.nav.stop && window.__disha.nav.stop());
      });
      assert.deepEqual(o.errors, []);
      await o.context.close();
    }

    // ---- settings, and changing the language ----
    {
      const o = await fresh(browser, base, { locale: 'hi-IN', init: FAKE_SR });
      const page = o.page;
      await step('Settings is in Hindi and offers Auto, English and हिन्दी', async () => {
        await openSettings(page, HI.Settings);
        const labels = (await page.locator('#panel .segmented').nth(3).locator('button').allInnerTexts()).map((s) => s.trim());
        assert.deepEqual(labels, [HI.Auto, 'English', 'हिन्दी']);
        assert.equal(await page.locator('#panel .segmented').nth(3).locator('button.on').innerText(), HI.Auto);
        await noEnglish(page, 'Settings', { skip: '.about, .s-about' });
        await shot(page, '36-hindi-settings');
      });
      await step('choosing English switches the whole app, and it is remembered', async () => {
        await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.locator('#panel .segmented').nth(3).locator('button', { hasText: 'English' }).click()]);
        await bootAgain(page);
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
        assert.equal(await page.locator('#q').getAttribute('placeholder'), 'Search Disha');
        assert.equal((await stored(page, 'disha:settings')).uiLang, 'en');
        await openSettings(page, 'Settings');
        assert.equal(await page.locator('#panel .segmented').nth(3).locator('button.on').innerText(), 'English');
      });
      await step('choosing हिन्दी on an English-set phone works too, and a reload keeps it', async () => {
        await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.locator('#panel .segmented').nth(3).locator('button', { hasText: 'हिन्दी' }).click()]);
        await bootAgain(page);
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'hi');
        assert.equal((await stored(page, 'disha:settings')).uiLang, 'hi');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await bootAgain(page);
        assert.equal(await page.locator('#q').getAttribute('placeholder'), HI['Search Disha']);
      });
      assert.deepEqual(o.errors, []);
      await o.context.close();
    }

    // ---- an English phone that picks Hindi, and what gets saved ----
    {
      const o = await fresh(browser, base, { init: `${FAKE_SR}; try { if (!localStorage.getItem('disha:settings')) localStorage.setItem('disha:settings', JSON.stringify({ uiLang: 'hi' })); } catch (e) {}` });
      const page = o.page;
      const savedPlaces = () => page.evaluate(() => JSON.parse(localStorage.getItem('disha:saved') || '{"places":[]}').places);
      await step('an English phone can be set to Hindi, and then the mic listens for Hindi', async () => {
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'hi');
        assert.equal(await page.evaluate(() => navigator.language), 'en-IN');
        await page.click('#sb-mic');
        await page.waitForFunction(() => window.__voice.lang === 'hi-IN', null, { timeout: 3000 });
        // what it hears is a kind of place in Hindi, so that category opens
        await page.waitForFunction(() => window.__disha.router.viewName === 'results', null, { timeout: 5000 });
        assert.equal(await text(page, '#panel .view-title'), HI.Fuel);
        assert.equal(await page.evaluate(() => document.querySelector('#chips .chip.on')?.textContent.trim()), HI.Fuel);
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
      });
      await step('what gets saved while using Hindi is kept in English on the device', async () => {
        await searchAndOpen(page, 'truf', 'Truffles');
        await pill(page, HI.Save).click();
        await settle(page, 300);
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
        await page.click('#q');
        await page.fill('#q', '12.9716, 77.5946');
        const row = page.locator('#suggest .item', { hasText: HI['Go to these coordinates'] }).first();
        await row.waitFor({ timeout: 4000 });
        await row.click();
        await page.locator('#panel .view-title', { hasText: HI['Dropped pin'] }).waitFor({ timeout: 4000 });
        await pill(page, HI.Save).click();
        await settle(page, 300);
        const places = await savedPlaces();
        assert.equal(places.length, 2, JSON.stringify(places));
        const truffles = places.find((p) => p.name === 'Truffles'), pin = places.find((p) => p.name === 'Dropped pin');
        assert.equal(truffles.label, 'Restaurant');
        assert.equal(pin.label, 'Dropped pin');
        for (const p of places) assert.ok(!/[\u0900-\u097F]/.test(JSON.stringify(p)), JSON.stringify(p));
        const lists = (await page.evaluate(() => JSON.parse(localStorage.getItem('disha:saved')).lists)).map((l) => l.name);
        assert.ok(!lists.some((n) => /[\u0900-\u097F]/.test(n)), JSON.stringify(lists));
      });
      await step('the Saved list shows them in Hindi', async () => {
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
        await page.getByRole('button', { name: HI.Saved }).last().click();
        await page.locator('#panel .view-title', { hasText: HI.Saved }).waitFor({ timeout: 3000 });
        const t = await text(page, '#panel-scroll');
        assert.ok(t.includes(HI['Dropped pin']) && t.includes(HI.Restaurant) && t.includes('Truffles'), t);
        assert.ok(t.includes(HI.Favorites), t);
        await noEnglish(page, 'the saved list');
        await shot(page, '39-hindi-saved');
      });
      await step('switching back to English shows the same saved places in English', async () => {
        await openSettings(page, HI.Settings);
        await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.locator('#panel .segmented').nth(3).locator('button', { hasText: 'English' }).click()]);
        await bootAgain(page);
        assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
        await page.getByRole('button', { name: 'Saved' }).last().click();
        await page.locator('#panel .view-title', { hasText: 'Saved' }).waitFor({ timeout: 3000 });
        const t = await text(page, '#panel-scroll');
        assert.ok(t.includes('Dropped pin') && t.includes('Restaurant') && t.includes('Favorites'), t);
        assert.ok(!/[\u0900-\u097F]/.test(t), t);
      });
      assert.deepEqual(o.errors, []);
      await o.context.close();
    }

    // ---- weather and the layers sheet ----
    {
      const o = await fresh(browser, base, { locale: 'hi-IN' });
      const page = o.page;
      await step('weather and air quality are in Hindi', async () => {
        await page.click('#c-locate');
        await page.waitForFunction(() => document.querySelectorAll('#wx .wx-chip').length === 2, null, { timeout: 9000 });
        const label = await page.locator('#wx .wx-chip').first().getAttribute('aria-label');
        assert.match(label, /^मौसम: /, label);
        await page.locator('#wx .wx-chip').nth(1).click();
        await page.locator('#modal .wx-card').waitFor({ timeout: 3000 });
        const t = await text(page, '#modal');
        for (const want of [HI['Partly cloudy'], HI.Humidity, HI['Chance of rain today'], HI.Unhealthy, 'Open-Meteo']) assert.ok(t.includes(want), `${want} missing in: ${t}`);
        await noEnglish(page, 'the weather card');
        await shot(page, '37-hindi-weather');
        await page.locator('#modal .btn', { hasText: HI.Done }).click();
      });
      await step('the layers sheet is in Hindi', async () => {
        await page.click('#c-layers');
        await page.locator('#modal', { hasText: HI['Map layers'] }).waitFor({ state: 'visible', timeout: 3000 });
        await noEnglish(page, 'the layers sheet');
        await shot(page, '38-hindi-layers');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
      });
      assert.deepEqual(o.errors, []);
      await o.context.close();
    }

    // ---- dialogs, banners, messages and the end of a trip ----
    {
      const BRIDGE = `window.__shared = []; window.DishaAndroid = { keepAwake() {}, setBars() {}, navActive() {}, share(title, text) { window.__shared.push([title, text]); } };`;
      const o = await fresh(browser, base, { locale: 'hi-IN', init: BRIDGE });
      const page = o.page;
      await step('the clear-all-data dialog is in Hindi', async () => {
        await openSettings(page, HI.Settings);
        await page.locator('#panel .setting', { hasText: HI['Clear all data'] }).click();
        await page.locator('#modal').waitFor({ state: 'visible', timeout: 3000 });
        const t = await text(page, '#modal');
        assert.ok(t.includes(HI['Clear all data?']) && t.includes(HI['Clear everything']) && t.includes(HI.Cancel), t);
        await noEnglish(page, 'the clear-all-data dialog');
        await page.locator('#modal button', { hasText: HI.Cancel }).click();
        await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
      });
      await step('offline maps are in Hindi: the list, a map being saved, its menu, choosing an area, and no internet', async () => {
        await page.evaluate(() => window.__disha.router.open('offline'));
        await page.locator('#panel .item[data-city="Bengaluru"]').waitFor({ timeout: 5000 });
        const t = await hiText(page);
        for (const want of [HI['Offline maps'], HI['The map without internet'], HI['Choose an area'], 'बेंगालुरू', 'कर्नाटक', '39 एमबी']) assert.ok(t.includes(want), `missing "${want}" in ${t}`);
        await noEnglish(page, 'offline maps');
        await page.locator('#panel .item[data-city="Hosur"]').click();
        await page.waitForFunction(() => window.__disha.offline.maps[0]?.store, null, { timeout: 30000 });
        await settle(page, 300);
        await noEnglish(page, 'a saved map');
        await page.locator('#panel .omap[data-map] .icon-btn').click();
        await page.locator('#modal .choice').first().waitFor({ timeout: 3000 });
        await noEnglish(page, 'the menu of a saved map');
        await page.locator('#modal .btn').first().click();
        await settle(page, 300);
        await page.evaluate(() => window.__disha.router.open('frame'));
        await settle(page, 1000);
        await noEnglish(page, 'choosing an area');
        await page.goBack(); await settle(page, 300);
        await o.context.setOffline(true);
        await page.locator('#panel .notice').waitFor({ timeout: 5000 });
        await noEnglish(page, 'offline maps without internet');
        await o.context.setOffline(false);
        await page.waitForFunction(() => !window.__disha.net.offline, null, { timeout: 5000 });
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
      });
      await step('saving gives a Hindi message and the list picker is in Hindi', async () => {
        await searchAndOpen(page, 'third', 'Third Wave Coffee');
        await pill(page, HI.Save).click();
        await settle(page, 250);
        assert.ok((await text(page, '#toasts')).includes(HI['Saved to Favorites']), await text(page, '#toasts'));
        await noEnglish(page, 'the saved message');
        await pill(page, HI.Saved).click();
        await page.locator('#modal').waitFor({ state: 'visible', timeout: 3000 });
        assert.ok((await text(page, '#modal')).includes(HI.Favorites));
        await noEnglish(page, 'the list picker');
        await shot(page, '44-hindi-list-picker');
        await page.locator('#modal button', { hasText: HI.Done }).first().click().catch(() => {});
        await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout: 3000 });
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
      });
      await step('measuring and parking show Hindi banners and messages', async () => {
        await page.getByRole('button', { name: HI.Measure }).click();
        await page.locator('.map-banner').waitFor({ timeout: 3000 });
        await noEnglish(page, 'the measuring banner');
        await page.locator('.map-banner button', { hasText: HI.Done }).click();
        await settle(page, 300);
        await page.getByRole('button', { name: HI['Park here'] }).first().click();
        await page.locator('#toasts .toast').waitFor({ timeout: 4000 });
        assert.ok((await text(page, '#toasts')).includes(HI['Parking saved']), await text(page, '#toasts'));
        await noEnglish(page, 'the parking message');
      });
      await step('the arrival time is shared in Hindi, and the arrival card offers parking in Hindi', async () => {
        await page.evaluate(() => window.__disha.router.home());
        await searchAndOpen(page, 'cubbon', 'Cubbon Park');
        await pill(page, HI.Directions).click();
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        await page.locator('#panel .btn', { hasText: HI.Start }).first().click();
        await page.locator('#nav .nav-top').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#nav .nav-share').click();
        await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 3000 });
        const [title, body] = await page.evaluate(() => window.__shared[0]);
        assert.equal(title, HI['My arrival time']);
        assert.match(body, /^Cubbon Park के रास्ते में हूँ। पहुँचने का अनुमानित समय \d{1,2}:\d{2}\s?(am|pm) \(\d+ मिनट बाकी\)।\n/i, body);
        await approachEnd(page, o.context);
        await page.locator('#nav .nav-arrive').waitFor({ state: 'visible', timeout: 8000 });
        const labels = (await page.locator('#nav .nav-arrive .btn').allInnerTexts()).map((x) => x.trim());
        assert.deepEqual(labels, [HI['I’ve parked here'], HI['Find parking nearby'], HI.Done]);
        await noEnglish(page, 'the arrival card');
        await shot(page, '45-hindi-arrived');
      });
      assert.deepEqual(o.errors, []);
      await o.context.close();
    }

    // ---- road tips in Hindi ----
    {
      const o = await fresh(browser, base, { locale: 'hi-IN' });
      const page = o.page;
      // Links made in the page: a two-wheeler tip along the other road to Cubbon Park, shared 40 days
      // ago with a note, and a question about the way there.
      const links = await page.evaluate(async () => {
        const { tipLink, tipPath, askLink } = await import('/js/roadtip.js');
        const coords = [[77.5946, 12.9716], [77.5946, 12.9763], [77.5929, 12.9763]];
        const to = { lat: 12.9763, lon: 77.5929 };
        const tip = new URL(tipLink({ tip: { mode: 'moto', date: new Date(Date.now() - 40 * 86400000), extra: 180, path: tipPath(coords) }, to, name: 'Cubbon Park', note: 'गेट 2 से जाएँ' }, `${location.origin}/`)).search;
        const ask = new URL(askLink({ mode: 'moto', to, name: 'Cubbon Park', question: 'मैं Cubbon Park कैसे पहुँचूँ?' }, `${location.origin}/`)).search;
        return { tip, ask };
      });
      await step('a road tip in Hindi: every word on the screen, the old-tip warning, and the tip used on the way', async () => {
        assert.equal(await page.evaluate((q) => window.dishaOpenLink(q), links.tip), true);
        await page.locator('#panel .tip-facts').waitFor({ timeout: 5000 });
        const t = await hiText(page);
        for (const want of [HI['Note from the sender'], 'गेट 2 से जाएँ', 'यह सलाह 40 दिन पुरानी है।', 'सामान्य रास्ते से लगभग 3 मिनट ज़्यादा (अनुमान)।']) assert.ok(t.includes(want), `missing "${want}" in ${t}`);
        await noEnglish(page, 'the road tip');
        await shot(page, '75-hindi-road-tip');
        await page.locator('#panel .btn.primary', { hasText: HI['Plan a route with this road'] }).click();
        await page.locator('#panel .notice', { hasText: HI['This route uses the road tip.'] }).waitFor({ timeout: 10000 });
        assert.ok((await hiText(page)).includes(HI['Note from the sender: {note}'].replace('{note}', 'गेट 2 से जाएँ')));
      });
      await step('a question in Hindi opens "mark a road" in Hindi', async () => {
        assert.equal(await page.evaluate((q) => window.dishaOpenLink(q), links.ask), true);
        await page.locator('#panel .mark-step').waitFor({ timeout: 5000 });
        const t = await hiText(page);
        assert.ok(t.includes(HI['Their question']) && t.includes('मैं Cubbon Park कैसे पहुँचूँ?'), t);
        await noEnglish(page, 'mark a road');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // ---- the first run asks to use your location ----
    {
      const PROMPT = `try { const q = navigator.permissions.query.bind(navigator.permissions); navigator.permissions.query = (d) => (d && d.name === 'geolocation' ? Promise.resolve({ state: 'prompt' }) : q(d)); } catch (e) {}`;
      const o = await fresh(browser, base, { locale: 'hi-IN', seedView: false, init: PROMPT });
      await step('the first-run location card is in Hindi', async () => {
        await o.page.locator('.askcard').waitFor({ timeout: 5000 });
        const t = await text(o.page, '.askcard');
        assert.ok(t.includes(HI['See where you are']) && t.includes(HI['Use my location']) && t.includes(HI['Not now']), t);
        await noEnglish(o.page, 'the location card');
        await shot(o.page, '46-hindi-askcard');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }

    // ---- the smallest phones: Hindi words are longer ----
    {
      const o = await fresh(browser, base, { locale: 'hi-IN', device: { ...PHONE, viewport: { width: 320, height: 640 } } });
      const page = o.page;
      const fits = (where) => page.evaluate((w) => {
        const scrolls = (el) => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if ((o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth) return true; } return false; };
        const wide = [...document.querySelectorAll('#panel *, #top *, #wx *')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1) && !scrolls(el) && !(getComputedStyle(el).overflowX === 'auto' && el.scrollWidth > el.clientWidth);
        }).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} ${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)}`);
        // every scrolling strip itself must sit inside the screen
        const strips = [...document.querySelectorAll('#chips, #panel .pills, #panel .opt-row, #panel .segmented')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1); }).map((el) => `strip ${el.id || el.className}`);
        return { where: w, page: document.documentElement.scrollWidth - window.innerWidth, wide: [...wide, ...strips].slice(0, 6) };
      }, where);
      await step('at 320 px wide nothing runs off the screen: explore, place, directions, settings, offline maps', async () => {
        const bad = [];
        const check = async (w) => { const r = await fits(w); if (r.page > 1 || r.wide.length) bad.push(JSON.stringify(r)); };
        await check('explore');
        await shot(page, '40-hindi-320-explore');
        await searchAndOpen(page, 'truf', 'Truffles');
        await check('place');
        await shot(page, '41-hindi-320-place');
        await pill(page, HI.Directions).click();
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        await check('directions');
        await shot(page, '42-hindi-320-directions');
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
        await page.click('#sb-menu');
        await page.locator('#panel .view-title', { hasText: HI.Settings }).waitFor({ timeout: 3000 });
        await check('settings');
        await shot(page, '43-hindi-320-settings');
        await page.evaluate(() => window.__disha.router.open('offline'));
        await page.locator('#panel .item[data-city]').first().waitFor({ timeout: 5000 });
        await page.locator('#panel .item[data-city]').first().click();
        await page.locator('#panel .omap[data-map] .bar').waitFor({ timeout: 5000 });
        await check('offline maps');
        await shot(page, '88-hindi-320-offline');
        await page.evaluate(() => window.__disha.router.open('frame'));
        await settle(page, 900);
        await check('choosing an area');
        assert.deepEqual(bad, []);
      });
      assert.deepEqual(o.errors, []);
      await o.context.close();
    }
  }

  // ============================================================================================
  console.log('\nPhone · offline maps');
  {
    const state = newState();
    const { page, errors, context } = await fresh(browser, base, { state });
    const maps = () => page.evaluate(() => window.__disha.offline.maps.map(({ line, ...m }) => m));
    const saved = (n = 1, ms = 30000) => page.waitForFunction((k) => window.__disha.offline.maps.filter((m) => m.store && !m.job).length >= k, n, { timeout: ms });
    const tilesAsked = () => state.requests.filter((r) => /openfreemap\.org\/planet\/.*pbf/.test(r)).length;
    const row = (name) => page.locator('#panel .omap[data-map]', { hasText: name });
    const choose = (label) => page.locator('#modal .choice', { hasText: label }).click();
    await step('the home screen leads to it, and with nothing saved it says what it is for', async () => {
      await page.evaluate(() => window.__disha.panel.setSnap('full'));
      await page.locator('#panel .setting', { hasText: 'Offline maps' }).click();
      await page.locator('#panel .view-title', { hasText: 'Offline maps' }).waitFor({ timeout: 3000 });
      await page.locator('#panel .item[data-city="Bengaluru"]').waitFor({ timeout: 5000 });
      assert.match(await text(page, '#panel'), /The map without internet/);
      assert.equal(await page.locator('#panel .item[data-city]').first().getAttribute('data-city'), 'Bengaluru', 'the nearest city first');
      assert.match(await page.locator('#panel .item[data-city="Bengaluru"]').innerText(), /Karnataka\s+39 MB/);
      await shot(page, '80-offline-maps');
    });
    await step('finding a city: as you type, by an old name, and a hint when it is not there', async () => {
      const field = page.locator('#panel input[type=search]');
      await field.fill('jaip');
      assert.deepEqual(await page.locator('#panel .item[data-city]').evaluateAll((els) => els.map((e) => e.dataset.city)), ['Jaipur']);
      await field.fill('vizag');
      assert.equal(await page.locator('#panel .item[data-city]').first().getAttribute('data-city'), 'Visakhapatnam');
      await field.fill('nowhereville');
      assert.match(await text(page, '#panel'), /Not in the list/);
      await field.fill('jaip');
    });
    await step('one tap saves it: progress in the list, then it is there', async () => {
      state.tileDelay = 30;
      await page.locator('#panel .item[data-city="Jaipur"]').click();
      await page.waitForFunction(() => /Saving: [1-9]\d?% of about 9 MB/.test(document.querySelector('.omap[data-map]')?.innerText || ''), null, { timeout: 8000 });
      assert.match(await page.locator('#panel .item[data-city="Jaipur"] .get').innerText(), /^\d+%$/);
      const width = await page.evaluate(() => parseFloat(document.querySelector('.omap[data-map] .bar i').style.width));
      assert.ok(width > 0 && width < 100, `${width}`);
      await page.evaluate(() => { document.getElementById('panel-scroll').scrollTop = 0; });
      await shot(page, '81-offline-saving');
      await saved();
      const [m] = await maps();
      assert.equal(m.name, 'Jaipur');
      assert.equal(tilesAsked(), m.count);
      const stores = await page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (n) => [n, (await (await caches.open(n)).keys()).length]))));
      const ground = await page.evaluate(async (n) => (await (await caches.open(n)).keys()).filter((r) => r.url.includes('/land/')).length, m.store);
      assert.ok(ground > 10, `the ground under it, from the whole world to zoom 10: ${ground}`);
      const village = await page.evaluate(async (n) => (await (await caches.open(n)).keys()).filter((r) => r.url.includes('/roads/')).length, m.store);
      assert.ok(village > 0, 'the village roads too');
      assert.equal(stores[m.store], m.count + 1 + ground + village, 'its tiles, and their names');
      assert.ok(stores['area-look'] > 10, JSON.stringify(stores));
      await settle(page, 300);
      assert.match(await row('Jaipur').innerText(), /6 MB · saved/);
      assert.equal(await page.locator('#panel .item[data-city="Jaipur"] .get').getAttribute('aria-label'), 'Saved');
      assert.equal(await page.locator('#toasts .toast').count(), 0, 'the list says it all');
    });
    await step('its menu: show on the map, rename, update', async () => {
      await page.locator('#panel input[type=search]').fill('');
      await row('Jaipur').locator('.icon-btn').click();
      await page.locator('#modal .choice').first().waitFor({ timeout: 3000 });
      await shot(page, '82-offline-menu');
      await choose('Show on the map');
      await settle(page, 1200);
      const v = await page.evaluate(() => window.__disha.map.view());
      assert.ok(Math.abs(v.center[0] - 75.8) < 0.2 && Math.abs(v.center[1] - 26.9) < 0.3 && v.zoom > 8, JSON.stringify(v));
      assert.equal(await page.evaluate(() => window.__disha.panel.snap), 'peek');
      assert.equal(await page.evaluate(() => window.__disha.map.data['d-saved'].features.length), 1, 'its outline');
      await page.evaluate(() => window.__disha.panel.setSnap('full'));
      await row('Jaipur').locator('.icon-btn').click();
      await choose('Rename');
      await page.fill('#modal input', 'My city');
      await page.locator('#modal .btn.primary').click();
      await row('My city').waitFor({ timeout: 3000 });
      const before = (await maps())[0].store;
      await row('My city').locator('.icon-btn').click();
      await choose('Update');
      await page.waitForFunction((old) => window.__disha.offline.maps[0].store !== old, before, { timeout: 30000 });
      assert.equal(await page.evaluate((old) => caches.has(old), before), false, 'the old one is gone');
    });
    await step('pause, go on, and cancel', async () => {
      state.tileDelay = 120;
      await page.locator('#panel .item[data-city="Hosur"]').click();
      await page.waitForFunction(() => (window.__disha.offline.maps[0].job?.got || 0) > 5, null, { timeout: 8000 });
      await row('Hosur').locator('button[aria-label="Pause"]').click();
      await page.waitForFunction(() => /Paused at \d+%/.test(document.querySelector('.omap[data-map]').innerText), null, { timeout: 3000 });
      await settle(page, 400);
      const n = tilesAsked();
      await settle(page, 500);
      assert.equal(tilesAsked(), n, 'nothing more is asked for');
      await row('Hosur').locator('button[aria-label="Go on"]').click();
      await page.waitForFunction((k) => (window.__disha.offline.maps[0].job?.got || 0) > k, (await maps())[0].job.got + 5, { timeout: 8000 });
      await row('Hosur').locator('button[aria-label="Cancel"]').click();
      await page.waitForFunction(() => window.__disha.offline.maps.length === 1, null, { timeout: 5000 });
      assert.equal(await page.evaluate(async () => (await caches.keys()).filter((k) => /^area-(?!look)/.test(k)).length), 1);
      state.tileDelay = 0;
    });
    await step('an area of one’s own: too large says so, and it gets the name of the town in it', async () => {
      await page.locator('#panel .setting', { hasText: 'Choose an area' }).click();
      await page.locator('.area-frame').waitFor({ timeout: 3000 });
      await settle(page, 1200);
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), true, 'no search bar in the way');
      const box = await page.evaluate(() => { const f = document.querySelector('.area-frame').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect(); return { gap: p.top - f.bottom, top: f.top, left: f.left, right: innerWidth - f.right }; });
      assert.ok(box.gap > 30 && box.top > 5 && box.left > 5 && box.right > 5, JSON.stringify(box));
      await page.evaluate(() => window.__disha.map.map.jumpTo({ center: [74.64, 26.45], zoom: 6 }));
      await settle(page, 300);
      assert.match(await text(page, '#panel .view-sub'), /Too large to save at once/);
      assert.equal(await page.locator('#panel .btn.primary').isDisabled(), true);
      await page.evaluate(() => window.__disha.map.map.jumpTo({ center: [74.64, 26.45], zoom: 10.4 }));
      await settle(page, 300);
      assert.match(await text(page, '#panel .view-sub'), /^About [3-5] MB to download$/);
      await shot(page, '83-offline-area');
      await page.locator('#panel .btn.primary').click();
      await page.locator('#panel .view-title', { hasText: 'Offline maps' }).waitFor({ timeout: 5000 });
      await saved(2);
      const [m] = await maps();
      assert.deepEqual([m.kind, m.name, m.near], ['area', 'Ajmer', false]);
      assert.ok(m.box[0] < 74.64 && m.box[2] > 74.64 && m.box[1] < 26.45 && m.box[3] > 26.45, JSON.stringify(m.box));
      assert.equal(await page.locator('.area-frame').count(), 0);
      assert.equal(await page.evaluate(() => document.getElementById('top').hidden), false);
    });
    await step('without internet: the list stays, saving more is put off, and it comes back by itself', async () => {
      await context.setOffline(true);
      await page.locator('#panel .notice', { hasText: 'Connect to save more maps' }).waitFor({ timeout: 5000 });
      assert.equal(await page.locator('#panel .omap[data-map]').count(), 2);
      await shot(page, '84-offline-no-internet');
      await context.setOffline(false);
      await page.locator('#panel .item[data-city]').first().waitFor({ timeout: 8000 });
    });
    await step('the connection drops while saving: it waits, and goes on when it is back', async () => {
      state.tileDelay = 60;
      await page.locator('#panel .item[data-city="Hoskote"]').click();
      await page.waitForFunction(() => (window.__disha.offline.maps[0].job?.got || 0) > 8, null, { timeout: 8000 });
      state.tilesDown = true;
      await context.setOffline(true);
      await page.waitForFunction(() => /no internet\. It goes on/.test(document.querySelector('.omap[data-map]').innerText), null, { timeout: 40000 });
      const { got } = (await maps())[0].job;
      state.tileDelay = 0;
      state.tilesDown = false;
      await context.setOffline(false);
      await saved(3);
      assert.ok(got > 8);
    });
    await step('delete: asks first, then the store is gone', async () => {
      const { store } = (await maps()).find((m) => m.name === 'My city');
      await row('My city').locator('.icon-btn').click();
      await choose('Delete');
      await page.locator('#modal .btn.danger').click();
      await page.waitForFunction(() => window.__disha.offline.maps.length === 2, null, { timeout: 5000 });
      assert.equal(await page.evaluate((s) => caches.has(s), store), false);
    });
    await step('the page of a town offers its map, with the frame around it', async () => {
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 300);
      await page.evaluate(() => window.__disha.openPlace({ id: 'n1', name: 'Pushkar', lat: 26.4899, lon: 74.5511, kind: 'town', label: 'Town', extent: [74.53, 26.47, 74.57, 26.51] }));
      await pill(page, 'Offline map').click();
      await page.locator('.area-frame').waitFor({ timeout: 3000 });
      await settle(page, 1200);
      const v = await page.evaluate(() => window.__disha.map.view());
      assert.ok(Math.abs(v.center[0] - 74.55) < 0.1 && v.zoom > 10 && v.zoom < 12.5, JSON.stringify(v));
      await page.goBack();
      await settle(page, 300);
      assert.equal(await view(page), 'place');
    });
    await step('a trip: the button on the route, what it saves, and how it goes', async () => {
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 300);
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      await page.evaluate(() => window.__disha.panel.setSnap('full'));
      state.tileDelay = 20;
      await page.locator('#save-trip').click();
      await page.locator('#modal .modal-title', { hasText: 'Trip to Cubbon Park' }).waitFor({ timeout: 5000 });
      assert.match(await text(page, '#modal'), /about 3 km on both sides[\s\S]*About \d+ MB to download/);
      await shot(page, '85-offline-trip');
      await page.locator('#modal .btn.primary').click();
      await page.waitForFunction(() => /Saving: \d+%/.test(document.getElementById('save-trip').innerText), null, { timeout: 5000 });
      await page.waitForFunction(() => /Saved offline/.test(document.getElementById('save-trip').innerText), null, { timeout: 30000 });
      const [m] = await maps();
      assert.deepEqual([m.kind, m.name, m.from], ['trip', 'Cubbon Park', '']);
    });
    await step('that trip opens without internet with its own route, and can be driven', async () => {
      const steps = await page.evaluate(() => window.__disha.dir.routes[0].steps.map((x) => x.text));
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 300);
      await context.setOffline(true);
      await page.evaluate(() => window.__disha.router.open('offline'));
      // looking at a part of the map that is not saved is explained once, with a way to what is
      const fail = (key) => page.evaluate((k) => window.__stub.maps[0].fire('error', { sourceId: 'openmaptiles', tile: { tileID: { key: k } }, error: new Error('Failed to fetch') }), key);
      for (const key of ['p', 'q', 'r', 's', 't', 'u']) await fail(key);
      await page.locator('#toasts .toast', { hasText: 'This part of the map isn’t saved on your phone.' }).waitFor({ timeout: 3000 });
      assert.equal(await page.locator('#toasts .toast-action').count(), 0, 'it would lead to where we are');
      await row('Trip to Cubbon Park').locator('.item').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 5000 });
      assert.match(await text(page, '#panel'), /The route you saved on/);
      assert.match(await text(page, '#panel'), /Plan it again/, 'the phone can do that: the trip is in a saved map');
      assert.deepEqual(await page.evaluate(() => window.__disha.dir.routes[0].steps.map((x) => x.text)), steps);
      await shot(page, '86-offline-trip-open');
      await page.locator('#panel .btn.go').click();
      await page.locator('#nav .nav-dist').waitFor({ timeout: 5000 });
      assert.equal(await page.evaluate(() => window.__disha.navigator.active), true);
      await settle(page, 1500);
      // leaving the route without internet: the phone looks for a way (there are no roads in these tiles), and says once that there is none
      for (let i = 0; i < 6; i++) { await context.setGeolocation({ latitude: 12.99 + i * 0.0004, longitude: 77.62, accuracy: 5 }); await settle(page, 300); }
      assert.match(await text(page, '#nav .nav-notice'), /No internet, so Disha can’t find a new way/);
      const words = await page.evaluate(() => window.__spoken.filter((x) => /left the route|Rerouting/.test(x)));
      assert.deepEqual(words.map((x) => x.slice(0, 13)), ['Rerouting.', 'You have left'], words.join(' | '));
      const line = () => page.evaluate(() => window.__disha.map.data['d-route-ref'].geometry?.coordinates || null);
      assert.ok(Math.abs((await line())[0][0] - 77.62) < 1e-6 && (await line()).length === 2, 'a line from here to the route');
      assert.match(await text(page, '#nav .nav-main'), /^3\.\d km\s+back to your route$/);
      await shot(page, '90-offline-strayed');
      const [lon, lat] = await page.evaluate(() => window.__disha.navigator.route.coords[1]);
      for (let i = 0; i < 2; i++) { await context.setGeolocation({ latitude: lat + i * 0.00002, longitude: lon, accuracy: 5 }); await settle(page, 300); }
      assert.equal(await page.locator('#nav .nav-notice').isHidden(), true, 'back on it');
      assert.equal(await line(), null);
      assert.ok(!/back to your route/.test(await text(page, '#nav .nav-main')));
      await page.evaluate(() => window.__disha.navigator.end());
      await settle(page, 600);
      await context.setOffline(false);
      await page.waitForFunction(() => !window.__disha.net.offline, null, { timeout: 5000 });
    });
    await step('a trip between two places: once saved it can be driven for real, and it is offered when no route can be had', async () => {
      const plan = async () => {
        await page.evaluate(() => window.__disha.router.home());
        await settle(page, 300);
        await page.evaluate(() => window.dishaOpenLink('?route=12.9763,77.5929;12.9716,77.5946&names=Museum|Town%20Hall&mode=drive'));
      };
      const buttons = () => page.locator('#panel .go-row .btn').allInnerTexts();
      await plan();
      await page.locator('#save-trip').waitFor({ timeout: 8000 });
      assert.deepEqual((await buttons()).filter(Boolean), ['Preview'], 'nobody says they are there');
      await page.locator('#save-trip').click();
      await page.locator('#modal .modal-title', { hasText: 'Museum to Town Hall' }).waitFor({ timeout: 5000 });
      await page.locator('#modal .btn.primary').click();
      await page.waitForFunction(() => /Saved offline/.test(document.getElementById('save-trip').innerText), null, { timeout: 30000 });
      state.fail.valhalla = state.fail.osrm = 99;
      await plan();
      const offer = page.locator('#panel .notice', { hasText: 'You saved a trip to this place: Museum to Town Hall.' });
      await offer.waitFor({ timeout: 15000 });
      await shot(page, '89-offline-trip-offer');
      await offer.locator('button').click();
      await page.locator('#panel .notice', { hasText: 'The route you saved on' }).waitFor({ timeout: 5000 });
      assert.deepEqual((await buttons()).filter(Boolean), ['Start', 'Preview']);
      state.fail.valhalla = state.fail.osrm = 0;
    });
    await step('"Clear all data" clears saved maps too', async () => {
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 300);
      await page.click('#sb-menu');
      await page.locator('#panel .setting', { hasText: 'Offline maps' }).waitFor({ timeout: 3000 });
      assert.match(await page.locator('#panel .setting', { hasText: 'Offline maps' }).innerText(), /4 maps saved · \d+ MB/);
      await page.locator('#panel .setting', { hasText: 'Clear all data' }).click();
      await page.locator('#modal .btn.danger').click();
      await page.waitForFunction(() => window.__disha.offline.maps.length === 0, null, { timeout: 5000 });
      await settle(page, 300);
      assert.deepEqual(await page.evaluate(async () => (await caches.keys()).filter((n) => /^area-/.test(n))), []);
    });
    assert.deepEqual(errors.filter((e) => !/Route on this phone|Roads: a tile/.test(e)), []);
    await context.close();
  }
  {
    // the phone has deleted what was saved, and there is no internet either
    const list = [{ id: 'a1', key: 'city:Jaipur:Rajasthan', kind: 'city', name: 'Jaipur', hi: 'जयपुर', box: [75.65, 26.75, 75.95, 27.03], mb: 7, count: 315, store: 'area-gone', bytes: 1e7, at: Date.now() - 9e8 }];
    const { page, errors, context } = await fresh(browser, base, { init: `if (!localStorage.getItem('disha:offline')) localStorage.setItem('disha:offline', '${JSON.stringify(list)}')` });
    await step('a map the phone has deleted is noticed when Disha opens, and can be saved again', async () => {
      await page.locator('#toasts .toast', { hasText: 'Your phone deleted Jaipur to free up space.' }).waitFor({ timeout: 6000 });
      await page.locator('#toasts .toast-action').click();
      await page.locator('#panel .omap[data-map]', { hasText: 'Your phone deleted this map' }).waitFor({ timeout: 3000 });
      await shot(page, '87-offline-deleted');
      await page.locator('#panel .omap[data-map] .item').click();
      await page.waitForFunction(() => window.__disha.offline.maps[0].store && !window.__disha.offline.maps[0].lost, null, { timeout: 30000 });
    });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · searching without internet');
  for (const hindi of [false, true]) {
    const state = newState();
    const say = (en) => (hindi ? HI[en] : en);
    const spot = (name, layer, cls, sub, dy, dx, more = {}) => ({ layer, tags: { ...(name ? { name } : {}), class: cls, ...(sub ? { subclass: sub } : {}), ...more }, lat: fx.CENTER.lat + dy, lon: fx.CENTER.lon + dx });
    state.names = [spot('Bengaluru', 'place', 'city', '', 0.004, 0.004, { 'name:hi': 'बेंगलुरु' }), spot('Shivajinagar', 'place', 'suburb', '', 0.006, 0.002), spot('Museum Road', 'transportation_name', 'secondary', '', 0.001, 0.003), spot('Corner Medical', 'poi', 'pharmacy', 'pharmacy', 0.002, 0.001)];
    const cover = { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') };
    state.ownPlaces = (p) => (p === 'index.json'
      ? { v: 1, built: 'x', grid: { base: 2, levels: 6 }, cover, leaves: { atm: '0_128_51', pharmacy: '0_128_51', ...Object.fromEntries(['restaurants', 'cafes', 'fuel', 'banks', 'hospital', 'grocery', 'hotels', 'parking', 'ev', 'sights', 'parks', 'transit', 'toilets', 'worship', 'gyms', 'cinema', 'shopping'].map((c) => [c, ''])) } }
      : p === 'atm/0_128_51.json' ? { p: [['n1', fx.CENTER.lat + 0.003, fx.CENTER.lon, { amenity: 'atm', operator: 'Karnataka Bank' }], ['n2', 13.9, 77.6, { amenity: 'atm', name: 'Far away' }]] }
        : p === 'pharmacy/0_128_51.json' ? { p: [['n3', fx.CENTER.lat + 0.002, fx.CENTER.lon + 0.001, { amenity: 'pharmacy', name: 'Corner Medical', phone: '+91 80 1234' }]] } : null);
    const { page, errors, context } = await fresh(browser, base, { state, ...(hindi ? { locale: 'hi-IN' } : {}) });
    const lang = hindi ? 'Hindi' : 'English';
    await step(`${lang}: a saved map brings its names and places, and without internet the box finds them`, async () => {
      await page.evaluate(({ lat, lon }) => window.__disha.offline.save({ key: 'city:B', kind: 'city', name: 'Bengaluru', box: [lon - 0.02, lat - 0.02, lon + 0.02, lat + 0.02], mb: 1 }), fx.CENTER);
      await page.waitForFunction(() => window.__disha.offline.maps[0]?.store && !window.__disha.offline.maps[0].job, null, { timeout: 20000 });
      state.fail.photon = state.fail.nominatim = state.fail.overpass = 99;
      state.ownPlaces = null;
      state.requests.length = 0;
      await page.evaluate(async () => { (await import('/js/ownplaces.js')).forgetOwnPlaces(); });
      await context.setOffline(true);
      await page.waitForFunction(() => window.__disha.net.offline, null, { timeout: 5000 });
      await page.click('#q');
      await page.fill('#q', hindi ? 'कॉर्नर मेडिकल' : 'corner');
      const row = page.locator('#suggest .item', { hasText: 'Shivajinagar, Bengaluru' });
      await row.waitFor({ timeout: 5000 });
      assert.match(await row.innerText(), /Corner Medical/);
      assert.ok((await text(page, '#suggest')).includes(say('No internet: these are from the maps saved on your phone.')));
      await settle(page, 300);
      await shot(page, `91-search-offline-${lang.toLowerCase()}`);
      await page.fill('#q', 'nowhereville');
      await page.locator('#suggest .suggest-hint', { hasText: say('No internet, and it isn’t in the maps saved on your phone.') }).waitFor({ timeout: 5000 });
      await page.fill('#q', 'corner medical');
      await row.click();
      await page.locator('#panel .view-title', { hasText: 'Corner Medical' }).waitFor({ timeout: 5000 });
      await page.locator('#panel', { hasText: '+91 80 1234' }).waitFor({ timeout: 5000 });
    });
    await step(`${lang}: Explore nearby and a full search from the phone, and nobody is asked`, async () => {
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 300);
      await page.locator('#chips .chip', { hasText: say('ATMs') }).click();
      await page.locator('#panel .item', { hasText: 'Karnataka Bank' }).waitFor({ timeout: 5000 });
      assert.ok((await text(page, '#panel .view-sub')).includes(say('from the map on your phone')));
      assert.equal(await page.locator('#panel .item').count(), 1);
      await settle(page, 300);
      await shot(page, `92-nearby-offline-${lang.toLowerCase()}`);
      await page.locator('#chips .chip', { hasText: say('Fuel') }).click();
      await page.locator('#panel .empty', { hasText: say('No internet, and it isn’t in the maps saved on your phone.') }).waitFor({ timeout: 25000 });
      await page.click('#q'); await page.fill('#q', 'museum road'); await page.keyboard.press('Enter');
      await page.locator('#panel .item', { hasText: 'Museum Road' }).waitFor({ timeout: 5000 });
      await page.evaluate(() => window.__disha.map.map.jumpTo({ center: [75, 20], zoom: 14 }));
      await page.evaluate(() => { window.__disha.searchedFrom = null; window.__disha.openCategory({ id: 'atm', label: 'ATMs', icon: 'card', group: 'service', sel: ['["amenity"="atm"]'] }, { at: [75, 20] }); });
      await page.locator('#panel .empty', { hasText: say('No internet, and the map around here isn’t saved on your phone.') }).waitFor({ timeout: 25000 });
      await shot(page, `93-nearby-outside-${lang.toLowerCase()}`);
    });
    await step(`${lang}: with internet again the search service answers`, async () => {
      state.fail.photon = state.fail.nominatim = state.fail.overpass = 0;
      await context.setOffline(false);
      await page.waitForFunction(() => !window.__disha.net.offline, null, { timeout: 5000 });
      await page.click('#q'); await page.fill('#q', 'cubbon');
      await page.locator('#suggest .item', { hasText: 'Cubbon Park' }).first().waitFor({ timeout: 5000 });
      assert.ok(!(await text(page, '#suggest')).includes(say('No internet: these are from the maps saved on your phone.')));
      assert.deepEqual(errors.filter((e) => !/disha: HTTP 404; overpass/.test(e)), []); // (the map was not saved there: it says so)
    });
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · directions without internet');
  for (const hindi of [false, true]) {
    const state = newState(), C = fx.CENTER, lang = hindi ? 'Hindi' : 'English';
    const say = (en) => (hindi ? HI[en] : en);
    // a few streets around the middle: along the south, up on the east side, back along the north, and a short cut
    const street = (cls, name, pts) => { const path = pts.map(([x, y]) => [C.lon + x / 1000, C.lat + y / 1000]); return [{ layer: 'transportation', tags: { class: cls }, path }, { layer: 'transportation_name', tags: { class: cls, name }, path }]; };
    state.names = [street('primary', 'Museum Road', [[-12, -5], [12, -5]]), street('secondary', 'Queens Road', [[6, -5], [6, 6]]), street('tertiary', 'Lake Road', [[-12, 6], [12, 6]]), street('minor', 'Short Lane', [[-8, -5], [-8, 6]])].flat();
    const { page, errors, context } = await fresh(browser, base, { state, permissions: ['geolocation'], geolocation: { latitude: C.lat - 0.005, longitude: C.lon, accuracy: 5 }, ...(hindi ? { locale: 'hi-IN' } : {}) });
    const go = async (from, to, mode = 'drive') => {
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 400);
      await page.evaluate(([a, b, m]) => window.dishaOpenLink(`?route=${a.join(',')};${b.join(',')}&names=Start|End&mode=${m}`), [[C.lat + from[1] / 1000, C.lon + from[0] / 1000], [C.lat + to[1] / 1000, C.lon + to[0] / 1000], mode]);
    };
    await step(`${lang}: with the map of the town saved, a new route is found on the phone`, async () => {
      if (hindi) await page.evaluate(async () => (await import('/js/storage.js')).setSetting('voiceLang', 'hi-IN'));
      await page.evaluate(({ lat, lon }) => window.__disha.offline.save({ key: 'city:B', kind: 'city', name: 'Bengaluru', box: [lon - 0.02, lat - 0.02, lon + 0.02, lat + 0.02], mb: 1 }), C);
      await page.waitForFunction(() => window.__disha.offline.maps[0]?.store && !window.__disha.offline.maps[0].job, null, { timeout: 20000 });
      await page.waitForFunction(async () => !!(await caches.match(new URL('offline/roads.json', location.href).href)), null, { timeout: 5000 });
      // (there is no service worker in these tests, so the worker has to be loaded before the internet goes; tests/engine/offline.mjs has one)
      await page.evaluate(({ lat, lon }) => window.__disha.phoneRoutes.warm([{ lat, lon }]), C);
      await context.setOffline(true);
      await page.waitForFunction(() => window.__disha.net.offline, null, { timeout: 5000 });
      state.requests.length = 0;
      await go([0, -5], [8, 6]);
      await page.locator('#panel .route').first().waitFor({ timeout: 10000 });
      const t = await text(page, '#panel');
      assert.ok(t.includes(say('No internet, so your phone found this route in your saved maps.')), t);
      const r = await page.evaluate(() => { const [x, ...others] = window.__disha.dir.routes; return { by: x.provider, text: x.steps.map((s) => s.text), km: x.distance, others: others.length }; });
      assert.equal(r.by, 'phone');
      assert.deepEqual(r.text, hindi ? ['Museum Road पर पूर्व की ओर चलें', 'Queens Road पर बाएँ मुड़ें', 'Lake Road पर दाएँ मुड़ें', 'आप अपनी मंज़िल पर पहुँच गए हैं'] : ['Head east on Museum Road', 'Turn left onto Queens Road', 'Turn right onto Lake Road', 'You have arrived at your destination']);
      assert.ok(r.km > 1900 && r.km < 2300, `${r.km} m`);
      assert.ok(!state.requests.some((u) => /valhalla|openstreetmap\.de|osrm/.test(String(u.url || u))), 'no router is asked');
      await settle(page, 400);
      await shot(page, `94-route-offline-${lang.toLowerCase()}`);
    });
    await step(`${lang}: on foot and by two-wheeler too, and outside the saved map it says why not`, async () => {
      for (const mode of ['walk', 'moto']) {
        await go([-10, -5], [-6, 6], mode);
        await page.waitForFunction((m) => window.__disha.dir?.mode === m && window.__disha.dir.status === 'ready', mode, { timeout: 10000 });
        assert.equal(await page.evaluate(() => window.__disha.dir.routes[0].via), 'Short Lane');
      }
      await go([0, -5], [300, 0]);
      await page.locator('#panel .notice.err', { hasText: say('No internet. Disha can still find a route when the start and the destination are in a map saved on this phone, or with India’s main roads from Offline maps.') }).waitFor({ timeout: 5000 });
      await shot(page, `95-route-outside-${lang.toLowerCase()}`);
    });
    if (!hindi) await step('leaving the route without internet: a new one from the phone, and a dotted line back where there is none', async () => {
      await page.evaluate(() => window.__disha.router.home());
      await page.evaluate(({ lat, lon }) => window.__disha.directionsTo({ lat: lat + 0.006, lon: lon + 0.008, name: 'End', kind: 'generic', id: 'p:e' }), C);
      await page.locator('#panel .btn.go').waitFor({ timeout: 10000 });
      await page.locator('#panel .btn.go').click();
      await page.locator('#nav .nav-dist').waitFor({ timeout: 5000 });
      const before = await page.evaluate(() => window.__disha.navigator.route.id);
      const drive = async (x, y) => { await context.setGeolocation({ latitude: C.lat + y / 1000, longitude: C.lon + x / 1000, accuracy: 5 }); await settle(page, 350); };
      for (let i = 0; i < 6; i++) await drive(-1 - i, -5); // the wrong way along the same road
      for (let i = 0; i < 4; i++) await drive(-8, -4 + i);
      await page.waitForFunction((id) => window.__disha.navigator.route.id !== id, before, { timeout: 15000 });
      const now = await page.evaluate(() => ({ by: window.__disha.navigator.route.provider, text: window.__disha.navigator.route.steps.map((s) => s.text), strayed: window.__disha.navigator.strayed }));
      assert.equal(now.by, 'phone'); assert.equal(now.strayed, false);
      assert.ok(now.text.some((x) => /Lake Road/.test(x)), now.text.join(' | '));
      assert.match(await text(page, '#nav .nav-notice'), /New route found, without internet/);
      await shot(page, '96-reroute-offline');
      for (let i = 0; i < 6; i++) await drive(-60 - i, 40);
      assert.match(await text(page, '#nav .nav-notice'), /No internet, so Disha can’t find a new way/);
      await page.evaluate(() => window.__disha.navigator.end());
      await settle(page, 500);
    });
    if (!hindi) await step('the router does not answer although there is internet: the phone helps out', async () => {
      state.fail.valhalla = 99;
      await context.setOffline(false);
      await page.waitForFunction(() => !window.__disha.net.offline, null, { timeout: 5000 });
      await go([0, -5], [8, 6]);
      await page.locator('#panel .notice', { hasText: 'The route service isn’t answering, so your phone found this route in your saved maps.' }).waitFor({ timeout: 15000 });
      state.fail.valhalla = 0;
      await page.locator('#panel .notice button', { hasText: 'Plan it again' }).click();
      await page.waitForFunction(() => window.__disha.dir.status === 'ready' && window.__disha.dir.routes[0].provider === 'valhalla', null, { timeout: 10000 });
    });
    await step(`${lang}: no errors`, async () => { assert.deepEqual(errors.filter((e) => !/HTTP 500|down/.test(e)), []); });
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · from city to city without internet');
  for (const hindi of [false, true]) {
    const state = newState(), C = fx.CENTER, lang = hindi ? 'Hindi' : 'English';
    const say = (en) => (hindi ? HI[en] : en);
    const { page, errors, context } = await fresh(browser, base, { state, ...(hindi ? { locale: 'hi-IN' } : {}) });
    await step(`${lang}: the main roads of India are saved from Offline maps`, async () => {
      await page.evaluate(() => window.__disha.router.open('offline'));
      const row = page.locator('#main-roads');
      await row.waitFor({ timeout: 5000 });
      assert.ok((await row.textContent()).includes(say('Main roads of India')));
      await settle(page, 400);
      await shot(page, `97-main-roads-${lang.toLowerCase()}`);
      await row.locator('button.item').click();
      await page.waitForFunction(() => window.__disha.mainFile.there && !window.__disha.mainFile.busy, null, { timeout: 30000 });
      await row.locator('button.icon-btn').waitFor({ timeout: 3000 });
      await page.waitForFunction(async () => !!(await caches.match(new URL('offline/roads.json', location.href).href)), null, { timeout: 5000 });
      assert.match(await row.textContent(), /MB|एमबी/);
    });
    await step(`${lang}: without internet, the search knows the towns of India, and the phone finds the way there`, async () => {
      await page.evaluate(({ lat, lon }) => window.__disha.phoneRoutes.warm([{ lat, lon }, { lat: 13.08, lon: 80.27 }]), C); // (loads the worker: there is no service worker here)
      await page.evaluate(() => window.__disha.router.home());
      await context.setOffline(true);
      await page.waitForFunction(() => window.__disha.net.offline, null, { timeout: 5000 });
      await page.click('#q'); await page.fill('#q', 'chennai');
      await page.locator('#suggest .item', { hasText: hindi ? 'चेन्नई' : 'Chennai' }).first().waitFor({ timeout: 5000 });
      await settle(page, 300);
      await shot(page, `98-town-search-${lang.toLowerCase()}`);
      await page.keyboard.press('Escape');
      await page.evaluate(({ lat, lon }) => window.dishaOpenLink(`?route=${lat},${lon};13.0800,80.2700&names=Start|Chennai&mode=drive`), C);
      await page.waitForFunction(() => window.__disha.dir?.status === 'ready', null, { timeout: 20000 });
      const r = await page.evaluate(() => { const x = window.__disha.dir.routes[0]; return { by: x.provider, wide: x.wide, km: x.distance / 1000, h: x.duration / 3600 }; });
      assert.ok(r.by === 'phone' && r.wide && r.km > 300 && r.km < 400 && r.h > 5 && r.h < 11, JSON.stringify(r));
      assert.ok((await text(page, '#panel')).includes(say('No internet, so your phone found this route on India’s main roads.')));
      await settle(page, 600);
      await shot(page, `99-city-route-${lang.toLowerCase()}`);
    });
    if (!hindi) await step('on foot it is not used, and after deleting it the message says what to save', async () => {
      await page.evaluate(({ lat, lon }) => window.dishaOpenLink(`?route=${lat},${lon};13.0800,80.2700&names=Start|Chennai&mode=walk`), C);
      await page.locator('#panel .notice.err', { hasText: 'when the start and the destination are in a map saved on this phone.' }).waitFor({ timeout: 5000 });
      await page.evaluate(() => window.__disha.router.open('offline'));
      await page.locator('#main-roads button.icon-btn').click();
      await page.locator('.choice', { hasText: 'Delete' }).click();
      await page.locator('#modal .btn.danger', { hasText: 'Delete' }).click();
      await page.waitForFunction(async () => !window.__disha.mainFile.there && !(await caches.has('roads-india')), null, { timeout: 5000 });
      await page.evaluate(({ lat, lon }) => window.dishaOpenLink(`?route=${lat},${lon};13.0800,80.2700&names=Start|Chennai&mode=drive`), C);
      await page.locator('#panel .notice.err', { hasText: 'India’s main roads from Offline maps' }).waitFor({ timeout: 5000 });
    });
    await step(`${lang}: no errors`, async () => { assert.deepEqual(errors, []); });
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · a name from far away');
  for (const down of [false, true]) {
    const state = newState();
    const id = (n) => `o${String(n).padStart(32, '0')}`, key = '0_132_56', i5 = (v) => Math.round(v * 1e5);
    const shop = [id(1), 23.37, 85.33, { name: 'Birsa Sweets', amenity: 'restaurant', phone: '+919999900001', 'addr:full': 'Main Road, Ranchi, 834001' }, 2, 'o'];
    const cover = { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') };
    state.morePlaces = (p) => ({
      'index.json': { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover, leaves: { all: key } }, [`all/${key}.json`]: { p: [shop] },
      'names/index.json': { v: 1, common: 'bank', first: 'birs', firstTown: 'dahu', districts: [['Ranchi', 'Jharkhand']] },
      'names/p/0.json': { birs: `Birsa Sweets\t${i5(23.37)}\t${i5(85.33)}\t0`, svits: `Birsa Sweets\t${i5(23.37)}\t${i5(85.33)}\t0` },
      'names/t/0.json': { dahu: `Dahu\t${i5(23.4)}\t${i5(85.5)}\t0\t3\t900\tOrmanjhi`, ranci: `Ranchi\t${i5(23.36)}\t${i5(85.33)}\t0\t0\t1000000\t` },
    })[p];
    if (down) for (const s of ['photon', 'nominatim']) state.fail[s] = 99;
    const { page, errors, context } = await fresh(browser, base, { state });
    const when = down ? 'the search service is down' : 'as usual';
    await step(`${when}: "birsa sweets ranchi" is found from Bengaluru, and its card opens there`, async () => {
      await page.click('#q');
      await page.fill('#q', 'birsa sweets ranchi');
      const row = page.locator('#suggest .item', { hasText: 'Main Road, Ranchi' });
      await row.waitFor({ timeout: 9000 });
      assert.ok((await row.textContent()).includes('Birsa Sweets'));
      await row.click();
      await page.waitForFunction(() => /9999900001/.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 6000 });
      const c = await page.evaluate(() => window.__disha.map.view().center);
      assert.ok(Math.abs(c[0] - 85.33) < 0.2 && Math.abs(c[1] - 23.37) < 0.2, `${c}`);
    });
    await step(`${when}: a village that only our list has, with its block and district`, async () => {
      await page.evaluate(() => window.__disha.router.home());
      await page.click('#q');
      await page.fill('#q', 'dahu ranchi');
      const row = page.locator('#suggest .item', { hasText: 'Ormanjhi' });
      await row.waitFor({ timeout: 9000 });
      assert.ok((await row.textContent()).includes('Village · Ormanjhi, Ranchi, Jharkhand'), await row.textContent());
      await row.click();
      await page.waitForFunction(() => /Dahu/.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 6000 });
    });
    await step(`${when}: no errors`, async () => { assert.deepEqual(errors, []); });
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · places from other open lists');
  for (const hindi of [false, true]) {
    const state = newState();
    const say = (en) => (hindi ? HI[en] : en);
    const id = (n) => `o${String(n).padStart(32, '0')}`, key = '0_128_51', { lat, lon } = fx.CENTER;
    const school = [id(1), lat + 0.001, lon, { name: 'Litera Valley School', amenity: 'school', phone: '+919999900000', website: 'https://litera.example/', 'addr:full': 'Shivajinagar, Bengaluru, 560001' }, 2, 'o'];
    const office = ['gb7', lat - 0.001, lon + 0.001, { name: 'Panchayat Bhawan', amenity: 'townhall' }, 1, 'g'];
    const cover = { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') };
    state.morePlaces = (p) => ({ 'index.json': { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover, leaves: { schools: key, offices: key, all: key } }, [`schools/${key}.json`]: { p: [school] }, [`offices/${key}.json`]: { p: [office] }, [`all/${key}.json`]: { p: [school, office] } })[p];
    state.ownPlaces = (p) => (p === 'index.json' ? { v: 1, grid: { base: 2, levels: 6 }, cover, leaves: {} } : null);
    const { page, errors, context } = await fresh(browser, base, { state, ...(hindi ? { locale: 'hi-IN' } : {}) });
    const lang = hindi ? 'Hindi' : 'English';
    const onMap = () => page.evaluate(() => (window.__disha.map.data['d-more']?.features || []).map((f) => [f.properties.name, f.properties.image]));
    await step(`${lang}: they are on the map, but not from far away, and an approximate one looks different`, async () => {
      await page.evaluate((c) => window.__stub.maps[0].jumpTo({ center: [c.lon, c.lat], zoom: 12.5 }), fx.CENTER);
      await settle(page, 500);
      assert.deepEqual(await onMap(), []);
      await page.evaluate((c) => window.__stub.maps[0].jumpTo({ center: [c.lon, c.lat], zoom: 14 }), fx.CENTER);
      await page.waitForFunction(() => window.__disha.map.data['d-more']?.features.length === 2, null, { timeout: 5000 });
      await page.evaluate((c) => window.__stub.maps[0].jumpTo({ center: [c.lon, c.lat], zoom: 16.5 }), fx.CENTER);
      await page.waitForFunction(() => window.__disha.map.data['d-more']?.features.length === 2, null, { timeout: 5000 });
      assert.deepEqual((await onMap()).sort(), [['Litera Valley School', 'about-edu-school'], ['Panchayat Bhawan', 'poi-service-landmark']]);
    });
    await step(`${lang}: "More" in Explore nearby opens the other kinds, and the list says which spot is approximate`, async () => {
      await page.evaluate(() => window.__disha.panel.setSnap('full'));
      const more = page.locator('#panel .cats button', { hasText: say('More') });
      const n = await page.locator('#panel .cats button').count();
      await more.click();
      assert.equal(await page.locator('#panel .cats button').count(), n + 10);
      await shot(page, `more-explore${hindi ? '-hi' : ''}`);
      await page.locator('#panel .cats button', { hasText: say('Schools & coaching') }).click();
      const row = page.locator('#panel .item', { hasText: 'Litera Valley School' });
      await row.waitFor({ timeout: 6000 });
      assert.ok((await row.textContent()).includes(say('approximate spot')));
    });
    await step(`${lang}: the card says how sure the spot is, whose data it is, and asks; "Yes" is kept`, async () => {
      await page.locator('#panel .item', { hasText: 'Litera Valley School' }).click();
      await page.locator('.askhere').waitFor({ timeout: 5000 });
      const card = await text(page, '#panel-scroll');
      for (const w of [say('Approximate location'), say('Is this place here?'), say('Your answer helps others. Your name and location are not sent.'), '+919999900000', 'Overture Maps Foundation']) assert.ok(card.includes(w), `missing ${w}`);
      assert.ok(!card.includes('OpenStreetMap'));
      await shot(page, `more-card${hindi ? '-hi' : ''}`);
      const before = state.requests.length;
      await page.locator('.askhere button', { hasText: say('Yes') }).click();
      await page.locator('.askhere', { hasText: say('You said it is here') }).waitFor({ timeout: 2000 });
      await settle(page, 400);
      assert.equal(await page.locator('#sure').count(), 0); // for this person the spot is sure now
      await page.locator('.askhere button', { hasText: say('Change') }).click();
      await page.locator('#sure', { hasText: say('Approximate location') }).waitFor({ timeout: 2000 });
      await settle(page, 400);
      assert.deepEqual(state.requests.slice(before), []); // taken back at once: nobody is told
    });
    await step(`${lang}: "No" hides it in the list, on the map and in the search, and Undo brings it back`, async () => {
      await page.locator('.askhere button', { hasText: say('No') }).click();
      await page.locator('.askhere', { hasText: say('What is wrong?') }).waitFor({ timeout: 2000 });
      await shot(page, `more-wrong${hindi ? '-hi' : ''}`);
      await page.locator('.askhere button', { hasText: say('Closed or not there') }).click();
      await page.waitForFunction(() => window.__disha.router.viewName === 'results' && window.__disha.map.data['d-more']?.features.length === 1, null, { timeout: 4000 });
      assert.equal(await page.locator('#panel .item', { hasText: 'Litera' }).count(), 0);
      await page.locator('.toast button', { hasText: say('Undo') }).click();
      await page.locator('#panel .item', { hasText: 'Litera' }).waitFor({ timeout: 3000 });
      await page.waitForFunction(() => window.__disha.map.data['d-more']?.features.length === 2, null, { timeout: 4000 });
    });
    await step(`${lang}: the search box finds it, and from the recent places it opens with its details after a restart`, async () => {
      await page.click('#q');
      await page.fill('#q', 'litera');
      await page.locator('#suggest .item', { hasText: 'Litera Valley School' }).click();
      await page.locator('.askhere').waitFor({ timeout: 5000 });
      await page.reload(); await waitBoot(page); await settle(page, 400);
      await page.evaluate(() => window.__disha.openPlace(JSON.parse(localStorage.getItem('disha:recents'))[0]));
      await page.locator('#panel', { hasText: '+919999900000' }).waitFor({ timeout: 5000 });
      assert.ok((await text(page, '#panel-scroll')).includes(say('Approximate location')));
    });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · opening hours and photos from other open lists');
  for (const hindi of [false, true]) {
    const state = newState(), say = (en) => (hindi ? HI[en] : en), key = '0_128_51', { lat, lon } = fx.CENTER, lang = hindi ? 'Hindi' : 'English';
    const photo = (f, who = 'Asha Rao') => `${f}|${who}|CC BY-SA 4.0`, by = { 'hours:by': 'ICICI Bank', opening_hours: 'Mo-Sa 09:30-15:00; Sa[2,4] off' };
    const bank = [`o${'5'.padStart(32, '0')}`, lat + 0.001, lon, { name: 'ICICI Bank', amenity: 'bank', ...by, photo: photo('Bank "A" & B.jpg') }, 0, 'o'];
    const cover = { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') };
    const m = { n1006: { photo: photo('Bengaluru station.jpg', 'रवि') }, n1001: by, w1002: { photo: photo('Cubbon Park.jpg') }, n1008: { photo: photo('Gone.jpg') }, n1007: { 'hours:by': 'SBI', opening_hours: 'Mo-Sa 10:00-16:00', photo: photo('ATM.jpg') } };
    state.morePlaces = (p) => ({ 'index.json': { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover, leaves: { banks: key, all: key } }, [`banks/${key}.json`]: { p: [bank], m: {} }, [`all/${key}.json`]: { p: [bank], m } })[p];
    state.ownPlaces = (p) => (p === 'index.json' ? { v: 1, grid: { base: 2, levels: 6 }, cover, leaves: {} } : null);
    const { page, errors, context } = await fresh(browser, base, { state, ...(hindi ? { locale: 'hi-IN' } : {}) });
    // the small photo has no text on it: who took it is under the photo on the whole screen
    const credit = async () => {
      assert.equal(await page.locator('.hero').first().innerText(), '');
      await page.locator('.hero .p-open').first().click(); await page.locator('.viewer .v-by').waitFor({ timeout: 3000 });
      const said = await page.evaluate(() => { const a = document.querySelector('.v-by'); return [a.textContent, a.href || '', a.target, document.querySelector('.hero img').getAttribute('src')]; });
      await page.locator('.viewer .v-btn[title]').click(); await page.locator('.viewer').waitFor({ state: 'detached', timeout: 3000 });
      return said;
    };
    const go = async (name) => { const x = fx.PLACES.find((q) => q.name.startsWith(name)); await page.evaluate((v) => window.__disha.openPlace(v), { osmType: x.type, osmId: x.id, name: x.name, lat: x.lat, lon: x.lon, key: x.key, value: x.value, ...(x.value === 'atm' ? { kind: 'atm', label: 'ATM' } : {}) }); await page.locator('#panel-scroll', { hasText: x.name }).waitFor({ timeout: 5000 }); };
    await step(`${lang}: a bank shows its hours, whose list they are from, and the closed Saturdays`, async () => {
      await page.evaluate(() => import('/js/kinds.js').then((k) => window.__disha.openCategory(k.categoryById('banks'))));
      await page.locator('#panel .item', { hasText: 'ICICI Bank' }).click();
      await page.locator('.hero img').waitFor({ timeout: 5000 });
      const row = page.locator('button.kv', { has: page.locator('.kv-sub') }).first(); await row.click();
      const said = await row.textContent();
      for (const w of [say('Closed on the 2nd and 4th Saturday of the month'), say('As listed by {name}').replace('{name}', 'ICICI Bank')]) assert.ok(said.includes(w), `${w} is not in ${said}`);
      await shot(page, `hours-card${hindi ? '-hi' : ''}`);
    });
    await step(`${lang}: the photo names who took it and the licence, and leads to the original`, async () => {
      const [words, link, target, src] = await credit();
      assert.equal(words, 'Asha Rao · CC BY-SA 4.0'); assert.equal(target, '_blank');
      assert.equal(link, 'https://commons.wikimedia.org/wiki/File:Bank_%22A%22_%26_B.jpg');
      assert.equal(src, 'https://commons.wikimedia.org/wiki/Special:FilePath/Bank_%22A%22_%26_B.jpg?width=500');
    });
    await step(`${lang}: a place of OpenStreetMap gets a photo too; its own hours stay its own`, async () => {
      await go('Bengaluru City Junction'); await page.locator('.hero img').waitFor({ timeout: 5000 });
      assert.equal((await credit())[0], 'रवि · CC BY-SA 4.0');
      await go('Cubbon Park'); await page.locator('.hero img[src*="Cubbon_Park.jpg"]').waitFor({ timeout: 5000 }); assert.equal((await credit())[0], 'Asha Rao · CC BY-SA 4.0'); // rather than Wikipedia's, whose author we do not know
      await go('Third Wave Coffee'); await settle(page, 700);
      assert.ok(!(await text(page, '#panel-scroll')).includes('ICICI')); assert.equal(await page.locator('.hero').count(), 0);
    });
    await step(`${lang}: Wikipedia's photo leads to its article; a photo that does not load leaves no gap`, async () => {
      await go('Lalbagh'); await page.locator('.hero img').waitFor({ timeout: 5000 });
      assert.match((await credit())[1], /en\.wikipedia\.org\/wiki\//);
      await page.context().route(/Special:FilePath|Special%3AFilePath/, (r) => r.abort());
      const asked = page.waitForRequest(/Gone\.jpg/); await go('Truffles'); await asked; await settle(page, 700);
      assert.equal(await page.locator('.hero').count(), 0);
    });
    await step(`${lang}: they are there even when the server of OpenStreetMap does not answer, and the card says that it did not`, async () => {
      await page.context().unroute(/Special:FilePath|Special%3AFilePath/); state.fail.overpass = 99;
      await go('State Bank ATM'); await page.locator('.hero img[src*="ATM.jpg"]').waitFor({ timeout: 8000 });
      assert.ok((await text(page, '#panel-scroll')).includes(say('As listed by {name}').replace('{name}', 'SBI')));
      assert.ok((await text(page, '#panel-scroll')).includes(say("Couldn't load more details."))); assert.match(await page.locator('#panel .view-sub').first().textContent(), new RegExp(`^${say('ATM')}`));
      await shot(page, `hours-down${hindi ? '-hi' : ''}`);
    });
    assert.deepEqual(errors.filter((e) => !/Failed to load|ERR_FAILED/.test(e)), []);
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · add a missing place');
  for (const hindi of [false, true]) {
    const state = newState(), say = (en) => (hindi ? HI[en] : en), lang = hindi ? 'Hindi' : 'English', c = fx.CENTER;
    const key = '0_128_51', cover = { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') };
    const old = [`o${'7'.repeat(32)}`, c.lat + 0.004, c.lon, { name: 'Sharma Medical Hall', amenity: 'pharmacy', phone: '+919999900000' }, 2, 'o'];
    state.morePlaces = (p) => (p === 'index.json' ? { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover, leaves: { all: key } } : p === `all/${key}.json` ? { p: [old] } : null);
    const { page, errors, context } = await fresh(browser, base, { state, ...(hindi ? { locale: 'hi-IN' } : {}) });
    const press = (lat, lon) => page.evaluate(([a, b]) => { const m = window.__stub.maps[0]; m.fire('contextmenu', { lngLat: { lng: b, lat: a }, point: m.project([b, a]), originalEvent: {} }); }, [lat, lon]);
    const tapMap = (lat, lon) => page.evaluate(([a, b]) => { const m = window.__stub.maps[0]; m.fire('click', { lngLat: { lng: b, lat: a }, point: m.project([b, a]), originalEvent: {} }); }, [lat, lon]);
    const onMap = () => page.evaluate(() => (window.__disha.map.data['d-more']?.features || []).map((f) => [f.properties.name, f.properties.image]));
    await step(`${lang}: from the start screen it asks to zoom in, and a press on the map offers it`, async () => {
      await page.evaluate((p) => window.__stub.maps[0].jumpTo({ center: [p.lon, p.lat], zoom: 12 }), c);
      await page.evaluate(() => window.__disha.panel.setSnap('full'));
      await page.locator('#add-place').click();
      await page.locator('.toast', { hasText: say('Zoom in to the street first. Then press and hold the exact spot.') }).waitFor({ timeout: 2000 });
      await page.evaluate((p) => window.__stub.maps[0].jumpTo({ center: [p.lon, p.lat], zoom: 17 }), c);
      await press(c.lat, c.lon);
      await page.locator('#panel .pill', { hasText: say('Add a place here') }).click();
      await page.locator('#add-name').waitFor({ timeout: 3000 });
      await shot(page, `add-empty${hindi ? '-hi' : ''}`);
    });
    await step(`${lang}: what is missing or not allowed is said, and nothing is sent`, async () => {
      await page.click('#add-go');
      await page.locator('#add-problem', { hasText: say('Write the name as it is on the signboard.') }).waitFor({ timeout: 2000 });
      await page.fill('#add-name', 'Sharma 98765 43210');
      await page.click('#add-go');
      await page.locator('#add-problem', { hasText: say('Please leave out phone numbers.') }).waitFor({ timeout: 2000 });
      await page.fill('#add-name', 'Sharma Medical');
      await page.click('#add-go');
      await page.locator('#add-problem', { hasText: say('Choose what it is.') }).waitFor({ timeout: 2000 });
      assert.equal(state.sent, undefined);
    });
    await step(`${lang}: a tap on the map moves the pin and keeps what was typed`, async () => {
      await tapMap(c.lat + 0.0006, c.lon + 0.0003);
      await settle(page, 300);
      assert.equal(await page.inputValue('#add-name'), 'Sharma Medical');
      assert.ok(Math.abs((await page.evaluate(() => window.__disha.router.cur.st.params.st.lat)) - c.lat - 0.0006) < 1e-6);
    });
    await step(`${lang}: one that is there already, only roughly, is offered, and "this one" puts it at the pin instead`, async () => {
      await page.locator('.addkinds button', { hasText: say('Medical store') }).click();
      await page.click('#add-go');
      await page.locator('.twin', { hasText: 'Sharma Medical Hall' }).waitFor({ timeout: 6000 });
      await shot(page, `add-twins${hindi ? '-hi' : ''}`);
      assert.ok((await page.locator('.twin').textContent()).includes(say('approximate spot')));
      if (!hindi) return; // (the other answer is tried in English)
      await page.locator('.twin button').click();
      await page.locator('.askhere', { hasText: say('You marked the right spot') }).waitFor({ timeout: 4000 });
      assert.equal(state.sent, undefined);
      assert.ok(Math.abs((await page.evaluate(() => window.__disha.state.place.lat)) - c.lat - 0.0006) < 1e-4);
    });
    if (!hindi) {
      await step('a new one is on the map at once, is sent once, and its card says that it waits', async () => {
        await page.click('#add-new');
        await page.locator('#added', { hasText: 'Waiting for a check' }).waitFor({ timeout: 4000 });
        await page.waitForFunction(() => (window.__disha.map.data['d-more']?.features || []).some((f) => f.properties.name === 'Sharma Medical'), null, { timeout: 4000 });
        assert.deepEqual((await onMap()).find(([n]) => n === 'Sharma Medical'), ['Sharma Medical', 'poi-medical-pill']);
        await page.locator('#added', { hasText: 'Only you see it now' }).waitFor({ timeout: 4000 });
        await shot(page, 'add-waiting');
        const add = state.sent.filter(([p]) => p === '/add');
        assert.equal(add.length, 1);
        assert.deepEqual(Object.keys(add[0][1]).sort(), ['id', 'kind', 'lat', 'lon', 'me', 'name', 'v']);
      });
      await step('it can be corrected, and is found in the search', async () => {
        await page.locator('#added button', { hasText: 'Correct it' }).click();
        assert.equal(await page.inputValue('#add-name'), 'Sharma Medical');
        await page.fill('#add-name', 'Zenith Medical');
        await page.click('#add-go');
        await page.locator('.view-title', { hasText: 'Zenith Medical' }).waitFor({ timeout: 6000 });
        await page.evaluate(() => window.__disha.router.home());
        await page.click('#q'); await page.fill('#q', 'zenith');
        await page.locator('#suggest .item', { hasText: 'Zenith Medical' }).click();
        await page.locator('#added').waitFor({ timeout: 4000 });
      });
      await step('once it is let through the card says that everyone sees it, also after a restart; then it can be removed', async () => {
        const id = state.sent.find(([p]) => p === '/add')[1].id;
        state.mine = { [id]: 'live' };
        await page.reload(); await waitBoot(page);
        await page.waitForFunction(() => window.__disha?.openPlace);
        await page.evaluate(() => window.__disha.openPlace(JSON.parse(localStorage.getItem('disha:recents'))[0]));
        await page.locator('#added', { hasText: 'Everyone can see it' }).waitFor({ timeout: 6000 });
        await page.locator('#added button', { hasText: 'Remove it' }).click();
        await page.locator('#modal .btn.danger').click();
        for (let i = 0; i < 30 && !state.sent.some(([, q]) => q.gone); i++) await page.waitForTimeout(100);
        assert.ok(state.sent.some(([, q]) => q.gone && q.id === id));
        assert.ok(!(await onMap()).some(([n]) => n === 'Zenith Medical'));
      });
      await step('one that somebody else added says so, and can be reported', async () => {
        state.added = [[`u${'b'.repeat(24)}`, c.lat, c.lon, { name: 'Shanti Tea Stall', amenity: 'cafe' }]];
        await page.reload(); await waitBoot(page);
        await page.evaluate((p) => window.__stub.maps[0].jumpTo({ center: [p.lon, p.lat], zoom: 17 }), c);
        await page.waitForFunction(() => (window.__disha.map.data['d-more']?.features || []).some((f) => f.properties.name === 'Shanti Tea Stall'), null, { timeout: 6000 });
        await page.evaluate((p) => window.__disha.openPlace({ id: `u${'b'.repeat(24)}`, lat: p.lat, lon: p.lon, name: 'Shanti Tea Stall', kind: 'cafe', src: 'u' }), c);
        await page.locator('#added', { hasText: 'Added by a Disha user' }).waitFor({ timeout: 4000 });
        await shot(page, 'add-others');
        await page.locator('#added button', { hasText: 'Report a problem' }).click();
        await page.locator('#added button', { hasText: 'Closed or not there' }).click();
        for (let i = 0; i < 30 && !state.sent.some(([p]) => p === '/report'); i++) await page.waitForTimeout(100);
        assert.equal(state.sent.find(([p]) => p === '/report')[1].why, 'gone');
        await settle(page, 500);
        assert.ok(!(await onMap()).some(([n]) => n === 'Shanti Tea Stall'));
      });
    }
    await step(`${lang}: a code makes it a trusted phone, and opening hours go along and are on the card`, async () => {
      await page.evaluate(() => window.__disha.router.open('settings'));
      await page.locator('#helper-row').click();
      await page.fill('#modal input', 'abc');
      await page.locator('#modal .btn.primary').click();
      await page.locator('.toast', { hasText: say('This code is wrong, too old or was used already.') }).waitFor({ timeout: 3000 });
      await page.locator('#helper-row').click();
      await page.fill('#modal input', 'abcde-12345');
      await page.locator('#modal .btn.primary').click();
      await page.locator('#helper-row', { hasText: say('On: the places you add need no check') }).waitFor({ timeout: 3000 });
      assert.equal(state.sent.find(([p]) => p === '/helper')[1].code, 'ABCDE12345');
      state.helper = true; state.placesSay = { ok: true, state: 'live' };
      await page.evaluate((p) => window.__disha.router.open('add', { lat: p.lat, lon: p.lon }), c);
      await page.fill('#add-name', 'Quazar Library');
      await page.locator('.addkinds button').first().click();
      await page.locator('.add-hours .segmented button', { hasText: say('Set times') }).click();
      await page.locator('.add-days button').nth(5).click();
      await page.evaluate(() => window.__disha.panel.setSnap('full'));
      await page.locator('.add-hours').scrollIntoViewIfNeeded();
      await shot(page, `add-hours${hindi ? '-hi' : ''}`);
      await page.click('#add-go');
      await page.locator('#added', { hasText: say('Everyone can see it') }).waitFor({ timeout: 8000 });
      assert.equal(state.sent.filter(([p]) => p === '/add').at(-1)[1].hours, 'Mo-Fr 09:00-20:00');
      await page.locator('#panel .hours-table').waitFor({ state: 'attached', timeout: 3000 });
      await page.locator('#added button', { hasText: say('Correct it') }).click();
      assert.equal(await page.locator('.add-days button[aria-pressed="true"]').count(), 5); // as it was
    });
    await step(`${lang}: a place that was there gets opening hours, which show at once and can be removed; those of others say so`, async () => {
      state.helper = false; state.placesSay = null;
      await page.evaluate(() => localStorage.setItem('disha:addhelper', 'false'));
      const card = (place) => page.evaluate((p) => window.__disha.openPlace(p), place), id = `o${'7'.repeat(32)}`;
      const place = { id, lat: old[1], lon: old[2], name: 'Sharma Medical Hall', kind: 'pharmacy', src: 'o', spot: 2 };
      await card(place);
      await page.locator('#panel .kv', { hasText: say('Add opening hours') }).click();
      await page.locator('#modal .add-days button').nth(6).click();
      await shot(page, `hours-form${hindi ? '-hi' : ''}`);
      await page.click('#hours-save');
      await page.locator('#panel .kv', { hasText: say('You added this. Others see it after a check.') }).waitFor({ timeout: 4000 });
      await page.locator('#panel .kv', { hasText: say('Correct the opening hours') }).waitFor({ timeout: 2000 });
      for (let i = 0; i < 5; i++) { try { await page.locator('#panel .kv', { hasText: say('Correct the opening hours') }).scrollIntoViewIfNeeded(); break; } catch (e) { if (i === 4) throw e; } } // (the card is drawn anew when more about the place arrives)
      await shot(page, `hours-card${hindi ? '-hi' : ''}`);
      for (let i = 0; i < 30 && !state.sent.some(([p]) => p === '/hours'); i++) await page.waitForTimeout(100);
      const { me, ...q } = state.sent.find(([p]) => p === '/hours')[1];
      assert.deepEqual([q.place, q.hours, q.name], [id, 'Mo-Su 09:00-20:00', 'Sharma Medical Hall']);
      await page.locator('#panel .kv', { hasText: say('Correct the opening hours') }).click();
      await page.locator('#modal button', { hasText: say('Remove mine') }).click();
      await page.locator('#panel .kv', { hasText: say('Add opening hours') }).waitFor({ timeout: 4000 });
      state.saidHours = { [id]: '24/7' };
      await page.reload(); await waitBoot(page); await page.waitForFunction(() => window.__disha?.openPlace);
      await page.evaluate((p) => window.__stub.maps[0].jumpTo({ center: [p.lon, p.lat], zoom: 17 }), c);
      await card(place);
      await page.locator('#panel .kv', { hasText: say('From a Disha user') }).waitFor({ timeout: 6000 });
    });
    await step(`${lang}: no errors`, async () => { assert.deepEqual(errors, []); });
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · many photos on a card');
  for (const hindi of [false, true]) {
    const state = newState(), say = (en) => (hindi ? HI[en] : en), lang = hindi ? 'Hindi' : 'English', { lat, lon } = fx.CENTER;
    const park = ['Cubbon Park gate.jpg', 'Cubbon Park trees.jpg', 'Cubbon Park bandstand.jpg', 'Lotus pond.jpg'].map((n, i) => fx.wikiFile(n, { index: i }));
    state.wiki = (url) => {
      const q = url.searchParams, at = fx.PLACES.find((p) => p.name === 'Cubbon Park');
      if (/wikidata/.test(url.hostname)) return q.get('titles') === 'Cubbon Park' ? { entities: { Q1: { claims: { P373: [{ mainsnak: { datavalue: { value: 'Cubbon Park' } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: at.lat, longitude: at.lon } } } }] }, sitelinks: { enwiki: { title: 'Cubbon Park' } } } } } : { entities: {} };
      if (q.get('generator') === 'categorymembers') return { query: { pages: [...park, fx.wikiFile('Map of Cubbon Park.jpg'), fx.wikiFile('Park film.webm', { mime: 'video/webm', w: 1280, h: 720 })] } };
      if (q.get('generator') === 'geosearch') return { query: { pages: [fx.wikiFile('MG Road in the evening.jpg', { lat: lat + 0.0005, lon, index: 1, folders: ['Streets in Bengaluru'] }), fx.wikiFile('Portrait of Ravi.jpg', { lat, lon, index: 2, folders: ['Portraits of men'] })] } };
      return { items: [], query: { pages: [] } };
    };
    const { page, errors, context } = await fresh(browser, base, { state, ...(hindi ? { locale: 'hi-IN' } : {}) });
    const go = async (name) => { const x = fx.PLACES.find((q) => q.name.startsWith(name)); await page.evaluate((v) => window.__disha.openPlace(v), { osmType: x.type, osmId: x.id, name: x.name, lat: x.lat, lon: x.lon, key: x.key, value: x.value }); await page.locator('#panel-scroll', { hasText: x.name }).waitFor({ timeout: 5000 }); };
    const row = '.photos:not(.near) .hero:not(.skel)';
    await step(`${lang}: a famous place has a row of its own photos and a video, without the map of it`, async () => {
      await go('Cubbon Park');
      await page.waitForFunction((s) => document.querySelectorAll(s).length === 6, row, { timeout: 6000 }); // Wikipedia's own first, four photos, a video
      const said = await text(page, '.photos:not(.near)');
      assert.ok(!said.includes('Asha Rao'), 'a small photo has a name on it'); assert.ok(said.includes(say('Video')));
      assert.equal(await page.locator('.photos.near').isVisible(), false);
      assert.ok(await page.evaluate(() => { const r = document.querySelector('.photos .p-row'); return r.scrollWidth > r.clientWidth + 400 && document.documentElement.scrollWidth <= innerWidth; }), 'the row does not scroll by itself');
      await shot(page, `photos-row${hindi ? '-hi' : ''}`);
    });
    await step(`${lang}: a tap opens it on the whole screen, a swipe goes on, and Back leads to the card`, async () => {
      await page.locator(`${row} .p-open`).nth(1).click();
      await page.locator('.viewer').waitFor({ timeout: 3000 });
      const count = (n) => say('Photo {n} of {total}').replace('{n}', n).replace('{total}', 6);
      await page.waitForFunction((w) => document.querySelector('.v-top').textContent.includes(w), count(2));
      assert.match(await page.locator('.v-foot').textContent(), /Cubbon Park gate/);
      assert.equal(await page.locator('.v-foot .v-by').textContent(), 'Asha Rao · CC BY-SA 4.0');
      assert.equal(await page.locator('.v-foot a').getAttribute('href'), 'https://commons.wikimedia.org/wiki/File:Cubbon_Park_gate.jpg');
      await page.evaluate(() => { const r = document.querySelector('.v-row'); r.scrollLeft = r.clientWidth * 2; });
      await page.waitForFunction((w) => document.querySelector('.v-top').textContent.includes(w), count(3));
      await shot(page, `photos-viewer${hindi ? '-hi' : ''}`);
      await page.goBack(); await settle(page, 300);
      assert.equal(await page.locator('.viewer').count(), 0); assert.equal(await page.evaluate(() => window.__disha.router.viewName), 'place');
      assert.ok(await page.locator(row).count() === 6, 'the row is gone after Back');
      await page.locator(`${row} .p-open`).first().click(); await page.locator('.viewer .v-btn[title]').click(); await settle(page, 300);
      assert.equal(await page.locator('.viewer').count(), 0); assert.equal(await page.evaluate(() => window.__disha.router.viewName), 'place');
    });
    await step(`${lang}: a small shop shows what is around it, says so, and shows nobody's portrait`, async () => {
      await go('Third Wave Coffee');
      await page.locator('.photos.near .hero').waitFor({ timeout: 6000 });
      const said = await text(page, '.photos.near');
      assert.ok(said.includes(say('Nearby'))); assert.ok(said.includes(say('Taken around here. They may not show this place.')));
      assert.equal(await page.locator('.photos.near .hero').count(), 1); assert.equal(await page.locator(row).count(), 0);
      await page.locator('.photos.near').scrollIntoViewIfNeeded(); await shot(page, `photos-near${hindi ? '-hi' : ''}`);
    });
    await step(`${lang}: a place without any photo shows the street near it, never under its own name`, async () => {
      const before = state.wiki;
      state.wiki = (url) => (/wikidata/.test(url.hostname) ? { entities: {} } : { items: [], query: { pages: [] } });
      state.street = [1, 2].map((n) => ({ id: `90${n}`, image: `https://scontent.fbcdn.net/${n}.jpg`, year: 2019, by: 'ravi', ratio: 1.33, away: 20 * n }));
      const x = fx.PLACES.filter((p) => !/Cubbon|Third Wave|Lalbagh/.test(p.name)).find((p) => p.key === 'amenity');
      await go(x.name);
      await page.locator('.photos.near .hero').nth(1).waitFor({ timeout: 6000 });
      assert.ok((await text(page, '.photos.near')).includes(say('Taken around here. They may not show this place.')));
      await page.locator('.photos.near').scrollIntoViewIfNeeded(); await shot(page, `photos-street${hindi ? '-hi' : ''}`);
      await page.locator('.photos.near .p-open').first().click(); await page.locator('.viewer').waitFor({ timeout: 3000 });
      const foot = await page.locator('.v-foot').textContent();
      assert.ok(foot.includes(say('Street nearby, {year}').replace('{year}', '2019')), foot); assert.ok(!foot.includes(x.name)); assert.ok(foot.includes('ravi · Mapillary · CC BY-SA 4.0'));
      assert.match(await page.locator('.v-foot a').getAttribute('href'), /mapillary\.com\/app\/\?pKey=901/);
      await shot(page, `photos-street-viewer${hindi ? '-hi' : ''}`);
      await page.goBack(); await settle(page, 300); state.wiki = before; state.street = [];
    });
    await step(`${lang}: photos that OpenStreetMap names for a place are in its own row, under its name`, async () => {
      const x = fx.PLACES.find((p) => p.name === 'Truffles'), before = state.wiki, id = '11111111-aaaa-bbbb-cccc-111111111111';
      state.wiki = (url) => (/wikidata/.test(url.hostname) ? { entities: {} } : { items: [], query: { pages: [] } });
      state.ownPhotos = [1, 2].map((n) => ({ id: id.replace(/^1/, n), from: 'panoramax', image: `https://panoramax.test/${n}.jpg`, large: '', year: 2026, by: 'asha', licence: 'CC BY-SA 4.0', ratio: 0.75 })); x.tags.panoramax = id;
      await go(x.name); await page.locator(row).nth(1).waitFor({ timeout: 6000 }); assert.equal(await page.locator('.photos.near').isVisible(), false);
      await page.locator(`${row} .p-open`).first().click(); await page.locator('.viewer').waitFor({ timeout: 3000 });
      const foot = await page.locator('.v-foot').textContent(); assert.ok(foot.includes('Truffles') && foot.includes('asha · Panoramax · CC BY-SA 4.0'), foot);
      await page.goBack(); await settle(page, 300); delete x.tags.panoramax; state.wiki = before; state.ownPhotos = [];
    });
    await step(`${lang}: videos of a place play in YouTube's own player, which stops when it is left`, async () => {
      const x = fx.PLACES.find((p) => p.name === 'Lalbagh Botanical Garden') || fx.PLACES.find((p) => /park|garden/i.test(p.value)), before = state.wiki;
      state.wiki = (url) => (/wikidata/.test(url.hostname) ? { entities: {} } : { items: [], query: { pages: [] } });
      state.videos = { at: new Date().toISOString(), by: { UCx: 'Bihar Tourism' }, places: [{ la: x.lat, lo: x.lon, r: 1500, n: [x.name], v: [['aaaaaaaaaa1', 'A walk in the garden', 65, 2026, 'UCx'], ['aaaaaaaaaa2', 'The garden in the evening', 31, 2026, 'UCx']] }] };
      await page.evaluate(async () => { const { CONFIG } = await import('./js/config.js'); window.__states = CONFIG.videos.states; CONFIG.videos.states = { test: [77, 12, 78, 14] }; });
      await go(x.name); await page.locator(`${row} .p-tag`).nth(1).waitFor({ timeout: 6000 });
      assert.deepEqual(await page.locator(`${row} .p-tag`).allTextContents(), [`${say('Video')} · 1:05`, `${say('Video')} · 0:31`]);
      await page.locator(row).first().scrollIntoViewIfNeeded(); await shot(page, `videos${hindi ? '-hi' : ''}`);
      await page.locator(`${row} .p-play`).first().locator('xpath=..').locator('.p-open').click(); await page.locator('.viewer iframe').waitFor({ timeout: 3000 });
      assert.match(await page.locator('.viewer iframe').getAttribute('src'), /^https:\/\/www\.youtube-nocookie\.com\/embed\/aaaaaaaaaa1\?/);
      const foot = await page.locator('.v-foot').textContent(); assert.ok(foot.includes('A walk in the garden') && foot.includes('Bihar Tourism · YouTube'), foot);
      const over = await page.evaluate(() => { const f = document.querySelector('.viewer iframe').getBoundingClientRect(); return [...document.querySelectorAll('.viewer .v-btn, .viewer .v-foot, .viewer .v-top')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.bottom > f.top + 1 && r.top < f.bottom - 1 && r.right > f.left && r.left < f.right; }).map((b) => b.className); });
      assert.deepEqual(over, [], 'nothing lies over the player'); await shot(page, `videos-player${hindi ? '-hi' : ''}`);
      await page.locator('.v-side.next').click(); await page.locator('.viewer iframe[src*="aaaaaaaaaa2"]').waitFor({ timeout: 4000 });
      assert.equal(await page.locator('.viewer iframe').count(), 1, 'the first one is gone');
      await page.goBack(); await settle(page, 300); assert.equal(await page.locator('iframe').count(), 0); state.wiki = before; state.videos = null;
      await page.evaluate(async () => { const { CONFIG } = await import('./js/config.js'); CONFIG.videos.states = window.__states; });
    });
    await step(`${lang}: without an answer the card is as it was`, async () => {
      state.wiki = () => ({ error: { code: 'broken' } });
      await go('Lalbagh'); await page.locator('.photos .hero img').waitFor({ timeout: 5000 }); await settle(page, 900);
      assert.equal(await page.locator('.photos .hero').count(), 1); assert.ok((await text(page, '#panel-scroll')).includes('well-known green space'));
    });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ============================================================================================
  console.log('\nPhone · what people say about places');
  {
    const state = newState();
    const id = (n) => `o${String(n).padStart(32, '0')}`, key = '0_128_51', c = fx.CENTER;
    const cover = { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') };
    const row = (n, name, dlat) => [id(n), c.lat + dlat, c.lon + 0.0005, { name, amenity: 'school' }, 2, 'o'];
    const rows = [row(1, 'Asked School', 0.0003), row(2, 'Sure School', 0.0006), row(3, 'Gone School', 0.0009), row(4, 'Doubtful School', 0.0012), row(5, 'Moved School', 0.0015)];
    state.morePlaces = (p) => (p === 'index.json' ? { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover, leaves: { schools: key, all: key } } : /^(schools|all)\//.test(p) ? { p: rows } : null);
    state.ownPlaces = (p) => (p === 'index.json' ? { v: 1, grid: { base: 2, levels: 6 }, cover, leaves: {} } : null);
    state.others = { here: [id(2)], gone: [id(3)], doubt: [id(4)], moved: { [id(5)]: [c.lat - 0.0008, c.lon - 0.0008, c.lat + 0.0015, c.lon + 0.0005] } };
    const { page, errors, context } = await fresh(browser, base, { state });
    const onMap = () => page.evaluate(() => Object.fromEntries((window.__disha.map.data['d-more']?.features || []).map((f) => [f.properties.name, [f.properties.image.split('-')[0], ...f.geometry.coordinates]])));
    const openIt = async (n) => { await page.waitForFunction(() => window.__disha?.openPlace); await page.evaluate(([i, at]) => window.__disha.openPlace({ id: i, lat: at.lat, lon: at.lon, name: 'x', kind: 'school' }), [id(n), { lat: rows[n - 1][1], lon: rows[n - 1][2] }]); await page.locator('.askhere').waitFor({ timeout: 5000 }); };
    await step('on the map: one that people are sure of is no longer approximate, one is at its right spot, one is gone', async () => {
      await page.evaluate((x) => window.__stub.maps[0].jumpTo({ center: [x.lon, x.lat], zoom: 16.5 }), c);
      await page.waitForFunction(() => window.__disha.map.data['d-more']?.features.length === 4, null, { timeout: 6000 });
      const m = await onMap();
      assert.deepEqual(Object.keys(m).sort(), ['Asked School', 'Doubtful School', 'Moved School', 'Sure School']);
      assert.deepEqual([m['Asked School'][0], m['Doubtful School'][0], m['Moved School'][0], m['Sure School'][0]], ['about', 'about', 'poi', 'poi']);
      assert.ok(Math.abs(m['Moved School'][2] - (c.lat - 0.0008)) < 1e-6);
    });
    await step('their cards say so', async () => {
      for (const [n, words] of [[2, 'Confirmed by people'], [4, 'It may be closed'], [5, 'Spot corrected by people']]) {
        await openIt(n);
        assert.ok((await text(page, '#sure')).includes(words), `${n}: ${await text(page, '#sure')}`);
        await page.evaluate(() => window.__disha.router.home());
      }
    });
    await step('"It is in another spot": tapping the map moves it there on this phone, and the server is told once, without a name', async () => {
      await openIt(1);
      await page.locator('.askhere button', { hasText: 'No' }).click();
      await page.locator('.askhere button', { hasText: 'It is in another spot' }).click();
      await page.locator('.map-banner', { hasText: 'Tap the right spot' }).waitFor({ timeout: 3000 });
      const to = { lat: c.lat + 0.002, lon: c.lon + 0.001 };
      await page.evaluate((p) => { const m = window.__stub.maps[0], at = [p.lon, p.lat]; m.fire('click', { lngLat: { lng: p.lon, lat: p.lat }, point: m.project(at), originalEvent: {} }); }, to);
      await page.locator('.askhere', { hasText: 'You marked the right spot' }).waitFor({ timeout: 4000 });
      await page.waitForFunction((lat) => window.__disha.map.data['d-more']?.features.some((f) => f.properties.name === 'Asked School' && Math.abs(f.geometry.coordinates[1] - lat) < 2e-5), to.lat, { timeout: 5000 });
      await shot(page, 'answers-moved');
      assert.equal(state.told, undefined);
      for (let i = 0; i < 60 && state.told?.length !== 1; i++) await page.waitForTimeout(200);
      const [{ me, ...a }] = state.told;
      assert.match(me, /^[0-9a-f]{32}$/);
      assert.deepEqual(Object.keys(a).sort(), ['at', 'from', 'place', 'say', 'v']);
      assert.ok(a.say === 'moved' && a.place === id(1) && Math.abs(a.at[0] - to.lat) < 2e-5 && Math.abs(a.from[0] - rows[0][1]) < 2e-5);
    });
    await step('without the server an answer waits, and goes when the app is opened again', async () => {
      state.fail.answers = 99;
      await openIt(2);
      await page.locator('.askhere button', { hasText: 'Yes' }).click();
      await page.waitForTimeout(8600);
      state.fail.answers = 0;
      await page.reload(); await waitBoot(page);
      for (let i = 0; i < 60 && state.told?.length !== 2; i++) await page.waitForTimeout(200);
      assert.deepEqual([state.told[1].place, state.told[1].say, state.told[1].me === state.told[0].me], [id(2), 'yes', true]);
    });
    await step('with sharing off in Settings the answer stays on the phone', async () => {
      await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('disha:settings') || '{}'); localStorage.setItem('disha:settings', JSON.stringify({ ...s, shareAnswers: false })); });
      await page.reload(); await waitBoot(page);
      await openIt(4);
      assert.ok((await text(page, '.askhere')).includes('Your answer stays on this phone.'));
      await page.locator('.askhere button', { hasText: 'Yes' }).click();
      await page.waitForTimeout(8600);
      assert.equal(state.told.length, 2);
    });
    await step('no errors', async () => { assert.deepEqual(errors, []); });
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
      await page.locator('#suggest .suggest-hint', { hasText: /reach the search service|No matches/ }).waitFor({ timeout: 5000 });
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
    await step('in India our own files answer first, and no search service is asked', async () => {
      await page.goBack(); await settle(page, 300); await page.goBack(); await settle(page, 300);
      const bits = Buffer.alloc(17500, 255).toString('base64');
      state.ownPlaces = (p) => (p === 'index.json'
        ? { v: 1, grid: { base: 2, levels: 6 }, cover: { west: 60, south: 5, east: 100, north: 40, step: 0.1, cols: 400, rows: 350, bits }, leaves: { cafes: '0_128_51' } }
        : p === 'cafes/0_128_51.json' ? { p: [['n77', 12.9720, 77.5950, { amenity: 'cafe', name: 'Our Own Cafe' }]] } : null);
      const before = state.requests.length;
      await page.locator('#chips .chip', { hasText: 'Coffee' }).click();
      await page.locator('#panel .item', { hasText: 'Our Own Cafe' }).waitFor({ timeout: 6000 });
      assert.deepEqual(state.requests.slice(before).filter((r) => /overpass|photon/.test(r)), []);
      // nothing within 10 km: the nearest one further away is shown, with the place it was looked for from
      state.ownPlaces = (p) => (p === 'index.json'
        ? { v: 1, grid: { base: 2, levels: 6 }, cover: { west: 60, south: 5, east: 100, north: 40, step: 0.1, cols: 400, rows: 350, bits }, leaves: { cafes: '0_128_51', fuel: '0_128_51' } }
        : p === 'fuel/0_128_51.json' ? { p: [['n78', 12.75, 77.5950, { amenity: 'fuel', name: 'Far Fuel' }]] }
          : p === 'cafes/0_128_51.json' ? { p: [['n79', 12.9721, 77.5951, { amenity: 'cafe', name: 'Near Cafe' }]] } : null);
      await page.evaluate(async () => { (await import('/js/ownplaces.js')).forgetOwnPlaces(); });
      await page.locator('#chips .chip', { hasText: 'Fuel' }).click();
      await page.locator('#panel .item', { hasText: 'Far Fuel' }).waitFor({ timeout: 6000 });
      // the map is zoomed far out now, and the next category still looks around the same spot
      const spot = await page.evaluate(() => window.__disha.searchedFrom.join());
      await page.evaluate(() => { window.__stub.maps[0]._zoom = 9; });
      await page.locator('#chips .chip', { hasText: 'Coffee' }).click();
      await page.locator('#panel .item', { hasText: 'Near Cafe' }).waitFor({ timeout: 6000 });
      assert.equal(await page.evaluate(() => window.__disha.searchedFrom?.join()), spot);
      state.ownPlaces = null;
      await page.evaluate(async () => { (await import('/js/ownplaces.js')).forgetOwnPlaces(); });
    });
    await step('Overpass down: Photon finds the places', async () => {
      await page.goBack(); await settle(page, 300);
      state.fail.overpass = 3;
      await page.locator('#chips .chip', { hasText: 'Coffee' }).click();
      await page.locator('#panel .item', { hasText: 'Third Wave Coffee' }).waitFor({ timeout: 15000 });
    });
    await step('Overpass and Photon down: an error with Try again, not "No matches"; Try again works', async () => {
      state.fail.overpass = 10; state.fail.photon = 10;
      await page.locator('#chips .chip', { hasText: 'Fuel' }).click();
      await page.waitForFunction(() => !document.querySelector('#panel .skel') && /Couldn't load places/.test(document.querySelector('#panel-scroll')?.innerText), null, { timeout: 15000 });
      await shot(page, '15-results-error');
      assert.match(await text(page, '#panel-scroll'), /Your internet works, but the places service is not answering/);
      state.fail.overpass = 0; state.fail.photon = 0;
      await page.locator('#panel button', { hasText: 'Try again' }).click();
      await page.locator('#panel .item', { hasText: 'Indian Oil' }).waitFor({ timeout: 9000 });
    });
    await step('map tiles failing: one message, and one tile failing over and over is not a new problem', async () => {
      const fail = (key) => page.evaluate((k) => window.__stub.maps[0].fire('error', { sourceId: 'openmaptiles', tile: { tileID: { key: k } }, error: new Error('Failed to fetch') }), key);
      const messages = () => page.locator('#toasts .toast', { hasText: 'trouble loading the map' }).count();
      for (let i = 0; i < 12; i++) await fail('a');
      assert.equal(await messages(), 0);
      for (const key of ['b', 'c', 'd']) await fail(key);
      await page.locator('#toasts .toast', { hasText: 'trouble loading the map' }).waitFor({ timeout: 3000 }); // (it first looks whether there is internet at all)
      assert.equal(await messages(), 1);
    });
    await step('no uncaught errors while services were failing', async () => {
      const bad = errors.filter((e) => /^pageerror/.test(e));
      assert.deepEqual(bad, []);
    });
    await context.close();

    const s2 = newState(); s2.fail.style = 3; // the early download in index.html counts as one try
    const o = await open(browser, base, { state: s2 });
    await waitBoot(o.page); await settle(o.page, 500);
    await step('map style unavailable: falls back to a simple map and tells the person', async () => {
      assert.ok(/simpler map/i.test(await text(o.page, '#toasts')), await text(o.page, '#toasts'));
      assert.equal(await o.page.evaluate(() => window.__disha.map.degraded), true);
      assert.deepEqual(o.errors.filter((e) => /^pageerror/.test(e)), []);
    });
    await o.context.close();

    // The map library comes from a CDN (two addresses are tried). If neither answers, the start-up
    // screen says so, in the person's language, with a button that reloads.
    for (const [label, opts, wanted, button] of [
      ['English', {}, /map couldn.t be loaded/i, /Try again/],
      ['Hindi', { locale: 'hi-IN' }, new RegExp(HI["The map couldn't be loaded. Check your internet connection and try again."]), new RegExp(HI['Try again'])],
    ]) {
      await step(`map library unreachable (${label}): start-up error with a retry button, nothing thrown`, async () => {
        const st = newState(); st.fail.maplib = 99;
        const m = await open(browser, base, { state: st, ...opts });
        await m.page.locator('#boot-error:not([hidden])').waitFor({ timeout: 8000 });
        const msg = await text(m.page, '#boot-error');
        assert.ok(wanted.test(msg), msg);
        assert.ok(button.test(await text(m.page, '#boot-error button')), msg);
        assert.equal(await m.page.locator('#boot-spin').isHidden(), true);
        assert.deepEqual(m.errors.filter((e) => /^pageerror/.test(e)), []);
        st.fail.maplib = 0;
        await m.page.click('#boot-error button');            // "Try again" reloads, and this time it loads
        await waitBoot(m.page);
        await m.context.close();
      });
    }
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
  console.log('\nShared roads, private starts and honest fallbacks');
  {
    const BRIDGE = `window.__shared = []; window.DishaAndroid = { keepAwake() {}, setBars() {}, navActive() {}, share(title, text) { window.__shared.push([title, text]); } };`;
    const refData = (page) => page.evaluate(() => window.__stub.maps[0].getSource('d-route-ref')?._s.data);
    const sharedUrl = async (page, n) => { await page.waitForFunction((k) => window.__shared.length === k, n, { timeout: 4000 }); return (await page.evaluate((k) => window.__shared[k - 1][1], n)).split('\n').pop(); };
    let roadUrl = '';
    {
      const o = await fresh(browser, base, { init: BRIDGE });
      const page = o.page;
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').nth(1).waitFor({ timeout: 8000 });
      await step('sharing a route from my location keeps my position out of the link unless I choose', async () => {
        await page.locator('#panel .route', { hasText: 'Richmond Road' }).click();
        await page.locator('#panel .btn[aria-label="Share route"]').click();
        await page.locator('#modal .choice').first().waitFor({ timeout: 3000 });
        assert.equal(await page.locator('#modal .choice').count(), 2);
        assert.equal(await page.locator('#modal .choice').first().getAttribute('aria-checked'), 'true', 'the private choice is not the default');
        await page.locator('#modal .share-status', { hasText: 'from where they are' }).waitFor({ timeout: 3000 });
        await shot(page, '60-share-private');
        await page.locator('#modal .btn.primary', { hasText: 'Share' }).click();
        const url = await sharedUrl(page, 1);
        const q = new URL(url).searchParams;
        assert.ok(q.get('route').startsWith('me;'), url);
        assert.equal(q.get('rr'), null);
        const me = `${fx.CENTER.lat.toFixed(4)}`;
        assert.ok(!q.get('route').includes(me), `my position is in the link: ${url}`);
      });
      await step('including my start checks the chosen road, and the link carries it', async () => {
        await page.locator('#panel .btn[aria-label="Share route"]').click();
        await page.locator('#modal .choice').nth(1).click();
        await page.locator('#modal .share-status.ok', { hasText: 'same road' }).waitFor({ timeout: 8000 });
        await shot(page, '61-share-road-locked');
        await page.locator('#modal .btn.primary', { hasText: 'Share' }).click();
        roadUrl = await sharedUrl(page, 2);
        const q = new URL(roadUrl).searchParams;
        assert.ok(/^1\.\d+\.\d+\.[0-9a-z]+\.[\d-]*\.[A-Za-z0-9_-]+$/.test(q.get('rr') || ''), roadUrl);
        assert.ok(roadUrl.length < 2000, `link is ${roadUrl.length} characters`);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    {
      const u = new URL(roadUrl);
      const o = await open(browser, base, { path: `/${u.search}` });
      await waitBoot(o.page); await settle(o.page, 500);
      const page = o.page;
      await step('opening the link shows the chosen road, confirmed, not the router’s first pick', async () => {
        await page.locator('#panel .route .tag', { hasText: 'Shared road' }).waitFor({ timeout: 8000 });
        const first = page.locator('#panel .route').first();
        assert.equal(await first.getAttribute('aria-pressed'), 'true');
        assert.ok((await first.innerText()).includes('Richmond Road'), await first.innerText());
        assert.ok((await text(page, '#panel-scroll')).includes('This is the road that was shared with you.'));
        // the ordinary route is still offered, separately
        assert.ok((await page.locator('#panel .route').count()) >= 2);
        const ref = await refData(page);
        assert.ok(!ref || !ref.geometry, 'the dotted line is drawn over a confirmed road');
        await shot(page, '62-shared-road-opened');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    {
      // The same link with no pins, opened for walking: the router then answers its own first pick,
      // and no route it has is the shared road.
      const u = new URL(roadUrl);
      const parts = u.searchParams.get('rr').split('.');
      parts[4] = '';
      u.searchParams.set('rr', parts.join('.'));
      u.searchParams.set('mode', 'walk');
      const o = await open(browser, base, { path: `/${u.search}` });
      await waitBoot(o.page); await settle(o.page, 500);
      const page = o.page;
      await step('a road the router will not keep is reported as different, drawn dotted, never passed off', async () => {
        await page.locator('#panel .notice', { hasText: 'couldn’t find the shared road' }).waitFor({ timeout: 8000 });
        assert.equal(await page.locator('#panel .route .tag', { hasText: 'Shared road' }).count(), 0);
        const ref = await refData(page);
        assert.equal(ref?.geometry?.type, 'LineString', 'the shared road is not drawn');
        await shot(page, '63-shared-road-different');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    {
      // The router fails once, and walking has no alternative that could stand in for the road.
      const state = newState();
      state.fail.valhalla = 1;
      const u = new URL(roadUrl);
      u.searchParams.set('mode', 'walk');
      const o = await open(browser, base, { path: `/${u.search}`, state });
      await waitBoot(o.page); await settle(o.page, 500);
      const page = o.page;
      await step('when the road cannot be checked it says so, offers the ordinary route, and can try again', async () => {
        await page.locator('#panel .notice', { hasText: 'couldn’t check the shared road' }).waitFor({ timeout: 8000 });
        assert.ok((await page.locator('#panel .route').count()) >= 1);
        await page.locator('#panel .notice button', { hasText: 'Try again' }).click();
        await page.locator('#panel .route .tag', { hasText: 'Shared road' }).waitFor({ timeout: 8000 });
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    {
      const o = await fresh(browser, base);
      const page = o.page;
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      await step('with the two-wheeler router down there is no car route in disguise, only a choice', async () => {
        o.state.fail.valhalla = 1;
        await page.locator('#panel .mode[title="Two-wheeler"]').click();
        await page.locator('#panel .notice.err', { hasText: 'Two-wheeler routing' }).waitFor({ timeout: 8000 });
        assert.equal(await page.locator('#panel .route').count(), 0, 'a route is shown for a two-wheeler');
        assert.ok(!o.state.requests.some((r) => /routing\.openstreetmap\.de|project-osrm/.test(r)), 'asked the car backup');
        await shot(page, '64-moto-unavailable');
        await page.locator('#panel .notice button', { hasText: 'Plan by car instead' }).click();
        await page.waitForFunction(() => document.querySelector('#panel .mode.on')?.getAttribute('title') === 'Drive', null, { timeout: 4000 });
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
  }

  // ============================================================================================
  console.log('\nRoad choices: compare routes, use or avoid a road, remember it');
  {
    const refData = (page) => page.evaluate(() => window.__stub.maps[0].getSource('d-route-ref')?._s.data);
    const firstCard = (page) => page.locator('#panel .route').first().innerText();
    const savedChoices = (page) => page.evaluate(async () => (await import('/js/storage.js')).getRoadChoices());
    {
      const o = await fresh(browser, base);
      const page = o.page;
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').nth(1).waitFor({ timeout: 8000 });
      await step('another route says where it differs: its length, its turns, and the time as an estimate', async () => {
        const line = await page.locator('#panel .route').nth(1).locator('.cmp').innerText();
        assert.match(line, /^Differs for .+: (no turns|\d+ turns?), about .+\(estimate\)$/, line);
        assert.ok(await page.locator('.mk-split').count() >= 2, 'the split and rejoin points are not marked');
      });
      await step('picking it explains the difference and offers to remember it on this phone', async () => {
        await page.locator('#panel .route', { hasText: 'Richmond Road' }).click();
        await page.locator('#panel .notice', { hasText: 'Where they differ' }).waitFor({ timeout: 4000 });
        await shot(page, '65-alternative-compared');
        await page.locator('#panel .notice button', { hasText: 'Remember on this phone' }).click();
        await page.locator('#panel .notice', { hasText: 'Using your saved road choice' }).waitFor({ timeout: 8000 });
        const card = await firstCard(page);
        assert.ok(card.includes('Your road choice') && card.includes('Richmond Road'), card);
        assert.equal(await page.locator('#panel .route').first().getAttribute('aria-pressed'), 'true');
        const saved = await savedChoices(page);
        assert.equal(saved.length, 1);
        assert.deepEqual([saved[0].kind, saved[0].mode, saved[0].active], ['keep', 'drive', true]);
        await shot(page, '66-saved-choice-used');
      });
      await step('a remembered choice can be left out for one trip, and put back', async () => {
        await page.locator('#panel .notice button', { hasText: 'Not this time' }).click();
        await page.locator('#panel .notice', { hasText: 'off for this trip' }).waitFor({ timeout: 8000 });
        assert.ok(!(await firstCard(page)).includes('Your road choice'));
        await page.locator('#panel .notice button', { hasText: 'Use them' }).click();
        await page.locator('#panel .notice', { hasText: 'Using your saved road choice' }).waitFor({ timeout: 8000 });
      });
      await step('a choice saved for driving does not change a walk', async () => {
        await page.locator('#panel .mode[title="Walk"]').click();
        await page.waitForFunction(() => document.querySelector('#panel .mode.on')?.getAttribute('title') === 'Walk', null, { timeout: 4000 });
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        await settle(page, 400);
        assert.equal(await page.locator('#panel .notice', { hasText: 'saved road choice' }).count(), 0);
        await page.locator('#panel .mode[title="Drive"]').click();
        await page.locator('#panel .notice', { hasText: 'Using your saved road choice' }).waitFor({ timeout: 8000 });
        assert.deepEqual(o.errors, []);
      });
      await step('Settings lists it: show it on the map, switch it off, delete it', async () => {
        await page.evaluate(() => window.__disha.router.open('settings'));
        await page.locator('#panel .setting', { hasText: 'Your road choices' }).waitFor({ timeout: 4000 });
        assert.ok((await text(page, '#panel-scroll')).includes('1 road choice saved on this phone'));
        await page.locator('#panel .setting', { hasText: 'Your road choices' }).click();
        await page.locator('#modal .rc-item').first().waitFor({ timeout: 3000 });
        assert.equal(await page.locator('#modal .rc-item').count(), 1);
        assert.match(await page.locator('#modal .rc-title').innerText(), /^Use /);
        await shot(page, '67-road-choices');
        await page.locator('#modal .rc-item button', { hasText: 'Turn off' }).click();
        assert.equal(await page.locator('#modal .rc-item.off').count(), 1);
        assert.equal((await savedChoices(page))[0].active, false);
        await page.locator('#modal .rc-item button', { hasText: 'Show' }).click();
        await page.locator('.map-banner', { hasText: 'Use ' }).waitFor({ timeout: 3000 });
        assert.equal((await refData(page))?.geometry?.type, 'LineString', 'the road is not drawn');
        await page.locator('.map-banner button', { hasText: 'Done' }).click();
        assert.ok(!(await refData(page))?.geometry, 'the road stays drawn after Done');
        await page.locator('#panel .setting', { hasText: 'Your road choices' }).click();
        await page.locator('#modal .rc-item button', { hasText: 'Delete' }).click();
        await page.locator('#modal', { hasText: 'None yet' }).waitFor({ timeout: 2000 });
        assert.deepEqual(await savedChoices(page), []);
        await page.locator('#modal .btn.primary', { hasText: 'Done' }).click();
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    {
      const o = await fresh(browser, base);
      const page = o.page;
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').nth(1).waitFor({ timeout: 8000 });
      // A spot a quarter of the way along the first leg of route `i` (0: the usual one).
      const spot = (i) => page.evaluate((k) => { const c = window.__disha.dir.routes[k].coords; return c[3]; }, i);
      const ready = () => page.waitForFunction(() => window.__disha.dir.status === 'ready', null, { timeout: 8000 });
      const tapRoad = async (i, choice) => {
        await ready();
        const [lon, lat] = await spot(i);
        await page.locator('#panel .choose-row button', { hasText: 'Choose a road' }).click();
        await page.locator('.map-banner', { hasText: 'Tap the road' }).waitFor({ timeout: 3000 });
        const pt = await mapPoint(page, lon, lat);
        await page.mouse.click(pt.x, pt.y);
        await page.locator('#modal .choice', { hasText: choice }).click();
      };
      await step('tapping a road to go that way plans along it, then it can be used once or remembered', async () => {
        await tapRoad(1, 'Go this way');
        await page.locator('#panel .notice', { hasText: 'This route uses the road you tapped' }).waitFor({ timeout: 8000 });
        assert.ok((await firstCard(page)).includes('Your road choice'));
        assert.ok((await firstCard(page)).includes('Richmond Road'));
        await shot(page, '68-road-tapped');
        await page.locator('#panel .notice button', { hasText: 'Use once' }).click();
        await page.locator('#panel .notice', { hasText: 'for this trip only' }).waitFor({ timeout: 3000 });
        assert.deepEqual(await savedChoices(page), [], 'Use once saved it');
        await page.locator('#panel .notice button', { hasText: 'Undo' }).click();
        await page.waitForFunction(() => { const d = window.__disha.dir; return d.status === 'ready' && !(d.picks || []).length && d.routes.length && !d.routes[0].byChoice; }, null, { timeout: 8000 });
        assert.ok(!(await firstCard(page)).includes('Your road choice'));
      });
      await step('tapping a road to avoid it plans around it, and it can be remembered', async () => {
        await tapRoad(0, 'Avoid this road');
        await page.locator('#panel .notice', { hasText: 'stays off the road you tapped' }).waitFor({ timeout: 8000 });
        assert.ok((await firstCard(page)).includes('Richmond Road'), 'the route still uses the avoided road');
        await page.locator('#panel .notice button', { hasText: 'Remember on this phone' }).click();
        await page.locator('#panel .notice', { hasText: 'Staying off a road you saved' }).waitFor({ timeout: 8000 });
        const saved = await savedChoices(page);
        assert.deepEqual(saved.map((c) => c.kind), ['avoid']);
      });
      await step('tapping a road the route does not use just says so', async () => {
        // the usual route now goes round the avoided road; tap the road it no longer uses
        await tapRoad(1, 'Avoid this road');
        await page.locator('#panel .notice', { hasText: 'doesn’t use that road' }).waitFor({ timeout: 8000 });
        await page.locator('#panel .notice button', { hasText: 'OK' }).click();
        assert.deepEqual(o.errors, []);
      });
      await step('when no road is left, the tap is reported and the usual route stays', async () => {
        await tapRoad(0, 'Avoid this road');
        await page.locator('#panel .notice', { hasText: 'no way around that road' }).waitFor({ timeout: 8000 });
        assert.ok((await page.locator('#panel .route').count()) >= 1);
        await shot(page, '69-no-way-around');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    // Which version of the map library a phone gets. `asks`: what must (not) have been downloaded.
    const NO_WEBGL2 = `(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...a) { return type === 'webgl2' ? null : /webgl/.test(String(type)) ? {} : g.call(this, type, ...a); }; })();`;
    const OLD_BROWSER = `(() => { const F = window.Function; window.Function = new Proxy(F, { construct(t, a) { if (/static \\{/.test(a.at(-1))) throw new SyntaxError('Unexpected token {'); return new F(...a); } }); })();`;
    const WEBGL2 = `(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(String(type)) ? {} : g.call(this, type, ...a); }; })();`;
    for (const [name, { init = WEBGL2, fail = {}, engine, asks = [], never = [] }] of Object.entries({
      'a phone of today gets the current map library, with its worker handed over': { engine: 'new', asks: [/jsdelivr.*maplibre-gl\.mjs/, /jsdelivr.*-worker\.mjs/], never: [/unpkg/, /maplibre-gl\.js/] },
      'the first address does not answer: the second one does': { fail: { 'cdn.jsdelivr.net': 99 }, engine: 'new', asks: [/unpkg.*maplibre-gl\.mjs/, /unpkg.*-worker\.mjs/], never: [/maplibre-gl\.js/] },
      'the current version cannot be had anywhere: the old one runs': { fail: { maplibNew: 99 }, engine: 'old', asks: [/jsdelivr.*maplibre-gl\.js/] },
      'a phone with only the old WebGL gets the old version, not the simple map': { init: NO_WEBGL2, engine: 'old', asks: [/jsdelivr.*maplibre-gl\.js/] },
      'a browser from before 2022 gets the old version, and does not download the current one': { init: WEBGL2 + OLD_BROWSER, engine: 'old', asks: [/jsdelivr.*maplibre-gl\.js/], never: [/\.mjs/] },
    })) {
      await step(name, async () => {
        const state = newState(); Object.assign(state.fail, fail);
        const o = await open(browser, base, { init, state });
        await waitBoot(o.page); await settle(o.page, 300);
        const got = await o.page.evaluate(() => ({ engine: window.__stub.engine, version: window.__disha.map.version, worker: String(window.__stub.workerUrl || ''), simple: document.getElementById('map').classList.contains('plain-map'), asked: !!window.__stub.maps[0]._missingImage, listens: !!window.__stub.maps[0]._l.styleimagemissing }));
        assert.deepEqual([got.engine, got.simple, got.version], [engine, false, `stub ${engine}`]);
        if (engine === 'new') { assert.match(got.worker, /^blob:/); assert.equal(got.asked, true, 'the badges are supplied'); } else assert.equal(got.listens, true, 'the badges are supplied');
        const lib = state.requests.filter((r) => /jsdelivr|unpkg/.test(r) && /\.m?js$/.test(r));
        for (const re of asks) assert.ok(lib.some((r) => re.test(r)), `${re} in ${lib}`);
        for (const re of never) assert.ok(!lib.some((r) => re.test(r)), `${re} in ${lib}`);
        assert.deepEqual(o.errors.filter((e) => /^pageerror/.test(e)), []);
        await o.context.close();
      });
    }
    {
      // A phone without WebGL: the simple map.
      const init = `(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/i.test(String(type)) ? null : g.call(this, type, ...a); }; })();`;
      const o = await open(browser, base, { init });
      const page = o.page;
      currentErrors = o.errors;
      await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('done') || !document.getElementById('boot'), null, { timeout: 10000 });
      await settle(page, 500);
      await step('without WebGL Disha starts with the simple map, and directions still list every step', async () => {
        assert.equal(await page.evaluate(() => document.getElementById('map').classList.contains('plain-map')), true);
        assert.equal(await page.evaluate(() => window.__stub.maps.length), 0, 'the full map was used');
        assert.ok((await text(page, '#toasts')).includes('simple one'), await text(page, '#toasts'));
        await searchAndOpen(page, 'cubbon', 'Cubbon Park');
        await pill(page, 'Directions').click();
        await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
        await page.locator('#panel .setting', { hasText: 'Steps' }).click();
        await page.locator('#panel .steps').waitFor({ timeout: 3000 });
        assert.match(await text(page, '#panel .steps'), /Turn (left|right) onto/);
        await shot(page, '70-simple-map');
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
  }

  // ============================================================================================
  console.log('\nRoad tips: ask someone who knows, mark a road, send it, use it');
  {
    const BRIDGE = `window.__shared = []; window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; window.DishaAndroid = { keepAwake() {}, setBars() {}, navActive() {}, share(title, text) { window.__shared.push([title, text]); } };`;
    const lastShared = async (page, n) => { await page.waitForFunction((k) => window.__shared.length === k, n, { timeout: 5000 }); return page.evaluate((k) => window.__shared[k - 1], n); };
    const urlIn = (text) => text.split('\n').pop();
    let askUrl = '', tipUrl = '';
    {
      const o = await fresh(browser, base, { init: BRIDGE });
      const page = o.page;
      await searchAndOpen(page, 'cubbon', 'Cubbon Park');
      await pill(page, 'Directions').click();
      await page.locator('#panel .route').first().waitFor({ timeout: 8000 });
      await step('asking someone who knows sends the place and the question, never where you start', async () => {
        await page.locator('#panel .choose-row button', { hasText: 'Ask someone who knows' }).click();
        await page.locator('#modal textarea').waitFor({ timeout: 3000 });
        assert.match(await page.locator('#modal textarea').inputValue(), /^How should I get to Cubbon Park\?/);
        await page.locator('#modal .btn.primary', { hasText: 'Send question' }).click();
        const [, text] = await lastShared(page, 1);
        askUrl = urlIn(text);
        const q = new URL(askUrl).searchParams;
        assert.deepEqual([q.get('ask'), q.get('name')], ['1', 'Cubbon Park']);
        assert.ok(!askUrl.includes(fx.CENTER.lat.toFixed(4)), `the start is in the question: ${askUrl}`);
      });
      await step('the part of a chosen route where it differs can be sent as a road tip, checked before sending', async () => {
        await page.locator('#panel .route', { hasText: 'Richmond Road' }).click();
        await page.locator('#panel .choose-row button', { hasText: 'Send a road tip' }).click();
        await page.locator('#panel .tip-preview').waitFor({ timeout: 8000 });
        const preview = await text(page, '#panel .tip-preview');
        assert.match(preview, /^Road tip for getting to Cubbon Park: take this way for /);
        assert.match(preview, /\(estimate\)\./);
        await page.locator('#panel textarea').fill('Use the side gate after 6 pm.');
        await page.waitForFunction(() => document.querySelector('#panel .tip-preview')?.textContent.includes('Note: Use the side gate after 6 pm.'), null, { timeout: 3000 });
        await shot(page, '71-send-road-tip');
        await page.locator('#panel .segmented button', { hasText: 'हिन्दी' }).click();
        await page.waitForFunction(() => /पहुँचने की सलाह/.test(document.querySelector('#panel .tip-preview')?.textContent || ''), null, { timeout: 8000 });
        await page.locator('#panel .segmented button', { hasText: 'English' }).click();
        await page.waitForFunction(() => /^Road tip/.test(document.querySelector('#panel .tip-preview')?.textContent || ''), null, { timeout: 8000 });
        await page.locator('#panel .btn.primary', { hasText: 'Send road tip' }).click();
        const [title, body] = await lastShared(page, 2);
        assert.equal(title, 'Road tip');
        tipUrl = urlIn(body);
        const q = new URL(tipUrl).searchParams;
        assert.match(q.get('tip'), /^1\.drive\.\d{8}\.-?\d+\.[A-Za-z0-9_-]+$/);
        assert.equal(q.get('name'), 'Cubbon Park');
        assert.equal(q.get('note'), 'Use the side gate after 6 pm.');
        assert.equal(q.get('route'), null);
        assert.ok(body.startsWith('Road tip for getting to Cubbon Park'), body);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    if (askUrl) {
      const u = new URL(askUrl);
      const o = await open(browser, base, { path: `/${u.search}`, init: BRIDGE });
      await waitBoot(o.page); await settle(o.page, 500);
      const page = o.page;
      await step('a question opens as "mark a road": the question, the place, and nothing about the asker', async () => {
        assert.equal(await view(page), 'mark');
        assert.ok((await text(page, '#panel-scroll')).includes('How should I get to Cubbon Park?'));
        await page.locator('#panel .btn.primary', { hasText: 'Mark the start' }).click();
        await page.locator('.map-banner', { hasText: 'tricky part starts' }).waitFor({ timeout: 3000 });
        await settle(page, 450); // the sheet has moved down out of the way
        // a spot above the park on the screen, in the open part of the map between the banner and the sheet
        const box = await page.locator('#map').boundingBox();
        const pt = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.3 };
        assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [pt.x, pt.y]), 'CANVAS', 'the spot is covered');
        await page.mouse.click(pt.x, pt.y);
        await page.locator('#panel .btn', { hasText: 'End at Cubbon Park' }).waitFor({ timeout: 5000 });
        assert.equal(await page.evaluate(() => document.getElementById('panel').dataset.snap), 'half', 'the next step is hidden under a lowered sheet');
        await page.locator('#panel .btn', { hasText: 'End at Cubbon Park' }).click();
        await page.locator('#panel .tip-preview').waitFor({ timeout: 8000 });
        const t = await text(page, '#panel-scroll');
        assert.ok(t.includes('Is this the road?'));
        assert.ok(!/\bnull\b|undefined|NaN/.test(t), `stray text in: ${t}`);
        assert.ok(!/usual way/.test(await text(page, '#panel .tip-preview')), 'a time comparison with nothing compared');
        await shot(page, '72-mark-a-road');
        await page.locator('#panel .btn.primary', { hasText: 'Send road tip' }).click();
        const [, body] = await lastShared(page, 1);
        assert.match(new URL(urlIn(body)).searchParams.get('tip') || '', /^1\.drive\./);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    if (tipUrl) {
      const u = new URL(tipUrl);
      const o = await open(browser, base, { path: `/${u.search}`, init: BRIDGE });
      await waitBoot(o.page); await settle(o.page, 500);
      const page = o.page;
      await step('a road tip opens with its direction, who it is for, its age, the time as an estimate and the note', async () => {
        assert.equal(await view(page), 'tip');
        const t = await text(page, '#panel-scroll');
        for (const want of ['Road tip for Cubbon Park', 'For: Drive', '(estimate)', 'Shared', 'Use the side gate after 6 pm.', 'While you drive, Disha gives only its own directions']) assert.ok(t.includes(want), `missing "${want}" in ${t}`);
        assert.ok(!/\bnull\b|undefined/.test(t), `stray text in: ${t}`);
        const drawn = await page.evaluate(() => window.__stub.log.filter(([n]) => n === 'setData:d-route').pop());
        assert.ok(drawn && drawn[1] > 0, 'the road is not drawn');
        await shot(page, '73-road-tip');
      });
      await step('Google Maps is offered only with a warning that it may pick other roads', async () => {
        await page.locator('#panel .btn', { hasText: 'Open in Google Maps' }).click();
        await page.locator('#modal', { hasText: 'may still choose other roads' }).waitFor({ timeout: 3000 });
        await page.locator('#modal .btn.primary', { hasText: 'Open Google Maps' }).click();
        await page.waitForFunction(() => window.__opened.length === 1, null, { timeout: 3000 });
        const g = new URL(await page.evaluate(() => window.__opened[0]));
        assert.equal(g.searchParams.get('travelmode'), 'driving');
        assert.ok(g.searchParams.get('waypoints').split('|').length <= 3);
      });
      await step('planning with the tip joins it to your own start and checks the route uses it', async () => {
        await page.locator('#panel .btn.primary', { hasText: 'Plan a route with this road' }).click();
        await page.locator('#panel .notice', { hasText: 'This route uses the road tip' }).waitFor({ timeout: 10000 });
        const card = await page.locator('#panel .route').first().innerText();
        assert.ok(card.includes('Road tip') && card.includes('Richmond Road'), card);
        assert.ok((await text(page, '#panel-scroll')).includes('Note from the sender: Use the side gate after 6 pm.'));
        await shot(page, '74-road-tip-used');
      });
      await step('the tip is for its way of travelling: another one says so and offers to switch back', async () => {
        await page.locator('#panel .mode[title="Walk"]').click();
        await page.locator('#panel .notice', { hasText: 'This road tip is for: Drive.' }).waitFor({ timeout: 8000 });
        await page.locator('#panel .notice button', { hasText: 'Use Drive' }).click();
        await page.locator('#panel .notice', { hasText: 'This route uses the road tip' }).waitFor({ timeout: 10000 });
        assert.deepEqual(o.errors, []);
      });
      await step('turned round, the trip no longer ends where the tip leads, so the tip is dropped', async () => {
        await page.locator('#panel .wp-swap').click();
        await page.waitForFunction(() => window.__disha.dir.status === 'ready' && !window.__disha.dir.tip, null, { timeout: 10000 });
        const t = await text(page, '#panel-scroll');
        assert.ok(!/uses the road tip|This road tip is for|Note from the sender|couldn’t plan a route along the road tip/.test(t), t);
        assert.equal(await page.evaluate(() => window.__disha.dir.routes.some((r) => r.byTip)), false);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
    if (tipUrl) {
      // An old tip: the same road, shared 60 days ago.
      const u = new URL(tipUrl);
      const parts = u.searchParams.get('tip').split('.');
      const old = new Date(Date.now() - 60 * 86400000);
      parts[2] = `${old.getFullYear()}${String(old.getMonth() + 1).padStart(2, '0')}${String(old.getDate()).padStart(2, '0')}`;
      u.searchParams.set('tip', parts.join('.'));
      const o = await open(browser, base, { path: `/${u.search}` });
      await waitBoot(o.page); await settle(o.page, 500);
      await step('an old tip warns that roads change', async () => {
        assert.match(await text(o.page, '#panel-scroll'), /This tip is (59|60|61) days old\. Roads change/);
        assert.deepEqual(o.errors, []);
      });
      await o.context.close();
    }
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
  console.log('\nPhone · the light on the globe');
  {
    // The stand-in engine draws no Earth, so the tests say themselves that it is seen from space.
    const init = "if (!localStorage.getItem('disha:settings')) localStorage.setItem('disha:settings', JSON.stringify({ basemap: 'satellite', globe: true }))";
    const { page, errors, context } = await fresh(browser, base, { init, colorScheme: 'dark' });
    const space = (on) => page.evaluate((v) => window.__disha.map.emit('space', v), on);
    const open_ = async () => { await page.click('#c-sun'); await page.locator('#sunbar').waitFor(); await settle(page, 350); };
    const depth = () => page.evaluate(() => window.__disha.router.depth);
    const pad = () => page.evaluate(() => { const { top, bottom, left, right } = window.__stub.maps[0].getPadding(); return [top, bottom, left, right]; });
    await step('the sun button takes the place of the 3D one, seen from space only', async () => {
      assert.deepEqual([await page.locator('#c-sun').isVisible(), await page.locator('#c-tilt').isVisible()], [false, true]);
      await space(true);
      assert.deepEqual([await page.locator('#c-sun').isVisible(), await page.locator('#c-tilt').isVisible()], [true, false]);
    });
    await step('the bar opens and makes room; the phone’s Back button closes it and stays in the app', async () => {
      const before = await pad();
      await open_();
      assert.ok((await pad())[1] > before[1] + 100, 'Earth moved up');
      assert.equal(await depth(), 2);
      assert.match(await text(page, '#sunbar .say'), /^The light that shows Earth best$/, 'no time beside a light that has nothing to do with it');
      await shot(page, '29a-sunbar');
      await page.goBack(); await settle(page, 400);
      assert.equal(await page.locator('#sunbar').count(), 0);
      assert.deepEqual([await depth(), await view(page), await pad()], [1, 'explore', before]);
    });
    await step('a message does not lie on the bar', async () => {
      await open_();
      await page.evaluate(() => window.__disha.map.emit('north-star', { turned: false }));
      const toast = await page.locator('#toasts .toast').boundingBox(), bar = await page.locator('#sunbar').boundingBox();
      assert.ok(toast.y + toast.height <= bar.y, `${JSON.stringify(toast)} on ${JSON.stringify(bar)}`);
    });
    await step('a place on the map can still be tapped: the bar makes way, and Back from there is the first screen', async () => {
      await page.evaluate(() => window.__disha.map.emit('place-label', { id: 'l:1', name: 'India', lon: 79, lat: 22, kind: 'country', label: 'Country', source: 'map' }));
      await page.locator('#panel .view-title', { hasText: 'India' }).waitFor({ timeout: 5000 });
      assert.deepEqual([await page.locator('#sunbar').count(), await depth()], [0, 2]);
      await page.goBack(); await settle(page, 400);
      assert.deepEqual([await view(page), await depth()], ['explore', 1]);
    });
    await step('pulling the panel up, or coming closer, puts the bar away', async () => {
      for (const away of [() => page.evaluate(() => window.__disha.panel.setSnap('half')), () => space(false)]) {
        await open_();
        await away(); await settle(page, 400);
        assert.deepEqual([await page.locator('#sunbar').count(), await depth()], [0, 1]);
        assert.equal(await page.evaluate(() => document.querySelector('#app').classList.contains('sun-open')), false);
      }
      await space(true);
    });
    await step('closed twice in a moment, it goes back only once', async () => {
      await open_();
      await page.evaluate(() => { const { router } = window.__disha; router.closeOverlay('sun'); router.closeOverlay('sun'); });
      await settle(page, 400);
      assert.deepEqual([await depth(), await view(page), await page.locator('#sunbar').count()], [1, 'explore', 0]);
    });
    await step('"Right now" is remembered, the slider is only for looking, and "Clear all data" puts the light back too', async () => {
      const sun = () => page.evaluate(() => { const { sun } = window.__disha.map; return typeof sun === 'number' ? 'a time' : sun; });
      const kept = () => page.evaluate(() => window.__disha.settings().globeSun);
      await open_();
      await page.locator('#sunbar button', { hasText: 'Right now' }).click(); await settle(page, 200);
      assert.deepEqual([await sun(), await kept(), await page.locator('#sunbar').count()], ['now', 'now', 1]);
      assert.match(await text(page, '#sunbar .say'), /^\d+:\d\d [ap]m\s*The real sun/i);
      await page.locator('#sunbar input').fill('1200'); assert.equal(await sun(), 'a time');
      await page.goBack(); await settle(page, 400);
      assert.deepEqual([await sun(), await kept()], ['now', 'now']);
      await page.evaluate(async () => (await import('/js/storage.js')).clearAll()); await settle(page, 300);
      assert.deepEqual([await sun(), await kept()], [null, 'best']);
      await page.evaluate(async () => { const { setSetting } = await import('/js/storage.js'); setSetting('basemap', 'satellite'); setSetting('globe', true); }); await settle(page, 300);
      await space(true);
    });
    await step('turned on its side, and on a small tablet, the bar stands beside the panel', async () => {
      for (const [width, height] of [[720, 360], [844, 390], [800, 1280]]) {
        await page.setViewportSize({ width, height }); await settle(page, 300);
        await open_();
        const bar = await page.locator('#sunbar').boundingBox(), panel = await page.locator('#panel').boundingBox(), info = await page.locator('#mapinfo').boundingBox();
        assert.ok(bar.x >= panel.x + panel.width && bar.x + bar.width <= width, `${width}: ${JSON.stringify({ bar, panel })}`);
        assert.ok(info.y + info.height <= bar.y && info.y > 0 && info.x >= panel.x + panel.width, `${width}: the credits are free: ${JSON.stringify({ bar, info })}`);
        await page.click('#sunbar .icon-btn'); await settle(page, 300);
      }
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
