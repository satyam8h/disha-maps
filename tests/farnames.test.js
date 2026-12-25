// Finding places by name from anywhere in India (js/farnames.js), and one way of writing for names (js/fold.js).
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CONFIG } from '../js/config.js';
import { keys, readyFor } from '../js/fold.js';
import { findFar, forgetNames } from '../js/farnames.js';
import { forgetMorePlaces } from '../js/moreplaces.js';
import { forgetOwnPlaces } from '../js/ownplaces.js';
import { suggest, searchText } from '../js/search.js';

const PATNA = { lat: 25.61, lon: 85.14 }, RANCHI = { lat: 23.36, lon: 85.33 };
const O = (n) => `o${String(n).padStart(32, '0')}`, i5 = (v) => Math.round(v * 1e5);
const row = (n, name, lat, lon, tags = {}) => [O(n), lat, lon, { name, amenity: 'restaurant', ...tags }, 2, 'o'];
const PLACES = [
  row(1, 'Birsa Sweets', 23.37, 85.33, { 'addr:full': 'Main Road, Ranchi, 834001' }), row(2, 'Birsa Sweets', 28.8, 79.03),
  row(3, 'State Bank of India, Main Branch', 23.361, 85.331, { amenity: 'bank' }), row(4, 'Zenith Hospital', 23.362, 85.334, { amenity: 'hospital' }),
  row(5, 'Chaudhary Vidyalaya', 28.81, 79.02, { amenity: 'school' }), row(6, 'Delhi Public School', 25.62, 85.15, { amenity: 'school' }), row(7, 'चौधरी स्टोर', 28.8, 79.021, { shop: 'yes' }),
];
const DISTRICTS = [['Ranchi', 'Jharkhand'], ['Rampur', 'Uttar Pradesh'], ['Patna', 'Bihar'], ['Delhi', 'Delhi']], where = [0, 1, 0, 0, 1, 2, 1];
const TOWNS = { ranci: [['Ranchi', 23.36, 85.33, 0, 0, 1000000, '']], rampur: [['Rampur', 28.8, 79.03, 1, 1, 300000, ''], ['Rampura', 24.5, 75.4, 1, 1, 400000, ''], ['Rampur', 25.5, 85.0, 2, 5, 300, 'Punpun']], kajuri: [['Khajuri', 25.4, 85.3, 2, 3, 900, 'Naubatpur']], deli: [['Delhi', 28.66, 77.21, 3, 0, 16000000, '']], hospital: [['Hospital', 25.6, 85.1, 2, 5, 10, '']] };
const COMMON = 'bank state school skul public publik store hospital branch branc main india svits indi';

let files, asked, photon, gone;
function build() {
  files = {};
  const all = {}, posts = {};
  PLACES.forEach((p, i) => {
    const key = `0_${Math.floor((p[2] + 180) / 2)}_${Math.floor((p[1] + 90) / 2)}`;
    (all[key] ||= []).push(p);
    for (const k of new Set(keys(p[3].name))) if (!COMMON.split(' ').includes(k)) (posts[k] ||= []).push([p[3].name, i5(p[1]), i5(p[2]), where[i]].join('\t'));
  });
  const more = CONFIG.places.more, list = Object.keys(posts).sort(), towns = Object.keys(TOWNS).sort(), cut = list.length >> 1;
  const part = (from, o) => Object.fromEntries(from.map((k) => [k, o[k].join('\n')]));
  const lines = Object.fromEntries(towns.map((k) => [k, TOWNS[k].map(([n, a, b, ...r]) => [n, i5(a), i5(b), ...r].join('\t'))]));
  for (const [k, p] of Object.entries(all)) files[`${more}all/${k}.json.gz`] = { p };
  files[`${more}index.json`] = { v: 2, grid: { base: 2, levels: 6 }, all: { base: 2, levels: 9 }, cover: { west: 60, south: 5, step: 0.1, cols: 400, rows: 350, bits: Buffer.alloc(17500, 255).toString('base64') }, leaves: { all: Object.keys(all).join(' ') } };
  files[`${more}names/index.json`] = { v: 1, common: COMMON, first: [list[0], list[cut]].join('\n'), firstTown: [towns[0], towns[2]].join('\n'), districts: DISTRICTS };
  files[`${more}names/p/0.json.gz`] = part(list.slice(0, cut), posts); files[`${more}names/p/1.json.gz`] = part(list.slice(cut), posts);
  files[`${more}names/t/0.json.gz`] = part(towns.slice(0, 2), lines); files[`${more}names/t/1.json.gz`] = part(towns.slice(2), lines);
}
const real = globalThis.fetch;
beforeEach(async () => {
  await readyFor('क');
  build(); asked = []; photon = []; gone = null;
  forgetNames(); forgetMorePlaces(); forgetOwnPlaces();
  globalThis.fetch = async (url) => {
    url = String(url); asked.push(url);
    if (gone?.test(url)) throw new TypeError('Failed to fetch');
    if (url.startsWith(CONFIG.photon)) return new Response(JSON.stringify({ features: photon }));
    const f = files[url];
    return f ? new Response(url.endsWith('.gz') ? gzipSync(JSON.stringify(f)) : JSON.stringify(f)) : new Response('', { status: 404 });
  };
});
afterEach(() => { globalThis.fetch = real; });
const names = (list) => list.map((x) => x.element.id);

test('names are written as the files are: the same letters as states/fold.py makes', () => {
  const list = JSON.parse(fs.readFileSync(new URL('./fixtures/fold.json', import.meta.url)));
  assert.ok(list.length > 1000);
  for (const [name, want] of list) assert.equal(keys(name).join(' '), want, name);
});

test('other spellings and other scripts of one name are alike', () => {
  for (const [a, ...others] of [['Choudhary Vidhyalaya', 'Chaudhari Vidyalay'], ['Kanpur', 'कानपुर'], ['Ludhiana', 'ਲੁਧਿਆਣਾ'], ['Chennai', 'சென்னை'], ['Bengaluru', 'ಬೆಂಗಳೂರು'], ['Muzaffarpur', 'मुज़फ़्फ़रपुर']]) for (const b of others) assert.deepEqual(keys(a), keys(b));
  assert.notDeepEqual(keys('Patna'), keys('Panna'));
});

test('a town in the search: the places there, wherever someone is', async () => {
  assert.deepEqual(names((await findFar('birsa sweets ranchi', PATNA)).inTown), [O(1)]);
  assert.deepEqual(names((await findFar('SBI Ranchi', PATNA)).inTown), [O(3)]);
  assert.deepEqual(names((await findFar('ranchi sbi', PATNA)).inTown), [O(3)]);
  assert.deepEqual(names((await findFar('sbi, main branch, Ranchi, Jharkhand', PATNA)).inTown), [O(3)]);
  assert.deepEqual(names((await findFar('रांची में एसबीआई', PATNA)).inTown), [O(3)]);
});

test('of towns with one name: the known one, and one near by; as it is spelled before what only sounds like it', async () => {
  const { inTown, towns } = await findFar('birsa sweets rampur', { lat: 20, lon: 77 });
  assert.deepEqual(names(inTown), [O(2)]);
  assert.deepEqual(towns, []);
  assert.deepEqual((await findFar('rampur', PATNA)).towns.map((t) => [t.name, t.address, t.label]), [['Rampur', 'Uttar Pradesh', 'Town'], ['Rampur', 'Punpun, Patna, Bihar', 'Village']]);
  assert.deepEqual((await findFar('rampur bihar', PATNA)).towns.map((t) => t.address), ['Punpun, Patna, Bihar']);
});

test('without a town: names from all over India, with their district', async () => {
  const { far, inTown } = await findFar('choudhary vidhyalay', PATNA);
  assert.deepEqual(far.map((x) => [x.element.id, x.area, x.exact]), [[O(5), 'Rampur, Uttar Pradesh', true]]);
  assert.deepEqual(inTown, []);
  assert.deepEqual(names((await findFar('chaudhri store', PATNA)).far), [O(7)]); // written in Hindi there
});

test('"Delhi Public School" is a name, not a public school in Delhi', async () => {
  PLACES.push(row(8, 'Anand Public School', 28.661, 77.211, { amenity: 'school' })); where.push(3);
  build(); files[`${CONFIG.places.more}names/index.json`].common = 'skul publik'; // (Delhi is not a common word here, so the name is listed under it)
  const { inTown, far } = await findFar('delhi public school', PATNA);
  assert.deepEqual([names(inTown), names(far)], [[], [O(6)]]);
  PLACES.pop(); where.pop();
});

test('a word for a kind of place is no village, even where there is one of that name', async () => {
  assert.deepEqual(await findFar('hospital', PATNA), { inTown: [], far: [], towns: [] });
  assert.deepEqual((await findFar('zenith hospital', PATNA)).inTown, []);
});

test('few files are read, and without them there is just nothing', async () => {
  await findFar('birsa sweets ranchi', PATNA);
  assert.ok(asked.filter((u) => /names\/[pt]/.test(u)).length <= 4);
  gone = /names/; forgetNames();
  assert.deepEqual(await findFar('birsa sweets ranchi', PATNA), { inTown: [], far: [], towns: [] });
});

test('the search box: the service first, then ours with their district, and ours alone when it is down', async () => {
  photon = [{ geometry: { coordinates: [77.6, 12.9] }, properties: { osm_id: 1, osm_type: 'N', osm_key: 'shop', osm_value: 'yes', name: 'Sweets of Ranchi and Birsa' } }];
  assert.deepEqual((await suggest('birsa sweets ranchi', PATNA)).map((p) => p.name), ['Sweets of Ranchi and Birsa', 'Birsa Sweets']);
  gone = /photon|nominatim/;
  const [p] = await searchText('choudhary vidyalaya', PATNA);
  assert.deepEqual([p.id, p.address], [O(5), 'Rampur, Uttar Pradesh']);
  const [village] = await searchText('khajuri', { ...RANCHI });
  assert.deepEqual([village.name, village.kind, village.address, village.id], ['Khajuri', 'village', 'Naubatpur, Patna, Bihar', 'm:85.30000,25.40000']);
});

test('a search service that does not answer keeps nobody waiting for what we know ourselves', async () => {
  const usual = globalThis.fetch;
  globalThis.fetch = (url, o) => (String(url).startsWith(CONFIG.photon) ? new Promise((_, no) => { o?.signal?.addEventListener('abort', () => no(new DOMException('', 'AbortError'))); }) : usual(url, o));
  const t = Date.now();
  assert.equal((await suggest('zenith hospital ranchi', PATNA))[0].id, O(4));
  assert.ok(Date.now() - t < 5000);
});
