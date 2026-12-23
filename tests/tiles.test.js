import test from 'node:test';
import assert from 'node:assert/strict';
import { coarseLevels, keepCoarse, drawInGaps, lookAhead, tilesInView, hasGap, retryFailed } from '../js/tiles.js';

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
  constructor() { this._source = { minzoom: 0 }; this.asked = []; this.transform = {}; const all = this.all = new Map(); this._inViewTiles = { getAllTiles: () => [...all.values()] }; }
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

test('shapes may be any number of levels apart, so the one tile of the whole sea is always held', () => {
  for (const [type, held] of [['vector', true], ['raster', false]]) {
    const { tm, map } = withManager();
    tm._source.type = type;
    keepCoarse(map, 'sat', [0]);
    tm.ideal = [at(13, 5800, 3300)];
    tm.update();
    assert.equal(!!tm.getTileByID('0:0/0/0'), held, type);
  }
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
  lookAhead(map, 'sat', [{ z: 5, x: 3, y: 4 }, { z: 9, x: 48, y: 64 }]);
  tm.update();
  assert.ok(tm.getTileByID('0:5/3/4') && tm.getTileByID('0:9/48/64'));
  assert.ok(tm.asked.indexOf('0:5/3/4') < tm.asked.indexOf('0:9/48/64'));
  lookAhead(map, 'sat', []);
  tm.update();
  assert.ok(!tm.getTileByID('0:5/3/4') && !tm.getTileByID('0:9/48/64'));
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
  assert.doesNotThrow(() => { lookAhead({}, 'sat', []); retryFailed({}, new Set()); });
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
