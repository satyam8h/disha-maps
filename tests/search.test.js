import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCoordinates, parsePlusCode, photonToPlace, nominatimToPlace, nominatimAddress,
  categoryQuery, searchCategory, NEARBY, overpassToPlaces, overpassToPlace, addressFromTags,
} from '../js/search.js';
import { categoryById } from '../js/kinds.js';
import { CONFIG } from '../js/config.js';
import { limiter } from '../js/net.js';
import {
  qlRegex, tagQuery, pickElement, describeTags, commonsImage, placeLink, routeLink, parseLinkParams, linkStops,
} from '../js/places.js';

test('coordinates are understood in the usual notations', () => {
  assert.deepEqual(parseCoordinates('12.9716, 77.5946'), { lat: 12.9716, lon: 77.5946 });
  assert.deepEqual(parseCoordinates('12.9716 77.5946'), { lat: 12.9716, lon: 77.5946 });
  assert.deepEqual(parseCoordinates('(-33.8688, 151.2093)'), { lat: -33.8688, lon: 151.2093 });
  assert.deepEqual(parseCoordinates('33.8688 S 151.2093 E'), { lat: -33.8688, lon: 151.2093 });
  assert.deepEqual(parseCoordinates('40.7128°N, 74.0060°W'), { lat: 40.7128, lon: -74.006 });
  const dms = parseCoordinates(`12°58'18"N 77°35'41"E`);
  assert.ok(Math.abs(dms.lat - 12.971667) < 1e-5 && Math.abs(dms.lon - 77.594722) < 1e-5);
  // lon,lat typed the other way round is repaired only when just one order is possible
  assert.deepEqual(parseCoordinates('120.5, 10.25'), { lat: 10.25, lon: 120.5 });
  assert.deepEqual(parseCoordinates('95.5, 12.1'), { lat: 12.1, lon: 95.5 });
  assert.deepEqual(parseCoordinates('77.5946, 12.9716'), { lat: 77.5946, lon: 12.9716 }); // valid as typed: lat first
});

test('things that are not coordinates are left alone', () => {
  for (const s of ['', 'MG Road', '7 11', '560001', '12.9716', '12.5, 200.5', '95.5, 190.1', 'cafe 12.5 77.5']) assert.equal(parseCoordinates(s), null, s);
});

test('plus codes', () => {
  const p = parsePlusCode('8FVC9G8F+6X');
  assert.ok(Math.abs(p.lat - 47.36556) < 1e-4 && Math.abs(p.lon - 8.52494) < 1e-4);
  assert.equal(parsePlusCode('hello'), null);
});

const photonRestaurant = {
  type: 'Feature', geometry: { type: 'Point', coordinates: [77.6101, 12.9719] },
  properties: { osm_id: 4429112, osm_type: 'N', osm_key: 'amenity', osm_value: 'restaurant', name: 'Truffles', housenumber: '28', street: '5th A Cross Road', district: 'Koramangala', city: 'Bengaluru', state: 'Karnataka', country: 'India', countrycode: 'IN', postcode: '560095' },
};

test('Photon restaurant becomes a place with a compact address', () => {
  const p = photonToPlace(photonRestaurant);
  assert.equal(p.id, 'n4429112');
  assert.equal(p.name, 'Truffles');
  assert.equal(p.kind, 'restaurant');
  assert.equal(p.label, 'Restaurant');
  assert.equal(p.address, '28 5th A Cross Road, Koramangala, Bengaluru, Karnataka');
  assert.deepEqual([p.lat, p.lon], [12.9719, 77.6101]);
  assert.equal(p.osmType, 'node');
  assert.equal(p.osmId, 4429112);
});

test('Photon cities, states, streets and bare addresses', () => {
  const city = photonToPlace({ geometry: { coordinates: [77.59, 12.97] }, properties: { osm_id: 1, osm_type: 'R', osm_key: 'place', osm_value: 'city', name: 'Bengaluru', state: 'Karnataka', country: 'India', extent: [77.4, 13.1, 77.8, 12.8] } });
  assert.equal(city.kind, 'city');
  assert.equal(city.address, 'Karnataka, India');
  assert.deepEqual(city.extent, [77.4, 12.8, 77.8, 13.1]); // [w, s, e, n]
  const state = photonToPlace({ geometry: { coordinates: [76, 15] }, properties: { osm_id: 2, osm_type: 'R', osm_key: 'boundary', osm_value: 'administrative', type: 'state', name: 'Karnataka', country: 'India' } });
  assert.equal(state.kind, 'state');
  assert.equal(state.address, 'India');
  const street = photonToPlace({ geometry: { coordinates: [77.6, 12.9] }, properties: { osm_id: 3, osm_type: 'W', osm_key: 'highway', osm_value: 'residential', type: 'street', name: 'MG Road', city: 'Bengaluru', state: 'Karnataka', country: 'India' } });
  assert.equal(street.kind, 'street');
  assert.equal(street.address, 'Bengaluru, Karnataka');
  const house = photonToPlace({ geometry: { coordinates: [-0.12, 51.5] }, properties: { osm_id: 4, osm_type: 'N', osm_key: 'place', osm_value: 'house', type: 'house', housenumber: '10', street: 'Downing Street', city: 'London', countrycode: 'GB' } });
  assert.equal(house.name, '10 Downing Street');
  assert.equal(house.kind, 'house');
  assert.equal(photonToPlace({ properties: {} }), null);
  assert.equal(photonToPlace({ geometry: { coordinates: ['x', 1] }, properties: {} }), null);
});

test('house numbers follow local order', () => {
  const de = photonToPlace({ geometry: { coordinates: [13.4, 52.5] }, properties: { osm_id: 5, osm_type: 'N', osm_key: 'amenity', osm_value: 'cafe', name: 'Röststätte', street: 'Karl-Marx-Allee', housenumber: '5', city: 'Berlin', countrycode: 'DE' } });
  assert.equal(de.address, 'Karl-Marx-Allee 5, Berlin');
});

test('Nominatim results and reverse addresses', () => {
  const addr = { house_number: '221B', road: 'Baker Street', suburb: 'Marylebone', city: 'London', state: 'England', postcode: 'NW1 6XE', country_code: 'gb' };
  assert.equal(nominatimAddress(addr), '221B Baker Street, Marylebone, London, England NW1 6XE');
  const p = nominatimToPlace({ osm_type: 'way', osm_id: 77, lat: '51.5237', lon: '-0.1585', category: 'tourism', type: 'museum', name: 'Sherlock Holmes Museum', address: addr, boundingbox: ['51.5236', '51.5238', '-0.1586', '-0.1584'] });
  assert.equal(p.kind, 'museum');
  assert.equal(p.id, 'w77');
  assert.deepEqual(p.extent, [-0.1586, 51.5236, -0.1584, 51.5238]);
  assert.ok(p.address.startsWith('221B Baker Street'));
  assert.equal(nominatimToPlace({ lat: 'x', lon: '1' }), null);
});

test('category queries look around a point, latitude first', () => {
  assert.equal(categoryQuery(categoryById('fuel'), [77.5946, 12.9716], 2000, 50), '[out:json][timeout:25];(nwr["amenity"="fuel"](around:2000,12.97160,77.59460););out tags center qt 50;');
  assert.equal((categoryQuery(categoryById('cafes'), [0, 0], 2000).match(/nwr/g) || []).length, 2);
  assert.ok(categoryQuery(categoryById('atm'), [0, 0], 2000).includes('["amenity"="bank"]["atm"="yes"]'));
});

/** Runs searchCategory against a made-up server; `answer(radius, call)` gives the body or a Response. */
async function nearby(answer) {
  const real = globalThis.fetch;
  const wait = limiter('overpass', CONFIG.throttle.overpass);
  const gap = wait.gap;
  wait.gap = 0;
  const radii = [];
  globalThis.fetch = async (url, init) => {
    const radius = +decodeURIComponent(init.body).match(/around:(\d+)/)[1];
    radii.push(radius);
    const a = answer(radius, radii.length);
    return a instanceof Response ? a : new Response(JSON.stringify(a));
  };
  try { return { radii, ...(await searchCategory(categoryById('atm'), { center: [77.2, 28.6] })) }; }
  catch (error) { return { radii, error }; } finally { globalThis.fetch = real; wait.gap = gap; }
}
const atm = (id, metres) => ({ type: 'node', id, lat: 28.6 + metres / 111195, lon: 77.2, tags: { amenity: 'atm' } });
const within = (all) => (r) => ({ elements: all.filter((e) => (e.lat - 28.6) * 111195 <= r).slice(0, NEARBY.fetch) });

test('nearby search widens from 2 to 5 to 10 km only while there is too little', async () => {
  const city = await nearby(within([1500, 300, 900, 1200, 700].map((m, i) => atm(i, m))));
  assert.deepEqual(city.radii, [2000]);
  assert.deepEqual(city.places.map((p) => Math.round(p.distance / 100)), [3, 7, 9, 12, 15]);
  const town = await nearby(within([1500, 3000, 3500, 4000, 4500].map((m, i) => atm(i, m))));
  assert.deepEqual(town.radii, [2000, 5000]);
  const village = await nearby(within([8000].map((m, i) => atm(i, m))));
  assert.deepEqual([village.radii, village.places.length, village.radius], [[2000, 5000, 10000], 1, 10000]);
});

test('a crowded place still lists the nearest ones first', async () => {
  const all = Array.from({ length: 900 }, (_, i) => atm(i, 1900 - i * 2)); // the server gives far ones first
  const r = await nearby(within(all));
  assert.deepEqual(r.radii, [2000, NEARBY.crowded]);
  assert.ok(Math.abs(r.places[0].distance - 102) < 2, String(r.places[0].distance));
});

test('nothing there is an empty list, a server in trouble is an error', async () => {
  const empty = await nearby(() => ({ elements: [] }));
  assert.deepEqual([empty.places, empty.radius], [[], 10000]);
  const remark = 'runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base';
  for (const bad of [() => ({ elements: [], remark }), () => ({}), () => new Response(`<p>Error: ${remark}</p>`), () => new Response('busy', { status: 429 })]) {
    const r = await nearby(bad);
    assert.ok(r.error, 'not reported as an error');
    assert.equal(r.radii.length, CONFIG.overpass.length); // every server was tried
  }
  // one bad server: the next one answers
  assert.equal((await nearby((r, call) => (call === 1 ? { elements: [], remark } : within([1, 2, 3, 4, 5].map((i) => atm(i, i * 100)))(r)))).places.length, 5);
  // nothing near and the wider search fails: unknown, so an error; something near: it is shown
  assert.ok((await nearby((r) => (r > 2000 ? new Response('', { status: 504 }) : { elements: [] }))).error);
  assert.equal((await nearby((r) => (r > 2000 ? new Response('', { status: 504 }) : { elements: [atm(1, 500)] }))).places.length, 1);
});

const NOW = new Date('2026-03-04T11:00:00'); // a Wednesday

test('Overpass elements become sorted places with live opening status', () => {
  const json = {
    elements: [
      { type: 'node', id: 1, lat: 12.9760, lon: 77.5946, tags: { amenity: 'fuel', brand: 'Shell', opening_hours: '24/7' } },
      { type: 'way', id: 2, center: { lat: 12.9720, lon: 77.5946 }, tags: { amenity: 'fuel', name: 'HP Petrol Pump', 'name:en': 'HP Petrol Pump', opening_hours: 'Mo-Su 06:00-22:00', 'addr:street': 'MG Road', 'addr:city': 'Bengaluru' } },
      { type: 'node', id: 3, lat: 12.9717, lon: 77.5947, tags: { amenity: 'fuel' } },
      { type: 'node', id: 4, tags: { amenity: 'fuel' } },
      { type: 'node', id: 1, lat: 12.9760, lon: 77.5946, tags: { amenity: 'fuel', brand: 'Shell' } },
    ],
  };
  const list = overpassToPlaces(json, [77.5946, 12.9716], { now: NOW });
  assert.equal(list.length, 3); // the one without a position and the duplicate are gone
  const hp = list.find((p) => p.id === 'w2');
  assert.equal(hp.name, 'HP Petrol Pump');
  assert.equal(hp.kind, 'fuel');
  assert.equal(hp.address, 'MG Road, Bengaluru');
  assert.equal(hp.hours.state, 'open');
  assert.match(hp.hours.text, /^Open/);
  const shell = list.find((p) => p.id === 'n1');
  assert.equal(shell.name, 'Shell');
  assert.match(shell.hours.text, /24 hours/);
  assert.deepEqual(list.map((p) => p.id), ['n3', 'w2', 'n1']); // nearest first, named or not
});

test('place name preference follows the language setting', () => {
  const el = { type: 'node', id: 9, lat: 1, lon: 1, tags: { amenity: 'cafe', name: 'कॉफी हाउस', 'name:en': 'Coffee House' } };
  assert.equal(overpassToPlace(el).name, 'Coffee House');
  assert.equal(overpassToPlace(el, { nameLang: 'local' }).name, 'कॉफी हाउस');
});

test('address from tags', () => {
  assert.equal(addressFromTags({ 'addr:full': '1 Main St' }), '1 Main St');
  assert.equal(addressFromTags({ 'addr:housenumber': '12', 'addr:street': 'MG Road', 'addr:suburb': 'Indiranagar', 'addr:city': 'Bengaluru', 'addr:postcode': '560038' }), 'MG Road 12, Indiranagar, Bengaluru, 560038');
  assert.equal(addressFromTags({}), '');
});

test('tag lookups', () => {
  assert.equal(tagQuery({ osmType: 'way', osmId: 55, lat: 1, lon: 2, name: 'x' }), '[out:json][timeout:15];way(55);out tags center;');
  const q = tagQuery({ lat: 12.5, lon: 77.5, name: 'Dr. "Rao" (Clinic)' });
  assert.ok(q.includes('around:70,12.500000,77.500000'));
  assert.ok(q.includes('"^Dr\\\\. \\"Rao\\" \\\\(Clinic\\\\)$"'), q);
  assert.equal(tagQuery({ lat: 1, lon: 1, name: '' }), null);
  assert.equal(qlRegex('a.b'), 'a\\\\.b');
});

test('the nearest element with the right name wins', () => {
  const place = { name: 'Cafe Coffee Day', kind: 'cafe', lat: 12.97, lon: 77.59 };
  const els = [
    { type: 'node', id: 1, lat: 12.9702, lon: 77.59, tags: { amenity: 'cafe', name: 'Third Wave' } },
    { type: 'node', id: 2, lat: 12.9709, lon: 77.59, tags: { amenity: 'cafe', name: 'Cafe Coffee Day' } },
    { type: 'node', id: 3, lat: 12.9701, lon: 77.59, tags: { amenity: 'cafe', name: 'Cafe Coffee Day' } },
  ];
  assert.equal(pickElement(els, place).id, 3);
  assert.equal(pickElement([], place), null);
});

test('tags turn into what the card shows', () => {
  const d = describeTags({
    amenity: 'restaurant', name: 'Truffles', cuisine: 'burger;american', opening_hours: 'Mo-Su 11:00-23:00',
    phone: '+91 80 4125 1058; +91 98450 11111', website: 'trufflesice.com/path', wheelchair: 'yes', takeaway: 'yes', delivery: 'yes',
    internet_access: 'wlan', 'internet_access:fee': 'no', 'payment:upi': 'yes', 'diet:vegetarian': 'yes', 'addr:street': 'St Marks Road', wikidata: 'Q42',
  });
  assert.equal(d.kind, 'restaurant');
  assert.equal(d.phone, '+91 80 4125 1058');
  assert.equal(d.phones.length, 2);
  assert.equal(d.website, 'https://trufflesice.com/path');
  assert.equal(d.websiteLabel, 'trufflesice.com');
  assert.deepEqual(d.cuisine, ['Burger', 'American']);
  assert.ok(d.hours.ok);
  const texts = d.facts.map((f) => f.text);
  for (const t of ['Wheelchair accessible', 'Takeaway', 'Delivery', 'Free Wi-Fi', 'UPI accepted', 'Vegetarian options']) assert.ok(texts.includes(t), t);
  assert.equal(d.wikidata, 'Q42');
});

test('fuel stations, charging points and peaks', () => {
  const f = describeTags({ amenity: 'fuel', 'fuel:diesel': 'yes', 'fuel:octane_95': 'yes', 'fuel:cng': 'yes', 'payment:cards': 'yes' });
  assert.deepEqual(f.fuels, ['Petrol 95', 'Diesel', 'CNG']);
  const ev = describeTags({ amenity: 'charging_station', capacity: '4', 'socket:type2': '2', 'socket:chademo': '1' });
  assert.deepEqual(ev.sockets, ['Type 2', 'CHAdeMO']);
  assert.ok(ev.facts.some((x) => x.text === '4 charging points'));
  const peak = describeTags({ natural: 'peak', name: 'Mullayanagiri', ele: '1930' });
  assert.ok(peak.facts.some((x) => /Elevation 1,930 m/.test(x.text)));
  // bad data is ignored, never shown
  const bad = describeTags({ amenity: 'cafe', website: 'javascript:alert(1)', wheelchair: 'maybe', stars: 'many' });
  assert.equal(bad.website, '');
  assert.ok(!bad.facts.length);
});

test('Wikimedia Commons image links', () => {
  assert.equal(commonsImage('File:Taj Mahal in March 2004.jpg'), 'https://commons.wikimedia.org/wiki/Special:FilePath/Taj_Mahal_in_March_2004.jpg?width=640');
  assert.equal(commonsImage('https://example.com/pic.jpg'), '');
  assert.equal(commonsImage('Category:Taj Mahal'), '');
});

test('share links round-trip', () => {
  const base = 'https://example.github.io/disha-maps/';
  const place = { osmType: 'node', osmId: 123, lat: 12.9716, lon: 77.5946, name: 'Café & Bar' };
  const url = placeLink(place, base);
  assert.ok(url.startsWith(`${base}?place=n123&ll=12.971600%2C77.594600`) || url.includes('place=n123'), url);
  const parsed = parseLinkParams(new URL(url).search);
  assert.deepEqual(parsed.place, { lat: 12.9716, lon: 77.5946, name: 'Café & Bar', id: 'n123', zoom: 17 });

  const r = routeLink([{ lat: 1, lon: 2, name: 'A' }, { lat: 3.5, lon: 4.5, isPin: true }], 'walk', base);
  const rp = parseLinkParams(new URL(r).search);
  assert.equal(rp.route.mode, 'walk');
  assert.deepEqual(rp.route.waypoints.map((w) => [w.lat, w.lon, w.name]), [[1, 2, 'A'], [3.5, 4.5, '']]);
});

test('link parameters are validated', () => {
  assert.deepEqual(parseLinkParams('?ll=999,5'), {});
  assert.deepEqual(parseLinkParams('?route=1,2'), {});
  assert.equal(parseLinkParams('?route=1,2;3,4&mode=teleport').route.mode, 'drive');
  assert.equal(parseLinkParams('?q=pizza').q, 'pizza');
});

test('a route link can leave the sender’s position out: the start becomes the opener’s location', () => {
  const base = 'https://example.github.io/disha-maps/';
  const url = routeLink([{ here: true }, { lat: 12.9763, lon: 77.5929, name: 'Venue' }], 'moto', base);
  assert.ok(url.includes('route=me%3B12.976300%2C77.592900'), url);
  assert.ok(!/\d+\.\d+%2C\d+\.\d+%3B12\.9763/.test(url), 'a start position leaked into the link');
  const p = parseLinkParams(new URL(url).search);
  assert.deepEqual(p.route.waypoints[0], { here: true, name: '' });
  assert.equal(p.route.waypoints[1].name, 'Venue');
  assert.equal(p.route.mode, 'moto');
  // "me" only means something as the start
  assert.equal(parseLinkParams('?route=12.97,77.59;me').route, undefined);
  // a road is never kept for a start that is not in the link
  const withRoad = routeLink([{ here: true }, { lat: 12.9763, lon: 77.5929 }], 'drive', base, { road: '1.4.100.abc..AAAA' });
  assert.ok(!withRoad.includes('rr='));
});

test('a damaged road in a link is ignored and the route still opens', () => {
  const p = parseLinkParams('?route=12.9716,77.5946;12.9763,77.5929&rr=1.4.999.zz.0-1.%21%21');
  assert.equal(p.route.waypoints.length, 2);
  assert.equal(p.route.road, undefined);
});

test('the stops in a link are written to six places, the same numbers the road is checked with', () => {
  const wps = [{ lat: 12.97163333, lon: 77.59461111, isMe: true }, { lat: 12.976, lon: 77.5929, name: 'X' }];
  const url = routeLink(wps, 'drive', 'https://x/');
  const back = parseLinkParams(new URL(url).search).route.waypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
  assert.deepEqual(back, linkStops(wps));
});
