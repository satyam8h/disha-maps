// The relay for street photos: a Cloudflare Worker. Disha is a public web page, so a key inside it could be read
// by anyone. The page asks this relay, which adds the Mapillary key and passes on the few photos worth showing.
//
//   GET /near/{lat},{lon}   up to 6 photos of the street near that spot: { photos: [{ id, image, tiny, year, by, ratio, away }] }
//   GET /check              open it in a browser to see whether the key works
//
// To set up your own (free): make a Worker with this code, add the "Client Token" of an app from
// https://www.mapillary.com/dashboard/developers to it as a secret named MAPILLARY_TOKEN, put your site's address
// in SITE below, and the Worker's address in js/config.js. Never put the key itself in a file.

const SITE = 'https://satyam8h.github.io';
const MOST = 6, REACH = 150, APART = 30; // photos; metres around the spot; metres between two photos
const FIELDS = 'id,thumb_256_url,thumb_1024_url,captured_at,compass_angle,computed_compass_angle,geometry,computed_geometry,creator.username,width,height,quality_score';

const say = (body, status = 200, keep = 'no-store') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': keep, 'Access-Control-Allow-Origin': SITE } });

const rad = Math.PI / 180;
const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111200, (a.lon - b.lon) * 111200 * Math.cos(a.lat * rad));
const bearing = (a, b) => (Math.atan2((b.lon - a.lon) * Math.cos(a.lat * rad), b.lat - a.lat) / rad + 360) % 360;

/** Near, looking towards the spot, sharp and not too old comes first; no two from nearly the same point. */
export function pick(list, spot, now = Date.now()) {
  const all = [];
  for (const p of Array.isArray(list) ? list : []) {
    const c = (p.computed_geometry || p.geometry)?.coordinates, image = p.thumb_1024_url;
    if (!image || !c || !(p.width >= 640) || !(p.height >= 480) || p.width / p.height > 2.4) continue;
    if (typeof p.quality_score === 'number' && p.quality_score < 0.35) continue;
    const at = { lat: c[1], lon: c[0] }, away = metres(spot, at);
    if (!(away <= REACH)) continue;
    const looks = p.computed_compass_angle ?? p.compass_angle;
    const off = Number.isFinite(looks) ? Math.abs(((looks - bearing(at, spot) + 540) % 360) - 180) : 90;
    const years = Math.max(0, (now - p.captured_at) / 31557600000) || 0;
    all.push({ at, rank: away + off * 0.6 + years * 6 + (0.7 - (p.quality_score ?? 0.6)) * 60, out: { id: String(p.id), image, tiny: p.thumb_256_url || '', year: p.captured_at ? new Date(p.captured_at).getUTCFullYear() : 0, by: p.creator?.username || '', ratio: +(p.width / p.height).toFixed(2), away: Math.round(away) } });
  }
  all.sort((a, b) => a.rank - b.rank);
  const best = [];
  for (const p of all) if (best.length < MOST && best.every((q) => metres(p.at, q.at) >= APART)) best.push(p);
  return best.map((p) => p.out);
}

async function near(spot, env) {
  const dy = REACH / 111200, dx = dy / Math.cos(spot.lat * rad);
  const box = [spot.lon - dx, spot.lat - dy, spot.lon + dx, spot.lat + dy].map((n) => n.toFixed(6)).join(',');
  const res = await fetch(`https://graph.mapillary.com/images?bbox=${box}&is_pano=false&limit=200&fields=${FIELDS}`, { headers: { Authorization: `OAuth ${env.MAPILLARY_TOKEN}` } });
  if (!res.ok) return { status: res.status };
  return { status: 200, photos: pick((await res.json()).data, spot) };
}

const SPOTS = [['Delhi, Connaught Place', 28.6315, 77.2167], ['Patna, Gandhi Maidan', 25.6175, 85.1415], ['Jaipur, Hawa Mahal', 26.9239, 75.8267], ['Bengaluru, MG Road', 12.9756, 77.6050], ['Hyderabad, Charminar', 17.3616, 78.4747], ['Sonepur', 25.6990, 85.1780]];

async function check(env) {
  if (!env.MAPILLARY_TOKEN) return say('The key is not here yet. Add it as a secret named MAPILLARY_TOKEN.');
  const out = [];
  for (const [name, lat, lon] of SPOTS) {
    const r = await near({ lat, lon }, env);
    if (r.status !== 200) return say(`Not working yet. Mapillary answered ${r.status}. Most often the key was not copied completely.`);
    out.push(`${name}: ${r.photos.length} photos${r.photos.length ? ` (${r.photos.map((p) => p.year).join(', ')})` : ''}`);
  }
  return say(`Working.\n\n${out.join('\n')}`);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin'), { pathname } = new URL(request.url);
    if (origin && origin !== SITE) return say('Forbidden', 403);
    if (request.method !== 'GET') return say('Not found', 404);
    if (pathname === '/check') return check(env);
    const m = pathname.match(/^\/near\/(-?\d{1,2}(?:\.\d{1,6})?),(-?\d{1,3}(?:\.\d{1,6})?)$/);
    if (!m || Math.abs(m[1]) > 85 || Math.abs(m[2]) > 180) return say('Not found', 404);
    if (!env.MAPILLARY_TOKEN) return say({ photos: [] });
    const r = await near({ lat: +m[1], lon: +m[2] }, env).catch(() => ({ status: 502 }));
    // (the addresses of the photos stop working after some time, so nothing is kept for long)
    return r.status === 200 ? say({ photos: r.photos }, 200, 'public, max-age=3600') : say({ photos: [] }, 502);
  },
};
