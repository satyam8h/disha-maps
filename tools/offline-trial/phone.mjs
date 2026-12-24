// Offline maps in the real Android app (a WebView), on an emulated phone in airplane mode.
//   node phone.mjs <out> <test.apk> <released.apk>
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { _android as android } from 'playwright';

const [, , out, testApk, realApk] = process.argv;
const ROOT = path.resolve(import.meta.dirname, '../..');
{ const { log } = console; console.log = (...a) => { fs.appendFileSync(path.join(out, 'steps.log'), `${new Date().toISOString().slice(11, 19)} ${a.join(' ')}\n`); log(...a); }; }
const PKG = 'app.disha.maps.test';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8, timeout: a[0] === 'install' ? 240000 : 60000 }).trim();
const sh = (cmd) => { fs.appendFileSync(path.join(out, 'steps.log'), `${new Date().toISOString().slice(11, 19)}   $ ${cmd.slice(0, 90)}\n`); try { return adb('shell', cmd); } catch (e) { return `failed: ${String(e.message).split('\n')[0]}`; } };
const shot = (name) => fs.writeFileSync(path.join(out, `phone-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8, timeout: 60000 }));
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const note = {};
const quick = (page, f) => Promise.race([page.evaluate(f).catch((e) => ({ no: String(e).slice(0, 150) })), nap(8000).then(() => ({ no: 'page does not answer' }))]);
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

setTimeout(() => { console.log('Gave up after 30 minutes'); try { shot('gave-up'); } catch { /* no phone */ } process.exit(0); }, 15 * 60 * 1000);
try {
  say('android', { release: sh('getprop ro.build.version.release'), webview: sh('dumpsys webviewupdate | grep -i "current webview package"'), disk: sh('df -h /data | tail -1') });
  sh('settings put global window_animation_scale 0');
  sh('logcat -G 16M'); sh('logcat -c');
  { const live = spawn('adb', ['logcat', '-b', 'main,system,crash,events,kernel', '-v', 'time']), to = fs.createWriteStream(path.join(out, 'live.txt')); let rest = ''; live.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) if (/disha|chromium|cr_|FATAL|AndroidRuntime|am_|lowmem|lmkd|died|Killing|exited|DEBUG  |libc  |WATCHDOG|Watchdog|oom|panic|soft lockup|hung/i.test(x)) to.write(x.slice(0, 400) + '\n'); }); }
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
  say('main roads', await page.evaluate(async () => { const t = Date.now(), ok = await window.__disha.mainFile.get(); return { ok, ms: Date.now() - t, saved: window.__disha.mainFile.saved, why: window.__disha.mainFile.why }; }));
  await nap(4000); shot('4-main'); stop(PKG); cut = true;
  say('airplane again', await airplane(true));
  ({ page, ms } = await open()); console.log('open', ms);
  await page.waitForFunction(() => window.__disha.net.offline, null, { timeout: 30000 });
  const pss = () => sh('ps -A -o RSS,NAME | grep -iE "disha|webview"').split('\n').map((l) => l.trim().replace(/^(\d+)\d{3}\s+/, '$1 MB ')).join(', ');
  say('before', pss());
  if (/quiet/.test(process.env.VARIANT || '')) { // step by step, without a map on the screen
    await page.evaluate(() => { document.querySelector('#map').style.display = 'none'; }); await nap(2000);
    say('read all tiles, one after the other', await quick(page, async () => { const m = window.__disha.offline.maps[0], t = performance.now(), c = await caches.open(m.store); let n = 0, b = 0; for (const k of await c.keys()) if (/\/14\//.test(k.url)) { b += (await (await c.match(k)).arrayBuffer()).byteLength; n++; } return { n, b, ms: Math.round(performance.now() - t) }; }));
    await nap(1500); say('still there', sh('uptime'));
    await page.evaluate(() => { const t = performance.now(); window.ask = window.__disha.phoneRoutes.warm([{ lat: 26.9239, lon: 75.8267 }]).then(() => { window.took = Math.round(performance.now() - t); }); });
    for (let n = 0; n < 12; n++) { await nap(1000); const took = await quick(page, () => ({ took: window.took })); console.log('  warm', n, JSON.stringify(took), sh('uptime')); if (took.took || took.no) break; }
    await page.evaluate(() => { document.querySelector('#map').style.display = ''; }); await nap(1500); say('map back', sh('uptime'));
  }
  for (const [name, from, to, mode] of [['Jaipur: Hawa Mahal to the airport', '26.9239,75.8267', '26.8286,75.8056', 'drive'], ['Jaipur: by two-wheeler', '26.9855,75.8513', '26.9110,75.7430', 'moto'], ['Jaipur: on foot', '26.9239,75.8267', '26.9196,75.7878', 'walk'], ['City: Jaipur to Udaipur', '26.9239,75.8267', '24.5854,73.7125', 'drive'], ['City: again, from the road', '26.4500,74.6400', '24.5854,73.7125', 'drive'], ['City: Delhi to Mumbai', '28.6315,77.2167', '19.0760,72.8777', 'drive'], ['City: Lucknow to Agra by two-wheeler', '26.8467,80.9462', '27.1767,78.0081', 'moto']]) {
    await page.evaluate(() => window.__disha.router.home()); await nap(1200);
    const t = Date.now();
    await page.evaluate(([a, b, m]) => window.dishaOpenLink(`?route=${a};${b}&names=Start|End&mode=${m}`), [from, to, mode]);
    let done = null;
    while (!done && Date.now() - t < 120000) {
      const st = await quick(page, () => ({ dir: window.__disha.dir && { mode: window.__disha.dir.mode, status: window.__disha.dir.status }, asked: window.__disha.phoneRoutes?.asked.size, worker: !!window.__disha.phoneRoutes?.worker, vis: document.visibilityState }));
      if (/closed/.test(st?.no || '')) throw new Error('the phone is gone: ' + name);
      if (st?.dir?.mode === mode && ['ready', 'error'].includes(st.dir.status)) { done = st; break; }
      if (Date.now() - t > 2000) { let up = ''; try { up = execFileSync('adb', ['shell', 'uptime; free -m | head -2 | tail -1; ps -A -o RSS,PCPU,NAME | grep -iE "disha|sandboxed"'], { encoding: 'utf8', timeout: 8000 }).replace(/\s+/g, ' '); } catch (e) { up = 'adb: ' + String(e.message).slice(0, 80); } console.log('  waiting', Date.now() - t, JSON.stringify(st), up, '| here', os.loadavg()[0].toFixed(1), Math.round(os.freemem() / 1e6)); }
      await nap(300);
    }
    if (!done) throw new Error('no answer: ' + name);
    const took = Date.now() - t;
    say(name, { ms: took, memory: pss(), ...(await page.evaluate(() => { const d = window.__disha.dir, [r, ...o] = d.routes; return r ? { by: r.provider, km: +(r.distance / 1000).toFixed(1), min: Math.round(r.duration / 60), via: r.via, others: o.length, wide: r.wide, gaps: r.gaps, steps: r.steps.slice(0, 5).map((x) => x.text) } : { error: d.error }; })) });
    await nap(3000); shot(`r-${name.replace(/[^a-z]+/gi, '-').toLowerCase()}`);
  }
  // drive, and take another road than the one that was told
  const A = [75.8267, 26.9239], B = { lat: 26.8286, lon: 75.8056 };
  sh(`pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`); sh(`pm grant ${PKG} android.permission.ACCESS_COARSE_LOCATION`); sh('settings put secure location_mode 3');
  gps(A); await nap(1500); gps(A);
  await page.evaluate(() => window.__disha.router.home()); await nap(1000);
  await page.evaluate(([[lon, lat], b]) => window.__disha.directionsTo({ ...b, name: 'Jaipur Airport', kind: 'airport', id: 'p:b' }, { from: { lat, lon, name: 'Hawa Mahal', id: 'p:a' } }), [A, B]);
  await page.waitForFunction(() => window.__disha.dir?.status === 'ready', null, { timeout: 60000 });
  const other = await page.evaluate(() => { const d = window.__disha.dir, r = d.routes[1] || d.routes[0]; d.waypoints[0].isMe = true; window.__disha.startNavigation(); return { n: d.routes.length, coords: r.coords.filter((_, i, a) => i < 220) }; });
  say('another road to drive', { routes: other.n, points: other.coords.length });
  const first = await page.evaluate(() => window.__disha.navigator.route.id), changes = []; let last = first, d = 0, i = 0;
  const pos = [...other.coords[0]];
  for (let n = 0; n < 150 && i + 1 < other.coords.length; n++) { // about 13 m a second
    let left = 13; while (left > 0 && i + 1 < other.coords.length) { const q = other.coords[i + 1], dx = (q[0] - pos[0]) * 99300, dy = (q[1] - pos[1]) * 111320, L = Math.hypot(dx, dy); if (L <= left) { pos[0] = q[0]; pos[1] = q[1]; i++; left -= L; } else { pos[0] += (dx * left) / L / 99300; pos[1] += (dy * left) / L / 111320; left = 0; } }
    gps(pos, 25); d += 13; await nap(850);
    const st = await page.evaluate(() => { const v = window.__disha.navigator; return { id: v.route.id, by: v.route.provider, strayed: v.strayed, off: v.state?.offRoute, notice: v.ui.notice.hidden ? '' : v.ui.notice.textContent, top: v.ui.dist.textContent + ' ' + v.ui.street.textContent }; });
    if (st.id !== last) { changes.push({ at: d, ...st }); last = st.id; shot(`d-new-${changes.length}`); }
    if (n % 30 === 5) { console.log('  driving', d, JSON.stringify(st)); shot(`d-${n}`); }
  }
  say('new routes while driving', changes); say('at the end', pss());
  await page.evaluate(() => window.__disha.navigator.end()); await nap(1500);
  say('memory', { app: sh(`dumpsys meminfo ${PKG} | grep "TOTAL PSS"`).replace(/\s+/g, ' ') });
  cut = false; await airplane(false); await nap(15000);
  await device.close();
} catch (e) { note.error = String(e.stack || e); console.log(note.error); try { shot('failed'); } catch { /* no phone */ } }
try {
  const log = execFileSync('adb', ['logcat', '-d', '-b', 'main,system,crash,events', '-v', 'time'], { encoding: 'utf8', maxBuffer: 4e8, timeout: 30000 }).split('\n');
  fs.writeFileSync(path.join(out, 'logcat.txt'), log.filter((l) => /disha|chromium|FATAL|AndroidRuntime|am_(kill|crash|proc_died|anr|low_memory|finish)|lowmemorykiller|has died|Killing|Process .* exited|DEBUG  |libc  |WATCHDOG|airplane|ConnectivityService.*(CONNECTED|DISCONNECTED)/i.test(l)).slice(-1500).join('\n'));
} catch (e) { console.log('no logcat', String(e).slice(0, 200)); }
fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify(note, null, 1));
process.exit(0);
