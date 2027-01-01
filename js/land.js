// The ground of the map: how green it is, its mountains and the depth of the sea, as shapes in small tiles that
// come with the app (land/, made by tools/land). The whole world goes to zoom 5, South Asia to 8 and India to 10;
// land/index.json says which tiles there are from zoom 6 on. The map asks for them under an address of our own,
// 'disha-land://', so that one that does not exist costs no download: the engine then draws the coarser one larger.

export const LAND_SCHEME = 'disha-land';

/** "There is no such tile here." Not 404: the engine takes that for an empty tile, and draws nothing there. With any
 *  other refusal it looks for a coarser one. MapView._onError() knows this number, and that it is no trouble. */
export const NO_LAND = 410;
const missing = () => Object.assign(new Error('No land tile here'), { status: NO_LAND });

/** Is there a tile? index: { zoom: { x: [first y, last y, first, last, ...] } } */
export function hasLand(index, world, z, x, y) {
  if (z <= world) return true;
  const rows = index?.[z]?.[x] || [];
  for (let i = 0; i < rows.length; i += 2) if (y >= rows[i] && y <= rows[i + 1]) return true;
  return false;
}

/** The addresses of the land tiles that belong to these map tiles [[zoom, x, y], ...]: for a map that is saved (js/offline.js). */
export async function landFor(tiles, { path, world, maxzoom }, get = (...a) => fetch(...a)) {
  const index = await (await get(`${path}index.json`)).json();
  return tiles.filter(([z, x, y]) => z <= maxzoom && hasLand(index, world, z, x, y)).map(([z, x, y]) => `${path}${z}/${x}/${y}.pbf`);
}

export class Land {
  /** @param where { path, world } of CONFIG.land */
  constructor(where, get = (...a) => fetch(...a)) {
    this.where = where;
    this.get = get;
    this.index = null;
  }

  _index() {
    this.index ||= this.get(`${this.where.path}index.json`).then((r) => { if (!r.ok) throw new Error(`land index ${r.status}`); return r.json(); })
      .catch((e) => { this.index = null; throw e; });
    return this.index;
  }

  /** For MapLibre's addProtocol(). */
  load = async ({ url }, abort) => {
    const [z, x, y] = url.slice(LAND_SCHEME.length + 3).split('/').map(Number);
    if (z > this.where.world && !hasLand(await this._index(), this.where.world, z, x, y)) throw missing();
    const res = await this.get(`${this.where.path}${z}/${x}/${y}.pbf`, { signal: abort?.signal });
    if (!res.ok) throw Object.assign(new Error(`land ${res.status}`), { status: res.status === 404 ? NO_LAND : res.status });
    return { data: await res.arrayBuffer() };
  };
}
