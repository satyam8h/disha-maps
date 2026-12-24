import test from 'node:test';
import assert from 'node:assert/strict';
import { namesIn } from '../js/tilenames.js';
import { PhonePlaces, keepPlaces, plain, bones } from '../js/phoneplaces.js';
import { boxTiles, keyOf, tileAt } from '../js/offline.js';
import { forgetOwnPlaces } from '../js/ownplaces.js';
import { onPhone } from '../js/onphone.js';
import { suggest, reverseGeocode } from '../js/search.js';
import { searchCategory, forgetFailures } from '../js/nearby.js';
import { fetchDetails } from '../js/places.js';
import { categoryById, CATEGORIES } from '../js/kinds.js';
import { CONFIG } from '../js/config.js';
import { limiter } from '../js/net.js';
import { makeTile } from './fixtures/tile.mjs';

for (const [k, ms] of Object.entries({ photon: 0, nominatim: 0, overpass: 0 })) limiter(k, CONFIG.throttle[k]).gap = ms;
const at = (lat, lon) => ({ lat, lon });
const poi = (name, cls, sub, lat, lon, more = {}) => ({ layer: 'poi', tags: { ...(name ? { name } : {}), class: cls, subclass: sub, rank: 3, ...more }, lat, lon });
const area = (name, cls, lat, lon, more = {}) => ({ layer: 'place', tags: { name, class: cls, ...more }, lat, lon });
const NAMES = [
  area('Jaipur', 'city', 26.9155, 75.819, { 'name:hi': 'जयपुर' }), area('Malviya Nagar', 'suburb', 26.853, 75.815), area('Bani Park', 'suburb', 26.93, 75.79), area('Amber', 'suburb', 26.985, 75.852),
  { layer: 'transportation_name', line: true, tags: { name: 'Ajmer Road', class: 'trunk', ref: 'NH48' }, lat: 26.911, lon: 75.78 },
  { layer: 'transportation_name', line: true, tags: { name: 'Ajmer Road', class: 'trunk', ref: 'NH48' }, lat: 26.912, lon: 75.785 },
  poi('Hawa Mahal', 'monument', 'monument', 26.9239, 75.8267, { 'name:hi': 'हवा महल' }), poi('ICICI Bank', 'bank', 'bank', 26.854, 75.816), poi('ICICI Bank', 'bank', 'bank', 26.93, 75.791),
  poi('', 'atm', 'atm', 26.9241, 75.827), poi('SMS Hospital', 'hospital', 'hospital', 26.905, 75.817),
];
const JAIPUR = { id: 'j', key: 'city:Jaipur', kind: 'city', name: 'Jaipur', hi: 'जयपुर', box: [75.76, 26.84, 75.86, 26.99], store: 'area-j' };
const own = [['n1', 26.9242, 75.8268, { amenity: 'atm', operator: 'SBI' }], ['n2', 26.9101, 75.801, { amenity: 'pharmacy', name: 'Gupta Medical', phone: '+91 141 000' }], ['n3', 26.5, 75.8, { amenity: 'atm', name: 'Not on this map' }]];
const all8 = Buffer.from(new Uint8Array(17500).fill(255)).toString('base64');
const index = { v: 1, built: 'x', grid: { base: 2, levels: 6 }, cover: { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: all8 }, leaves: { atm: '0_127_58', pharmacy: '0_127_58' } };

function shelf() {
  const stores = {};
  return { stores, open: async (n) => { const s = (stores[n] ||= new Map()); return { match: async (k) => s.get(k)?.clone(), put: async (k, r) => { s.set(k, r); } }; } };
}
/** Jaipur, saved on a phone whose internet works or not. */
async function phone({ offline = true, there = false, places = true, map = JAIPUR, names = NAMES, keep = true } = {}) {
  const caches = shelf(), store = await caches.open(map.store), asked = [];
  for (const id of boxTiles(map.box)) await store.put(keyOf(id), new Response(makeTile(names, id)));
  globalThis.fetch = async (url) => { asked.push(String(url)); if (/index\.json/.test(url)) return new Response(JSON.stringify(index)); throw new TypeError('Failed to fetch'); };
  forgetOwnPlaces(); forgetFailures();
  const get = async (url) => { if (!places) throw new Error('down'); const cat = url.split('/v1/')[1].split('/')[0]; return new TextEncoder().encode(JSON.stringify({ p: own.filter((p) => p[3].amenity === cat) })).buffer; };
  const { warn } = console; console.warn = () => {};
  const bytes = keep ? await keepPlaces({ map, store, get, signal: new AbortController().signal }) : 0;
  console.warn = warn;
  asked.length = 0;
  const p = new PhonePlaces({ maps: [map] }, { caches, offline: () => offline, failed: async () => there });
  onPhone.places = p;
  forgetOwnPlaces();
  return { p, caches, asked, bytes };
}
const JP = at(26.9124, 75.7873);
const found = async (p, q, more) => (await p.search(q, { ...JP, ...more })).map((x) => x.name);

test('the names in a tile: layers, languages, a line by its middle, and nothing from outside', () => {
  const lon = 75.8267, lat = 26.9239, t = tileAt(lon, lat), id = [14, Math.floor(t / 16384), t % 16384];
  const got = namesIn(makeTile(NAMES, id), id);
  const hawa = got.find((x) => x.tags.name === 'Hawa Mahal');
  assert.deepEqual([hawa.layer, hawa.tags.class, hawa.tags['name:hi'], hawa.tags.rank], ['poi', 'monument', 'हवा महल', 3]);
  assert.ok(Math.abs(hawa.lon - lon) < 1e-5 && Math.abs(hawa.lat - lat) < 1e-5);
  assert.ok(got.some((x) => !x.tags.name && x.tags.class === 'atm'), 'an ATM without a name');
  const r = tileAt(75.78, 26.911), rid = [14, Math.floor(r / 16384), r % 16384];
  const road = namesIn(makeTile(NAMES, rid), rid).find((x) => x.layer === 'transportation_name');
  assert.ok(Math.abs(road.lon - 75.78) < 1e-5, `${road.lon}`);
  assert.deepEqual(namesIn(new Uint8Array(500).fill(255), id), []); // not a tile at all
  assert.deepEqual(namesIn(new ArrayBuffer(0), id), []); // open sea
});

test('one name, many spellings', () => {
  assert.equal(plain('  Śrī  Rām’s “Dhābā” '), 'sri rams dhaba');
  for (const list of [['Malviya Nagar', 'Malaviya Nagar', 'मालवीय नगर'], ['Bapu Bazaar', 'Bapu Bazar', 'बापू बाज़ार'], ['Hawa Mahal', 'Hava Mahal', 'हवा महल'], ['Jaipur', 'Jaypur', 'जयपुर'], ['Chandni Chowk', 'Chandni Chouk', 'चांदनी चौक'], ['Station Road', 'स्टेशन रोड']]) assert.equal(new Set(list.map(bones)).size, 1, list.map(bones).join(' / '));
  assert.notEqual(bones('Bani Park'), bones('Bapu Park'));
});

test('searching: the very name first, by part, by the area it is in, in Hindi, and with other vowels', async () => {
  const { p, bytes } = await phone();
  assert.ok(bytes > 500);
  assert.equal((await found(p, 'jaipur'))[0], 'Jaipur');
  assert.deepEqual(await found(p, 'ajmer road'), ['Ajmer Road'], 'one road, although it is in several tiles');
  assert.deepEqual(await found(p, 'nh48'), ['Ajmer Road']);
  assert.deepEqual(await found(p, 'hawa m'), ['Hawa Mahal']);
  assert.deepEqual(await found(p, 'हवा महल'), ['Hawa Mahal']);
  assert.equal((await found(p, 'malaviya nagr'))[0], 'Malviya Nagar');
  assert.equal((await found(p, 'मालवीय नगर'))[0], 'Malviya Nagar');
  const banks = await p.search('icici bank malviya nagar', JP);
  assert.deepEqual(banks.map((b) => [b.name, b.address]), [['ICICI Bank', 'Malviya Nagar, Jaipur']]);
  assert.equal((await p.search('icici bank', JP))[0].address, 'Bani Park, Jaipur', 'the nearest one first');
  assert.equal((await found(p, 'icici bank xyzzy')).length, 2, 'rather all of them than none');
  assert.deepEqual(await found(p, 'xyzzy'), []);
  assert.deepEqual(await found(p, '  '), []);
  const [shop] = await p.search('gupta', JP);
  assert.deepEqual([shop.id, shop.kind, shop.tags.phone, shop.source], ['n2', 'pharmacy', '+91 141 000', 'phone']);
});

test('a map that was saved without its names gets them when they are needed', async () => {
  const { p } = await phone({ keep: false });
  assert.deepEqual(await found(p, 'hawa mahal'), ['Hawa Mahal']);
});

test('nearby without internet: our own places on this map, and nobody is asked', async () => {
  const { asked } = await phone();
  const r = await searchCategory(categoryById('atm'), { center: [75.8267, 26.9239] });
  assert.deepEqual([r.provider, r.saved, r.places.map((x) => x.id)], ['phone', true, ['n1']]);
  assert.deepEqual(asked, []);
});

test('nearby where our own places could not be had: the ones the map shows', async () => {
  await phone({ places: false });
  const atm = await searchCategory(categoryById('atm'), { center: [75.8267, 26.9239] });
  assert.deepEqual(atm.places.map((x) => [x.kind, x.unnamed]), [['atm', true]]);
  const bank = await searchCategory(categoryById('banks'), { center: [75.8267, 26.9239] });
  assert.equal(bank.places.length, 2);
});

test('nearby: every category can be asked, and outside the saved maps it says that there is no internet', async () => {
  const { p } = await phone();
  for (const c of CATEGORIES) await p.open(c, [75.8267, 26.9239]);
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const { warn } = console; console.warn = () => {};
  await assert.rejects(searchCategory(categoryById('atm'), { center: [77.2, 28.6], patience: 20 }));
  const none = await searchCategory(categoryById('cinema'), { center: [75.8267, 26.9239], patience: 20 });
  console.warn = warn;
  assert.deepEqual([none.places, none.saved], [[], true]);
});

test('the search service fails: the phone answers, but does not say "nothing" while there is internet', async () => {
  await phone({ offline: false, there: true });
  const list = await suggest('hawa mahal', JP);
  assert.deepEqual([list.saved, list[0].name], [true, 'Hawa Mahal']);
  await assert.rejects(suggest('xyzzy', JP));
  await phone({ offline: false, there: false });
  assert.equal((await suggest('xyzzy', JP)).saved, true);
});

test('with internet the search service is asked, as ever', async () => {
  await phone({ offline: false, there: true });
  globalThis.fetch = async () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [75.8, 26.9] }, properties: { name: 'From Photon', osm_key: 'place', osm_value: 'city', osm_type: 'N', osm_id: 5 } }] }));
  const list = await suggest('hawa m', JP);
  assert.deepEqual([list.saved, list[0].name], [undefined, 'From Photon']);
});

test('a pin gets the part of town, and a place that is tapped its phone number', async () => {
  const { asked } = await phone();
  assert.equal((await reverseGeocode(26.852, 75.814)).address, 'Malviya Nagar, Jaipur');
  const d = await fetchDetails({ id: 'm:1', name: 'Gupta Medical', lat: 26.91012, lon: 75.80102, kind: 'pharmacy' });
  assert.deepEqual([d.info.phone, d.resolved.id, d.error], ['+91 141 000', 'n2', false]);
  assert.equal((await fetchDetails({ id: 'm:2', name: 'Someone else', lat: 26.91012, lon: 75.80102, kind: 'pharmacy' })).error, true);
  assert.deepEqual(asked, []);
});

test.after(() => { onPhone.places = null; });
