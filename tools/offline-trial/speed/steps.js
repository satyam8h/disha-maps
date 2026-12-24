// Turns, names and the words for a way found on the phone.
import { F } from './roadgraph.js'; import { layer } from './mvt.js';
const SIZE = 4096;
/** Which road carries which name: the name lines lie on top of the roads. */
export function nameRoads(net, tiles) {
  const names = [''], no = new Map([['', 0]]), of = net.name = new Uint32Array(net.E), dist = new Float32Array(net.E).fill(9); const idx = (s) => { let i = no.get(s); if (i === undefined) { i = names.length; names.push(s); no.set(s, i); } return i; };
  const CLS = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, minor: 5, service: 6, track: 7 };
  // the middle of each road, by square
  const mid = new Map(), mx = new Float32Array(net.E), my = new Float32Array(net.E), ox = net.nx[0], oy = net.ny[0];
  for (let e = 0; e < net.E; e++) { if (net.cls[e] > 7) continue; const P = net.points(2 * e); let half = 0; for (let i = 1; i < P.length; i++) half += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); half /= 2; let x = P[0][0], y = P[0][1]; for (let i = 1; i < P.length; i++) { const L = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); if (half <= L && L) { x = P[i - 1][0] + ((P[i][0] - P[i - 1][0]) * half) / L; y = P[i - 1][1] + ((P[i][1] - P[i - 1][1]) * half) / L; break; } half -= L; } mx[e] = x - ox; my[e] = y - oy; const k = (Math.floor(x) >> 6) * 2 ** 21 + (Math.floor(y) >> 6); let l = mid.get(k); if (!l) mid.set(k, (l = [])); l.push(e); }
  for (const [tx, ty, b] of tiles) { const l = layer(b, 'transportation_name'); if (!l) continue; for (const f of l.features) { const t = f.tags, c = CLS[t.class]; if (c === undefined || (!t.name && !t.ref)) continue; const ref = t.ref || '', id = idx((t['name:latin'] || t.name || '') + (ref ? `|${ref}` : ''));
    for (const L of f.lines) for (let i = 0; i + 1 < L.length; i++) { const x0 = tx * SIZE + L[i][0], y0 = ty * SIZE + L[i][1], x1 = tx * SIZE + L[i + 1][0], y1 = ty * SIZE + L[i + 1][1], dx = x1 - x0, dy = y1 - y0, LL = dx * dx + dy * dy; if (!LL) continue;
      for (let cx = Math.floor(Math.min(x0, x1) - 3) >> 6; cx <= Math.floor(Math.max(x0, x1) + 3) >> 6; cx++) for (let cy = Math.floor(Math.min(y0, y1) - 3) >> 6; cy <= Math.floor(Math.max(y0, y1) + 3) >> 6; cy++) for (const e of mid.get(cx * 2 ** 21 + cy) || []) { if (net.cls[e] !== c) continue; const px = mx[e] + ox - x0, py = my[e] + oy - y0, q = Math.max(0, Math.min(1, (px * dx + py * dy) / LL)), d = Math.hypot(q * dx - px, q * dy - py); if (d < 2.6 && d < dist[e]) { dist[e] = d; of[e] = id; } } } } }
  net.names = names; return names.length;
}
const deg = (a) => ((a < 128 ? a : a - 256) * 360) / 256;
/** The things to do along a way: [{ type, side, angle, at (index in states), street, exit }] */
export function stepsOf(net, w, r) {
  const st = r.states, out = [{ type: 'start', at: 0, street: net.names[net.name[st[0] >> 1]] }], open = (s) => { const e = s >> 1; return w.cost[e] < Infinity && (w.back[e] === 1 || (s & 1) === (w.back[e] === 2 ? 1 : 0)); };
  const headOf = (s) => (net.leave[s ^ 1] + 128) & 255, street = (s) => net.names[net.name[s >> 1]], isRound = (s) => net.round && net.round[s >> 1];
  let i = 1, along = 0; const lens = st.map((s) => net.len[s >> 1]);
  while (i < st.length) {
    const p = st[i - 1], s = st[i], v = p & 1 ? net.from[p >> 1] : net.to[p >> 1];
    if (isRound(s) && !isRound(p)) { // a roundabout: count the ways out until ours
      let exit = 0, j = i; for (; j < st.length && isRound(st[j]); j++) { const q = st[j], u = q & 1 ? net.from[q >> 1] : net.to[q >> 1]; let any = false; for (let k = net.first[u]; k < net.first[u + 1]; k++) { const t = net.out[k]; if (!isRound(t) && open(t) && net.cls[t >> 1] <= 6) any = true; } if (any || (j + 1 < st.length && !isRound(st[j + 1]))) exit++; }
      if (j < st.length) { const a = deg((net.leave[st[j]] - headOf(p)) & 255); out.push({ type: 'roundabout', exit, at: i, angle: a, side: a < 0 ? 'left' : 'right', street: street(st[j]) }); i = j + 1; continue; } out.push({ type: 'roundabout', exit: Math.max(1, exit), at: i, angle: 0, street: '' }); break; }
    // a very short piece in the middle of a junction: one turn, not two
    let j = i, inn = headOf(p); if (i + 1 < st.length && lens[i] < 22 && !isRound(st[i + 1])) { const a1 = deg((net.leave[s] - inn) & 255), a2 = deg((net.leave[st[i + 1]] - headOf(s)) & 255); if (Math.abs(a1) > 25 && Math.abs(a2) > 25 && Math.sign(a1) === Math.sign(a2)) j = i + 1; }
    const to = st[j]; let a = 0; if (j > i) { a = deg((net.leave[s] - inn) & 255) + deg((net.leave[to] - headOf(s)) & 255); } else a = deg((net.leave[to] - inn) & 255);
    const e = to >> 1, pe = p >> 1, cp = net.cls[pe], cn = net.cls[e], m = Math.abs(a); let others = []; for (let k = net.first[v]; k < net.first[v + 1]; k++) { const t = net.out[k]; if (t === s || t === (p ^ 1) || !open(t)) continue; others.push({ a: deg((net.leave[t] - inn) & 255), c: net.cls[t >> 1], ramp: net.flags[t >> 1] & F.ramp }); }
    const ramp = net.flags[e] & F.ramp, was = net.flags[pe] & F.ramp, sameName = !!street(p) && street(p) === street(to); let roads = 0; for (let k = net.first[v]; k < net.first[v + 1]; k++) if (net.cls[net.out[k] >> 1] <= 7) roads++;
    if (j > i) { const u = s & 1 ? net.from[s >> 1] : net.to[s >> 1]; roads = 0; for (let k = net.first[u]; k < net.first[u + 1]; k++) if (net.cls[net.out[k] >> 1] <= 7) roads++; roads = Math.max(3, roads); }
    let type = null; const rivals = others.filter((o) => Math.abs(o.a) < 60 && Math.abs(o.a - a) < 60 && o.c <= Math.max(cn, cp, 4) && (o.c < 6 || cn === 6)), nearer = rivals.some((o) => Math.abs(o.a) < m - 8);
    if (m > 165) type = 'uturn';
    else if (roads < 3 && j === i) type = null;
    else if (ramp && !was && others.some((o) => !o.ramp && o.c <= cp && Math.abs(o.a) < 60)) type = 'ramp';
    else if (m < 45) {
      if (!rivals.length) type = m > 28 && cn !== cp && !sameName && others.length ? 'slight' : null;
      else if (sameName && cn <= cp && !nearer) type = null;          // the same road goes on
      else if (cn < Math.min(...rivals.map((o) => o.c)) && m < 20 && cn <= cp) type = null; // the bigger road goes straight on
      else if (nearer || m >= 12 || rivals.some((o) => Math.abs(o.a) < 25)) type = nearer && m >= 25 ? 'slight' : 'keep';
    } else if (m < 140) { const small = others.every((o) => o.c >= 6 && cn < 6); type = small && sameName && m < 75 ? null : 'turn'; } else type = 'sharp';
    if (type) { const fork = type === 'keep' ? (rivals.reduce((q, o) => q + Math.sign(o.a - a), 0) > 0 ? 'left' : 'right') : a < 0 ? 'left' : 'right'; out.push({ type, side: fork, angle: a, at: j, street: street(to), sameName }); }
    i = j + 1;
  }
  out.push({ type: 'arrive', at: st.length }); void along; return out;
}
const say = (n) => { const [name, ref] = (n || '').split('|'); return name || ref || ''; };
export function words(s) { const on = say(s.street) ? ` onto ${say(s.street)}` : ''; const nth = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th']; switch (s.type) { case 'start': return say(s.street) ? `Start on ${say(s.street)}.` : 'Start.'; case 'arrive': return 'You have arrived.'; case 'uturn': return `Make a U-turn${on}.`; case 'roundabout': return `At the roundabout, take the ${nth[s.exit] || s.exit + 'th'} exit${on}.`; case 'keep': return `Keep ${s.side}${on}.`; case 'ramp': return `Take the ramp on the ${s.side}${on}.`; case 'slight': return `Bear ${s.side}${on}.`; case 'sharp': return `Turn sharp ${s.side}${on}.`; default: return `Turn ${s.side}${on}.`; } }
