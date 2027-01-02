// Everything about one place beyond its name and position: opening hours, phone, website,
// facilities (from OpenStreetMap tags through Overpass) and a photo and description (Wikipedia).
// Also builds and reads share links.

import { CONFIG } from './config.js';
import { getJSON, limiter, Cache, isAbort } from './net.js';
import { overpass, displayName, addressFromTags, overpassToPlace } from './search.js';
import { kindFromTags, labelFor, humanize, kindInfo } from './kinds.js';
import { haversine } from './geo.js';
import { parseOpeningHours } from './openinghours.js';
import { escapeHTML } from './format.js';
import { parseRoad } from './routelock.js';
import { parseTipParams } from './roadtip.js';
import { areaView } from './areas.js';
import { onPhone } from './onphone.js';
import { isMoreId, findPlace, contactsOf } from './moreplaces.js';
import { t } from './i18n.js';

const detailCache = new Cache(60, 15 * 60 * 1000);
const wikiCache = new Cache(60, 60 * 60 * 1000);

/** Escape a string for use inside a quoted Overpass QL regular expression. */
export function qlRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&').replace(/"/g, '\\"');
}

/** The Overpass query that fetches the tags of a place (null if there is nothing to look up). */
export function tagQuery(place) {
  if (place.osmType && place.osmId) return `[out:json][timeout:15];${place.osmType}(${place.osmId});out tags center;`;
  if (!place.name || !Number.isFinite(place.lat)) return null;
  // Icons on the vector map carry no OpenStreetMap id: find the object with this name right there.
  return `[out:json][timeout:15];nwr(around:70,${place.lat.toFixed(6)},${place.lon.toFixed(6)})["name"~"^${qlRegex(place.name)}$",i];out tags center 10;`;
}

function norm(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

/** Choose the element that best matches a name-and-position lookup. */
export function pickElement(elements, place) {
  let best = null, bestScore = -Infinity;
  for (const el of elements || []) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (!el.tags || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const d = haversine(place.lat, place.lon, lat, lon);
    const names = [el.tags.name, el.tags['name:en'], el.tags.brand, el.tags.operator].map(norm);
    const want = norm(place.name);
    let score = -d / 10;
    if (want && names.includes(want)) score += 100;
    else if (want && names.some((n) => n && (n.includes(want) || want.includes(n)))) score += 40;
    if (el.type === 'node') score += 2;
    if (kindFromTags(el.tags) === place.kind) score += 15;
    if (score > bestScore) { best = el; bestScore = score; }
  }
  return best;
}

function firstOf(tags, keys) {
  for (const k of keys) if (tags[k]) return String(tags[k]);
  return '';
}

function cleanURL(u) {
  let s = String(u || '').trim().split(';')[0].trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const url = new URL(s);
    if (!/^https?:$/.test(url.protocol)) return '';
    return url.href;
  } catch { return ''; }
}

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } }

const yes = (v) => v === 'yes' || v === 'only';

/** Turn raw OSM tags into what the place card shows. */
export function describeTags(tags = {}, { now = new Date() } = {}) {
  const kind = kindFromTags(tags);
  const phones = firstOf(tags, ['phone', 'contact:phone', 'phone:mobile', 'contact:mobile']).split(';').map((s) => s.trim()).filter(Boolean);
  const website = cleanURL(firstOf(tags, ['website', 'contact:website', 'url', 'operator:website']));
  const email = firstOf(tags, ['email', 'contact:email']).split(';')[0].trim();
  const hoursRaw = tags.opening_hours || '';
  const hours = hoursRaw ? parseOpeningHours(hoursRaw) : null;

  const facts = [];
  const add = (icon, text) => { if (text && !facts.some((f) => f.text === text)) facts.push({ icon, text }); };

  if (tags.wheelchair === 'yes') add('check', t('Wheelchair accessible'));
  else if (tags.wheelchair === 'limited') add('info', t('Partly wheelchair accessible'));
  else if (tags.wheelchair === 'no') add('warn', t('Not wheelchair accessible'));
  if (tags.takeaway === 'only') add('check', t('Takeaway only')); else if (yes(tags.takeaway)) add('check', t('Takeaway'));
  if (yes(tags.delivery)) add('check', t('Delivery'));
  if (yes(tags.drive_through)) add('check', t('Drive-through'));
  if (yes(tags.outdoor_seating)) add('check', t('Outdoor seating'));
  if (tags.internet_access === 'wlan' || tags.internet_access === 'yes' || tags.internet_access === 'wifi') {
    add('check', tags['internet_access:fee'] === 'no' ? t('Free Wi-Fi') : t('Wi-Fi'));
  }
  if (tags['diet:vegetarian'] === 'only') add('check', t('Vegetarian only'));
  else if (yes(tags['diet:vegetarian'])) add('check', t('Vegetarian options'));
  if (tags['diet:vegan'] === 'only') add('check', t('Vegan only')); else if (yes(tags['diet:vegan'])) add('check', t('Vegan options'));
  if (yes(tags['diet:halal'])) add('check', t('Halal'));
  if (yes(tags['payment:upi'])) add('check', t('UPI accepted'));
  if (yes(tags['payment:cards']) || yes(tags['payment:credit_cards']) || yes(tags['payment:debit_cards'])) add('check', t('Cards accepted'));
  if (tags.fee === 'no') add('check', t('Free')); else if (tags.fee === 'yes') add('info', t('Paid'));
  if (tags.capacity && /^\d+$/.test(tags.capacity) && (kind === 'parking' || kind === 'ev')) add('info', t(kind === 'ev' ? '{n} charging points' : '{n} spaces', { n: tags.capacity }));
  if (tags.stars && /^\d(\.\d)?$/.test(tags.stars)) add('info', t('{n}-star', { n: tags.stars }));
  if (tags.ele && /^-?\d+(\.\d+)?$/.test(tags.ele)) add('info', t('Elevation {n} m', { n: Math.round(+tags.ele).toLocaleString('en') }));
  const year = String(tags.start_date || '').match(/^\d{4}/);
  if (year && (tags.historic || tags.tourism)) add('info', t('Since {year}', { year: year[0] }));

  const fuels = [];
  const fuelMap = [['fuel:octane_91', t('Petrol 91')], ['fuel:octane_95', t('Petrol 95')], ['fuel:octane_98', t('Petrol 98')], ['fuel:octane_100', t('Petrol 100')], ['fuel:diesel', t('Diesel')], ['fuel:cng', 'CNG'], ['fuel:lpg', 'LPG'], ['fuel:e85', 'E85']];
  for (const [k, label] of fuelMap) if (yes(tags[k])) fuels.push(label);

  const sockets = [];
  for (const [k, v] of Object.entries(tags)) {
    const m = k.match(/^socket:([a-z0-9_]+)$/);
    if (m && v && v !== 'no') sockets.push(humanize(m[1].replace(/^type2.*/, 'Type 2').replace(/^chademo$/, 'CHAdeMO').replace(/^ccs.*|^type2_combo$/, 'CCS').replace(/^tesla.*/, 'Tesla')));
  }

  const cuisine = tags.cuisine ? [...new Set(tags.cuisine.split(';').map((c) => humanize(c.trim().replace(/_/g, ' '))).filter(Boolean))].slice(0, 4) : [];

  return {
    kind, label: labelFor(kind, tags),
    name: displayName(tags),
    address: addressFromTags(tags),
    phones, phone: phones[0] || '',
    website, websiteLabel: website ? hostOf(website) : '',
    email,
    hoursRaw, hours,
    facts, fuels, sockets: [...new Set(sockets)], cuisine,
    brand: tags.brand || '', operator: tags.operator || '',
    description: tags['description:en'] || tags.description || '',
    wikipedia: tags.wikipedia || '', wikidata: tags.wikidata || '',
    commons: tags.wikimedia_commons || tags.image || '',
    photo: photoOf(tags.photo),
    panoramax: panoramaxOf(tags), mapillary: mapillaryOf(tags),
    hoursBy: tags['hours:by'] || '',
  };
}

// ---------------------------------------------------------------------------------------------
// Wikipedia

function parseWikiTag(tag) {
  const m = String(tag || '').match(/^([a-z-]{2,12}):(.+)$/i);
  return m ? { lang: m[1].toLowerCase(), title: m[2].trim() } : null;
}

async function wikidataTitle(qid, signal) {
  if (!/^Q\d+$/.test(qid)) return null;
  const url = `${CONFIG.wikidata}?${new URLSearchParams({ action: 'wbgetentities', ids: qid, props: 'sitelinks', sitefilter: 'enwiki|hiwiki', format: 'json', origin: '*' })}`;
  const json = await limiter('wiki', CONFIG.throttle.wiki).run(() => getJSON(url, { signal, timeout: 8000 }), signal);
  const links = json?.entities?.[qid]?.sitelinks || {};
  if (links.enwiki) return { lang: 'en', title: links.enwiki.title };
  if (links.hiwiki) return { lang: 'hi', title: links.hiwiki.title };
  return null;
}

/** { title, extract, image, url, lang } or null. */
export async function fetchWikipedia({ wikipedia, wikidata }, { signal } = {}) {
  const key = `${wikipedia}|${wikidata}`;
  const hit = wikiCache.get(key);
  if (hit !== undefined) return hit;
  try {
    let ref = parseWikiTag(wikipedia);
    if (!ref && wikidata) ref = await wikidataTitle(wikidata, signal);
    if (!ref) return wikiCache.set(key, null);
    const url = `${CONFIG.wikipedia.replace('{lang}', ref.lang)}${encodeURIComponent(ref.title.replace(/ /g, '_'))}`;
    const json = await limiter('wiki', CONFIG.throttle.wiki).run(() => getJSON(url, { signal, timeout: 9000 }), signal);
    if (!json || json.type === 'disambiguation' || !json.extract) return wikiCache.set(key, null);
    return wikiCache.set(key, {
      title: json.title,
      extract: json.extract,
      description: json.description || '',
      image: json.thumbnail?.source || '',
      url: json.content_urls?.desktop?.page || `https://${ref.lang}.wikipedia.org/wiki/${encodeURIComponent(ref.title)}`,
      lang: ref.lang,
    });
  } catch (e) {
    if (isAbort(e)) throw e;
    return null; // photos are a bonus; never fail the card for them
  }
}

/** A Wikimedia Commons file named in a tag, as a ready-to-use thumbnail URL. */
export function commonsImage(value, width = 500) { // (Wikimedia keeps some sizes ready, 500 and 960 among them; others it makes slowly)
  const m = String(value || '').match(/(?:^|\/)(?:File|Image):(.+)$/i) || String(value || '').match(/commons\.wikimedia\.org\/wiki\/Special:FilePath\/(.+)$/i);
  if (!m) return '';
  const file = decodeURIComponent(m[1]).replace(/ /g, '_');
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${width}`;
}
const commonsPage = (value) => { const m = String(value || '').match(/(?:File|Image|Special:FilePath)[:/](.+)$/i); return m ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(decodeURIComponent(m[1]).replace(/ /g, '_'))}` : ''; };

/** The name of the file behind a small picture of it: .../thumb/a/a0/Golghar_01.jpg/320px-Golghar_01.jpg */
export function fileIn(url) {
  const m = String(url || '').match(/\/commons\/(?:thumb\/)?\w\/\w\w\/([^/?]+)/);
  try { return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : ''; } catch { return ''; }
}

/** The numbers of the photos that people took of this place for OpenStreetMap: panoramax, panoramax:0, panoramax:1 … */
export function panoramaxOf(tags) {
  const nth = (k) => (k === 'panoramax' ? -1 : +k.slice(10));
  const all = Object.keys(tags || {}).filter((k) => /^panoramax(:\d{1,2})?$/.test(k)).sort((a, b) => nth(a) - nth(b)).flatMap((k) => String(tags[k]).toLowerCase().match(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g) || []);
  return [...new Set(all)].slice(0, 8);
}

/** The same on Mapillary: mapillary, mapillary:0 … Only plain numbers; some people wrote whole addresses or a spot. */
export const mapillaryOf = (tags) => [...new Set(Object.keys(tags || {}).filter((k) => /^mapillary(:\d{1,2})?$/.test(k)).sort().flatMap((k) => String(tags[k]).split(/[;,\s]+/).filter((x) => /^\d{10,20}$/.test(x))))].slice(0, 4);

/** The photo that our own files have for a place (states/photos.csv.gz of disha-live-data): "file|author|licence". */
export function photoOf(value) {
  const [file, author = '', licence = ''] = String(value || '').split('|');
  return file ? { file: file.replace(/_/g, ' '), title: file.replace(/_/g, ' ').replace(/\.[a-z]{3,4}$/i, ''), image: commonsImage(`File:${file}`), large: commonsImage(`File:${file}`, 960), page: commonsPage(`File:${file}`), author, licence } : null;
}

// ---------------------------------------------------------------------------------------------
// Putting it together

/**
 * Load the details of a place. Never throws for ordinary failures: the result says what we got.
 * Returns { tags, info, wiki, resolved, error }.
 */
export async function fetchDetails(place, { signal } = {}) {
  const key = place.id || `${place.lat},${place.lon},${place.name}`;
  const hit = detailCache.get(key);
  if (hit) return hit;

  let tags = place.tags || null;
  let resolved = null;
  let error = false;

  if (!tags && isMoreId(place.id)) { // from a link, or saved earlier
    try {
      const el = await findPlace(place.id, place, { signal });
      if (el) { tags = el.tags; const p = overpassToPlace(el); resolved = { id: p.id, osmType: null, osmId: null, kind: p.kind, label: p.label, address: p.address, lat: p.lat, lon: p.lon, tags, src: p.src, spot: p.spot, was: p.was }; } else error = true;
    } catch (e) { if (isAbort(e)) throw e; error = true; }
  } else if (!tags) {
    const q = tagQuery(place);
    const take = (el) => {
      if (!el) return;
      tags = el.tags;
      const rp = overpassToPlace(el);
      if (rp) resolved = { id: rp.id, osmType: rp.osmType, osmId: rp.osmId, kind: rp.kind, label: rp.label, address: rp.address, lat: rp.lat, lon: rp.lon, tags };
    };
    if (q) {
      try {
        if (onPhone.places?.isOffline()) throw new Error('No internet');
        take(pickElement((await overpass(q, { signal, timeout: 20000 })).elements, place));
      } catch (e) {
        if (isAbort(e)) throw e;
        error = true;
      }
      // no answer: a map that is saved on this phone may know it (the same name, right there)
      if (error && onPhone.places?.any && place.name) {
        const want = norm(place.name);
        const same = (await onPhone.places.near(place).catch(() => [])).filter((el) => [el.tags.name, el.tags['name:en'], el.tags.brand].some((n) => norm(n) === want));
        take(pickElement(same, place));
        if (tags) error = false;
      }
      // a phone number or a website that OpenStreetMap lacks
      if (resolved) {
        const { 'hours:by': by, ...fix } = await contactsOf(resolved, { signal });
        resolved.tags = tags = { ...fix, ...(by && !tags.opening_hours ? { 'hours:by': by } : {}), ...tags };
      } else if (error && place.osmId) { // OpenStreetMap's server does not answer: what we have ourselves is better than nothing
        const ours = await contactsOf({ id: `${place.osmType[0]}${place.osmId}`, lat: place.lat, lon: place.lon }, { signal });
        if (Object.keys(ours).length) tags = ours;
      }
    }
  }

  const info = tags ? describeTags(tags) : null;
  if (info && error && place.label) info.label = place.label; // our own few details do not say what kind of place it is
  let wiki = null;
  if (info && (info.wikipedia || info.wikidata)) wiki = await fetchWikipedia(info, { signal });
  // Ours comes first: it is known who took it. Then Wikipedia's, then a file that a tag names.
  const photo = info?.photo || (wiki?.image ? { image: wiki.image, page: wiki.url, wikipedia: true, file: fileIn(wiki.image) } : null) || (commonsImage(info?.commons) ? { image: commonsImage(info.commons), large: commonsImage(info.commons, 960), page: commonsPage(info.commons), author: '', licence: '' } : null);

  const result = { tags: tags || null, info, wiki, photo, resolved, error };
  if (!error) detailCache.set(key, result);
  return result;
}

/** Look up a place by id such as "n123", "w456", "r789". */
export async function fetchById(id, { signal } = {}) {
  const m = String(id || '').match(/^([nwr])(\d+)$/);
  if (!m) return null;
  const type = { n: 'node', w: 'way', r: 'relation' }[m[1]];
  const json = await overpass(`[out:json][timeout:15];${type}(${m[2]});out tags center;`, { signal, timeout: 20000 });
  const el = (json.elements || [])[0];
  return el ? overpassToPlace(el) : null;
}

// ---------------------------------------------------------------------------------------------
// Links

/** A link that opens the app on this place (or route). Works from any static host. */
export function placeLink(place, base = (typeof location !== 'undefined' ? location.origin + location.pathname : '')) {
  const q = new URLSearchParams();
  if (place.osmType && place.osmId) q.set('place', `${place.osmType[0]}${place.osmId}`);
  else if (isMoreId(place.id)) q.set('place', place.id);
  q.set('ll', `${(+place.lat).toFixed(6)},${(+place.lon).toFixed(6)}`);
  if (place.name && !place.isPin) q.set('name', place.name);
  q.set('z', String((!place.isPin && areaView(place.kind)) || 17));
  return `${base}?${q}`;
}

/**
 * A link that opens directions. A waypoint { here: true } (first only) means "from wherever the
 * person opening the link is", so a sender's own position never has to be in it. `road` is a kept
 * road from routelock.js (the "rr" value), which makes the link reopen on the chosen road.
 */
export function routeLink(waypoints, mode, base = (typeof location !== 'undefined' ? location.origin + location.pathname : ''), { road = '' } = {}) {
  const q = new URLSearchParams();
  q.set('route', waypoints.map((w, i) => (i === 0 && w.here ? 'me' : `${(+w.lat).toFixed(6)},${(+w.lon).toFixed(6)}`)).join(';'));
  const names = waypoints.map((w) => (w.name && !w.isPin && !w.isMe && !w.here ? w.name : ''));
  if (names.some(Boolean)) q.set('names', names.join('|'));
  if (mode && mode !== 'drive') q.set('mode', mode);
  if (road && !waypoints[0]?.here) q.set('rr', road);
  return `${base}?${q}`;
}

/** The stops exactly as routeLink writes them, so a kept road is checked with the same numbers. */
export function linkStops(waypoints) {
  return waypoints.map((w) => ({ lat: +(+w.lat).toFixed(6), lon: +(+w.lon).toFixed(6) }));
}

/** Read the page's query string into a plan: { place?, route?, q?, go?, tip?, ask? }. */
export function parseLinkParams(search) {
  const p = new URLSearchParams(search);
  const out = {};
  const ll = String(p.get('ll') || '').split(',').map(Number);
  const z = parseFloat(p.get('z'));
  const llOk = ll.length === 2 && ll.every(Number.isFinite) && Math.abs(ll[0]) <= 90 && Math.abs(ll[1]) <= 180;
  // a Disha Live camera: ?cam=<catalogue id>&ll=<lat>,<lon> (the position says where to look it up)
  const cam = String(p.get('cam') || '');
  if (cam) {
    if (llOk && /^[a-z0-9]+:[\w.\-~:]{1,100}$/i.test(cam)) out.cam = { id: cam, lat: ll[0], lon: ll[1] };
    return out;
  }
  if (llOk) {
    out.place = { lat: ll[0], lon: ll[1], name: (p.get('name') || '').slice(0, 120), id: p.get('place') || '', zoom: Number.isFinite(z) ? z : 17 };
  }
  const route = p.get('route');
  if (route) {
    const names = String(p.get('names') || '').split('|');
    const wps = route.split(';').map((s, i) => {
      if (i === 0 && s === 'me') return { here: true, name: '' };
      const [lat, lon] = s.split(',').map(Number);
      return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon, name: names[i] || '' } : null;
    }).filter(Boolean);
    if (wps.length >= 2 && !wps.slice(1).some((w) => w.here)) {
      out.route = { waypoints: wps.slice(0, 8), mode: ['drive', 'moto', 'walk', 'bike'].includes(p.get('mode')) ? p.get('mode') : 'drive' };
      // A kept road only makes sense with fixed stops: all of them, as written.
      const road = !wps[0].here && wps.length <= 8 ? parseRoad(p.get('rr'), wps) : null;
      if (road) out.route.road = road;
    }
  }
  if (p.get('q')) out.q = p.get('q').slice(0, 200);
  if (['home', 'work', 'parking'].includes(p.get('go'))) out.go = p.get('go');
  Object.assign(out, parseTipParams(p)); // road tips and questions (roadtip.js)
  return out;
}

export { escapeHTML, kindInfo };
