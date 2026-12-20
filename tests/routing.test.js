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

// ---- settings are applied or named, and the travel mode is never swapped ----

import { valhallaBody, fetchRoutes, activeOptions, settingNames, RouteError } from '../js/routing.js';
import { CONFIG } from '../js/config.js';

const ALL = { avoidTolls: true, avoidHighways: true, avoidFerries: true, avoidHills: true };
const two = [{ lat: 28.6, lon: 77.2 }, { lat: 28.62, lon: 77.23 }];

test('every setting shown for a way of travelling reaches the router', () => {
  const co = (mode) => Object.values(valhallaBody(two, mode, ALL, 'en-US', true).costing_options)[0];
  assert.deepEqual(co('drive'), { use_tolls: 0, use_highways: 0, use_ferry: 0 });
  // Two-wheelers used to lose "avoid tolls" and "avoid highways" without a word.
  assert.deepEqual(co('moto'), { use_tolls: 0, use_highways: 0, use_ferry: 0 });
  assert.deepEqual(co('bike'), { bicycle_type: 'Hybrid', use_ferry: 0, use_hills: 0 });
  // Walking used to lose "avoid hills".
  assert.deepEqual(co('walk'), { use_ferry: 0, use_hills: 0 });
  assert.deepEqual(activeOptions('walk', ALL), ['avoidFerries', 'avoidHills']);
  assert.deepEqual(activeOptions('drive', { avoidHills: true }), []);
  assert.equal(settingNames(['avoidTolls', 'avoidHighways']), 'Avoid tolls, Avoid highways');
});

test('through points go to the router as through points with a heading', () => {
  const body = valhallaBody([two[0], { lat: 28.61, lon: 77.21, through: true, heading: 361.4 }, two[1]], 'drive', {}, 'en-US', true);
  assert.deepEqual(body.locations[1], { lat: 28.61, lon: 77.21, type: 'through', heading: 1, heading_tolerance: 35 });
  assert.equal(body.locations[0].type, undefined);
  assert.equal(body.alternates, undefined, 'no alternatives for a pinned road');
});

function mockFetch(handler) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const { status = 200, body } = handler(String(url));
    return { ok: status < 400, status, json: async () => body };
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

const OSRM_OK = { code: 'Ok', routes: [{ distance: 2520, duration: 320, geometry: { type: 'LineString', coordinates: pts }, legs: [{ steps: [
  { distance: 2520, duration: 320, name: 'Akbar Road', maneuver: { type: 'depart', location: pts[0] } },
  { distance: 0, duration: 0, name: '', maneuver: { type: 'arrive', location: pts[4] } },
] }] }] };

test('when Valhalla is down, a two-wheeler gets an honest error, never a car route', async () => {
  CONFIG.throttle.routing = 1;
  const m = mockFetch((url) => (url.includes('valhalla') ? { status: 500, body: { error: 'down' } } : { body: OSRM_OK }));
  try {
    await assert.rejects(fetchRoutes({ waypoints: two, mode: 'moto', options: {} }), (e) => e instanceof RouteError && e.kind === 'modeunavailable');
    assert.ok(!m.calls.some((u) => !u.includes('valhalla')), 'asked the car-only backup for a two-wheeler route');
  } finally { m.restore(); }
});

test('the backup server names the settings it could not apply', async () => {
  CONFIG.throttle.routing = 1;
  const m = mockFetch((url) => (url.includes('valhalla') ? { status: 500, body: { error: 'down' } } : { body: OSRM_OK }));
  try {
    const res = await fetchRoutes({ waypoints: two, mode: 'drive', options: { avoidTolls: true, avoidHills: true } });
    assert.equal(res.provider, 'osrm');
    assert.deepEqual(res.dropped, ['avoidTolls']);
    assert.deepEqual(res.routes[0].dropped, ['avoidTolls']);
    assert.equal(res.routes[0].mode, 'drive');
  } finally { m.restore(); }
});

test('a pinned road is never sent to the backup server, which would make every pin a stop', async () => {
  CONFIG.throttle.routing = 1;
  const m = mockFetch((url) => (url.includes('valhalla') ? { status: 500, body: { error: 'down' } } : { body: OSRM_OK }));
  try {
    await assert.rejects(fetchRoutes({ waypoints: [two[0], { lat: 28.61, lon: 77.21, through: true, heading: 90 }, two[1]], mode: 'drive' }), (e) => e.kind === 'unavailable');
    assert.ok(!m.calls.some((u) => !u.includes('valhalla')));
  } finally { m.restore(); }
});

test('Valhalla routes carry no dropped settings', async () => {
  CONFIG.throttle.routing = 1;
  const m = mockFetch(() => ({ body: { trip } }));
  try {
    const res = await fetchRoutes({ waypoints: two, mode: 'moto', options: ALL });
    assert.equal(res.provider, 'valhalla');
    assert.deepEqual(res.dropped, []);
    assert.deepEqual(res.routes[0].dropped, []);
    assert.equal(res.routes[0].mode, 'moto');
    const body = JSON.parse(decodeURIComponent(m.calls[0].split('json=')[1]));
    assert.equal(body.costing, 'motor_scooter');
  } finally { m.restore(); }
});
