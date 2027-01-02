import test from 'node:test';
import assert from 'node:assert/strict';
import relay, { pick } from '../tools/street/worker.js';
import { toStreet, photosFor } from '../js/photos.js';

const NOW = Date.parse('2027-01-02T00:00:00Z'), SPOT = { lat: 25.61, lon: 85.14 }, SITE = 'https://satyam8h.github.io';
/** A photo `north` metres north of the spot, looking south at it unless told otherwise. */
const shot = (id, north, more = {}) => ({ id, thumb_1024_url: `https://x/${id}.jpg`, captured_at: NOW - 1e10, compass_angle: 180, geometry: { coordinates: [SPOT.lon, SPOT.lat + north / 111200] }, width: 4000, height: 3000, quality_score: 0.8, creator: { username: 'ravi' }, ...more });
const ids = (l) => pick(l, SPOT, NOW).map((p) => p.id);

test('the photo that looks at the place comes before a nearer one that looks away', () => {
  assert.deepEqual(ids([shot('away', -20, { compass_angle: 180 }), shot('at', 50)]), ['at', 'away']);
});
test('no blurred, tiny, far or wide-strip photos, no two from one point, four at most', () => {
  assert.deepEqual(ids([shot('blur', 10, { quality_score: 0.1 }), shot('small', 10, { width: 320 }), shot('far', 400), shot('strip', 10, { width: 9000 }), shot('gone', 10, { thumb_1024_url: undefined }), shot('a', 20), shot('b', 25)]), ['a']);
  assert.equal(ids(Array.from({ length: 200 }, (_, i) => shot(`${i}`, (i - 100) * 1.4))).length, 4);
  assert.deepEqual(pick(undefined, SPOT), []);
});
test('relay: only for Disha, keeps the key out of every answer, and is quiet without one', async (t) => {
  const real = globalThis.fetch, asked = []; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, o) => { asked.push([String(url), o.headers.Authorization]); return Response.json({ data: [shot('1', 20)] }); };
  const get = (path, env = { MAPILLARY_TOKEN: 'SECRET' }, Origin = SITE) => relay.fetch(new Request(`https://r.dev${path}`, { headers: { Origin } }), env);
  assert.equal((await get('/near/25.61,85.14', undefined, 'https://evil.example')).status, 403);
  for (const p of ['/near/x,y', '/near/99,10', '/near/25.61,999', '/']) assert.equal((await get(p)).status, 404, p);
  assert.deepEqual(await (await get('/near/25.61,85.14', {})).json(), { photos: [] }); assert.equal(asked.length, 0);
  const said = await (await get('/near/25.61,85.14')).text();
  assert.equal(JSON.parse(said).photos.length, 1); assert.ok(!said.includes('SECRET')); assert.ok(!asked[0][0].includes('SECRET')); assert.equal(asked[0][1], 'OAuth SECRET');
  const box = new URL(asked[0][0]).searchParams.get('bbox').split(',').map(Number); assert.ok(box[0] < 85.14 && box[2] > 85.14 && box[1] < 25.61 && box[3] > 25.61 && (box[2] - box[0]) * (box[3] - box[1]) < 0.01);
  globalThis.fetch = async () => new Response('no', { status: 400 }); assert.equal((await get('/near/25.61,85.14')).status, 502);
  assert.match(await (await get('/check')).text(), /^Not working yet/);
});
test('a street photo has no title of its own, names its photographer and leads to Mapillary', () => {
  const [p, ...rest] = toStreet([{ id: '5', image: 'https://x/5.jpg', year: 2019, by: 'ravi', ratio: 1.33 }, { id: 'x"y', image: 'https://x/6.jpg' }, { id: '7', image: 'javascript:1' }]);
  assert.equal(rest.length, 0); assert.equal(p.title, ''); assert.equal(p.year, '2019'); assert.equal(p.author, 'ravi'); assert.match(p.licence, /CC BY-SA/); assert.match(p.page, /pKey=5&/);
  assert.deepEqual(toStreet(null), []);
});
test('the street is asked only for a place with hardly any photos', async (t) => {
  const real = globalThis.fetch; let street = 0; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url) => { if (/disha-street/.test(url)) { street++; return Response.json({ photos: [{ id: '5', image: 'https://x/5.jpg', year: 2019 }] }); } return Response.json({ query: { pages: [] } }); };
  const place = { id: 's1', name: 'Gupta Store', kind: 'shop', ...SPOT };
  const r = await photosFor(place, {}, {}); assert.equal(r.of.length, 0); assert.equal(r.near.length, 1); assert.equal(street, 1);
  await photosFor({ ...place, id: 'pin', isPin: true }, {}, {}); assert.equal(street, 1);
});
