import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeDigipin, decodeDigipin, formatDigipin, digipinFor } from '../js/digipin.js';
import { CONFIG } from '../js/config.js';

// Made with India Post's own code (github.com/INDIAPOST-gov/digipin, src/digipin.js, May 2026 version).
const OFFICIAL = [
  [13.11179621, 80.20264269, '4T396F42L7'], // the example in their file
  [28.6129, 77.2295, '39J429L4TK'], [18.922, 72.8347, '4FKPCPKC4K'], [12.9763, 77.5929, '4P3JK8C83M'],
  [8.0883, 77.5385, 'M2K87CCKMF'], [34.1526, 77.5771, 'C2MKL4559M'], [27.0844, 93.6053, '73C2F4M3JL'], [11.6234, 92.7265, '6LTT83MMJ7'],
];

test('codes are the ones India Post gives', () => {
  for (const [lat, lon, code] of OFFICIAL) {
    assert.equal(encodeDigipin(lat, lon), code);
    const p = decodeDigipin(code);
    assert.ok(Math.abs(p.lat - lat) < 2e-5 && Math.abs(p.lon - lon) < 2e-5, code);
    assert.equal(encodeDigipin(p.lat, p.lon), code);
  }
  const p = decodeDigipin('4P3JK852C9'); // from their README
  assert.deepEqual([p.lat.toFixed(6), p.lon.toFixed(6)], ['12.971601', '77.594584']);
});

test('the edges of the grid have codes, outside it there are none', () => {
  assert.equal(encodeDigipin(2.5, 63.5), 'LLLLLLLLLL');
  assert.equal(encodeDigipin(38.5, 99.5), '8888888888');
  for (const [lat, lon] of [[2.49, 77], [38.51, 77], [20, 63.4], [20, 99.6], [NaN, 77]]) assert.equal(encodeDigipin(lat, lon), null);
});

test('a typed code is read however people write it', () => {
  for (const s of ['4P3JK852C9', '4p3jk852c9', ' 4P3 JK85 2C9 ', '4P3-JK8-52C9', 'DIGIPIN 4P3JK852C9', 'Digipin: 4P3 JK85 2C9', 'digi pin 4P3JK852C9']) assert.equal(decodeDigipin(s)?.code, '4P3JK852C9', s);
  assert.equal(formatDigipin('4P3JK852C9'), '4P3 JK85 2C9');
});

test('other text is not a DIGIPIN', () => {
  for (const s of ['', null, 'digipin', '4P3JK852C', '4P3JK852C99', '4P3JK852CA', '560001', '9876543210', 'Restaurant', '8FVC9G8F+6X', '12.9716, 77.5946']) assert.equal(decodeDigipin(s), null, String(s));
});

test('a place shows a code in India only', () => {
  const area = CONFIG.places.area;
  const at = (lat, lon, countryCode) => digipinFor({ lat, lon, countryCode }, area);
  assert.equal(at(12.9763, 77.5929), '4P3JK8C83M'); // country not known, as with no network
  assert.equal(at(12.9763, 77.5929, 'IN'), '4P3JK8C83M');
  assert.equal(at(27.7172, 85.324, 'NP'), null);
  assert.equal(at(51.5, -0.12), null);
  assert.equal(at(24.86, 67.0), null);
});
