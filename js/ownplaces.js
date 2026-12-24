// Disha's own places for India: files built every week from OpenStreetMap by
// github.com/satyam8h/disha-live-data (places) and served by GitHub Pages. A search loads only the one to
// four small files around the person, so it needs no search server that could be busy.
//
// index.json says which squares have a file for each category ("<level>_<x>_<y>", each level half
// the size of the one before), and which 0.1 degree squares have any place at all (`cover`).
// A file is { p: [[id, lat, lon, tags], ...] }.

import { CONFIG } from './config.js';
import { getJSON, Cache, isAbort, sleep } from './net.js';

const KM_PER_DEG = 111.32;
const HOUR = 3600 * 1000;
const files = new Cache(40, HOUR);
let index = null; // { at, data }

/** Around [lon, lat]: a box [w, s, e, n] that holds the circle of `radius` metres. */
export function boxAround([lon, lat], radius) {
  const dy = radius / 1000 / KM_PER_DEG;
  const dx = dy / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  return [lon - dx, lat - dy, lon + dx, lat + dy];
}

/** The files of a category that touch a box. `have` is a Set of the keys that exist. */
export function keysFor([w, s, e, n], have, { base, levels }) {
  const out = [];
  for (let level = 0; level <= levels; level++) {
    const size = base / 2 ** level;
    for (let x = Math.floor((w + 180) / size); x <= Math.floor((e + 180) / size); x++) {
      for (let y = Math.floor((s + 90) / size); y <= Math.floor((n + 90) / size); y++) {
        const key = `${level}_${x}_${y}`;
        if (have.has(key)) out.push(key);
      }
    }
  }
  return out;
}

/** Is there any place of ours in the 0.1 degree square of this point? Elsewhere we know nothing. */
export function isCovered([lon, lat], cover) {
  const x = Math.floor((lon - cover.west) / cover.step + 1e-9), y = Math.floor((lat - cover.south) / cover.step + 1e-9);
  if (x < 0 || y < 0 || x >= cover.cols || y >= cover.rows) return false;
  const i = y * cover.cols + x;
  return !!(cover.bytes[i >> 3] & (1 << (i & 7)));
}

/** `fresh` goes past the browser's own short-term copy, which can be from before a new build. */
async function loadIndex(signal, fresh) {
  if (!fresh && index && Date.now() - index.at < HOUR) return index.data;
  const data = await getJSON(`${CONFIG.places.data}index.json`, { signal, timeout: 15000, init: fresh ? { cache: 'reload' } : {} });
  if (data?.v !== 1 || !data.leaves || !data.cover || !data.grid) throw new Error('Places: unknown index');
  data.cover.bytes = Uint8Array.from(atob(data.cover.bits), (c) => c.charCodeAt(0));
  data.have = new Map();
  index = { at: Date.now(), data };
  return data;
}

/** Outside the area the data is for. Not a failure: another provider has to answer. */
export class NotCovered extends Error {
  constructor() { super('Places: not covered here'); this.name = 'NotCovered'; this.elsewhere = true; }
}

/**
 * A search around `center` in our own files. Returns `look(radius)`, which gives everything of the
 * category in the box around that circle as Overpass elements. Throws NotCovered outside India.
 */
export async function openOwnPlaces(cat, center, { signal } = {}) {
  // Most of the world needs no download to know that it is not India.
  const [w, s, e, n] = CONFIG.places.area;
  if (center[0] < w || center[0] > e || center[1] < s || center[1] > n) throw new NotCovered();
  const look = async (radius, fresh) => {
    const data = await loadIndex(signal, fresh);
    if (!isCovered(center, data.cover) || data.leaves[cat.id] === undefined) throw new NotCovered();
    if (!data.have.has(cat.id)) data.have.set(cat.id, new Set(data.leaves[cat.id].split(' ')));
    const keys = keysFor(boxAround(center, radius), data.have.get(cat.id), data.grid);
    const lists = await Promise.all(keys.map(async (key) => {
      const path = `${cat.id}/${key}.json`;
      const hit = files.get(path);
      if (hit) return hit;
      const file = await getJSON(CONFIG.places.data + path, { signal, timeout: 15000 });
      if (!Array.isArray(file?.p)) throw new Error('Places: unknown file');
      return files.set(path, file.p);
    }));
    return lists.flat().map(([id, lat, lon, tags]) => ({ type: { n: 'node', w: 'way', r: 'relation' }[id[0]], id: +id.slice(1), lat, lon, tags }));
  };
  return async (radius) => {
    try { return await look(radius); } catch (err) {
      if (signal?.aborted || isAbort(err) || err.elsewhere) throw err;
      // Once more, with a new index: a phone on the move loses a request now and then, and a new
      // build cuts the squares differently.
      await sleep(700, signal);
      return look(radius, true);
    }
  };
}

/**
 * Every place of ours on these map tiles, to keep with a saved map (js/phoneplaces.js).
 * @param clip the tiles, as clipTiles() of offline.js gives them  @param get fetches a file -> ArrayBuffer
 * @returns { built, all: [[id, lat, lon, tags]], cats: { category: [index in `all`] } }, or null outside India
 */
export async function placesOn(clip, { get, signal } = {}) {
  const [w, s, e, n] = CONFIG.places.area;
  const boxes = [...clip].map((t) => tileBox(Math.floor(t / 2 ** 14), t % 2 ** 14)).filter((b) => b[2] > w && b[0] < e && b[3] > s && b[1] < n);
  if (!boxes.length) return null;
  const data = await loadIndex(signal);
  if (!boxes.some((b) => isCovered([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], data.cover))) return null;
  const paths = [];
  for (const [cat, keys] of Object.entries(data.leaves)) {
    const have = new Set(keys.split(' '));
    for (const key of new Set(boxes.flatMap((b) => keysFor(b, have, data.grid)))) paths.push([cat, `${cat}/${key}.json`]);
  }
  const all = [], at = new Map(), cats = Object.fromEntries(Object.keys(data.leaves).map((c) => [c, []]));
  let next = 0;
  const one = async () => {
    while (next < paths.length) {
      const [cat, path] = paths[next++];
      const file = JSON.parse(new TextDecoder().decode(await get(CONFIG.places.data + path)));
      for (const p of file.p) {
        if (!clip.has(tileAt(p[2], p[1]))) continue;
        if (!at.has(p[0])) { at.set(p[0], all.length); all.push(p); }
        cats[cat].push(at.get(p[0]));
      }
    }
  };
  await Promise.all([one(), one(), one(), one()]);
  return { built: data.built, all, cats };
}

const lonAt = (x) => (x / 2 ** 14) * 360 - 180;
const latAt = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** 14))) * 180) / Math.PI;
const tileBox = (x, y) => [lonAt(x), latAt(y + 1), lonAt(x + 1), latAt(y)];
const tileAt = (lon, lat) => { const s = Math.sin((lat * Math.PI) / 180); return Math.floor(((lon + 180) / 360) * 2 ** 14) * 2 ** 14 + Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** 14); };

/** For tests. */
export function forgetOwnPlaces() { index = null; files.map.clear(); }
