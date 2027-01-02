// Disha Live: "Live around the world". The streams of well-known places outside India that are on air at
// this moment, as pictures, with the time there. A tap flies the map to the place and plays the stream.
// The pictures are the streams' own covers on YouTube, which the screen says: they are not the live view.

import { h, ic } from '../dom.js';
import { viewHead, emptyState, section } from '../parts.js';
import { AREAS, clockThere, coverOf, groupWorld, isLight } from '../../live/world.js';
import { agoText } from '../../live/data.js';
import { hiddenIds } from '../../live/keep.js';
import { getSettings, on } from '../../storage.js';
import { t } from '../../i18n.js';

const areaName = (a) => ({
  all: t('All'), top: t('Top picks'), light: t('Daylight now'), japan: t('Japan'), asia: t('Rest of Asia and Australia'),
  europe: t('Europe'), americas: t('Americas'), africa: t('Africa'),
}[a]);

function card(rec, video, { onClick, now, pictures }) {
  const light = isLight(rec.lat, rec.lon), clock = clockThere(rec.tz);
  const pic = h('span', { class: 'world-pic' }, ic('video', { size: 26 }));
  if (pictures) {
    pic.append(h('img', { src: coverOf(video), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onError: (e) => e.target.remove() }));
  }
  if (now) pic.append(h('span', { class: 'air-live' }, t('LIVE')));
  return h('button', { type: 'button', class: 'world-card', onClick, dataset: { id: rec.id } }, pic,
    h('span', { class: 'world-name' }, rec.name),
    h('span', { class: 'world-where' }, rec.region || ''),
    h('span', { class: `world-time ${light ? 'day' : 'night'}` }, ic(light ? 'sun' : 'moon', { size: 15 }), h('span', null, clock ? t('{time} there', { time: clock }) : light ? t('Day there') : t('Night there'))));
}

export default function worldLiveView(ctx) {
  const live = ctx.liveCtl;
  const air = live.onAir;
  const kept = live.world; // the chosen part and how far down the list was, for coming back from a camera
  const el = h('div', { class: 'view world-view' });
  const refresh = h('button', { type: 'button', class: 'icon-btn plain', title: t('Check again'), 'aria-label': t('Check again'), onClick: () => load({ asked: true }) }, ic('refresh', { size: 20 }));
  const head = viewHead({ title: t('Live around the world'), sub: '', onBack: () => ctx.router.back(), actions: [refresh] });
  const sub = head.querySelector('.view-sub');
  const chips = h('div', { class: 'pills world-areas', role: 'group' });
  const body = h('div', { class: 'live-body' });
  const unsubs = [];
  let recs = live.catalog.world, broken = false, disposed = false, timer = 0, loading = false, drawn = '', back = kept.scroll;

  const open = (rec) => { kept.scroll = ctx.panel.scroller.scrollTop; live.open(rec, { fly: true }); };

  const skeleton = () => h('div', { class: 'world-grid' }, ...Array.from({ length: 6 }, () => h('div', { class: 'world-card skel' }, h('span', { class: 'world-pic' }))));

  function drawChips(some) {
    chips.hidden = !some;
    const at = chips.scrollLeft;
    chips.replaceChildren(...['all', 'light', ...AREAS].map((a) => h('button', {
      type: 'button', class: `pill${kept.area === a ? ' on' : ''}`, 'aria-pressed': String(kept.area === a),
      onClick: () => { kept.area = a; ctx.panel.scroller.scrollTop = 0; render(); },
    }, a === 'light' ? ic('sun', { size: 17 }) : null, h('span', null, areaName(a)))));
    chips.scrollLeft = at;
  }

  /** Redraw the pictures only when what they show changed, so they don't flash every half minute. */
  function put(key, make) {
    if (key === drawn) return;
    drawn = key;
    body.replaceChildren(...make().filter(Boolean));
  }

  function render() {
    if (disposed) return;
    refresh.disabled = loading;
    refresh.classList.toggle('busy', loading);
    if (broken) {
      sub.textContent = '';
      drawChips(false);
      put('broken', () => [emptyState('warn', t('Couldn’t load the camera list'), t('Check your connection and try again.'),
        h('button', { type: 'button', class: 'btn primary', onClick: () => load({ asked: true }) }, t('Try again')))]);
      return;
    }
    const answer = air.current;
    if (!recs || (loading && !answer)) {
      sub.textContent = t('Checking what is live…');
      drawChips(false);
      put('wait', () => [skeleton()]);
      return;
    }
    const hidden = hiddenIds();
    const all = recs.filter((r) => !hidden.has(r.id));
    const on = all.filter((r) => air.liveVideo(r.id));
    sub.textContent = answer ? t('{live} of {all} live · checked {ago}', { live: on.length, all: all.length, ago: agoText(Math.max(0, (Date.now() - answer.at) / 1000)) }) : '';
    drawChips(on.length > 0);
    const pictures = !getSettings().liveLowData;
    const groups = groupWorld(on, { area: kept.area });
    const minute = Math.floor(Date.now() / 60000);
    const key = JSON.stringify([kept.area, !!answer, pictures, minute, groups.map((g) => g.recs.map((r) => [r.id, air.liveVideo(r.id)]))]);
    put(key, () => [
      answer ? null : h('div', { class: 'notice air-note' }, ic('warn', { size: 18 }), h('span', null, on.length
        ? t('Disha couldn’t find out what is live right now. These were live {ago}.', { ago: agoText(Math.max(0, (Date.now() - air.last.at) / 1000)) })
        : t('Disha couldn’t find out what is live right now. Try again in a while.'))),
      answer && !on.length ? h('div', { class: 'live-hint air-none' }, t('None of these streams is live at this moment. Try again in a while.')) : null,
      on.length && !groups.length ? h('div', { class: 'live-hint air-none' }, t('It is dark at all of these places right now.')) : null,
      groups.length ? h('div', { class: 'world-note' }, pictures ? t('Tap a place to watch it live. The pictures are YouTube covers, not the live view.') : t('Tap a place to watch it live.')) : null,
      ...groups.map((g) => section(areaName(g.area), h('div', { class: 'world-grid' }, ...g.recs.map((r) => card(r, air.liveVideo(r.id), { onClick: () => open(r), now: !!answer, pictures }))))),
    ]);
    if (back && groups.length) { ctx.panel.scroller.scrollTop = back; back = 0; kept.scroll = 0; }
  }

  async function load({ asked = false } = {}) {
    if (loading || disposed) return;
    loading = true;
    render();
    const [got] = await Promise.all([live.catalog.loadWorld().catch(() => null), air.check({ asked })]);
    loading = false;
    live.refresh(); // the map shows the same streams as this list
    if (got) { recs = got; broken = false; } else if (!recs) broken = true;
    render();
  }

  el.append(head, chips, body);
  return {
    el, snap: 'half', peek: 172,
    onShow() {
      load();
      unsubs.push(on('live-hidden', () => render()));
      timer = setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (air.due && !broken) load(); else render();
      }, 30000);
      const seen = () => { if (document.visibilityState === 'visible') load(); };
      document.addEventListener('visibilitychange', seen);
      unsubs.push(() => document.removeEventListener('visibilitychange', seen));
    },
    dispose() { disposed = true; clearInterval(timer); for (const u of unsubs.splice(0)) u(); },
  };
}
