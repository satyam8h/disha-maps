// The measuring itself. Runs in a worker of its own, as it would in Disha (or in the page with ?main, for the test).
import { GraphMaker, F } from './roadgraph.js';
import { Net, costs, route, lonOf, latOf } from './net.js';
import { nameRoads, stepsOf, words } from './steps.js';

const F1 = F.oneway;
/** The rules on a network: closed roads, roundabouts, forbidden turns. */
function apply(net, rules) {
  const at = (x, y, r = 2.4) => { let best = -1, bd = r; for (let cx = Math.floor(x - r) >> 9; cx <= Math.floor(x + r) >> 9; cx++) for (let cy = Math.floor(y - r) >> 9; cy <= Math.floor(y + r) >> 9; cy++) for (const e of net.squares.get(cx * 262144 + cy) || []) { if (net.cls[e] > 7) continue; const h = net._on(e, x, y); if (h.d < bd) { bd = h.d; best = e; } } return best; };
  net.shut = new Uint8Array(net.E); net.round = new Uint8Array(net.E); net.circle = new Int8Array(net.E);
  for (const [x, y, k] of rules.closed) { const e = at(x, y); if (e >= 0) net.shut[e] |= k; }
  for (const [x, y] of rules.round) { const e = at(x, y); if (e >= 0) net.round[e] = 1; }
  const node = new Map(), want = new Set(); for (const r of rules.turns) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) want.add(((Math.round(r.x) >> 3) + a) * 1e8 + (Math.round(r.y) >> 3) + b);
  for (let v = 0; v < net.N; v++) { const k = (net.nx[v] >> 3) * 1e8 + (net.ny[v] >> 3); if (!want.has(k)) continue; if (!node.has(k)) node.set(k, []); node.get(k).push(v); }
  net.ban = new Map(); net.hasBan = new Uint8Array(2 * net.E); const near = (p, q) => { const d = Math.abs(p - q) & 255; return Math.min(d, 256 - d); };
  for (const r of rules.turns) { let v = -1, bd = 3; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const n of node.get(((Math.round(r.x) >> 3) + a) * 1e8 + (Math.round(r.y) >> 3) + b) || []) { const d = Math.hypot(net.nx[n] - r.x, net.ny[n] - r.y); if (d < bd) { bd = d; v = n; } } if (v < 0) continue;
    const outs = []; for (let i = net.first[v]; i < net.first[v + 1]; i++) outs.push(net.out[i]); const pick = (dirs) => { const l = []; for (const d of dirs) { let b = null, m = 10; for (const s of outs) if (net.cls[s >> 1] <= 7 && near(net.leave[s], d) < m) { m = near(net.leave[s], d); b = s; } if (b !== null) l.push(b); } return l; }, A = pick(r.a), B = pick(r.b); if (!A.length || !B.length) continue;
    for (const a of A) { const inn = a ^ 1, bad = r.only ? outs.filter((s) => !B.includes(s) && s !== a) : B; net.hasBan[inn] = 1; net.ban.set(inn, [...(net.ban.get(inn) || []), ...bad.filter((s) => s !== a || r.u).map((s) => [s, r.notMoto])]); } }
  for (let e = 0; e < net.E; e++) if (net.round[e] && !(net.flags[e] & F1)) { const seen = new Set(), q = [e]; while (q.length && seen.size < 60) { const k = q.pop(); if (seen.has(k)) continue; seen.add(k); for (const v of [net.from[k], net.to[k]]) for (let i = net.first[v]; i < net.first[v + 1]; i++) if (net.round[net.out[i] >> 1]) q.push(net.out[i] >> 1); } let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const k of seen) for (const p of net.points(2 * k)) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, P = net.points(2 * e); let s = 0; for (let i = 0; i + 1 < P.length; i++) s += (P[i][0] - cx) * (P[i + 1][1] - cy) - (P[i + 1][0] - cx) * (P[i][1] - cy); net.circle[e] = s > 0 ? 1 : -1; }
}
const bytesOf = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url} did not load (${r.status})`); return new Uint8Array(await r.arrayBuffer()); };
const unzip = async (b) => (b[0] === 31 && b[1] === 139 ? new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) : b);
const base = new URL('./', import.meta.url), nets = {};
const med = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/** One city: put its tiles in the phone's storage, then do what Disha would do without internet. */
export async function measure(place, tell = () => {}) {
  tell('load'); const [pack, info] = await Promise.all([bytesOf(new URL(`${place}.bin`, base)).then(unzip), fetch(new URL(`${place}.json`, base)).then((r) => r.json())]);
  tell('store'); const name = `speed-test-${place}`, dv = new DataView(pack.buffer, pack.byteOffset), list = []; let p = 0, store = null; const kept = [];
  while (p < pack.length) { const x = dv.getUint32(p, true), y = dv.getUint32(p + 4, true), n = dv.getUint32(p + 8, true); p += 12; list.push([x, y, p, n]); p += n; }
  // as heavy as the real tiles, which also hold the buildings, the names and the rest: one more layer, of noise
  const pad = Math.max(0, info.pad), noise = new Uint8Array(pad); for (let i = 0; i < pad; i += 65536) crypto.getRandomValues(noise.subarray(i, Math.min(pad, i + 65536)));
  const whole = (at, n) => { const head = [26]; let v = pad; while (v > 127) { head.push((v & 127) | 128); v >>>= 7; } head.push(v); if (pad > 20) { noise[0] = 10; noise[1] = 3; noise[2] = noise[3] = noise[4] = 120; noise[5] = 18; const r = pad - 9; noise[6] = (r & 127) | 128; noise[7] = ((r >> 7) & 127) | 128; noise[8] = (r >> 14) & 127; } const b = new Uint8Array(head.length + pad + n); b.set(head); b.set(noise, head.length); b.set(pack.subarray(at, at + n), head.length + pad); return b; };
  try { await caches.delete(name); store = await caches.open(name); for (let i = 0; i < list.length; i += 24) await Promise.all(list.slice(i, i + 24).map(([x, y, at, n]) => store.put(`https://disha.invalid/${x}/${y}`, new Response(whole(at, n))))); } catch { store = null; }
  if (!store) for (const [x, y, at, n] of list) kept.push([x, y, whole(at, n)]);
  tell('read'); const t0 = performance.now(); let tiles = kept;
  if (store) { tiles = []; let i = 0; await Promise.all(Array.from({ length: 16 }, async () => { while (i < list.length) { const [x, y] = list[i++], r = await store.match(`https://disha.invalid/${x}/${y}`); tiles.push([x, y, new Uint8Array(await r.arrayBuffer())]); } })); }
  const t1 = performance.now(); tell('build'); const maker = new GraphMaker(); for (const [x, y, b] of tiles) maker.addTile(b, x, y); const net = new Net(maker.finish()); const t2 = performance.now(); apply(net, info.rules); nameRoads(net, tiles); const t3 = performance.now();
  tell('routes'); const w = costs(net, { mode: 'drive', state: info.state }), times = [], first = performance.now(); let km = 0, found = 0, t4 = 0; for (const [a, b] of info.trips) { const s = performance.now(), r = route(net, w, a, b); if (r) { stepsOf(net, w, r).map(words); found++; km += r.dist / 1000; } times.push(performance.now() - s); if (!t4) t4 = performance.now(); }
  if (store) await caches.delete(name); nets[place] = { net, w };
  return { place, tiles: list.length, roads: net.E, read: t1 - t0, build: t2 - t1, names: t3 - t2, first: t4 - first, typical: med(times, 0.5), slow: med(times, 0.9), most: Math.max(...times), found, trips: times.length, km: km / Math.max(1, found) };
}
/** The main roads, to draw. */
export function drawing(place) { const { net } = nets[place], out = [], lines = []; for (let e = 0; e < net.E; e++) { const c = net.cls[e]; if (c > 5 || (c === 5 && net.len[e] < 60)) continue; lines.push(out.length, c); for (const q of net.points(2 * e)) out.push(q[0], q[1]); } return { xy: Float64Array.from(out), lines: Int32Array.from(lines) }; }
export function find(place, from, to) { const { net, w } = nets[place], a = [lonOf(from[0]), latOf(from[1])], b = [lonOf(to[0]), latOf(to[1])], t = performance.now(), r = route(net, w, a, b); const steps = r ? stepsOf(net, w, r).map(words) : []; const ms = performance.now() - t; return r ? { ms, km: r.dist / 1000, min: r.sec / 60, line: Float64Array.from(r.line.flat()), steps } : { ms, line: null }; }
export const drop = (place) => { delete nets[place]; };

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = async ({ data: { id, what, args } }) => { try { const r = await ({ measure: (p) => measure(p, (stage) => postMessage({ id, stage })), drawing, find, drop })[what](...args); postMessage({ id, r }); } catch (e) { postMessage({ id, error: String(e?.message || e) }); } };
