// The server that collects "Is this place here?" (tools/answers/worker.js), with a real SQLite as its database.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker, { forget } from '../tools/answers/worker.js';

const SITE = 'https://satyam8h.github.io', HOUR = 3600 * 1000, T = Date.UTC(2027, 0, 4, 6);
const O = (n) => `o${String(n).padStart(32, '0')}`, me = (n) => String(n).padStart(32, 'a');
/** As much of Cloudflare's D1 as the server uses. */
function d1() {
  const db = new DatabaseSync(':memory:');
  const statement = (sql, args = []) => {
    const run = () => { const s = db.prepare(sql); return /^\s*(SELECT|WITH)/i.test(sql) ? { results: s.all(...args) } : (s.run(...args), { results: [] }); };
    return { bind: (...a) => statement(sql, a), run: async () => run(), all: async () => run(), first: async () => run().results[0] ?? null, now: run };
  };
  return { raw: db, prepare: (sql) => statement(sql), batch: async (list) => { db.exec('BEGIN'); try { const out = list.map((s) => s.now()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
let env;
beforeEach(() => { forget(); env = { DB: d1() }; });
const say = (n, place, what, { ip = `10.0.0.${n}`, now = T, at, from = [25.6, 85.1], origin = SITE, body } = {}) => worker.fetch(new Request('https://x.dev/answer', { method: 'POST', headers: { Origin: origin, 'CF-Connecting-IP': ip }, body: body ?? JSON.stringify({ v: 1, me: me(n), place, say: what, ...(at ? { at, from } : {}) }) }), env, null, now).then((r) => r.status);
const tally = async (part = 'o0', now = T + 48 * HOUR) => (await worker.fetch(new Request(`https://x.dev/tally/${part}`), env, null, now)).json();
const votes = async (...a) => (await tally(...a)).votes.map(([place, what, n]) => [place, what, n]);

test('only places that more than one phone spoke about are told, with how many networks said what', async () => {
  await say(1, O(1), 'yes');
  assert.deepEqual(await tally(), { v: 1, at: T + 48 * HOUR, votes: [], spots: [] });
  await say(2, O(1), 'yes'); await say(3, O(1), 'no', { now: T + HOUR }); await say(4, O(1), 'no', { now: T + 21 * HOUR });
  assert.deepEqual((await tally('o0', T + 60 * HOUR)).votes, [[O(1), 'no', 2, T + HOUR, T + 21 * HOUR], [O(1), 'yes', 2, T, T]]);
});

test('one connection is one voice, however many phones it pretends to be', async () => {
  for (let i = 1; i < 9; i++) { await say(i, O(1), 'yes', { ip: '10.0.0.1' }); await say(i, O(2), 'yes', { ip: `2401:4900:1c5a:8001:${i}::1` }); }
  await say(20, O(2), 'yes', { ip: '2401:4900:1c5a:8002::1' });
  assert.deepEqual(await votes(), [[O(1), 'yes', 1], [O(2), 'yes', 2]]);
});

test('marked spots are told with the spot that was wrong, the newest first', async () => {
  await say(1, O(1), 'moved', { at: [25.605, 85.105] }); await say(2, O(1), 'moved', { at: [25.6054001, 85.105], now: T + 5 });
  assert.deepEqual((await tally()).spots.map(([p, , ...at]) => [p, ...at]), [[O(1), 25.6054, 85.105, 25.6, 85.1], [O(1), 25.605, 85.105, 25.6, 85.1]]);
});

test('an answer can be changed and taken back, and counts once', async () => {
  await say(1, 'gbr123', 'no'); await say(1, 'gbr123', 'yes'); await say(2, 'gbr123', 'yes');
  assert.deepEqual(await votes('gb'), [['gbr123', 'yes', 2]]);
  await say(1, 'gbr123', '');
  assert.deepEqual(await votes('gb', T + 60 * HOUR), []);
  assert.deepEqual(await votes('of'), []);
});

test('nonsense and other sites are refused', async () => {
  assert.equal(await say(1, O(1), 'yes', { origin: 'https://evil.example' }), 403);
  for (const body of ['', '{', 'null', '[]', `{"v":1,"me":"${me(1)}","place":"n12","say":"yes"}`, `{"v":1,"me":"x","place":"${O(1)}","say":"yes"}`, `{"v":1,"me":"${me(1)}","place":"${O(1)}","say":"maybe"}`, 'x'.repeat(5000)]) assert.equal(await say(1, O(1), 'yes', { body }), 400, body.slice(0, 80));
  assert.equal(await say(1, O(1), 'moved'), 400);
  assert.equal(await say(1, O(1), 'moved', { at: [26.6, 85.1] }), 400); // 110 km
  assert.equal(await say(1, O(1), 'moved', { at: [51.5, 0], from: [51.5, 0] }), 400);
  assert.equal((await worker.fetch(new Request('https://x.dev/'), env)).status, 404);
});

test('nobody can flood it, and the next day is a new day', async () => {
  let ok = 0;
  for (let i = 0; i < 210; i++) if (await say(1, O(i), 'no') === 200) ok++;
  assert.equal(ok, 200);
  assert.equal(await say(2, O(1), 'no'), 200);
  assert.equal(await say(1, O(1), 'no', { now: T + 24 * HOUR }), 200);
  env.DB.raw.exec("UPDATE busy SET n = 15000 WHERE network = 'all'");
  assert.equal(await say(3, O(1), 'no'), 429);
});

test('the database does not know who it was, nor that two answers came from one phone', async () => {
  await say(1, O(1), 'yes'); await say(1, O(2), 'yes');
  const rows = env.DB.raw.prepare('SELECT * FROM answers').all(), all = JSON.stringify([rows, env.DB.raw.prepare('SELECT * FROM busy').all()]);
  assert.ok(!all.includes('10.0.0.1') && !all.includes(me(1)));
  assert.notEqual(rows[0].phone, rows[1].phone); assert.notEqual(rows[0].network, rows[1].network);
});

test('a tally is not counted again for hours; /check says what is wrong', async () => {
  await say(1, O(1), 'yes'); await say(2, O(1), 'yes');
  assert.equal((await votes('o0', T)).length, 1);
  await say(3, O(2), 'yes'); await say(4, O(2), 'yes');
  assert.equal((await votes('o0', T + 2 * HOUR)).length, 1);
  assert.equal((await votes('o0', T + 3 * HOUR)).length, 2);
  assert.equal((await worker.fetch(new Request('https://x.dev/tally/secret'), env)).status, 404);
  const check = async (e) => (await worker.fetch(new Request('https://x.dev/check'), e)).text();
  assert.equal(await check(env), 'Working. 4 answers about 2 places so far.');
  assert.match(await check({}), /no database.*DB/);
});
