import test from 'node:test';
import assert from 'node:assert/strict';
import { Locator } from '../js/geoloc.js';
import { Voice } from '../js/ui/voice.js';

test('fixes pushed by the Android app are accepted, in order, and announced', () => {
  const loc = new Locator();
  const seen = [];
  loc.on('fix', (f) => seen.push(f));
  assert.equal(loc.ingest({ lat: 12.97, lon: 77.59, accuracy: 6, speed: 9.5, heading: 270, ts: 1000 }), true);
  assert.equal(loc.state, 'on');
  assert.deepEqual(seen[0], { lat: 12.97, lon: 77.59, accuracy: 6, speed: 9.5, heading: 270, altitude: null, ts: 1000 });
  // unknown speed and heading come through as null, not NaN
  loc.ingest({ lat: 12.971, lon: 77.591, accuracy: 8, speed: NaN, heading: undefined, ts: 2000 });
  assert.equal(seen[1].speed, null);
  assert.equal(seen[1].heading, null);
  assert.equal(loc.last.lat, 12.971);
  // a late reading never moves the position backwards
  assert.equal(loc.ingest({ lat: 1, lon: 1, ts: 1500 }), false);
  assert.equal(loc.last.lat, 12.971);
  assert.equal(seen.length, 2);
  // junk is ignored
  for (const bad of [null, {}, { lat: 'x', lon: 1 }, { lat: 91, lon: 0 }, { lat: 0, lon: 181 }, { lat: NaN, lon: 3 }]) assert.equal(loc.ingest(bad), false);
  assert.equal(seen.length, 2);
});

function withWindow(fake, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prev = globalThis.window;
  globalThis.window = fake;
  try { return fn(); } finally { if (had) globalThis.window = prev; else delete globalThis.window; }
}

test('in the Android app the phone speaks, and the browser voice is only the fallback', () => {
  const said = [];
  const app = { speak: (t, l, i) => { said.push([t, l, i]); return true; }, stopSpeaking: () => said.push('stop') };
  withWindow({ DishaAndroid: app }, () => {
    const v = new Voice();
    v.setLang('hi-IN');
    v.speak('Turn left', { interrupt: false });
    v.speak('In 200 metres, turn right');
    v.cancel();
  });
  assert.deepEqual(said, [['Turn left', 'hi-IN', false], ['In 200 metres, turn right', 'hi-IN', true], 'stop']);
});

test('when the phone has no voice for the language, speech falls back to the browser', () => {
  const spoken = [];
  class Utter { constructor(t) { this.text = t; } }
  const synth = { speaking: false, getVoices: () => [], addEventListener() {}, cancel() {}, speak: (u) => spoken.push(u.text) };
  const app = { speak: () => false };
  globalThis.SpeechSynthesisUtterance = Utter;
  try {
    withWindow({ DishaAndroid: app, speechSynthesis: synth, SpeechSynthesisUtterance: Utter }, () => {
      const v = new Voice();
      v.speak('Keep right');
    });
  } finally { delete globalThis.SpeechSynthesisUtterance; }
  assert.deepEqual(spoken, ['Keep right']);
});

test('a bridge that throws never breaks guidance, and muted stays silent', () => {
  const spoken = [];
  class Utter { constructor(t) { this.text = t; } }
  const synth = { speaking: false, getVoices: () => [], addEventListener() {}, cancel() {}, speak: (u) => spoken.push(u.text) };
  globalThis.SpeechSynthesisUtterance = Utter;
  try {
    withWindow({ DishaAndroid: { speak() { throw new Error('boom'); }, stopSpeaking() { throw new Error('boom'); } }, speechSynthesis: synth, SpeechSynthesisUtterance: Utter }, () => {
      const v = new Voice();
      v.speak('Roundabout, second exit');
      v.cancel();
      v.enabled = false;
      v.speak('muted');
    });
  } finally { delete globalThis.SpeechSynthesisUtterance; }
  assert.deepEqual(spoken, ['Roundabout, second exit']);
});

test('an older app without speech support just uses the browser', () => {
  const spoken = [];
  class Utter { constructor(t) { this.text = t; } }
  const synth = { speaking: false, getVoices: () => [], addEventListener() {}, cancel() {}, speak: (u) => spoken.push(u.text) };
  globalThis.SpeechSynthesisUtterance = Utter;
  try {
    withWindow({ DishaAndroid: { keepAwake() {} }, speechSynthesis: synth, SpeechSynthesisUtterance: Utter }, () => new Voice().speak('Continue straight'));
  } finally { delete globalThis.SpeechSynthesisUtterance; }
  assert.deepEqual(spoken, ['Continue straight']);
});
