// From a way through the road network of this phone (js/roadfind.js) to a route with its steps: what to do
// where, in words to read and to speak, in English or Hindi. Runs in a worker.

import { DRIVABLE, F, bearingOf, lonOf, latOf } from './roadnet.js';
import { measure, open, turnOf } from './roadfind.js';
import { compassWord, ordinal } from './instructions.js';

const TERTIARY = 4, SERVICE = 6;
const degrees = (a) => ((a < 128 ? a : a - 256) * 360) / 256;

// ---------------------------------------------------------------------------------------------
// words

const EN = {
  onto: (st) => (st ? ` onto ${st}` : ''),
  depart: (deg, st) => `Head ${compassWord(deg)}${st ? ` on ${st}` : ''}`,
  turn: (side, st) => `Turn ${side}${EN.onto(st)}`,
  slight: (side, st) => `Bear ${side}${EN.onto(st)}`,
  sharp: (side, st) => `Turn sharp ${side}${EN.onto(st)}`,
  uturn: (side, st) => `Make a U-turn${st ? ` on ${st}` : ''}`,
  keep: (side, st, same) => `Keep ${side}${st ? (same ? ` to stay on ${st}` : ` onto ${st}`) : ''}`,
  ramp: (side, st) => `Take the ramp on the ${side}${EN.onto(st)}`,
  exit: (side, st) => `Take the exit on the ${side}${EN.onto(st)}`,
  merge: (side, st) => `Merge${EN.onto(st)}`,
  roundabout: (n, st) => (n ? `At the roundabout, take the ${ordinal(n)} exit${EN.onto(st)}` : 'Enter the roundabout'),
  arrive: (side) => (side ? `Your destination is on the ${side}` : 'You have arrived at your destination'),
  arrived: (side) => `You have arrived at your destination.${side ? ` It is on the ${side}.` : ''}`,
  stop: (n) => [`Arrive at stop ${n}`, `You have arrived at stop ${n}.`],
  end: '.',
};
const DIRS = ['उत्तर', 'उत्तर-पूर्व', 'पूर्व', 'दक्षिण-पूर्व', 'दक्षिण', 'दक्षिण-पश्चिम', 'पश्चिम', 'उत्तर-पश्चिम'];
const NTH = ['', 'पहला', 'दूसरा', 'तीसरा', 'चौथा', 'पाँचवाँ', 'छठा', 'सातवाँ', 'आठवाँ'];
const at = (st) => (st ? `${st} पर ` : ''), to = (side) => (side === 'left' ? 'बाएँ' : 'दाएँ'), on = (side) => (side === 'left' ? 'बाईं ओर' : 'दाईं ओर');
const HI = {
  depart: (deg, st) => `${at(st)}${DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]} की ओर चलें`,
  turn: (side, st) => `${at(st)}${to(side)} मुड़ें`,
  slight: (side, st) => `${at(st)}हल्का ${to(side)} मुड़ें`,
  sharp: (side, st) => `${at(st)}तीखा ${to(side)} मुड़ें`,
  uturn: (side, st) => `${at(st)}यू-टर्न लें`,
  keep: (side, st, same) => (same ? `${at(st)}बने रहने के लिए ${on(side)} रहें` : `${at(st)}${on(side)} रहें`),
  ramp: (side, st) => `${st ? `${st} के लिए ` : ''}${on(side)} के रैंप पर जाएँ`,
  exit: (side, st) => `${st ? `${st} के लिए ` : ''}${on(side)} का निकास लें`,
  merge: (side, st) => (st ? `${st} में मिल जाएँ` : 'मुख्य सड़क में मिल जाएँ'),
  roundabout: (n, st) => (n ? `गोलचक्कर से ${st ? `${st} के लिए ` : ''}${NTH[n] || `${n}वाँ`} निकास लें` : 'गोलचक्कर में जाएँ'),
  arrive: (side) => (side ? `आपकी मंज़िल ${on(side)} है` : 'आप अपनी मंज़िल पर पहुँच गए हैं'),
  arrived: (side) => `आप अपनी मंज़िल पर पहुँच गए हैं।${side ? ` यह ${on(side)} है।` : ''}`,
  stop: (n) => [`स्टॉप ${n} पर पहुँचें`, `आप स्टॉप ${n} पर पहुँच गए हैं।`],
  end: '।',
};
export const wordsFor = (lang) => (String(lang).toLowerCase().startsWith('hi') ? HI : EN);

const KIND = { depart: 'depart', turn: 'turn', slight: 'turn', sharp: 'turn', uturn: 'uturn', keep: 'ramp', ramp: 'ramp', exit: 'ramp', merge: 'merge', roundabout: 'roundabout' };
const iconOf = (type, side) => ({
  turn: { icon: `turn-${side}` }, slight: { icon: `turn-slight-${side}` }, sharp: { icon: `turn-sharp-${side}` }, keep: { icon: `turn-slight-${side}` }, ramp: { icon: `turn-slight-${side}` }, exit: { icon: `turn-slight-${side}` },
  uturn: { icon: 'uturn', flip: side === 'left' }, merge: { icon: 'merge', flip: side === 'left' }, roundabout: { icon: 'roundabout' }, depart: { icon: 'depart' },
}[type]);

// ---------------------------------------------------------------------------------------------
// what is worth saying

/** What to do along the runs of a way: [{ type, side, i: before which run, exit, same }], without start and end. */
export function turnsAlong(net, w, runs) {
  const { first, out, cls, flags, round } = net, acts = [];
  const nameOf = (s) => net.name[s >> 1], isRound = (s) => !!round[s >> 1], ramp = (s) => !!(flags[s >> 1] & F.ramp);
  const bridge = (s) => s !== undefined && !!(flags[s >> 1] & F.bridge), flyover = (from, ...ahead) => !bridge(from) && ahead.some(bridge);
  /** The other ways to go on from the end of a run, and how many roads meet there. */
  const choices = (from, taken) => {
    const v = net.endOf(from), others = [];
    let roads = 0;
    for (let k = first[v]; k < first[v + 1]; k++) {
      const s = out[k];
      if (cls[s >> 1] <= DRIVABLE || !w.motor) roads++;
      if (s !== taken && s !== (from ^ 1) && open(w, s)) others.push({ a: degrees(turnOf(net, from, s)), c: cls[s >> 1], ramp: ramp(s), s });
    }
    return { others, roads };
  };
  for (let i = 1; i < runs.length; i++) {
    const p = runs[i - 1];
    if (isRound(runs[i]) && !isRound(p)) { // count the ways out of the roundabout until ours
      let exit = 0, j = i;
      for (; j < runs.length && isRound(runs[j]); j++) if (choices(runs[j], -1).others.some((o) => !isRound(o.s) && o.c <= SERVICE) || (j + 1 < runs.length && !isRound(runs[j + 1]))) exit++;
      const a = j < runs.length ? degrees((net.leave[runs[j]] - net.leave[p ^ 1] - 128) & 255) : 0;
      acts.push({ type: 'roundabout', side: a < 0 ? 'left' : 'right', i, exit: Math.max(1, exit), road: j < runs.length ? runs[j] : null });
      i = j;
      continue;
    }
    // two turns with next to nothing between them, as across the gap in a divided road: one turn
    let j = i, a = degrees(turnOf(net, p, runs[i]));
    if (i + 1 < runs.length && net.len[runs[i] >> 1] < 32 && !isRound(runs[i + 1])) {
      const b = degrees(turnOf(net, runs[i], runs[i + 1]));
      if (Math.abs(a) > 25 && Math.abs(b) > 25 && Math.sign(a) === Math.sign(b) && Math.abs(a) < 165 && (net.len[runs[i] >> 1] < 22 || Math.abs(a + b) > 150)) { j = i + 1; a += b; }
    }
    const next = runs[j], m = Math.abs(a), cp = cls[p >> 1], cn = cls[next >> 1], same = nameOf(p) > 0 && nameOf(p) === nameOf(next);
    const { others, roads } = choices(p, runs[i]), crossing = j > i ? Math.max(3, choices(runs[i], next).roads) : roads;
    // the ones that someone could take for it: roughly the same direction, and not much smaller
    const rivals = others.filter((o) => Math.abs(o.a) < 60 && Math.abs(o.a - a) < 60 && o.c <= Math.max(cn, cp, TERTIARY) && (o.c < SERVICE || cn >= SERVICE));
    const straighter = rivals.some((o) => Math.abs(o.a) < m - 8);
    let type = null;
    if (m > 165) type = 'uturn';
    else if (crossing < 3) type = m > 60 && nameOf(next) > 0 && !same ? 'turn' : null; // the road only bends, unless it has another name after the corner
    else if (ramp(next) && !ramp(p) && others.some((o) => !o.ramp && o.c <= cp && Math.abs(o.a) < 60)) type = cp <= 1 ? 'exit' : 'ramp';
    else if (ramp(p) && !ramp(next) && m < 45 && cn <= 2 && !rivals.length) type = 'merge';
    else if (m >= 25 && m < 45 && !ramp(p) && others.some((o) => Math.abs(o.a) < m + 15 && o.c < SERVICE)) type = 'slight'; // the road bends, another one goes straight on or the other way
    else if (m < 45) {
      if (!rivals.length) type = m > 28 && cn !== cp && !same && others.length ? 'slight' : null;
      // a main road parts in two that both go ahead: to another road, or onto a flyover and past it
      else if (cp <= TERTIARY && cn <= TERTIARY && (!same || flyover(p, runs[j], runs[j + 1], ...rivals.map((o) => o.s))) && rivals.some((o) => o.c <= TERTIARY && Math.abs(o.a) < 40 && Math.abs(o.a - a) >= 8 && Math.abs(o.a - a) < 38)) type = 'keep';
      else if (same && cn <= cp && !straighter) type = null; // the same road goes on
      else if (cn <= cp && m < 20 && cn < Math.min(...rivals.map((o) => o.c))) type = null; // so does the bigger one
      else if (straighter || m >= 12 || rivals.some((o) => Math.abs(o.a) < 25)) type = straighter && m >= 25 ? 'slight' : 'keep';
    } else if (m < 140) type = same && m < 75 && cn < SERVICE && others.every((o) => o.c >= SERVICE) ? null : 'turn';
    else type = 'sharp';
    if (type) {
      const left = type === 'keep' ? rivals.reduce((n, o) => n + Math.sign(o.a - a), 0) > 0 : a < 0;
      acts.push({ type, side: left ? 'left' : 'right', i, road: next, same });
    }
    i = j;
  }
  return acts;
}

// ---------------------------------------------------------------------------------------------

/**
 * A whole route, as routing.js wants it for finishRoute(): { coords, steps, distance, duration, flags, legs }.
 * @param ways one per leg, from findWay()  @param stops [{ lat, lon }, ...], one more than ways
 */
export function routeOf(net, w, ways, stops, lang) {
  const say = wordsFor(lang), hindi = say === HI, coords = [], steps = [], legs = [], flags = { toll: false, highway: false, ferry: false };
  let distance = 0, duration = 0;
  const nameOf = (s) => { const n = net.names[s === null || s === undefined ? 0 : net.name[s >> 1]]; return (hindi && n.hi) || n.name || n.ref; };
  const add = (x, y) => { const p = [+lonOf(x).toFixed(6), +latOf(y).toFixed(6)], q = coords[coords.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) coords.push(p); return coords.length - 1; };
  ways.forEach((way, leg) => {
    const { runs, from, to: goal } = way, parts = measure(net, w, way), begins = [];
    // ---- the line, cut where it begins and ends ----
    runs.forEach((s, i) => {
      const P = net.points(s), last = i === runs.length - 1;
      const cut = (spot) => { let run = 0, all = 0; for (let k = 1; k < P.length; k++) all += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]); return P.map((p, k) => { if (k) run += Math.hypot(p[0] - P[k - 1][0], p[1] - P[k - 1][1]); return run / (all || 1); }).map((share) => share - spot.t); };
      const after = i ? null : cut(from), before = last ? cut(goal) : null;
      begins.push(i ? add(...P[0]) : add(from.x, from.y));
      P.forEach((p, k) => { if ((k || !i) && (!after || after[k] > 1e-6) && (!before || before[k] < -1e-6)) add(...p); });
      if (last) add(goal.x, goal.y);
      const f = net.flags[s >> 1];
      if (f & F.toll) flags.toll = true;
      if (net.cls[s >> 1] === 0) flags.highway = true;
    });
    const end = coords.length - 1;
    // ---- the steps ----
    const P0 = net.points(runs[0]), a0 = way.from.t < 0.98 ? net.leave[runs[0]] : bearingOf(P0[1][0] - P0[0][0], P0[1][1] - P0[0][1]);
    const start = coords[begins[0]], ahead = coords[Math.min(end, begins[0] + 1)], heading = ahead && ahead !== start ? (Math.atan2((ahead[0] - start[0]) * Math.cos((start[1] * Math.PI) / 180), ahead[1] - start[1]) * 180) / Math.PI : (a0 * 360) / 256;
    const acts = [{ type: 'depart', i: 0, road: runs[0] }, ...turnsAlong(net, w, runs)];
    acts.forEach((x, n) => {
      const until = n + 1 < acts.length ? acts[n + 1].i : runs.length, mine = parts.slice(x.i, until), street = nameOf(x.road);
      const text = x.type === 'depart' ? say.depart(heading, street) : x.type === 'roundabout' ? say.roundabout(x.exit, street) : say[x.type](x.side, street, x.same);
      const dist = mine.reduce((q, m) => q + m.dist, 0), sec = mine.reduce((q, m) => q + m.sec, 0);
      distance += dist; duration += sec;
      const { icon, flip } = iconOf(x.type, x.side);
      steps.push({ kind: KIND[x.type], icon, flip: !!flip, text, spoken: { alert: text, pre: text + say.end, post: '' }, street, distance: dist, duration: sec, startIdx: begins[x.i], roundaboutExit: x.exit || 0, toll: false, highway: false, ferry: false });
    });
    legs.push({ endIdx: end });
    const final = leg === ways.length - 1;
    let text, spoken;
    if (final) { // on which side of the road is it?
      const a = coords[Math.max(0, end - 1)], b = coords[end], z = stops[leg + 1], k = Math.cos((b[1] * Math.PI) / 180);
      const vx = (b[0] - a[0]) * k, vy = b[1] - a[1], ux = (z.lon - b[0]) * k, uy = z.lat - b[1], off = Math.hypot(ux, uy) * 111320, across = (vx * uy - vy * ux) / ((Math.hypot(vx, vy) * Math.hypot(ux, uy)) || 1);
      const side = off > 6 && off < 120 && Math.abs(across) > 0.5 ? (across > 0 ? 'left' : 'right') : '';
      text = say.arrive(side); spoken = say.arrived(side);
    } else [text, spoken] = say.stop(leg + 1);
    steps.push({ kind: final ? 'arrive' : 'waypoint', icon: 'flag', flip: false, text, spoken: { alert: '', pre: spoken, post: '' }, street: '', distance: 0, duration: 0, startIdx: end, roundaboutExit: 0, toll: false, highway: false, ferry: false, ...(final ? {} : { waypointIndex: leg + 1 }) });
  });
  return { coords, steps, distance, duration, flags, legs };
}
