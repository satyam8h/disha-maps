import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreVoice } from '../js/ui/voice.js';
import { compassHeading, headingFromOrientation, normalizeFix } from '../js/geoloc.js';

const v = (lang, extra = {}) => ({ lang, name: 'x', localService: true, ...extra });

test('scoreVoice: wrong language is unusable, matching region beats generic', () => {
  assert.equal(scoreVoice(v('fr-FR'), 'en-US', 'en-IN'), -1);
  assert.equal(scoreVoice(v(''), 'en-US'), -1);
  assert.ok(scoreVoice(v('en-US'), 'en-US') > scoreVoice(v('en-GB'), 'en-US'));
});

test('scoreVoice: prefers the accent the person is used to (en-IN) for English', () => {
  const user = 'en-IN';
  assert.ok(scoreVoice(v('en-IN'), 'en-US', user) > scoreVoice(v('en-US'), 'en-US', user));
  // but never switches language for it
  assert.equal(scoreVoice(v('hi-IN'), 'en-US', user), -1);
});

test('scoreVoice: underscore tags, on-device and enhanced voices', () => {
  assert.ok(scoreVoice(v('en_GB'), 'en-GB') > 0);
  assert.ok(scoreVoice(v('en-US', { localService: true }), 'en-US') > scoreVoice(v('en-US', { localService: false }), 'en-US'));
  assert.ok(scoreVoice(v('en-US', { name: 'Samantha (Enhanced)' }), 'en-US') > scoreVoice(v('en-US', { name: 'Samantha' }), 'en-US'));
});

test('compassHeading follows the W3C formula for a device held upright', () => {
  // phone upright (beta 90): alpha 0 means the back of the phone faces north
  const near = (a, b) => assert.ok(Math.abs(((a - b + 540) % 360) - 180) < 0.01, `${a} vs ${b}`);
  near(compassHeading(0, 90, 0), 0);
  near(compassHeading(90, 90, 0), 270);   // turning the phone counter-clockwise by 90 faces west
  near(compassHeading(270, 90, 0), 90);
});

test('headingFromOrientation: iOS value wins, relative readings are ignored, flat phone uses alpha', () => {
  assert.equal(headingFromOrientation({ webkitCompassHeading: 123 }), 123);
  assert.equal(headingFromOrientation({ alpha: 10, beta: 90, gamma: 0, absolute: false }), null);
  assert.equal(headingFromOrientation({ alpha: null }), null);
  assert.equal(headingFromOrientation({ alpha: 90, beta: 0, gamma: 0, absolute: true }), 270);
});

test('normalizeFix replaces missing numbers with null', () => {
  const f = normalizeFix({ timestamp: 5, coords: { latitude: 1, longitude: 2, accuracy: 9, speed: null, heading: NaN, altitude: null } });
  assert.deepEqual(f, { lat: 1, lon: 2, accuracy: 9, speed: null, heading: null, altitude: null, ts: 5 });
});
