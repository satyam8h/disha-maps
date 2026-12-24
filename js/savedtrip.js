// The route of a saved trip: small enough to keep with its map (js/offline.js), and complete enough to
// drive by without internet. Live traffic and speed limits are left out: they belong to the moment, and
// to TomTom.

import { encodePolyline, decodePolyline, haversine } from './geo.js';
import { finishRoute } from './routing.js';
import { simplify } from './routelock.js';

const KEEP_STEP = ['kind', 'icon', 'flip', 'text', 'spoken', 'street', 'distance', 'startIdx', 'roundaboutExit', 'toll', 'highway', 'ferry', 'waypointIndex'];
const KEEP_STOP = ['id', 'lat', 'lon', 'name', 'address', 'kind', 'isPin', 'isMe', 'osmType', 'osmId'];
const some = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));

export function packTrip({ route, waypoints, mode }) {
  return {
    v: 1,
    mode,
    waypoints: waypoints.map((w) => some(w, KEEP_STOP)),
    route: {
      shape: encodePolyline(route.coords, 6),
      steps: route.steps.map((s) => ({ ...some(s, KEEP_STEP), duration: Math.round(s.typical ?? s.duration ?? 0) })), // (the usual time, without today's jam)
      distance: route.distance,
      legs: route.legs,
      provider: route.provider,
      flags: { toll: !!route.hasToll, highway: !!route.hasHighway, ferry: !!route.hasFerry },
    },
  };
}

/** -> { route, waypoints, mode }, or null if this is not a trip we understand. */
export function unpackTrip(trip) {
  const r = trip?.v === 1 ? trip.route : null;
  if (!r?.shape || !Array.isArray(r.steps) || !r.steps.length || !Array.isArray(trip.waypoints) || trip.waypoints.length < 2) return null;
  const coords = decodePolyline(r.shape, 6);
  if (coords.length < 2) return null;
  const route = finishRoute({ coords, steps: r.steps.map((s) => ({ ...s, spoken: { alert: '', pre: '', post: '', ...s.spoken } })), distance: r.distance, mode: trip.mode, provider: r.provider, flags: r.flags, legs: r.legs || [] });
  return { route, waypoints: trip.waypoints, mode: trip.mode };
}

/** What offline.js needs to save the map of this route: its line, thinned out, and where someone starts, stops and arrives. */
export function tripMap({ route, waypoints, mode }) {
  const ends = waypoints.filter((w) => Number.isFinite(w?.lat) && Number.isFinite(w?.lon));
  const first = ends[0], last = ends[ends.length - 1];
  return {
    // the same trip again takes the place of the one that is saved
    key: `trip:${mode}:${ends.map((w) => `${w.lat.toFixed(2)},${w.lon.toFixed(2)}`).join(';')}`,
    kind: 'trip',
    name: last.name || '',
    from: first.isMe ? '' : first.name || '',
    line: encodePolyline(simplify(route.coords, 80), 5),
    spots: ends.map((w) => [+w.lon.toFixed(4), +w.lat.toFixed(4)]),
  };
}

/** Is someone on this route, or close enough to its line to just start? */
export const nearRoute = (route, { lat, lon }, metres = 1500) => route.coords.some(([x, y]) => haversine(lat, lon, y, x) < metres);
