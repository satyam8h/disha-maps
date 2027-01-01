import test from 'node:test';
import assert from 'node:assert/strict';
import { toPhoto, names, choose, withoutPiles, seriesOf, captionOf, authorOf, photosFor, isCollage } from '../js/photos.js';
import { shows, liveAt } from '../js/live/at.js';
import { fileIn } from '../js/places.js';
import { wikiFile as file } from './ui/fixtures.mjs';

const ok = (name, more, opts) => !!toPhoto(file(name, more), opts);

test('a photo brings what its licence asks for: who took it, the licence and the original', () => {
  const p = toPhoto(file('Golghar 01.jpg', { lat: 25.62, lon: 85.139 }));
  assert.equal(p.author, 'Asha Rao'); assert.equal(p.licence, 'CC BY-SA 4.0');
  assert.equal(p.page, 'https://commons.wikimedia.org/wiki/File:Golghar_01.jpg');
  assert.match(p.image, /\/500px-Golghar_01\.jpg$/); assert.match(p.large, /\/960px-Golghar_01\.jpg$/);
  assert.equal(toPhoto(file('Small.jpg', { w: 800, h: 600 })).large, ''); // no bigger one exists
  assert.equal(authorOf('<b>This file is not in the public domain.</b> By <a href="//x/wiki/User:Yann">Yann</a>, please credit him in every use of it'), 'Yann');
  assert.equal(authorOf('This image is free for everybody'), '');
});

test('only photos of places, under free licences: no maps, drawings, papers, portraits or ministers', () => {
  assert.ok(ok('Patna Junction.jpg'));
  for (const n of ['Map of Patna.jpg', 'Logo of Patna University.jpg', 'Howrah Bridge Act, 1871.jpg', 'ISS047-E-100275 - View of Earth.jpg', 'Shri Ravi Kumar.jpg', 'Dr. Prashant Kumar.jpg', 'Train accident at Gaya.jpg']) assert.ok(!ok(n), n);
  assert.ok(!ok('Ravi.jpg', { folders: ['Portraits of men'] })); assert.ok(!ok('Singer.jpg', { folders: ['Unidentified men of India'] }));
  assert.ok(!ok('Gate.jpg', { licence: 'Fair use' })); assert.ok(!ok('Gate.jpg', { licence: 'CC BY-NC 4.0' })); assert.ok(!ok('Gate.png', { mime: 'image/png' })); assert.ok(!ok('Gate.jpg', { w: 300, h: 200 })); assert.ok(!ok('Banner.jpg', { w: 6000, h: 900 }));
  assert.ok(ok('Station.jpg', { licence: 'GODL-India' })); assert.ok(!ok('Suresh Prabhu inaugurating the station.jpg', { licence: 'GODL-India' }));
});

test('one that was only taken there must say what it shows', () => {
  const taken = { taken: true };
  assert.ok(ok('Market.jpg', {}, taken)); assert.ok(!ok('Market.jpg', { folders: [] }, taken));
  assert.ok(!ok('Lapwing.jpg', { folders: ['Images from Wiki Loves Birds India 2024', 'Vanellus cinereus'] }, taken)); assert.ok(!ok('Egg.jpg', { folders: ['Egg biryani'] }, taken));
});

test('a title names a place only when all of its name is there', () => {
  assert.ok(names('Gol Ghar at Patna , Bihar', { name: 'Golghar' })); assert.ok(names('Patna junction', { name: 'Patna Junction' }));
  assert.ok(!names('Bihar Museum - Patna 30', { name: 'Patna Museum' })); assert.ok(!names('Ram temple', { name: 'Ram' })); assert.ok(!names('Anything', { name: '' }));
  assert.ok(names('गोलघर पटना', { name: 'Golghar', rawName: 'गोलघर' }));
});

test('no series of twenty, no more than two old pictures, none twice, a video near the front', () => {
  const p = (f, more = {}) => ({ file: f, title: f, author: f, ...more });
  const some = choose([...Array(20).keys()].map((i) => p(`Museum ${i}.jpg`)).concat([p('Gate.jpg'), p('Gate.jpg'), p('A.jpg', { old: true }), p('B.jpg', { old: true }), p('C.jpg', { old: true }), p('Film.webm', { video: 'x' }), p('Lawn.jpg')]));
  assert.deepEqual(some.map((x) => x.file), ['Museum 0.jpg', 'Museum 1.jpg', 'Film.webm', 'Gate.jpg', 'Lawn.jpg', 'A.jpg', 'B.jpg'].map((x) => x)); 
  assert.equal(choose([...'abcdefghijklmnopqrst'].map((c) => p(`${c.repeat(5)}.jpg`, { old: c < 'd' }))).length, 12);
  assert.equal(choose([p('Gate.jpg')], { have: [p('Gate.jpg')] }).length, 0);
  const one = choose([...'abcdefg'].map((c) => p(`${c.repeat(5)}.jpg`, { author: 'X' })).concat(p('other.jpg')));
  assert.equal(one[4].file, 'other.jpg'); // one visitor's many come after everybody else's
});

test('the pile of photos in the middle of a city is not what is around a shop there', () => {
  const at = (author, lat) => ({ author, lat, lon: 77.2 });
  const left = withoutPiles([at('a', 28.1), at('b', 28.1), at('c', 28.1), at('a', 28.2), at('a', 28.2), at('a', 28.2), at('b', 28.3)]);
  assert.deepEqual(left.map((p) => p.lat), [28.2, 28.2, 28.2, 28.3]);
});

test('titles for people to read', () => {
  assert.equal(seriesOf('Bihar Museum - Patna (31)'), seriesOf('Bihar Museum - Patna 30'));
  assert.equal(captionOf('Aerial view, Patna (314731093)'), 'Aerial view, Patna'); assert.equal(captionOf('Maurya Lok - panoramio (2)'), 'Maurya Lok'); assert.equal(captionOf('IMG 20190203 1'), '');
  assert.equal(fileIn('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a0/Golghar_%E0%A5%AA.jpg/320px-x.jpg?utm=1'), 'Golghar ४.jpg'); assert.equal(fileIn('https://upload.wikimedia.org/wikipedia/en/a/a0/X.jpg'), ''); assert.equal(fileIn(''), '');
});

async function asking(answer, fn) {
  const was = globalThis.fetch, asked = [];
  globalThis.fetch = async (u) => { const url = new URL(u); asked.push(url); const out = answer(url, url.searchParams); return out ? { ok: true, json: async () => out } : { ok: false, status: 503, json: async () => ({}) }; };
  try { return [await fn(), asked]; } finally { globalThis.fetch = was; }
}
const entity = (lat, lon, folder = 'Golghar') => ({ entities: { Q1: { claims: { P373: [{ mainsnak: { datavalue: { value: folder } } }], ...(lat ? { P625: [{ mainsnak: { datavalue: { value: { latitude: lat, longitude: lon } } } }] } : {}) }, sitelinks: { enwiki: { title: 'Golghar' } } } } });
const place = (more) => ({ id: `t${Math.random()}`, name: 'Golghar', kind: 'attraction', lat: 25.62, lon: 85.139, ...more });
const three = () => ['Golghar front.jpg', 'Golghar stairs.jpg', 'Golghar night.jpg', 'Lawn.jpg'].map((n, index) => file(n, { index }));

test('the photos of a famous place come from its folder; one of a company or of somewhere else is not asked', async () => {
  const answer = (at) => (url, q) => (/wikidata/.test(url.host) ? at : q.get('generator') === 'categorymembers' ? { query: { pages: three() } } : { items: [], query: { pages: [] } });
  const [r] = await asking(answer(entity(25.6201, 85.1391)), () => photosFor(place(), { wikidata: 'Q1' }));
  assert.equal(r.of.length, 4); assert.equal(r.near.length, 0);
  for (const at of [entity(19, 72), entity(0, 0)]) { const [x] = await asking(answer(at), () => photosFor(place(), { wikidata: 'Q1' })); assert.equal(x.of.length, 0); }
});

test('without an article the folder of the photos taken right there is used, and the rest is only nearby', async () => {
  const [r, asked] = await asking((url, q) => (q.get('generator') === 'geosearch'
    ? { query: { pages: [file('Gol Ghar.jpg', { lat: 25.6201, lon: 85.139, folders: ['Golghar'] }), file('Ashok Rajpath.jpg', { lat: 25.621, lon: 85.139, folders: ['Roads in Patna'] })] } }
    : { query: { pages: three() } }), () => photosFor(place(), null));
  assert.equal(r.of.length, 5); assert.ok(asked.some((u) => u.searchParams.get('gcmtitle') === 'Category:Golghar'));
  const [s] = await asking((url, q) => (q.get('generator') === 'geosearch' ? { query: { pages: [file('Ashok Rajpath.jpg', { lat: 25.621, lon: 85.139, folders: ['Roads in Patna'] })] } } : null), () => photosFor(place({ name: 'Ravi Store', kind: 'shop' }), null));
  assert.equal(s.of.length, 0); assert.equal(s.near[0].file, 'Ashok Rajpath.jpg'); assert.ok(s.near[0].away > 100);
});

test('any photo taken in a town is one of the town, streets before food', async () => {
  const [r] = await asking((url, q) => (q.get('generator') === 'geosearch' ? { query: { pages: [file('Big tree.jpg', { lat: 25.7, lon: 85.1, index: 1, folders: ['Ficus'] }), file('Mela ground road.jpg', { lat: 25.71, lon: 85.1, index: 2 })] } } : null), () => photosFor(place({ name: 'Sonepur', kind: 'town' }), {}));
  assert.deepEqual(r.of.map((p) => p.title), ['Mela ground road', 'Big tree']); assert.equal(r.near.length, 0);
});

test("the picture that leads Wikipedia's article gets the name of who took it", async () => {
  const have = { image: 'x', wikipedia: true, file: 'Golghar stairs.jpg' };
  const [r] = await asking((url, q) => (/wikidata/.test(url.host) ? entity(25.62, 85.139) : q.get('generator') === 'categorymembers' ? { query: { pages: three() } } : { items: [], query: { pages: [] } }), () => photosFor(place(), { wikidata: 'Q1' }, { have }));
  assert.equal(r.of[0].file, 'Golghar stairs.jpg'); assert.equal(r.of[0].author, 'Asha Rao'); assert.equal(r.of.length, 4);
});

test('a collage is not for a card, a winner of the contest that is judged with "Montage" is', () => {
  for (const n of ['Allahabad Montage II Dec 2014.jpg', 'Collage of Patna.jpg']) { assert.ok(!ok(n), n); assert.ok(isCollage(n), n); }
  assert.ok(!ok('City.jpg', { folders: ['Montages of Prayagraj'] }));
  for (const about of ['Anticlockwise from top : Hajipur railway station, Old Gandak Bridge', 'Clockwise from top left: a fort, a park', 'From top left to right: a fort', 'A <b>montage</b> photograph of the city']) assert.ok(!ok('Hajipur major views.jpg', { about }), about);
  assert.ok(ok('Sea Link.jpg', { folders: ['Images from WLM 2021 India under review by Montage tool'], about: 'The bridge, seen from the top of a tower' }));
  assert.ok(!isCollage('Golghar 01.jpg')); assert.ok(!isCollage(''));
});

test('instead of the collage that leads an article a wide photo of something to see comes first', async () => {
  const town = place({ name: 'Hajipur', kind: 'city' }), info = { wikidata: 'Q1' };
  const shots = (...l) => (url, q) => (/wikidata/.test(url.host) ? entity(25.62, 85.139) : q.get('generator') === 'images' ? { query: { pages: l } } : /media-list/.test(url.pathname) ? { items: l.map((p) => ({ title: p.title })) } : { query: { pages: [] } });
  const views = file('Major views.jpg', { about: 'Anticlockwise from top: a station, a bridge' }), shrine = file('Small temple.jpg', { w: 2000, h: 3000 }), bridge = file('Old bridge.jpg');
  const lead = (name) => ({ image: 'x', wikipedia: true, file: name });
  for (const name of ['Major views.jpg', 'Hajipur Montage.jpg']) {
    const [r] = await asking(shots(views, shrine, bridge), () => photosFor({ ...town, id: name }, info, { have: lead(name) }));
    assert.deepEqual(r.of.map((p) => p.file), ['Old bridge.jpg', 'Small temple.jpg']); assert.equal(r.instead, true);
  }
  const [alone] = await asking(shots(views), () => photosFor({ ...town, id: 'alone' }, info, { have: lead('Major views.jpg') }));
  assert.equal(alone.of.length, 0); assert.ok(!alone.instead); // better than no photo at all
  const [as] = await asking(shots(shrine, bridge), () => photosFor({ ...town, id: 'as' }, info, { have: lead('Small temple.jpg') }));
  assert.deepEqual(as.of.map((p) => p.file), ['Small temple.jpg', 'Old bridge.jpg']); assert.ok(!as.instead);
});

test('no answer means no photos, never an error, and is not remembered', async () => {
  const at = place();
  const [r] = await asking(() => null, () => photosFor(at, { wikidata: 'Q1' }));
  assert.deepEqual(r, { of: [], near: [] });
  const [again, asked] = await asking((url) => (/wikidata/.test(url.host) ? entity(25.62, 85.139) : { items: [], query: { pages: three() } }), () => photosFor(at, { wikidata: 'Q1' }));
  assert.ok(again.of.length); assert.ok(asked.length);
  const [, none] = await asking(() => null, () => photosFor(place({ isPin: true }), null)); assert.equal(none.length, 0);
});

test("a stream belongs to the temple that has its name, and to the town it is in", () => {
  const cam = { name: 'Banke Bihari Temple', lat: 27.57976, lon: 77.69051 }, at = (name, kind, dLat = 0.001) => ({ name, kind, lat: cam.lat + dLat, lon: cam.lon });
  assert.ok(shows(cam, at('Shri Banke Bihari Mandir', 'worship'))); assert.ok(!shows(cam, at('Radha Vallabh Temple', 'worship'))); assert.ok(!shows(cam, at('Banke Bihari Temple', 'worship', 0.1)));
  assert.ok(shows(cam, at('Vrindavan', 'town', 0.01))); assert.ok(!shows(cam, at('Mathura', 'village', 0.1)));
});

test('a stream is on the card only while it is live, and nobody is asked about a place without one', async () => {
  const cam = { id: 'yt:b', kind: 'live', name: 'Banke Bihari Temple', lat: 27.57976, lon: 77.69051, views: [{ yt: { c: 'UC' } }] };
  const catalog = { loadIndex: async () => {}, hasCell: () => true, tile: async () => [cam, { ...cam, id: 'p', kind: 'page', views: [] }] };
  let asked = 0; const air = (v) => ({ check: async () => { asked++; }, liveVideo: () => v });
  const at = { name: 'Banke Bihari Temple', kind: 'worship', lat: cam.lat, lon: cam.lon };
  const on = await liveAt({}, at, { catalog, air: air('abcdefghijk') }); assert.equal(on.id, 'yt:b'); assert.equal(on.views[0].yt.v, 'abcdefghijk');
  assert.equal(await liveAt({}, at, { catalog, air: air(null) }), null); assert.equal(asked, 2);
  assert.equal(await liveAt({}, { ...at, name: 'Ravi Store' }, { catalog, air: air('abcdefghijk') }), null); assert.equal(asked, 2);
});
