// How map tiles are loaded, so that moving into a new place never shows empty squares.
//
// The map engine only asks for the exact tiles on screen, so anywhere new is blank until they come.
// keepCoarse() makes one tile source also hold a few much coarser tiles around the same spot. One
// of those covers many screens, so it is nearly always there already, and stands in wherever a sharp
// tile is missing. There are two kinds:
// - Pictures (satellite) are light, so all the coarse ones are loaded first, and each sharp tile
//   fades in over them. Where a sharp tile is present the engine skips the coarse one.
// - Shapes (the normal map) are heavy to download and to draw. Only the small ones are loaded along
//   with the sharp ones; the rest waits until the map is quiet: loadMore(). They stay out of sight,
//   and cost nothing to draw, until the engine needs one to stand in.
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

/** The camera the engine last picked its tiles for: { center, zoom, width, height, ... }. */
const camera = (tm) => tm.projectedCamera || tm.transform; // the second one: MapLibre 5

/** Let the engine pick its tiles again, for the same camera. */
function refresh(tm) {
  if (tm.projectedCamera) tm.update(tm.projectedCamera, tm.worldCoordinateHelper, tm.terrain);
  else if (tm.transform) tm.update(tm.transform, tm.terrain);
}

/**
 * Past the last zoom level that a source of shapes has, the engine prepares the same tiles afresh at every level:
 * names need that. Plain shapes look the same, so for a source with nothing but those it is only work, right while
 * the map zooms. Call it before the first tiles are picked.
 */
export function prepareOnce(map, source) {
  const s = manager(map, source)?._source;
  if (s && 'reparseOverscaled' in s) s.reparseOverscaled = false;
}

/** Some tiles turned out not to exist: let the engine find coarser ones to draw there. */
export function lookAgain(map, source) {
  const tm = manager(map, source);
  if (!tm || tm.dishaLooks || !camera(tm)) return;
  tm.dishaLooks = true; // all those of this moment together
  setTimeout(() => { tm.dishaLooks = false; refresh(tm); });
}

/** The nearest of these levels that is clearly coarser than zoom z. One level less saves too little. */
const clearlyCoarser = (z, levels) => levels.filter((l) => z - l > 1).sort((a, b) => a - b).at(-1);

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
 * @param light   shapes only: the levels with small tiles, loaded first in quiet moments: loadMore()
 * @param quick   shapes only: the levels worth loading together with the sharp tiles
 * @returns whether the source is holding them now
 */
export function keepCoarse(map, source, levels, { light = levels, quick = levels } = {}) {
  const tm = manager(map, source);
  const shapes = tm?._source?.type === 'vector';
  const needs = ['update', '_updateRetainedTiles', '_addTile', 'getTileByID', ...(shapes ? ['getRenderableIds', 'getIds'] : [])];
  if (!tm || needs.some((m) => typeof tm[m] !== 'function') || (shapes && (typeof tm._outOfViewCache?.has !== 'function' || typeof tm._source.loadTile !== 'function'))) return false;
  if (tm.disha) return true;
  const own = tm.disha = { levels: [...levels].sort((a, b) => a - b), light, quick, ahead: [], around: [], onScreen: new Set() };
  if (shapes) holdShapes(tm, own); else holdPictures(tm, own);
  screenFirst(tm, own);
  refresh(tm); // the engine may have picked its tiles already
  return true;
}

/** After a change of the map's look all loaded tiles have to be prepared again. Asked for together, they
 *  are also ready together. So first only the ones on screen, and then those that are only held. */
function screenFirst(tm, own) {
  const { reload, _inViewTiles: tiles } = tm;
  if (typeof reload !== 'function' || typeof tm._reloadTile !== 'function' || typeof tiles?.getAllIds !== 'function') return;
  let timer = 0;
  tm.reload = function reloadScreenFirst(...args) {
    const ids = tiles.getAllIds();
    const first = ids.filter((id) => own.onScreen.has(id));
    if (args[0] || args[1] || !first.length || first.length === ids.length) return reload.apply(this, args);
    const rest = () => {
      if (first.some((id) => tiles.getTileById(id)?.state === 'reloading')) { timer = setTimeout(rest, 30); return; }
      for (const id of ids) if (!first.includes(id) && tiles.getTileById(id)?.state !== 'errored') tm._reloadTile(id, 'reloading');
    };
    clearTimeout(timer);
    timer = setTimeout(rest, 30);
    const { getAllIds } = tiles;
    tiles.getAllIds = () => first;
    try { return reload.apply(this, args); } finally { tiles.getAllIds = getAllIds; }
  };
}

function holdPictures(tm, own) {
  const { update, _updateRetainedTiles: retain } = tm;
  let held = {};
  let fresh = [];
  let before = new Set();

  // The engine calls this whenever the view or a tile changes, with the tiles the screen needs. What
  // it returns stays loaded.
  tm._updateRetainedTiles = function holdCoarse(ideal, zoom) {
    held = {};
    for (const id of ideal) {
      for (const z of coarseLevels(id.overscaledZ, own.levels, this._source.minzoom)) {
        const c = id.scaledTo(z);
        held[c.key] = c;
      }
    }
    for (const id of tileIDs(own.ahead, ideal)) held[id.key] = id;
    // The order they are added is the order they are downloaded: these first, the sharp ones after.
    for (const id of Object.values(held).sort((a, b) => a.overscaledZ - b.overscaledZ)) this._addTile(id);
    const keep = Object.assign(retain.call(this, ideal, zoom), held);

    before = own.onScreen;
    own.onScreen = new Set(ideal.map((id) => id.key));
    fresh = ideal.filter((id) => !before.has(id.key) && this.getTileByID(id.key)?.hasData());
    return keep;
  };

  // A tile that was loaded before it came on screen (seen earlier, or fetched ahead) is shown sharp
  // at once. Without this the engine would fade it in from the coarse one every time.
  tm.update = function updateCoarse(...args) {
    fresh = [];
    update.apply(this, args);
    for (const id of fresh) {
      const tile = this.getTileByID(id.key);
      const from = tile?.fadingParentID;
      if (from && held[from.key] && !before.has(from.key)) { tile.timeAdded = 0; tile.fadeEndTime = 0; }
    }
  };
}

/**
 * Stands in for a hidden tile's own upload(): brings its shapes to the graphics chip, so that they can
 * be shown at any moment, but not its labels. The engine works out which labels fit only for tiles
 * that are shown, and that has to come first.
 */
function uploadShapes(context) {
  const all = this.buckets;
  const isShape = (id) => !('symbolInstances' in all[id]);
  let waiting = false;
  for (const id in all) if (isShape(id) && all[id].uploadPending()) { waiting = true; break; }
  if (!waiting) return;
  this.buckets = Object.fromEntries(Object.keys(all).filter(isShape).map((id) => [id, all[id]]));
  try { Object.getPrototypeOf(this).upload.call(this, context); } finally { this.buckets = all; }
}

/**
 * With the globe on, the engine prepares shapes for a round Earth only while it shows one, which is
 * not when zoomed in. Coarse tiles are loaded then, but are for later, zoomed out. And a tile that
 * spans half the world cannot be bent afterwards. So for those, ask for the round kind right away.
 */
function forRoundEarth(map, load) {
  const projection = map?.style?.projection;
  const round = projection?._verticalPerspectiveProjection?.subdivisionGranularity;
  if (!round) return load(); // the flat map
  Object.defineProperty(projection, 'subdivisionGranularity', { configurable: true, get: () => round });
  setTimeout(() => { delete projection.subdivisionGranularity; }); // the engine reads it a moment later
  return load();
}

function holdShapes(tm, own) {
  const { _updateRetainedTiles: retain, getRenderableIds, getIds, _source: source } = tm;
  const { loadTile } = source;
  source.loadTile = function loadShapes(tile) {
    const load = () => loadTile.call(this, tile);
    return tile.tileID.overscaledZ < 10 ? forRoundEarth(tm.map, load) : load();
  };
  own.wanted = new Map(); // the coarse tiles that belong to the current view, loaded or not
  const hidden = new Map(); // key -> tile: loaded or loading, but nobody should see them
  let shown = new Set(); // coarse ones that stood in for a missing tile, or were the sharp ones before
  const visible = (keys) => (hidden.size ? keys.filter((key) => !hidden.has(key)) : keys);
  // What is drawn and labelled, and what a tap on the map finds.
  tm.getRenderableIds = function drawn(...args) { return visible(getRenderableIds.apply(this, args)); };
  tm.getIds = function found(...args) { return visible(getIds.apply(this, args)); };

  tm._updateRetainedTiles = function holdCoarse(ideal, zoom) {
    const here = (id) => this.getTileByID(id.key);
    const above = (id) => coarseLevels(id.overscaledZ, own.levels, this._source.minzoom, Infinity).map((z) => id.scaledTo(z)).reverse(); // nearest first
    const ahead = tileIDs(own.ahead, ideal);
    const wanted = own.wanted = new Map([...ideal.flatMap(above), ...tileIDs(own.around, ideal), ...ahead].map((id) => [id.key, id]));

    for (const id of wanted.values()) {
      if (here(id)) continue;
      shown.delete(id.key);
      if (this._outOfViewCache.has(id)) this._addTile(id); // the engine still has it: no download
    }
    // The end of a flight, step by step in the order it is worth having: see lookAhead().
    const settled = (id) => ['loaded', 'errored', 'reloading', 'expired'].includes(here(id)?.state);
    for (const step of [0, 1, 2]) {
      const now = ahead.filter((id, i) => own.ahead[i].step === step);
      for (const id of now) this._addTile(id);
      if (!now.every(settled)) break;
    }

    // On the way there nothing stays on screen long enough to be worth a download, so make do with
    // what there is: sharper tiles from before, and the nearest coarse one around them.
    const known = (id) => here(id) || this._outOfViewCache.has(id);
    const inside = (id) => this._inViewTiles.getAllTiles().filter((t) => t.hasData() && t.tileID.overscaledZ - id.overscaledZ <= 3 && t.tileID.isChildOf(id)).map((t) => t.tileID);
    const onTheWay = (id) => (known(id) ? [id] : [...inside(id), above(id).find(known) || above(id).at(-1) || id]);
    const view = ahead.length ? [...new Map(ideal.flatMap(onTheWay).map((id) => [id.key, id])).values()] : ideal;

    // One small coarse tile covers more than the whole screen: worth having before the sharp ones.
    if (!ahead.length) {
      for (const id of ideal) {
        const level = here(id)?.hasData() ? undefined : clearlyCoarser(id.overscaledZ, own.quick);
        if (level !== undefined) this._addTile(id.scaledTo(level));
      }
    }

    // The engine picks the tiles to show: the sharp ones, and for each that is missing the best
    // loaded one around it.
    const keep = retain.call(this, view, zoom);
    // It looks at most ten levels up for that, which can miss the only one there is: the whole world.
    for (const id of view) {
      if (here(id)?.hasData()) continue;
      const shows = Object.values(keep).filter((k) => here(k)?.hasData());
      const covered = shows.some((k) => id.isChildOf(k)) || shows.reduce((sum, k) => sum + (k.isChildOf(id) ? 4 ** (id.overscaledZ - k.overscaledZ) : 0), 0) >= 1;
      const best = covered ? null : above(id).find((c) => here(c)?.hasData());
      if (best) keep[best.key] = best;
    }
    own.onScreen = new Set(view.map((id) => id.key));
    for (const tile of hidden.values()) delete tile.upload;
    hidden.clear();
    for (const [key, id] of wanted) {
      const tile = here(id);
      if (!tile) continue;
      if (keep[key]) { shown.add(key); continue; }
      // It was visible until now. Let the engine take it away the ordinary way, so that its labels
      // fade out; it comes back from the engine's cache, out of sight, at the next change.
      if (shown.has(key) && tile.hasSymbolBuckets) continue;
      shown.delete(key);
      hidden.set(key, tile);
      tile.upload = uploadShapes;
      keep[key] = id;
    }
    shown = new Set([...shown].filter((key) => wanted.has(key)));
    return keep;
  };
}

/** Tiles as the engine's own tile ids. */
function tileIDs(tiles, ideal) {
  const TileID = ideal[0]?.constructor;
  return TileID ? tiles.map((t) => new TileID(t.oz ?? t.z, 0, t.z, t.x, t.y)) : [];
}

/**
 * Shapes only: load some more coarse tiles. First the small ones, also for one screen further in every
 * direction, so that a quick swipe finds something there; then the heavy ones, the nearest level first.
 * For quiet moments: call it every time the map is idle, until it returns false.
 */
export function loadMore(map, source) {
  const tm = manager(map, source);
  const own = tm?.disha;
  if (!own?.wanted?.size) return false;
  const { center, zoom, width, height } = camera(tm);
  const level = clearlyCoarser(Math.floor(zoom), own.light);
  const further = 2 * Math.max(width, height);
  own.around = level ? tilesInView({ center: [center.lng, center.lat], zoom, width: width + further, height: height + further }, { tileSize: 512, maxzoom: level }) : [];
  refresh(tm); // takes back what the engine still has, so that a download really is one
  const missing = [...own.wanted.values()].filter((id) => !tm.getTileByID(id.key));
  if (!missing.length) return false;
  const small = missing.filter((id) => own.light.includes(id.overscaledZ));
  const nearest = Math.max(...missing.map((id) => id.overscaledZ));
  for (const id of small.length ? small : missing.filter((id) => id.overscaledZ === nearest)) tm._addTile(id);
  refresh(tm); // files the new ones as out of sight
  return true;
}

/**
 * Load what the screen will show at the end of a flight, before the camera gets there. Shapes come in
 * steps, each one after the one before: first the small coarse tiles, there in a moment and enough for
 * the way down; then the sharp ones; then the heavy coarse ones.
 * @param view  see tilesInView(); null when the flight is over
 */
export function lookAhead(map, source, view) {
  const tm = manager(map, source);
  const own = tm?.disha;
  if (!own) return;
  const { tileSize, maxzoom, type } = tm._source;
  const known = tm._sourceLoaded !== false; // before that, the engine does not know how deep it goes
  own.ahead = view && known ? tilesInView(view, { tileSize, maxzoom, levels: own.levels, overscale: type === 'vector' && tm._source.reparseOverscaled !== false }) : [];
  const sharp = own.ahead.at(-1)?.z;
  for (const t of own.ahead) t.step = t.z === sharp ? 1 : own.light.includes(t.z) && sharp - t.z > 1 ? 0 : 2;
}

/**
 * The tiles a flat, north-up screen will show, coarse ones first.
 * @param view { center: [lon, lat], zoom, width, height, padding: { top, right, bottom, left } }
 * @param grid { tileSize, maxzoom, levels, overscale } overscale: shapes are prepared again for every
 *             zoom level past the last one, so the tile also says for which (oz)
 */
export function tilesInView({ center, zoom, width, height, padding = {} }, { tileSize, maxzoom, levels = [], overscale = false }) {
  const oz = Math.max(0, Math.floor(zoom + Math.log2(512 / tileSize)));
  const z = Math.min(maxzoom, oz);
  const world = 512 * 2 ** zoom; // the whole world, in screen pixels
  const lat = Math.max(-85.0511, Math.min(85.0511, center[1])) * Math.PI / 180;
  const cx = (center[0] / 360 + 0.5) * world;
  const cy = (0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI)) * world;
  const { top = 0, right = 0, bottom = 0, left = 0 } = padding;
  const x0 = cx - (left + width - right) / 2;
  const y0 = cy - (top + height - bottom) / 2;
  const out = [];
  for (const level of [...coarseLevels(z, levels, 0, overscale ? Infinity : MAX_SPREAD), z]) {
    const size = world / 2 ** level;
    const last = 2 ** level - 1;
    const from = (v) => Math.max(0, Math.floor(v / size));
    const to = (v) => Math.min(last, Math.ceil(v / size) - 1);
    const past = overscale && level === z && oz > z ? { oz } : {};
    for (let y = from(y0); y <= to(y0 + height); y++) for (let x = from(x0); x <= to(x0 + width); x++) out.push({ z: level, x, y, ...past });
  }
  return out.length <= MAX_AHEAD ? out : out.slice(0, MAX_AHEAD);
}

/** Is any part of the screen still without a tile of this source, coarse or sharp? */
export function hasGap(map, source) {
  const tm = manager(map, source);
  const tiles = tm?._inViewTiles?.getAllTiles?.();
  if (!tiles) return typeof map?.isSourceLoaded === 'function' && !map.isSourceLoaded(source);
  if (!tiles.length) return true; // nothing asked for yet
  const needed = tm.disha?.onScreen;
  const missing = tiles.filter((t) => !t.hasData() && (!needed || needed.has(t.tileID.key)));
  if (!missing.length) return false;
  const loaded = tiles.filter((t) => t.hasData()).map((t) => t.tileID);
  return missing.some((t) => !loaded.some((id) => t.tileID.isChildOf(id)));
}

/** Is everything the screen shows of this source there, and prepared for the current look of the map? */
export function isReady(map, source) {
  const tiles = manager(map, source)?._inViewTiles?.getAllTiles?.() || [];
  return !hasGap(map, source) && !tiles.some((t) => t.state === 'reloading' && isOnScreen(map, source, t.tileID.key));
}

/** Does the screen need this tile itself? Not so for one that is only held or loaded ahead. */
export function isOnScreen(map, source, key) {
  const own = manager(map, source)?.disha;
  return !own || own.onScreen.has(key);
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

/** The internet addresses of the tiles the map has loaded, also the ones held behind the scenes. */
export function tileAddresses(map, source) {
  const tm = manager(map, source);
  const tiles = tm?.getSource()?.tiles;
  if (!tiles) return [];
  return tm._inViewTiles.getAllTiles().filter((t) => t.hasData()).map((t) => t.tileID.canonical.url(tiles, map.getPixelRatio()));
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
    if (!tiles || !camera(tm) || typeof tm._removeTile !== 'function') continue;
    const again = tiles.filter((t) => t.state === 'errored').map((t) => t.tileID.key).filter((key) => failed.has(`${source}/${key}`));
    if (!again.length) continue;
    for (const key of again) tm._removeTile(key);
    refresh(tm); // what is still needed is added, and so loaded, afresh
    // Not so for the coarser tiles that the engine tried instead of the sharp ones that failed.
    asked.push(...again.filter((key) => tm.getTileByID(key)).map((key) => `${source}/${key}`));
  }
  return asked;
}
