import test from 'node:test';
import assert from 'node:assert/strict';
import { readPiece, alertsIn, mergeDirections, ageOf, piecesAlong, onWay, Closures, WayWatch, spokenClosure } from '../js/closures.js';

// a tiny vector tile, written by hand
const vi = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } return [...o, n]; };
const part = (f, b) => [...vi(f * 8 + 2), ...vi(b.length), ...b];
const str = (s) => [...new TextEncoder().encode(s)];
const zz = (n) => (n < 0 ? -n * 2 - 1 : n * 2);
function tile(feats) {
  const keys = [], vals = [], F = feats.map(({ tags, pts }) => {
    const t = Object.entries(tags).flatMap(([k, v]) => { if (!keys.includes(k)) keys.push(k); vals.push(v); return [keys.indexOf(k), vals.length - 1]; });
    let x = 0, y = 0;
    const g = pts.flatMap(([a, b], i) => { const d = [...vi(zz(a - x)), ...vi(zz(b - y))]; x = a; y = b; return i === 0 ? [9, ...d] : i === 1 ? [...vi((pts.length - 1) * 8 + 2), ...d] : d; });
    return part(2, [...part(2, t.flatMap(vi)), 24, 2, ...part(4, g)]);
  });
  return new Uint8Array(part(3, [...part(1, str('Traffic incidents flow')), ...F.flat(), ...keys.flatMap((k) => part(3, str(k))), ...vals.flatMap((v) => part(4, typeof v === 'string' ? part(1, str(v)) : [40, ...vi(v)])), 40, ...vi(4096), 120, 2]));
}
const A = (id, line, kind = 'closed') => ({ id, kind, lines: [line], words: '', until: null });
const way = [[85.1, 25.6], [85.11, 25.6], [85.12, 25.6]]; // going east, about 2 km

test('closures: reads a map piece; jams and points are left out; positions are right', () => {
  const b = tile([{ tags: { id: 'a', icon_category: 8, description: 'Closed', end_date: '2027-01-06T23:59:59Z' }, pts: [[0, 0], [2048, 2048]] }, { tags: { id: 'j', icon_category: 6 }, pts: [[0, 0], [9, 9]] }, { tags: { id: 'a', icon_category: 8 }, pts: [[2048, 2048], [4096, 2048]] }]);
  const [a, ...rest] = alertsIn(readPiece(b, 1, 1, 0));
  assert.equal(rest.length, 0);
  assert.deepEqual([a.id, a.kind, a.words, a.lines.length, a.until], ['a', 'closed', 'Closed', 2, Date.parse('2027-01-06T23:59:59Z')]);
  assert.ok(Math.abs(a.lines[0][0][0]) < 1e-9 && Math.abs(a.lines[0][0][1] - 85.0511) < 1e-3);
  assert.ok(Math.abs(a.lines[0][1][0] - 90) < 1e-9 && Math.abs(a.lines[0][1][1] - 66.5133) < 1e-3);
  assert.deepEqual(readPiece(new Uint8Array(), 1, 0, 0), []);
  assert.throws(() => readPiece(new Uint8Array([26, 200]), 1, 0, 0));
});

test('closures: the two directions of a road become one; other kinds and other roads stay apart', () => {
  const there = [[85.1, 25.6], [85.102, 25.6]], back = [[85.102, 25.60005], [85.1, 25.60005]];
  const m = mergeDirections([A('1', there), A('2', back), A('3', back, 'works'), A('4', [[85.2, 25.6], [85.3, 25.6]])]);
  assert.deepEqual(m.map((a) => [a.ids, a.both]), [[['1', '2'], true], [['3'], false], [['4'], false]]);
});

test('closures: age, and when it is called old', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  assert.deepEqual(ageOf('2027-01-01T04:08:45Z', { now }), { days: 1, old: false });
  assert.deepEqual(ageOf('2026-06-18T11:32:00Z', { now }), { days: 198, old: true });
  assert.equal(ageOf('2026-06-18T11:32:00Z', { now, until: now + 1e9 }).old, false, 'a planned end that is still to come');
  assert.equal(ageOf(undefined, { now }), null);
  assert.equal(ageOf('2028-01-01T00:00:00Z', { now }), null);
});

test('closures: on the way only when the road is driven, in that direction', () => {
  const hit = onWay(way, [A('on', [[85.105, 25.60002], [85.107, 25.60002]])]);
  assert.equal(hit.length, 1);
  assert.ok(Math.abs(hit[0].from - 501) < 15 && Math.abs(hit[0].to - 702) < 15, JSON.stringify([hit[0].from, hit[0].to]));
  assert.deepEqual(onWay(way, [A('crosses', [[85.105, 25.599], [85.105, 25.601]])]), [], 'a closed road that is only crossed');
  assert.deepEqual(onWay(way, [A('other side', [[85.107, 25.6], [85.105, 25.6]])]), []);
  assert.deepEqual(onWay(way, [A('next street', [[85.105, 25.6005], [85.107, 25.6005]])]), []);
  const both = mergeDirections([A('w', [[85.107, 25.6], [85.105, 25.6]]), A('e', [[85.105, 25.6], [85.107, 25.6]])]);
  assert.equal(onWay(way, both).length, 1, 'closed both ways');
});

test('closures: the map pieces along a road, without gaps and never too many', () => {
  const p = piecesAlong([[85.1, 25.6], [77.2, 28.6]], 10, 100);
  for (let i = 1; i < p.length; i++) assert.ok(Math.abs(p[i][0] - p[i - 1][0]) + Math.abs(p[i][1] - p[i - 1][1]) <= 2);
  assert.ok(p.length > 20 && p.length < 50, String(p.length));
  assert.equal(piecesAlong([[85.1, 25.6], [77.2, 28.6]], 10, 12).length, 12);
});

test('closures: pieces are kept for a while; a refusal stops the asking; a fault is not "nothing closed"', async () => {
  let asked = 0, status = 200, now = 1e12;
  const c = new Closures({ tiles: 'https://r/{z}/{x}/{y}', detail: 'https://r/one/{id}', now: () => now, fetch: async () => { asked++; return new Response(status === 200 ? tile([]) : null, { status }); } });
  const box = [85.10, 25.58, 85.14, 25.62];
  assert.deepEqual(await c.inView(box, 13), []);
  const n = asked;
  await c.inView(box, 13);
  assert.equal(asked, n, 'kept');
  assert.ok(n >= 1 && n <= 4);
  await c.inView([60, 10, 95, 35], 11);
  assert.ok(asked - n <= 12, 'never a whole country');
  status = 429;
  assert.equal(await c.inView([10, 50, 10.02, 50.02], 13), null);
  const m = asked;
  assert.equal(await c.inView([20, 50, 20.02, 50.02], 13), null);
  assert.equal(await c.about('x-1'), null);
  assert.equal(asked, m, 'left alone');
  now += 16 * 60e3; status = 200;
  assert.deepEqual(await c.inView([20, 50, 20.02, 50.02], 13), []);
});

test('closures: on a drive, a closed road is said once and early, and road works near', async () => {
  const route = { coords: way, cum: [0, 1003, 2006] };
  const w = new WayWatch(route, { along: async () => [{ alert: { ids: ['c'], kind: 'closed' }, from: 1500, to: 1600 }, { alert: { ids: ['w'], kind: 'works' }, from: 900, to: 950 }] });
  await w.fill(0);
  await w.fill(0);
  assert.equal(w.list.length, 2);
  assert.equal(w.next(0, 12), null);
  const a = w.next(500, 12);
  assert.deepEqual([a.kind, a.dist, a.say], ['closed', 1000, true]);
  w.said(a);
  assert.equal(w.next(510, 12).say, false);
  assert.equal(w.next(700, 12).kind, 'works');
  assert.equal(w.next(1700, 12), null);
  const down = new WayWatch(route, { along: async () => null });
  await down.fill(0);
  assert.equal(down.known, 0, 'asked again later');
});

test('closures: what is said never claims to be sure', () => {
  assert.equal(spokenClosure({ kind: 'closed', dist: 1020 }, 'en-US'), 'The road may be closed in 1 kilometer.');
  assert.equal(spokenClosure({ kind: 'works', dist: 260 }, 'en-US'), 'Road works in 250 meters.');
  assert.equal(spokenClosure({ kind: 'closed', dist: 1990 }, 'hi-IN'), '2 किलोमीटर आगे सड़क बंद हो सकती है।');
  assert.equal(spokenClosure({ kind: 'closed', dist: 500 }, 'ta-IN'), null);
});
