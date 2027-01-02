// Browser test for Disha Live (public cameras), against a fake camera catalogue (fixtures.mjs)
// and fake camera servers (harness.mjs). Checks the flows and the honesty rules: nothing is
// called live unless it plays as live, nothing plays while navigating or at driving speed, and
// the camera list says when it cannot load.
//
//   node tests/ui/live.mjs          screenshots go to $SHOTS (default ./screenshots)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serve, launch, open, waitBoot, newState, PHONE, DESKTOP } from './harness.mjs';
import HI from '../../js/i18n-hi.js';

const SHOTS = process.env.SHOTS || './screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ok   ${name}`); }
  catch (e) { results.push({ name, ok: false, err: e }); console.log(`  FAIL ${name}\n       ${String(e.message || e).split('\n').slice(0, 6).join('\n       ')}`); }
}
const shot = async (page, name) => { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.innerText || '', sel);
const view = (page) => page.evaluate(() => window.__disha?.router.viewName);
const settle = (page, ms = 300) => page.waitForTimeout(ms);
const jump = (page, lon, lat, zoom) => page.evaluate(([x, y, z]) => window.__disha.map.jumpTo([x, y], z), [lon, lat, zoom]);
const markers = (page, sel) => page.locator(`#map ${sel}`).count();

async function fresh(browser, base, opts = {}) {
  const o = await open(browser, base, opts);
  await waitBoot(o.page);
  await settle(o.page, 350);
  return o;
}

async function openLive(page) {
  await page.click('#c-live');
  await page.locator('#panel .live-view').waitFor({ timeout: 5000 });
  await settle(page, 400);
}

async function openCameraRow(page, name) {
  await page.locator('#panel .cam-row', { hasText: name }).first().click();
  await page.locator('#panel .cam-view .view-title', { hasText: name }).waitFor({ timeout: 5000 });
  await settle(page, 400);
}

/** A camera that is off air is not on the map, but a link to it still opens it. */
async function openLink(page, id, name) {
  await page.evaluate((i) => window.dishaOpenLink(`?cam=${i}&ll=28.61,77.22`), id);
  await page.locator('#panel .cam-view .view-title', { hasText: name }).waitFor({ timeout: 5000 });
  await settle(page, 400);
}

const server = await serve();
const browser = await launch();
const base = server.url;

try {
  // ============================================================================================
  console.log('\nLive · the layer and the panel');
  {
    const { page, errors, state, context } = await fresh(browser, base);
    await step('Live is not loaded until it is opened', async () => {
      assert.equal(state.requests.filter((r) => r.includes('disha-live-data')).length, 0);
      const loaded = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /\/js\/live\/(index|layer|catalog|player)\.js/.test(e.name)).length);
      assert.equal(loaded, 0);
    });
    await step('the Live button opens the panel; zoomed out, the map shows counts per area', async () => {
      await openLive(page);
      assert.equal(await view(page), 'live');
      assert.equal(await page.evaluate(() => document.getElementById('c-live').classList.contains('on')), true);
      await page.locator('#map .mk-camgroup').first().waitFor({ timeout: 5000 });
      const counts = await page.$$eval('#map .mk-camgroup', (els) => els.map((e) => e.textContent));
      assert.ok(counts.length >= 1, 'no count bubbles');
      // 12 in the list; not counted: two streams that are off air, a broken photo camera, a page to link to
      assert.equal(counts.map(Number).reduce((a, b) => a + b, 0), 8);
      assert.match(await text(page, '#panel .view-sub'), /8 cameras to see/);
      await shot(page, 'live-01-overview');
    });
    await step('zooming in shows the cameras, from squares it already has, nearest first', async () => {
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#map .mk-cam').first().waitFor({ timeout: 5000 });
      const tiles = state.requests.filter((r) => /tiles\//.test(r));
      assert.deepEqual(tiles.map((r) => r.split('/').pop()).sort(), ['64_25.json', '64_29.json'], 'each square once');
      assert.match(await text(page, '#panel .view-sub'), /cameras on the map/);
      const rows = await page.$$eval('#panel .cam-row .item-title', (els) => els.map((e) => e.textContent));
      assert.ok(rows.length >= 5, rows.join(', '));
      assert.ok(rows.includes('MG Road Junction'));
      await shot(page, 'live-02-cameras');
    });
    await step('the filter shows only video cameras, then only photos', async () => {
      await page.locator('#panel .live-filter button', { hasText: 'Video' }).click();
      await settle(page, 400);
      const vids = await page.$$eval('#panel .cam-row .item-title', (els) => els.map((e) => e.textContent));
      assert.ok(vids.every((n) => /clip|stream|darshan/i.test(n)), vids.join(', '));
      assert.equal(await page.locator('#map .mk-cam.pic').count(), 0);
      await page.locator('#panel .live-filter button', { hasText: 'Photos' }).click();
      await settle(page, 400);
      assert.equal(await page.locator('#map .mk-cam.vid').count(), 0);
      await page.locator('#panel .live-filter button', { hasText: 'All' }).click();
      await settle(page, 400);
    });
    await step('a camera that failed its last check is not shown', async () => {
      await jump(page, 77.64, 12.96, 14);
      await settle(page, 600);
      assert.equal(await page.locator('#map .mk-cam.bad, #map .mk-cam[aria-label^="Old Airport Road"]').count(), 0);
    });
    await step('markers are drawn for the screen and around it, not for the whole square', async () => {
      // at zoom 16 on MG Road the far cameras (Hebbal, 2 km north; Silk Board, 6 km south) are not drawn
      await jump(page, 77.6003, 12.9752, 16);
      await page.locator('#map .mk-cam[aria-label^="MG Road Junction"]').waitFor({ timeout: 5000 });
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Hebbal"], #map .mk-cam[aria-label^="Silk Board"]').count(), 0);
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#map .mk-cam[aria-label^="MG Road Junction"]').waitFor({ timeout: 5000 });
    });
    await step('tapping a camera marker opens it', async () => {
      const el = page.locator('#map .mk-cam[aria-label^="MG Road Junction"]');
      await el.click();
      await page.locator('#panel .cam-view').waitFor({ timeout: 5000 });
      assert.equal(await view(page), 'camera');
      assert.equal(await page.evaluate(() => document.querySelector('#map .mk-cam[aria-label^="MG Road Junction"]').classList.contains('sel')), true);
    });
    await step('a photo camera: says Photo, never live; shows when Disha last saw it working; credit and licence', async () => {
      const t = await text(page, '#panel-scroll');
      const top = (await text(page, '#panel .cam-facts')) + (await text(page, '#panel .cam-media'));
      assert.match(top, /Photo/);
      assert.ok(!/\bLIVE\b|Live video/.test(top), 'a photo must not be called live');
      assert.match(t, /Working when checked 1 hour ago/);
      assert.match(t, /A new photo about every 5 minutes/);
      assert.match(t, /Looking northeast/);
      assert.match(t, /Source: the test road agency, CC BY 4.0/);
      assert.match(t, /Never use it to decide that a road is safe/);
      const src = await page.getAttribute('#panel .cam-media img.cam-img', 'src');
      assert.match(src, /^https:\/\/cams\.example\/photo1\.jpg\?disha=\d+$/);
      assert.equal(await page.locator('#panel .cam-live:not([hidden])').count(), 0);
      await shot(page, 'live-03-photo');
    });
    await step('save keeps the camera on this phone; it shows under Saved cameras', async () => {
      await page.locator('#panel .cam-acts .pill', { hasText: 'Save' }).click();
      await settle(page);
      assert.match(await text(page, '#toasts'), /Camera saved on this phone/);
      assert.ok((await text(page, '#panel .cam-acts')).includes('Saved'));
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await settle(page, 400);
      assert.match(await text(page, '#panel-scroll'), /saved cameras[\s\S]*MG Road Junction/i);
    });
    await step('share gives a link that opens this camera', async () => {
      await openCameraRow(page, 'MG Road Junction');
      await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (s) => { window.__copied = s; }; });
      await page.locator('#panel .cam-acts .pill', { hasText: 'Share' }).click();
      await settle(page);
      const link = await page.evaluate(() => window.__copied);
      assert.match(link, /\?cam=fx%3Aphoto1&ll=12\.97520%2C77\.60030$/);
    });
    await step('a camera with two views offers both', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await openCameraRow(page, 'Cubbon Road, two views');
      const pills = await page.$$eval('#panel .cam-views .pill', (els) => els.map((e) => e.textContent));
      assert.deepEqual(pills, ['View 1', 'View 2']);
      await page.locator('#panel .cam-views .pill', { hasText: 'View 2' }).click();
      await settle(page);
      assert.match(await page.getAttribute('#panel .cam-media img.cam-img', 'src'), /multi2\.jpg/);
      assert.match(await text(page, '#panel-scroll'), /Not checked by Disha yet/);
    });
    await step('a video clip that fails falls back to its photo and says so', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await openCameraRow(page, 'Brigade Road clip');
      assert.match(await text(page, '#panel .cam-facts'), /Recent video clip/);
      await page.locator('#panel .cam-note', { hasText: 'here is the latest photo' }).waitFor({ timeout: 6000 });
      assert.match(await page.getAttribute('#panel .cam-media img.cam-img', 'src'), /clip1\.jpg/);
      assert.equal(await page.locator('#panel .cam-live:not([hidden])').count(), 0, 'no LIVE on a clip');
    });
    await step('a phone that plays HLS itself gets the stream directly, without hls.js', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await page.evaluate(() => { const o = HTMLMediaElement.prototype.canPlayType; window.__canPlay = o; HTMLMediaElement.prototype.canPlayType = function (t) { return /mpegurl/i.test(t) ? 'maybe' : o.call(this, t); }; });
      await page.evaluate(() => {
        window.__videoSrc = [];
        const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
        Object.defineProperty(HTMLMediaElement.prototype, 'src', { configurable: true, get() { return d.get.call(this); }, set(v) { window.__videoSrc.push(v); d.set.call(this, v); } });
      });
      await openCameraRow(page, 'Hebbal Flyover stream');
      // the fake stream server answers 404: the photo takes over and says why
      await page.locator('#panel .cam-note', { hasText: 'isn’t working right now' }).waitFor({ timeout: 8000 });
      assert.ok((await page.evaluate(() => window.__videoSrc)).includes('https://stream.example/hebbal/playlist.m3u8'));
      assert.equal(state.requests.filter((r) => r.includes('hls.js')).length, 0);
      assert.match(await page.getAttribute('#panel .cam-media img.cam-img', 'src'), /hls1\.jpg/);
      await page.evaluate(() => { HTMLMediaElement.prototype.canPlayType = window.__canPlay; });
    });
    await step('a live stream loads hls.js only now, plays muted, and shows LIVE only once it plays', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await page.evaluate(() => { const o = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = function (t) { return /mpegurl/i.test(t) ? '' : o.call(this, t); }; });
      const before = state.requests.filter((r) => r.includes('hls.js')).length;
      await openCameraRow(page, 'Hebbal Flyover stream');
      assert.match(await text(page, '#panel .cam-facts'), /Live video/);
      assert.match(await text(page, '#panel .cam-facts'), /Video was live when checked 1\d min ago/);
      await page.waitForFunction(() => window.__hls && window.__hls.sources.length === 1, null, { timeout: 5000 });
      assert.equal(state.requests.filter((r) => r.includes('hls.js')).length, before + 1);
      assert.equal(await page.evaluate(() => window.__hls.sources[0]), 'https://stream.example/hebbal/playlist.m3u8');
      assert.equal(await page.evaluate(() => document.querySelector('#panel video.cam-video').muted), true);
      assert.equal(await page.locator('#panel .cam-live:not([hidden])').count(), 0, 'LIVE before anything played');
      await shot(page, 'live-04-stream');
    });
    await step('closing the camera stops the stream and lets it go', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      assert.equal(await page.evaluate(() => window.__hls.destroyed), 1);
      assert.equal(await page.locator('video').count(), 0);
    });
    await step('a stream that was down at the last check opens on its photo and offers the video', async () => {
      await jump(page, 77.6230, 12.9175, 14);
      await page.locator('#panel .cam-row', { hasText: 'Silk Board stream' }).waitFor({ timeout: 5000 });
      assert.match(await text(page, '#panel .cam-row[data-id="fx:hlsdown"]'), /Photo \(its video was down\)/);
      assert.equal(await page.locator('#map .mk-cam.pic[aria-label^="Silk Board"]').count(), 1, 'drawn as a photo camera');
      await openCameraRow(page, 'Silk Board stream');
      assert.match(await text(page, '#panel .cam-facts'), /Video was down when checked 20 min ago; the photo worked/);
      assert.match(await page.getAttribute('#panel .cam-media img.cam-img', 'src'), /silk\.jpg/);
      assert.match(await text(page, '#panel .cam-note'), /The video wasn’t working when Disha last checked/);
      await page.locator('#panel .cam-note .linkbtn', { hasText: 'Try the video' }).click();
      await page.waitForFunction(() => window.__hls && window.__hls.sources.includes('https://stream.example/silk/playlist.m3u8'), null, { timeout: 5000 });
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#panel .cam-row').first().waitFor();
    });
    await step('a YouTube stream plays muted in the privacy-enhanced player, with who streams it and when', async () => {
      await openCameraRow(page, 'Temple live darshan');
      const src = await page.getAttribute('#panel iframe.cam-yt', 'src');
      assert.match(src, /^https:\/\/www\.youtube-nocookie\.com\/embed\/Dr-7_xI1l8E\?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1&origin=http/);
      await page.locator('#panel .cam-check.ok', { hasText: 'Live now' }).waitFor({ timeout: 5000 });
      const t = await text(page, '#panel-scroll');
      assert.match(t, /Live stream on YouTube/);
      assert.match(t, /Stream by Temple Trust/);
      assert.match(t, /Usually streams about 6 am to 9 pm \(Asia\/Kolkata\)/);
      assert.equal(await page.getAttribute('#panel a.btn[href="https://temple.example/live"]', 'target'), '_blank');
      await shot(page, 'live-05-youtube');
    });
    await step('nearby cameras are listed and open in place', async () => {
      const near = await page.$$eval('#panel .sec .cam-row .item-title', (els) => els.map((e) => e.textContent));
      assert.ok(near.length >= 3, near.join(', '));
      await page.locator('#panel .sec .cam-row', { hasText: 'MG Road Junction' }).click();
      await page.locator('#panel .cam-view .view-title', { hasText: 'MG Road Junction' }).waitFor();
      assert.equal(await page.locator('#panel iframe').count(), 0, 'the YouTube player was removed');
    });
    await step('Directions to a camera plans a route there; the layer goes away and comes back', async () => {
      await page.locator('#panel .cam-acts .pill', { hasText: 'Directions' }).click();
      await page.waitForFunction(() => window.__disha.router.viewName === 'directions');
      await settle(page, 400);
      assert.equal(await markers(page, '.mk-cam'), 0);
      await page.goBack();
      await page.locator('#panel .cam-view').waitFor();
      await page.locator('#map .mk-cam').first().waitFor({ timeout: 5000 });
    });
    await step('the sources list names each source with its licence', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await page.locator('#panel .setting', { hasText: 'Where the cameras come from' }).click();
      await page.locator('#modal .live-src').first().waitFor();
      const t = await text(page, '#modal');
      assert.match(t, /Test cameras/);
      assert.match(t, /CC BY 4\.0/);
      assert.match(t, /Disha keeps no copy and records nothing/);
      await page.locator('#modal .btn', { hasText: 'Done' }).click();
      await settle(page);
    });
    await step('the Live button again leaves Live and takes the cameras off the map', async () => {
      await page.click('#c-live');
      await settle(page, 500);
      assert.equal(await view(page), 'explore');
      assert.equal(await markers(page, '.mk-cam, .mk-camgroup'), 0);
      assert.equal(await page.evaluate(() => document.getElementById('c-live').classList.contains('on')), false);
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nLive · safety');
  {
    const { page, errors, context } = await fresh(browser, base);
    await step('at driving speed the camera waits for "I’m not driving"', async () => {
      await openLive(page);
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#panel .cam-row').first().waitFor();
      await page.evaluate(() => { window.__disha.loc.last = { lat: 12.97, lon: 77.59, accuracy: 10, speed: 16, heading: 90, ts: Date.now() }; });
      await openCameraRow(page, 'Hebbal Flyover stream');
      assert.match(await text(page, '#panel .cam-gate'), /Are you driving\?/);
      assert.equal(await page.locator('#panel video').count(), 0);
      await shot(page, 'live-06-driving');
      await page.locator('#panel .cam-gate .btn', { hasText: 'I’m not driving' }).click();
      // the fake stream may already have given way to its photo
      await page.locator('#panel .cam-media video, #panel .cam-media img').first().waitFor({ timeout: 4000 });
    });
    await step('while navigating nothing plays, even from a link', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await page.evaluate(() => { window.__disha.loc.last = null; window.__disha.navActive = true; });
      await openCameraRow(page, 'MG Road Junction');
      assert.match(await text(page, '#panel .cam-gate'), /Camera views are off while you navigate/);
      assert.equal(await page.locator('#panel .cam-media').count(), 0);
      const handled = await page.evaluate(() => window.dishaOpenLink('?cam=fx:photo1&ll=12.9752,77.6003'));
      assert.equal(handled, true);
      assert.match(await text(page, '#toasts'), /Finish navigation first/);
      await page.evaluate(() => { window.__disha.navActive = false; });
    });
    await step('report: hide a camera on this phone; it leaves the map and can be shown again', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await jump(page, 77.623, 12.9175, 14);
      await page.locator('#panel .cam-row', { hasText: 'Silk Board stream' }).waitFor({ timeout: 5000 });
      await openCameraRow(page, 'Silk Board stream');
      assert.match(await text(page, '#panel .cam-facts'), /Video was down when checked 20 min ago/);
      await page.locator('#panel .cam-acts .pill', { hasText: 'Report' }).click();
      await page.locator('#modal .modal-title', { hasText: 'Report this camera' }).waitFor();
      assert.match(await text(page, '#modal'), /Nothing about you is added/);
      await page.locator('#modal .btn', { hasText: 'Just hide it on this phone' }).click();
      await page.locator('#panel .live-view').waitFor();
      await settle(page, 500);
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Silk Board"]').count(), 0);
      assert.ok(!(await text(page, '#panel .list')).includes('Silk Board stream'));
      await page.locator('#panel .setting', { hasText: 'Show 1 hidden camera again' }).click();
      await settle(page, 500);
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Silk Board"]').count(), 1);
    });
    await step('low-data mode: video waits for a tap', async () => {
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#panel .cam-row', { hasText: 'Temple live darshan' }).waitFor({ timeout: 5000 });
      await page.locator('#panel .setting', { hasText: 'Use less data' }).click();
      await settle(page);
      assert.equal(await page.evaluate(() => window.__disha.settings().liveLowData), true);
      await openCameraRow(page, 'Temple live darshan');
      assert.equal(await page.locator('#panel iframe').count(), 0);
      await page.locator('#panel .cam-play').click();
      await page.locator('#panel iframe.cam-yt').waitFor();
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await page.locator('#panel .setting', { hasText: 'Use less data' }).click();
    });
    await step('a channel: the video that is live now is found, though it is not the newest', async () => {
      await jump(page, 77.2295, 28.6129, 12);
      // before Disha knows what is live (a shared link, no answer yet), the channel itself is looked through
      await page.evaluate(() => { const a = window.__disha.liveCtl.onAir; window.__answer = a.answer; a.answer = null; window.dishaOpenLink('?cam=yt:fx-chlive&ll=28.62,77.21'); });
      await page.locator('#panel .cam-view .view-title', { hasText: 'Channel that is live' }).waitFor({ timeout: 5000 });
      assert.match(await page.getAttribute('#panel iframe.cam-yt', 'src'), /embed\/videoseries\?list=UULVxxxxxxxxxxxxxxxxxxLive&/);
      await page.locator('#panel .cam-check.ok', { hasText: 'Live now' }).waitFor({ timeout: 5000 });
      assert.equal(await page.frameLocator('#panel iframe.cam-yt').locator('#v').textContent(), 'darshan');
      assert.equal(await page.locator('#panel .cam-note:not([hidden])').count(), 0);
      await shot(page, 'live-06-channel-live');
      await page.evaluate(() => { window.__disha.liveCtl.onAir.answer = window.__answer; });
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
    });
    await step('a channel with nothing live plays the newest recording and says it is one', async () => {
      await openLink(page, 'yt:fx-chdone', 'Channel with recordings');
      await page.locator('#panel .cam-check.warn', { hasText: 'Not live right now. This is the latest recording.' }).waitFor({ timeout: 5000 });
      assert.equal(await page.frameLocator('#panel iframe.cam-yt').locator('#v').textContent(), 'last');
      assert.equal(await page.locator('#panel', { hasText: 'Live now' }).count(), 0);
      await shot(page, 'live-07-channel-recording');
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
    });
    await step('a stream YouTube will not play here offers YouTube itself', async () => {
      await openLink(page, 'yt:fx-chshut', 'Channel that will not play');
      await page.locator('#panel .cam-check.bad').waitFor({ timeout: 5000 });
      assert.equal(await page.getAttribute('#panel .cam-note a.linkbtn', 'href'), 'https://www.youtube.com/channel/UCxxxxxxxxxxxxxxxxxxShut/live');
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // ============================================================================================
  console.log('\nLive · links, saved cameras, failures, Hindi, desktop');
  {
    const { page, errors, context } = await fresh(browser, base, { path: '/?cam=fx%3Aphoto1&ll=12.97520%2C77.60030' });
    await step('a shared camera link opens that camera directly', async () => {
      await page.locator('#panel .cam-view .view-title', { hasText: 'MG Road Junction' }).waitFor({ timeout: 6000 });
      assert.equal(await view(page), 'camera');
      assert.equal(new URL(page.url()).search, '', 'the address bar is tidied');
      await page.locator('#map .mk-cam.sel').waitFor({ timeout: 5000 });
    });
    await step('a camera saved earlier opens from the Saved screen', async () => {
      await page.locator('#panel .cam-acts .pill', { hasText: 'Save' }).click();
      await page.evaluate(() => window.__disha.router.home());
      await settle(page, 400);
      await page.evaluate(() => window.__disha.router.open('saved', {}));
      await page.locator('#panel .item', { hasText: 'MG Road Junction' }).waitFor();
      await page.locator('#panel .item', { hasText: 'MG Road Junction' }).click();
      await page.locator('#panel .cam-view .view-title', { hasText: 'MG Road Junction' }).waitFor({ timeout: 5000 });
    });
    await step('a link to a camera no longer listed says so', async () => {
      await page.evaluate(() => window.dishaOpenLink('?cam=fx:gone&ll=12.97,77.59'));
      await page.locator('#panel .empty', { hasText: 'isn’t in the list any more' }).waitFor({ timeout: 5000 });
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }
  {
    const state = newState();
    state.fail.live = 5;
    const { page, errors, context } = await fresh(browser, base, { state });
    await step('when the camera list can’t load, the panel says so and Try again works', async () => {
      await openLive(page);
      await page.locator('#panel .empty', { hasText: 'Couldn’t load the camera list' }).waitFor({ timeout: 6000 });
      state.fail.live = 0;
      await page.locator('#panel .empty .btn', { hasText: 'Try again' }).click();
      await page.locator('#map .mk-camgroup').first().waitFor({ timeout: 5000 });
    });
    await step('no console errors', async () => assert.deepEqual(errors.filter((e) => !/503/.test(e)), []));
    await context.close();
  }
  {
    const { page, errors, context } = await fresh(browser, base, { init: "localStorage.setItem('disha:settings', JSON.stringify({ uiLang: 'hi' }))" });
    await step('in Hindi: the Live panel and a camera read in Hindi', async () => {
      await openLive(page);
      assert.equal(await text(page, '#panel .view-title'), HI['Live cameras']);
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#panel .cam-row').first().waitFor();
      await page.locator('#panel .cam-row', { hasText: 'MG Road Junction' }).click();
      await page.locator('#panel .cam-view').waitFor();
      await settle(page, 400);
      assert.ok((await text(page, '#panel .cam-facts')).includes(HI.Photo));
      await shot(page, 'live-07-hindi');
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }
  {
    const { page, errors, context } = await fresh(browser, base, { device: DESKTOP });
    await step('desktop: Live opens in the side panel and the camera picture fits it', async () => {
      await openLive(page);
      await jump(page, 77.5946, 12.9716, 13);
      await page.locator('#panel .cam-row').first().waitFor();
      await openCameraRow(page, 'MG Road Junction');
      const box = await page.locator('#panel .cam-media').boundingBox();
      const panel = await page.locator('#panel').boundingBox();
      assert.ok(box.x >= panel.x && box.x + box.width <= panel.x + panel.width + 1, 'picture inside the panel');
      await shot(page, 'live-08-desktop');
    });
    await step('full screen: the picture fills the window and comes back', async () => {
      await page.locator('#panel .cam-btn[aria-label="Full screen"]').click();
      await settle(page, 400);
      const full = await page.evaluate(() => { const m = document.querySelector('.cam-media'); const r = m.getBoundingClientRect(); return document.fullscreenElement === m || (r.width >= window.innerWidth - 1 && r.height >= window.innerHeight - 1); });
      assert.equal(full, true);
      await page.locator('.cam-btn[aria-label="Exit full screen"]').click();
      await settle(page, 400);
      const back = await page.evaluate(() => document.querySelector('.cam-media').getBoundingClientRect().width < window.innerWidth / 2);
      assert.equal(back, true);
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }
  // ============================================================================================
  console.log('\nLive · on air now');
  {
    const { page, errors, state, context } = await fresh(browser, base);
    const asked = () => state.requests.filter((r) => r.includes('disha-onair')).length;
    await step('the relay is asked when Live opens, not before, and the panel says how many are live', async () => {
      assert.equal(asked(), 0);
      await openLive(page);
      await page.locator('#panel .air-entry.onair', { hasText: '2 streams are live' }).waitFor({ timeout: 5000 });
      assert.equal(asked(), 1);
      await shot(page, 'air-01-entry');
    });
    await step('only the streams that are live are listed, the newest one on top', async () => {
      await page.locator('#panel .air-entry.onair').click();
      await page.locator('#panel .air-row.live').first().waitFor({ timeout: 5000 });
      assert.equal(await view(page), 'onair');
      assert.equal(asked(), 1);
      assert.match(await text(page, '#panel .view-sub'), /2 of 4 live · checked 1 min ago/);
      assert.deepEqual(await page.$$eval('#panel .air-row .item-title', (els) => els.map((e) => e.textContent)), ['Channel that is live', 'Temple live darshan']);
      assert.deepEqual(await page.$$eval('#panel .air-row', (els) => els.map((e) => !!e.querySelector('.air-live'))), [true, true]);
      assert.ok(!/MG Road|Hebbal/.test(await text(page, '#panel')), 'only the YouTube streams');
      assert.equal(await page.evaluate(() => document.getElementById('c-live').classList.contains('on')), true);
      await shot(page, 'air-02-list');
    });
    await step('a tap opens the very video that is live; Back returns to the list without asking again', async () => {
      await page.locator('#panel .air-row', { hasText: 'Channel that is live' }).click();
      await page.locator('#panel iframe.cam-yt').waitFor({ timeout: 5000 });
      assert.match(await page.getAttribute('#panel iframe.cam-yt', 'src'), /\/embed\/darshan-now\?/);
      await page.locator('#panel .cam-check.ok', { hasText: 'Live now' }).waitFor({ timeout: 5000 });
      await page.goBack();
      await page.locator('#panel .air-row.live').first().waitFor({ timeout: 5000 });
      assert.equal(asked(), 1);
    });
    await step('only live streams are on the map; one that starts comes back, one that stops goes, by itself', async () => {
      await page.goBack();
      await page.locator('#panel .live-view').waitFor();
      await jump(page, 77.2150, 28.6150, 14);
      const on = async (name) => await page.locator(`#map .mk-cam[aria-label^="${name}"]`).count();
      await page.locator('#map .mk-cam[aria-label^="Channel that is live"]').waitFor({ timeout: 5000 });
      assert.deepEqual([await on('Channel with recordings'), await on('Channel that will not play'), await on('Link only')], [0, 0, 0]);
      await shot(page, 'air-05-map-before');
      const next = (live) => { state.onAir = { at: Date.now(), streams: Object.fromEntries(['temple', 'chlive', 'chdone', 'chshut'].map((k) => [`yt:fx-${k}`, live.includes(k) ? { s: 'live', v: 'darshan-now', since: 1 } : { s: 'off' }])) }; };
      const later = () => page.evaluate(async () => { const c = window.__disha.liveCtl; c.onAir.answer.at -= 4 * 60e3; await c.refresh(); });
      next(['chdone']); await later();
      await page.locator('#map .mk-cam[aria-label^="Channel with recordings"]').waitFor({ timeout: 5000 });
      assert.equal(await on('Channel that is live'), 0);
      await shot(page, 'air-06-map-after');
      next(['temple', 'chlive']); await later();
      await page.locator('#map .mk-cam[aria-label^="Channel that is live"]').waitFor({ timeout: 5000 });
      assert.equal(await on('Channel with recordings'), 0);
    });
    await step('while the relay is down, the map keeps what was live last', async () => {
      state.onAirDown = true;
      await page.evaluate(async () => { const c = window.__disha.liveCtl; c.onAir.answer.at -= 20 * 60e3; await c.refresh(); });
      await settle(page, 500);
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Channel that is live"]').count(), 1);
      await page.evaluate(async () => { const c = window.__disha.liveCtl; c.onAir.answer.at -= 4 * 3600e3; await c.refresh(); });
      await settle(page, 500);
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Channel that is live"]').count(), 0, 'not for ever');
      state.onAirDown = false;
      await page.evaluate(async () => { await window.__disha.liveCtl.onAir.check({ asked: true }); await window.__disha.liveCtl.refresh(); });
      await settle(page, 400);
    });
    await step('a stream that is off air when opened, though it was live a moment ago, leaves the map', async () => {
      state.onAir = { at: Date.now(), streams: { 'yt:fx-chdone': { s: 'live', v: 'recording-1', since: 1 }, 'yt:fx-chlive': { s: 'live', v: 'darshan-now', since: 1 } } };
      await page.evaluate(async () => { const c = window.__disha.liveCtl; c.onAir.answer.at -= 4 * 60e3; await c.refresh(); c.onAir.notLive('yt:fx-chdone'); await c.refresh(); });
      await settle(page, 400);
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Channel with recordings"]').count(), 0);
      assert.equal(await page.locator('#map .mk-cam[aria-label^="Channel that is live"]').count(), 1);
      state.onAir = null;
      await page.evaluate(async () => { const c = window.__disha.liveCtl; c.onAir.answer.at -= 4 * 60e3; await c.refresh(); });
      await settle(page, 400);
      await page.locator('#panel .live-view').waitFor();
      assert.match(await text(page, '#panel .air-entry.onair'), /2 streams are live/);
    });
    await step('the Live button closes Live from the on-air list too', async () => {
      await page.locator('#panel .air-entry.onair').click();
      await page.locator('#panel .onair-view').waitFor();
      await page.click('#c-live');
      await settle(page, 500);
      assert.equal(await view(page), 'explore');
      assert.equal(await markers(page, '.mk-cam, .mk-camgroup'), 0);
    });
    await step('no console errors', async () => assert.deepEqual(errors.filter((e) => !/503/.test(e)), []));
    await context.close();
  }
  {
    const state = newState();
    state.onAirDown = true;
    const { page, errors, context } = await fresh(browser, base, { state });
    await step('when the relay does not answer, nothing is called live and no stream is offered', async () => {
      await openLive(page);
      await page.locator('#panel .air-entry.onair').click();
      await page.locator('#panel .air-note').waitFor({ timeout: 5000 });
      assert.match(await text(page, '#panel .air-note'), /couldn’t find out what is live/);
      assert.equal(await page.locator('#panel .air-row').count(), 0);
      assert.equal(await page.locator('#panel .air-live').count(), 0);
      await shot(page, 'air-03-no-relay');
    });
    await step('Check again asks at once, and the list fills in', async () => {
      state.onAirDown = false;
      await page.locator('#panel .onair-view .icon-btn[aria-label="Check again"]').click();
      await page.locator('#panel .air-row.live').first().waitFor({ timeout: 5000 });
    });
    await step('no console errors', async () => assert.deepEqual(errors.filter((e) => !/503/.test(e)), []));
    await context.close();
  }
  {
    const state = newState();
    state.onAir = { at: Date.now(), streams: Object.fromEntries(['temple', 'chlive', 'chdone', 'chshut'].map((k) => [`yt:fx-${k}`, { s: 'off' }])) };
    const { page, errors, context } = await fresh(browser, base, { state, init: "localStorage.setItem('disha:settings', JSON.stringify({ uiLang: 'hi', theme: 'dark' }))" });
    await step('nothing on air: it says so; in Hindi', async () => {
      await openLive(page);
      await page.locator('#panel .air-entry.onair').click();
      await page.locator('#panel .air-none').waitFor({ timeout: 5000 });
      assert.equal(await text(page, '#panel .view-title'), HI['On air now in India']);
      assert.equal(await text(page, '#panel .air-none'), HI['None of the Indian streams is live at this moment. Many start again early in the morning.']);
      assert.equal(await page.locator('#panel .air-row').count(), 0);
      await shot(page, 'air-04-none-hindi');
    });
    await step('no console errors', async () => assert.deepEqual(errors, []));
    await context.close();
  }
  // ============================================================================================
  console.log('\nLive · around the world');
  {
    const { page, errors, state, context } = await fresh(browser, base);
    const cards = () => page.$$eval('#panel .world-card .world-name', (els) => els.map((e) => e.textContent));
    await step('the panel counts Indian streams and those abroad apart', async () => {
      await openLive(page);
      await page.locator('#panel .air-entry.worldlive', { hasText: '2 streams are live' }).waitFor({ timeout: 5000 });
      assert.match(await text(page, '#panel .air-entry.onair'), /2 streams are live/);
      await shot(page, 'world-01-entry');
    });
    await step('only live places are shown, with a picture, the time there, and what the pictures are', async () => {
      await page.locator('#panel .air-entry.worldlive').click();
      await page.locator('#panel .world-card[data-id]').first().waitFor({ timeout: 5000 });
      assert.equal(await view(page), 'worldlive');
      assert.deepEqual(await cards(), ['Test Crossing', 'Test Bridge']);
      assert.match(await text(page, '#panel .view-sub'), /2 of 3 live/);
      assert.match(await text(page, '#panel .world-card .world-time'), /^\d+:\d\d .*there$/);
      assert.ok(state.requests.some((r) => r.includes('i.ytimg.com/vi/tokyo-now-1/')), 'the cover of the video that is live');
      assert.match(await text(page, '#panel .world-note'), /not the live view/);
      await shot(page, 'world-02-list');
    });
    await step('the parts of the world filter the list', async () => {
      await page.locator('#panel .world-areas .pill', { hasText: 'Europe' }).click();
      assert.deepEqual(await cards(), ['Test Bridge']);
      await page.locator('#panel .world-areas .pill', { hasText: 'Japan' }).click();
      assert.deepEqual(await cards(), ['Test Crossing']);
    });
    await step('a tap flies there, even from a street on the other side of the world, and plays what is live', async () => {
      await jump(page, 77.5946, 12.9716, 15);
      await page.locator('#panel .world-card', { hasText: 'Test Crossing' }).click();
      await page.locator('#panel iframe.cam-yt').waitFor({ timeout: 5000 });
      assert.match(await page.getAttribute('#panel iframe.cam-yt', 'src'), /\/embed\/tokyo-now-1\?/);
      await settle(page, 600);
      const [lon, lat] = await page.evaluate(() => window.__disha.map.view().center);
      assert.ok(Math.abs(lon - 139.7) < 0.2 && Math.abs(lat - 35.66) < 0.2, `map at ${lon}, ${lat}`);
      assert.ok((await page.evaluate(() => window.__disha.map.view().zoom)) <= 13.5, 'not down at street level');
    });
    await step('Back returns to the same part of the world', async () => {
      await page.goBack();
      await page.locator('#panel .world-view').waitFor({ timeout: 5000 });
      assert.match(await text(page, '#panel .world-areas .pill.on'), /Japan/);
      assert.deepEqual(await cards(), ['Test Crossing']);
      await page.locator('#panel .world-areas .pill', { hasText: 'All' }).click();
    });
    await step('a place that goes off air leaves the list', async () => {
      state.onAir = { at: Date.now(), streams: { 'yt:fx-venice': { s: 'live', v: 'venicevide1', since: 1 }, 'yt:fx-tokyo': { s: 'off' } } };
      await page.evaluate(() => { window.__disha.liveCtl.onAir.answer.at -= 4 * 60e3; });
      await page.locator('#panel .world-view .icon-btn[aria-label="Check again"]').click();
      await page.waitForFunction(() => document.querySelectorAll('#panel .world-card[data-id]').length === 1, null, { timeout: 5000 });
      assert.deepEqual(await cards(), ['Test Bridge']);
    });
    await step('with less data, no pictures are loaded', async () => {
      await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('disha:settings') || '{}'); s.liveLowData = true; localStorage.setItem('disha:settings', JSON.stringify(s)); });
      await page.reload(); await waitBoot(page); await openLive(page);
      state.requests.length = 0;
      await page.locator('#panel .air-entry.worldlive').click();
      await page.locator('#panel .world-card[data-id]').first().waitFor({ timeout: 5000 });
      await settle(page, 400);
      assert.equal(await page.locator('#panel .world-card img').count(), 0);
      assert.ok(!state.requests.some((r) => r.includes('ytimg')));
    });
    await step('no console errors', async () => assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []));
    await context.close();
  }
  {
    const state = newState();
    state.noWorld = true;
    const { page, context } = await fresh(browser, base, { state });
    await step('without the list the panel claims no number, and the screen says it could not load', async () => {
      await openLive(page);
      await settle(page, 800);
      assert.doesNotMatch(await text(page, '#panel .air-entry.onair'), /\d/);
      await page.locator('#panel .air-entry.worldlive').click();
      await page.locator('#panel .world-view', { hasText: 'Couldn’t load the camera list' }).waitFor({ timeout: 5000 });
      state.noWorld = false;
      await page.locator('#panel .world-view .btn.primary').click();
      await page.locator('#panel .world-card[data-id]').first().waitFor({ timeout: 5000 });
    });
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (failed.length) { console.log('\nFAILED:'); failed.forEach((f) => console.log(` - ${f.name}`)); process.exit(1); }
