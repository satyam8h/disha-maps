// The map controller. Wraps MapLibre GL JS and owns everything drawn on the map: the restyled
// basemap, route lines, search-result pins, the selected-place pin, the "you are here" puck,
// reachable-area polygons and the measuring tool.
//
// Overlays are GeoJSON sources plus layers, drawn from state kept here. Changing the look of the map
// (theme, satellite, language, globe) changes the layers in place: see setStyleOptions(). DOM markers
// are not part of the style at all.

import { CONFIG } from './config.js';
import { getJSON } from './net.js';
import { buildStyle, changeLayers, restHidden, labelAnchor, lettersFrom, paletteFor, badgeColor, landAt, villageAt, QUIET_LABELS, FALLBACK_STYLE } from './mapstyle.js';
import { ink, poiInk, picture } from './looks.js';
import { Land, LAND_SCHEME, NO_LAND } from './land.js';
import { Houses, HOUSES_SCHEME } from './houses.js';
import { VillageRoads, VILLAGE_SCHEME } from './village.js';
import { KINDS, OMT_CLASS_TO_KIND, kindInfo, labelFor, poiImages } from './kinds.js';
import { makeBadge, makeRouteArrow, icon } from './ui/icons.js';
import { circlePolygon, bboxOf, padBBox, haversine, metersPerPixel, niceLength, snapToRoute, pointAlong, sliceLine, fitCamera, decodePolyline, clamp } from './geo.js';
import { Emitter, h, ic, haptic, frameThrottle } from './ui/dom.js';
import { fmtDuration } from './format.js';
import { t, placeName } from './i18n.js';
import { areaView } from './areas.js';
import { bare } from './moreplaces.js';
import { shortName } from './standout.js';
import { keepCoarse, loadMore, drawInGaps, lookAhead, isOnScreen, isReady, retryFailed, lookAgain, prepareOnce } from './tiles.js';
import { comparable } from './livetimes.js';
import { signAt } from './closures.js';
import { TrafficFeed, TrafficClock, TRAFFIC_SCHEME } from './traffic.js';
import { loadPerf, savePerf, pixelRatioFor, isSlow, shouldDegrade, FrameSampler, FpsOverlay, MAX_LEVEL } from './perf.js';

const EMPTY = { type: 'FeatureCollection', features: [] };
const RETRY_MS = 2000; // first wait before asking again for a tile that failed; it doubles from there
const RETRY_MAX_MS = 60000;
const DAWN_ZOOM = 2.3; // Disha opens with a sunrise on a view from at least this far away
const DAWN_WAIT_MS = 2500; // the dark before it lasts no longer than this, whatever the connection
const FLIGHT_MS = 1400; // a far flight takes at least this long: time to load where it is going
const FROZEN_MS = 1500; // the longest the old look stays while the new one is prepared
const POI_LAYERS = ['disha-poi-major', 'disha-poi', 'disha-poi-bus', 'd-more'];
const LABEL_LAYERS = ['label_city', 'label_city_far', 'label_town', 'label_village', 'label_suburb', 'label_other', 'label_state', 'label_country', 'airport', ...[2, 3, 5, 6, 8].map((n) => `label_city_own_${n}`), ...[0, 1].map((n) => `label_state_own_${n}`)];
const LABEL_KIND = { town: 'town', village: 'village', suburb: 'suburb', other: 'village', state: 'state', country: 'country', city: 'city' };
const kindOfLabel = (id) => LABEL_KIND[/^label_([a-z]+)/.exec(id)?.[1]] || (id === 'airport' ? 'airport' : 'locality');
// Which of those names an area can have on the map. (A district goes by the name of its town.)
const AREA_LABELS = { country: /^label_country/, state: /^label_state/, district: /^label_(city|town)/, city: /^label_(city|town)/, town: /^label_(city|town|village)/ };
const TILTED = 12; // from this tilt on (in degrees) buildings stand up; from straight above they are flat, like the rest of the map
const POI_GROUPS = [...new Set(poiImages().map((i) => i.group))].filter((g) => g !== 'generic');
const ISO_COLORS = ['#12b886', '#fab005', '#fd7e14', '#e03131', '#9c36b5'];

function routePalette(theme, satellite) {
  if (satellite) return { sel: '#ff5c9a', selCasing: '#ffffff', alt: '#d6d3cc', altCasing: '#2f2d2a', done: '#a9a69f', ref: '#ffc04d' };
  if (theme === 'dark') return { sel: '#ff5c9a', selCasing: '#2a0f1b', alt: '#85837e', altCasing: '#2a2927', done: '#6e6c68', ref: '#f2a93b' };
  return { sel: '#b4145a', selCasing: '#ffffff', alt: '#b5b0a6', altCasing: '#ffffff', done: '#c9a9b8', ref: '#a15c00' };
}

/** The colour of a selected area: its outline and its name. */
function areaColors(theme, satellite) {
  if (satellite) return { line: '#ff6b5e', casing: 'rgba(0,0,0,0.45)', fill: '#ffffff', wash: 0.07, name: '#ff9d94', halo: 'rgba(0,0,0,0.85)' };
  if (theme === 'dark') return { line: '#ff7b70', casing: 'rgba(0,0,0,0.35)', fill: '#ff7b70', wash: 0.07, name: '#ff9d94', halo: '#17181c' };
  return { line: '#d93025', casing: 'rgba(255,255,255,0.75)', fill: '#d93025', wash: 0.05, name: '#b3261e', halo: '#ffffff' };
}

/** The names of something on the map. Our own files (world/cities.json...) call them en and own, the tiles otherwise. */
const namesOf = (p) => (p?.en ? { name: p.own || p.en, name_en: p.en, 'name:latin': p.en, ...(p.own ? { 'name:nonlatin': p.own } : {}) } : p || {});

/** What a name on the map says, as mapstyle.js has it written there. */
function writtenName(p, lang) {
  if (lang === 'local') return p.name || p['name:latin'] || '';
  const english = p.name_en || p['name:latin'] || p.name || '';
  return lang === 'en' ? english : [english, p['name:nonlatin']].filter((n, i) => n && (!i || n !== english)).join('\n');
}

/** Is there nothing to draw in this overlay? */
const isEmpty = (data) => !data || (data.type === 'FeatureCollection' && !data.features.length);

const lineWidth = (a, b, c, d) => ['interpolate', ['linear'], ['zoom'], 5, a, 11, b, 15, c, 19, d];

/** Which WebGL this phone can draw with: 2, only the old 1, or 0 for none. */
function webglVersion() {
  try {
    const c = document.createElement('canvas');
    return c.getContext('webgl2') ? 2 : c.getContext('webgl') ? 1 : 0;
  } catch { return 0; }
}

// Dhruv Tara: a small bright star with the fine rays that a lens, or an eye, gives one, and its line to the pole
const NORTH_STAR = '<i></i><svg viewBox="-20 -20 40 40" aria-hidden="true"><path d="M0-17 .9-.9 0 0-.9-.9ZM0 17-.9.9 0 0 .9.9ZM-13 0-.9-.9 0 0-.9.9ZM13 0 .9.9 0 0 .9-.9Z"/><circle r="2.3"/></svg>';

export class MapView extends Emitter {
  /** @param opts { style: {...style options}, getInsets: () => ({top,right,bottom,left}), center, zoom, dawn: begin with a sunrise if the view is of the whole globe } */
  static async create(container, opts = {}) {
    const ml = await window.__ml;
    const view = new MapView(ml, container, opts);
    await view.init();
    return view;
  }

  constructor(ml, container, opts) {
    super();
    this.ml = ml;
    this.version = ml.getVersion();
    this.container = container;
    this.opts = { theme: 'light', basemap: 'map', lang: 'both', buildings3d: true, hillshade: false, terrain3d: false, rail: false, traffic: false, globe: false, ...(opts.style || {}) };
    this.getInsets = opts.getInsets || (() => ({ top: 0, right: 0, bottom: 0, left: 0 }));
    this.home = null;          // the padding to go back to, while something lies over the map: aside()
    this.start = { center: opts.center || [78.96, 22.59], zoom: opts.zoom ?? 4.4, dawn: !!opts.dawn };
    this.units = opts.units || 'metric';
    this.data = {};            // overlay source id -> latest GeoJSON
    this.more = [];            // places of moreplaces.js: setMore()
    this.routes = [];          // routes on the map
    this.selectedRouteId = null;
    this.progress = 0;
    this.styleReady = false;
    this.degraded = false;
    this.plain = false;     // the simple map: see plainmap.js
    this.sun = opts.sun ?? null; // the light on the globe: null, 'now' or a time, see setSun()
    this.planet = null;     // the globe's planet and sky, while the globe is on: see planet.js
    this.markers = { place: null, results: new Map(), wps: [], bubbles: [], me: null, measure: [], splits: [] };
    this.user = null;          // last position fix shown
    this.circle = null;        // the circle drawn around it: see _showAccuracy()
    this.userHeading = null;
    this.userNav = false;
    this.measuring = false;
    this.errorCount = 0;
    this.failing = new Set(); // tiles that failed and have not come since: 'source/tile key'
    this.noPhoto = new Set(); // close satellite photos that were refused before, by the same name
    this.retryMs = RETRY_MS;
    this.retryTimer = 0;
    this.traffic = new TrafficFeed({ tiles: CONFIG.traffic.tiles, onStop: (limit) => this.emit('trafficstop', { limit }) });
    this.trafficClock = new TrafficClock(() => this._freshTraffic(), CONFIG.traffic.refreshMs);
  }

  // ---------------------------------------------------------------------------------------------
  // setup

  async loadBase() {
    // index.html starts this download as the page opens; use its answer if it worked.
    const early = window.__styleP;
    window.__styleP = null;
    if (early) {
      const style = await Promise.race([early, new Promise((r) => setTimeout(() => r(null), 12000))]);
      if (style) return style;
    }
    for (const timeout of [12000, 16000]) {
      try { return await getJSON(CONFIG.style, { timeout }); } catch { /* try again once */ }
    }
    return null;
  }

  async init() {
    this.perf = loadPerf();
    this.base = await this.loadBase();
    let style;
    if (this.base) style = buildStyle(this.base, this.opts);
    else { style = FALLBACK_STYLE; this.degraded = true; }
    this.look = style; // what the map is drawn with now

    const options = {
      container: this.container,
      style,
      center: this.start.center,
      zoom: this.start.zoom,
      minZoom: 1,
      maxPitch: 80,
      attributionControl: false,
      fadeDuration: 120,
      localIdeographFontFamily: "'Noto Sans','Noto Sans Devanagari',sans-serif",
      // letters that our own fonts do not have
      transformRequest: (url, type) => (type === 'Glyphs' ? { url: lettersFrom(url) } : undefined),
      // Edge smoothing (antialias) is off, which is MapLibre's default: on a phone screen it costs
      // frames for almost no visible gain. The pixel ratio is capped for the same reason.
      canvasContextAttributes: { antialias: false },
      // Past zoom 14 there is no more detailed map data. A tile is then drawn bigger as a whole, as
      // before MapLibre 6. Its new way, cutting it into small tiles that are prepared one by one, leaves
      // gaps while moving through a street.
      zoomLevelsToOverscale: undefined,
      pixelRatio: pixelRatioFor(window.devicePixelRatio, this.perf.level),
      dragRotate: true,
      touchPitch: true,
      pitchWithRotate: true,
    };
    // A phone with only the old WebGL gets the last MapLibre that works with it. One that cannot draw
    // the full map at all (no WebGL, or MapLibre fails to start) gets the simple map: routes and places
    // without streets, and every step still listed in Directions.
    let map;
    const webgl = webglVersion();
    if (!webgl) map = await this._plain(options);
    else {
      try {
        if (webgl === 1) { this.ml = await window.__mlOld(); this.version = this.ml.getVersion(); }
        this.ml.addProtocol?.(TRAFFIC_SCHEME, this.traffic.load);
        this.ml.addProtocol?.(LAND_SCHEME, new Land(landAt()).load);
        this.ml.addProtocol?.(HOUSES_SCHEME, new Houses(CONFIG.houses.url).load);
        this.ml.addProtocol?.(VILLAGE_SCHEME, new VillageRoads(villageAt()).load);
        map = new this.ml.Map(options);
      } catch (e) { console.warn(e); map = await this._plain(options); }
    }
    this.map = map;
    this.canvas = map.getCanvasContainer();
    this._awaitDawn();
    this._followSun();
    this._spareUnseen(map);
    map.on('style.load', () => this._onStyleLoad());
    this._watchSmoothness(map);
    // POI badges are drawn when the map asks for one. (The old MapLibre asks with an event.)
    if (map.setMissingStyleImageResolver) map.setMissingStyleImageResolver((id) => this._onImageMissing(id));
    else map.on('styleimagemissing', (e) => this._onImageMissing(e.id));
    map.on('click', (e) => this._onClick(e));
    // A right-click. MapLibre also says this for a finger that is held down, but that is for
    // _bindLongPress(), which leaves the pins alone.
    map.on('contextmenu', (e) => { if (!this.touching) this._emitLongPress(e.lngLat, e.point); });
    map.on('movestart', (e) => { if (e.originalEvent) this.emit('userinteract'); });
    map.on('moveend', () => { this._alignAreaName(); this.emit('moveend', this.view()); });
    const rotate = frameThrottle(() => { this._refreshPuck(); this._updateScale(); if (this.user) this._showAccuracy(); this.emit('rotate', { bearing: map.getBearing(), pitch: map.getPitch() }); });
    map.on('move', rotate);
    map.on('pitch', () => this._standUp());
    map.on('error', (e) => this._onError(e));
    map.on('sourcedata', (e) => this._onTile(e));
    // A quiet moment: load some of the coarser map around here, unless the phone is told to save data.
    map.on('idle', () => { if (!navigator.connection?.saveData) loadMore(map, CONFIG.streets.source); });
    document.addEventListener('visibilitychange', () => { this.trafficClock.check(); this._sunNow(); });
    window.addEventListener('online', () => { this.noPhoto.clear(); this._retryNow(); });
    map.on('mousemove', frameThrottle((e) => this._hover(e)));
    this._bindLongPress();

    // Ready as soon as the style is parsed; the first tiles then draw while the app finishes
    // starting, instead of the splash screen waiting for them.
    await new Promise((resolve) => {
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(); } };
      map.once('style.load', fin);
      map.once('load', fin);
      setTimeout(fin, 15000);
    });
    if (map.isStyleLoaded() && !this.styleReady) this._onStyleLoad();
    this._updateScale();
  }

  /** Leave out what nobody would see: it costs time in every frame. */
  _spareUnseen(map) {
    // Disha's map has no sky. MapLibre 6 would still paint a transparent one over the whole screen.
    const paint = map.painter?.drawFunctions;
    if (typeof paint?.sky === 'function') paint.sky = () => {};
    // Zoomed far out in satellite, the planet covers the pictures under it, and the blue of the sea. (Other
    // fills are Disha's own, and lie on top.) But with 3D terrain the engine draws the ground only once and
    // keeps it, also for when the planet is gone again: then nothing may be missing.
    for (const type of ['background', 'raster', 'fill']) {
      const draw = paint?.[type];
      if (typeof draw === 'function') paint[type] = (...args) => { if (!this.planet?.covers || map.terrain || (type === 'fill' && !args.some((a) => a?.id === 'water'))) draw(...args); };
    }
  }

  async _plain(options) {
    this.container.replaceChildren(); // whatever a failed start left behind
    this.ml = (await import('./plainmap.js')).default;
    this.plain = true;
    return new this.ml.Map(options);
  }

  /** Watches frame times while the map moves and steps the drawing quality down if it is slow. */
  _watchSmoothness(map) {
    this.sampler = new FrameSampler((deltas) => {
      if (this.sampler.what === 'globe') { // that steps down by itself, and the map stays as it is
        if (!isSlow(deltas) || !this.planet?.ease()) return;
        this.perf = { ...this.perf, globe: this.planet.step };
      } else {
        if (!shouldDegrade(deltas, this.perf.level)) return;
        this.perf = { ...this.perf, level: this.perf.level + 1 };
        if (typeof map.setPixelRatio === 'function') map.setPixelRatio(pixelRatioFor(window.devicePixelRatio, this.perf.level));
        this._applyPerfLayers();
      }
      savePerf(this.perf);
    });
    map.on('movestart', () => this.sampler.start());
    map.on('moveend', () => this.sampler.stop());
    map.on('render', () => { this.sampler.about(this.planet?.now ? 'globe' : 'map'); this.sampler.tick(performance.now()); });
    this.overlay = new FpsOverlay(() => `${this.sampler.fps()} fps  step ${this.perf.level}/${MAX_LEVEL}${this.planet?.now ? `  globe ${this.planet.step}/${MAX_LEVEL}` : ''}\npx ${window.devicePixelRatio} -> ${pixelRatioFor(window.devicePixelRatio, this.perf.level)}\nMapLibre ${this.version}${this.plain ? ' (simple map)' : ''}`);
    this.overlay.set(this.perf.fps);
    window.addEventListener('disha-fps', () => { this.perf = loadPerf(); this.overlay.set(this.perf.fps); });
  }

  // From the first slow step on, what is only there for beauty is left out: the shade of
  // houses. The 3D buildings too, unless the person turned them on themselves after that.
  _applyPerfLayers() {
    if (this.perf.level < 1) return;
    for (const id of this._existing(['houses-shade', 'building-shade', ...(this.buildingsForced ? [] : ['building-3d'])])) this.map.setLayoutProperty(id, 'visibility', 'none');
  }

  _onError(e) {
    const msg = String(e?.error?.message || e?.message || '');
    if (/AbortError|aborted/i.test(msg)) return;
    if (e?.tile?.tileID && e.sourceId) {
      const key = `${e.sourceId}/${e.tile.tileID.key}`;
      const known = this.failing.has(key);
      const status = e.error?.status || 0;
      // Traffic is an extra: without it the map is still whole, so this is no trouble with the map.
      if (e.sourceId === 'disha-traffic') {
        if (!this.traffic.paused) { this.failing.add(key); this._retrySoon(); }
        return;
      }
      if (e.sourceId === 'disha-land' && status === NO_LAND) { lookAgain(this.map, 'disha-land'); return; }
      // Houses are an extra too, and village roads.
      if (e.sourceId === 'disha-houses' || e.sourceId === 'disha-roads') { if (!known && status !== 404) { this.failing.add(key); this._retrySoon(); } return; }
      // A close satellite photo that does not exist. The refusal looks just like a lost connection to a
      // web page, so ask once more, and then leave it: a coarser photo is in its place.
      if (e.sourceId === 'disha-imagery' && e.tile.tileID.canonical.z > CONFIG.imagery.everywhere) {
        if (this.noPhoto.has(key)) { this.failing.delete(key); return; }
        if (this.noPhoto.size > 5000) this.noPhoto.clear();
        this.noPhoto.add(key);
        this.failing.add(key);
        this._retrySoon();
        return;
      }
      const forGood = status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (!forGood) { this.failing.add(key); this._retrySoon(); }
      // Asked for again and failed again: counted already. And nobody misses a tile that is only
      // loaded in advance.
      if (known || !isOnScreen(this.map, e.sourceId, e.tile.tileID.key)) return;
    }
    this.errorCount++;
    if (this.errorCount === 4 || this.errorCount % 25 === 0) this.emit('maperror', msg);
  }

  /** A tile arrived, so the connection works: go back to asking soon. */
  _onTile(e) {
    if (!e.tile || !this.failing.size) return;
    this.failing.delete(`${e.sourceId}/${e.tile.tileID.key}`);
    this.retryMs = RETRY_MS;
  }

  /** Ask again for tiles that failed, less and less often while they keep failing. */
  _retrySoon() {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = 0; this._retryNow(); }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
  }

  _retryNow() { if (this.failing.size) this.failing = new Set(retryFailed(this.map, this.failing)); }

  /** Load the traffic on screen afresh. What is drawn stays until the new picture is there. */
  _freshTraffic() {
    if (this.traffic.paused || this.plain || !this.map?.getSource('disha-traffic')) return;
    try { this.map.refreshTiles?.('disha-traffic'); } catch (e) { console.warn(e); }
  }

  // ---------------------------------------------------------------------------------------------
  // style, images and overlays

  _onStyleLoad() {
    this.styleReady = true;
    keepCoarse(this.map, 'disha-imagery', CONFIG.imagery.coarse);
    keepCoarse(this.map, CONFIG.streets.source, CONFIG.streets.coarse, CONFIG.streets);
    // The bottom of the map is a small world that comes with the app: a picture for satellite, the
    // seas for the far-out normal map. Its one tile at zoom 0 is always held, so it has no gaps.
    for (const [base, over] of [['disha-world', 'disha-imagery'], ['disha-sea', CONFIG.streets.source]]) {
      keepCoarse(this.map, base, [0]);
      drawInGaps(this.map, base, over);
    }
    for (const id of ['disha-land', 'disha-sea', 'disha-houses', 'disha-roads', 'disha-borders', 'disha-states']) prepareOnce(this.map, id);
    keepCoarse(this.map, 'disha-land', CONFIG.land.coarse);
    this._applyPerfLayers();
    this.standing = null;
    this._standUp();
    this._ensureImages();
    this._addOverlays();
    this._applyPlanet();
    this.hushed = 1; // a new style shows all names
    this._hushNames();
    restHidden(this.map);
    this._applyTerrain();
    this._renderAll();
    this.trafficClock.set(this.opts.traffic);
    this.emit('style');
  }

  _ensureImages() {
    const map = this.map;
    if (!map.hasImage('disha-route-arrow')) map.addImage('disha-route-arrow', makeRouteArrow(32), { pixelRatio: 2 });
  }

  /** The small pictures on the map are drawn here, the first time the map asks for one: round ones for places,
   *  dots for cities, plates for road numbers. Those for the night and for photos have a name of their own. */
  _onImageMissing(id) {
    const [, name, when] = /^(.+?)(?:-(night|photo))?$/.exec(id);
    if (this.map.hasImage(id)) return;
    const P = paletteFor({ ...this.opts, theme: when === 'night' ? 'dark' : 'light' });
    const place = /^(?:poi|about)-([a-z]+)-([a-z]+)$/.exec(name);
    if (place) { this.map.addImage(id, makeBadge(place[2], badgeColor(P, place[1]), { px: 78, ring: ink(P.halo.slice(0, 3)), hollow: name.startsWith('about-') }), { pixelRatio: 3 }); return; }
    const sign = { 'closure-closed': ['noentry', '#d0271d'], 'closure-flood': ['warn', '#1769c2'], 'closure-accident': ['warn', '#d9660a'], 'closure-lane': ['warn', '#d9660a'], 'closure-works': ['cone', '#d9660a'] }[name];
    if (sign) { this.map.addImage(id, makeBadge(sign[0], sign[1], { px: 84 }), { pixelRatio: 3 }); return; }
    const own = picture(name, P, when);
    if (own) this.map.addImage(id, own.data, own.options);
  }

  /** Buildings stand up when the map is tilted. Until then they are not even prepared: that would take time at every zoom. */
  _standUp() {
    const tilted = this.map.getPitch() >= TILTED;
    if (tilted === this.standing || !this.styleReady || this.plain || !this.map.getLayer('building-3d')) return;
    this.standing = tilted;
    const shown = this.look.layers.find((l) => l.id === 'building-3d')?.layout.visibility === 'visible' && (this.perf.level < 1 || this.buildingsForced);
    this.map.setLayoutProperty('building-3d', 'visibility', shown && tilted ? 'visible' : 'none');
  }

  _before() {
    try { return labelAnchor(this.map.getStyle().layers); } catch { return undefined; }
  }

  _addOverlays() {
    const map = this.map;
    const sources = {
      'd-route-ref': { type: 'geojson', data: EMPTY },
      'd-route-alt': { type: 'geojson', data: EMPTY },
      'd-route': { type: 'geojson', data: EMPTY, lineMetrics: true },
      'd-iso': { type: 'geojson', data: EMPTY },
      'd-measure': { type: 'geojson', data: EMPTY },
      'd-acc': { type: 'geojson', data: EMPTY },
      'd-saved': { type: 'geojson', data: EMPTY },
      'd-area': { type: 'geojson', data: EMPTY },
      'd-more': { type: 'geojson', data: EMPTY },
      'd-closures': { type: 'geojson', data: EMPTY },
      'd-area-name': { type: 'geojson', data: EMPTY },
    };
    for (const [id, def] of Object.entries(sources)) if (!map.getSource(id)) map.addSource(id, def);
    const before = this._before();
    for (const layer of this._overlays()) if (!map.getLayer(layer.id)) map.addLayer(layer, layer.id === 'd-area-name' || layer.id === 'd-closures' ? undefined : before);
  }

  /** The layers of all overlays, bottom to top. One with nothing in it is hidden: even an empty layer
   *  costs time in every frame. */
  _overlays({ theme, basemap } = this.opts) {
    const C = routePalette(theme, basemap === 'satellite');
    const layers = [];
    const round = { 'line-join': 'round', 'line-cap': 'round' };

    layers.push({ id: 'd-acc-fill', type: 'fill', source: 'd-acc', paint: { 'fill-color': '#1a6df0', 'fill-opacity': 0.12 } });
    layers.push({ id: 'd-saved-fill', type: 'fill', source: 'd-saved', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#1a6df0', 'fill-opacity': 0.07 } });
    layers.push({ id: 'd-saved-line', type: 'line', source: 'd-saved', layout: round, paint: { 'line-color': '#1a6df0', 'line-width': 2.4, 'line-opacity': 0.9 } });
    const A = areaColors(theme, basemap === 'satellite');
    layers.push({ id: 'd-area-fill', type: 'fill', source: 'd-area', paint: { 'fill-color': A.fill, 'fill-opacity': A.wash, 'fill-antialias': false } });
    layers.push({ id: 'd-area-casing', type: 'line', source: 'd-area', layout: { 'line-join': 'round' }, paint: { 'line-color': A.casing, 'line-width': 4 } });
    layers.push({ id: 'd-area-line', type: 'line', source: 'd-area', layout: { 'line-join': 'round' }, paint: { 'line-color': A.line, 'line-width': 2.2, 'line-dasharray': [1.5, 1.3] } });
    layers.push({ id: 'd-iso-fill', type: 'fill', source: 'd-iso', paint: { 'fill-color': ['get', '_c'], 'fill-opacity': 0.2 } });
    layers.push({ id: 'd-iso-line', type: 'line', source: 'd-iso', layout: round, paint: { 'line-color': ['get', '_c'], 'line-width': 2.2, 'line-opacity': 0.95 } });
    layers.push({ id: 'd-route-ref', type: 'line', source: 'd-route-ref', layout: { 'line-join': 'round', 'line-cap': 'butt' }, paint: { 'line-color': C.ref, 'line-width': lineWidth(2.5, 4, 6, 8), 'line-dasharray': [1.4, 1.1], 'line-opacity': 0.9 } });
    layers.push({ id: 'd-route-alt-casing', type: 'line', source: 'd-route-alt', layout: round, paint: { 'line-color': C.altCasing, 'line-width': lineWidth(3, 6, 10, 15) } });
    layers.push({ id: 'd-route-alt', type: 'line', source: 'd-route-alt', layout: round, paint: { 'line-color': C.alt, 'line-width': lineWidth(1.8, 3.6, 6.4, 10) } });
    layers.push({ id: 'd-route-casing', type: 'line', source: 'd-route', layout: round, paint: { 'line-color': C.selCasing, 'line-width': lineWidth(5, 8, 12, 18) } });
    layers.push({ id: 'd-route', type: 'line', source: 'd-route', layout: round, paint: { 'line-gradient': this._gradient(this.progress, C), 'line-width': lineWidth(3, 5.4, 8, 12) } });
    layers.push({
      id: 'd-route-arrows', type: 'symbol', source: 'd-route',
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'disha-route-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.4, 18, 0.7], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 13, 0.95] },
    });
    layers.push({ id: 'd-measure-line', type: 'line', source: 'd-measure', layout: round, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#e8590c', 'line-width': 3.5, 'line-dasharray': [1.5, 1.2] } });
    // Places of moreplaces.js. Under the map's own names and icons, which are surer: where there is no room for
    // both, theirs stay. An approximate one has a white badge with a dashed edge.
    const sat = basemap === 'satellite', P = paletteFor({ ...this.opts, theme }), small = { 'icon-padding': 2, 'text-optional': true, 'text-padding': 2 };
    layers.push({
      id: 'd-more', type: 'symbol', source: 'd-more', minzoom: 13,
      layout: { ...small, 'icon-image': theme === 'dark' && !sat ? ['concat', ['get', 'image'], '-night'] : ['get', 'image'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.5, 16, 0.64, 19, 0.85], 'text-field': ['get', 'label'], 'text-font': ['Disha Medium'], 'text-size': ['step', ['zoom'], 10.5, 16, 11, 18, 12.5], 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 1.1, 'text-justify': 'auto', 'text-max-width': 7, 'symbol-sort-key': ['-', 0, ['get', 'worth']] },
      paint: { 'text-color': sat ? '#ffffff' : ['match', ['get', 'group'], ...POI_GROUPS.flatMap((g) => [g, ink(poiInk(P, g))]), ink(poiInk(P, 'generic'))], 'text-halo-color': sat ? 'rgba(0,0,0,0.78)' : ink(P.halo), 'text-halo-width': 1.3, 'text-halo-blur': 0.3 },
    });
    // Closed roads and road works: a dashed line along the road and a sign in its middle (js/closures.js).
    const tint = ['match', ['get', 'kind'], 'closed', '#d0271d', 'flood', '#1769c2', '#d9660a'];
    layers.push({ id: 'd-closures-line', type: 'line', source: 'd-closures', minzoom: 12, filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-join': 'round' }, paint: { 'line-color': tint, 'line-width': lineWidth(2, 3.4, 5.5, 8), 'line-dasharray': [1.6, 1] } });
    layers.push({ id: 'd-closures', type: 'symbol', source: 'd-closures', minzoom: CONFIG.traffic.alertsFrom, filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': ['concat', 'closure-', ['get', 'kind']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 15, 0.85, 18, 1], 'icon-padding': 1, 'symbol-sort-key': ['match', ['get', 'kind'], 'closed', 0, 1] } });
    // On top of all names, so that the map leaves out its own copy of this one.
    layers.push({
      id: 'd-area-name', type: 'symbol', source: 'd-area-name',
      layout: { 'text-field': ['get', 'text'], 'text-font': ['Disha Bold'], 'text-size': ['match', ['get', 'kind'], 'country', 18, ['state', 'city'], 16, 14], 'text-max-width': 9, 'text-allow-overlap': true },
      paint: { 'text-color': A.name, 'text-halo-color': A.halo, 'text-halo-width': 1.6 },
    });
    for (const l of layers) l.layout = { ...l.layout, visibility: isEmpty(this.data[l.source]) ? 'none' : 'visible' };
    return layers;
  }

  _gradient(p, C = routePalette(this.opts.theme, this.opts.basemap === 'satellite')) {
    if (!(p > 0.0005)) return ['interpolate', ['linear'], ['line-progress'], 0, C.sel, 1, C.sel];
    return ['step', ['line-progress'], C.done, Math.min(p, 0.9999), C.sel];
  }

  _setData(id, fc) {
    const shown = !isEmpty(this.data[id]);
    this.data[id] = fc;
    if (!this.styleReady) return;
    const src = this.map.getSource(id);
    if (!src) return;
    src.setData(fc);
    if (shown === !isEmpty(fc)) return;
    for (const l of this._overlays()) if (l.source === id && this.map.getLayer(l.id)) this.map.setLayoutProperty(l.id, 'visibility', l.layout.visibility);
  }

  _renderAll() {
    for (const [id, fc] of Object.entries(this.data)) {
      const src = this.map.getSource(id);
      if (src) src.setData(fc);
    }
  }

  /** The planet and the sky around it, while the globe is on. Its code and pictures are loaded the first
   *  time. Whatever goes wrong with them, the map itself stays as it is, on a dark background. */
  async _applyPlanet() {
    const wanted = () => this.opts.globe && !this.plain && !this.degraded && this.styleReady;
    this.container.classList.toggle('in-space', !!this.opts.globe && !this.plain && !this.degraded);
    this._hideBehind();
    if (!wanted()) {
      this.planet = null;
      this.dawnDue?.('none');
      try { if (this.map.getLayer?.('disha-planet')) this.map.removeLayer('disha-planet'); } catch (e) { console.warn(e); }
      return;
    }
    try {
      const { PlanetLayer, PLANET_ID } = await import('./planet.js');
      if (!wanted()) return;
      const earth = this.opts.basemap === 'satellite';
      if (this.planet && this.map.getLayer(PLANET_ID)) { this.planet.setEarth(earth); return; }
      this.planet?.letGo(); // one from before the map started afresh
      this.planet = new PlanetLayer({
        earth, dawn: !!this.dawnDue, step: this.perf.globe,
        onNorth: (at) => this._placeNorthStar(at), onDawn: (stage) => this.dawnDue?.(stage), onRush: (fast) => this._hushNames(fast),
        sun: this.sun, onClouds: (got) => this.emit('clouds', got), onSpace: (on) => { this._hideBehind(); this.emit('space', on); },
        onSeen: (on) => this.emit('earth', on),
      });
      this.map.addLayer(this.planet, 'd-acc-fill'); // under everything Disha draws on the map, and the names
    } catch (e) { console.warn(e); this.planet = null; this.dawnDue?.('none'); }
  }

  /**
   * Opening on the whole globe: nothing but dark space until the planet can be drawn, and then the sun comes up.
   * Everything else on the screen works meanwhile. `this.risen` says when the light is there: 'light', 'none' if
   * there was no sunrise, or 'touched' if somebody took hold of the globe during it.
   */
  _awaitDawn() {
    this.risen = Promise.resolve('none');
    if (!this.start.dawn || !this.opts.globe || this.plain || this.degraded || this.start.zoom > DAWN_ZOOM || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const { classList } = this.container;
    classList.add('before-dawn');
    this._hushNames(true);
    this.risen = new Promise((resolve) => {
      const late = setTimeout(() => { this.planet?._noDawn(); this.dawnDue?.('none'); }, DAWN_WAIT_MS);
      this.dawnDue = (stage) => {
        clearTimeout(late);
        classList.remove('before-dawn');
        if (stage === 'start') return;
        this.dawnDue = null;
        this._hushNames(false);
        resolve(stage);
      };
    });
  }

  /** The light on the globe: null for the best looking one, 'now' for the real sun and today's clouds, or the time
   *  (in milliseconds) that the sun should show. */
  setSun(sun) {
    this.sun = sun;
    this.planet?.setSun(sun);
    this._followSun();
    this.emit('sun', sun);
  }

  /** The real sun moves on by itself: a new picture every minute, while somebody looks, and one on coming back. */
  _followSun() {
    clearInterval(this.sunTimer);
    if (this.sun === 'now') this.sunTimer = setInterval(() => this._sunNow(), 60000);
  }

  _sunNow() { if (this.sun === 'now' && this.planet?.space && !document.hidden) this.planet.setSun('now'); }

  /** The names on the globe step back while it turns fast, so that you see Earth and not a swarm of words. */
  _hushNames(quiet) {
    if (quiet !== undefined) this.hush = quiet;
    if (!this.styleReady) return; // done as soon as it is: _onStyleLoad()
    const to = this.hush ? (this.dawnDue ? 0 : 0.18) : 1;
    if (to === (this.hushed ?? 1)) return;
    this.hushed = to;
    for (const id of this._existing(QUIET_LABELS)) {
      const usual = this.look.layers.find((l) => l.id === id)?.paint || {};
      for (const what of ['text-opacity', ...(/^label_city/.test(id) ? ['icon-opacity'] : [])]) { // (the dot of a city goes with its name)
        this.map.setPaintProperty(id, `${what}-transition`, { duration: to === 1 ? 420 : 160, delay: 0 }, { validate: false });
        this.map.setPaintProperty(id, what, to === 1 ? usual[what] ?? 1 : to, { validate: false });
      }
    }
  }

  /** Dhruv Tara over the North Pole of the globe. A tap on it turns north up.
   *  @param at where it is: { x, y, foot, show }, or null while it cannot be seen */
  _placeNorthStar(at) {
    if (!at && (!this.northStar || this.northStar.hidden)) return;
    const now = performance.now();
    if (!(now - this.starInset?.at < 250)) this.starInset = { at: now, ...this.getInsets(), clientWidth: this.container.clientWidth, clientHeight: this.container.clientHeight }; // measuring the page in every picture would cost time
    const inset = this.starInset, { clientWidth, clientHeight } = inset;
    // it goes out before it slips under the search bar or the panel
    const show = at ? at.show * Math.min(1, Math.max(0, (at.y - inset.top) / 24), Math.max(0, (clientHeight - inset.bottom - at.y) / 24)) : 0;
    if (!this.northStar) {
      if (!show) return;
      this.northStar = h('button', { class: 'mk north-star', type: 'button', html: NORTH_STAR });
      this.northStar.append(h('span', { class: 'name' }));
      this.northStar.addEventListener('click', (e) => {
        e.stopPropagation(); this._markerClick = Date.now();
        haptic(8);
        this.emit('north-star', { turned: Math.abs(this.map.getBearing()) > 1 || this.map.getPitch() > 1 });
        this.resetNorth();
      });
      this.canvas.append(this.northStar);
    }
    const el = this.northStar, { style } = el;
    el.hidden = !show;
    if (!show) return;
    const [dx, dy] = [at.foot[0] - at.x, at.foot[1] - at.y];
    const name = t('Dhruv Tara');
    const label = el.lastChild;
    if (label.textContent !== name) { label.textContent = name; this.starName = label.offsetWidth; el.setAttribute('aria-label', t('Dhruv Tara, the Pole Star. Tap to turn north up.')); }
    style.opacity = show.toFixed(2);
    style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    style.setProperty('--line', `${Math.hypot(dx, dy).toFixed(1)}px`);
    style.setProperty('--to', `${Math.atan2(dy, dx).toFixed(3)}rad`);
    // the name goes on the side away from Earth, or above or below the star when there is no room beside it
    const wide = this.starName + 18, right = dx < 8 && at.x + wide < clientWidth, left = !right && dx > -8 && at.x - wide > 0, half = this.starName / 2 + 6;
    const [nx, ny] = right ? [15, -9] : left ? [-15 - this.starName, -9] : [Math.min(clientWidth - half, Math.max(half, at.x)) - at.x - this.starName / 2, dy < 0 ? 15 : -34];
    label.style.transform = `translate(${nx.toFixed(1)}px, ${ny}px)`;
  }

  /** On the globe a pin can be round the back of Earth. The engine marks those, but also the ones behind a hill, with
   *  3D terrain. Only where Earth is in the way are they hidden, by css/app.css: a hill lets them show a little. */
  _hideBehind() {
    this.container.classList.toggle('round-earth', !!this.opts.globe && !this.plain && (!this.opts.terrain3d || !!this.planet?.space));
  }

  _applyTerrain() {
    this._hideBehind();
    if (!this.styleReady || this.degraded) return;
    try {
      if (this.opts.terrain3d && this.opts.basemap !== undefined) this.map.setTerrain({ source: 'disha-dem', exaggeration: 1.25 });
      else this.map.setTerrain(null);
    } catch { /* terrain source not ready yet */ }
  }

  /**
   * Change theme, basemap, language or layers. The map keeps its tiles and is changed in place, so it
   * never goes blank. The tiles have to be prepared again for a new look, though, one after another;
   * meanwhile a picture of the old look stays on top.
   */
  setStyleOptions(partial) {
    const prev = this.opts;
    const next = this.opts = { ...prev, ...partial };
    const changed = (...keys) => keys.some((k) => prev[k] !== next[k]);
    if (this.degraded || !changed(...Object.keys(next))) return;
    if (changed('buildings3d')) this.buildingsForced = next.buildings3d;
    const before = this.look;
    this.look = buildStyle(this.base, next);
    if (changed('theme', 'basemap', 'lang', 'globe')) this._freeze();
    if (!this.styleReady || this.plain || !changeLayers(this.map, before.layers, this.look.layers)) {
      this.styleReady = false; // the map is still starting, or a simple one: from the beginning
      this.map.setStyle(this.look, { diff: false });
      return;
    }
    changeLayers(this.map, this._overlays(prev), this._overlays());
    if (changed('globe')) this.map.setProjection(this.look.projection || { type: 'mercator' });
    if (changed('globe', 'basemap')) this._applyPlanet();
    if (changed('terrain3d')) this._applyTerrain();
    this.trafficClock.set(next.traffic);
    this.standing = null; // a new look starts with flat buildings
    this._standUp();
    this._applyPerfLayers();
  }

  /** Leave a picture of the map as it looks now on top of it, until the new look is ready or the map moves. */
  _freeze() {
    const map = this.map;
    if (this.frozen) { this.frozen.again(); return; }
    if (!this.styleReady || this.plain || !map.redraw || map.isMoving() || document.hidden) return;
    const canvas = map.getCanvas();
    const picture = h('canvas', { class: 'map-before', width: canvas.width, height: canvas.height, style: { width: canvas.style.width, height: canvas.style.height } });
    map.redraw(); // what is drawn can only be copied right after drawing it
    picture.getContext('2d').drawImage(canvas, 0, 0);
    canvas.after(picture);

    let drawn = false, since = 0;
    const lift = (fade) => {
      clearInterval(timer);
      for (const [event, does] of Object.entries(on)) map.off(event, does);
      this.frozen = null;
      if (fade) picture.classList.add('out');
      setTimeout(() => { picture.width = 0; picture.remove(); }, fade ? 260 : 0);
    };
    const drop = () => lift(false); // it would no longer lie on the right spot
    const on = { render: () => { drawn = true; }, movestart: drop, resize: drop };
    for (const [event, does] of Object.entries(on)) map.on(event, does);
    const timer = setInterval(() => {
      const sources = [CONFIG.streets.source, this.opts.basemap === 'satellite' ? 'disha-imagery' : 'disha-land'];
      if ((drawn && sources.every((id) => isReady(map, id))) || performance.now() - since > FROZEN_MS) lift(true);
    }, 50);
    this.frozen = { again() { drawn = false; since = performance.now(); } };
    this.frozen.again();
  }

  // ---------------------------------------------------------------------------------------------
  // camera

  view() {
    const b = this.map.getBounds();
    const c = this.map.getCenter();
    return { center: [c.lng, c.lat], zoom: this.map.getZoom(), bearing: this.map.getBearing(), pitch: this.map.getPitch(), bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] };
  }

  /** What is under a part of the screen (a rectangle in page pixels), as [west, south, east, north]. Null in space. */
  boxOf({ left, top, right, bottom }) {
    const at = this.container.getBoundingClientRect();
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y]) => this.map.unproject([x - at.left, y - at.top]));
    if (!corners.every((c) => Number.isFinite(c?.lng) && Number.isFinite(c?.lat))) return null;
    const box = bboxOf(corners.map((c) => [c.lng, c.lat]));
    return box[2] - box[0] < 180 ? box.map((v, i) => (i % 2 ? clamp(v, -85, 85) : clamp(v, -180, 179.99))) : null;
  }

  padding(extra = {}) {
    const i = this.getInsets();
    return { top: (i.top || 0) + (extra.top || 0), right: (i.right || 0) + (extra.right || 0), bottom: (i.bottom || 0) + (extra.bottom || 0), left: (i.left || 0) + (extra.left || 0) };
  }

  jumpTo(center, zoom) {
    if (!center || !Number.isFinite(center[0]) || !Number.isFinite(center[1])) return;
    this.home = null;
    this.map.jumpTo({ center, zoom, padding: this.padding() });
  }

  /** Centre on a point; flies when the trip is long, eases when it is short. */
  goTo(lon, lat, { zoom, minZoom, duration = 800, bearing, pitch, padding } = {}) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    this.home = null;
    const map = this.map;
    const cur = map.getZoom();
    let z = zoom ?? cur;
    if (minZoom !== undefined) z = Math.max(z, minZoom);
    const opts = { center: [lon, lat], zoom: z, padding: padding || this.padding(), duration };
    if (bearing !== undefined) opts.bearing = bearing;
    if (pitch !== undefined) opts.pitch = pitch;
    const far = haversine(map.getCenter().lat, map.getCenter().lng, lat, lon) > 40000 || Math.abs(z - cur) > 4;
    if (far && duration > 0) { map.flyTo({ ...opts, duration: Math.max(duration, FLIGHT_MS), curve: 1.5, ...this._fromSpace([lon, lat], z) }); this._loadAhead(opts); } else map.easeTo(opts);
  }

  /** From space, Earth first turns to the place and then comes closer. That takes a moment more: longer the further
   *  it has to turn. @returns how to fly, or null for any other flight */
  _fromSpace([lon, lat], zoom) {
    const from = this.map.getZoom(), at = this.map.getCenter();
    if (!this.planet?.now || from > 3.2 || zoom - from < 3) return null;
    // more time for the turn, which is the first part of the way, and a soft landing
    return { duration: 2400 + 1500 * haversine(at.lat, at.lng, lat, lon) / 20015000, curve: 1.5, easing: (t) => 1 - (1 - t * t) ** 1.6 };
  }

  /** While the camera is on its way, already load the place it will stop at. */
  _loadAhead({ center, zoom, padding }) {
    if (this.plain) return;
    const { clientWidth: width, clientHeight: height } = this.container;
    const load = (view) => { for (const source of [CONFIG.streets.source, 'disha-land', 'disha-imagery']) lookAhead(this.map, source, view); };
    load({ center, zoom, padding, width, height });
    this.map.once('moveend', () => load(null));
  }

  /**
   * Show a box. `padding` is the total padding around it (default: the UI insets plus a margin).
   * The camera is worked out here rather than by fitBounds, which also counts any padding the
   * camera already has from an earlier move and would end up off-centre and too far out.
   */
  fitBBox(bbox, { maxZoom = 17, duration = 800, padding, minSpan = 0.003 } = {}) {
    const b = padBBox(bbox, minSpan);
    const pad = padding || this.padding({ top: 24, bottom: 24, left: 24, right: 24 });
    this.home = null;
    const bearing = this.levelling ? 0 : this.map.getBearing(), pitch = this.levelling ? 0 : this.map.getPitch();
    const cam = fitCamera(b, { width: this.container.clientWidth, height: this.container.clientHeight, padding: pad, bearing, maxZoom });
    const view = { center: cam.center, zoom: cam.zoom, padding: pad, bearing, pitch }, flight = duration > 0 && this._fromSpace(cam.center, cam.zoom);
    if (flight) this.map.flyTo({ ...view, ...flight }); else this.map.easeTo({ ...view, duration });
    if (duration > 0) this._loadAhead({ center: cam.center, zoom: cam.zoom, padding: pad });
  }

  fitCoords(coords, opts) { if (coords.length) this.fitBBox(bboxOf(coords), opts); }

  /** Bring a place into view: whole area for cities, close zoom for shops and addresses. */
  focus(place, { zoom = areaView(place.kind) ?? 16.5, duration = 800 } = {}) {
    const e = place.extent;
    if (e && e[2] - e[0] > 0.004 && e[3] - e[1] > 0.004) this.fitBBox(e, { maxZoom: 15.5, duration });
    else this.goTo(place.lon, place.lat, { minZoom: zoom, duration });
  }

  ease(opts) { if (opts.padding) this.home = null; this.map.easeTo(opts); }

  /** Lay the map flat with north up. A box that is shown before it is done (fitBBox) is shown that way too. */
  level(duration = 600) {
    this.map.stop();
    this.levelling = true;
    this.map.once('moveend', () => { this.levelling = false; });
    this.map.easeTo({ pitch: 0, bearing: 0, duration });
  }

  /**
   * Make room for something that lies over the map for a while: move the middle of the view aside, and with null back again.
   * It goes back once the map is at rest, not under somebody's finger, and not at all if the map has gone somewhere since:
   * every flight has a padding of its own.
   */
  aside(padding) {
    const { map } = this;
    this.pushed = !!padding;
    if (padding) { this.home ||= map.getPadding(); map.easeTo({ padding, duration: 450 }); return; }
    const back = () => {
      const to = this.home, now = map.getPadding();
      if (!to || this.pushed) return;
      if (map.isMoving()) { map.once('moveend', () => setTimeout(back, 60)); return; }
      if (['top', 'bottom', 'left', 'right'].every((side) => Math.abs((now[side] || 0) - (to[side] || 0)) < 1)) { this.home = null; return; }
      // close by, nothing on the screen moves with it
      const { clientWidth: w, clientHeight: h } = this.container, space = !!this.planet?.space;
      const center = space ? {} : { center: map.unproject([(w + (to.left || 0) - (to.right || 0)) / 2, (h + (to.top || 0) - (to.bottom || 0)) / 2]) };
      map.easeTo({ ...center, padding: to, duration: space ? 450 : 200 });
      map.once('moveend', () => setTimeout(back, 60)); // there? or did a finger stop it on the way
    };
    back();
  }
  stop() { this.map.stop(); }
  zoomBy(d) { this.home = null; this.map.easeTo({ zoom: this.map.getZoom() + d, duration: 250, padding: this.padding() }); }
  resetNorth() { this.map.easeTo({ bearing: 0, pitch: 0, duration: 500 }); }
  toggleTilt() {
    const p = this.map.getPitch();
    this.map.easeTo({ pitch: p > 5 ? 0 : 62, duration: 600 });
    return p <= 5;
  }
  resize() { this.map?.resize(); }

  // ---------------------------------------------------------------------------------------------
  // interaction

  _bindLongPress() {
    const el = this.canvas;
    let lp = null;
    const cancel = () => { if (lp) { clearTimeout(lp.t); lp = null; } };
    const lift = (e) => { cancel(); this.touching = e.touches.length > 0; };
    el.addEventListener('touchstart', (e) => {
      cancel();
      this.touching = true;
      this.held = false;
      if (e.touches.length !== 1 || e.target.closest('.mk')) return;
      const t = e.touches[0];
      lp = { x: t.clientX, y: t.clientY, t: setTimeout(() => {
        const r = el.getBoundingClientRect();
        const pt = [lp.x - r.left, lp.y - r.top];
        lp = null;
        this.held = true; // letting go is not a tap: see _onClick()
        this._emitLongPress(this.map.unproject(pt), { x: pt[0], y: pt[1] });
      }, 560) };
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!lp) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - lp.x, t.clientY - lp.y) > 9 || e.touches.length > 1) cancel();
    }, { passive: true });
    el.addEventListener('touchend', lift, { passive: true });
    el.addEventListener('touchcancel', lift, { passive: true });
  }

  /** Is this point of the screen in space, beside the globe? For such a point the engine names the nearest place on the edge. */
  _inSpace({ x, y }) {
    if (!this.opts.globe || this.plain || this.map.getZoom() > 7) return false;
    const at = this.map.project(this.map.unproject([x, y]));
    return Math.hypot(at.x - x, at.y - y) > 4;
  }

  _emitLongPress(lngLat, point) {
    if (this.measuring || !lngLat || !Number.isFinite(lngLat.lng) || !Number.isFinite(lngLat.lat)) return;
    const label = point && this.styleReady ? this._labelAt(point) : null;
    if (point && !label && this._inSpace(point)) return; // (a name may stand out over the edge of Earth)
    haptic(18);
    this._lastLong = Date.now();
    this.emit('longpress', { lon: lngLat.lng, lat: lngLat.lat, point, label });
  }

  _existing(ids) { return ids.filter((id) => this.map.getLayer(id)); }

  _hover(e) {
    if (this.measuring || !this.styleReady) return;
    const ids = this._existing([...POI_LAYERS, 'd-route-alt', ...LABEL_LAYERS.filter((id) => /^label_(city|town|village)/.test(id))]);
    if (!ids.length) return;
    const p = e.point;
    const hit = this.map.queryRenderedFeatures([[p.x - 6, p.y - 6], [p.x + 6, p.y + 6]], { layers: ids });
    this.map.getCanvas().style.cursor = hit.length ? 'pointer' : '';
  }

  /** Show these closed roads and road works (js/closures.js); an empty list takes them off. */
  setClosures(list) {
    this.closures = list;
    const feature = (a, geometry) => ({ type: 'Feature', properties: { id: a.id, kind: a.kind }, geometry });
    this._setData('d-closures', list.length ? { type: 'FeatureCollection', features: list.flatMap((a) => [feature(a, { type: 'MultiLineString', coordinates: a.lines }), feature(a, { type: 'Point', coordinates: signAt(a) })]) } : EMPTY);
  }

  setMeasuring(on) {
    this.measuring = !!on;
    this.map.getCanvas().style.cursor = on ? 'crosshair' : '';
  }

  _onClick(e) {
    if (this.held) { this.held = false; return; }
    if (Date.now() - (this._markerClick || 0) < 120 || Date.now() - (this._lastLong || 0) < 400) return;
    const { lng, lat } = e.lngLat;
    if (this.measuring) { if (!this._inSpace(e.point)) this.emit('measure-point', { lon: lng, lat }); return; }
    if (!this.styleReady) return;
    const p = e.point;
    const box = (r) => [[p.x - r, p.y - r], [p.x + r, p.y + r]];

    const altIds = this._existing(['d-route-alt']);
    if (altIds.length) {
      const alt = this.map.queryRenderedFeatures(box(10), { layers: altIds });
      if (alt.length) { this.emit('route-click', alt[0].properties.id); return; }
    }

    if (this.closures?.length && this._existing(['d-closures']).length) {
      const hit = this.map.queryRenderedFeatures(box(12), { layers: ['d-closures'] })[0];
      const alert = hit && this.closures.find((a) => a.id === hit.properties.id);
      if (alert) { this.emit('closure', alert); return; }
    }

    const poiIds = this._existing(POI_LAYERS);
    if (poiIds.length) {
      const hits = this.map.queryRenderedFeatures(box(15), { layers: poiIds });
      const place = this._poiPlace(hits, p);
      if (place) { this.emit('poi', place); return; }
    }
    const label = this._labelAt(p);
    if (label) { this.emit('place-label', label); return; }
    // the name of the area that is open already
    if (this._existing(['d-area-name']).length && this.map.queryRenderedFeatures(box(10), { layers: ['d-area-name'] }).length) return;
    this.emit('empty-click', { lon: lng, lat, space: this._inSpace(p) });
  }

  /** The name of a country, state, city... at this point of the screen, as a Place, or null. */
  _labelAt(p) {
    const ids = this._existing(LABEL_LAYERS);
    if (!ids.length) return null;
    const f = this.map.queryRenderedFeatures([[p.x - 10, p.y - 10], [p.x + 10, p.y + 10]], { layers: ids })
      .find((x) => x.geometry?.type === 'Point' && writtenName(namesOf(x.properties), 'en'));
    if (!f) return null;
    const pr = namesOf(f.properties), c = f.geometry.coordinates;
    const kind = kindOfLabel(f.layer.id);
    return {
      id: `l:${c[0].toFixed(4)},${c[1].toFixed(4)}`, name: pr.name_en || pr['name:latin'] || pr.name, rawName: pr.name || '',
      lon: c[0], lat: c[1], kind, label: labelFor(kind), source: 'map', written: writtenName(pr, this.opts.lang),
    };
  }

  /** The places of moreplaces.js to draw here (ui/morelayer.js). Those that the map itself names already are left out. */
  setMore(places) {
    this.more = places;
    this._drawMore();
    if (places.length) this.map.once('idle', () => this._drawMore()); // by then all of the map's own names are there
  }

  _drawMore() {
    if (!this.styleReady) return;
    const own = new Map();
    let features = [];
    try { features = this.more.length ? this.map.querySourceFeatures(CONFIG.streets.source, { sourceLayer: 'poi' }) : []; } catch { /* not loaded yet */ }
    for (const { properties: p, geometry: g } of features) {
      for (const n of new Set([p.name, p.name_en, p['name:latin']].map(bare))) if (n && g?.type === 'Point') own.set(n, [...(own.get(n) || []), g.coordinates]);
    }
    const drawn = this.more.filter((p) => !(own.get(bare(p.name)) || []).some(([lon, lat]) => haversine(lat, lon, p.lat, p.lon) < 400));
    const key = drawn.map((p) => `${p.id} ${p.lat} ${p.lon} ${p.spot}`).join(); // (people can move one: answers.js)
    if (key === this.moreKey) return;
    this.moreKey = key;
    this._setData('d-more', drawn.length ? {
      type: 'FeatureCollection',
      features: drawn.map((p) => { const k = kindInfo(p.kind); return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { id: p.id, name: p.name, label: shortName(p.name), worth: p.worth || 0, image: `${p.spot === 2 ? 'about' : 'poi'}-${k.group}-${k.icon}`, group: k.group } }; }),
    } : EMPTY);
  }

  /** What the map itself names around a spot, as Places. Only what is loaded, so only near what is on the screen. */
  namedNear(lat, lon, metres) {
    let features = [];
    try { features = this.map.querySourceFeatures(CONFIG.streets.source, { sourceLayer: 'poi' }); } catch { /* not loaded yet */ }
    const out = new Map();
    for (const f of features) {
      const at = f.geometry?.type === 'Point' ? f.geometry.coordinates : null;
      if (!at || !(f.properties?.name || f.properties?.name_en) || haversine(lat, lon, at[1], at[0]) > metres) continue;
      const p = this._placeOf(f);
      out.set(p.id, p);
    }
    return [...out.values()];
  }

  /** The tapped POI feature nearest to the tap, as a Place. */
  _poiPlace(features, point) {
    let best = null, bestD = Infinity;
    for (const f of features) {
      if (f.geometry?.type !== 'Point') continue;
      const pr = f.properties || {};
      const px = this.map.project(f.geometry.coordinates);
      const d = Math.hypot(px.x - point.x, px.y - point.y);
      if (d < bestD) { bestD = d; best = f; }
    }
    if (!best) return null;
    const pr = best.properties || {};
    if (best.layer?.id === 'd-more') return this.more.find((p) => p.id === pr.id) || null;
    return this._placeOf(best);
  }

  /** One of the map's own points, as a Place. */
  _placeOf(best) {
    const pr = best.properties || {};
    const [lon, lat] = best.geometry.coordinates;
    const kind = OMT_CLASS_TO_KIND[pr.class] || 'generic';
    const name = pr.name_en || pr['name:latin'] || pr.name || '';
    const label = labelFor(kind, pr.subclass ? { [pr.class]: pr.subclass } : {});
    return { id: `m:${lon.toFixed(5)},${lat.toFixed(5)}`, name: name || label, address: '', lat, lon, kind, label: pr.subclass === 'hindu' ? 'Hindu temple' : label, osmType: null, osmId: null, extent: null, source: 'map', unnamed: !name, rawName: pr.name || '' };
  }

  // ---------------------------------------------------------------------------------------------
  // markers

  _mk(inner, lngLat, { anchor = 'center', draggable = false, offset } = {}) {
    const root = h('div', { class: 'mk' }, inner);
    const marker = new this.ml.Marker({ element: root, anchor, draggable, offset }).setLngLat(lngLat).addTo(this.map);
    return { marker, root, inner };
  }

  /**
   * A marker for other parts of the app (Disha Live's cameras). A tap on it runs onClick and is
   * not also taken as a tap on the map underneath.
   */
  marker(inner, lngLat, { anchor = 'center', onClick, z } = {}) {
    const m = this._mk(inner, lngLat, { anchor });
    if (z) m.root.style.zIndex = String(z);
    if (onClick) m.root.addEventListener('click', (e) => { e.stopPropagation(); this._markerClick = Date.now(); onClick(e); });
    return m;
  }

  _pinEl(kindId, { small = false, color } = {}) {
    const info = kindInfo(kindId);
    const fill = color || info.color;
    const el = h('div', { class: `mk-pin${small ? ' sm' : ''}` });
    el.innerHTML = `<svg class="shape" viewBox="0 0 38 46" aria-hidden="true"><path d="M19 1.4C9.5 1.4 2.2 8.7 2.2 17.8c0 12.1 13.7 24 16.2 26.1.4.4 1 .4 1.4 0 2.5-2.1 16-14 16-26.1C35.8 8.7 28.5 1.4 19 1.4z" fill="${fill}" stroke="#fff" stroke-width="2"/></svg>`;
    el.append(ic(info.icon, { size: small ? 15 : 19, sw: 2.2 }));
    return el;
  }

  /** The parked car: a blue badge that stays on the map. Clicking it emits 'parking-click'. */
  setParking(p) {
    if (this.markers.parking) { this.markers.parking.marker.remove(); this.markers.parking = null; }
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
    const inner = h('div', { class: 'mk-park', title: t('Parked car') }, ic('parking', { size: 18, sw: 2.4 }));
    const m = this._mk(inner, [p.lon, p.lat], { anchor: 'center' });
    m.root.style.zIndex = '3';
    m.root.addEventListener('click', (e) => { e.stopPropagation(); this._markerClick = Date.now(); this.emit('parking-click'); });
    this.markers.parking = m;
  }

  /**
   * The selected area: a dotted outline, if there is one, and its name in the same colour. null for none.
   * @param area { kind, name, lon, lat, outline: a GeoJSON polygon or null, written: the name as the map has it }
   */
  setArea(area) {
    const feature = (geometry, properties = {}) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties, geometry }] });
    this.area = area;
    this._setData('d-area', area?.outline ? feature(area.outline) : EMPTY);
    this._setData('d-area-name', area ? feature({ type: 'Point', coordinates: [area.lon, area.lat] }, { text: area.written || area.name, kind: area.kind }) : EMPTY);
    this._alignAreaName();
  }

  /** The map has this name itself, often in a slightly other spot: put ours exactly there, over it. */
  _alignAreaName() {
    const a = this.area, layer = a && AREA_LABELS[a.kind];
    if (!layer || !this.styleReady) return;
    const ids = this._existing(LABEL_LAYERS.filter((id) => layer.test(id)));
    if (!ids.length) return;
    const same = (p) => [p.name_en, p['name:latin'], p.name].some((n) => n && n.toLowerCase() === a.name.toLowerCase());
    const far = (f) => haversine(a.lat, a.lon, f.geometry.coordinates[1], f.geometry.coordinates[0]);
    const f = this.map.queryRenderedFeatures([[0, 0], [this.container.clientWidth, this.container.clientHeight]], { layers: ids }).filter((x) => x.geometry?.type === 'Point' && same(namesOf(x.properties))).sort((x, y) => far(x) - far(y))[0];
    if (!f) return;
    this._setData('d-area-name', { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: f.geometry.coordinates }, properties: { text: writtenName(namesOf(f.properties), this.opts.lang), kind: a.kind } }] });
  }

  /** The selected place: one big pin. */
  setPlace(place) {
    if (this.markers.place) { this.markers.place.marker.remove(); this.markers.place = null; }
    for (const [, r] of this.markers.results) r.inner.classList.remove('hide');
    // the parked-car badge steps aside while the parked car itself is selected
    if (this.markers.parking) this.markers.parking.inner.classList.toggle('hide', !!(place && place.isParking));
    if (!place) return;
    const kind = place.isPin && !place.isParking ? 'generic' : place.kind;
    const inner = this._pinEl(kind, { color: place.isPin && !place.isParking ? '#e5484d' : undefined });
    const m = this._mk(inner, [place.lon, place.lat], { anchor: 'bottom' });
    this.markers.place = m;
    const hidden = this.markers.results.get(place.id);
    if (hidden) hidden.inner.classList.add('hide');
  }

  /** Search results as small pins. Clicking one emits 'result'. */
  setResults(places) {
    for (const [, r] of this.markers.results) r.marker.remove();
    this.markers.results.clear();
    for (const p of places || []) {
      const inner = this._pinEl(p.kind, { small: true });
      const m = this._mk(inner, [p.lon, p.lat], { anchor: 'bottom' });
      m.root.title = p.name || (p.label ? t(p.label) : '');
      m.root.addEventListener('click', (e) => { e.stopPropagation(); this._markerClick = Date.now(); this.emit('result', p); });
      this.markers.results.set(p.id, m);
    }
  }

  setActiveResult(id) {
    for (const [pid, r] of this.markers.results) r.root.style.zIndex = pid === id ? '5' : '';
  }

  /** Start, stops and destination of a route. Dragging one emits 'wp-drag' { index, lon, lat }. */
  setWaypoints(wps, { draggable = true } = {}) {
    for (const m of this.markers.wps) m.marker.remove();
    this.markers.wps = [];
    (wps || []).forEach((w, i) => {
      if (!w || !Number.isFinite(w.lat)) return;
      const last = i === wps.length - 1;
      let inner;
      if (last) inner = this._pinEl('generic', { color: '#e5484d' });
      else inner = h('div', { class: `mk-wp${i === 0 ? '' : ' mid'}` });
      const m = this._mk(inner, [w.lon, w.lat], { anchor: last ? 'bottom' : 'center', draggable: draggable && !w.isMe });
      m.marker.on('dragend', () => { const p = m.marker.getLngLat(); this.emit('wp-drag', { index: i, lon: p.lng, lat: p.lat }); });
      this.markers.wps.push(m);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // routes

  /** Draw routes; `selectedId` is the highlighted one. Others are drawn muted and can be tapped. */
  setRoutes(routes, selectedId, { bubbles = true } = {}) {
    this.routes = routes || [];
    this.selectedRouteId = selectedId || (this.routes[0] && this.routes[0].id) || null;
    const sel = this.routes.find((r) => r.id === this.selectedRouteId);
    this.progress = 0;
    this._setData('d-route', sel ? { type: 'Feature', properties: { id: sel.id }, geometry: { type: 'LineString', coordinates: sel.coords } } : EMPTY);
    this._setData('d-route-alt', {
      type: 'FeatureCollection',
      features: this.routes.filter((r) => r !== sel).map((r) => ({ type: 'Feature', properties: { id: r.id }, geometry: { type: 'LineString', coordinates: r.coords } })),
    });
    if (this.styleReady && this.map.getLayer('d-route')) this.map.setPaintProperty('d-route', 'line-gradient', this._gradient(0));
    this._drawBubbles(bubbles);
  }

  clearRoutes() {
    this.setSplits([]);
    this.routes = [];
    this.selectedRouteId = null;
    this.progress = 0;
    this._setData('d-route', EMPTY);
    this._setData('d-route-alt', EMPTY);
    this._drawBubbles(false);
  }

  /** Where other routes leave the selected one and come back: small rings on the route. */
  setSplits(points) {
    for (const m of this.markers.splits) m.marker.remove();
    this.markers.splits = [];
    const seen = new Set();
    for (const p of points || []) {
      const key = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      this.markers.splits.push(this._mk(h('div', { class: 'mk-split' }), p));
    }
  }

  /** The road from a shared link, drawn dotted while it is checked and when the route shown is not it. */
  setReference(coords) {
    this._setData('d-route-ref', coords && coords.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } } : EMPTY);
  }

  /** Grey out the part of the selected route that has been driven. */
  setRouteProgress(fraction) {
    const p = Math.max(0, Math.min(0.999, fraction || 0));
    if (Math.abs(p - this.progress) < 0.0004) return;
    this.progress = p;
    if (this.styleReady && this.map.getLayer('d-route')) this.map.setPaintProperty('d-route', 'line-gradient', this._gradient(p));
  }

  _drawBubbles(on) {
    for (const m of this.markers.bubbles) m.marker.remove();
    this.markers.bubbles = [];
    if (!on || this.routes.length < 1) return;
    const fair = comparable(this.routes);
    const best = Math.min(...fair.map((r) => r.duration));
    this.routes.forEach((r) => {
      const at = bubbleSpot(r, this.routes);
      const selected = r.id === this.selectedRouteId;
      const inner = h('div', { class: `mk-bubble${selected ? ' sel' : ''}` }, fmtDuration(r.duration));
      if (!selected && fair.includes(r) && r.duration - best >= 60) inner.append(h('span', { class: 'sub' }, `+${Math.round((r.duration - best) / 60)}`));
      const m = this._mk(inner, at, { anchor: 'center' });
      m.root.addEventListener('click', (e) => { e.stopPropagation(); this._markerClick = Date.now(); this.emit('route-click', r.id); });
      this.markers.bubbles.push(m);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // reachable area, measuring

  /** `fc` is Valhalla's isochrone GeoJSON; contours are coloured from near (green) to far. */
  setIsochrone(fc) {
    if (!fc || !fc.features) { this._setData('d-iso', EMPTY); return; }
    const feats = fc.features.filter((f) => f.geometry && /Polygon/.test(f.geometry.type)).map((f) => ({ ...f }));
    feats.sort((a, b) => (b.properties?.contour || 0) - (a.properties?.contour || 0));
    const mins = [...new Set(feats.map((f) => f.properties?.contour))].sort((a, b) => a - b);
    for (const f of feats) f.properties = { ...f.properties, _c: ISO_COLORS[Math.min(mins.indexOf(f.properties?.contour), ISO_COLORS.length - 1)] };
    this._setData('d-iso', { type: 'FeatureCollection', features: feats });
  }

  /** Outlines of the maps that are saved for use without internet (js/offline.js), and the roads of saved trips. */
  setSavedMaps(maps) {
    const ring = ([w, s, e, n]) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
    this._setData('d-saved', { type: 'FeatureCollection', features: maps.map((m) => ({ type: 'Feature', properties: {}, geometry: m.line ? { type: 'LineString', coordinates: decodePolyline(m.line, 5) } : { type: 'Polygon', coordinates: ring(m.box) } })) });
  }

  /** Points of the measuring tool; draws the dashed line and numbered handles. */
  setMeasure(points) {
    for (const m of this.markers.measure) m.marker.remove();
    this.markers.measure = [];
    const line = points.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) } }] : [];
    this._setData('d-measure', { type: 'FeatureCollection', features: line });
    points.forEach((p, i) => {
      const m = this._mk(h('div', { class: 'mk-measure', title: `Point ${i + 1}` }), [p.lon, p.lat]);
      this.markers.measure.push(m);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // "you are here"

  /** Show or move the position puck. fix = { lat, lon, accuracy, heading } or null to remove. */
  setUser(fix, { nav = false } = {}) {
    if (!fix) {
      this.markers.me?.marker.remove();
      this.markers.me = null;
      this.user = null;
      this._showAccuracy();
      return;
    }
    this.user = fix;
    this.userNav = nav;
    if (!this.markers.me) {
      const inner = h('div', { class: 'mk-me' }, h('div', { class: 'pulse' }), h('div', { class: 'cone' }), h('div', { class: 'dot' }), h('div', { class: 'arrow', html: icon('navigate', { size: 20, sw: 1.5 }) }));
      this.markers.me = this._mk(inner, [fix.lon, fix.lat], { anchor: 'center' });
      this.markers.me.root.style.zIndex = '4';
      this.markers.me.root.style.pointerEvents = 'none';
    } else {
      this.markers.me.marker.setLngLat([fix.lon, fix.lat]);
    }
    const el = this.markers.me.inner;
    el.classList.toggle('nav', nav);
    if (Number.isFinite(fix.heading)) this.userHeading = fix.heading;
    this._refreshPuck();
    this._showAccuracy();
  }

  /** The circle that says how exact the position is. A phone reports a new position all the time, and every change here
   *  draws the whole map again. So what nobody can see is left out: from far away the circle is smaller than the dot on
   *  it, and close by it often moves by less than a pixel. */
  _showAccuracy() {
    const { user, circle } = this, acc = Math.min(user?.accuracy || 0, 2000), pixels = (meters) => meters / metersPerPixel(user.lat, this.map.getZoom());
    if (!(acc > 25) || this.userNav || pixels(acc) < 8) {
      this.circle = null;
      if (this.data['d-acc'] !== EMPTY) this._setData('d-acc', EMPTY);
      return;
    }
    if (circle && pixels(haversine(circle.lat, circle.lon, user.lat, user.lon)) < 1 && pixels(Math.abs(circle.acc - acc)) < 1) return;
    this.circle = { lat: user.lat, lon: user.lon, acc };
    this._setData('d-acc', { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circlePolygon(user.lat, user.lon, acc, 40)] } });
  }

  setUserHeading(deg) {
    this.userHeading = Number.isFinite(deg) ? deg : null;
    this._refreshPuck();
  }

  _refreshPuck() {
    const me = this.markers.me;
    if (!me) return;
    const has = Number.isFinite(this.userHeading);
    me.inner.classList.toggle('has-heading', has);
    if (has) me.inner.style.setProperty('--hdg', `${(this.userHeading - this.map.getBearing()).toFixed(1)}deg`);
  }

  // ---------------------------------------------------------------------------------------------
  // scale bar

  _updateScale() {
    const el = document.getElementById('scale');
    if (!el || !this.map) return;
    const lat = this.map.getCenter().lat;
    const z = this.map.getZoom();
    if (z < 2) { this.scale = ''; el.hidden = true; return; }
    const mpp = metersPerPixel(lat, z);
    const maxPx = 96;
    const maxM = mpp * maxPx;
    let meters, label;
    if (this.units === 'imperial') {
      const maxFt = maxM * 3.28084;
      if (maxFt >= 5280 / 2) { const mi = niceLength(maxFt / 5280); meters = mi * 1609.344; label = t('{n} mi', { n: mi }); }
      else { const ft = niceLength(maxFt); meters = ft / 3.28084; label = t('{n} ft', { n: ft }); }
    } else {
      const n = niceLength(maxM);
      meters = n;
      label = n >= 1000 ? t('{n} km', { n: n / 1000 }) : t('{n} m', { n });
    }
    const width = `${Math.round(meters / mpp) + 12}px`;
    if (this.scale === label + width) return; // this runs in every frame: leave the page alone
    this.scale = label + width;
    el.hidden = false;
    el.style.width = width;
    el.textContent = label;
  }

  setUnits(units) { this.units = units; this._updateScale(); }
}

// ---------------------------------------------------------------------------------------------

/** Where to put a route's time bubble: the sampled point farthest from the other routes. */
export function bubbleSpot(route, all) {
  const coords = route.coords, cum = route.cum;
  const total = cum[cum.length - 1];
  if (all.length < 2 || !(total > 0)) return pointAlong(coords, cum, total / 2).coord;
  const others = all.filter((r) => r !== route);
  let best = null, bestScore = -1;
  for (let f = 0.25; f <= 0.76; f += 0.0625) {
    const p = pointAlong(coords, cum, total * f).coord;
    let nearest = Infinity;
    for (const o of others) {
      const s = snapToRoute(o.coords, o.cum, p[1], p[0]);
      if (s && s.dist < nearest) nearest = s.dist;
    }
    if (nearest > bestScore) { bestScore = nearest; best = p; }
  }
  return best || pointAlong(coords, cum, total / 2).coord;
}
