import test from 'node:test';
import assert from 'node:assert/strict';
import { startPlan, locationPermission, STALE_MS } from '../js/startview.js';

const now = 1_700_000_000_000;
const view = (ageMs) => ({ center: [77.59, 12.97], zoom: 14, ts: now - ageMs });

test('a view from the last half hour is kept', () => {
  for (const permission of ['granted', 'prompt', 'denied', 'unknown']) {
    assert.equal(startPlan({ permission, lastView: view(60_000), now }), 'none', permission);
  }
  assert.equal(startPlan({ permission: 'granted', lastView: view(STALE_MS - 1), now }), 'none');
});

test('an old view or none at all, with location allowed, takes the person to where they are', () => {
  assert.equal(startPlan({ permission: 'granted', lastView: null, now }), 'locate');
  assert.equal(startPlan({ permission: 'granted', lastView: view(STALE_MS + 1), now }), 'locate');
  assert.equal(startPlan({ permission: 'granted', lastView: view(3 * 24 * 3600_000), now }), 'locate');
  // a view saved by an older version has no time stamp, so it counts as old
  assert.equal(startPlan({ permission: 'granted', lastView: { center: [1, 2], zoom: 5 }, now }), 'locate');
});

test('first run without permission offers the card once; later runs never nag', () => {
  assert.equal(startPlan({ permission: 'prompt', lastView: null, now }), 'ask');
  assert.equal(startPlan({ permission: 'unknown', lastView: null, now }), 'ask');
  assert.equal(startPlan({ permission: 'prompt', lastView: null, now, dismissed: true }), 'none');
  // someone with an old view who never allowed location is not asked
  assert.equal(startPlan({ permission: 'prompt', lastView: view(5 * 3600_000), now }), 'none');
  // a block is respected
  assert.equal(startPlan({ permission: 'denied', lastView: null, now }), 'none');
});

test('a link brings its own destination, so nothing moves the map away from it', () => {
  for (const permission of ['granted', 'prompt', 'denied']) assert.equal(startPlan({ permission, lastView: null, now, hadLink: true }), 'none');
});

test('permission comes from the Android app first, then the browser', async () => {
  assert.equal(await locationPermission({ app: { hasLocationPermission: () => true }, permissions: null }), 'granted');
  assert.equal(await locationPermission({ app: { hasLocationPermission: () => false }, permissions: { query: async () => ({ state: 'granted' }) } }), 'prompt');
  assert.equal(await locationPermission({ app: null, permissions: { query: async () => ({ state: 'denied' }) } }), 'denied');
  assert.equal(await locationPermission({ app: {}, permissions: { query: async () => ({ state: 'granted' }) } }), 'granted');
  assert.equal(await locationPermission({ app: null, permissions: null }), 'unknown');
  assert.equal(await locationPermission({ app: null, permissions: { query: async () => { throw new Error('no'); } } }), 'unknown');
  assert.equal(await locationPermission({ app: { hasLocationPermission() { throw new Error('boom'); } }, permissions: { query: async () => ({ state: 'prompt' }) } }), 'prompt');
  // an odd answer is not trusted
  assert.equal(await locationPermission({ app: null, permissions: { query: async () => ({ state: 'maybe' }) } }), 'unknown');
  // a Permissions API that never answers does not hold the app up
  const t0 = Date.now();
  assert.equal(await locationPermission({ app: null, permissions: { query: () => new Promise(() => {}) }, timeoutMs: 30 }), 'unknown');
  assert.ok(Date.now() - t0 < 1000);
});
