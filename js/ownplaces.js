// Disha's own places for India: files built every week from OpenStreetMap by
// github.com/satyam8h/disha-live-data (places) and served by GitHub Pages. A search loads only the one to
// four small files around the person, so it needs no search server that could be busy.
//
// index.json says which squares have a file for each category ("<level>_<x>_<y>", each level half
// the size of the one before), and which 0.1 degree squares have any place at all (`cover`).
// A file is { p: [[id, lat, lon, tags], ...] }.

import { CONFIG } from './config.js';
import { getJSON, Cache, isAbort, sleep } from './net.js';
import { boxAround, keysFor, isCovered } from './squares.js';
import { moreOf, mergePlaces, morePaths, toElement } from './moreplaces.js';
import { CATEGORIES, inCategory } from './kinds.js';

export { boxAround, keysFor };

const HOUR = 3600 * 1000;
const files = new Cache(40, HOUR);
let index = null; // { at, data }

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
  const extra = (radius) => moreOf(cat, center, radius, signal); // (null when there is nothing, or it can't be had)
  const look = async (radius, fresh) => {
    const asked = extra(radius);
    asked.catch(() => {}); // (stopped; the line below may be faster to say so)
    const data = await loadIndex(signal, fresh), more = await asked;
    if (!isCovered(center, data.cover) || data.leaves[cat.id] === undefined) {
      if (more) return mergePlaces([], more); // a category that only the other lists have
      throw new NotCovered();
    }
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
    return mergePlaces(lists.flat().map(toElement), more);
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
  await addMore(boxes, clip, { get, signal, all, at, cats });
  return { built: data.built, all, cats };
}

/** The other lists' places for a saved map. A website is no use without internet, and it is a third of their size. */
async function addMore(boxes, clip, { get, signal, all, at, cats }) {
  try {
    for (const url of await morePaths(boxes)) {
      const file = JSON.parse(new TextDecoder().decode(await get(url)));
      for (const [id, fix] of Object.entries(file.m || {})) if (at.has(id)) { const p = all[at.get(id)]; all[at.get(id)] = [...p.slice(0, 3), { ...fix, ...p[3] }]; }
      for (const [id, lat, lon, { website, ...tags }, spot, source] of file.p) {
        if (!clip.has(tileAt(lon, lat)) || at.has(id)) continue;
        at.set(id, all.length);
        for (const c of CATEGORIES) if (inCategory(c, tags)) (cats[c.id] ||= []).push(all.length);
        all.push([id, lat, lon, tags, spot, source]);
      }
    }
  } catch (e) { if (signal?.aborted || /quota/i.test(`${e.name} ${e.message}`)) throw e; console.info('Offline maps: without more places', e.message); }
}

const lonAt = (x) => (x / 2 ** 14) * 360 - 180;
const latAt = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** 14))) * 180) / Math.PI;
const tileBox = (x, y) => [lonAt(x), latAt(y + 1), lonAt(x + 1), latAt(y)];
const tileAt = (lon, lat) => { const s = Math.sin((lat * Math.PI) / 180); return Math.floor(((lon + 180) / 360) * 2 ** 14) * 2 ** 14 + Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** 14); };

/** For tests. */
export function forgetOwnPlaces() { index = null; files.map.clear(); }
