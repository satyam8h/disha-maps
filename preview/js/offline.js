// Offline maps: a city, an area or the road of a trip, saved on this phone for when there is no internet.
// No DOM here: the screens are in ui/views/offline.js.
//
// Every saved map is a store of its own in the browser's Cache Storage, named "area-…". The service
// worker looks there for what it has nowhere else (sw.js), and only reads them; app updates leave them
// alone. The list of maps is kept apart from them, in localStorage. A phone that runs out of space may
// delete the stores, but not that list, so Disha notices, and says so.
//
// OpenFreeMap gives its tiles away. What it asks of a download like this (openfreemap.org/tos): a person
// starts it, it makes at most 4 requests at a time, and it is no more than 3,000 tiles and 50 MB; what is
// larger comes as several downloads. So nothing here starts, or is renewed, by itself. Only a download
// that was cut off goes on by itself.

import { CONFIG } from './config.js';
import { Emitter } from './ui/dom.js';
import { getJSON, setJSON } from './storage.js';
import { sleep, isAbort, abortError } from './net.js';
import { decodePolyline } from './geo.js';
import { pointFiles } from './roadalerts.js';

export const RULES = { atOnce: 4, tiles: 3000, bytes: 50e6 };
const UNPACKED = 1.5; // a page only sees tiles unpacked: they are at least this much larger than the download
const MOST_PARTS = 2; // a trip may take this many downloads
const SHARPEST = 14;  // the last zoom level that has tiles of its own
const STALLED_MS = 30000; // a download that brings nothing for this long is asked for again
const PREFIX = 'area-';
const LOOK = 'area-look'; // the map's style, icons and letters: one store for all saved maps
const PLANET = 'https://tiles.openfreemap.org/planet';
const VERSION = 'x-disha-map'; // the version of the map data a tile is from (sw.js writes the same)
const TRIP = 'https://disha.invalid/trip'; // where a trip's route is in its store

// ---------------------------------------------------------------------------------------------
// which tiles

const xOf = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const yOf = (lat, z) => { const s = Math.sin((lat * Math.PI) / 180); return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z); };

/** How many tiles a box [west, south, east, north] takes, from the whole world down to the sharpest. */
export function countTiles([w, s, e, n]) {
  let sum = 0;
  for (let z = 0; z <= SHARPEST; z++) sum += (xOf(e, z) - xOf(w, z) + 1) * (yOf(s, z) - yOf(n, z) + 1);
  return sum;
}

/** Those tiles, as [zoom, x, y], the coarse ones first. */
export function boxTiles([w, s, e, n]) {
  const out = [];
  for (let z = 0; z <= SHARPEST; z++) for (let y = yOf(n, z); y <= yOf(s, z); y++) for (let x = xOf(w, z); x <= xOf(e, z); x++) out.push([z, x, y]);
  return out;
}

/**
 * The tiles along a road: every sharp one it goes through and all around those (3 to 7 km wide in all),
 * a little more around the `spots` [[lon, lat], ...] where someone starts, stops or arrives, and all the
 * coarser ones above them.
 */
export function roadTiles(coords, spots = []) {
  const sharp = new Map();
  const around = (lon, lat, by) => {
    const x = xOf(lon, SHARPEST), y = yOf(lat, SHARPEST);
    for (let i = x - by; i <= x + by; i++) for (let j = y - by; j <= y + by; j++) sharp.set(i * 2 ** SHARPEST + j, [i, j]);
  };
  for (let k = 0; k < coords.length; k++) {
    const [x1, y1] = coords[k], [x2, y2] = coords[k + 1] || coords[k];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 0.002)); // (a tile is 0.022 wide)
    for (let i = 0; i <= steps; i++) around(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, 1);
  }
  for (const [lon, lat] of spots) around(lon, lat, 2);
  const out = [];
  for (let z = 0; z <= SHARPEST; z++) {
    const by = SHARPEST - z, level = new Map();
    for (const [x, y] of sharp.values()) level.set((x >> by) * 2 ** z + (y >> by), [z, x >> by, y >> by]);
    out.push(...level.values());
  }
  return out;
}

/** The tiles of a saved map, or of one that is about to be saved. */
export const tilesOf = (m) => (m.line ? roadTiles(decodePolyline(m.line, 5), m.spots) : boxTiles(m.box));

/** The sharp tile that a spot is in, as one number. */
export const tileAt = (lon, lat) => xOf(lon, SHARPEST) * 2 ** SHARPEST + yOf(lat, SHARPEST);

/** The sharp tiles of a saved map as a set of those numbers: is something in it? */
export const clipTiles = (m) => new Set(tilesOf(m).filter(([z]) => z === SHARPEST).map(([, x, y]) => x * 2 ** SHARPEST + y));

/** The box of a block of sharp tiles (x, y of the north-west one, how many east and south), a hair inside its edges. */
export function blockBox(x, y, w, h) {
  const lon = (i) => (i / 2 ** SHARPEST) * 360 - 180;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / 2 ** SHARPEST))) * 180) / Math.PI;
  return [lon(x) + 0.002, lat(y + h) + 0.002, lon(x + w) - 0.002, lat(y) - 0.002].map((v) => +v.toFixed(5));
}

/** In how many downloads? */
export const partsOf = (tiles, mb = 0) => Math.max(1, Math.ceil(tiles / RULES.tiles), Math.ceil((mb * 1e6) / RULES.bytes));
export const tooLong = (tiles, mb) => partsOf(tiles, mb) > MOST_PARTS;

/** About how large a download will be, from offline/sizes.json: that covers India and what is around it. */
export class Sizes {
  constructor({ zoom, x, y, w, h, coarse, cells, places = '' }) {
    Object.assign(this, { zoom, x, y, w, h, coarse });
    [this.cells, this.places] = [cells, places].map((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
  }

  /** What our own places (ownplaces.js) in these tiles add, in MB. They come in whole files: along a road, more than twice what lies there. */
  placesOf(tiles, road = false) {
    const up = SHARPEST - this.zoom;
    let sum = 0;
    for (const [z, x, y] of tiles) {
      const i = (x >> up) - this.x, j = (y >> up) - this.y;
      const v = z === SHARPEST && i >= 0 && j >= 0 && i < this.w && j < this.h ? this.places[j * this.w + i] : 0;
      if (v) sum += (256 * 2 ** (v / 4)) / 4 ** up;
    }
    return sum ? (sum * (road ? 2.2 : 1)) / 1e6 + 0.2 : 0;
  }

  /** In MB, or null where we cannot know. `road`: along a road there is more map than in the country around it. */
  of(tiles, { road = false } = {}) {
    const up = SHARPEST - this.zoom;
    let coarse = 0, sharp = 0;
    for (const [z, x, y] of tiles) {
      if (z < this.zoom) coarse += this.coarse[z] * 1000;
      if (z !== SHARPEST) continue; // (a square's weight already counts every zoom level in it)
      const i = (x >> up) - this.x, j = (y >> up) - this.y;
      if (i < 0 || j < 0 || i >= this.w || j >= this.h) return null;
      const v = this.cells[j * this.w + i];
      if (v) sharp += (256 * 2 ** (v / 4)) / 4 ** up;
    }
    return (coarse + sharp * (road ? 1.35 : 1.05)) / 1e6 + this.placesOf(tiles, road);
  }
}

// ---------------------------------------------------------------------------------------------
// saving

/** Why a download stands still: net, full (the phone), busy (the service), part (a next part is waiting). */
class Stop extends Error { constructor(why) { super(`Offline map: ${why}`); this.name = 'Stop'; this.why = why; } }

const fresh = () => ({ tiles: RULES.tiles, bytes: RULES.bytes * UNPACKED });
let made = 0;
const newStore = () => `${PREFIX}${Date.now().toString(36)}${(made++).toString(36)}`;
const readList = () => { const list = getJSON('offline', null); return Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string' && (m.box || m.line)) : []; };

/**
 * All saved maps, and the one download that may be going on. A map in the list:
 * { id, key, kind: 'city' | 'area' | 'trip', name, hi, near, box or line + spots, count (tiles), mb (expected),
 *   store, bytes, ver, at:  the finished map: its store, its size here, the map data's version, when;
 *   lost:                   when we noticed that the phone had deleted it;
 *   job: { store, got, bytes, left, go, why, on }: a download, which may be of a map that is there already
 *     (an update has a store of its own, so the old map works until the new one is complete) }
 * Tells: 'change' (anything, also progress), 'saved' and 'stopped' (with the map).
 */
export class OfflineMaps extends Emitter {
  constructor(env = {}) {
    super();
    const nav = globalThis.navigator;
    this.env = { caches: globalThis.caches, fetch: (...a) => globalThis.fetch(...a), wait: sleep, locks: nav?.locks, line: () => nav?.connection?.type, points: pointFiles, also: null, dense: (globalThis.devicePixelRatio || 1) > 1, ...env };
    this.maps = readList();
    this.current = null; // the id of the map that is being loaded right now
    this.running = null;
  }

  /** Can this browser keep maps at all? */
  get able() { return !!this.env.caches; }
  find(id) { return this.maps.find((m) => m.id === id) || null; }
  byKey(key) { return this.maps.find((m) => m.key === key) || null; }
  /** How much of a download is there, 0 to 1. */
  share(m) { return m.job ? Math.min(1, m.job.got / Math.max(1, m.count)) : 1; }

  _keep() { this.keptAt = Date.now(); setJSON('offline', this.maps); this.emit('change'); }

  /** Another page of Disha has changed the list. (Not while this one is loading: then this list is the right one.) */
  sync() { if (!this.current) { this.maps = readList(); this.emit('change'); } }

  _plan(m) { m.job = { store: newStore(), got: 0, bytes: 0, left: fresh(), go: true, on: this.env.line() || '' }; }

  /**
   * Save a map. what: { key, kind, name, hi, mb } with { box }, or with { line, spots, trip } for a trip.
   * One with the same key is replaced, once the new one is complete. @returns its id
   */
  async save({ trip = null, ...what }) {
    const old = () => (what.key ? this.byKey(what.key) : null);
    if (old()?.job) await this._drop(old());
    let m = old();
    if (m) Object.assign(m, what); else { m = { id: newStore().slice(PREFIX.length), ...what }; this.maps.unshift(m); }
    m.count = tilesOf(m).length;
    this._plan(m);
    this._keep();
    try {
      if (trip) await (await this.env.caches.open(m.job.store)).put(TRIP, new Response(JSON.stringify(trip)));
    } catch (e) { Object.assign(m.job, { go: false, why: 'full' }); this._keep(); throw e; }
    this._work();
    return m.id;
  }

  /** Load a map afresh: newer map data, or one the phone has deleted. */
  again(id) {
    const m = this.find(id);
    if (!m) return;
    if (!m.job) this._plan(m);
    this.go(id);
  }

  /** A tap on "go on". That starts a new download in the sense of the rules above. */
  go(id) {
    const m = this.find(id);
    if (!m?.job) return;
    Object.assign(m.job, { go: true, left: fresh(), on: this.env.line() || '' });
    delete m.job.why;
    this._keep();
    this._work();
  }

  pause(id) {
    const m = this.find(id);
    if (!m?.job) return;
    Object.assign(m.job, { go: false, why: 'user' });
    if (this.current === id) this._halt();
    this._keep();
  }

  /** Stops what is loading because someone wants it to: whether it goes on is then up to them. */
  _halt() { this.stopper.asked = true; this.stopper.abort(); }

  /** Stop a download for good. What was saved before it stays. */
  async cancel(id) {
    const m = this.find(id);
    if (!m) return;
    if (m.store) await this._drop(m); else await this.remove(id);
  }

  async remove(id) {
    const m = this.find(id);
    if (!m) return;
    if (m.job) await this._drop(m);
    if (m.store) await this.env.caches.delete(m.store);
    this.maps = this.maps.filter((x) => x.id !== id);
    this._keep();
    if (!this.maps.length) await this.env.caches.delete(LOOK);
  }

  rename(id, name) { const m = this.find(id); if (m && name.trim()) { m.name = name.trim().slice(0, 60); delete m.hi; delete m.near; this._keep(); } }

  async clear() { for (const m of [...this.maps]) await this.remove(m.id); if (this.able) await this.env.caches.delete(LOOK); }

  async _drop(m) {
    const { job } = m;
    job.go = false;
    if (this.current === m.id) { this._halt(); await this.loading; } // (a file may still be on its way into the store)
    if (!m.job) return; // it was complete just before we could stop it
    delete m.job;
    this._keep();
    await this.env.caches.delete(job.store);
  }

  /** The route that was saved with a trip, as savedtrip.js packed it, or null. */
  async trip(id) {
    const m = this.find(id);
    for (const store of [m?.job?.store, m?.store].filter(Boolean)) {
      const res = await (await this.env.caches.open(store)).match(TRIP).catch(() => null);
      if (res) return res.json();
    }
    return null;
  }

  /**
   * When Disha opens. Goes on with a download that was cut off, and returns the maps that the phone has
   * deleted since the last time.
   */
  async start() {
    if (!this.able) return [];
    const stores = await this.env.caches.keys();
    this.sync(); // (after that: another page may just have begun a new one)
    const lost = [];
    for (const m of this.maps) {
      if (!m.store || stores.includes(m.store)) continue;
      m.store = null;
      m.lost = Date.now();
      lost.push(m);
    }
    // Stores that belong to nothing, from a page that was closed at a bad moment. Without a list we cannot tell.
    if (getJSON('offline', null)) {
      const ours = new Set([LOOK, ...this.maps.flatMap((m) => [m.store, m.job?.store])]);
      for (const name of stores) if (name.startsWith(PREFIX) && !ours.has(name)) await this.env.caches.delete(name);
    }
    if (lost.length) this._keep();
    this.back();
    return lost;
  }

  /**
   * There is internet (again): what stopped for want of it goes on. Not on mobile data if it began on Wi-Fi,
   * where the browser tells us which one it is (inside the Android app it does not).
   */
  back() {
    const mobile = this.env.line() === 'cellular';
    let changed = false;
    for (const { job } of this.maps) {
      if (!job || !(job.go || ['net', 'cell'].includes(job.why))) continue;
      const go = !(mobile && job.on === 'wifi');
      if (go ? job.go : job.why === 'cell') continue;
      job.go = go;
      if (go) delete job.why; else job.why = 'cell';
      changed = true;
    }
    if (changed) this._keep();
    if (this.maps.some((m) => m.job?.go)) this._work();
  }

  /** Works through the list, one map at a time, and in one page only if Disha is open more than once. */
  _work() {
    if (this.running) return this.running;
    const work = async () => {
      this.sync(); // the page that did this before us may have changed something
      for (let m; (m = this.maps.find((x) => x.job?.go));) { this.loading = this._load(m); await this.loading; }
    };
    this.running = Promise.resolve(this.env.locks ? this.env.locks.request('disha-offline', work) : work())
      .catch((e) => { console.warn('Offline maps', e); for (const { job } of this.maps) if (job?.go) Object.assign(job, { go: false, why: 'net' }); })
      .finally(() => { this.running = null; if (this.maps.some((m) => m.job?.go)) this._work(); });
    return this.running;
  }

  async _load(m) {
    const { job } = m;
    const stopper = this.stopper = new AbortController();
    this.current = m.id;
    this.emit('change');
    let done = false;
    try {
      await this._fetchAll(m, stopper);
      const old = m.store;
      Object.assign(m, { store: job.store, bytes: job.bytes, ver: job.ver, at: Date.now() });
      delete m.job;
      delete m.lost;
      done = true;
      this._keep();
      if (old) await this.env.caches.delete(old);
    } catch (e) {
      if (!stopper.asked) Object.assign(job, { go: false, why: e.why || (/quota/i.test(`${e.name} ${e.message}`) ? 'full' : 'net') });
      if (!e.why && !isAbort(e)) console.warn('Offline maps', e);
    }
    this.current = null;
    this._keep();
    if (done) this.emit('saved', m); else if (!stopper.asked) this.emit('stopped', m);
  }

  async _fetchAll(m, stopper) {
    const { job } = m, { signal } = stopper;
    const { caches } = this.env;
    job.left ||= fresh();
    const store = await caches.open(job.store);
    if (m.kind === 'trip' && m.store && !(await store.match(TRIP))) { // an update keeps the route
      const route = await (await caches.open(m.store)).match(TRIP);
      if (route) await store.put(TRIP, route);
    }
    const planet = await this._get(PLANET, signal);
    const address = JSON.parse(new TextDecoder().decode(planet)).tiles?.[0] || '';
    job.ver = /\/planet\/([^/]+)\//.exec(address)?.[1];
    if (!job.ver) throw new Error(`Unknown map address: ${address}`);
    await this._look(planet, signal);
    if (m.kind === 'trip') await this._roadside(m, store, signal);

    const tiles = tilesOf(m);
    const have = new Set((await store.keys()).map((r) => r.url));
    const todo = tiles.filter((id) => !have.has(keyOf(id)));
    m.count = tiles.length;
    job.got = tiles.length - todo.length;
    if (!job.got) job.bytes = 0;
    let next = 0, failed = null;
    const one = async () => {
      while (!failed && next < todo.length) {
        try { await this._tile(m, store, todo[next++], address, signal); } catch (e) { failed ||= e; stopper.abort(); }
      }
    };
    await Promise.all(Array.from({ length: RULES.atOnce }, one));
    if (failed) throw failed;
    job.bytes += await this._ground(tiles, store, signal);
    // what else belongs to a map: the names and places in it, for searching (phoneplaces.js)
    if (this.env.also) job.bytes += await this.env.also({ map: m, store, signal, get: (url) => this._get(url, signal, { tries: 2 }) });
    if (signal.aborted) throw abortError(signal);
  }

  async _tile(m, store, id, address, signal) {
    const { job } = m, [z, x, y] = id;
    if (signal.aborted) throw abortError(signal);
    if (job.left.tiles < 1 || job.left.bytes < 1) throw new Stop('part');
    // It may be here already, from looking at the map or in another saved one.
    const known = await this.env.caches.match(keyOf(id)).catch(() => null);
    let body = known?.headers.get(VERSION) === job.ver ? await known.arrayBuffer() : null;
    if (!body) {
      job.left.tiles--;
      body = await this._get(address.replace('{z}', z).replace('{x}', x).replace('{y}', y), signal, { mayBeMissing: z > 6 });
      job.left.bytes -= body.byteLength;
    }
    await store.put(keyOf(id), new Response(body, { headers: { 'content-type': 'application/x-protobuf', [VERSION]: job.ver } }));
    job.got++;
    job.bytes += body.byteLength;
    const now = Date.now();
    if (now - (this.keptAt || 0) > 1500) this._keep();
    else if (now - (this.toldAt || 0) > 200) { this.toldAt = now; this.emit('change'); }
  }

  /** The colours and mountains of the ground (js/land.js), from the app's own address. Nice to have. */
  async _ground(tiles, store, signal) {
    let bytes = 0;
    try {
      for (const url of (await this.env.land?.(tiles)) || []) {
        if (await store.match(url)) continue;
        const body = await this._get(url, signal, { tries: 2 });
        bytes += body.byteLength;
        await store.put(url, new Response(body, { headers: { 'content-type': 'application/x-protobuf' } }));
      }
    } catch (e) { if (signal.aborted || /quota/i.test(e.name)) throw e; }
    return bytes;
  }

  /** What the map needs besides tiles. Only the style is a must: without its icons and letters the map still works. */
  async _look(planet, signal) {
    const { caches } = this.env;
    const look = await caches.open(LOOK);
    const put = (url, body, type) => look.put(url, new Response(body, { headers: { 'content-type': type } }));
    await put(PLANET, planet, 'application/json');
    const text = await this._get(CONFIG.style, signal);
    await put(CONFIG.style, text, 'application/json');
    const { sprite } = JSON.parse(new TextDecoder().decode(text));
    const icons = typeof sprite === 'string' ? ['.json', '.png'].map((end) => [`${sprite}${this.env.dense ? '@2x' : ''}${end}`, end === '.png' ? 'image/png' : 'application/json']) : [];
    for (const [url, type] of [...icons, ...(this.env.letters || []).map((url) => [url, 'font/woff2'])]) {
      if (await look.match(url)) continue;
      try {
        const known = await caches.match(url);
        await put(url, known ? await known.arrayBuffer() : await this._get(url, signal, { tries: 2 }), type);
      } catch (e) { if (signal.aborted || /quota/i.test(e.name)) throw e; }
    }
  }

  /** Railway crossings, tolls and speed breakers along a trip (roadalerts.js). Nice to have. */
  async _roadside(m, store, signal) {
    try {
      for (const url of await this.env.points(decodePolyline(m.line, 5))) if (!(await store.match(url))) await store.put(url, new Response(await this._get(url, signal, { tries: 2 }), { headers: { 'content-type': 'application/json' } }));
    } catch (e) { if (signal.aborted) throw e; }
  }

  /**
   * One file from the internet, asked for again a few times if it does not come. "no-store" is the sign for
   * our service worker to stay out of it (sw.js), and keeps the browser from saving it a second time.
   */
  async _get(url, signal, { tries = 5, mayBeMissing = false } = {}) {
    for (let n = 1; ; n++) {
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      let timer = setTimeout(stop, STALLED_MS);
      signal.addEventListener('abort', stop, { once: true });
      let status = 0;
      try {
        if (signal.aborted) throw abortError(signal);
        const res = await this.env.fetch(url, { cache: 'no-store', priority: 'low', signal: ctl.signal });
        status = res.status;
        if (res.ok) {
          const parts = [];
          for (const reader = res.body.getReader(); ;) {
            const { done, value } = await reader.read();
            clearTimeout(timer);
            if (done) break;
            timer = setTimeout(stop, STALLED_MS); // slow is fine, as long as something comes
            parts.push(value);
          }
          return await new Blob(parts).arrayBuffer();
        }
      } catch (e) { status = 0; if (signal.aborted) throw abortError(signal); } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
      if (status === 404 && mayBeMissing) return new ArrayBuffer(0); // nothing there: open sea
      const forGood = status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (forGood || n >= tries) throw new Stop(status ? 'busy' : 'net');
      await this.env.wait(1000 * 2 ** (n - 1), signal);
    }
  }
}

/** A tile is saved by its place alone, as in sw.js. */
export const keyOf = ([z, x, y]) => `${PLANET}/${z}/${x}/${y}.pbf`;
