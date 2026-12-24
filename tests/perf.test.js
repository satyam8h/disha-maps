import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pixelRatioFor, shouldDegrade, isSlow, meanFrameMs, FrameSampler, WINDOW, clampLevel, MAX_LEVEL, loadPerf, savePerf } from '../js/perf.js';
import { setJSON } from '../js/storage.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

test('pixel ratio is capped by step and never below 1', () => {
  assert.equal(pixelRatioFor(3, 0), 2);
  assert.equal(pixelRatioFor(2.75, 0), 2);
  assert.equal(pixelRatioFor(1.5, 0), 1.5);
  assert.equal(pixelRatioFor(3, 1), 1.5);
  assert.equal(pixelRatioFor(3, 2), 1.25);
  assert.equal(pixelRatioFor(undefined, 0), 1);
  assert.equal(pixelRatioFor(0.5, 0), 1);
});

test('the step is remembered, but a map that became faster starts at full quality again', () => {
  savePerf({ level: 2, globe: 1, fps: true });
  assert.deepEqual(loadPerf(), { level: 2, globe: 1, fps: true });
  setJSON('perf', { level: 2, fps: true }); // saved by a version before the map became faster
  assert.deepEqual(loadPerf(), { level: 0, globe: 0, fps: true });
  setJSON('perf', { level: 2, fps: false, speed: 2 }); // that version let a slow globe lower the whole map
  assert.deepEqual(loadPerf(), { level: 0, globe: 0, fps: false });
});

test('levels are clamped, including bad stored values', () => {
  assert.equal(clampLevel(-3), 0);
  assert.equal(clampLevel('x'), 0);
  assert.equal(clampLevel(99), MAX_LEVEL);
  assert.equal(clampLevel(1.9), 1);
});

test('only a full window of slow frames steps quality down, and never past the last step', () => {
  const slow = Array(WINDOW).fill(40);
  const fast = Array(WINDOW).fill(16.7);
  assert.equal(shouldDegrade(slow, 0), true);
  assert.equal(shouldDegrade(slow.slice(0, WINDOW - 1), 0), false);
  assert.equal(shouldDegrade(fast, 0), false);
  assert.equal(shouldDegrade(slow, MAX_LEVEL), false);
  assert.equal(isSlow(slow), true, 'slow, whatever step the map is at');
  assert.equal(meanFrameMs([]), 0);
});

test('the sampler ignores pauses and frames outside movement, and reports full windows', () => {
  const windows = [];
  const s = new FrameSampler((w) => windows.push(w));
  s.tick(0); s.tick(16);                  // not moving: ignored
  s.start();
  let t = 1000;
  s.tick(t);
  for (let i = 0; i < WINDOW; i++) { t += 30; s.tick(t); }
  assert.equal(windows.length, 1);
  assert.equal(windows[0].length, WINDOW);
  t += 5000; s.tick(t);                   // a long pause is not a slow frame
  assert.equal(s.deltas.length, 0);
  assert.ok(s.fps() > 0 && s.fps() <= 34);
  s.stop();
  s.tick(t + 10);
  assert.equal(s.deltas.length, 0);
});

test('frames of the globe and of the flat map are not judged together', () => {
  const windows = [];
  const s = new FrameSampler((w) => windows.push([s.what, w.length]));
  s.start();
  let t = 0;
  const frames = (what, n) => { for (let i = 0; i < n; i++) { s.about(what); t += 40; s.tick(t); } };
  frames('map', WINDOW - 5); frames('globe', WINDOW - 5); frames('map', WINDOW - 5);
  assert.deepEqual(windows, []);
  frames('globe', WINDOW + 1);
  assert.deepEqual(windows, [['globe', WINDOW]]);
});

test('index.html starts the same style download that config.js names, and preloads real modules', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const cfg = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8');
  const style = cfg.match(/style: '([^']+)'/)[1];
  assert.ok(html.includes(`fetch('${style}')`), 'early style fetch must use CONFIG.style');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  for (const m of html.matchAll(/rel="modulepreload" href="([^"]+)"/g)) assert.ok(sw.includes(`'${m[1]}'`), `${m[1]} preloaded but not cached`);
  assert.ok(!html.includes('modulepreload" href="js/i18n-hi.js'), 'the Hindi file is only needed for Hindi');
});
