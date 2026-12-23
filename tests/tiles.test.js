import test from 'node:test';
import assert from 'node:assert/strict';
import { coarseLevels, keepCoarse, loadMore, drawInGaps, lookAhead, tilesInView, hasGap, isOnScreen, isReady, retryFailed } from '../js/tiles.js';

// A tile manager with the same few functions as the engine's, and nothing else. tests/engine runs
// the same code inside the real engine.
class Id {
  constructor(overscaledZ, wrap, z, x, y) { Object.assign(this, { overscaledZ, wrap, canonical: { z, x, y }, key: `${wrap}:${overscaledZ}/${x}/${y}` }); }
  scaledTo(z) { const d = this.canonical.z - z; return new Id(z, this.wrap, z, this.canonical.x >> d, this.canonical.y >> d); }
  isChildOf(p) { const d = this.canonical.z - p.canonical.z; return d > 0 && this.wrap === p.wrap && this.canonical.x >> d === p.canonical.x && this.canonical.y >> d === p.canonical.y; }
}
const at = (z, x, y) => new Id(z, 0, z, x, y);
class Tile {
  constructor(id) { this.tileID = id; this.state = 'loading'; }
  hasData() { return this.state === 'loaded'; }
}
class Manager {
  constructor() { this._source = { type: 'raster', minzoom: 0, maxzoom: 19, tileSize: 256 }; this.asked = []; this.ideal = []; this.transform = {}; const all = this.all = new Map(); this._inViewTiles = { getAllTiles: () => [...all.values()] }; }
  getTileByID(key) { return this.all.get(key); }
  _addTile(id) { if (!this.all.has(id.key)) { this.all.set(id.key, new Tile(id)); this.asked.push(id.key); } return this.all.get(id.key); }
  _removeTile(key) { this.all.delete(key); }
  _updateRetainedTiles(ideal) { for (const id of ideal) this._addTile(id); return Object.fromEntries(ideal.map((id) => [id.key, id])); }
  update() { const keep = this._updateRetainedTiles(this.ideal, 0); for (const key of this.all.keys()) if (!keep[key]) this._removeTile(key); }
  load(...keys) { for (const k of keys.length ? keys : this.all.keys()) this.all.get(k).state = 'loaded'; }
}
const withManager = (tm = new Manager()) => ({ tm, map: { style: { tileManagers: { sat: tm } } } });

test('coarse levels: only ones below the tile, coarsest first, never too far apart to draw together', () => {
  assert.deepEqual(coarseLevels(16, [14, 5, 11, 8]), [8, 11, 14]);
  assert.deepEqual(coarseLevels(12, [5, 8, 11, 14]), [5, 8, 11]);
  assert.deepEqual(coarseLevels(5, [5, 8, 11, 14]), []);
  assert.deepEqual(coarseLevels(9, [0, 5, 8], 5), [5, 8]);
});

test('coarse tiles are asked for before the sharp ones and stay loaded with them', () => {
  const { tm, map } = withManager();
  assert.equal(keepCoarse(map, 'sat', [2, 5]), true);
  tm.ideal = [at(7, 90, 50), at(7, 91, 50)];
  tm.update();
  assert.deepEqual(tm.asked, ['0:2/2/1', '0:5/22/12', '0:7/90/50', '0:7/91/50']);
  tm.ideal = [at(7, 92, 50)];
  tm.update();
  assert.deepEqual([...tm.all.keys()].sort(), ['0:2/2/1', '0:5/23/12', '0:7/92/50']);
});

test('a tile that was already loaded is sharp at once; one that has just arrived fades in', () => {
  const { tm, map } = withManager();
  // the engine's part: a loaded tile starts to fade in from the nearest coarser one
  tm.update = function update() {
    Manager.prototype.update.call(this);
    for (const id of this.ideal) { const t = this.getTileByID(id.key); if (t.hasData() && !t.fadingParentID) Object.assign(t, { fadingParentID: id.scaledTo(5), timeAdded: 1000, fadeEndTime: 1200 }); }
  };
  keepCoarse(map, 'sat', [5]);
  tm.ideal = [at(7, 90, 50)];
  tm.update();
  tm.load();
  tm.update();
  assert.equal(tm.getTileByID('0:7/90/50').fadeEndTime, 1200, 'arrived while on screen: fades');
  const seen = new Tile(at(7, 91, 50)); seen.state = 'loaded';
  tm.all.set('0:7/91/50', seen); // as if from the engine's cache
  tm.ideal = [at(7, 90, 50), at(7, 91, 50)];
  tm.update();
  assert.equal(seen.fadeEndTime, 0, 'was there already: no fade');
});

test('looking ahead loads the destination too, and stops when told to', () => {
  const { tm, map } = withManager();
  keepCoarse(map, 'sat', [5]);
  tm.ideal = [at(7, 90, 50)];
  lookAhead(map, 'sat', { center: [-157, 21], zoom: 8, width: 10, height: 10 }); // pictures of 256 px: tile zoom 9
  tm.update();
  assert.deepEqual(tm.asked, ['0:5/22/12', '0:5/2/14', '0:9/32/225', '0:7/90/50']);
  lookAhead(map, 'sat', null);
  tm.update();
  assert.deepEqual([...tm.all.keys()].sort(), ['0:5/22/12', '0:7/90/50']);
});

// The same for shapes and labels. Here the engine's own part matters: it picks what to show, and keeps
// tiles that leave the screen in a cache, first letting their labels fade out.
class ShapeManager extends Manager {
  constructor() {
    super();
    Object.assign(this._source, { type: 'vector', maxzoom: 14, tileSize: 512, loadTile: async () => {} });
    this.cache = new Map();
    this._outOfViewCache = { has: (id) => this.cache.has(id.key) };
    this.transform = { center: { lng: 77.2, lat: 28.6 }, zoom: 14, width: 10, height: 10 };
  }
  _addTile(id) {
    if (!this.all.has(id.key) && this.cache.has(id.key)) { this.all.set(id.key, this.cache.get(id.key)); this.cache.delete(id.key); }
    return super._addTile(id);
  }
  _removeTile(key) { const t = this.all.get(key); if (t.hasData()) this.cache.set(key, t); super._removeTile(key); }
  _updateRetainedTiles(ideal) {
    const keep = super._updateRetainedTiles(ideal);
    for (const id of ideal) {
      if (this.all.get(id.key).hasData()) continue;
      const over = [...this.all.values()].filter((t) => t.hasData() && id.isChildOf(t.tileID)).sort((a, b) => b.tileID.overscaledZ - a.tileID.overscaledZ)[0];
      if (over) keep[over.tileID.key] = over.tileID;
    }
    return keep;
  }
  update() {
    const keep = this._updateRetainedTiles(this.ideal, 0);
    for (const [key, t] of this.all) {
      if (keep[key]) t.leaving = false;
      else if (t.hasSymbolBuckets && !t.leaving) t.leaving = true; // its labels fade out first
      else this._removeTile(key);
    }
  }
  getRenderableIds() { return [...this.all.values()].filter((t) => t.hasData() && !t.leaving).map((t) => t.tileID.key).sort(); }
  getIds() { return [...this.all.keys()].sort(); }
}
const CHAIN = ['0:14/11705/6832', '0:12/2926/1708', '0:10/731/427', '0:8/182/106', '0:6/45/26', '0:0/0/0']; // one place at every level
const HERE = at(14, 11705, 6832);
const withShapes = () => {
  const { tm, map } = withManager(new ShapeManager());
  assert.equal(keepCoarse(map, 'sat', [0, 6, 8, 10, 12], { light: [0, 10, 12], quick: [0, 12] }), true);
  tm.ideal = [HERE];
  return { tm, map };
};

test('shapes: one small coarse tile comes with the sharp ones, the heavy ones wait for a quiet moment', () => {
  const { tm, map } = withShapes();
  tm.update();
  assert.deepEqual(tm.asked, ['0:12/2926/1708', '0:14/11705/6832']);
  tm.load(); tm.asked = [];
  tm.update();
  assert.deepEqual(tm.asked, []);
  assert.equal(loadMore(map, 'sat'), true);
  assert.deepEqual(tm.asked.sort(), ['0:0/0/0', '0:10/731/427'], 'the small ones');
  tm.load(); tm.asked = [];
  assert.equal(loadMore(map, 'sat'), true);
  assert.deepEqual(tm.asked, ['0:8/182/106'], 'then a heavy one, the nearest first');
  tm.load(); tm.asked = [];
  assert.equal(loadMore(map, 'sat'), true);
  assert.deepEqual(tm.asked, ['0:6/45/26']);
  tm.load();
  assert.equal(loadMore(map, 'sat'), false, 'all there');
});

test('shapes: a coarse tile that is no lighter than the sharp ones does not get in their way', () => {
  const { tm, map } = withShapes();
  tm.ideal = [at(13, 5852, 3416)];
  tm.update();
  assert.deepEqual(tm.asked, ['0:0/0/0', '0:13/5852/3416'], 'only the tiny one of the whole world');
  tm.load(); tm.asked = [];
  loadMore(map, 'sat');
  assert.deepEqual(tm.asked.sort(), ['0:10/731/427', '0:12/2926/1708'], 'they come in a quiet moment');
});

test('shapes: in quiet moments the small coarse tiles reach one screen further', () => {
  const { tm, map } = withShapes();
  tm.transform = { center: { lng: 77.2, lat: 28.6 }, zoom: 14, width: 390, height: 780 };
  tm.update(); tm.load(); tm.asked = [];
  loadMore(map, 'sat');
  const around = tm.asked.filter((k) => k.startsWith('0:12/'));
  assert.ok(around.length >= 1 && around.length <= 5, around.join(' '));
  tm.load();
  assert.equal(tm.getRenderableIds().length, 1, 'and nobody sees them');
});

test('shapes: coarse tiles are out of sight, and stand in where a sharp one is missing', () => {
  const { tm, map } = withShapes();
  tm.update(); tm.load();
  while (loadMore(map, 'sat')) tm.load();
  assert.deepEqual([...tm.all.keys()].sort(), [...CHAIN].sort());
  assert.deepEqual(tm.getRenderableIds(), ['0:14/11705/6832'], 'drawn');
  assert.deepEqual(tm.getIds(), ['0:14/11705/6832'], 'found by a tap');
  tm.ideal = [at(14, 11706, 6832)]; // next to it, under the same coarse tile
  tm.update();
  assert.deepEqual(tm.getRenderableIds(), ['0:12/2926/1708']);
  tm.load();
  tm.update();
  assert.deepEqual(tm.getRenderableIds(), ['0:14/11706/6832']);
});

test('shapes: a coarse tile that was visible fades out its labels, and comes back without a download', () => {
  const { tm, map } = withShapes();
  tm.update();
  tm.load('0:12/2926/1708');
  const coarse = tm.getTileByID('0:12/2926/1708'); coarse.hasSymbolBuckets = true;
  tm.update();
  assert.deepEqual(tm.getRenderableIds(), ['0:12/2926/1708'], 'stands in');
  tm.load(); tm.asked = [];
  tm.update();
  assert.equal(coarse.leaving, true, 'left to the engine');
  tm.update();
  assert.equal(tm.getTileByID('0:12/2926/1708'), undefined, 'gone, into the cache');
  tm.update();
  assert.equal(tm.getTileByID('0:12/2926/1708'), coarse, 'held again');
  assert.deepEqual(tm.getRenderableIds(), ['0:14/11705/6832'], 'out of sight');
  assert.deepEqual(tm.asked, []);
  void map;
});

test('shapes: the end of a flight comes in the order it is useful, and nothing on the way is asked for', () => {
  const { tm, map } = withShapes();
  tm.update(); tm.load();
  while (loadMore(map, 'sat')) tm.load();
  tm.asked = [];
  lookAhead(map, 'sat', { center: [72.87, 19.07], zoom: 16, width: 10, height: 10 });
  tm.ideal = [at(9, 361, 220)]; // somewhere on the way
  tm.update();
  assert.deepEqual(tm.asked, ['0:10/719/456', '0:12/2877/1826'], 'the small coarse ones');
  assert.ok(tm.getRenderableIds().length > 0, 'made do with what there is');
  tm.load(); tm.asked = [];
  tm.update();
  assert.deepEqual(tm.asked, ['0:16/11508/7307'], 'the sharp one, prepared for zoom 16');
  tm.load(); tm.asked = [];
  tm.update();
  assert.deepEqual(tm.asked, ['0:6/44/28', '0:8/179/114'], 'the heavy ones');
});

test('shapes: a hidden tile gets its shapes ready to be drawn, but not its labels', () => {
  const { tm } = withShapes();
  const uploaded = [];
  Tile.prototype.upload = function upload() { for (const b of Object.values(this.buckets)) if (b.uploadPending()) b.upload(); };
  const bucket = (name, extra = {}) => ({ ...extra, uploadPending: () => !uploaded.includes(name), upload: () => uploaded.push(name) });
  tm.update(); tm.load(); tm.update();
  const hidden = tm.getTileByID('0:12/2926/1708'), sharp = tm.getTileByID('0:14/11705/6832');
  hidden.buckets = { water: bucket('water'), names: bucket('names', { symbolInstances: [] }) };
  sharp.buckets = { roads: bucket('roads'), shops: bucket('shops', { symbolInstances: [] }) };
  hidden.upload(); sharp.upload();
  assert.deepEqual(uploaded, ['water', 'roads', 'shops']);
  tm.ideal = [at(14, 11706, 6832)]; // now it has to stand in
  tm.update();
  hidden.upload();
  assert.deepEqual(uploaded, ['water', 'roads', 'shops', 'names']);
  delete Tile.prototype.upload;
});

test('a tile that is only held is not one the screen is missing', () => {
  const { tm, map } = withShapes();
  tm.update();
  assert.equal(isOnScreen(map, 'sat', '0:14/11705/6832'), true);
  assert.equal(isOnScreen(map, 'sat', '0:12/2926/1708'), false);
  assert.equal(isOnScreen({}, 'sat', 'x'), true, 'when nothing is held, everything counts');
  tm.load('0:14/11705/6832');
  assert.equal(hasGap(map, 'sat'), false, 'the coarse one is still on its way, and nobody sees a gap');
});

test('a new look: the tiles on screen are prepared first, and the held ones once those are done', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { tm, map } = withManager();
  const prepared = [];
  tm._inViewTiles.getAllIds = () => [...tm.all.keys()];
  tm._inViewTiles.getTileById = (key) => tm.all.get(key);
  tm._reloadTile = (key, state) => { tm.all.get(key).state = state; prepared.push(key); };
  tm.reload = function reload() { for (const key of this._inViewTiles.getAllIds()) this._reloadTile(key, 'reloading'); };
  Tile.prototype.hasData = function hasData() { return ['loaded', 'reloading'].includes(this.state); };
  t.after(() => { Tile.prototype.hasData = function hasData() { return this.state === 'loaded'; }; });
  keepCoarse(map, 'sat', [2, 5]);
  tm.ideal = [at(7, 90, 50), at(7, 91, 50)];
  tm.update();
  assert.equal(isReady(map, 'sat'), false, 'nothing has arrived');
  tm.load();
  assert.equal(isReady(map, 'sat'), true);

  tm.reload();
  assert.deepEqual(prepared, ['0:7/90/50', '0:7/91/50']);
  assert.equal(isReady(map, 'sat'), false, 'they still show the old look');
  assert.equal(hasGap(map, 'sat'), false, 'but they are there');
  t.mock.timers.tick(100);
  tm.load('0:7/90/50');
  t.mock.timers.tick(100);
  assert.equal(prepared.length, 2, 'one is not ready yet');
  tm.load('0:7/91/50');
  assert.equal(isReady(map, 'sat'), true);
  t.mock.timers.tick(100);
  assert.deepEqual(prepared.slice(2), ['0:2/2/1', '0:5/22/12']);
  assert.equal(isReady(map, 'sat'), true, 'nobody sees the held ones');

  prepared.length = 0;
  tm.load();
  tm.reload(); tm.reload(); // two changes in a row
  tm.load('0:7/90/50', '0:7/91/50');
  t.mock.timers.tick(100);
  assert.deepEqual(prepared.slice(4), ['0:2/2/1', '0:5/22/12'], 'the held ones once');
  tm.load();
  tm._removeTile('0:2/2/1');
  prepared.length = 0;
  tm.reload(true); // new data, not a new look: all at once, as the engine does it
  assert.equal(prepared.length, 3);
});

test('an engine that looks different is left alone', () => {
  const { tm, map } = withManager();
  tm._addTile = undefined;
  const before = tm.update;
  assert.equal(keepCoarse(map, 'sat', [5]), false);
  assert.equal(tm.update, before);
  assert.equal(keepCoarse({}, 'sat', [5]), false);
  assert.equal(keepCoarse(map, 'missing', [5]), false);
  assert.equal(drawInGaps(map, 'sat', 'other'), false);
  assert.equal(drawInGaps({}, 'sat', 'other'), false);
  assert.doesNotThrow(() => { lookAhead({}, 'sat', null); loadMore({}, 'sat'); retryFailed({}, new Set()); });
  const shapes = new ShapeManager(); shapes._outOfViewCache = undefined;
  assert.equal(keepCoarse({ style: { tileManagers: { s: shapes } } }, 's', [5]), false, 'shapes need more of the engine');
  assert.equal(hasGap({ isSourceLoaded: () => false }, 'sat'), true, 'falls back to the public question');
  assert.equal(hasGap({ isSourceLoaded: () => true }, 'sat'), false);
});

test('a gap is a place with no tile at all, sharp or coarse', () => {
  const { tm, map } = withManager();
  assert.equal(hasGap(map, 'sat'), true, 'nothing asked for yet');
  keepCoarse(map, 'sat', [5]);
  tm.ideal = [at(7, 90, 50), at(7, 200, 50)]; // under two different coarse tiles
  tm.update();
  assert.equal(hasGap(map, 'sat'), true);
  tm.load('0:5/22/12');
  assert.equal(hasGap(map, 'sat'), true, 'only one of the two places is covered');
  tm.load('0:5/50/12');
  assert.equal(hasGap(map, 'sat'), false, 'both covered by a coarse tile while the sharp ones load');
});

test('the layer below is drawn while there is a gap, and until its last tile has faded in', (t) => {
  let clock = 1000;
  t.mock.method(performance, 'now', () => clock);
  const { tm, map } = withManager();
  const under = map.style.tileManagers.under = { getVisibleCoordinates: () => ['world'] };
  assert.equal(drawInGaps(map, 'under', 'sat'), true);
  tm._addTile(at(7, 90, 50));
  assert.deepEqual(under.getVisibleCoordinates(), ['world']);
  clock += 60000; // a slow download, and nothing drawn meanwhile
  tm.load();
  assert.deepEqual(under.getVisibleCoordinates(), ['world'], 'the tile that just came is still fading in');
  clock += 250;
  assert.deepEqual(under.getVisibleCoordinates(), ['world']);
  clock += 1000;
  assert.deepEqual(under.getVisibleCoordinates(), [], 'nobody could see it');
  tm._addTile(at(7, 91, 50));
  assert.deepEqual(under.getVisibleCoordinates(), ['world'], 'at once');
});

test('failed tiles are asked for again, but only the ones worth it and still needed', () => {
  const { tm, map } = withManager();
  tm.ideal = [at(7, 90, 50), at(7, 91, 50)];
  tm.update();
  tm.getTileByID('0:7/90/50').state = 'errored';
  tm.getTileByID('0:7/91/50').state = 'errored';
  tm.asked = [];
  const asked = retryFailed(map, new Set(['sat/0:7/90/50', 'sat/0:7/1/1']));
  assert.deepEqual(asked, ['sat/0:7/90/50']);
  assert.deepEqual(tm.asked, ['0:7/90/50']);
  assert.equal(tm.getTileByID('0:7/90/50').state, 'loading');
  assert.equal(tm.getTileByID('0:7/91/50').state, 'errored');
});

test('tilesInView lists what a screen shows at a place, coarse ones first', () => {
  // zoom 2 with 256 px tiles is tile zoom 3: the world is 2048 px, a tile 256 px
  const t = tilesInView({ center: [0, 0], zoom: 2, width: 512, height: 256 }, { tileSize: 256, maxzoom: 19, levels: [1] });
  assert.deepEqual(t.filter((x) => x.z === 1).length, 4);
  assert.deepEqual(t.filter((x) => x.z === 3).map((x) => `${x.x},${x.y}`), ['3,3', '4,3', '3,4', '4,4']);
  assert.equal(t[0].z, 1);
  // room taken by the search bar and the sheet moves the middle: 256 px at the bottom shifts the view down by half of it
  const p = tilesInView({ center: [0, 0], zoom: 2, width: 512, height: 512, padding: { bottom: 256 } }, { tileSize: 256, maxzoom: 19 });
  assert.deepEqual([...new Set(p.map((x) => x.y))], [3, 4, 5]);
  // never outside the world, never deeper than the source, never a flood of requests
  const edge = tilesInView({ center: [179.9, 85], zoom: 21, width: 400, height: 800 }, { tileSize: 256, maxzoom: 19, levels: [5, 8, 11, 14] });
  assert.ok(edge.every((x) => x.z <= 19 && x.x >= 0 && x.y >= 0 && x.x < 2 ** x.z && x.y < 2 ** x.z));
  assert.ok(tilesInView({ center: [77, 28], zoom: 14.9, width: 4000, height: 3000 }, { tileSize: 256, maxzoom: 19, levels: [5, 8, 11, 14] }).length <= 48);
});
