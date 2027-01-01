// The names in a map tile (Mapbox Vector Tile, OpenMapTiles schema): streets, areas, shops, stations...
// The map draws them, so a saved map has them already, and searching in them costs no download.
// Only the few parts of the format that this needs are read, and layers without names are skipped whole.

const LAYERS = new Set(['place', 'poi', 'transportation_name', 'park', 'water_name', 'mountain_peak', 'aerodrome_label']);
const KEYS = new Set(['name', 'name:en', 'name_en', 'name:latin', 'name:hi', 'class', 'subclass', 'rank', 'ref', 'capital']);
const utf8 = new TextDecoder();

/** Walks through a protobuf message: calls field(number, wireType, reader) and skips what is not read. */
class Reader {
  constructor(bytes, pos = 0, end = bytes.length) { this.b = bytes; this.pos = pos; this.end = end; }
  varint() {
    let v = 0, mul = 1, byte;
    do { byte = this.b[this.pos++]; v += (byte & 127) * mul; mul *= 128; } while (byte & 128 && this.pos < this.end);
    return v;
  }
  /** The part that comes now, as a reader of its own. */
  part() { const n = this.varint(), r = new Reader(this.b, this.pos, Math.min(this.end, this.pos + n)); this.pos += n; return r; }
  text() { const r = this.part(); return utf8.decode(r.b.subarray(r.pos, r.end)); }
  skip(type) { if (type === 0) this.varint(); else if (type === 1) this.pos += 8; else if (type === 2) { const n = this.varint(); this.pos += n; } else if (type === 5) this.pos += 4; else throw new Error('Not a map tile'); }
  each(field) {
    while (this.pos < this.end) {
      const tag = this.varint(), before = this.pos;
      field(Math.floor(tag / 8), tag & 7, this);
      if (this.pos === before) this.skip(tag & 7);
    }
  }
}

function valueOf(r) {
  let out = null;
  r.each((n, type, v) => { if (n === 1) out = v.text(); else if (n >= 4 && n <= 7) { const x = v.varint(); out = n === 6 ? (x % 2 ? -(x + 1) / 2 : x / 2) : x; } });
  return out;
}

/** The middle of a feature, in the tile's own units: the point, or for a line the vertex half way. */
function middle(r) {
  const pts = [];
  let x = 0, y = 0;
  while (r.pos < r.end) {
    const cmd = r.varint(), id = cmd & 7, times = cmd >> 3;
    if (id === 7) continue;
    for (let i = 0; i < times && r.pos < r.end; i++) {
      const dx = r.varint(), dy = r.varint();
      x += dx % 2 ? -(dx + 1) / 2 : dx / 2;
      y += dy % 2 ? -(dy + 1) / 2 : dy / 2;
      pts.push([x, y]);
    }
  }
  return pts[pts.length >> 1] || null;
}

/**
 * All named things in a tile -> [{ layer, tags, lon, lat }], in the order of the file.
 * What lies in the margin around the tile belongs to the tile next to it and is left out.
 */
export function namesIn(buffer, [z, tx, ty]) {
  const out = [], size = 2 ** z;
  new Reader(new Uint8Array(buffer)).each((n, type, tile) => {
    if (n !== 3) return;
    const start = tile.part();
    let layer = '', extent = 4096;
    const keys = [], values = [], features = [];
    new Reader(start.b, start.pos, start.end).each((f, _, r) => { if (f === 1) { layer = r.text(); if (!LAYERS.has(layer)) r.pos = r.end; } });
    if (!LAYERS.has(layer)) return;
    start.each((f, _, r) => {
      if (f === 2) features.push(r.part());
      else if (f === 3) keys.push(r.text());
      else if (f === 4) values.push(r.part());
      else if (f === 5) extent = r.varint();
    });
    const known = [];
    const value = (i) => (known[i] === undefined ? (known[i] = valueOf(values[i])) : known[i]);
    for (const feature of features) {
      const tags = {};
      let shape = null;
      feature.each((f, _, r) => {
        if (f === 2) { const p = r.part(); while (p.pos < p.end) { const k = keys[p.varint()], v = p.varint(); if (KEYS.has(k)) tags[k] = value(v); } }
        else if (f === 4) shape = r.part();
      });
      if (!shape || !(tags.name || tags['name:latin'] || tags.ref || layer === 'poi')) continue; // (an ATM without a name is an ATM)
      const at = middle(shape);
      if (!at || at[0] < 0 || at[1] < 0 || at[0] >= extent || at[1] >= extent) continue;
      out.push({ layer, tags, lon: ((tx + at[0] / extent) / size) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + at[1] / extent)) / size))) * 180) / Math.PI });
    }
  });
  return out;
}
