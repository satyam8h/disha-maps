// Turns, names and the words for a way found on the phone.
import { F } from './roadgraph.js'; import { layer } from './mvt.js';
const SIZE = 4096;
/** Which road carries which name: the name lines lie on top of the roads. */
export function nameRoads(net, tiles) {
  const names = [''], no = new Map([['', 0]]), of = net.name = new Uint32Array(net.E), dist = new Float32Array(net.E).fill(9); const idx = (s) => { let i = no.get(s); if (i === undefined) { i = names.length; names.push(s); no.set(s, i); } return i; };
  const CLS = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, minor: 5, service: 6, track: 7 };
  // the middle of each road, by square of 128 units
  const mx = new Int32Array(net.E), my = new Int32Array(net.E); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let e = 0; e < net.E; e++) { if (net.cls[e] > 7) continue; const a = net.from[e], z = net.to[e], s = net.shape[e], t = net.shape[e + 1]; let half = 0, x = net.nx[a], y = net.ny[a]; for (let i = s; i <= t; i++) { const px = i < t ? net.px[i] : net.nx[z], py = i < t ? net.py[i] : net.ny[z]; half += Math.hypot(px - x, py - y); x = px; y = py; } half /= 2; x = net.nx[a]; y = net.ny[a]; for (let i = s; i <= t; i++) { const px = i < t ? net.px[i] : net.nx[z], py = i < t ? net.py[i] : net.ny[z], L = Math.hypot(px - x, py - y); if (half <= L && L) { x += ((px - x) * half) / L; y += ((py - y) * half) / L; break; } half -= L; x = px; y = py; } mx[e] = Math.round(x); my[e] = Math.round(y); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const cx0 = Math.floor(x0) >> 7, cy0 = Math.floor(y0) >> 7, W = (Math.ceil(x1) >> 7) - cx0 + 1, H = (Math.ceil(y1) >> 7) - cy0 + 1, head = new Int32Array(Math.max(1, W * H)).fill(-1), next = new Int32Array(net.E); for (let e = 0; e < net.E; e++) if (net.cls[e] <= 7) { const c = ((my[e] >> 7) - cy0) * W + (mx[e] >> 7) - cx0; next[e] = head[c]; head[c] = e; }
  for (const [tx, ty, b] of tiles) { const l = layer(b, 'transportation_name'); if (!l) continue; for (const f of l.features) { const t = f.tags, c = CLS[t.class]; if (c === undefined || (!t.name && !t.ref)) continue; const ref = t.ref || '', id = idx((t['name:latin'] || t.name || '') + (ref ? `|${ref}` : ''));
    for (const L of f.lines) for (let i = 0; i + 1 < L.length; i++) { const x0 = tx * SIZE + L[i][0], y0 = ty * SIZE + L[i][1], x1 = tx * SIZE + L[i + 1][0], y1 = ty * SIZE + L[i + 1][1], dx = x1 - x0, dy = y1 - y0, LL = dx * dx + dy * dy; if (!LL) continue;
      for (let cx = Math.max(cx0, Math.floor(Math.min(x0, x1) - 3) >> 7); cx <= Math.min(cx0 + W - 1, Math.floor(Math.max(x0, x1) + 3) >> 7); cx++) for (let cy = Math.max(cy0, Math.floor(Math.min(y0, y1) - 3) >> 7); cy <= Math.min(cy0 + H - 1, Math.floor(Math.max(y0, y1) + 3) >> 7); cy++) for (let e = head[(cy - cy0) * W + cx - cx0]; e >= 0; e = next[e]) { if (net.cls[e] !== c) continue; const px = mx[e] - x0, py = my[e] - y0, q = Math.max(0, Math.min(1, (px * dx + py * dy) / LL)), d = Math.hypot(q * dx - px, q * dy - py); if (d < 2.6 && d < dist[e]) { dist[e] = d; of[e] = id; } } } } }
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
