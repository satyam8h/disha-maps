// Disha's service worker: makes the app open fast and a little offline.
//
// - The app itself (HTML, CSS, JS, icons) is saved as one versioned set and served from that
//   copy straight away, with no network wait. VERSION below is a hash of those files
//   (tools/stamp-sw.mjs writes it), so a changed app means a changed sw.js: the phone notices,
//   saves the whole new set in the background, and uses it from the next open.
// - The map library from the CDN is kept, since it never changes for a given version.
// - Map tiles, fonts and the style you have already looked at are kept (up to a limit), so
//   places you viewed recently still draw offline. Areas you never opened will not.
// - Search, routing, place details and everything else always go to the network. Nothing like
//   that is ever stored.

const VERSION = 'hd0e782cb1f';
const SHELL = `disha-shell-${VERSION}`;
const MAPFILES = `disha-map-${VERSION}`;
const TILES = `disha-tiles-${VERSION}`;
const MAX_TILES = 700;

// Keep in step with the real files: tests/pwa.test.js fails if this list goes stale.
const APP_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/main.js', 'js/app.js', 'js/pwa.js', 'js/config.js', 'js/net.js', 'js/geo.js', 'js/format.js', 'js/olc.js',
  'js/openinghours.js', 'js/kinds.js', 'js/mapstyle.js', 'js/map.js', 'js/geoloc.js', 'js/storage.js',
  'js/search.js', 'js/places.js', 'js/parking.js', 'js/weather.js', 'js/startview.js',
  'js/perf.js', 'js/voicesearch.js', 'js/trip.js', 'js/i18n.js', 'js/i18n-hi.js', 'js/instructions.js', 'js/routing.js', 'js/routelock.js', 'js/roadchoice.js', 'js/roadtip.js', 'js/plainmap.js', 'js/navigation.js',
  'js/ui/dom.js', 'js/ui/icons.js', 'js/ui/sheet.js', 'js/ui/router.js', 'js/ui/parts.js', 'js/ui/dialogs.js',
  'js/ui/voice.js', 'js/ui/search-ui.js', 'js/ui/nav.js', 'js/ui/weather.js',
  'js/ui/views/explore.js', 'js/ui/views/results.js', 'js/ui/views/place.js', 'js/ui/views/directions.js', 'js/ui/views/tip.js', 'js/ui/views/mark.js',
  'js/ui/views/saved.js', 'js/ui/views/settings.js', 'js/ui/views/layers.js',
  'js/live/data.js', 'js/live/keep.js', 'js/live/catalog.js', 'js/live/layer.js', 'js/live/player.js', 'js/live/index.js',
  'js/ui/views/live.js', 'js/ui/views/camera.js',
];

const MAPLIBRE = [
  'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.js',
  'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.css',
];

const TILE_HOSTS = new Set(['tiles.openfreemap.org', 'server.arcgisonline.com', 's3.amazonaws.com', 'tiles.openrailwaymap.org', 'a.tiles.openrailwaymap.org', 'b.tiles.openrailwaymap.org', 'c.tiles.openrailwaymap.org', 'elevation-tiles-prod.s3.amazonaws.com']);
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
    // The CDN copy is best effort: if it is unreachable now, it is cached the first time it loads.
    const libs = await caches.open(MAPFILES);
    await Promise.allSettled(MAPLIBRE.map((u) => libs.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, MAPFILES, TILES]);
    for (const name of await caches.keys()) if (name.startsWith('disha-') && !keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function networkFirst(request, cacheName = SHELL, patience = 4500) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
  const network = fetch(request).then((res) => {
    if (res.ok && !new URL(request.url).search) cache.put(request, res.clone());
    return res;
  });
  if (!cached) return network;
  try {
    return await Promise.race([network, wait(patience).then(() => { throw new Error('slow'); })]);
  } catch {
    network.catch(() => {}); // the late answer is not needed
    return cached;
  }
}

// The app's own files: the saved set first. Anything not in the set (rare) goes to the network.
async function appFile(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  return fetch(request);
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function staleWhileRevalidate(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const refresh = fetch(request).then((res) => {
    if (res.ok) { cache.put(request, res.clone()).then(() => (max ? trim(cache, max) : null)); }
    return res;
  });
  if (hit) { refresh.catch(() => {}); return hit; }
  return refresh;
}

const isTileLike = (url) => /\.(pbf|mvt|png|jpe?g|webp)$/i.test(url.pathname) || /\/tile\/\d+\/\d+\/\d+$/.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith('/sw.js')) return;
    event.respondWith(appFile(request));
  } else if (LIB_HOSTS.has(url.hostname)) {
    event.respondWith(cacheFirst(request, MAPFILES));
  } else if (TILE_HOSTS.has(url.hostname)) {
    // Tiles and fonts never change for a given URL, so a saved copy is always right: use it at
    // once and refresh quietly. The style and tile-set descriptions do change (OpenFreeMap rotates
    // its tile-set version), so those go to the network first and fall back to the saved copy.
    event.respondWith(isTileLike(url) ? staleWhileRevalidate(request, TILES, MAX_TILES) : networkFirst(request, TILES, 1200));
  }
  // anything else (search, routing, details): no respondWith, so it goes straight to the network
});
