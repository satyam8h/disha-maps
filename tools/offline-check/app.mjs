// Does a saved city really work without internet? Runs the real app in Chrome with its service worker:
// open it once, save an area, cut the connection, close the browser, start again and look at places in
// that area that were never opened. The same without a saved area, to compare.
//   node app.mjs <out folder> <area>
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';
import { boxTiles, AREAS } from './areas.mjs';

const [, , out, area] = process.argv;
const PLACES = {
  Ajmer: { start: [26.4499, 74.6399, 12], look: { 'bazaar-close': [26.4563, 74.6282, 16], 'lake': [26.4748, 74.6272, 14.5], 'whole-city': [26.455, 74.64, 13] } },
  Jaipur: { start: [28.6139, 77.2090, 12], look: { 'whole-city': [26.905, 75.80, 12.4], 'old-city-close': [26.9239, 75.8267, 16], 'vaishali-nagar': [26.9110, 75.7430, 15.2], 'amber': [26.9855, 75.8513, 14.6] } },
}[area];
const box = AREAS[area];
const ROOT = path.resolve(import.meta.dirname, '../..');

// ---- the app, with the two small changes the real thing would need ----
const app = fs.mkdtempSync(path.join(os.tmpdir(), 'app-'));
for (const f of ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'world', 'globe']) if (fs.existsSync(path.join(ROOT, f))) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true });
const change = (file, from, to) => { const p = path.join(app, file), s = fs.readFileSync(p, 'utf8'); if (s.split(from).length !== 2) throw new Error(`${file}: "${from.slice(0, 50)}" is there ${s.split(from).length - 1} times`); fs.writeFileSync(p, s.replace(from, () => to)); };
change('js/pwa.js', "location.protocol === 'https:'", 'true'); // the worker also runs on this test address
change('sw.js', '    if (hit) used.add(key);\n    return hit;', '    if (hit) { used.add(key); return hit; }\n    for (const name of (await caches.keys()).filter((n) => n.startsWith(\'area-\'))) { const own = await (await caches.open(name)).match(key); if (own) return own; }\n    return undefined;');
change('sw.js', "  if (request.method !== 'GET') return;\n", "  if (request.method !== 'GET' || request.cache === 'reload') return;\n"); // a download for an area goes past the worker
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
const site = http.createServer((req, res) => {
  let f = path.join(app, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (f.endsWith('/')) f += 'index.html';
  if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
}).listen(8099);

// ---- the internet connection of the browser, which can be cut and which counts ----
let cut = false;
const sockets = new Set(), used = {}, refused = {};
const cable = http.createServer((req, res) => {
  if (cut) { refused[new URL(req.url).host] = (refused[new URL(req.url).host] || 0) + 1; req.socket.destroy(); return; }
  const u = new URL(req.url);
  const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => res.destroy());
  req.pipe(up);
}).listen(8098);
cable.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); });
cable.on('connect', (req, down, head) => {
  const [host, port] = req.url.split(':');
  if (cut) { refused[host] = (refused[host] || 0) + 1; down.destroy(); return; }
  const up = net.connect(+port || 443, host, () => { down.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(down); down.pipe(up); });
  up.on('data', (d) => { used[host] = (used[host] || 0) + d.length; });
  up.on('error', () => down.destroy()); down.on('error', () => up.destroy()); down.on('close', () => up.destroy()); up.on('close', () => down.destroy());
  sockets.add(up); up.on('close', () => sockets.delete(up));
});
const cutTheCable = () => { cut = true; for (const s of sockets) s.destroy(); };

const profile = (name) => path.join(os.tmpdir(), `profile-${name}-${process.pid}`);
const browser = (name) => chromium.launchPersistentContext(profile(name), {
  executablePath: '/usr/bin/google-chrome', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata', hasTouch: true,
  args: ['--proxy-server=http://127.0.0.1:8098', '--proxy-bypass-list=<-loopback>', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--user-agent=Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 DishaMaps-offline-check/1 (+https://github.com/satyam8h/disha-maps)'],
});
const at = ([lat, lon, z]) => `http://localhost:8099/?ll=${lat},${lon}&z=${z}`;
const settled = (page, ms = 20000) => page.evaluate((limit) => new Promise((done) => {
  const t0 = performance.now();
  const wait = () => { const map = window.__disha?.map?.map; if (map?.loaded?.() && map.areTilesLoaded?.()) done(Math.round(performance.now() - t0)); else if (performance.now() - t0 > limit) done(-1); else setTimeout(wait, 100); };
  wait();
}), ms);
const errors = [];

async function firstDay(name, save) {
  const context = await browser(name);
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`  [${name}] ${m.type()}: ${m.text().slice(0, 200)}`); });
  await page.goto(at(PLACES.start));
  try { await page.waitForFunction(() => window.__disha?.map?.map, null, { timeout: +process.env.PATIENCE || 60000 }); } catch (e) {
    await page.screenshot({ path: path.join(out, `${name}-did-not-start.png`) });
    console.log('did not start:', await page.evaluate(() => `${location.href} | ${document.body.innerText.slice(0, 300)} | worker ${!!navigator.serviceWorker?.controller}`));
    throw e;
  }
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
  console.log(name, 'first day: map ready after', await settled(page, 60000), 'ms');
  await page.waitForTimeout(3000);
  let result = null;
  if (save) {
    const before = { ...used };
    result = await page.evaluate(async ({ todo, store }) => {
      const meta = await (await fetch('https://tiles.openfreemap.org/planet')).json();
      const version = meta.tiles[0].match(/planet\/([^/]+)\//)[1];
      const start = (await navigator.storage.estimate()).usage;
      const cache = await caches.open(store);
      const gzip = async (b) => (await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).byteLength;
      let next = 0, plain = 0, packed = 0, empty = 0, most = 0;
      const failed = [];
      const t0 = performance.now();
      const worker = async () => {
        while (next < todo.length) {
          const [z, x, y] = todo[next++];
          const url = meta.tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y);
          const res = await fetch(url, { cache: 'reload' }).catch((e) => ({ ok: false, status: String(e) }));
          if (!res.ok) { failed.push(`${z}/${x}/${y} ${res.status}`); continue; }
          const body = await res.arrayBuffer();
          if (!body.byteLength) empty++;
          plain += body.byteLength; most = Math.max(most, body.byteLength); packed += await gzip(body);
          await cache.put(`https://tiles.openfreemap.org/planet/${z}/${x}/${y}.pbf`, new Response(body, { headers: { 'content-type': 'application/x-protobuf', 'x-disha-map': version } }));
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]); // at most 4 at a time: OpenFreeMap's rule
      const seconds = (performance.now() - t0) / 1000;
      return { version, tiles: todo.length, failed, empty, seconds: +seconds.toFixed(1), unpackedMB: +(plain / 1e6).toFixed(2), packedMB: +(packed / 1e6).toFixed(2), biggestUnpackedKB: Math.round(most / 1000), phoneStorageMB: +(((await navigator.storage.estimate()).usage - start) / 1e6).toFixed(2), persisted: await navigator.storage.persisted(), couldPersist: await navigator.storage.persist(), maxStorageGB: Math.round((await navigator.storage.estimate()).quota / 1e9) };
    }, { todo: boxTiles(box), store: `area-${area.toLowerCase()}` });
    result.networkMB = +(((used['tiles.openfreemap.org'] || 0) - (before['tiles.openfreemap.org'] || 0)) / 1e6).toFixed(2);
    console.log('saved', JSON.stringify(result));
    // Which letters does the map ask for? Look at a few places in both languages while there is internet.
    result.letters = await page.evaluate(async () => { const c = await caches.open('disha-look-1'), out = {}; for (const r of await c.keys()) out[decodeURIComponent(r.url.replace('https://tiles.openfreemap.org/', ''))] = (await (await c.match(r)).arrayBuffer()).byteLength; return out; });
    // What could be searched without internet: read the names out of the saved tiles.
    const tiles = await page.evaluate(async (store) => {
      const cache = await caches.open(store), all = [];
      for (const r of await cache.keys()) { const id = r.url.match(/(\d+)\/(\d+)\/(\d+)\.pbf/).slice(1).map(Number); if (id[0] !== 14) continue; const b = new Uint8Array(await (await cache.match(r)).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); all.push([id, btoa(s)]); }
      return all;
    }, `area-${area.toLowerCase()}`);
    result.search = names(tiles.map(([id, b]) => [id, Buffer.from(b, 'base64')]), await import('./mvt.mjs'));
    console.log('search', JSON.stringify(result.search));
  }
  await context.close();
  return result;
}

function names(tiles, { readTile, tagsOf, pointsOf, lonLat }) {
  const t0 = performance.now();
  const seen = new Map(), counts = {}, roads = { pieces: 0, points: 0, oneway: 0, classes: {} };
  for (const [id, bytes] of tiles) {
    const layers = readTile(new Uint8Array(bytes));
    for (const [name, layer] of Object.entries(layers)) {
      if (name === 'transportation') for (const thing of layer.things) { if (thing.type !== 2) continue; const t = tagsOf(layer, thing); roads.pieces++; roads.points += pointsOf(thing).length; if (t.oneway) roads.oneway++; roads.classes[t.class] = (roads.classes[t.class] || 0) + 1; }
      if (!['poi', 'place', 'transportation_name', 'water_name', 'park', 'aerodrome_label', 'mountain_peak', 'housenumber'].includes(name)) continue;
      for (const thing of layer.things) {
        const t = tagsOf(layer, thing), label = t.name || t.housenumber;
        if (!label) continue;
        const pts = pointsOf(thing), [lon, lat] = lonLat(id, layer.extent, pts[Math.floor(pts.length / 2)] || [0, 0]);
        const round = name === 'transportation_name' ? 50 : 2000; // one entry for a street per 2 km
        const key = `${name}|${label}|${Math.round(lat * round)}|${Math.round(lon * round)}`;
        if (seen.has(key)) continue;
        seen.set(key, [label, t['name:en'] || t['name:latin'] || '', name, t.subclass || t.class || '', +lat.toFixed(5), +lon.toFixed(5)]);
        counts[name] = (counts[name] || 0) + 1;
      }
    }
  }
  const list = JSON.stringify([...seen.values()]);
  const some = [...seen.values()].filter((v) => v[2] === 'poi').slice(0, 400).filter((v, i) => i % 40 === 0).map((v) => `${v[0]} (${v[3]})`);
  return { readMs: Math.round(performance.now() - t0), names: seen.size, counts, listKB: Math.round(list.length / 1000), listPackedKB: Math.round(zlib.gzipSync(list).length / 1000), some, roads };
}

/** A new version of the app arrives, as after every change: are the saved tiles still there afterwards? */
async function updateDay(name) {
  const before = fs.readFileSync(path.join(app, 'sw.js'), 'utf8');
  fs.writeFileSync(path.join(app, 'sw.js'), before.replace(/const VERSION = '[^']*';/, "const VERSION = 'hnextversion';"));
  const context = await browser(name);
  const page = context.pages()[0] || await context.newPage();
  const count = () => page.evaluate(async () => { const out = {}; for (const n of await caches.keys()) out[n] = (await (await caches.open(n)).keys()).length; return out; });
  await page.goto('http://localhost:8099/');
  await page.waitForFunction(async () => (await caches.keys()).includes('disha-shell-hnextversion'), null, { timeout: 60000 });
  await page.waitForTimeout(6000);
  await page.reload();
  await page.waitForTimeout(3000);
  const kept = await count();
  // How quick is a saved tile, compared with one from the internet?
  const speed = await page.evaluate(async (store) => {
    const urls = (await (await caches.open(store)).keys()).map((r) => r.url).filter((u) => /\/14\//.test(u)).slice(0, 40);
    const meta = await (await fetch('https://tiles.openfreemap.org/planet')).json();
    const t = performance.now();
    for (const u of urls) { const [, z, x, y] = u.match(/(\d+)\/(\d+)\/(\d+)\.pbf/); await (await fetch(meta.tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y))).arrayBuffer(); }
    return { tiles: urls.length, msEach: +((performance.now() - t) / urls.length).toFixed(1) };
  }, `area-${area.toLowerCase()}`);
  console.log(name, 'after an app update:', JSON.stringify({ kept, speed }));
  await context.close();
  return { kept, speed };
}

async function nextDay(name) {
  const context = await browser(name);
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name} offline: ${e}`));
  const seen = {};
  const t0 = Date.now();
  await page.goto('http://localhost:8099/', { waitUntil: 'commit', timeout: 30000 }).catch((e) => errors.push(`${name}: ${e.message.split('\n')[0]}`));
  const started = await page.waitForFunction(() => window.__disha?.map?.map, null, { timeout: 30000 }).then(() => Date.now() - t0, () => null);
  console.log(name, 'started without internet after', started, 'ms');
  if (started === null) { await page.screenshot({ path: path.join(out, `${name}-did-not-start-offline.png`) }); await context.close(); return { started: false }; }
  await settled(page, 15000);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(out, `${name}-0-start.png`) });
  for (const [place, view] of Object.entries(PLACES.look)) {
    await page.evaluate(([lat, lon, zoom]) => window.__disha.map.map.jumpTo({ center: [lon, lat], zoom }), view);
    const ready = await settled(page, 15000);
    await page.waitForTimeout(2500);
    seen[place] = { startedMs: started, readyMs: ready, ...(await page.evaluate(async () => {
      const map = window.__disha.map.map, tiles = await import('/js/tiles.js');
      const drawn = map.queryRenderedFeatures();
      const of = (type) => drawn.filter((f) => f.layer.type === type && f.source === 'openmaptiles');
      return { gap: tiles.hasGap(map, 'openmaptiles'), sharp: tiles.isReady(map, 'openmaptiles') && !tiles.hasGap(map, 'openmaptiles'), lines: of('line').length, labels: new Set(of('symbol').map((f) => f.properties.name).filter(Boolean)).size, buildings: of('fill-extrusion').length + of('fill').filter((f) => /building/.test(f.layer.id)).length, zooms: [...new Set(map.style.tileManagers.openmaptiles?._inViewTiles?.getAllTiles?.().filter((t) => t.hasData()).map((t) => t.tileID.canonical.z))].sort((a, b) => a - b) };
    })) };
    await page.screenshot({ path: path.join(out, `${name}-${place}.png`) });
    console.log(name, 'without internet,', place, JSON.stringify(seen[place]));
  }
  await context.close();
  return seen;
}

const result = { area, box };
try {
  result.saved = await firstDay('saved', true);
  await firstDay('plain', false);
  result.update = await updateDay('saved');
  result.used = Object.fromEntries(Object.entries(used).map(([h, n]) => [h, +(n / 1e6).toFixed(2)]));
  cutTheCable();
  result.offlineWithArea = await nextDay('saved');
  result.refusedWithArea = { ...refused };
  result.offlineWithoutArea = await nextDay('plain');
} catch (e) { result.error = String(e.stack || e); console.log(result.error); }
result.errors = errors;
fs.writeFileSync(path.join(out, `app-${area.toLowerCase()}.json`), JSON.stringify(result, null, 1));
site.close(); cable.close();
setTimeout(() => process.exit(0), 500);
