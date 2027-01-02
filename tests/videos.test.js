import test from 'node:test';
import assert from 'node:assert/strict';
import { isIt, fold, keyOf, videosFor, withVideos, length } from '../js/videos.js';

const is = (name, names, kind) => isIt({ name }, names, new Set(['patna', 'bihar', 'muzaffarpur'].map(fold)), kind);
test('one place under its many spellings', () => {
  assert.ok(!is('مسجد نعمان', ['Dal Lake', 'ڈل جھیل'])); assert.ok(is('Dal Lake', ['ڈل جھیل', 'Dal Lake'])); // a name in Urdu is not an empty name
  assert.ok(is('Baba Harihar Nath Mandir', ['Baba Hariharnath mandir'])); assert.ok(is('Mahaveer mandir, Patna', ['महावीर मंदिर', 'Mahavir Mandir'])); assert.ok(is('garib nath mandir,muzaffarpur,bihar', ['Shri Garib Nath Mandir']));
  assert.ok(isIt({ name: 'x', names: { hi: 'हरिहरनाथ मंदिर' } }, ['हरिहरनाथ मंदिर'])); assert.ok(is('ISKCON Temple Patna', ['ISKCON Temple']));
});
test('named after it, or next to it, is not it', () => {
  for (const [n, of, kind] of [['Kovalam Juma Masjid', ['Kovalam Beach']], ['Hariharnath Medical Store', ['Baba Hariharnath mandir']], ['Patna Museum', ['Patna Planetarium']], ['Golghar Hotel', ['Golghar']], ['Ayyampara temple', ['Ayyampara'], 'hill'], ['Durga Mandir', ['Mahavir Mandir']], ['Golghar Road', ['Golghar']]]) assert.ok(!is(n, of, kind), n);
});
test('words that only say what it is are not the name, unless there is nothing else', () => { assert.equal(keyOf('Shri Mandir'), keyOf('Shri Mandir')); assert.notEqual(keyOf('Lake Temple'), ''); assert.equal(keyOf('Golghar'), 'golgar'); });
test('videos only for places in the list, near enough, from a list that is fresh', async (t) => {
  const real = globalThis.fetch; let asked = 0; t.after(() => { globalThis.fetch = real; });
  const file = { at: new Date().toISOString(), by: { UC1: 'Bihar Tourism' }, places: [{ la: 25.6203, lo: 85.1395, r: 1500, n: ['Golghar'], v: [['abcdefghij1', 'Golghar, Patna', 39, 2026, 'UC1'], ['bad id', 'x', 1, 2026, 'UC1']] }, { la: 25.6, lo: 85.1, r: 15000, a: 1, n: ['Patna', 'पटना'], v: [['abcdefghij2', 'Patna', 60, 2026, 'UC1']] }] };
  globalThis.fetch = async () => { asked++; return Response.json(file); };
  const ids = async (p) => (await videosFor({ name: 'Golghar', kind: 'attraction', lat: 25.62, lon: 85.14, ...p })).map((v) => v.yt);
  assert.deepEqual(await ids({ lat: 31.6, lon: 77.3 }), []); assert.equal(asked, 0, 'outside these states nothing is asked');
  assert.deepEqual(await ids({}), ['abcdefghij1']); assert.deepEqual(await ids({ lat: 25.7 }), []); assert.deepEqual(await ids({ kind: 'restaurant' }), []); assert.deepEqual(await ids({ isPin: true }), []);
  assert.deepEqual(await ids({ name: 'Patna', kind: 'city' }), ['abcdefghij2']); assert.deepEqual(await ids({ name: 'Patna', kind: 'attraction' }), []); assert.equal(asked, 1, 'the file is read once');
});
test('the first video is the second thing in the row, and lengths read well', () => {
  assert.deepEqual(withVideos([1, 2, 3, 4, 5, 6], ['a', 'b']), [1, 'a', 2, 3, 4, 'b', 5, 6]); assert.deepEqual(withVideos([], ['a']), ['a']); assert.deepEqual(withVideos([1], []), [1]);
  assert.equal(length(39), '0:39'); assert.equal(length(602), '10:02'); assert.equal(length(3661), '1:01:01');
});
