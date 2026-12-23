import test from 'node:test';
import assert from 'node:assert/strict';
import { Updates } from '../js/updates.js';

/** A service worker of a version; `silent` ones are from before versions could be asked. */
const worker = (version, { silent } = {}) => Object.assign(new EventTarget(), {
  version, state: 'activated',
  postMessage(data, [port]) { if (!silent && data.ask === 'version') port.postMessage(version); },
});
/** The browser's side. `next` is what the server has: a worker, null (nothing new) or an Error. */
function phone(controller, next = null) {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const sw = Object.assign(new EventTarget(), {
    controller, asked: 0, next,
    reg: { active: controller, installing: null, waiting: null },
    async getRegistration() { return this.reg; },
    takeOver(w) { this.reg.active = w; this.controller = w; this.dispatchEvent(new Event('controllerchange')); },
  });
  sw.reg.update = async () => {
    sw.asked++;
    if (sw.next instanceof Error) throw sw.next;
    if (!sw.next) return;
    const w = sw.next; sw.next = null;
    w.state = 'installing'; sw.reg.installing = w;
    setTimeout(() => {
      sw.reg.installing = null;
      if (w.breaks) { w.state = 'redundant'; w.dispatchEvent(new Event('statechange')); return; }
      w.state = 'activated'; sw.reg.active = w; w.dispatchEvent(new Event('statechange'));
      setTimeout(() => sw.takeOver(w), 5);
    }, 5);
  };
  return { sw, page };
}

test('says which version is running, also when a newer one has taken over', async () => {
  const { sw, page } = phone(worker('h1'));
  let told = 0;
  const u = new Updates(sw, { page, onReady: () => told++ });
  assert.equal(await u.known, 'h1');
  sw.takeOver(worker('h2'));
  assert.deepEqual([u.ready, told, u.version], [true, 1, 'h1']);
  sw.takeOver(worker('h3'));
  assert.equal(told, 1); // once is enough
});

test('the first visit is no update, and gets its version when the app is saved', async () => {
  const { sw, page } = phone(null);
  let told = 0;
  const u = new Updates(sw, { page, onReady: () => told++ });
  assert.equal(await u.known, null);
  sw.takeOver(worker('h1'));
  assert.equal(await u.known, 'h1');
  assert.deepEqual([u.ready, told], [false, 0]);
  sw.takeOver(worker('h2')); // but the next one is
  assert.deepEqual([u.ready, told], [true, 1]);
});

test('a newer version that took over while the app was starting is noticed', () => {
  const old = worker('h1');
  const { sw, page } = phone(worker('h2'));
  let told = 0;
  const u = new Updates(sw, { page, atStart: old, onReady: () => told++ });
  assert.deepEqual([u.ready, told], [true, 1]);
});

test('looking for a new version: none, one, one that breaks off, no internet', async () => {
  let { sw, page } = phone(worker('h1'));
  assert.equal(await new Updates(sw, { page }).check(), 'newest');
  ({ sw, page } = phone(worker('h1'), worker('h2')));
  let told = 0;
  const u = new Updates(sw, { page, onReady: () => told++ });
  assert.equal(await u.check(), 'ready');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([u.ready, told], [true, 1]); // not told twice
  ({ sw, page } = phone(worker('h1'), Object.assign(worker('h2'), { breaks: true })));
  const v = new Updates(sw, { page });
  assert.deepEqual([await v.check(), v.ready], ['failed', false]);
  ({ sw, page } = phone(worker('h1'), new TypeError('no internet')));
  await assert.rejects(new Updates(sw, { page }).check());
});

test('coming back to the app after an hour looks again; with one ready it is offered again', async () => {
  const { sw, page } = phone(worker('h1'));
  let time = 0, told = 0;
  const u = new Updates(sw, { page, now: () => time, onReady: () => told++ });
  const back = async () => { page.dispatchEvent(new Event('visibilitychange')); await new Promise((r) => setTimeout(r, 20)); };
  await back();
  assert.equal(sw.asked, 0);
  time = 61 * 60000; sw.next = worker('h2');
  await back();
  assert.deepEqual([sw.asked, u.ready, told], [1, true, 1]);
  await back();
  assert.deepEqual([sw.asked, told], [1, 2]);
  page.visibilityState = 'hidden';
  await back();
  assert.equal(told, 2);
});

test('a version from before this can be asked has no number, and nothing hangs', async () => {
  const { sw, page } = phone(worker('h0', { silent: true }));
  assert.equal(await new Updates(sw, { page }).known, null);
  assert.equal(new Updates(undefined).ready, false); // a browser without service workers
});
