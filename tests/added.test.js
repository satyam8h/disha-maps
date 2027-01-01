// "Add a missing place" in the app: js/added.js and js/twins.js.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../js/config.js';
import { addPlace, addedBy, addedRows, askMine, becomeHelper, isHelper, hoursFor, sayHours, canSayHours, takeBack, reportPlace, send, forgetAdded, canAdd } from '../js/added.js';
import { findTwins, alike } from '../js/twins.js';
import { addedIn, findPlace, findNames, moreOf, forgetMorePlaces, isMoreId } from '../js/moreplaces.js';
import { getJSON, clearAll } from '../js/storage.js';
import { categoryById } from '../js/kinds.js';
import { overpassToPlace } from '../js/search.js';

const C = { lat: 25.7, lon: 85.17 }, ID = (n) => `u${String(n).padStart(24, '0')}`;
let sent, answer, everyone, saidByOthers;
beforeEach(() => {
  clearAll(); forgetAdded(); forgetMorePlaces();
  sent = []; everyone = []; saidByOthers = {}; answer = () => ({ body: { ok: true } });
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/added') return Response.json({ v: 1, built: 'x', p: everyone, h: saidByOthers });
    if (init.method !== 'POST') return new Response('', { status: 404 });
    const q = JSON.parse(init.body), a = answer(path, q);
    if (!a) throw new TypeError('no connection');
    sent.push([path, q]);
    return Response.json(a.body || {}, { status: a.status || 200 });
  };
});
const settle = () => new Promise((r) => setTimeout(r, 30));
const shop = { name: ' Gupta  Kirana ', kind: 'grocery', ...C };

test('an added place is there at once: on the map, in the search, in its kind and by its id', async () => {
  const id = addPlace(shop);
  assert.ok(isMoreId(id) && canAdd(C.lat, C.lon) && !canAdd(51.5, 0));
  const [el] = await addedIn([85.1, 25.6, 85.2, 25.8]);
  assert.deepEqual([el.tags, el.mine, el.src, el.spot], [{ name: 'Gupta Kirana', shop: 'convenience' }, true, 'u', 0]);
  assert.equal((await findNames('gupta', C))[0].id, id);
  assert.deepEqual((await moreOf(categoryById('grocery'), [C.lon, C.lat], 1000)).rows.map((r) => r[0]), [id]);
  assert.equal(await moreOf(categoryById('banks'), [C.lon, C.lat], 1000), null);
  assert.equal((await findPlace(id, C)).id, id);
  assert.deepEqual(await addedIn([80, 20, 81, 21]), []);
});

test('it is sent once, with nothing else about the person, and later the phone hears what became of it', async () => {
  const id = addPlace(shop); await settle();
  assert.equal(sent.length, 1);
  const [path, { me, ...q }] = sent[0];
  assert.match(me, /^[0-9a-f]{32}$/);
  assert.deepEqual([path, q], ['/add', { v: 1, id, name: 'Gupta Kirana', kind: 'grocery', ...C }]);
  assert.equal(addedBy(id).state, 'waiting');
  await send(); assert.equal(sent.length, 1);
  answer = () => ({ body: { v: 1, p: { [id]: 'live' } } }); await askMine();
  assert.equal(addedBy(id).state, 'live');
});

test('without internet it waits; a refused one stays on this phone only', async () => {
  answer = () => null;
  const id = addPlace(shop); await settle();
  assert.equal(addedBy(id).state, 'here');
  answer = () => ({ status: 429 }); await send(); assert.equal(addedBy(id).state, 'here');
  answer = () => ({ status: 403 }); await send(); assert.equal(addedBy(id).state, 'no');
  assert.equal((await addedRows()).length, 1);
});

test('correcting keeps the id, taking back tells the server', async () => {
  const id = addPlace(shop); await settle();
  assert.equal(addPlace({ ...shop, id, name: 'Gupta General' }), id); await settle();
  assert.deepEqual(sent.map(([, q]) => q.name), ['Gupta Kirana', 'Gupta General']);
  everyone = [[id, C.lat, C.lon, { name: 'Gupta General', shop: 'convenience' }]];
  takeBack(id);
  assert.deepEqual(await addedRows(), []); // not even while the file for everyone still has it
  await settle();
  assert.deepEqual([sent.at(-1)[1].gone, getJSON('addedgone', [])], [true, []]);
});

test('what others added: kept, mixed in, and nonsense in the file is left out', async () => {
  const row = (n, name, more = {}) => [ID(n), C.lat, C.lon, { name, shop: 'yes', ...more }];
  everyone = [row(1, 'Good Shop'), row(2, 'Call 9876543210 now'), row(3, 'x', {}), ['n5', 1, 2, { name: 'Bad Id' }], [ID(4), 51, 0, { name: 'London' }], row(5, 'Object', { a: {} }), null];
  assert.deepEqual((await addedRows()).map((r) => r[0]), [ID(1)]);
  forgetAdded(); globalThis.fetch = async () => { throw new TypeError('offline'); };
  assert.deepEqual((await addedRows()).map((r) => r[3].name), ['Good Shop']);
});

test('a trusted helper: its places are for everyone at once, until it is not trusted any more', async () => {
  answer = () => ({ status: 403 }); assert.deepEqual([await becomeHelper('X'), isHelper()], ['code', false]);
  answer = () => null; assert.equal(await becomeHelper('X'), 'net');
  answer = (path) => ({ body: path === '/add' ? { ok: true, state: 'live' } : { ok: true } });
  assert.deepEqual([await becomeHelper('ABCDE12345'), isHelper()], ['ok', true]);
  const id = addPlace({ ...shop, hours: 'Mo-Sa 09:00-20:00' }); await settle();
  assert.deepEqual([addedBy(id).state, sent.at(-1)[1].hours, (await addedRows())[0][3].opening_hours], ['live', 'Mo-Sa 09:00-20:00', 'Mo-Sa 09:00-20:00']);
  answer = () => ({ body: { v: 1, p: { [id]: 'live' }, helper: false } }); await askMine();
  assert.equal(isHelper(), false);
});

test('opening hours of a place that was there: here at once, sent, and everyone else gets them from the file', async () => {
  const bank = { id: 'n5', name: 'SBI', ...C }, el = { type: 'node', id: 5, ...C, tags: { name: 'SBI', amenity: 'bank', opening_hours: 'Mo-Fr 01:00-01:30' } };
  assert.ok(canSayHours(bank) && !canSayHours({ ...bank, id: 'm:1,2' }) && !canSayHours({ ...bank, lat: 51 }));
  sayHours(bank, '24/7');
  assert.equal(hoursFor('n5').state, 'here');
  assert.equal(overpassToPlace(el).hours.state, 'open'); // also in a list, and before those of the map
  await settle();
  const { me, ...q } = sent.find(([p]) => p === '/hours')[1];
  assert.deepEqual([q, hoursFor('n5').state], [{ v: 1, place: 'n5', hours: '24/7', name: 'SBI', ...C }, 'waiting']);
  answer = () => ({ body: { v: 1, p: {}, h: { n5: 'live' } } }); await askMine();
  assert.equal(hoursFor('n5').state, 'live');
  answer = () => ({ body: { ok: true } }); sayHours(bank, ''); assert.equal(hoursFor('n5'), null); await settle();
  assert.deepEqual([sent.at(-1)[1].hours, getJSON('myhours', {})], ['', {}]);
  saidByOthers = { n5: 'Mo-Sa 10:00-16:00', n6: 'rubbish', bad: '24/7' }; forgetAdded(); await addedRows(); await settle();
  assert.deepEqual([hoursFor('n5'), hoursFor('n6')], [{ hours: 'Mo-Sa 10:00-16:00', state: 'others' }, null]);
  forgetAdded(); assert.equal(hoursFor('n5').state, 'others'); // kept for without internet
});

test('a report is sent', async () => {
  reportPlace(ID(1), 'home'); await settle();
  assert.deepEqual([sent[0][0], sent[0][1].why, getJSON('addedbad', {})], ['/report', 'home', {}]);
});

test('only the live app uses the real server', async () => {
  assert.match(CONFIG.added.send, /disha-places-test/);
  globalThis.location = { hostname: 'satyam8h.github.io' };
  try { const live = (await import('../js/config.js?live')).CONFIG.added; assert.ok(!/test/.test(live.send + live.all), live.send); } finally { delete globalThis.location; }
});

test('is it there already?', () => {
  const at = (name, kind, m = 0, spot = 0) => ({ id: name, name, kind, lat: C.lat + m / 111320, lon: C.lon, spot });
  const twin = (name, kind, ...others) => findTwins({ name, kind, ...C }, others).map((p) => p.name);
  assert.deepEqual(twin('Sharma Medical', 'pharmacy', at('SHARMA MEDICAL HALL', 'pharmacy', 90)), ['SHARMA MEDICAL HALL']);
  assert.deepEqual(twin('Sharma Medical', 'pharmacy', at('Sharma Medical Hall', 'pharmacy', 900)), []);
  assert.deepEqual(twin('Sharma Medical', 'pharmacy', at('Sharma Medical Hall', 'pharmacy', 900, 2)), ['Sharma Medical Hall']); // only roughly there
  assert.deepEqual(twin('Sharma Medical', 'pharmacy', at('Verma Medical Hall', 'pharmacy', 20)), []);
  assert.deepEqual(twin('SBI', 'bank', at('State Bank of India', 'bank', 50)), ['State Bank of India']);
  assert.deepEqual(twin('SBI', 'bank', at('State Bank of India', 'bank', 400)), []);
  assert.deepEqual(twin('Medical Store', 'pharmacy', at('Medical Store', 'pharmacy', 30)), ['Medical Store']);
  assert.deepEqual(twin('Medical Store', 'pharmacy', at('Medical Store', 'pharmacy', 200)), []);
  assert.deepEqual(twin('Harihar Nath Mandir', 'worship', at('Baba Harihar Nath Temple', 'worship', 200)), ['Baba Harihar Nath Temple']);
  assert.ok(alike('Mount Litera Zee School', 'Mount Carmel School') < 0.6);
});
