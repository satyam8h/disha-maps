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

  const alive = () => sh(`pidof ${PKG}`);
  const top = () => sh('dumpsys activity activities | grep -m1 topResumedActivity').replace(/\s+/g, ' ').slice(0, 120);
  const look = async () => { try { return await Promise.race([page.evaluate(() => `${document.readyState} offline=${window.__disha?.net.offline} toast=${document.getElementById('toasts')?.innerText.slice(0, 60)}`), nap(8000).then(() => 'no answer')]); } catch (e) { return `gone: ${String(e.message).split('\n')[0]}`; } };
  const move = async (n) => { for (let k = 0; k < n; k++) { const [lat, lon, zoom] = [[26.9239, 75.8267, 16], [26.905, 75.80, 12.4], [26.9855, 75.8513, 15], [26.45, 74.64, 13], [26.6, 75.2, 11]][k % 5]; await Promise.race([page.evaluate(([y, x, z]) => { window.__disha.map.map.jumpTo({ center: [x, y], zoom: z }); }, [lat, lon, zoom]).catch(() => {}), nap(4000)]); await nap(1800); } };
  let bad = 0;
  const check = async (what) => { const pid = alive(), says = await look(), ok = pid && !/^gone|no answer/.test(says); say(what, { ok: !!ok, pid, says, top: ok ? '' : top() }); if (!ok) { bad++; shot(`bad-${bad}`); try { fs.writeFileSync(path.join(out, `bad-${bad}.txt`), execFileSync('adb', ['logcat', '-d', '-b', 'main,system,crash,events', '-v', 'time', '-t', '2500'], { encoding: 'utf8', maxBuffer: 4e8 })); } catch { /* no log */ } if (pid) stop(PKG); await nap(1500); ({ page } = await open()); } return ok; };
  const plane = (on) => sh(`cmd connectivity airplane-mode ${on ? 'enable' : 'disable'}`);

  // A: the internet goes and comes while the map is in use
  for (let k = 1; k <= 3; k++) {
    plane(true); await move(5); await check(`A${k} airplane on`);
    plane(false); await move(6); await check(`A${k} airplane off`);
  }
  // B: opened just as the internet goes
  for (let k = 1; k <= 6; k++) {
    stop(PKG); plane(false); await nap(9000); plane(true); await nap([0, 500, 1500, 3000, 4000, 5000][k - 1]);
    ({ page } = await open()); await move(4); await check(`B${k} opened as it goes`);
  }
  plane(false); await nap(8000);

  // C: a download is going on, Disha goes to the background, and the phone takes the page's memory away
  try { adb('root'); } catch { /* not allowed */ }
  await nap(5000); try { adb('wait-for-device'); adb('reverse', 'tcp:8099', 'tcp:8099'); } catch (e) { console.log(String(e).slice(0, 200)); }
  const list = () => page.evaluate(() => window.__disha.offline.maps.map((m) => ({ name: m.name, there: !!m.store, got: m.job?.got, of: m.count, go: m.job?.go, why: m.job?.why })));
  const renderer = () => sh("ps -A -o PID,NAME | grep webview:sandboxed | awk '{print $1}'");
  for (const where of ['in the background', 'in front']) {
    stop(PKG); await nap(1500); ({ page } = await open()); await nap(3000);
    await page.evaluate(() => { window.__disha.router.open('offline'); });
    await page.locator('#panel .item[data-city]').first().waitFor({ timeout: 30000 });
    const city = where === 'in front' ? 'Hyderabad' : 'Bengaluru';
    await page.locator('#panel input[type=search]').fill(city);
    await nap(800);
    await page.locator(`#panel .item[data-city="${city}"]`).click();
    await page.waitForFunction((c) => { const m = window.__disha.offline.maps.find((x) => x.name === c); return m && (m.store || m.job.got > 60); }, city, { timeout: 120000 });
    say(`C ${city} is being saved`, (await list())[0]);
    if (where !== 'in front') { sh('input keyevent KEYCODE_HOME'); await nap(4000); }
    const before = { app: alive(), page: renderer() };
    sh(`kill -9 ${before.page}`);
    await nap(4000);
    if (where !== 'in front') start(PKG);
    await nap(9000);
    shot(`c-${city}`);
    say(`C page killed ${where}`, { before, after: { app: alive(), page: renderer() }, top: top() });
    ({ page } = await open());
    await nap(6000);
    say('C afterwards', (await list())[0]);
    await page.waitForFunction((c) => { const m = window.__disha.offline.maps.find((x) => x.name === c); return m?.store && !m.job; }, city, { timeout: 240000 }).then(() => {}, () => {});
    say('C in the end', (await list())[0]);
  }
  await device.close();
} catch (e) { note.error = String(e.stack || e); console.log(note.error); try { shot('failed'); } catch { /* no phone */ } }
try {
  const log = execFileSync('adb', ['logcat', '-d', '-b', 'main,system,crash,events', '-v', 'time'], { encoding: 'utf8', maxBuffer: 4e8 }).split('\n');
  fs.writeFileSync(path.join(out, 'logcat.txt'), log.filter((l) => /disha|chromium|FATAL|AndroidRuntime|am_(kill|crash|proc_died|anr|low_memory|finish)|lowmemorykiller|has died|Killing|Process .* exited|DEBUG  |libc  |WATCHDOG|airplane|ConnectivityService.*(CONNECTED|DISCONNECTED)/i.test(l)).slice(-1500).join('\n'));
} catch (e) { console.log('no logcat', String(e).slice(0, 200)); }
fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify(note, null, 1));
process.exit(0);
