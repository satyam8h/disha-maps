// Disha configuration. Every online service used by the app is listed here, so you can point
// it at your own servers (or a paid provider) without touching the rest of the code.
//
// All defaults except live traffic are free, keyless public services built on OpenStreetMap data. They are shared
// community infrastructure: please keep traffic modest and read the usage policies in README.md.

export const CONFIG = {
  name: 'Disha',

  // MapLibre GL JS is loaded from a CDN in index.html (with an automatic fallback CDN). The old
  // version is for phones that cannot run the current one: no WebGL 2, or a browser from before 2022.
  // The versions are also in index.html and sw.js; tests/pwa.test.js checks that they agree.
  maplibreVersion: '6.23.1',
  maplibreOld: '5.24.0',

  // The look of the map, from js/looks.js: 'dharti' (earth), 'sawan' (the rains) or 'kaagaz' (paper).
  look: 'sawan',
  // Vector basemap. OpenFreeMap serves OpenMapTiles-schema tiles with no key or sign-up. Its "Liberty"
  // style says where they are, and its letters and icons. What is drawn is all our own: js/mapstyle.js.
  style: 'https://tiles.openfreemap.org/styles/liberty',
  // Coarser tiles of the basemap, kept loaded behind the sharp ones (js/tiles.js). Up to two zoom
  // levels coarser still looks like the same map, four does not. Average download sizes: zoom 0
  // 36 KB, 6 237 KB, 8 172 KB, 10 83 KB, 12 80 KB, and 14 up to 350 KB in a city.
  // light: loaded first when the map is quiet, also for one screen further around.
  // quick: loaded together with the sharp tiles, because next to those of zoom 14 it is nothing.
  streets: { source: 'openmaptiles', coarse: [0, 6, 8, 10, 12], light: [0, 10, 12], quick: [0, 12] },

  // Satellite imagery (Esri World Imagery) and terrain (AWS Terrain Tiles, Terrarium encoding).
  imagery: {
    // blankTile=false: where Esri has no photo this close, it refuses instead of sending a grey square
    // that says "Map data not yet available". The nearest coarser photo then stays, drawn larger.
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false'],
    maxzoom: 19,
    everywhere: 12, // up to this zoom there are photos of the whole world
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    // Coarser pictures of the same places, kept loaded behind the sharp ones (js/tiles.js).
    coarse: [5, 8, 11, 14],
  },
  // The whole world in a few small files that come with the app (see world/README.md). They are the
  // bottom of the map: what shows where nothing else has arrived yet.
  world: {
    satellite: { path: 'world/sat/{z}/{x}/{y}.webp', maxzoom: 2, attribution: 'World picture: NASA Blue Marble' },
    sea: { path: 'world/sea/{z}/{x}/{y}.pbf', maxzoom: 1, attribution: 'Natural Earth' },
    borders: { path: 'world/borders.json', attribution: 'India border: OpenStreetMap, DataMeet, Natural Earth' },
  },
  // The ground as shapes, in tiles that come with the app (js/land.js, made by tools/land): the whole world
  // up to zoom `world`, South Asia and India further.
  land: { path: 'land/', world: 5, maxzoom: 10, coarse: [0, 4, 7], attribution: 'Land: ESA WorldCover 2021' },
  // Outlines of houses, read a few kilobytes at a time from one big open file (js/houses.js).
  houses: {
    url: 'https://data.source.coop/vida/google-microsoft-open-buildings/pmtiles/go_ms_building_footprints.pmtiles',
    zoom: 15,
    attribution: 'Buildings: Google, Microsoft, VIDA',
  },
  // Roads between villages that the map tiles do not have (js/village.js, made by tools/roads).
  village: { path: 'roads/', zoom: 11, attribution: 'Village roads: PMGSY, Ministry of Rural Development, Government of India' },
  terrain: {
    tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    encoding: 'terrarium',
    maxzoom: 15,
    attribution: 'Terrain © Mapzen, Tilezen, SRTM, USGS',
  },
  // Railway lines overlay for the "Transit" layer.
  rail: {
    tiles: ['https://a.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', 'https://b.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png'],
    maxzoom: 19,
    attribution: '© OpenRailwayMap',
  },
  // Live traffic colours on the roads (TomTom Traffic Flow). It needs a key, which must not be in a
  // public page, so the pictures come through a small relay that has it: see tools/traffic/worker.js.
  // The free plan gives 50,000 pictures a day for everyone together. So traffic is off until someone
  // turns it on, starts at city zoom, and is loaded afresh every 2 minutes, only while on screen.
  traffic: {
    tiles: 'https://disha-traffic.sellerscalpel.workers.dev/flow/{z}/{x}/{y}.png',
    // How long a road takes now (js/livetimes.js). 2,500 questions a day, for everyone together.
    times: 'https://disha-traffic.sellerscalpel.workers.dev/times',
    // Closed roads and road works, as map pieces, and since when one has been there (js/closures.js). The
    // second is asked for only when somebody taps a sign: 2,500 questions a month, for everyone together.
    alerts: 'https://disha-traffic.sellerscalpel.workers.dev/alerts/{z}/{x}/{y}.pbf',
    alert: 'https://disha-traffic.sellerscalpel.workers.dev/alert/{id}',
    alertsFrom: 11,                 // from this zoom
    alertsEveryMs: 5 * 60 * 1000,
    minzoom: 9,
    maxzoom: 18,
    refreshMs: 2 * 60 * 1000,
    attribution: 'Traffic © TomTom',
  },

  // Search (geocoding). Photon is used for search-as-you-type, Nominatim as a fallback.
  photon: 'https://photon.komoot.io',
  nominatim: 'https://nominatim.openstreetmap.org',

  // Routing. Valhalla first (alternatives, spoken instructions, many travel modes), OSRM as backup.
  valhalla: 'https://valhalla1.openstreetmap.de',
  osrm: {
    car: 'https://routing.openstreetmap.de/routed-car',
    bike: 'https://routing.openstreetmap.de/routed-bike',
    foot: 'https://routing.openstreetmap.de/routed-foot',
    demo: 'https://router.project-osrm.org',
  },

  // Points of interest and place details (Overpass API mirrors, tried in order).
  overpass: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ],

  // Who answers "ATMs near me" (js/nearby.js), in this order. The next one is asked when the one before
  // fails, or has not answered after `patienceMs`. One that failed goes last for `retryAfterMs`.
  nearby: { providers: ['disha', 'phone', 'overpass', 'photon'], patienceMs: 8000, retryAfterMs: 2 * 60000 },

  // Disha's own places for India (js/ownplaces.js), built every week from OpenStreetMap by
  // github.com/satyam8h/disha-live-data (places). `area` is a rough box [west, south, east, north] around
  // India: outside it these files are not asked at all.
  // `more`: places from other open lists, for some states (js/moreplaces.js). Where they can't be had, the app
  // does without.
  places: { data: 'https://satyam8h.github.io/disha-live-data/places/v1/', more: 'https://satyam8h.github.io/disha-live-data/places/more/v2/', area: [68, 6, 97.5, 37.5] },

  // "Is this place here?" (js/answers.js). `send`: the server that collects the answers, tools/answers/worker.js.
  // `all`: what enough people agree on, a small file that is made from them every 3 hours.
  // "Add a missing place" (tools/places/worker.js): `send` takes what people add, `all` is what was let through: for the live
  // app a file that disha-live-data (added/) writes every 3 hours. Everywhere else the test server is used.
  added: globalThis.location?.hostname === 'satyam8h.github.io' ? { send: 'https://disha-places.sellerscalpel.workers.dev', all: 'https://satyam8h.github.io/disha-live-data/added.json' } : { send: 'https://disha-places-test.sellerscalpel.workers.dev', all: 'https://disha-places-test.sellerscalpel.workers.dev/added', every: 60e3 },
  answers: { send: 'https://disha-answers.sellerscalpel.workers.dev/answer', all: 'https://satyam8h.github.io/disha-live-data/answers.json' },

  // Photos of the street near a place that has hardly any photos (js/photos.js), from Mapillary and
  // Panoramax, and the photos that OpenStreetMap names for a place: tools/street/worker.js.
  street: 'https://disha-street.sellerscalpel.workers.dev/',

  // Videos of places (js/videos.js), from official tourism channels: made once a week by disha-live-data (videos/).
  // `states`: which files there are, each with a rough box [west, south, east, north].
  videos: { data: globalThis.location?.hostname === 'satyam8h.github.io' ? 'https://satyam8h.github.io/disha-live-data/videos/v1/' : 'https://raw.githubusercontent.com/satyam8h/disha-live-data/videos-data/', states: {
    andaman_nicobar: [92.2, 6.7, 94.3, 13.7], andhra_pradesh: [76.7, 12.6, 84.8, 19.2], arunachal_pradesh: [91.5, 26.6, 97.4, 29.4], assam: [89.6, 24.1, 96.1, 28.0],
    bihar: [83.3, 24.2, 88.3, 27.6], chhattisgarh: [80.2, 17.7, 84.4, 24.2], delhi: [76.8, 28.4, 77.4, 28.9], goa: [73.6, 14.7, 74.4, 15.9],
    gujarat: [68.1, 20.1, 74.5, 24.8], haryana: [74.4, 27.6, 77.7, 31.0], jammu_and_kashmir: [73.7, 32.2, 76.8, 34.8], jharkhand: [83.3, 21.9, 88.0, 25.4],
    karnataka: [74.0, 11.5, 78.6, 18.5], kerala: [74.8, 8.2, 77.5, 12.8], ladakh: [75.3, 32.3, 79.5, 35.7], lakshadweep: [71.8, 8.2, 73.8, 12.4],
    madhya_pradesh: [74.0, 21.0, 82.9, 26.9], maharashtra: [72.6, 15.6, 80.9, 22.1], meghalaya: [89.8, 25.0, 92.9, 26.2], mizoram: [92.2, 21.9, 93.5, 24.6],
    nagaland: [93.3, 25.1, 95.3, 27.1], odisha: [81.3, 17.8, 87.5, 22.6], puducherry: [75.5, 10.8, 82.4, 16.8], punjab: [73.8, 29.5, 77.0, 32.6],
    rajasthan: [69.4, 23.0, 78.3, 30.2], sikkim: [88.0, 27.0, 89.0, 28.2], tamil_nadu: [76.2, 8.0, 80.4, 13.6], telangana: [77.2, 15.8, 81.4, 20.0],
    tripura: [91.1, 22.9, 92.4, 24.6], uttar_pradesh: [77.0, 23.8, 84.7, 30.5], uttarakhand: [77.5, 28.7, 81.1, 31.5], west_bengal: [85.8, 21.5, 89.9, 27.3],
  } },

  // Railway crossings, tolls and speed breakers on the way (js/roadalerts.js), from the same weekly build.
  // (a list: the first address that answers is used)
  alerts: { data: ['https://satyam8h.github.io/disha-live-data/places/v1/alerts/'] },

  // Photos and descriptions for landmarks.
  wikipedia: 'https://{lang}.wikipedia.org/api/rest_v1/page/summary/',
  wikidata: 'https://www.wikidata.org/w/api.php',
  // More photos for the card (js/photos.js): asked straight from the phone, only when a card is open.
  wikiApi: 'https://{lang}.wikipedia.org/w/api.php',
  wikiMedia: 'https://{lang}.wikipedia.org/api/rest_v1/page/media-list/',
  commons: 'https://commons.wikimedia.org/w/api.php',

  // Weather and air quality (Open-Meteo: no key, no account).
  weather: {
    forecast: 'https://api.open-meteo.com/v1/forecast',
    air: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  },

  // Disha Live: public cameras. The catalogue (which cameras exist, where, and what they give) is
  // built every 3 hours by github.com/satyam8h/disha-live-data and served by GitHub Pages. Images
  // and video always load from each camera's owner; Disha never relays or stores them.
  live: {
    data: 'https://satyam8h.github.io/disha-live-data/v1/',
    // Plays HLS streams on browsers that can't themselves (desktop Chrome, Firefox). Loaded only
    // when such a stream is opened there.
    hlsjs: ['https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js', 'https://unpkg.com/hls.js@1/dist/hls.min.js'],
    report: 'https://github.com/satyam8h/disha-live-data/issues/new',
    // Which Indian streams are on air now. Asking YouTube needs a key, so a small relay does it: see
    // tools/onair/worker.js. Asked only while a Live screen is open, at most every 3 minutes.
    onair: { url: 'https://disha-onair.sellerscalpel.workers.dev/onair', refreshMs: 3 * 60 * 1000 },
    // The map shows a stream only while it is live. Kinds of camera listed here stay on the map even
    // when they are off air: ['temple'] keeps the temples.
    alwaysShow: [],
  },

  // Politeness: minimum gap between requests to the same service, in milliseconds.
  // FOSSGIS (routing and Overpass) asks for at most one request per second.
  throttle: { routing: 1100, overpass: 1100, photon: 350, nominatim: 1100, wiki: 150, weather: 250 },

  // Default camera when nothing else is known (picked from the device time zone in main.js).
  homeViews: {
    india: { center: [78.9629, 22.5937], zoom: 4.4 },
    world: { center: [10, 25], zoom: 1.6 },
  },

  // Navigation tuning.
  nav: {
    offRouteMeters: 45,       // distance from the route before we call it "off route"
    offRouteFixes: 3,         // consecutive off-route readings required
    rerouteMinGapMs: 12000,   // never re-route more often than this
    arriveMeters: { drive: 30, moto: 25, bike: 20, walk: 15 },
    arriveFixes: 2,           // readings in a row that must each look like arriving
    arriveMaxAccuracy: 50,    // a reading less precise than this (metres) cannot confirm arriving
    nearestRoadMeters: 40,    // a destination this far from where the route ends is "near", not reached
    liveEveryMs: 5 * 60 * 1000, // ask for the traffic ahead this often while driving
    liveSoonestMs: 90 * 1000,  // and after a reroute, but never sooner than this
    recenterAfterMs: 12000,   // go back to follow mode this long after the user stops panning
  },
};
