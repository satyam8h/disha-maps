// Search and "Explore nearby" in the maps that are saved on this phone (js/offline.js), for when there is no
// internet, or hardly any. No DOM here.
//
// Two things are kept with every saved map, in its own store:
//   names   every name in its map tiles (js/tilenames.js): streets, areas, shops, stations. No download.
//   places  our own places in India (js/ownplaces.js) that lie in it, with their opening hours and phone
//           numbers. About 0.1 MB for a town, 0.8 MB for Bengaluru.
// Without the second one, as outside India, the names in the tiles have to do for "nearby" too.

import { clipTiles, tileAt, tilesOf, keyOf } from './offline.js';
import { namesIn } from './tilenames.js';
import { placesOn } from './ownplaces.js';
import { toElement } from './moreplaces.js';
import { hiddenPlaces } from './storage.js';
import { asSaid } from './answers.js';
import { OMT_CLASS_TO_KIND, kindFromKV, kindInfo, labelFor, humanize } from './kinds.js';
import { overpassToPlace, addressFromTags } from './search.js';
import { haversine } from './geo.js';

const NAMES = 'https://disha.invalid/names';
const PLACES = 'https://disha.invalid/places';
const SHARPEST = 14;
const json = (data) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

// ---------------------------------------------------------------------------------------------
// what is kept with a map

const LAYER_KIND = { transportation_name: 'street', park: 'park', water_name: 'water', mountain_peak: 'peak', aerodrome_label: 'airport' };

/** One name from a tile -> [name, other names, kind, lat, lon, what the map data calls it]. */
function entryOf({ layer, tags, lat, lon }) {
  const name = tags.name_en || tags['name:en'] || tags['name:latin'] || tags.name || (layer === 'transportation_name' ? String(tags.ref || '').split(';')[0] : '');
  const others = [...new Set([tags.name, tags['name:hi'], tags['name:latin'], layer === 'transportation_name' ? tags.ref : ''])].filter((n) => n && n !== name).join(' | ');
  const kind = layer === 'place' ? kindFromKV('place', tags.class) : layer === 'poi' ? OMT_CLASS_TO_KIND[tags.class] || 'generic' : LAYER_KIND[layer];
  return [name, others, kind, +lat.toFixed(5), +lon.toFixed(5), layer === 'poi' ? [tags.class, tags.subclass].filter(Boolean).join(' ') : ''];
}

/** All names in the tiles of a map. A long road, or a town that is on many zoom levels, is there once per 1.5 km. */
async function collectNames(tiles, store, signal) {
  const out = [], seen = new Map();
  // the sharp ones first: they know the most. The coarse ones add the towns around.
  for (const id of tiles.filter(([z]) => z === SHARPEST || (z >= 6 && z <= 12))) {
    if (signal?.aborted) return null;
    const res = await store.match(keyOf(id));
    if (!res) continue;
    let names = [];
    try { names = namesIn(await res.arrayBuffer(), id); } catch (e) { console.warn('Offline maps: a tile without names', id, e); }
    for (const found of names) {
      if (id[0] < SHARPEST && !['place', 'aerodrome_label'].includes(found.layer)) continue;
      const e = entryOf(found), key = `${e[2]}|${e[0]}`;
      const near = e[2] === 'street' || found.layer !== 'poi' ? 1500 : 30, twins = seen.get(key) || [];
      if (twins.some((x) => haversine(x[3], x[4], e[3], e[4]) < near)) continue;
      seen.set(key, [...twins, e]);
      out.push(e);
    }
  }
  return out;
}

/**
 * Called when all tiles of a map are there, before it counts as saved. Both parts are nice to have: a map
 * without them is still a map. -> how many bytes they take
 */
export async function keepPlaces({ map, store, get, signal }) {
  const tiles = tilesOf(map).sort((a, b) => b[0] - a[0]);
  let bytes = 0;
  const keep = async (url, data) => { const text = JSON.stringify(data); bytes += text.length; await store.put(url, new Response(text, { headers: { 'content-type': 'application/json' } })); };
  const full = (e) => signal.aborted || /quota/i.test(`${e.name} ${e.message}`);
  try { await keep(NAMES, { v: 1, p: await collectNames(tiles, store, signal) }); } catch (e) { if (full(e)) throw e; console.warn('Offline maps: names', e); }
  try {
    const own = await placesOn(clipTiles(map), { get, signal });
    if (own) await keep(PLACES, { v: 1, ...own });
  } catch (e) { if (full(e)) throw e; console.info('Offline maps: without our own places', e.message); }
  return bytes;
}

// ---------------------------------------------------------------------------------------------
// comparing names

/** Lower case, no accents or signs. */
export const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u093c]/g, '').replace(/\u0901/g, '\u0902').replace(/['’`.]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

const HINDI = { क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', र: 'r', ल: 'l', ळ: 'l', व: 'v', श: 's', ष: 's', स: 's', ह: 'h', '\u0902': 'n' };

/**
 * What stays of a name when it is written another way: its consonants. "Malviya Nagar", "Malaviya Nagar" and
 * "मालवीय नगर" are all "mlv ngr".
 */
export function bones(text) {
  return plain(text).split(' ').map((w) => (/[\u0900-\u097f]/.test(w)
    ? [...w].map((c) => HINDI[c] || (/\d/.test(c) ? c : '')).join('')
    : w.replace(/tion/g, 'sn').replace(/ph/g, 'f').replace(/([bcdgjkst])h/g, '$1').replace(/([ao])w(?=[^aeiou]|$)/g, '$1').replace(/c(?=[ei])/g, 's').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q|ck/g, 'k').replace(/x/g, 'ks').replace(/c(?=[aour lkt]|$)/g, (m, i) => (w[i + 1] === 'h' ? m : 'k')).replace(/[aeiouy]/g, ''))
    .replace(/(.)\1+/g, '$1')).join(' ').trim();
}

// How much better known one kind is than another, when their names fit equally well.
const WEIGHT = { city: 4, town: 3, airport: 5, railway: 2.5, suburb: 2.5, subway: 2, village: 1.5, hospital: 1.5, castle: 1.5, monument: 1.2, attraction: 1.2, museum: 1.2, college: 1, street: 0.6, bus: -2 };

/** How well an entry fits: 0 is the very name, higher is worse, null is not at all. */
function fit(e, q, areaOf) {
  if (e.plain === q.text) return 0;
  if (e.hay.startsWith(` ${q.text}`) || e.hay.includes(` | ${q.text}`)) return 1;
  const missing = q.words.filter((w) => !e.hay.includes(` ${w}`));
  if (!missing.length) return 2;
  // "icici bank malviya nagar": the last words say where it is
  if (missing.length < q.words.length) {
    const where = ` ${areaOf(e).map((a) => a.hay).join(' ')} ${e.map} ${e.el ? plain(addressFromTags(e.el.tags)) : ''}`, last = q.words[q.words.length - 1];
    if (missing.every((w) => where.includes(` ${w}`)) && q.words.every((w) => missing.includes(w) || w === last || `${e.hay} `.includes(` ${w} `))) return 2.6;
  }
  if (!q.bones.length) return null;
  e.bones ??= ` ${bones(e.plain)} ${e.other ? bones(e.other) : ''} `;
  if (q.bones.every((b) => e.bones.includes(b.length > 3 ? ` ${b}` : ` ${b} `))) return 3.6;
  return null;
}

// ---------------------------------------------------------------------------------------------

/** How far from its middle an area still gives a place its address, in metres. */
const REACH = { suburb: 1500, village: 1500, town: 5000, city: 15000 };
/** "Bani Park, Jaipur": the names of areas on the map can have commas of their own, and repeat each other. */
function inWords(areas) {
  const seen = new Set();
  return areas.flatMap((a) => a.name.split(',')).map((p) => p.trim()).filter((p) => p && !seen.has(plain(p)) && seen.add(plain(p))).join(', ');
}
const CELL = 0.05; // degrees: the areas are looked up by square

export class PhonePlaces {
  /** @param maps an OfflineMaps  @param offline is it known that there is no internet?  @param failed tell that a question got no answer */
  constructor(maps, { offline = () => false, failed = () => {}, caches = globalThis.caches } = {}) {
    Object.assign(this, { maps, isOffline: offline, failed, caches });
    this.kept = new Map(); // the store of a map -> what was read from it
  }

  get ready() { return this.maps.maps.filter((m) => m.store); }
  /** Is there anything to look in? */
  get any() { return this.ready.length > 0; }
  /** The saved maps that this spot is in. */
  around([lon, lat]) { return this.ready.filter((m) => this._clip(m).has(tileAt(lon, lat))); }
  covers(center) { return this.around(center).length > 0; }

  _of(m) {
    for (const store of this.kept.keys()) if (!this.ready.some((x) => x.store === store)) this.kept.delete(store); // deleted or updated since
    if (!this.kept.has(m.store)) this.kept.set(m.store, {});
    return this.kept.get(m.store);
  }
  _clip(m) { return (this._of(m).clip ||= clipTiles(m)); }

  /** Reads the names and places of a map, once. */
  _read(m) {
    const kept = this._of(m);
    return (kept.reading ||= (async () => {
      const store = await this.caches.open(m.store);
      const get = async (url) => { const res = await store.match(url); const data = res && await res.json(); return data?.v === 1 ? data : null; };
      let names = await get(NAMES);
      if (!names) { // saved without them: they can still be made
        names = { v: 1, p: await collectNames(tilesOf(m).sort((a, b) => b[0] - a[0]), store) };
        await store.put(NAMES, json(names)).catch(() => {});
      }
      const own = await get(PLACES);
      const map = plain([m.name, m.hi, m.from].filter(Boolean).join(' '));
      const entry = (name, other, kind, lat, lon, more) => { const p = plain(name), o = other.split(' | ').map(plain).filter(Boolean).join(' | '); return { name, kind, lat, lon, plain: p, other: o, hay: ` ${p}${o ? ` | ${o}` : ''}`, map, ...more }; };
      const all = names.p.filter((e) => e[0]).map(([name, other, kind, lat, lon, cls]) => entry(name, other, kind, lat, lon, { cls }));
      const elements = (own?.all || []).map(toElement);
      for (const el of elements) if (el.tags.name) all.push(entry(el.tags['name:en'] || el.tags.name, [el.tags.name, el.tags['name:hi'], el.tags['name:latn']].filter(Boolean).join(' | '), '', el.lat, el.lon, { el }));
      const areas = new Map();
      for (const e of all) if (REACH[e.kind]) { const key = `${Math.floor(e.lon / CELL)},${Math.floor(e.lat / CELL)}`; if (!areas.has(key)) areas.set(key, []); areas.get(key).push(e); }
      return Object.assign(kept, { all, areas, elements, cats: own?.cats || null, pois: own ? null : names.p.filter((e) => e[5]) });
    })().catch((e) => { kept.reading = null; throw e; }));
  }

  /** Read everything now, so that the first letter that is typed does not have to wait. */
  warm() { for (const m of this.ready) this._read(m).catch(() => {}); }

  /** The neighbourhood and the town of a spot, as entries: the nearest of each. */
  _areas(data, e) {
    if (e.areas) return e.areas;
    let area = null, town = null, bestArea = 1, bestTown = 1;
    const cx = Math.floor(e.lon / CELL), cy = Math.floor(e.lat / CELL);
    for (let x = cx - 3; x <= cx + 3; x++) for (let y = cy - 3; y <= cy + 3; y++) for (const a of data.areas.get(`${x},${y}`) || []) {
      if (a === e || a.plain === e.plain) continue;
      const far = haversine(e.lat, e.lon, a.lat, a.lon) / REACH[a.kind];
      if (a.kind === 'city' || a.kind === 'town') { if (far < bestTown) { bestTown = far; town = a; } } else if (far < bestArea) { bestArea = far; area = a; }
    }
    return (e.areas = [area, town].filter(Boolean));
  }

  _place(data, e, from) {
    const place = e.el ? overpassToPlace(asSaid(e.el)) : {
      id: `m:${e.lon.toFixed(5)},${e.lat.toFixed(5)}`, name: e.name, address: '', lat: e.lat, lon: e.lon, kind: e.kind,
      label: e.kind === 'generic' && e.cls ? humanize(e.cls.split(' ').pop()) : labelFor(e.kind), osmType: null, osmId: null, extent: null, color: kindInfo(e.kind).color,
    };
    place.source = 'phone';
    place.address ||= inWords(this._areas(data, e));
    if (from) place.distance = haversine(from.lat, from.lon, place.lat, place.lon);
    return place;
  }

  /** Everything whose name fits, best first. */
  async search(text, { lat, lon, limit = 8, worst = 4 } = {}) {
    const q = { text: plain(text) };
    q.words = q.text.split(' ').filter(Boolean);
    q.bones = bones(text).split(' ').filter(Boolean);
    if (q.bones.join('').length < 3 || q.bones.length < q.words.length) q.bones = []; // too little to go by
    if (!q.words.length) return [];
    const hidden = hiddenPlaces(), hits = [], from = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    for (const m of this.ready) {
      const data = await this._read(m).catch((e) => { console.warn(e); return null; });
      for (const e of data?.all || []) {
        if (e.el && hidden.has(e.el.id)) continue;
        const f = fit(e, q, (x) => this._areas(data, x));
        if (f === null || f > worst) continue;
        const kind = e.kind || (e.kind = overpassToPlace(e.el).kind);
        const km = from ? haversine(from.lat, from.lon, e.lat, e.lon) / 1000 : 0;
        hits.push({ e, data, score: f * 3 + Math.log2(1 + km / 2) - (WEIGHT[kind] || 0) - (e.el ? 0.3 : 0) });
      }
    }
    hits.sort((a, b) => a.score - b.score);
    const out = [];
    for (const { e, data } of hits) {
      if (out.length >= limit) break;
      // the same place from the tiles and from our own files, or a long road that is there many times
      const apart = ['street', 'bus'].includes(e.kind) || REACH[e.kind] ? 6000 : 250;
      if (out.some((x) => x.e.plain === e.plain && (x.e.kind === e.kind || apart === 250) && haversine(x.e.lat, x.e.lon, e.lat, e.lon) < apart)) continue;
      out.push({ e, place: this._place(data, e, from) });
    }
    // "icici bank malviya nagar", where the map does not know that part of town: then every ICICI Bank
    const fewer = q.words.slice(0, -1).join(' ');
    if (!out.length && fewer.length > 3) return this.search(fewer, { lat, lon, limit, worst: 2 });
    return out.map((x) => x.place);
  }

  /**
   * What openOwnPlaces() of ownplaces.js gives, from the phone: `look(radius)` -> everything of a category in
   * the saved maps that hold this spot.
   */
  async open(cat, center) {
    const sources = await Promise.all(this.around(center).map((m) => this._read(m)));
    const values = new Set(cat.sel.map((sel) => [...sel.matchAll(/\["[^"]+"(=|~)"([^"]*)"\]/g)]).filter((f) => f.length === 1).flatMap((f) => f.flatMap(([, , v]) => v.replace(/^\^\(|\)\$$/g, '').split('|'))));
    const all = new Map();
    for (const d of sources) {
      const list = d.cats ? (d.cats[cat.id] || []).map((i) => d.elements[i])
        // (the tiles know a place by its class, and name most of them)
        : (d.pois || []).filter((e) => e[5].split(' ').some((w) => values.has(w))).map(([name, , , lat, lon, cls], i) => ({ type: 'node', id: -i - 1, lat, lon, name, cls }));
      for (const el of list) all.set(d.cats ? `${el.type}${el.id}` : `${el.lat},${el.lon}`, el);
    }
    const hidden = hiddenPlaces(), list = [...all.values()].map(asSaid);
    return (radius) => list.filter((el) => !hidden.has(el.id) && haversine(center[1], center[0], el.lat, el.lon) <= radius);
  }

  /** An element from open() -> Place. */
  toPlace(el, options) {
    if (el.tags) return { ...overpassToPlace(el, options), source: 'phone' };
    const kind = OMT_CLASS_TO_KIND[el.cls.split(' ')[0]] || 'generic';
    return { id: `m:${el.lon.toFixed(5)},${el.lat.toFixed(5)}`, name: el.name, unnamed: !el.name, address: '', lat: el.lat, lon: el.lon, kind, label: labelFor(kind), osmType: null, osmId: null, extent: null, color: kindInfo(kind).color, source: 'phone' };
  }

  /** Our own places close to a spot, as elements: for the details of one that was tapped on the map. */
  async near({ lat, lon }, metres = 90) {
    const data = await Promise.all(this.around([lon, lat]).map((m) => this._read(m).catch(() => null)));
    return data.flatMap((d) => (d?.elements || []).filter((el) => Math.abs(el.lat - lat) < 0.002 && haversine(lat, lon, el.lat, el.lon) <= metres));
  }

  /** Those of our places in a box [w, s, e, n] that the map's own tiles don't have, as elements. */
  async inBox([w, s, e, n]) {
    const data = await Promise.all(this.around([(w + e) / 2, (s + n) / 2]).map((m) => this._read(m).catch(() => null))), hidden = hiddenPlaces();
    return data.flatMap((d) => (d?.elements || []).filter((el) => !el.type).map(asSaid).filter((el) => el.lon >= w && el.lon <= e && el.lat >= s && el.lat <= n && !hidden.has(el.id)));
  }

  /** "Bapu Nagar, Jaipur" for a spot, or ''. */
  async addressOf({ lat, lon }) {
    for (const m of this.around([lon, lat])) {
      const data = await this._read(m).catch(() => null);
      if (data) return inWords(this._areas(data, { lat, lon, plain: '' }));
    }
    return '';
  }
}
