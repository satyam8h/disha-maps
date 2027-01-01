import test from 'node:test';
import assert from 'node:assert/strict';
import { OnAir, cleanAnswer, sortStreams, onVideo, showsNow, OLD_MS, LAST_MS } from '../js/live/onair.js';
import { cleanCamera } from '../js/live/catalog.js';
import { CONFIG } from '../js/config.js';
import relay, { stateOf, forget } from '../tools/onair/worker.js';

const NOW = Date.parse('2026-12-24T01:00:00Z');
const MIN = 60000;
const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CH2 = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const vid = (id, how, times = {}, channel = CH) => ({ id, snippet: { channelId: channel, liveBroadcastContent: how }, liveStreamingDetails: times });
const iso = (ms) => new Date(ms).toISOString();

// ---- the relay ----

test('relay: only a stream that has begun and not ended is live', () => {
  const live = vid('live1234567', 'live', { actualStartTime: iso(NOW - 3600e3) });
  assert.deepEqual(stateOf([vid('old', 'none'), live], CH, NOW), { s: 'live', v: 'live1234567', since: NOW - 3600e3 });
  assert.equal(stateOf([vid('a', 'live')], CH, NOW).s, 'off', 'never started');
  assert.equal(stateOf([vid('a', 'live', { actualStartTime: iso(NOW - 9e6), actualEndTime: iso(NOW - 1e6) })], CH, NOW).s, 'off', 'over');
  assert.equal(stateOf([{ ...live, snippet: { ...live.snippet, channelId: CH2 } }], CH, NOW).s, 'off', 'someone else’s video');
  assert.equal(stateOf([undefined], CH, NOW).s, 'off');
});

test('relay: the next planned stream within a day is given; one whose time has passed is not', () => {
  const at = (ms) => vid('x', 'upcoming', { scheduledStartTime: iso(ms) });
  assert.deepEqual(stateOf([at(NOW + 5 * 3600e3), at(NOW + 3600e3), at(NOW - 86400e3)], CH, NOW), { s: 'soon', next: NOW + 3600e3 });
  assert.equal(stateOf([at(NOW - 60e3), at(NOW + 3 * 86400e3)], CH, NOW).s, 'off');
});

function youtube(t, { refuse = null, noLiveList = false } = {}) {
  const real = globalThis.fetch;
  const net = { calls: [], refuse, now: NOW };
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  t.after(() => { globalThis.fetch = real; forget(); });
  forget();
  globalThis.fetch = async (url, o) => {
    const u = new URL(url);
    const what = u.hostname.includes('github') ? 'list' : u.pathname.split('/').pop();
    net.calls.push({ what, url: String(url), key: o?.headers?.['X-goog-api-key'], q: u.searchParams });
    if (what === 'list') return Response.json({ streams: [{ id: 'yt:a', channel: CH }, { id: 'yt:b', channel: CH2, video: 'fixedvideo1' }, { id: 'odd', channel: 'nope' }] });
    if (net.refuse) return new Response(JSON.stringify({ error: { errors: [{ reason: net.refuse }] } }), { status: 403 });
    if (what === 'playlistItems') {
      if (noLiveList && u.searchParams.get('playlistId').startsWith('UULV')) return new Response('{}', { status: 404 });
      return Response.json({ items: [{ contentDetails: { videoId: 'recording01' } }, { contentDetails: { videoId: 'onairvideo1' } }] });
    }
    return Response.json({ items: [vid('recording01', 'none'), vid('onairvideo1', 'live', { actualStartTime: iso(NOW - MIN) }), vid('fixedvideo1', 'none', {}, CH2)] });
  };
  const get = (path = '/onair', env = { YOUTUBE_API_KEY: ' K\n' }) => relay.fetch(new Request(`https://relay.example${path}`), env);
  return { net, get, count: (what) => net.calls.filter((c) => c.what === what).length };
}

test('relay: looks through the channel for the live video, with the key only in a header', async (t) => {
  const { net, get } = youtube(t);
  const res = await get();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  const j = await res.json();
  assert.deepEqual(j, { at: NOW, streams: { 'yt:a': { s: 'live', v: 'onairvideo1', since: NOW - MIN }, 'yt:b': { s: 'off' } } });
  assert.equal(net.calls.find((c) => c.what === 'playlistItems').q.get('playlistId'), `UULV${CH.slice(2)}`);
  assert.ok(net.calls.filter((c) => c.what !== 'list').every((c) => c.key === 'K' && !/[?&]key=/.test(c.url)));
  assert.equal(net.calls.find((c) => c.what === 'list').key, undefined, 'GitHub never sees the key');
});

test('relay: a channel without a list of live streams is looked up in its uploads', async (t) => {
  const { net, get } = youtube(t, { noLiveList: true });
  assert.equal((await (await get()).json()).streams['yt:a'].s, 'live');
  assert.deepEqual(net.calls.filter((c) => c.what === 'playlistItems').map((c) => c.q.get('playlistId').slice(0, 4)), ['UULV', `UU${CH.slice(2, 4)}`]);
});

test('relay: YouTube is asked at most every 3 minutes, and for the lists every 15', async (t) => {
  const { get, count } = youtube(t);
  for (let i = 0; i < 20; i++) await get();
  assert.deepEqual([count('videos'), count('playlistItems'), count('list')], [1, 1, 1]);
  t.mock.timers.setTime(NOW + 4 * MIN); await get();
  assert.deepEqual([count('videos'), count('playlistItems'), count('list')], [2, 1, 1]);
  t.mock.timers.setTime(NOW + 16 * MIN); await get();
  assert.deepEqual([count('videos'), count('playlistItems'), count('list')], [3, 2, 1]);
});

test('relay: at the daily limit it gives its last answer, then says so, and stops asking for a while', async (t) => {
  const { net, get, count } = youtube(t);
  await get();
  net.refuse = 'quotaExceeded';
  t.mock.timers.setTime(NOW + 5 * MIN);
  assert.equal((await (await get()).json()).at, NOW, 'the old answer, with its own time');
  const before = count('videos');
  t.mock.timers.setTime(NOW + 14 * MIN); await get();
  assert.equal(count('videos'), before);
  t.mock.timers.setTime(NOW + 16 * MIN);
  const res = await get();
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'limit' });
});

test('relay: its front page says whether the key is there, and never shows it', async (t) => {
  const { get, net } = youtube(t);
  assert.match(await (await get('/', {})).text(), /missing: add a secret named YOUTUBE_API_KEY/);
  const ok = await (await get('/')).text();
  assert.match(ok, /added/);
  assert.ok(!ok.includes('K"'));
  assert.equal((await get('/onair', {})).status, 503);
  assert.equal((await get('/other')).status, 404);
  assert.equal(net.calls.length, 0);
});

// ---- the app ----

const answer = (streams, at = NOW) => ({ at, streams });
const app = (reply, clock = { now: NOW }, kept = { v: null }) => {
  const net = { asked: 0, reply };
  const air = new OnAir({ keep: { get: () => kept.v, set: (v) => { kept.v = JSON.parse(JSON.stringify(v)); } }, url: 'https://relay.example/onair', every: 3 * MIN, now: () => clock.now, fetchFn: async () => { net.asked++; if (!net.reply) throw new TypeError('offline'); return net.reply === 503 ? new Response('{}', { status: 503 }) : Response.json(net.reply); } });
  return { air, net, clock };
};

test('no key in the app, and the relay is asked at most every 3 minutes', () => {
  assert.doesNotMatch(CONFIG.live.onair.url, /key|googleapis/);
  assert.ok(CONFIG.live.onair.refreshMs >= 3 * MIN);
});

test('an answer is cleaned: odd states and video ids are left out', () => {
  assert.equal(cleanAnswer(null), null);
  assert.equal(cleanAnswer({ error: 'limit' }), null);
  const c = cleanAnswer(answer({ a: { s: 'live', v: 'onairvideo1', since: 5 }, b: { s: 'live', v: '"><script>' }, c: { s: 'soon' }, d: { s: 'off' }, e: null }));
  assert.deepEqual([...c.streams.keys()], ['a', 'd']);
});

test('the relay is asked once for everyone waiting, then left alone until it is time', async () => {
  const { air, net, clock } = app(answer({ a: { s: 'off' } }));
  await Promise.all([air.check(), air.check()]);
  await air.check({ asked: true });
  assert.equal(net.asked, 1);
  clock.now += 3 * MIN; net.reply = answer({}, clock.now); await air.check();
  assert.equal(net.asked, 2);
});

test('after a failed try it waits, unless the person asks; an old answer is dropped, not shown', async () => {
  const { air, net, clock } = app(answer({ a: { s: 'live', v: 'onairvideo1' } }));
  assert.ok(await air.check());
  net.reply = 503; clock.now += 5 * MIN;
  assert.ok(await air.check(), 'five minutes old: still good');
  await air.check(); assert.equal(net.asked, 2);
  await air.check({ asked: true }); assert.equal(net.asked, 3);
  clock.now = NOW + OLD_MS; net.reply = null;
  assert.equal(await air.check({ asked: true }), null);
});

test('a phone with a wrong clock still shows the answer it just got', async () => {
  for (const off of [-86400e3, 86400e3]) {
    const { air } = app(answer({ a: { s: 'off' } }), { now: NOW + off });
    assert.ok(await air.check());
  }
});

test('order: live with the newest first, then soon, then off air; the live video is opened directly', () => {
  const rec = (id) => cleanCamera({ id, name: id, lat: 20, lon: 77, kind: 'live', views: [{ yt: { c: CH } }] });
  const a = cleanAnswer(answer({ allday: { s: 'live', v: 'onairvideo1', since: 1 }, aarti: { s: 'live', v: 'onairvideo2', since: 9 }, late: { s: 'soon', next: 9 }, early: { s: 'soon', next: 5 }, z: { s: 'off' }, b: { s: 'off' } }));
  const s = sortStreams(['b', 'z', 'late', 'early', 'allday', 'aarti', 'new'].map(rec), a);
  const ids = (l) => l.map((x) => x.rec.id);
  assert.deepEqual([ids(s.live), ids(s.soon), ids(s.off), ids(s.unknown)], [['aarti', 'allday'], ['early', 'late'], ['b', 'z'], ['new']]);
  assert.equal(sortStreams([rec('x')], null).unknown.length, 1);
  const r = rec('x');
  assert.deepEqual(onVideo(r, 'onairvideo1').views[0].yt, { v: 'onairvideo1' });
  assert.deepEqual(r.views[0].yt, { c: CH }, 'the camera itself is not changed');
});

const LIVE = { s: 'live', v: 'onairvideo1', since: 1 };
const yt = (id, cat = 'road') => cleanCamera({ id, name: id, lat: 20, lon: 77, cat, kind: 'live', views: [{ yt: { c: CH } }] });

test('only a stream that is live shows; off, soon and not known do not; nothing is deleted', async () => {
  const { air, net, clock } = app(answer({ a: LIVE, b: { s: 'off' }, c: { s: 'soon', next: NOW + MIN } }));
  assert.equal(showsNow(yt('a'), air, []), false, 'before the first answer');
  await air.check();
  assert.deepEqual(['a', 'b', 'c', 'new'].map((id) => showsNow(yt(id), air, [])), [true, false, false, false]);
  clock.now += 3 * MIN; net.reply = answer({ a: { s: 'off' }, b: LIVE }, clock.now); await air.check();
  assert.deepEqual(['a', 'b'].map((id) => showsNow(yt(id), air, [])), [false, true], 'they swap by themselves');
  assert.equal(showsNow(yt('a', 'temple'), air, ['temple']), true, 'a kind that always shows');
});

test('other cameras: a page to link to is not shown, nor one that failed; photos and streams are', () => {
  const { air } = app(null);
  const at = Date.now() / 1000 - 60;
  const cam = (o) => cleanCamera({ id: 'x', name: 'x', lat: 20, lon: 77, kind: 'photo', ...o });
  const img = [{ img: 'https://a.example/1.jpg' }];
  assert.equal(showsNow(cam({ kind: 'page', page: 'https://a.example/' }), air, []), false);
  assert.equal(showsNow(cam({ views: img }), air, []), true);
  assert.equal(showsNow(cam({ views: img, check: { at, ok: true } }), air, []), true);
  assert.equal(showsNow(cam({ views: img, check: { at, ok: false } }), air, []), false);
});

test('while the relay is down the last answer is the guide, also after a restart, but not for ever', async () => {
  const kept = { v: null }, clock = { now: NOW };
  await app(answer({ a: LIVE }), clock, kept).air.check();
  clock.now += 40 * MIN;
  const { air } = app(null, clock, kept);
  assert.equal(await air.check(), null, 'nothing is called live now');
  assert.equal(air.liveVideo('a'), 'onairvideo1');
  clock.now = NOW + LAST_MS;
  assert.equal(air.liveVideo('a'), null);
  assert.equal(app(null, { now: NOW - MIN }, kept).air.last, null, 'an answer from the future');
});

test('a stream YouTube’s player finds ended is off until a newer answer says it is live', async () => {
  const { air, net, clock } = app(answer({ a: LIVE }));
  await air.check();
  clock.now += MIN; air.notLive('a');
  assert.equal(air.liveVideo('a'), null);
  clock.now += 2 * MIN; net.reply = answer({ a: LIVE }, clock.now); await air.check();
  assert.equal(air.liveVideo('a'), 'onairvideo1');
});
