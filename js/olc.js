// Open Location Code ("Plus Codes"). Encode only, 10-digit precision by default (~14 m).
// Spec: https://github.com/google/open-location-code

const ALPHABET = '23456789CFGHJMPQRVWX';
const PAIR_RESOLUTIONS = [20, 1, 0.05, 0.0025, 0.000125];

export function encodeOLC(lat, lon, length = 10) {
  length = Math.min(10, Math.max(2, length - (length % 2)));
  lat = Math.min(90, Math.max(-90, lat));
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  if (lat === 90) lat -= PAIR_RESOLUTIONS[length / 2 - 1] / 2; // keep inside the top cell
  let adjLat = lat + 90, adjLon = lon + 180, code = '';
  for (let digits = 0; digits < length; digits += 2) {
    const place = PAIR_RESOLUTIONS[digits / 2];
    let v = Math.floor(adjLat / place);
    adjLat -= v * place;
    code += ALPHABET[v];
    v = Math.floor(adjLon / place);
    adjLon -= v * place;
    code += ALPHABET[v];
    if (digits === 6 && length > 8) code += '+';
  }
  if (length < 8) code = code.padEnd(8, '0') + '+';
  else if (length === 8) code += '+';
  return code;
}

/** Decode a full Open Location Code ("8FVC9G8F+6X"). Returns { lat, lon, latLo, lonLo, latHi, lonHi } or null. */
export function decodeOLC(input) {
  const code = String(input || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{0,7}$/.test(code)) return null;
  const digits = code.replace('+', '');
  if (digits.length < 8) return null;
  let lat = -90, lon = -180;
  let latRes = 20, lonRes = 20;
  const pairs = Math.min(digits.length, 10);
  for (let i = 0; i < pairs; i += 2) {
    const a = ALPHABET.indexOf(digits[i]);
    const b = ALPHABET.indexOf(digits[i + 1]);
    if (b < 0) { // an odd number of pair digits is not a valid code
      return null;
    }
    lat += a * latRes;
    lon += b * lonRes;
    if (i + 2 < pairs) { latRes /= 20; lonRes /= 20; }
  }
  // Grid refinement: each extra digit splits the cell 5 (lat) x 4 (lon).
  for (let i = 10; i < digits.length; i++) {
    const v = ALPHABET.indexOf(digits[i]);
    latRes /= 5; lonRes /= 4;
    lat += Math.floor(v / 4) * latRes;
    lon += (v % 4) * lonRes;
  }
  if (lat >= 90 || lon >= 180 || lat < -90) return null;
  return { lat: lat + latRes / 2, lon: lon + lonRes / 2, latLo: lat, lonLo: lon, latHi: lat + latRes, lonHi: lon + lonRes };
}
