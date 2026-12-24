// The relay for live traffic: a Cloudflare Worker. Disha is a public web page, so a key inside it
// could be read by anyone. The page asks this relay, which adds the TomTom key and passes the answer on.
//
//   GET  /flow/{z}/{x}/{y}.png   the traffic colours for one map tile
//   POST /times                  how long a road takes now, and a faster way if there is one
//   GET  /check                  open it in a browser to see whether /times works
//   GET  /check-limits           open it to see how many roads in India TomTom has speed limits for (5 questions)
//
// To set up your own (free): make a Worker with this code, add your TomTom key to it as a secret named
// TOMTOM_API_KEY, put your site's address in SITE below, and the Worker's address in js/config.js.
// Never put the key itself in a file.

const SITE = 'https://satyam8h.github.io';
const AVOID = ['tollRoads', 'motorways', 'ferries'];

const text = (words, status) => new Response(words, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': SITE } });
const isSpot = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

/** Ask TomTom about a road: { from: [lat, lon], to: [lat, lon], line, better, after, avoid }. Null if that makes no sense. */
function askTimes(q, env) {
  if (!q || !isSpot(q.from) || !isSpot(q.to) || typeof q.line !== 'string' || !/^[?-~]{4,60000}$/.test(q.line)) return null;
  const p = new URLSearchParams({
    key: env.TOMTOM_API_KEY, traffic: 'true', travelMode: 'car', routeType: 'fastest',
    routeRepresentation: 'encodedPolyline', maxAlternatives: q.better ? '1' : '0',
  });
  p.append('extendedRouteRepresentation', 'distance');
  p.append('extendedRouteRepresentation', 'travelTime');
  if (q.better) {
    p.set('alternativeType', 'betterRoute');
    if (Number.isFinite(q.after) && q.after > 0) p.set('minDeviationDistance', String(Math.min(5000, Math.round(q.after))));
  }
  for (const a of AVOID) if (Array.isArray(q.avoid) && q.avoid.includes(a)) p.append('avoid', a);
  const at = (s) => s.map((n) => n.toFixed(6)).join(',');
  return fetch(`https://api.tomtom.com/routing/1/calculateRoute/${at(q.from)}:${at(q.to)}/json?${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ encodedPolyline: q.line, encodedPolylinePrecision: 5 }),
  });
}

async function times(request, env) {
  // Browsers always say which site a POST comes from.
  if (request.headers.get('Origin') !== SITE) return text('Forbidden', 403);
  const body = await request.text();
  let q = null;
  if (body.length < 70000) { try { q = JSON.parse(body); } catch { /* not JSON */ } }
  const asked = askTimes(q, env);
  if (!asked) return text('Bad request', 400);
  const res = await asked;
  return new Response(res.ok ? res.body : null, {
    status: res.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': SITE },
  });
}

/** A short drive in Delhi: ask for a road first, then ask about that road the way Disha does. */
async function check(env) {
  const from = [28.62889, 77.22107], to = [28.61566, 77.22981];
  const plain = await fetch(`https://api.tomtom.com/routing/1/calculateRoute/${from}:${to}/json?key=${env.TOMTOM_API_KEY}&routeRepresentation=encodedPolyline`);
  const line = plain.ok ? (await plain.json()).routes?.[0]?.legs?.[0]?.encodedPolyline : null;
  const res = line ? await askTimes({ from, to, line, better: true }, env) : plain;
  if (!res) return text('TomTom sent a road Disha cannot read.', 200);
  if (!res.ok) return text(`Not working yet. TomTom answered ${res.status}: ${(await res.text()).slice(0, 400)}`, 200);
  if (res === plain) return text('TomTom answered, but without a road.', 200);
  const r = (await res.json()).routes?.[0];
  if (!r?.progress?.length || !r.legs?.[0]?.encodedPolyline) return text('TomTom answered, but something Disha needs is missing from the answer.', 200);
  return text(`Working. Connaught Place to India Gate in Delhi: ${Math.round(r.summary.travelTimeInSeconds / 60)} min by car right now, ${(r.summary.lengthInMeters / 1000).toFixed(1)} km.`, 200);
}

// Real drives of different kinds, to see where TomTom knows the speed limit.
const DRIVES = [
  ['City: Connaught Place to India Gate, Delhi', [28.62889, 77.22107], [28.61566, 77.22981]],
  ['City: Majestic to Koramangala, Bengaluru', [12.97716, 77.57130], [12.93520, 77.62450]],
  ['Expressway: Panvel to Lonavala, Maharashtra', [18.98940, 73.11750], [18.75460, 73.40620]],
  ['Highway and towns: Jaipur to Ajmer, Rajasthan', [26.91240, 75.78730], [26.44990, 74.63990]],
];

const ask = (env, from, to, sectionType) => fetch(`https://api.tomtom.com/routing/1/calculateRoute/${from}:${to}/json?${new URLSearchParams({ key: env.TOMTOM_API_KEY, travelMode: 'car', sectionType })}`);

const metres = (a, b) => {
  const r = Math.PI / 180, x = (b.longitude - a.longitude) * r * Math.cos((a.latitude + b.latitude) / 2 * r), y = (b.latitude - a.latitude) * r;
  return Math.hypot(x, y) * 6371000;
};

/** How much of each drive has a speed limit, by distance, and whether lanes are answered at all. */
async function checkLimits(env) {
  const lines = [];
  for (const [name, from, to] of DRIVES) {
    const res = await ask(env, from, to, 'speedLimit');
    if (!res.ok) { lines.push(`${name}: TomTom answered ${res.status}: ${(await res.text()).slice(0, 300)}`); continue; }
    const r = (await res.json()).routes?.[0];
    if (!r) { lines.push(`${name}: no road came back.`); continue; }
    const points = r.legs.flatMap((l) => l.points);
    const has = new Set(), limits = new Set();
    for (const s of r.sections || []) {
      if (s.sectionType !== 'SPEED_LIMIT' || !(s.maxSpeedLimitInKmh > 0)) continue;
      limits.add(s.maxSpeedLimitInKmh);
      for (let i = s.startPointIndex; i < s.endPointIndex; i++) has.add(i);
    }
    let all = 0, known = 0;
    for (let i = 0; i + 1 < points.length; i++) { const d = metres(points[i], points[i + 1]); all += d; if (has.has(i)) known += d; }
    lines.push(`${name}: ${(all / 1000).toFixed(1)} km, speed limit known on ${all ? Math.round(known / all * 100) : 0}%. Limits: ${[...limits].sort((a, b) => a - b).join(', ') || 'none'}`);
  }
  const lanes = await ask(env, DRIVES[0][1], DRIVES[0][2], 'lanes');
  if (lanes.ok) {
    const found = ((await lanes.json()).routes?.[0]?.sections || []).filter((s) => s.sectionType === 'LANES').length;
    lines.push(`Lanes, Delhi drive: ${found} places with lane arrows.`);
  } else lines.push(`Lanes: TomTom answered ${lanes.status}: ${(await lanes.text()).slice(0, 300)}`);
  return text(lines.join('\n\n'), 200);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== SITE) return new Response('Forbidden', { status: 403 });

    const path = new URL(request.url).pathname;
    if (path === '/times' && request.method === 'POST') return times(request, env);
    if (path === '/check' && request.method === 'GET') return check(env);
    if (path === '/check-limits' && request.method === 'GET') return checkLimits(env);

    const tile = path.match(/^\/flow\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/);
    if (request.method !== 'GET' || !tile) return text('Not found', 404);

    const [, z, x, y] = tile;
    const res = await fetch(
      `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${z}/${x}/${y}.png?key=${env.TOMTOM_API_KEY}`
    );
    return new Response(res.ok ? res.body : null, {
      status: res.status,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': res.ok ? 'public, max-age=60' : 'no-store',
        'Access-Control-Allow-Origin': SITE,
      },
    });
  },
};
