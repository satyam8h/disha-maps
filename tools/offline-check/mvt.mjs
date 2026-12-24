// A small reader for vector tiles: layer names, the tags of each thing, and where it is.
export function readTile(bytes) {
  const layers = {};
  let p = 0;
  const varint = () => { let v = 0, m = 1, b; do { b = bytes[p++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; };
  const text = (end) => { const s = new TextDecoder().decode(bytes.subarray(p, end)); p = end; return s; };
  const fields = (end, on) => {
    while (p < end) {
      const key = varint(), field = key >> 3, wire = key & 7;
      if (wire === 2) { const stop = varint() + p; on(field, stop); p = stop; } else if (wire === 0) on(field, null, varint()); else if (wire === 5) { on(field, null, new DataView(bytes.buffer, bytes.byteOffset + p, 4).getFloat32(0, true)); p += 4; } else if (wire === 1) { on(field, null, new DataView(bytes.buffer, bytes.byteOffset + p, 8).getFloat64(0, true)); p += 8; } else throw new Error('not a vector tile');
    }
  };
  const packed = (end) => { const out = []; while (p < end) out.push(varint()); return out; };
  fields(bytes.length, (field, end) => {
    if (field !== 3) return;
    const layer = { name: '', extent: 4096, keys: [], values: [], things: [] };
    fields(end, (f, stop, v) => {
      if (f === 1) layer.name = text(stop);
      else if (f === 5) layer.extent = v;
      else if (f === 3) layer.keys.push(text(stop));
      else if (f === 4) { let value = null; fields(stop, (g, s, n) => { value = g === 1 ? text(s) : g === 7 ? !!n : g === 6 ? (n % 2 ? -(n + 1) / 2 : n / 2) : n; }); layer.values.push(value); } else if (f === 2) {
        const thing = { type: 0, tags: [], shape: [] };
        fields(stop, (g, s, n) => { if (g === 3) thing.type = n; else if (g === 2) thing.tags = packed(s); else if (g === 4) thing.shape = packed(s); });
        layer.things.push(thing);
      }
    });
    layers[layer.name] = layer;
  });
  return layers;
}

export function tagsOf(layer, thing) {
  const out = {};
  for (let i = 0; i < thing.tags.length; i += 2) out[layer.keys[thing.tags[i]]] = layer.values[thing.tags[i + 1]];
  return out;
}

/** All corner points of a thing, in the tile's own grid. */
export function pointsOf(thing) {
  const out = [];
  let x = 0, y = 0;
  const g = thing.shape;
  for (let i = 0; i < g.length;) {
    const cmd = g[i] & 7, n = g[i] >> 3; i++;
    if (cmd === 7) continue;
    for (let k = 0; k < n; k++) { x += (g[i] >> 1) ^ -(g[i] & 1); y += (g[i + 1] >> 1) ^ -(g[i + 1] & 1); i += 2; out.push([x, y]); }
  }
  return out;
}

export function lonLat([z, tx, ty], extent, [px, py]) {
  const n = 2 ** z;
  return [((tx + px / extent) / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + py / extent)) / n))) * 180) / Math.PI];
}
