import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePolyline, haversine } from '../js/geo.js';
import { parseValhalla, parseOSRM } from '../js/routing.js';

// A little L-shaped drive in Delhi: east ~1.2 km, then north ~1.3 km.
const pts = [[77.2090, 28.6139], [77.2150, 28.6139], [77.2210, 28.6139], [77.2210, 28.6200], [77.2210, 28.6260]];
const trip = {
  summary: { time: 300, length: 2.52, has_toll: true, has_highway: false, has_ferry: false },
  legs: [{
    shape: encodePolyline(pts, 6),
    maneuvers: [
      { type: 2, instruction: 'Drive east on Akbar Road.', verbal_pre_transition_instruction: 'Drive east on Akbar Road.', verbal_post_transition_instruction: 'Continue for one kilometer.', street_names: ['Akbar Road'], length: 1.17, time: 130, begin_shape_index: 0, end_shape_index: 2 },
      { type: 15, instruction: 'Turn left onto Rajaji Marg.', verbal_transition_alert_instruction: 'Turn left onto Rajaji Marg.', verbal_pre_transition_instruction: 'Turn left onto Rajaji Marg.', street_names: ['Rajaji Marg', 'NH 48'], length: 1.35, time: 170, begin_shape_index: 2, end_shape_index: 4, toll: true },
      { type: 4, instruction: 'You have arrived at your destination.', verbal_pre_transition_instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 4, end_shape_index: 4 },
    ],
  }],
};

test('parseValhalla builds a normalised route with alternates', () => {
  const alt = JSON.parse(JSON.stringify(trip));
  alt.summary.time = 360;
  const routes = parseValhalla({ trip, alternates: [{ trip: alt }] }, { mode: 'drive' });
  assert.equal(routes.length, 2);
  const r = routes[0];
  assert.equal(r.provider, 'valhalla');
  assert.equal(r.coords.length, 5);
  assert.equal(r.duration, 300);
  assert.equal(Math.round(r.distance), 2520);
  assert.equal(r.hasToll, true);
  assert.deepEqual(r.steps.map((s) => s.icon), ['depart', 'turn-left', 'flag']);
  assert.deepEqual(r.steps.map((s) => s.kind), ['depart', 'turn', 'arrive']);
  assert.equal(r.steps[1].street, 'Rajaji Marg');
  assert.equal(r.via, 'Rajaji Marg');
  assert.equal(r.steps[0].startAlong, 0);
  assert.ok(Math.abs(r.steps[1].startAlong - haversine(28.6139, 77.2090, 28.6139, 77.2210)) < 1);
  assert.equal(r.steps[2].startIdx, 4);
  assert.equal(r.steps[1].endAlong, r.steps[2].startAlong);
  assert.equal(r.steps[1].startTime, 130);
  assert.equal(routes[1].duration, 360);
});

test('parseValhalla joins multi-leg routes and marks stops', () => {
  const leg1 = pts.slice(0, 3), leg2 = pts.slice(2);
  const t = {
    summary: { time: 300, length: 2.5 },
    legs: [
      { shape: encodePolyline(leg1, 6), maneuvers: [
        { type: 2, instruction: 'Head east.', length: 1.17, time: 130, begin_shape_index: 0, end_shape_index: 2, street_names: ['A'] },
        { type: 4, instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 2, end_shape_index: 2 } ] },
      { shape: encodePolyline(leg2, 6), maneuvers: [
        { type: 2, instruction: 'Head north.', length: 1.35, time: 170, begin_shape_index: 0, end_shape_index: 2, street_names: ['B'] },
        { type: 4, instruction: 'You have arrived at your destination.', length: 0, time: 0, begin_shape_index: 2, end_shape_index: 2 } ] },
    ],
  };
  const [r] = parseValhalla({ trip: t });
  assert.equal(r.coords.length, 5); // shared vertex not duplicated
  assert.deepEqual(r.steps.map((s) => s.kind), ['depart', 'waypoint', 'depart', 'arrive']);
  assert.equal(r.steps[1].text, 'Arrive at stop 1');
  assert.equal(r.steps[2].startIdx, 2);
  assert.equal(r.steps[3].startIdx, 4);
  assert.equal(r.legs.length, 2);
});

test('parseOSRM maps steps onto the route geometry', () => {
  const json = { code: 'Ok', routes: [{
    distance: 2520, duration: 320, geometry: { type: 'LineString', coordinates: pts },
    legs: [{ steps: [
      { distance: 1170, duration: 140, name: 'Akbar Road', maneuver: { type: 'depart', location: pts[0], bearing_after: 90 } },
      { distance: 1350, duration: 180, name: 'Rajaji Marg', maneuver: { type: 'turn', modifier: 'left', location: pts[2] } },
      { distance: 0, duration: 0, name: 'Rajaji Marg', maneuver: { type: 'arrive', location: pts[4] } },
    ] }],
  }] };
  const [r] = parseOSRM(json, { mode: 'drive' });
  assert.equal(r.provider, 'osrm');
  assert.deepEqual(r.steps.map((s) => s.text), ['Head east on Akbar Road', 'Turn left onto Rajaji Marg', 'Arrive at your destination']);
  assert.deepEqual(r.steps.map((s) => s.icon), ['depart', 'turn-left', 'flag']);
  assert.deepEqual(r.steps.map((s) => s.startIdx), [0, 2, 4]);
  assert.equal(r.duration, 320);
});
