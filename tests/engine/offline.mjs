// Offline maps with everything real: the app and its service worker, the map engine, OpenFreeMap's tiles and
// a route. Run it after changes to js/offline.js or sw.js. It downloads about 12 MB, so not all the time:
//
//   node tests/engine/offline.mjs <folder for pictures and results>
//
// Needs Playwright, Chrome and the internet. Chrome reaches the internet through a small proxy in here, which
// can be "unplugged". What happens: someone opens Disha for the first time in Delhi and saves Jaipur, but
// closes the app in the middle. The next day the download goes on by itself; they save the road from Jaipur to
// Ajmer as well. A new version of Disha arrives. Then the internet and Disha's own site are gone, the browser is
// started afresh, and the map, the names and the trip have to be there, in places nobody has looked at before,
// and new routes have to be found.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '../..');
const out = path.resolve(process.argv[2] || './offline-results');
fs.mkdirSync(out, { recursive: true });
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire('/opt/npm-tools/')('playwright'); }
const chromium = pw.chromium || pw.default.chromium;
const note = {};

// ---- a copy of the app, served as on its site, in a folder ----
const app = fs.mkdtempSync(path.join(os.tmpdir(), 'app-'));
for (const f of ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'world', 'globe', 'offline', 'fonts', 'land']) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true });
const change = (file, from, to) => { const p = path.join(app, file), s = fs.readFileSync(p, 'utf8'); assert.equal(s.split(from).length, 2, `${file}: ${from}`); fs.writeFileSync(p, s.replace(from, () => to)); };
change('js/pwa.js', "location.protocol === 'https:'", 'true'); // the worker also on this test address, which is not https
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
const HOME = 'http://localhost:8099/disha-maps/';
let cut = false;
const site = http.createServer((req, res) => {
  if (cut) { req.socket.destroy(); return; }
  let f = path.join(app, decodeURIComponent(new URL(req.url, HOME).pathname).replace(/^\/disha-maps/, ''));
  if (f.endsWith('/')) f += 'index.html';
  if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(f).pipe(res);
}).listen(8099);

// ---- the internet ----
const sockets = new Set(), used = {}, refused = {};
const count = (list, host, n = 1) => { list[host] = (list[host] || 0) + n; };
const cable = http.createServer((req, res) => { if (cut) count(refused, new URL(req.url).host); res.destroy(); }).listen(8098);
cable.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); });
cable.on('connect', (req, down, head) => {
  const [host, port] = req.url.split(':');
  if (cut) { count(refused, host); down.destroy(); return; }
  const up = net.connect(+port || 443, host, () => { down.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(down); down.pipe(up); });
  up.on('data', (d) => count(used, host, d.length));
  for (const [a, b] of [[up, down], [down, up]]) { a.on('error', () => b.destroy()); a.on('close', () => b.destroy()); }
  sockets.add(up); up.on('close', () => sockets.delete(up));
});
const unplug = () => { cut = true; for (const s of sockets) s.destroy(); };

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-'));
const problems = [];
async function openPhone(at = '') {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata', hasTouch: true,
    args: ['--proxy-server=http://127.0.0.1:8098', '--proxy-bypass-list=localhost:8099', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--user-agent=Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 DishaMaps-test/1 (+https://github.com/satyam8h/disha-maps)'],
  });
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/highway-shield|road_shield/.test(m.text())) console.log(`    ${m.type()}: ${m.text().slice(0, 220)}`); });
  const t0 = Date.now();
  await page.goto(HOME + at, { waitUntil: 'commit' });
  try { await page.waitForFunction(() => window.__disha?.pwa && window.__disha.map?.map, null, { timeout: 60000 }); } catch (e) { await page.screenshot({ path: path.join(out, 'did-not-start.png') }); throw e; }
  return { context, page, ms: Date.now() - t0 };
}
const shot = async (page, name) => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(out, `${name}.png`) }); };
const maps = (page) => page.evaluate(() => window.__disha.offline.maps.map(({ line, ...m }) => m));
const stores = (page) => page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (n) => [n, (await (await caches.open(n)).keys()).length]))));
const allSaved = (page, n, ms = 240000) => page.waitForFunction((k) => window.__disha.offline.maps.filter((m) => m.store && !m.job).length >= k, n, { timeout: ms });
const settled = (page, ms = 20000) => page.evaluate((limit) => new Promise((done) => {
  const t0 = performance.now();
  (function wait() { const map = window.__disha.map.map; if (map.loaded() && map.areTilesLoaded()) done(Math.round(performance.now() - t0)); else if (performance.now() - t0 > limit) done(-1); else setTimeout(wait, 100); })();
}), ms);
/** What is on the screen: is every tile the sharp one, and what is drawn? */
const seen = (page) => page.evaluate(async () => {
  const map = window.__disha.map.map, tiles = await import('/disha-maps/js/tiles.js');
  const drawn = map.queryRenderedFeatures().filter((f) => f.source === 'openmaptiles'), own = map.style.tileManagers.openmaptiles;
  const need = [...own.disha.onScreen], there = need.filter((k) => own.getTileByID(k)?.hasData());
  return { gap: tiles.hasGap(map, 'openmaptiles'), sharp: there.length, of: need.length, zoom: Math.max(...there.map((k) => own.getTileByID(k).tileID.canonical.z)), names: new Set(drawn.filter((f) => f.layer.type === 'symbol').map((f) => f.properties.name).filter(Boolean)).size, roads: drawn.filter((f) => f.layer.type === 'line').length };
});
const say = (text, data) => console.log(`  ${text}${data === undefined ? '' : ` ${JSON.stringify(data)}`}`);

let phone;
try {
  console.log('Day 1: Jaipur, closed in the middle');
  phone = await openPhone('?ll=28.6139,77.2090&z=12');
  let { page } = phone;
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
  await settled(page, 40000);
  await page.evaluate(() => window.__disha.router.home());
  await page.waitForTimeout(600);
  await page.evaluate(() => window.__disha.panel.setSnap('full'));
  await page.locator('#panel .setting', { hasText: 'Offline maps' }).click();
  await page.locator('#panel .item[data-city]').first().waitFor({ timeout: 15000 });
  await page.locator('#panel input[type=search]').fill('jaipur');
  await page.waitForTimeout(400);
  await shot(page, '1-list');
  await page.locator('#panel .item[data-city="Jaipur"]').click();
  await page.waitForFunction(() => { const { offline } = window.__disha, [m] = offline.maps; return m && offline.share(m) > 0.35; }, null, { timeout: 120000 });
  await shot(page, '2-saving');
  const [half] = await maps(page);
  if (half.job) say('closed at', { got: half.job.got, of: half.count });
  await phone.context.close();

  console.log('Day 2: it goes on by itself; a trip as well');
  phone = await openPhone();
  page = phone.page;
  await page.waitForFunction(() => window.__disha.offline.current || window.__disha.offline.maps[0]?.store, null, { timeout: 20000 });
  await allSaved(page, 1);
  const [jaipur] = await maps(page);
  say('Jaipur', { tiles: jaipur.count, MB: +(jaipur.bytes / 1e6).toFixed(1), version: jaipur.ver });
  note.jaipur = { expectedMB: jaipur.mb, usedMB: +(jaipur.bytes / 1e6).toFixed(1), tiles: jaipur.count };
  const before = used['tiles.openfreemap.org'];
  await page.goto(`${HOME}?route=26.9124,75.7873;26.4499,74.6399&names=Jaipur|Ajmer&mode=drive`);
  await page.locator('#panel .route').first().waitFor({ timeout: 60000 });
  await page.evaluate(() => window.__disha.panel.setSnap('full'));
  await page.locator('#save-trip').click();
  await page.locator('#modal .btn.primary').waitFor({ timeout: 20000 });
  note.dialog = await page.locator('#modal').innerText();
  await shot(page, '3-trip');
  await page.locator('#modal .btn.primary').click();
  await allSaved(page, 2);
  const [trip] = await maps(page);
  note.trip = { expectedMB: trip.mb, networkMB: +((used['tiles.openfreemap.org'] - before) / 1e6).toFixed(1), usedMB: +(trip.bytes / 1e6).toFixed(1), tiles: trip.count };
  say('Jaipur to Ajmer', note.trip);
  const full = await stores(page);
  const ground = await page.evaluate(async (n) => (await (await caches.open(n)).keys()).filter((r) => r.url.includes('/land/')).length, jaipur.store);
  assert.ok(ground > 10, `the ground under it: ${ground}`);
  assert.equal(full[jaipur.store], jaipur.count + 2 + ground, 'its tiles, the names in them, our own places, and the ground');
  assert.ok(full[trip.store] > trip.count, 'its tiles, its route and the crossings on the way');
  note.stores = full;
  await phone.context.close();

  console.log('Day 3: a new version of Disha');
  change('sw.js', /const VERSION = '([^']*)';/.exec(fs.readFileSync(path.join(app, 'sw.js'), 'utf8'))[0], "const VERSION = 'hnextversion';");
  phone = await openPhone();
  page = phone.page;
  await page.waitForFunction(async () => (await caches.keys()).includes('disha-shell-hnextversion'), null, { timeout: 60000 });
  const t0 = Date.now();
  await page.waitForFunction(async () => (await caches.keys()).filter((n) => n.startsWith('disha-shell-')).length === 1, null, { timeout: 60000, polling: 500 }); // the old one goes once the new one is complete
  say('the old version is gone after', `${Date.now() - t0} ms`);
  await page.waitForTimeout(2000);
  const kept = await stores(page);
  assert.deepEqual([kept[jaipur.store], kept[trip.store], kept['area-look']], [full[jaipur.store], full[trip.store], full['area-look']]);
  assert.equal(Object.keys(kept).filter((n) => n.startsWith('disha-shell-')).length, 1);
  say('saved maps are untouched');
  note.usedMB = Object.fromEntries(Object.entries(used).map(([h, n]) => [h, +(n / 1e6).toFixed(2)]));
  await phone.context.close();

  console.log('Day 4: no internet');
  unplug();
  phone = await openPhone();
  page = phone.page;
  note.startedMs = phone.ms;
  say('started in', `${phone.ms} ms`);
  await page.locator('#toasts .toast', { hasText: 'No internet. Saved on this phone' }).waitFor({ timeout: 15000 });
  note.message = await page.locator('#toasts .toast').innerText();
  await shot(page, '4-start-without-internet');
  note.places = {};
  for (const [name, [lat, lon, zoom]] of Object.entries({ 'whole-city': [26.905, 75.80, 12.4], 'old-city': [26.9239, 75.8267, 16], 'vaishali-nagar': [26.9110, 75.7430, 15.2], amber: [26.9855, 75.8513, 14.6] })) {
    await page.evaluate(([y, x, z]) => window.__disha.map.map.jumpTo({ center: [x, y], zoom: z }), [lat, lon, zoom]);
    await settled(page, 15000);
    await page.waitForTimeout(2500);
    const s = note.places[name] = await seen(page);
    await shot(page, `5-${name}`);
    say(name, s);
    assert.ok(!s.gap && s.names > 5 && s.roads > 20 && (zoom < 14 || s.zoom === 14), `${name}: ${JSON.stringify(s)}`);
  }
  // searching, with nobody to ask
  note.search = {};
  await page.evaluate(() => { window.__disha.router.home(); window.__disha.map.map.jumpTo({ center: [75.8267, 26.9239], zoom: 14 }); });
  for (const [q, want] of [['hawa mahal', 'Hawa Mahal'], ['malaviya nagar', 'Malviya Nagar'], ['हवा महल', 'Hawa Mahal'], ['ajmer', 'Ajmer'], ['sms hospital', 'SMS Hospital']]) {
    await page.click('#q');
    await page.fill('#q', q);
    await page.locator('#suggest .item', { hasText: want }).first().waitFor({ timeout: 10000 });
    await page.locator('#suggest .suggest-hint', { hasText: 'from the maps saved' }).waitFor({ timeout: 5000 });
    note.search[q] = (await page.locator('#suggest .item').first().innerText()).replace(/\n/g, ' · ');
    if (q === 'hawa mahal') await shot(page, '9-search-without-internet');
  }
  say('search', note.search);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  note.nearby = {};
  for (const c of ['ATMs', 'Hospitals', 'Fuel']) {
    await page.locator('#chips .chip', { hasText: c }).click();
    await page.locator('#panel .view-sub', { hasText: 'from the map on your phone' }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(600);
    note.nearby[c] = await page.locator('#panel .view-sub').first().innerText();
  }
  await shot(page, '10-nearby-without-internet');
  say('nearby', note.nearby);
  // new routes, from the roads in the saved tiles
  note.routes = {};
  for (const [name, from, to, mode] of [['Hawa Mahal to the airport', '26.9239,75.8267', '26.8286,75.8056', 'drive'], ['Amber to Vaishali Nagar', '26.9855,75.8513', '26.9110,75.7430', 'moto'], ['through the old city', '26.9239,75.8267', '26.9196,75.7878', 'walk'], ['by bike', '26.9124,75.7873', '26.8530,75.8150', 'bike'], ['on to Ajmer', '26.9239,75.8267', '26.4499,74.6399', 'drive']]) {
    await page.evaluate(() => window.__disha.router.home());
    await page.waitForTimeout(500);
    const t0 = Date.now();
    await page.evaluate(([a, b, m]) => window.dishaOpenLink(`?route=${a};${b}&names=Start|End&mode=${m}`), [from, to, mode]);
    await page.waitForFunction((m) => window.__disha.dir?.mode === m && window.__disha.dir.status === 'ready', mode, { timeout: 60000 });
    const ms = Date.now() - t0;
    note.routes[name] = await page.evaluate((took) => { const [r, ...others] = window.__disha.dir.routes; return { ms: took, by: r.provider, km: +(r.distance / 1000).toFixed(1), min: Math.round(r.duration / 60), via: r.via, others: others.length, steps: r.steps.slice(0, 6).map((x) => x.text) }; }, ms);
    say(name, note.routes[name]);
    assert.equal(note.routes[name].by, 'phone', name);
    if (/airport|Ajmer/.test(name)) { await settled(page, 10000); await shot(page, /airport/.test(name) ? '11-route-without-internet' : '12-route-to-ajmer'); }
  }
  await page.evaluate(() => window.__disha.router.open('offline'));
  await page.waitForTimeout(800);
  await shot(page, '6-list-without-internet');
  await page.locator('#panel .omap[data-map]', { hasText: 'Jaipur to Ajmer' }).locator('.item').first().click();
  await page.locator('#panel .route').first().waitFor({ timeout: 10000 });
  await settled(page, 10000);
  await shot(page, '7-trip-without-internet');
  // drive some of it: is there a map under the wheels all the way?
  const drive = await page.evaluate(async () => {
    const ctx = window.__disha, r = ctx.dir.routes[0], { pointAlong } = await import('/disha-maps/js/geo.js'), { loadPoints } = await import('/disha-maps/js/roadalerts.js');
    const map = ctx.map.map, all = [];
    for (let i = 1; i < 10; i++) {
      const p = pointAlong(r.coords, r.cum, (r.cum[r.cum.length - 1] * i) / 10);
      map.jumpTo({ center: p.coord, zoom: 15.4, bearing: p.bearing, pitch: 58 });
      await new Promise((ok) => setTimeout(ok, 1500));
      const own = map.style.tileManagers.openmaptiles, here = map.queryRenderedFeatures(map.project(p.coord)).length;
      const need = [...own.disha.onScreen];
      all.push({ sharp: need.filter((k) => own.getTileByID(k)?.hasData()).length, of: need.length, here });
    }
    const pts = await loadPoints(r.coords.filter((_, i) => i % 20 === 0));
    return { all, km: Math.round(r.distance / 1000), steps: r.steps.length, alerts: Object.values(pts).reduce((n, l) => n + l.length / 2, 0) };
  });
  note.drive = drive;
  say('along the trip', drive);
  assert.ok(drive.all.every((d) => d.sharp >= 1 && d.here > 0), 'a map all the way');
  await page.locator('#panel .go-row .btn', { hasText: 'Preview' }).click();
  await page.waitForTimeout(9000);
  await shot(page, '8-driving-without-internet');
  note.driving = await page.evaluate(() => document.querySelector('#nav .nav-top').innerText);
  say('navigating', note.driving);
  note.refused = { ...refused };
  await phone.context.close();
  assert.deepEqual(problems, []);
  note.ok = true;
  console.log('\nAll good.');
} catch (e) {
  note.error = String(e.stack || e);
  console.log(note.error);
  try { await phone.page.screenshot({ path: path.join(out, 'failed.png') }); await phone.context.close(); } catch { /* closed already */ }
}
note.problems = problems;
fs.writeFileSync(path.join(out, 'offline.json'), JSON.stringify(note, null, 1));
site.close(); cable.close();
setTimeout(() => process.exit(note.ok ? 0 : 1), 500);
