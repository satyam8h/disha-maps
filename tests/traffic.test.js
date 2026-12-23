import test from 'node:test';
import assert from 'node:assert/strict';
import { TrafficFeed, TrafficClock, TRAFFIC_TILES } from '../js/traffic.js';
import relay from '../tools/traffic/worker.js';
import { CONFIG } from '../js/config.js';

const ask = (z, x, y) => ({ url: TRAFFIC_TILES.replace('{z}', z).replace('{x}', x).replace('{y}', y) });
const ok = () => new Response(new Uint8Array([1, 2, 3]));
const no = (status) => new Response(null, { status });

test('a traffic picture comes from the relay, without expiry, and can be cancelled', async () => {
  const asked = [];
  const feed = new TrafficFeed({ tiles: CONFIG.traffic.tiles, fetch: async (url, o) => { asked.push([url, o.signal]); return ok(); } });
  const stopper = new AbortController();
  const answer = await feed.load(ask(12, 2926, 1708), stopper);
  assert.equal(asked[0][0], CONFIG.traffic.tiles.replace('{z}/{x}/{y}', '12/2926/1708'));
  assert.equal(asked[0][1], stopper.signal);
  assert.equal(answer.data.byteLength, 3);
  assert.deepEqual(Object.keys(answer), ['data']);
});

test('no key in the app: the address is the relay, not TomTom', () => {
  assert.doesNotMatch(CONFIG.traffic.tiles, /tomtom\.com|key=/);
});

test('after six refusals in a row it says so once, asks nothing for a while, then tries again', async () => {
  let now = 0, asked = 0, status = 429;
  const said = [];
  const feed = new TrafficFeed({ tiles: 'x/{z}/{x}/{y}', now: () => now, onStop: (limit) => said.push(limit), fetch: async () => { asked++; return status === 200 ? ok() : no(status); } });
  for (let i = 0; i < 5; i++) await assert.rejects(feed.load(ask(1, 0, 0)));
  status = 200; await feed.load(ask(1, 0, 0)); status = 429; // one good answer starts the count again
  for (let i = 0; i < 5; i++) await assert.rejects(feed.load(ask(1, 0, 0)));
  assert.equal(feed.paused, false);
  await assert.rejects(feed.load(ask(1, 0, 0)));
  assert.equal(feed.paused, true);
  const before = asked;
  await assert.rejects(feed.load(ask(1, 0, 0)), /paused/);
  assert.equal(asked, before);
  assert.deepEqual(said, [true]);
  now += 15 * 60 * 1000; status = 200;
  assert.equal((await feed.load(ask(1, 0, 0))).data.byteLength, 3);
});

test('answers that were on their way when it stopped do not make it speak twice', async () => {
  const said = [];
  const feed = new TrafficFeed({ tiles: 'x', onStop: (limit) => said.push(limit), fetch: async () => no(403) });
  await Promise.allSettled([...Array(20)].map(() => feed.load(ask(1, 0, 0))));
  assert.deepEqual(said, [false]);
});

test('a lost connection is not a refusal', async () => {
  const feed = new TrafficFeed({ tiles: 'x', onStop: () => assert.fail(), fetch: async () => { throw new TypeError('Failed to fetch'); } });
  for (let i = 0; i < 20; i++) await assert.rejects(feed.load(ask(1, 0, 0)), /Failed to fetch/);
  assert.equal(feed.paused, false);
});

test('traffic is loaded afresh every 2 minutes, only while it is on and on screen', () => {
  let now = 1000, hidden = false, loads = 0;
  const clock = new TrafficClock(() => loads++, 120000, { now: () => now, hidden: () => hidden });
  clock.set(true);
  assert.equal(loads, 0, 'the map loads the first pictures itself');
  now += 119000; clock.check(); assert.equal(loads, 0);
  now += 1000; clock.check(); clock.check(); assert.equal(loads, 1);
  hidden = true; now += 600000; clock.check(); assert.equal(loads, 1);
  hidden = false; clock.check(); assert.equal(loads, 2, 'at once when it is looked at again');
  clock.set(false); now += 600000; clock.check(); assert.equal(loads, 2);
  clock.set(true); assert.equal(loads, 3, 'what is left from before is too old');
  clock.set(false);
});

test('the relay adds the key, answers only map tiles, and only for Disha', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  let asked = null;
  globalThis.fetch = async (url) => { asked = url; return ok(); };
  const get = (path, origin) => relay.fetch(new Request(`https://relay.example${path}`, { headers: origin ? { Origin: origin } : {} }), { TOMTOM_API_KEY: 'K' });
  const res = await get('/flow/12/2926/1708.png', 'https://satyam8h.github.io');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://satyam8h.github.io');
  assert.match(asked, /\/12\/2926\/1708\.png\?key=K$/);
  asked = null;
  assert.equal((await get('/flow/12/2926/1708.png', 'https://other.example')).status, 403);
  assert.equal((await get('/')).status, 404);
  assert.equal(asked, null);
});
