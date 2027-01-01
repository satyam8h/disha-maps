// The server behind "Add a missing place" (tools/places/worker.js), with a real SQLite as its database.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import worker, { forget } from '../tools/places/worker.js';
import { nameTrouble, cleanName, ADD_KINDS, hoursText, readHours, readCode } from '../js/placerules.js';
import { kindFromTags } from '../js/kinds.js';

const SITE = 'https://satyam8h.github.io', DAY = 24 * 3600 * 1000, T = Date.UTC(2027, 0, 4, 6);
const ID = (n) => `u${String(n).padStart(24, '0')}`, me = (n) => String(n).padStart(32, 'a'), KEY = 'ab'.repeat(32);
/** As much of Cloudflare's D1 as the server uses. */
function d1() {
  const db = new DatabaseSync(':memory:');
  const statement = (sql, args = []) => {
    const run = () => { const s = db.prepare(sql); return /^\s*(SELECT|WITH)|RETURNING/i.test(sql) ? { results: s.all(...args) } : (s.run(...args), { results: [] }); };
    return { bind: (...a) => statement(sql, a), run: async () => run(), all: async () => run(), first: async () => run().results[0] ?? null, now: run };
  };
  return { raw: db, prepare: (sql) => statement(sql), batch: async (list) => { db.exec('BEGIN'); try { const out = list.map((s) => s.now()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
let env;
const call = (path, { body, method = body === undefined ? 'GET' : 'POST', headers = {}, now = T } = {}) => worker.fetch(new Request(`https://x.dev${path}`, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env, null, now);
const app = (path, body, { ip = '10.0.0.1', origin = SITE, now } = {}) => call(path, { body, now, headers: { ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': ip } });
const add = (n, more = {}, opts) => app('/add', { v: 1, me: me(1), id: ID(n), name: `Shop Number ${n}`, kind: 'shop', lat: 25.7 + n * 0.01, lon: 85.17, ...more }, opts);
const mine = async (n = 1) => (await (await app('/mine', { v: 1, me: me(n) })).json()).p;
const added = async () => (await (await call('/added')).json()).p;
const boss = async (path, body, key = KEY) => call(`/review/${path}`, { body, headers: { Authorization: `Bearer ${key}` } });
const act = async (n, what, more = {}) => (await boss('do', { id: ID(n), do: what, ...more })).status;
const list = async () => (await boss('list')).json();
beforeEach(async () => {
  forget(); env = { DB: d1(), SITES: `${SITE}, https://test.example` };
  await call('/check');
  env.DB.raw.prepare('INSERT INTO codes VALUES (?, ?)').run(createHash('sha256').update('first-code-0123456789').digest('hex'), T + DAY);
  assert.equal((await call('/review/in', { body: { code: 'first-code-0123456789', key: KEY } })).status, 200);
});

test('a place waits, is let through by the reviewer, and only then everyone gets it', async () => {
  assert.equal((await add(1, { name: '  Sharma   Medical Hall ', kind: 'pharmacy' })).status, 200);
  assert.deepEqual([await added(), await mine(), await mine(2)], [[], { [ID(1)]: 'waiting' }, {}]);
  const { waiting: [w] } = await list();
  assert.deepEqual([w.name, w.kind, w.good, w.bad, w.near, w.reports, 'me' in w, w.who.length], ['Sharma Medical Hall', 'pharmacy', 0, 0, [], [], false, 6]);
  assert.equal(await act(1, 'yes', { name: 'Sharma Medical', kind: 'pharmacy' }), 200);
  assert.deepEqual(await added(), [[ID(1), 25.71, 85.17, { name: 'Sharma Medical', amenity: 'pharmacy' }]]);
  assert.deepEqual(await mine(), { [ID(1)]: 'live' });
  await act(1, 'no');
  assert.deepEqual([await added(), await mine()], [[], { [ID(1)]: 'no' }]);
  await act(1, 'wait');
  assert.deepEqual(await mine(), { [ID(1)]: 'waiting' });
});

test('the phone that added it can correct it while it waits, and take it back; nobody else can', async () => {
  await add(1); await add(1, { name: 'Right Name' });
  assert.deepEqual((await list()).waiting.map((p) => p.name), ['Right Name']);
  assert.equal((await add(1, { me: me(2), name: 'Stolen' })).status, 409);
  await app('/add', { v: 1, me: me(2), id: ID(1), gone: true });
  assert.deepEqual(await mine(), { [ID(1)]: 'waiting' });
  await act(1, 'yes');
  assert.equal((await add(1, { name: 'Changed Later' })).status, 409);
  await app('/add', { v: 1, me: me(1), id: ID(1), gone: true });
  assert.deepEqual([await added(), await mine(), await act(1, 'yes')], [[], {}, 404]);
});

test('without a key nobody gets in, a link works once and only for a day', async () => {
  for (const [p, body] of [['list'], ['link', {}], ['do', { id: ID(1), do: 'yes' }]]) assert.equal((await boss(p, body, 'cd'.repeat(32))).status, 401, p);
  assert.equal((await call('/review/list')).status, 401);
  const other = 'ef'.repeat(32), { code } = await (await boss('link', {})).json();
  assert.equal((await call('/review/in', { body: { code, key: other }, now: T + 2 * DAY })).status, 403);
  assert.equal((await call('/review/in', { body: { code, key: other } })).status, 200);
  assert.equal((await boss('list', undefined, other)).status, 200);
  assert.equal((await call('/review/in', { body: { code, key: 'aa'.repeat(32) } })).status, 403);
  const all = JSON.stringify(['reviewers', 'codes', 'places'].map((t) => env.DB.raw.prepare(`SELECT * FROM ${t}`).all()));
  assert.ok(!all.includes(other) && !all.includes(KEY) && !all.includes(code)); // only scrambled
});

test('everything from one phone can be taken out at once, and nothing more comes from it', async () => {
  await add(1); await add(2); await add(3, { me: me(2) }); await act(1, 'yes'); await act(3, 'yes');
  assert.equal(await act(2, 'block'), 200);
  assert.deepEqual([(await added()).map((p) => p[0]), await mine(), (await add(4)).status], [[ID(3)], { [ID(1)]: 'no', [ID(2)]: 'no' }, 403]);
});

test('a report shows up for the reviewer, once per phone, and goes when it is judged', async () => {
  const report = (n, who, why) => app('/report', { v: 1, me: me(who), id: ID(n), why });
  await add(1); await report(1, 5, 'gone');
  assert.deepEqual((await list()).reported, []); // nobody else can see it yet
  await act(1, 'yes'); await report(1, 5, 'gone'); await report(1, 5, 'home'); await report(1, 6, 'bad');
  assert.deepEqual((await list()).reported.map((p) => p.reports.sort()), [['bad', 'home']]);
  assert.equal((await report(1, 5, 'because')).status, 400);
  await act(1, 'yes');
  assert.deepEqual([(await list()).reported, (await added()).length], [[], 1]);
});

test('the reviewer sees what else was added close by', async () => {
  await add(1); await add(2, { lat: 25.7105, name: 'Shop No 1' }); await add(3, { lat: 25.72 });
  assert.deepEqual((await list()).waiting.map((p) => p.near.map((n) => n[0])), [['Shop No 1'], ['Shop Number 1'], []]);
});

test('limits: for one phone, for one network, and for what waits', async () => {
  let n = 0;
  while ((await add(++n)).status === 200);
  assert.equal(n, 41);
  const next = { now: T + DAY }; let m = 0;
  while ((await add(100 + ++m, {}, next)).status === 200);
  assert.equal(m, 21); // 60 wait already
  let k = 0;
  for (let p = 10; p < 16; p++) for (let i = 0; i < 39; i++) if ((await add(1000 + p * 100 + i, { me: me(p), lat: 20 }, { now: T + 2 * DAY, ip: `2401:4900:1c5a:8001:${p}::1` })).status === 200) k++;
  assert.equal(k, 150);
  assert.equal((await add(9000, { me: me(20), lat: 20 }, { now: T + 2 * DAY, ip: '10.9.9.9' })).status, 200);
});

test('nonsense and other sites are refused', async () => {
  assert.equal((await add(1, {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await add(1, {}, { origin: null })).status, 403);
  assert.equal((await add(1, {}, { origin: 'https://test.example' })).headers.get('Access-Control-Allow-Origin'), 'https://test.example');
  for (const more of [{ id: 'u1' }, { id: 'n123' }, { me: 'x' }, { v: 2 }, { kind: 'home' }, { kind: '__proto__' }, { lat: 51.5, lon: 0 }, { lat: '25' }, { name: 'x'.repeat(3000) }, { name: null }, { name: 'call 98765 43210 now' }]) assert.equal((await add(1, more)).status, 400, JSON.stringify(more));
  for (const b of ['', '{', 'null', '[]', '1']) assert.equal((await app('/add', b)).status, 400);
  assert.equal(await act(77, 'yes'), 404);
  assert.equal((await call('/')).status, 404);
  assert.equal((await worker.fetch(new Request('https://x.dev/check'), {})).status, 200);
});

test('a trusted helper: a code works once, its places need no check, and trust can be taken back', async () => {
  const invite = async (label) => (await (await boss('invite', { label })).json()).code, use = async (who, code, opts) => (await app('/helper', { v: 1, me: me(who), code }, opts)).status;
  assert.equal((await boss('invite', { label: ' ' })).status, 400);
  assert.equal((await call('/review/invite', { body: { label: 'x' } })).status, 401);
  const code = await invite('Ravi, Sonepur');
  assert.match(code, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM invites').all()).includes(code.slice(0, 5)));
  await add(1);
  assert.equal(await use(1, 'AAAAA-AAAAA'), 403);
  assert.equal(await use(1, code, { now: T + 8 * DAY }), 403);
  assert.equal(await use(1, code.toLowerCase().replace('-', ' ')), 200);
  assert.equal(await use(2, code), 403);
  assert.deepEqual(await (await add(2)).json(), { ok: true, state: 'live' });
  assert.deepEqual([(await added()).map((p) => p[0]), await mine()], [[ID(2)], { [ID(1)]: 'waiting', [ID(2)]: 'live' }]);
  assert.equal((await add(2, { name: 'Better Name' })).status, 200);
  assert.equal((await added())[0][3].name, 'Better Name');
  assert.equal((await add(3, { name: 'call 9876543210' })).status, 400); // the rules are for everyone
  const { helpers: [h], live: [l] } = await list();
  assert.deepEqual([h.label, h.n, l.helper], ['Ravi, Sonepur', 1, 'Ravi, Sonepur']);
  assert.equal((await boss('distrust', { id: h.id })).status, 200);
  assert.deepEqual([(await (await add(4)).json()).state, (await add(2, { name: 'Too Late' })).status, (await added()).length, (await list()).helpers], ['waiting', 409, 1, []]);
  const other = await invite('Sita'), { invites: [i] } = await list();
  await boss('distrust', { id: i.id });
  assert.equal(await use(3, other), 403);
});

test('a helper that is thrown out is no helper, and codes cannot be guessed all day', async () => {
  const { code } = await (await boss('invite', { label: 'A' })).json();
  await app('/helper', { v: 1, me: me(1), code }); await add(1); await act(1, 'block');
  assert.deepEqual([(await list()).helpers, (await add(2)).status, await added()], [[], 403, []]);
  let n = 0;
  while ((await app('/helper', { v: 1, me: me(7), code: 'AAAAA-AAAAA' }, { ip: '10.0.0.7' })).status === 403) n++;
  assert.equal(n, 20);
});

test('opening hours go along, and the reviewer can leave them out', async () => {
  await add(1, { hours: 'Mo-Sa 09:00-20:00' }); await add(2, { hours: '24/7' });
  for (const hours of ['always', 'Mo-Sa 9-20', 7, 'Mo 09:00-09:00']) assert.equal((await add(3, { hours })).status, 400);
  await act(1, 'yes'); await act(2, 'yes', { noHours: true });
  assert.deepEqual((await added()).map((p) => p[3].opening_hours), ['Mo-Sa 09:00-20:00', undefined]);
});

test('opening hours of a place that was there: waits, is let through, a newer one takes its place', async () => {
  const N = 'n12345', say = (who, hours, more = {}, opts) => app('/hours', { v: 1, me: me(who), place: N, hours, name: 'SBI <b>Sonepur</b>', lat: 25.7, lon: 85.17, ...more }, opts);
  const everyone = async () => (await (await call('/added')).json()).h || {}, state = async (who) => (await (await app('/mine', { v: 1, me: me(who) })).json()).h[N];
  const judge = async (what, i = 0, from = 'waiting') => { const x = (await list()).hours[from][i]; return (await boss('hours', { place: x.place, phone: x.phone, do: what })).status; };
  assert.deepEqual(await (await say(1, 'Mo-Fr 10:00-16:00')).json(), { ok: true, state: 'waiting' });
  assert.deepEqual([await everyone(), await state(1)], [{}, 'waiting']);
  const { hours: { waiting: [w], counts } } = await list();
  assert.deepEqual([w.name, w.hours, w.now, w.helper, counts], ['SBI <b>Sonepur</b>', 'Mo-Fr 10:00-16:00', null, null, { waiting: 1 }]);
  assert.equal(await judge('yes'), 200);
  assert.deepEqual([await everyone(), await state(1)], [{ [N]: 'Mo-Fr 10:00-16:00' }, 'live']);
  await say(2, 'Mo-Sa 10:00-16:00');
  assert.equal((await list()).hours.waiting[0].now, 'Mo-Fr 10:00-16:00');
  await judge('yes');
  assert.deepEqual([await everyone(), await state(1), await state(2)], [{ [N]: 'Mo-Sa 10:00-16:00' }, 'no', 'live']);
  await say(2, '24/7'); // a correction waits again
  assert.deepEqual([await everyone(), await state(2)], [{}, 'waiting']);
  await judge('yes'); await say(2, '');
  assert.deepEqual([await everyone(), await state(2)], [{}, undefined]);
});

test('opening hours: nonsense is refused, a helper needs no check, and a thrown out phone loses them', async () => {
  const say = (who, more = {}) => app('/hours', { v: 1, me: me(who), place: 'w77', hours: '24/7', name: 'X', lat: 25.7, lon: 85.17, ...more });
  for (const bad of [{ place: ID(1) }, { place: 'x1' }, { place: 'n1;' }, { hours: 'always' }, { hours: null }, { lat: 51 }, { lat: '25' }]) assert.equal((await say(1, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await call('/review/hours', { body: { place: 'w77', phone: 'a'.repeat(12), do: 'yes' } })).status, 401);
  assert.equal((await boss('hours', { place: 'w77', phone: 'a'.repeat(12), do: 'yes' })).status, 404);
  const { code } = await (await boss('invite', { label: 'Ravi' })).json(); await app('/helper', { v: 1, me: me(1), code });
  assert.equal((await (await say(1)).json()).state, 'live');
  assert.deepEqual((await (await call('/added')).json()).h, { w77: '24/7' });
  assert.equal((await list()).hours.live[0].helper, 'Ravi');
  await add(1); await act(1, 'block');
  assert.deepEqual([(await (await call('/added')).json()).h, (await say(1)).status], [{}, 403]);
});

test('a database from before gets what is new, and keeps what it has', async () => {
  const raw = new DatabaseSync(':memory:'); env.DB.raw.close?.(); forget(); env = { DB: d1(), SITES: SITE };
  env.DB.raw.exec("CREATE TABLE places (id TEXT PRIMARY KEY, who TEXT, name TEXT, kind TEXT, lat REAL, lon REAL, state TEXT, at INTEGER, decided INTEGER) WITHOUT ROWID; INSERT INTO places VALUES ('u1', 'w', 'Old', 'shop', 25, 85, 'live', 1, 1)");
  raw.close();
  assert.match(await (await call('/check')).text(), /^Working. 1 places so far, 1/);
  assert.equal((await add(5, { hours: '24/7' })).status, 200);
});

test('hours and codes are read and written the same way', () => {
  const week = (s) => [...s].map((c) => c === '1');
  for (const [h, text] of [[{ all: true }, '24/7'], [{ days: week('1111110'), from: '09:00', to: '20:00' }, 'Mo-Sa 09:00-20:00'], [{ days: week('1010011'), from: '18:00', to: '02:00' }, 'Mo,We,Sa-Su 18:00-02:00'], [{ days: week('1111111'), from: '06:00', to: '22:30' }, 'Mo-Su 06:00-22:30']]) {
    assert.equal(hoursText(h), text); assert.deepEqual(readHours(text), h);
  }
  for (const h of [null, { days: week('0000000'), from: '09:00', to: '20:00' }, { days: week('1000000'), from: '', to: '20:00' }, { days: week('1000000'), from: '09:00', to: '09:00' }]) assert.equal(hoursText(h), '');
  for (const s of ['', 'Sa-Mo 09:00-10:00', 'Mo 25:00-26:00', 'Mo-Sa 09:00-20:00; Su off', null]) assert.equal(readHours(s), null);
  assert.deepEqual([readCode(' abcde-1o3i5 '), readCode('ABC'), readCode('ABCDE-1234U')], ['ABCDE10315', '', '']);
});

test('names', () => {
  for (const ok of ['Sharma Medical Hall', 'शर्मा मेडिकल', 'SBI', 'Hotel 7 Hills', 'D.A.V. School', 'बाबा हरिहर नाथ मंदिर', 'P & M Mall', 'Raja Ji Ka Bagh', 'Sussex Tailors', 'Chutney House', 'Ward No. 12 Panchayat Bhawan', 'Lunda Bazar', 'Khan’s Biryani', 'House of Sweets', 'Coffee House', 'Dr. Lal PathLabs', 'मां दुर्गा स्टोर']) assert.equal(nameTrouble(ok), '', ok);
  for (const [bad, why] of [['', 'short'], ['A', 'short'], ['12', 'short'], ['x1'.repeat(40), 'long'], ['Visit www.shop.com', 'link'], ['cheapshop.in', 'link'], ['mail me@x', 'link'], ['Ravi 98765 43210', 'number'], ['रवि ९८७६५४३२१०', 'number'], ['Aaaaaaa Shop', 'letters'], ['Shop 🎉🎉', 'letters'], ['!!! ab ???!!', 'letters'], ['Satta King', 'words'], ['chutiya shop', 'words'], ['Mera ghar', 'home'], ['Ravi ka ghar', 'home'], ["Ravi's house", 'home'], ['रवि का घर', 'home']]) assert.equal(nameTrouble(bad), why, bad);
  assert.equal(cleanName(' a\u202Eb\n\tc '), 'a b c');
});

test('every kind is one that the map knows', () => {
  for (const [id, , tags] of ADD_KINDS) assert.ok(!['generic', 'street', 'locality'].includes(kindFromTags(tags)), id);
  assert.equal(new Set(ADD_KINDS.map(([id]) => id)).size, ADD_KINDS.length);
});

test('the page cannot be used against the reviewer', async () => {
  env.APP = 'https://x.example/</script>';
  const res = await call('/review'), html = await res.text();
  assert.match(res.headers.get('Content-Security-Policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(html.split('</script>').length, 2);
  assert.ok(!/innerHTML|insertAdjacent|document\.write/.test(html));
});
