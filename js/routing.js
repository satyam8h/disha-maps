// Routing: asks Valhalla (primary) or OSRM (fallback) for routes and normalises both into
// one Route shape the rest of the app understands.
//
// Route = {
//   id, mode, provider, coords: [[lon,lat]...], cum: Float64Array, distance (m), duration (s),
//   steps: Step[], via, hasToll, hasHighway, hasFerry, bbox, legs: [{ endIdx }],
//   dropped: ['avoidTolls', ...]   the route settings that were on but could not be applied
// }
//
// A waypoint is { lat, lon } (a stop), or { lat, lon, through: true, heading } for a point the
// route must pass without stopping (used to keep a shared road; see routelock.js).
// Step = { kind, icon, flip, text, spoken: { alert, pre, post }, street, distance, duration,
//          startIdx, startAlong, endAlong, startTime, location: [lon,lat], waypointIndex? }

import { CONFIG } from './config.js';
import { getJSON, limiter, isAbort } from './net.js';
import { decodePolyline, cumulative, bboxOf, haversine } from './geo.js';
import { valhallaIcon, valhallaKind, osrmIcon, osrmStepText, stepKindFromOSRM } from './instructions.js';
import { t } from './i18n.js';
import { onPhone } from './onphone.js';

export const MODES = {
  drive: { id: 'drive', get label() { return t('Drive'); }, icon: 'car', costing: 'auto', osrm: 'car' },
  moto: { id: 'moto', get label() { return t('Two-wheeler'); }, icon: 'moto', costing: 'motor_scooter', osrm: 'car' },
  walk: { id: 'walk', get label() { return t('Walk'); }, icon: 'walk', costing: 'pedestrian', osrm: 'foot' },
  bike: { id: 'bike', get label() { return t('Cycle'); }, icon: 'bike', costing: 'bicycle', osrm: 'bike' },
};
export const MODE_ORDER = ['drive', 'moto', 'walk', 'bike'];

/** The route settings that mean something for each way of travelling. */
export const MODE_OPTIONS = {
  drive: ['avoidTolls', 'avoidHighways', 'avoidFerries'],
  moto: ['avoidTolls', 'avoidHighways', 'avoidFerries'],
  bike: ['avoidFerries', 'avoidHills'],
  walk: ['avoidFerries', 'avoidHills'],
};

/** The settings that are switched on and apply to `mode`, in a fixed order. */
export function activeOptions(mode, options = {}) {
  return (MODE_OPTIONS[mode] || []).filter((k) => !!(options && options[k]));
}

/** Settings by name, for saying which ones could not be applied: "Avoid tolls, Avoid highways". */
export function settingNames(keys) {
  const names = { avoidTolls: () => t('Avoid tolls'), avoidHighways: () => t('Avoid highways'), avoidFerries: () => t('Avoid ferries'), avoidHills: () => t('Avoid hills') };
  return keys.filter((k) => names[k]).map((k) => names[k]()).join(', ');
}

let routeSeq = 0;

function viaName(steps) {
  const byName = new Map();
  for (const s of steps) if (s.street) byName.set(s.street, (byName.get(s.street) || 0) + s.distance);
  let best = '', bestD = 0;
  for (const [name, d] of byName) if (d > bestD) { best = name; bestD = d; }
  return best;
}

/** Fills in what follows from a route's line and steps. (Also for a route that was saved: savedtrip.js.) */
export function finishRoute({ coords, steps, distance, duration, mode, provider, flags = {}, legs = [] }) {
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
    mode, provider,
    coords, cum,
    distance: Number.isFinite(distance) ? distance : total,
    duration: Number.isFinite(duration) ? duration : t,
    steps,
    via: viaName(steps),
    hasToll: !!flags.toll, hasHighway: !!flags.highway, hasFerry: !!flags.ferry,
    bbox: bboxOf(coords),
    legs,
    dropped: [],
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

/**
 * One Valhalla location. A through point may not be turned at, and its heading picks the carriageway.
 * A stop with a heading (where a reroute starts) is left in that direction, so the new route goes
 * forward instead of beginning with a U-turn.
 */
function valhallaLocation(w) {
  const loc = { lat: +w.lat.toFixed(6), lon: +w.lon.toFixed(6) };
  if (w.through) loc.type = 'through';
  if (Number.isFinite(w.heading)) {
    loc.heading = Math.round(((w.heading % 360) + 360) % 360) % 360;
    loc.heading_tolerance = w.through ? 35 : 45;
  }
  return loc;
}

export function valhallaBody(waypoints, mode, options, lang, wantAlternates, exclude = []) {
  const costing = MODES[mode].costing;
  // Valhalla's two-wheeler costing takes every car setting too, so none of them is dropped for it.
  const on = new Set(activeOptions(mode, options));
  const co = {};
  if (costing === 'bicycle') co.bicycle_type = 'Hybrid';
  if (on.has('avoidTolls')) co.use_tolls = 0;
  if (on.has('avoidHighways')) co.use_highways = 0;
  if (on.has('avoidFerries')) co.use_ferry = 0;
  if (on.has('avoidHills')) co.use_hills = 0;
  const body = {
    locations: waypoints.map(valhallaLocation),
    costing,
    costing_options: { [costing]: co },
    units: 'kilometers',
    language: lang,
  };
  if (wantAlternates && waypoints.length === 2) body.alternates = 2;
  // Roads to stay off: each point excludes the road (or roads) closest to it, for this request only.
  if (exclude.length) body.exclude_locations = exclude.map((p) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) }));
  return body;
}

async function valhallaRoute(waypoints, mode, options, lang, wantAlternates, signal, exclude, timeout) {
  const body = valhallaBody(waypoints, mode, options, lang, wantAlternates, exclude);
  const url = `${CONFIG.valhalla}/route?json=${encodeURIComponent(JSON.stringify(body))}`;
  return getJSON(url, { signal, timeout });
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

export function parseOSRM(json, { mode = 'drive' } = {}) {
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
      coords, steps, legs, mode, provider: 'osrm',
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
 * Fetch routes between waypoints [{ lat, lon }, ...] (two or more stops, plus any through points).
 * options: { avoidTolls, avoidHighways, avoidFerries, avoidHills }
 * Returns { routes, provider, dropped }. `dropped` lists the settings that were on but could not be
 * applied (the backup server takes none of them), so the screen can say so instead of hiding it.
 * `exclude` is a list of { lat, lon } whose nearest roads the route must not use (a road choice).
 * Without internet, and when the router does not answer, the way is found on this phone if a saved map holds
 * all the places (phoneroutes.js): provider 'phone'.
 * Throws RouteError with kind 'noroute' | 'same' | 'unavailable' | 'modeunavailable' | 'notsaved' (no internet,
 * and no saved map for this trip) | 'nophoneroute' (nor a way inside the saved maps).
 */
export async function fetchRoutes({ waypoints, mode = 'drive', options = {}, lang = 'en-US', alternatives = true, exclude = [], signal }) {
  const stops = (waypoints || []).filter((w) => w && !w.through);
  if (stops.length < 2) throw new RouteError(t('Choose a start and a destination.'), 'same');
  const first = stops[0], last = stops[stops.length - 1];
  if (stops.length === 2 && waypoints.length === 2 && haversine(first.lat, first.lon, last.lat, last.lon) < 15) {
    throw new RouteError(t('The start and destination are the same place.'), 'same');
  }
  const lim = limiter('routing', CONFIG.throttle.routing);
  const wanted = activeOptions(mode, options);

  const phone = onPhone.routes, saved = !!phone?.covers(waypoints, mode);
  const byPhone = async () => {
    try {
      const routes = await phone.find({ waypoints, mode, options, lang, alternatives: alternatives && waypoints.length === 2, exclude, signal });
      return routes.length ? { routes, provider: 'phone', dropped: routes[0].dropped } : null;
    } catch (e) { if (isAbort(e)) throw e; console.warn('Route on this phone:', e); return null; }
  };
  if (phone?.isOffline()) {
    if (!saved) throw new RouteError((mode === 'drive' || mode === 'moto') && !phone.main?.there ? t('No internet. Disha can still find a route when the start and the destination are in a map saved on this phone, or with India’s main roads from Offline maps.') : t('No internet. Disha can still find a route when the start and the destination are in a map saved on this phone.'), 'notsaved');
    const found = await byPhone();
    if (found) return found;
    throw new RouteError(t('No internet, and Disha found no way with the maps saved on this phone.'), 'nophoneroute');
  }

  try {
    // (with a saved map there is no need to wait long for a weak signal)
    const json = await lim.run(() => valhallaRoute(waypoints, mode, options, lang, alternatives, signal, exclude, !saved ? 20000 : phone.inMaps(waypoints) ? 9000 : 15000), signal);
    const routes = parseValhalla(json, { mode });
    if (routes.length) return { routes, provider: 'valhalla', dropped: [] };
  } catch (e) {
    if (isAbort(e)) throw e;
    if (e.status === 400 && VALHALLA_NO_ROUTE.has(e.body?.error_code)) {
      throw new RouteError(t("We couldn't find a route between these places for this way of travelling."), 'noroute');
    }
  }

  if (phone) phone.failed(); // is it the internet?
  if (saved) {
    const found = await byPhone();
    if (found) return found;
  }

  // The backup server has no two-wheeler profile. A car route could use roads closed to two-wheelers,
  // so Disha says so instead of showing one as a two-wheeler route.
  if (mode === 'moto') throw new RouteError(t("Two-wheeler routing isn't responding right now."), 'modeunavailable');
  // The backup server would turn every through point into a stop and cannot stay off a road, so a
  // kept or avoided road needs Valhalla.
  if (waypoints.some((w) => w.through) || exclude.length) throw new RouteError(t("Routing isn't responding right now. Check your connection and try again in a moment."), 'unavailable');

  try {
    const json = await lim.run(() => osrmRoute(waypoints, mode, alternatives, signal), signal);
    const routes = parseOSRM(json, { mode });
    for (const r of routes) r.dropped = wanted.slice();
    if (routes.length) return { routes, provider: 'osrm', dropped: wanted.slice() };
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
