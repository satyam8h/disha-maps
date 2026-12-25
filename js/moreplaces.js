// More places for some states of India (states/README.md of disha-live-data says which), beside those of
// OpenStreetMap in ownplaces.js. They come from open lists: Overture Maps and a government survey of village
// facilities. Built by github.com/satyam8h/disha-live-data (states). Many of them are not exactly where they
// are drawn, so each one says how sure its spot is:
//
//   [id, lat, lon, tags, spot, source]
//   spot    0 exact   1 from the government's survey   2 approximate
//   source  o Overture   g the survey   og both
//
// Files are packed (gzip), because all of India would not fit on GitHub Pages otherwise. They are in squares, as in ownplaces.js: one set for each category, and `all`, cut finer, which holds every
// place for the map and for names. `m` in a file has the phone numbers and websites that places of
// OpenStreetMap lack: { "n123": { phone, website } }. The tag name:latn is a name in English letters, made by a rule
// from Bengali, Marathi or Hindi: only to search by, never shown.
//
// They are an extra. Whatever goes wrong with them, the app goes on with the places of OpenStreetMap.

import { CONFIG } from './config.js';
import { getJSON, Cache, isAbort, canUnpack, unpackJSON } from './net.js';
import { haversine } from './geo.js';
import { boxAround, keysFor, isCovered } from './squares.js';
import { hiddenPlaces } from './storage.js';

const HOUR = 3600 * 1000;
const files = new Cache(60, HOUR);
let index = null; // { at, wait: a promise of the index or null }

const OSM = { n: 'node', w: 'way', r: 'relation' };
/** A place as it is in our files -> an element, as Overpass gives them. One of ours alone has no `type`. */
export function toElement([id, lat, lon, tags, spot, source]) {
  return OSM[id[0]] ? { type: OSM[id[0]], id: +id.slice(1), lat, lon, tags } : { type: null, id, lat, lon, tags, spot, src: source };
}
export const isMoreId = (id) => /^(o[0-9a-f]{32}|g[a-z]{1,2}\d+)$/.test(id || '');

/** The index, or null when there is none to be had (then it is asked for again after a few minutes). */
async function loadIndex() {
  if (index && Date.now() - index.at < (index.none ? HOUR / 12 : HOUR)) return index.wait;
  if (!canUnpack()) return null;
  const mine = index = { at: Date.now() };
  mine.wait = getJSON(`${CONFIG.places.more}index.json`, { timeout: 12000 }).then((data) => {
    if (data?.v !== 2 || !data.leaves || !data.cover || !data.grid) throw new Error('unknown index');
    data.cover.bytes = Uint8Array.from(atob(data.cover.bits), (c) => c.charCodeAt(0));
    data.have = Object.fromEntries(Object.entries(data.leaves).map(([c, keys]) => [c, new Set(keys.split(' '))]));
    return data;
  }).catch((e) => { mine.none = true; console.info('More places:', e.message); return null; });
  return mine.wait;
}

async function load(path, signal) {
  const hit = files.get(path);
  if (hit) return hit;
  const file = await getJSON(`${CONFIG.places.more}${path}.gz`, { signal, timeout: 15000, read: async (res) => unpackJSON(await res.arrayBuffer()) });
  if (!Array.isArray(file?.p)) throw new Error('More places: unknown file');
  return files.set(path, file);
}

const inArea = ([w, s, e, n], [aw, as, ae, an] = CONFIG.places.area) => e > aw && w < ae && n > as && s < an;
const join = (list) => ({ rows: list.flatMap((f) => f.p), fixes: Object.assign({}, ...list.map((f) => f.m)) });
const shown = (rows) => { const hidden = hiddenPlaces(); return hidden.size ? rows.filter((r) => !hidden.has(r[0])) : rows; };

/** Everything of a category in the squares that touch a box -> { rows, fixes }, or null where we have nothing. */
export async function moreOf(cat, center, radius, signal) {
  const data = inArea([...center, ...center]) ? await loadIndex() : null;
  if (!data?.have[cat.id] || !isCovered(center, data.cover)) return null;
  try {
    const got = join(await Promise.all(keysFor(boxAround(center, radius), data.have[cat.id], data.grid).map((k) => load(`${cat.id}/${k}.json`, signal))));
    return { ...got, rows: shown(got.rows) };
  } catch (e) { if (signal?.aborted || isAbort(e)) throw e; return null; }
}

// "SBI Bank" and "S.B.I. bank" are one name
export const bare = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Places of OpenStreetMap (elements) with ours: what they lack is filled in, and one that is in both is there once. */
export function mergePlaces(elements, more) {
  if (!more) return elements;
  const out = elements.map((el) => { const fix = more.fixes[`${el.type[0]}${el.id}`]; return fix ? { ...el, tags: { ...fix, ...el.tags } } : el; });
  const names = new Map();
  for (const el of elements) for (const n of new Set([el.tags.name, el.tags['name:en']].map(bare))) if (n) names.set(n, [...(names.get(n) || []), el]);
  for (const r of more.rows) if (!(names.get(bare(r[3].name)) || []).some((el) => haversine(el.lat, el.lon, r[1], r[2]) < 250)) out.push(toElement(r));
  return out;
}

/** Every place of ours in a box [w, s, e, n], as elements: for the map. */
export async function placesIn(box, { signal, max = 9 } = {}) {
  const data = inArea(box) ? await loadIndex() : null;
  if (!data?.have.all) return [];
  const keys = keysFor(box, data.have.all, data.all);
  if (keys.length > max) return []; // too much ground: nobody could read it on a map either
  const { rows } = join(await Promise.all(keys.map((k) => load(`all/${k}.json`, signal))));
  return shown(rows).filter(([, lat, lon]) => lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3]).map(toElement);
}

/** One place again, by its id: from a link, or from the list of saved places. */
export async function findPlace(id, { lat, lon }, { signal } = {}) {
  const data = isMoreId(id) ? await loadIndex() : null;
  for (const k of data ? keysFor(boxAround([lon, lat], 5), data.have.all, data.all) : []) {
    const row = (await load(`all/${k}.json`, signal)).p.find((r) => r[0] === id);
    if (row) return toElement(row);
  }
  return null;
}

/** The phone number and website that we have for a place of OpenStreetMap ("n123"), or {}. Never an error. */
export async function contactsOf({ id, lat, lon }, { signal } = {}) {
  try {
    const data = inArea([lon, lat, lon, lat]) ? await loadIndex() : null;
    for (const k of data?.have.all ? keysFor([lon, lat, lon, lat], data.have.all, data.all) : []) { const fix = (await load(`all/${k}.json`, signal)).m?.[id]; if (fix) return fix; }
  } catch { /* an extra */ }
  return {};
}

const words = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[.'’]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
// what people type, and how the name is written
const LONG = { sbi: 'state bank of india', pnb: 'punjab national bank', bob: 'bank of baroda', boi: 'bank of india', ubi: 'union bank of india', cbi: 'central bank of india', lic: 'life insurance corporation', iocl: 'indian oil', bpcl: 'bharat petroleum', hpcl: 'hindustan petroleum', dps: 'delhi public school', kv: 'kendriya vidyalaya', phc: 'primary health centre' };
const SEARCH = { files: 16, reach: 25000 }; // how many files are read for a name, and how far away they may be

/** Places near [lat, lon] whose name has every word of the text, best first, as elements. Only near: there is no list of all names. */
export async function findNames(text, { lat, lon, limit = 6, signal } = {}) {
  const q = words(text);
  if (q.join('').length < 3 || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  const data = inArea([lon, lat, lon, lat]) ? await loadIndex() : null;
  if (!data?.have.all) return [];
  const away = (k) => { // how far the nearest edge of a square is
    const [level, x, y] = k.split('_').map(Number), size = data.all.base / 2 ** level, w = x * size - 180, s = y * size - 90;
    return haversine(lat, lon, Math.min(s + size, Math.max(s, lat)), Math.min(w + size, Math.max(w, lon)));
  };
  const near = keysFor(boxAround([lon, lat], SEARCH.reach), data.have.all, data.all).map((k) => [away(k), k]).sort((a, b) => a[0] - b[0]).slice(0, SEARCH.files);
  const got = (await Promise.allSettled(near.map(([, k]) => load(`all/${k}.json`, signal)))).filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (signal?.aborted) throw signal.reason;
  const hits = [], ways = q.some((w) => LONG[w]) ? [q, q.flatMap((w) => (LONG[w] || w).split(' '))] : [q];
  for (const row of shown(join(got).rows)) {
    let have, q;
    for (const list of [row[3].name, row[3]['name:hi'], row[3]['name:latn']].filter(Boolean).map(words)) for (const way of ways) if (!have && way.every((w) => list.some((x) => x.startsWith(w)))) { have = list; q = way; }
    if (!have) continue;
    const m = haversine(lat, lon, row[1], row[2]);
    const whole = q.every((w) => have.includes(w)); // "dav" is the DAV school before it is "Davaindia Pharmacy"
    hits.push({ row, m, score: (have.join(' ') === q.join(' ') ? 0 : have.join(' ').startsWith(q.join(' ')) ? 1 : 2) + (whole ? 0 : 4) + Math.log2(1 + m / 1000) });
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, limit).map((h) => toElement(h.row));
}

/** For a saved map (ownplaces.js, placesOn): the paths of the files that touch these boxes. */
export async function morePaths(boxes) {
  const data = await loadIndex();
  return data?.have.all ? [...new Set(boxes.flatMap((b) => keysFor(b, data.have.all, data.all)))].map((k) => `${CONFIG.places.more}all/${k}.json.gz`) : [];
}

/** For tests. */
export function forgetMorePlaces() { index = null; files.map.clear(); }
