// Places from other open lists (js/moreplaces.js), beside those of OpenStreetMap.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { CONFIG } from '../js/config.js';
import { CATEGORIES, categoryById, inCategory, matchCategory } from '../js/kinds.js';
import { searchCategory, forgetFailures } from '../js/nearby.js';
import { forgetOwnPlaces, placesOn } from '../js/ownplaces.js';
import { isMoreId, placesIn, findPlace, findNames, contactsOf, forgetMorePlaces } from '../js/moreplaces.js';
import { suggest } from '../js/search.js';
import { fetchDetails, placeLink, parseLinkParams } from '../js/places.js';
import { setPlaceAnswer, slimPlace } from '../js/storage.js';

const C = { lat: 25.61, lon: 85.14 }; // Patna: square 0_132_57 of 2 degrees
const north = (m) => C.lat + m / 111195;
const O = (n) => `o${String(n).padStart(32, '0')}`;
const cover = (() => { const bits = new Uint8Array(17500); const i = Math.floor((C.lat - 5) / 0.1) * 400 + Math.floor((C.lon - 60) / 0.1); bits[i >> 3] |= 1 << (i & 7); return { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.from(bits).toString('base64') }; })();
const KEY = '0_132_57';
const SCHOOL = [O(1), north(500), C.lon, { name: 'Litera Valley School', amenity: 'school', phone: '+916121', website: 'https://litera.example/', 'addr:full': 'Bhagwat Nagar, Patna, 800026' }, 2, 'o'];
const PANCHAYAT = ['gb7', north(900), C.lon, { name: 'Panchayat Bhawan Rampur', amenity: 'townhall' }, 1, 'g'];
const BANKS = [[O(2), north(300), C.lon, { name: 'S.B.I. Bank', amenity: 'bank' }, 2, 'o'], [O(3), north(700), C.lon, { name: 'Canara Bank', amenity: 'bank', phone: '9' }, 0, 'og']];
const FILES = {
  [`${CONFIG.places.data}index.json`]: { v: 1, built: 'x', grid: { base: 2, levels: 6 }, cover, leaves: { banks: KEY } },
  [`${CONFIG.places.data}banks/${KEY}.json`]: { p: [['n5', north(400), C.lon, { name: 'SBI Bank', amenity: 'bank' }], ['n6', north(1000), C.lon, { name: 'PNB', amenity: 'bank', phone: '1' }]] },
  [`${CONFIG.places.more}index.json`]: { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover, leaves: { banks: KEY, schools: KEY, all: KEY } },
  [`${CONFIG.places.more}banks/${KEY}.json`]: { p: BANKS, m: { n6: { phone: '2', website: 'https://pnb.example/' } } },
  [`${CONFIG.places.more}schools/${KEY}.json`]: { p: [SCHOOL] },
  [`${CONFIG.places.more}all/${KEY}.json`]: { p: [SCHOOL, PANCHAYAT, ...BANKS], m: { n6: { phone: '2', website: 'https://pnb.example/' } } },
};
let asked, gone, photon;
const real = globalThis.fetch;
beforeEach(() => {
  asked = []; gone = null; photon = [];
  forgetFailures(); forgetOwnPlaces(); forgetMorePlaces();
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (gone?.test(url)) throw new TypeError('Failed to fetch');
    if (String(url).startsWith(CONFIG.photon)) return new Response(JSON.stringify({ features: photon }));
    if (String(url).endsWith('.gz') && FILES[String(url).slice(0, -3)]) return new Response(gzipSync(JSON.stringify(FILES[String(url).slice(0, -3)])));
    return FILES[url] ? new Response(JSON.stringify(FILES[url])) : new Response('', { status: 404 });
  };
});
afterEach(() => { globalThis.fetch = real; for (const id of [SCHOOL[0], BANKS[1][0]]) setPlaceAnswer(id, null); });
const near = (id) => searchCategory(categoryById(id), { center: [C.lon, C.lat], ids: ['disha'] });

test('nearby: both lists together, one place is there once, and gaps are filled in', async () => {
  const { places } = await near('banks');
  assert.deepEqual(places.map((p) => p.id), ['n5', BANKS[1][0], 'n6']); // "S.B.I. Bank" is SBI Bank
  assert.deepEqual([places[1].osmType, places[1].osmId, places[1].spot, places[1].src], [null, null, 0, 'og']);
  assert.deepEqual([places[2].tags.phone, places[2].tags.website], ['1', 'https://pnb.example/']); // its own number stays
});

test('nearby: a kind that only the other lists have', async () => {
  const { places } = await near('schools');
  assert.deepEqual(places.map((p) => [p.name, p.kind, p.spot]), [['Litera Valley School', 'school', 2]]);
});

test('without the other lists everything works as before', async () => {
  for (const g of [/more\/v2\/index/, /more\/v2\/banks/]) {
    gone = g; forgetOwnPlaces(); forgetMorePlaces();
    assert.deepEqual((await near('banks')).places.map((p) => p.id), ['n5', 'n6']);
  }
  gone = /more/; forgetMorePlaces();
  assert.deepEqual([await placesIn([85.1, 25.6, 85.2, 25.7]), await findNames('litera', C), await contactsOf({ id: 'n6', ...C })], [[], [], {}]);
  await assert.rejects(near('schools')); // then the next service is asked
});

test('"not here" hides a place everywhere, until it is undone', async () => {
  setPlaceAnswer(BANKS[1][0], 'no');
  assert.deepEqual((await near('banks')).places.map((p) => p.id), ['n5', 'n6']);
  assert.equal((await findNames('canara', C)).length, 0);
  assert.equal((await placesIn([85.1, 25.6, 85.2, 25.7])).length, 3);
  setPlaceAnswer(BANKS[1][0], null);
  assert.equal((await near('banks')).places.length, 3);
});

test('names: every word has to fit, the beginning of a word is enough, and only near by', async () => {
  assert.deepEqual((await findNames('valley sch', C)).map((e) => e.id), [SCHOOL[0]]);
  assert.deepEqual((await findNames('sbi', C)).map((e) => e.id), [BANKS[0][0]]);
  assert.equal((await findNames('valley hospital', C)).length, 0);
  FILES[`${CONFIG.places.more}all/${KEY}.json`].p.push([O(8), north(100), C.lon, { name: 'State Bank of India, Patna Main', amenity: 'bank' }, 0, 'o']);
  forgetMorePlaces();
  assert.deepEqual((await findNames('sbi patna', C)).map((e) => e.id), [O(8)]); // people type the short name
  FILES[`${CONFIG.places.more}all/${KEY}.json`].p.pop(); forgetMorePlaces();
  assert.equal((await findNames('litera', { lat: 27, lon: 81 })).length, 0);
  assert.equal((await findNames('li', C)).length, 0);
});

test('names in Bengali or Marathi are found with English letters, and shown as they are', async () => {
  const all = FILES[`${CONFIG.places.more}all/${KEY}.json`].p;
  all.push([O(9), north(200), C.lon, { name: 'রামকৃষ্ণ মিশন বিদ্যালয়', 'name:latn': 'ramakrisna misan vidyalaya', amenity: 'school' }, 2, 'o']);
  forgetMorePlaces();
  const [el] = await findNames('ramakris vidyalaya', C);
  assert.equal(el.tags.name, 'রামকৃষ্ণ মিশন বিদ্যালয়');
  all.pop(); forgetMorePlaces();
});

test('the search box shows them among the answers of the search service, and also when that is down', async () => {
  photon = [{ geometry: { coordinates: [85.2, 25.7] }, properties: { osm_id: 1, osm_type: 'N', osm_key: 'place', osm_value: 'village', name: 'Panchayatpur' } }];
  assert.deepEqual((await suggest('panchayat', C)).map((p) => p.name), ['Panchayatpur', 'Panchayat Bhawan Rampur']);
  gone = /photon/;
  assert.deepEqual((await suggest('litera valley', C)).map((p) => p.id), [SCHOOL[0]]);
});

test('a link and a saved place find it again with its details', async () => {
  const [p] = (await near('schools')).places;
  const link = placeLink(p, 'https://x/');
  assert.equal(parseLinkParams(new URL(link).search).place.id, SCHOOL[0]);
  const slim = slimPlace(p);
  assert.deepEqual([slim.spot, slim.src, slim.tags], [2, 'o', undefined]);
  const d = await fetchDetails({ id: slim.id, lat: slim.lat, lon: slim.lon, name: slim.name });
  assert.deepEqual([d.info.phone, d.info.address, d.resolved.spot, d.resolved.osmType], ['+916121', 'Bhagwat Nagar, Patna, 800026', 2, null]);
  assert.equal((await findPlace(O(99), C)), null);
  assert.ok(!asked.some((u) => /overpass/.test(u)));
});

test('the ids of all states are known: one letter for the first fourteen, two for the others', () => {
  assert.deepEqual(['gb7', 'gpb12', O(1), 'gabc1', 'n5', 'x'].map(isMoreId), [true, true, true, false, false, false]);
});

test('a saved map keeps them, without websites', async () => {
  const x = Math.floor(((C.lon + 180) / 360) * 2 ** 14), y = Math.floor((1 - Math.asinh(Math.tan((C.lat * Math.PI) / 180)) / Math.PI) / 2 * 2 ** 14);
  const clip = new Set([-1, 0, 1].map((d) => x * 2 ** 14 + y + d));
  const own = await placesOn(clip, { get: async (url) => (await globalThis.fetch(url)).arrayBuffer() });
  const school = own.all.find((p) => p[0] === SCHOOL[0]);
  assert.deepEqual([school[3].phone, school[3].website, school[4]], ['+916121', undefined, 2]);
  assert.deepEqual(own.cats.schools.map((i) => own.all[i][0]), [SCHOOL[0]]);
  assert.deepEqual(own.cats.offices.map((i) => own.all[i][0]), ['gb7']);
});

test('a browser that cannot unpack them goes on without them', async () => {
  const D = globalThis.DecompressionStream;
  delete globalThis.DecompressionStream;
  try { assert.deepEqual((await near('banks')).places.map((p) => p.id), ['n5', 'n6']); } finally { globalThis.DecompressionStream = D; }
});

test('categories: the tags of a place against the selectors, and the words for the new ones', () => {
  assert.equal(inCategory(categoryById('atm'), { amenity: 'bank', atm: 'yes' }), true);
  assert.equal(inCategory(categoryById('atm'), { amenity: 'bank' }), false);
  assert.equal(inCategory(categoryById('parking'), { amenity: 'parking', access: 'private' }), false);
  assert.equal(inCategory(categoryById('parking'), { amenity: 'parking' }), true);
  for (const [q, id] of [['coaching near me', 'schools'], ['post office', 'post'], ['gas', 'fuel'], ['gas cylinder', 'gas'], ['थाना', 'offices'], ['सैलून', 'salons']]) assert.equal(matchCategory(q)?.id, id, q);
  const words = CATEGORIES.flatMap((c) => c.words);
  assert.deepEqual(words.filter((w, i) => words.indexOf(w) !== i), []);
});
