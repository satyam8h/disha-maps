// "Add your camera": the links people paste, and the server that collects the cameras (tools/cameras/worker.js).
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { youtubeRef, missing, sendCamera } from '../js/live/addcam.js';
import worker, { forget } from '../tools/cameras/worker.js';

const UC = `UC${'a'.repeat(22)}`, T = Date.UTC(2027, 0, 4, 6), DAY = 864e5;
function d1() {
  const db = new DatabaseSync(':memory:');
  const st = (sql, args = []) => {
    const run = () => { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...args) } : (s.run(...args), { results: [] }); };
    return { bind: (...a) => st(sql, a), run: async () => run(), all: async () => run(), first: async () => run().results[0] ?? null, now: run };
  };
  return { raw: db, prepare: (sql) => st(sql), batch: async (l) => l.map((s) => s.now()) };
}
let env;
beforeEach(() => { forget(); env = { DB: d1() }; });
const good = { v: 1, yt: `c:${UC}`, name: 'Station Road, Gaya', shows: 'road', lat: 24.8036001, lon: 84.9994, owner: true };
const post = (o = {}, { ip = '10.0.0.1', now = T, origin = 'https://satyam8h.github.io', body } = {}) => worker.fetch(new Request('https://x.dev/add', { method: 'POST', headers: { Origin: origin, 'CF-Connecting-IP': ip }, body: body ?? JSON.stringify({ ...good, ...o }) }), env, null, now);
const rows = () => env.DB.raw.prepare('SELECT * FROM cameras').all();

test('YouTube links are understood however they were copied; others are not', () => {
  for (const [s, want] of [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'v:dQw4w9WgXcQ'], ['https://youtu.be/dQw4w9WgXcQ?si=x', 'v:dQw4w9WgXcQ'], ['m.youtube.com/live/dQw4w9WgXcQ', 'v:dQw4w9WgXcQ'],
    [`https://youtube.com/channel/${UC}/live`, `c:${UC}`], ['https://youtube.com/@my.road-cam/streams', 'h:@my.road-cam'], [' @myroad ', 'h:@myroad'],
    ['https://youtube.com/@%E0%A4%B8%E0%A4%A1%E0%A4%BC%E0%A4%95', 'h:@सड़क'], ['Watch my camera https://youtu.be/dQw4w9WgXcQ', 'v:dQw4w9WgXcQ'],
    ['https://evil.example/watch?v=dQw4w9WgXcQ', null], ['https://notyoutube.example/', null], ['https://youtube.com/', null], ['https://youtube.com/watch?v=short', null], ['https://youtube.com/%E0%A4%A', null], ['', null], [null, null],
  ]) assert.equal(youtubeRef(s), want, String(s));
});

test('nothing is sent before all is there', () => {
  const d = { link: '@myroad', name: 'Road', spot: { lat: 1, lon: 1 }, owner: true };
  assert.deepEqual([missing(d), missing({ ...d, link: 'x' }), missing({ ...d, name: ' a ' }), missing({ ...d, spot: null }), missing({ ...d, owner: false })], [null, 'link', 'name', 'spot', 'owner']);
});

test('the app and the server understand each other', async () => {
  const code = await sendCamera({ link: `youtube.com/channel/${UC}`, name: ' Station Road ', shows: 'road', spot: { lat: 24.8, lon: 85 } },
    (url, o) => worker.fetch(new Request(url, { ...o, headers: { ...o.headers, Origin: 'https://satyam8h.github.io' } }), env, null, T));
  assert.match(code, /^DISHA-[0-9A-F]{6}$/);
  assert.equal(rows()[0].name, 'Station Road');
  await assert.rejects(sendCamera({ link: '@abc', name: 'x', shows: 'road', spot: { lat: 1, lon: 1 } }, async () => new Response('', { status: 429 })), { why: 'busy' });
  await assert.rejects(sendCamera({ link: '@abc', name: 'x', shows: 'road', spot: { lat: 1, lon: 1 } }, async () => { throw new TypeError(); }), { why: 'off' });
});

test('a camera waits, with a code that belongs to its channel; sent again it is one camera', async () => {
  const a = (await (await post()).json()).code, b = (await (await post({ lat: 25 })).json()).code, c = (await (await post({ yt: 'h:@other' })).json()).code;
  assert.equal(a, b); assert.notEqual(a, c);
  assert.deepEqual(rows().map((r) => [r.yt, r.lat, r.state]), [[`c:${UC}`, 25, 'new'], ['h:@other', 24.8036, 'new']]);
  env.DB.raw.exec("UPDATE cameras SET state = 'no'");
  await post({ lat: 26 });
  assert.equal(rows()[0].lat, 25);
});

test('nonsense, other sites and a camera that is not their own are refused', async () => {
  assert.equal((await post({}, { origin: 'https://evil.example' })).status, 403);
  for (const o of [{ owner: false }, { yt: 'v:x' }, { yt: null }, { name: '<b>hi</b>' }, { name: 'a' }, { name: 'x'.repeat(61) }, { shows: 'home' }, { lat: '24' }, { lat: 99 }]) assert.equal((await post(o)).status, 400, JSON.stringify(o));
  assert.equal((await post({}, { body: 'null' })).status, 400);
  assert.equal(rows.length && env.DB.raw.prepare("SELECT name FROM sqlite_master WHERE name = 'cameras'").all().length, 0);
});

test('five a day from one network; the database never sees the address; /check counts', async () => {
  const s = [];
  for (let i = 0; i < 6; i++) s.push((await post({ name: `Road ${i}` })).status);
  assert.deepEqual(s, [200, 200, 200, 200, 200, 429]);
  assert.equal((await post({ name: 'Road 9' }, { ip: '10.0.0.2' })).status, 200);
  assert.equal((await post({ name: 'Road 10' }, { now: T + DAY })).status, 200);
  assert.ok(!JSON.stringify([rows(), env.DB.raw.prepare('SELECT * FROM busy').all()]).includes('10.0.0.1'));
  assert.equal(await (await worker.fetch(new Request('https://x.dev/check'), env)).text(), 'Working. 7 cameras wait.');
  assert.equal((await worker.fetch(new Request('https://x.dev/add'), env)).status, 404);
});
