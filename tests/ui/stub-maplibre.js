// A stand-in for MapLibre GL JS so the UI can run in a browser with no network.
//
// It does the parts the app's code depends on: camera state in real Web Mercator (project,
// unproject, padding, bearing), DOM markers placed with project(), the same events, sources,
// layers and images bookkeeping, and the errors MapLibre throws for bad layer ids. It does NOT
// draw map data: the canvas shows a labelled placeholder. Tests reach in through window.__stub.
//
// It stands in for both versions Disha uses. The harness sets window.__stubEngine: 'new' when it
// serves this as the current version, a module, and 'old' for the old one, a plain script.

(() => {
  const TILE = 512;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lonX = (lon) => (lon + 180) / 360;
  const latY = (lat) => { const s = Math.sin(clamp(lat, -85.0511, 85.0511) * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const xLon = (x) => x * 360 - 180;
  const yLat = (y) => (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

  class Evented {
    constructor() { this._l = {}; }
    on(t, fn) { (this._l[t] = this._l[t] || []).push({ fn, once: false }); return this; }
    once(t, fn) { (this._l[t] = this._l[t] || []).push({ fn, once: true }); return this; }
    off(t, fn) { this._l[t] = (this._l[t] || []).filter((x) => x.fn !== fn); return this; }
    fire(t, data = {}) {
      for (const l of (this._l[t] || []).slice()) {
        if (l.once) this.off(t, l.fn);
        l.fn.call(this, { type: t, target: this, ...data });
      }
      return this;
    }
  }

  class LngLat {
    constructor(lng, lat) { this.lng = lng; this.lat = lat; }
    static convert(v) { return v instanceof LngLat ? v : Array.isArray(v) ? new LngLat(v[0], v[1]) : new LngLat(v.lng ?? v.lon, v.lat); }
    toArray() { return [this.lng, this.lat]; }
  }
  class LngLatBounds {
    constructor(w, s, e, n) { this.w = w; this.s = s; this.e = e; this.n = n; }
    getWest() { return this.w; } getSouth() { return this.s; } getEast() { return this.e; } getNorth() { return this.n; }
  }

  const stub = window.__stub = { engine: window.__stubEngine, maps: [], markers: new Set(), features: null, log: [], calls: {} };
  const note = (name, arg) => { stub.calls[name] = (stub.calls[name] || 0) + 1; stub.log.push([name, arg]); if (stub.log.length > 400) stub.log.shift(); };

  class Marker extends Evented {
    constructor(opts = {}) {
      super();
      this._el = opts.element || document.createElement('div');
      this._anchor = opts.anchor || 'center';
      this._offset = opts.offset || [0, 0];
      this._el.classList.add('maplibregl-marker');
      this._ll = null; this._map = null;
    }
    setLngLat(ll) { this._ll = LngLat.convert(ll); this._place(); return this; }
    getLngLat() { return this._ll; }
    getElement() { return this._el; }
    addTo(map) {
      this.remove();
      this._map = map; map._markers.add(this); stub.markers.add(this);
      map.getCanvasContainer().appendChild(this._el);
      this._place();
      return this;
    }
    remove() { if (this._map) this._map._markers.delete(this); stub.markers.delete(this); this._el.remove(); this._map = null; return this; }
    _place() {
      if (!this._map || !this._ll) return;
      const p = this._map.project(this._ll);
      const shift = { center: '-50%, -50%', bottom: '-50%, -100%', top: '-50%, 0%' }[this._anchor] || '-50%, -50%';
      this._el.style.transform = `translate(${shift}) translate(${(p.x + this._offset[0]).toFixed(1)}px, ${(p.y + this._offset[1]).toFixed(1)}px)`;
    }
  }

  class Map extends Evented {
    constructor(opts) {
      super();
      this._container = typeof opts.container === 'string' ? document.getElementById(opts.container) : opts.container;
      this._container.classList.add('maplibregl-map');
      this._cc = document.createElement('div');
      this._cc.className = 'maplibregl-canvas-container';
      this._canvas = document.createElement('canvas');
      this._canvas.className = 'maplibregl-canvas';
      this._cc.appendChild(this._canvas);
      this._container.appendChild(this._cc);
      this._center = LngLat.convert(opts.center || [0, 0]);
      this._zoom = opts.zoom ?? 1;
      this._bearing = 0; this._pitch = 0;
      this._padding = { top: 0, right: 0, bottom: 0, left: 0 };
      this._minZoom = opts.minZoom ?? 0; this._maxPitch = opts.maxPitch ?? 60;
      this._markers = new Set();
      this._images = new window.Map();
      this._sources = {}; this._layers = [];
      this._style = null; this._loaded = false; this._terrain = null;
      this._applyStyle(opts.style);
      this._bindDom();
      this._size();
      stub.maps.push(this);
      setTimeout(() => this._styleReady(true), 25);
    }

    // ---- style bookkeeping ----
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
    setStyle(style, opts) { note('setStyle', opts); this._loaded = false; this._applyStyle(style); setTimeout(() => this._styleReady(false), 25); return this; }
    isStyleLoaded() { return this._loaded; }
    getStyle() { return { ...this._style, sources: Object.fromEntries(Object.entries(this._sources).map(([k, v]) => [k, v.def])), layers: this._layers }; }
    addSource(id, def) { if (this._sources[id]) throw new Error(`Source "${id}" already exists.`); this._sources[id] = { def, data: def.data }; }
    getSource(id) {
      const s = this._sources[id];
      if (!s) return undefined;
      return { setData: (d) => { s.data = d; note('setData:' + id, d && d.features ? d.features.length : 1); }, _s: s };
    }
    removeSource(id) { delete this._sources[id]; }
    addLayer(layer, before) {
      if (this._layers.some((l) => l.id === layer.id)) throw new Error(`Layer "${layer.id}" already exists on this map.`);
      if (layer.source && !this._sources[layer.source]) throw new Error(`Source "${layer.source}" not found`);
      const l = JSON.parse(JSON.stringify(layer));
      const i = before ? this._layers.findIndex((x) => x.id === before) : -1;
      if (i >= 0) this._layers.splice(i, 0, l); else this._layers.push(l);
    }
    getLayer(id) { return this._layers.find((l) => l.id === id); }
    removeLayer(id) { this._layers = this._layers.filter((l) => l.id !== id); }
    setPaintProperty(id, k, v) { const l = this.getLayer(id); if (!l) throw new Error(`Cannot style non-existing layer "${id}".`); (l.paint = l.paint || {})[k] = v; note('paint:' + id + ':' + k); }
    setLayoutProperty(id, k, v) { const l = this.getLayer(id); if (!l) throw new Error(`Cannot style non-existing layer "${id}".`); (l.layout = l.layout || {})[k] = v; note('layout:' + id + ':' + k, v); }
    addImage(id, img, opts) { if (this._images.has(id)) throw new Error(`An image named "${id}" already exists.`); this._images.set(id, { img, opts }); note('addImage', id); }
    hasImage(id) { return this._images.has(id); }
    setTerrain(t) { this._terrain = t; note('setTerrain', t && t.source); }
    queryRenderedFeatures(geom, opts = {}) {
      for (const id of opts.layers || []) if (!this.getLayer(id)) throw new Error(`The layer '${id}' does not exist in the map's style and cannot be queried for features.`);
      return stub.features ? (stub.features(geom, opts.layers || [], this) || []) : [];
    }

    // ---- camera ----
    _size() {
      const r = this._container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this._w = Math.max(1, Math.round(r.width)); this._h = Math.max(1, Math.round(r.height));
      this._canvas.width = this._w * dpr; this._canvas.height = this._h * dpr;
      this._canvas.style.width = `${this._w}px`; this._canvas.style.height = `${this._h}px`;
    }
    resize() { this._size(); this._refresh(); this.fire('resize'); return this; }
    getCanvas() { return this._canvas; }
    getCanvasContainer() { return this._cc; }
    getCenter() { return this._center; }
    getZoom() { return this._zoom; }
    getBearing() { return this._bearing; }
    getPitch() { return this._pitch; }
    getPadding() { return { ...this._padding }; }
    _origin() {
      const p = this._padding;
      return [p.left + (this._w - p.left - p.right) / 2, p.top + (this._h - p.top - p.bottom) / 2];
    }
    project(ll) {
      ll = LngLat.convert(ll);
      const world = TILE * Math.pow(2, this._zoom);
      const dx = (lonX(ll.lng) - lonX(this._center.lng)) * world;
      const dy = (latY(ll.lat) - latY(this._center.lat)) * world;
      const t = -this._bearing * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
      const [ox, oy] = this._origin();
      return { x: ox + dx * c - dy * s, y: oy + dx * s + dy * c };
    }
    unproject(pt) {
      const [x, y] = Array.isArray(pt) ? pt : [pt.x, pt.y];
      const [ox, oy] = this._origin();
      const sx = x - ox, sy = y - oy;
      const t = this._bearing * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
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
      if (o.center) {
        const c = LngLat.convert(o.center);
        if (o.offset) { // keep the same point, but shown `offset` pixels from the middle
          this._center = c;
        } else this._center = c;
      }
      if (Number.isFinite(o.zoom)) this._zoom = clamp(o.zoom, this._minZoom, 22);
      if (Number.isFinite(o.bearing)) this._bearing = ((o.bearing + 540) % 360) - 180;
      if (Number.isFinite(o.pitch)) this._pitch = clamp(o.pitch, 0, this._maxPitch);
      const ev = user ? { originalEvent: {} } : {};
      this.fire('movestart', ev);
      setTimeout(() => { this._refresh(); this.fire('move', ev); this.fire('moveend', ev); }, 0);
    }
    isMoving() { return false; }
    redraw() { note('redraw'); return this; }
    setProjection(p) { note('setProjection', p.type); }
    easeTo(o) { note('easeTo', o && o.duration); this._move(o); return this; }
    flyTo(o) { note('flyTo'); this._move(o); return this; }
    jumpTo(o) { note('jumpTo'); this._move(o); return this; }
    stop() { return this; }
    _refresh() { for (const m of this._markers) m._place(); this._paint(); }

    // ---- DOM gestures: click, drag-pan, long-press via contextmenu ----
    _bindDom() {
      const el = this._cc;
      let down = null;
      const pt = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      el.addEventListener('pointerdown', (e) => { if (e.button === 0 || e.pointerType === 'touch') down = { x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, moved: false }; });
      window.addEventListener('pointermove', (e) => {
        if (!down) return;
        if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) return;
        down.moved = true;
        const c = this.project(this._center);
        this._center = this.unproject({ x: c.x - (e.clientX - down.cx), y: c.y - (e.clientY - down.cy) });
        down.cx = e.clientX; down.cy = e.clientY;
        this._refresh(); this.fire('movestart', { originalEvent: {} }); this.fire('move', { originalEvent: {} });
      });
      window.addEventListener('pointerup', () => { if (down && down.moved) this.fire('moveend', { originalEvent: {} }); setTimeout(() => { down = null; }, 0); });
      el.addEventListener('click', (e) => {
        if (down && down.moved) return;
        const p = pt(e);
        this.fire('click', { lngLat: this.unproject(p), point: p, originalEvent: e });
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const p = pt(e);
        this.fire('contextmenu', { lngLat: this.unproject(p), point: p, originalEvent: e });
      });
      if (stub.engine === 'new') { // a finger held down is a contextmenu here too, half a second after it lands
        let held = 0;
        el.addEventListener('touchstart', (e) => { clearTimeout(held); const p = pt(e.touches[0]); held = setTimeout(() => this.fire('contextmenu', { lngLat: this.unproject(p), point: p, originalEvent: e }), 500); });
        for (const t of ['touchmove', 'touchend', 'touchcancel']) el.addEventListener(t, () => clearTimeout(held));
      }
      el.addEventListener('mousemove', (e) => { const p = pt(e); this.fire('mousemove', { lngLat: this.unproject(p), point: p, originalEvent: e }); });
    }

    // ---- placeholder drawing: clearly not real map data ----
    _paint() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this.fire('render');
        const ctx = this._canvas.getContext('2d');
        if (!ctx) return;
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const bg = this._layers.find((l) => l.type === 'background');
        const color = (bg && bg.paint && typeof bg.paint['background-color'] === 'string') ? bg.paint['background-color'] : '#eceae4';
        const sat = this._layers.some((l) => l.id === 'disha-imagery' && !(l.layout && l.layout.visibility === 'none'));
        ctx.fillStyle = sat ? '#2b3b2a' : color;
        ctx.fillRect(0, 0, this._w, this._h);
        // pseudo "streets": a hash of the world cell decides which grid lines exist, so panning looks right
        const cell = 128 * Math.pow(2, this._zoom - Math.floor(this._zoom));
        const world = TILE * Math.pow(2, Math.floor(this._zoom));
        const c = this.project(this._center);
        const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
        const dark = /^#?(0|1)[0-9a-f]/i.test(String(color).replace('#', '')) && color.length <= 7 && parseInt(String(color).replace('#', '').slice(0, 2), 16) < 90;
        ctx.strokeStyle = dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.09)';
        ctx.lineWidth = 6;
        const gx = Math.floor(this._w / cell) + 3, gy = Math.floor(this._h / cell) + 3;
        const x0 = ((c.x % cell) + cell) % cell - cell, y0 = ((c.y % cell) + cell) % cell - cell;
        const ix = Math.floor(this._center.lng * 40), iy = Math.floor(this._center.lat * 40);
        for (let i = 0; i < gx; i++) for (let j = 0; j < gy; j++) {
          const x = x0 + i * cell, y = y0 + j * cell;
          if (hash(i + ix, j + iy) > 0.35) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + cell, y); ctx.stroke(); }
          if (hash(j + ix, i + iy + 99) > 0.35) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + cell); ctx.stroke(); }
        }
        ctx.fillStyle = dark ? 'rgba(255,255,255,.35)' : 'rgba(0,0,0,.35)';
        ctx.font = '600 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`STUB MAP · no tiles · z${this._zoom.toFixed(1)} · bearing ${Math.round(this._bearing)}° · pitch ${Math.round(this._pitch)}°`, this._w / 2, this._h * 0.3);
        void world;
      });
    }
  }

  // The new version asks a function for a missing image; the old one fires an event.
  if (stub.engine === 'new') Map.prototype.setMissingStyleImageResolver = function (fn) { this._missingImage = fn; return this; };

  window.maplibregl = { Map, Marker, LngLat, LngLatBounds, version: 'stub', getVersion: () => `stub ${stub.engine}`, setWorkerUrl: (url) => { stub.workerUrl = url; } };
})();
