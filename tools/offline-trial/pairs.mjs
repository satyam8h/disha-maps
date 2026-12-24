// Trips between cities from the online router, to compare with: node pairs.mjs <out>
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path';
const { cities, states } = JSON.parse(fs.readFileSync('offline/cities.json')), W = 16384;
const lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / W))) * 180) / Math.PI, lon = (x) => (x / W) * 360 - 180;
const C = cities.filter((c) => c[2] >= 0).map(([name, , st, x, y, w, h]) => ({ name, st: states[st][0], lon: lon(x + w / 2), lat: lat(y + h / 2) }));
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const far = (a, b) => Math.hypot((a.lon - b.lon) * Math.cos(a.lat / 57.3), a.lat - b.lat) * 111.3;
const pairs = [];
for (const [lo, hi, n] of [[40, 120, 22], [120, 300, 22], [300, 700, 16], [700, 1400, 10]]) for (let k = 0, g = 0; k < n && g < 5000; g++) { const a = C[Math.floor(rnd() * C.length)], b = C[Math.floor(rnd() * C.length)], d = far(a, b); if (d > lo && d < hi) { pairs.push([a, b]); k++; } }
const by = (n) => C.find((c) => c.name === n); for (const [a, b] of [['Jaipur', 'Udaipur'], ['Mumbai', 'Pune'], ['Delhi', 'Jaipur'], ['Bengaluru', 'Chennai'], ['Lucknow', 'Agra'], ['Kolkata', 'Digha'], ['Chandigarh', 'Shimla'], ['Hyderabad', 'Vijayawada']]) if (by(a) && by(b)) pairs.push([by(a), by(b)]);
const out = [];
for (const [a, b] of pairs) {
  for (const costing of ['auto', 'motorcycle'].slice(0, far(a, b) < 300 && out.length % 5 === 0 ? 2 : 1)) {
    try {
      const r = await fetch('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Disha maps test (github.com/satyam8h/disha-maps)' }, body: JSON.stringify({ locations: [a, b].map(({ lat, lon }) => ({ lat, lon })), costing, units: 'kilometers' }), signal: AbortSignal.timeout(60000) });
      const j = await r.json(), l = j.trip?.legs[0];
      out.push({ a, b, costing, km: l?.summary.length, sec: l?.summary.time, shape: l?.shape, steps: l?.maneuvers.map((m) => [m.type, m.instruction, m.length, m.begin_shape_index]), error: j.error });
    } catch (e) { out.push({ a, b, costing, error: String(e) }); }
    await new Promise((r) => setTimeout(r, 2500));
  }
}
fs.writeFileSync(path.join(process.argv[2], 'pairs.json.gz'), zlib.gzipSync(JSON.stringify(out)));
console.log('asked', out.length, 'without a route', out.filter((o) => !o.km).length, out.filter((o) => o.error).slice(0, 5).map((o) => o.error));
