import test from 'node:test';
import assert from 'node:assert/strict';
import { standout, shortName, worth } from '../js/standout.js';

const el = (id, name, tags, lat = 25.611, lon = 85.141, spot = 2) => ({ type: null, id, lat, lon, spot, tags: { name, ...tags } });
const hotel = { tourism: 'hotel' }, hosp = { amenity: 'hospital' };

test('names are cut to what fits on a map', () => {
  for (const [a, b] of [['Cult Fraser Road, Patna | Fitness Center in Fraser Road, Patna', 'Cult Fraser Road, Patna'], ['KFC', 'KFC'], ['पटना मेडिकल कॉलेज एवं अस्पताल', 'पटना मेडिकल कॉलेज एवं अस्पताल'], ['', ''], ['Bikanervala | Connaught Place', 'Bikanervala']]) assert.equal(shortName(a), b);
  const long = shortName('Jagjivan Ram Institute of Parliamentary Studies and Political Research');
  assert.ok(long.length <= 37 && long.endsWith('…'), long);
});

test('what people look for is worth more', () => {
  const w = (name, tags) => worth(el('a', name, tags));
  assert.ok(w('Sub-Divisional Hospital', hosp) > w('Earth Dental Hospital', hosp));
  assert.ok(w('Rainbow Hospital', hosp) > w('Dr. Suman Kumar | Medanta Hospitals', hosp));
  assert.ok(w('Rainbow Hospital', hosp) > w('Ashok Institute of Hospitality', hosp)); // the wrong kind in the list
  assert.ok(w('KP Mall', { shop: 'yes' }) > w('Sharma Store', { shop: 'yes' }));
  assert.ok(w('Burger King', { amenity: 'restaurant' }) > w('Sharma Dhaba', { amenity: 'restaurant' }));
  assert.ok(w('State Bank of India', { amenity: 'bank' }) > w('State Bank of India ATM', { amenity: 'atm' }));
  assert.ok(w('JeetBuzz News', { leisure: 'stadium' }) < 0);
});

test('from far a few, spread out and of several kinds; from street zoom all', () => {
  const list = [];
  for (let i = 0; i < 400; i++) list.push(el(`h${String(i).padStart(3, '0')}`, `Hotel Number ${i}`, hotel, 25.605 + (i % 20) * 0.0006, 85.135 + Math.floor(i / 20) * 0.0006));
  list.push(el('k', 'KFC', { amenity: 'fast_food' }, 25.6112, 85.1412), el('s', 'Sharma Traders', { office: 'company' }, 25.6113, 85.1413));
  const far = standout(list, 13), mid = standout(list, 14.2);
  assert.ok(far.length > 0 && far.length < 30, `${far.length}`);
  assert.ok(mid.length > far.length && mid.length < 120, `${mid.length}`);
  assert.equal(far[0].id, 'k');
  assert.ok(![...far, ...mid].some((p) => p.id === 's'));
  assert.deepEqual(standout(list, 12.9), []);
  assert.equal(standout(list, 16).length, list.length);
  const px = (a, b, z) => Math.hypot(a.lon - b.lon, (a.lat - b.lat) / Math.cos(25.6 * Math.PI / 180)) / (360 / (512 * 2 ** z));
  for (const a of mid) for (const b of mid) if (a !== b) assert.ok(px(a, b, 14) > 43, `${a.id} ${b.id}`);
});

test('the same bank is not there twice next door, and moving the map a little does not change what is shown', () => {
  const bank = { amenity: 'bank' }, list = [el('1', 'HDFC Bank', bank), el('2', 'HDFC bank', bank, 25.6135, 85.1425), el('3', 'Axis Bank', bank, 25.6085, 85.1385)];
  assert.equal(standout(list, 14).filter((p) => /hdfc/i.test(p.tags.name)).length, 1);
  const many = Array.from({ length: 300 }, (_, i) => el(`p${i}`, `School ${i}`, { amenity: 'school' }, 25.6 + ((i * 37) % 100) / 4000, 85.12 + ((i * 53) % 100) / 2500));
  const all = new Set(standout(many, 14).map((p) => p.id)), part = standout(many.filter((p) => p.lon > 85.135), 14).filter((p) => p.lon > 85.143);
  assert.ok(part.length > 2 && part.filter((p) => all.has(p.id)).length >= part.length * 0.8);
});
