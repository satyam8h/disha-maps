import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Land, hasLand, landFor, NO_LAND } from '../js/land.js';
import { Houses, tileNumber, readList, findIn } from '../js/houses.js';
import { CONFIG } from '../js/config.js';

const root = new URL('../', import.meta.url);
const index = JSON.parse(fs.readFileSync(new URL('land/index.json', root)));
const where = { path: 'https://app.test/land/', world: 5, maxzoom: 10 };
const answer = (body, status = 200) => new Response(body, { status });

test('the ground: the world from far away, South Asia closer, India closest', () => {
  const at = (lon, lat, z) => [z, Math.floor((lon + 180) / 360 * 2 ** z), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z)];
  const has = (lon, lat, z) => hasLand(index, CONFIG.land.world, ...at(lon, lat, z));
  assert.ok(has(-70, -30, 5) && !has(-70, -30, 6));
  for (const [name, lon, lat] of [['Patna', 85.14, 25.6], ['Leh', 77.6, 34.2], ['Aksai Chin', 79.5, 35.2], ['Gilgit', 74.3, 35.9], ['Anini', 95.9, 28.8], ['Port Blair', 92.7, 11.7], ['Kavaratti', 72.6, 10.6]]) for (const z of [6, 8, 9, 10]) assert.ok(has(lon, lat, z), `${name} ${z}`);
  assert.ok(has(67, 24.9, 8) && !has(67, 24.9, 10), 'Karachi');
});

test('the files of the ground are what the list says', () => {
  let n = 0;
  for (const [z, columns] of Object.entries(index)) for (const [x, rows] of Object.entries(columns)) for (let i = 0; i < rows.length; i += 2) for (let y = rows[i]; y <= rows[i + 1]; y++) { assert.ok(fs.existsSync(new URL(`land/${z}/${x}/${y}.pbf`, root)), `${z}/${x}/${y}`); n++; }
  for (let z = 0; z <= CONFIG.land.world; z++) assert.equal(fs.readdirSync(new URL(`land/${z}`, root)).length, 2 ** z);
  assert.ok(n > 4000);
  assert.equal(Math.max(...Object.keys(index).map(Number)), CONFIG.land.maxzoom);
});

test('a square that does not exist costs no download, and is not called empty', async () => {
  const asked = [], land = new Land(where, async (url) => { asked.push(url); return answer(url.endsWith('index.json') ? JSON.stringify({ 6: { 44: [26, 28, 30, 30] } }) : 'x'); });
  assert.equal((await land.load({ url: 'disha-land://5/3/3' })).data.byteLength, 1);
  assert.deepEqual(asked, ['https://app.test/land/5/3/3.pbf'], 'the list is not needed for the world');
  for (const [y, there] of [[25, false], [26, true], [28, true], [29, false], [30, true]]) {
    if (there) await land.load({ url: `disha-land://6/44/${y}` });
    else await assert.rejects(land.load({ url: `disha-land://6/44/${y}` }), (e) => e.status === NO_LAND);
  }
  assert.equal(asked.filter((u) => u.includes('index')).length, 1);
  assert.ok(!asked.some((u) => /\/(25|29)\.pbf/.test(u)));
});

test('without a connection the ground is asked for again later', async () => {
  let down = true;
  const land = new Land(where, async (url) => { if (down) throw new TypeError('Failed to fetch'); return answer(url.endsWith('json') ? '{"6":{"1":[1,1]}}' : 'x'); });
  await assert.rejects(land.load({ url: 'disha-land://6/1/1' }), TypeError);
  down = false;
  assert.ok((await land.load({ url: 'disha-land://6/1/1' })).data);
});

test('a saved map gets the ground that belongs to it', async () => {
  const urls = await landFor([[0, 0, 0], [6, 44, 26], [6, 44, 29], [12, 1, 1]], where, async () => answer('{"6":{"44":[26,28]}}'));
  assert.deepEqual(urls, ['https://app.test/land/0/0/0.pbf', 'https://app.test/land/6/44/26.pbf']);
});

// ---- houses ----

test('the numbers of map squares in the file are those of the PMTiles standard', () => {
  assert.deepEqual([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0], [2, 0, 0], [12, 3423, 1763], [18, 135, 2], [26, 2 ** 26 - 1, 0]].map((t) => tileNumber(...t)).slice(0, 7), [0, 1, 2, 3, 4, 5, 19078479]);
  const all = new Set();
  for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) all.add(tileNumber(4, x, y));
  assert.equal(all.size, 256); assert.equal(Math.min(...all), 85); assert.equal(Math.max(...all), 340);
});

/** A tiny PMTiles file: a main list, one more list, and the tiles. */
function archive(tiles) {
  const v = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } return [...o, n]; };
  const pack = (es) => zlib.gzipSync(Buffer.from([...v(es.length), ...es.flatMap((e, i) => v(e.id - (i ? es[i - 1].id : 0))), ...es.flatMap((e) => v(e.run)), ...es.flatMap((e) => v(e.length)), ...es.flatMap((e, i) => v(i && e.offset === es[i - 1].offset + es[i - 1].length ? 0 : e.offset + 1))]));
  let at = 0;
  const bodies = tiles.map(([, text]) => zlib.gzipSync(text)), entries = tiles.map(([id, , run = 1], i) => { const e = { id, run, length: bodies[i].length, offset: at }; at += e.length; return e; });
  const leaf = pack(entries), main = pack([{ id: entries[0].id, run: 0, length: leaf.length, offset: 0 }]);
  const head = Buffer.alloc(16384); head.write('PMTiles'); head[7] = 3;
  const put = (o, n) => head.writeBigUInt64LE(BigInt(n), o);
  put(8, 127); put(16, main.length); put(40, 16384); put(56, 16384 + leaf.length); main.copy(head, 127);
  return Buffer.concat([head, leaf, ...bodies]);
}

function server(file, { status = 206 } = {}) {
  const asked = [];
  return { asked, get: async (url, { headers }) => { const [a, b] = headers.range.slice(6).split('-').map(Number); asked.push([a, b]); return answer(file.subarray(a, b + 1), status); } };
}

test('houses: only the few pieces of the file that are needed, and each once', async () => {
  const one = tileNumber(15, 24133, 13911), s = server(archive([[one - 5, 'before', 3], [one, 'houses here'], [one + 1, 'next door']]));
  const h = new Houses('https://big.test/file', s.get), text = async (x, y) => new TextDecoder().decode(await h.tile(15, x, y));
  assert.equal(await text(24133, 13911), 'houses here');
  assert.equal(s.asked.length, 3, 'start, list, tile');
  assert.equal(await text(24133, 13911), 'houses here');
  assert.equal(s.asked.length, 3, 'known already');
  assert.equal((await h.tile(15, 0, 0)).byteLength, 0, 'no houses there: an empty tile');
  const { data } = await h.load({ url: 'disha-houses://15/24133/13911' });
  structuredClone(data, { transfer: [data] });
  assert.equal(await text(24133, 13911), 'houses here', 'the engine may take its copy away');
});

test('houses: a run of equal squares, and the gap after it', () => {
  const list = [{ id: 5, run: 3, length: 1, offset: 0 }, { id: 20, run: 0, length: 9, offset: 1 }];
  assert.equal(findIn(list, 7), list[0]); assert.equal(findIn(list, 8), null); assert.equal(findIn(list, 99), list[1]); assert.equal(findIn(list, 1), null);
  assert.deepEqual(readList(new Uint8Array([1, 200, 1, 1, 7, 1])), [{ id: 200, run: 1, length: 7, offset: 0 }]);
});

test('houses: a server that would send the whole file is stopped, and a failure is not kept', async () => {
  const file = archive([[tileNumber(15, 1, 1), 'x']]);
  await assert.rejects(new Houses('u', server(file, { status: 200 }).get).tile(15, 1, 1), (e) => e.status === 404);
  let down = true;
  const s = server(file), h = new Houses('u', async (...a) => { if (down) throw new TypeError('Failed to fetch'); return s.get(...a); });
  await assert.rejects(h.tile(15, 1, 1), TypeError);
  down = false;
  assert.equal((await h.tile(15, 1, 1)).byteLength, 1);
});
