// "Is this place here?" on the phone (js/answers.js): what counts here, what is sent, and what others agree on.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
const { answer, asSaid, askOthers, originOf, tell, forgetAsked } = await import('../js/answers.js');
const { setOthers, hiddenPlaces, setSetting, setPlaceAnswer, setJSON } = await import('../js/storage.js');

const O = (n) => `o${String(n).padStart(32, '0')}`, PLACE = { id: O(1), lat: 25.6, lon: 85.1, spot: 2, name: 'School' }, NONE = { gone: [], doubt: [], here: [], moved: {} };
const real = globalThis.fetch;
let sent, status, file;
beforeEach(() => {
  kept.clear(); setSetting('shareAnswers', true); setOthers(NONE); setJSON('here', {}); setPlaceAnswer('x', null); forgetAsked();
  sent = []; status = 200; file = null;
  globalThis.fetch = async (url, o) => { if (String(url).endsWith('answers.json')) return new Response(JSON.stringify(file), { status: file ? 200 : 404 }); sent.push(JSON.parse(o.body)); return new Response('{}', { status }); };
});
afterEach(() => { forgetAsked(); globalThis.fetch = real; });
const plain = () => sent.map(({ me, v, ...a }) => a);

test('yes makes the spot sure on this phone, another spot moves it, and taking it back restores what our files say', () => {
  answer(PLACE, 'yes');
  let p = asSaid(PLACE);
  assert.deepEqual([p.lat, p.lon, p.spot], [25.6, 85.1, 0]);
  answer(p, [25.61, 85.11]);
  p = asSaid(p);
  assert.deepEqual([p.lat, p.lon, p.spot, originOf(p.id, p)], [25.61, 85.11, 0, [25.6, 85.1]]);
  answer(p, null);
  assert.deepEqual(asSaid(p), PLACE);
  assert.equal(asSaid(PLACE), PLACE); // the very same object: nothing to do for a million others
});

test('each answer is sent once, with nothing but the place, the answer and a random number', async () => {
  answer(PLACE, 'yes'); answer({ ...PLACE, id: O(2) }, [25.61, 85.11]);
  await tell(); await tell();
  assert.deepEqual(plain(), [{ place: O(1), say: 'yes' }, { place: O(2), say: 'moved', at: [25.61, 85.11], from: [25.6, 85.1] }]);
  assert.match(sent[0].me, /^[0-9a-f]{32}$/); assert.equal(sent[0].me, sent[1].me);
});

test('taken back at once it is never sent; taken back later the server hears of it', async () => {
  answer(PLACE, 'no'); answer(PLACE, null);
  await tell();
  assert.deepEqual(sent, []);
  answer(PLACE, 'no'); await tell(); answer(PLACE, null); await tell();
  assert.deepEqual(plain(), [{ place: O(1), say: 'no' }, { place: O(1), say: '' }]);
});

test('with sharing off, and for answers from before there was a server, nothing is sent', async () => {
  setPlaceAnswer(O(3), 'no'); // from an older version of the app
  setSetting('shareAnswers', false);
  answer(PLACE, 'no');
  await tell();
  setSetting('shareAnswers', true);
  await tell();
  answer({ ...PLACE, id: O(3) }, null);
  await tell();
  assert.deepEqual(sent, []);
  assert.ok(hiddenPlaces().has(O(1)));
});

test('sharing turned off after an answer was sent: taking it back still takes it off the server', async () => {
  answer(PLACE, 'no'); await tell();
  setSetting('shareAnswers', false);
  answer(PLACE, 'yes'); await tell();
  assert.deepEqual(plain(), [{ place: O(1), say: 'no' }, { place: O(1), say: '' }]);
});

test('a server that is busy gets it another time; one that refuses it is not asked for ever', async () => {
  answer(PLACE, 'yes');
  status = 503; await tell(); status = 429; await tell(); status = 400; await tell(); status = 200; await tell();
  assert.equal(sent.length, 3);
});

test('what others agree on is applied, but this person knows better', async () => {
  file = { v: 1, built: 'a', gone: [O(1), O(4)], doubt: [O(5)], here: [O(2)], moved: { [O(3)]: [25.61, 85.11, 25.6, 85.1], [O(6)]: [28, 77, 25.6, 85.1], [O(7)]: 'x' } };
  setPlaceAnswer(O(4), 'yes');
  await askOthers();
  const as = (n) => asSaid({ ...PLACE, id: O(n) });
  assert.deepEqual([...hiddenPlaces()], [O(1)]);
  assert.deepEqual([2, 3, 5, 6, 7].map((n) => [as(n).crowd, as(n).spot, as(n).lat]), [['here', 0, 25.6], ['moved', 0, 25.61], ['doubt', 2, 25.6], [undefined, 2, 25.6], [undefined, 2, 25.6]]);
  assert.deepEqual(originOf(O(3), as(3)), [25.6, 85.1]);
});

test('a missing or broken file changes nothing', async () => {
  setOthers({ ...NONE, gone: [O(1)] });
  await askOthers();
  for (const bad of [{ v: 2 }, { v: 1, gone: 'x' }, []]) { forgetAsked(); file = bad; await askOthers(); }
  assert.deepEqual([...hiddenPlaces()], [O(1)]);
});
