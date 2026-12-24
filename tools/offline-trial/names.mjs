// What names do the saved tiles of a city hold? Saves the tiles of a few places, to work with here.
import fs from 'node:fs'; import path from 'node:path';
import { boxTiles, blockBox } from '../../js/offline.js';
const out = process.argv[2]; const { cities } = JSON.parse(fs.readFileSync('offline/cities.json'));
const planet = await (await fetch('https://tiles.openfreemap.org/planet')).json(); const url = planet.tiles[0];
fs.writeFileSync(path.join(out, 'planet.json'), JSON.stringify(planet));
for (const name of ['Jaipur', 'Hosur']) {
  const [, , , x, y, w, h] = cities.find((c) => c[0] === name); const tiles = boxTiles(blockBox(x, y, w, h)).filter(([z]) => z >= 8); const dir = path.join(out, name); fs.mkdirSync(dir, { recursive: true });
  let i = 0, bytes = 0; await Promise.all([0, 1, 2, 3].map(async () => { while (i < tiles.length) { const [z, tx, ty] = tiles[i++]; const r = await fetch(url.replace('{z}', z).replace('{x}', tx).replace('{y}', ty), { headers: { 'user-agent': 'DishaMaps-test/1 (+https://github.com/satyam8h/disha-maps)' } }); const b = Buffer.from(await r.arrayBuffer()); bytes += b.length; fs.writeFileSync(path.join(dir, `${z}_${tx}_${ty}.pbf`), b); } }));
  console.log(name, tiles.length, bytes);
}
