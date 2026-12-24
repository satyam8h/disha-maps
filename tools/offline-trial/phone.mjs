// Offline maps in the real Android app (a WebView), on an emulated phone in airplane mode.
//   node phone.mjs <out> <test.apk> <released.apk>
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { _android as android } from 'playwright';

const [, , out, testApk, realApk] = process.argv;
const ROOT = path.resolve(import.meta.dirname, '../..');
const PKG = 'app.disha.maps.test';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8 }).trim();
const sh = (cmd) => { try { return adb('shell', cmd); } catch (e) { return `failed: ${String(e.message).split('\n')[0]}`; } };
const shot = (name) => fs.writeFileSync(path.join(out, `phone-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 }));
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const note = {};
const say = (what, data) => { note[what] = data; console.log(what, JSON.stringify(data)); };

const app = fs.mkdtempSync(path.join(os.tmpdir(), 'app-'));
for (const f of ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'world', 'globe', 'offline']) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true });
const pwa = path.join(app, 'js/pwa.js');
fs.writeFileSync(pwa, fs.readFileSync(pwa, 'utf8').replace("location.protocol === 'https:'", 'true'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
let cut = false;
http.createServer((req, res) => {
  if (cut) { req.socket.destroy(); return; }
  let f = path.join(app, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/disha-maps/, ''));
  if (f.endsWith('/')) f += 'index.html';
  if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(f).pipe(res);
}).listen(8099);

const gps = ([lon, lat], knots = 0) => { try { return adb('emu', 'geo', 'fix', String(lon), String(lat), '430', '10', String(knots)); } catch (e) { return `failed: ${String(e.message).split('\n')[0]}`; } };
const airplane = async (on) => { sh(`cmd connectivity airplane-mode ${on ? 'enable' : 'disable'}`); await nap(on ? 4000 : 15000); return sh('settings get global airplane_mode_on'); };
const start = (pkg) => adb('shell', 'am', 'start', '-n', `${pkg}/app.disha.maps.MainActivity`);
const stop = (pkg) => sh(`am force-stop ${pkg}`);
const seen = (page) => page.evaluate(async () => {
  const map = window.__disha.map.map, tiles = await import('/disha-maps/js/tiles.js');
  const drawn = map.queryRenderedFeatures().filter((f) => f.source === 'openmaptiles'), own = map.style.tileManagers.openmaptiles;
  const need = [...own.disha.onScreen], there = need.filter((k) => own.getTileByID(k)?.hasData());
  return { gap: tiles.hasGap(map, 'openmaptiles'), sharp: there.length, of: need.length, zoom: Math.max(...there.map((k) => own.getTileByID(k).tileID.canonical.z)), names: new Set(drawn.filter((f) => f.layer.type === 'symbol').map((f) => f.properties.name).filter(Boolean)).size };
});

try {
  say('android', { release: sh('getprop ro.build.version.release'), webview: sh('dumpsys webviewupdate | grep -i "current webview package"'), disk: sh('df -h /data | tail -1') });
  sh('settings put global window_animation_scale 0');
  sh('logcat -G 16M'); sh('logcat -c');
  say('memory', sh('cat /proc/meminfo | head -3').replace(/\s+/g, ' '));

  // ---- the same app with the new version ----
  adb('install', '-r', testApk);
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) sh(`pm grant ${PKG} android.permission.${p}`);
  gps([75.7873, 26.9124]);
  adb('reverse', 'tcp:8099', 'tcp:8099');
  const [device] = await android.devices();
  device.setDefaultTimeout(120000);
  const open = async () => {
    const t0 = Date.now();
    start(PKG);
    const view = await device.webView({ pkg: PKG });
    const page = await view.page();
    page.on('pageerror', (e) => console.log('  page error', String(e).slice(0, 300)));
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/shield/.test(m.text())) console.log(`  ${m.type()}: ${m.text().slice(0, 200)}`); });
    await page.waitForFunction(() => window.__disha?.pwa && window.__disha.map?.map, null, { timeout: 120000 });
    return { page, ms: Date.now() - t0 };
  };
  let { page, ms } = await open();
  say('first start', { ms, ...(await page.evaluate(async () => ({ ua: navigator.userAgent, plain: window.__disha.map.plain, engine: window.__disha.map.version, webgl2: !!document.createElement('canvas').getContext('webgl2'), onLine: navigator.onLine, line: navigator.connection?.type, locks: !!navigator.locks, able: window.__disha.offline.able, estimate: await navigator.storage?.estimate?.(), persist: await navigator.storage?.persist?.() }))) });
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 90000 });
  await nap(8000);
  shot('1-start');
  await page.evaluate(() => { window.__disha.router.open('offline'); });
  await page.locator('#panel .item[data-city]').first().waitFor({ timeout: 30000 });
  await page.locator('#panel input[type=search]').fill('jaipur');
  await nap(800);
  await page.locator('#panel .item[data-city="Jaipur"]').click();
  await nap(2500);
  shot('2-saving');
  const t0 = Date.now();
  await page.waitForFunction(() => window.__disha.offline.maps[0]?.store && !window.__disha.offline.maps[0].job, null, { timeout: 300000 });
  await nap(1000);
  shot('3-saved');
  say('saved', { seconds: Math.round((Date.now() - t0) / 1000), map: await page.evaluate(() => window.__disha.offline.maps[0]) });
  // a trip from the middle of Jaipur to Amber, planned by name
  await page.evaluate(() => window.dishaOpenLink('?route=26.9124,75.7873;26.9855,75.8513&names=Jaipur|Amber%20Fort&mode=drive'));
  await page.locator('#panel .route').first().waitFor({ timeout: 60000 });
  await page.evaluate(() => window.__disha.panel.setSnap('full'));
  await nap(1500);
  await page.locator('#save-trip').click();
  await page.locator('#modal .btn.primary').waitFor({ timeout: 20000 });
  await nap(700);
  shot('6-trip');
  await page.locator('#modal .btn.primary').click();
  await page.waitForFunction(() => window.__disha.offline.maps.length === 2 && window.__disha.offline.maps.every((m) => m.store && !m.job), null, { timeout: 180000 });
  say('trip saved', await page.evaluate(() => { const { line, ...m } = window.__disha.offline.maps[0]; return m; }));
  await nap(2000);
  stop(PKG);
  cut = true;
  say('airplane again', await airplane(true));
  ({ page, ms } = await open());
  const t1 = Date.now();
  const told = await page.locator('#toasts .toast', { hasText: 'No internet. Saved on this phone' }).waitFor({ timeout: 20000 }).then(() => page.locator('#toasts .toast').first().innerText(), (e) => `never came: ${String(e.message).split('\n')[0]}`);
  const after = Date.now() - t1;
  shot('4-airplane');
  say('without internet', { ms, told, after, ...(await page.evaluate(() => ({ onLine: navigator.onLine, disha: window.__disha.net.offline, maps: window.__disha.offline.maps.map((m) => [m.name, !!m.store]) }))) });
  for (const [name, [lat, lon, zoom]] of Object.entries({ 'old-city': [26.9239, 75.8267, 16], city: [26.905, 75.80, 12.4] })) {
    await page.evaluate(([y, x, z]) => window.__disha.map.map.jumpTo({ center: [x, y], zoom: z }), [lat, lon, zoom]);
    await nap(9000);
    shot(`5-${name}`);
    say(name, await seen(page));
  }
  // ---- the saved trip, driven without internet, from somewhere in its middle ----
  await page.evaluate(() => { window.__disha.router.open('offline'); });
  await page.locator('#panel .omap', { hasText: 'Jaipur to Amber Fort' }).locator('.item').first().click();
  await page.locator('#panel .route').first().waitFor({ timeout: 15000 });
  await nap(2500);
  shot('7-trip-open');
  say('buttons', (await page.locator('#panel .go-row .btn').allInnerTexts()).filter(Boolean));
  const road = await page.evaluate(async () => {
    const r = window.__disha.dir.routes[0], { pointAlong } = await import('/disha-maps/js/geo.js');
    return { km: r.distance / 1000, points: Array.from({ length: 60 }, (_, i) => pointAlong(r.coords, r.cum, 4000 + i * 13).coord) };
  });
  say('gps', gps(road.points[0], 25));
  await nap(1500);
  await page.locator('#panel .btn.go').click();
  const nav = () => page.evaluate(() => {
    const q = (s) => document.querySelector(s), n = window.__disha.navigator, st = n.state;
    return { turn: q('#nav .nav-dist')?.innerText, street: q('#nav .nav-street')?.innerText, left: q('#nav .nav-rem')?.innerText, notice: q('#nav .nav-notice')?.hidden ? '' : q('#nav .nav-notice')?.innerText, alert: q('#nav .nav-alert')?.hidden ? '' : q('#nav .nav-alert')?.innerText, step: st?.stepIndex, along: Math.round(st?.along ?? -1), off: st?.offRoute, fix: n.fix && [n.fix.lat, n.fix.lon, n.fix.accuracy, n.fix.speed], loc: window.__disha.loc.state };
  });
  await page.waitForFunction(() => window.__disha.navigator.fix, null, { timeout: 60000 }).catch(() => {});
  say('drive begins', await nav());
  for (const p of road.points.slice(0, 40)) { gps(p, 25); await nap(900); }
  say('after half a kilometre', await nav());
  shot('8-driving');
  // off the road, without internet
  const [x, y] = road.points[40];
  for (let i = 0; i < 14; i++) { gps([x + 0.0035 + i * 0.0001, y - 0.002], 25); await nap(1000); }
  say('off the road', await nav());
  shot('9-off-the-road');
  for (const p of road.points.slice(40, 52)) { gps(p, 25); await nap(900); }
  say('back on it', await nav());
  shot('10-back');
  await page.evaluate(() => window.__disha.navigator.end());
  await nap(1500);
  for (let k = 1; k <= 8; k++) {
    stop(PKG);
    await nap(1500);
    ({ page, ms } = await open());
    await nap(5000);
    let what = '';
    try {
      for (const [lat, lon, zoom] of [[26.9239, 75.8267, 16], [26.905, 75.80, 12.4], [26.9855, 75.8513, 15]]) { await page.evaluate(([y, x, z]) => window.__disha.map.map.jumpTo({ center: [x, y], zoom: z }), [lat, lon, zoom]); await nap(4000); }
      what = JSON.stringify(await seen(page));
    } catch (e) { what = String(e.message).split('\n')[0]; }
    say(`again ${k}`, { ms, pid: sh(`pidof ${PKG}`), airplane: sh('settings get global airplane_mode_on'), free: sh('grep MemAvailable /proc/meminfo').replace(/\s+/g, ' '), what });
  }
  cut = false;
  await airplane(false);
  await nap(25000);
  say('internet is back', await page.evaluate(() => ({ onLine: navigator.onLine, disha: window.__disha.net.offline })));
  await device.close();
} catch (e) { note.error = String(e.stack || e); console.log(note.error); try { shot('failed'); } catch { /* no phone */ } }
try {
  const log = execFileSync('adb', ['logcat', '-d', '-b', 'main,system,crash,events', '-v', 'time'], { encoding: 'utf8', maxBuffer: 4e8 }).split('\n');
  fs.writeFileSync(path.join(out, 'logcat.txt'), log.filter((l) => /disha|chromium|FATAL|AndroidRuntime|am_(kill|crash|proc_died|anr|low_memory|finish)|lowmemorykiller|has died|Killing|Process .* exited|DEBUG  |libc  |WATCHDOG|airplane|ConnectivityService.*(CONNECTED|DISCONNECTED)/i.test(l)).slice(-1500).join('\n'));
} catch (e) { console.log('no logcat', String(e).slice(0, 200)); }
fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify(note, null, 1));
process.exit(0);
