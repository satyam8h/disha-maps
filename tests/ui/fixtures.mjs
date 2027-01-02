// Fake responses for every online service Disha talks to, shaped like the real ones, so the UI
// can be exercised end to end with no network. The data is a handful of made-up places around
// central Bengaluru. Nothing here is real map data.

import { libertyBase } from '../fixtures/liberty.js';
import { encodePolyline, decodePolyline, haversine } from '../../js/geo.js';

export const CENTER = { lat: 12.9716, lon: 77.5946 };

export const PLACES = [
  { id: 1001, type: 'node', name: 'Third Wave Coffee', key: 'amenity', value: 'cafe', lat: 12.9722, lon: 77.5948, street: 'Church Street', housenumber: '12', postcode: '560001',
    tags: { cuisine: 'coffee_shop', opening_hours: 'Mo-Su 08:00-23:00', phone: '+91 80 4000 1234', website: 'https://example.com/thirdwave', wheelchair: 'yes', outdoor_seating: 'yes', 'addr:street': 'Church Street', 'addr:housenumber': '12', 'addr:city': 'Bengaluru' } },
  { id: 1002, type: 'way', name: 'Cubbon Park', key: 'leisure', value: 'park', lat: 12.9763, lon: 77.5929, extent: [77.5900, 12.9800, 77.5990, 12.9700],
    tags: { wikipedia: 'en:Cubbon Park', opening_hours: 'Mo-Su 05:30-20:00', 'addr:city': 'Bengaluru' } },
  { id: 1003, type: 'way', name: 'Lalbagh Botanical Garden', key: 'tourism', value: 'attraction', lat: 12.9507, lon: 77.5848,
    tags: { wikipedia: 'en:Lalbagh', fee: 'yes', opening_hours: 'Mo-Su 06:00-19:00' } },
  { id: 1004, type: 'node', name: 'Apollo Pharmacy', key: 'amenity', value: 'pharmacy', lat: 12.9698, lon: 77.6001, street: 'MG Road',
    tags: { opening_hours: '24/7', phone: '+91 80 4000 5678', 'addr:street': 'MG Road' } },
  { id: 1005, type: 'node', name: 'Indian Oil Petrol Pump', key: 'amenity', value: 'fuel', lat: 12.9740, lon: 77.5970,
    tags: { 'fuel:diesel': 'yes', 'fuel:octane_95': 'yes', opening_hours: '24/7', brand: 'Indian Oil' } },
  { id: 1006, type: 'node', name: 'Bengaluru City Junction', key: 'railway', value: 'station', lat: 12.9784, lon: 77.5707, tags: { operator: 'Indian Railways' } },
  { id: 1007, type: 'node', name: 'State Bank ATM', key: 'amenity', value: 'atm', lat: 12.9731, lon: 77.6012, tags: { operator: 'State Bank of India' } },
  { id: 1008, type: 'node', name: 'Truffles', key: 'amenity', value: 'restaurant', lat: 12.9719, lon: 77.6411, tags: { cuisine: 'burger;american', opening_hours: 'Mo-Su 11:00-23:30', takeaway: 'yes' } },
];

function photonFeature(p) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    properties: {
      osm_id: p.id, osm_type: { node: 'N', way: 'W', relation: 'R' }[p.type], osm_key: p.key, osm_value: p.value, name: p.name,
      street: p.street, housenumber: p.housenumber, postcode: p.postcode, city: 'Bengaluru', state: 'Karnataka', country: 'India', countrycode: 'IN',
      ...(p.extent ? { extent: p.extent } : {}),
    },
  };
}

export function photon(url) {
  const q = (url.searchParams.get('q') || '').toLowerCase();
  const hits = q ? PLACES.filter((p) => p.name.toLowerCase().includes(q) || p.value.includes(q) || q.includes(p.value)) : [];
  if (q === 'bengaluru' || q === 'bangalore') hits.push({ id: 2001, type: 'relation', name: 'Bengaluru', key: 'place', value: 'city', lat: 12.9716, lon: 77.5946, extent: [77.46, 13.14, 77.78, 12.83] });
  return { type: 'FeatureCollection', features: hits.map(photonFeature) };
}

/** Photon as the backup for nearby places: those with one of the tags asked for. */
export function photonNear(url) {
  const tags = url.searchParams.getAll('osm_tag');
  return { type: 'FeatureCollection', features: PLACES.filter((p) => tags.includes(`${p.key}:${p.value}`)).map(photonFeature) };
}

/** Areas as Nominatim answers them, by the zoom that is asked for. (Rough outlines.) */
const area = (osm_id, place_rank, name, hi, lat, lon, ring, address = {}) => {
  const lons = ring.map((c) => c[0]), lats = ring.map((c) => c[1]);
  return {
    osm_type: 'relation', osm_id, lat: String(lat), lon: String(lon), category: 'boundary', type: 'administrative', place_rank, name, display_name: name,
    boundingbox: [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)].map(String), geojson: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
    address: { state: 'Bihar', 'ISO3166-2-lvl4': 'IN-BR', country: 'India', country_code: 'in', ...address }, namedetails: { name, 'name:hi': hi }, extratags: { wikipedia: `en:${name}` },
  };
};
export const AREAS = {
  5: area(3001, 8, 'Bihar', 'बिहार', 25.64, 85.91, [[83.32, 24.5], [84.1, 24.55], [85.1, 24.4], [86.0, 24.75], [87.1, 24.6], [87.8, 25.2], [88.2, 26.3], [87.1, 26.5], [86.0, 26.65], [85.1, 26.85], [84.1, 27.45], [83.9, 27.1], [84.4, 26.6], [84.0, 25.75], [83.6, 25.3]]),
  7: area(3002, 10, 'Patna', 'पटना', 25.6, 85.14, [[84.75, 25.3], [85.3, 25.25], [86.05, 25.2], [86.0, 25.42], [85.4, 25.6], [84.9, 25.75]]),
  10: area(3003, 16, 'Patna', 'पटना', 25.609, 85.124, [[85.02, 25.57], [85.12, 25.55], [85.27, 25.56], [85.26, 25.6], [85.15, 25.63], [85.03, 25.65]], { state_district: 'Patna' }),
};

export function nominatimReverse(url) {
  const lat = +url.searchParams.get('lat'), lon = +url.searchParams.get('lon'), zoom = +url.searchParams.get('zoom');
  if (zoom < 18) return lat > 24 && lat < 28 && AREAS[zoom] ? AREAS[zoom] : { error: 'Unable to geocode' };
  return {
    place_id: 555, osm_type: 'way', osm_id: 7001, lat: String(lat), lon: String(lon), category: 'highway', type: 'residential', name: '',
    display_name: '27, 2nd Cross Road, Shivajinagar, Bengaluru, Karnataka, 560001, India',
    address: { house_number: '27', road: '2nd Cross Road', suburb: 'Shivajinagar', city: 'Bengaluru', state: 'Karnataka', postcode: '560001', country: 'India', country_code: 'in' },
  };
}

function element(p) {
  const e = { type: p.type, id: p.id, tags: { name: p.name, [p.key]: p.value, ...p.tags } };
  if (p.type === 'node') { e.lat = p.lat; e.lon = p.lon; } else e.center = { lat: p.lat, lon: p.lon };
  return e;
}

export function overpass(body) {
  const q = decodeURIComponent((body.match(/data=([^&]*)/) || [])[1] || '').replace(/\+/g, ' ');
  const byId = q.match(/(node|way|relation)\((\d+)\)/);
  if (byId) return { elements: PLACES.filter((p) => p.id === +byId[2]).map(element) };
  const named = q.match(/\["name"~"\^(.*?)\$"/);
  if (named) { const re = new RegExp(named[1].replace(/\\(.)/g, '$1'), 'i'); return { elements: PLACES.filter((p) => re.test(p.name)).map(element) }; }
  // category search: pick places whose tag appears in the selector text
  const keep = PLACES.filter((p) => q.includes(`"${p.key}"`) && (q.includes(p.value)));
  const extra = q.includes('"amenity"~') ? PLACES.filter((p) => p.key === 'amenity') : [];
  const set = new Set([...keep, ...extra]);
  const list = set.size ? [...set] : PLACES.slice(0, 4);
  // a nameless one, like real data has
  return { elements: [...list.map(element), { type: 'node', id: 9999, lat: 12.9710, lon: 77.5955, tags: { [list[0]?.key || 'amenity']: list[0]?.value || 'cafe' } }] };
}

/**
 * A route from first to last location with one turn: east then north, or (northFirst) north then east,
 * which is the alternative. Each is a different road, as a real alternative would be.
 */
function makeTrip(locs, { lengthScale = 1, speed = 8, via = 'Church Street', northFirst = false, early = false } = {}) {
  if (early) return earlyTrip(locs, speed);
  const a = locs[0], b = locs[locs.length - 1];
  const corner = northFirst ? { lat: b.lat, lon: a.lon } : { lat: a.lat, lon: b.lon };
  const dense = (p, q, n) => Array.from({ length: n }, (_, i) => [p.lon + (q.lon - p.lon) * (i / n), p.lat + (q.lat - p.lat) * (i / n)]);
  const pts = [...dense(a, corner, 12), ...dense(corner, b, 12), [b.lon, b.lat]];
  const d1 = haversine(a.lat, a.lon, corner.lat, corner.lon), d2 = haversine(corner.lat, corner.lon, b.lat, b.lon);
  const h1 = northFirst ? (b.lat > a.lat ? 'north' : 'south') : (b.lon > a.lon ? 'east' : 'west');
  // turning from east to north (or west to south) is a left turn; from north to east, a right one
  const eastThenNorth = (b.lat > a.lat) === (b.lon > a.lon);
  const left = northFirst ? !eastThenNorth : eastThenNorth;
  const next = northFirst ? 'MG Road' : 'Residency Road';
  const t = (d) => Math.round((d * lengthScale) / speed);
  const km = (d) => +((d * lengthScale) / 1000).toFixed(3);
  return {
    summary: { time: t(d1 + d2), length: km(d1 + d2), has_toll: false, has_highway: false, has_ferry: false },
    legs: [{
      shape: encodePolyline(pts, 6),
      maneuvers: [
        { type: 1, instruction: `Drive ${h1} on ${via}.`, verbal_pre_transition_instruction: `Drive ${h1} on ${via}.`, verbal_post_transition_instruction: 'Continue for 1 kilometer.', street_names: [via], length: km(d1), time: t(d1), begin_shape_index: 0, end_shape_index: 12 },
        { type: left ? 15 : 10, instruction: `Turn ${left ? 'left' : 'right'} onto ${next}.`, verbal_transition_alert_instruction: `Turn ${left ? 'left' : 'right'} onto ${next}.`, verbal_pre_transition_instruction: `Turn ${left ? 'left' : 'right'} onto ${next}.`, street_names: [next], length: km(d2), time: t(d2), begin_shape_index: 12, end_shape_index: pts.length - 1 },
        { type: 4, instruction: 'You have arrived at your destination.', verbal_pre_transition_instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: pts.length - 1, end_shape_index: pts.length - 1 },
      ],
    }],
  };
}

/** The way round a jam: east for 60% of the way, then north, then east again. */
export function earlyLine(a, b) {
  const lon = a.lon + (b.lon - a.lon) * 0.6;
  const c = [[a.lon, a.lat], [lon, a.lat], [lon, b.lat], [b.lon, b.lat]];
  return c.flatMap((p, i) => (i === c.length - 1 ? [p] : Array.from({ length: 10 }, (_, k) => [p[0] + (c[i + 1][0] - p[0]) * k / 10, p[1] + (c[i + 1][1] - p[1]) * k / 10])));
}
const lineLength = (pts) => pts.reduce((s, p, i) => (i ? s + haversine(pts[i - 1][1], pts[i - 1][0], p[1], p[0]) : 0), 0);
function earlyTrip(locs, speed) {
  const pts = earlyLine(locs[0], locs[locs.length - 1]);
  const names = ['Church Street', 'Brigade Road', 'Residency Road'];
  const maneuvers = names.map((name, i) => {
    const d = lineLength(pts.slice(i * 10, (i + 1) * 10 + 1));
    return { type: i === 0 ? 1 : i === 1 ? 15 : 10, instruction: `${i ? 'Turn onto' : 'Drive on'} ${name}.`, street_names: [name], length: d / 1000, time: Math.round(d / speed), begin_shape_index: i * 10, end_shape_index: (i + 1) * 10 };
  });
  maneuvers.push({ type: 4, instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 30, end_shape_index: 30 });
  const len = lineLength(pts);
  return { summary: { time: Math.round(len / speed), length: len / 1000 }, legs: [{ shape: encodePolyline(pts, 6), maneuvers }] };
}

/**
 * The traffic relay's answer about a road, in TomTom's shape. The first 60% of the way flows; the rest is
 * jammed when `jam` is set, and then there is a faster way. TomTom's map lies some metres beside ours.
 */
export function trafficTimes(body, { jam = false, limits = null } = {}) {
  const q = JSON.parse(body);
  const beside = (pts) => pts.map(([x, y]) => [x + 0.00005, y + 0.00005]);
  const answer = (pts, slowAfter) => {
    const total = lineLength(pts);
    let d = 0, s = 0;
    const progress = pts.map((p, i) => {
      if (i) { const step = lineLength([pts[i - 1], p]); s += step / (d / total >= slowAfter ? 2 : 9); d += step; }
      return { pointIndex: i, distanceInMeters: Math.round(d), travelTimeInSeconds: Math.round(s) };
    });
    return { summary: { lengthInMeters: Math.round(total), travelTimeInSeconds: Math.round(s), trafficDelayInSeconds: Math.round(s - total / 9) }, legs: [{ encodedPolyline: encodePolyline(beside(pts), 5), encodedPolylinePrecision: 5 }], progress,
      // half of the road with one limit, half with another; only when asked for
      sections: q.limits && limits ? limits.map((maxSpeedLimitInKmh, i) => ({ sectionType: 'SPEED_LIMIT', maxSpeedLimitInKmh, startPointIndex: Math.floor(((pts.length - 1) * i) / limits.length), endPointIndex: Math.floor(((pts.length - 1) * (i + 1)) / limits.length) })) : [] };
  };
  const routes = [answer(decodePolyline(q.line, 5), jam ? 0.5 : 2)];
  if (jam && q.better) routes.push(answer(earlyLine({ lat: q.from[0], lon: q.from[1] }, { lat: q.to[0], lon: q.to[1] }), 2));
  return { routes };
}

/** Is every point within `tol` metres of this trip's line? (The router honours pins and exclusions.) */
function passes(tripObj, pins, tol = 30) {
  const line = decodePolyline(tripObj.legs[0].shape, 6);
  return pins.every((p) => line.some((q, i) => i < line.length - 1 && segDist(p, q, line[i + 1]) < tol));
}
function segDist(p, a, b) {
  const kx = 111320 * Math.cos(p.lat * Math.PI / 180), ky = 110540;
  const ax = (a[0] - p.lon) * kx, ay = (a[1] - p.lat) * ky, bx = (b[0] - p.lon) * kx, by = (b[1] - p.lat) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * Two roads between any two points: the main one (east, then north) and the alternative (north, then
 * east). Pins choose the road they lie on; an excluded point rules out the road near it; with no road
 * left the answer is Valhalla's "no path" error.
 */
export function valhallaRoute(url) {
  const req = JSON.parse(url.searchParams.get('json'));
  const mode = req.costing;
  const speed = { auto: 9, motorcycle: 9, pedestrian: 1.35, bicycle: 4.2 }[mode] || 9;
  const stops = req.locations.filter((l) => l.type !== 'through');
  const pins = req.locations.filter((l) => l.type === 'through');
  const excluded = req.exclude_locations || [];
  const main = makeTrip(stops, { speed });
  const alt = makeTrip(stops, { speed: speed * 0.9, lengthScale: 1.12, via: 'Richmond Road', northFirst: true });
  const allowed = [main, alt].filter((tr) => !excluded.some((p) => passes(tr, [p], 15)));
  if (!allowed.length) return { __status: 400, body: { error_code: 442, error: 'No path could be found for input', status_code: 400, status: 'Bad Request' } };
  const early = makeTrip(stops, { speed, early: true });
  const trip = (pins.length && [...allowed, early].find((tr) => passes(tr, pins))) || allowed[0];
  const out = { trip: { ...trip, status: 0, units: 'kilometers', language: 'en-US' } };
  if ((req.alternates || 0) > 0 && mode === 'auto' && !pins.length && !excluded.length && allowed.includes(alt)) out.alternates = [{ trip: alt }];
  return out;
}

export function valhallaIsochrone(url) {
  const req = JSON.parse(url.searchParams.get('json'));
  const { lat, lon } = req.locations[0];
  const ring = (r) => { const pts = []; for (let i = 0; i <= 24; i++) { const a = (i / 24) * 2 * Math.PI; pts.push([lon + r * Math.cos(a), lat + r * 0.9 * Math.sin(a)]); } return pts; };
  return { type: 'FeatureCollection', features: req.contours.map((c) => ({ type: 'Feature', properties: { contour: c.time, metric: 'time' }, geometry: { type: 'Polygon', coordinates: [ring(c.time * 0.003)] } })) };
}

export function wikipediaSummary(title) {
  const t = decodeURIComponent(title).replace(/_/g, ' ');
  return {
    type: 'standard', title: t, description: 'Public park in Bengaluru',
    extract: `${t} is a well-known green space in the middle of the city, popular for morning walks, with old trees, lawns and several heritage buildings inside.`,
    thumbnail: { source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a0/test.jpg/320px-test.jpg', width: 320, height: 213 },
    content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}` } },
  };
}

/** A file as the APIs of Commons and Wikipedia describe it. */
export function wikiFile(name, { by = '<a href="//commons.wikimedia.org/wiki/User:Asha">Asha Rao</a>', licence = 'CC BY-SA 4.0', folders = ['Buildings in Bengaluru'], w = 3000, h = 2000, mime = 'image/jpeg', lat, lon, index, about } = {}) {
  const f = encodeURIComponent(name.replace(/ /g, '_'));
  return {
    title: `File:${name}`, index, ...(lat ? { coordinates: [{ lat, lon }] } : {}),
    imageinfo: [{ mime, width: w, height: h, url: `https://upload.wikimedia.org/wikipedia/commons/a/a0/${f}`, thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/a0/${f}/500px-${f}${/jpe?g$/i.test(name) ? '' : '.jpg'}?utm_source=x`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${f}`,
      extmetadata: { Artist: { value: by }, LicenseShortName: { value: licence }, Categories: { value: ['Self-published work', ...folders].join('|') }, ...(about ? { ImageDescription: { value: about } } : {}) } }],
  };
}

export function openMeteoForecast(url) {
  return {
    latitude: +url.searchParams.get('latitude'), longitude: +url.searchParams.get('longitude'),
    current: { time: '2026-12-10T14:00', temperature_2m: 29.4, apparent_temperature: 31.8, relative_humidity_2m: 52, wind_speed_10m: 12.4, weather_code: 2, is_day: 1 },
    daily: { temperature_2m_max: [31.2], temperature_2m_min: [19.1], precipitation_probability_max: [15] },
  };
}

export function openMeteoAir(url) {
  return { latitude: +url.searchParams.get('latitude'), longitude: +url.searchParams.get('longitude'), current: { us_aqi: 164, pm2_5: 71.3, pm10: 118 } };
}

export const LIBERTY_STYLE = () => libertyBase();

// 1x1 transparent PNG (stands in for any image)
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// ---- Disha Live: a tiny camera catalogue around the test city, in the catalogue's real format ----
// (built by github.com/satyam8h/disha-live-data). Nothing here is a real camera.

const LIVE_NOW = () => Math.round(Date.now() / 1000);
// A stand-in for YouTube's player page: the same messages, with made-up videos. A channel's list
// depends on its id: ...Live has its live video third, after a scheduled one, ...Done recordings and a scheduled one, ...Shut nothing playable.
export const FAKE_YOUTUBE = `<!doctype html><title>player</title><body style="background:#000;color:#fff">YouTube player <b id="v"></b><script>
const list = new URLSearchParams(location.search).get('list') || '';
const vids = !list ? [['fixed', true]] : /Live/.test(list) ? [['path', false], ['soon1', 'soon'], ['darshan', true], ['old', false]] : /Done/.test(list) ? [['last', false], ['soon2', 'soon'], ['older', false]] : [['x', null], ['y', null]];
let at = 0, parentOrigin = '*';
const send = (event, info) => parent.postMessage(JSON.stringify({ event, info, id: 'disha', channel: 'widget' }), parentOrigin);
const show = () => { const [id, live] = vids[at]; document.getElementById('v').textContent = id;
  send('infoDelivery', { playlist: list ? vids.map((v) => v[0]) : null, playlistIndex: at, videoData: { video_id: id, isLive: false }, duration: 0 });
  setTimeout(() => live === null ? send('onError', 150) : send('infoDelivery', { videoData: { video_id: id, isLive: !!live, isManifestless: live === true }, duration: live === 'soon' ? 0 : 100 }), 60); };
let on = false;
addEventListener('message', (e) => { let m; try { m = JSON.parse(e.data); } catch { return; }
  if (m.event === 'listening' && !on) { on = true; show(); }
  if (m.event === 'command' && m.func === 'playVideoAt') { at = m.args[0]; show(); } });
<\/script></body>`;

export function liveCameras() {
  const s = LIVE_NOW();
  return {
    '64_25': [
      { id: 'fx:photo1', src: 'fx', name: 'MG Road Junction', lat: 12.9752, lon: 77.6003, cc: 'IN', cat: 'road', kind: 'photo', region: 'Bengaluru', every: 300, dir: 'NE', views: [{ img: 'https://cams.example/photo1.jpg' }], check: { at: s - 3600, ok: true, age: 120 } },
      { id: 'fx:multi', src: 'fx', name: 'Cubbon Road, two views', lat: 12.9735, lon: 77.5965, cc: 'IN', cat: 'road', kind: 'photo', every: 600, views: [{ img: 'https://cams.example/multi1.jpg' }, { img: 'https://cams.example/multi2.jpg' }] },
      { id: 'fx:clip1', src: 'fx', name: 'Brigade Road clip', lat: 12.9700, lon: 77.6070, cc: 'IN', cat: 'road', kind: 'clip', views: [{ img: 'https://cams.example/clip1.jpg', vid: 'https://cams.example/clip1.mp4' }], check: { at: s - 600, ok: true, age: 60 } },
      { id: 'fx:hls1', src: 'fx', name: 'Hebbal Flyover stream', lat: 12.9900, lon: 77.5850, cc: 'IN', cat: 'road', kind: 'live', views: [{ hls: 'https://stream.example/hebbal/playlist.m3u8', img: 'https://cams.example/hls1.jpg' }], check: { at: s - 900, ok: true, live: true, cors: true } },
      { id: 'yt:fx-temple', src: 'fx', name: 'Temple live darshan', lat: 12.9600, lon: 77.5900, cc: 'IN', cat: 'temple', kind: 'live', by: 'Temple Trust', hours: 'about 6 am to 9 pm', tz: 'Asia/Kolkata', page: 'https://temple.example/live', views: [{ yt: { v: 'Dr-7_xI1l8E' } }] },
      { id: 'fx:hlsdown', src: 'fx', name: 'Silk Board stream', lat: 12.9175, lon: 77.6230, cc: 'IN', cat: 'road', kind: 'live', views: [{ hls: 'https://stream.example/silk/playlist.m3u8', img: 'https://cams.example/silk.jpg' }], check: { at: s - 1200, ok: false, live: false, why: 'HTTP 404', photo: { ok: true, age: 90 } } },
      { id: 'fx:broken', src: 'fx', name: 'Old Airport Road', lat: 12.9600, lon: 77.6400, cc: 'IN', cat: 'road', kind: 'photo', every: 300, views: [{ img: 'https://cams.example/broken.jpg' }], check: { at: s - 1800, ok: false, why: 'HTTP 404' } },
    ],
    '64_29': [
      { id: 'fx:delhi', src: 'fx', name: 'India Gate', lat: 28.6129, lon: 77.2295, cc: 'IN', cat: 'city', kind: 'photo', every: 600, views: [{ img: 'https://cams.example/delhi.jpg' }] },
      { id: 'yt:fx-chlive', src: 'fx', name: 'Channel that is live', lat: 28.6200, lon: 77.2100, cc: 'IN', cat: 'temple', kind: 'live', by: 'Temple Trust', page: 'https://temple.example/live', views: [{ yt: { c: 'UCxxxxxxxxxxxxxxxxxxLive' } }] },
      { id: 'yt:fx-chdone', src: 'fx', name: 'Channel with recordings', lat: 28.6300, lon: 77.2200, cc: 'IN', cat: 'temple', kind: 'live', by: 'Temple Trust', views: [{ yt: { c: 'UCxxxxxxxxxxxxxxxxxxDone' } }] },
      { id: 'yt:fx-chshut', src: 'fx', name: 'Channel that will not play', lat: 28.6000, lon: 77.2200, cc: 'IN', cat: 'temple', kind: 'live', by: 'Temple Trust', views: [{ yt: { c: 'UCxxxxxxxxxxxxxxxxxxShut' } }] },
      { id: 'fx:page', src: 'fx', name: 'Link only', lat: 28.6100, lon: 77.2000, cc: 'IN', cat: 'city', kind: 'page', page: 'https://owner.example/cam', views: [] },
    ],
  };
}

// The streams outside India (v1/world.json). The last one is off air.
export const worldList = () => [
  { id: 'yt:fx-tokyo', src: 'fx', name: 'Test Crossing', region: 'Tokyo, Japan', lat: 35.6595, lon: 139.7005, cc: 'JP', tz: 'Asia/Tokyo', cat: 'city', kind: 'live', by: 'Test TV', pick: 1, views: [{ yt: { v: 'tokyovideo1' } }] },
  { id: 'yt:fx-venice', src: 'fx', name: 'Test Bridge', region: 'Venice, Italy', lat: 45.438, lon: 12.3359, cc: 'IT', tz: 'Europe/Rome', cat: 'city', kind: 'live', by: 'Test Venice', views: [{ yt: { v: 'venicevide1' } }] },
  { id: 'yt:fx-rio', src: 'fx', name: 'Test Beach', region: 'Rio, Brazil', lat: -22.97, lon: -43.18, cc: 'BR', tz: 'America/Sao_Paulo', cat: 'city', kind: 'live', views: [{ yt: { v: 'beachvideo1' } }] },
];

// What the on-air relay answers for them (tools/onair/worker.js).
export function onAir(now = Date.now()) {
  const next = new Date(now); next.setHours(23, 59, 0, 0);
  return { at: now - 60e3, streams: {
    'yt:fx-temple': { s: 'live', v: 'Dr-7_xI1l8E', since: now - 9 * 3600e3 },
    'yt:fx-chlive': { s: 'live', v: 'darshan-now', since: now - 1800e3 },
    'yt:fx-chdone': { s: 'soon', next: next.getTime() },
    'yt:fx-chshut': { s: 'off' },
    'yt:fx-tokyo': { s: 'live', v: 'tokyo-now-1', since: now - 9e6 },
    'yt:fx-venice': { s: 'live', v: 'venicevide1', since: now - 9e6 },
    'yt:fx-rio': { s: 'off' },
  } };
}

export function liveIndex() {
  const cells = {};
  for (const [key, cams] of Object.entries(liveCameras())) {
    cells[key] = { n: cams.length, v: cams.filter((c) => c.kind === 'live' || c.kind === 'clip').length, lon: cams.reduce((a, c) => a + c.lon, 0) / cams.length, lat: cams.reduce((a, c) => a + c.lat, 0) / cams.length };
  }
  return {
    version: 1, generated: new Date(Date.now() - 3600e3).toISOString(), build: 'test1', cell: 4, total: 8, cells, report: 'report.json',
    sources: { fx: { name: 'Test cameras', operator: 'The test road agency', country: 'IN', licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', credit: 'Source: the test road agency, CC BY 4.0', media: 'photo' } },
  };
}

// A stand-in for hls.js: records what it was asked to play, and reports a live stream.
export const FAKE_HLS = `
  window.__hls = { loaded: 0, sources: [] };
  window.Hls = class {
    static isSupported() { return true; }
    constructor() { this.h = {}; window.__hls.loaded++; }
    on(e, f) { (this.h[e] = this.h[e] || []).push(f); }
    loadSource(u) { window.__hls.sources.push(u); }
    attachMedia(v) { setTimeout(() => (this.h.hlsLevelLoaded || []).forEach((f) => f('hlsLevelLoaded', { details: { live: true } })), 20); }
    destroy() { window.__hls.destroyed = (window.__hls.destroyed || 0) + 1; }
  };
  window.Hls.Events = { LEVEL_LOADED: 'hlsLevelLoaded', ERROR: 'hlsError' };
`;

/** A map piece with road alerts, as TomTom's: alerts [{ id, cat, line: [[lon, lat], ...] }] whose first point is in it. */
export function alertPiece(alerts, z, x, y) {
  const vi = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } return [...o, n]; };
  const part = (f, b) => [...vi(f * 8 + 2), ...vi(b.length), ...b], str = (s) => [...Buffer.from(s)], zz = (n) => (n < 0 ? -n * 2 - 1 : n * 2), n = 2 ** z;
  const px = ([lon, lat]) => { const s = Math.sin(lat * Math.PI / 180); return [Math.round((((lon + 180) / 360) * n - x) * 4096), Math.round(((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - y) * 4096)]; };
  const vals = [], F = [];
  for (const a of alerts) {
    const pts = a.line.map(px);
    if (pts[0].some((v) => v < 0 || v >= 4096)) continue;
    vals.push(a.id, a.cat);
    let cx = 0, cy = 0;
    const g = pts.flatMap(([X, Y], i) => { const d = [...vi(zz(X - cx)), ...vi(zz(Y - cy))]; cx = X; cy = Y; return [...(i === 0 ? [9] : i === 1 ? vi((pts.length - 1) * 8 + 2) : []), ...d]; });
    F.push(...part(2, [...part(2, [0, ...vi(vals.length - 2), 1, ...vi(vals.length - 1)]), 24, 2, ...part(4, g)]));
  }
  return Buffer.from(F.length ? part(3, [...part(1, str('Traffic incidents')), ...F, ...part(3, str('id')), ...part(3, str('icon_category')), ...vals.flatMap((v) => part(4, typeof v === 'string' ? part(1, str(v)) : [40, ...vi(v)])), 40, ...vi(4096), 120, 2]) : []);
}
