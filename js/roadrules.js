// What the map tiles do not say about the roads of India: offline/roads.json, 0.4 MB for the whole country.
// tools/offline/roads.mjs makes it. Closed roads, things in the middle of the road, roundabouts and
// forbidden turns are put on a road network (js/roadnet.js) by their place; speeds are looked up by state.
// Without this file a way can still be found, only not as good.

import { DRIVABLE, F, xOf, yOf } from './roadnet.js';

const apart = (p, q) => { const d = Math.abs(p - q) & 255; return Math.min(d, 256 - d); };

/** Numbers as tools/offline/roads.mjs packs them. */
class Packed {
  constructor(text) { this.b = Uint8Array.from(atob(text || ''), (c) => c.charCodeAt(0)); this.p = 0; }
  get more() { return this.p < this.b.length; }
  byte() { return this.b[this.p++]; }
  number() { let v = 0, m = 1, x; do { x = this.b[this.p++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v % 2 ? -(v + 1) / 2 : v / 2; }
}

/** calls use(kind, [[x, y], ...]) for every line that begins near the box */
function eachLine(text, [x0, y0, x1, y1], use) {
  const r = new Packed(text), far = 8192; // (a line may begin up to 4 km away)
  let x = 0, y = 0;
  while (r.more) {
    x += r.number(); y += r.number();
    const kind = r.byte(), n = r.number(), line = [[x, y]];
    for (let i = 1; i < n; i++) line.push([line[i - 1][0] + r.number(), line[i - 1][1] + r.number()]);
    if (x > x0 - far && x < x1 + far && y > y0 - far && y < y1 + far) use(kind, line);
  }
}

export function applyRules(net, data) {
  if (data?.v !== 1 || !net.E) return net;
  const [x0, y0, x1, y1] = net.box, inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  /** The roads under a line, that run the way it does (or straight against it). */
  const under = (line, use) => {
    for (let i = 1; i < line.length; i++) net.onLine(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1], 4.2, (e, d, bearing) => {
      const own = net.spotOn(e, net.mid.mx[e], net.mid.my[e]).bearing, off = apart(own, bearing);
      if (off < 26 || off > 102) use(e, off < 26);
    });
  };
  eachLine(data.closed, net.box, (kind, line) => under(line, (e) => { net.shut[e] |= kind; }));
  // Roundabouts are often not marked as one way in the tiles. They are driven the way they are drawn.
  eachLine(data.round, net.box, (kind, line) => under(line, (e, along) => { net.round[e] = 1; if (!(net.flags[e] & F.oneway)) net.turned[e] = along ? 1 : -1; }));
  const r = new Packed(data.blocked);
  let x = 0, y = 0;
  while (r.more) {
    x += r.number(); y += r.number();
    const kind = r.byte();
    if (inside(x, y)) for (const e of net.within(x - 3, y - 3, x + 3, y + 3)) if (net.cls[e] <= DRIVABLE) { const s = net.spotOn(e, x, y); if (s.d < 2.4 && s.t > 0.001 && s.t < 0.999) net.bar[e] |= kind; }
  }
  applyTurns(net, data);
  return net;
}

/** Forbidden turns, for those who arrive on road number `least` or higher. */
export function applyTurns(net, data, least = 0) {
  if (data?.v !== 1 || !net.E) return;
  const [x0, y0, x1, y1] = net.box, r = new Packed(data.turns);
  let x = 0, y = 0;
  while (r.more) {
    x += r.number(); y += r.number();
    const kind = r.byte(), a = Array.from({ length: r.byte() }, () => r.byte()), b = Array.from({ length: r.byte() }, () => r.byte());
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    let v = -1, near = 3;
    for (const e of net.within(x - 3, y - 3, x + 3, y + 3)) for (const w of [net.from[e], net.to[e]]) { const d = Math.hypot(net.nx[w] - x, net.ny[w] - y); if (d < near) { near = d; v = w; } }
    if (v < 0) continue;
    const runs = [...net.out.subarray(net.first[v], net.first[v + 1])].filter((s) => net.cls[s >> 1] <= DRIVABLE);
    // (a road that lies right on the edge between two tiles is there twice)
    const which = (bearings) => bearings.flatMap((k) => { const best = runs.reduce((m, s) => Math.min(m, apart(net.leave[s], k)), 10); return best < 10 ? runs.filter((s) => apart(net.leave[s], k) === best) : []; });
    const from = which(a).filter((s) => s >> 1 >= least), to = which(b);
    if (!to.length) continue;
    for (const s of from) { // (s leaves here; whoever arrives on that road takes it the other way: s ^ 1)
      const bad = (kind & 1 ? runs.filter((t) => !to.includes(t) && t !== s) : to.filter((t) => t !== s || kind & 64)).map((t) => [t, !!(kind & 2)]);
      net.ban.set(s ^ 1, [...(net.ban.get(s ^ 1) || []), ...bad]);
    }
  }
}

/** Usual speeds in km/h around a place, from the state of the nearest town: [country, suburb, town], see tools/offline/roads.mjs. */
export function speedsAt(data, lon, lat) {
  if (data?.v !== 1) return null;
  const x = xOf(lon) / 4096, y = yOf(lat) / 4096;
  let best = Infinity, state = 'IN';
  for (const [code, towns] of Object.entries(data.towns)) for (const [tx, ty] of towns) { const d = (tx - x) ** 2 + (ty - y) ** 2; if (d < best) { best = d; state = code; } }
  return data.speeds.IN.map((zone, z) => zone.map((v, i) => (best < 250 ** 2 && data.speeds[state][z][i]) || v)); // (a tile is about 2 km wide)
}

export const inIndia = (data, lon, lat) => { const [w, s, e, n] = data?.box || [68, 6, 97.5, 37.2]; return lon >= w && lon <= e && lat >= s && lat <= n; };
