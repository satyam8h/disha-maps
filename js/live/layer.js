// Disha Live on the map: camera markers, grouped into numbered bubbles where they crowd.
//
// Only cameras worth a tap are shown: a stream that is off air is left out until it is live again
// (showsNow in onair.js).
//
// Zoomed out (below DETAIL_ZOOM) the map shows one count per catalogue square, from index.json
// alone, except in India: there the streams come and go, so the (small) squares are loaded and
// counted. Zoomed in, it loads the squares on screen and shows the cameras, grouped on a screen grid
// so there are never more than a few dozen markers. Markers are plain DOM elements, the same on
// the full map and the simple one. A tap on a camera opens it; a tap on a bubble zooms in, or
// lists the cameras when they share one spot.

import { h, ic } from '../ui/dom.js';
import { cluster, shortCount, DETAIL_ZOOM, isVideo, kindLabel, checkStatus } from './data.js';
import { hiddenIds } from './keep.js';
import { showsNow, INDIA } from './onair.js';
import { t } from '../i18n.js';

const MAX_MARKERS = 80;
const ASK_MS = 4000; // wait this long for a first word on what is live before drawing without it

export class LiveLayer {
  /**
   * @param map       the MapView
   * @param catalog   a Catalog
   * @param air       an OnAir: which streams are live
   * @param hooks     { open(rec), openMany(recs), state({ mode, ... }) }
   */
  constructor(map, catalog, air, hooks = {}) {
    this.map = map;
    this.catalog = catalog;
    this.air = air;
    this.hooks = hooks;
    this.on = false;
    this.filter = 'all';      // all | video | photo
    this.markers = new Map(); // key -> { marker, root, inner }
    this.visible = [];        // cameras on screen (zoomed in)
    this.selected = null;
    this.seq = 0;
    this.lastState = { mode: 'off' };
    this.unsub = null;
  }

  enable() {
    if (this.on) return;
    this.on = true;
    this.unsub = this.map.on('moveend', () => this.update());
    this.firstWord = this.air.last ? null : Promise.race([this.air.check(), new Promise((r) => setTimeout(r, ASK_MS))]);
    this.update();
  }

  disable() {
    if (!this.on) return;
    this.on = false;
    this.seq++;
    this.unsub?.();
    this.unsub = null;
    for (const m of this.markers.values()) m.marker.remove();
    this.markers.clear();
    this.visible = [];
    this._state({ mode: 'off' });
  }

  setFilter(f) {
    if (this.filter === f) return;
    this.filter = f;
    this.redraw();
  }

  select(id) {
    this.selected = id;
    for (const [key, m] of this.markers) m.inner.classList.toggle('sel', key === `c:${id}`);
    const m = this.markers.get(`c:${id}`);
    if (m) m.root.style.zIndex = '6';
  }

  /** Redraw from what is loaded, without waiting for the map to move (after a filter or a hide). */
  redraw() { if (this.on) this.update(); }

  _matches(rec, hidden) {
    if (hidden.has(rec.id) || !showsNow(rec, this.air)) return false;
    if (this.filter === 'video') return isVideo(rec);
    if (this.filter === 'photo') return !isVideo(rec);
    return true;
  }

  _state(s) {
    this.lastState = s;
    try { this.hooks.state?.(s); } catch (e) { console.error(e); }
  }

  async update() {
    if (!this.on) return;
    const token = ++this.seq;
    const v = this.map.view();
    let index;
    try {
      if (!this.catalog.ready) this._state({ mode: 'loading' });
      index = await this.catalog.loadIndex();
      await this.firstWord;
    } catch (e) {
      if (token === this.seq && this.on) { this._clear(); this._state({ mode: 'error', error: e }); }
      return;
    }
    if (token !== this.seq || !this.on) return;

    if (v.zoom < DETAIL_ZOOM) {
      const counted = await this.catalog.squaresIn(INDIA);
      if (token !== this.seq || !this.on) return;
      const hiddenHere = hiddenIds();
      const points = [];
      for (const [key, c] of Object.entries(index.cells)) {
        if (counted.has(key)) {
          const cams = counted.get(key).filter((r) => this._matches(r, hiddenHere));
          const mid = (k) => cams.reduce((sum, r) => sum + r[k], 0) / cams.length;
          if (cams.length) points.push({ lon: mid('lon'), lat: mid('lat'), n: cams.length, key, video: cams.some((r) => isVideo(r)) });
          continue;
        }
        const n = this.filter === 'video' ? c.v : this.filter === 'photo' ? c.n - c.v : c.n;
        if (n > 0) points.push({ lon: c.lon, lat: c.lat, n, key, video: c.v > 0 });
      }
      this.visible = [];
      this._draw(cluster(points, v.zoom, 72), 'overview');
      this._state({ mode: 'overview', total: points.reduce((s, p) => s + p.n, 0) });
      return;
    }

    if (!this.markers.size || this.lastState.mode !== 'ready') this._state({ mode: 'loading' });
    let cams;
    try { cams = await this.catalog.camerasIn(v.bbox); } catch (e) {
      if (token === this.seq && this.on) this._state({ mode: 'error', error: e });
      return;
    }
    if (token !== this.seq || !this.on) return;
    const hidden = hiddenIds();
    cams = cams.filter((c) => this._matches(c, hidden));
    const [w, s, e, n] = v.bbox;
    this.visible = cams.filter((c) => c.lon >= w && c.lon <= e && c.lat >= s && c.lat <= n);
    // Markers for what is on screen and a margin around it (so a pan shows them at once); the
    // rest of the loaded squares would only use up the marker budget off screen.
    const mx = (e - w) * 0.3, my = (n - s) * 0.3;
    const near = cams.filter((c) => c.lon >= w - mx && c.lon <= e + mx && c.lat >= s - my && c.lat <= n + my);
    this._draw(cluster(near.map((c) => ({ lon: c.lon, lat: c.lat, n: 1, rec: c })), v.zoom, 52), 'detail');
    this._state({ mode: 'ready', inView: this.visible.length });
  }

  _clear() {
    for (const m of this.markers.values()) m.marker.remove();
    this.markers.clear();
  }

  _draw(groups, mode) {
    // Past the marker budget, the biggest groups are kept, so a crowded view keeps its busiest places.
    if (groups.length > MAX_MARKERS) groups.sort((a, b) => b.n - a.n);
    const next = new Map();
    for (const g of groups.slice(0, MAX_MARKERS)) {
      const rec = g.items.length === 1 && g.items[0].rec ? g.items[0].rec : null;
      const key = rec ? `c:${rec.id}` : `g:${mode}:${g.key}:${g.n}`;
      let m = this.markers.get(key);
      if (m) m.marker.setLngLat([g.lon, g.lat]);
      else m = rec ? this._camera(rec) : this._group(g, mode);
      next.set(key, m);
    }
    for (const [key, m] of this.markers) if (!next.has(key)) m.marker.remove();
    this.markers = next;
  }

  _camera(rec) {
    const broken = checkStatus(rec).tone === 'bad';
    const inner = h('div', { class: `mk-cam ${isVideo(rec) ? 'vid' : 'pic'}${broken ? ' bad' : ''}${rec.id === this.selected ? ' sel' : ''}`, role: 'button', tabindex: '0', 'aria-label': `${rec.name}, ${kindLabel(rec)}` },
      ic(isVideo(rec) ? 'video' : 'camera', { size: 15, sw: 2.2 }));
    const m = this.map.marker(inner, [rec.lon, rec.lat], { onClick: () => this.hooks.open?.(rec), z: rec.id === this.selected ? 6 : 2 });
    inner.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.hooks.open?.(rec); } });
    return m;
  }

  _group(g, mode) {
    const video = mode === 'overview' ? g.items.some((p) => p.video) : g.items.some((p) => p.rec && isVideo(p.rec));
    const size = g.n >= 1000 ? 'xl' : g.n >= 100 ? 'lg' : g.n >= 10 ? 'md' : 'sm';
    const inner = h('div', { class: `mk-camgroup ${size}${video ? ' vid' : ''}`, role: 'button', tabindex: '0', 'aria-label': t('{n} cameras here. Tap to see them.', { n: g.n }) }, shortCount(g.n));
    const go = () => this._openGroup(g, mode);
    const m = this.map.marker(inner, [g.lon, g.lat], { onClick: go, z: 1 });
    inner.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    return m;
  }

  _openGroup(g, mode) {
    const zoom = this.map.view().zoom;
    if (mode === 'overview') {
      this.map.goTo(g.lon, g.lat, { zoom: Math.max(DETAIL_ZOOM + 1.5, Math.min(zoom + 3, 10)) });
      return;
    }
    const recs = g.items.map((p) => p.rec);
    const lons = recs.map((r) => r.lon), lats = recs.map((r) => r.lat);
    const spread = Math.max(Math.max(...lons) - Math.min(...lons), Math.max(...lats) - Math.min(...lats));
    // cameras at (almost) one spot, or already zoomed far in: list them instead of zooming
    if (spread < 0.0008 || zoom >= 16) { this.hooks.openMany?.(recs); return; }
    this.map.fitCoords(recs.map((r) => [r.lon, r.lat]), { maxZoom: Math.max(zoom + 2, 15) });
  }
}
