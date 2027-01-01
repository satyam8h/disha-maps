// Finding things: typed searches (Photon, then Nominatim), reverse geocoding for dropped pins,
// the Overpass queries behind category searches (js/nearby.js runs those), and the normalisers that turn each
// service's answer into one Place shape.
//
// Place = { id, name, address, lat, lon, kind, label, osmType, osmId, extent, tags?, source,
//           hours?: { text, state, ... }, distance? }

import { CONFIG } from './config.js';
import { getJSON, limiter, Cache, isAbort, sleep } from './net.js';
import { kindFromKV, kindFromTags, labelFor, kindInfo, humanize } from './kinds.js';
import { haversine } from './geo.js';
import { pinId } from './storage.js';
import { onPhone } from './onphone.js';
import { decodeOLC } from './olc.js';
import { parseOpeningHours, openStatus } from './openinghours.js';
import { findNames } from './moreplaces.js';
import { hoursFor } from './added.js';
import { findFar } from './farnames.js';
import { keys } from './fold.js';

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
    const k = p.src || p.vague ? p.id : `${p.name}|${p.address}|${p.kind}`.toLowerCase(); // (ours may have no more than their district for an address: that does not make two branches one)
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Typed search

const PAUSE = 350;
const scarce = () => { const line = globalThis.navigator?.connection; return !!(line?.saveData || /2g/.test(line?.effectiveType || '')); };
const NOTHING = { near: [], inTown: [], far: [], towns: [], exact: [], loose: [], any: false };
/** What our own files know: near by (moreplaces.js), and from far away (farnames.js). An extra: never waited for longer than `patience`, never an error. */
async function ownNames(q, { lat, lon, signal, deep }, limit, patience) {
  const own = { ...NOTHING };
  const place = (el, area = '') => { const p = overpassToPlace(el); return p && Object.assign(p, p.address ? null : { address: area, vague: true }); };
  const asked = [
    findNames(q, { lat, lon, limit, signal }).then((list) => { own.near = list.map((el) => place(el)).filter(Boolean); }),
    // (while someone types: only once they pause, because every half word would read another file)
    // (and with "data saver" on, or on 2G, only for Enter)
    (deep ? Promise.resolve() : scarce() ? Promise.reject(new Error('saving data')) : sleep(PAUSE, signal)).then(() => findFar(q, { lat, lon, limit, signal, deep })).then((found) => {
      const list = (all) => all.map((x) => place(x.element, x.area)).filter(Boolean);
      Object.assign(own, { exact: list(found.far.filter((x) => x.exact)), far: list(found.far.filter((x) => !x.exact)), inTown: list(found.inTown.filter((x) => !x.loose)), loose: list(found.inTown.filter((x) => x.loose)) });
      own.towns = found.towns;
    }),
  ].map((p) => p.catch(() => {}));
  let timer;
  await Promise.race([Promise.all(asked), new Promise((resolve) => { timer = setTimeout(resolve, patience); })]);
  clearTimeout(timer);
  const got = { ...own }; // (what comes later is too late)
  got.any = Object.values(got).some((l) => l.length);
  return got;
}
/** The search service's best fits first, then ours: in the town that was named, near by, far away; then the rest. */
function mixNames(q, places, own) {
  const words = q.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const top = places.filter((p) => words.every((w) => p.name.toLowerCase().includes(w))).slice(0, 3);
  const same = (a, b, m) => haversine(a.lat, a.lon, b.lat, b.lon) < m && keys(a.name).join(' ') === keys(b.name).join(' ');
  // the same place from both: the one of the search service has no phone number, but is where it is
  const only = (list) => list.filter((p, i) => list.findIndex((x) => x.id === p.id) === i && !places.some((x) => same(x, p, 250)));
  const towns = own.towns.filter((p) => !places.some((x) => same(x, p, 6000)));
  return dedupe([...top, ...towns, ...only([...own.exact, ...own.inTown, ...own.near, ...own.far]), ...places.filter((p) => !top.includes(p)), ...only(own.loose)]);
}

const suggestCache = new Cache(80, 5 * 60 * 1000);

/**
 * Asks a search service, and the maps on this phone when it cannot answer: at once without internet, else
 * when it fails or takes longer than `patience` ms. A list from the phone has `saved: true`.
 */
async function orPhone(ask, q, { lat, lon, limit, signal, patience }) {
  const towns = onPhone.towns();
  if (!onPhone.places?.any && !towns) return ask();
  const saved = async () => {
    const [places, far] = await Promise.all([onPhone.places.search(q, { lat, lon, limit }), towns ? towns(q, { lat, lon }).catch(() => []) : []]);
    // a town far away comes first when that is what was typed: the saved maps do not know it
    const fresh = far.filter((c) => !places.some((p) => p.name === c.name && haversine(p.lat, p.lon, c.lat, c.lon) < 30000)), first = fresh.filter((c) => c.exact);
    return Object.assign([...first, ...places, ...fresh.filter((c) => !c.exact)].slice(0, limit), { saved: true });
  };
  if (onPhone.places.isOffline()) return saved();
  let timer, failed = false;
  const online = ask().catch(async (e) => {
    if (isAbort(e) || signal?.aborted) throw e;
    failed = true;
    const there = onPhone.places.failed(); // is it the internet?
    const list = await saved();
    if (!list.length && await there) throw e; // no: then "not on this phone" would be the wrong answer
    return list;
  });
  // (nothing on the phone is no answer while the service may still have one)
  const slow = new Promise((resolve) => { timer = setTimeout(async () => { const list = failed ? [] : await saved().catch(() => []); if (list.length) resolve(list); }, patience); });
  try { return await Promise.race([online, slow]); } finally { clearTimeout(timer); }
}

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
  return orPhone(async () => {
    const asked = ownNames(q, { lat, lon, signal }, 4, 4000);
    let json;
    const answer = limiter('photon', CONFIG.throttle.photon).run(() => getJSON(url, { signal, timeout: 9000 }), signal);
    // The service may be down and not say so. What we know ourselves is not kept waiting for that.
    const alone = new Promise((resolve) => { setTimeout(() => { asked.then((own) => { if (own.any) resolve(own); }); }, 3000); });
    try {
      const first = await Promise.race([answer.then((data) => ({ data })), alone.then((own) => ({ own }))]);
      if (first.own) return mixNames(q, [], first.own).slice(0, limit);
      json = first.data;
    } catch (e) {
      const own = isAbort(e) ? NOTHING : await asked;
      if (own.any) return mixNames(q, [], own).slice(0, limit);
      throw e;
    }
    return suggestCache.set(key, mixNames(q, dedupe((json.features || []).map(photonToPlace).filter(Boolean)), await asked).slice(0, limit));
  }, q, { lat, lon, limit, signal, patience: 3000 });
}

/** Search on Enter: Photon, then Nominatim if Photon is down or finds nothing. */
export async function searchText(text, { lat, lon, limit = 15, signal } = {}) {
  const q = String(text || '').trim();
  return q ? orPhone(() => searchOnline(q, { lat, lon, limit, signal }), q, { lat, lon, limit, signal, patience: 6000 }) : [];
}

async function searchOnline(q, { lat, lon, limit, signal }) {
  const asked = ownNames(q, { lat, lon, signal, deep: true }, 8, 6000);
  try {
    const url = photonURL('/api/', { q, limit: limit + 5, lang: 'en', lat: lat?.toFixed?.(4), lon: lon?.toFixed?.(4), location_bias_scale: 0.35 });
    const json = await limiter('photon', CONFIG.throttle.photon).run(() => getJSON(url, { signal, timeout: 10000 }), signal);
    const places = mixNames(q, dedupe((json.features || []).map(photonToPlace).filter(Boolean)), await asked).slice(0, limit);
    if (places.length) return places;
  } catch (e) {
    if (isAbort(e)) throw e;
    const own = await asked;
    if (own.any) return mixNames(q, [], own).slice(0, limit);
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
  const saved = async () => { if (onPhone.places?.any) pin.address = await onPhone.places.addressOf({ lat, lon }).catch(() => ''); return pin; };
  if (onPhone.places?.isOffline()) return saved();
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
    return saved();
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
      // A server in trouble can answer "200 OK" with no places and the reason in a remark. That is a
      // failure, not an empty area.
      if (!Array.isArray(json?.elements)) throw new Error('Overpass sent no data');
      if (!json.elements.length && /error|timed out|out of memory/i.test(json.remark || '')) throw new Error(`Overpass: ${json.remark}`);
      mirrorStart = (mirrorStart + i) % mirrors.length; // stick with the mirror that worked
      return json;
    } catch (e) {
      if (isAbort(e)) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('Map data service is not responding');
}

/** Overpass QL for a category within `radius` metres of `center` ([lon, lat]). */
export function categoryQuery(cat, center, radius, limit = 600) {
  const around = `(around:${Math.round(radius)},${center[1].toFixed(5)},${center[0].toFixed(5)})`;
  const parts = cat.sel.map((sel) => `nwr${sel}${around};`).join('');
  return `[out:json][timeout:25];(${parts});out tags center qt ${limit};`;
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
    id: el.type ? `${el.type[0]}${el.id}` : el.id, // (without a type: from moreplaces.js)
    name: displayName(tags, nameLang),
    address: addressFromTags(tags),
    lat, lon, kind, label: labelFor(kind, tags),
    osmType: el.type, osmId: el.type ? el.id : null, extent: null, tags, source: 'overpass',
    ...(el.src ? { src: el.src, spot: el.spot, ...(el.was ? { was: el.was, crowd: el.crowd } : {}) } : {}),
  };
  if (!place.name && kind !== 'generic') place.unnamed = true;
  const open = hoursFor(place.id)?.hours || tags.opening_hours; // (people know better: js/added.js)
  if (open) {
    const parsed = parseOpeningHours(open);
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
  out.sort((a, b) => a.distance - b.distance);
  return out.slice(0, limit);
}

/** Sort by distance helper for lists that come from elsewhere. */
export function withDistance(places, center) {
  return places.map((p) => ({ ...p, distance: haversine(center[1], center[0], p.lat, p.lon) }));
}

export { humanize };
