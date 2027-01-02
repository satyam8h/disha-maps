// Disha Live: the panel that goes with the camera layer. How many cameras are on screen, a list
// of them (nearest to the middle of the map first), cameras saved on this phone, a filter, the
// low-data switch, and where the cameras come from.

import { h, ic, openModal, closeModal } from '../dom.js';
import { viewHead, emptyState, skeletonRows, segmented, switchRow, section } from '../parts.js';
import { getSettings, setSetting, on } from '../../storage.js';
import { kindLabel, kindWord, checkStatus, isVideo, nearest, agoText } from '../../live/data.js';
import { savedCameras, unhideAll, hiddenIds } from '../../live/keep.js';
import { fmtDistance } from '../../format.js';
import { CONFIG } from '../../config.js';
import { t, tn } from '../../i18n.js';

/** One camera as a list row. */
export function cameraRow(rec, { onClick, distance, units, off = false } = {}) {
  const st = rec.views ? checkStatus(rec) : { tone: 'none' };
  const video = rec.views ? isVideo(rec) : rec.kind === 'live' || rec.kind === 'clip';
  const sub = [off ? t('Off air now') : rec.views ? kindLabel(rec) : kindWord(rec.kind), rec.region].filter(Boolean).join(' · ');
  return h('button', { type: 'button', class: 'item cam-row', onClick, dataset: { id: rec.id } },
    h('span', { class: `badge cam-badge ${video ? 'vid' : 'pic'}${st.tone === 'bad' ? ' bad' : ''}` }, ic(video ? 'video' : 'camera', { size: 18 })),
    h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, rec.name), h('div', { class: 'item-sub' }, sub)),
    Number.isFinite(distance) ? h('span', { class: 'item-end' }, fmtDistance(distance, units)) : null);
}

/** Where the cameras come from, with each source's licence: required by those licences. */
export function openSources(catalog) {
  const srcs = Object.entries(catalog.index?.sources || {});
  const body = h('div', { class: 'live-sources' },
    h('p', { class: 'modal-body' }, t('Disha shows only cameras that their owners publish for everyone, such as road agencies and official streams. Pictures and video load straight from each owner. Disha keeps no copy and records nothing.')),
    ...srcs.map(([, s]) => h('div', { class: 'live-src' },
      h('b', null, s.name),
      h('div', { class: 'live-src-sub' }, s.operator),
      h('div', { class: 'live-src-sub' }, s.credit),
      s.licenceUrl ? h('a', { href: s.licenceUrl, target: '_blank', rel: 'noopener noreferrer' }, s.licence) : h('span', null, s.licence))),
    catalog.generated ? h('p', { class: 'live-src-sub' }, t('Camera list updated {ago}.', { ago: agoText((Date.now() - catalog.generated) / 1000) })) : null,
    h('div', { class: 'modal-actions' },
      h('a', { class: 'btn', href: CONFIG.live.data.replace(/v1\/?$/, ''), target: '_blank', rel: 'noopener noreferrer' }, t('Full list and coverage')),
      h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal() }, t('Done'))));
  return openModal(body, { title: t('Where the cameras come from') });
}

export default function liveView(ctx) {
  const live = ctx.liveCtl;
  const units = ctx.settings().units;
  const el = h('div', { class: 'view live-view' });
  const head = viewHead({ title: t('Live cameras'), sub: '', onBack: () => ctx.router.back() });
  const sub = head.querySelector('.view-sub');
  const body = h('div', { class: 'live-body' });
  const unsubs = [];

  const filter = segmented([['all', t('All')], ['video', t('Video')], ['photo', t('Photos')]], live.layer.filter, (v) => live.layer.setFilter(v));
  filter.classList.add('live-filter');

  const open = (rec) => live.open(rec);
  const openSaved = (c) => ctx.router.open('camera', { id: c.id, lat: c.lat, lon: c.lon });

  // The ways to the streams that are on air, in India and elsewhere. They show how many are, once Disha
  // knows what is live and which streams are where.
  function onAirRows() {
    const answer = live.onAir.current, world = live.catalog.world;
    const abroad = new Set((world || []).map((r) => r.id));
    const on = answer && world ? [...answer.streams].filter(([, s]) => s.s === 'live').map(([id]) => id) : [];
    const there = on.filter((id) => abroad.has(id)).length;
    const row = (view, icon, title, n) => h('button', { type: 'button', class: `setting air-entry ${view}`, onClick: () => ctx.router.open(view, {}) },
      h('span', { class: 'badge cam-badge vid' }, ic(icon, { size: 18 })),
      h('span', { class: 's-main' }, h('div', { class: 's-title' }, title),
        h('div', { class: 's-sub' }, n ? tn(n, '{n} stream is live', '{n} streams are live') : t('See which streams are live'))),
      ic('chev-right', { size: 20 }));
    return [row('onair', 'live', t('On air now in India'), on.length - there), row('worldlive', 'globe', t('Live around the world'), there)];
  }

  function savedSection() {
    const saved = savedCameras();
    if (!saved.length) return null;
    return section(t('Saved cameras'), h('div', { class: 'list' }, ...saved.map((c) => cameraRow(c, { onClick: () => openSaved(c), off: !!live.onAir.last?.streams.has(c.id) && !live.onAir.liveVideo(c.id) }))));
  }

  function pickSection() {
    const recs = live.pick;
    if (!recs || !recs.length) return null;
    const close = h('button', { type: 'button', class: 'linkbtn', onClick: () => { live.pick = null; render(); } }, t('Close'));
    return h('div', { class: 'sec' },
      h('div', { class: 'sec-title' }, h('span', null, tn(recs.length, '{n} camera at this spot', '{n} cameras at this spot')), close),
      h('div', { class: 'list' }, ...recs.map((r) => cameraRow(r, { onClick: () => open(r) }))));
  }

  function footer() {
    const s = getSettings();
    const hidden = hiddenIds().size;
    return h('div', { class: 'live-foot' },
      h('div', { class: 'notice' }, ic('live', { size: 18 }), h('span', null, t('Streams show here only while they are live. The rest come back by themselves when they start.'))),
      h('div', { class: 'notice' }, ic('info', { size: 18 }), h('span', null, t('A camera shows one moment and can be late or wrong. Never use it to decide that a road is safe or open.'))),
      switchRow({ icon: 'download', title: t('Use less data'), sub: t('Pictures refresh only when you ask, and video waits for a tap.'), checked: !!s.liveLowData, onChange: (v) => setSetting('liveLowData', v) }),
      hidden ? h('button', { type: 'button', class: 'setting', onClick: () => { unhideAll(); live.layer.redraw(); render(); } },
        ic('eye', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, tn(hidden, 'Show {n} hidden camera again', 'Show {n} hidden cameras again')))) : null,
      h('button', { type: 'button', class: 'setting', onClick: () => openSources(live.catalog) },
        ic('info', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Where the cameras come from')), h('div', { class: 's-sub' }, t('Sources, licences and how Disha checks cameras')))));
  }

  function render(state = live.layer.lastState) {
    body.replaceChildren();
    const pick = pickSection();
    if (pick) body.append(pick);
    if (state.mode !== 'error') body.append(...onAirRows());
    if (state.mode === 'error') {
      sub.textContent = '';
      body.append(emptyState('warn', t('Couldn’t load the camera list'), t('Check your connection and try again.'),
        h('button', { type: 'button', class: 'btn primary', onClick: () => live.layer.update() }, t('Try again'))));
    } else if (state.mode === 'loading' || state.mode === 'off') {
      sub.textContent = t('Loading cameras…');
      body.append(skeletonRows(3));
    } else if (state.mode === 'overview') {
      sub.textContent = tn(state.total, '{n} camera to see', '{n} cameras to see');
      body.append(h('div', { class: 'live-hint' },
        h('div', null, t('Tap a number on the map, or zoom in, to see the cameras there.')),
        h('button', { type: 'button', class: 'pill', onClick: () => ctx.goToMe({ zoom: 11 }) }, ic('locate', { size: 18 }), h('span', null, t('Near me')))));
    } else if (state.mode === 'ready') {
      sub.textContent = tn(state.inView, '{n} camera on the map', '{n} cameras on the map');
      const c = ctx.map.view().center;
      const near = nearest(live.layer.visible, c[1], c[0], 30);
      if (!near.length) body.append(emptyState('camera', t('No cameras here'), t('Zoom out to see where there are cameras.')));
      else body.append(h('div', { class: 'list' }, ...near.map(({ r, d }) => cameraRow(r, { onClick: () => open(r), distance: d, units }))));
    }
    const saved = savedSection();
    if (saved) body.append(saved);
    body.append(footer());
  }

  el.append(head, filter, body);
  return {
    el, snap: 'half', peek: 172,
    onShow() {
      unsubs.push(live.listen((s) => render(s)));
      if (!live.catalog.world) live.catalog.loadWorld().then(() => { if (el.isConnected) render(); }).catch(() => { /* the rows show no numbers */ });
      unsubs.push(on('live-saved', () => render()));
      unsubs.push(on('live-hidden', () => render()));
    },
    dispose() { for (const u of unsubs.splice(0)) u(); },
  };
}
