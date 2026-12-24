// New routes without internet, from the maps that are saved on this phone (js/offline.js). No DOM here.
// The work is done in a worker (js/roadworker.js): a city takes a few seconds the first time, and then a
// route a fraction of a second. The network of roads takes up to 100 MB of memory while it is there, so the
// worker is stopped when nobody has asked it anything for a while.

import { clipTiles, tileAt } from './offline.js';
import { finishRoute, activeOptions } from './routing.js';
import { getJSON, setJSON } from './storage.js';
import { abortError } from './net.js';
import { MAIN_STORE } from './mainfile.js';

const RULES = 'offline/roads.json'; // closed roads, forbidden turns and usual speeds: tools/offline/roads.mjs
const LOOK = 'area-look';           // kept with the style and letters of the saved maps
const RENEW_DAYS = 30;
const MOST_TILES = 4500;            // more would take too long, and too much memory
const CLOSE = 12;                   // for a way between cities: every road up to so many tiles (25 km) from the places
const INDIA = [68, 6, 97.5, 37.2];
const IDLE_MS = 10 * 60 * 1000;

export class PhoneRoutes {
  /** @param maps an OfflineMaps  @param offline is it known that there is no internet?  @param failed tell that a question got no answer */
  constructor(maps, { main = null, offline = () => false, failed = () => {}, caches = globalThis.caches, worker = () => new Worker(new URL('./roadworker.js', import.meta.url), { type: 'module' }), base = globalThis.document?.baseURI || 'https://disha.invalid/' } = {}) {
    Object.assign(this, { maps, main, isOffline: offline, failed, caches, rules: new URL(RULES, base).href });
    this._start = worker;
    this.worker = null;
    this.asked = new Map();
    this.seq = 0;
    this.clips = new Map();
  }

  _clip(m) {
    for (const store of this.clips.keys()) if (!this.maps.maps.some((x) => x.store === store)) this.clips.delete(store);
    if (!this.clips.has(m.store)) this.clips.set(m.store, clipTiles(m));
    return this.clips.get(m.store);
  }

  /** The saved maps to look for a way in: one that holds all of these places, or the ones that do together. Or null. */
  _mapsFor(points) {
    if (!points.length || points.some((p) => !Number.isFinite(p?.lat) || !Number.isFinite(p?.lon))) return null;
    const ready = this.maps.maps.filter((m) => m.store), tiles = points.map((p) => tileAt(p.lon, p.lat));
    const holding = ready.filter((m) => tiles.some((t) => this._clip(m).has(t)));
    if (!tiles.every((t) => holding.some((m) => this._clip(m).has(t)))) return null;
    const size = (list) => new Set(list.flatMap((m) => [...this._clip(m)])).size;
    if (size(holding) <= MOST_TILES) return holding;
    const whole = holding.filter((m) => tiles.every((t) => this._clip(m).has(t))).sort((a, b) => this._clip(a).size - this._clip(b).size)[0];
    return whole ? [whole] : null;
  }

  /** Can the main roads of India help? They are for driving. */
  _wide(points, mode) {
    const [w, s, e, n] = INDIA;
    return !!this.main?.there && (mode === 'drive' || mode === 'moto') && points.length > 0 && points.every((p) => p?.lon > w && p.lon < e && p.lat > s && p.lat < n);
  }

  /** Are these places in saved maps, where every road is known? */
  inMaps(points) { return !!this._mapsFor(points); }

  /** Can a way between these places be looked for on this phone? */
  covers(points, mode = 'drive') { return this.inMaps(points) || this._wide(points, mode); }

  /** Is there no internet, but a map to find the way in? */
  instead(points, mode) { return this.isOffline() && this.covers(points, mode); }

  _job(maps) {
    const seen = new Set(), parts = maps.map((m) => ({ store: m.store, tiles: [...this._clip(m)].filter((t) => !seen.has(t) && seen.add(t)) }));
    return { key: maps.map((m) => m.store).sort().join(' '), parts, rules: this.rules };
  }

  /** The same, with the main roads of India: of the saved maps only what is close to the places. */
  _wideJob(points) {
    const at = points.map((p) => tileAt(p.lon, p.lat)).map((t) => [Math.floor(t / 16384), t % 16384]), within = (t, r) => at.some(([x, y]) => Math.abs(Math.floor(t / 16384) - x) <= r && Math.abs((t % 16384) - y) <= r);
    const seen = new Set(), close = [], parts = [];
    for (const m of this.maps.maps) {
      if (!m.store) continue;
      const tiles = [...this._clip(m)].filter((t) => !seen.has(t) && within(t, CLOSE) && seen.add(t));
      if (tiles.length) parts.push({ store: m.store, tiles });
      for (const t of tiles) if (within(t, 1)) close.push(t);
    }
    const main = { store: MAIN_STORE, url: this.main.url, at: this.main.saved.at };
    return { key: `main ${main.at} ${parts.map((p) => p.store).join(' ')} ${at.join(' ')}`, parts, close, rules: this.rules, main, points: points.map(({ lat, lon }) => ({ lat, lon })) };
  }

  /** Do these saved maps lie side by side, so that a road can lead from one to the other? */
  _touching(maps) {
    if (maps.length < 2) return true;
    const left = maps.map((m) => this._clip(m)), near = (a, b) => { for (const t of a) if (b.has(t) || b.has(t + 1) || b.has(t - 1) || b.has(t + 16384) || b.has(t - 16384)) return true; return false; };
    const reached = [left.pop()];
    for (let i = 0; i < reached.length; i++) for (let j = left.length - 1; j >= 0; j--) if (near(reached[i], left[j])) reached.push(...left.splice(j, 1));
    return !left.length;
  }

  _ask(message, signal) {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref?.(); // (in the tests: do not wait for it)
    if (!this.worker) {
      const worker = (this.worker = this._start());
      worker.onmessage = ({ data }) => { const q = this.asked.get(data.id); this.asked.delete(data.id); if (data.error) q?.no(new Error(data.error)); else q?.ok(data.routes); };
      worker.onerror = (e) => { e.preventDefault?.(); this.stop(new Error(e.message || 'The road worker stopped')); };
    }
    return new Promise((ok, no) => {
      if (signal?.aborted) { no(abortError(signal)); return; }
      const id = ++this.seq;
      this.asked.set(id, { ok, no });
      signal?.addEventListener('abort', () => { this.asked.delete(id); no(abortError(signal)); }, { once: true });
      this.worker.postMessage({ id, ...message });
    });
  }

  stop(why = new Error('Stopped')) {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    for (const q of this.asked.values()) q.no(why);
    this.asked.clear();
  }

  /** Get the roads around these places ready, so that a new route does not have to wait for it. */
  async warm(points, mode = 'drive') {
    const maps = this._mapsFor(points), wide = this._wide(points, mode);
    const job = maps && (!wide || this._touching(maps)) ? this._job(maps) : wide ? this._wideJob(points) : null;
    if (job) await this._ask({ job }).catch((e) => console.info('Roads on this phone:', e.message));
  }

  /**
   * The same question as fetchRoutes() of routing.js. -> [Route], the best first, or an empty list where
   * there is no way. First inside the saved maps, and else over the main roads of India: those routes have
   * `wide` and `gaps`, how many metres from the first and the last place the known roads are.
   */
  async find({ waypoints, mode, options = {}, lang, alternatives = false, exclude = [], signal }) {
    const maps = this._mapsFor(waypoints), wide = this._wide(waypoints, mode);
    const ask = { waypoints: waypoints.map(({ lat, lon, through, heading }) => ({ lat, lon, through, heading })), mode, options, lang, alternatives, exclude };
    let found = [];
    if (maps && (!wide || this._touching(maps))) found = await this._ask({ job: this._job(maps), ask }, signal);
    if (!found.length && wide) found = await this._ask({ job: this._wideJob(waypoints), ask }, signal);
    // (the phone does not know how high places are)
    const dropped = activeOptions(mode, options).filter((k) => k === 'avoidHills');
    return found.map((r) => Object.assign(finishRoute({ ...r, mode, provider: 'phone' }), { dropped }, r.wide ? { wide: true, gaps: r.gaps } : null));
  }

  /** Fetches the small file about India's roads, once there is a saved map or the main roads, and again about once a month. */
  async keepRules() {
    if (!this.caches || (!this.main?.there && !this.maps.maps.some((m) => m.store))) return;
    const store = await this.caches.open(LOOK), at = getJSON('roadrules', 0);
    if (Date.now() - at < RENEW_DAYS * 864e5 && await store.match(this.rules)) return;
    const res = await fetch(this.rules, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await store.put(this.rules, res);
    setJSON('roadrules', Date.now());
  }
}
