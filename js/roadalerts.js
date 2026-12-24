// Heads-ups on a drive: railway crossings, toll plazas, speed breakers and rumble strips ahead, and the
// speed limit here. No DOM and no speech: ui/nav.js shows and says what this finds.
//
// The points are small files for India, built every week from OpenStreetMap by
// github.com/satyam8h/disha-live-data (places/alerts.mjs). Only the squares the next part of the route
// goes through are loaded. Mappers have not put every speed breaker on the map, so silence never means
// that the road is clear, and nothing in the app may say so.

import { CONFIG } from './config.js';
import { getJSON, Cache } from './net.js';
import { cumulative, pointAlong, snapToRoute } from './geo.js';

const HOUR = 3600 * 1000;
const AHEAD = 60000;      // metres of road to know about in advance
const REFILL = 25000;     // ask for more when less than this is left
const RETRY_MS = 60000;   // after a failure
const CELL = 0.005;       // degrees, about 550 m: to look only at points near the road
const files = new Cache(60, HOUR);
let index = null; // { at, base, squares: Set, size }

/**
 * What each kind means on the road.
 * near: how far (metres) from the route's line it may be. The points sit on the road itself, except toll
 *   booths, which are often drawn lane by lane.
 * gap: points closer together than this are one thing to a driver (two tracks, a row of booths).
 * lead: seconds ahead to speak, and the least and most metres.
 */
export const KINDS = {
  x: { id: 'crossing', near: 8, gap: 150, lead: [14, 150, 500], modes: ['drive', 'moto'] },
  t: { id: 'toll', near: 30, gap: 400, lead: [35, 500, 1000], modes: ['drive'] },
  b: { id: 'breaker', near: 8, gap: 120, lead: [9, 70, 250], modes: ['drive', 'moto'] },
  r: { id: 'rumble', near: 8, gap: 200, lead: [9, 70, 250], modes: ['drive', 'moto'] },
};

/** The squares ("x_y") that a stretch of road goes through. */
export function squaresOf(coords, size) {
  const out = new Set();
  walk(coords, size / 4, ([lon, lat]) => out.add(`${Math.floor(lon / size)}_${Math.floor(lat / size)}`));
  return [...out];
}

/** Calls fn(point, segment index) along a line, never more than `step` degrees apart. */
function walk(coords, step, fn) {
  for (let i = 0; i + 1 < coords.length; i++) {
    const [x1, y1] = coords[i], [x2, y2] = coords[i + 1];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / step));
    for (let k = 0; k <= n; k++) fn([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n], i);
  }
}

/**
 * Which points lie on the route, and where: [{ kind, along, count }], in driving order.
 * points: { x: [lat, lon, ...], t, b, r } in 1/100000 degree. `at`: the metres where `coords` starts.
 */
export function onRoute(coords, points, { mode = 'drive', at = 0 } = {}) {
  const cum = cumulative(coords);
  const near = new Map(); // cell -> the segments that pass it
  walk(coords, CELL / 2, ([lon, lat], i) => {
    const key = `${Math.floor(lon / CELL)}_${Math.floor(lat / CELL)}`;
    if (!near.has(key)) near.set(key, new Set());
    near.get(key).add(i);
  });
  const hits = [];
  for (const [k, kind] of Object.entries(KINDS)) {
    if (!kind.modes.includes(mode)) continue;
    const found = [];
    const list = points[k] || [];
    for (let p = 0; p < list.length; p += 2) {
      const lat = list[p] / 1e5, lon = list[p + 1] / 1e5;
      const cx = Math.floor(lon / CELL), cy = Math.floor(lat / CELL);
      const segs = new Set();
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of near.get(`${cx + dx}_${cy + dy}`) || []) segs.add(i);
      for (const i of segs) { // (a road can pass the same point twice)
        const s = snapToRoute(coords, cum, lat, lon, i, i + 1);
        if (s.dist <= kind.near) found.push(s.along);
      }
    }
    found.sort((a, b) => a - b);
    let last = null;
    for (const along of found) {
      if (last && along - last.end <= kind.gap) { if (along - last.end > 5) last.count++; last.end = along; continue; }
      last = { kind: kind.id, along, end: along, count: 1 };
      hits.push(last);
    }
  }
  hits.sort((a, b) => a.along - b.along);
  // Rumble strips just before a crossing, a toll or a breaker belong to it.
  return hits.filter((h, i) => h.kind !== 'rumble' || !hits.some((o, j) => j !== i && o.kind !== 'rumble' && o.along > h.along - 60 && o.along - h.end < 300))
    .map(({ kind, along, end, count }) => ({ kind, along: along + at, end: end + at, count }));
}

/** How long before `kind` a driver at `speed` (m/s) wants to know, in metres. */
export function leadOf(kind, speed) {
  const [sec, least, most] = Object.values(KINDS).find((k) => k.id === kind).lead;
  return Math.min(most, Math.max(least, (Number.isFinite(speed) ? speed : 0) * sec));
}

/** A file from the internet, or else the copy that was saved with a trip (js/offline.js). */
async function load(url) {
  try { return await getJSON(url, { timeout: 12000 }); } catch (e) {
    const saved = await globalThis.caches?.match(url).catch(() => null);
    if (saved) return saved.json();
    throw e;
  }
}

async function loadIndex() {
  if (index && Date.now() - index.at < HOUR) return index;
  let error;
  for (const base of CONFIG.alerts.data) {
    try {
      const d = await load(`${base}index.json`);
      if (d?.v !== 1 || !(d.size > 0) || typeof d.squares !== 'string') throw new Error('Road alerts: unknown index');
      return (index = { at: Date.now(), base, size: d.size, squares: new Set(d.squares.split(' ')) });
    } catch (e) { error = e; }
  }
  throw error;
}

/** The addresses of the files that loadPoints() needs for a road, to save them for a trip without internet. */
export async function pointFiles(coords) {
  const { base, size, squares } = await loadIndex();
  return [`${base}index.json`, ...squaresOf(coords, size).filter((k) => squares.has(k)).map((k) => `${base}${k}.json`)];
}

/** All points in the squares of a stretch of road, as { x, t, b, r }. */
export async function loadPoints(coords) {
  const { base, size, squares } = await loadIndex();
  const lists = await Promise.all(squaresOf(coords, size).filter((k) => squares.has(k)).map(async (key) => {
    const hit = files.get(key);
    return hit || files.set(key, await load(`${base}${key}.json`));
  }));
  const out = {};
  for (const k of Object.keys(KINDS)) out[k] = lists.flatMap((f) => (Array.isArray(f?.[k]) ? f[k] : []));
  return out;
}

const inArea = ([lon, lat]) => { const [w, s, e, n] = CONFIG.places.area; return lon >= w && lon <= e && lat >= s && lat <= n; };

/** The things ahead on one route. Feed it the progress; it loads what comes next by itself. */
export class RoadAlerts {
  constructor(route, { mode = 'drive', load = loadPoints, now = () => Date.now() } = {}) {
    Object.assign(this, { route, mode, load, now });
    this.on = mode === 'drive' || mode === 'moto';
    this.list = [];
    this.known = 0;   // metres of the route looked at so far
    this.spoken = new Set();
    this.busy = false;
    this.wait = 0;
    this.quietTo = -1;
  }

  /** Loads the next stretch when it is due. Never throws: without the points a drive goes on as before. */
  async fill(along) {
    const { coords, cum } = this.route;
    const total = cum[cum.length - 1];
    if (!this.on || this.busy || this.now() < this.wait || this.known >= total || this.known - along > REFILL) return;
    this.busy = true;
    const from = Math.max(this.known, along - 200, 0), to = Math.min(total, Math.max(from, along) + AHEAD);
    try {
      const a = pointAlong(coords, cum, from), b = pointAlong(coords, cum, to);
      const part = [a.coord, ...coords.slice(a.idx + 1, b.idx + 1), b.coord];
      if (part.some(inArea)) {
        const found = onRoute(part, await this.load(part), { mode: this.mode, at: from });
        // (a group of points cut by the end of the last stretch is not said twice)
        for (const h of found) if (!this.list.some((o) => o.kind === h.kind && h.along - o.end < 150)) this.list.push(h);
      }
      this.known = to;
    } catch (e) {
      this.wait = this.now() + RETRY_MS;
      console.info('Road alerts:', e.message);
    } finally { this.busy = false; }
  }

  /**
   * The next thing to show at this point of the drive, or null: { kind, count, dist, say }. `say` is true
   * until said() is called for it, unless it comes right after another of its kind (a street full of
   * speed breakers is shown each time, but spoken about once).
   */
  next(along, speed) {
    const h = this.list.find((o) => o.end > along - 5 && o.along - along <= leadOf(o.kind, speed));
    if (!h) return null;
    const quiet = h.kind === 'breaker' && !this.spoken.has(h) && h.along < this.quietTo;
    if (quiet) this.quietTo = Math.max(this.quietTo, h.end + 400);
    return { ref: h, kind: h.kind, count: h.count, dist: Math.max(0, h.along - along), say: !this.spoken.has(h) && !quiet && h.along - along > 25 };
  }

  said(a) {
    this.spoken.add(a.ref);
    if (a.kind === 'breaker') this.quietTo = Math.max(this.quietTo, a.ref.end + 400);
  }
}

/** The words for an alert, for voices in English and Hindi. Other voices stay silent: null. */
export function spokenAlert({ kind, count, dist }, lang, units = 'metric') {
  const l = String(lang).toLowerCase();
  const many = count > 1;
  const m = dist < 100 ? Math.round(dist / 10) * 10 : dist < 950 ? Math.round(dist / 50) * 50 : 0;
  if (l.startsWith('en')) {
    const what = { crossing: 'Railway crossing', toll: 'Toll plaza', breaker: many ? 'Speed breakers' : 'Speed breaker', rumble: 'Rumble strips' }[kind];
    if (dist < 60 || units === 'imperial') return `${what} ahead.`;
    return `${what} in ${m ? `${m} meters` : 'one kilometer'}.`;
  }
  if (l.startsWith('hi')) {
    const what = { crossing: 'रेलवे फाटक', toll: 'टोल प्लाज़ा', breaker: many ? 'कई स्पीड ब्रेकर' : 'स्पीड ब्रेकर', rumble: 'रंबल स्ट्रिप' }[kind];
    if (dist < 60 || units === 'imperial') return `आगे ${what} है।`;
    return `${m ? `${m} मीटर` : 'एक किलोमीटर'} आगे ${what} है।`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Speed limits (from TomTom, with the live times: js/livetimes.js)

/** The limit at this point of a route in km/h, or null when it is not known. */
export function limitAt(route, along) {
  const l = (route.limits || []).find((s) => along >= s.from && along < s.to);
  return l ? l.kmh : null;
}

/** Is this speed (m/s) over the limit? GPS is off by a little, so not before 4 km/h more. */
export const isOver = (speed, kmh) => Number.isFinite(speed) && kmh > 0 && speed * 3.6 >= kmh + 4;

/** For tests. */
export function forgetRoadAlerts() { index = null; files.map.clear(); }
