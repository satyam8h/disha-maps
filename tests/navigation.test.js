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

test('started in the middle of a route (a saved trip): from there, and not with the first instruction', () => {
  const route = makeRoute();
  const nav = new NavSession(route, { mode: 'drive' });
  const [lon, lat] = mid(pts[1], pts[2]);
  const st = nav.update({ lat, lon, accuracy: 5, speed: 10, ts: 0 });
  assert.equal(st.stepIndex, 1);
  assert.equal(st.offRoute, false);
  assert.ok(Math.abs(st.along - (route.cum[route.cum.length - 1] * 3300) / 5300) < 60, `${st.along}`);
  assert.ok(!st.prompts.some((p) => p.kind === 'start'), JSON.stringify(st.prompts));
  // and from its beginning the first instruction comes, as always
  assert.ok(new NavSession(route, { mode: 'drive' }).update({ lat: lat0, lon: lon0, accuracy: 5, speed: 0, ts: 0 }).prompts.some((p) => p.kind === 'start'));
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

// ---- the finish line: cases replayed from the Dec 2026 product research ----
// Each case feeds readings every 10 m, one second apart, as a phone would report them.

import { pointAlong, haversine as hav } from '../js/geo.js';

/** A reading `along` metres into the route, `side` metres to its left (negative: right). */
function readingAt(route, along, side = 0, { accuracy = 5, speed = 10, dt = 1000, t0 = 1e12 } = {}) {
  const p = pointAlong(route.coords, route.cum, along);
  const q = side ? destination(p.coord[1], p.coord[0], (p.bearing + (side > 0 ? 270 : 90)) % 360, Math.abs(side)) : { lat: p.coord[1], lon: p.coord[0] };
  readingAt.n = (readingAt.n || 0) + 1;
  return { lat: q.lat, lon: q.lon, accuracy, speed, heading: p.bearing, ts: t0 + readingAt.n * dt };
}

/** Feed readings from `from` to `to` metres along the route, every `every` m, `side` m off it. */
function feed(nav, route, from, to, { side = 0, every = 10, ...opts } = {}) {
  const states = [];
  for (let d = from; d <= to + 1e-6; d += every) states.push(nav.update(readingAt(route, d, side, opts)));
  return states;
}

test('replay: driving a parallel road 40 m beside the final straight never counts as arriving', () => {
  const route = makeRoute();
  const total = route.cum[route.cum.length - 1];
  const finalStart = route.steps[2].startAlong; // the last straight, east along Mall Road
  const nav = new NavSession(route, { units: 'metric' });
  const onRoad = feed(nav, route, 0, finalStart - 10);
  assert.ok(onRoad.every((s) => !s.arrived));
  const beside = feed(nav, route, finalStart, total + 40, { side: 40 });
  // Before the fix this arrived about 50 m from the end of the route.
  assert.ok(beside.every((s) => !s.arrived && !s.arrivedNow), 'arrived on a parallel road');
});

test('replay: one GPS jump 120 m to the side near the end is not an arrival, and the real arrival still comes', () => {
  const route = makeRoute();
  const total = route.cum[route.cum.length - 1];
  const nav = new NavSession(route, { units: 'metric' });
  feed(nav, route, 0, total - 100);
  const jumped = nav.update(readingAt(route, total - 20, 120));
  assert.equal(jumped.arrived, false);
  const rest = feed(nav, route, total - 90, total);
  const at = rest.findIndex((s) => s.arrivedNow);
  assert.ok(at >= 0, 'never arrived');
  assert.ok(rest[at].remaining <= 30, `arrived ${rest[at].remaining} m early`);
  assert.equal(rest.filter((s) => s.arrivedNow).length, 1);
});

test('replay: a sustained 120 m offset does not arrive either', () => {
  const route = makeRoute();
  const total = route.cum[route.cum.length - 1];
  const nav = new NavSession(route, { units: 'metric' });
  feed(nav, route, 0, total - 400);
  const off = feed(nav, route, total - 390, total + 60, { side: 120 });
  assert.ok(off.every((s) => !s.arrived));
});

test('stopping just short of the end arrives on the second reading, once', () => {
  const route = makeRoute();
  const total = route.cum[route.cum.length - 1];
  const nav = new NavSession(route, { units: 'metric' });
  feed(nav, route, 0, total - 30);
  const first = nav.update(readingAt(route, total - 20, 0, { speed: 0 }));
  assert.equal(first.arrived, false, 'one reading is not enough');
  const second = nav.update(readingAt(route, total - 20, 0, { speed: 0 }));
  assert.equal(second.arrivedNow, true);
  assert.equal(second.prompts.filter((p) => p.kind === 'arrive').length, 1);
  const third = nav.update(readingAt(route, total - 18, 0, { speed: 0 }));
  assert.equal(third.arrivedNow, false);
});

test('a reading too imprecise to tell does not confirm arriving; a good one then does', () => {
  const route = makeRoute();
  const total = route.cum[route.cum.length - 1];
  const nav = new NavSession(route, { units: 'metric' });
  feed(nav, route, 0, total - 40);
  const vague = feed(nav, route, total - 30, total, { accuracy: 65 });
  assert.ok(vague.every((s) => !s.arrived));
  const clear = [nav.update(readingAt(route, total, 0, { accuracy: 8, speed: 0 })), nav.update(readingAt(route, total, 0, { accuracy: 8, speed: 0 }))];
  assert.equal(clear[1].arrived, true);
});

// A hairpin: north 600 m, a 20 m jog east, then back south 600 m. The end is 20 m from the start.
function hairpin() {
  const a = { lat: lat0, lon: lon0 };
  const b = destination(a.lat, a.lon, 0, 600), c = destination(b.lat, b.lon, 90, 20), d = destination(c.lat, c.lon, 180, 600);
  const line = [[a.lon, a.lat], [b.lon, b.lat], [c.lon, c.lat], [d.lon, d.lat]];
  const trip = { summary: { time: 150, length: 1.22 }, legs: [{ shape: encodePolyline(line, 6), maneuvers: [
    { type: 1, instruction: 'Drive north.', verbal_pre_transition_instruction: 'Drive north.', length: 0.6, time: 70, begin_shape_index: 0, end_shape_index: 1 },
    { type: 10, instruction: 'Turn right.', verbal_pre_transition_instruction: 'Turn right.', length: 0.02, time: 10, begin_shape_index: 1, end_shape_index: 2 },
    { type: 10, instruction: 'Turn right.', verbal_pre_transition_instruction: 'Turn right.', length: 0.6, time: 70, begin_shape_index: 2, end_shape_index: 3 },
    { type: 4, instruction: 'You have arrived at your destination.', verbal_pre_transition_instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 3, end_shape_index: 3 },
  ] }] };
  return parseValhalla({ trip }, { mode: 'drive' })[0];
}

test('replay: a loop that passes 20 m from the end does not end the trip at the start', () => {
  const route = hairpin();
  const total = route.cum[route.cum.length - 1];
  const nav = new NavSession(route, { units: 'metric' });
  feed(nav, route, 0, 10);
  // Drifting 12 m east on the way out puts the reading closer to the way back, near the end.
  const drift = readingAt(route, 20, -12);
  const s = nav.update(drift);
  assert.equal(s.arrived, false, 'arrived at the start of a loop');
  const rest = feed(nav, route, 30, total);
  const at = rest.findIndex((x) => x.arrivedNow);
  assert.ok(at >= 0, 'never arrived at the real end');
  assert.ok(rest[at].along > total - 31, `arrived at ${rest[at].along} of ${total}`);
});

test('when the place is away from the road, arriving says it is the nearest road point', () => {
  const route = makeRoute();
  const total = route.cum[route.cum.length - 1];
  const end = route.coords[route.coords.length - 1];
  const dest = destination(end[1], end[0], 0, 120);
  const nav = new NavSession(route, { units: 'metric', dest });
  assert.ok(Math.abs(nav.endGap - 120) < 1);
  const states = feed(nav, route, 0, total);
  const said = states.flatMap((s) => s.prompts).filter((p) => p.kind === 'arrive').map((p) => p.text);
  assert.deepEqual(said, ['You have reached the nearest road point. Your destination is about 120 meters away.']);
  // A destination right by the road gets the usual words.
  const near = new NavSession(route, { units: 'metric', dest: { lat: end[1], lon: end[0] } });
  const words = feed(near, route, 0, total).flatMap((s) => s.prompts).filter((p) => p.kind === 'arrive').map((p) => p.text);
  assert.deepEqual(words, ['You have arrived at your destination.']);
  assert.ok(hav(dest.lat, dest.lon, end[1], end[0]) > 100);
});
