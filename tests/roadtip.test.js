// Road tips and questions (js/roadtip.js): the link carries only a stretch of road, never anyone's
// start; Disha joins it to the reader's own start and checks the route uses it, in its direction.

import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, encodePolyline, cumulative, bearing, haversine, angleDiff } from '../js/geo.js';
import { parseValhalla } from '../js/routing.js';
import { parseLinkParams } from '../js/places.js';
import { translatorFor } from '../js/i18n.js';
import { planWithChoices, contains, LineIndex } from '../js/roadchoice.js';
import {
  formatTip, parseTip, tipLink, fitTipLink, askLink, tipPath, tipSummary, googleMapsLink, tipAge, tipChoice, ymd, fromYmd, LINK_MAX,
} from '../js/roadtip.js';

const O = { lat: 12.9716, lon: 77.5946 };
const at = (x, y) => { const p = destination(O.lat, O.lon, 90, x); const q = destination(p.lat, p.lon, 0, y); return [q.lon, q.lat]; };
const BASE = 'https://satyam8h.github.io/disha-maps/';

function road(corners) {
  const out = [corners[0]];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1], b = corners[i];
    const n = Math.max(1, Math.round(haversine(a[1], a[0], b[1], b[0]) / 25));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}
function trip(corners) {
  const shape = road(corners);
  const idxOf = (c) => shape.findIndex((p) => p[0] === c[0] && p[1] === c[1]);
  const maneuvers = corners.slice(0, -1).map((a, i) => {
    const b = corners[i + 1];
    let type = 1;
    if (i > 0) { const p = corners[i - 1]; const turn = angleDiff(bearing(p[1], p[0], a[1], a[0]), bearing(a[1], a[0], b[1], b[0])); type = Math.abs(turn) < 20 ? 8 : turn > 0 ? 10 : 15; }
    const len = haversine(a[1], a[0], b[1], b[0]) / 1000;
    return { type, instruction: `Piece ${i}.`, length: +len.toFixed(3), time: len * 100, begin_shape_index: idxOf(a), end_shape_index: idxOf(b) };
  });
  maneuvers.push({ type: 4, instruction: 'Arrived.', length: 0, time: 0, begin_shape_index: shape.length - 1, end_shape_index: shape.length - 1 });
  const length = cumulative(shape).at(-1) / 1000;
  return { summary: { time: length * 100, length: +length.toFixed(3) }, legs: [{ shape: encodePolyline(shape, 6), maneuvers }] };
}
const routeOf = (corners) => parseValhalla({ trip: trip(corners) })[0];

// The tip: the ring road round the market, driven east.
const A = at(1000, 0), B = at(2000, 0);
const RING_PART = [A, at(1000, 300), at(2000, 300), B];
const ringCoords = road(RING_PART);
const tipNow = () => ({ mode: 'drive', date: new Date(2026, 11, 20), extra: 240, path: tipPath(ringCoords) });

test('a tip survives the trip through a link, and damaged ones are refused', () => {
  const value = formatTip(tipNow());
  assert.match(value, /^1\.drive\.20261220\.240\.[A-Za-z0-9_-]+$/);
  const t = parseTip(value);
  assert.equal(t.mode, 'drive');
  assert.equal(ymd(t.date), '20261220');
  assert.equal(t.extra, 240);
  assert.ok(Math.abs(t.length - 1600) < 20);
  assert.equal(parseTip(value.replace('1.drive', '2.drive')), null);
  assert.equal(parseTip(value.replace('drive', 'rocket')), null);
  assert.equal(parseTip(value.replace('20261220', '20261340')), null, 'no 40th of a 13th month');
  assert.equal(parseTip(value.replace('.240.', '.9e9.')), null);
  assert.equal(parseTip(value.replace(/\.[^.]+$/, '.!!')), null);
  assert.equal(parseTip(`1.drive.20261220.0.${tipPath([at(0, 0), at(5, 0)])}`), null, 'a few metres is not a road');
  assert.equal(fromYmd('20260229'), null, '2026 has no 29 February');
  const back = parseTip(formatTip({ ...tipNow(), extra: -90 }));
  assert.equal(back.extra, -90);
  // nothing compared: the field is empty, and comes back as nothing rather than "the same time"
  const plain = formatTip({ ...tipNow(), extra: null });
  assert.match(plain, /^1\.drive\.20261220\.\./);
  assert.equal(parseTip(plain).extra, null);
});

test('a tip link holds the stretch and what the sender chose to add, and nothing about anyone’s start', () => {
  const venue = { lat: at(2050, 10)[1], lon: at(2050, 10)[0] };
  const url = tipLink({ tip: tipNow(), to: venue, name: 'Market Venue, Gate 2', note: 'Use Gate 2 after 6 pm.\u0007' }, BASE);
  const q = new URL(url).searchParams;
  assert.deepEqual([...q.keys()].sort(), ['name', 'note', 'tip', 'to']);
  const plan = parseLinkParams(new URL(url).search);
  assert.ok(plan.tip, url);
  assert.equal(plan.tip.name, 'Market Venue, Gate 2');
  assert.equal(plan.tip.note, 'Use Gate 2 after 6 pm.', 'control characters were kept');
  assert.ok(Math.abs(plan.tip.to.lat - venue.lat) < 1e-6);
  assert.equal(plan.route, undefined);
  // without a destination: no name either
  const bare = parseLinkParams(new URL(tipLink({ tip: tipNow(), name: 'ignored' }, BASE)).search).tip;
  assert.equal(bare.to, null);
  assert.equal(bare.name, '');
  // a long note is cut, not refused
  const long = parseLinkParams(new URL(tipLink({ tip: tipNow(), note: 'x'.repeat(500) }, BASE)).search).tip;
  assert.equal(long.note.length, 200);
  assert.ok(url.length < 1800, `${url.length} characters`);
});

test('a tip link stays short enough for the Android app, even with a long note in Hindi', () => {
  // a long winding road: 12 km of zig-zags
  const zig = road(Array.from({ length: 40 }, (_, i) => at(i * 300, (i % 2) * 250)));
  const note = 'गेट नंबर दो से अंदर आएँ, '.repeat(10).slice(0, 200).trim();
  const url = fitTipLink({ coords: zig, mode: 'moto', date: new Date(2026, 11, 20), extra: 60, to: { lat: 12.97, lon: 77.6 }, name: 'बहुत लंबे नाम वाला बाज़ार', note }, BASE);
  assert.ok(url, 'no link');
  const query = new URL(url).search;
  assert.ok(query.length <= LINK_MAX, `${query.length} characters`);
  const back = parseLinkParams(query).tip;
  assert.equal(back.note, note);
  assert.equal(back.mode, 'moto');
  assert.ok(Math.abs(back.length - cumulative(zig).at(-1)) < 300, 'the road changed too much');
  // with room to spare, the road is kept as finely as the plain link does
  const plain = fitTipLink({ coords: ringCoords, mode: 'drive', date: new Date(2026, 11, 20), extra: 0 }, BASE);
  assert.equal(new URL(plain).searchParams.get('tip').split('.')[4], tipPath(ringCoords));
  // too long to fit at all: no link rather than a broken one
  assert.equal(fitTipLink({ coords: zig, mode: 'drive', date: new Date(2026, 11, 20), extra: 0, to: { lat: 12.97, lon: 77.6 }, name: 'न'.repeat(80), note: 'न'.repeat(200) }, BASE), null);
});

test('a question link in Hindi keeps as much of the question as fits', () => {
  const question = 'मैं बाज़ार कैसे पहुँचूँ? '.repeat(12).slice(0, 200);
  const url = askLink({ mode: 'walk', to: { lat: 12.97, lon: 77.59 }, name: 'न'.repeat(80), question }, BASE);
  const query = new URL(url).search;
  assert.ok(query.length <= LINK_MAX, `${query.length} characters`);
  const back = parseLinkParams(query).ask;
  assert.ok(back.question.length > 20 && question.startsWith(back.question), back.question);
  assert.equal(back.mode, 'walk');
});

test('a question link holds the place and the question only', () => {
  const url = askLink({ mode: 'moto', to: { lat: 12.97, lon: 77.59 }, name: 'Cubbon Park', question: 'How do I get in from the north?' }, BASE);
  const q = new URL(url).searchParams;
  assert.deepEqual([...q.keys()].sort(), ['ask', 'mode', 'name', 'question', 'to']);
  const plan = parseLinkParams(new URL(url).search);
  assert.deepEqual(plan.ask, { mode: 'moto', to: { lat: 12.97, lon: 77.59 }, name: 'Cubbon Park', question: 'How do I get in from the north?' });
  assert.equal(parseLinkParams('?ask=1&to=999,1').ask, undefined);
  assert.equal(parseLinkParams('?ask=1').ask, undefined);
  // "question" does not clash with a search: ?q= still searches
  assert.equal(parseLinkParams(new URL(url).search).q, undefined);
});

test('Google Maps gets at most three points along the road, the right travel mode, and a short URL', () => {
  const url = googleMapsLink({ coords: ringCoords, to: { lat: at(2050, 10)[1], lon: at(2050, 10)[0] }, mode: 'moto' });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(u.searchParams.get('api'), '1');
  assert.equal(u.searchParams.get('travelmode'), 'two-wheeler');
  assert.equal(u.searchParams.get('origin'), null, 'the reader’s own location is the start');
  const wps = u.searchParams.get('waypoints').split('|');
  assert.equal(wps.length, 3);
  for (const w of wps) {
    const [lat, lon] = w.split(',').map(Number);
    assert.ok(new LineIndex(ringCoords).near(lon, lat, 5).length > 0, 'a waypoint off the road');
  }
  assert.ok(url.includes('%7C') && url.length < 2048);
  assert.equal(new URL(googleMapsLink({ coords: ringCoords, mode: 'walk' })).searchParams.get('waypoints').split('|').length, 2);
});

test('the message reads the same in English and Hindi, with the turns, the time as an estimate, and the note', async () => {
  const en = await translatorFor('en');
  const msg = tipSummary({ t: en, steps: ['Turn left onto Ring Road.', 'Turn right onto MG Road.'], length: 1600, extra: 240, mode: 'drive', date: new Date(2026, 11, 20), dateText: '20 Dec 2026', name: 'Market Venue', note: 'Use Gate 2.', fmt: (m) => `${(m / 1000).toFixed(1)} km` });
  assert.equal(msg, [
    'Road tip for getting to Market Venue: take this way for 1.6 km.',
    '1. Turn left onto Ring Road.',
    '2. Turn right onto MG Road.',
    'About 4 min longer than the usual way (estimate).',
    'For: Drive. Shared 20 Dec 2026.',
    'Note: Use Gate 2.',
  ].join('\n'));
  const bare = tipSummary({ t: en, steps: [], length: 300, mode: 'walk', date: new Date(2026, 11, 20), dateText: '20 Dec 2026', fmt: () => '300 m' });
  assert.equal(bare, 'Road tip: take this way for 300 m.\nFor: Walk. Shared 20 Dec 2026.', 'a time line with nothing compared');
  const hi = await translatorFor('hi');
  const hindi = tipSummary({ t: hi, steps: ['रिंग रोड पर बाएँ मुड़ें।'], length: 1600, extra: -120, mode: 'moto', date: new Date(2026, 11, 20), dateText: '20 दिस॰ 2026', note: 'गेट 2', fmt: () => '1.6 किमी' });
  assert.match(hindi, /^रास्ते की सलाह: 1\.6 किमी तक इसी रास्ते से जाएँ।\n1\. रिंग रोड पर बाएँ मुड़ें।\nसामान्य रास्ते से लगभग 2 मिनट कम \(अनुमान\)।\nकिसके लिए: दोपहिया।/);
  assert.ok(hindi.endsWith('नोट: गेट 2'));
});

test('an old tip is flagged by its age in days', () => {
  assert.equal(tipAge(new Date(2026, 11, 20), new Date(2026, 11, 20, 23, 0)), 0);
  assert.equal(tipAge(new Date(2026, 10, 1), new Date(2026, 11, 20)), 49);
  assert.equal(tipAge(new Date(2027, 0, 5), new Date(2026, 11, 20)), 0, 'a date ahead of the clock is not negative');
});

// A router that knows a feeder road from the reader's start to A, then either Main Road (through the
// market) or the ring road to B, and Main Road on to the end. Pins must lie on a road, heading its way.
function router(candidates) {
  return async ({ waypoints, mode }) => {
    const pins = waypoints.filter((w) => w.through);
    const fits = candidates.find((c) => {
      const idx = new LineIndex(road(c));
      return pins.every((p) => idx.near(p.lon, p.lat, 30).some((x) => !Number.isFinite(p.heading) || Math.abs(angleDiff(x.heading, p.heading)) <= 35));
    });
    if (!fits) { const e = new Error('no'); e.kind = 'noroute'; throw e; }
    return { routes: parseValhalla({ trip: trip(fits) }, { mode }), provider: 'valhalla', dropped: [] };
  };
}

test('a tip is joined to a reader starting somewhere else entirely', async () => {
  const start = at(-1500, 800), end = at(3000, 0);
  const viaMain = [start, at(0, 0), A, B, end];
  const viaRing = [start, at(0, 0), A, at(1000, 300), at(2000, 300), B, end];
  const tip = parseTip(formatTip(tipNow()));
  const res = await planWithChoices({ stops: [{ lat: start[1], lon: start[0] }, { lat: end[1], lon: end[0] }], mode: 'drive', options: {}, lang: 'en-US', routeFn: router([viaMain, viaRing]), base: routeOf(viaMain), choices: [tipChoice(tip)] });
  assert.equal(res.changed, true);
  assert.equal(contains(res.route, tip.coords), true);
});

test('a tip is never driven the wrong way: the other direction is reported, not used', async () => {
  const back = [at(3000, 0), B, A, at(0, 0)];
  const backRing = [at(3000, 0), B, at(2000, 300), at(1000, 300), A, at(0, 0)];
  const tip = parseTip(formatTip(tipNow()));
  const res = await planWithChoices({ stops: [{ lat: back[0][1], lon: back[0][0] }, { lat: back[3][1], lon: back[3][0] }], mode: 'drive', options: {}, lang: 'en-US', routeFn: router([back, backRing]), base: routeOf(back), choices: [tipChoice(tip)] });
  assert.equal(res.changed, false);
  assert.equal(res.failed.length, 1);
  assert.equal(contains(res.route, tip.coords), false);
});
