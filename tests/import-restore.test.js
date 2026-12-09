import test from 'node:test';
import assert from 'node:assert/strict';
import { exportGeoJSON, importGeoJSON, setHome, setWork, savePlace, getHome, getWork, clearAll, findSaved } from '../js/storage.js';

const cafe = { id: 'n1', name: 'Cafe', address: 'MG Road', lat: 12.97, lon: 77.6, kind: 'cafe' };

test('an export restores saved places, lists, Home and Work on a fresh install', () => {
  clearAll();
  setHome({ id: 'h', name: 'Home', address: '1 Main St', lat: 12.9, lon: 77.5, kind: 'generic' });
  setWork({ id: 'w', name: 'Work', address: '2 Park Rd', lat: 12.95, lon: 77.62, kind: 'generic' });
  savePlace(cafe, ['fav']);
  const file = JSON.parse(JSON.stringify(exportGeoJSON()));

  clearAll();
  assert.equal(getHome(), null);
  assert.equal(getWork(), null);
  const n = importGeoJSON(file);
  assert.equal(n, 3); // the place plus Home and Work
  assert.equal(getHome().lat, 12.9);
  assert.equal(getHome().address, '1 Main St');
  assert.equal(getWork().lon, 77.62);
  assert.ok(findSaved(cafe));
});

test('importing never overwrites a Home or Work that is already set, and ignores bad ones', () => {
  clearAll();
  setHome({ id: 'mine', name: 'My home', address: '', lat: 1, lon: 2, kind: 'generic' });
  const file = {
    type: 'FeatureCollection', features: [],
    properties: { home: { lat: 50, lon: 50, name: 'Other' }, work: { lat: 'x', lon: 5 } },
  };
  assert.equal(importGeoJSON(file), 0);
  assert.equal(getHome().name, 'My home');
  assert.equal(getWork(), null);
  assert.equal(importGeoJSON({ type: 'FeatureCollection', features: [], properties: { work: { lat: 95, lon: 0 } } }), 0);
  assert.equal(getWork(), null);
  clearAll();
});
