// Disha Live: the Indian streams that are on air at this moment, then those that start soon, then
// the rest with their usual hours. If Disha can't find out what is live, it says so and lists them
// all: nothing is called live on a guess.

import { h, ic } from '../dom.js';
import { viewHead, emptyState, skeletonRows, section } from '../parts.js';
import { sortStreams, onVideo } from '../../live/onair.js';
import { agoText } from '../../live/data.js';
import { hiddenIds } from '../../live/keep.js';
import { fmtClock, dayLabel } from '../../format.js';
import { on } from '../../storage.js';
import { t, tn } from '../../i18n.js';

const WEEK = 6 * 86400000; // a stream older than this is simply "live now": a weekday would be unclear

/** "6:00 am", with the day when it is not today. */
function whenText(ms, now = new Date()) {
  const d = new Date(ms);
  const clock = fmtClock(d);
  return d.toDateString() === now.toDateString() ? clock : `${clock}, ${t(dayLabel(d, now))}`;
}

function streamRow({ rec, st }, onClick) {
  const line = st.s === 'live' ? (st.since && Date.now() - st.since < WEEK ? t('Live since {time}', { time: whenText(st.since) }) : t('Live now'))
    : st.s === 'soon' ? t('Planned for {time}', { time: whenText(st.next) })
    : rec.hours ? t('Usual hours: {hours}', { hours: rec.hours }) : t('Live stream on YouTube');
  return h('button', { type: 'button', class: `item cam-row air-row ${st.s}`, onClick, dataset: { id: rec.id } },
    h('span', { class: `badge cam-badge ${st.s === 'off' ? 'bad' : 'vid'}` }, ic('video', { size: 18 })),
    h('span', { class: 'item-main' },
      h('div', { class: 'item-title' }, rec.name),
      h('div', { class: 'item-sub' }, line),
      rec.region ? h('div', { class: 'item-sub air-place' }, rec.region) : null),
    st.s === 'live' ? h('span', { class: 'air-live' }, t('LIVE')) : null);
}

export default function onAirView(ctx) {
  const live = ctx.liveCtl;
  const air = live.onAir;
  const el = h('div', { class: 'view onair-view' });
  const refresh = h('button', { type: 'button', class: 'icon-btn plain', title: t('Check again'), 'aria-label': t('Check again'), onClick: () => load({ asked: true }) }, ic('refresh', { size: 20 }));
  const head = viewHead({ title: t('On air now in India'), sub: '', onBack: () => ctx.router.back(), actions: [refresh] });
  const sub = head.querySelector('.view-sub');
  const body = h('div', { class: 'live-body' });
  const unsubs = [];
  let recs = null, broken = false, disposed = false, timer = 0, loading = false;

  const open = ({ rec, st }) => live.open(st.s === 'live' ? onVideo(rec, st.v) : rec);
  const list = (title, rows) => (rows.length ? section(title, h('div', { class: 'list' }, ...rows.map((r) => streamRow(r, () => open(r))))) : null);

  function render() {
    if (disposed) return;
    refresh.disabled = loading;
    refresh.classList.toggle('busy', loading);
    if (broken) {
      sub.textContent = '';
      body.replaceChildren(emptyState('warn', t('Couldn’t load the camera list'), t('Check your connection and try again.'),
        h('button', { type: 'button', class: 'btn primary', onClick: () => load({ asked: true }) }, t('Try again'))));
      return;
    }
    const answer = air.current;
    if (!recs || (loading && !answer)) {
      sub.textContent = t('Checking what is live…');
      body.replaceChildren(skeletonRows(4));
      return;
    }
    const hidden = hiddenIds();
    const all = recs.filter((r) => !hidden.has(r.id));
    const s = sortStreams(all, answer);
    if (!answer) {
      sub.textContent = tn(all.length, '{n} stream', '{n} streams');
      body.replaceChildren(
        h('div', { class: 'notice air-note' }, ic('warn', { size: 18 }), h('span', null, t('Disha couldn’t find out what is live right now. Here are all the streams with their usual hours.'))),
        list(t('All streams'), s.unknown) || '');
      return;
    }
    sub.textContent = t('{live} of {all} live · checked {ago}', { live: s.live.length, all: all.length, ago: agoText(Math.max(0, (Date.now() - answer.at) / 1000)) });
    const parts = [
      s.live.length ? list(t('Live now'), s.live) : h('div', { class: 'live-hint air-none' }, t('None of the Indian streams is live at this moment. Most temples start again early in the morning.')),
      list(t('Starting soon'), s.soon),
      list(t('Off air now'), s.off),
      list(t('Not checked'), s.unknown),
    ];
    body.replaceChildren(...parts.filter(Boolean));
  }

  async function load({ asked = false } = {}) {
    if (loading || disposed) return;
    loading = true;
    render();
    const [got] = await Promise.all([
      live.catalog.streamsOf('IN', INDIA).catch(() => null),
      air.check({ asked }),
    ]);
    loading = false;
    if (got) { recs = got; broken = false; } else if (!recs) broken = true;
    render();
  }

  el.append(head, body);
  return {
    el, snap: 'half', peek: 172,
    onShow() {
      load();
      unsubs.push(on('live-hidden', () => render()));
      // Every half minute: "checked 2 min ago" moves on, and when it is time the relay is asked again.
      timer = setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (air.due && !broken) load(); else render();
      }, 30000);
      const back = () => { if (document.visibilityState === 'visible') load(); };
      document.addEventListener('visibilitychange', back);
      unsubs.push(() => document.removeEventListener('visibilitychange', back));
    },
    dispose() { disposed = true; clearInterval(timer); for (const u of unsubs.splice(0)) u(); },
  };
}

const INDIA = [68, 6, 98, 37.5]; // west, south, east, north
