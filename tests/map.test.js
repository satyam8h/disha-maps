// The map wrapper around the globe, with an engine that knows no more than its camera. The browser tests have
// no globe to look at, and the checks in tests/engine have no app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MapView } from '../js/map.js';
import { WINDOW, MAX_LEVEL, loadPerf, savePerf } from '../js/perf.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const box = (top, bottom) => ({ top, bottom, left: 0, right: 0 });

class Engine {
  constructor(camera) { Object.assign(this, { padding: box(0, 0), bearing: 0, pitch: 0, zoom: 1.5, center: { lng: 78, lat: 20 }, moving: false, heard: {}, asked: [] }, camera); }
  on(event, does) { (this.heard[event] ||= []).push(does); }
  once(event, does) { const once = (e) => { this.heard[event] = this.heard[event].filter((f) => f !== once); does(e); }; this.on(event, once); }
  fire(event) { for (const f of [...(this.heard[event] || [])]) f(); }
  getPadding() { return this.padding; } getBearing() { return this.bearing; } getPitch() { return this.pitch; } getZoom() { return this.zoom; } getCenter() { return this.center; }
  isMoving() { return this.moving; }
  // like the real one: a new move ends the one before it where it is
  stop() { if (this.moving) { this.moving = false; this.fire('moveend'); } }
  easeTo(o) { this.stop(); this.asked.push(o); this.to = o; this.moving = true; }
  flyTo(o) { this.easeTo(o); }
  jumpTo(o) { this.easeTo(o); this.arrive(); }
  arrive() { const { duration, ...to } = this.to; Object.assign(this, to); this.stop(); }
  // a round Earth of 100 pixels in the middle of a screen of 400 by 800; beside it, the nearest place on its edge
  unproject([x, y]) { const k = Math.min(1, 100 / Math.hypot(x - 200, y - 400)); return { lng: (x - 200) * k, lat: (400 - y) * k }; }
  project({ lng, lat }) { return { x: 200 + lng, y: 400 - lat }; }
}

function view(camera, opts = {}) {
  const map = new Engine(camera), v = Object.create(MapView.prototype), classes = new Set(), told = [];
  Object.assign(v, { map, opts: { globe: true, basemap: 'satellite', terrain3d: false, ...opts }, plain: false, home: null, planet: { space: true, now: {} }, getInsets: () => box(124, 240), told,
    container: { clientWidth: 400, clientHeight: 800, classList: { toggle: (c, on) => { classes[on ? 'add' : 'delete'](c); }, contains: (c) => classes.has(c) } }, emit: (event, data) => told.push([event, data]), _loadAhead() {} });
  return v;
}

test('room for a bar over the globe: aside, and back to where it was', async () => {
  const v = view({ padding: box(0, 0) }), { map } = v;
  v.aside(box(100, 290)); map.arrive();
  assert.deepEqual(map.padding, box(100, 290));
  v.aside(null);
  assert.deepEqual(map.asked.at(-1), { padding: box(0, 0), duration: 450 });
  map.arrive(); await wait(90);
  assert.equal(v.home, null);
  assert.equal(map.asked.length, 2, 'and then it rests');
});

test('room for a bar: not under a finger, also when stopped half way, and close by nothing moves with it', async () => {
  const v = view(), { map } = v;
  v.aside(box(100, 290)); map.arrive();
  // zooming in with the bar open puts it away in the middle of the movement
  map.moving = true; v.planet.space = false;
  v.aside(null);
  assert.equal(map.asked.length, 1, 'the finger is still at it');
  map.stop(); await wait(90);
  const { center, padding } = map.asked.at(-1);
  assert.deepEqual(padding, box(0, 0));
  assert.deepEqual(center, map.unproject([200, 400]), 'the place in the middle of the whole screen stays there');
  // a finger stops that half way
  map.padding = box(50, 145); map.stop(); await wait(90);
  assert.equal(map.asked.length, 3); map.arrive(); await wait(90);
  assert.deepEqual([map.padding, v.home, map.asked.length], [box(0, 0), null, 3]);
});

test('room for a bar: opened again at once, and a flight that goes its own way', async () => {
  const v = view(), { map } = v;
  v.aside(box(100, 290)); map.padding = box(30, 90); map.stop(); // closed before it was quite open
  v.aside(null); map.padding = box(20, 60); map.stop();          // and opened again before it was quite closed
  v.aside(box(100, 290)); map.arrive(); await wait(90);
  assert.deepEqual([map.padding, v.home], [box(100, 290), box(0, 0)], 'it still knows the first place');
  v.goTo(77.2, 28.6, { zoom: 15 });                               // a place was opened
  v.aside(null); map.arrive(); await wait(90);
  assert.deepEqual(map.padding, box(124, 240), 'the flight has its own');
});

test('after a trip the map lies flat with north up, also when the route is shown again at once', () => {
  const v = view({ bearing: 90, pitch: 58, zoom: 16 }), { map } = v, route = [77.5, 12.9, 77.7, 13.0];
  map.moving = true; // the camera still follows the car
  v.level(); v.fitBBox(route);
  assert.deepEqual([map.asked.at(-1).bearing, map.asked.at(-1).pitch], [0, 0]);
  map.arrive();
  Object.assign(map, { bearing: 30, pitch: 20 }); v.fitBBox(route);
  assert.deepEqual([map.asked.at(-1).bearing, map.asked.at(-1).pitch], [30, 20], 'later, somebody’s own turn is kept');
});

test('beside the globe there is no place: no pin, and no point to measure from', () => {
  const v = view(), at = (x, y) => ({ point: { x, y }, lngLat: v.map.unproject([x, y]) });
  v.styleReady = true; v.measuring = false; v._existing = () => [];
  const press = (x, y) => { const { lngLat, point } = at(x, y); v._emitLongPress(lngLat, point); };
  press(30, 100); assert.deepEqual(v.told, [], 'empty space');
  press(230, 420); assert.equal(v.told.pop()[0], 'longpress', 'Earth');
  v._labelAt = () => ({ name: 'Greenland' }); press(200, 296); // a name that stands out over the edge
  assert.equal(v.told.pop()[1].label.name, 'Greenland'); delete v._labelAt;
  v._lastLong = 0;
  v._onClick(at(30, 100)); assert.equal(v.told.pop()[1].space, true);
  v._onClick(at(230, 420)); assert.equal(v.told.pop()[1].space, false);
  v.measuring = true;
  v._onClick(at(30, 100)); assert.deepEqual(v.told, []);
  v._onClick(at(230, 420)); assert.equal(v.told.pop()[0], 'measure-point');
  v.opts.globe = false; assert.equal(v._inSpace({ x: 30, y: 100 }), false, 'the flat map has no edge');
});

test('pins round the back of Earth are hidden; behind a hill they may show', () => {
  const hidden = (opts, space) => { const v = view({}, opts); v.planet.space = space; v._hideBehind(); return v.container.classList.contains('round-earth'); };
  assert.equal(hidden({}, true), true);
  assert.equal(hidden({}, false), true);
  assert.equal(hidden({ terrain3d: true }, true), true);
  assert.equal(hidden({ terrain3d: true }, false), false);
  assert.equal(hidden({ globe: false }, false), false);
});

test('what the planet covers is not drawn, unless the engine keeps it for later', () => {
  const v = view(), drawn = [], { map } = v, layer = (id) => ({ id });
  map.painter = { drawFunctions: Object.fromEntries(['background', 'raster', 'fill', 'line'].map((type) => [type, (painter, tiles, l) => drawn.push(l.id)])) };
  v._spareUnseen(map);
  const { background, raster, fill, line } = map.painter.drawFunctions;
  const all = () => { drawn.length = 0; background(0, 0, layer('background')); raster(0, 0, layer('disha-imagery')); fill(0, 0, layer('water')); fill(0, 0, layer('d-iso-fill')); line(0, 0, layer('d-route')); return drawn.join(' '); };
  v.planet.covers = false; assert.equal(all(), 'background disha-imagery water d-iso-fill d-route');
  v.planet.covers = true; assert.equal(all(), 'd-iso-fill d-route');
  map.terrain = {}; assert.equal(all(), 'background disha-imagery water d-iso-fill d-route', 'with 3D terrain the ground is drawn once and kept');
});

test('a globe that turns slowly steps down itself, and leaves the map as it is', () => {
  const { window } = globalThis; globalThis.window = { devicePixelRatio: 3, addEventListener() {} };
  try {
    const slowly = (what, level) => {
      savePerf({ level, globe: 0, fps: false });
      const v = view(), { map } = v, ratios = []; let t = 0;
      Object.assign(v, { perf: loadPerf(), version: 'x', styleReady: true, _applyPerfLayers() {} });
      map.setPixelRatio = (r) => ratios.push(r);
      const planet = { step: 0, now: {}, ease() { if (this.step === 2) return false; this.step++; return true; } };
      v.planet = what === 'globe' ? planet : null;
      v._watchSmoothness(map); map.fire('movestart');
      const { now } = performance; performance.now = () => t;
      try { for (let i = 0; i < WINDOW * 5; i++) { t += 40; map.fire('render'); } } finally { performance.now = now; }
      return { step: planet.step, ratios, saved: (({ level: l, globe }) => ({ level: l, globe }))(loadPerf()) };
    };
    assert.deepEqual(slowly('globe', 0), { step: 2, ratios: [], saved: { level: 0, globe: 2 } });
    assert.deepEqual(slowly('globe', MAX_LEVEL), { step: 2, ratios: [], saved: { level: MAX_LEVEL, globe: 2 } }, 'also where the map is at its lowest step');
    assert.deepEqual(slowly('map', 0), { step: 0, ratios: [1.5, 1.25], saved: { level: MAX_LEVEL, globe: 0 } });
  } finally { globalThis.window = window; }
});

test('a new position is only drawn on the map when it can be seen', () => {
  const v = view({ zoom: 1.4 }), drawn = [];
  const point = (n = 0, accuracy = 60) => ({ lat: 12.97 + n * 1e-5, lon: 77.59, accuracy });
  Object.assign(v, { data: {}, userNav: false, circle: null, _setData(id, data) { this.data[id] = data; drawn.push(data.geometry ? 'circle' : 'none'); } });
  const come = (fix) => { v.user = fix; v._showAccuracy(); };
  for (let i = 0; i < 5; i++) come(point(i));
  assert.deepEqual(drawn.splice(0), ['none'], 'from space the circle is smaller than the dot on it');
  v.map.zoom = 14; v._showAccuracy();
  assert.deepEqual(drawn.splice(0), ['circle'], 'closer, it is there');
  for (let i = 0; i < 5; i++) come(point(i % 2, 60 + i % 2));
  assert.deepEqual(drawn, [], 'a metre is less than a pixel');
  come(point(9)); come(point(9, 90));
  assert.deepEqual(drawn.splice(0), ['circle', 'circle'], 'ten metres, and thirty more of doubt, can be seen');
  come(point(10, 90)); assert.deepEqual(drawn, []);
  v.map.zoom = 18; v._showAccuracy();
  assert.deepEqual(drawn.splice(0), ['circle'], 'coming closer it is put right');
  v.map.zoom = 1.4; v._showAccuracy(); v._showAccuracy(); come(null);
  assert.deepEqual(drawn, ['none']);
});
