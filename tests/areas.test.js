import test from 'node:test';
import assert from 'node:assert/strict';
import { levelForZoom, toArea, mayDraw, pickSettlement, tooBig, areaBox, areaAt, areaOf, mayBeArea, areaView } from '../js/areas.js';
import { placeLink } from '../js/places.js';

const square = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const answer = (id, rank, name, [w, s, e, n], more = {}) => ({
  osm_type: 'relation', osm_id: id, lat: String((s + n) / 2), lon: String((w + e) / 2), category: 'boundary', type: 'administrative', place_rank: rank, name,
  boundingbox: [s, n, w, e].map(String), geojson: square(w, s, e, n), address: { state: 'Bihar', country: 'India', country_code: 'in', 'ISO3166-2-lvl4': 'IN-BR' }, namedetails: { name }, extratags: { wikidata: 'Q1' }, ...more,
});
const BIHAR = answer(1958982, 8, 'Bihar', [83.3, 24.3, 88.3, 27.5], { namedetails: { name: 'Bihar', 'name:hi': 'बिहार' } });
const DISTRICT = answer(11, 10, 'Patna', [84.7, 25.2, 86.1, 25.7]);
const SUBDISTRICT = answer(12, 12, 'Danapur', [84.9, 25.5, 85.3, 25.7]);

/** Answers instead of the network. @returns the addresses that were asked for */
function answering(answers) {
  const asked = [];
  globalThis.fetch = async (address) => {
    const url = new URL(address);
    asked.push(url);
    const body = answers(url);
    if (body instanceof Error) throw body;
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  return asked;
}
const zoomOf = (url) => +url.searchParams.get('zoom');

test('the further away, the bigger the area a press means; close by it is the exact spot', () => {
  assert.deepEqual([2, 4.65, 8, 11.4, 12.5, 16].map(levelForZoom), ['country', 'state', 'district', 'city', null, null]);
});

test('an answer becomes a place with an outline, its own name and what it lies in', () => {
  const { place, outline, names } = toArea(BIHAR);
  assert.deepEqual([place.id, place.name, place.localName, place.kind, place.label, place.address], ['r1958982', 'Bihar', 'बिहार', 'state', 'State', 'India']);
  assert.deepEqual(place.extent, [83.3, 24.3, 88.3, 27.5]);
  assert.equal(outline.type, 'Polygon');
  assert.ok(names.includes('bihar') && names.includes('बिहार'));
  assert.equal(toArea(DISTRICT).place.address, 'Bihar, India');
  assert.equal(toArea({ ...BIHAR, category: 'highway' }), null);
  assert.equal(toArea({ error: 'Unable to geocode' }), null);
});

test('no outline where OpenStreetMap and the official map of India differ', () => {
  const at = (iso) => ({ country_code: 'in', 'ISO3166-2-lvl4': iso });
  assert.equal(mayDraw('country', at('')), false);
  assert.equal(mayDraw('country', { country_code: 'np' }), true);
  for (const kind of ['state', 'district']) assert.deepEqual(['IN-JK', 'IN-LA', 'IN-BR'].map((s) => mayDraw(kind, at(s))), [false, false, true]);
  const jk = toArea({ ...BIHAR, name: 'Jammu and Kashmir', address: at('IN-JK') });
  assert.equal(jk.outline, null);
  assert.equal(jk.place.name, 'Jammu and Kashmir');
});

test('a district in India is not one of its sub-districts, and elsewhere the next question finds it', async () => {
  let asked = answering((u) => (zoomOf(u) === 7 ? DISTRICT : SUBDISTRICT));
  assert.equal((await areaAt({ lat: 25.6, lon: 85.1, level: 'district' })).place.name, 'Patna');
  assert.equal(asked.length, 1);
  const state = answer(21, 8, 'Texas', [-106, 26, -93, 36]), county = answer(22, 12, 'Travis County', [-98, 30, -97, 31]);
  asked = answering((u) => (zoomOf(u) === 7 ? state : county));
  assert.equal((await areaAt({ lat: 30.3, lon: -97.7, level: 'district' })).place.name, 'Travis County');
  assert.deepEqual(asked.map(zoomOf), [7, 8]);
});

test('a city without a border of its own is found by its middle, not mistaken for the sub-district', async () => {
  const near = (name, id, lon, lat, value) => ({ geometry: { coordinates: [lon, lat] }, properties: { osm_type: 'N', osm_id: id, osm_key: 'place', osm_value: value, name, extent: [lon - 0.1, lat + 0.1, lon + 0.1, lat - 0.1] } });
  const asked = answering((u) => {
    if (u.hostname.includes('photon')) return { features: [near('Danapur', 31, 85.045, 25.635, 'town'), near('Patna', 32, 85.124, 25.609, 'city')] };
    return u.pathname === '/lookup' ? [] : SUBDISTRICT;
  });
  const { place, outline } = await areaAt({ lat: 25.60597, lon: 85.18561, level: 'city', view: [85.12, 25.5, 85.25, 25.7] });
  assert.deepEqual([place.name, place.kind, outline], ['Patna', 'city', null]);
  assert.equal(asked.filter((u) => u.hostname.includes('photon')).length, 1);
});

test('nearer counts for less when a town is small', () => {
  const at = { lat: 25.6, lon: 85.1 };
  const p = (name, kind, lat) => ({ name, kind, lat, lon: 85.1 });
  assert.equal(pickSettlement([p('Town', 'town', 25.65), p('City', 'city', 25.67)], at).name, 'City');
  assert.equal(pickSettlement([p('Town', 'town', 25.61), p('City', 'city', 25.67)], at).name, 'Town');
  assert.equal(pickSettlement([p('Far', 'city', 26.6), p('Shop', 'shop', 25.6)], at), null);
});

test('an area that is much bigger than the screen is not what was meant', async () => {
  assert.equal(tooBig([84, 25, 86, 26], [85, 25.5, 85.1, 25.7]), true);
  assert.equal(tooBig([84.9, 25.5, 85.3, 25.7], [85, 25.5, 85.1, 25.7]), false);
  assert.equal(tooBig(null, [85, 25, 86, 26]), false);
  answering((u) => (u.hostname.includes('photon') ? { features: [] } : answer(41, 10, 'Kutch', [68.1, 22.7, 71.8, 24.7])));
  assert.equal(await areaAt({ lat: 23.5, lon: 69.9, level: 'city', view: [69.9, 23.4, 70, 23.6] }), null);
});

test('the sea is no area, and without a network it says so', async () => {
  answering(() => ({ error: 'Unable to geocode' }));
  assert.equal(await areaAt({ lat: 10, lon: 60, level: 'state' }), null);
  answering(() => new Error('offline'));
  await assert.rejects(areaAt({ lat: 11, lon: 61, level: 'state' }));
});

test('a name tapped on the map must be the name of what is found there', async () => {
  answering((u) => (u.hostname.includes('photon') ? { features: [] } : SUBDISTRICT));
  assert.equal(await areaOf({ name: 'Khagaul', kind: 'town', lat: 25.58, lon: 85.05 }), null);
  answering(() => BIHAR);
  assert.equal((await areaOf({ name: 'Bihar', kind: 'state', lat: 25.64, lon: 85.9 })).place.id, 'r1958982');
  const asked = answering(() => []);
  assert.equal((await areaOf({ id: 'r1958982', osmType: 'relation', osmId: 1958982, kind: 'state' })).place.name, 'Bihar');
  assert.equal(asked.length, 0, 'found once, it is not asked for again');
});

test('only areas are looked up: no shops, no pins', () => {
  assert.equal(mayBeArea({ kind: 'cafe', osmType: 'relation' }), false);
  assert.equal(mayBeArea({ kind: 'city', isPin: true }), false);
  assert.equal(mayBeArea({ kind: 'locality', osmType: 'relation' }), true);
  assert.equal(mayBeArea({ kind: 'generic', osmType: 'relation', fromAfar: true }), true);
});

test('areas that go around the world are not zoomed out to', () => {
  assert.equal(areaBox([-180, -50, 180, 80]), null);
  assert.deepEqual(areaBox([83, 24, 88, 27]), [83, 24, 88, 27]);
});

test('a shared link opens a state from as far away as a state needs', () => {
  assert.equal(areaView('state'), 6);
  assert.match(placeLink({ osmType: 'relation', osmId: 5, kind: 'state', name: 'Bihar', lat: 25, lon: 85 }, 'https://x/'), /z=6$/);
  assert.match(placeLink({ kind: 'cafe', name: 'C', lat: 25, lon: 85 }, 'https://x/'), /z=17$/);
  assert.match(placeLink({ kind: 'generic', isPin: true, lat: 25, lon: 85 }, 'https://x/'), /z=17$/);
});
