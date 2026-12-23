import test from 'node:test';
import assert from 'node:assert/strict';
import { searchCategory, NEARBY, PROVIDERS, photonTags, forgetFailures } from '../js/nearby.js';
import { CATEGORIES, categoryById } from '../js/kinds.js';
import { CONFIG } from '../js/config.js';
import { limiter, isAbort, sleep } from '../js/net.js';

/** Runs searchCategory against a made-up Overpass server; `answer(radius, call)` gives the body or a Response. */
async function nearby(answer) {
  const real = globalThis.fetch;
  const wait = limiter('overpass', CONFIG.throttle.overpass);
  const gap = wait.gap;
  wait.gap = 0;
  const radii = [];
  forgetFailures();
  globalThis.fetch = async (url, init) => {
    const radius = +decodeURIComponent(init.body).match(/around:(\d+)/)[1];
    radii.push(radius);
    const a = answer(radius, radii.length);
    return a instanceof Response ? a : new Response(JSON.stringify(a));
  };
  try { return { radii, ...(await searchCategory(categoryById('atm'), { center: [77.2, 28.6], ids: ['overpass'] })) }; }
  catch (error) { return { radii, error }; } finally { globalThis.fetch = real; wait.gap = gap; }
}
const atm = (id, metres) => ({ type: 'node', id, lat: 28.6 + metres / 111195, lon: 77.2, tags: { amenity: 'atm' } });
const within = (all) => (r) => ({ elements: all.filter((e) => (e.lat - 28.6) * 111195 <= r).slice(0, NEARBY.fetch) });

test('nearby search widens from 2 to 5 to 10 km only while there is too little', async () => {
  const city = await nearby(within([1500, 300, 900, 1200, 700].map((m, i) => atm(i, m))));
  assert.deepEqual(city.radii, [2000]);
  assert.deepEqual(city.places.map((p) => Math.round(p.distance / 100)), [3, 7, 9, 12, 15]);
  const town = await nearby(within([1500, 3000, 3500, 4000, 4500].map((m, i) => atm(i, m))));
  assert.deepEqual(town.radii, [2000, 5000]);
  const village = await nearby(within([8000].map((m, i) => atm(i, m))));
  assert.deepEqual([village.radii, village.places.length, village.radius], [[2000, 5000, 10000], 1, 10000]);
});

test('a crowded place still lists the nearest ones first', async () => {
  const all = Array.from({ length: 900 }, (_, i) => atm(i, 1900 - i * 2)); // the server gives far ones first
  const r = await nearby(within(all));
  assert.deepEqual(r.radii, [2000, NEARBY.crowded]);
  assert.ok(Math.abs(r.places[0].distance - 102) < 2, String(r.places[0].distance));
});

test('nothing there is an empty list, a server in trouble is an error', async () => {
  const empty = await nearby(() => ({ elements: [] }));
  assert.deepEqual([empty.places, empty.radius], [[], 10000]);
  const remark = 'runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base';
  for (const bad of [() => ({ elements: [], remark }), () => ({}), () => new Response(`<p>Error: ${remark}</p>`), () => new Response('busy', { status: 429 })]) {
    const r = await nearby(bad);
    assert.ok(r.error, 'not reported as an error');
    assert.equal(r.radii.length, CONFIG.overpass.length); // every server was tried
  }
  // one bad server: the next one answers
  assert.equal((await nearby((r, call) => (call === 1 ? { elements: [], remark } : within([1, 2, 3, 4, 5].map((i) => atm(i, i * 100)))(r)))).places.length, 5);
  // nothing near and the wider search fails: unknown, so an error; something near: it is shown
  assert.ok((await nearby((r) => (r > 2000 ? new Response('', { status: 504 }) : { elements: [] }))).error);
  assert.equal((await nearby((r) => (r > 2000 ? new Response('', { status: 504 }) : { elements: [atm(1, 500)] }))).places.length, 1);
});

test('every category can be asked from Photon, with plain key:value tags', () => {
  for (const c of CATEGORIES) {
    const tags = photonTags(c);
    assert.ok(tags.length, c.id);
    for (const tag of tags) assert.match(tag, /^[a-z]+:[a-z_]+$/, c.id);
  }
  assert.deepEqual(photonTags(categoryById('restaurants')), ['amenity:restaurant', 'amenity:fast_food', 'amenity:food_court']);
  assert.deepEqual(photonTags(categoryById('atm')), ['amenity:atm']); // not every bank
  assert.deepEqual(photonTags(categoryById('parking')), ['amenity:parking']);
});

test('Photon: one question, nearest first, no street name in place of a name', async () => {
  const real = globalThis.fetch;
  const f = (id, metres, name) => ({ geometry: { coordinates: [77.2, 28.6 + metres / 111195] }, properties: { osm_type: 'N', osm_id: id, osm_key: 'amenity', osm_value: 'atm', name, street: 'MG Road' } });
  let asked;
  globalThis.fetch = async (url) => { asked = new URL(url); return new Response(JSON.stringify({ features: [f(1, 900, 'SBI'), f(2, 300), f(3, 12000, 'Far')] })); };
  try {
    const r = await PROVIDERS.photon.search(categoryById('atm'), { center: [77.2, 28.6], limit: 40 });
    assert.deepEqual(r.places.map((p) => [p.id, p.name, p.kind]), [['n2', '', 'atm'], ['n1', 'SBI', 'atm']]);
    assert.deepEqual(['lat', 'lon', 'radius', 'dedupe'].map((k) => asked.searchParams.get(k)), ['28.60000', '77.20000', '10', '0']);
    globalThis.fetch = async () => new Response('{"message":"x"}');
    await assert.rejects(PROVIDERS.photon.search(categoryById('atm'), { center: [77.2, 28.6], limit: 40 }));
  } finally { globalThis.fetch = real; }
});

/** Made-up providers: each is [milliseconds until the answer, places found or an Error, complete]. */
async function race(spec, { signal, keep = false } = {}) {
  if (!keep) forgetFailures();
  const asked = [], stopped = [];
  const providers = Object.fromEntries(Object.entries(spec).map(([id, [ms, answer, complete]]) => [id, {
    complete,
    async search(cat, o) {
      asked.push(id);
      try { await sleep(ms, o.signal); } catch (e) { stopped.push(id); throw e; }
      if (answer instanceof Error) throw answer;
      return { places: Array.from({ length: answer }, (_, i) => ({ id: `${id}${i}` })), radius: 1 };
    },
  }]));
  try { return { asked, stopped, ...(await searchCategory({}, { center: [0, 0], ids: Object.keys(spec), providers, patience: 40, signal })) }; }
  catch (error) { return { asked, stopped, error }; }
}

test('the next provider is asked only when the first fails or is slow', async () => {
  const down = new Error('down');
  let r = await race({ a: [1, 3, true], b: [1, 3, false] });
  assert.deepEqual([r.provider, r.asked], ['a', ['a']]);
  r = await race({ a: [1, down, true], b: [1, 3, false] });
  assert.equal(r.provider, 'b');
  r = await race({ a: [1, 3, true], b: [1, 3, false] }, { keep: true }); // a failed just now: b goes first
  assert.deepEqual([r.provider, r.asked], ['b', ['b']]);
  r = await race({ a: [2000, 3, true], b: [1, 3, false] });
  await sleep(1);
  assert.deepEqual([r.provider, r.asked, r.stopped], ['b', ['a', 'b'], ['a']]);
});

test('"nothing here" is only believed from a provider that knows', async () => {
  const down = new Error('down');
  let r = await race({ a: [1, 0, true], b: [1, 3, false] });
  assert.deepEqual([r.provider, r.places], ['a', []]);
  r = await race({ a: [1, down, true], b: [1, 0, false] });
  assert.equal(r.error, down);
  r = await race({ a: [80, 0, true], b: [1, 0, false] }); // b is quicker, but does not know
  assert.deepEqual([r.provider, r.places], ['a', []]);
  r = await race({ a: [1, down, true], b: [1, down, false] });
  assert.equal(r.error, down);
});

test('leaving the screen stops the search and is not a failure', async () => {
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 10);
  const r = await race({ a: [500, 3, true], b: [1, 3, false] }, { signal: ctl.signal });
  assert.ok(isAbort(r.error));
  assert.deepEqual((await race({ a: [1, 1, true], b: [1, 1, false] }, { keep: true })).asked, ['a']);
});
