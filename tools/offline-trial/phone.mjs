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

  // ---- the app as people have it, with the live site: what does it do without internet today? ----
  adb('install', '-r', realApk);
  start('app.disha.maps');
  await nap(45000);
  shot('0-live-online');
  stop('app.disha.maps');
  start('app.disha.maps'); // (the second start is served by the worker)
  await nap(20000);
  stop('app.disha.maps');
  say('airplane', await airplane(true));
  start('app.disha.maps');
  await nap(20000);
  shot('0-live-airplane');
  stop('app.disha.maps');
  await airplane(false);

  // ---- the same app with the new version ----
  adb('install', '-r', testApk);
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
  await nap(2000);
  stop(PKG);
  cut = true;
  say('airplane again', await airplane(true));
  ({ page, ms } = await open());
  await nap(12000);
  shot('4-airplane');
  say('without internet', { ms, ...(await page.evaluate(() => ({ onLine: navigator.onLine, disha: window.__disha.net.offline, toast: document.getElementById('toasts').innerText, maps: window.__disha.offline.maps.map((m) => [m.name, !!m.store]) }))) });
  for (const [name, [lat, lon, zoom]] of Object.entries({ 'old-city': [26.9239, 75.8267, 16], city: [26.905, 75.80, 12.4] })) {
    await page.evaluate(([y, x, z]) => window.__disha.map.map.jumpTo({ center: [x, y], zoom: z }), [lat, lon, zoom]);
    await nap(9000);
    shot(`5-${name}`);
    say(name, await seen(page));
  }
  cut = false;
  await airplane(false);
  await nap(25000);
  say('internet is back', await page.evaluate(() => ({ onLine: navigator.onLine, disha: window.__disha.net.offline })));
  await device.close();
} catch (e) { note.error = String(e.stack || e); console.log(note.error); try { shot('failed'); } catch { /* no phone */ } }
fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify(note, null, 1));
process.exit(0);
