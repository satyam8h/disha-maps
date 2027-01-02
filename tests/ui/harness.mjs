// Browser test harness: serves the repo over http, replaces MapLibre with the stub and every
// online service with fixtures, and gives scenarios a page plus an error log.
//
//   node tests/ui/smoke.mjs            (needs Playwright and Chrome; set CHROME_PATH if needed)

import { makeTile } from '../fixtures/tile.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as fx from './fixtures.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** A map tile as a download gets it: with the names of `state.names` that are in it, or just bytes. */
function tileBody(url, state) {
  const [, z, x, y] = url.pathname.match(/\/(\d+)\/(\d+)\/(\d+)\.pbf$/) || [];
  return state.names && z ? Buffer.from(makeTile(state.names, [+z, +x, +y])) : Buffer.alloc(20000, 1);
}

export const ROOT = path.resolve(HERE, '../..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

export function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

export async function launch() {
  let pw;
  try { pw = await import('playwright'); } catch { pw = createRequire('/opt/npm-tools/')('playwright'); }
  const chromium = pw.chromium || pw.default?.chromium;
  return chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
}

const STUB_JS = fs.readFileSync(path.join(HERE, 'stub-maplibre.js'), 'utf8');
const STUB_MODULE = `window.__stubEngine = 'new';\n${STUB_JS}\nexport const { Map, Marker, LngLat, LngLatBounds, setWorkerUrl, getVersion } = window.maplibregl;\ndelete window.maplibregl;`;
const MAPLIBRE_CSS = '.maplibregl-map{overflow:hidden;position:relative}.maplibregl-canvas-container{position:absolute;inset:0}.maplibregl-canvas{position:absolute;left:0;top:0}.maplibregl-marker{position:absolute;top:0;left:0;will-change:transform}';

// Instruction speech is recorded instead of played.
const INIT_SCRIPT = `
  window.__spoken = [];
  try {
    const s = window.speechSynthesis;
    if (s) {
      s.speak = (u) => { window.__spoken.push(u.text); setTimeout(() => { try { u.onend && u.onend(new Event('end')); } catch (e) {} }, 5); };
      s.cancel = () => {};
      s.getVoices = () => [];
    }
  } catch (e) {}
`;

export function newState() {
  return { requests: [], fail: {}, delay: 0 };
}

async function installMocks(context, state) {
  await context.route((u) => !/^(127\.0\.0\.1|localhost)$/.test(u.hostname), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const host = url.hostname;
    state.requests.push(`${req.method()} ${host}${url.pathname}`);
    const cors = { 'access-control-allow-origin': '*' };
    const json = (obj, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(obj) });
    const fail = (key) => state.fail[key] && state.fail[key] > 0 && (state.fail[key]--, true);
    if (state.delay) await new Promise((r) => setTimeout(r, state.delay));

    if (/jsdelivr|unpkg/.test(host) && url.pathname.includes('/hls.js@')) return fail('hlsjs') ? route.abort() : route.fulfill({ contentType: 'text/javascript', headers: cors, body: fx.FAKE_HLS });
    // The map library: the current version is a module and its worker, the old one a plain script.
    if (/jsdelivr|unpkg/.test(host) && /\.m?js$/.test(url.pathname)) {
      const now = url.pathname.endsWith('.mjs');
      if (fail('maplib') || fail(host) || (now && fail('maplibNew'))) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', headers: cors, body: !now ? `window.__stubEngine = 'old';\n${STUB_JS}` : url.pathname.endsWith('-worker.mjs') ? '/* worker */' : STUB_MODULE });
    }
    // Disha Live: the camera catalogue site and the cameras themselves
    if (host === 'satyam8h.github.io' && url.pathname.startsWith('/disha-live-data/v1/')) {
      if (fail('live')) return json({ error: 'down' }, 503);
      const rest = url.pathname.slice('/disha-live-data/v1/'.length);
      if (rest === 'index.json') return json(fx.liveIndex());
      if (rest === 'world.json') return state.noWorld ? json({ error: 'not found' }, 404) : json({ build: 'test1', cameras: fx.worldList() });
      const m = /^tiles\/(\d+_\d+)\.json$/.exec(rest);
      const cams = m && fx.liveCameras()[m[1]];
      return cams ? json({ build: 'test1', cell: m[1], cameras: cams }) : json({ error: 'not found' }, 404);
    }
    if (host.startsWith('disha-onair.')) return state.onAirDown ? json({ error: 'limit' }, 503) : json(state.onAir || fx.onAir());
    if (host === 'cams.example' && url.pathname.endsWith('.mp4')) return route.fulfill({ status: 404, body: 'gone' });
    if (host === 'stream.example') return route.fulfill({ status: 404, headers: cors, body: '' });
    if (host === 'www.youtube-nocookie.com') return route.fulfill({ contentType: 'text/html', body: fx.FAKE_YOUTUBE }); // answers like YouTube's player
    if (/jsdelivr|unpkg/.test(host) && url.pathname.endsWith('.css')) return route.fulfill({ contentType: 'text/css', body: MAPLIBRE_CSS });
    if (host === 'tiles.openfreemap.org') {
      if (/^\/(planet\/|fonts\/|sprites\/)/.test(url.pathname)) { // tiles, letters and icons: only a map that is being saved asks for these here
        if (state.tileDelay) await new Promise((r) => setTimeout(r, state.tileDelay));
        if (state.tilesDown) return route.abort().catch(() => {});
        return route.fulfill({ contentType: 'application/x-protobuf', headers: cors, body: tileBody(url, state) }).catch(() => {});
      }
      if (url.pathname === '/planet') return json({ tiles: ['https://tiles.openfreemap.org/planet/20261220_080001_pt/{z}/{x}/{y}.pbf'], maxzoom: 14 });
      return fail('style') ? route.fulfill({ status: 503, body: 'down' }) : json(fx.LIBERTY_STYLE());
    }
    if (host === 'photon.komoot.io') {
      if (fail('photon')) return json({ message: 'boom' }, 500);
      return url.pathname.startsWith('/api') ? json(fx.photon(url)) : json(fx.photonNear(url));
    }
    if (host === 'nominatim.openstreetmap.org') {
      if (fail('nominatim')) return json({ error: 'down' }, 500);
      return url.pathname.startsWith('/reverse') ? json(fx.nominatimReverse(url)) : json([]);
    }
    if (host === 'valhalla1.openstreetmap.de') {
      if (fail('valhalla')) return json({ error: 'down' }, 500);
      if (url.pathname === '/route') { const out = fx.valhallaRoute(url); return out && out.__status ? json(out.body, out.__status) : json(out); }
      if (url.pathname === '/isochrone') return json(fx.valhallaIsochrone(url));
    }
    // Closed roads and road works: a relay that doesn't have them yet, unless a test sets some.
    if (host === 'disha-traffic.sellerscalpel.workers.dev' && url.pathname.startsWith('/alert')) {
      if (!state.closures) return route.fulfill({ status: 404, headers: cors, body: 'Not found' });
      const m = /^\/alerts\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url.pathname);
      if (m) return route.fulfill({ contentType: 'application/x-protobuf', headers: cors, body: fx.alertPiece(state.closures, +m[1], +m[2], +m[3]) });
      return json({ incidents: [{ properties: { startTime: new Date(Date.now() - 200 * 864e5).toISOString(), from: 'First Road', to: 'Second Road' } }] });
    }
    if (host === 'disha-traffic.sellerscalpel.workers.dev' && url.pathname === '/times') {
      state.asked = [...(state.asked || []), JSON.parse(req.postData())];
      if (!state.traffic) return route.fulfill({ status: 404, headers: cors, body: 'Not found' }); // a relay that can't do this yet
      return json(fx.trafficTimes(req.postData(), state.traffic));
    }
    if (host === 'api.open-meteo.com') return fail('weather') ? json({ error: true }, 500) : json(fx.openMeteoForecast(url));
    if (host === 'air-quality-api.open-meteo.com') return fail('weather') ? json({ error: true }, 500) : json(fx.openMeteoAir(url));
    // Railway crossings, tolls and breakers: none by default.
    if (/\/v1\/alerts\//.test(url.pathname)) { const out = state.alerts?.(url.pathname.split('/alerts/')[1]); return out ? json(out) : json({}, 404); }
    // Our own places: not there by default, so the tests also cover the services behind them.
    if (url.pathname.startsWith('/disha-live-data/places/v1/')) { const out = state.ownPlaces?.(url.pathname.split('/v1/')[1]); return out ? json(out) : json({}, 404); }
    // Places from other open lists (js/moreplaces.js): none by default.
    if (url.pathname.includes('/more/v2/')) {
      const out = state.morePlaces?.(url.pathname.split('/more/v2/')[1].replace(/\.gz$/, ''));
      if (!out) return json({}, 404);
      return url.pathname.endsWith('.gz') ? route.fulfill({ contentType: 'application/gzip', headers: cors, body: gzipSync(JSON.stringify(out)) }) : json(out);
    }
    // "Is this place here?": what others agree on (nothing by default), and the server that takes the answers.
    if (url.pathname === '/disha-live-data/answers.json') return state.others ? json({ v: 1, built: 'x', gone: [], doubt: [], here: [], moved: {}, ...state.others }) : json({}, 404);
    if (host === 'disha-answers.sellerscalpel.workers.dev') { if (fail('answers')) return json({}, 503); (state.told ||= []).push(JSON.parse(req.postData())); return json({ ok: true }); }
    // "Add a missing place": the server that takes them, and what was let through (nothing by default).
    if (host.startsWith('disha-places')) {
      if (url.pathname === '/added') return json({ v: 1, built: 'x', p: state.added || [], h: state.saidHours || {} });
      if (fail('places')) return json({}, 503);
      const q = JSON.parse(req.postData());
      (state.sent ||= []).push([url.pathname, q]);
      return url.pathname === '/mine' ? json({ v: 1, p: state.mine || {}, helper: !!state.helper }) : json(state.placesSay || { ok: true }, state.placesSay?.status || 200);
    }
    if (/overpass/.test(host)) {
      if (fail('overpass')) return json({ error: 'busy' }, 429);
      return json(fx.overpass(req.postData() || ''));
    }
    // More photos (js/photos.js): none by default.
    if (/disha-live-data\/videos/.test(url.pathname)) return json(state.videos || { at: '2000-01-01', by: {}, places: [] });
    if (/youtube-nocookie/.test(host) && state.videos) return route.fulfill({ contentType: 'text/html', body: '<body style="background:#234;color:#fff">player' });
    if (/disha-street/.test(host)) return json({ photos: (url.pathname.startsWith('/own/') ? state.ownPhotos : state.street) || [] });
    if (state.wiki && /wikipedia|wikidata|wikimedia/.test(host) && !url.pathname.includes('/page/summary/') && !/\.(png|jpe?g|webp)$/i.test(url.pathname)) { const out = state.wiki(url); if (out) return json(out); }
    if (/wikipedia\.org$/.test(host)) return url.pathname.includes('/page/summary/') ? json(fx.wikipediaSummary(url.pathname.split('/page/summary/')[1])) : json({}, 404);
    if (/wikidata|wikimedia/.test(host) && !/\.(png|jpe?g|webp)$/i.test(url.pathname)) return json({ entities: {}, query: { pages: {} } });
    if (/\.(png|jpe?g|webp)$/i.test(url.pathname) || /upload\.wikimedia/.test(host)) return route.fulfill({ contentType: 'image/png', body: fx.PNG });
    return route.fulfill({ status: 204, headers: cors, body: '' });
  });
}

export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
export const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };

/** A fresh browser context + page with mocks and an error collector. `route` may answer some requests in its own way. */
export async function open(browser, base, { init = '', seedView = true, device = PHONE, state = newState(), path: p = '/', colorScheme = 'light', geolocation = { latitude: fx.CENTER.lat, longitude: fx.CENTER.lon, accuracy: 12 }, permissions = ['geolocation'], locale = 'en-IN', route } = {}) {
  const context = await browser.newContext({ ...device, locale, timezoneId: 'Asia/Kolkata', colorScheme, geolocation, permissions });
  await context.addInitScript(INIT_SCRIPT);
  if (init) await context.addInitScript(init);
  // A returning person has a recent saved view, so the app keeps it instead of flying to their
  // location. Most tests rely on that starting camera; pass seedView: false to test a first run.
  if (seedView) {
    await context.addInitScript(`try { if (!localStorage.getItem('disha:lastview')) localStorage.setItem('disha:lastview', JSON.stringify({ center: [78.9629, 22.5937], zoom: 4.4, ts: Date.now() })); } catch (e) {}`);
  }
  await installMocks(context, state);
  await route?.(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${(e.stack || '').split('\n').slice(0, 4).join('\n')}`));
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' || t === 'warning') {
      const text = m.text();
      if (/Failed to load resource/.test(text)) return;
      errors.push(`console.${t}: ${text}`);
    }
  });
  await page.goto(base + p, { waitUntil: 'domcontentloaded' });
  return { page, context, errors, state };
}

export async function waitBoot(page) {
  await page.waitForFunction(() => !document.getElementById('boot') || document.getElementById('boot').classList.contains('done'), null, { timeout: 8000 });
  await page.waitForFunction(() => window.__stub && window.__stub.maps.length > 0, null, { timeout: 8000 });
}
