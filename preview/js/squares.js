// How our files of places are cut (js/ownplaces.js, js/moreplaces.js): in squares "<level>_<x>_<y>", each level
// half the size of the one before. No DOM, no network.

const KM_PER_DEG = 111.32;

/** Around [lon, lat]: a box [w, s, e, n] that holds the circle of `radius` metres. */
export function boxAround([lon, lat], radius) {
  const dy = radius / 1000 / KM_PER_DEG;
  const dx = dy / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  return [lon - dx, lat - dy, lon + dx, lat + dy];
}

/** The files of a category that touch a box. `have` is a Set of the keys that exist. */
export function keysFor([w, s, e, n], have, { base, levels }) {
  const out = [];
  for (let level = 0; level <= levels; level++) {
    const size = base / 2 ** level;
    for (let x = Math.floor((w + 180) / size); x <= Math.floor((e + 180) / size); x++) {
      for (let y = Math.floor((s + 90) / size); y <= Math.floor((n + 90) / size); y++) {
        const key = `${level}_${x}_${y}`;
        if (have.has(key)) out.push(key);
      }
    }
  }
  return out;
}

/** Is there any place of ours in the 0.1 degree square of this point? Elsewhere we know nothing. */
export function isCovered([lon, lat], cover) {
  const x = Math.floor((lon - cover.west) / cover.step + 1e-9), y = Math.floor((lat - cover.south) / cover.step + 1e-9);
  if (x < 0 || y < 0 || x >= cover.cols || y >= cover.rows) return false;
  const i = y * cover.cols + x;
  return !!(cover.bytes[i >> 3] & (1 << (i & 7)));
}
