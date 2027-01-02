// Closed roads and road works (TomTom, through the relay in tools/traffic). No DOM here: this loads and
// reads the map pieces, puts the two directions of a road together, says how old an alert is, and
// finds the ones on a route.
//
// TomTom marks nearly all of them "probable", many have no end, and some are months old. So nothing in the
// app may say that a road is surely closed, and silence never means that it is open.

import { CONFIG } from './config.js';
import { Cache } from './net.js';
import { cumulative, haversine, snapToRoute, pointAlong, sliceLine } from './geo.js';

/** The kinds that are shown. Jams are left out: the traffic colours show those. */
export const SHOWN = { 1: 'accident', 7: 'lane', 8: 'closed', 9: 'works', 11: 'flood' };
const DAY = 86400e3;
const utf8 = new TextDecoder();

/** All features of a vector tile, as [{ layer, type, tags, lines: [[[lon, lat], ...], ...] }]. */
export function readPiece(b, z, x, y) {
  let p = 0;
  const varint = () => { let v = 0, m = 1, c; do { if (p >= b.length) throw new Error('Not a map tile'); c = b[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; };
  const skip = (w) => { if (w === 0) varint(); else if (w === 2) { const n = varint(); p += n; } else if (w === 5) p += 4; else if (w === 1) p += 8; else throw new Error('Not a map tile'); };
  const text = () => { const n = varint(), s = utf8.decode(b.subarray(p, p + n)); p += n; return s; };
  const zig = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  while (p < b.length) {
    const tag = varint();
    if (tag !== 26) { skip(tag & 7); continue; }
    const end = varint() + p, keys = [], values = [], feats = [];
    let layer = '', extent = 4096;
    while (p < end) {
      const f = varint();
      if (f === 10) layer = text(); else if (f === 26) keys.push(text()); else if (f === 40) extent = varint();
      else if (f === 18) { const n = varint(); feats.push([p, p + n]); p += n; } else if (f === 34) {
        const e = varint() + p;
        let v = null;
        while (p < e) {
          const w = varint();
          if (w === 10) v = text(); else if (w === 21) { v = view.getFloat32(p, true); p += 4; } else if (w === 25) { v = view.getFloat64(p, true); p += 8; }
          else if (w === 48) v = zig(varint()); else if (w === 56) v = !!varint(); else if ((w & 7) === 0) v = varint(); else skip(w & 7);
        }
        values.push(v);
      } else skip(f & 7);
    }
    const n = 2 ** z, lon = (px) => ((x + px / extent) / n) * 360 - 180, lat = (py) => Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / extent)) / n))) * 180 / Math.PI;
    for (const [from, to] of feats) {
      const tags = {}, lines = [];
      let type = 0;
      p = from;
      while (p < to) {
        const f = varint();
        if (f === 18) { const e = varint() + p; while (p < e) { const k = keys[varint()]; tags[k] = values[varint()]; } } else if (f === 24) type = varint(); else if (f === 34) {
          const e = varint() + p;
          let px = 0, py = 0;
          while (p < e) {
            const cmd = varint();
            if ((cmd & 7) === 7) continue;
            for (let i = cmd >> 3; i > 0; i--) { px += zig(varint()); py += zig(varint()); if ((cmd & 7) === 1) lines.push([]); lines.at(-1)?.push([lon(px), lat(py)]); }
          }
        } else skip(f & 7);
      }
      out.push({ layer, type, tags, lines });
    }
    p = end;
  }
  return out;
}

/** The alerts in some map pieces: [{ id, kind, words, lines, until }]. An alert that crosses pieces is one alert. */
export function alertsIn(features) {
  const all = new Map();
  for (const f of features) {
    const kind = SHOWN[f.tags.icon_category ?? f.tags.icon_category_0];
    const lines = f.type === 2 ? f.lines.filter((l) => l.length > 1) : [];
    if (!kind || !lines.length) continue;
    const id = String(f.tags.id || `${kind}:${lines[0][0].map((n) => n.toFixed(5))}`);
    if (all.has(id)) { all.get(id).lines.push(...lines); continue; }
    const until = Date.parse(f.tags.end_date);
    all.set(id, { id, kind, words: f.tags.description ?? f.tags.description_0 ?? '', lines, until: Number.isFinite(until) ? until : null });
  }
  return [...all.values()];
}

/** Two alerts of one kind with swapped ends are the two directions of one road: one sign on the map. `both` says so. */
export function mergeDirections(alerts, near = 40) {
  const ends = (a) => [a.lines[0][0], a.lines.at(-1).at(-1)];
  const close = (p, q) => haversine(p[1], p[0], q[1], q[0]) <= near;
  const out = [];
  for (const a of alerts) {
    const [s, e] = ends(a);
    const twin = out.find((o) => { if (o.kind !== a.kind || o.both) return false; const [os, oe] = ends(o); return close(s, oe) && close(e, os); });
    if (twin) Object.assign(twin, { both: true, ids: [...twin.ids, a.id], back: a.lines }); else out.push({ ...a, ids: [a.id], both: false });
  }
  return out;
}

/** How old an alert is: { days, old }. After two weeks with no end given it is called old, and worded with more doubt. */
export function ageOf(start, { until = null, now = Date.now() } = {}) {
  const at = typeof start === 'number' ? start : Date.parse(start);
  if (!Number.isFinite(at) || at > now + 36e5) return null;
  const days = Math.max(0, Math.floor((now - at) / DAY));
  return { days, old: days >= 14 && !(until > now) };
}

/** The map pieces a road goes through, in driving order, as [[x, y], ...]; not more than `most`. */
export function piecesAlong(coords, z, most = 40) {
  const n = 2 ** z, seen = new Set(), out = [];
  const add = (lon, lat) => {
    const x = Math.floor(((lon + 180) / 360) * n), s = Math.sin(lat * Math.PI / 180), y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n), k = `${x}_${y}`;
    if (!seen.has(k)) { seen.add(k); out.push([x, y]); }
  };
  for (let i = 0; i + 1 < coords.length && out.length < most; i++) {
    const [a, b] = coords[i], [c, d] = coords[i + 1], parts = Math.max(1, Math.ceil(Math.max(Math.abs(c - a), Math.abs(d - b)) / (360 / n / 8)));
    for (let k = 0; k <= parts && out.length < most; k++) add(a + ((c - a) * k) / parts, b + ((d - b) * k) / parts);
  }
  return out;
}

/**
 * The alerts that lie along a route, in driving order: [{ alert, from, to }] in metres. One only counts when its
 * road and the route run together, in the same direction: crossing a closed road is fine, and so is the other side.
 */
export function onWay(coords, alerts, { near = 18, least = 25 } = {}) {
  if (coords.length < 2) return [];
  const cum = cumulative(coords), out = [];
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const inside = ([x, y]) => x > w - 0.001 && x < e + 0.001 && y > s - 0.001 && y < n + 0.001;
  for (const a of alerts) {
    let best = null;
    for (const line of [...a.lines, ...(a.back || [])]) {
      if (!line.some(inside)) continue;
      const c = cumulative(line), long = c.at(-1), steps = Math.max(4, Math.ceil(long / 30)), step = Math.max(8, long / steps);
      let run = null, i = 0;
      for (let k = 0; k <= steps; k++) {
        const d = (long * k) / steps;
        while (i < line.length - 2 && c[i + 1] < d) i++;
        const t = c[i + 1] > c[i] ? Math.min(1, (d - c[i]) / (c[i + 1] - c[i])) : 0;
        const at = snapToRoute(coords, cum, line[i][1] + (line[i + 1][1] - line[i][1]) * t, line[i][0] + (line[i + 1][0] - line[i][0]) * t);
        if (at.dist > near || (run && (at.along < run.to - 5 || at.along > run.to + step * 3))) { run = at.dist > near ? null : { from: at.along, to: at.along }; continue; }
        if (run) run.to = Math.max(run.to, at.along); else run = { from: at.along, to: at.along };
        if (run.to - run.from >= Math.min(least, long * 0.6) && (!best || run.to - run.from > best.to - best.from)) best = { from: run.from, to: run.to };
      }
    }
    if (best) out.push({ alert: a, from: best.from, to: best.to });
  }
  return out.sort((p, q) => p.from - q.from);
}

const PAUSE_MS = 15 * 60 * 1000;  // how long the relay is left alone after it refused
const KEEP_MS = 5 * 60 * 1000;    // how long a map piece is used again: the free pieces are shared by everyone

/** Loads the alerts. One for the whole app, so that a refusal is remembered and no piece is loaded twice. */
export class Closures {
  constructor({ tiles = CONFIG.traffic.alerts, detail = CONFIG.traffic.alert, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now() } = {}) {
    Object.assign(this, { tiles, detail, fetch, now });
    this.until = 0;
    this.pieces = new Cache(80, KEEP_MS);
    this.starts = new Cache(40, 30 * 60 * 1000);
  }

  get paused() { return this.now() < this.until; }

  async _get(url, signal) {
    if (this.paused) throw new Error('Closed roads: paused');
    const res = await this.fetch(url, { signal: signal || AbortSignal.timeout?.(12000) });
    if ([401, 403, 404, 429].includes(res.status)) this.until = this.now() + PAUSE_MS;
    if (!res.ok) throw Object.assign(new Error(`Closed roads: ${res.status}`), { status: res.status });
    return res;
  }

  async _piece(z, x, y, signal) {
    const key = `${z}/${x}/${y}`, known = this.pieces.get(key);
    if (known) return known;
    const res = await this._get(this.tiles.replace('{z}', z).replace('{x}', x).replace('{y}', y), signal);
    return this.pieces.set(key, readPiece(new Uint8Array(await res.arrayBuffer()), z, x, y));
  }

  /** The alerts in these pieces, or null when none of them could be loaded. Throws only when stopped. */
  async _all(z, list, signal) {
    const got = await Promise.allSettled(list.map(([x, y]) => this._piece(z, x, y, signal)));
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const ok = got.filter((g) => g.status === 'fulfilled');
    return ok.length || !list.length ? mergeDirections(alertsIn(ok.flatMap((g) => g.value))) : null;
  }

  /** What is on this part of the map: bbox [west, south, east, north]. */
  inView(bbox, zoom, signal) {
    const z = zoom < 12 ? 11 : 12, n = 2 ** z;
    const X = (lon) => Math.floor(((lon + 180) / 360) * n), Y = (lat) => { const s = Math.sin(lat * Math.PI / 180); return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n); };
    const [x0, x1, y0, y1] = [X(bbox[0]), X(bbox[2]), Y(bbox[3]), Y(bbox[1])], list = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([x, y]);
    const far = ([x, y]) => Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2);
    return this._all(z, list.sort((a, b) => far(a) - far(b)).slice(0, 12), signal);
  }

  /** What is on a road, in driving order. Of a very long one only the first part is looked at: the rest is done on the way. */
  async along(coords, signal) {
    const all = await this._all(11, piecesAlong(coords, 11, 24), signal);
    return all && onWay(coords, all);
  }

  /** Since when, until when and between which places: asked for only when somebody taps an alert. Null when it isn't known. */
  async about(id) {
    const known = this.starts.get(id);
    if (known) return known;
    try {
      const p = (await (await this._get(this.detail.replace('{id}', encodeURIComponent(id)))).json())?.incidents?.[0]?.properties;
      return p ? this.starts.set(id, { start: p.startTime || null, until: Date.parse(p.endTime) || null, from: p.from || '', to: p.to || '' }) : null;
    } catch (e) { console.info(e.message); return null; }
  }
}

const AHEAD = 40000, REFILL = 15000, RETRY_MS = 60000;

/** The closed roads and road works ahead on a drive, in the same shape as RoadAlerts (js/roadalerts.js). */
export class WayWatch {
  constructor(route, closures, { now = () => Date.now() } = {}) {
    Object.assign(this, { route, closures, now });
    this.list = [];
    this.known = 0;
    this.spoken = new Set();
    this.busy = false;
    this.wait = 0;
  }

  async fill(along) {
    const { coords, cum } = this.route, total = cum[cum.length - 1];
    if (this.busy || this.now() < this.wait || this.known >= total || this.known - along > REFILL) return;
    this.busy = true;
    const from = Math.max(this.known - 200, along, 0), to = Math.min(total, Math.max(from, along) + AHEAD);
    try {
      const found = await this.closures.along(sliceLine(coords, cum, from, to));
      if (!found) { this.wait = this.now() + RETRY_MS; return; }
      for (const f of found) if (!this.list.some((o) => o.ref.ids.some((id) => f.alert.ids.includes(id)))) this.list.push({ ref: f.alert, kind: f.alert.kind, along: f.from + from, end: f.to + from });
      this.known = to;
    } catch (e) { this.wait = this.now() + RETRY_MS; console.info(e.message); } finally { this.busy = false; }
  }

  /** The next one worth saying: a closed road early enough to turn off, road works just before them. */
  next(along, speed) {
    const v = Number.isFinite(speed) ? speed : 0;
    const lead = (k) => (k === 'closed' || k === 'flood' ? Math.min(3000, Math.max(1000, v * 90)) : Math.min(700, Math.max(250, v * 20)));
    const h = this.list.filter((o) => o.end > along - 5 && o.along - along <= lead(o.kind)).sort((a, b) => a.along - b.along)[0];
    return h ? { ref: h, kind: h.kind, count: 1, dist: Math.max(0, h.along - along), say: !this.spoken.has(h) } : null;
  }

  said(a) { this.spoken.add(a.ref); }
}

/** The words to speak, in English and Hindi. Other voices stay silent: null. */
export function spokenClosure({ kind, dist }, lang, units = 'metric') {
  const l = String(lang).toLowerCase(), km = dist >= 950, n = km ? Math.round(dist / 1000) : Math.round(dist / 50) * 50;
  const bare = dist < 60 || units === 'imperial';
  if (l.startsWith('en')) {
    const what = { closed: 'The road may be closed', works: 'Road works', lane: 'A lane may be closed', flood: 'The road may be flooded', accident: 'An accident is reported' }[kind];
    return bare ? `${what} ahead.` : `${what} in ${n} ${km ? (n === 1 ? 'kilometer' : 'kilometers') : 'meters'}.`;
  }
  if (l.startsWith('hi')) {
    const what = { closed: 'सड़क बंद हो सकती है', works: 'सड़क का काम चल रहा है', lane: 'एक लेन बंद हो सकती है', flood: 'सड़क पर पानी भरा हो सकता है', accident: 'दुर्घटना की सूचना है' }[kind];
    return bare ? `आगे ${what}।` : `${n} ${km ? 'किलोमीटर' : 'मीटर'} आगे ${what}।`;
  }
  return null;
}

/** A tap on "Find a way around", for planWithChoices(): stay off all of this part of the route, not only its middle. */
export function stayOff(route, { from, to }) {
  const at = (d) => { const [lon, lat] = pointAlong(route.coords, route.cum, d).coord; return { lat, lon }; };
  const long = to - from, n = long < 80 ? 1 : Math.min(8, Math.ceil(long / 120) + 1);
  const pins = n === 1 ? [at((from + to) / 2)] : Array.from({ length: n }, (_, i) => at(from + 25 + ((long - 50) * i) / (n - 1)));
  return { kind: 'block', ...at((from + to) / 2), pins, label: '', closed: true };
}

/** The middle of an alert's line, for its sign on the map. */
export function signAt(alert) {
  const line = alert.lines.reduce((a, b) => (b.length > a.length ? b : a)), cum = cumulative(line);
  return pointAlong(line, cum, cum[cum.length - 1] / 2).coord;
}
