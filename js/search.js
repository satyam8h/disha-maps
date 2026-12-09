// Finding things: typed searches (Photon, then Nominatim), reverse geocoding for dropped pins,
// category searches ("petrol pumps nearby") through Overpass, and the normalisers that turn each
// service's answer into one Place shape.
//
// Place = { id, name, address, lat, lon, kind, label, osmType, osmId, extent, tags?, source,
//           hours?: { text, state, ... }, distance? }

import { CONFIG } from './config.js';
import { getJSON, limiter, Cache, isAbort } from './net.js';
import { kindFromKV, kindFromTags, labelFor, kindInfo, humanize } from './kinds.js';
import { haversine, clamp } from './geo.js';
import { pinId } from './storage.js';
import { decodeOLC } from './olc.js';
import { parseOpeningHours, openStatus } from './openinghours.js';

// ---------------------------------------------------------------------------------------------
// Coordinates and plus codes typed into the search box

const NUM = '([+-]?\\d{1,3}(?:\\.\\d+)?)';

/** "12.9716, 77.5946", "12.97 N 77.59 E", `12°58'18"N 77°35'41"E` -> { lat, lon } or null. */
export function parseCoordinates(text) {
  const t = String(text || '').trim().replace(/[º˚]/g, '°').replace(/[′’]/g, "'").replace(/[″”“]/g, '"');
  if (!t) return null;
  let lat, lon;

  const dms = t.match(/^(\d{1,3})\s*°\s*(\d{1,2})\s*'\s*(?:(\d{1,2}(?:\.\d+)?)\s*"?\s*)?([NSns])[\s,;]*(\d{1,3})\s*°\s*(\d{1,2})\s*'\s*(?:(\d{1,2}(?:\.\d+)?)\s*"?\s*)?([EWew])$/);
  if (dms) {
    lat = +dms[1] + +dms[2] / 60 + (dms[3] ? +dms[3] / 3600 : 0);
    lon = +dms[5] + +dms[6] / 60 + (dms[7] ? +dms[7] / 3600 : 0);
    if (/s/i.test(dms[4])) lat = -lat;
    if (/w/i.test(dms[8])) lon = -lon;
  } else {
    const m = t.match(new RegExp(`^\\(?\\s*${NUM}\\s*°?\\s*([NSns])?\\s*(?:[,;]|\\s)\\s*${NUM}\\s*°?\\s*([EWew])?\\s*\\)?$`));
    if (!m) return null;
    const hasLetters = !!(m[2] || m[4]);
    if (!hasLetters && !m[1].includes('.') && !m[3].includes('.')) return null; // "7 11" is not a place
    lat = +m[1]; lon = +m[3];
    if (m[2] && /s/i.test(m[2])) lat = -Math.abs(lat);
    if (m[4] && /w/i.test(m[4])) lon = -Math.abs(lon);
    if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) [lat, lon] = [lon, lat]; // typed as lon, lat
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

/** A full plus code such as "8FVC9G8F+6X" -> { lat, lon } or null. */
export function parsePlusCode(text) {
  const d = decodeOLC(text);
  return d ? { lat: d.lat, lon: d.lon } : null;
}

// ---------------------------------------------------------------------------------------------
// Addresses and names

const NUMBER_FIRST = new Set(['US', 'CA', 'GB', 'AU', 'IN', 'NZ', 'IE', 'SG', 'ZA', 'PH', 'MY', 'LK', 'PK', 'BD', 'NP', 'FR', 'IL', 'TH', 'ID']);

function streetLine(street, number, cc) {
  if (!street) return number || '';
  if (!number) return street;
  return NUMBER_FIRST.has(String(cc || '').toUpperCase()) ? `${number} ${street}` : `${street} ${number}`;
}

function uniqueParts(parts, skip = '') {
  const out = [];
  const seen = new Set(skip ? [skip.toLowerCase()] : []);
  for (const p of parts) {
    const v = String(p || '').trim();
    if (!v) continue;
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

const KIND_FROM_PHOTON_TYPE = { country: 'country', state: 'state', city: 'city', county: 'locality', district: 'suburb', locality: 'suburb', street: 'street', house: 'house' };

function photonKind(p) {
  let kind = kindFromKV(p.osm_key, p.osm_value);
  if (p.osm_key === 'boundary' || (p.osm_key === 'place' && kind === 'locality')) kind = KIND_FROM_PHOTON_TYPE[p.type] || kind;
  if (kind === 'generic' && p.type === 'house') kind = 'house';
  if (kind === 'generic' && p.type === 'street') kind = 'street';
  return kind;
}

/** One Photon GeoJSON feature -> Place (or null if it has no usable position). */
export function photonToPlace(f) {
  const p = f?.properties || {};
  const c = f?.geometry?.coordinates;
  if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const kind = photonKind(p);
  const osmType = { N: 'node', W: 'way', R: 'relation' }[p.osm_type] || null;
  const line = streetLine(p.street, p.housenumber, p.countrycode);
  const area = p.district || p.locality || '';
  const name = p.name || line || area || p.city || p.state || p.country || '';
  let parts;
  if (kind === 'country') parts = [];
  else if (kind === 'state') parts = [p.country];
  else if (kind === 'city' || kind === 'town' || kind === 'village' || kind === 'locality' || kind === 'suburb') parts = [p.city && p.city !== name ? p.city : '', p.county && p.county !== name ? p.county : '', p.state, p.country];
  else if (kind === 'house' || kind === 'street') parts = [p.name ? line : '', area, p.city, p.state];
  else parts = [line, area, p.city, p.state];
  const address = uniqueParts(parts, name).join(', ');
  const e = p.extent;
  return {
    id: osmType ? `${osmType[0]}${p.osm_id}` : pinId(c[1], c[0]),
    name, address, lat: c[1], lon: c[0],
    kind, label: labelFor(kind, p.osm_key ? { [p.osm_key]: p.osm_value } : {}),
    osmType, osmId: osmType ? p.osm_id : null,
    extent: Array.isArray(e) && e.length === 4 ? [e[0], e[3], e[2], e[1]] : null, // Photon: [minLon, maxLat, maxLon, minLat]
    countryCode: p.countrycode || '',
    source: 'photon',
  };
}

/** Nominatim `address` object -> compact one-line address. */
export function nominatimAddress(a = {}) {
  const cc = (a.country_code || '').toUpperCase();
  const city = a.city || a.town || a.village || a.municipality || a.county || '';
  const area = a.neighbourhood || a.suburb || a.city_district || a.quarter || '';
  const line = streetLine(a.road || a.pedestrian || a.footway || a.path, a.house_number, cc);
  const region = a.state && a.postcode ? `${a.state} ${a.postcode}` : (a.state || a.postcode || '');
  return uniqueParts([line, area, city, region]).join(', ');
}

/** Nominatim result (jsonv2) -> Place. */
export function nominatimToPlace(r) {
  const lat = +r.lat, lon = +r.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const osmType = ['node', 'way', 'relation'].includes(r.osm_type) ? r.osm_type : null;
  let kind = kindFromKV(r.category, r.type);
  if (r.category === 'boundary' || r.category === 'place') {
    const rank = r.place_rank;
    if (rank <= 4) kind = 'country'; else if (rank <= 8) kind = 'state'; else if (rank <= 16) kind = 'city'; else if (kind === 'locality' && rank > 16) kind = 'suburb';
  }
  const a = r.address || {};
  const name = r.name || r.namedetails?.name || streetLine(a.road, a.house_number, a.country_code) || String(r.display_name || '').split(',')[0].trim();
  const address = nominatimAddress(a) || String(r.display_name || '').split(',').slice(1, 4).join(',').trim();
  const bb = r.boundingbox; // [south, north, west, east] as strings
  return {
    id: osmType ? `${osmType[0]}${r.osm_id}` : pinId(lat, lon),
    name,
    address: uniqueParts(address.split(',').map((s) => s.trim()), name).join(', '),
    lat, lon, kind, label: labelFor(kind, r.category ? { [r.category]: r.type } : {}),
    osmType, osmId: osmType ? +r.osm_id : null,
    extent: Array.isArray(bb) && bb.length === 4 ? [+bb[2], +bb[0], +bb[3], +bb[1]] : null,
    countryCode: String(a.country_code || '').toUpperCase(),
    source: 'nominatim',
  };
}

function dedupe(places) {
  const seen = new Set();
  return places.filter((p) => {
    const k = `${p.name}|${p.address}|${p.kind}`.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Typed search

const suggestCache = new Cache(80, 5 * 60 * 1000);

function photonURL(path, params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
  return `${CONFIG.photon}${path}?${q}`;
}

/** Search-as-you-type suggestions. Throws on network failure (callers show a gentle message). */
export async function suggest(text, { lat, lon, limit = 8, signal } = {}) {
  const q = String(text || '').trim();
  if (q.length < 2) return [];
  const key = `${q.toLowerCase()}|${lat?.toFixed?.(1)}|${lon?.toFixed?.(1)}`;
  const hit = suggestCache.get(key);
  if (hit) return hit;
  const url = photonURL('/api/', { q, limit: limit + 4, lang: 'en', lat: lat?.toFixed?.(4), lon: lon?.toFixed?.(4), location_bias_scale: 0.35 });
  const json = await limiter('photon', CONFIG.throttle.photon).run(() => getJSON(url, { signal, timeout: 9000 }), signal);
  const places = dedupe((json.features || []).map(photonToPlace).filter(Boolean)).slice(0, limit);
  return suggestCache.set(key, places);
}

/** Search on Enter: Photon, then Nominatim if Photon is down or finds nothing. */
export async function searchText(text, { lat, lon, limit = 15, signal } = {}) {
  const q = String(text || '').trim();
  if (!q) return [];
  try {
    const url = photonURL('/api/', { q, limit: limit + 5, lang: 'en', lat: lat?.toFixed?.(4), lon: lon?.toFixed?.(4), location_bias_scale: 0.35 });
    const json = await limiter('photon', CONFIG.throttle.photon).run(() => getJSON(url, { signal, timeout: 10000 }), signal);
    const places = dedupe((json.features || []).map(photonToPlace).filter(Boolean)).slice(0, limit);
    if (places.length) return places;
  } catch (e) {
    if (isAbort(e)) throw e;
  }
  const url = `${CONFIG.nominatim}/search?${new URLSearchParams({ q, format: 'jsonv2', limit: String(limit), addressdetails: '1', namedetails: '1', 'accept-language': 'en' })}`;
  const json = await limiter('nominatim', CONFIG.throttle.nominatim).run(() => getJSON(url, { signal, timeout: 12000 }), signal);
  return dedupe((Array.isArray(json) ? json : []).map(nominatimToPlace).filter(Boolean));
}

/** What is at this spot? Used for dropped pins. Always returns a Place (address may be empty). */
export async function reverseGeocode(lat, lon, { signal } = {}) {
  const pin = {
    id: pinId(lat, lon), name: 'Dropped pin', address: '', lat, lon, kind: 'generic', label: 'Dropped pin',
    osmType: null, osmId: null, extent: null, source: 'pin', isPin: true,
  };
  try {
    const url = `${CONFIG.nominatim}/reverse?${new URLSearchParams({ format: 'jsonv2', lat: lat.toFixed(6), lon: lon.toFixed(6), zoom: '18', addressdetails: '1', 'accept-language': 'en' })}`;
    const r = await limiter('nominatim', CONFIG.throttle.nominatim).run(() => getJSON(url, { signal, timeout: 10000 }), signal);
    if (r && r.address) pin.address = nominatimAddress(r.address);
    if (r && r.address && r.address.country_code) pin.countryCode = r.address.country_code.toUpperCase();
    return pin;
  } catch (e) {
    if (isAbort(e)) throw e;
  }
  try {
    const url = photonURL('/reverse', { lat: lat.toFixed(6), lon: lon.toFixed(6), lang: 'en', limit: 1 });
    const json = await limiter('photon', CONFIG.throttle.photon).run(() => getJSON(url, { signal, timeout: 9000 }), signal);
    const p = (json.features || []).map(photonToPlace).filter(Boolean)[0];
    if (p) pin.address = [p.name, p.address].filter(Boolean).join(', ');
  } catch (e) {
    if (isAbort(e)) throw e;
  }
  return pin;
}

// ---------------------------------------------------------------------------------------------
// Overpass (categories and place details)

let mirrorStart = 0;

/** Run an Overpass QL query, trying each mirror in turn. */
export async function overpass(query, { signal, timeout = 25000 } = {}) {
  const mirrors = CONFIG.overpass;
  let lastErr;
  for (let i = 0; i < mirrors.length; i++) {
    const url = mirrors[(mirrorStart + i) % mirrors.length];
    try {
      const json = await limiter('overpass', CONFIG.throttle.overpass).run(() => getJSON(url, {
        signal, timeout,
        init: { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: `data=${encodeURIComponent(query)}` },
      }), signal);
      if (json && json.remark && /timed out|out of memory/i.test(json.remark) && !(json.elements || []).length) throw new Error('Overpass is busy');
      mirrorStart = (mirrorStart + i) % mirrors.length; // stick with the mirror that worked
      return json;
    } catch (e) {
      if (isAbort(e)) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('Map data service is not responding');
}

function bboxString([w, s, e, n]) { return `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`; }

/** Overpass QL for a category inside a [w,s,e,n] box. */
export function categoryQuery(cat, bbox, limit = 120) {
  const b = bboxString(bbox);
  const parts = cat.sel.map((sel) => `nwr${sel}(${b});`).join('');
  return `[out:json][timeout:25];(${parts});out tags center qt ${limit};`;
}

/** A box around `center` no larger than `maxSpanDeg`, clipped from the visible `bbox`. */
export function searchBox(bbox, center, maxSpanDeg = 0.24) {
  let [w, s, e, n] = bbox;
  const cx = center[0], cy = center[1];
  const hw = Math.min((e - w) / 2, maxSpanDeg / 2 / Math.max(0.2, Math.cos((cy * Math.PI) / 180)));
  const hh = Math.min((n - s) / 2, maxSpanDeg / 2);
  w = cx - hw; e = cx + hw; s = cy - hh; n = cy + hh;
  return [clamp(w, -180, 180), clamp(s, -85, 85), clamp(e, -180, 180), clamp(n, -85, 85)];
}

export function displayName(tags, pref = 'en') {
  if (pref === 'local') return tags.name || tags['name:en'] || tags.brand || tags.operator || '';
  return tags['name:en'] || tags.name || tags.brand || tags.operator || '';
}

export function addressFromTags(tags) {
  if (tags['addr:full']) return tags['addr:full'];
  const cc = (tags['addr:country'] || '').toUpperCase();
  const line = streetLine(tags['addr:street'], tags['addr:housenumber'], cc);
  const parts = [tags['addr:housename'], line, tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:district'], tags['addr:city'] || tags['addr:town'] || tags['addr:village'], tags['addr:postcode']];
  return uniqueParts(parts).join(', ');
}

/** Overpass element -> Place, or null when it has no position. */
export function overpassToPlace(el, { now = new Date(), nameLang = 'en' } = {}) {
  const tags = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const kind = kindFromTags(tags);
  const info = kindInfo(kind);
  const place = {
    id: `${el.type[0]}${el.id}`,
    name: displayName(tags, nameLang),
    address: addressFromTags(tags),
    lat, lon, kind, label: labelFor(kind, tags),
    osmType: el.type, osmId: el.id, extent: null, tags, source: 'overpass',
  };
  if (!place.name && kind !== 'generic') place.unnamed = true;
  if (tags.opening_hours) {
    const parsed = parseOpeningHours(tags.opening_hours);
    if (parsed.ok) place.hours = openStatus(parsed, now);
  }
  place.color = info.color;
  return place;
}

/** Overpass answer -> sorted, trimmed list of Places near `center` ([lon, lat]). */
export function overpassToPlaces(json, center, { limit = 40, now = new Date(), nameLang = 'en' } = {}) {
  const out = [];
  const seen = new Set();
  for (const el of json?.elements || []) {
    const p = overpassToPlace(el, { now, nameLang });
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    p.distance = haversine(center[1], center[0], p.lat, p.lon);
    out.push(p);
  }
  // Unnamed ones sink a little, so the list is led by places with a name.
  out.sort((a, b) => (a.distance + (a.name ? 0 : 400)) - (b.distance + (b.name ? 0 : 400)));
  return out.slice(0, limit);
}

/** Category search inside the visible area. */
export async function searchCategory(cat, { bbox, center, signal, limit = 40, nameLang = 'en' }) {
  const box = searchBox(bbox, center);
  const json = await overpass(categoryQuery(cat, box), { signal });
  return overpassToPlaces(json, center, { limit, nameLang });
}

/** Sort by distance helper for lists that come from elsewhere. */
export function withDistance(places, center) {
  return places.map((p) => ({ ...p, distance: haversine(center[1], center[0], p.lat, p.lon) }));
}

export { humanize };
