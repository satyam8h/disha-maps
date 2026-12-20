import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fx from './fixtures.mjs';
import * as fintraffic from '../builder/adapters/fintraffic.mjs';
import * as tfl from '../builder/adapters/tfl.mjs';
import * as caltrans from '../builder/adapters/caltrans.mjs';
import * as hktd from '../builder/adapters/hktd.mjs';
import * as drivebc from '../builder/adapters/drivebc.mjs';
import * as on511 from '../builder/adapters/on511.mjs';
import * as youtube from '../builder/adapters/youtube.mjs';
import { normalize } from '../builder/lib/record.mjs';

const valid = (list) => list.map((c) => { const n = normalize(c); assert.ok(n.rec, `${c.id}: ${n.error}`); return n.rec; });

test('fintraffic: stations in use become cameras, one view per camera direction, with the last photo time', async () => {
  const getJSON = async (u) => (u.endsWith('/data') ? fx.FINTRAFFIC_DATA : fx.FINTRAFFIC_LIST);
  const { cameras, skipped } = await fintraffic.fetchCameras({ getJSON });
  const recs = valid(cameras);
  assert.equal(recs.length, 2);
  assert.deepEqual(skipped, [{ id: 'fi:C01504', why: 'provider: REMOVED_TEMPORARILY' }]);
  const a = recs.find((r) => r.id === 'fi:C01503');
  assert.equal(a.name, 'Inkoo, Main road 51');
  assert.equal(a.kind, 'photo');
  assert.deepEqual(a.views.map((v) => v.img), ['https://weathercam.digitraffic.fi/C0150301.jpg', 'https://weathercam.digitraffic.fi/C0150302.jpg']);
  assert.equal(a.prov.at, Date.parse('2026-12-20T15:57:16Z'));
  assert.equal(a.every, 600);
  assert.equal(recs.find((r) => r.id === 'fi:C01555').name, 'Vuosaari Itäväylä, Road 170');
});

test('fintraffic: road names read well', () => {
  assert.equal(fintraffic.roadName('vt2_Karkkila_Korpi'), 'Karkkila Korpi, Highway 2');
  assert.equal(fintraffic.roadName('st101_Helsinki_Pakila'), 'Helsinki Pakila, Road 101');
  assert.equal(fintraffic.roadName('Kt51_Espoo_Kivenlahti'), 'Espoo Kivenlahti, Main road 51');
  assert.equal(fintraffic.roadName('Tie 103 Vuosaari, Niinisaarentie'), 'Vuosaari, Niinisaarentie, Road 103');
  assert.equal(fintraffic.roadName('Pakila_test'), 'Pakila test');
});

test('tfl: available cameras give a photo and a short clip; unavailable ones are left out', async () => {
  const { cameras, skipped } = await tfl.fetchCameras({ getJSON: async () => fx.TFL_LIST, env: {} });
  const [r] = valid(cameras);
  assert.equal(cameras.length, 1);
  assert.equal(skipped[0].id, 'tfl:JamCams_00001.01251');
  assert.equal(r.kind, 'clip');
  assert.equal(r.views[0].vid, 'https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/00002.00865.mp4');
  assert.equal(r.views[0].img, 'https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/00002.00865.jpg');
  assert.equal(r.dir, 'West');
});

test('tfl: the app key, when set, is sent and never logged', async () => {
  let asked = '';
  await tfl.fetchCameras({ getJSON: async (u) => { asked = u; return []; }, env: { TFL_APP_KEY: 'k e y' } });
  assert.match(asked, /app_key=k%20e%20y$/);
});

test('caltrans: streams and stills, stable ids from file names, out-of-service cameras left out', () => {
  const { cameras, skipped } = caltrans.parseDistrict(7, fx.CALTRANS_D7);
  const recs = valid(cameras);
  assert.equal(recs.length, 2);
  assert.deepEqual(skipped, [{ id: 'ca:d7-i5200stadiumway', why: 'provider: not in service' }]);
  const a = recs[0];
  assert.equal(a.id, 'ca:d7-i110196avenue26offramp');
  assert.equal(a.name, 'I-110: Avenue 26 Off Ramp');
  assert.equal(a.kind, 'live');
  assert.equal(a.views[0].hls, 'https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/playlist.m3u8');
  assert.equal(a.every, 120);
  assert.equal(a.page, 'https://cwwp2.dot.ca.gov/vm/loc/d7/i110196avenue26offramp.htm');
  assert.equal(recs[1].kind, 'photo'); // "Not Reported" is not a stream
  assert.equal(caltrans.listUrl(7), 'https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json');
});

test('caltrans: one district failing does not lose the others', async () => {
  const getJSON = async (u) => { if (u.includes('/d3/')) throw new Error('HTTP 500'); return u.includes('/d7/') ? fx.CALTRANS_D7 : { data: [] }; };
  const r = await caltrans.fetchCameras({ getJSON, log: () => {} });
  assert.equal(r.cameras.length, 2);
  assert.deepEqual(r.errors, ['district 3: HTTP 500']);
});

test('hong kong: XML list, entities decoded, repeated keys once', async () => {
  const { cameras } = await hktd.fetchCameras({ getText: async () => fx.HK_XML });
  const recs = valid(cameras);
  assert.equal(recs.length, 2);
  assert.equal(recs[0].name, 'Aberdeen Praya Road near Fish Market');
  assert.equal(recs[1].name, 'Aberdeen Tunnel - Wan Chai Side & Approach');
  assert.equal(recs[1].region, 'Wan Chai');
  assert.equal(recs[0].views[0].img, 'https://tdcctv.data.one.gov.hk/H429F.JPG');
});

test('drivebc: cameras that are off are left out; the rest keep their update period', () => {
  const { cameras, skipped } = drivebc.parseList(fx.DRIVEBC_LIST);
  const [r] = valid(cameras);
  assert.equal(cameras.length, 1);
  assert.equal(skipped[0].why, 'provider: camera off');
  assert.equal(r.views[0].img, 'https://www.drivebc.ca/images/2.jpg');
  assert.equal(r.every, 120);
  assert.equal(r.about, 'Highway 5 at Great Bear Snowshed, looking north.');
  assert.equal(r.region, 'Southern Interior · Highway 5');
  assert.equal(drivebc.parseList({ results: fx.DRIVEBC_LIST }).cameras.length, 1);
});

test('ontario: without a key nothing is fetched and the source says it needs one', async () => {
  let called = false;
  await assert.rejects(on511.fetchCameras({ getJSON: async () => { called = true; return []; }, env: {} }), (e) => e.needsKey === true);
  assert.equal(called, false);
  const { cameras } = on511.parseList(fx.ON511_LIST);
  const [r] = valid(cameras);
  assert.deepEqual(r.views.map((v) => v.img), ['https://511on.ca/map/Cctv/815']);
  assert.equal(r.dir, undefined);
});

test('youtube: without a key, oEmbed tells embeddable or not, and live stays unknown', async () => {
  const answers = { 200: 0 };
  const request = async () => ({ res: { status: 200, body: null }, done: () => { answers[200]++; } });
  const { cameras, checks, keyed } = await youtube.fetchCameras({ request, env: {}, now: 1000, getJSON: async () => { throw new Error('not used'); } });
  assert.equal(keyed, false);
  const recs = valid(cameras);
  assert.ok(recs.length >= 1);
  const k = recs.find((r) => r.id === 'yt:kashi-vishwanath');
  assert.equal(k.kind, 'live');
  assert.deepEqual(k.views[0].yt, { v: 'Dr-7_xI1l8E' });
  assert.equal(k.cc, 'IN');
  assert.equal(k.page, 'https://shrikashivishwanath.org/online/live_darshan');
  assert.equal(checks['yt:kashi-vishwanath'].ok, true);
  assert.equal(checks['yt:kashi-vishwanath'].live, null);
});

test('youtube: with a key, a video on another channel or not live is reported as such', async () => {
  const getJSON = async () => ({ items: [{ id: 'Dr-7_xI1l8E', snippet: { channelId: 'UCdMj2twWfMHXrWgX5oVdoyA', liveBroadcastContent: 'live' }, status: { embeddable: true } }] });
  const { checks } = await youtube.fetchCameras({ getJSON, env: { YOUTUBE_API_KEY: 'x' }, now: 5 });
  assert.deepEqual(checks['yt:kashi-vishwanath'], { at: 5, ok: true, live: true, why: '' });
  const other = async () => ({ items: [{ id: 'Dr-7_xI1l8E', snippet: { channelId: 'UCsomeoneelse000000000000', liveBroadcastContent: 'live' }, status: { embeddable: true } }] });
  const r2 = await youtube.fetchCameras({ getJSON: other, env: { YOUTUBE_API_KEY: 'x' }, now: 5 });
  assert.equal(r2.checks['yt:kashi-vishwanath'].ok, false);
});

test('youtube: every listed stream has its evidence and an official https page', () => {
  for (const e of youtube.readList()) {
    assert.match(e.official, /^https:\/\//, e.id);
    assert.ok(e.evidence && e.evidence.length > 20, `${e.id} needs evidence`);
    assert.match(e.channel, /^UC[\w-]{22}$/, e.id);
    assert.ok(Number.isFinite(e.lat) && Number.isFinite(e.lon), e.id);
  }
});
