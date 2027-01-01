// Roads between villages that OpenStreetMap does not have yet. They come from the survey of the rural roads
// programme (PMGSY), Ministry of Rural Development, in small tiles of one zoom level (roads/, made by tools/roads);
// roads/index.json says which squares have any. They are only drawn: directions do not know them.
//
// An extra: without them the map is as it always was.

import { hasLand } from './land.js';

export const VILLAGE_SCHEME = 'disha-roads';

/** The files that belong to these map tiles [[zoom, x, y], ...]: for a map that is saved (js/offline.js). */
export async function villageFor(tiles, { path, zoom }, get = (...a) => fetch(...a)) {
  const index = await (await get(`${path}index.json`)).json();
  return tiles.filter(([z, x, y]) => z === zoom && hasLand(index, -1, z, x, y)).map(([z, x, y]) => `${path}${z}/${x}/${y}.pbf`);
}

export class VillageRoads {
  /** @param where { path, zoom } of CONFIG.village */
  constructor(where, get = (...a) => fetch(...a)) {
    this.where = where;
    this.get = get;
    this.index = null;
  }

  _index() {
    this.index ||= this.get(`${this.where.path}index.json`).then((r) => { if (!r.ok) throw Object.assign(new Error(`roads index ${r.status}`), { status: r.status }); return r.json(); })
      .catch((e) => { this.index = null; throw e; });
    return this.index;
  }

  /** For MapLibre's addProtocol(). A square without roads costs no download. */
  load = async ({ url }, abort) => {
    const [z, x, y] = url.slice(VILLAGE_SCHEME.length + 3).split('/').map(Number);
    if (!hasLand(await this._index(), -1, z, x, y)) return { data: new ArrayBuffer(0) };
    const res = await this.get(`${this.where.path}${z}/${x}/${y}.pbf`, { signal: abort?.signal });
    if (!res.ok) throw Object.assign(new Error(`roads ${res.status}`), { status: res.status });
    return { data: await res.arrayBuffer() };
  };
}
