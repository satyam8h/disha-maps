import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtDistance, fmtDuration, fmtSpokenDistance, defaultUnits, escapeHTML, fmtDurationShort } from '../js/format.js';
import { encodeOLC } from '../js/olc.js';

test('distances, metric', () => {
  assert.equal(fmtDistance(47), '45 m');
  assert.equal(fmtDistance(348), '350 m');
  assert.equal(fmtDistance(996), '1 km');
  assert.equal(fmtDistance(1234), '1.2 km');
  assert.equal(fmtDistance(24310), '24 km');
});

test('distances, imperial', () => {
  assert.equal(fmtDistance(100, 'imperial'), '330 ft');
  assert.equal(fmtDistance(1000, 'imperial'), '0.6 mi');
  assert.equal(fmtDistance(20000, 'imperial'), '12 mi');
});

test('durations', () => {
  assert.equal(fmtDuration(10), '1 min');
  assert.equal(fmtDuration(300), '5 min');
  assert.equal(fmtDuration(3900), '1 hr 5 min');
  assert.equal(fmtDuration(7200), '2 hr');
  assert.equal(fmtDuration(30 * 3600), '1 d 6 hr');
  assert.equal(fmtDurationShort(3900), '1h 5m');
});

test('spoken distances', () => {
  assert.equal(fmtSpokenDistance(300), '300 meters');
  assert.equal(fmtSpokenDistance(60), '60 meters');
  assert.equal(fmtSpokenDistance(1000), 'one kilometer');
  assert.equal(fmtSpokenDistance(1500), '1.5 kilometers');
  assert.equal(fmtSpokenDistance(500, 'imperial'), 'half a mile');
  assert.equal(fmtSpokenDistance(100, 'imperial'), '350 feet');
});

test('units default by region', () => {
  assert.equal(defaultUnits('en-US'), 'imperial');
  assert.equal(defaultUnits('en-IN'), 'metric');
  assert.equal(defaultUnits('hi'), 'metric');
});

test('escapeHTML', () => {
  assert.equal(escapeHTML('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('Open Location Code matches the spec examples', () => {
  assert.equal(encodeOLC(20.3700625, 2.7821875), '7FG49QCJ+2V');
  assert.equal(encodeOLC(20.375, 2.775, 6), '7FG49Q00+');
  assert.equal(encodeOLC(47.365590, 8.524997), '8FVC9G8F+6X');
  assert.equal(encodeOLC(-41.2730625, 174.7859375, 8), '4VCPPQGP+');
});
