// Routing: asks Valhalla (primary) or OSRM (fallback) for routes and normalises both into
// one Route shape the rest of the app understands.
//
// Route = {
//   id, mode, provider, coords: [[lon,lat]...], cum: Float64Array, distance (m), duration (s),
//   steps: Step[], via, hasToll, hasHighway, hasFerry, bbox, approx, legs: [{ endIdx }]
// }
// Step = { kind, icon, flip, text, spoken: { alert, pre, post }, street, distance, duration,
//          startIdx, startAlong, endAlong, startTime, location: [lon,lat], waypointIndex? }

import { CONFIG } from './config.js';
import { getJSON, limiter, isAbort } from './net.js';
import { decodePolyline, cumulative, bboxOf, haversine } from './geo.js';
import { valhallaIcon, valhallaKind, osrmIcon, osrmStepText, stepKindFromOSRM } from './instructions.js';
import { t } from './i18n.js';

export const MODES = {
  drive: { id: 'drive', get label() { return t('Drive'); }, icon: 'car', costing: 'auto', osrm: 'car' },
  moto: { id: 'moto', get label() { return t('Two-wheeler'); }, icon: 'moto', costing: 'motor_scooter', osrm: 'car' },
  walk: { id: 'walk', get label() { return t('Walk'); }, icon: 'walk', costing: 'pedestrian', osrm: 'foot' },
  bike: { id: 'bike', get label() { return t('Cycle'); }, icon: 'bike', costing: 'bicycle', osrm: 'bike' },
};
export const MODE_ORDER = ['drive', 'moto', 'walk', 'bike'];

let routeSeq = 0;

function viaName(steps) {
  const byName = new Map();
  for (const s of steps) if (s.street) byName.set(s.street, (byName.get(s.street) || 0) + s.distance);
  let best = '', bestD = 0;
  for (const [name, d] of byName) if (d > bestD) { best = name; bestD = d; }
  return best;
}

function finishRoute({ coords, steps, distance, duration, mode, provider, flags = {}, legs = [], approx = false }) {
  const cum = cumulative(coords);
  const total = cum[cum.length - 1] || 0;
  steps.forEach((s, i) => {
    s.startIdx = Math.min(Math.max(0, s.startIdx), coords.length - 1);
    s.startAlong = cum[s.startIdx];
    s.location = coords[s.startIdx];
    s.endAlong = i < steps.length - 1 ? cum[Math.min(Math.max(0, steps[i + 1].startIdx), coords.length - 1)] : total;
  });
  let t = 0;
  for (const s of steps) { s.startTime = t; t += s.duration || 0; }
  return {
    id: `r${++routeSeq}`,
    mode, provider, approx,
    coords, cum,
    distance: Number.isFinite(distance) ? distance : total,
    duration: Number.isFinite(duration) ? duration : t,
    steps,
    via: viaName(steps),
    hasToll: !!flags.toll, hasHighway: !!flags.highway, hasFerry: !!flags.ferry,
    bbox: bboxOf(coords),
    legs,
  };
}

// ---------------------------------------------------------------------------------------------
// Valhalla

export function parseValhalla(json, { mode = 'drive' } = {}) {
  const trips = [];
  if (json?.trip) trips.push(json.trip);
  for (const a of json?.alternates || []) trips.push(a.trip || a);
  return trips.filter((t) => t?.legs?.length).map((trip) => tripToRoute(trip, mode));
}

function tripToRoute(trip, mode) {
  const coords = [];
  const steps = [];
  const legs = [];
  const nLegs = trip.legs.length;
  trip.legs.forEach((leg, li) => {
    const pts = decodePolyline(leg.shape, 6);
    const offset = coords.length ? coords.length - 1 : 0; // legs share their joint vertex
    coords.push(...(li > 0 ? pts.slice(1) : pts));
    for (const m of leg.maneuvers || []) {
      const { icon, flip } = valhallaIcon(m.type);
      let kind = valhallaKind(m.type);
      let text = m.instruction || '';
      let spoken = {
        alert: m.verbal_transition_alert_instruction || '',
        pre: m.verbal_pre_transition_instruction || m.instruction || '',
        post: m.verbal_post_transition_instruction || '',
      };
      let waypointIndex;
      if (kind === 'arrive' && li < nLegs - 1) {
        kind = 'waypoint';
        waypointIndex = li + 1;
        text = `Arrive at stop ${li + 1}`;
        spoken = { alert: '', pre: `You have arrived at stop ${li + 1}.`, post: '' };
      }
      steps.push({
        kind, icon: kind === 'waypoint' ? 'flag' : icon, flip: !!flip,
        text, spoken,
        street: (m.street_names && m.street_names[0]) || (m.begin_street_names && m.begin_street_names[0]) || '',
        distance: (m.length || 0) * 1000,
        duration: m.time || 0,
        startIdx: offset + (m.begin_shape_index || 0),
        roundaboutExit: m.roundabout_exit_count || 0,
        toll: !!m.toll, highway: !!m.highway, ferry: !!m.ferry,
        waypointIndex,
      });
    }
    legs.push({ endIdx: coords.length - 1 });
  });
  const sum = trip.summary || {};
  return finishRoute({
    coords, steps, legs, mode, provider: 'valhalla',
    distance: sum.length != null ? sum.length * 1000 : undefined,
    duration: sum.time,
    flags: { toll: sum.has_toll, highway: sum.has_highway, ferry: sum.has_ferry },
  });
}

function valhallaBody(waypoints, mode, options, lang, wantAlternates) {
  const costing = MODES[mode].costing;
  const co = {};
  if (costing === 'auto') {
    if (options.avoidTolls) co.use_tolls = 0;
    if (options.avoidHighways) co.use_highways = 0;
    if (options.avoidFerries) co.use_ferry = 0;
  } else if (costing === 'motor_scooter') {
    if (options.avoidFerries) co.use_ferry = 0;
  } else if (costing === 'bicycle') {
    co.bicycle_type = 'Hybrid';
    if (options.avoidHills) co.use_hills = 0;
    if (options.avoidFerries) co.use_ferry = 0;
  } else if (costing === 'pedestrian') {
    if (options.avoidFerries) co.use_ferry = 0;
  }
  const body = {
    locations: waypoints.map((w) => ({ lat: +w.lat.toFixed(6), lon: +w.lon.toFixed(6) })),
    costing,
    costing_options: { [costing]: co },
    units: 'kilometers',
    language: lang,
  };
  if (wantAlternates && waypoints.length === 2) body.alternates = 2;
  return body;
}

async function valhallaRoute(waypoints, mode, options, lang, wantAlternates, signal) {
  const body = valhallaBody(waypoints, mode, options, lang, wantAlternates);
  const url = `${CONFIG.valhalla}/route?json=${encodeURIComponent(JSON.stringify(body))}`;
  return getJSON(url, { signal, timeout: 20000 });
}

// ---------------------------------------------------------------------------------------------
// OSRM

function nearestIndex(coords, [lon, lat], from) {
  let best = from, bestD = Infinity;
  for (let i = from; i < coords.length; i++) {
    const dx = coords[i][0] - lon, dy = coords[i][1] - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
  }
  return best;
}

export function parseOSRM(json, { mode = 'drive', approx = false } = {}) {
  return (json?.routes || []).filter((r) => r.geometry?.coordinates?.length).map((r) => {
    const coords = r.geometry.coordinates;
    const steps = [];
    const legs = [];
    let from = 0;
    r.legs.forEach((leg, li) => {
      for (const st of leg.steps || []) {
        const m = st.maneuver || {};
        const idx = m.type === 'arrive' ? coords.length - 1 : nearestIndex(coords, m.location, from);
        from = Math.max(from, idx);
        const { icon, flip } = osrmIcon(m.type, m.modifier);
        let kind = stepKindFromOSRM(m.type);
        let text = osrmStepText(st);
        let waypointIndex;
        if (kind === 'arrive' && li < r.legs.length - 1) {
          kind = 'waypoint'; waypointIndex = li + 1; text = `Arrive at stop ${li + 1}`;
        }
        steps.push({
          kind, icon: kind === 'waypoint' ? 'flag' : icon, flip: !!flip,
          text, spoken: { alert: text, pre: `${text}.`, post: '' },
          street: st.name || '', distance: st.distance || 0, duration: st.duration || 0,
          startIdx: idx, roundaboutExit: m.exit || 0, toll: false, highway: false, ferry: st.mode === 'ferry',
          waypointIndex,
        });
      }
      legs.push({ endIdx: from });
    });
    return finishRoute({
      coords, steps, legs, mode, provider: 'osrm', approx,
      distance: r.distance, duration: r.duration, flags: { ferry: steps.some((s) => s.ferry) },
    });
  });
}

async function osrmRoute(waypoints, mode, wantAlternates, signal) {
  const profile = MODES[mode].osrm;
  const bases = [CONFIG.osrm[profile]];
  if (profile === 'car') bases.push(CONFIG.osrm.demo);
  const coordStr = waypoints.map((w) => `${w.lon.toFixed(6)},${w.lat.toFixed(6)}`).join(';');
  let lastErr;
  for (const base of bases.filter(Boolean)) {
    const url = `${base}/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=true&alternatives=${wantAlternates && waypoints.length === 2 ? 'true' : 'false'}`;
    try {
      const json = await getJSON(url, { signal, timeout: 20000 });
      if (json.code && json.code !== 'Ok') {
        const err = new Error(json.message || json.code);
        err.noRoute = json.code === 'NoRoute' || json.code === 'NoSegment';
        throw err;
      }
      return json;
    } catch (e) {
      if (isAbort(e) || e.noRoute) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('Routing is unavailable');
}

// ---------------------------------------------------------------------------------------------

const VALHALLA_NO_ROUTE = new Set([170, 171, 442, 443, 444, 445]);

export class RouteError extends Error {
  constructor(message, kind = 'unavailable') { super(message); this.name = 'RouteError'; this.kind = kind; }
}

/**
 * Fetch routes between waypoints [{ lat, lon }, ...] (two or more).
 * options: { avoidTolls, avoidHighways, avoidFerries, avoidHills }
 * Returns { routes, provider }. Throws RouteError with kind 'noroute' | 'same' | 'unavailable'.
 */
export async function fetchRoutes({ waypoints, mode = 'drive', options = {}, lang = 'en-US', alternatives = true, signal }) {
  if (!waypoints || waypoints.length < 2) throw new RouteError(t('Choose a start and a destination.'), 'same');
  const first = waypoints[0], last = waypoints[waypoints.length - 1];
  if (waypoints.length === 2 && haversine(first.lat, first.lon, last.lat, last.lon) < 15) {
    throw new RouteError(t('The start and destination are the same place.'), 'same');
  }
  const lim = limiter('routing', CONFIG.throttle.routing);

  try {
    const json = await lim.run(() => valhallaRoute(waypoints, mode, options, lang, alternatives, signal), signal);
    const routes = parseValhalla(json, { mode });
    if (routes.length) return { routes, provider: 'valhalla' };
  } catch (e) {
    if (isAbort(e)) throw e;
    if (e.status === 400 && VALHALLA_NO_ROUTE.has(e.body?.error_code)) {
      throw new RouteError(t("We couldn't find a route between these places for this way of travelling."), 'noroute');
    }
  }

  try {
    const approx = mode === 'moto';
    const json = await lim.run(() => osrmRoute(waypoints, mode, alternatives, signal), signal);
    const routes = parseOSRM(json, { mode, approx });
    if (routes.length) return { routes, provider: 'osrm' };
  } catch (e) {
    if (isAbort(e)) throw e;
    if (e.noRoute) throw new RouteError(t("We couldn't find a route between these places for this way of travelling."), 'noroute');
  }
  throw new RouteError(t("Routing isn't responding right now. Check your connection and try again in a moment."), 'unavailable');
}

/** Reachable area (Valhalla isochrone). Returns a GeoJSON FeatureCollection of polygons. */
export async function fetchIsochrone({ lat, lon, mode = 'drive', minutes = [10, 20, 30], signal }) {
  const body = {
    locations: [{ lat: +lat.toFixed(6), lon: +lon.toFixed(6) }],
    costing: MODES[mode].costing,
    contours: minutes.map((time) => ({ time })),
    polygons: true,
    denoise: 0.5,
    generalize: 120,
  };
  const url = `${CONFIG.valhalla}/isochrone?json=${encodeURIComponent(JSON.stringify(body))}`;
  return limiter('routing', CONFIG.throttle.routing).run(() => getJSON(url, { signal, timeout: 25000 }), signal);
}
