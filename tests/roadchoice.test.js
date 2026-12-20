// Comparing routes and keeping or avoiding a stretch of road (js/roadchoice.js), on a small fake
// road network: a main road with a market lane in the middle, and a ring road round the market.

import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, encodePolyline, cumulative, bearing, haversine, angleDiff } from '../js/geo.js';
import { parseValhalla } from '../js/routing.js';
import {
  differences, compareRoutes, timeBetween, turnsBetween, contains, makeChoice, readChoice, checkChoice,
  stretchPins, interleave, stopAlongs, planWithChoices, aheadOf, turnsBack, LineIndex,
} from '../js/roadchoice.js';

const O = { lat: 12.9716, lon: 77.5946 };
const at = (x, y) => { const p = destination(O.lat, O.lon, 90, x); const q = destination(p.lat, p.lon, 0, y); return [q.lon, q.lat]; };

function road(corners) {
  const out = [corners[0]];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1], b = corners[i];
    const n = Math.max(1, Math.round(haversine(a[1], a[0], b[1], b[0]) / 25));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** A Valhalla answer along `corners`, a maneuver at each corner, each piece named. */
function trip(corners, names) {
  const shape = road(corners);
  const idxOf = (c) => shape.findIndex((p) => p[0] === c[0] && p[1] === c[1]);
  const maneuvers = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const a = corners[i], b = corners[i + 1];
    const len = haversine(a[1], a[0], b[1], b[0]) / 1000;
    let type = 1;
    if (i > 0) {
      const p = corners[i - 1];
      const turn = angleDiff(bearing(p[1], p[0], a[1], a[0]), bearing(a[1], a[0], b[1], b[0]));
      type = Math.abs(turn) < 20 ? 8 : turn > 0 ? 10 : 15;
    }
    maneuvers.push({ type, instruction: `Piece ${i}`, street_names: names ? [names[i]] : [], length: +len.toFixed(3), time: len * 100, begin_shape_index: idxOf(a), end_shape_index: idxOf(b) });
  }
  maneuvers.push({ type: 4, instruction: 'Arrived.', length: 0, time: 0, begin_shape_index: shape.length - 1, end_shape_index: shape.length - 1 });
  const length = cumulative(shape).at(-1) / 1000;
  return { summary: { time: length * 100, length: +length.toFixed(3) }, legs: [{ shape: encodePolyline(shape, 6), maneuvers }] };
}

const routeOf = (corners, names) => parseValhalla({ trip: trip(corners, names) })[0];

// Main Road east 3 km; the middle kilometre is the Market Lane. The Ring Road goes round it, 300 m north.
const MAIN = [at(0, 0), at(1000, 0), at(2000, 0), at(3000, 0)];
const MAIN_NAMES = ['Main Road', 'Market Lane', 'Main Road'];
const RING = [at(0, 0), at(1000, 0), at(1000, 300), at(2000, 300), at(2000, 0), at(3000, 0)];
const RING_NAMES = ['Main Road', 'Ring Road', 'Ring Road', 'Ring Road', 'Main Road'];
const base = routeOf(MAIN, MAIN_NAMES);
const alt = routeOf(RING, RING_NAMES);
const stops = [{ lat: at(0, 0)[1], lon: at(0, 0)[0] }, { lat: at(3000, 0)[1], lon: at(3000, 0)[0] }];

const near = (a, b, m) => Math.abs(a - b) <= m;

test('two routes differ between a split and a rejoin point, found from the geometry', () => {
  const d = differences(base, alt);
  assert.equal(d.length, 1);
  assert.ok(near(d[0].a.from, 1000, 25) && near(d[0].a.to, 2000, 25), JSON.stringify(d[0].a));
  assert.ok(near(d[0].b.from, 1000, 25) && near(d[0].b.to, 2600, 25), JSON.stringify(d[0].b));
  assert.ok(haversine(d[0].split[1], d[0].split[0], at(1000, 0)[1], at(1000, 0)[0]) < 25);
  assert.ok(haversine(d[0].rejoin[1], d[0].rejoin[0], at(2000, 0)[1], at(2000, 0)[0]) < 25);
  assert.deepEqual(differences(base, base), []);
  // a copy with a few metres of GPS-like wobble is the same road
  const wobble = { ...alt, coords: alt.coords.map(([x, y], i) => [x + (i % 2 ? 4e-5 : -4e-5), y]) };
  wobble.cum = cumulative(wobble.coords);
  assert.deepEqual(differences(alt, wobble), []);
});

test('the comparison counts only the turns in the part that changes, and estimates the time', () => {
  const c = compareRoutes(base, alt);
  assert.equal(c.a.street, 'Market Lane');
  assert.equal(c.b.street, 'Ring Road');
  assert.equal(c.a.turns, 0, 'going straight on is not a turn');
  assert.equal(c.b.turns, 4);
  assert.ok(near(c.b.length - c.a.length, 600, 50));
  // the router's times: 100 s a kilometre here
  assert.ok(near(c.b.time - c.a.time, 60, 6), `${c.b.time - c.a.time}`);
  assert.equal(c.more, 0);
  assert.equal(compareRoutes(base, base), null);
  assert.ok(near(timeBetween(base, 0, total(base)), base.duration, 1));
  assert.equal(turnsBetween(alt, 0, total(alt)), 4);
});

const total = (r) => r.cum[r.cum.length - 1];

test('a kept road applies to trips that come that way, and never to trips the other way', () => {
  const [d] = differences(base, alt);
  const keep = readChoice(makeChoice('keep', 'drive', base, alt, d));
  assert.equal(keep.name, 'Ring Road');
  assert.equal(keep.instead, 'Market Lane');
  assert.ok(near(keep.length, 1600, 50));
  assert.equal(checkChoice(keep, base), 'needs');
  assert.equal(checkChoice(keep, alt), 'kept');
  // the same roads driven west
  const back = routeOf([...MAIN].reverse(), [...MAIN_NAMES].reverse());
  assert.equal(checkChoice(keep, back), 'n/a');
  // a trip that only uses the first kilometre never reaches the Ring Road's end
  assert.equal(checkChoice(keep, routeOf([at(0, 0), at(900, 0)], ['Main Road'])), 'n/a');
  // a trip that starts further back but comes the same way
  assert.equal(checkChoice(keep, routeOf([at(-2000, 0), ...MAIN], ['Main Road', ...MAIN_NAMES])), 'needs');
});

test('an avoided road is directional too', () => {
  const [d] = differences(base, alt);
  const avoid = readChoice(makeChoice('avoid', 'drive', base, alt, d));
  assert.equal(avoid.name, 'Market Lane');
  assert.equal(checkChoice(avoid, base), 'needs');
  assert.equal(checkChoice(avoid, alt), 'n/a');
  const back = routeOf([...MAIN].reverse(), [...MAIN_NAMES].reverse());
  assert.equal(checkChoice(avoid, back), 'n/a', 'an avoid became a road closure both ways');
  assert.equal(contains(base, avoid.coords), true);
  assert.equal(contains(back, avoid.coords), false);
});

test('a damaged stored choice is ignored', () => {
  assert.equal(readChoice(null), null);
  assert.equal(readChoice({ kind: 'keep', path: '!!', approach: [0, 0, 0], exit: [0, 0, 0] }), null);
  assert.equal(readChoice({ kind: 'teleport', path: 'AAAA', approach: [0, 0, 0], exit: [0, 0, 0] }), null);
  assert.equal(checkChoice({ kind: 'keep', path: '', approach: [], exit: [] }, base), 'n/a');
});

test('pins sit on the stretch, clear of its ends, with its heading; pins go between the right stops', () => {
  const [d] = differences(base, alt);
  const keep = readChoice(makeChoice('keep', 'drive', base, alt, d));
  const pins = stretchPins(keep.coords);
  assert.ok(pins.length >= 2 && pins.length <= 5);
  for (const p of pins) {
    assert.ok(new LineIndex(alt.coords).near(p.lon, p.lat, 10).length > 0, 'a pin off the road');
    assert.ok(Number.isFinite(p.heading));
  }
  const wps = interleave([stops[0], { lat: at(2500, 0)[1], lon: at(2500, 0)[0] }, stops[1]], [0, 2500, 3000], [{ lat: 1, lon: 2, at: 1500 }, { lat: 3, lon: 4, at: 2700, heading: 90 }]);
  assert.deepEqual(wps.map((w) => (w.through ? `pin${w.lat}` : 'stop')), ['stop', 'pin1', 'stop', 'pin3', 'stop']);
  assert.deepEqual(stopAlongs(base).map(Math.round), [0, Math.round(total(base))]);
});

/**
 * A fake router over two roads, MAIN and RING. It keeps to roads through every pin and off any road
 * near an excluded point, answers the main road when free to choose, and says "no route" when no
 * road is left.
 */
function router({ honour = true, down = false, log = [], only = ['main', 'ring'] } = {}) {
  const roads = Object.fromEntries(Object.entries({ main: [MAIN, MAIN_NAMES], ring: [RING, RING_NAMES] }).filter(([k]) => only.includes(k)));
  return async ({ waypoints, exclude = [], mode }) => {
    log.push({ waypoints, exclude });
    if (down) { const e = new Error('down'); e.kind = 'unavailable'; throw e; }
    const pins = waypoints.filter((w) => w.through);
    const ok = Object.keys(roads).filter((k) => {
      if (!honour) return true;
      const idx = new LineIndex(road(roads[k][0]));
      if (exclude.some((p) => idx.near(p.lon, p.lat, 15).length)) return false;
      return pins.every((p) => idx.near(p.lon, p.lat, 30).some((c) => !Number.isFinite(p.heading) || Math.abs(angleDiff(c.heading, p.heading)) <= 35));
    });
    if (!ok.length) { const e = new Error('none'); e.kind = 'noroute'; throw e; }
    const name = ok.includes('main') ? 'main' : ok[0];
    return { routes: parseValhalla({ trip: trip(...roads[name]) }, { mode }), provider: 'valhalla', dropped: [] };
  };
}

const plan = (choices, opts = {}) => planWithChoices({ stops, mode: 'drive', options: {}, lang: 'en-US', routeFn: router(opts), base, choices, ...('baseRoute' in opts ? { base: opts.baseRoute } : {}) });

test('planning keeps a remembered road and says so', async () => {
  const [d] = differences(base, alt);
  const keep = readChoice(makeChoice('keep', 'drive', base, alt, d));
  const res = await plan([keep]);
  assert.equal(res.changed, true);
  assert.equal(res.applied.length, 1);
  assert.equal(contains(res.route, keep.coords), true);
  assert.equal(res.failed.length, 0);
});

test('planning stays off a remembered road', async () => {
  const [d] = differences(base, alt);
  const avoid = readChoice(makeChoice('avoid', 'drive', base, alt, d));
  const log = [];
  const res = await plan([avoid], { log });
  assert.equal(res.changed, true);
  assert.equal(contains(res.route, avoid.coords), false);
  assert.ok(log[0].exclude.length >= 1);
  assert.ok(log[0].waypoints.every((w) => !w.through));
});

test('a choice the router does not follow is reported, and the ordinary route stays', async () => {
  const [d] = differences(base, alt);
  const keep = readChoice(makeChoice('keep', 'drive', base, alt, d));
  const ignored = await plan([keep], { honour: false });
  assert.equal(ignored.changed, false);
  assert.equal(ignored.route, base);
  assert.deepEqual(ignored.failed.map((f) => f.reason), ['differs']);
  const down = await plan([keep], { down: true });
  assert.deepEqual(down.failed.map((f) => f.reason), ['unavailable']);
  // With no ring road, staying off the market lane leaves no way at all.
  const avoidMain = readChoice(makeChoice('avoid', 'drive', base, alt, d));
  const none = await plan([avoidMain], { only: ['main'] });
  assert.equal(none.changed, false);
  assert.equal(none.route, base);
  assert.deepEqual(none.failed.map((f) => f.reason), ['noroute']);
});

test('a remembered choice for the other direction leaves the trip alone', async () => {
  const [d] = differences(base, alt);
  const keep = readChoice(makeChoice('keep', 'drive', base, alt, d));
  const back = routeOf([...MAIN].reverse(), [...MAIN_NAMES].reverse());
  const log = [];
  const res = await planWithChoices({ stops: [...stops].reverse(), mode: 'drive', options: {}, lang: 'en-US', routeFn: router({ log }), base: back, choices: [keep] });
  assert.equal(res.changed, false);
  assert.equal(res.skipped.length, 1);
  assert.equal(log.length, 0, 'asked the router for nothing');
});

test('tapping a road: go via it, or stay off it; a road the trip does not use is skipped', async () => {
  const ringTop = at(1500, 300), lane = at(1500, 0);
  const via = await plan([{ kind: 'via', lat: ringTop[1], lon: ringTop[0] }]);
  assert.equal(via.changed, true);
  assert.ok(via.applied[0].diff, 'no difference found for the road tapped');
  assert.ok(near(via.applied[0].diff.b.to - via.applied[0].diff.b.from, 1600, 60));
  const block = await plan([{ kind: 'block', lat: lane[1], lon: lane[0] }]);
  assert.equal(block.changed, true);
  assert.ok(block.applied[0].diff);
  const already = await plan([{ kind: 'via', lat: lane[1], lon: lane[0] }]);
  assert.equal(already.changed, false);
  assert.equal(already.skipped.length, 1);
  const unused = await plan([{ kind: 'block', lat: ringTop[1], lon: ringTop[0] }]);
  assert.equal(unused.changed, false);
  assert.equal(unused.skipped.length, 1);
});

test('during a trip, only the part of a kept road still ahead is pinned, and only forward', () => {
  const [d] = differences(base, alt);
  const keep = readChoice(makeChoice('keep', 'drive', base, alt, d));
  // driving the ring road route
  assert.equal(aheadOf(keep.coords, alt, 200), keep.coords, 'before it: all of it');
  const mid = aheadOf(keep.coords, alt, 1700);
  assert.ok(mid && mid.length >= 2);
  const midLen = cumulative(mid).at(-1);
  assert.ok(midLen < 1000 && midLen > 700, `${midLen}`);
  assert.equal(aheadOf(keep.coords, alt, 2700), null, 'behind them: nothing');
  // a new route that loops back 2 km to reach a point 200 m away is not a forward rejoin
  const loop = routeOf([at(0, 0), at(1000, 0), at(1000, 900), at(0, 900), at(0, 200)], ['a', 'b', 'c', 'd']);
  const point = { lat: at(0, 200)[1], lon: at(0, 200)[0] };
  assert.equal(turnsBack(loop, point, { lat: at(0, 0)[1], lon: at(0, 0)[0] }), true);
  const forward = routeOf([at(900, 0), at(1000, 0), at(1000, 300), at(2000, 300)], ['Main Road', 'Ring Road', 'Ring Road']);
  assert.equal(turnsBack(forward, { lat: at(1000, 300)[1], lon: at(1000, 300)[0] }, { lat: at(900, 0)[1], lon: at(900, 0)[0] }), false);
});

// ---- rerouting with choices ----

import { rerouteWithChoices } from '../js/roadchoice.js';

/** A route from the corners given (for canned router answers). */
const answer = (corners) => routeOf(corners, corners.slice(1).map((_, i) => `piece ${i}`));
const keepRing = () => readChoice(makeChoice('keep', 'drive', base, alt, differences(base, alt)[0])).coords;
const B = { lat: at(3000, 0)[1], lon: at(3000, 0)[0] };
// Driving the ring-road route, they missed the turn north at 1 km and carried on east on Main Road.
const leftAt = { lat: at(1100, 0)[1], lon: at(1100, 0)[0], heading: 90 };
const LOOP = [at(1100, 0), at(1200, 0), at(1200, 300), at(1000, 300), at(1000, -200), at(900, -200), at(900, 0), at(1000, 0), at(1000, 300), at(2000, 300), at(2000, 0), at(3000, 0)];
const FORWARD = [at(1100, 0), at(1200, 0), at(1200, 300), at(2000, 300), at(2000, 0), at(3000, 0)];
const ON_MAIN = [at(1100, 0), at(3000, 0)];
const onNorthLeg = (w) => Math.abs(w.lon - at(1000, 0)[0]) < 3e-4 && w.lat > at(0, 50)[1];

test('after a missed turn, the new route rejoins the kept road further on, going forward', async () => {
  const asked = [];
  const ask = async (waypoints) => {
    asked.push(waypoints);
    const pins = waypoints.filter((w) => w.through);
    // Rejoining at the start of the ring road would mean going round the block and back.
    return answer(pins.some(onNorthLeg) ? LOOP : FORWARD);
  };
  const res = await rerouteWithChoices({ start: leftAt, route: alt, along: 1050, rest: [B], restAt: [total(alt)], keeps: [keepRing()], ask });
  assert.equal(res.lost, null);
  assert.equal(res.kept, true);
  assert.equal(asked.length, 2, 'it did not try joining further on');
  assert.equal(asked[0][0].heading, 90, 'the new route should leave the way they are going');
  assert.ok(!asked[1].filter((w) => w.through).some(onNorthLeg));
  assert.equal(differences(answer(FORWARD), res.route).length, 0);
});

test('when the only way back to the kept road is turning back, the usual way is taken and said', async () => {
  const res = await rerouteWithChoices({ start: leftAt, route: alt, along: 1050, rest: [B], restAt: [total(alt)], keeps: [keepRing()],
    ask: async (waypoints) => answer(waypoints.some((w) => w.through) ? LOOP : ON_MAIN) });
  assert.equal(res.lost, 'back');
  assert.equal(res.kept, false);
  assert.equal(differences(answer(ON_MAIN), res.route).length, 0);
});

test('when the router will not keep the road, that is said too', async () => {
  const res = await rerouteWithChoices({ start: leftAt, route: alt, along: 1050, rest: [B], restAt: [total(alt)], keeps: [keepRing()], ask: async () => answer(ON_MAIN) });
  assert.equal(res.lost, 'keep');
});

test('a kept road already behind is not chased', async () => {
  const asked = [];
  const res = await rerouteWithChoices({ start: { lat: at(2700, 20)[1], lon: at(2700, 20)[0] }, route: alt, along: 3100, rest: [B], restAt: [total(alt)], keeps: [keepRing()],
    ask: async (waypoints) => { asked.push(waypoints); return answer([at(2700, 0), at(3000, 0)]); } });
  assert.equal(res.lost, null);
  assert.equal(res.kept, false);
  assert.equal(asked.length, 1);
  assert.ok(asked[0].every((w) => !w.through));
});

test('an avoided road stays avoided after a reroute, or the reroute says it cannot', async () => {
  const avoid = readChoice(makeChoice('avoid', 'drive', base, alt, differences(base, alt)[0]));
  const avoids = [{ coords: avoid.coords, pins: stretchPins(avoid.coords, { spacing: 800, max: 3 }).map((p) => ({ lat: p.lat, lon: p.lon })) }];
  const start = { lat: at(500, 20)[1], lon: at(500, 20)[0] };
  const ringFrom = [at(500, 0), at(1000, 0), at(1000, 300), at(2000, 300), at(2000, 0), at(3000, 0)];
  const ok = await rerouteWithChoices({ start, route: base, along: 500, rest: [B], restAt: [total(base)], avoids,
    ask: async (waypoints, exclude) => answer(exclude.length ? ringFrom : [at(500, 0), at(3000, 0)]) });
  assert.equal(ok.lost, null);
  assert.equal(contains(ok.route, avoid.coords), false);
  const none = await rerouteWithChoices({ start, route: base, along: 500, rest: [B], restAt: [total(base)], avoids,
    ask: async (waypoints, exclude) => { if (exclude.length) { const e = new Error('no'); e.kind = 'noroute'; throw e; } return answer([at(500, 0), at(3000, 0)]); } });
  assert.equal(none.lost, 'avoid');
});
