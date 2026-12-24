// Cities and towns with the state they are in.   node india-places.mjs places.geojsonseq states.geojsonseq out.json
import fs from 'node:fs';
const [, , placesFile, statesFile, out] = process.argv;
const lines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const states = lines(statesFile).filter((f) => f.properties.admin_level === '4' && f.properties.boundary === 'administrative').map((f) => {
  const rings = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flat();
  let box = [180, 90, -180, -90];
  for (const r of rings) for (const [x, y] of r) { box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]; }
  const p = f.properties;
  return { id: f.id, name: p['name:en'] || p.name, hi: p['name:hi'] || '', code: p['ISO3166-2'] || p.ref || '', box, rings };
});
console.log(states.length, 'states:', states.map((s) => `${s.name} ${s.code} [${s.box.map((v) => v.toFixed(1))}]`).join('; '));
const inside = (rings, x, y) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const list = lines(placesFile).filter((f) => f.geometry.type === 'Point').map((f) => {
  const p = f.properties, [lon, lat] = f.geometry.coordinates;
  const s = states.find((q) => lon >= q.box[0] && lon <= q.box[2] && lat >= q.box[1] && lat <= q.box[3] && inside(q.rings, lon, lat));
  const keep = {};
  for (const k of ['place', 'name', 'name:en', 'name:hi', 'int_name', 'official_name', 'alt_name', 'alt_name:en', 'old_name', 'old_name:en', 'short_name', 'population', 'population:date', 'capital', 'admin_level', 'wikidata', 'is_in:state', 'is_in']) if (p[k]) keep[k] = p[k];
  return { id: f.id, lat: +lat.toFixed(5), lon: +lon.toFixed(5), state: s?.name || '', ...keep };
});
fs.writeFileSync(out, JSON.stringify({ states: states.map(({ rings, ...s }) => s), places: list }));
console.log(list.length, 'places;', list.filter((p) => p.place === 'city').length, 'cities; without state', list.filter((p) => !p.state).length);
