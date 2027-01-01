import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VillageRoads, villageFor } from '../js/village.js';
import { hasLand } from '../js/land.js';
import { buildStyle } from '../js/mapstyle.js';
import { CONFIG } from '../js/config.js';
import { libertyBase as liberty } from './fixtures/liberty.js';

const root = new URL('../', import.meta.url);
const where = { path: 'https://app.test/roads/', zoom: 11 };
const list = '{"11":{"1500":[860,862,870,870]}}';

test('village roads: a square without any costs no download and is empty', async () => {
  const asked = [], v = new VillageRoads(where, async (url) => { asked.push(url); return new Response(url.endsWith('json') ? list : 'roads'); });
  assert.equal((await v.load({ url: 'disha-roads://11/1500/861' })).data.byteLength, 5);
  assert.equal((await v.load({ url: 'disha-roads://11/1500/865' })).data.byteLength, 0);
  assert.equal((await v.load({ url: 'disha-roads://11/7/7' })).data.byteLength, 0);
  assert.deepEqual(asked, ['https://app.test/roads/index.json', 'https://app.test/roads/11/1500/861.pbf']);
});

test('village roads: without a connection they are asked for again later', async () => {
  let down = true;
  const v = new VillageRoads(where, async (url) => { if (down) throw new TypeError('Failed to fetch'); return new Response(url.endsWith('json') ? list : 'x'); });
  await assert.rejects(v.load({ url: 'disha-roads://11/1500/860' }), TypeError);
  down = false;
  assert.equal((await v.load({ url: 'disha-roads://11/1500/860' })).data.byteLength, 1);
});

test('village roads: a saved map gets its own', async () => {
  assert.deepEqual(await villageFor([[10, 750, 430], [11, 1500, 862], [11, 1500, 863], [14, 1500, 860]], where, async () => new Response(list)), ['https://app.test/roads/11/1500/862.pbf']);
});

test('village roads: the files are what the list says, all in India, and small', () => {
  const index = JSON.parse(fs.readFileSync(new URL('roads/index.json', root)));
  assert.deepEqual(Object.keys(index), [String(CONFIG.village.zoom)]);
  let n = 0, most = 0;
  for (const [x, rows] of Object.entries(index[11])) for (let i = 0; i < rows.length; i += 2) for (let y = rows[i]; y <= rows[i + 1]; y++) { most = Math.max(most, fs.statSync(new URL(`roads/11/${x}/${y}.pbf`, root)).size); n++; }
  assert.equal(n, fs.readdirSync(new URL('roads/11', root)).reduce((sum, x) => sum + fs.readdirSync(new URL(`roads/11/${x}`, root)).length, 0));
  assert.ok(n > 5000, `${n}`);
  assert.ok(most < 150e3, `${most}`);
  const at = (lon, lat) => [11, Math.floor((lon + 180) / 360 * 2048), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2048)];
  assert.ok(hasLand(index, -1, ...at(81.3, 27.9)), 'Isanagar');
  assert.ok(!hasLand(index, -1, ...at(90.4, 23.8)) && !hasLand(index, -1, ...at(67, 24.9)), 'Dhaka, Karachi');
});

test('village roads lie under the roads of the map, and not on satellite photos', () => {
  for (const theme of ['light', 'dark']) {
    const ids = buildStyle(liberty(), { theme }).layers.map((l) => l.id);
    assert.equal(ids.indexOf('village'), ids.indexOf('village_edge') + 1, 'next to each other: a change between sources costs time');
    assert.ok(ids.indexOf('village') < ids.indexOf('road_edge') && ids.indexOf('village') > ids.indexOf('houses'));
  }
  const sat = buildStyle(liberty(), { basemap: 'satellite' });
  for (const id of ['village', 'village_edge']) assert.equal(sat.layers.find((l) => l.id === id).layout.visibility, 'none');
});
