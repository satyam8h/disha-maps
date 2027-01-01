// Disha's map style: everything the map draws, from the colour of the ground to the last name, for day and night,
// for the normal map and for satellite. The colours are in js/looks.js. The shapes and names come from OpenFreeMap
// (OpenMapTiles schema), and from files of our own: the ground and mountains (land/), the borders of India, and the
// names of cities, states, seas and mountains (world/).
//
// The idea is one sheet of cut paper. Ground, sea and mountains are flat shapes in thin, quiet steps, with the light
// from the upper left; houses lie on it with a hair of shade; roads are one family. Only names are dark.
//
// Two rules hold all of this together:
// - Every look has the same layers, in the same order, with the same filters. Only colours, sizes and texts differ.
//   So any look can be turned into any other on a running map: changeLayers().
// - Every layer costs the phone time in every frame, for each tile on screen. So things of one kind are one layer,
//   and the colour and width come from what the thing is.

import { CONFIG } from './config.js';
import { TRAFFIC_TILES } from './traffic.js';
import { LAND_SCHEME } from './land.js';
import { HOUSES_SCHEME } from './houses.js';
import { VILLAGE_SCHEME } from './village.js';
import { LETTERS_OF, NAMED_STATES } from './letters.js';
import { LOOKS, ink, poiFill, poiInk } from './looks.js';
import { OMT_CLASS_TO_KIND, poiImages } from './kinds.js';

const MAP = CONFIG.streets.source;
const LETTERS = { medium: 'Disha Medium', semi: 'Disha Semi', bold: 'Disha Bold' };

// ---- small helpers for the style's own language ----
const zoomed = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
const curved = (base, ...stops) => ['interpolate', ['exponential', base], ['zoom'], ...stops];
const all = (...e) => ['all', ...e];
const not = (e) => ['!', e];
const isClass = (...names) => ['match', ['get', 'class'], names, true, false];
const from = (zoom, what) => ['all', ['>=', ['zoom'], zoom], what]; // (in a filter: whole zooms only)

/** The value of a row [zoom, value, zoom, value, ...] at a zoom. */
function valueAt(row, zoom, base = 1) {
  if (zoom <= row[0]) return row[1];
  for (let i = 2; i < row.length; i += 2) {
    if (zoom > row[i]) continue;
    const [z0, v0, z1, v1] = row.slice(i - 2, i + 2), t = (zoom - z0) / (z1 - z0);
    return v0 + (v1 - v0) * (base === 1 ? t : (base ** (zoom - z0) - 1) / (base ** (z1 - z0) - 1));
  }
  return row.at(-1);
}

/**
 * A size or strength that depends on the zoom and on what a thing is. The engine works that out at whole zooms, for
 * each thing once, and takes the way between two of them as straight: so whole zooms is what it gets.
 * @param what  an expression; @param rows { value of it: [zoom, size, ...] }
 */
function byKind(what, rows, [first, last], base = 1) {
  const kinds = Object.keys(rows), stops = [];
  for (let z = first; z <= last; z++) {
    const v = kinds.map((k) => +valueAt(rows[k], z, base).toFixed(2));
    stops.push(z, v.every((x) => x === v[0]) ? v[0] : ['match', what, ...kinds.slice(0, -1).flatMap((k, i) => [k, v[i]]), v.at(-1)]);
  }
  return ['interpolate', ['linear'], ['zoom'], ...stops];
}

const mix = (a, b, t) => a.slice(0, 3).map((v, i) => v + (b[i] - v) * t);

/** The same colour, more see-through. */
const fainter = (color, share) => {
  const hex = /^#(..)(..)(..)$/.exec(color), rgb = hex ? hex.slice(1).map((v) => parseInt(v, 16)) : color.match(/[\d.]+/g).map(Number);
  return `rgba(${rgb.slice(0, 3).join(',')},${+((rgb[3] ?? 1) * share).toFixed(3)})`;
};

/** The names that show on the globe from far away. */
export const QUIET_LABELS = ['label_country', 'label_state_own_3', 'label_city_far', 'label_city_own_1', 'label_city_own_2', 'label_city_own_3', 'water_name_sea', 'water_name_own', 'land_name'];

/**
 * On the globe, from far away, names are quieter: a little see-through, with a soft shadow instead of a hard
 * outline, and with room around them, so there are fewer. (Not so for cities: the room would come between name and dot.) Coming closer they are as on the flat map.
 */
function quietName({ id, paint, layout }, sat) {
  const water = /^water_name/.test(id), near = (far, close) => zoomed(2.4, far, 3.6, close);
  const { 'text-color': color, 'text-halo-color': halo, 'text-halo-blur': blur } = paint;
  paint['text-color'] = near(fainter(color, water ? 0.6 : sat ? 0.84 : 0.76), color);
  paint['text-halo-color'] = near(sat ? 'rgba(4,10,20,0.62)' : fainter(halo, 0.5), halo);
  paint['text-halo-blur'] = near(sat ? 1.1 : 0.6, blur);
  if (!/^label_city/.test(id)) layout['text-padding'] = near(water ? 22 : 12, layout['text-padding'] ?? 2);
}

/**
 * The satellite photos from far away have golden land and a green sea: their colours were partly made from
 * infrared. This brings them to what the eye likes, and to the planet of the globe view: calmer land (about a
 * third less yellow) and, in SEA_TINT, a blue sea. Close by the photos are real ones, so it fades out.
 * The numbers were fitted to the same places on both sides. Greys stay grey: check that before changing one.
 */
const PHOTO_COLORS = { 'raster-saturation': -0.28, 'raster-hue-rotate': -3, 'raster-contrast': 0.013, 'raster-brightness-min': 0.017 };
const photoColors = () => Object.fromEntries(Object.entries(PHOTO_COLORS).map(([k, v]) => [k, zoomed(8, v, 12.5, +(v * 0.35).toFixed(4))]));
const SEA_TINT = { 'fill-color': 'rgb(26,64,150)', 'fill-opacity': zoomed(6, 0.36, 9.5, 0), 'fill-antialias': false };
const WHITE = '#ffffff', ON_PHOTO = 'rgba(0,0,0,0.78)'; // names on a photo, and what sets them off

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

/** All files of letters, for a map that is saved. */
export const letterFiles = () => [...new Set(Object.values(letters()).flat().map((f) => f.url))];
/** Where the land tiles are. */
export const landAt = () => ({ ...CONFIG.land, path: appUrl(CONFIG.land.path) });
/** And those of the village roads. */
export const villageAt = () => ({ ...CONFIG.village, path: appUrl(CONFIG.village.path) });

/** One family of letters for every script of India. A file is loaded when its letters are first on the screen. */
function letters() {
  const file = (name, ...range) => ({ url: appUrl(`fonts/anek/${name}.woff2`), 'unicode-range': range });
  const india = Object.entries({ 'bangla-m': 'U+980-9FF', 'gurmukhi-m': 'U+A00-A7F', 'gujarati-m': 'U+A80-AFF', 'odia-m': 'U+B00-B7F', 'tamil-m': 'U+B80-BFF', 'telugu-m': 'U+C00-C7F', 'kannada-m': 'U+C80-CFF', 'malayalam-m': 'U+D00-D7F' }).map(([name, range]) => file(name, range));
  const latin = ['U+20-7E', 'U+A0-24F', 'U+2B0-36F', 'U+1E00-1EFF', 'U+2010-203A', 'U+20B9', 'U+2122'], hindi = ['U+900-97F', 'U+A8E0-A8FF'];
  return {
    [LETTERS.medium]: [file('latin-m', ...latin), file('dev-m', ...hindi), ...india],
    [LETTERS.semi]: [file('latin-s', ...latin), file('dev-s', ...hindi), ...india],
    [LETTERS.bold]: [file('latin-b', ...latin), file('dev-s', ...hindi), ...india],
  };
}

/** Letters of other scripts (Arabic, Thai...) come from OpenFreeMap, which has Noto Sans and not ours. For the map's transformRequest. */
export const lettersFrom = (url) => url.replace(/(\/fonts\/)[^/]*Disha(?:%20| )(Medium|Semi|Bold)[^/]*/, (_, start, weight) => `${start}Noto%20Sans%20${weight === 'Medium' ? 'Regular' : 'Bold'}`);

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
const between = (a, b) => all(['in', ['get', 'adm0_l'], ['literal', [a, b]]], ['in', ['get', 'adm0_r'], ['literal', [a, b]]]);
/** All of the world but South Asia, where a border that is not agreed on is one of India's, and Bhutan's with China. */
const ELSEWHERE = { type: 'MultiPolygon', coordinates: [
  [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], [[60, 5], [60, 40], [100, 40], [100, 5], [60, 5]]],
  [[[88.92, 27.05], [91.5, 27.05], [91.5, 28.5], [88.92, 28.5], [88.92, 27.05]]],
] };
/** Lines that the tiles call not agreed on, and that on the official map are borders of states of India. */
const STATE_LINES = ['ArunachalPradesh', 'JammuKashmir-India', 'India/JammuandKashmirAdministrativeBoundary', 'JammuandKashmir', 'BorderGilgit-Baltistan-AJK'];
/** Regions on the other side of the Line of Control: on the official map they are in Jammu and Kashmir and in Ladakh. */
const NOT_ON_THE_MAP = ['Azad Kashmir', 'Gilgit-Baltistan'];

// ---- names ----
const ENGLISH = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
const LOCAL = ['coalesce', ['get', 'name'], ['get', 'name:latin']];
const RANK = ['coalesce', ['get', 'rank'], 30];
/** Where a name from our own files takes the place of the tiles': cities and towns are ranked for India there. */
const AWAY_FROM_INDIA = { type: 'MultiPolygon', coordinates: [[[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], [[60, 3], [60, 38.5], [100, 38.5], [100, 3], [60, 3]]]] };
const SOUTH_ASIA = { type: 'Polygon', coordinates: [[[68, 5], [97, 5], [97, 26], [92.5, 27.6], [88.2, 27.9], [81, 30.6], [68, 30.6], [68, 5]]] };
const OWN_SEAS = ['Arabian Sea', 'Bay of Bengal', 'Indian Ocean', 'Andaman Sea', 'Laccadive Sea', 'Gulf of Kutch', 'Gulf of Khambhat', 'Gulf of Mannar', 'Palk Strait', 'Atlantic Ocean', 'North Atlantic Ocean', 'South Atlantic Ocean', 'Pacific Ocean', 'North Pacific Ocean', 'South Pacific Ocean', 'Southern Ocean'];
/** From here on the cities of India are the tiles' too: by then all of them are there. */
const OWN_CITIES_TO = 9;
// Our cities, from small to big, so that the big ones have the first word:
// [zoom it comes at, importance, zoom its own letters join, sizes at zoom 3, 5, 6.6 and 9]
const OWN_CITIES = [
  [8, 8, 8.7, 11, 11, 11, 12.3], [7.2, 7, 8.5, 11, 11, 11.2, 13.3], [6.4, 6, 7.7, 11, 11, 12, 15], [5.7, 5, 6.5, 11, 11.8, 13, 16.2],
  [5.2, 4, 5.9, 11, 12, 13.8, 17.4], [4.5, 3, 5.5, 10.5, 12.5, 14.6, 18.8], [3.4, 2, 5.4, 11, 13.5, 15.8, 20.5], [2.9, 1, 5.3, 11.8, 15, 18, 23],
];
// Our states: [zoom it comes at, those that say they come from this zoom .. to this one]
const OWN_STATES = [[5.9, 5.6, 9], [5.0, 4.6, 5.6], [4.3, 4.1, 4.6], [3.7, 0, 4.1]];
// Classes that deserve an icon from a distance (stations, hospitals, universities, landmarks).
const MAJOR = ['railway', 'hospital', 'college', 'museum', 'attraction', 'stadium', 'zoo', 'castle', 'ferry_terminal', 'harbor', 'airport'];

function nameLayers(P, o, sat) {
  const dark = o.theme === 'dark' && !sat, when = sat ? '-photo' : dark ? '-night' : '';
  const { medium: M, semi: S, bold: B } = LETTERS;
  const color = (key) => (sat ? (/Water/.test(key) ? '#cfe6ff' : WHITE) : ink(P[key]));
  const halo = sat ? ON_PHOTO : ink(P.halo);
  const lighter = (key) => (sat ? 'rgba(255,255,255,0.82)' : ink([P[key][0] + (dark ? -14 : 14), P[key][1], P[key][2]]));
  const text = (size, key, font, layout = {}, paint = {}) => ({
    layout: { 'text-font': [font], 'text-size': size, 'text-max-width': 8, 'text-line-height': 1.08, 'text-letter-spacing': 0, ...layout },
    paint: { 'text-color': color(key), 'text-halo-color': halo, 'text-halo-width': 1.25, 'text-halo-blur': 0.4, ...paint },
  });
  const label = (id, layer, more) => ({ id, type: 'symbol', source: MAP, 'source-layer': layer, ...more });
  const own = (id, source, more) => ({ id, type: 'symbol', source, ...more });

  // English first, then the place's own letters, smaller and lighter; or only one of them, as chosen in the settings
  const only = o.lang === 'both' ? null : o.lang;
  const name = only === 'local' ? LOCAL : ENGLISH, ownName = only === 'local' ? ['coalesce', ['get', 'own'], ['get', 'en']] : ['get', 'en'];
  const two = (first, local, key) => (only ? first : ['case', all(['!=', local, ''], ['!=', local, first]), ['format', first, {}, '\n', {}, local, { 'font-scale': 0.84, 'text-color': lighter(key), 'text-font': ['literal', [M]] }], ['to-string', first]]);
  const local = ['case', all(['has', 'name:nonlatin'], ['within', SOUTH_ASIA]), ['get', 'name:nonlatin'], ...Object.entries(LETTERS_OF).flatMap(([lang, area]) => [['within', area], ['coalesce', ['get', `name:${lang}`], '']]), ''];
  const upper = (e) => ['upcase', e];

  const sea = { 'text-halo-color': sat ? ON_PHOTO : ink(P.haloWater), 'text-halo-width': 1, 'text-halo-blur': 0.6 };
  const river = only === 'local' ? name : ['match', name, ['Ganges', 'Ganges River'], 'Ganga', 'Brahmaputra River', 'Brahmaputra', name];
  const aside = { 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.42, 'text-justify': 'auto' };
  const dot = (capital, size) => ({ 'icon-image': ['case', capital, `dot-capital${when}`, `dot${when}`], 'icon-size': size, 'icon-padding': 1 });
  const capital = ['==', ['to-string', ['get', 'capital']], '2'];
  const byRank = (at3, at6, rest) => ['case', ['<=', RANK, 3], at3, ['<=', RANK, 6], at6, rest];
  const now = all(['<=', ['get', 'from'], ['zoom']], ['>', ['get', 'to'], ['zoom']]);
  const notNamed = (names) => not(['in', ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name'], ''], ['literal', names]]);

  // shops, hospitals, temples...: every kind has its own colour, all equally strong
  const images = poiImages(), major = ['in', ['get', 'class'], ['literal', MAJOR]], bus = ['==', ['get', 'class'], 'bus'], known = ['in', ['get', 'class'], ['literal', Object.keys(OMT_CLASS_TO_KIND)]];
  // named: the zoom its name joins. Whole zooms only: the engine lays out names once for each, and leaves out what has no size then.
  const poi = (id, minzoom, filter, scale, named) => label(id, 'poi', {
    minzoom, filter,
    layout: {
      'icon-image': ['match', ['get', 'class'], ...images.flatMap((i) => [i.classes, `${i.name}${when === '-night' ? when : ''}`]), `poi-generic-dot${when === '-night' ? when : ''}`],
      'icon-size': zoomed(12, 0.52 * scale, 16, 0.74 * scale, 19, 0.95 * scale), 'icon-padding': 2,
      'text-field': name, 'text-font': [M], 'text-size': ['step', ['zoom'], 0, named, 11, ...[[16, 11.8], [18, 13]].filter(([at]) => at > named).flat()],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.95, 'text-justify': 'auto', 'text-max-width': 8, 'text-line-height': 1.05, 'text-optional': true, 'text-padding': 2,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
    },
    paint: { 'text-color': sat ? WHITE : ['match', ['get', 'class'], ...images.flatMap((i) => [i.classes, ink(poiInk(P, i.group))]), ink(poiInk(P, 'generic'))], 'text-halo-color': halo, 'text-halo-width': 1.3, 'text-halo-blur': 0.3 },
  });

  // road numbers: yellow plates for national highways, green for state highways, as on the milestones
  const first2 = ['slice', upper(['to-string', ['get', 'ref']]), 0, 2], plate = (nh, sh, other) => ['match', first2, ['NH', 'NE', 'AH'], nh, 'SH', sh, other];

  const layers = [
    label('waterway_name', 'waterway', { minzoom: 8.5, filter: isClass('river', 'canal'), ...text(zoomed(9, 11, 14, 13.5), 'inkWater', M, { 'symbol-placement': 'line', 'text-field': river, 'text-letter-spacing': 0.08, 'symbol-spacing': 420, 'text-max-angle': 32 }, sea) }),
    label('water_name_sea', 'water_name', { minzoom: 2.2, filter: all(['==', ['geometry-type'], 'Point'], isClass('ocean', 'sea', 'bay'), notNamed(OWN_SEAS)), ...text(zoomed(2, 10, 4, 12, 7, 14.5), 'inkWater', M, { 'text-field': name, 'text-letter-spacing': 0.14, 'text-max-width': 6, 'text-line-height': 1.3, 'text-padding': 8 }, sea) }),
    own('water_name_own', 'disha-seas', { filter: now, ...text(zoomed(1, ['*', 0.78, ['get', 'size']], 4, ['get', 'size'], 7, ['*', 1.25, ['get', 'size']]), 'inkWater', M, { 'symbol-placement': 'line-center', 'text-field': ownName, 'text-letter-spacing': only === 'local' ? 0 : 0.2, 'text-max-angle': 50, 'text-padding': 4 }, sea) }),
    label('park_name', 'park', { minzoom: 7.4, filter: all(['==', ['geometry-type'], 'Point'], ['has', 'name'], ['<=', RANK, ['step', ['zoom'], 1, 8, 2, 9, 4, 10, 8, 12, 30]]), ...text(zoomed(7, 10.5, 12, 12.5, 16, 14), 'inkPark', M, { 'text-field': name, 'text-max-width': 7, 'text-line-height': 1.1, 'text-padding': 10, 'symbol-sort-key': RANK }) }),
    label('water_name_lake', 'water_name', { minzoom: 8, filter: not(isClass('ocean', 'sea', 'bay')), ...text(zoomed(8, 10.5, 14, 13), 'inkWater', M, { 'text-field': name, 'text-max-width': 6, 'text-letter-spacing': 0.04 }, sea) }),
    own('land_name', 'disha-lands', { minzoom: 1.6, maxzoom: 9.5, filter: now, ...text(zoomed(2, 9.5, 5, 12, 7, 14.5), 'inkLand', M, { 'symbol-placement': 'line-center', 'text-field': ownName, 'text-letter-spacing': only === 'local' ? 0.05 : ['get', 'gap'], 'text-max-angle': 60, 'text-padding': 6, 'symbol-sort-key': ['get', 'from'] }, { 'text-halo-width': 0.9, 'text-halo-blur': 0.8, 'text-opacity': 0.92 }) }),
    label('road_one_way', 'transportation', { minzoom: 16, filter: ['match', ['get', 'oneway'], [1, -1], true, false], layout: { 'icon-image': 'arrow', 'symbol-placement': 'line', 'icon-rotate': ['match', ['get', 'oneway'], -1, 180, 0] }, paint: { 'icon-opacity': sat ? 0 : 0.35 } }),
    poi('disha-poi', 15, all(not(major), not(bus), ['any', known, ['has', 'name']]), 0.9, 15),
    poi('disha-poi-bus', 16.5, bus, 0.8, 17),
    label('road_name', 'transportation_name', { minzoom: 13, filter: isClass('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'), ...text(zoomed(13, 10.5, 16, 12.5, 19, 15), 'inkRoad', M, { 'symbol-placement': 'line', 'text-field': name, 'symbol-spacing': 340, 'text-max-angle': 30, 'text-padding': 5 }, { 'text-halo-color': sat ? ON_PHOTO : ink(P.road.small, 0.92), 'text-halo-width': 1.4 }) }),
    label('road_number', 'transportation_name', {
      minzoom: 8, filter: all(['has', 'ref'], ['<=', ['coalesce', ['get', 'ref_length'], 9], 6], ['any', isClass('motorway', 'trunk'), from(9, isClass('primary')), from(11, all(isClass('secondary'), ['==', first2, 'SH']))]),
      layout: { visibility: sat ? 'none' : 'visible', 'symbol-placement': ['step', ['zoom'], 'point', 9, 'line'], 'symbol-spacing': ['step', ['zoom'], 250, 11, 230], 'text-field': ['to-string', ['get', 'ref']], 'text-font': [S], 'text-size': zoomed(8, 9.2, 14, 10.5), 'icon-image': plate(`shield-nh${when}`, `shield-sh${when}`, `shield${when}`), 'icon-text-fit': 'both', 'icon-text-fit-padding': [2.2, 4.5, 1.6, 4.5], 'text-rotation-alignment': 'viewport', 'icon-rotation-alignment': 'viewport', 'text-padding': 9, 'icon-padding': ['step', ['zoom'], 16, 9, 12, 11, 20] },
      paint: { 'text-color': plate(ink(P.shieldNHText), ink(dark ? [14, 12, 150] : [29, 22, 150]), ink(P.shieldText)) },
    }),
    poi('disha-poi-major', 12.8, major, 1, 14),
    label('airport', 'aerodrome_label', { minzoom: 9.6, filter: all(['has', 'iata'], ['any', isClass('international'), ['>=', ['zoom'], 10]]), ...text(zoomed(9.6, 10.5, 14, 13), 'inkRoad', M, { 'icon-image': `poi-transit-plane${when === '-night' ? when : ''}`, 'icon-size': zoomed(9.6, 0.55, 14, 0.8), 'text-field': ['step', ['zoom'], '', 11, name], 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 1, 'text-optional': true }, { 'text-color': sat ? WHITE : ink(poiInk(P, 'transit')) }) }),
    label('label_other', 'place', { minzoom: 12.5, filter: isClass('hamlet', 'isolated_dwelling'), ...text(zoomed(12.5, 10.5, 16, 13), 'inkSmall', M, { 'text-field': name, 'text-padding': 6 }) }),
    label('label_suburb', 'place', { minzoom: 11, filter: isClass('suburb', 'quarter', 'neighbourhood'), ...text(zoomed(11, 10, 14, 12, 17, 14), 'inkSmall', S, { 'text-field': upper(name), 'text-letter-spacing': only === 'local' ? 0 : 0.1, 'text-padding': 8, 'symbol-sort-key': RANK }) }),
    label('label_village', 'place', { minzoom: 10, filter: isClass('village'), ...text(zoomed(10, 10.8, 13, 13, 16, 15), 'inkSmall', M, { 'text-field': name, 'text-padding': 6, 'symbol-sort-key': RANK }) }),
    label('label_town', 'place', { minzoom: 7.3, filter: all(isClass('town'), ['any', ['>=', ['zoom'], OWN_CITIES_TO], ['within', AWAY_FROM_INDIA]]), ...text(zoomed(7, 11, 9, 12.5, 13, 16, 16, 19), 'inkTown', M, { 'text-field': ['step', ['zoom'], name, 10, two(name, local, 'inkTown')], 'text-padding': 5, 'symbol-sort-key': RANK }) }),
    label('label_state', 'place', { minzoom: 4.8, maxzoom: 9, filter: all(isClass('state', 'province'), ['<=', RANK, ['step', ['zoom'], 2, 5.2, 4, 6.4, 6]], notNamed([...NOT_ON_THE_MAP, ...NAMED_STATES])), ...text(zoomed(4.8, 9.5, 6, 11, 8, 13.5), 'inkState', S, { 'text-field': upper(name), 'text-letter-spacing': only === 'local' ? 0 : 0.13, 'text-max-width': 7, 'text-line-height': 1.2, 'symbol-sort-key': RANK }, { 'text-opacity': zoomed(4.8, 0, 5.2, 0.8, 8, 0.8, 9, 0) }) }),
    ...OWN_STATES.map(([minzoom, lo, hi], i) => own(`label_state_own_${i}`, 'disha-regions', { minzoom, maxzoom: 9, filter: all(['>=', ['get', 'from'], lo], ['<', ['get', 'from'], hi]), ...text(zoomed(3.8, 9.3, 5, 11, 6, 12.5, 8, 15), 'inkState', S, { 'text-field': upper(ownName), 'text-letter-spacing': only === 'local' ? 0 : 0.12, 'text-max-width': 7.5, 'text-line-height': 1.2, 'text-padding': 2 }, { 'text-opacity': zoomed(8.2, 1, 9, 0) }) })),
    label('label_city', 'place', { minzoom: 6.6, filter: all(isClass('city'), ['any', ['>=', ['zoom'], OWN_CITIES_TO], ['within', AWAY_FROM_INDIA]], ['<=', RANK, ['step', ['zoom'], 10, 7, 30]]), ...text(zoomed(6.6, byRank(17, 14.5, 12.3), 8, byRank(19.5, 16.5, 13.6), 10, byRank(23, 20, 17), 13, 25), 'inkCity', S, { 'text-field': ['step', ['zoom'], name, OWN_CITIES_TO, two(name, local, 'inkCity')], ...dot(capital, ['step', ['zoom'], 1, 11, 0]), ...aside, 'text-line-height': 1.02, 'symbol-sort-key': RANK }) }),
    label('label_city_far', 'place', { minzoom: 3, maxzoom: 6.6, filter: all(isClass('city'), ['within', AWAY_FROM_INDIA], ['<=', RANK, ['step', ['zoom'], 1, 3.6, 2, 4.3, 3, 5, 4, 5.8, 6]]), ...text(zoomed(3, byRank(11.5, 10.5, 10.5), 5, byRank(13.5, 12, 12), 6.6, byRank(16, 13, 13)), 'inkCity', S, { 'text-field': name, ...dot(capital, zoomed(3, 0.8, 6.6, 1)), ...aside, 'symbol-sort-key': RANK }) }),
    ...OWN_CITIES.map(([minzoom, p, both, ...size]) => own(`label_city_own_${p}`, 'disha-cities', { minzoom, maxzoom: OWN_CITIES_TO, filter: ['==', ['get', 'p'], p], ...text(zoomed(3, size[0], 5, size[1], 6.6, size[2], 9, size[3]), p > 5 ? 'inkTown' : 'inkCity', p > 5 ? M : S, { 'text-field': ['step', ['zoom'], ownName, both, two(ownName, ['coalesce', ['get', 'own'], ''], p > 5 ? 'inkTown' : 'inkCity')], ...dot(['==', ['get', 'cap'], 1], zoomed(3, 0.8, 6.6, p > 6 ? 0.75 : 1)), 'symbol-sort-key': ['coalesce', ['get', 'r'], 0], ...aside, 'text-padding': p > 6 ? 5 : 3, 'text-line-height': 1.02 }) })),
    label('label_country', 'place', { maxzoom: 6.8, filter: all(isClass('country'), ['<=', RANK, ['step', ['zoom'], 2, 2.2, 3, 3.2, 5, 4, 7]]), ...text(zoomed(1, ['case', ['<=', RANK, 2], 10.5, 9.5], 4, ['case', ['<=', RANK, 1], 16, ['<=', RANK, 2], 14.5, 12.5], 6, ['case', ['<=', RANK, 1], 21, ['<=', RANK, 2], 18, 15]), 'inkCountry', B, { 'text-field': only ? name : ['case', ['==', ['get', 'iso_a2'], 'IN'], ['format', name, {}, '\n', {}, 'भारत', { 'font-scale': 0.86, 'text-color': lighter('inkCountry') }], name], 'text-max-width': 6.5, 'text-letter-spacing': 0.02, 'symbol-sort-key': ['case', ['==', ['get', 'iso_a2'], 'IN'], 0, RANK] }, { 'text-halo-width': 1.5 }) }),
  ];
  if (o.globe) for (const l of layers) if (QUIET_LABELS.includes(l.id)) quietName(l, sat);
  return layers;
}

// ---- the ground ----
function groundLayers(P, o, sat) {
  const shown = { visibility: sat ? 'none' : 'visible' };
  // From far the steps show the country's climates. Close by they would be patches of camouflage, so the green ones draw together.
  const middle = P.ground[2], near = P.ground.map((v, i) => mix(v, middle, i ? 0.68 : 0.2)), treesNear = [mix(P.trees[0], middle, 0.35), mix(P.trees[1], middle, 0.3)];
  const paper = (ground, trees, town) => ['match', ['get', 's'], ...[...ground, ...trees, ...P.snow].flatMap((v, i) => [i + 1, ink(v)]), town]; // the numbers of tools/land/ground.py
  return [
    { id: 'background', type: 'background', paint: { 'background-color': sat ? '#08384f' : ink(P.dry) } }, // (satellite: deep sea)
    { id: 'disha-land', type: 'fill', source: 'disha-land', 'source-layer': 'land', layout: shown, paint: { 'fill-antialias': false, 'fill-color': zoomed(3, paper(P.ground, P.trees, ink(P.town, 0)), 5, paper(P.ground, P.trees, ink(P.town, 0.45)), 8, paper(P.ground, P.trees, ink(P.town)), 9, paper(P.ground, P.trees, ink(P.town)), 12, paper(near, treesNear, ink(P.town2))) } },
    { id: 'disha-sea', type: 'fill', source: 'disha-sea', 'source-layer': 'water', maxzoom: SEA_LOAD_ZOOM, layout: shown, paint: { 'fill-color': ink(P.water), 'fill-antialias': false, 'fill-opacity': ['step', ['zoom'], 1, SEA_MAXZOOM, 0], 'fill-opacity-transition': { duration: 0, delay: 0 } } },
    { id: 'disha-world', type: 'raster', source: 'disha-world', layout: { visibility: sat ? 'visible' : 'none' }, paint: { 'raster-fade-duration': 0, ...photoColors() } },
    { id: 'disha-imagery', type: 'raster', source: 'disha-imagery', layout: { visibility: sat ? 'visible' : 'none' }, paint: { 'raster-fade-duration': 200, ...photoColors() } },
    // what OpenStreetMap knows of the ground, close by: [classes, colour, how strong at which zoom]
    areas('landuse', 'landuse', 10, P, shown, [
      [['residential', 'suburb', 'neighbourhood', 'quarter'], P.town2, [11, 0, 12, 0.8, 13, 1]], [['industrial', 'railway', 'garages'], P.industry, [10, 0, 12, 0.8, 13, 1]],
      [['commercial', 'retail'], P.busy, [11, 0, 12, 0.6, 13, 1]], [['school', 'university', 'college', 'kindergarten', 'library'], P.school, [12, 0, 14, 1]], [['hospital'], P.hospital, [12, 0, 14, 1]],
    ]),
    areas('landcover', 'landcover', 8, P, shown, [
      [['grass'], P.grass, [11, 0, 13, 1]], [['wood'], P.trees[0], [9, 0, 12, 1]], [['sand'], P.sand, [8, 0, 10, 1]],
    ], { park: [P.park, [10, 0, 11, 0.4, 12, 1]] }),
    areas('landuse_green', 'landuse', 12, P, shown, [[['cemetery'], P.grave, [12, 0, 13, 1]], [['pitch', 'track', 'playground', 'stadium'], P.pitch, [13, 0, 14, 0.7, 15, 1]]]),
  ];
}

/** Areas of several kinds as one layer. parks: grass that is a park has a colour of its own. */
function areas(id, sourceLayer, minzoom, P, shown, kinds, { park } = {}) {
  const PARKS = ['park', 'garden', 'golf_course', 'recreation_ground', 'village_green'], isPark = ['match', ['get', 'subclass'], PARKS, true, false];
  const what = (pick, rest) => ['match', ['get', 'class'], ...kinds.flatMap((k) => [k[0], park && k[0][0] === 'grass' ? ['case', isPark, pick([null, ...park]), pick(k)] : pick(k)]), rest];
  const stops = [...new Set([...kinds.map((k) => k[2]), ...(park ? [park[1]] : [])].flatMap((row) => row.filter((_, i) => i % 2 === 0)))].sort((a, b) => a - b);
  return {
    id, type: 'fill', source: MAP, 'source-layer': sourceLayer, minzoom, filter: isClass(...kinds.flatMap((k) => k[0])),
    layout: { ...shown, 'fill-sort-key': what((k) => (k[0] ? kinds.indexOf(k) : kinds.length), 0) },
    paint: { 'fill-antialias': false, 'fill-color': what((k) => ink(k[1]), ink(P.town2)), 'fill-opacity': zoomed(...stops.flatMap((z) => [z, what((k) => +valueAt(k[2], z).toFixed(2), 0)])) },
  };
}

function waterLayers(P, o, sat) {
  const layout = { visibility: sat ? 'none' : 'visible', 'line-cap': ['step', ['zoom'], 'butt', 10, 'round'], 'line-join': ['step', ['zoom'], 'miter', 10, 'round'] }, open = ['!=', ['get', 'brunnel'], 'tunnel'], always = ['!=', ['get', 'intermittent'], 1];
  // the sea goes down in steps and the mountains rise in faces, all cut from the same thin paper (tools/land/light.py)
  const step = (v, a) => ink([...v.slice(0, 3)], +a.toFixed(3)), A = o.theme === 'dark' ? { shade: [0.14, 0.16, 0.18], light: [0.065, 0.075] } : { shade: [0.045, 0.056, 0.066], light: [0.2, 0.26] };
  const faces = (deep, face) => ['match', ['get', 's'], ...[0.3, 0.34, 0.3].flatMap((k, i) => [i + 1, step(P.deep, P.deepAmount * k * deep)]), 4, step(P.light, A.light[0] * face), 5, step(P.light, A.light[1] * face), 6, step(P.shade, A.shade[0] * face), 7, step(P.shade, A.shade[1] * face), step(P.shade, A.shade[2] * face)];
  const f = o.hillshade ? 0 : 1; // "Terrain shading" draws the mountains in its own way
  return [
    { id: 'waterway', type: 'line', source: MAP, 'source-layer': 'waterway', filter: all(open, always, ['any', isClass('river', 'canal'), ['>=', ['zoom'], 12]]), minzoom: 4, layout, paint: { 'line-color': ink(P.water), 'line-width': byKind(['match', ['get', 'class'], ['river', 'canal'], 'river', 'stream'], { river: [4, 0.6, 7, 1.1, 10, 2, 14, 4, 18, 22], stream: [12, 0.7, 15, 1.8, 18, 7] }, [4, 18], 1.4), 'line-opacity': zoomed(4, 0, 5.5, 1) } },
    { id: 'water', type: 'fill', source: MAP, 'source-layer': 'water', filter: all(open, always), layout: { visibility: 'visible' }, paint: sat ? { ...SEA_TINT } : { 'fill-color': ink(P.water) } },
    { id: 'disha-light', type: 'fill', source: 'disha-land', 'source-layer': 'light', maxzoom: 15, layout: { visibility: sat ? 'none' : 'visible' }, paint: { 'fill-antialias': false, 'fill-color': zoomed(0, faces(1, 0.75 * f), 5, faces(1, f), 7, faces(1, 0.96 * f), 10, faces(0.15, 0.9 * f), 11, faces(0, 0.8 * f), 13, faces(0, 0.6 * f), 15, faces(0, 0)) } },
  ];
}

// ---- roads: one family. Highways are warm, streets are white, lanes are thin ----
const ROAD_KIND = ['match', ['get', 'class'], ['motorway', 'trunk'], ['case', ['==', ['get', 'ramp'], 1], 'ramp', 'main'], 'primary', ['case', ['==', ['get', 'ramp'], 1], 'link', 'big'], ['secondary', 'tertiary'], ['case', ['==', ['get', 'ramp'], 1], 'link', 'mid'], ['minor', 'busway'], 'small', 'lane'];
const ROAD_WIDTH = { // of the road itself; its edge is that and two sides
  lane: [14, 0.6, 15, 1.5, 16, 3.2, 18, 10, 20, 24], small: [12, 0.5, 13, 1.1, 14, 2, 15, 3.4, 16, 6, 18, 17, 20, 40], mid: [10, 0.8, 12, 1.5, 14, 3.8, 16, 9, 18, 23, 20, 50],
  link: [11, 1, 12, 1.5, 14, 3, 16, 7, 18, 19, 20, 42], ramp: [11, 1.1, 12, 1.5, 14, 3.8, 16, 9, 18, 23, 20, 50], big: [8, 0.8, 10, 1.3, 12, 2.5, 14, 5, 16, 11, 18, 27, 20, 62], main: [7, 0.9, 9, 1.7, 11, 2.7, 13, 4.6, 15, 8.5, 17, 20, 20, 74],
};
const ROAD_SIDES = { lane: [0.7, 1.4], small: [0.8, 1.6], mid: [0.9, 1.8], link: [0.9, 1.8], ramp: [1, 2], big: [0.9, 2], main: [0.9, 2.2] };
const ROAD_FROM = { main: 7, big: 8, mid: 10, ramp: 11, link: 11, small: 12, lane: 14 }; // the tiles' zoom
const ROAD_ORDER = ['lane', 'small', 'mid', 'link', 'big', 'ramp', 'main'];

function roadLayers(P, o, sat) {
  const R = P.road, T = { source: MAP, 'source-layer': 'transportation', type: 'line' }, open = ['!=', ['get', 'brunnel'], 'tunnel'], bridge = ['==', ['get', 'brunnel'], 'bridge'];
  const drawn = { visibility: sat ? 'none' : 'visible' }, round = { 'line-cap': 'round', 'line-join': 'round' };
  const pick = (rows) => ['match', ROAD_KIND, ...ROAD_ORDER.slice(0, -1).flatMap((k) => [k, rows[k]]), rows.main];
  const known = ['any', isClass('motorway', 'trunk'), ...[[8, 'primary'], [10, 'secondary', 'tertiary'], [12, 'minor', 'busway'], [14, 'service']].map(([z, ...c]) => from(z, isClass(...c)))];
  const order = { 'line-sort-key': pick(Object.fromEntries(ROAD_ORDER.map((k, i) => [k, i]))) };
  const grown = Object.fromEntries(ROAD_ORDER.map((k) => [k, ROAD_WIDTH[k].map((v, i, row) => (i % 2 ? +(v + ROAD_SIDES[k][0] + (ROAD_SIDES[k][1] - ROAD_SIDES[k][0]) * (i / row.length)).toFixed(2) : v))]));
  const fade = (more = {}) => byKind(ROAD_KIND, Object.fromEntries(ROAD_ORDER.map((k) => [k, more[k] || [ROAD_FROM[k] - 1, 0, ROAD_FROM[k], k === 'main' || k === 'ramp' || k === 'link' ? 1 : 0, ROAD_FROM[k] + 1, 1]])), [7, 16]);
  const filter = (where) => all(where, known, ['!=', ['get', 'ramp'], ['case', ['>=', ['zoom'], 11], 2, 1]]); // ramps from zoom 11
  const edge = (id, where, cap) => ({ id, ...T, minzoom: 7.6, filter: filter(where), layout: { ...drawn, ...round, ...cap, ...order }, paint: {
    'line-color': pick({ lane: ink(R.smallEdge), small: ink(R.smallEdge), mid: ink(R.midEdge), link: ink(R.midEdge), ramp: ink(R.mainEdge), big: ink(R.bigEdge), main: ink(R.mainEdge) }),
    'line-width': byKind(ROAD_KIND, grown, [7, 20], 1.35), 'line-opacity': fade({ main: [7, 0.5, 9, 1], big: [8, 0, 9, 0.65, 10, 1], mid: [10, 0, 12, 1], small: [13, 0, 14, 1], lane: [14, 0, 15, 0.7, 16, 1] }) } });
  const top = (id, where) => ({ id, ...T, minzoom: 7.6, filter: filter(where), layout: { visibility: 'visible', ...round, 'line-cap': sat ? 'butt' : 'round', ...order }, paint: { // (see-through ends would show where they overlap)
    'line-color': sat ? WHITE : pick({ lane: ink(R.small), small: ink(R.small), mid: ink(R.mid), link: ink(R.mid), ramp: ink(R.main), big: ink(R.big), main: ink(R.main) }),
    'line-width': byKind(ROAD_KIND, ROAD_WIDTH, [7, 20], 1.35),
    'line-opacity': sat ? pick({ lane: 0, small: 0, mid: 0.5, link: 0, ramp: 0, big: 0.55, main: 0.55 }) : fade() } }); // satellite: a faint network of main roads, to know the way
  const far = ['match', ['get', 'class'], ['motorway', 'trunk'], 'main', 'primary', 'big', 'mid'];
  const ground = all(open, not(bridge));
  const before = [
    // far away: one fine thread
    { id: 'road_far', ...T, minzoom: 4.6, maxzoom: 11, filter: all(open, ['!=', ['get', 'ramp'], 1], ['any', isClass('motorway', 'trunk'), from(6, isClass('primary')), from(8, isClass('secondary', 'tertiary'))]), layout: { visibility: 'visible' }, paint: {
      'line-color': sat ? WHITE : ink(R.far), 'line-width': byKind(far, { main: [4, 0.5, 6, 0.8, 8, 1.2], big: [6, 0.4, 9, 0.95], mid: [8, 0.4, 10, 0.7] }, [4, 11]),
      'line-opacity': byKind(far, sat ? { main: [4, 0, 6, 0.4, 7, 0.5, 8, 0], big: [6, 0, 8, 0.4, 9, 0], mid: [7, 0] } : { main: [4, 0, 5, 0.3, 6, 0.65, 7, 0.85, 8, 0], big: [6, 0, 7, 0.3, 8, 0.65, 9, 0], mid: [8, 0, 9, 0.25, 10, 0.42, 11, 0] }, [4, 11]) } },
    { id: 'road_tunnel', ...T, minzoom: 11, filter: all(['==', ['get', 'brunnel'], 'tunnel'], isClass('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor')), layout: { ...drawn, 'line-join': 'round' }, paint: { 'line-color': ink(R.midEdge), 'line-width': curved(1.35, 11, 1, 14, 3.5, 18, 20), 'line-opacity': 0.55, 'line-dasharray': [1.2, 0.6] } },
    { id: 'road_path', ...T, minzoom: 14, filter: all(isClass('path', 'pedestrian', 'track'), open), layout: { ...drawn, 'line-join': 'round' }, paint: { 'line-color': ink(R.path), 'line-width': curved(1.3, 14, 0.7, 16, 1.3, 19, 3.5), 'line-dasharray': [1.6, 1.3], 'line-opacity': zoomed(14, 0, 15.5, 0.9) } },
  ];
  const rail = { source: MAP, 'source-layer': 'transportation', type: 'line' };
  // Village roads from the government's survey: a little finer than a small road of the map, because nobody has
  // looked at each of them. k = 2 is a track without a surface.
  const V = { source: 'disha-roads', 'source-layer': 'roads', type: 'line', minzoom: 11.6, layout: { ...drawn, ...round } }, track = ['==', ['get', 'k'], 2];
  const wide = [12, 0.55, 13, 1, 14, 1.6, 15, 2.7, 16, 4.6, 18, 12.5, 20, 30];
  const both = (by) => byKind(['case', track, 'track', 'road'], { road: wide.map((v, i) => (i % 2 ? +(v + by).toFixed(2) : v)), track: wide.map((v, i) => (i % 2 ? +(v * 0.62 + by).toFixed(2) : v)) }, [12, 20], 1.35);
  const village = {
    edge: { id: 'village_edge', ...V, minzoom: 13, paint: { 'line-color': ink(R.smallEdge), 'line-width': both(1), 'line-opacity': zoomed(13, 0, 14, 0.8) } },
    top: { id: 'village', ...V, paint: { 'line-color': ink(R.small), 'line-width': both(0), 'line-opacity': zoomed(11.6, 0, 12.5, 0.9) /* early: where these are, the map has little else */ } },
  };
  return {
    before,
    after: [
      village.edge, edge('road_edge', ground, {}), village.top, top('road', ground), // (so that they open into each other where they meet)
      { id: 'rail', ...rail, minzoom: 9, filter: all(isClass('rail', 'transit'), open), layout: { ...drawn, 'line-join': 'round' }, paint: { 'line-color': ink(P.rail), 'line-width': curved(1.3, 9, 0.5, 12, 0.9, 15, 1.5, 19, 4), 'line-opacity': zoomed(9, 0, 11, 0.7) } },
      { id: 'rail_ties', ...rail, minzoom: 14, filter: all(isClass('rail'), open), layout: { ...drawn, 'line-join': 'round' }, paint: { 'line-color': ink(P.rail), 'line-width': curved(1.3, 14, 2.4, 17, 5, 19, 9), 'line-dasharray': [0.25, 4], 'line-opacity': zoomed(14, 0, 15, 0.7) } },
      edge('bridge_edge', bridge, { 'line-cap': 'butt' }), top('bridge', bridge),
    ],
  };
}

/** Houses lie on the sheet as one more layer of paper: lit from the upper left like the mountains, so a hair of shade lower right. */
function houseLayers(P, o, sat) {
  const layout = { visibility: sat ? 'none' : 'visible' };
  const kinds = [['houses', { source: 'disha-houses', 'source-layer': 'building_footprints', filter: ['>=', ['coalesce', ['get', 'confidence'], 1], 0.68] }], ['building', { source: MAP, 'source-layer': 'building' }]]; // confidence: how sure Google is that it is one
  return kinds.map(([id, more]) => [
    { id: `${id}-shade`, type: 'fill', ...more, minzoom: 15, layout, paint: { 'fill-color': ink(P.buildingEdge), 'fill-antialias': false, 'fill-translate': zoomed(15, ['literal', [0.35, 0.45]], 17, ['literal', [0.75, 0.95]], 19, ['literal', [1.5, 1.9]]), 'fill-opacity': zoomed(15, 0, 15.5, 0.9) } },
    { id, type: 'fill', ...more, minzoom: 14.5, layout, paint: { 'fill-color': ink(P.building), 'fill-antialias': true, 'fill-opacity': zoomed(14.5, 0, 15.1, 1) } },
  ]);
}

function borderLayers(P, sat) {
  const B = { source: MAP, 'source-layer': 'boundary', type: 'line' }, own = { source: 'disha-borders', type: 'line' }, layout = { visibility: sat ? 'none' : 'visible' }; // (round corners on lines this thin would only cost time)
  const land = ['!=', ['get', 'maritime'], 1], level = (n) => ['==', ['get', 'admin_level'], n], open = ['==', ['get', 'disputed'], 1], agreed = all(not(open), not(['has', 'claimed_by']));
  const lines = all(land, level(2), agreed, ['any', ['has', 'adm0_l'], ['has', 'adm0_r']], not(between('IND', 'CHN')), not(between('PAK', 'CHN')));
  const ours = ['any', ['==', ['get', 'k'], 'in'], all(['==', ['get', 'k'], 'world'], ['<', ['zoom'], BORDERS_SAY])];
  const state = all(land, level(4), ['any', agreed, ['in', ['coalesce', ['get', 'disputed_name'], ''], ['literal', STATE_LINES]]]), isState = ['match', ['get', 'admin_level'], 4, 'state', 'district'];
  const width = zoomed(1, 0.5, 2.5, 0.7, 4, 1.05, 7, 1.5, 12, 2.2), strength = zoomed(1, 0.42, 2.5, 0.55, 4, 0.8);
  const glow = { 'line-color': ink(P.borderGlow), 'line-width': zoomed(4, 3.4, 7, 5, 12, 8), 'line-blur': 2, 'line-opacity': zoomed(4, 0, 5, 1) }, line = { 'line-color': ink(P.border), 'line-width': width }, dots = { 'line-dasharray': [1.5, 2] };
  return [
    { id: 'disha-states', type: 'line', source: 'disha-states', minzoom: 2.8, maxzoom: 5, layout, paint: { 'line-color': ink(P.state), 'line-width': zoomed(3, 0.5, 5, 0.75), 'line-opacity': zoomed(2.8, 0, 3.8, 0.55, 4.7, 0.55, 5, 0.1), 'line-dasharray': [2.4, 1.8] } },
    { id: 'disha-border-glow', ...own, minzoom: 4, filter: ours, layout, paint: { ...glow } },
    { id: 'disha-border', ...own, filter: ours, layout, paint: { ...line, 'line-opacity': strength } },
    { id: 'disha-border-open', ...own, maxzoom: BORDERS_SAY, filter: ['==', ['get', 'k'], 'open'], layout, paint: { ...line, ...dots, 'line-opacity': 0.55 } },
    { id: 'boundary_3', ...B, minzoom: 4.5, filter: ['any', state, all(land, level(5), not(open), ['>=', ['zoom'], 8])], layout, paint: { 'line-color': ['match', isState, 'state', ink(P.state), ink(P.district)], 'line-width': byKind(isState, { state: [4, 0.6, 7, 0.95, 12, 1.5], district: [8, 0.5, 12, 1] }, [4, 12]), 'line-opacity': byKind(isState, { state: [4, 0, 5, 0.45, 6, 0.6, 8, 0.75], district: [8, 0, 9, 0.4, 10, 0.55, 13, 0.4] }, [4, 13]), 'line-dasharray': [3.2, 2.1] } },
    { id: 'boundary_2_glow', ...B, minzoom: BORDERS_SAY, filter: lines, layout, paint: { ...glow } },
    { id: 'boundary_2', ...B, minzoom: BORDERS_SAY, filter: lines, layout, paint: { ...line, 'line-opacity': strength } },
    { id: 'boundary_disputed', ...B, minzoom: BORDERS_SAY, filter: all(land, open, level(2), ['within', ELSEWHERE]), layout, paint: { ...line, ...dots, 'line-opacity': 0.7 } },
  ];
}

/** The colours of a look: what the map's own pictures are drawn with (js/looks.js). */
export const paletteFor = (o) => LOOKS[o.look || CONFIG.look][o.theme === 'dark' ? 'dark' : 'light'];

/** The colour of a place's round picture on the map. */
export const badgeColor = (P, group) => ink(poiFill(P, group));

/** Where the base style, OpenFreeMap's "Liberty", says its tiles, letters and icons are; all layers are our own. */
export function buildStyle(base, options = {}) {
  const o = { theme: 'light', basemap: 'map', lang: 'both', buildings3d: true, hillshade: false, rail: false, traffic: false, globe: false, ...options };
  const P = paletteFor(o), sat = o.basemap === 'satellite', dark = o.theme === 'dark';
  const W = CONFIG.world, tiles = (type, c, more) => ({ type, tiles: c.tiles, maxzoom: c.maxzoom, attribution: c.attribution, ...more });
  const file = (name, more) => ({ type: 'geojson', data: appUrl(`world/${name}.json`), ...more });
  const whole = { maxzoom: 0, tolerance: 0, buffer: 512 }; // a name along a line must not be cut into the pieces of several tiles
  const roads = roadLayers(P, o, sat), [houses, buildings] = houseLayers(P, o, sat), on = (yes) => ({ visibility: yes ? 'visible' : 'none' });

  const style = {
    version: 8, name: 'Disha', glyphs: base.glyphs || 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', 'font-faces': letters(),
    ...(base.sprite ? { sprite: JSON.parse(JSON.stringify(base.sprite)) } : {}),
    sources: {
      [MAP]: JSON.parse(JSON.stringify(base.sources[MAP])),
      'disha-land': { type: 'vector', tiles: [`${LAND_SCHEME}://{z}/{x}/{y}`], maxzoom: CONFIG.land.maxzoom, attribution: CONFIG.land.attribution },
      'disha-houses': { type: 'vector', tiles: [`${HOUSES_SCHEME}://{z}/{x}/{y}`], minzoom: CONFIG.houses.zoom, maxzoom: CONFIG.houses.zoom, attribution: CONFIG.houses.attribution },
      'disha-roads': { type: 'vector', tiles: [`${VILLAGE_SCHEME}://{z}/{x}/{y}`], minzoom: CONFIG.village.zoom, maxzoom: CONFIG.village.zoom, attribution: CONFIG.village.attribution },
      // the world from the app itself, there before anything has been downloaded
      'disha-sea': { type: 'vector', tiles: [appUrl(W.sea.path)], maxzoom: W.sea.maxzoom, attribution: W.sea.attribution },
      'disha-world': { type: 'raster', tiles: [appUrl(W.satellite.path)], tileSize: 512, maxzoom: W.satellite.maxzoom, attribution: W.satellite.attribution },
      'disha-imagery': tiles('raster', CONFIG.imagery, { tileSize: 256 }),
      'disha-dem': tiles('raster-dem', CONFIG.terrain, { tileSize: 256, encoding: CONFIG.terrain.encoding }),
      'disha-rail': tiles('raster', CONFIG.rail, { tileSize: 256 }),
      'disha-traffic': { type: 'raster', tiles: [TRAFFIC_TILES], tileSize: 256, maxzoom: CONFIG.traffic.maxzoom, attribution: CONFIG.traffic.attribution },
      'disha-borders': { type: 'geojson', data: appUrl(W.borders.path), maxzoom: 12, tolerance: 0.35, attribution: W.borders.attribution },
      'disha-states': file('states', { maxzoom: 6, tolerance: 0.3 }),
      'disha-cities': file('cities', { maxzoom: 9, attribution: 'City sizes: GeoNames' }), 'disha-regions': file('regions', { maxzoom: 9 }),
      'disha-seas': file('seas', whole), 'disha-lands': file('lands', whole),
    },
    layers: [
      ...groundLayers(P, o, sat),
      { id: 'disha-hillshade', type: 'hillshade', source: 'disha-dem', layout: on(o.hillshade && !sat), paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': ink(P.shade, dark ? 0.7 : 0.5), 'hillshade-highlight-color': ink(P.light, dark ? 0.2 : 0.5), 'hillshade-accent-color': ink(P.shade, dark ? 0.4 : 0.25) } },
      ...waterLayers(P, o, sat),
      ...houses, // (here, because every change between tiles of ours and the others costs time)
      { id: 'aeroway', type: 'fill', source: MAP, 'source-layer': 'aeroway', minzoom: 10, filter: all(['==', ['geometry-type'], 'Polygon'], not(isClass('runway', 'taxiway'))), layout: on(!sat), paint: { 'fill-color': ink(P.airport), 'fill-opacity': zoomed(10, 0, 11.5, 1) } },
      { id: 'runway', type: 'line', source: MAP, 'source-layer': 'aeroway', minzoom: 10, filter: ['any', isClass('runway'), from(12, isClass('taxiway'))], layout: on(!sat), paint: { 'line-color': ink(P.runway), 'line-width': byKind(['match', ['get', 'class'], 'runway', 'runway', 'taxiway'], { runway: [10, 1.5, 18, 60], taxiway: [12, 0.8, 18, 16] }, [10, 18], 1.5) } },
      ...roads.before, ...buildings, ...roads.after,
      ...borderLayers(P, sat),
      // Only when the map is tilted (js/map.js): from straight above, houses are flat paper.
      { id: 'building-3d', type: 'fill-extrusion', source: MAP, 'source-layer': 'building', minzoom: 15, filter: not(['has', 'hide_3d']), layout: on(o.buildings3d && !sat), paint: { 'fill-extrusion-color': ink(P.building3d), 'fill-extrusion-height': ['get', 'render_height'], 'fill-extrusion-base': ['get', 'render_min_height'], 'fill-extrusion-opacity': 0 } },
      // just under the names: railway lines, and live traffic on the roads
      { id: 'disha-rail', type: 'raster', source: 'disha-rail', layout: on(o.rail), paint: { 'raster-opacity': 0.85 } },
      { id: 'disha-traffic', type: 'raster', source: 'disha-traffic', minzoom: CONFIG.traffic.minzoom, layout: on(o.traffic), paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } },
      ...nameLayers(P, o, sat),
    ],
    light: { anchor: 'map', position: [1.5, 315, 40], color: '#ffffff', intensity: 0.16 }, // soft, from the upper left: for buildings that stand up
    // Colours change at once. The map itself fades from one look to the next: see MapView._freeze().
    transition: { duration: 0, delay: 0 },
  };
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
