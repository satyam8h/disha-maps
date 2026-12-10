// Disha's service worker: makes the app open instantly and, honestly, a little offline.
//
// - The app itself (HTML, CSS, JS, icons) is kept so Disha opens with no connection. Files are
//   fetched network-first, so an update shows up on the next open and a bad connection falls
//   back to the saved copy instead of hanging.
// - The map library from the CDN is kept, since it never changes for a given version.
// - Map tiles, fonts and the style you have already looked at are kept (up to a limit), so
//   places you viewed recently still draw offline. Areas you never opened will not.
// - Search, routing, place details and everything else always go to the network. Nothing like
//   that is ever stored.

const VERSION = 'v1';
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
  'js/voicesearch.js', 'js/trip.js', 'js/i18n.js', 'js/i18n-hi.js', 'js/instructions.js', 'js/routing.js', 'js/navigation.js',
  'js/ui/dom.js', 'js/ui/icons.js', 'js/ui/sheet.js', 'js/ui/router.js', 'js/ui/parts.js', 'js/ui/dialogs.js',
  'js/ui/voice.js', 'js/ui/search-ui.js', 'js/ui/nav.js', 'js/ui/weather.js',
  'js/ui/views/explore.js', 'js/ui/views/results.js', 'js/ui/views/place.js', 'js/ui/views/directions.js',
  'js/ui/views/saved.js', 'js/ui/views/settings.js', 'js/ui/views/layers.js',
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
    await shell.addAll(APP_FILES);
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

async function networkFirst(request, cacheName = SHELL) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
  const network = fetch(request).then((res) => {
    if (res.ok && !new URL(request.url).search) cache.put(request, res.clone());
    return res;
  });
  if (!cached) return network;
  try {
    return await Promise.race([network, wait(4500).then(() => { throw new Error('slow'); })]);
  } catch {
    network.catch(() => {}); // the late answer is not needed
    return cached;
  }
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
    event.respondWith(networkFirst(request));
  } else if (LIB_HOSTS.has(url.hostname)) {
    event.respondWith(cacheFirst(request, MAPFILES));
  } else if (TILE_HOSTS.has(url.hostname)) {
    // Tiles and fonts never change for a given URL, so a saved copy is always right: use it at
    // once and refresh quietly. The style and tile-set descriptions do change (OpenFreeMap rotates
    // its tile-set version), so those go to the network first and fall back to the saved copy.
    event.respondWith(isTileLike(url) ? staleWhileRevalidate(request, TILES, MAX_TILES) : networkFirst(request, TILES));
  }
  // anything else (search, routing, details): no respondWith, so it goes straight to the network
});
