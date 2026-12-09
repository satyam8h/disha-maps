import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePolyline, destination } from '../js/geo.js';
import { parseValhalla } from '../js/routing.js';
import { NavSession, Simulator } from '../js/navigation.js';

// East 2.3 km, then north 2.0 km, then east 1 km: two turns, long enough for every prompt tier.
const lat0 = 28.6139, lon0 = 77.2090;
const p1 = destination(lat0, lon0, 90, 2300), p2 = destination(p1.lat, p1.lon, 0, 2000), p3 = destination(p2.lat, p2.lon, 90, 1000);
const pts = [[lon0, lat0], [p1.lon, p1.lat], [p2.lon, p2.lat], [p3.lon, p3.lat]];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const full = [pts[0], mid(pts[0], pts[1]), pts[1], mid(pts[1], pts[2]), pts[2], mid(pts[2], pts[3]), pts[3]];
function makeRoute(mode = 'drive') {
  const trip = { summary: { time: 600, length: 5.3 }, legs: [{ shape: encodePolyline(full, 6), maneuvers: [
    { type: 2, instruction: 'Drive east on Ring Road.', verbal_pre_transition_instruction: 'Drive east on Ring Road.', street_names: ['Ring Road'], length: 2.3, time: 200, begin_shape_index: 0, end_shape_index: 2 },
    { type: 15, instruction: 'Turn left onto Park Street.', verbal_transition_alert_instruction: 'Turn left onto Park Street.', verbal_pre_transition_instruction: 'Turn left onto Park Street.', street_names: ['Park Street'], length: 2.0, time: 250, begin_shape_index: 2, end_shape_index: 4 },
    { type: 10, instruction: 'Turn right onto Mall Road.', verbal_transition_alert_instruction: 'Turn right onto Mall Road.', verbal_pre_transition_instruction: 'Turn right onto Mall Road.', street_names: ['Mall Road'], length: 1.0, time: 150, begin_shape_index: 4, end_shape_index: 6 },
    { type: 4, instruction: 'You have arrived at your destination.', verbal_pre_transition_instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 6, end_shape_index: 6 },
  ] }] };
  return parseValhalla({ trip }, { mode })[0];
}

function drive(route, { mode = 'drive', stepMs = 1000, mult = 1 } = {}) {
  const nav = new NavSession(route, { mode, units: 'metric' });
  const sim = new Simulator(route, { mode });
  const log = [];
  let state, guard = 0;
  while (!sim.done && guard++ < 20000) {
    state = nav.update(sim.tick(stepMs, mult));
    for (const p of state.prompts) log.push({ text: p.text, kind: p.kind, along: Math.round(state.along), step: state.stepIndex });
  }
  state = nav.update(sim.tick(stepMs, mult));
  for (const p of state.prompts) log.push({ text: p.text, kind: p.kind, along: Math.round(state.along), step: state.stepIndex });
  return { nav, state, log };
}

test('a full simulated drive speaks sensible prompts in order', () => {
  const route = makeRoute();
  const { state, log } = drive(route, { mult: 2 });
  const texts = log.map((l) => l.text);
  assert.equal(texts[0], 'Drive east on Ring Road.');
  assert.ok(texts.includes('Continue for 2 kilometers.'));
  const farLeft = texts.findIndex((t) => /^In 900 meters, turn left onto Park Street/.test(t));
  const midLeft = texts.findIndex((t) => /^In 300 meters, turn left onto Park Street/.test(t));
  const nowLeft = texts.findIndex((t) => t === 'Turn left onto Park Street.');
  assert.ok(farLeft >= 0 && midLeft > farLeft && nowLeft > midLeft, JSON.stringify(texts));
  assert.ok(texts.findIndex((t) => t === 'Turn right onto Mall Road.') > nowLeft);
  assert.ok(texts.includes('Your destination is 300 meters ahead.'));
  assert.equal(texts[texts.length - 1], 'You have arrived at your destination.');
  assert.equal(texts.filter((t) => t === 'You have arrived at your destination.').length, 1);
  assert.equal(state.arrived, true);
  assert.ok(state.remaining < 30);
  // every prompt is spoken once
  assert.equal(new Set(texts).size, texts.length);
});

test('progress, step index and remaining time move forward only', () => {
  const route = makeRoute();
  const nav = new NavSession(route);
  const sim = new Simulator(route);
  let prevAlong = -1, prevRem = Infinity, prevStep = 0, sawTurn = false;
  for (let i = 0; i < 3000 && !sim.done; i++) {
    const s = nav.update(sim.tick(1000, 4));
    assert.ok(s.along >= prevAlong - 1e-6); prevAlong = s.along;
    assert.ok(s.remainingTime <= prevRem + 1e-6); prevRem = s.remainingTime;
    assert.ok(s.stepIndex >= prevStep); prevStep = s.stepIndex;
    if (s.stepIndex === 1) sawTurn = true;
    assert.equal(s.offRoute, false);
  }
  assert.ok(sawTurn);
});

test('distance to the next maneuver counts down to the turn', () => {
  const route = makeRoute();
  const nav = new NavSession(route);
  const sim = new Simulator(route);
  const first = nav.update(sim.tick(1000));
  assert.ok(Math.abs(first.distToNext - 2300) < 30, String(first.distToNext));
  assert.equal(first.next.icon, 'turn-left');
  assert.equal(first.after.icon, 'turn-right');
});

test('three bad fixes in a row means off route; a good one resets it', () => {
  const route = makeRoute();
  const nav = new NavSession(route);
  nav.update({ lat: lat0, lon: lon0, accuracy: 5 });
  const far = destination(lat0, lon0, 0, 400); // 400 m north of the road
  const bad = { lat: far.lat, lon: far.lon, accuracy: 8 };
  assert.equal(nav.update(bad).offRoute, false);
  assert.equal(nav.update(bad).offRoute, false);
  const third = nav.update(bad);
  assert.equal(third.offRoute, true);
  assert.equal(third.prompts.length, 0); // silent while lost
  assert.equal(nav.update({ lat: lat0, lon: lon0, accuracy: 5 }).offRoute, false);
});

test('walking uses shorter prompt distances', () => {
  const route = makeRoute('walk');
  const { log } = drive(route, { mode: 'walk', mult: 12 });
  const texts = log.map((l) => l.text);
  assert.ok(texts.some((t) => /^In (80|70|90) meters, turn left/.test(t)), JSON.stringify(texts));
  assert.ok(!texts.some((t) => /^In 900 meters/.test(t)));
});

test('non-English routes use the engine text without our English wrapper', () => {
  const route = makeRoute();
  const nav = new NavSession(route, { lang: 'hi-IN' });
  const sim = new Simulator(route);
  const all = [];
  for (let i = 0; i < 5000 && !sim.done; i++) all.push(...nav.update(sim.tick(1000, 8)).prompts.map((p) => p.text));
  assert.ok(!all.some((t) => t.startsWith('In ')));
  assert.ok(!all.some((t) => t.startsWith('Continue for')));
  assert.ok(all.includes('Turn left onto Park Street.'));
});
