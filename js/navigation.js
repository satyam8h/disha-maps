// Navigation engine. No DOM, no GPS, no speech: feed it position fixes and it tells you where
// you are on the route, what to do next, how far is left, and which voice prompts are due.
// The UI layer (ui/nav.js) connects it to the GPS, the map camera and speech synthesis.

import { snapToRoute, pointAlong, bearing, clamp, haversine, angleDiff } from './geo.js';
import { fmtSpokenDistance, lowerFirst } from './format.js';
import { CONFIG } from './config.js';

// Distances (metres) before a maneuver at which a spoken prompt is due.
const TIERS = {
  drive: [{ id: 'far', d: 900 }, { id: 'mid', d: 300 }, { id: 'now', d: 60 }],
  moto: [{ id: 'far', d: 700 }, { id: 'mid', d: 250 }, { id: 'now', d: 50 }],
  bike: [{ id: 'far', d: 300 }, { id: 'mid', d: 120 }, { id: 'now', d: 30 }],
  walk: [{ id: 'mid', d: 80 }, { id: 'now', d: 20 }],
};
const POST_MIN_STEP = { drive: 1000, moto: 800, bike: 500, walk: 250 };
// The fastest believable speed (m/s) for each mode, to tell real progress from a GPS jump.
const TOP_SPEED = { drive: 40, moto: 30, bike: 14, walk: 5 };

export class NavSession {
  /**
   * @param route a Route from routing.js
   * @param opts { mode, units, lang, dest }  dest: the destination itself, { lat, lon }, which can
   *   be off the road where the route ends
   */
  constructor(route, { mode = 'drive', units = 'metric', lang = 'en-US', dest = null } = {}) {
    this.mode = mode;
    this.units = units;
    this.lang = lang;
    this.english = String(lang).toLowerCase().startsWith('en');
    this.dest = dest;
    this.setRoute(route);
  }

  setRoute(route) {
    this.route = route;
    this.segIdx = 0;
    this.along = 0;
    this.stepIdx = 0;
    this.offCount = 0;
    this.fired = new Set();
    this.started = false;
    this.arrived = false;
    this.arriveHits = 0;     // readings in a row that each look like arriving
    this.fixes = 0;
    this.lastJump = -Infinity; // the reading at which progress last jumped further than anyone could travel
    this.lastTs = null;
    const end = route.coords[route.coords.length - 1];
    // How far the destination is from the road point where the route ends (the accessible end).
    this.endGap = this.dest && end ? haversine(this.dest.lat, this.dest.lon, end[1], end[0]) : 0;
  }

  /** Process one position fix { lat, lon, accuracy, speed, heading, ts } and return the new state. */
  update(fix) {
    const { coords, cum, steps } = this.route;
    const total = cum[cum.length - 1];
    const prompts = [];

    let snap;
    if (!this.started) {
      snap = snapToRoute(coords, cum, fix.lat, fix.lon);
    } else {
      snap = snapToRoute(coords, cum, fix.lat, fix.lon, Math.max(0, this.segIdx - 3), Math.min(coords.length - 1, this.segIdx + 250));
      if (snap.dist > 150) {
        const global = snapToRoute(coords, cum, fix.lat, fix.lon);
        if (global.dist < snap.dist - 30) snap = global;
      }
    }
    this.segIdx = snap.idx;

    const accuracy = Number.isFinite(fix.accuracy) ? fix.accuracy : 10;
    const offThreshold = Math.max(CONFIG.nav.offRouteMeters, accuracy * 1.5);
    this.offCount = snap.dist > offThreshold ? this.offCount + 1 : 0;
    const offRoute = this.offCount >= CONFIG.nav.offRouteFixes;

    const prevAlong = this.along;
    let along = snap.along;
    if (this.started && along < this.along && this.along - along < 60) along = this.along; // ignore GPS jitter
    this.along = along;

    let si = this.stepIdx;
    while (si < steps.length - 1 && along >= steps[si + 1].startAlong - 1) si++;
    while (si > 0 && along < steps[si].startAlong - 5) si--;
    const stepChanged = si !== this.stepIdx;
    this.stepIdx = si;

    const cur = steps[si];
    const next = steps[si + 1] || null;
    const remaining = Math.max(0, total - along);
    const stepLen = Math.max(1, cur.endAlong - cur.startAlong);
    const frac = clamp((along - cur.startAlong) / stepLen, 0, 1);
    let remainingTime = cur.duration * (1 - frac);
    for (let k = si + 1; k < steps.length; k++) remainingTime += steps[k].duration;
    const distToNext = next ? Math.max(0, next.startAlong - along) : remaining;

    // ---- voice prompts (only while on the route) ----
    if (!offRoute) {
      if (!this.started && si === 0) { // (a saved trip may be started, or gone on with, in the middle)
        const text = steps[0].spoken.pre || steps[0].text;
        if (text) prompts.push({ id: 'start', text, kind: 'start', stepIndex: 0 });
      }
      if (stepChanged && this.english && cur.distance >= POST_MIN_STEP[this.mode] && next) {
        const key = `${si}:post`;
        if (!this.fired.has(key)) {
          this.fired.add(key);
          prompts.push({ id: key, text: `Continue for ${fmtSpokenDistance(cur.distance, this.units)}.`, kind: 'post', stepIndex: si });
        }
      }
      if (next) {
        const tiers = TIERS[this.mode] || TIERS.drive;
        const segLen = next.startAlong - cur.startAlong;
        for (const t of tiers) {
          const key = `${si + 1}:${t.id}`;
          if (distToNext > t.d || this.fired.has(key)) continue;
          for (const t2 of tiers) if (t2.d >= t.d) this.fired.add(`${si + 1}:${t2.id}`);
          if (t.id !== 'now' && t.d >= segLen * 0.9) continue; // too soon after the previous maneuver
          const pre = next.spoken.pre || next.text;
          const alert = next.spoken.alert || pre;
          let text;
          if (next.kind === 'arrive') {
            // The arrival announcement itself is handled below; only give a heads-up.
            if (t.id !== 'mid' || !this.english) continue;
            text = `Your destination is ${fmtSpokenDistance(distToNext, this.units)} ahead.`;
          } else if (t.id === 'now') text = pre;
          else if (this.english) text = `In ${fmtSpokenDistance(distToNext, this.units)}, ${lowerFirst(alert)}`;
          else text = alert;
          prompts.push({ id: `${si + 1}:${t.id}`, text, kind: t.id, stepIndex: si + 1 });
          break;
        }
      }
    }

    // ---- arrival ----
    // Progress along the route alone is not enough: positions on a parallel road, or one wild GPS
    // reading, also snap to the end of the route. Arriving needs all of these, on two readings in
    // a row: the last part of the route with little of it left; the reading close to the road and,
    // as the crow flies, close to where the route ends; accurate enough to tell; and believable
    // progress since the reading before, in the route's direction.
    const n = coords.length;
    const end = coords[n - 1];
    const ts = Number.isFinite(fix.ts) ? fix.ts : Date.now();
    const arriveM = CONFIG.nav.arriveMeters[this.mode] ?? 30;
    let believable = true;
    if (this.started && this.lastTs !== null) {
      const dt = clamp((ts - this.lastTs) / 1000, 0.5, 120);
      const reach = (TOP_SPEED[this.mode] ?? 40) * dt * 1.3 + 40;
      if (along - prevAlong > reach) believable = false;
    }
    if (!believable) this.lastJump = this.fixes;
    const speed = Number.isFinite(fix.speed) ? fix.speed : 0;
    const a = coords[snap.idx], b = coords[Math.min(snap.idx + 1, n - 1)];
    const routeBrg = bearing(a[1], a[0], b[1], b[0]);
    const headingOk = !(Number.isFinite(fix.heading) && speed > 2.5) || Math.abs(angleDiff(fix.heading, routeBrg)) <= 75;
    const endDist = haversine(fix.lat, fix.lon, end[1], end[0]);
    const looksArrived = !offRoute
      && remaining <= arriveM && (si >= steps.length - 2 || remaining < 12)
      && snap.dist <= clamp(accuracy, 15, 25)
      && endDist <= arriveM + Math.min(accuracy, 15)
      && accuracy <= CONFIG.nav.arriveMaxAccuracy
      && believable && headingOk
      && this.fixes - this.lastJump > 4;
    this.arriveHits = looksArrived ? this.arriveHits + 1 : 0;
    this.fixes++;
    this.lastTs = ts;

    let arrivedNow = false;
    if (!this.arrived && this.arriveHits >= CONFIG.nav.arriveFixes) {
      this.arrived = true;
      arrivedNow = true;
      const last = steps[steps.length - 1];
      // When the place is well away from the road, the end of the route is only the nearest road point.
      const text = this.endGap > CONFIG.nav.nearestRoadMeters && this.english
        ? `You have reached the nearest road point. Your destination is about ${fmtSpokenDistance(this.endGap, this.units)} away.`
        : (last && last.spoken.pre) || 'You have arrived at your destination.';
      prompts.push({ id: 'arrive', text, kind: 'arrive', stepIndex: steps.length - 1 });
    }

    this.started = true;
    return {
      along, total, remaining, remainingTime, progress: total > 0 ? along / total : 1,
      stepIndex: si, step: cur, next, after: steps[si + 2] || null, distToNext,
      snapped: snap.coord, distFromRoute: snap.dist, routeBearing: routeBrg,
      offRoute, arrived: this.arrived, arrivedNow, prompts,
      arriving: !this.arrived && this.arriveHits > 0, endGap: this.endGap,
    };
  }
}

/** Fake GPS that drives along a route. Used for "Simulate drive" demos and for tests. */
export class Simulator {
  constructor(route, { mode = 'drive', startAlong = 0, speedKmh } = {}) {
    this.route = route;
    this.along = startAlong;
    this.base = (speedKmh ?? { drive: 45, moto: 36, bike: 16, walk: 5 }[mode] ?? 40) / 3.6; // m/s
    this.t = Date.now();
    this.lastSpeed = this.base;
    this.starts = route.steps.map((s) => s.startAlong);
  }

  get done() { return this.along >= this.route.cum[this.route.cum.length - 1] - 0.5; }

  /** Advance by dtMs of simulated time (scaled by `multiplier`) and return a fix. */
  tick(dtMs, multiplier = 1) {
    const total = this.route.cum[this.route.cum.length - 1];
    const nextStart = this.starts.find((s) => s > this.along + 0.1);
    const toNext = nextStart === undefined ? total - this.along : nextStart - this.along;
    const factor = clamp(0.45 + toNext / 100, 0.45, 1); // slow down into turns
    const v = this.base * factor;
    this.along = Math.min(total, this.along + v * (dtMs / 1000) * multiplier);
    this.t += dtMs;
    this.lastSpeed = v;
    const p = pointAlong(this.route.coords, this.route.cum, this.along);
    return { lat: p.coord[1], lon: p.coord[0], accuracy: 5, speed: v, heading: p.bearing, ts: this.t, simulated: true };
  }
}
