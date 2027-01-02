import test from 'node:test';
import assert from 'node:assert/strict';
import relay, { pick, ofPanoramax } from '../tools/street/worker.js';
import { toStreet, photosFor } from '../js/photos.js';
import { panoramaxOf, mapillaryOf } from '../js/places.js';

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

const ID = (n) => `${String(n).repeat(8)}-aaaa-bbbb-cccc-${String(n).repeat(12)}`;
const pano = (n, north, { by = ['ravi'], fov = 70, licence = 'CC-BY-SA-4.0' } = {}) => ({ id: ID(n), geometry: { coordinates: [SPOT.lon, SPOT.lat + north / 111200] }, providers: by.map((name) => ({ name })), assets: { thumb: { href: `https://p/${n}/thumb.jpg` }, sd: { href: `https://p/${n}/sd.jpg` } }, properties: { datetime: '2026-05-05T10:00:00Z', license: licence, 'view:azimuth': 180, 'pers:interior_orientation': { field_of_view: fov, sensor_array_dimensions: [4000, 3000] }, exif: { 'Exif.Image.Orientation': '6' } } });
test('Panoramax: no 360° photos, no unknown licence, the person and not the app is named, upright ones stay upright', () => {
  assert.equal(ofPanoramax(pano(1, 5, { fov: 360 })), null); assert.equal(ofPanoramax(pano(1, 5, { licence: 'other' })), null); assert.equal(ofPanoramax({}), null);
  const { out } = ofPanoramax(pano(1, 5, { by: ['mapcomplete', 'asha'] })); assert.equal(out.by, 'asha'); assert.equal(out.ratio, 0.75); assert.equal(out.licence, 'CC BY-SA 4.0');
});
test('relay: both sources together, a plate of food is not the street, and one may be down', async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; }); let down = '';
  globalThis.fetch = async (url) => { const m = /mapillary/.test(url); if (down.includes(m ? 'm' : 'p')) return new Response('', { status: 500 }); return Response.json(m ? { data: [shot('1', 100)] } : { features: [pano(2, 20), pano(3, -60, { by: ['mapcomplete', 'asha'] })] }); };
  const get = (path) => relay.fetch(new Request(`https://r.dev${path}`, { headers: { Origin: SITE } }), { MAPILLARY_TOKEN: 'S' }), ids = async (r) => (await r.json()).photos.map((p) => p.id);
  assert.deepEqual(await ids(await get('/around/25.61,85.14')), [ID(2), '1']); assert.deepEqual(await ids(await get('/near/25.61,85.14')), ['1']);
  down = 'm'; let r = await get('/around/25.61,85.14'); assert.equal(r.status, 200); assert.equal(r.headers.get('Cache-Control'), 'no-store'); assert.deepEqual(await ids(r), [ID(2)]);
  down = 'p'; assert.deepEqual(await ids(await get('/around/25.61,85.14')), ['1']); down = 'mp'; assert.equal((await get('/around/25.61,85.14')).status, 502);
  down = ''; assert.deepEqual(await ids(await get(`/own/${ID(3)},${ID(2)}`)), [ID(3), ID(2)]); // in the order that was asked
  assert.equal((await get('/own/x')).status, 404);
});
test('the photos that OpenStreetMap names for a place come first and are of the place', async (t) => {
  assert.deepEqual(panoramaxOf({ 'panoramax:10': ID(4), 'panoramax:0': ID(2), panoramax: `${ID(1)};${ID(3)}`, 'panoramax:note': ID(5), name: 'x' }), [ID(1), ID(3), ID(2), ID(4)]); assert.deepEqual(panoramaxOf({ panoramax: 'https://evil' }), []);
  const real = globalThis.fetch, asked = []; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url) => { asked.push(String(url)); return Response.json(/\/own\//.test(url) ? { photos: [1, 2].map((n) => ({ id: ID(n), from: 'panoramax', image: `https://p/${n}.jpg`, by: 'asha', licence: 'CC BY-SA 4.0' })) } : { query: { pages: [] } }); };
  const r = await photosFor({ id: 'own1', name: 'Anupam', kind: 'food', ...SPOT }, { panoramax: [ID(1), ID(2)] }, {});
  assert.equal(r.of.length, 2); assert.equal(r.of[0].road, false); assert.match(r.of[0].licence, /^Panoramax · CC BY-SA/); assert.equal(r.near.length, 0); assert.ok(!asked.some((u) => /around/.test(u)));
});

test('a place\'s own photo may also be on Mapillary, named by its number', async (t) => {
  assert.deepEqual(mapillaryOf({ mapillary: '794332375033490;123', 'mapillary:0': '3780526668732444', name: 'x' }), ['794332375033490', '3780526668732444']); assert.deepEqual(mapillaryOf({ mapillary: 'https://www.mapillary.com/map/im/abc' }), []);
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; }); const asked = [];
  globalThis.fetch = async (url, o) => { asked.push(String(url)); if (/panoramax/.test(url)) return Response.json({ features: [pano(1, 5)] }); return /111111111111/.test(url) ? new Response('', { status: 404 }) : Response.json({ ...shot('794332375033490', 0), is_pano: /222222222222/.test(url) }); };
  const r = await relay.fetch(new Request(`https://r.dev/own/794332375033490,111111111111,222222222222,${ID(1)}`, { headers: { Origin: SITE } }), { MAPILLARY_TOKEN: 'SECRET' });
  assert.deepEqual((await r.json()).photos.map((p) => p.id), ['794332375033490', ID(1)]); assert.ok(!asked.some((u) => u.includes('SECRET')));
});
