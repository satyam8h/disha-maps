// How map tiles are loaded, so that moving into a new place never shows empty squares.
//
// The map engine only asks for the exact tiles on screen, so anywhere new is blank until they come.
// keepCoarse() makes one tile source also hold a few much coarser tiles around the same spot. One
// of those covers many screens, so it is nearly always there already, and each sharp tile fades in
// over it. Where a sharp tile is present the engine skips the coarse one: nothing is drawn twice.
// drawInGaps() puts the small world that comes with the app under whatever is still missing,
// lookAhead() loads the end of a flight while it is still in the air, and retryFailed() asks again
// for tiles that failed.
//
// All of this hooks into the engine's own tile manager, which is not a public part of MapLibre. The
// version is pinned in js/config.js, and tests/engine runs these hooks inside the real engine. If
// its insides ever look different, nothing is touched and tiles load the ordinary way.

// The engine can stack pictures at most this many zoom levels apart. (Shapes have no such limit.)
const MAX_SPREAD = 10;
// A flight's destination never preloads more tiles than this.
const MAX_AHEAD = 48;
// A tile that fills a gap fades in over what is under it, so that stays this much longer.
const FADE_MS = 500;

const manager = (map, source) => map?.style?.tileManagers?.[source];

/** The coarse levels to hold for a tile at zoom z, coarsest first. */
export function coarseLevels(z, levels, minzoom = 0, spread = MAX_SPREAD) {
  return levels.filter((l) => l < z && l >= minzoom && z - l <= spread).sort((a, b) => a - b);
}

/**
 * Hold coarse tiles for one source of the current style. Every style change makes new tile managers,
 * so call it again after each one.
 * @param map     the MapLibre map
 * @param source  source id
 * @param levels  zoom levels to hold, for example [5, 8, 11, 14]
 * @returns whether the source is holding them now
 */
export function keepCoarse(map, source, levels) {
  const tm = manager(map, source);
  if (!tm || ['update', '_updateRetainedTiles', '_addTile', 'getTileByID'].some((m) => typeof tm[m] !== 'function')) return false;
  if (tm.disha) return true;
  const { update, _updateRetainedTiles: retain } = tm;
  const own = tm.disha = { ahead: [], held: {}, fresh: [], onScreen: new Set(), before: new Set() };
  const spread = tm._source?.type === 'vector' ? Infinity : MAX_SPREAD;

  // The engine calls this whenever the view or a tile changes, with the tiles the screen needs. What
  // it returns stays loaded.
  tm._updateRetainedTiles = function holdCoarse(ideal, zoom) {
    const held = {};
    for (const id of ideal) {
      for (const z of coarseLevels(id.overscaledZ, levels, this._source.minzoom, spread)) {
        const c = id.scaledTo(z);
        held[c.key] = c;
      }
    }
    if (ideal.length) {
      const TileID = ideal[0].constructor;
      for (const t of own.ahead) { const id = new TileID(t.z, 0, t.z, t.x, t.y); held[id.key] = id; }
    }
    // The order they are added is the order they are downloaded: these first, the sharp ones after.
    for (const id of Object.values(held).sort((a, b) => a.overscaledZ - b.overscaledZ)) this._addTile(id);
    const keep = Object.assign(retain.call(this, ideal, zoom), held);

    own.held = held;
    own.before = own.onScreen;
    own.onScreen = new Set(ideal.map((id) => id.key));
    own.fresh = ideal.filter((id) => !own.before.has(id.key) && this.getTileByID(id.key)?.hasData());
    return keep;
  };

  // A tile that was loaded before it came on screen (seen earlier, or fetched ahead) is shown sharp
  // at once. Without this the engine would fade it in from the coarse one every time.
  tm.update = function updateCoarse(...args) {
    own.fresh = [];
    update.apply(this, args);
    for (const id of own.fresh) {
      const tile = this.getTileByID(id.key);
      const from = tile?.fadingParentID;
      if (from && own.held[from.key] && !own.before.has(from.key)) { tile.timeAdded = 0; tile.fadeEndTime = 0; }
    }
  };
  return true;
}

/** Load these tiles now, before the camera gets there. An empty list stops it. */
export function lookAhead(map, source, tiles) {
  const own = manager(map, source)?.disha;
  if (own) own.ahead = tiles;
}

/**
 * The tiles a flat, north-up screen will show, coarse ones first.
 * @param view { center: [lon, lat], zoom, width, height, padding: { top, right, bottom, left } }
 * @param grid { tileSize, maxzoom, levels }
 */
export function tilesInView({ center, zoom, width, height, padding = {} }, { tileSize, maxzoom, levels = [] }) {
  const z = Math.max(0, Math.min(maxzoom, Math.floor(zoom + Math.log2(512 / tileSize))));
  const world = 512 * 2 ** zoom; // the whole world, in screen pixels
  const lat = Math.max(-85.0511, Math.min(85.0511, center[1])) * Math.PI / 180;
  const cx = (center[0] / 360 + 0.5) * world;
  const cy = (0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI)) * world;
  const { top = 0, right = 0, bottom = 0, left = 0 } = padding;
  const x0 = cx - (left + width - right) / 2;
  const y0 = cy - (top + height - bottom) / 2;
  const out = [];
  for (const level of [...coarseLevels(z, levels), z]) {
    const size = world / 2 ** level;
    const last = 2 ** level - 1;
    const from = (v) => Math.max(0, Math.floor(v / size));
    const to = (v) => Math.min(last, Math.ceil(v / size) - 1);
    for (let y = from(y0); y <= to(y0 + height); y++) for (let x = from(x0); x <= to(x0 + width); x++) out.push({ z: level, x, y });
  }
  return out.length <= MAX_AHEAD ? out : out.slice(0, MAX_AHEAD);
}

/** Is any part of the screen still without a tile of this source, coarse or sharp? */
export function hasGap(map, source) {
  const tiles = manager(map, source)?._inViewTiles?.getAllTiles?.();
  if (!tiles) return typeof map?.isSourceLoaded === 'function' && !map.isSourceLoaded(source);
  if (!tiles.length) return true; // nothing asked for yet
  const missing = tiles.filter((t) => !t.hasData());
  if (!missing.length) return false;
  const loaded = tiles.filter((t) => t.hasData()).map((t) => t.tileID);
  return missing.some((t) => !loaded.some((id) => t.tileID.isChildOf(id)));
}

/**
 * Draw the source `under` only while `over`, which lies on top of it, has a gap. That is decided for
 * every frame right before it is drawn: a gap is covered in the same frame it opens in, and the phone
 * never draws a layer that cannot be seen. Like keepCoarse(), it lasts until the next style change.
 * @returns whether it is in place; if not, `under` is simply always drawn
 */
export function drawInGaps(map, under, over) {
  const tm = manager(map, under);
  if (!tm || typeof tm.getVisibleCoordinates !== 'function') return false;
  if (tm.dishaGaps) return true;
  tm.dishaGaps = true;
  const { getVisibleCoordinates: all } = tm;
  let gap = true;
  let until = 0;
  tm.getVisibleCoordinates = function inGaps(...args) {
    const before = gap;
    gap = hasGap(map, over);
    const now = performance.now();
    if (gap || before) until = now + FADE_MS;
    return now < until ? all.apply(this, args) : [];
  };
  return true;
}

/**
 * Ask again for tiles that failed. The engine leaves such a hole until the place has left the
 * screen, even when the connection was only gone for a second.
 * @param failed  the ones worth asking for again, as 'source id/tile key'
 * @returns those of them that are still needed and were asked for
 */
export function retryFailed(map, failed) {
  const asked = [];
  for (const [source, tm] of Object.entries(map?.style?.tileManagers || {})) {
    const tiles = tm._inViewTiles?.getAllTiles?.();
    if (!tiles || !tm.transform || typeof tm._removeTile !== 'function') continue;
    const again = tiles.filter((t) => t.state === 'errored').map((t) => t.tileID.key).filter((key) => failed.has(`${source}/${key}`));
    if (!again.length) continue;
    for (const key of again) { tm._removeTile(key); asked.push(`${source}/${key}`); }
    tm.update(tm.transform, tm.terrain); // what is still needed is added, and so loaded, afresh
  }
  return asked;
}
