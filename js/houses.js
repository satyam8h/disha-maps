// The houses of India, close by. OpenStreetMap has few of them, so their outlines come from one very big open file
// (Google and Microsoft found them in satellite photos; the project VIDA put both together). The app reads only the
// few kilobytes of it that the screen needs. The file is a PMTiles archive: a list of contents that says where in the
// file each map tile is, in two steps, and the tiles. docs.protomaps.com/pmtiles
//
// It is an extra: without it, or on a phone that saves data, the map is as it always was.

export const HOUSES_SCHEME = 'disha-houses';
const KEEP = 60; // tiles to remember: a few streets around
const LISTS = 24; // lists of contents to remember, each for a region

/** The number of a tile in the file: along a curve that keeps neighbours together (Hilbert). */
export function tileNumber(z, x, y) {
  let d = (4 ** z - 1) / 3; // all tiles of the zooms before
  for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
    const rx = (x & s) > 0 ? 1 : 0, ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) { x = s - 1 - (x & (s - 1)); y = s - 1 - (y & (s - 1)); } else { x &= s - 1; y &= s - 1; }
      [x, y] = [y, x];
    } else { x &= s - 1; y &= s - 1; }
  }
  return d;
}

/** A list of contents: [{ id, run, length, offset }], sorted by id. */
export function readList(bytes) {
  let at = 0;
  const number = () => { let v = 0, k = 1, b; do { b = bytes[at++]; v += (b & 127) * k; k *= 128; } while (b > 127); return v; };
  const list = Array.from({ length: number() }, () => ({ id: 0, run: 0, length: 0, offset: 0 }));
  let id = 0;
  for (const e of list) e.id = id += number();
  for (const e of list) e.run = number();
  for (const e of list) e.length = number();
  list.forEach((e, i) => { const v = number(); e.offset = v ? v - 1 : i ? list[i - 1].offset + list[i - 1].length : 0; });
  return list;
}

/** The entry for a tile, or for the more detailed list that has it. */
export function findIn(list, id) {
  let a = 0, b = list.length - 1;
  while (a <= b) { const m = (a + b) >> 1; if (list[m].id === id) return list[m]; if (list[m].id < id) a = m + 1; else b = m - 1; }
  const e = list[b];
  return e && (!e.run || id - e.id < e.run) ? e : null;
}

const unpack = (buffer) => new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

export class Houses {
  constructor(url, get = (...a) => fetch(...a)) {
    this.url = url;
    this.get = get;
    this.lists = new Map(); // where it starts -> promise of a list
    this.tiles = new Map(); // tile number -> bytes, unpacked; the one used last is at the end
  }

  /** Can this phone read the file, and does it not mind the download? */
  get wanted() { return typeof DecompressionStream === 'function' && !globalThis.navigator?.connection?.saveData; }

  async _read(offset, length, signal) {
    const res = await this.get(this.url, { headers: { range: `bytes=${offset}-${offset + length - 1}` }, signal });
    if (res.status !== 206) { res.body?.cancel?.(); throw Object.assign(new Error(`houses ${res.status}`), { status: res.status === 200 ? 404 : res.status }); } // 200: all 208 GB. No, thank you
    return res.arrayBuffer();
  }

  _start() {
    this.start ||= this._read(0, 16384).then(async (b) => {
      const v = new DataView(b), n = (at) => Number(v.getBigUint64(at, true));
      if (v.getUint32(0) !== 0x504d5469 || v.getUint8(7) !== 3) throw new Error('not a PMTiles file'); // "PMTi", version 3
      const root = n(8);
      return { leaves: n(40), data: n(56), root: readList(new Uint8Array(await unpack(b.slice(root, root + n(16))))) };
    }).catch((e) => { this.start = null; throw e; });
    return this.start;
  }

  _list(offset, length) {
    let list = this.lists.get(offset);
    if (!list) {
      list = this._read(offset, length).then(unpack).then((b) => readList(new Uint8Array(b)));
      list.catch(() => this.lists.delete(offset));
      this.lists.set(offset, list);
      if (this.lists.size > LISTS) this.lists.delete(this.lists.keys().next().value);
    }
    return list;
  }

  async tile(z, x, y, signal) {
    const id = tileNumber(z, x, y), known = this.tiles.get(id);
    if (known) { this.tiles.delete(id); this.tiles.set(id, known); return known; }
    const { root, leaves, data } = await this._start();
    let e = findIn(root, id);
    for (let deep = 0; e && !e.run && deep < 3; deep++) e = findIn(await this._list(leaves + e.offset, e.length), id);
    const bytes = e?.run ? await unpack(await this._read(data + e.offset, e.length, signal)) : new ArrayBuffer(0);
    this.tiles.set(id, bytes);
    if (this.tiles.size > KEEP) this.tiles.delete(this.tiles.keys().next().value);
    return bytes;
  }

  /** For MapLibre's addProtocol(). The engine keeps what it gets, so it gets a copy. */
  load = async ({ url }, abort) => {
    if (!this.wanted) return { data: new ArrayBuffer(0) };
    const [z, x, y] = url.slice(HOUSES_SCHEME.length + 3).split('/').map(Number);
    return { data: (await this.tile(z, x, y, abort?.signal)).slice(0) };
  };
}
