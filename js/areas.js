// Whole areas: a country, state, district or city as one thing, with its outline.
//
// From far away a finger covers a whole district, so a long press there means the area under it and not a
// spot of 10 metres that nobody can see. Which kind of area it means depends on how far away the map is:
// levelForZoom(). Close by it is the exact spot, as ever.
//
// Outlines come from OpenStreetMap through Nominatim, one question per press, and are kept for the visit.

import { CONFIG } from './config.js';
import { getJSON, limiter, Cache, isAbort } from './net.js';
import { nominatimToPlace, photonToPlace } from './search.js';
import { labelFor } from './kinds.js';
import { haversine } from './geo.js';

/**
 * until: the area is this kind up to this zoom of the map. ask: Nominatim's zoom for it, one after another
 * until one answers with the right kind. (In India its "county", 8, is a sub-district; a district is 7.)
 * detail: how far the outline may be from the real one, in degrees. view: the zoom to look at one whose size
 * is not known, and for links.
 */
const AREAS = {
  country: { until: 3.5, ask: [3], detail: 0.02, view: 4 },
  state: { until: 6.8, ask: [5], detail: 0.004, view: 6 },
  district: { until: 9.3, ask: [7, 8], detail: 0.0015, view: 9 },
  city: { until: 12.5, ask: [10], detail: 0.0004, view: 11 },
  town: { ask: [12, 10], detail: 0.0002, view: 13 },
  village: { ask: [13], detail: 0.0001, view: 14 },
  suburb: { ask: [14], detail: 0.0001, view: 14 },
};
const SETTLEMENTS = ['city', 'town', 'village'];

export const isAreaKind = (kind) => Object.hasOwn(AREAS, kind);
export const areaView = (kind) => AREAS[kind]?.view;

/** Is it worth asking for an outline? (Search calls a district a "locality"; a link does not say what it is.) */
export const mayBeArea = (p) => !p.isPin && !p.isParking && (isAreaKind(p.kind) || (p.osmType === 'relation' && (p.kind === 'locality' || !!p.fromAfar)));

/** The kind of area a long press means at this zoom, or null for the exact spot. */
export function levelForZoom(zoom) {
  for (const [kind, { until }] of Object.entries(AREAS)) if (zoom < until) return kind;
  return null;
}

/**
 * No outline is drawn for these. OpenStreetMap draws borders where they are on the ground, which is not how
 * the official map of India has them, and Disha must not show India with other borders than that.
 */
const DISPUTED = { countries: ['IN', 'PK', 'CN'], states: ['IN-JK', 'IN-LA', 'PK-JK', 'PK-GB', 'CN-XJ', 'CN-XZ'] };

export function mayDraw(kind, address = {}) {
  if (kind === 'country') return !DISPUTED.countries.includes(String(address.country_code || '').toUpperCase());
  if (kind === 'state' || kind === 'district') return !Object.entries(address).some(([k, v]) => /^ISO3166-2/.test(k) && DISPUTED.states.includes(v));
  return true;
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

function kindOf(r) {
  const rank = +r.place_rank, type = r.addresstype || r.type;
  if (rank <= 4) return 'country';
  if (rank <= 9) return 'state';
  if (rank <= 12) return 'district';
  if (['town', 'village'].includes(type)) return type;
  if (type === 'hamlet') return 'village';
  if (rank <= 16) return 'city';
  return ['suburb', 'neighbourhood', 'quarter', 'city_district', 'borough'].includes(type) ? 'suburb' : rank <= 18 ? 'town' : 'village';
}

/** Nominatim's answer -> { place, outline, names }, or null if it is not an area. */
export function toArea(r) {
  if (!r || !['boundary', 'place'].includes(r.category)) return null;
  const place = nominatimToPlace(r);
  if (!place || !place.name) return null;
  const a = r.address || {}, names = r.namedetails || {}, kind = kindOf(r);
  const within = { country: [], state: [a.country], district: [a.state, a.country] }[kind] || [a.state_district, a.state, a.country];
  const hindi = a.country_code === 'in' ? names['name:hi'] : '';
  const local = hindi || names.name || '';
  Object.assign(place, {
    kind, label: labelFor(kind), tags: r.extratags || {},
    address: [...new Set(within.filter((p) => p && p !== place.name))].join(', '),
    localName: norm(local) !== norm(place.name) ? local : '',
  });
  const drawn = /Polygon$/.test(r.geojson?.type || '') && mayDraw(kind, a);
  return { place, outline: drawn ? r.geojson : null, names: [...new Set([place.name, ...Object.values(names)].map(norm))].filter(Boolean) };
}

const cache = new Cache(30, 60 * 60 * 1000);

async function ask(path, params, kind, signal) {
  const q = new URLSearchParams({ format: 'jsonv2', ...params, addressdetails: '1', namedetails: '1', extratags: '1', polygon_geojson: '1', polygon_threshold: String(AREAS[kind]?.detail ?? 0.001), 'accept-language': 'en' });
  const url = `${CONFIG.nominatim}/${path}?${q}`;
  const hit = cache.get(url);
  if (hit !== undefined) return hit;
  const json = await limiter('nominatim', CONFIG.throttle.nominatim).run(() => getJSON(url, { signal, timeout: 12000 }), signal);
  const area = toArea(Array.isArray(json) ? json[0] : json);
  if (area) cache.set(area.place.id, area);
  return cache.set(url, area);
}

const reverse = (lat, lon, zoom, kind, signal) => ask('reverse', { lat: lat.toFixed(5), lon: lon.toFixed(5), zoom: String(zoom) }, kind, signal);
const lookup = (place, signal) => ask('lookup', { osm_ids: `${place.osmType[0].toUpperCase()}${place.osmId}` }, place.kind, signal);

/** How far from its middle a place still is that place, in metres. */
const REACH = { city: 20000, town: 6000, village: 2500 };

/**
 * The city, town or village around a spot, by its middle. Many cities in India have no border of their own on
 * OpenStreetMap, so nothing "contains" the spot except a sub-district with another name.
 */
export function pickSettlement(places, { lat, lon }) {
  const far = (p) => haversine(lat, lon, p.lat, p.lon) / (REACH[p.kind] || 0);
  return places.filter((p) => REACH[p.kind] && p.name && far(p) < 1).sort((a, b) => far(a) - far(b))[0] || null;
}

async function settlements(lat, lon, radius, signal) {
  const q = new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5), layer: 'city', radius: String(radius), limit: '15', lang: 'en' });
  const url = `${CONFIG.photon}/reverse?${q}`;
  const hit = cache.get(url);
  if (hit !== undefined) return hit;
  const json = await limiter('photon', CONFIG.throttle.photon).run(() => getJSON(url, { signal, timeout: 9000 }), signal);
  return cache.set(url, (json.features || []).map(photonToPlace).filter(Boolean));
}

/** A place that is known by its number -> with its outline. What cannot be found out stays as it was. */
async function complete(place, signal) {
  if (place.osmType && place.osmId) {
    try {
      const area = await lookup(place, signal);
      if (area) return area;
    } catch (e) { if (isAbort(e)) throw e; }
  }
  return { place, outline: null, names: [norm(place.name)] };
}

/** Is an area so much bigger than what is on the screen that nobody can have meant it? */
export function tooBig(extent, view, times = 8) {
  if (!extent || !view) return false;
  const wide = (b) => (b[2] - b[0] + 360) % 360 || 360, high = (b) => b[3] - b[1];
  return wide(extent) > times * wide(view) || high(extent) > times * high(view);
}

/**
 * The area of this kind around a spot, or null: the sea, or nothing that fits what is on the screen (`view`,
 * a [w, s, e, n] box). Throws when the network fails.
 */
export async function areaAt({ lat, lon, level, view = null }, { signal } = {}) {
  let found = null;
  const wanted = (area) => area && (level === 'city' ? !['country', 'state', 'district'].includes(area.place.kind) : level !== 'district' || area.place.kind === 'district');
  for (const zoom of AREAS[level].ask) {
    const area = await reverse(lat, lon, zoom, level, signal);
    if (wanted(area)) { found = area; break; }
    // a small country may have no states, and a state no districts: then the bigger one it is
    if (area && level !== 'city') found = found || area;
  }
  if (!found && level === 'city') {
    try {
      const near = pickSettlement(await settlements(lat, lon, 20, signal), { lat, lon });
      if (near) found = await complete(near, signal);
    } catch (e) { if (isAbort(e)) throw e; }
    if (!found) return areaAt({ lat, lon, level: 'district', view }, { signal });
  }
  return found && !tooBig(found.place.extent, view) ? found : null;
}

/** The area that a place on a card is: one from a search, a list or a link, or a name tapped on the map. */
export async function areaOf(place, { signal } = {}) {
  if (!mayBeArea(place)) return null;
  if (place.osmId && ['relation', 'way'].includes(place.osmType)) return cache.get(place.id) || lookup(place, signal);
  // Only a name and a spot are known, so what is there must have that name.
  const want = [place.name, place.rawName].map(norm).filter(Boolean);
  const same = (names) => names.some((n) => want.includes(n));
  for (const zoom of AREAS[place.kind].ask) {
    const area = await reverse(place.lat, place.lon, zoom, place.kind, signal);
    if (area && same(area.names)) return area;
  }
  if (!SETTLEMENTS.includes(place.kind)) return null;
  const near = (await settlements(place.lat, place.lon, 5, signal)).find((p) => same([norm(p.name)]));
  return near ? complete(near, signal) : null;
}

/** The box to show for an area, or null if it goes around the world (France with its islands, say). */
export function areaBox(extent) {
  return extent && extent[2] > extent[0] && extent[2] - extent[0] < 180 && extent[3] > extent[1] ? extent : null;
}
