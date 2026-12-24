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
  sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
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

  const save = async (city) => {
    await page.locator('#panel input[type=search]').fill(city); await nap(800);
    const t = Date.now(); await page.locator(`#panel .item[data-city="${city}"]`).click();
    await page.waitForFunction((c) => { const m = window.__disha.offline.maps.find((x) => x.name === c); return m?.store && !m.job; }, city, { timeout: 420000 });
    return page.evaluate(async ([c, ms]) => { const m = window.__disha.offline.maps.find((x) => x.name === c), keys = (await (await caches.open(m.store)).keys()).map((r) => r.url).filter((u) => /invalid/.test(u)); return { seconds: Math.round(ms / 1000), MB: +(m.bytes / 1e6).toFixed(1), tiles: m.count, keys }; }, [city, Date.now() - t]);
  };
  say('Bengaluru', await save('Bengaluru'));
  await nap(2000); stop(PKG); cut = true;
  say('airplane again', await airplane(true));
  ({ page, ms } = await open());
  await page.waitForFunction(() => window.__disha.net.offline, null, { timeout: 30000 });
  for (const [city, center, words] of [['Jaipur', [75.8267, 26.9239], ['hawa mahal', 'ajmer road', 'मालवीय नगर', 'sms hospital']], ['Bengaluru', [77.5946, 12.9716], ['mg road', 'koramangala', 'indiranagar metro', 'cubbon park', 'लालबाग', 'majestic bus']]]) {
    await page.evaluate((c) => { window.__disha.router.home(); window.__disha.map.map.jumpTo({ center: c, zoom: 14 }); }, center);
    await nap(3000);
    for (const q of words) {
      const t = Date.now();
      await page.locator('#q').click(); await page.locator('#q').fill(''); await nap(500); await page.locator('#q').fill(q); await nap(300);
      const got = await page.locator('#suggest .suggest-hint', { hasText: /maps saved/ }).waitFor({ timeout: 20000 }).then(() => page.locator('#suggest .item').allInnerTexts(), () => ['nothing']);
      const own = await page.evaluate(async (x) => { const t0 = performance.now(); await window.__disha.phone.search(x, { lat: 12.97, lon: 77.59 }); return Math.round(performance.now() - t0); }, q);
      say(`search ${q}`, { ms: Date.now() - t, searching: own, got: got.slice(0, 3).map((x) => x.replace(/\n/g, ' · ')) });
      if (/hawa|koramangala/.test(q)) { sh('input keyevent 111'); await nap(700); shot(`s-${q.split(' ')[0]}`); }
    }
    await page.evaluate(() => window.__disha.search.close()); await nap(900);
    for (const c of ['atm', 'hospital', 'fuel', 'pharmacy']) {
      const r = await page.evaluate(async ([id, at]) => { const { categoryById } = await import('/disha-maps/js/kinds.js'); window.__disha.router.home(); await new Promise((ok) => setTimeout(ok, 900)); const t0 = performance.now(); await window.__disha.openCategory(categoryById(id), { at }); await new Promise((ok) => { const w = () => (document.querySelector('#panel .view-sub')?.innerText.match(/\d/) || performance.now() - t0 > 20000 ? ok() : setTimeout(w, 30)); w(); }); return { ms: Math.round(performance.now() - t0), sub: document.querySelector('#panel .view-sub')?.innerText }; }, [c, center]);
      say(`nearby ${city} ${c}`, r);
      await nap(700);
    }
    shot(`n-${city}`);
    await page.locator('#panel .item').first().click(); await nap(2500); shot(`c-${city}`);
  }
  say('memory', { app: sh(`dumpsys meminfo ${PKG} | grep "TOTAL PSS"`).replace(/\s+/g, ' ') });
  cut = false; await airplane(false); await nap(15000);
  await device.close();
} catch (e) { note.error = String(e.stack || e); console.log(note.error); try { shot('failed'); } catch { /* no phone */ } }
try {
  const log = execFileSync('adb', ['logcat', '-d', '-b', 'main,system,crash,events', '-v', 'time'], { encoding: 'utf8', maxBuffer: 4e8 }).split('\n');
  fs.writeFileSync(path.join(out, 'logcat.txt'), log.filter((l) => /disha|chromium|FATAL|AndroidRuntime|am_(kill|crash|proc_died|anr|low_memory|finish)|lowmemorykiller|has died|Killing|Process .* exited|DEBUG  |libc  |WATCHDOG|airplane|ConnectivityService.*(CONNECTED|DISCONNECTED)/i.test(l)).slice(-1500).join('\n'));
} catch (e) { console.log('no logcat', String(e).slice(0, 200)); }
fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify(note, null, 1));
process.exit(0);
