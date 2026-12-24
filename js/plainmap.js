// A simple map for phones that cannot draw the full one (no WebGL, or MapLibre fails to start).
//
// It stands in for MapLibre GL JS with the parts Disha uses: the camera in Web Mercator (project,
// unproject, padding, bearing), markers placed with project(), the same events, and the bookkeeping
// of sources and layers. It draws no streets. On a plain background it draws what matters for a
// trip, from the app's own layers: the routes, a shared or saved road (dotted) and a measured
// line. Places, stops and your position are markers, as on the full map, and Directions lists
// every step as text. Pan with a finger, pinch or use the buttons to zoom.

import { t } from './i18n.js';

const TILE = 512;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lonX = (lon) => (lon + 180) / 360;
const latY = (lat) => { const s = Math.sin(clamp(lat, -85.0511, 85.0511) * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const xLon = (x) => x * 360 - 180;
const yLat = (y) => (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

class Evented {
  constructor() { this._l = {}; }
  on(type, fn) { (this._l[type] = this._l[type] || []).push({ fn, once: false }); return this; }
  once(type, fn) { (this._l[type] = this._l[type] || []).push({ fn, once: true }); return this; }
  off(type, fn) { this._l[type] = (this._l[type] || []).filter((x) => x.fn !== fn); return this; }
  fire(type, data = {}) {
    for (const l of (this._l[type] || []).slice()) {
      if (l.once) this.off(type, l.fn);
      try { l.fn.call(this, { type, target: this, ...data }); } catch (e) { console.error(e); }
    }
    return this;
  }
}

export class LngLat {
  constructor(lng, lat) { this.lng = lng; this.lat = lat; }
  static convert(v) { return v instanceof LngLat ? v : Array.isArray(v) ? new LngLat(v[0], v[1]) : new LngLat(v.lng ?? v.lon, v.lat); }
  toArray() { return [this.lng, this.lat]; }
}

export class LngLatBounds {
  constructor(w, s, e, n) { this.w = w; this.s = s; this.e = e; this.n = n; }
  getWest() { return this.w; } getSouth() { return this.s; } getEast() { return this.e; } getNorth() { return this.n; }
}

export class Marker extends Evented {
  constructor(opts = {}) {
    super();
    this._el = opts.element || document.createElement('div');
    this._anchor = opts.anchor || 'center';
    this._offset = opts.offset || [0, 0];
    this._el.classList.add('maplibregl-marker');
    this._ll = null;
    this._map = null;
  }
  setLngLat(ll) { this._ll = LngLat.convert(ll); this._place(); return this; }
  getLngLat() { return this._ll; }
  getElement() { return this._el; }
  setDraggable() { return this; }
  addTo(map) {
    this.remove();
    this._map = map;
    map._markers.add(this);
    map.getCanvasContainer().appendChild(this._el);
    this._place();
    return this;
  }
  remove() { if (this._map) this._map._markers.delete(this); this._el.remove(); this._map = null; return this; }
  _place() {
    if (!this._map || !this._ll) return;
    const p = this._map.project(this._ll);
    const shift = { center: '-50%, -50%', bottom: '-50%, -100%', top: '-50%, 0%' }[this._anchor] || '-50%, -50%';
    this._el.style.transform = `translate(${shift}) translate(${(p.x + this._offset[0]).toFixed(1)}px, ${(p.y + this._offset[1]).toFixed(1)}px)`;
  }
}

/** The colour a line layer is painted with (a plain colour, or the last colour of a gradient). */
function lineColor(layer, fallback) {
  const p = (layer && layer.paint) || {};
  if (typeof p['line-color'] === 'string') return p['line-color'];
  const g = p['line-gradient'];
  if (Array.isArray(g) && typeof g[g.length - 1] === 'string') return g[g.length - 1];
  return fallback;
}

export class Map extends Evented {
  constructor(opts) {
    super();
    this._container = typeof opts.container === 'string' ? document.getElementById(opts.container) : opts.container;
    this._container.classList.add('maplibregl-map', 'plain-map');
    this._cc = document.createElement('div');
    this._cc.className = 'maplibregl-canvas-container';
    this._canvas = document.createElement('canvas');
    this._canvas.className = 'maplibregl-canvas';
    this._cc.appendChild(this._canvas);
    this._container.appendChild(this._cc);
    this._center = LngLat.convert(opts.center || [0, 0]);
    this._zoom = opts.zoom ?? 1;
    this._bearing = 0;
    this._pitch = 0;
    this._padding = { top: 0, right: 0, bottom: 0, left: 0 };
    this._minZoom = opts.minZoom ?? 0;
    this._maxPitch = opts.maxPitch ?? 60;
    this._markers = new Set();
    this._images = new window.Map();
    this._sources = {};
    this._layers = [];
    this._style = null;
    this._loaded = false;
    this._applyStyle(opts.style);
    this._bindDom();
    this._size();
    this._ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
    this._ro?.observe(this._container);
    setTimeout(() => this._styleReady(true), 0);
  }

  // ---- style bookkeeping: kept so the app can add its sources and layers as on the full map ----
  _applyStyle(style) {
    this._style = JSON.parse(JSON.stringify(style || { version: 8, sources: {}, layers: [] }));
    this._sources = {};
    for (const [id, def] of Object.entries(this._style.sources || {})) this._sources[id] = { def, data: def.data };
    this._layers = (this._style.layers || []).map((l) => JSON.parse(JSON.stringify(l)));
    this._images.clear();
  }
  _styleReady(first) {
    this._loaded = true;
    this.fire('style.load');
    if (first) this.fire('load');
    this.fire('idle');
    this._paint();
  }
  setStyle(style) { this._loaded = false; this._applyStyle(style); setTimeout(() => this._styleReady(false), 0); return this; }
  isStyleLoaded() { return this._loaded; }
  loaded() { return this._loaded; }
  getStyle() { return { ...this._style, sources: Object.fromEntries(Object.entries(this._sources).map(([k, v]) => [k, v.def])), layers: this._layers }; }
  addSource(id, def) { if (this._sources[id]) throw new Error(`Source "${id}" already exists.`); this._sources[id] = { def, data: def.data }; this._paint(); }
  getSource(id) {
    const s = this._sources[id];
    if (!s) return undefined;
    return { setData: (d) => { s.data = d; this._paint(); } };
  }
  removeSource(id) { delete this._sources[id]; }
  addLayer(layer, before) {
    if (this._layers.some((l) => l.id === layer.id)) throw new Error(`Layer "${layer.id}" already exists on this map.`);
    const l = JSON.parse(JSON.stringify(layer));
    const i = before ? this._layers.findIndex((x) => x.id === before) : -1;
    if (i >= 0) this._layers.splice(i, 0, l); else this._layers.push(l);
    this._paint();
  }
  getLayer(id) { return this._layers.find((l) => l.id === id); }
  removeLayer(id) { this._layers = this._layers.filter((l) => l.id !== id); }
  setPaintProperty(id, k, v) { const l = this.getLayer(id); if (!l) throw new Error(`Cannot style non-existing layer "${id}".`); (l.paint = l.paint || {})[k] = v; this._paint(); }
  setLayoutProperty(id, k, v) { const l = this.getLayer(id); if (!l) throw new Error(`Cannot style non-existing layer "${id}".`); (l.layout = l.layout || {})[k] = v; this._paint(); }
  setFilter() { return this; }
  addImage(id, img, opts) { if (this._images.has(id)) throw new Error(`An image named "${id}" already exists.`); this._images.set(id, { img, opts }); }
  hasImage(id) { return this._images.has(id); }
  removeImage(id) { this._images.delete(id); }
  setTerrain() { return this; }
  setProjection() { return this; }
  setSky() { return this; }
  setPixelRatio() { return this; }
  queryRenderedFeatures() { return []; }
  triggerRepaint() { this._paint(); }
  addControl() { return this; }
  remove() { this._ro?.disconnect(); this._cc.remove(); }

  // ---- camera ----
  _size() {
    const r = this._container.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this._w = Math.max(1, Math.round(r.width));
    this._h = Math.max(1, Math.round(r.height));
    this._canvas.width = this._w * dpr;
    this._canvas.height = this._h * dpr;
    this._canvas.style.width = `${this._w}px`;
    this._canvas.style.height = `${this._h}px`;
  }
  resize() { this._size(); this._refresh(); this.fire('resize'); return this; }
  getCanvas() { return this._canvas; }
  getCanvasContainer() { return this._cc; }
  getContainer() { return this._container; }
  getCenter() { return this._center; }
  getZoom() { return this._zoom; }
  getBearing() { return this._bearing; }
  getPitch() { return this._pitch; }
  getPadding() { return { ...this._padding }; }
  getMinZoom() { return this._minZoom; }
  getMaxZoom() { return 20; }
  _origin() {
    const p = this._padding;
    return [p.left + (this._w - p.left - p.right) / 2, p.top + (this._h - p.top - p.bottom) / 2];
  }
  project(ll) {
    ll = LngLat.convert(ll);
    const world = TILE * Math.pow(2, this._zoom);
    const dx = (lonX(ll.lng) - lonX(this._center.lng)) * world;
    const dy = (latY(ll.lat) - latY(this._center.lat)) * world;
    const r = -this._bearing * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    const [ox, oy] = this._origin();
    return { x: ox + dx * c - dy * s, y: oy + dx * s + dy * c };
  }
  unproject(pt) {
    const [x, y] = Array.isArray(pt) ? pt : [pt.x, pt.y];
    const [ox, oy] = this._origin();
    const sx = x - ox, sy = y - oy;
    const r = this._bearing * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    const dx = sx * c - sy * s, dy = sx * s + sy * c;
    const world = TILE * Math.pow(2, this._zoom);
    return new LngLat(xLon(lonX(this._center.lng) + dx / world), yLat(latY(this._center.lat) + dy / world));
  }
  getBounds() {
    const pts = [[0, 0], [this._w, 0], [this._w, this._h], [0, this._h]].map((p) => this.unproject(p));
    return new LngLatBounds(Math.min(...pts.map((p) => p.lng)), Math.min(...pts.map((p) => p.lat)), Math.max(...pts.map((p) => p.lng)), Math.max(...pts.map((p) => p.lat)));
  }
  _move(o = {}, user = false) {
    if (o.padding) this._padding = { top: 0, right: 0, bottom: 0, left: 0, ...(typeof o.padding === 'number' ? { top: o.padding, right: o.padding, bottom: o.padding, left: o.padding } : o.padding) };
    if (o.center) this._center = LngLat.convert(o.center);
    if (Number.isFinite(o.zoom)) this._zoom = clamp(o.zoom, this._minZoom, 20);
    // The simple map stays flat and north-up: a turned map with no streets is hard to read.
    const ev = user ? { originalEvent: {} } : {};
    this.fire('movestart', ev);
    setTimeout(() => { this._refresh(); this.fire('move', ev); this.fire('moveend', ev); }, 0);
  }
  easeTo(o) { this._move(o); return this; }
  flyTo(o) { this._move(o); return this; }
  jumpTo(o) { this._move(o); return this; }
  panTo(c) { this._move({ center: c }); return this; }
  zoomTo(z) { this._move({ zoom: z }); return this; }
  zoomIn() { this._move({ zoom: this._zoom + 1 }); return this; }
  zoomOut() { this._move({ zoom: this._zoom - 1 }); return this; }
  setZoom(z) { this._move({ zoom: z }); return this; }
  setCenter(c) { this._move({ center: c }); return this; }
  setBearing() { return this; }
  setPitch() { return this; }
  stop() { return this; }
  isMoving() { return false; }
  _refresh() { for (const m of this._markers) m._place(); this._paint(); }

  // ---- touch and mouse: pan, pinch, wheel and double-tap zoom, taps and long-press ----
  _bindDom() {
    const el = this._cc;
    const pointers = new window.Map();
    let drag = null, pinch = null;
    const pt = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const zoomAround = (p, dz) => {
      const before = this.unproject(p);
      this._zoom = clamp(this._zoom + dz, this._minZoom, 20);
      const after = this.project(before);
      const c = this.project(this._center);
      this._center = this.unproject({ x: c.x + (after.x - p.x), y: c.y + (after.y - p.y) });
      this._refresh();
      this.fire('move', { originalEvent: {} });
    };
    el.addEventListener('pointerdown', (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // (a long press is noticed by the app itself, as on the full map)
      if (pointers.size === 1) {
        drag = { x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, moved: false };
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this._zoom };
        if (drag) drag.moved = true;
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.d > 0 && d > 0) {
          const r = el.getBoundingClientRect();
          zoomAround({ x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, pinch.z + Math.log2(d / pinch.d) - this._zoom);
        }
        return;
      }
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      if (!drag.moved) { drag.moved = true; this.fire('movestart', { originalEvent: {} }); }
      const c = this.project(this._center);
      this._center = this.unproject({ x: c.x - (e.clientX - drag.cx), y: c.y - (e.clientY - drag.cy) });
      drag.cx = e.clientX;
      drag.cy = e.clientY;
      this._refresh();
      this.fire('move', { originalEvent: {} });
    });
    const up = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size < 2 && pinch) { pinch = null; this.fire('moveend', { originalEvent: {} }); }
      if (pointers.size === 0) {
        if (drag && drag.moved) this.fire('moveend', { originalEvent: {} });
        const was = drag;
        setTimeout(() => { if (drag === was) drag = null; }, 0);
      }
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    el.addEventListener('click', (e) => {
      if (drag && drag.moved) return;
      const p = pt(e);
      this.fire('click', { lngLat: this.unproject(p), point: p, originalEvent: e });
    });
    el.addEventListener('dblclick', (e) => { e.preventDefault(); zoomAround(pt(e), 1); this.fire('moveend', { originalEvent: {} }); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); const p = pt(e); this.fire('contextmenu', { lngLat: this.unproject(p), point: p, originalEvent: e }); });
    el.addEventListener('wheel', (e) => { e.preventDefault(); zoomAround(pt(e), -e.deltaY * 0.0025); this.fire('moveend', { originalEvent: {} }); }, { passive: false });
  }

  // ---- drawing: a plain background, then the trip's lines ----
  _paint() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      const ctx = this._canvas.getContext('2d');
      if (!ctx) return;
      const dpr = this._canvas.width / this._w;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg = this._layers.find((l) => l.type === 'background');
      const color = bg && bg.paint && typeof bg.paint['background-color'] === 'string' ? bg.paint['background-color'] : '#eceae4';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, this._w, this._h);
      const dark = /^#([0-3])/.test(color);
      const line = (sourceId, layerId, style) => {
        const src = this._sources[sourceId];
        const data = src && src.data;
        if (!data) return;
        const feats = data.type === 'FeatureCollection' ? data.features : [data];
        ctx.save();
        ctx.strokeStyle = lineColor(this.getLayer(layerId), style.color);
        ctx.lineWidth = style.width;
        ctx.lineJoin = 'round';
        ctx.lineCap = style.dash ? 'butt' : 'round';
        ctx.setLineDash(style.dash || []);
        for (const f of feats) {
          const g = f && f.geometry;
          if (!g || g.type !== 'LineString' || g.coordinates.length < 2) continue;
          ctx.beginPath();
          g.coordinates.forEach((c, i) => { const p = this.project(c); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
          if (style.casing) { ctx.save(); ctx.setLineDash([]); ctx.strokeStyle = style.casing; ctx.lineWidth = style.width + 4; ctx.stroke(); ctx.restore(); }
          ctx.stroke();
        }
        ctx.restore();
      };
      // the outline of a selected area
      const area = this._sources['d-area']?.data?.features?.[0]?.geometry;
      if (area) {
        ctx.save();
        ctx.strokeStyle = lineColor(this.getLayer('d-area-line'), '#d93025');
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        for (const ring of area.type === 'Polygon' ? area.coordinates : area.coordinates.flat()) {
          ring.forEach((c, i) => { const p = this.project(c); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
        }
        ctx.stroke();
        ctx.restore();
      }
      line('d-route-alt', 'd-route-alt', { color: '#b5b0a6', width: 5, casing: dark ? '#2a2927' : '#ffffff' });
      line('d-route-ref', 'd-route-ref', { color: '#a15c00', width: 4, dash: [7, 6] });
      line('d-route', 'd-route', { color: '#b4145a', width: 6, casing: dark ? '#2a0f1b' : '#ffffff' });
      line('d-measure', 'd-measure-line', { color: '#e8590c', width: 3.5, dash: [6, 5] });
      ctx.fillStyle = dark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.5)';
      ctx.font = '600 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t('Simple map: this phone can’t draw streets'), this._w / 2, Math.max(18, this._padding.top + 18));
    });
  }
}

export default { Map, Marker, LngLat, LngLatBounds, version: 'plain' };
