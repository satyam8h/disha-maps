// Builds the map style. It downloads OpenFreeMap's "Liberty" style (OpenMapTiles schema) and
// restyles it: Disha's own light and dark palettes, a satellite hybrid, our coloured
// POI badges, optional terrain shading, 3D buildings and a railway overlay.
//
// Everything keys off layer ids and source-layer names from Liberty. Layers that are not
// recognised are left exactly as the style defines them.

import { CONFIG } from './config.js';
import { TRAFFIC_TILES } from './traffic.js';
import { OMT_CLASS_TO_KIND, poiImages } from './kinds.js';

const LIGHT = {
  land: '#efede8', residential: '#e8e4dc', park: '#d3e5c9', grass: '#dbe9d0', wood: '#c6dcbb', cemetery: '#d2e2c7',
  pitch: '#cde5be', hospital: '#f7dddd', school: '#efe8d0', sand: '#f2e8ca', ice: '#e7f0f3', wetland: '#c3e1d2',
  water: '#bfd7e6', building: '#e7e2d8', buildingLine: '#d8d2c5', building3d: '#e0dbd0',
  aeroway: '#e4e1ec', runway: '#d4d0e0', boundary: '#8778ab',
  road: {
    motorway: ['#f7e6c4', '#c4a46a'], primary: ['#fbf1da', '#d4bd8a'], secondary: ['#ffffff', '#d0c9b9'],
    minor: ['#ffffff', '#e1dcd1'], path: ['#cfc8ba', '#cfc8ba'], rail: '#b8b3a7',
  },
  text: { country: '#43464e', state: '#5f646d', city: '#26282c', place: '#484b51', road: '#5a5d65', water: '#4f7a96', poi: '#4a4d54' },
  halo: 'rgba(255,255,255,0.92)', waterHalo: 'rgba(222,238,250,0.85)',
  hill: { shadow: 'rgba(70,58,40,0.55)', highlight: 'rgba(255,255,255,0.5)', accent: 'rgba(70,58,40,0.3)' },
};

const DARK = {
  land: '#16181c', residential: '#1b1e23', park: '#1a2a20', grass: '#1c2b22', wood: '#19281f', cemetery: '#1d2a21',
  pitch: '#1e2d23', hospital: '#2a1f22', school: '#25231c', sand: '#29261e', ice: '#222a2f', wetland: '#1b2a26',
  water: '#122431', building: '#22252b', buildingLine: '#2b2f36', building3d: '#2a2e35',
  aeroway: '#1f2129', runway: '#2b2e39', boundary: '#5d5675',
  road: {
    motorway: ['#8a7a5a', '#2a2315'], primary: ['#6b6048', '#2a2315'], secondary: ['#4b5059', '#13151a'],
    minor: ['#393d45', '#13151a'], path: ['#4b5059', '#4b5059'], rail: '#454a55',
  },
  text: { country: '#e9ebee', state: '#9ea3ac', city: '#f2f3f5', place: '#cdd1d7', road: '#a9afb9', water: '#69a1d6', poi: '#bec3cb' },
  halo: 'rgba(16,18,21,0.9)', waterHalo: 'rgba(13,34,52,0.85)',
  hill: { shadow: 'rgba(0,0,0,0.7)', highlight: 'rgba(80,90,105,0.35)', accent: 'rgba(0,0,0,0.4)' },
};

const FILL_COLOR = {
  park: 'park', landuse_residential: 'residential', landcover_wood: 'wood', landcover_grass: 'grass', landcover_ice: 'ice',
  landcover_wetland: 'wetland', landuse_pitch: 'pitch', landuse_track: 'pitch', landuse_cemetery: 'cemetery',
  landuse_hospital: 'hospital', landuse_school: 'school', landcover_sand: 'sand', water: 'water', aeroway_fill: 'aeroway',
};
const FILL_OPACITY = { park: 0.9, landuse_residential: 0.85, landcover_wood: 0.6, landcover_grass: 0.55, landcover_wetland: 0.5 };

const ROAD_CORE = {
  motorway: 'motorway', motorway_link: 'motorway', trunk_primary: 'primary', secondary_tertiary: 'secondary', link: 'secondary',
  street: 'minor', minor: 'minor', service_track: 'minor', path_pedestrian: 'path', major_rail: 'rail', transit_rail: 'rail',
};

function roadInfo(id) {
  const m = id.match(/^(tunnel|bridge|road)_(.+)$/);
  if (!m) return null;
  let rest = m[2];
  const casing = rest.endsWith('_casing');
  const hatching = rest.endsWith('_hatching');
  rest = rest.replace(/_(casing|hatching)$/, '');
  const group = ROAD_CORE[rest];
  return group ? { group, casing, hatching, tunnel: m[1] === 'tunnel' } : null;
}

// ---- tiny colour maths, used only as a fallback for layers we do not know ----
function parseColor(s) {
  if (typeof s !== 'string') return null;
  let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\s*\)$/i);
  if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  return null;
}
function darkenColor(s) {
  const c = parseColor(s);
  if (!c) return s;
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  const nl = 0.1 + (1 - l) * 0.2; // light things become dark, dark things stay low
  const k = nl / Math.max(l, 0.001);
  const f = (v) => Math.round(Math.min(255, Math.max(0, v * 255 * (l > 0.5 ? k : 1))));
  return `rgba(${f(r)},${f(g)},${f(b)},${c.a})`;
}
function mapColors(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapColors(x, fn));
  return v;
}

function setLang(layer, lang) {
  if (lang === 'both') return;
  const tf = layer.layout && layer.layout['text-field'];
  if (!tf) return;
  const s = JSON.stringify(tf);
  if (!/name/.test(s) || /"ref"|"ele"|housenumber/.test(s)) return;
  layer.layout['text-field'] = lang === 'local'
    ? ['coalesce', ['get', 'name'], ['get', 'name:latin']]
    : ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
}

/** The names that show on the globe from far away. */
export const QUIET_LABELS = ['label_country_1', 'label_country_2', 'label_country_3', 'label_state', 'label_city', 'label_city_capital', 'water_name_point_label', 'water_name_line_label'];

/**
 * On the globe, from far away, names are quieter: a little see-through, with a soft shadow instead of a hard
 * outline, and with room around them, so there are fewer. Coming closer they are as on the flat map.
 */
function quietName(layer, sat) {
  const { paint, layout } = layer, water = /^water_name/.test(layer.id);
  const soft = (color, share) => { const c = parseColor(color); return c ? `rgba(${c.r},${c.g},${c.b},${+(c.a * share).toFixed(3)})` : color; };
  const near = (far, close) => ['interpolate', ['linear'], ['zoom'], 2.4, far, 3.6, close];
  const { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': width, 'text-halo-blur': blur = 0 } = paint;
  if ([color, halo].every((c) => typeof c === 'string')) {
    paint['text-color'] = near(soft(color, water ? 0.55 : sat ? 0.84 : 0.72), color);
    paint['text-halo-color'] = near(sat ? 'rgba(4,10,20,0.62)' : soft(halo, 0.5), halo);
  }
  if (typeof width === 'number' && typeof blur === 'number') paint['text-halo-blur'] = near(sat ? 1.1 : 0.6, blur);
  if (typeof (layout['text-padding'] ?? 2) === 'number') layout['text-padding'] = near(water ? 22 : 12, layout['text-padding'] ?? 2);
}

/**
 * The satellite photos from far away have golden land and a green sea: their colours were partly made from
 * infrared. This brings them to what the eye likes, and to the planet of the globe view: calmer land (about a
 * third less yellow) and, in SEA_TINT, a blue sea. Close by the photos are real ones, so it fades out.
 * The numbers were fitted to the same places on both sides. Greys stay grey: check that before changing one.
 */
const PHOTO_COLORS = { 'raster-saturation': -0.28, 'raster-hue-rotate': -3, 'raster-contrast': 0.013, 'raster-brightness-min': 0.017 };
const photoColors = () => Object.fromEntries(Object.entries(PHOTO_COLORS).map(([k, v]) => [k, ['interpolate', ['linear'], ['zoom'], 8, v, 12.5, +(v * 0.35).toFixed(4)]]));
const SEA_TINT = { 'fill-color': 'rgb(26,64,150)', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.36, 9.5, 0], 'fill-antialias': false };

/** From this zoom on states have their names: when a big one of India fills a phone. (Liberty: from 5.) */
const STATE_NAMES = 4;

function restyleLayer(layer, P, o, sat) {
  const id = layer.id;
  layer.paint = layer.paint || {};
  layer.layout = layer.layout || {};
  const paint = layer.paint;
  const hide = () => { layer.layout.visibility = 'none'; };
  const dark = o.theme === 'dark';

  if (layer.type === 'background') { paint['background-color'] = sat ? '#08384f' : P.land; return; } // satellite: deep sea

  if (layer.type === 'symbol') {
    setLang(layer, o.lang);
    if (id === 'label_state') layer.minzoom = Math.min(layer.minzoom ?? STATE_NAMES, STATE_NAMES);
    if (/^road_one_way_arrow/.test(id)) { paint['icon-opacity'] = sat ? 0 : 0.35; return; }
    if (/shield/.test(id)) { if (sat) hide(); else if (dark) paint['icon-opacity'] = 0.85; return; }
    let color = P.text.place, halo = P.halo;
    if (/^(waterway_line_label|water_name)/.test(id)) { color = P.text.water; halo = P.waterHalo; }
    else if (/^highway-name/.test(id)) color = P.text.road;
    else if (/^label_country/.test(id)) color = P.text.country;
    else if (id === 'label_state') color = P.text.state;
    else if (/^label_(city|town)/.test(id) || id === 'label_city_capital') color = P.text.city;
    else if (id === 'airport') color = P.text.poi;
    if (sat) { color = /^(waterway_line_label|water_name)/.test(id) ? '#cfe6ff' : '#ffffff'; halo = 'rgba(0,0,0,0.78)'; }
    paint['text-color'] = color;
    paint['text-halo-color'] = halo;
    if (!paint['text-halo-width']) paint['text-halo-width'] = 1.2;
    if (o.globe && QUIET_LABELS.includes(id)) quietName(layer, sat);
    return;
  }

  if (sat) {
    // Satellite hybrid: hide the drawn map, keep a faint network of main roads for orientation.
    const r = roadInfo(id);
    if (r && !r.casing && !r.hatching && !r.tunnel && (r.group === 'motorway' || r.group === 'primary' || r.group === 'secondary')) {
      paint['line-color'] = '#ffffff';
      paint['line-opacity'] = 0.55;
      return;
    }
    if (id === 'water') { layer.paint = { ...SEA_TINT }; return; }
    return hide();
  }

  if (layer.type === 'fill-extrusion') {
    paint['fill-extrusion-color'] = P.building3d;
    paint['fill-extrusion-opacity'] = dark ? 0.9 : 0.88;
    if (!o.buildings3d) hide();
    return;
  }

  if (id === 'building') { paint['fill-color'] = P.building; paint['fill-outline-color'] = P.buildingLine; return; }

  if (FILL_COLOR[id] && layer.type === 'fill') {
    paint['fill-color'] = P[FILL_COLOR[id]];
    if (id === 'park') paint['fill-outline-color'] = 'rgba(0,0,0,0)';
    if (FILL_OPACITY[id] !== undefined) paint['fill-opacity'] = dark && id === 'landcover_wetland' ? 0.25 : FILL_OPACITY[id];
    if (id === 'park') paint['fill-opacity'] = PARK_OPACITY;
    if (id === 'landcover_wetland') delete paint['fill-pattern'];
    return;
  }

  if (/^waterway_/.test(id)) { paint['line-color'] = P.water; return; }
  if (id === 'aeroway_runway' || id === 'aeroway_taxiway') { paint['line-color'] = P.runway; return; }
  if (/^boundary_/.test(id)) { paint['line-color'] = P.boundary; return; }

  const r = roadInfo(id);
  if (r && layer.type === 'line') {
    if (r.group === 'rail') { paint['line-color'] = P.road.rail; return; }
    const pair = P.road[r.group];
    paint['line-color'] = r.casing ? pair[1] : pair[0];
    if (r.tunnel) paint['line-opacity'] = 0.55;
    return;
  }

  // Unknown layer: in dark mode, at least stop it glaring.
  if (dark) {
    for (const k of Object.keys(paint)) if (/-color$/.test(k)) paint[k] = mapColors(paint[k], darkenColor);
  }
}

// Classes that deserve an icon from a distance (stations, hospitals, universities, landmarks).
const MAJOR = ['railway', 'hospital', 'college', 'museum', 'attraction', 'stadium', 'zoo', 'castle', 'ferry_terminal', 'harbor', 'airport'];

function poiLayers(P, o, sat) {
  const imgs = poiImages();
  const icon = ['match', ['get', 'class'], ...imgs.flatMap((i) => [i.classes, i.name]), 'poi-generic-dot'];
  const known = Object.keys(OMT_CLASS_TO_KIND);
  const label = o.lang === 'local'
    ? ['coalesce', ['get', 'name'], ['get', 'name:latin']]
    : ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
  const textColor = sat ? '#ffffff' : P.text.poi;
  const halo = sat ? 'rgba(0,0,0,0.78)' : P.halo;
  const make = (id, minzoom, filter, scale) => ({
    id, type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom, filter,
    layout: {
      'icon-image': icon,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.5 * scale, 16, 0.72 * scale, 19, 0.92 * scale],
      'icon-padding': 2,
      'text-field': label,
      'text-font': ['Noto Sans Regular'],
      'text-size': ['step', ['zoom'], 0, 13.5, 10.5, 15.6, 11, 18, 12.5],
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
      'text-radial-offset': 1.1,
      'text-justify': 'auto',
      'text-max-width': 7,
      'text-optional': true,
      'text-padding': 2,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
    },
    paint: { 'text-color': textColor, 'text-halo-color': halo, 'text-halo-width': 1.3, 'text-halo-blur': 0.3 },
  });
  const isMajor = ['in', ['get', 'class'], ['literal', MAJOR]];
  const isBus = ['==', ['get', 'class'], 'bus'];
  const isKnown = ['in', ['get', 'class'], ['literal', known]];
  return [
    make('disha-poi-major', 12.5, isMajor, 1),
    make('disha-poi', 15, ['all', ['!', isMajor], ['!', isBus], ['any', isKnown, ['has', 'name']]], 0.9),
    make('disha-poi-bus', 16.5, isBus, 0.8),
  ];
}

// Layers that differ only in colour are drawn as one: every layer costs the phone time in every frame,
// for each tile on screen. Within a line the order is the drawing order; it only matters where shapes
// of one kind overlap (sorted: true), because roads come sorted by importance in the map data.
const TOGETHER = [
  { ids: ['landcover_wood', 'landcover_grass', 'landcover_ice'], sorted: true },
  { ids: ['landuse_pitch', 'landuse_track', 'landuse_cemetery', 'landuse_hospital', 'landuse_school'], sorted: true },
  { ids: ['road_motorway_link_casing', 'road_link_casing'] },
  { ids: ['road_motorway_link', 'road_link'] },
  { ids: ['bridge_motorway_link_casing', 'bridge_link_casing'] },
  { ids: ['bridge_trunk_primary_casing', 'bridge_motorway_casing'] },
  { ids: ['bridge_motorway_link', 'bridge_link'] },
  { ids: ['bridge_trunk_primary', 'bridge_motorway'] },
  { ids: ['tunnel_trunk_primary', 'tunnel_motorway'] },
  ...['tunnel', 'road', 'bridge'].flatMap((where) => [
    { ids: [`${where}_major_rail`, `${where}_transit_rail`] },
    { ids: [`${where}_major_rail_hatching`, `${where}_transit_rail_hatching`] },
  ]),
];

/** Draws each group of TOGETHER as one layer, in the place and with the id of its last one. A group
 *  whose layers are not all there, or differ in more than colour, stays as it is. */
function drawTogether(layers) {
  for (const { ids, sorted } of TOGETHER) {
    const group = ids.map((id) => layers.find((l) => l.id === id));
    if (group.some((l) => !l)) continue;
    const last = group.at(-1);
    const own = [`${last.type}-color`, `${last.type}-opacity`];
    const rest = (l) => JSON.stringify([l.type, l['source-layer'], l.maxzoom, Object.entries(l.layout).sort(), Object.entries(l.paint).filter(([k]) => !own.includes(k)).sort()]);
    const plain = (l) => own.every((k) => !Array.isArray(l.paint[k])) && (own[0] in l.paint) === (own[0] in last.paint);
    if (!group.every((l) => plain(l) && l.filter && rest(l) === rest(last))) continue;
    const minzoom = Math.min(...group.map((l) => l.minzoom || 0));
    const rules = group.map((l) => ((l.minzoom || 0) > minzoom ? ['all', ['>=', ['zoom'], l.minzoom], l.filter] : l.filter));
    const pick = (values) => (values.every((v) => v === values[0]) ? values[0] : ['case', ...values.slice(0, -1).flatMap((v, i) => [group[i].filter, v]), values.at(-1)]);
    last.filter = ['any', ...rules];
    if (minzoom) last.minzoom = minzoom; else delete last.minzoom;
    if (own[0] in last.paint) last.paint[own[0]] = pick(group.map((l) => l.paint[own[0]]));
    const opacity = pick(group.map((l) => l.paint[own[1]] ?? 1));
    if (opacity !== 1) last.paint[own[1]] = opacity;
    if (sorted) last.layout[`${last.type}-sort-key`] = pick(group.map((l, i) => i));
    for (const l of group) if (l !== last) layers.splice(layers.indexOf(l), 1);
  }
}

/** The sea from the app shows below this zoom only: closer in, its coastline is too rough. The layer
 *  itself starts further in, so that it is loaded by the time the map is zoomed out this far. */
export const SEA_MAXZOOM = 7;
const SEA_LOAD_ZOOM = 14;

/** Full address of a file that comes with the app. The map loads tiles from a worker, which cannot
 *  follow a relative address. ({z} and friends must stay as they are, so no URL encoding.) */
function appUrl(path) {
  const base = typeof document !== 'undefined' ? document.baseURI : 'https://app.invalid/';
  return base.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + path;
}

/**
 * India's border, as on the official map of the Survey of India, which Indian law asks of every map.
 *
 * The map tiles have borders where they are on the ground: through Kashmir along the Line of Control, without
 * Aksai Chin, and dots around Arunachal Pradesh. So the lines they have there are left out, and Disha draws
 * that part itself, from world/borders.json (made by tools/world/make-borders.py).
 *
 * From zoom 5 on a line in the tiles says which countries it is between, or what it is called. The tiles for
 * further away say nothing, so below that all borders are ours. Such a tile can also stand in for a sharp one
 * that is still loading (js/tiles.js): what says nothing is therefore not drawn close by either.
 */
const BORDERS_SAY = 5;
const between = (a, b) => ['all', ['in', ['get', 'adm0_l'], ['literal', [a, b]]], ['in', ['get', 'adm0_r'], ['literal', [a, b]]]];
/** All of the world but South Asia, where a border that is not agreed on is one of India's, and Bhutan's with China. */
const ELSEWHERE = { type: 'MultiPolygon', coordinates: [
  [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], [[60, 5], [60, 40], [100, 40], [100, 5], [60, 5]]],
  [[[88.92, 27.05], [91.5, 27.05], [91.5, 28.5], [88.92, 28.5], [88.92, 27.05]]],
] };
/** Lines that the tiles call not agreed on, and that on the official map are borders of states of India. */
const STATE_LINES = ['ArunachalPradesh', 'JammuKashmir-India', 'India/JammuandKashmirAdministrativeBoundary', 'JammuandKashmir', 'BorderGilgit-Baltistan-AJK'];
/** Regions on the other side of the Line of Control: on the official map they are in Jammu and Kashmir and in Ladakh. */
const NOT_ON_THE_MAP = ['Azad Kashmir', 'Gilgit-Baltistan'];

function officialBorders(layers) {
  const find = (id) => layers.find((l) => l.id === id);
  const land = find('boundary_2'), open = find('boundary_disputed'), states = find('boundary_3'), names = find('label_state');
  if (states?.filter) states.filter = ['any', states.filter, ['all', ['==', ['get', 'admin_level'], 4], ['==', ['get', 'disputed'], 1], ['in', ['coalesce', ['get', 'disputed_name'], ''], ['literal', STATE_LINES]]]];
  if (names?.filter) names.filter = ['all', names.filter, ['!', ['in', ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ''], ['literal', NOT_ON_THE_MAP]]]];
  if (!land || !open) return;
  const own = (layer, more) => ({ ...JSON.parse(JSON.stringify(layer)), source: 'disha-borders', ...more });
  const far = own(open, { id: 'disha-border-open', maxzoom: BORDERS_SAY, filter: ['==', ['get', 'k'], 'open'] });
  const line = own(land, { id: 'disha-border', filter: ['any', ['==', ['get', 'k'], 'in'], ['all', ['==', ['get', 'k'], 'world'], ['<', ['zoom'], BORDERS_SAY]]] });
  for (const l of [far, line]) delete l['source-layer']; // ours is not a tile with layers
  land.minzoom = open.minzoom = BORDERS_SAY;
  land.filter = ['all', land.filter ?? true, ['any', ['has', 'adm0_l'], ['has', 'adm0_r']], ['!', between('IND', 'CHN')], ['!', between('PAK', 'CHN')]];
  open.filter = ['all', open.filter ?? true, ['within', ELSEWHERE]];
  layers.splice(layers.indexOf(land) + 1, 0, far, line);
}

/**
 * Forest, fields, desert, snow and mountains from far away, where the map tiles have next to nothing (land/,
 * made by tools/land/). Closer in the real woods and parks of the tiles take over. One set of pictures is for
 * both looks: dark turns the brightness down and leaves a trace of colour.
 */
export const LAND_MAXZOOM = 10;
const LAND_PAINT = {
  light: { 'raster-fade-duration': 150, 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 5.4, 1, 6.6, 0.62, 8, 0.4, LAND_MAXZOOM, 0] },
  dark: { 'raster-fade-duration': 150, 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 5.4, 0.55, 8, 0.3, LAND_MAXZOOM, 0], 'raster-brightness-max': 0.24, 'raster-saturation': 0.1, 'raster-contrast': 0.3, 'raster-hue-rotate': 35 },
};
/** Parks are flat green from far away, deserts and glaciers too: there the land says it better. */
const PARK_OPACITY = ['interpolate', ['linear'], ['zoom'], 5, 0.12, 7, 0.3, LAND_MAXZOOM, FILL_OPACITY.park];

/** Everything is derived from the base style JSON, which is never modified. */
export function buildStyle(base, options = {}) {
  const o = { theme: 'light', basemap: 'map', lang: 'both', buildings3d: true, hillshade: false, rail: false, traffic: false, globe: false, ...options };
  const style = JSON.parse(JSON.stringify(base));
  const P = o.theme === 'dark' ? DARK : LIGHT;
  const sat = o.basemap === 'satellite';

  // The bottom of the map: the world from the app itself, there before anything has been downloaded.
  const W = CONFIG.world;
  style.sources['disha-sea'] = { type: 'vector', tiles: [appUrl(W.sea.path)], maxzoom: W.sea.maxzoom, attribution: W.sea.attribution };
  style.sources['disha-land'] = { type: 'raster', tiles: [appUrl(W.land.path)], tileSize: 512, maxzoom: W.land.maxzoom, attribution: W.land.attribution };
  style.sources['disha-world'] = { type: 'raster', tiles: [appUrl(W.satellite.path)], tileSize: 512, maxzoom: W.satellite.maxzoom, attribution: W.satellite.attribution };
  style.sources['disha-imagery'] = { type: 'raster', tiles: CONFIG.imagery.tiles, tileSize: 256, maxzoom: CONFIG.imagery.maxzoom, attribution: CONFIG.imagery.attribution };
  style.sources['disha-dem'] = { type: 'raster-dem', tiles: CONFIG.terrain.tiles, tileSize: 256, maxzoom: CONFIG.terrain.maxzoom, encoding: CONFIG.terrain.encoding, attribution: CONFIG.terrain.attribution };
  style.sources['disha-rail'] = { type: 'raster', tiles: CONFIG.rail.tiles, tileSize: 256, maxzoom: CONFIG.rail.maxzoom, attribution: CONFIG.rail.attribution };
  style.sources['disha-traffic'] = { type: 'raster', tiles: [TRAFFIC_TILES], tileSize: 256, maxzoom: CONFIG.traffic.maxzoom, attribution: CONFIG.traffic.attribution };

  style.sources['disha-borders'] = { type: 'geojson', data: appUrl(W.borders.path), maxzoom: 12, tolerance: 0.25, attribution: W.borders.attribution };

  for (const layer of style.layers) restyleLayer(layer, P, o, sat);
  officialBorders(style.layers);

  const layers = style.layers;
  const indexOf = (id) => layers.findIndex((l) => l.id === id);
  const insertAt = (i, layer) => layers.splice(i < 0 ? layers.length : i, 0, layer);

  // right above the background: the world from the app, then the satellite pictures
  const satOnly = { visibility: sat ? 'visible' : 'none' };
  const ground = [
    { id: 'disha-land', type: 'raster', source: 'disha-land', maxzoom: LAND_MAXZOOM, layout: { visibility: sat ? 'none' : 'visible' }, paint: LAND_PAINT[o.theme === 'dark' ? 'dark' : 'light'] },
    { id: 'disha-sea', type: 'fill', source: 'disha-sea', 'source-layer': 'water', maxzoom: SEA_LOAD_ZOOM, layout: { visibility: sat ? 'none' : 'visible' }, paint: { 'fill-color': P.water, 'fill-antialias': false, 'fill-opacity': ['step', ['zoom'], 1, SEA_MAXZOOM, 0], 'fill-opacity-transition': { duration: 0, delay: 0 } } },
    { id: 'disha-world', type: 'raster', source: 'disha-world', layout: { ...satOnly }, paint: { 'raster-fade-duration': 0, ...photoColors() } },
    { id: 'disha-imagery', type: 'raster', source: 'disha-imagery', layout: { ...satOnly }, paint: { 'raster-fade-duration': 200, ...photoColors() } },
  ];
  ground.forEach((l, i) => insertAt(Math.max(1, indexOf('background') + 1) + i, l));

  // terrain shading under the water layers
  let at = indexOf('waterway_tunnel');
  if (at < 0) at = indexOf('water');
  insertAt(at, {
    id: 'disha-hillshade', type: 'hillshade', source: 'disha-dem',
    layout: { visibility: o.hillshade && !sat ? 'visible' : 'none' },
    paint: {
      'hillshade-exaggeration': 0.45,
      'hillshade-shadow-color': P.hill.shadow,
      'hillshade-highlight-color': P.hill.highlight,
      'hillshade-accent-color': P.hill.accent,
    },
  });

  // POI badges replace Liberty's own icons (kept hidden above)
  const poiAt = indexOf('poi_r20');
  poiLayers(P, o, sat).forEach((l, i) => insertAt(poiAt < 0 ? -1 : poiAt + i, l));

  // railway overlay just under the labels, and live traffic above it
  let firstLabel = layers.length;
  while (firstLabel > 0 && layers[firstLabel - 1].type === 'symbol') firstLabel--;
  insertAt(firstLabel, {
    id: 'disha-rail', type: 'raster', source: 'disha-rail',
    layout: { visibility: o.rail ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.85 },
  });
  insertAt(firstLabel + 1, {
    id: 'disha-traffic', type: 'raster', source: 'disha-traffic', minzoom: CONFIG.traffic.minzoom,
    layout: { visibility: o.traffic ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 },
  });

  // Not part of any look of ours. (The two street casings are for a kind of road the map data lacks.)
  const never = (id) => /^(natural_earth|park_outline|poi_.*|(tunnel|bridge)_street_casing)$/.test(id);
  style.layers = layers.filter((l) => !never(l.id));
  drawTogether(style.layers);

  // Colours change at once. The map itself fades from one look to the next: see MapView._freeze().
  style.transition = { duration: 0, delay: 0 };
  if (o.globe) style.projection = { type: 'globe' };
  return style;
}

/**
 * Turn the layers of one look into those of another, on a map that shows the first.
 * @returns false if they are not the same layers, and nothing was changed
 */
export function changeLayers(map, from, to) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const fixed = ({ paint, layout, ...rest }) => rest;
  if (from.length !== to.length || !from.every((l, i) => same(fixed(l), fixed(to[i])))) return false;
  from.forEach((old, i) => {
    const { id, paint = {}, layout = {} } = to[i];
    const set = (before = {}, after, change) => {
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (!same(before[k], after[k])) change(k, after[k]);
    };
    set(old.paint, paint, (k, v) => map.setPaintProperty(id, k, v, { validate: false }));
    set(old.layout, layout, (k, v) => map.setLayoutProperty(id, k, k === 'visibility' ? v || 'visible' : v, { validate: false }));
  });
  return true;
}

/** MapLibre works out the colours and sizes of every layer in every frame, also of hidden ones. Spare it
 *  that: a hidden layer is brought up to date as soon as it is shown. */
export function restHidden(map) {
  for (const layer of Object.values(map.style?._layers || {})) {
    const { recalculate } = layer;
    if (['recalculate', 'isHidden', 'hasTransition'].some((m) => typeof layer[m] !== 'function')) continue;
    let once = false;
    layer.recalculate = function rested(now, ...rest) {
      if (once && this.isHidden(now.zoom) && !this.hasTransition()) return;
      once = true;
      recalculate.call(this, now, ...rest);
    };
  }
}

/** Id of the first label layer, so custom overlays (routes, isochrones) can sit beneath labels. */
export function labelAnchor(layers) {
  let i = layers.length;
  while (i > 0 && layers[i - 1].type === 'symbol') i--;
  return layers[i] ? layers[i].id : undefined;
}

/** Minimal raster fallback if the vector style cannot be downloaded. */
export const FALLBACK_STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};
