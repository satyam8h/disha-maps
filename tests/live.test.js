import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cellKey, cellsForBBox, worldPx, cluster, shortCount, kindLabel, kindWord, checkStatus, cadenceText,
  nearest, cameraLink, agoText, spanText, feedOf, isVideo, staleAfter, DETAIL_ZOOM, lookingText, streamDown, effectiveKind,
  youtubeStatus,
} from '../js/live/data.js';
import { Catalog, cleanCamera } from '../js/live/catalog.js';
import { savedCameras, toggleSaved, isSaved, removeSaved, hiddenIds, hideCamera, unhideAll } from '../js/live/keep.js';
import { freshUrl } from '../js/live/player.js';
import { youtubeSrc, LiveFinder } from '../js/live/youtube.js';
import { seemsDriving, reportUrl } from '../js/ui/views/camera.js';
import { parseLinkParams } from '../js/places.js';

const NOW = Date.parse('2026-12-20T17:00:00Z');
const S = NOW / 1000;
const photo = (extra = {}) => ({ id: 'fi:C01503', src: 'fintraffic', name: 'Inkoo, Main road 51', lat: 60.05374, lon: 23.99616, kind: 'photo', every: 600, views: [{ img: 'https://weathercam.digitraffic.fi/C0150301.jpg' }], ...extra });
const stream = (extra = {}) => ({ id: 'ca:d7-x', src: 'caltrans', name: 'I-110: Avenue 26', lat: 34.0786, lon: -118.2196, kind: 'live', every: 120, views: [{ hls: 'https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/playlist.m3u8', img: 'https://cwwp2.dot.ca.gov/x.jpg' }], ...extra });
const clip = (extra = {}) => ({ id: 'tfl:JamCams_1', src: 'tfl', name: 'A406', lat: 51.6, lon: -0.016, kind: 'clip', views: [{ img: 'https://s3.example/a.jpg', vid: 'https://s3.example/a.mp4' }], ...extra });
const yt = (extra = {}) => ({ id: 'yt:kashi', src: 'youtube', name: 'Kashi Vishwanath', lat: 25.31086, lon: 83.01068, kind: 'live', views: [{ yt: { v: 'Dr-7_xI1l8E' } }], ...extra });

// ---- squares of the catalogue ----

test('a point falls in the same 4° square as the catalogue builder puts it', () => {
  assert.equal(cellKey(83.01068, 25.31086), '65_28');
  assert.equal(cellKey(-180, -90), '0_0');
  assert.equal(cellKey(180, 90), '89_44');
});

test('the squares a view needs, with a margin, across the date line and for the whole world', () => {
  const keys = cellsForBBox([82.9, 25.2, 83.1, 25.4], 0);
  assert.deepEqual(keys, ['65_28']);
  const edge = cellsForBBox([79.9, 25.2, 80.1, 25.4], 0);
  assert.deepEqual(edge.sort(), ['64_28', '65_28']);
  const dateline = cellsForBBox([178, 10, 182, 11], 0);
  assert.ok(dateline.includes('89_25') && dateline.includes('0_25'));
  assert.equal(cellsForBBox([-200, -80, 200, 80], 0).length, 90 * 41);
  assert.deepEqual(cellsForBBox([NaN, 0, 1, 1]), []);
});

// ---- bubbles ----

test('cameras close together on screen become one bubble; far apart they stay apart', () => {
  const pts = [{ lon: 24.0, lat: 60.0 }, { lon: 24.001, lat: 60.0005 }, { lon: 25.0, lat: 60.5 }];
  const near = cluster(pts, 12);
  assert.equal(near.length, 2);
  assert.equal(near.find((g) => g.items.length === 2).n, 2);
  const far = cluster(pts, 17);
  assert.equal(far.length, 3);
});

test('square counts add up in a bubble, and the bubble sits at their weighted middle', () => {
  const g = cluster([{ lon: 10, lat: 10, n: 3 }, { lon: 10.01, lat: 10, n: 1 }], 3);
  assert.equal(g.length, 1);
  assert.equal(g[0].n, 4);
  assert.ok(Math.abs(g[0].lon - 10.0025) < 1e-9);
});

test('bubbles stay put for small zoom changes (the grid uses half-steps)', () => {
  const pts = Array.from({ length: 40 }, (_, i) => ({ lon: 24 + i * 0.01, lat: 60 + (i % 5) * 0.01 }));
  const a = cluster(pts, 12.1).map((g) => g.key).sort();
  const b = cluster(pts, 12.4).map((g) => g.key).sort();
  assert.deepEqual(a, b);
  const p = worldPx(0, 0, 0);
  assert.deepEqual([Math.round(p.x), Math.round(p.y)], [256, 256]);
});

test('counts are short on a bubble', () => {
  assert.equal(shortCount(7), '7');
  assert.equal(shortCount(999), '999');
  assert.equal(shortCount(1200), '1.2k');
  assert.equal(shortCount(2000), '2k');
  assert.equal(shortCount(12345), '12k');
});

// ---- what a camera gives, said honestly ----

test('a photo or a clip is never called live', () => {
  assert.equal(kindLabel(photo()), 'Photo');
  assert.equal(kindLabel(clip()), 'Recent video clip');
  assert.equal(kindLabel(stream()), 'Live video');
  assert.equal(kindLabel(yt()), 'Live stream on YouTube');
  assert.equal(kindLabel({ views: [] }), 'Official page');
  assert.equal(kindWord('clip'), 'Recent video clip');
  assert.equal(feedOf(stream().views[0]), 'hls');
  assert.equal(isVideo(clip()), true);
  assert.equal(isVideo(photo()), false);
});

test('a camera whose stream was down but whose photo worked counts as a photo for now', () => {
  const down = stream({ check: { at: S - 600, ok: false, live: false, why: 'HTTP 404', photo: { ok: true, age: 100 } } });
  assert.equal(streamDown(down, NOW), true);
  assert.equal(effectiveKind(down, NOW), 'photo');
  assert.equal(streamDown(stream({ check: { at: S - 600, ok: false, why: 'HTTP 404' } }), NOW), false, 'no working photo: still a stream');
  assert.equal(streamDown(stream({ check: { at: S - 3 * 86400, ok: false, photo: { ok: true } } }), NOW), false, 'an old check proves nothing');
  assert.equal(effectiveKind(stream({ check: { at: S - 60, ok: true, live: true } }), NOW), 'live');
});

test('status: when Disha last saw the camera working, and how old its picture was', () => {
  assert.deepEqual(checkStatus(photo(), NOW), { tone: 'none', text: 'Not checked by Disha yet' });
  assert.equal(checkStatus(photo({ check: { at: S - 7200, ok: true, age: 300 } }), NOW).text, 'Working when checked 2 hours ago');
  assert.equal(checkStatus(photo({ check: { at: S - 7200, ok: true, age: 300 } }), NOW).tone, 'ok');
  const old = checkStatus(photo({ check: { at: S - 600, ok: true, age: 5 * 3600 } }), NOW);
  assert.equal(old.tone, 'warn');
  assert.equal(old.text, 'Working when checked 10 min ago, but the picture was 5 hours old');
  assert.equal(checkStatus(photo({ check: { at: S - 600, ok: false, why: 'HTTP 404' } }), NOW).tone, 'bad');
  assert.equal(checkStatus(photo({ check: { at: S - 3 * 86400, ok: true } }), NOW).tone, 'none');
  assert.equal(checkStatus(stream({ check: { at: S - 60, ok: true, live: true } }), NOW).text, 'Video was live when checked 1 min ago');
  assert.equal(checkStatus(stream({ check: { at: S - 60, ok: false, photo: { ok: true } } }), NOW).tone, 'warn');
  assert.equal(checkStatus(yt({ check: { at: S - 60, ok: true, live: null } }), NOW).tone, 'none');
  assert.equal(checkStatus(yt(), NOW).text, 'Not checked yet. YouTube shows whether it is live.');
  assert.equal(staleAfter({ every: 2400 }), 7200);
});

test('how often a new picture comes, only when the owner says', () => {
  assert.equal(cadenceText(photo()), 'A new photo about every 10 minutes');
  assert.equal(cadenceText(photo({ every: 60 })), 'A new photo about every 1 minute');
  assert.equal(cadenceText(clip()), 'The clip is replaced every few minutes');
  assert.equal(cadenceText(stream()), null);
  assert.equal(cadenceText(photo({ every: undefined })), null);
});

test('which way a camera looks, in words', () => {
  assert.equal(lookingText('NW'), 'Looking northwest');
  assert.equal(lookingText('W'), 'Looking west');
  assert.equal(lookingText('West'), null);
  assert.equal(lookingText(undefined), null);
});

test('times read naturally', () => {
  assert.equal(agoText(20), 'just now');
  assert.equal(agoText(600), '10 min ago');
  assert.equal(spanText(3 * 3600), '3 hours');
  assert.equal(spanText(3600), '1 hour');
  assert.equal(spanText(3000), '50 min');
  assert.equal(spanText(2 * 86400), '2 days');
});

test('nearest cameras, leaving out the one open', () => {
  const list = [photo(), clip(), stream(), yt()];
  const n = nearest(list, 51.5, -0.1, 2, 'tfl:JamCams_1');
  assert.deepEqual(n.map((x) => x.r.id), ['fi:C01503', 'yt:kashi']);
});

// ---- links ----

test('a shared camera link opens that camera, not a dropped pin', () => {
  const url = cameraLink('https://satyam8h.github.io/disha-maps/?q=old#x', photo());
  assert.equal(url, 'https://satyam8h.github.io/disha-maps/?cam=fi%3AC01503&ll=60.05374%2C23.99616');
  const plan = parseLinkParams(new URL(url).search);
  assert.deepEqual(plan, { cam: { id: 'fi:C01503', lat: 60.05374, lon: 23.99616 } });
  assert.deepEqual(parseLinkParams('?cam=<script>&ll=1,2'), {});
  assert.deepEqual(parseLinkParams('?cam=fi:C1&ll=999,2'), {});
  assert.ok(parseLinkParams('?ll=10,20').place, 'plain place links still work');
});

// ---- the catalogue ----

test('cleanCamera keeps https feeds and real YouTube ids only', () => {
  const c = cleanCamera({ ...photo(), views: [{ img: 'http://e.com/a.jpg' }, { img: 'https://e.com/b.jpg' }, { yt: { v: 'bad' } }, { yt: { c: 'UCdMj2twWfMHXrWgX5oVdoyA' } }] });
  assert.deepEqual(c.views, [{ label: '', img: 'https://e.com/b.jpg' }, { label: '', yt: { c: 'UCdMj2twWfMHXrWgX5oVdoyA' } }]);
  assert.equal(cleanCamera({ ...photo(), views: [{ img: 'javascript:alert(1)' }] }), null);
  assert.equal(cleanCamera({ ...photo(), lat: 'x' }), null);
  assert.equal(cleanCamera({ ...photo(), views: [], page: 'https://e.com/cam' }).kind, 'photo');
});

function fakeSite({ build = 'b1', fail = false } = {}) {
  const calls = [];
  const index = { version: 1, build, generated: '2026-12-20T16:00:00Z', total: 2, cells: { '65_28': { n: 1, v: 1, lon: 83.01, lat: 25.31 }, '50_37': { n: 1, v: 0, lon: 24, lat: 60.05 } }, sources: { youtube: { name: 'YT' } } };
  const tiles = { '65_28': { cameras: [yt()] }, '50_37': { cameras: [photo(), { id: 'bad' }] } };
  const fetchFn = async (url) => {
    calls.push(url);
    if (fail) return { ok: false, status: 503 };
    if (url.endsWith('index.json')) return { ok: true, json: async () => index };
    const key = /tiles\/(\w+)\.json/.exec(url)[1];
    return tiles[key] ? { ok: true, json: async () => tiles[key] } : { ok: false, status: 404 };
  };
  return { fetchFn, calls };
}

test('the catalogue loads the index once, a square when asked, and finds a camera by id and place', async () => {
  const site = fakeSite();
  const cat = new Catalog({ base: 'https://x.test/v1', fetchFn: site.fetchFn });
  await cat.loadIndex();
  await cat.loadIndex();
  assert.equal(site.calls.filter((u) => u.endsWith('index.json')).length, 1);
  const cams = await cat.camerasIn([82.9, 25.2, 83.1, 25.4]);
  assert.deepEqual(cams.map((c) => c.id), ['yt:kashi']);
  assert.match(site.calls[1], /tiles\/65_28\.json\?b=b1$/);
  const f = await cat.find('fi:C01503', 60.05374, 23.99616);
  assert.equal(f.name, 'Inkoo, Main road 51');
  assert.equal(cat.loaded().length, 2, 'the broken entry in the square is dropped');
  assert.equal(await cat.find('fi:nothere', 10, 10), null);
  assert.equal(cat.source('youtube').name, 'YT');
});

test('a square gone from a newer build is skipped, and the index is asked for again', async () => {
  const site = fakeSite();
  const cat = new Catalog({ base: 'https://x.test/v1', fetchFn: async (u) => (u.includes('50_37') ? { ok: false, status: 404 } : site.fetchFn(u)) });
  const cams = await cat.camerasIn([20, 20, 90, 62]);
  assert.deepEqual(cams.map((c) => c.id), ['yt:kashi']);
  assert.equal(cat.indexAt, 0);
});

test('the catalogue says so when it cannot be loaded', async () => {
  const cat = new Catalog({ base: 'https://x.test/v1/', fetchFn: fakeSite({ fail: true }).fetchFn });
  await assert.rejects(cat.loadIndex(), /HTTP 503/);
  assert.equal(cat.ready, false);
});

// ---- on this phone ----

test('saving, unsaving and hiding cameras', () => {
  removeSaved('fi:C01503');
  unhideAll();
  assert.equal(toggleSaved(photo()), true);
  assert.equal(isSaved('fi:C01503'), true);
  assert.deepEqual(Object.keys(savedCameras()[0]).sort(), ['id', 'kind', 'lat', 'lon', 'name', 'region', 'src', 'ts']);
  assert.equal(toggleSaved(photo()), false);
  assert.equal(isSaved('fi:C01503'), false);
  hideCamera('x:1');
  hideCamera('x:2');
  hideCamera('x:1');
  assert.deepEqual([...hiddenIds()], ['x:1', 'x:2']);
  unhideAll();
  assert.equal(hiddenIds().size, 0);
});

// ---- the player and the viewer ----

test('photo addresses change once per update period, so a phone never shows a cached old one', () => {
  const a = freshUrl('https://weathercam.digitraffic.fi/C0150301.jpg', 600, NOW);
  const b = freshUrl('https://weathercam.digitraffic.fi/C0150301.jpg', 600, NOW + 60000);
  const c = freshUrl('https://weathercam.digitraffic.fi/C0150301.jpg', 600, NOW + 700000);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(freshUrl('https://www.drivebc.ca/images/2.jpg?t=1', 120, NOW), /\?t=1&disha=\d+$/);
});

test('YouTube plays muted in the privacy-enhanced player', () => {
  assert.equal(youtubeSrc({ v: 'Dr-7_xI1l8E' }), 'https://www.youtube-nocookie.com/embed/Dr-7_xI1l8E?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1');
  // a channel: its public list of live streams, not the "live_stream" address, which often fails
  assert.match(youtubeSrc({ c: 'UCdMj2twWfMHXrWgX5oVdoyA' }, 'https://a.example'), /embed\/videoseries\?list=UULVdMj2twWfMHXrWgX5oVdoyA&.*&origin=https%3A%2F%2Fa\.example$/);
});

// A made-up player: videos are { id: 'live' | 'sched' | 'rec' | 'error' }, in the order of the channel's list.
function finderOn(videos, { list = true } = {}) {
  const ids = Object.keys(videos);
  const seen = [], played = [];
  let f = null;
  const show = (i) => {
    const id = ids[i], what = videos[id];
    f.message({ event: 'infoDelivery', info: { playlist: list ? ids : null, videoData: { video_id: id, isLive: false }, duration: 0 } }); // not loaded yet: says nothing
    if (what === 'error') f.message({ event: 'onError', info: 150 });
    else if (what === 'sched') { // what YouTube says about a stream that has not started
      f.message({ event: 'infoDelivery', info: { playerState: -1, videoData: { video_id: id, isLive: true, isManifestless: false, allowLiveDvr: false }, duration: 0 } });
      assert.equal(f.doubtful, id);
      f.settle(id);
    } else f.message({ event: 'infoDelivery', info: { videoData: { video_id: id, isLive: what === 'live', isManifestless: what === 'live' }, duration: 5000 } });
  };
  const queue = [];
  f = new LiveFinder({ list, onStatus: (s) => seen.push(s), command: (func, args) => { if (func === 'playVideoAt') { played.push(ids[args[0]]); queue.push(args[0]); } } });
  show(0);
  while (queue.length) show(queue.shift());
  return { f, seen, played, status: f.status };
}

test('a channel: the live video is found even when it is not the newest one', () => {
  const r = finderOn({ path: 'rec', darshan: 'live', old: 'rec' });
  assert.deepEqual(r.seen, ['looking', 'live']);
  assert.deepEqual(r.played, ['darshan']);
  assert.deepEqual(finderOn({ a: 'live', b: 'rec' }).played, []);
});

test('a channel with nothing live plays its newest recording and never calls it live', () => {
  const r = finderOn({ a: 'rec', b: 'rec', c: 'rec' });
  assert.deepEqual(r.seen, ['looking', 'recording']);
  assert.deepEqual(r.played, ['b', 'c', 'a']);
  const many = finderOn(Object.fromEntries('abcdefghij'.split('').map((x) => [x, 'rec'])));
  assert.deepEqual(many.played, ['b', 'c', 'd', 'e', 'a'], 'only the newest few are looked at');
});

test('a stream that is only scheduled is never called live, and does not use up the looks', () => {
  assert.deepEqual(finderOn({ a: 'rec', b: 'sched', c: 'rec' }).seen, ['looking', 'recording']);
  assert.deepEqual(finderOn({ a: 'rec', b: 'sched', c: 'live' }).seen, ['looking', 'live']);
  assert.deepEqual(finderOn({ a: 'sched' }).seen, ['looking', 'scheduled']);
  assert.equal(finderOn({ a: 'sched' }, { list: false }).status, 'scheduled');
  assert.equal(finderOn({ a: 'sched', b: 'error' }).status, 'scheduled');
  const day = { done: 'rec', s1: 'sched', s2: 'sched', s3: 'sched', s4: 'sched', s5: 'sched', s6: 'sched', s7: 'sched', now: 'live' };
  assert.equal(finderOn(day).status, 'live', 'a whole day of scheduled streams in front of the live one');
  assert.ok(finderOn(Object.fromEntries('abcdefghijklmnopqrstuvwxyz'.split('').map((x) => [x, 'sched']))).played.length < 16);
  // It starts while the page is open; and playing is proof enough without the marks.
  const { f } = finderOn({ a: 'sched' });
  f.message({ event: 'infoDelivery', info: { playerState: 1 } });
  assert.equal(f.status, 'live');
  // One that YouTube blocks here is still known to be live, as long as it showed the marks.
  const g = finderOn({ a: 'live', b: 'rec' }).f;
  g.message({ event: 'infoDelivery', info: { videoData: { video_id: 'a', isLive: true, isManifestless: false, allowLiveDvr: true, errorCode: 'auth' } } });
  assert.equal(g.status, 'blocked');
  assert.equal(youtubeStatus('scheduled').tone, 'warn');
});

test('videos YouTube will not play here are passed over; if none plays, it says so', () => {
  assert.deepEqual(finderOn({ a: 'error', b: 'live' }).seen, ['looking', 'live']);
  assert.equal(finderOn({ a: 'error', b: 'rec', c: 'error' }).status, 'recording');
  assert.equal(finderOn({ a: 'error', b: 'error' }).status, 'failed');
  const r = finderOn({ a: 'live' });
  r.f.message({ event: 'onError', info: 150 });
  assert.equal(r.status, 'live');
  assert.equal(r.f.status, 'blocked', 'live, but not playable here');
});

test('a fixed video that has ended is called a recording; a stream that ends while open changes too', () => {
  assert.equal(finderOn({ a: 'rec' }, { list: false }).status, 'recording');
  assert.equal(finderOn({ a: 'error' }, { list: false }).status, 'failed');
  const { f } = finderOn({ a: 'live', b: 'rec' });
  f.message({ event: 'infoDelivery', info: { videoData: { video_id: 'a', isLive: false }, duration: 9000 } });
  assert.equal(f.status, 'recording');
});

test('a player that goes quiet on the way: settle on what was found', () => {
  const played = [];
  const f = new LiveFinder({ onStatus() {}, command: (n, a) => played.push(a[0]) });
  f.giveUp();
  assert.equal(f.status, 'looking', 'nothing known: the player shows what it shows');
  f.message({ event: 'infoDelivery', info: { playlist: ['a', 'b', 'c'], videoData: { video_id: 'a', isLive: false }, duration: 10 } });
  f.message({ event: 'infoDelivery', info: { videoData: { video_id: 'b' } } });
  f.giveUp();
  assert.equal(f.status, 'recording');
  assert.deepEqual(played, [1, 0]);
  for (const junk of [null, 3, 'x', {}, { event: 'infoDelivery' }, { info: 5 }]) f.message(junk);
});

test('driving speed holds video back; an old or slow reading does not', () => {
  assert.equal(seemsDriving({ speed: 15, ts: NOW - 5000 }, NOW), true);
  assert.equal(seemsDriving({ speed: 3, ts: NOW - 5000 }, NOW), false);
  assert.equal(seemsDriving({ speed: 15, ts: NOW - 120000 }, NOW), false);
  assert.equal(seemsDriving({ speed: null, ts: NOW }, NOW), false);
  assert.equal(seemsDriving(null, NOW), false);
});

test('a report carries the camera, not the person', () => {
  const u = new URL(reportUrl(photo(), 'not working'));
  assert.equal(u.origin + u.pathname, 'https://github.com/satyam8h/disha-live-data/issues/new');
  assert.match(u.searchParams.get('title'), /fi:C01503/);
  assert.match(u.searchParams.get('body'), /Position: 60\.05374, 23\.99616/);
  assert.ok(DETAIL_ZOOM > 5 && DETAIL_ZOOM < 8);
});
