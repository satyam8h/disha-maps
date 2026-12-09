# Disha

A free, open-source maps app for the web. Search, places, directions and turn-by-turn navigation with voice, on top of OpenStreetMap. No API keys, no account, no tracking, no build step.

*Disha* (दिशा) means "direction" in Hindi.

Disha is a progressive web app: open it in a browser, or install it to your home screen.

## What it does

**Map**
- Vector map (OpenFreeMap / OpenMapTiles) with light and dark themes, automatic or manual
- Satellite imagery, terrain shading, 3D terrain, 3D buildings, railway lines, globe view
- Tilt, rotate, compass, scale bar, zoom buttons on desktop
- "My location" with four modes: off, free, follow, follow with heading
- Map labels in English, the local language, or both; kilometres or miles
- Long-press (or right-click) to drop a pin; measure distances along a path

**Search and places**
- Search as you type, plus coordinates (`12.97, 77.59`) and full Plus Codes
- "Explore nearby" categories (food, coffee, fuel, ATMs, pharmacies, hospitals, parking, EV charging, and more), an "Open now" filter, and "Search this area"
- Tap any point of interest on the map for details: address, opening hours with live open/closed status, phone, website, accessibility and amenity tags, and a Wikipedia photo and summary where one exists
- Share links for places and routes; copy address or coordinates

**Directions and navigation**
- Drive, two-wheeler, walk and cycle, with alternative routes, extra stops, and avoid tolls / highways / ferries
- Step-by-step list, arrival times, distance, and a route preview
- Turn-by-turn navigation: spoken instructions (browser speech), automatic rerouting, speed display, screen wake lock, arrival card
- A simulated drive for trying navigation without moving

**Yours, on your device**
- Home and Work, Favorites, Want to go, and your own lists
- Recent searches, import and export as GeoJSON, one-tap "clear all data"
- Keyboard shortcuts on desktop (`/` to search, arrows and Enter in suggestions, Esc to close)
- Installable, with an offline app shell and a small cache of recently viewed map tiles

## What it does not do

Be clear-eyed about these before comparing it with Google Maps or Apple Maps:

- **No live traffic.** Travel times use typical speeds, not current conditions.
- **No public-transit routing.** There is a railway-lines overlay, but no timetables or trip planning.
- **No reviews, user photos, popular times, Street View, or indoor maps.**
- **Data is OpenStreetMap data.** Opening hours, phone numbers and so on appear only where mappers added them, and coverage varies a lot by region.
- **A web page cannot navigate in the background.** Most mobile browsers pause GPS updates and speech when the screen locks or the tab is hidden. Disha asks the browser to keep the screen on during navigation; for long drives, keep the phone unlocked and Disha in front.
- **Compass heading and voice quality depend on your browser and device.**
- **Not offline maps.** The service worker caches the app and recently seen tiles, not whole regions.
- **Shared community servers.** The default search, routing and data services are free public servers with no uptime guarantee. See [Services and usage policies](#services-and-usage-policies).

## Run it locally

Disha is plain static files using ES modules. There is nothing to install or build.

```bash
git clone https://github.com/<you>/disha-maps.git
cd disha-maps
npm start            # serves http://localhost:8080  (any static file server works)
```

Open `http://localhost:8080`. Opening `index.html` straight from disk (`file://`) does not work, because browsers block ES modules there. Location and the service worker need `https://` or `localhost`.

## Put it online

The app is a folder of static files; every path is relative, so it can live at the root of a domain or in a sub-folder such as `/disha-maps/`.

**GitHub Pages** (free, for public repositories)

1. Push this repository to GitHub.
2. Open the repository's **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. After a minute or two it is live at `https://<you>.github.io/disha-maps/`.

Netlify, Cloudflare Pages, Vercel, or any static host work the same way: point them at the repository root with no build command. HTTPS is required for GPS and for installing the app.

Before you share a public site widely, read [Services and usage policies](#services-and-usage-policies). The defaults are meant for personal use and small audiences.

## Android app

`android/` is a small Android project: a full-screen WebView around the live site, plus the things a web page cannot do on its own. Because it opens the website, most updates reach the app without a new APK.

What the app adds on the phone:

- **Navigation that keeps going with the screen locked or another app in front.** A foreground service (with a "Disha is guiding you" notification) keeps the app alive, and the app reads the GPS itself and hands each reading to the page, because a browser pauses its own location updates for a hidden page.
- **Spoken directions through the phone's own voice** (Android text-to-speech), which keep working with the screen off and lower your music instead of stopping it. If the phone has no voice for the chosen language, the browser's speech is used instead.
- **Places shared from other apps.** Share a location from WhatsApp, Google Maps, a browser or anywhere else and choose Disha; `geo:` links open in Disha too. Google short links (`maps.app.goo.gl`) are followed once to find the place, which contacts Google, the same as opening the link would. On Android 12 and newer the phone only sends ordinary web map links to Disha after you turn them on under App info, Open by default; the Share button always works.
- **Launcher shortcuts:** long-press the icon for Home, Work and My car.
- The share sheet, keeping the screen on, saving exports to Downloads, and status-bar colours that follow the theme.

GitHub builds it: the **Android app** workflow runs on every change under `android/` (or by hand from the Actions tab) and attaches `Disha.apk` to the `android-latest` release:

`https://github.com/<you>/disha-maps/releases/download/android-latest/Disha.apk`

It is signed with the project's debug key (`android/debug.keystore`, committed on purpose so each new APK installs over the last one), not a Play Store key, so Android asks you to allow installs from your browser and Play Protect may warn. Because that key is public, treat the APK as a sideload for your own phone and do not publish it to a store; make your own key if you want to distribute it. The app URL is set in `MainActivity.java` and `LinkParser.java` (`HOME`, `HOST`, `PATH`, `BASE`); change those if you host the site elsewhere. To build locally, open `android/` in Android Studio.

`android/tools/LinkParserCheck.java` checks the shared-link parser (plain Java, no Android needed); the workflow runs it before building.

A phone can still stop a navigation app in extreme battery-saver modes. If guidance stops when the screen locks, set Disha's battery use to "Unrestricted" in the phone's app settings.

## Services and usage policies

Everything the app talks to is listed in [`js/config.js`](js/config.js). Every request goes straight from your browser to the service; Disha has no server of its own. The app rate-limits itself per service.

| Purpose | Default service | Notes |
|---|---|---|
| Map tiles and style | [OpenFreeMap](https://openfreemap.org) (OpenMapTiles schema) | Free, no key. Attribution is shown in the app. |
| Search as you type | [Photon](https://photon.komoot.io) (Komoot) | Public instance, fair use. |
| Full search and reverse geocoding | [Nominatim](https://nominatim.openstreetmap.org) | Used only on an explicit search submit and for reverse lookups, never for autocomplete, at most one request per second, per the [usage policy](https://operations.osmfoundation.org/policies/nominatim/). |
| Routing | Valhalla at `valhalla1.openstreetmap.de` (FOSSGIS), OSRM as fallback | Community servers for light use, about one request per second from this app. |
| Points of interest and place details | [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) public mirrors | Fair use; mirrors are tried in order. |
| Landmark photos and summaries | Wikipedia REST API and Wikidata | Read-only, light use. |
| Satellite imagery | Esri World Imagery | **Esri's terms apply.** Fine for development and personal use; for a public or commercial site, check their terms or swap in a provider you are licensed to use. |
| Terrain | AWS Terrain Tiles (Terrarium) | Public dataset. |
| Railway overlay | [OpenRailwayMap](https://www.openrailwaymap.org) | Light use. |
| Weather and air quality | [Open-Meteo](https://open-meteo.com) | Free for non-commercial use, no key. The area is rounded to a 0.1 degree grid (about 11 km) before it is sent. Turn it off in Settings. |

These are shared resources run by volunteers and small teams. If you expect real traffic, run your own tile, geocoding and routing servers, or use a commercial provider, and change the URLs in `js/config.js`. The routing code expects Valhalla's JSON API (with OSRM as the fallback shape); the search code expects Photon's GeoJSON.

MapLibre GL JS is loaded from jsDelivr (with an unpkg fallback). To remove that dependency, vendor the files into the repository and change the loader in `index.html`.

## Deep links

| Link | Opens |
|---|---|
| `?ll=12.9716,77.5946&z=17` | A dropped pin at that point |
| `?place=n123456&ll=lat,lon&name=Cubbon%20Park` | A place (OSM node `n`, way `w` or relation `r` plus its id) |
| `?route=lat,lon;lat,lon&names=From\|To&mode=walk` | Directions; `mode` is `drive` (default), `moto`, `walk` or `bike`; up to 8 points |
| `?q=coffee` | Search results |
| `?go=home`, `?go=work`, `?go=parking` | Directions to your saved Home or Work, or a walk back to your parked car (these are the Android launcher shortcuts) |

The share buttons in the app produce these links.

## Privacy

- No account, no analytics, no cookies, no backend. Saved places, lists, recents and settings stay in your browser's `localStorage`.
- Your browser contacts the services above directly, so they see your IP address and what they need to answer: the text you type in search plus a rounded position (your location if you allowed it, otherwise the map centre) to rank nearby results; the endpoints of a route (including "Your location" if you route from it); and the map area you view for nearby places and tiles.
- Weather and air quality (on by default, off in Settings) ask Open-Meteo about the middle of the map. The coordinates are rounded to a 0.1 degree grid, about 11 km, before they are sent, so the service never sees the exact spot.
- Your parked car is stored only on the device, in `localStorage`, and removed by "Clear all data".
- Your location is used on the device to draw the blue dot and compass. It leaves the device only inside the requests described above.
- "Clear all data" in Settings removes everything Disha stored.

## Project layout

```
index.html            page shell and MapLibre loader
css/app.css           all styles (light and dark)
js/
  main.js, app.js     start-up and wiring (map, panel, controls, links)
  config.js           services, limits, defaults
  map.js, mapstyle.js MapLibre wrapper, camera fitting, style patching
  search.js, places.js  geocoding, place details, link building
  routing.js, instructions.js, navigation.js  route parsing, turn text, live guidance engine
  geoloc.js, storage.js, pwa.js, net.js, format.js, geo.js, olc.js, openinghours.js, kinds.js
  ui/                 bottom sheet, router, search UI, navigation UI, voice, dialogs
  ui/views/           explore, results, place, directions, saved, settings, layers
android/              Android app (WebView wrapper) built by GitHub Actions
sw.js, manifest.webmanifest, icons/   installable app and offline shell
tests/                unit tests and a headless browser smoke test
```

No framework, no bundler. Dynamic text is always inserted with `textContent`, because map data is untrusted.

## Tests

```bash
npm test        # unit tests on Node's built-in runner (Node 22 in CI), no dependencies
```

The unit tests cover geometry, formatting, opening hours, search parsing, route parsing, the navigation engine, map style patching, parked-car storage, weather and air-quality parsing, and the helpers the Android app calls into for voice and location.

There is also a headless browser smoke test:

```bash
node tests/ui/smoke.mjs      # needs Playwright and Chrome; set CHROME_PATH if Chrome is elsewhere
```

It drives the real UI through search, places, directions, navigation, saving, parking, weather, the Android hooks, settings and layout checks on phone and desktop sizes. To stay deterministic it swaps MapLibre for a small stub and mocks every online service, so it verifies logic, flows and layout, not how the real map renders and not how the live services behave. Screenshots are written to `$SHOTS` (default `./screenshots`).

## Contributing

Issues and pull requests are welcome. Please keep the app dependency-free and keyless by default, and send service calls through `getJSON` and the per-service `limiter` in `js/net.js` so the rate limits apply.

## Credits and licenses

Disha's own code is released under the [MIT License](LICENSE).

Built with [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause). Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Tiles and style by [OpenFreeMap](https://openfreemap.org), using the [OpenMapTiles](https://openmaptiles.org) schema. Satellite imagery © Esri, Maxar, Earthstar Geographics. Terrain © Mapzen, Tilezen, SRTM, USGS. Railway overlay © OpenRailwayMap. Search by Photon (Komoot) and Nominatim; routing by Valhalla and OSRM on FOSSGIS servers. Place photos and summaries from Wikipedia and Wikidata.
