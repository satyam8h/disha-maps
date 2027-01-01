// The server behind "Add a missing place" (tools/places/worker.js), with a real SQLite as its database.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import worker, { forget } from '../tools/places/worker.js';
import { nameTrouble, cleanName, ADD_KINDS } from '../js/placerules.js';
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
