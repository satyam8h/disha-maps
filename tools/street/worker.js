// The relay for street photos: a Cloudflare Worker. Disha is a public web page, so a key inside it could be read
// by anyone. The page asks this relay, which adds the Mapillary key and passes on the few photos worth showing.
//
//   GET /around/{lat},{lon}  up to 4 photos of the street near that spot, from Mapillary and Panoramax:
//                            { photos: [{ id, from, image, tiny, large, year, by, licence, ratio, away }] }
//   GET /own/{id},{id}       the photos with these numbers, of Panoramax or Mapillary, in the same shape: OpenStreetMap names
//                            them for a place
//   GET /near/{lat},{lon}    as /around, from Mapillary alone (Disha asked this until January 2027)
//   GET /check              open it in a browser to see whether the key works
//
// Panoramax needs no key. It is asked here too because each of its answers is 8 kB a photo, and a phone needs 300 bytes.
//
// To set up your own (free): make a Worker with this code, add the "Client Token" of an app from
// https://www.mapillary.com/dashboard/developers to it as a secret named MAPILLARY_TOKEN, put your site's address
// in SITE below, and the Worker's address in js/config.js. Never put the key itself in a file.

const SITE = 'https://satyam8h.github.io';
const MOST = 4, REACH = 150, APART = 60; // photos; metres around the spot; metres between two photos
const FIELDS = 'id,thumb_256_url,thumb_1024_url,captured_at,compass_angle,computed_compass_angle,geometry,computed_geometry,creator.username,width,height,quality_score';

const say = (body, status = 200, keep = 'no-store') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': keep, 'Access-Control-Allow-Origin': SITE } });

const rad = Math.PI / 180;
const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111200, (a.lon - b.lon) * 111200 * Math.cos(a.lat * rad));
const bearing = (a, b) => (Math.atan2((b.lon - a.lon) * Math.cos(a.lat * rad), b.lat - a.lat) / rad + 360) % 360;

function rankOf(at, spot, looks, time, quality, now) {
  const off = Number.isFinite(looks) ? Math.abs(((looks - bearing(at, spot) + 540) % 360) - 180) : 90;
  const years = Math.max(0, (now - time) / 31557600000) || 0;
  return metres(spot, at) + off * 0.6 + years * 6 + (0.7 - quality) * 60;
}

const LICENCES = { 'CC-BY-SA-4.0': 'CC BY-SA 4.0', 'etalab-2.0': 'Licence Ouverte 2.0' };
/** One photo in the answer of Panoramax -> what /around needs, or null: no 360° ones, they are bent when seen flat. */
export function ofPanoramax(f) {
  const p = f?.properties || {}, c = f?.geometry?.coordinates, a = f?.assets || {}, lens = p['pers:interior_orientation'] || {}, licence = LICENCES[p.license];
  if (!licence || !c || !/^https:/.test(a.thumb?.href || '') || lens.field_of_view === 360 || (p['geovisio:status'] && p['geovisio:status'] !== 'ready')) return null;
  const who = (f.providers || []).map((x) => x.name).filter((n) => n && n !== 'mapcomplete').pop() || '';
  const [w, h] = lens.sensor_array_dimensions || [], turned = /^[5-8]$/.test(p.exif?.['Exif.Image.Orientation'] || ''), ratio = w > 0 && h > 0 ? (turned ? h / w : w / h) : 4 / 3, time = Date.parse(p.datetime);
  if (ratio > 2.4) return null;
  return { at: { lat: c[1], lon: c[0] }, looks: p['view:azimuth'], time, out: { id: String(f.id), from: 'panoramax', image: a.thumb.href, tiny: '', large: a.sd?.href || '', year: time ? new Date(time).getUTCFullYear() : 0, by: who, licence, ratio: +ratio.toFixed(2) } };
}
/** Photos sent in for one place (a plate, a menu, the inside of a shop) are not of the street. */
const forPlace = (f) => (f.providers || []).some((x) => x.name === 'mapcomplete');
const askPanoramax = async (query) => {
  const res = await fetch(`https://api.panoramax.xyz/api/search?${query}`, { headers: { 'User-Agent': 'DishaMaps/1.0 (https://github.com/satyam8h/disha-maps)' }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Panoramax ${res.status}`);
  return (await res.json()).features || [];
};

/** Near, looking towards the spot, sharp and not too old comes first; no two from nearly the same point. */
export function pick(list, spot, now = Date.now()) {
  const all = [];
  for (const p of Array.isArray(list) ? list : []) {
    const c = (p.computed_geometry || p.geometry)?.coordinates, image = p.thumb_1024_url;
    if (p.out) { // one of Panoramax
      const away = metres(spot, p.at);
      if (away <= REACH) all.push({ at: p.at, rank: rankOf(p.at, spot, p.looks, p.time, 0.6, now), out: { ...p.out, away: Math.round(away) } });
      continue;
    }
    if (!image || !c || !(p.width >= 640) || !(p.height >= 480) || p.width / p.height > 2.4) continue;
    if (typeof p.quality_score === 'number' && p.quality_score < 0.35) continue;
    const at = { lat: c[1], lon: c[0] }, away = metres(spot, at);
    if (!(away <= REACH)) continue;
    all.push({ at, rank: rankOf(at, spot, p.computed_compass_angle ?? p.compass_angle, p.captured_at, p.quality_score ?? 0.6, now), out: { id: String(p.id), image, tiny: p.thumb_256_url || '', year: p.captured_at ? new Date(p.captured_at).getUTCFullYear() : 0, by: p.creator?.username || '', ratio: +(p.width / p.height).toFixed(2), away: Math.round(away) } });
  }
  all.sort((a, b) => a.rank - b.rank);
  const best = [];
  for (const p of all) if (best.length < MOST && best.every((q) => metres(p.at, q.at) >= APART)) best.push(p);
  return best.map((p) => p.out);
}

function boxOf(spot) {
  const dy = REACH / 111200, dx = dy / Math.cos(spot.lat * rad);
  return [spot.lon - dx, spot.lat - dy, spot.lon + dx, spot.lat + dy].map((n) => n.toFixed(6)).join(',');
}

async function askMapillary(spot, env) {
  const res = await fetch(`https://graph.mapillary.com/images?bbox=${boxOf(spot)}&is_pano=false&limit=200&fields=${FIELDS}`, { headers: { Authorization: `OAuth ${env.MAPILLARY_TOKEN}` } });
  if (!res.ok) return { status: res.status };
  return { status: 200, list: (await res.json()).data || [] };
}

async function near(spot, env) {
  const r = await askMapillary(spot, env);
  return r.list ? { status: 200, photos: pick(r.list, spot) } : r;
}

/** Both at once. When one does not answer, the other's photos are still good. */
async function around(spot, env) {
  const [m, p] = await Promise.all([
    env.MAPILLARY_TOKEN ? askMapillary(spot, env).catch(() => ({})) : { list: [] },
    askPanoramax(`bbox=${boxOf(spot)}&limit=40`).then((l) => l.filter((f) => !forPlace(f)).map(ofPanoramax).filter(Boolean)).catch(() => null),
  ]);
  return { photos: pick([...(m.list || []), ...(p || [])], spot), all: !!m.list && !!p, none: !m.list && !p };
}

async function own(ids, env) {
  const theirs = ids.filter((id) => id.includes('-')), one = async (id) => { // (Mapillary tells about one number at a time)
    const res = await fetch(`https://graph.mapillary.com/${id}?fields=${FIELDS},is_pano`, { headers: { Authorization: `OAuth ${env.MAPILLARY_TOKEN}` } });
    const p = res.ok ? await res.json() : null;
    return p?.thumb_1024_url && !p.is_pano ? { id: String(p.id), image: p.thumb_1024_url, tiny: p.thumb_256_url || '', year: p.captured_at ? new Date(p.captured_at).getUTCFullYear() : 0, by: p.creator?.username || '', ratio: p.width && p.height ? +(p.width / p.height).toFixed(2) : 1.33 } : null;
  };
  const [pano, mine] = await Promise.all([theirs.length ? askPanoramax(`ids=${theirs.join(',')}`) : [], env.MAPILLARY_TOKEN ? Promise.all(ids.filter((id) => !id.includes('-')).slice(0, 4).map((id) => one(id).catch(() => null))) : []]);
  const found = new Map([...pano.map(ofPanoramax).filter(Boolean).map((p) => p.out), ...mine.filter(Boolean)].map((p) => [p.id, p]));
  return ids.map((id) => found.get(id)).filter(Boolean);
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
    const wanted = pathname.match(/^\/own\/((?:[0-9a-f-]{36}|\d{10,20})(?:,(?:[0-9a-f-]{36}|\d{10,20})){0,7})$/);
    if (wanted) return own(wanted[1].split(','), env).then((photos) => say({ photos }, 200, 'public, max-age=3600'), () => say({ photos: [] }, 502));
    const m = pathname.match(/^\/(?:near|around)\/(-?\d{1,2}(?:\.\d{1,6})?),(-?\d{1,3}(?:\.\d{1,6})?)$/);
    if (!m || Math.abs(m[1]) > 85 || Math.abs(m[2]) > 180) return say('Not found', 404);
    if (pathname.startsWith('/around/')) {
      const r = await around({ lat: +m[1], lon: +m[2] }, env);
      return say({ photos: r.photos }, r.none ? 502 : 200, r.all ? 'public, max-age=3600' : 'no-store');
    }
    if (!env.MAPILLARY_TOKEN) return say({ photos: [] });
    const r = await near({ lat: +m[1], lon: +m[2] }, env).catch(() => ({ status: 502 }));
    // (the addresses of the photos stop working after some time, so nothing is kept for long)
    return r.status === 200 ? say({ photos: r.photos }, 200, 'public, max-age=3600') : say({ photos: [] }, 502);
  },
};
