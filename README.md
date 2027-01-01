# Disha

A free, open-source maps app for the web. Search, places, directions and turn-by-turn navigation with voice, on top of OpenStreetMap. No API keys to run it, no account, no tracking, no build step.

*Disha* (दिशा) means "direction" in Hindi.

Disha is a progressive web app: open it in a browser, or install it to your home screen. The interface is in English and Hindi (हिन्दी), and there is an Android app too (see below).

## What it does

**Map**
- Vector map (OpenFreeMap / OpenMapTiles) with light and dark themes, automatic or manual
- Satellite imagery, terrain shading, 3D terrain, 3D buildings, railway lines
- Globe view: Earth in space, with the real stars, a thin edge of air, clouds and city lights, in natural light. Zooming in, it fades into the satellite map. Turn it, and the stars leave short trails while the light stays behind for a moment. Dhruv Tara, the Pole Star, stands over the North Pole: tap it to turn north up. When Disha opens on the whole globe, the sun comes up over its edge first (touch it to skip that), and then Earth turns to where you are, if Disha would go there anyway. Names are quieter from far away, and step back while the globe turns fast. The sun button shows Earth as it is right now, with the real sun and today's clouds, and a slider moves the sun through the day
- The map, satellite and the globe go from coarse to sharp, so moving into a new place shows a simpler or blurred map first and never empty squares. The end of a long flight loads while it is in the air. A small picture of the world comes with the app, so the globe also shows with no connection, once the app has been opened twice
- Live traffic colours on the roads (TomTom), from Map layers: green is moving, orange is slow, red is jammed. Off until you turn it on, shown from city zoom, and loaded afresh every 2 minutes while Disha is on screen
- Tilt, rotate, compass, scale bar, zoom buttons on desktop
- "My location" with four modes: off, free, follow, follow with heading. It opens where you are: with location allowed the map starts at your position; on a first visit a card asks once, and nothing is requested until you tap it
- Temperature and air-quality (US AQI) chips for the middle of the map, with a details card; turn them off in Settings
- Map labels in English, the local language, or both; kilometres or miles
- Long-press (or right-click) to drop a pin; from further away it selects the whole city, district, state or country, with its outline (no outline for India, Jammu and Kashmir and Ladakh, where OpenStreetMap's borders differ from the official map); measure distances along a path

**Search and places**
- Search as you type, plus coordinates (`12.97, 77.59`), full Plus Codes and [DIGIPIN](https://github.com/INDIAPOST-gov/digipin), India Post's address code (`4P3 JK85 2C9`)
- Places in India show their DIGIPIN, with a tap to copy it. It is worked out on the phone, so it needs no network
- Voice search with the mic in the search bar. Say a place, or a kind of place ("coffee", "पेट्रोल पंप", "ATM near me")
- "Explore nearby" categories (food, coffee, fuel, ATMs, pharmacies, hospitals, parking, EV charging, and more), an "Open now" filter, and "Search this area". It looks within 2 km, then 5 and 10 km if there is little (in India 25 and 50 km if there is nothing), whatever the zoom
- Tap any point of interest on the map for details: address, opening hours with live open/closed status, phone, website, accessibility and amenity tags, and a Wikipedia photo and summary where one exists
- In all states and union territories of India: 18.2 lakh more places from other open lists (Overture Maps, and the government's survey of village facilities), on the map (from 3-4 km across the ones people look for most, from street zoom all of them), in Explore nearby and in search near you. Many have a phone number and an address. Where the spot is only approximate, the map, the list and the card say so, and the card asks "Is this place here?". "No" can mark the right spot, or hide the place. The answer counts on this phone at once and, unless that is off in Settings, helps everyone: when a few people agree, a place is confirmed, moved or hidden for all
- Share links for places and routes; copy address or coordinates. A route link keeps the road you picked (see [Shared routes](#shared-routes))

**Directions and navigation**
- Drive, two-wheeler, walk and cycle, with alternative routes, extra stops, and avoid tolls / highways / ferries / hills. A setting the backup routing server can't apply is named on screen, never dropped quietly. If two-wheeler routing is down, Disha says so instead of showing a car route
- Step-by-step list, arrival times, distance, and a route preview
- By car, times count the traffic right now (TomTom). When the usual way is jammed and another is clearly faster, that one goes first and Disha says why. During a drive the arrival time is checked again every 5 minutes, and a faster way is offered but never taken without a tap. Turn it off in Settings → Traffic in driving times
- Route comparison: each other route says where it differs from the one you picked (its split and rejoin points are marked on the map), how long that part is, how many turns it has, and the time difference, labelled as an estimate. With only one route, Disha says so
- Choose a road: tap a road on the map to go that way or stay off it, then *Use once* or *Remember on this phone*. Picking another route offers the same. A remembered choice is used only on trips that come that way, for the same way of travelling, and is checked each time; if a trip can't follow it, Disha says so before you start. *Not this time* leaves them out for one trip. Settings → Your road choices shows each one on the map, switches it off or deletes it
- Turn-by-turn navigation: spoken instructions (browser speech), automatic rerouting (which says so if it leaves the road you picked, or can't apply a setting), speed display, screen wake lock, arrival card. Rerouting keeps to a road you chose by rejoining it ahead (further along it if needed, never by turning back), stays off roads you avoid, and leaves in the direction you are moving. Arriving needs two readings in a row that are close to the end of the route as well as along it, accurate enough, and believable after the reading before, so a parallel road or one GPS jump doesn't end the trip. When the place is away from the road, the card says you are at the nearest road point
- Speed limits by car, beside your speed, which turns red when you go over (TomTom, in the same answer as the live times). Limits are a guide and can be wrong: the road signs count
- Heads-ups on a drive in India for railway crossings, toll plazas (cars), speed breakers and rumble strips, on the screen and spoken in English or Hindi. They come from OpenStreetMap, where many speed breakers are missing, so no alert never means a clear road. Settings → Speed limits and road alerts turns both off
- Share your arrival time while you drive (a message with the time and a link to where you are going), and at the end of a drive "I've parked here" or "Find parking nearby"
- A simulated drive for trying navigation without moving

**Offline maps**
- Save a city or town, and its map opens with no internet at all. The list has 913 of them in India, with the size of each: a town takes 3 to 4 MB, Jaipur 7, Delhi 31. Or move the map and save what is in the frame, anywhere in the world
- Save the road of a trip: the map for about 3 km on both sides, the route with its steps, and the crossings, tolls and speed breakers on it. It can then be driven without internet, with voice. When you leave the road, your phone finds a new way inside that strip; if there is none, Disha says so once and draws a line back to it
- Directions work without internet when the start and the destination are in your saved maps, for all four ways of travelling, with other ways to choose from, voice, and Avoid tolls and highways. Your phone builds the road network from the map tiles it already has, so this costs no extra download except one file of 0.4 MB for all of India: closed roads, forbidden turns, roundabouts and usual speeds. The same happens when the route service doesn't answer
- Directions from city to city without internet, by car or two-wheeler: save "Main roads of India" once (about 9 MB). It holds every motorway, trunk, primary and secondary road of the country, and the tertiary roads that good trips need. In saved maps every road is known; outside them the route keeps to these roads, and says how far from the start and the destination it begins and ends. The search then knows 900 towns without internet
- Search and Explore nearby work in saved maps too: streets, areas, shops, stations and the kinds of place, with opening hours and phone numbers where they are known. The names come from the map itself and cost nothing extra; the places in India add about 0.1 MB for a town and 0.8 MB for Bengaluru. A name may be spelled another way, or typed in Hindi. With a weak signal, what is on the phone is shown when the search service takes too long
- A download that is cut off goes on by itself, also after Disha was closed. In a browser it doesn't go on with mobile data if it began on Wi-Fi (the Android app can't tell the two apart)
- Settings → Offline maps lists what is saved, with its size and date, to update, rename or delete. The old map works until its update is complete

**Disha Live: public cameras**
- The Live button shows public cameras on the map: road and weather cameras that road agencies publish for everyone (Finland, London, California, Hong Kong, British Columbia) and official live streams picked by hand (such as temple darshan streams), from the catalogue at [disha-live-data](https://github.com/satyam8h/disha-live-data)
- Zoomed out, a count per area; zoomed in, the cameras themselves, grouped where they crowd. Filter by video or photos
- Each camera says what it gives (live video, a recent clip, or a photo that is replaced every few minutes) and when Disha last saw it working. A photo or a clip is never called live, and "LIVE" shows only once a stream plays as live. For a channel that starts a new video each day, Disha finds the one that is live now; if none is, it plays the latest recording and says so
- A stream is on the map only while it is live: one that goes off air is hidden and comes back by itself (checked every 3 minutes). If Disha can't find out, it goes by the last answer for up to 3 hours. Cameras that can only be watched on their owner's website are hidden, as nothing says whether they are on. `live.alwaysShow` in `js/config.js` keeps a kind of camera on the map whatever it does, such as `['temple']`
- "On air now in India" lists the Indian streams that are live at this moment. If Disha can't find out, it says so and calls nothing live
- Video starts muted. Nothing plays while you navigate, and at driving speed a camera waits until you say you are not the one driving
- Save cameras on this phone, share a link to one, get directions to it, report it or hide it. "Use less data" loads pictures and video only when you tap
- Pictures and video load straight from each camera's owner. Disha copies, relays and records nothing

**Languages**
- English and Hindi (हिन्दी): everything you read in the app, including place types, opening hours, weather, units and the search words (typed or spoken Hindi finds the same categories as English). The default, "Auto", follows the phone's language; Settings → Language switches it.
- The Hindi was written by an AI and has not been reviewed by a native speaker, so expect some wording a native speaker would change. Corrections are welcome (see [Adding or fixing a language](#adding-or-fixing-a-language)).
- Names, addresses, Wikipedia text and anything else that comes from map data stay as the map data has them; a word the Hindi table does not have shows in English instead of being left blank. Spoken turn-by-turn directions are a separate setting (Settings → Instruction language).

**Yours, on your device**
- Home and Work, Favorites, Want to go, and your own lists
- Recent searches, import and export as GeoJSON, one-tap "clear all data"
- Keyboard shortcuts on desktop (`/` to search, arrows and Enter in suggestions, Esc to close)
- Installable, with an offline app shell and a cache of recently viewed map tiles that app updates keep

## What it does not do

Be clear-eyed about these before comparing it with Google Maps or Apple Maps:

- **Live traffic is counted for driving only, and not always.** Two-wheeler, walking and cycling times are typical ones: jam times for cars are wrong for a scooter. A driving time is a typical one when TomTom has no answer, doesn't know the road, or the day's free questions are used up. Disha says so each time.
- **No public-transit routing.** There is a railway-lines overlay, but no timetables or trip planning.
- **No reviews, user photos, popular times, Street View, or indoor maps.**
- **Data is OpenStreetMap data.** Opening hours, phone numbers and so on appear only where mappers added them, and coverage varies a lot by region.
- **A web page cannot navigate in the background.** Most mobile browsers pause GPS updates and speech when the screen locks or the tab is hidden. Disha asks the browser to keep the screen on during navigation; for long drives, keep the phone unlocked and Disha in front.
- **Compass heading and voice quality depend on your browser and device.**
- **A phone that can't draw the full map** (no WebGL) gets a simple one: routes, places and your position on a plain background, with no streets. Directions still lists every step.
- **Without internet, Disha knows only your saved maps.** A route found on the phone uses only the roads in them, so the best way may be missing where it leaves the saved area. It has no live traffic, no speed limits and no ferries, and for walking and cycling it does not know about hills: in hill towns those times are too short. A search without internet knows only what is in the saved maps: no house numbers, and nothing beyond them. So do satellite pictures: they are left to the browser's own short-term cache, as Esri's terms ask.
- **A phone can delete saved maps.** A browser may throw away what a site has saved when the phone runs out of space. Disha asks it not to, notices when it happened, and offers to save the map again. About 2 GB of free space is enough to keep them safe.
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
- **Voice search through the phone's own speech dialog**, so it works in the app even though the WebView has no speech recogniser of its own.
- **Launcher shortcuts:** long-press the icon for Home, Work and My car. The notification, shortcuts and voice dialog heading are in Hindi when the phone's language is Hindi.
- The share sheet, keeping the screen on, saving exports to Downloads, and status-bar colours that follow the theme.

GitHub builds it: the **Android app** workflow runs on every change under `android/` (or by hand from the Actions tab) and attaches `Disha.apk` to the `android-latest` release:

`https://github.com/<you>/disha-maps/releases/download/android-latest/Disha.apk`

To install it on a phone, send people to the download page, `https://<you>.github.io/disha-maps/android.html` (the file `android.html` in this repository). It has the button, the install steps and what to do about the usual snags. It exists because some phone browsers show a stuck "Downloading…" screen when a link goes straight to a file, even though the file has finished; starting the download from an ordinary page is meant to avoid that (it has not been tried on every browser). If you fork the project, change the two `satyam8h/disha-maps` addresses in `android.html`.

It is signed with the project's debug key (`android/debug.keystore`, committed on purpose so each new APK installs over the last one), not a Play Store key, so Android asks you to allow installs from your browser and Play Protect may warn. Because that key is public, treat the APK as a sideload for your own phone and do not publish it to a store; make your own key if you want to distribute it. The app URL is set in `MainActivity.java` and `LinkParser.java` (`HOME`, `HOST`, `PATH`, `BASE`); change those if you host the site elsewhere. To build locally, open `android/` in Android Studio.

`android/tools/LinkParserCheck.java` checks the shared-link parser (plain Java, no Android needed); the workflow runs it before building.

A phone can still stop a navigation app in extreme battery-saver modes. If guidance stops when the screen locks, set Disha's battery use to "Unrestricted" in the phone's app settings.

## Services and usage policies

Everything the app talks to is listed in [`js/config.js`](js/config.js). Every request goes straight from your browser to the service, except live traffic and the on-air list, which go through small relays; Disha has no other server of its own. The app rate-limits itself per service.

| Purpose | Default service | Notes |
|---|---|---|
| Ground, mountains and names of cities, states and seas | None: files in `land/` and `world/` | Made from ESA WorldCover, open heights and GeoNames: [tools/land](tools/land/README.md). |
| Village roads that OpenStreetMap lacks | None: files in `roads/` | About 6.3 lakh km from the PMGSY Rural Connectivity Datasets, Ministry of Rural Development, 2022 (GODL-India): [tools/roads](tools/roads/README.md). Drawn from zoom 11.6; directions do not use them. |
| Outlines of houses | [Google and Microsoft footprints](https://source.coop/vida/google-microsoft-open-buildings), put together by VIDA, on Source Cooperative | Free, no key. Close by only (zoom 14.5 on), a few kilobytes at a time out of one big file (`js/houses.js`). Not loaded when the phone saves data. The file is from 2023, so new houses are missing. |
| Map tiles and style | [OpenFreeMap](https://openfreemap.org) (OpenMapTiles schema) | Free, no key. Attribution is shown in the app. In quiet moments a few coarser tiles around the view are loaded too (`streets` in `js/config.js`), unless the phone is set to save data. Offline maps keep to its [rules for downloads](https://openfreemap.org/tos): a person starts each one, with at most 4 requests at a time, 3,000 tiles and 50 MB (`RULES` in `js/offline.js`). A long trip takes two. |
| Search as you type; backup for nearby places | [Photon](https://photon.komoot.io) (Komoot) | Public instance, fair use. |
| Full search and reverse geocoding | [Nominatim](https://nominatim.openstreetmap.org) | Used only on an explicit search submit and for reverse lookups, never for autocomplete, at most one request per second, per the [usage policy](https://operations.osmfoundation.org/policies/nominatim/). |
| Routing | Valhalla at `valhalla1.openstreetmap.de` (FOSSGIS), OSRM as fallback | Community servers for light use, about one request per second from this app. |
| Nearby places in India | [disha-live-data](https://github.com/satyam8h/disha-live-data/tree/main/places) on GitHub Pages | Our own files, built weekly from OpenStreetMap (ODbL). |
| More places in India | [disha-live-data](https://github.com/satyam8h/disha-live-data/tree/main/states) on GitHub Pages | Built from [Overture Maps](https://docs.overturemaps.org/attribution/) places and the PMGSY rural facilities survey (Government of India). Built weekly, less what OpenStreetMap has by then. An extra: without it the app works as before. |
| Places that people add | [tools/places](tools/places/worker.js), a Cloudflare Worker with a D1 database | "Add a missing place": what somebody adds is on their own phone at once, and on everyone's after a person has looked at it on the review page. Only the name, the type, the pin and a random number are sent. The live app gets them from disha-live-data every 3 hours; everywhere else a test server is used (js/config.js, `added`) |
| Opening hours and photos on place cards | [disha-live-data](https://github.com/satyam8h/disha-live-data/tree/main/states) on GitHub Pages; photos from [Wikimedia Commons](https://commons.wikimedia.org/) | Hours of company branches as [All the Places](https://www.alltheplaces.xyz/) collects them (CC0); the card names the company. Photos under free licences only; the card names the author and the licence and links to the original |
| Names from far away, towns and villages | [disha-live-data](https://github.com/satyam8h/disha-live-data/tree/main/states) on GitHub Pages | "SBI Ranchi" or a village's name, from anywhere: the names of those places, and 11.8 lakh towns, villages and hamlets of OpenStreetMap and the Ministry of Rural Development's [PMGSY data](https://github.com/datameet/pmgsy-geosadak) (Government Open Data License - India). A search reads a few files of about 35 KB. An extra, too. |
| Railway crossings, tolls, speed breakers in India | [disha-live-data](https://github.com/satyam8h/disha-live-data/tree/main/places) on GitHub Pages | Our own files, built weekly from OpenStreetMap (ODbL). Only the half-degree squares along a drive are loaded. |
| Place details; nearby places elsewhere, and backup | [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) public mirrors | Fair use; mirrors are tried in order. |
| Landmark photos and summaries | Wikipedia REST API and Wikidata | Read-only, light use. |
| More photos on place cards | Wikimedia Commons, Wikipedia and Wikidata APIs (`js/photos.js`) | Asked from the phone when a card is open, at most 5 small questions per card. Free licences only, each photo with its author, licence and a link to the original. A photo that is only known to be taken close by is labelled Nearby. Maps, portraits and events are left out. |
| Satellite imagery | Esri World Imagery | **Esri's terms apply.** Fine for development and personal use; for a public or commercial site, check their terms or swap in a provider you are licensed to use. |
| World picture and sea under the map | None: files in [`world/`](world/README.md) | From NASA's Blue Marble and Natural Earth, public domain. |
| Terrain | AWS Terrain Tiles (Terrarium) | Public dataset. |
| Railway overlay | [OpenRailwayMap](https://www.openrailwaymap.org) | Light use. |
| Live traffic | [TomTom](https://developer.tomtom.com/traffic-api) Traffic Flow and Routing, through a small relay (a Cloudflare Worker) | Colours only while someone has turned them on; times for driving. The relay holds the key: see [Live traffic](#live-traffic). |
| Weather and air quality | [Open-Meteo](https://open-meteo.com) | Free for non-commercial use, no key. The area is rounded to a 0.1 degree grid (about 11 km) before it is sent. Turn it off in Settings. |
| Today's clouds on the globe | [live-cloud-maps](https://github.com/matteason/live-cloud-maps) (CC0), from EUMETSAT data | Every 3 hours. Loaded only for the real sun. If it is missing or older than 36 hours, the usual clouds stay. Credit: "Contains modified EUMETSAT data". |
| Live camera list | [disha-live-data](https://github.com/satyam8h/disha-live-data) on GitHub Pages | Rebuilt every 3 hours from official camera lists. Only the 4° squares you look at are downloaded. |
| What is on air now | [YouTube Data API](https://developers.google.com/youtube/v3), through a small relay (a Cloudflare Worker) | Only while a Live screen is open, at most every 3 minutes. The relay holds the key: the steps are at the top of [`tools/onair/worker.js`](tools/onair/worker.js). |
| Camera pictures and video | Each camera's owner (road agencies, YouTube for official streams) | Loaded only when you open Live. Each source's licence and credit is shown with its cameras. hls.js (jsDelivr) is loaded only for a live stream on a browser that can't play it itself. |

These are shared resources run by volunteers and small teams. If you expect real traffic, run your own tile, geocoding and routing servers, or use a commercial provider, and change the URLs in `js/config.js`. The routing code expects Valhalla's JSON API (with OSRM as the fallback shape); the search code expects Photon's GeoJSON. Who answers "nearby" searches is a list too (`nearby.providers`); to add a service, add a provider to `js/nearby.js`.

MapLibre GL JS is loaded from jsDelivr (with an unpkg fallback): the current version, or version 5 for phones that cannot run it (no WebGL 2, or a browser from before 2022). To change a version, change it in `index.html`, `js/config.js` and `sw.js` (a test checks that they agree) and run `tests/engine` first. To remove the dependency, vendor the files into the repository and change the loader in `index.html`.

The look of the map (theme, satellite, language, globe) is changed in place, never rebuilt, so the map does not go blank. For that, every look must have the same layers in the same order: `buildStyle()` in `js/mapstyle.js` may recolour or hide a layer, but not leave it out in one look only (a test checks this).

## Live traffic

TomTom needs a key, and a key in a public web page can be read by anyone. So the page asks a small relay, a Cloudflare Worker with the code in [`tools/traffic/worker.js`](tools/traffic/worker.js), which adds the key and passes the picture on. The relay answers only map tiles and questions about a road, and refuses other web sites.

- The free plan gives 50,000 pictures a day for everyone together; a phone screen is about 15. That is why traffic is off by default, starts at zoom 9 and is loaded afresh only every 2 minutes, while Disha is on screen (`traffic` in `js/config.js`).
- **Driving times** (`js/livetimes.js`) use a second allowance: 2,500 questions a day for everyone. A plan asks one for each route shown (3 at most), a drive one every 5 minutes. The routes stay Disha's own: TomTom only says how long a road takes and whether another is faster. That other road is asked for from Valhalla, pinned to the same streets, and used only if the answer is that road, so steps, languages and road choices work the same on it. A road TomTom doesn't recognise keeps its usual time and says so. After a refusal Disha doesn't ask for 15 minutes.
- To see whether your relay does driving times, open its address with `/check` at the end.
- If the service keeps refusing, Disha says so once and leaves it alone for 15 minutes.
- Traffic pictures are never kept by the service worker: old traffic is worse than none.
- **If you fork Disha,** set up your own relay: the steps are at the top of `worker.js`. The one here only answers `satyam8h.github.io`, so traffic also does not show on `localhost`.

## Deep links

| Link | Opens |
|---|---|
| `?ll=12.9716,77.5946&z=17` | A dropped pin at that point |
| `?place=n123456&ll=lat,lon&name=Cubbon%20Park` | A place (OSM node `n`, way `w` or relation `r` plus its id) |
| `?route=lat,lon;lat,lon&names=From\|To&mode=walk` | Directions; `mode` is `drive` (default), `moto`, `walk` or `bike`; up to 8 points |
| `?route=me;lat,lon` | Directions from wherever the person opening the link is |
| `?route=...&rr=1.…` | Directions on a kept road (see [Shared routes](#shared-routes)) |
| `?tip=1.…&to=lat,lon&name=…&note=…` | A road tip (see [Road tips](#road-tips)); `to`, `name` and `note` are optional |
| `?ask=1&to=lat,lon&name=…&question=…` | A question about the way to a place, opened as *Mark a road* |
| `?q=coffee` | Search results |
| `?cam=fi:C01503&ll=60.05374,23.99616` | A Disha Live camera (its catalogue id, and where it is) |
| `?go=home`, `?go=work`, `?go=parking` | Directions to your saved Home or Work, or a walk back to your parked car (these are the Android launcher shortcuts) |

The share buttons in the app produce these links.

## Shared routes

A route link used to carry only the stops, so the person opening it got whichever road the router chose that day. Now Share route works like this:

- **From "Your location"**, the share sheet asks first. The default, *From their location*, leaves your position out of the link, and they get directions from where they are, so the road may differ. *From where you are* puts your current position in the link, and they get the same road.
- **With a start in the link**, Disha checks the road before sending. It asks the router for the route again with a few points pinned along the chosen road (each with its heading, so the right carriageway is used) and checks that the answer is the same road. The link then carries `rr`: a simplified copy of the road, the pinned points, its length and a fingerprint of its turns. If the road can't be pinned, the sheet says so and sends a plain link.
- **Opening the link**, Disha asks for the pinned route again and compares it with the copy: in order, both ways, with headings, plus the length and turn fingerprint. Only a full match is called *Shared road*. A route that matches on the map but not in its turns is *Shared road, not confirmed*. If the road can't be found, or the router can't be reached, Disha says so, draws the shared road as a dotted line, and shows the ordinary routes. A 2D map can't tell a flyover from the road beneath it, which is why the turn fingerprint has to match too.

Editing the stops or the travel mode makes it a new plan and drops the shared road. A reroute during navigation can't keep it yet, and says so when it leaves it.

## Road tips

Often only the last part of a trip is hard: the right gate, the lane that is closed in the evening, the turn the router misses. Someone who knows the place can send that part as a road tip.

- **Asking.** In Directions, *Ask someone who knows* sends a link with the place and your question. Where you start from is not in it.
- **Answering.** The link opens *Mark a road*: tap where the tricky part starts, then where it ends (or *End at* the place). Disha draws the road between them, and a tap on another road makes it go that way instead. *Send a road tip* in Directions does the same for the part of your chosen route that differs from the usual way. Before anything is sent you see the exact stretch on the map and the exact message: the turns along it, how much longer or shorter it is than the router's own way (an estimate), the way of travelling, the date and your note, in English or Hindi.
- **The link** (`?tip=…`) carries only that stretch of road, in the direction to take it, plus the way of travelling, the date, the time difference and, if the sender keeps them, where it leads and a short note. It carries no one's start or trip. Links are kept under 1,900 characters so the Android app can open them; a long road is simplified to fit, and a tip that still doesn't fit asks for a shorter note or a shorter part.
- **Using it.** The reader sees the road with arrows, who it is for, how old it is (tips over 30 days old come with a warning) and the note. *Plan a route with this road* joins it to the reader's own start and checks that the route really uses it, in its direction. If it can't, Disha says so, draws the tip as a dotted line and shows the ordinary routes. A tip for driving isn't applied to walking or cycling, and Disha offers to switch. *Save for trips this way* keeps it as a road choice. *Open in Google Maps* hands over up to three points along the road as stops, after a warning that Google Maps may still take other roads between them.
- **During navigation** guidance comes only from the route. The note is never spoken.

## Privacy

- No account, no analytics, no cookies, no backend that stores anything. Saved places, lists, recents and settings stay in your browser's `localStorage`.
- Your browser contacts the services above directly, so they see your IP address and what they need to answer: the text you type in search plus a rounded position (your location if you allowed it, otherwise the map centre) to rank nearby results; the endpoints of a route (including "Your location" if you route from it); the point you search around for nearby places (your location if it is on screen, otherwise the map centre; in India only which files around it are loaded from GitHub, not the point itself); and the map area you view for tiles.
- Road choices (roads you chose to use or avoid) stay in `localStorage` on this device. They are never sent anywhere, except as points in the routing requests of trips they apply to, and "Clear all data" removes them.
- A shared route link leaves out a start at "Your location" unless you choose to include it. A link that keeps the road (`rr`) contains the road itself, start included, so anyone it is forwarded to can see it.
- A road tip contains the stretch of road, the date and anything the sender adds (the place, a note). A question contains the place and the question. Neither contains anyone's start, but anyone a link is forwarded to can read it, so don't put codes or private details in notes.
- Weather and air quality (on by default, off in Settings) ask Open-Meteo about the middle of the map. The coordinates are rounded to a 0.1 degree grid, about 11 km, before they are sent, so the service never sees the exact spot.
- Driving times with traffic (on by default, off in Settings) send the route, its start and end included, to TomTom through the relay when you plan a drive, and the road still ahead every 5 minutes during one. The relay runs on Cloudflare, which sees your IP address; TomTom does not. No name or account goes with it, and the relay's code keeps nothing.
- Road alerts load the files of the half-degree squares (about 55 km) a drive goes through from GitHub, which sees your IP address and those squares, not the route.
- The traffic colours (off by default) ask the relay for the road pictures of the area on screen. The relay runs on Cloudflare, which sees your IP address and the area; TomTom sees the area, but not your IP address. The relay's code keeps nothing.
- Offline maps and saved trips stay on the device, and "Clear all data" removes them. Saving one asks OpenFreeMap for its tiles (and GitHub for the places in it, and for a trip the road alerts on it), so they see your IP address and which area it is, not the route.
- Your parked car is stored only on the device, in `localStorage`, and removed by "Clear all data".
- Voice search: Disha never records or keeps audio. The listening is done by the phone's speech service in the Android app and by the browser's speech service in a browser, and those may send the audio to their maker (Chrome and most Android phones use Google's). What they hear comes back as text, and that text is searched like anything you type.
- Your language choice is a setting in `localStorage`; no language is requested from any server.
- Your location is used on the device to draw the blue dot and compass. It leaves the device only inside the requests described above.
- Disha Live: opening Live downloads the camera list for the area on screen from GitHub Pages; opening a camera loads its picture or video from that camera's owner (and a YouTube stream from YouTube's privacy-enhanced player), so they see your IP address. Saved and hidden cameras stay in `localStorage`. A report opens a prefilled GitHub form with the camera only.
- Answers to "Is this place here?" go to a small server (`tools/answers/worker.js`, a Cloudflare Worker): the place, the answer, a spot marked on the map, and a random number of this phone. No name, and not where you are. The server keeps that number and your network address only scrambled together with the place, so it cannot tell that two answers came from one phone. Settings > "Share my answers about places" turns it off
- The on-air list asks the relay one fixed question, the same for everyone. The relay runs on Cloudflare, which sees your IP address; YouTube does not. The relay's code keeps nothing about you.
- The real sun on the globe (off by default) loads today's clouds from clouds.matteason.co.uk, one picture that is the same for everyone. That server sees your IP address, and nothing about the map.
- "Clear all data" in Settings removes everything Disha stored.

## Project layout

```
index.html            page shell and MapLibre loader
css/app.css           all styles (light and dark)
js/
  main.js, app.js     start-up and wiring (map, panel, controls, links)
  config.js           services, limits, defaults
  map.js, mapstyle.js MapLibre wrapper, camera fitting, style patching
  planet.js           the planet and the sky of the globe view, loaded when the globe is on
  tiles.js            loading tiles from coarse to sharp, ahead of a flight, and again after a failure
  livetimes.js        driving times with live traffic, speed limits, and a faster way around a jam
  roadalerts.js       crossings, tolls and speed breakers on the way, and the limit at a point
  offline.js          offline maps: which tiles, downloading them, going on after a cut-off
  phoneplaces.js, tilenames.js, onphone.js  searching in the saved maps, and reading the names in a map tile
  savedtrip.js, connection.js  the route of a saved trip; is there internet?
  traffic.js          traffic colours: loading them, when to load it afresh, and stopping at the limit
  ownplaces.js, moreplaces.js, squares.js  our own files of places: OpenStreetMap, the other open lists, and how they are cut
  search.js, places.js  geocoding, place details, link building
  routing.js, instructions.js, navigation.js  route parsing, turn text, live guidance engine
  routelock.js        keeping a chosen road in a share link, and checking it when the link opens
  roadchoice.js       comparing routes, roads to use or avoid, and keeping to them when rerouting
  roadtip.js          road tips and questions: the link format, the message, the Google Maps hand-off
  plainmap.js         the simple map for phones that can't draw the full one
  geoloc.js, storage.js, pwa.js, net.js, format.js, geo.js, olc.js, digipin.js, openinghours.js, kinds.js
  weather.js, parking.js, trip.js, startview.js, voicesearch.js  weather and air quality, parked car, arrival message, where to open, voice search
  i18n.js, i18n-hi.js  interface language: t() and the Hindi table
  live/               Disha Live, loaded when first opened: the camera catalogue, the map layer, the player, saved cameras
  ui/                 bottom sheet, router, search UI, navigation UI, voice, dialogs
  ui/views/           explore, results, place, directions, saved, offline, settings, layers, tip, mark, live, camera
android/              Android app (WebView wrapper) built by GitHub Actions
android.html          download page for the APK, with install steps
sw.js, manifest.webmanifest, icons/   installable app and offline shell
globe/                the pictures and stars of the globe view, loaded when it is on
world/                a small picture of the world and its seas, borders, and names of cities, states and seas
land/                 the ground of the map: greenery, mountains and sea depth as shapes
roads/                roads between villages that OpenStreetMap does not have
fonts/                the map's letters, for all scripts of India
offline/              India's cities and towns for the list of offline maps, and how large a map is where
tests/                unit tests, a headless browser smoke test, and checks inside the real map engine
tools/                stamp-sw.mjs: writes the app version into sw.js; land/, world/ and offline/: make the files in the folders of that name; traffic/ and onair/: the relays for live traffic and for what is on air
```

No framework, no bundler. Dynamic text is always inserted with `textContent`, because map data is untrusted.

## Tests

```bash
npm test        # unit tests on Node's built-in runner (Node 22 in CI), no dependencies
```

The unit tests cover geometry, formatting, opening hours, search parsing, route parsing, the navigation engine (including arrival cases replayed from product research: a parallel road, a GPS jump, a loop past the end), kept roads in links (two different chosen roads to one place must each reopen on their own road or be reported as different, never falsely confirmed), road choices (where routes differ, turns and time in that part, choices that apply only in their direction, rejoining a kept road only going forward), road tips (the link carries no start, survives damage checks, stays short enough for the Android app even with Hindi, joins a reader starting elsewhere, and is never driven the wrong way), map style patching, parked-car storage, weather and air-quality parsing, voice search, the arrival message, where the map opens, the helpers the Android app calls into for voice and location, offline maps (which tiles belong to a city or a road, the rules for downloads, going on after a cut-off, an update that fails, a phone that is full, a map the phone has deleted), searching in them (other spellings, Hindi, the part of town, what the phone says when the search service is down), and the translations (every sentence passed to `t()` has a Hindi entry, `{placeholders}` match, no entry is left behind after a wording change, and Hindi search words work).

There is also a headless browser smoke test:

```bash
node tests/ui/smoke.mjs      # needs Playwright and Chrome; set CHROME_PATH if Chrome is elsewhere
```

Disha Live has its own browser test, against a fake camera catalogue and fake camera servers:

```bash
node tests/ui/live.mjs
```

It checks the layer (counts when zoomed out, cameras when zoomed in, the filter), each kind of camera (photo, clip, live stream with and without hls.js, YouTube), that nothing is called live unless it plays as live, fallbacks to the photo, saving, sharing, links, reporting and hiding, low-data mode, the driving and navigation blocks, a catalogue that can't load, Hindi and desktop.

The main smoke test drives the real UI through search, places, directions, navigation, shared roads, road choices, road tips (asking, marking, sending, opening and using one), saving, parking, weather, voice search, the Android hooks, settings, the Hindi interface (including a scan for any English left on each screen, and a 320 px wide phone) and layout checks on phone and desktop sizes. To stay deterministic it swaps MapLibre for a small stub and mocks every online service, so it verifies logic, flows and layout, not how the real map renders and not how the live services behave. Screenshots are written to `$SHOTS` (default `./screenshots`).

`js/tiles.js` hooks into parts of MapLibre that are not public, so it has a test of its own inside the real engine:

```bash
node tests/engine/tiles.mjs  # the same needs, plus both engines: from the CDN, or MAPLIBRE_DIR=folder/with/their/files
```

Run it first when changing the MapLibre version. It uses plain coloured tiles from no server, and checks what is drawn on the flat map and on the globe, for pictures (satellite) and for shapes and labels (the normal map): coarse tiles while sharp ones load, only the sharp ones after, no blur over places already seen, no double labels, the end of a flight loaded early and nothing on the way, and recovery after a lost connection.

`js/planet.js`, the planet of the globe view, is tested the same way (`node tests/engine/planet.mjs`): that it lies exactly on the map from any side, fades into it, leaves the map's own drawing untouched, comes back after the phone threw the drawing away, steps down on a slow phone, that stars and light come to rest after a turn, where Dhruv Tara is, that the sunrise plays once and leaves nothing behind, that its big pictures are only loaded when Earth is about to be seen and given back after a while, and that without the internet the map stays and the planet comes when the internet does.

What only shows with the whole app and the real engine together has a test too (`node tests/engine/app.mjs`): the start with its sunrise and flight, that nothing is drawn while nobody touches the map, pins behind Earth, a finger on empty space, the bar for the sun, quick switching between looks, and the ground under the planet with 3D terrain.

Offline maps have a test with everything real: the app and its service worker, the map engine, OpenFreeMap's tiles and a route.

```bash
node tests/engine/offline.mjs   # needs Playwright, Chrome and the internet; downloads about 12 MB of map
```

It saves Jaipur and closes the app in the middle, lets it go on the next day, saves the road to Ajmer, updates the app, and then takes the internet away: everything has to be there, in places nobody has looked at before. Run it after changing `js/offline.js` or `sw.js`.

## Adding or fixing a language

Every sentence in the code is written in English and passed through `t()` (`js/i18n.js`), so English is the source and needs no table. `js/i18n-hi.js` maps each English sentence to Hindi; `{name}` marks a value filled in when the text is drawn and must appear in the translation too. A sentence with no entry shows in English.

- After changing any app file, run `node tools/stamp-sw.mjs` and commit `sw.js`. Its `VERSION` is a hash of the cached files; that change is how phones learn there is a new copy, which they save in the background and use from the next open. `npm test` fails if the stamp is stale.
- The map adapts to slow phones by itself (`js/perf.js`): if frames stay slow while moving, it lowers the drawing resolution and hides 3D buildings. If it is the globe that is slow, only the planet is drawn coarser while it moves, and the map stays as it is. Seven quick taps on the credits line in Settings, About, shows a frame-rate meter.
- To fix a Hindi sentence, change its value in `js/i18n-hi.js`. `npm test` checks that the placeholders still match.
- To add a language, copy `js/i18n-hi.js` to `js/i18n-xx.js`, translate the values, add the code to `UI_LANGUAGES` and `loadLanguage` in `js/i18n.js` and the file to `APP_FILES` in `sw.js`, add its name (in its own language) to the choice in `js/ui/views/settings.js`, and add the table to `TABLES` in `tests/i18n.test.js`. Those tests scan the code and tell you which sentences are still missing.
- Words with two meanings use `tx('context', 'word')` and a key written `context|word`. Saved data (place names, labels, list names) is always kept in English and translated only when drawn, so changing language never changes what is stored.

## Contributing

Issues and pull requests are welcome. Please keep the app dependency-free and keyless by default, and send service calls through `getJSON` and the per-service `limiter` in `js/net.js` so the rate limits apply.

## Credits and licenses

Disha's own code is released under the [MIT License](LICENSE).

Built with [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause). Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Tiles and style by [OpenFreeMap](https://openfreemap.org), using the [OpenMapTiles](https://openmaptiles.org) schema. Satellite imagery © Esri, Maxar, Earthstar Geographics. Terrain © Mapzen, Tilezen, SRTM, USGS. Traffic © TomTom. Railway overlay © OpenRailwayMap. Ground made from [ESA WorldCover 2021](https://esa-worldcover.org) (© ESA WorldCover project, contains modified Copernicus Sentinel data, CC BY 4.0). Village roads: Ministry of Rural Development, 2022, PMGSY Rural Connectivity Datasets, https://geosadak-pmgsy.nic.in/opendata/, published under the [Government Open Data License – India](https://data.gov.in/government-open-data-license-india). Building footprints by Google and Microsoft, merged by VIDA (ODbL). City sizes from [GeoNames](https://www.geonames.org) (CC BY 4.0). The map's letters are [Anek](https://github.com/EkType/Anek) by Ek Type ([SIL Open Font License](fonts/anek/OFL.txt)). World picture based on NASA's Blue Marble: Next Generation; coarse seas and lakes made with Natural Earth. Search by Photon (Komoot) and Nominatim; routing by Valhalla and OSRM on FOSSGIS servers. Place photos and summaries from Wikipedia and Wikidata.
