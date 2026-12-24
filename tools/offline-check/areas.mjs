// Areas to measure: [south, west, north, east], with a little room around the built-up part.
export const AREAS = {
  'Delhi (city)': [28.40, 76.84, 28.88, 77.35],
  'Delhi NCR (with Gurugram, Noida, Ghaziabad, Faridabad)': [28.30, 76.84, 28.88, 77.58],
  'Mumbai (with Thane and Navi Mumbai)': [18.88, 72.77, 19.32, 73.13],
  Bengaluru: [12.82, 77.44, 13.15, 77.79],
  Hyderabad: [17.24, 78.25, 17.60, 78.65],
  Chennai: [12.84, 80.08, 13.24, 80.33],
  Kolkata: [22.42, 88.20, 22.74, 88.48],
  Pune: [18.41, 73.71, 18.66, 74.00],
  Ahmedabad: [22.92, 72.45, 23.14, 72.72],
  Jaipur: [26.76, 75.66, 27.02, 75.92],
  Lucknow: [26.74, 80.82, 26.96, 81.08],
  Ajmer: [26.40, 74.56, 26.52, 74.72],
  Sikar: [27.57, 75.10, 27.65, 75.19],
  'Goa (whole state)': [14.88, 73.66, 15.81, 74.35],
  'Rajasthan (box around the state)': [23.05, 69.48, 30.20, 78.28],
};
// Roads: a strip of three tiles (about 6 km) along the way.
export const ROADS = {
  'Jaipur to Ajmer by road': [[26.9124, 75.7873], [26.4499, 74.6399]],
  'Manali to Leh by road': [[32.2432, 77.1892], [34.1526, 77.5771]],
  'Delhi to Jaipur by road': [[28.6139, 77.2090], [26.9124, 75.7873]],
};

const x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const y = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

/** Every tile of a box, from the whole world down to `maxzoom`. */
export function boxTiles([s, w, n, e], maxzoom = 14) {
  const out = [];
  for (let z = 0; z <= maxzoom; z++) for (let i = x(w, z); i <= x(e, z); i++) for (let j = y(n, z); j <= y(s, z); j++) out.push([z, i, j]);
  return out;
}

/** The tiles along a line of [lat, lon] points: the ones on it and next to it, and everything above them. */
export function roadTiles(points, maxzoom = 14) {
  const sharp = new Map(), all = new Map();
  const add = (z, i, j, map) => map.set(`${z}/${i}/${j}`, [z, i, j]);
  for (let k = 0; k < points.length; k++) {
    const [a, b] = [points[k], points[Math.min(k + 1, points.length - 1)]];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / 0.004));
    for (let t = 0; t <= steps; t++) {
      const lat = a[0] + ((b[0] - a[0]) * t) / steps, lon = a[1] + ((b[1] - a[1]) * t) / steps;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) add(maxzoom, x(lon, maxzoom) + di, y(lat, maxzoom) + dj, sharp);
    }
  }
  for (let [z, i, j] of sharp.values()) for (; z >= 0; z--, i >>= 1, j >>= 1) add(z, i, j, all);
  return [...all.values()];
}

export const squareKm = ([s, w, n, e]) => (n - s) * 110.57 * (e - w) * 111.32 * Math.cos(((s + n) / 2) * Math.PI / 180);
