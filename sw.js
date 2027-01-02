// Disha's service worker: makes the app open fast and a little offline.
//
// - The app itself (HTML, CSS, JS, icons) is saved as one versioned set and served from that
//   copy straight away, with no network wait. VERSION below is a hash of those files
//   (tools/stamp-sw.mjs writes it), so a changed app means a changed sw.js: the phone notices,
//   saves the whole new set in the background, and uses it from the next open.
// - The map library from the CDN is kept, since it never changes for a given version.
// - Map tiles, letters and the style you have already looked at are kept too (up to a limit), so
//   places you viewed recently draw at once, and also offline. App updates keep them, and so does a
//   new version of the map data: see mapTile().
// - Maps that someone saved for use without internet (js/offline.js) are in stores of their own, named
//   "area-…". They are read here for what is nowhere else, never written, and never tidied away.
// - The small picture of the world in world/, the map's letters in fonts/ and the coarsest ground in land/ are saved
//   for good, and app updates keep them. Closer ground is kept like the map tiles.
// - The pictures of the globe view in globe/ are saved when the globe is first switched on.
// - A map tile the map no longer wants (it moved on) stops downloading: see mapTile().
// - Satellite pictures are left to the browser. Esri allows only its normal, temporary caching.
// - Search, routing, place details and everything else always go to the network. Nothing like
//   that is ever stored.

const VERSION = 'h737c920374';
const SHELL = `disha-shell-${VERSION}`;
// Everything below has a name of its own instead of VERSION, so an app update keeps it.
const MAPFILES = 'disha-map-6.23.1'; // the map library: change it together with MAPLIBRE
const TILES = 'disha-tiles-1'; // the normal map
const LOOK = 'disha-look-1'; // its style, description, letters and icons
const EXTRA = 'disha-extra-1'; // heights and railway lines
const LAND = 'disha-land-1'; // the ground close by, from land/, and the village roads, from roads/. Raise the number when the tiles change
const MOST = { [TILES]: 700, [LOOK]: 300, [EXTRA]: 300, [LAND]: 500 }; // files; the ones not used for longest go first
// The world picture, sea shape, borders and names from world/, the letters, and the ground from far away. Raise the number when the files change.
const WORLD = 'disha-world-1';
// The planet of the globe view, from globe/. Raise the number when the files change.
const GLOBE = 'disha-globe-1';
const range = (n) => [...Array(n).keys()];
const WORLD_FILES = [...['borders', 'curves', 'places', 'states'].map((n) => `world/${n}.json`), 'land/index.json', 'roads/index.json', ...['latin-m', 'latin-s', 'latin-b', 'dev-m'].map((n) => `fonts/anek/${n}.woff2`),
  ...[['world/sat', 2, 'webp'], ['world/sea', 1, 'pbf'], ['land', 2, 'pbf']].flatMap(([dir, maxzoom, ext]) => range(maxzoom + 1).flatMap((z) => range(2 ** z)
  .flatMap((x) => range(2 ** z).map((y) => `${dir}/${z}/${x}/${y}.${ext}`))))];

// Keep in step with the real files: tests/pwa.test.js fails if this list goes stale.
const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/main.js', 'js/app.js', 'js/pwa.js', 'js/updates.js', 'js/config.js', 'js/net.js', 'js/geo.js', 'js/format.js', 'js/olc.js', 'js/digipin.js',
  'js/openinghours.js', 'js/kinds.js', 'js/mapstyle.js', 'js/looks.js', 'js/letters.js', 'js/land.js', 'js/village.js', 'js/houses.js', 'js/planet.js', 'js/tiles.js', 'js/traffic.js', 'js/livetimes.js', 'js/roadalerts.js', 'js/closures.js', 'js/ui/closures.js', 'js/offline.js', 'js/phoneplaces.js', 'js/tilenames.js', 'js/onphone.js', 'js/phoneroutes.js', 'js/roadworker.js', 'js/roadnet.js', 'js/roadrules.js', 'js/roadfind.js', 'js/roadsteps.js', 'js/mainroads.js', 'js/mainfile.js', 'js/savedtrip.js', 'js/connection.js', 'js/map.js', 'js/geoloc.js', 'js/storage.js',
  'js/search.js', 'js/areas.js', 'js/nearby.js', 'js/ownplaces.js', 'js/moreplaces.js', 'js/standout.js', 'js/added.js', 'js/placerules.js', 'js/twins.js', 'js/farnames.js', 'js/answers.js', 'js/fold.js', 'js/scripts.js', 'js/squares.js', 'js/places.js', 'js/photos.js', 'js/videos.js', 'js/parking.js', 'js/weather.js', 'js/startview.js',
  'js/perf.js', 'js/voicesearch.js', 'js/trip.js', 'js/i18n.js', 'js/i18n-hi.js', 'js/instructions.js', 'js/routing.js', 'js/routelock.js', 'js/roadchoice.js', 'js/roadtip.js', 'js/plainmap.js', 'js/navigation.js',
  'js/ui/dom.js', 'js/ui/icons.js', 'js/ui/sheet.js', 'js/ui/router.js', 'js/ui/parts.js', 'js/ui/sunbar.js', 'js/ui/dialogs.js',
  'js/ui/voice.js', 'js/ui/search-ui.js', 'js/ui/nav.js', 'js/ui/weather.js', 'js/ui/morelayer.js', 'js/ui/photorow.js',
  'js/ui/views/explore.js', 'js/ui/views/results.js', 'js/ui/views/place.js', 'js/ui/views/directions.js', 'js/ui/views/tip.js', 'js/ui/views/mark.js', 'js/ui/views/add.js', 'js/ui/hoursform.js',
  'js/ui/views/saved.js', 'js/ui/views/offline.js', 'js/ui/views/settings.js', 'js/ui/views/layers.js',
  'js/live/data.js', 'js/live/at.js', 'js/live/keep.js', 'js/live/catalog.js', 'js/live/layer.js', 'js/live/player.js', 'js/live/youtube.js', 'js/live/onair.js', 'js/live/world.js', 'js/live/index.js',
  'js/ui/views/live.js', 'js/ui/views/camera.js', 'js/ui/views/onair.js', 'js/ui/views/worldlive.js',
];

// The old version for phones that cannot run this one (see index.html) is saved when it is asked for.
const MAPLIBRE = [
  'https://cdn.jsdelivr.net/npm/maplibre-gl@6.23.1/dist/maplibre-gl.mjs',
  'https://cdn.jsdelivr.net/npm/maplibre-gl@6.23.1/dist/maplibre-gl-worker.mjs',
  'https://cdn.jsdelivr.net/npm/maplibre-gl@6.23.1/dist/maplibre-gl.css',
];

const TILE_HOSTS = new Set(['tiles.openfreemap.org', 's3.amazonaws.com', 'tiles.openrailwaymap.org', 'a.tiles.openrailwaymap.org', 'b.tiles.openrailwaymap.org', 'c.tiles.openrailwaymap.org', 'elevation-tiles-prod.s3.amazonaws.com']);
const LIB_HOSTS = new Set(['cdn.jsdelivr.net', 'unpkg.com']);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    // `reload` skips the browser's own HTTP cache, so the saved set is never a mix of old and new.
    await Promise.all(APP_FILES.map(async (f) => {
      const res = await fetch(new Request(f, { cache: 'reload' }));
      if (!res.ok) throw new Error(`Could not save ${f}`);
      await shell.put(f, res);
    }));
    // This app needs this map library. If it cannot be had now, the phone stays with the version of
    // the app that it has, which works, and tries again another time.
    const libs = await caches.open(MAPFILES);
    await Promise.all(MAPLIBRE.map(async (u) => libs.put(u, await library(u))));
    // The world is best effort: a file that is missing now is saved the first time the map asks for it.
    const world = await caches.open(WORLD);
    await Promise.allSettled(WORLD_FILES.map(async (f) => { if (!(await world.match(f))) await world.add(f); }));
    await bringAlong().catch(() => {});
    await self.skipWaiting();
  })());
});

/** A file of the map library: what an earlier version saved, or else from the first CDN that answers. */
async function library(address) {
  const saved = await caches.match(address);
  if (saved) return saved;
  for (const from of [address, address.replace('cdn.jsdelivr.net/npm', 'unpkg.com')]) {
    try { const res = await fetch(from); if (res.ok) return res; } catch { /* try the other one */ }
  }
  throw new Error(`Could not save ${address}`);
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, MAPFILES, TILES, LOOK, EXTRA, LAND, WORLD, GLOBE]);
    for (const name of await caches.keys()) if (name.startsWith('disha-') && !keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

// ---- where things are saved ----

// A map tile is saved by its place alone, without the version of the map data that is in its
// address: that changes about once a week, and would make everything saved useless each time.
const MAP_VERSION = 'x-disha-map';
function homeOf(address) {
  const url = new URL(address);
  if (url.origin === self.location.origin) return { store: LAND, key: url.href };
  if (url.hostname !== 'tiles.openfreemap.org') return { store: EXTRA, key: url.href };
  const [, version, place] = url.pathname.match(/^\/planet\/([^/]+)\/(\d+\/\d+\/\d+\.pbf)$/) || [];
  return place ? { store: TILES, key: `${url.origin}/planet/${place}`, version } : { store: LOOK, key: url.href };
}

const used = new Set(); // saved files that were used again since the last tidy()
let tidyTimer = 0;
async function find({ store, key }) {
  clearTimeout(tidyTimer);
  tidyTimer = setTimeout(() => tidy().catch(() => {}), 5000); // when it is quiet: it reads a lot
  try {
    const hit = await (await caches.open(store)).match(key);
    if (hit) { used.add(key); return hit; }
    return store === EXTRA ? undefined : await inSavedMaps(key);
  } catch { return undefined; } // storage trouble: use the network
}

async function inSavedMaps(key) {
  const names = (await caches.keys()).filter((n) => n.startsWith('area-'));
  return (await Promise.all(names.map((cacheName) => caches.match(key, { cacheName })))).find(Boolean); // (all at once: someone may have saved many)
}

/** The headers without the ones about packing: what we hand on or save is unpacked already. */
function plain(from) {
  const headers = new Headers(from);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return headers;
}

async function save({ store, key, version }, body, from) {
  const headers = plain(from);
  if (version) headers.set(MAP_VERSION, version);
  try { await (await caches.open(store)).put(key, new Response(body, { headers })); } catch { await tidy(0.5).catch(() => {}); } // the phone is full: keep less
}

// Keeps each store within its limit. The oldest files are first in the list. The ones that are
// still in use are saved again, which puts them last, so places you often look at stay.
async function tidy(share = 1) {
  const recent = new Set(used);
  used.clear();
  for (const store of [TILES, LOOK, EXTRA, LAND]) {
    const cache = await caches.open(store);
    const keys = await cache.keys();
    const most = MOST[store] * share;
    if (keys.length <= most / 2) continue;
    const old = keys.slice(0, Math.ceil(keys.length / 2));
    for (const r of old.filter((k) => recent.has(k.url))) { const res = await cache.match(r); if (res) await cache.put(r, res); }
    const rest = [...old.filter((k) => !recent.has(k.url)), ...keys.slice(old.length)];
    for (const r of rest.slice(0, Math.max(0, keys.length - most))) await cache.delete(r);
  }
}

// Up to 23 December 2026 every app update started with an empty map store. Move what is in the
// last one of those to its new place. What was moved before the app was closed is not moved again.
async function bringAlong() {
  for (const name of (await caches.keys()).filter((n) => /^disha-tiles-h/.test(n))) {
    const from = await caches.open(name);
    for (const request of await from.keys()) {
      const home = homeOf(request.url);
      const there = await (await caches.open(home.store)).match(home.key);
      if (there && (there.headers.get(MAP_VERSION) || '') >= (home.version || '')) continue;
      const res = await from.match(request);
      if (res?.ok) await save(home, res.body, res.headers);
    }
  }
}

// The app's own files: the saved set first. Anything not in the set (rare) goes to the network.
async function appFile(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  return fetch(request);
}

// The ground: the coarse squares are saved for good, the others like map tiles.
async function landFile(event) { return (await (await caches.open(WORLD)).match(event.request)) || savedOnce(event); }

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

// Letters, icons and heights never change for a given address: the saved copy is always right.
async function savedOnce(event) {
  const home = homeOf(event.request.url);
  return (await find(home)) || download(event, home);
}

// These do change (the style, the description of the map data, railway lines): the saved copy at
// once, so the map opens without waiting, and a fresh one for next time. An old description still
// works: OpenFreeMap answers for a version it no longer has with the newest one.
async function savedThenFresh(event) {
  const home = homeOf(event.request.url);
  const hit = await find(home);
  const fresh = download(event, home);
  if (!hit) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return hit;
}

async function download(event, home) {
  const res = await fetch(event.request);
  if (res.ok) { const copy = res.clone(); event.waitUntil(save(home, copy.body, copy.headers)); }
  return res;
}

// A tile of the normal map: the saved copy, or else from the network. A saved copy from an older
// version of the map data is used as well, and replaced later: see renew().
// A download is handed over piece by piece, because only then do we notice that the map no longer
// wants it (it moved on), and can stop the download. Otherwise every tile that was only needed for
// a moment is downloaded to the end, and the ones that are needed now have to wait. Only complete
// tiles are saved.
async function mapTile(event) {
  const { request } = event;
  const home = homeOf(request.url);
  const hit = await find(home);
  if (hit) {
    if (isOld(hit.headers.get(MAP_VERSION), home)) { renewals.set(home.key, { request, home }); event.waitUntil(renew()); }
    return hit;
  }
  const stopper = new AbortController();
  downloads++;
  let finish;
  event.waitUntil(new Promise((resolve) => { finish = (work) => { if (finish) downloads--; finish = null; resolve(work); }; }));
  const end = (work) => finish?.(work);
  try {
    const res = await fetch(request, { signal: stopper.signal });
    if (!res.ok || !res.body) { end(); return res; }
    const reader = res.body.getReader();
    const parts = [];
    return new Response(new ReadableStream({
      async pull(out) {
        try {
          const { done, value } = await reader.read();
          if (!done) { parts.push(value); out.enqueue(value); return; }
          out.close();
          end(save(home, new Blob(parts), res.headers));
        } catch (e) { out.error(e); end(); }
      },
      cancel() { stopper.abort(); end(); },
    }), { headers: plain(res.headers) });
  } catch (e) { end(); throw e; }
}

// The version of the map data starts with its date. The sharp tiles are worth a new download with
// each version. The coarse ones hardly change in a week, and are the biggest: once a month.
const day = (version) => Date.parse(String(version).replace(/^(\d{4})(\d\d)(\d\d).*$/, '$1-$2-$3')) / 86400000 || 0;
function isOld(version, home) {
  const z = +home.key.match(/planet\/(\d+)/)[1];
  return day(home.version) - day(version) > (z < 12 ? 30 : 0);
}

// Replaces old saved tiles, one at a time, and only while the map is not waiting for anything.
const renewals = new Map();
let downloads = 0; // tiles on their way to the map
let renewing = false;
async function renew() {
  if (renewing) return;
  renewing = true;
  try {
    while (renewals.size) {
      do { await new Promise((r) => setTimeout(r, 1000)); } while (downloads);
      const [key, { request, home }] = renewals.entries().next().value;
      renewals.delete(key);
      const res = await fetch(request.url, { priority: 'low' });
      if (res.ok) await save(home, await res.blob(), res.headers);
    }
  } catch { renewals.clear(); } // no internet: next time
  renewing = false;
}

// The very first visit loads the map before this worker is there to save anything, so the page
// tells us afterwards what it has (js/pwa.js). It comes from the browser's own short-term cache.
self.addEventListener('message', (event) => {
  if (event.data?.ask === 'version') { event.ports?.[0]?.postMessage(VERSION); return; }
  const list = event.data?.keep;
  if (!Array.isArray(list)) return;
  event.waitUntil((async () => {
    for (const address of list) {
      if (!TILE_HOSTS.has(new URL(address).hostname)) continue;
      const home = homeOf(address);
      if (await find(home)) continue;
      const res = await fetch(address, { cache: 'force-cache' });
      if (res.ok) await save(home, await res.blob(), res.headers);
    }
  })().catch(() => {}));
});

const changes = (url) => url.hostname.endsWith('openrailwaymap.org') || /^\/(planet|styles\/[^/]+)$/.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.cache === 'no-store') return; // (no-store: a map being saved by js/offline.js)
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith('/sw.js')) return;
    event.respondWith(/\/(world|fonts)\//.test(url.pathname) ? cacheFirst(request, WORLD) : /\/(land|roads)\//.test(url.pathname) ? landFile(event) : url.pathname.includes('/globe/') ? cacheFirst(request, GLOBE) : appFile(request));
  } else if (LIB_HOSTS.has(url.hostname)) {
    event.respondWith(cacheFirst(request, MAPFILES));
  } else if (TILE_HOSTS.has(url.hostname)) {
    event.respondWith(homeOf(url).store === TILES ? mapTile(event) : changes(url) ? savedThenFresh(event) : savedOnce(event));
  }
  // anything else (search, routing, details): no respondWith, so it goes straight to the network
});
