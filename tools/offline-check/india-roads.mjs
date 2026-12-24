// A few real trips, to try size estimates on.   node india-roads.mjs <out folder>
import fs from 'node:fs';
import path from 'node:path';
const TRIPS = {
  'Jaipur to Ajmer': [[26.9124, 75.7873], [26.4499, 74.6399]], 'Manali to Leh': [[32.2432, 77.1892], [34.1526, 77.5771]], 'Delhi to Jaipur': [[28.6139, 77.2090], [26.9124, 75.7873]],
  'Delhi to Mumbai': [[28.6139, 77.2090], [19.0760, 72.8777]], 'Bengaluru to Chennai': [[12.9716, 77.5946], [13.0827, 80.2707]], 'Mumbai to Goa': [[19.0760, 72.8777], [15.4909, 73.8278]],
  'Kolkata to Digha': [[22.5726, 88.3639], [21.6266, 87.5074]], 'Delhi to Shimla': [[28.6139, 77.2090], [31.1048, 77.1734]], 'Kochi to Munnar': [[9.9312, 76.2673], [10.0889, 77.0595]], 'Delhi to Bengaluru': [[28.6139, 77.2090], [12.9716, 77.5946]],
};
const agent = 'DishaMaps-offline-check/1 (+https://github.com/satyam8h/disha-maps)';
const out = {};
for (const [name, ends] of Object.entries(TRIPS)) {
  const ask = { locations: ends.map(([lat, lon]) => ({ lat, lon })), costing: 'auto', directions_type: 'none' };
  try {
    const trip = (await (await fetch(`https://valhalla1.openstreetmap.de/route?json=${encodeURIComponent(JSON.stringify(ask))}`, { headers: { 'User-Agent': agent } })).json()).trip;
    out[name] = { km: Math.round(trip.summary.length), shape: trip.legs[0].shape };
    console.log(name, out[name].km, 'km');
  } catch (e) { console.log(name, String(e)); }
  await new Promise((s) => setTimeout(s, 1600));
}
fs.writeFileSync(path.join(process.argv[2], 'roads.json'), JSON.stringify(out));
