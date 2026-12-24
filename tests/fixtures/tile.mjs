// Makes a small vector tile with names in it, as OpenFreeMap's are (OpenMapTiles schema).
const varint = (n) => { const out = []; while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); return out; };
const part = (field, bytes) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
const number = (field, n) => [...varint(field * 8), ...varint(n)];
const text = (field, s) => part(field, [...new TextEncoder().encode(s)]);
const zigzag = (n) => (n < 0 ? -n * 2 - 1 : n * 2);

/**
 * @param things [{ layer, tags, lon, lat, line }], or roads: { layer, tags, path: [[lon, lat], ...] }, which are whole
 *   in every tile they touch (the real ones are cut a little outside of it)
 * @param id [z, x, y]: only what lies in this tile is in it
 */
export function makeTile(things, [z, tx, ty]) {
  const layers = new Map();
  const unit = (lon, lat) => { const s = Math.sin((lat * Math.PI) / 180); return [Math.round((((lon + 180) / 360) * 2 ** z - tx) * 4096), Math.round(((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z - ty) * 4096)]; };
  for (const f of things) {
    if (f.path) {
      const P = f.path.map(([lon, lat]) => unit(lon, lat)), X = P.map((p) => p[0]), Y = P.map((p) => p[1]);
      if (Math.max(...X) < 0 || Math.min(...X) > 4096 || Math.max(...Y) < 0 || Math.min(...Y) > 4096) continue;
      if (!layers.has(f.layer)) layers.set(f.layer, { keys: [], values: [], features: [] });
      const l = layers.get(f.layer), pairs = [];
      for (const [k, v] of Object.entries(f.tags)) { if (!l.keys.includes(k)) l.keys.push(k); l.values.push(typeof v === 'number' ? (v < 0 ? number(6, zigzag(v)) : number(5, v)) : text(1, v)); pairs.push(...varint(l.keys.indexOf(k)), ...varint(l.values.length - 1)); }
      const shape = [9, zigzag(P[0][0]), zigzag(P[0][1]), (P.length - 1) * 8 + 2, ...P.slice(1).flatMap((p, i) => [zigzag(p[0] - P[i][0]), zigzag(p[1] - P[i][1])])];
      l.features.push([...part(2, pairs), ...number(3, 2), ...part(4, shape.flatMap(varint))]);
      continue;
    }
    const s = Math.sin((f.lat * Math.PI) / 180);
    const x = Math.floor((((f.lon + 180) / 360) * 2 ** z - tx) * 4096), y = Math.floor(((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z - ty) * 4096);
    if (x < 0 || y < 0 || x >= 4096 || y >= 4096) continue;
    if (!layers.has(f.layer)) layers.set(f.layer, { keys: [], values: [], features: [] });
    const l = layers.get(f.layer), pairs = [];
    for (const [k, v] of Object.entries(f.tags)) {
      if (!l.keys.includes(k)) l.keys.push(k);
      l.values.push(typeof v === 'number' ? number(5, v) : text(1, v));
      pairs.push(...varint(l.keys.indexOf(k)), ...varint(l.values.length - 1));
    }
    // a line goes to the spot from its left and on to its right
    const shape = f.line ? [9, zigzag(x - 50), zigzag(y), 18, zigzag(50), 0, zigzag(50), 0] : [9, zigzag(x), zigzag(y)];
    l.features.push([...part(2, pairs), ...number(3, f.line ? 2 : 1), ...part(4, shape.flatMap(varint))]);
  }
  return new Uint8Array([['water', { keys: ['class'], values: [text(1, 'ocean')], features: [] }], ...layers].flatMap(([name, l]) =>
    part(3, [...number(15, 2), ...text(1, name), ...l.features.flatMap((f) => part(2, f)), ...l.keys.flatMap((k) => text(3, k)), ...l.values.flatMap((v) => part(4, v)), ...number(5, 4096)])));
}
