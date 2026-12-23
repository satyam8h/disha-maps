import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matcher, osmiumFilters, osmId, middle, cut, keepTags, LEAF, BASE } from '../builder/lib.mjs';
import { build } from '../builder/build.mjs';

const CATS = [
  { id: 'atm', sel: ['["amenity"="atm"]', '["amenity"="bank"]["atm"="yes"]'] },
  { id: 'parking', sel: ['["amenity"="parking"]["access"!~"private|customers"]'] },
  { id: 'cafes', sel: ['["amenity"~"^(cafe|ice_cream)$"]', '["shop"="bakery"]'] },
];

test('selectors work as in Overpass', () => {
  assert.ok(matcher(CATS[0].sel[1])({ amenity: 'bank', atm: 'yes' }));
  assert.ok(!matcher(CATS[0].sel[1])({ amenity: 'bank' }));
  const parking = matcher(CATS[1].sel[0]);
  assert.ok(parking({ amenity: 'parking' }) && parking({ amenity: 'parking', access: 'yes' }) && !parking({ amenity: 'parking', access: 'private' }));
  assert.ok(!matcher(CATS[2].sel[0])({ amenity: 'cafeteria' }));
  assert.throws(() => matcher('["amenity"]'));
  assert.deepEqual(osmiumFilters(CATS), ['nwr/amenity=atm,bank,parking,cafe,ice_cream', 'nwr/shop=bakery']);
});

test('ids, middles and tags', () => {
  assert.deepEqual(['n5', 'w7', 'a24', 'a25', 'x1'].map(osmId), ['n5', 'w7', 'w12', 'r12', null]);
  assert.deepEqual(middle({ type: 'Polygon', coordinates: [[[77, 28], [79, 28], [79, 30], [77, 28]]] }), [78, 29]);
  assert.deepEqual(keepTags({ name: 'A', 'name:ta': 'B', source: 'x', 'fuel:diesel': 'yes', amenity: 'fuel' }), { name: 'A', 'fuel:diesel': 'yes', amenity: 'fuel' });
});

test('crowded squares are cut until they are small, and no place is lost', () => {
  const places = Array.from({ length: 5000 }, (_, i) => [`n${i}`, 28.5 + (i % 100) / 400, 77.1 + Math.floor(i / 100) / 200, {}]);
  const squares = cut([...places, ['n9999', 10.1, 76.2, {}]]);
  assert.equal([...squares.values()].flat().length, 5001);
  for (const [key, list] of squares) {
    assert.ok(list.length <= LEAF);
    const [level, x, y] = key.split('_').map(Number);
    const size = BASE / 2 ** level;
    for (const [, lat, lon] of list) assert.ok(lon >= x * size - 180 && lon < (x + 1) * size - 180 && lat >= y * size - 90 && lat < (y + 1) * size - 90);
  }
  assert.ok([...squares.keys()].some((k) => k.startsWith('0_'))); // the lonely one is in a big square
});

test('a whole build, and a broken one does not replace a good one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
  const f = (id, tags, geometry) => JSON.stringify({ type: 'Feature', id, geometry, properties: tags });
  const point = (lon, lat) => ({ type: 'Point', coordinates: [lon, lat] });
  const ring = [[77.2, 28.6], [77.2002, 28.6], [77.2002, 28.6002], [77.2, 28.6]];
  fs.writeFileSync(path.join(dir, 'in'), [
    f('n1', { amenity: 'atm', operator: 'SBI', source: 'x' }, point(77.2, 28.6)),
    f('w5', { amenity: 'bank', atm: 'yes', name: 'PNB' }, { type: 'LineString', coordinates: ring }),
    f('a10', { amenity: 'bank', atm: 'yes', name: 'PNB' }, { type: 'MultiPolygon', coordinates: [[ring]] }),
    f('n2', { amenity: 'parking', access: 'private' }, point(77.2, 28.6)), f('n3', { barrier: 'gate' }, point(77.2, 28.6)),
  ].join('\n'));
  const out = path.join(dir, 'v1');
  const r = await build(path.join(dir, 'in'), out, { categories: CATS });
  assert.deepEqual([r.places, r.counts], [2, { atm: 2, parking: 0, cafes: 0 }]);
  const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json')));
  const leaf = JSON.parse(fs.readFileSync(path.join(out, 'atm', `${index.leaves.atm}.json`)));
  assert.deepEqual(leaf.p[0], ['n1', 28.6, 77.2, { amenity: 'atm', operator: 'SBI' }]);
  assert.equal(leaf.p[1][0], 'w5');
  await assert.rejects(build(path.join(dir, 'in'), out, { categories: CATS, previous: { places: 100 } }), /last build had 100/);
  await assert.rejects(build(path.join(dir, 'in'), out, { categories: CATS, least: 1 }), /Nothing found for/);
});
