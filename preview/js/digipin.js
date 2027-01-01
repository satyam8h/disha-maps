// DIGIPIN, India Post's address code: 10 letters and digits for a square of about 4 m by 4 m in India.
// It is worked out from the coordinates alone, so it needs no network.
// Spec and reference code: https://github.com/INDIAPOST-gov/digipin (tests/digipin.test.js compares with it)

const GRID = ['FC98', 'J327', 'K456', 'LMPT']; // north row first, west to east
const BOX = { south: 2.5, north: 38.5, west: 63.5, east: 99.5 }; // what the codes can describe
const LENGTH = 10;

/** The code for a point as one unbroken word, the way India Post stores it. null outside its grid. */
export function encodeDigipin(lat, lon) {
  if (!(lat >= BOX.south && lat <= BOX.north && lon >= BOX.west && lon <= BOX.east)) return null;
  let south = BOX.south, west = BOX.west, size = BOX.north - BOX.south, code = '';
  for (let i = 0; i < LENGTH; i++) {
    size /= 4;
    const up = Math.min(3, Math.floor((lat - south) / size));
    const right = Math.min(3, Math.floor((lon - west) / size));
    code += GRID[3 - up][right];
    south += up * size;
    west += right * size;
  }
  return code;
}

/**
 * Reads a typed or pasted code and returns { code, lat, lon } for the middle of its square, or null.
 * Spaces, small letters, the word DIGIPIN in front and the hyphens of older codes are all fine.
 */
export function decodeDigipin(input) {
  const code = String(input || '').trim().toUpperCase().replace(/^DIGI ?PIN[\s:#-]*/, '').replace(/[\s-]+/g, '');
  if (!/^[2-9CFJKLMPT]{10}$/.test(code)) return null;
  let south = BOX.south, west = BOX.west, size = BOX.north - BOX.south;
  for (const c of code) {
    size /= 4;
    const row = GRID.findIndex((r) => r.includes(c));
    south += (3 - row) * size;
    west += GRID[row].indexOf(c) * size;
  }
  return { code, lat: south + size / 2, lon: west + size / 2 };
}

/** Easier to read aloud: "4P3JK852C9" -> "4P3 JK85 2C9", the grouping India Post allows on screen. */
export const formatDigipin = (code) => `${code.slice(0, 3)} ${code.slice(3, 7)} ${code.slice(7)}`;

/**
 * The code to show for a place, or null. The grid also covers neighbouring countries, where the code
 * means nothing, so a place known to be elsewhere gets none. `area` is [west, south, east, north].
 */
export function digipinFor(place, area) {
  const [w, s, e, n] = area;
  if (place.countryCode && place.countryCode.toUpperCase() !== 'IN') return null;
  if (place.lon < w || place.lon > e || place.lat < s || place.lat > n) return null;
  return encodeDigipin(place.lat, place.lon);
}
