// Disha Live: loading the camera catalogue. index.json says which 4° squares have cameras; a
// square's file is fetched only when the map shows it, and kept in memory for the session (the
// oldest squares are dropped past a limit). A new catalogue build drops what was kept.

import { CONFIG } from '../config.js';
import { cellKey, cellsForBBox } from './data.js';

const MAX_TILES = 40;
const INDEX_FRESH_MS = 15 * 60 * 1000;

const httpsOrEmpty = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '');

/** The catalogue is ours, but the app still checks each camera before drawing it. */
export function cleanCamera(c) {
  if (!c || typeof c.id !== 'string' || !Number.isFinite(c.lat) || !Number.isFinite(c.lon) || !c.name) return null;
  const views = (Array.isArray(c.views) ? c.views : []).map((v) => {
    const out = { label: typeof v.label === 'string' ? v.label : '' };
    for (const k of ['img', 'vid', 'hls']) { const u = httpsOrEmpty(v[k]); if (u) out[k] = u; }
    if (v.yt && (/^[\w-]{11}$/.test(v.yt.v || '') || /^UC[\w-]{22}$/.test(v.yt.c || ''))) out.yt = v.yt.v ? { v: v.yt.v } : { c: v.yt.c };
    return out;
  }).filter((v) => v.img || v.vid || v.hls || v.yt);
  const page = httpsOrEmpty(c.page);
  if (!views.length && !page) return null;
  return { ...c, views, page, kind: ['live', 'clip', 'photo', 'page'].includes(c.kind) ? c.kind : 'photo' };
}

export class Catalog {
  constructor({ base = CONFIG.live.data, fetchFn } = {}) {
    this.base = base.endsWith('/') ? base : `${base}/`;
    this.fetch = fetchFn || ((...a) => fetch(...a));
    this.index = null;
    this.indexAt = 0;
    this.tiles = new Map(); // key -> { at, cams } | Promise
    this.byId = new Map();
    this._indexP = null;
    this.world = null;  // the streams outside India, once asked for
    this.worldAt = 0;
    this._worldP = null;
  }

  async loadIndex({ force = false } = {}) {
    if (this.index && !force && Date.now() - this.indexAt < INDEX_FRESH_MS) return this.index;
    if (this._indexP) return this._indexP;
    this._indexP = (async () => {
      const res = await this.fetch(`${this.base}index.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (j.version !== 1 || !j.cells || typeof j.cells !== 'object') throw new Error('unknown catalogue format');
      if (this.index && this.index.build !== j.build) { this.tiles.clear(); this.byId.clear(); }
      this.index = j;
      this.indexAt = Date.now();
      return j;
    })();
    try { return await this._indexP; } finally { this._indexP = null; }
  }

  get ready() { return !!this.index; }
  hasCell(key) { return !!(this.index && this.index.cells[key]); }
  source(id) { return (this.index && this.index.sources && this.index.sources[id]) || null; }
  get total() { return this.index ? this.index.total || 0 : 0; }
  get generated() { return this.index ? Date.parse(this.index.generated) || null : null; }

  /** The cameras in one square. */
  tile(key) {
    const hit = this.tiles.get(key);
    if (hit) return hit instanceof Promise ? hit : Promise.resolve(hit.cams);
    const p = (async () => {
      const res = await this.fetch(`${this.base}tiles/${key}.json?b=${encodeURIComponent(this.index.build || '')}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const cams = (j.cameras || []).map(cleanCamera).filter(Boolean);
      for (const c of cams) this.byId.set(c.id, c);
      this.tiles.set(key, { at: Date.now(), cams });
      this._trim();
      return cams;
    })();
    this.tiles.set(key, p);
    p.catch(() => { if (this.tiles.get(key) === p) this.tiles.delete(key); });
    return p;
  }

  _trim() {
    const done = [...this.tiles.entries()].filter(([, v]) => !(v instanceof Promise));
    if (done.length <= MAX_TILES) return;
    done.sort((a, b) => a[1].at - b[1].at);
    for (const [key, v] of done.slice(0, done.length - MAX_TILES)) {
      this.tiles.delete(key);
      for (const c of v.cams) this.byId.delete(c.id);
    }
  }

  /** Every camera in the squares around a view. Loads the squares it does not have yet. */
  async camerasIn(bbox) {
    await this.loadIndex();
    const keys = cellsForBBox(bbox).filter((k) => this.hasCell(k)).slice(0, 24);
    const got = await Promise.allSettled(keys.map((k) => this.tile(k)));
    const ok = got.filter((g) => g.status === 'fulfilled').map((g) => g.value);
    const bad = got.find((g) => g.status === 'rejected');
    // A square missing from a newer build than our index: ask for the index again next time.
    if (bad) {
      if (!ok.length) throw bad.reason;
      this.indexAt = 0;
    }
    return ok.flat();
  }

  /** The cameras of each square in a box, by square; a square that could not be loaded is left out. */
  async squaresIn([w, s, e, n]) {
    const keys = Object.entries(this.index.cells).filter(([, c]) => c.lon >= w && c.lon <= e && c.lat >= s && c.lat <= n).map(([k]) => k);
    const got = await Promise.allSettled(keys.map((k) => this.tile(k)));
    return new Map(keys.map((k, i) => [k, got[i].value]).filter(([, cams]) => cams));
  }

  /**
   * Every YouTube stream of one country. `box` [west, south, east, north] says which squares to look
   * in. Rejects if none of them could be loaded.
   */
  async streamsOf(cc, [w, s, e, n]) {
    await this.loadIndex();
    const keys = Object.entries(this.index.cells).filter(([, c]) => c.v > 0 && c.lon >= w && c.lon <= e && c.lat >= s && c.lat <= n).map(([k]) => k);
    const got = await Promise.allSettled(keys.map((k) => this.tile(k)));
    const ok = got.filter((g) => g.status === 'fulfilled').flatMap((g) => g.value);
    if (keys.length && !got.some((g) => g.status === 'fulfilled')) throw got[0].reason;
    return ok.filter((c) => c.cc === cc && c.views[0]?.yt);
  }

  /** The live streams of places outside India, best known first: one small file (v1/world.json). */
  async loadWorld() {
    if (this.world && Date.now() - this.worldAt < INDEX_FRESH_MS) return this.world;
    this._worldP ||= (async () => {
      const res = await this.fetch(`${this.base}world.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (!Array.isArray(j.cameras)) throw new Error('unknown list format');
      this.world = j.cameras.map(cleanCamera).filter((c) => c && c.cc !== 'IN' && c.views[0]?.yt);
      this.worldAt = Date.now();
      return this.world;
    })();
    try { return await this._worldP; } finally { this._worldP = null; }
  }

  /** One camera by id; the position says which square to look in. */
  async find(id, lat, lon) {
    if (this.byId.has(id)) return this.byId.get(id);
    await this.loadIndex();
    const key = cellKey(lon, lat);
    if (!this.hasCell(key)) return null;
    await this.tile(key);
    return this.byId.get(id) || null;
  }

  /** Cameras already loaded (for "nearby" without new downloads). */
  loaded() {
    const out = [];
    for (const v of this.tiles.values()) if (!(v instanceof Promise)) out.push(...v.cams);
    return out;
  }
}
