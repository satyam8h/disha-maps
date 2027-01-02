import test from 'node:test';
import assert from 'node:assert/strict';
import { areaOf, clockThere, coverOf, groupWorld, isLight } from '../js/live/world.js';
import { Catalog } from '../js/live/catalog.js';

const AT = Date.parse('2027-01-02T07:45:00Z'); // 1:15 pm in India, 4:45 pm in Tokyo, 2:45 am in New York
const R = (id, cc, tz, lat, lon, pick) => ({ id, name: id, cc, tz, lat, lon, ...(pick ? { pick } : {}) });
const tokyo = R('tokyo', 'JP', 'Asia/Tokyo', 35.66, 139.7, 1), kyoto = R('kyoto', 'JP', 'Asia/Tokyo', 35, 135.77), ny = R('ny', 'US', 'America/New_York', 40.76, -73.98, 2), venice = R('venice', 'IT', 'Europe/Rome', 45.44, 12.33), sydney = R('sydney', 'AU', 'Australia/Sydney', -33.85, 151.2), iceland = R('ice', 'IS', 'Atlantic/Reykjavik', 64.15, -21.94), namib = R('namib', 'NA', 'Africa/Windhoek', -24, 15.9), wall = R('wall', '', 'Asia/Jerusalem', 31.77, 35.23);

test('world: every stream has its part of the world', () => {
  assert.deepEqual([tokyo, ny, venice, sydney, iceland, namib, wall].map(areaOf), ['japan', 'americas', 'europe', 'asia', 'europe', 'africa', 'asia']);
});

test('world: daylight follows the real sun', () => {
  assert.deepEqual([tokyo, ny, venice, sydney, iceland, namib].map((r) => isLight(r.lat, r.lon, AT)), [true, false, true, true, false, true]);
  assert.equal(isLight(35.66, 139.7, Date.parse('2027-01-02T08:10:00Z')), false, '5:10 pm in Tokyo in January, half an hour after sunset');
  assert.equal(isLight(64.15, -21.94, Date.parse('2027-06-21T23:30:00Z')), true, 'a June night in Iceland stays light');
});

test('world: the clock there, and nothing for a zone the phone does not know', () => {
  assert.match(clockThere('Asia/Tokyo', AT, 'en-US'), /^4:45\sPM$/);
  assert.equal(clockThere('Mars/Olympus', AT), '');
  assert.equal(clockThere('', AT), '');
});

test('world: picks on top, no place twice, daylight first; one part alone has its picks too', () => {
  const all = [tokyo, ny, kyoto, venice, sydney, iceland];
  const g = groupWorld(all, { time: AT });
  assert.deepEqual(g.map((x) => [x.area, x.recs.map((r) => r.id)]), [['top', ['tokyo', 'ny']], ['japan', ['kyoto']], ['asia', ['sydney']], ['europe', ['venice', 'ice']]]);
  assert.deepEqual(groupWorld(all, { area: 'japan', time: AT })[0].recs.map((r) => r.id), ['tokyo', 'kyoto']);
  assert.deepEqual(groupWorld(all, { area: 'light', time: AT })[0].recs.map((r) => r.id), ['tokyo', 'kyoto', 'venice', 'sydney']);
  assert.deepEqual(groupWorld([ny], { area: 'light', time: AT }), []);
});

test('world: the list is one file, asked for once, and keeps only streams abroad', async () => {
  let asked = 0;
  const cam = (o) => ({ id: 'yt:a', name: 'A', lat: 1, lon: 2, cc: 'JP', views: [{ yt: { v: 'nu6NE55_X7A' } }], ...o });
  const c = new Catalog({ base: 'https://x.example/v1/', fetchFn: async (u) => { asked++; assert.match(u, /world\.json$/); return Response.json({ cameras: [cam({}), cam({ id: 'yt:in', cc: 'IN' }), cam({ id: 'yt:bad', views: [{ yt: { v: '"><x' } }] })] }); } });
  const [a, b] = await Promise.all([c.loadWorld(), c.loadWorld()]);
  assert.deepEqual(a.map((r) => r.id), ['yt:a']);
  assert.equal(a, b);
  await c.loadWorld();
  assert.equal(asked, 1);
  const down = new Catalog({ fetchFn: async () => new Response('', { status: 404 }) });
  await assert.rejects(down.loadWorld());
  assert.equal(down.world, null);
  assert.match(coverOf('nu6NE55_X7A'), /^https:\/\/i\.ytimg\.com\/vi\/nu6NE55_X7A\//);
});
