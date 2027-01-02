// Disha: wires everything together. Creates the map, the panel and the router, registers the
// views, and connects map taps, the search box, location and settings to each other.

import { CONFIG } from './config.js';
import { MapView } from './map.js';
import { Locator } from './geoloc.js';
import { Panel } from './ui/sheet.js';
import { Router } from './ui/router.js';
import { SearchUI } from './ui/search-ui.js';
import { Navigator } from './ui/nav.js';
import { openLayers } from './ui/views/layers.js';
import explore from './ui/views/explore.js';
import results from './ui/views/results.js';
import placeView from './ui/views/place.js';
import directionsView, { toWaypoint } from './ui/views/directions.js';
import saved from './ui/views/saved.js';
import settingsView from './ui/views/settings.js';
import offlineView, { frameView, mapName, townPlaces } from './ui/views/offline.js';
import tipView from './ui/views/tip.js';
import markView from './ui/views/mark.js';
import addView from './ui/views/add.js';
import { startAdded, canAdd } from './added.js';
import { h, ic, toast, dismissToast, closeModal, isDesktopLayout, frameThrottle } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { CATEGORIES, GROUP_COLORS } from './kinds.js';
import { setupSun } from './ui/sunbar.js';
import { parseLinkParams, fetchById } from './places.js';
import { reverseGeocode, searchText } from './search.js';
import { levelForZoom } from './areas.js';
import { haversine, sliceLine } from './geo.js';
import { differences } from './roadchoice.js';
import { LiveTimes } from './livetimes.js';
import { landFor } from './land.js';
import { villageFor } from './village.js';
import { landAt, villageAt, letterFiles } from './mapstyle.js';
import { OfflineMaps } from './offline.js';
import { PhonePlaces, keepPlaces } from './phoneplaces.js';
import { PhoneRoutes } from './phoneroutes.js';
import { MainFile } from './mainfile.js';
import { onPhone } from './onphone.js';
import { unpackTrip } from './savedtrip.js';
import { Connection } from './connection.js';
import { fmtDistance } from './format.js';
import { getSettings, setSetting, on, addRecent, getLastView, setLastView, getJSON, setJSON, pinId, getParking, setParking, getHome, getWork } from './storage.js';
import { parkingPlace } from './parking.js';
import { Closures } from './closures.js';
import { watchClosures, openClosure } from './ui/closures.js';
import { initWeather } from './ui/weather.js';
import { showMorePlaces } from './ui/morelayer.js';
import { startAnswers } from './answers.js';
import { startPlan, locationPermission } from './startview.js';
import { debounce, isAbort } from './net.js';
import { t, placeName } from './i18n.js';

const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------------------------------------
// theme

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

export function resolveTheme(setting) {
  if (setting === 'dark') return 'dark';
  if (setting === 'light') return 'light';
  return darkQuery.matches ? 'dark' : 'light';
}

function applyTheme(setting) {
  const t = resolveTheme(setting);
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#17181c' : '#ffffff');
  try { if (window.DishaAndroid && typeof window.DishaAndroid.setBars === 'function') window.DishaAndroid.setBars(t === 'dark' ? '#17181c' : '#ffffff', t === 'dark'); } catch { /* not in the Android app */ }
  return t;
}

function styleOptions(s, theme) {
  return {
    theme, basemap: s.basemap, lang: s.mapLang, buildings3d: s.buildings3d, hillshade: s.hillshade,
    terrain3d: s.terrain3d, rail: s.rail, traffic: s.traffic, globe: s.globe,
  };
}

function homeView() {
  const last = getLastView();
  if (last && Array.isArray(last.center) && Number.isFinite(last.zoom)) return last;
  const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  return /Kolkata|Calcutta/.test(tz) ? CONFIG.homeViews.india : CONFIG.homeViews.world;
}

// ---------------------------------------------------------------------------------------------

export async function initApp() {
  const settings0 = getSettings();
  const theme0 = applyTheme(settings0.theme);

  const ctx = {
    settings: getSettings,
    loc: new Locator(),
    liveTimes: new LiveTimes(),
    closures: new Closures(),
    net: new Connection(),
    offline: new OfflineMaps({ also: keepPlaces, land: async (tiles) => (await Promise.all([landFor(tiles, landAt()), villageFor(tiles, villageAt()).catch(() => [])])).flat(), letters: letterFiles() }),
    state: { place: null },
    dir: null,
    navActive: false,
    toast,
    topVisible: true,
  };

  // without internet, the search looks in the maps that are saved here
  ctx.phone = onPhone.places = new PhonePlaces(ctx.offline, { offline: () => ctx.net.offline, failed: () => ctx.net.check() });
  // and new routes are found in them
  ctx.mainFile = new MainFile();
  ctx.phoneRoutes = onPhone.routes = new PhoneRoutes(ctx.offline, { main: ctx.mainFile, offline: () => ctx.net.offline, failed: () => ctx.net.check() });
  onPhone.towns = () => (ctx.mainFile.there ? townPlaces : null);

  // ---- controls icons ----
  $('#c-layers').innerHTML = icon('layers', { size: 22 });
  $('#c-live').innerHTML = icon('live', { size: 22 });
  $('#c-zin').innerHTML = icon('plus', { size: 22 });
  $('#c-zout').innerHTML = icon('minus', { size: 22 });
  $('#c-compass').innerHTML = `<span class="needle">${icon('navigate', { size: 22, sw: 1.6 })}</span>`;
  const locateBtn = $('#c-locate');

  // ---- panel ----
  const appEl = $('#app');
  const topEl = $('#top');
  ctx.panel = new Panel($('#panel'), $('#panel-scroll'), {
    onChange: ({ snap, dragging, desktop }) => {
      appEl.classList.toggle('sheet-drag', !!dragging);
      topEl.classList.toggle('away', !desktop && snap === 'full' && !dragging);
      $('#controls').classList.toggle('hide', !desktop && snap === 'full');
      if (!dragging) ctx.onPanel?.(snap);
    },
    onDismiss: () => { if (ctx.router.viewName === 'place' || ctx.router.viewName === 'results') ctx.router.back(); },
  });

  ctx.insets = () => {
    const vh = appEl.clientHeight || window.innerHeight;
    const safeT = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-t')) || 0;
    if (isDesktopLayout()) return { top: 90, right: 84, bottom: 28, left: 392 + 12 + 24 };
    const chips = !$('#chips').hidden && ctx.topVisible;
    const top = ctx.topVisible ? safeT + (chips ? 124 : 76) : safeT + 28;
    return { top, right: 64, bottom: Math.min(ctx.panel.height, vh * 0.62) + 48, left: 14 };
  };

  // ---- map ----
  const startView = homeView();
  // Satellite pictures cannot be saved. When Disha opens without internet, the normal map stands in for them.
  let standIn = ctx.net.offline && settings0.basemap === 'satellite';
  let map;
  try {
    map = await MapView.create($('#map'), {
      style: { ...styleOptions(settings0, theme0), ...(standIn ? { basemap: 'map' } : {}) },
      getInsets: () => ctx.insets(),
      center: startView.center,
      zoom: startView.zoom,
      dawn: !Object.keys(parseLinkParams(location.search)).length, // a link has somewhere to go
      units: settings0.units,
      sun: settings0.globeSun === 'now' ? 'now' : null,
    });
  } catch (e) {
    console.error(e);
    throw e;
  }
  ctx.map = map;
  // the parked car stays on the map until it is cleared
  map.setParking(getParking());
  on('parking', () => map.setParking(getParking()));
  if (map.plain) toast(t('This phone can’t draw the full map, so Disha shows a simple one: your routes and places, without streets. Directions lists every step.'), { ms: 9000 });
  else if (map.degraded) toast(t('Using a simpler map: the detailed map style could not be loaded.'), { ms: 6000 });

  // attribution (required by the data licences)
  const attrib = $('#attrib');
  attrib.innerHTML = '';
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  attrib.append(link('https://openfreemap.org', 'OpenFreeMap'), ' ', link('https://openmaptiles.org/', '© OpenMapTiles'), ' Data from ', link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')); // (the others, such as ESA WorldCover for the ground, are named in Settings: one line here)
  const refreshAttrib = () => {
    const earth = !!map.planet?.seen; // the pictures of the globe view are named while they are shown
    attrib.querySelectorAll('.extra').forEach((n) => n.remove());
    if (getSettings().basemap === 'satellite') attrib.append(h('span', { class: 'extra' }, ` · Imagery © Esri, Maxar · NASA${earth ? ' · Solar System Scope (CC BY 4.0)' : ''}${earth && map.sun !== null ? ' · Contains modified EUMETSAT data' : ''}`));
    if (getSettings().hillshade || getSettings().terrain3d) attrib.append(h('span', { class: 'extra' }, ' · Terrain © Mapzen, USGS'));
    if (getSettings().rail) attrib.append(h('span', { class: 'extra' }, ' · © OpenRailwayMap'));
    if (getSettings().traffic || getSettings().closures) attrib.append(h('span', { class: 'extra' }, ' · Traffic © TomTom'));
  };
  refreshAttrib();
  map.on('sun', refreshAttrib);
  map.on('earth', refreshAttrib);

  // ---- router, views ----
  ctx.router = new Router(ctx);
  ctx.router.register('explore', explore);
  ctx.router.register('results', results);
  ctx.router.register('place', placeView);
  ctx.router.register('directions', directionsView);
  ctx.router.register('saved', saved);
  ctx.router.register('settings', settingsView);
  ctx.router.register('offline', offlineView);
  ctx.router.register('frame', frameView);
  ctx.router.register('tip', tipView);
  ctx.router.register('mark', markView);
  ctx.router.register('add', addView);

  // Disha Live (public cameras) is loaded the first time it is opened.
  let liveMod = null;
  const ensureLive = async () => {
    if (!liveMod) {
      const mod = await import('./live/index.js');
      mod.setupLive(ctx);
      liveMod = mod;
    }
    return liveMod;
  };
  ctx.router.register('live', (c, p) => liveMod.liveView(c, p));
  ctx.router.register('camera', (c, p) => liveMod.cameraView(c, p));
  ctx.router.register('onair', (c, p) => liveMod.onAirView(c, p));
  ctx.router.register('worldlive', (c, p) => liveMod.worldLiveView(c, p));
  ctx.openLive = async () => {
    if (ctx.navActive) { toast(t('Camera views are off while you navigate.')); return; }
    try { await ensureLive(); } catch (e) { console.warn(e); toast(t('Couldn’t open live cameras. Check your connection.')); return; }
    if (ctx.router.viewName !== 'live') ctx.router.open('live', {});
  };
  ctx.openCamera = async (target) => {
    try { await ensureLive(); } catch (e) { console.warn(e); toast(t('Couldn’t open live cameras. Check your connection.')); return; }
    ctx.router.open('camera', target);
  };

  ctx.search = new SearchUI(ctx);
  ctx.navigator = new Navigator(ctx);

  // ---- chips ----
  const chips = $('#chips');
  const chipEls = new Map();
  for (const c of CATEGORIES.slice(0, 12)) {
    const b = h('button', { type: 'button', class: 'chip', onClick: () => ctx.openCategory(c) },
      h('span', { class: 'cdot', style: { background: GROUP_COLORS[c.group] } }, ic(c.icon, { size: 14, sw: 2.4 })), t(c.label));
    chipEls.set(c.id, b);
    chips.append(b);
  }

  ctx.onView = (name, inst) => {
    const showChips = name === 'explore' || name === 'results';
    chips.hidden = !showChips;
    const place = ctx.state.place;
    ctx.search.setText(name === 'place' && place ? placeName(place.name) : '');
    const active = name === 'results' ? inst.categoryId : null;
    for (const [id, el] of chipEls) el.classList.toggle('on', id === active);
    // These screens have their own header and hide the search bar themselves (a tap there would leave them).
    if (!['directions', 'tip', 'mark', 'frame', 'add'].includes(name) && !ctx.navActive) ctx.setTopVisible(true);
    if (name !== 'place') ctx.state.place = null;
    liveMod?.onView(ctx, name);
    $('#c-live').classList.toggle('on', !!liveMod?.LIVE_VIEWS.has(name));
    ctx.panel.apply(true); // keep camera insets in step with the new snap
  };

  ctx.setTopVisible = (on_) => {
    ctx.topVisible = on_;
    topEl.hidden = !on_;
  };

  ctx.showResults = (places) => map.setResults(places);

  // Backing out of the search box restores whatever the box showed before.
  ctx.onSearchClosed = () => {
    const place = ctx.state.place;
    ctx.search.setText(ctx.router.viewName === 'place' && place ? placeName(place.name) : '');
  };

  // ---- opening things ----
  ctx.openPlace = (place, { fly = 'focus', remember = true, fromResults = false } = {}) => {
    if (remember && !place.isPin) addRecent(place);
    ctx.state.place = place;
    const replace = ctx.router.viewName === 'place';
    ctx.router.open('place', { place, fly: fromResults && fly === 'focus' ? 'pan' : fly }, { replace });
  };

  ctx.openSearchResults = (query) => {
    const replace = ctx.router.viewName === 'results';
    ctx.router.open('results', { query, title: query }, { replace });
  };

  /**
   * Category searches look around a point, at any zoom: `at` if given, else the person's location when
   * it is on screen, else the middle of the map. Zoomed far out it is the location too. A tap always
   * answers at once, since a first location can take seconds, and if no location comes it says why
   * and lowers the sheet, because zooming in on the map is then the way to search.
   */
  ctx.openCategory = async (cat, { at = null } = {}) => {
    const v = map.view();
    const me = ctx.loc.last;
    const [w, s, e, n] = v.bbox;
    const meOnScreen = me && me.lon >= w && me.lon <= e && me.lat >= s && me.lat <= n;
    // One category after the other, without touching the map in between: around the same spot, also
    // when a far result has zoomed the map out.
    const again = ctx.router.viewName === 'results' && ctx.searchedFrom;
    let center = at || again || (meOnScreen ? [me.lon, me.lat] : v.center);
    if (!at && !again && v.zoom < 11) {
      let fix = ctx.loc.last, error = null;
      if (!fix) {
        const waiting = toast(t('Finding your location…'), { ms: 15000 });
        // a position the phone took in the last few minutes is close enough for "nearby"
        try { fix = await ctx.loc.once({ maxAgeMs: 5 * 60000, timeout: 10000 }); } catch (e) { error = e; }
        dismissToast(waiting);
      }
      if (!fix) {
        ctx.panel.setSnap('half');
        if (error && error.code === 1) {
          toast(window.DishaAndroid
            ? t('Zoom in on the map to search there. Or turn location on for Disha in your phone’s Settings, under Apps, Disha, Permissions.')
            : t('Zoom in on the map to search there. Or allow location for this site in your browser’s settings.'), { ms: 9000 });
        } else {
          toast(t('Couldn’t find your location. Zoom in on the map to search there, or try again.'),
            { ms: 9000, action: { label: t('Try again'), onClick: () => ctx.openCategory(cat) } });
        }
        return;
      }
      center = [fix.lon, fix.lat];
      map.goTo(fix.lon, fix.lat, { zoom: 14.5, duration: 0 });
      showMe(fix);
    }
    const replace = ctx.router.viewName === 'results';
    // around a place on the way (parking at the end of a trip), far away is no use
    const inst = { category: cat, title: cat.label, center, reach: at ? 10000 : undefined };
    ctx.router.open('results', inst, { replace });
  };

  // ---- parking ----
  ctx.parkHere = (place) => {
    const p = setParking({ lat: place.lat, lon: place.lon, address: place.address || '' });
    if (!p) return false;
    toast(t('Parking saved'), { action: { label: t('View'), onClick: () => ctx.openPlace(parkingPlace(p), { fly: 'focus', remember: false }) } });
    return true;
  };
  ctx.saveParking = async () => {
    let fix = ctx.loc.last && Date.now() - ctx.loc.last.ts < 90000 ? ctx.loc.last : null;
    if (!fix) {
      toast(t('Finding your location…'), { ms: 2500 });
      try { fix = await ctx.loc.once({ timeout: 10000 }); } catch { fix = null; }
    }
    if (!fix) { toast(t("Couldn't find your location. Turn location on and try again."), { ms: 5000 }); return false; }
    return ctx.parkHere({ lat: fix.lat, lon: fix.lon });
  };

  /** Look for parking around a point (the arrival card uses this). */
  ctx.findParkingNear = (pt) => {
    const cat = CATEGORIES.find((c) => c.id === 'parking');
    if (!cat || !Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lon)) return;
    map.goTo(pt.lon, pt.lat, { zoom: 16.2, duration: 0 });
    ctx.openCategory(cat, { at: [pt.lon, pt.lat] });
  };

  ctx.directionsTo = (to, { autoStart = false, from = null, mode = null, tip = null } = {}) => {
    const fix = ctx.loc.last;
    let origin;
    if (from) origin = toWaypoint(from);
    else if (fix && Date.now() - fix.ts < 120000) origin = { isMe: true, lat: fix.lat, lon: fix.lon, name: 'Your location', kind: 'generic' };
    else if (ctx.loc.supported && ctx.loc.state !== 'denied') origin = { isMe: true, lat: NaN, lon: NaN, name: 'Your location', kind: 'generic' };
    else origin = null;
    ctx.dir = {
      waypoints: [origin, to ? toWaypoint(to) : null],
      mode: mode || getSettings().mode || 'drive',
      routes: [], selectedId: null, status: 'idle', est: {}, autoStart: !!autoStart,
      tip, // a road tip to join to this trip (roadtip.js)
    };
    if (autoStart) ctx.navigator.voice.unlock();
    const replace = ctx.router.viewName === 'directions';
    ctx.router.open('directions', {}, { replace });
    if (!to) setTimeout(() => ctx.router.cur?.inst?.editWaypoint?.(1), 60);
  };

  /** A trip saved for use without internet: its own route, at once. If that is gone, the same trip planned anew. */
  ctx.openTrip = async (saved) => {
    const trip = unpackTrip(await ctx.offline.trip(saved.id).catch(() => null));
    const replace = ctx.router.viewName === 'directions';
    if (trip) {
      const { route, mode, waypoints } = trip;
      ctx.dir = { waypoints, mode, routes: [route], selectedId: route.id, status: 'ready', est: { [mode]: { duration: route.duration, distance: route.distance } }, autoStart: false, savedAt: saved.at || Date.now() };
    } else {
      const stops = (saved.spots || []).map(([lon, lat], i, all) => toWaypoint({ lat, lon, name: i === 0 ? saved.from || '' : i === all.length - 1 ? saved.name : '', kind: 'generic', id: pinId(lat, lon) }));
      if (stops.length && !saved.from) stops[0] = toWaypoint({ isMe: true, lat: NaN, lon: NaN }); // it began at "Your location": from where they are now
      if (stops.length < 2) return;
      ctx.dir = { waypoints: stops, mode: saved.key?.split(':')[1] || 'drive', routes: [], selectedId: null, status: 'idle', est: {}, autoStart: false };
    }
    ctx.router.open('directions', {}, { replace });
  };

  ctx.startNavigation = ({ simulate = false } = {}) => {
    const d = ctx.dir;
    const route = d && (d.routes.find((r) => r.id === d.selectedId) || d.routes[0]);
    if (!route) return;
    if (!simulate && ctx.loc.state === 'denied') {
      toast(t('Location is blocked for this site. Allow it in your browser settings, or use Preview.'), { ms: 6000 });
      return;
    }
    // A road picked over the first suggestion, kept from a link or chosen on the map: rerouting
    // keeps to it where it can, stays off avoided roads, and says so when it cannot.
    const byTraffic = !!route.byTraffic && route === d.routes[0];
    const chosen = route !== d.routes[0] || !!route.shared || !!route.byChoice;
    const keeps = [...(route.keeps || [])];
    const avoids = [...(route.avoids || [])];
    if (route.shared === 'same' || route.shared === 'unsure') keeps.push(route.coords);
    else if (route !== d.routes[0] && !route.byChoice) {
      for (const x of differences(d.routes[0], route)) keeps.push(sliceLine(route.coords, route.cum, x.b.from, x.b.to));
    }
    ctx.navigator.start({ route, waypoints: d.waypoints.map((w) => ({ ...w })), mode: d.mode, simulate, chosen, keeps, avoids, byTraffic });
  };

  ctx.pickPlace = (mode) => ctx.search.pick(mode);

  // ---- navigation mode: hide the planning UI, show it again afterwards ----
  ctx.enterNav = () => {
    ctx.navActive = true;
    ctx.panel.lock(true);
    appEl.style.setProperty('--ph', '0px');
    ctx.setTopVisible(false);
    $('#controls').hidden = true;
    appEl.classList.add('navigating');
    $('#nav').hidden = false;
  };

  ctx.exitNav = () => {
    ctx.navActive = false;
    $('#nav').hidden = true;
    $('#controls').hidden = false;
    appEl.classList.remove('navigating');
    ctx.panel.lock(false);
    ctx.panel.apply(false);
    map.setUser(ctx.loc.last || null);
    map.level();
    if (ctx.loc.state === 'on') ctx.loc.watch({ high: false });
    ctx.router.refresh();
    if (ctx.updateWaits) setTimeout(() => ctx.offerUpdate(), 1500);
  };

  // ---- choosing a point on the map (for directions and Home/Work) ----
  // While a banner is up (pick a spot, measure) the search bar is tucked away so they don't overlap.
  let banner = null;
  let topBefore = true;
  const showBanner = (node) => {
    hideBanner(false);
    topBefore = ctx.topVisible;
    ctx.setTopVisible(false);
    banner = node;
    appEl.append(node);
  };
  function hideBanner(restore = true) {
    if (!banner) return;
    banner.remove();
    banner = null;
    if (restore) ctx.setTopVisible(topBefore);
  }

  let mapPick = null;
  ctx.pickOnMap = ({ title, onPick, onCancel = null }) => {
    mapPick = onPick;
    ctx.panel.setSnap('peek');
    showBanner(h('div', { class: 'map-banner', role: 'status' }, ic('crosshair', { size: 18 }), h('span', null, title || t('Tap a spot on the map')),
      h('button', { type: 'button', class: 'quiet', onClick: () => { endPick(); if (onCancel) onCancel(); } }, t('Cancel'))));
  };
  function endPick() { mapPick = null; hideBanner(); ctx.panel.apply(true); }

  /** Show a stretch of road (a saved road choice) on the map until Done. */
  ctx.showStretch = (coords, label) => {
    ctx.panel.setSnap('peek');
    map.setReference(coords);
    map.fitCoords(coords, { maxZoom: 17 });
    const done = () => { map.setReference(null); hideBanner(); ctx.panel.apply(true); };
    showBanner(h('div', { class: 'map-banner', role: 'status' }, ic('route', { size: 18 }), h('span', null, label),
      h('button', { type: 'button', class: 'quiet', onClick: done }, t('Done'))));
  };
  function finishPick(place) {
    const cb = mapPick;
    endPick();
    if (cb) cb(place);
  }

  // ---- measuring distances ----
  const measure = { on: false, points: [], total: null, off: null };
  ctx.measure = {
    start() {
      measure.on = true;
      measure.points = [];
      map.setMeasuring(true);
      ctx.panel.setSnap('peek');
      measure.total = h('b', null, t('Tap the map to add points'));
      showBanner(h('div', { class: 'map-banner', role: 'status' }, ic('ruler', { size: 18 }), measure.total,
        h('button', { type: 'button', onClick: () => { measure.points.pop(); ctx.measure.update(); } }, t('Undo')),
        h('button', { type: 'button', class: 'quiet', onClick: () => ctx.measure.stop() }, t('Done'))));
      measure.off?.();
      measure.off = map.on('measure-point', (p) => { measure.points.push(p); ctx.measure.update(); });
    },
    update() {
      map.setMeasure(measure.points);
      let d = 0;
      for (let i = 1; i < measure.points.length; i++) d += haversine(measure.points[i - 1].lat, measure.points[i - 1].lon, measure.points[i].lat, measure.points[i].lon);
      measure.total.textContent = measure.points.length > 1 ? fmtDistance(d, getSettings().units) : t('Tap the map to add points');
    },
    stop() {
      measure.on = false;
      map.setMeasuring(false);
      map.setMeasure([]);
      measure.off?.();
      measure.off = null;
      hideBanner();
      ctx.panel.apply(true);
    },
  };

  // ---- map taps ----
  const dropPin = (lat, lon) => ({ id: pinId(lat, lon), name: 'Dropped pin', address: '', lat, lon, kind: 'generic', label: 'Dropped pin', isPin: true, source: 'pin' });
  const blockPlaceTaps = () => ctx.navActive || ['directions', 'frame'].includes(ctx.router.viewName) || (ctx.router.overlayOpen && ctx.router.top.id !== 'sun');

  /** "Add a missing place" at a spot. Without one: in the middle of the map, if that is close enough to mean anything. */
  ctx.addPlaceAt = (at) => {
    const v = map.view(), [lon, lat] = at ? [at.lon, at.lat] : v.center;
    if (!at && v.zoom < 15) { toast(t('Zoom in to the street first. Then press and hold the exact spot.'), { ms: 6000 }); ctx.panel.setSnap('peek'); return; }
    if (!canAdd(lat, lon)) { toast(t('Places can only be added in India for now.')); return; }
    ctx.router.open('add', { lat, lon });
  };

  map.on('poi', (p) => {
    if (mapPick) { finishPick(p); return; }
    if (ctx.movePin) { ctx.movePin(p); return; }
    if (blockPlaceTaps()) return;
    ctx.openPlace(p, { fly: 'pan' });
  });
  map.on('place-label', (p) => {
    if (mapPick) { finishPick(p); return; }
    if (ctx.movePin) { ctx.movePin(p); return; }
    if (blockPlaceTaps()) return;
    ctx.openPlace(p, { fly: 'pan' }); // and then to all of it, once its size is known
  });
  map.on('empty-click', async ({ lat, lon, space }) => {
    if (mapPick) {
      if (space) return; // beside the globe there is no place to pick
      const pin = dropPin(lat, lon);
      try { const r = await reverseGeocode(lat, lon); finishPick(r); } catch { finishPick(pin); }
      return;
    }
    if (ctx.movePin) { if (!space) ctx.movePin({ lat, lon }); return; }
    if (blockPlaceTaps()) return;
    const v = ctx.router.viewName;
    if (v === 'place') ctx.router.back();
    else if (v === 'explore' && ctx.panel.snap !== 'peek') ctx.panel.setSnap('peek');
  });
  ctx.pinExactly = (lat, lon, fly = 'focus') => ctx.openPlace(dropPin(lat, lon), { fly, remember: false });
  map.on('longpress', ({ lat, lon, label }) => {
    if (blockPlaceTaps()) return;
    if (mapPick) { finishPick(dropPin(lat, lon)); return; }
    if (ctx.movePin) { ctx.movePin({ lat, lon }); return; }
    // From far away a finger covers a whole district: then it means the area, or the name it is on.
    const level = levelForZoom(map.view().zoom);
    if (!level) ctx.pinExactly(lat, lon, 'pan');
    else if (label) ctx.openPlace({ ...label, pressed: { lat, lon } }, { fly: 'pan', remember: false });
    else ctx.openPlace({ id: `a:${level}:${lat.toFixed(4)},${lon.toFixed(4)}`, name: '', address: '', lat, lon, kind: level, label: '', source: 'press', finding: true, pressed: { lat, lon } }, { fly: false, remember: false });
  });
  map.on('parking-click', () => {
    if (blockPlaceTaps()) return;
    const place = parkingPlace(getParking());
    if (place) ctx.openPlace(place, { fly: 'focus', remember: false });
  });
  const toOffline = () => (ctx.router.viewName === 'offline' ? null : { label: t('Offline maps'), onClick: () => ctx.router.open('offline') });
  // Something on the screen cannot be loaded. Without internet that is no surprise wherever the map isn't
  // saved, so it is said once, with a way to the maps that are.
  let toldOffline = false;
  map.on('maperror', async () => {
    if (await ctx.net.check()) { toast(t('Having trouble loading the map. Check your connection.'), { ms: 5000 }); return; }
    if (toldOffline) return;
    toldOffline = true;
    if (getSettings().basemap === 'satellite' && !standIn) toast(t('No internet, so satellite pictures can’t load.'), { ms: 7000, action: { label: t('Normal map'), onClick: () => setSetting('basemap', 'map') } });
    else toast(t('No internet. This part of the map isn’t saved on your phone.'), { ms: 6000, action: ctx.navActive ? null : toOffline() });
  });
  const showClosures = watchClosures(ctx);
  map.on('closure', (a) => { if (!blockPlaceTaps()) openClosure(ctx, a); });
  map.on('trafficstop', ({ limit }) => toast(limit
    ? t('Live traffic has reached its limit for now. Disha will try again in a while.')
    : t('Live traffic isn’t available right now. Disha will try again in a while.'), { ms: 6000 }));

  // ---- controls ----
  $('#c-layers').addEventListener('click', () => openLayers(ctx));
  $('#c-live').addEventListener('click', () => {
    if (liveMod?.LIVE_VIEWS.has(ctx.router.viewName)) ctx.router.home();
    else ctx.openLive();
  });
  $('#c-zin').addEventListener('click', () => map.zoomBy(1));
  $('#c-zout').addEventListener('click', () => map.zoomBy(-1));
  $('#c-compass').addEventListener('click', () => map.resetNorth());
  map.on('north-star', ({ turned }) => { if (!turned) toast(t('Dhruv Tara shows where north is. North is up already.')); });
  const tiltBtn = $('#c-tilt');
  tiltBtn.addEventListener('click', () => map.toggleTilt());
  const needle = $('#c-compass .needle');
  const compassBtn = $('#c-compass');
  let turned = '';
  map.on('rotate', ({ bearing, pitch }) => {
    const now = `${bearing},${pitch > 3}`;
    if (now === turned) return; // most moves neither turn nor tilt the map
    turned = now;
    const tilted = pitch > 3;
    tiltBtn.firstElementChild.textContent = tilted ? '2D' : '3D';
    tiltBtn.classList.toggle('on', tilted);
    const rotated = Math.abs(((bearing + 180) % 360) - 180) > 1 || tilted;
    compassBtn.hidden = !rotated;
    if (needle) needle.style.transform = `rotate(${-bearing}deg)`;
  });

  setupSun(ctx);

  // ---- my location ----
  let locMode = 'off'; // off | free | track | heading
  const paintLocate = () => {
    locateBtn.classList.toggle('on', locMode !== 'off' && locMode !== 'free');
    locateBtn.classList.toggle('follow', false);
    locateBtn.innerHTML = icon(locMode === 'heading' ? 'navigate' : locMode === 'off' ? 'locate' : 'locate-fill', { size: 22 });
    locateBtn.setAttribute('aria-label', locMode === 'heading' ? t('Stop rotating with my heading') : locMode === 'track' ? t('Rotate the map with my heading') : t('Show my location'));
  };
  paintLocate();

  function showMe(fix) { map.setUser(fix, { nav: false }); }

  const followFix = (fix) => {
    if (ctx.navActive) return;
    showMe(fix);
    if (locMode === 'track' || locMode === 'heading') {
      const opts = { center: [fix.lon, fix.lat], duration: 700, padding: ctx.insets() };
      if (locMode === 'heading') {
        const hd = ctx.loc.compass ?? (fix.speed > 1.2 ? fix.heading : null);
        if (hd !== null && hd !== undefined) opts.bearing = hd;
      }
      map.ease(opts);
    }
  };

  ctx.loc.on('fix', (fix) => { if (!ctx.navActive) followFix(fix); });
  ctx.loc.on('compass', (hd) => {
    if (ctx.navActive) return;
    map.setUserHeading(hd);
    if (locMode === 'heading') map.ease({ bearing: hd, duration: 300 });
  });
  map.on('userinteract', () => { if (!ctx.navActive && (locMode === 'track' || locMode === 'heading')) { locMode = 'free'; paintLocate(); } });

  const blockedMessage = () => (window.DishaAndroid
    ? t('Location is off for Disha. Turn it on in your phone’s Settings, under Apps, Disha, Permissions.')
    : t('Location is blocked for this site. Allow it in your browser’s site settings.'));

  /** Take the map to the person's position and start following. silent: say nothing if it fails. after: wait
   *  for this first, and stay where we are if it says that the person already took hold of the map. */
  async function goToMe({ silent = false, zoom = 15.5, after } = {}) {
    try {
      const fix = await ctx.loc.once({ maxAgeMs: 8000 });
      ctx.loc.watch({ high: false });
      if (await after === 'touched') { showMe(fix); return false; }
      locMode = 'track';
      paintLocate();
      showMe(fix);
      map.goTo(fix.lon, fix.lat, { zoom: Math.max(map.view().zoom, zoom), duration: 900 });
      ctx.loc.startCompass().catch(() => {});
      return true;
    } catch (e) {
      if (!silent) {
        if (e && e.code === 1) toast(blockedMessage(), { ms: 6000 });
        else toast(t("Couldn't find your location. Try again outdoors, or check that location is on."), { ms: 5000 });
      }
      return false;
    }
  }
  ctx.goToMe = goToMe;

  locateBtn.addEventListener('click', async () => {
    if (ctx.navActive) return;
    if (locMode === 'off' || locMode === 'free') {
      await goToMe();
    } else if (locMode === 'track') {
      const ok = await ctx.loc.startCompass();
      locMode = 'heading';
      paintLocate();
      if (!ok) toast(t('Compass not available: following your direction of travel instead.'), { ms: 3500 });
      const f = ctx.loc.last;
      if (f) map.ease({ center: [f.lon, f.lat], bearing: ctx.loc.compass ?? map.view().bearing, pitch: 0, duration: 600, padding: ctx.insets() });
    } else {
      locMode = 'track';
      paintLocate();
      map.ease({ bearing: 0, duration: 500 });
    }
  });

  // show the puck without asking again if permission was already given
  const permission = await locationPermission();
  if (permission === 'granted') { ctx.loc.watch({ high: false }); if (locMode === 'off') { locMode = 'free'; paintLocate(); } }

  // ---- settings changes ----
  const applyAll = () => {
    const s = getSettings();
    const t = applyTheme(s.theme);
    map.setStyleOptions(styleOptions(s, t));
    showClosures();
    map.setUnits(s.units);
    if ((s.globeSun === 'now') !== (map.sun !== null)) map.setSun(s.globeSun === 'now' ? 'now' : null); // "Clear all data"
    refreshAttrib();
  };
  on('settings', ({ key }) => {
    const s = getSettings();
    if (!key) { applyAll(); return; }
    if (key === 'theme') { const t = applyTheme(s.theme); map.setStyleOptions({ theme: t }); }
    else if (key === 'mapLang') map.setStyleOptions({ lang: s.mapLang });
    else if (['basemap', 'buildings3d', 'hillshade', 'terrain3d', 'rail', 'traffic', 'globe'].includes(key)) { map.setStyleOptions({ [key]: s[key] }); refreshAttrib(); }
    else if (key === 'closures') { showClosures(); refreshAttrib(); }
    else if (key === 'units') { map.setUnits(s.units); ctx.router.refresh(); }
  });
  darkQuery.addEventListener?.('change', () => { if (getSettings().theme === 'system') applyAll(); });

  // ---- remember the camera ----
  const saveView = debounce((v) => { if (!ctx.navActive) setLastView({ center: v.center.map((n) => +n.toFixed(5)), zoom: +v.zoom.toFixed(2) }); }, 800);
  map.on('moveend', saveView);

  // keep the canvas sized when the layout changes (rotation, desktop/mobile)
  window.addEventListener('resize', frameThrottle(() => { map.resize(); ctx.panel.apply(false); }));

  initWeather(ctx);
  showMorePlaces(ctx);
  startAnswers();
  startAdded();

  // ---- go ----
  ctx.router.start('explore');
  const linked = await openFromLink(ctx);

  // Open where the person is, not over the whole country: straight there if location is already
  // allowed, otherwise a one-time card offering it (shown in the Explore panel).
  const plan = startPlan({ permission, lastView: getLastView(), hadLink: linked, dismissed: getJSON('locask', false) === true });
  if (plan === 'locate') goToMe({ silent: true, zoom: 15, after: map.risen }); // after the sunrise, if there is one, Earth turns to you
  else if (plan === 'ask') { ctx.locAsk = true; ctx.router.refresh(); }
  ctx.dismissLocAsk = (remember = true) => {
    ctx.locAsk = false;
    if (remember) setJSON('locask', true);
    ctx.router.refresh();
  };

  // Hooks for the Android app. It calls these on a running page: a location shared from another
  // app, and GPS readings pushed while the screen is off (the browser pauses its own then).
  window.dishaOpenLink = (search) => {
    if (typeof search !== 'string' || search.length > 2000) return false;
    const plan = parseLinkParams(search);
    if (!plan.place && !plan.route && !plan.q && !plan.go && !plan.tip && !plan.ask && !plan.cam) return false;
    if (ctx.navActive) { toast(t('Finish navigation first, then open that location again.'), { ms: 5000 }); return true; }
    closeModal();
    openFromLink(ctx, search);
    return true;
  };
  window.dishaFix = (lat, lon, accuracy, speed, heading, ts) => ctx.loc.ingest({ lat, lon, accuracy, speed, heading, ts });

  // the first paint is done: fade out the splash
  const boot = $('#boot');
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 600);

  // A newer version is saved on this phone. Offer it, but never on the way somewhere.
  ctx.offerUpdate = () => {
    if (ctx.navActive) { ctx.updateWaits = true; return; }
    ctx.updateWaits = false;
    toast(t('A new version of Disha is ready.'), { ms: 20000, action: { label: t('Update'), onClick: () => location.reload() } });
  };
  ctx.pwa = (await import('./pwa.js')).setupPWA(ctx.map?.map, { onUpdate: ctx.offerUpdate });

  // ---- offline maps ----
  const say = (text, opts = {}) => { if (!ctx.navActive) toast(text, { ms: 6000, ...opts }); };
  ctx.offline.on('saved', (m) => { if (ctx.router.viewName !== 'offline') say(t('{name} is saved. It now works without internet.', { name: mapName(m) }), { action: toOffline() }); }); // (there you see it)
  const roadRules = () => ctx.phoneRoutes.keepRules().catch((e) => console.info('Road rules:', e.message)); // for new routes without internet
  ctx.offline.on('saved', roadRules);
  ctx.mainFile.on('change', () => { if (ctx.mainFile.there && !ctx.mainFile.busy) roadRules(); });
  ctx.offline.on('stopped', async (m) => {
    const why = m.job?.why;
    if (why === 'full') say(t('Your phone is almost full, so the map couldn’t be saved.'), { action: toOffline() });
    if (why === 'part') say(t('The first part of {name} is saved.', { name: mapName(m) }), { ms: 12000, action: { label: t('Get the rest'), onClick: () => ctx.offline.go(m.id) } });
    // Only a weak moment, or is the internet gone? When it comes back, `change` below tells.
    if (why === 'net' && await ctx.net.check()) setTimeout(() => ctx.offline.back(), 15000);
  });
  ctx.net.on('change', (offline) => {
    if (offline) return;
    toldOffline = false;
    ctx.offline.back();
    roadRules();
    if (standIn) { standIn = false; map.setStyleOptions({ basemap: getSettings().basemap }); }
  });
  window.addEventListener('storage', (e) => { if (e.key === 'disha:offline') ctx.offline.sync(); }); // from another page of Disha
  setTimeout(async () => {
    const lost = await ctx.offline.start().catch((e) => { console.warn(e); return []; });
    if (lost.length) { say(t('Your phone deleted {name} to free up space.', { name: lost.map(mapName).join(', ') }), { ms: 9000, action: toOffline() }); return; }
    await ctx.mainFile.start().catch(() => {});
    if (!ctx.offline.maps.length && !ctx.mainFile.there && !standIn && !ctx.net.offline) return; // (nobody here needs to know)
    if (await ctx.net.check()) { roadRules(); return; }
    toldOffline = true;
    if (getSettings().basemap === 'satellite' && !standIn) { standIn = true; map.setStyleOptions({ basemap: 'map' }); }
    const names = ctx.offline.maps.filter((m) => m.store).map(mapName);
    say(names.length ? t('No internet. Saved on this phone: {names}.', { names: names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '') }) : t('No internet. The map shows only what you have looked at before.'), { ms: 8000, action: names.length ? toOffline() : null });
  }, 1200);

  // A handle for the browser tests and for poking around in the console while developing.
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__disha = ctx;
  return ctx;
}

// ---------------------------------------------------------------------------------------------
// links: ?place, ?route, ?q

async function openFromLink(ctx, search = location.search) {
  const plan = parseLinkParams(search);
  if (!plan.place && !plan.route && !plan.q && !plan.go && !plan.tip && !plan.ask && !plan.cam) return false;
  try {
    if (plan.cam) {
      // a shared camera: show its spot at once, then the camera when the catalogue answers
      ctx.map.jumpTo([plan.cam.lon, plan.cam.lat], 13);
      await ctx.openCamera({ id: plan.cam.id, lat: plan.cam.lat, lon: plan.cam.lon, fly: true });
    } else if (plan.tip) {
      ctx.router.open('tip', { tip: plan.tip });
    } else if (plan.ask) {
      ctx.router.open('mark', { ask: plan.ask, mode: plan.ask.mode, dest: { ...plan.ask.to, name: plan.ask.name } });
    } else if (plan.route) {
      // "me" as the start: from wherever the person opening the link is (the sender kept their own
      // position out of it), as when tapping Directions on a place.
      const here = () => (ctx.loc.supported && ctx.loc.state !== 'denied' ? { isMe: true, lat: NaN, lon: NaN, name: 'Your location', kind: 'generic' } : null);
      const wps = plan.route.waypoints.map((w) => (w.here ? here() : toWaypoint({ lat: w.lat, lon: w.lon, name: w.name, kind: 'generic', id: pinId(w.lat, w.lon) })));
      const shared = plan.route.road ? { ...plan.route.road, status: 'pending' } : null;
      ctx.dir = { waypoints: wps, mode: plan.route.mode, routes: [], selectedId: null, status: 'idle', est: {}, autoStart: false, shared };
      ctx.router.open('directions', {});
    } else if (plan.place) {
      const p = plan.place;
      const place = { id: p.id || pinId(p.lat, p.lon), name: p.name || 'Shared place', address: '', lat: p.lat, lon: p.lon, kind: 'generic', label: p.name ? 'Place' : 'Dropped pin', isPin: !p.name && !p.id, osmType: null, osmId: null, extent: null, source: 'link' };
      if (/^[nwr]\d+$/.test(p.id || '')) { place.osmType = { n: 'node', w: 'way', r: 'relation' }[p.id[0]]; place.osmId = +p.id.slice(1); }
      ctx.map.jumpTo([p.lon, p.lat], p.zoom || 17);
      place.fromAfar = p.zoom < 15; // so it may be a whole area: see areas.js
      ctx.openPlace(place, { fly: false, remember: false });
    } else if (plan.q) {
      ctx.openSearchResults(plan.q);
    } else if (plan.go) {
      // app shortcuts: "Home", "Work", "Parked car"
      const target = plan.go === 'home' ? getHome() : plan.go === 'work' ? getWork() : parkingPlace(getParking());
      if (target) ctx.directionsTo(target, plan.go === 'parking' ? { mode: 'walk' } : {});
      else toast(plan.go === 'parking' ? t('No parking saved yet. Tap “Park here” when you park.') : (plan.go === 'home' ? t('Set your home address first.') : t('Set your work address first.')), { ms: 4500 });
    }
  } catch (e) { console.warn(e); }
  // tidy the address bar so a refresh doesn't re-open the same thing forever
  if (search === location.search) { try { history.replaceState(history.state, '', location.pathname); } catch { /* sandboxed */ } }
  return true;
}
