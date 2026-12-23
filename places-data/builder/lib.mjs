// The parts of the builder without files or network: which places belong to a category, what is
// kept of them, and how they are cut into small files ("leaves").

export const BASE = 2;       // degrees per square at level 0
export const MAX_LEVEL = 6;  // 2 / 2^6 = 0.03 degrees, about 3.4 km
export const LEAF = 800;     // a square with more places than this is cut in four
export const COVER = { west: 60, south: 5, east: 100, north: 40, step: 0.1 };

const FILTER = /\["([^"]+)"(!?[=~])"([^"]*)"\]/g;

/** An Overpass selector such as ["amenity"~"^(cafe|ice_cream)$"] as a test for a set of tags. */
export function matcher(sel) {
  const tests = [...sel.matchAll(FILTER)].map(([, key, op, value]) => {
    const re = op.endsWith('~') ? new RegExp(value) : null;
    const hit = (tags) => tags[key] !== undefined && (re ? re.test(tags[key]) : tags[key] === value);
    return op.startsWith('!') ? (tags) => !hit(tags) : hit;
  });
  if (!tests.length || sel.replace(FILTER, '')) throw new Error(`Cannot read selector ${sel}`);
  return (tags) => tests.every((t) => t(tags));
}

/** What `osmium tags-filter` must keep for these categories: ["nwr/amenity=cafe,ice_cream", ...]. */
export function osmiumFilters(categories) {
  const byKey = new Map();
  for (const sel of categories.flatMap((c) => c.sel)) {
    const [, key, op, value] = sel.matchAll(FILTER).next().value;
    if (op !== '=' && !/^\^\([\w|]+\)\$$/.test(value)) throw new Error(`Cannot read selector ${sel}`);
    const values = op === '=' ? [value] : value.slice(2, -2).split('|');
    byKey.set(key, new Set([...(byKey.get(key) || []), ...values]));
  }
  return [...byKey].map(([key, values]) => `nwr/${key}=${[...values].join(',')}`);
}

// What a place card in Disha can show (describeTags in js/places.js), and what says its kind.
const KEEP = new RegExp(`^(${[
  'name', 'name:en', 'name:hi', 'brand', 'operator', 'opening_hours', 'phone', 'contact:phone', 'phone:mobile', 'contact:mobile', 'website', 'contact:website',
  'url', 'operator:website', 'email', 'contact:email', 'wheelchair', 'takeaway', 'delivery', 'drive_through', 'outdoor_seating', 'internet_access', 'internet_access:fee',
  'diet:(vegetarian|vegan|halal)', 'payment:(upi|cards|credit_cards|debit_cards)', 'fee', 'capacity', 'stars', 'ele', 'start_date', 'fuel:\\w+', 'socket:\\w+', 'cuisine',
  'description', 'description:en', 'wikipedia', 'wikidata', 'wikimedia_commons', 'image', 'religion', 'atm', 'access', 'station',
  'addr:(full|housename|housenumber|street|suburb|neighbourhood|district|city|town|village|postcode|country)',
  'amenity', 'shop', 'tourism', 'leisure', 'historic', 'railway', 'aeroway', 'public_transport', 'natural', 'office',
].join('|')})$`);

export function keepTags(tags) {
  const out = {};
  for (const [k, v] of Object.entries(tags)) if (KEEP.test(k)) out[k] = String(v).slice(0, 255);
  return out;
}

/** "n12", "w12" (a line) or "a24" (an area: twice the way's id, or that plus 1 for a relation). */
export function osmId(id) {
  const m = String(id).match(/^([nwa])(\d+)$/);
  if (!m) return null;
  if (m[1] !== 'a') return m[1] + m[2];
  const n = BigInt(m[2]);
  return `${n % 2n ? 'r' : 'w'}${n / 2n}`;
}

/** The middle of the box around a GeoJSON geometry, as Overpass gives it: [lon, lat]. */
export function middle(geometry) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c) => {
    if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk);
  };
  walk(geometry.coordinates);
  return [(w + e) / 2, (s + n) / 2];
}

/** One line of `osmium export -f geojsonseq` -> [id, lat, lon, tags] or null. */
export function readPlace(line) {
  const f = JSON.parse(line.replace(/^\x1e/, ''));
  const id = osmId(f.id);
  if (!id || !f.geometry) return null;
  const [lon, lat] = middle(f.geometry);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return [id, +lat.toFixed(5), +lon.toFixed(5), f.properties || {}];
}

export const leafKey = (level, lon, lat) => {
  const size = BASE / 2 ** level;
  return `${level}_${Math.floor((lon + 180) / size)}_${Math.floor((lat + 90) / size)}`;
};

/** Cut places into squares of at most LEAF places -> Map(key -> places). */
export function cut(places, level = 0, out = new Map()) {
  const squares = new Map();
  for (const p of places) {
    const key = leafKey(level, p[2], p[1]);
    if (!squares.has(key)) squares.set(key, []);
    squares.get(key).push(p);
  }
  for (const [key, list] of squares) {
    if (list.length > LEAF && level < MAX_LEVEL) cut(list, level + 1, out);
    else out.set(key, list);
  }
  return out;
}

/** One bit per 0.1 degree square that has any place at all: where this data can be believed. */
export class Cover {
  constructor() {
    this.cols = Math.round((COVER.east - COVER.west) / COVER.step);
    this.rows = Math.round((COVER.north - COVER.south) / COVER.step);
    this.bits = new Uint8Array(Math.ceil(this.cols * this.rows / 8));
  }
  add(lon, lat) {
    const x = Math.floor((lon - COVER.west) / COVER.step + 1e-9), y = Math.floor((lat - COVER.south) / COVER.step + 1e-9);
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    this.bits[i >> 3] |= 1 << (i & 7);
  }
  toJSON() { return { ...COVER, cols: this.cols, rows: this.rows, bits: Buffer.from(this.bits).toString('base64') }; }
}
