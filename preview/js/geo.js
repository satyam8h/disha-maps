// Geo helpers. Pure functions, no DOM, safe to unit test in Node.
// Coordinates are [lon, lat] arrays unless a function says otherwise.

const RAD = Math.PI / 180;
export const EARTH_R = 6371008.8;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from point 1 to point 2, degrees 0..360 (0 = north). */
export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

export function destination(lat, lon, brg, dist) {
  const d = dist / EARTH_R, b = brg * RAD, p1 = lat * RAD, l1 = lon * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / RAD, lon: ((l2 / RAD + 540) % 360) - 180 };
}

/** Signed smallest difference b - a in degrees, range (-180, 180]. */
export function angleDiff(a, b) {
  let d = ((b - a + 540) % 360) - 180;
  if (d === -180) d = 180;
  return d;
}

/** Move angle `a` toward `b` by fraction k (0..1) along the shortest way. */
export function lerpAngle(a, b, k) {
  return (a + angleDiff(a, b) * k + 360) % 360;
}

/** Decode a Google-style encoded polyline into [lon, lat] pairs. Valhalla uses precision 6, OSRM 5. */
export function decodePolyline(str, precision = 6) {
  const factor = 10 ** precision;
  const out = [];
  let index = 0, lat = 0, lon = 0;
  while (index < str.length) {
    let shift = 0, result = 0, byte;
    do {
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < str.length + 1);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0; result = 0;
    do {
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < str.length + 1);
    lon += result & 1 ? ~(result >> 1) : result >> 1;
    out.push([lon / factor, lat / factor]);
  }
  return out;
}

export function encodePolyline(coords, precision = 6) {
  const factor = 10 ** precision;
  let prevLat = 0, prevLon = 0, out = '';
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lon, lat] of coords) {
    const la = Math.round(lat * factor), lo = Math.round(lon * factor);
    out += enc(la - prevLat) + enc(lo - prevLon);
    prevLat = la; prevLon = lo;
  }
  return out;
}

/** Cumulative distance in metres at every vertex of a [lon, lat] line. */
export function cumulative(coords) {
  const cum = new Float64Array(coords.length);
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1] + haversine(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
  }
  return cum;
}

/** [west, south, east, north] */
export function bboxOf(coords) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [lon, lat] of coords) {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

export function bboxCenter(b) { return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }

/** Point on the line `d` metres from its start. Returns { coord, idx, bearing }. */
export function pointAlong(coords, cum, d) {
  const n = coords.length;
  if (n === 0) return null;
  if (n === 1 || d <= 0) return { coord: coords[0], idx: 0, bearing: n > 1 ? bearing(coords[0][1], coords[0][0], coords[1][1], coords[1][0]) : 0 };
  const total = cum[n - 1];
  if (d >= total) {
    const a = coords[n - 2], b = coords[n - 1];
    return { coord: b, idx: n - 2, bearing: bearing(a[1], a[0], b[1], b[0]) };
  }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid; else hi = mid;
  }
  const seg = cum[lo + 1] - cum[lo];
  const t = seg > 0 ? (d - cum[lo]) / seg : 0;
  const a = coords[lo], b = coords[lo + 1];
  return {
    coord: [lerp(a[0], b[0], t), lerp(a[1], b[1], t)],
    idx: lo,
    bearing: bearing(a[1], a[0], b[1], b[0]),
  };
}

/** Sub-line between two distances along the line (inclusive, interpolated ends). */
export function sliceLine(coords, cum, from, to) {
  if (coords.length < 2) return coords.slice();
  const total = cum[cum.length - 1];
  from = clamp(from, 0, total); to = clamp(to, 0, total);
  if (to <= from) return [pointAlong(coords, cum, from).coord];
  const a = pointAlong(coords, cum, from), b = pointAlong(coords, cum, to);
  const out = [a.coord];
  for (let i = a.idx + 1; i <= b.idx; i++) out.push(coords[i]);
  out.push(b.coord);
  return out;
}

/**
 * Snap a position to the nearest point of a route line.
 * Searches vertices segments [from, to). Returns { idx, t, coord, dist, along } where dist is metres.
 */
export function snapToRoute(coords, cum, lat, lon, from = 0, to = coords.length - 1) {
  const kx = 111320 * Math.cos(lat * RAD), ky = 110540;
  from = clamp(from, 0, Math.max(0, coords.length - 2));
  to = clamp(to, from + 1, coords.length - 1);
  let best = null;
  for (let i = from; i < to; i++) {
    const x1 = (coords[i][0] - lon) * kx, y1 = (coords[i][1] - lat) * ky;
    const x2 = (coords[i + 1][0] - lon) * kx, y2 = (coords[i + 1][1] - lat) * ky;
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? clamp(-(x1 * dx + y1 * dy) / len2, 0, 1) : 0;
    const d = Math.hypot(x1 + t * dx, y1 + t * dy);
    // `<=` prefers the later segment on ties so progress never moves backwards at vertices
    if (!best || d <= best.dist + 1e-6) best = { dist: d, idx: i, t };
  }
  if (!best) return null;
  const a = coords[best.idx], b = coords[best.idx + 1];
  return {
    idx: best.idx,
    t: best.t,
    dist: best.dist,
    coord: [lerp(a[0], b[0], best.t), lerp(a[1], b[1], best.t)],
    along: cum[best.idx] + best.t * (cum[best.idx + 1] - cum[best.idx]),
  };
}

/** Closed polygon ring approximating a circle, as [lon, lat] pairs. */
export function circlePolygon(lat, lon, radiusM, steps = 48) {
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const p = destination(lat, lon, (i / steps) * 360, radiusM);
    ring.push([p.lon, p.lat]);
  }
  return ring;
}

/** Ground resolution in metres per CSS pixel for a 512px-tile web map (MapLibre). */
export function metersPerPixel(lat, zoom) {
  return (78271.516964 * Math.cos(lat * RAD)) / 2 ** zoom;
}

/** Nice round scale-bar length (metres) not longer than maxM. */
export function niceLength(maxM) {
  if (!(maxM > 0)) return 0;
  const pow = 10 ** Math.floor(Math.log10(maxM));
  const n = maxM / pow;
  const f = n >= 10 ? 10 : n >= 5 ? 5 : n >= 3 ? 3 : n >= 2 ? 2 : 1;
  return f * pow;
}

export function formatCoord(lat, lon, digits = 5) {
  const ns = lat >= 0 ? 'N' : 'S', ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(digits)}° ${ns}, ${Math.abs(lon).toFixed(digits)}° ${ew}`;
}

/** Pad a bbox [w,s,e,n] to a minimum size in degrees so tiny places still frame sensibly. */
export function padBBox(b, minSpan = 0.004) {
  let [w, s, e, n] = b;
  if (e - w < minSpan) { const c = (e + w) / 2; w = c - minSpan / 2; e = c + minSpan / 2; }
  if (n - s < minSpan) { const c = (n + s) / 2; s = c - minSpan / 2; n = c + minSpan / 2; }
  return [w, s, e, n];
}

// ---- camera fitting (Web Mercator, 512px tiles like MapLibre) ----

const TILE = 512;
const MERC_MAX_LAT = 85.0511287798;
const lonToX = (lon) => (lon + 180) / 360;
const latToY = (lat) => {
  const s = Math.sin(clamp(lat, -MERC_MAX_LAT, MERC_MAX_LAT) * Math.PI / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const xToLon = (x) => x * 360 - 180;
const yToLat = (y) => (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

/**
 * The centre and zoom that make `bbox` ([w,s,e,n]) fit inside a viewport of width x height pixels
 * once `padding` ({top,right,bottom,left}) is taken off each side. The centre is the middle of the
 * padded area, which is where MapLibre puts `center` when it is given the same padding.
 * Done here instead of with fitBounds, which also counts padding the camera already has.
 */
export function fitCamera(bbox, { width, height, padding = {}, bearing = 0, minZoom = 0, maxZoom = 20 }) {
  const pad = { top: 0, right: 0, bottom: 0, left: 0, ...padding };
  const availW = Math.max(1, width - pad.left - pad.right);
  const availH = Math.max(1, height - pad.top - pad.bottom);
  const [w, s, e, n] = bbox;
  const rad = -bearing * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [lon, lat] of [[w, n], [e, n], [e, s], [w, s]]) {
    const x = lonToX(lon) * TILE, y = latToY(lat) * TILE;     // world pixels at zoom 0
    const rx = x * cos - y * sin, ry = x * sin + y * cos;     // into the rotated frame
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }
  const dx = Math.max(maxX - minX, 1e-9), dy = Math.max(maxY - minY, 1e-9);
  const zoom = clamp(Math.min(Math.log2(availW / dx), Math.log2(availH / dy)), minZoom, maxZoom);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const back = -rad, cb = Math.cos(back), sb = Math.sin(back);
  const wx = (cx * cb - cy * sb) / TILE, wy = (cx * sb + cy * cb) / TILE;
  return { center: [xToLon(wx), yToLat(wy)], zoom };
}
