import test from 'node:test';
import assert from 'node:assert/strict';
import { parkedAgo, parkingPlace } from '../js/parking.js';
import { getParking, setParking, clearParking, clearAll, on } from '../js/storage.js';
import { parseLinkParams } from '../js/places.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

test('parkedAgo words', () => {
  const now = 1_000_000_000_000;
  assert.equal(parkedAgo(now, now), 'just now');
  assert.equal(parkedAgo(now - 89 * 1000, now), 'just now');
  assert.equal(parkedAgo(now - 90 * 1000, now), '1 min ago');
  assert.equal(parkedAgo(now - 59 * MIN, now), '59 min ago');
  assert.equal(parkedAgo(now - 60 * MIN, now), '1 h ago');
  assert.equal(parkedAgo(now - 23 * HOUR, now), '23 h ago');
  assert.equal(parkedAgo(now - 24 * HOUR, now), 'yesterday');
  assert.equal(parkedAgo(now - 48 * HOUR, now), '2 days ago');
  assert.equal(parkedAgo(now + 5 * MIN, now), 'just now', 'a clock that is slightly ahead never shows a negative time');
});

test('parkingPlace builds a place the app can open', () => {
  assert.equal(parkingPlace(null), null);
  assert.equal(parkingPlace({ lat: NaN, lon: 77 }), null);
  const p = parkingPlace({ lat: 12.97, lon: 77.59, ts: 123, address: 'MG Road' });
  assert.equal(p.name, 'Parked car');
  assert.equal(p.kind, 'parking');
  assert.equal(p.isParking, true);
  assert.equal(p.isPin, true, 'it behaves like a dropped pin (no details lookup, reverse geocoded address)');
  assert.equal(p.parkedAt, 123);
  assert.equal(p.address, 'MG Road');
});

test('parking is stored, announced and cleared', () => {
  clearParking();
  assert.equal(getParking(), null);
  let events = 0;
  const off = on('parking', () => { events++; });
  assert.equal(setParking({ lat: 'x', lon: 1 }), null, 'bad coordinates are refused');
  assert.equal(events, 0);

  const saved = setParking({ lat: 12.9716, lon: 77.5946, address: 'Cubbon Park' });
  assert.equal(saved.lat, 12.9716);
  assert.ok(saved.ts > 0);
  assert.deepEqual(getParking(), saved);
  assert.equal(events, 1);

  // saving again moves the pin
  setParking({ lat: 13, lon: 77.6 });
  assert.equal(getParking().lat, 13);
  assert.equal(getParking().address, '');

  clearParking();
  assert.equal(getParking(), null);
  assert.equal(events, 3);

  setParking({ lat: 1, lon: 2 });
  clearAll();
  assert.equal(getParking(), null, '"clear all data" also forgets the parking spot');
  off();
});

test('?go= links only accept the three shortcuts', () => {
  assert.deepEqual(parseLinkParams('?go=home'), { go: 'home' });
  assert.deepEqual(parseLinkParams('?go=work'), { go: 'work' });
  assert.deepEqual(parseLinkParams('?go=parking'), { go: 'parking' });
  assert.deepEqual(parseLinkParams('?go=javascript:alert(1)'), {});
  assert.deepEqual(parseLinkParams(''), {});
});
