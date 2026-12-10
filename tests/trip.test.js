import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etaMessage, canPark } from '../js/trip.js';

// 2026-03-04 17:30:00 in a fixed zone-free way: build from local parts so the clock reads 5:30 PM anywhere.
const at = (h, m) => new Date(2026, 2, 4, h, m, 0).getTime();

test('etaMessage names the place, the clock time and the time left', () => {
  const t = etaMessage({ name: 'Cubbon Park', seconds: 25 * 60, now: at(17, 30), locale: 'en-US' });
  assert.match(t, /^On my way to Cubbon Park\./);
  assert.match(t, /around 5:55\s?PM/);
  assert.match(t, /\(25 min to go\)/);
});

test('etaMessage rolls over midnight and long trips', () => {
  const t = etaMessage({ name: 'Mysuru', seconds: 3 * 3600 + 10 * 60, now: at(22, 0), locale: 'en-US' });
  assert.match(t, /around 1:10\s?AM/);
  assert.match(t, /\(3 hr 10 min to go\)/);
});

test('etaMessage still reads well without a name or a time', () => {
  assert.equal(etaMessage({ name: '', seconds: NaN }), 'On my way.');
  assert.equal(etaMessage({ name: '  Home  ', seconds: undefined }), 'On my way to Home.');
  assert.equal(etaMessage({ name: 'X', seconds: -5 }), 'On my way to X.');
  assert.equal(etaMessage(), 'On my way.');
});

test('etaMessage tidies the name and leaves out where you are', () => {
  const t = etaMessage({ name: 'Third   Wave\nCoffee', seconds: 600, now: at(9, 0), locale: 'en-US' });
  assert.match(t, /Third Wave Coffee/);
  assert.doesNotMatch(t, /\d+\.\d{3,}/); // no coordinates
});

test('only trips in a vehicle can end with parking', () => {
  assert.equal(canPark('drive'), true);
  assert.equal(canPark('moto'), true);
  assert.equal(canPark('walk'), false);
  assert.equal(canPark('bike'), false);
  assert.equal(canPark(undefined), false);
});
