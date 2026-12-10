import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceSearch, voiceKind, recognitionLang, cleanTranscript, voiceErrorMessage } from '../js/voicesearch.js';

// A stand-in for the browser's speech recogniser that the test drives by hand.
function fakeRecognizer() {
  const made = [];
  class SR {
    constructor() { made.push(this); this.started = false; this.aborted = false; this.stopped = false; }
    start() { this.started = true; }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
    say(parts) { // parts: [[text, isFinal], ...]
      const results = parts.map(([t, f]) => Object.assign([{ transcript: t }], { isFinal: f }));
      this.onresult?.({ resultIndex: 0, results });
    }
  }
  return { SR, made };
}

test('recognitionLang keeps the browser variant of the same language, else the chosen one', () => {
  assert.equal(recognitionLang('en-US', 'en-IN'), 'en-IN');
  assert.equal(recognitionLang('hi-IN', 'en-IN'), 'hi-IN');
  assert.equal(recognitionLang('en-US', ''), 'en-US');
  assert.equal(recognitionLang(undefined, undefined), 'en-US');
});

test('cleanTranscript tidies spacing and trailing full stops', () => {
  assert.equal(cleanTranscript('  petrol   pump near me. '), 'petrol pump near me');
  assert.equal(cleanTranscript('मेट्रो स्टेशन।'), 'मेट्रो स्टेशन');
  assert.equal(cleanTranscript(null), '');
  assert.equal(cleanTranscript('x'.repeat(500)).length, 200);
});

test('voiceErrorMessage is quiet for a cancel and friendly otherwise', () => {
  assert.equal(voiceErrorMessage('cancelled'), null);
  assert.equal(voiceErrorMessage('aborted'), null);
  assert.match(voiceErrorMessage('no-speech'), /Didn’t catch that/);
  assert.match(voiceErrorMessage('no-match'), /Didn’t catch that/);
  assert.match(voiceErrorMessage('not-allowed'), /microphone/i);
  assert.match(voiceErrorMessage('network'), /internet/i);
  assert.match(voiceErrorMessage('anything-else'), /typing/i);
  assert.match(voiceErrorMessage(undefined), /typing/i);
});

test('voiceKind: the app uses the phone, a browser uses its own recogniser, otherwise none', () => {
  assert.equal(voiceKind({}), null);
  assert.equal(voiceKind({ webkitSpeechRecognition: function () {} }), 'web');
  assert.equal(voiceKind({ SpeechRecognition: function () {} }), 'web');
  assert.equal(voiceKind({ DishaAndroid: { startVoiceSearch() {} } }), 'native');
  assert.equal(voiceKind({ DishaAndroid: { startVoiceSearch() {}, hasVoiceSearch: () => true } }), 'native');
  assert.equal(voiceKind({ DishaAndroid: { startVoiceSearch() {}, hasVoiceSearch: () => false } }), null);
  // an older app: no voice bridge, and its web view cannot listen, so no mic even if a recogniser object exists
  assert.equal(voiceKind({ DishaAndroid: { speak() {} }, webkitSpeechRecognition: function () {} }), null);
});

test('web: interim text is passed along, the final text ends the listen', () => {
  const { SR, made } = fakeRecognizer();
  const win = { webkitSpeechRecognition: SR };
  const v = new VoiceSearch(win);
  const log = [];
  assert.equal(v.start({ lang: 'hi-IN', onState: (s) => log.push('state:' + s), onInterim: (t) => log.push('interim:' + t), onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) }), true);
  const rec = made[0];
  assert.ok(rec.started);
  assert.equal(rec.lang, 'hi-IN');
  assert.equal(rec.interimResults, true);
  assert.equal(v.listening, true);
  rec.say([['petrol', false]]);
  rec.say([['petrol pump near me.', true]]);
  rec.onend?.(); // the engine ends after the result: must not be reported as a failure
  assert.deepEqual(log, ['state:true', 'interim:petrol', 'state:false', 'result:petrol pump near me']);
  assert.equal(v.listening, false);
  assert.ok(rec.aborted);
});

test('web: silence or an engine error ends with exactly one error', () => {
  const { SR, made } = fakeRecognizer();
  const v = new VoiceSearch({ webkitSpeechRecognition: SR });
  const log = [];
  v.start({ onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) });
  made[0].onend();
  assert.deepEqual(log, ['error:no-speech']);
  v.start({ onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) });
  made[1].onerror({ error: 'not-allowed' });
  made[1].onend();
  assert.deepEqual(log, ['error:no-speech', 'error:not-allowed']);
  assert.equal(v.listening, false);
});

test('web: a late event from an old recogniser cannot end a newer listen', () => {
  const { SR, made } = fakeRecognizer();
  const v = new VoiceSearch({ webkitSpeechRecognition: SR });
  const log = [];
  v.start({ onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) });
  made[0].say([['first', true]]);
  v.start({ onResult: (t) => log.push('result2:' + t), onError: (c) => log.push('error2:' + c) });
  made[0].onend();                 // the first engine winds down late
  made[0].onerror({ error: 'aborted' });
  assert.equal(v.listening, true);
  made[1].say([['second', true]]);
  assert.deepEqual(log, ['result:first', 'result2:second']);
});

test('start while already listening is refused, stop asks the engine to finish', () => {
  const { SR, made } = fakeRecognizer();
  const v = new VoiceSearch({ webkitSpeechRecognition: SR });
  assert.equal(v.start({ onResult() {}, onError() {} }), true);
  assert.equal(v.start({ onResult() {}, onError() {} }), false);
  assert.equal(made.length, 1);
  v.stop();
  assert.ok(made[0].stopped);
});

test('a recogniser that throws on start reports unavailable', () => {
  class Bad { start() { throw new Error('nope'); } abort() {} }
  const v = new VoiceSearch({ webkitSpeechRecognition: Bad });
  const log = [];
  assert.equal(v.start({ onState: (s) => log.push('state:' + s), onError: (c) => log.push('error:' + c) }), false);
  assert.deepEqual(log, ['state:true', 'state:false', 'error:unavailable']);
  assert.equal(v.listening, false);
});

test('no way to listen: unavailable straight away', () => {
  const v = new VoiceSearch({});
  const log = [];
  assert.equal(v.start({ onError: (c) => log.push(c) }), false);
  assert.deepEqual(log, ['unavailable']);
});

test('native: asks the app, receives the text through the page hooks, cleans up', () => {
  const calls = [];
  const win = { DishaAndroid: { startVoiceSearch: (...a) => calls.push(a) } };
  const v = new VoiceSearch(win);
  const log = [];
  assert.equal(v.start({ lang: 'hi-IN', prompt: 'दिशा में खोजें', onState: (s) => log.push('state:' + s), onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) }), true);
  assert.deepEqual(calls, [['hi-IN', 'दिशा में खोजें']]);
  assert.equal(typeof win.dishaVoiceResult, 'function');
  assert.equal(typeof win.dishaVoiceError, 'function');
  win.dishaVoiceResult('  nearest   ATM ');
  assert.deepEqual(log, ['state:true', 'state:false', 'result:nearest ATM']);
  assert.equal(win.dishaVoiceResult, undefined);
  assert.equal(win.dishaVoiceError, undefined);
});

test('native: a cancel from the phone is reported once, and an empty answer counts as nothing heard', () => {
  const win = { DishaAndroid: { startVoiceSearch() {} } };
  const v = new VoiceSearch(win);
  const log = [];
  v.start({ onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) });
  win.dishaVoiceError('cancelled');
  assert.deepEqual(log, ['error:cancelled']);
  v.start({ onResult: (t) => log.push('result:' + t), onError: (c) => log.push('error:' + c) });
  win.dishaVoiceResult('   ');
  assert.deepEqual(log, ['error:cancelled', 'error:no-speech']);
});

test('native: the app throwing at the bridge call reports unavailable and clears the hooks', () => {
  const win = { DishaAndroid: { startVoiceSearch() { throw new Error('bridge'); } } };
  const v = new VoiceSearch(win);
  const log = [];
  assert.equal(v.start({ onError: (c) => log.push(c) }), false);
  assert.deepEqual(log, ['unavailable']);
  assert.equal(win.dishaVoiceResult, undefined);
  assert.equal(v.listening, false);
});
