import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOpeningHours, openStatus, weeklyTable, weeksNote } from '../js/openinghours.js';

const norm = (s) => s.replace(/\s/g, ' ');
const d = (day, h, m = 0) => new Date(2026, 11, day, h, m); // 9 Dec 2026 is a Wednesday
const st = (str, when) => { const r = openStatus(parseOpeningHours(str), when, 'en-US'); return { ...r, text: norm(r.text) }; };

test('weekday ranges with an override', () => {
  const s = 'Mo-Fr 09:00-17:00; Sa 10:00-14:00';
  assert.deepEqual(st(s, d(9, 12)).text, 'Open · Closes 5:00 PM');
  assert.equal(st(s, d(9, 12)).state, 'open');
  assert.equal(st(s, d(9, 18)).text, 'Closed · Opens 9:00 AM tomorrow');
  assert.equal(st(s, d(13, 12)).text, 'Closed · Opens 9:00 AM tomorrow'); // Sunday noon -> Monday
  assert.equal(st(s, d(12, 9, 30)).state, 'closed'); // Saturday before 10
  assert.equal(st(s, d(12, 11)).state, 'open');
});

test('closing soon within the hour', () => {
  const r = st('Mo-Su 09:00-17:00', d(9, 16, 30));
  assert.equal(r.soon, true);
  assert.equal(r.text, 'Closing soon · 5:00 PM');
});

test('split shifts and "off" overrides', () => {
  const s = 'Mo-Su 09:00-12:00,14:00-18:00; Tu off';
  assert.equal(st(s, d(9, 13)).text, 'Closed · Opens 2:00 PM');
  assert.equal(st(s, d(8, 11)).state, 'closed'); // Tuesday is off
  assert.equal(st(s, d(8, 11)).text, 'Closed · Opens 9:00 AM tomorrow');
});

test('overnight spans carry into the next morning', () => {
  const s = 'Mo-Su 18:00-02:00';
  const r = st(s, d(9, 0, 30)); // 00:30 Wednesday, still inside Tuesday's shift
  assert.equal(r.state, 'open');
  assert.equal(r.text, 'Open · Closes 2:00 AM');
  assert.equal(st(s, d(9, 1, 30)).text, 'Closing soon · 2:00 AM');
  assert.equal(st(s, d(9, 12)).text, 'Closed · Opens 6:00 PM');
});

test('24/7 and 24 hour weeks', () => {
  assert.equal(st('24/7', d(9, 3)).text, 'Open 24 hours');
  assert.equal(st('Mo-Su 00:00-24:00', d(9, 3)).text, 'Open 24 hours');
});

test('PH rules are ignored, comments are stripped, case is forgiven', () => {
  const p = parseOpeningHours('Mo-Fr 08:00-20:00; PH off; Sa,Su 09:00-13:00 "call ahead"');
  assert.equal(p.ok, true);
  assert.equal(openStatus(p, d(13, 10), 'en-US').state, 'open');
});

test('wrapping weekday ranges (Fr-Mo)', () => {
  const p = parseOpeningHours('Fr-Mo 10:00-22:00');
  assert.equal(p.days[4].length, 1); assert.equal(p.days[5].length, 1);
  assert.equal(p.days[6].length, 1); assert.equal(p.days[0].length, 1);
  assert.equal(p.days[1].length, 0);
});

test('things we cannot read safely are reported, not guessed', () => {
  assert.equal(parseOpeningHours('Mo-Fr 09:00-17:00; Dec 25 off').ok, false);
  assert.equal(parseOpeningHours('sunrise-sunset').ok, false);
  assert.equal(parseOpeningHours('by appointment').ok, false);
  assert.equal(parseOpeningHours('').ok, false);
  assert.equal(openStatus(parseOpeningHours('nonsense')).state, 'unknown');
});

test('weekly table', () => {
  const rows = weeklyTable(parseOpeningHours('Mo-Fr 09:00-17:00'), d(9, 12), 'en-US');
  assert.equal(rows.length, 7);
  assert.equal(rows[0].day, 'Monday');
  assert.equal(norm(rows[0].text), '9:00 AM – 5:00 PM');
  assert.equal(rows[2].today, true);
  assert.equal(rows[6].text, 'Closed');
});

test('the second and fourth Saturday: banks in India', () => {
  const p = parseOpeningHours('Mo-Sa 09:30-15:00; Sa[2,4] off'), at = (d, h = 11) => openStatus(p, new Date(2026, 11, d, h), 'en-IN').state;
  assert.ok(p.ok);
  assert.deepEqual([5, 12, 19, 26].map((d) => at(d)), ['open', 'closed', 'open', 'closed']);
  assert.match(openStatus(p, new Date(2026, 11, 25, 20), 'en-IN').text, /Mon/); // Friday evening: not "tomorrow"
  assert.equal(weeklyTable(p, new Date(2026, 11, 9, 11), 'en-IN')[5].text, 'Closed');
  assert.notEqual(weeklyTable(p, new Date(2026, 11, 14, 11), 'en-IN')[5].text, 'Closed');
  assert.match(weeksNote(p), /2nd and 4th Saturday/);
  assert.equal(weeksNote(parseOpeningHours('Mo-Sa 09:30-15:00')), '');
});

test('the first, third and last of a month', () => {
  const p = parseOpeningHours('Mo-Fr 10:00-16:00; Sa[1,3-5] 10:00-14:00; Su[-1] 10:00-12:00');
  const at = (d) => openStatus(p, new Date(2026, 11, d, 11), 'en-IN').state;
  assert.deepEqual([5, 12, 19, 26, 20, 27].map(at), ['open', 'closed', 'open', 'open', 'closed', 'open']);
  assert.match(weeksNote(p), /Not the same/);
  assert.equal(parseOpeningHours('Mo-Sa 09:00-15:00; Sa[2,4] sunrise-12:00').ok, false);
});
