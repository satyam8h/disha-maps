// The relay for live traffic: a Cloudflare Worker. Disha is a public web page, so a key inside it
// could be read by anyone. The page asks this relay, which adds the TomTom key and passes the answer on.
//
//   GET  /flow/{z}/{x}/{y}.png   the traffic colours for one map tile
//   GET  /alerts/{z}/{x}/{y}.pbf the closed roads and road works in one map tile
//   GET  /alert/{id}              since when one of them has been there
//   POST /times                  how long a road takes now, a faster way if there is one, and the speed limits
//   GET  /check                  open it in a browser to see whether /times works
//   GET  /check-limits           open it to see whether speed limits and lane arrows come back (4 questions)
//   GET  /check-alerts           open it to see how many road alerts there are in a few cities (8 questions)
//
// To set up your own (free): make a Worker with this code, add your TomTom key to it as a secret named
// TOMTOM_API_KEY, put your site's address in SITE below, and the Worker's address in js/config.js.
// Never put the key itself in a file.

const SITE = 'https://satyam8h.github.io';
const AVOID = ['tollRoads', 'motorways', 'ferries'];

const text = (words, status) => new Response(words, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': SITE } });
const isSpot = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

/** Ask TomTom about a road: { from: [lat, lon], to: [lat, lon], line, better, after, avoid, limits }. Null if that makes no sense. */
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
  if (q.limits) p.append('sectionType', 'speedLimit');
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

const DELHI = [[28.62889, 77.22107], [28.61566, 77.22981]]; // Connaught Place to India Gate
const PUNE_ROAD = [[18.98940, 73.11750], [18.75460, 73.40620]]; // Panvel to Lonavala

/** A short drive in Delhi: ask for a road first, then ask about that road the way Disha does. */
async function check(env) {
  const [from, to] = DELHI;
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

/** The same for speed limits, on a city drive and a highway, and whether TomTom has lane arrows there. */
async function checkLimits(env) {
  const out = [];
  const get = (from, to, more) => fetch(`https://api.tomtom.com/routing/1/calculateRoute/${from}:${to}/json?key=${env.TOMTOM_API_KEY}&${more}`);
  for (const [name, [from, to]] of [['Delhi', DELHI], ['Panvel to Lonavala', PUNE_ROAD]]) {
    const plain = await get(from, to, 'routeRepresentation=encodedPolyline&sectionType=lanes&instructionsType=text&language=en-GB');
    if (!plain.ok) { out.push(`${name}: TomTom answered ${plain.status}: ${(await plain.text()).slice(0, 300)}`); continue; }
    const road = (await plain.json()).routes?.[0];
    const lanes = (road?.sections || []).filter((s) => s.sectionType === 'LANES').length;
    const line = road?.legs?.[0]?.encodedPolyline;
    const res = line ? await askTimes({ from, to, line, limits: true }, env) : null;
    if (!res?.ok) { out.push(`${name}: no speed limits. TomTom answered ${res ? `${res.status}: ${(await res.text()).slice(0, 300)}` : 'without a road'}`); continue; }
    const kmh = ((await res.json()).routes?.[0]?.sections || []).filter((s) => s.sectionType === 'SPEED_LIMIT').map((s) => s.maxSpeedLimitInKmh);
    out.push(`${name}: ${kmh.length ? `speed limits working (${[...new Set(kmh)].sort((a, b) => a - b).join(', ')} km/h)` : 'no speed limits came back'}. Places with lane arrows: ${lanes}.`);
  }
  return text(out.join('\n\n'), 200);
}

const KINDS = { 0: 'unknown', 1: 'accident', 2: 'fog', 3: 'danger', 4: 'rain', 5: 'ice', 6: 'jam', 7: 'lane closed', 8: 'road closed', 9: 'road works', 10: 'wind', 11: 'flooding', 14: 'broken-down vehicle' };
// West, south, east, north. TomTom allows at most 10,000 square km for one question.
const ALERT_PLACES = {
  Delhi: '76.85,28.40,77.45,28.88', Mumbai: '72.77,18.89,73.15,19.30', Bengaluru: '77.40,12.80,77.80,13.15', Patna: '84.90,25.45,85.45,25.75',
  'Mumbai-Pune road': '73.10,18.60,73.85,19.05', 'Gaya, Bihar': '84.70,24.50,85.50,25.20', London: '-0.45,51.30,0.20,51.68', 'New York': '-74.10,40.58,-73.75,40.88',
};
const ALERT_FIELDS = '{incidents{type,properties{iconCategory,events{description},startTime,endTime,from,to,length,delay,roadNumbers,lastReportTime,numberOfReports,probabilityOfOccurrence}}}';
let alertsSeen = null; // the last answer, so that opening the page again and again costs nothing

/** How many road alerts TomTom has right now in a few cities, by kind, with examples (8 questions, at most every 10 minutes). */
async function checkAlerts(env) {
  if (alertsSeen && Date.now() - alertsSeen.at < 600e3) return text(alertsSeen.words, 200);
  const out = await Promise.all(Object.entries(ALERT_PLACES).map(async ([name, bbox]) => {
    const p = new URLSearchParams({ key: env.TOMTOM_API_KEY, bbox, fields: ALERT_FIELDS, language: 'en-GB', timeValidityFilter: 'present' });
    const res = await fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?${p}`);
    if (!res.ok) return `${name}: TomTom answered ${res.status}: ${(await res.text()).slice(0, 200)}`;
    const all = ((await res.json()).incidents || []).map((i) => i.properties || {});
    const n = {};
    for (const a of all) { const k = KINDS[a.iconCategory] || `kind ${a.iconCategory}`; n[k] = (n[k] || 0) + 1; }
    const show = all.filter((a) => a.iconCategory !== 6).slice(0, 6).map((a) => `  - ${KINDS[a.iconCategory]}: ${(a.events || []).map((e) => e.description).join(', ')} | ${a.from || '?'} to ${a.to || '?'} | ${(a.roadNumbers || []).join('/') || 'no number'} | since ${a.startTime || '?'} until ${a.endTime || '?'} | last report ${a.lastReportTime || '?'} | ${a.probabilityOfOccurrence || ''}`);
    return [`${name}: ${all.length} alerts. ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(', ')}`, ...show].join('\n');
  }));
  const words = `${new Date().toISOString()}\n\n${out.join('\n\n')}`;
  if (!/TomTom answered/.test(words)) alertsSeen = { at: Date.now(), words };
  return text(words, 200);
}

/** One map piece with the road alerts in it (a vector tile). Cloudflare keeps it for two minutes, so that many people looking at one city cost one question. */
async function alertTile(z, x, y, env) {
  const p = new URLSearchParams({ key: env.TOMTOM_API_KEY, tags: '[icon_category,description,delay,road_type,magnitude,id,end_date,probability_of_occurrence,road_category,traffic_road_coverage,left_hand_traffic]' });
  const res = await fetch(`https://api.tomtom.com/traffic/map/4/tile/incidents/${z}/${x}/${y}.pbf?${p}`, { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 120, '400-599': 0 } } });
  return new Response(res.ok ? res.body : null, {
    status: res.status,
    headers: { 'Content-Type': 'application/x-protobuf', 'Cache-Control': res.ok ? 'public, max-age=120' : 'no-store', 'Access-Control-Allow-Origin': SITE, 'X-Kept': res.headers.get('CF-Cache-Status') || 'none' },
  });
}

/** Since when one alert has been there, which the map pieces do not say. Only for Disha: these questions are few (2,500 a month). */
async function alertDetail(id, request, env) {
  if (request.headers.get('Origin') !== SITE) return text('Forbidden', 403);
  const p = new URLSearchParams({ key: env.TOMTOM_API_KEY, ids: id, fields: '{incidents{type,properties{id,iconCategory,events{description},startTime,endTime,from,to,length,roadNumbers,lastReportTime}}}', language: 'en-GB' });
  const res = await fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?${p}`, { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 1800, '400-599': 0 } } });
  return new Response(res.ok ? res.body : null, { status: res.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': res.ok ? 'public, max-age=1800' : 'no-store', 'Access-Control-Allow-Origin': SITE, 'X-Kept': res.headers.get('CF-Cache-Status') || 'none' } });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== SITE) return new Response('Forbidden', { status: 403 });

    const path = new URL(request.url).pathname;
    if (path === '/times' && request.method === 'POST') return times(request, env);
    if (path === '/check' && request.method === 'GET') return check(env);
    if (path === '/check-limits' && request.method === 'GET') return checkLimits(env);
    if (path === '/check-alerts' && request.method === 'GET') return checkAlerts(env);
    const alert = path.match(/^\/alerts\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.pbf$/);
    if (alert && request.method === 'GET') return alertTile(alert[1], alert[2], alert[3], env);
    const one = path.match(/^\/alert\/([\w-]{4,120})$/);
    if (one && request.method === 'GET') return alertDetail(one[1], request, env);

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
