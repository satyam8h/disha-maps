// The catalogue is split into 4° x 4° squares ("tiles") so the app downloads only the cameras
// around what is on screen. index.json lists every square that has cameras, with a count and
// a middle point, which is all the app needs to draw the world view.

export const CELL = 4;

export function cellOf(lon, lat) {
  const x = Math.min(Math.floor((lon + 180) / CELL), 360 / CELL - 1);
  const y = Math.min(Math.floor((lat + 90) / CELL), 180 / CELL - 1);
  return `${x}_${y}`;
}

/** How a record looks in a tile: the record, plus its latest check in a compact form. */
export function forTile(rec, check) {
  const out = { ...rec };
  if (check) {
    const c = { at: Math.round(check.at / 1000), ok: check.ok };
    if (check.live !== undefined && check.live !== null) c.live = check.live;
    if (check.cors !== undefined) c.cors = check.cors;
    if (Number.isFinite(check.age)) c.age = check.age;
    if (check.why) c.why = check.why;
    if (check.photo) c.photo = check.photo;
    out.check = c;
  }
  if (out.prov && Number.isFinite(out.prov.at)) out.prov = { ...out.prov, at: Math.round(out.prov.at / 1000) };
  return out;
}

export function buildTiles(records, status) {
  const tiles = new Map();
  for (const r of records) {
    const key = cellOf(r.lon, r.lat);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(forTile(r, status[r.id]));
  }
  const cells = {};
  for (const [key, list] of tiles) {
    list.sort((a, b) => (a.id < b.id ? -1 : 1));
    const n = list.length;
    const lon = list.reduce((s, r) => s + r.lon, 0) / n;
    const lat = list.reduce((s, r) => s + r.lat, 0) / n;
    const video = list.filter((r) => r.kind === 'live' || r.kind === 'clip').length;
    cells[key] = { n, v: video, lon: Math.round(lon * 1e4) / 1e4, lat: Math.round(lat * 1e4) / 1e4 };
  }
  return { tiles, cells };
}
