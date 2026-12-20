import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, mediaKey, compass } from '../builder/lib/record.mjs';
import { dedupe } from '../builder/lib/dedupe.mjs';
import { cellOf, buildTiles, forTile } from '../builder/lib/tiles.mjs';
import { parsePlaylist, sniff, pickForCheck } from '../builder/lib/check.mjs';
import { classify, staleAfter } from '../builder/lib/report.mjs';
import { corsAllowed } from '../builder/lib/net.mjs';
import * as fx from './fixtures.mjs';

const base = { id: 'x:1', src: 'x', name: 'Somewhere', lat: 10, lon: 20, views: [{ img: 'https://e.com/a.jpg' }] };

test('normalize: keeps https media only and works out the kind', () => {
  assert.equal(normalize(base).rec.kind, 'photo');
  assert.equal(normalize({ ...base, views: [{ img: 'https://e.com/a.jpg', vid: 'https://e.com/a.mp4' }] }).rec.kind, 'clip');
  assert.equal(normalize({ ...base, views: [{ hls: 'https://e.com/p.m3u8' }] }).rec.kind, 'live');
  assert.equal(normalize({ ...base, views: [{ yt: { v: 'Dr-7_xI1l8E' } }] }).rec.kind, 'live');
  assert.equal(normalize({ ...base, views: [], page: 'https://e.com/cam' }).rec.kind, 'page');
  assert.equal(normalize({ ...base, views: [{ img: 'http://e.com/a.jpg' }] }).error, 'only http media');
  assert.equal(normalize({ ...base, views: [{ yt: { v: 'not an id' } }] }).error, 'no media');
});

test('normalize: rejects bad positions, names and ids', () => {
  assert.equal(normalize({ ...base, lat: 0, lon: 0 }).error, 'position 0,0');
  assert.equal(normalize({ ...base, lat: 91 }).error, 'bad position');
  assert.equal(normalize({ ...base, lat: 'x' }).error, 'bad position');
  assert.equal(normalize({ ...base, name: '  ' }).error, 'no name');
  assert.equal(normalize({ ...base, id: 'no prefix' }).error, 'bad id');
  const r = normalize({ ...base, lat: 10.1234567, lon: 20.7654321, name: '  a   b ' }).rec;
  assert.equal(r.lat, 10.12346);
  assert.equal(r.lon, 20.76543);
  assert.equal(r.name, 'a b');
});

test('directions become compass points, anything else is dropped', () => {
  assert.equal(compass('North East'), 'NE');
  assert.equal(compass('Westbound'), 'W');
  assert.equal(compass('w'), 'W');
  assert.equal(compass('SB'), 'S');
  assert.equal(compass('Both Directions'), '');
  assert.equal(normalize({ ...base, dir: 'South' }).rec.dir, 'S');
  assert.equal(normalize({ ...base, dir: 'Unknown' }).rec.dir, undefined);
});

test('dedupe: same id, same feed, or same place and name in another source', () => {
  const a = normalize(base).rec;
  const b = normalize({ ...base, id: 'x:2' }).rec; // same feed
  const c = normalize({ ...base, id: 'y:1', src: 'y', views: [{ img: 'https://f.com/b.jpg' }] }).rec; // same spot and name, other source
  const d = normalize({ ...base, id: 'x:3', views: [{ img: 'https://f.com/c.jpg' }] }).rec; // same spot and name, same source: a different camera
  const { kept, dupes } = dedupe([a, a, b, c, d]);
  assert.deepEqual(kept.map((r) => r.id), ['x:1', 'x:3']);
  assert.deepEqual(dupes.map((x) => x.why), ['same id', 'same feed', 'same place and name']);
  assert.equal(mediaKey(a), 'https://e.com/a.jpg');
});

test('tiles: 4 degree squares, with counts and a middle point for the world view', () => {
  assert.equal(cellOf(-180, -90), '0_0');
  assert.equal(cellOf(179.99, 89.9), '89_44');
  assert.equal(cellOf(180, 90), '89_44');
  assert.equal(cellOf(83.01, 25.31), '65_28');
  const recs = [normalize(base).rec, normalize({ ...base, id: 'x:2', lat: 11, views: [{ hls: 'https://e.com/p.m3u8' }] }).rec];
  const { tiles, cells } = buildTiles(recs, { 'x:1': { at: 2000, ok: true, age: 30 } });
  assert.equal(tiles.size, 1);
  assert.deepEqual(cells['50_25'], { n: 2, v: 1, lon: 20, lat: 10.5 });
  assert.deepEqual(tiles.get('50_25')[0].check, { at: 2, ok: true, age: 30 });
});

test('forTile: provider time in seconds', () => {
  const r = forTile({ ...normalize(base).rec, prov: { on: true, at: 1700000000000 } }, null);
  assert.equal(r.prov.at, 1700000000);
  assert.equal(r.check, undefined);
});

test('playlists: master to media, live vs ended, newest time', () => {
  const m = parsePlaylist(fx.MASTER, 'https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/playlist.m3u8');
  assert.deepEqual(m.variants, ['https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/chunklist_w123.m3u8']);
  const live = parsePlaylist(fx.MEDIA_LIVE, 'https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/chunklist_w123.m3u8');
  assert.equal(live.segments.length, 2);
  assert.equal(live.ended, false);
  assert.equal(live.pdt, Date.parse('2026-12-20T16:59:56Z'));
  assert.equal(parsePlaylist(fx.MEDIA_ENDED, 'https://e.com/a.m3u8').ended, true);
  assert.equal(parsePlaylist('<html>', 'https://e.com/a.m3u8').valid, false);
});

test('sniff: tells images and video from error pages', () => {
  assert.equal(sniff(fx.JPEG), 'image');
  assert.equal(sniff(fx.MP4), 'video');
  assert.equal(sniff(fx.TS), 'video');
  assert.equal(sniff(Buffer.from('<!doctype html>')), '');
});

test('which cameras get checked: never-checked first, then the oldest, per source', () => {
  const mk = (id, src) => normalize({ ...base, id, src, views: [{ img: `https://e.com/${id}.jpg` }] }).rec;
  const recs = [mk('a:1', 'a'), mk('a:2', 'a'), mk('a:3', 'a'), mk('b:1', 'b'), normalize({ ...base, id: 'yt:z', src: 'youtube', views: [{ yt: { v: 'Dr-7_xI1l8E' } }] }).rec];
  const prev = { 'a:1': { at: 50 }, 'a:2': { at: 10 } };
  assert.deepEqual(pickForCheck(recs, prev, { budget: 2 }).map((r) => r.id), ['a:3', 'b:1', 'a:2']);
  assert.equal(pickForCheck(recs, prev, { full: true }).length, 4);
});

test('classify: only what was seen working counts, photos are never live', () => {
  const now = Date.parse('2026-12-20T17:00:00Z');
  const photo = normalize({ ...base, every: 600 }).rec;
  const stream = normalize({ ...base, views: [{ hls: 'https://e.com/p.m3u8', img: 'https://e.com/a.jpg' }] }).rec;
  const yt = normalize({ ...base, views: [{ yt: { v: 'Dr-7_xI1l8E' } }] }).rec;
  const ago = (h) => now - h * 3600e3;
  assert.equal(classify(photo, null, now), 'untested');
  assert.equal(classify(photo, { at: ago(1), ok: true, age: 60 }, now), 'photo');
  assert.equal(classify(photo, { at: ago(1), ok: true, age: 7200 }, now), 'stale');
  assert.equal(classify(photo, { at: ago(1), ok: false }, now), 'failing');
  assert.equal(classify(photo, { at: ago(49), ok: true }, now), 'untested');
  assert.equal(classify(stream, { at: ago(1), ok: true, live: true }, now), 'live');
  assert.equal(classify(stream, { at: ago(1), ok: false, live: false, photo: { ok: true, age: 30 } }, now), 'photo');
  assert.equal(classify(stream, { at: ago(1), ok: false, live: false }, now), 'failing');
  assert.equal(classify(yt, { at: ago(1), ok: true, live: null }, now), 'untested');
  assert.equal(classify(yt, { at: ago(1), ok: true, live: true }, now), 'live');
  assert.equal(staleAfter({ every: 2400 }), 7200);
});

test('cors: only an open or Disha-specific answer counts', () => {
  assert.equal(corsAllowed('*'), true);
  assert.equal(corsAllowed('https://satyam8h.github.io'), true);
  assert.equal(corsAllowed('https://example.com'), false);
  assert.equal(corsAllowed(null), false);
});
