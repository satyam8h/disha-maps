// Disha Live: one camera. Its picture or video, what it gives and when Disha last saw it working,
// who runs it (with the credit its licence asks for), and: save, share, directions, report.
// Nothing plays while navigating, and when the phone seems to be moving at driving speed the
// video waits until the person says they are not the one driving.

import { h, ic, toast, openModal, closeModal, shareLink } from '../dom.js';
import { viewHead, emptyState, skeletonRows, section } from '../parts.js';
import { getSettings, pinId } from '../../storage.js';
import { kindLabel, checkStatus, youtubeStatus, cadenceText, lookingText, isVideo, nearest, cameraLink, DETAIL_ZOOM } from '../../live/data.js';
import { isSaved, toggleSaved, hideCamera } from '../../live/keep.js';
import { createPlayer } from '../../live/player.js';
import { showsNow } from '../../live/onair.js';
import { cameraRow } from './live.js';
import { CONFIG } from '../../config.js';
import { t } from '../../i18n.js';

const DRIVING_SPEED = 7; // m/s, about 25 km/h

/** Is the phone moving at driving speed, from a recent location fix? */
export function seemsDriving(fix, now = Date.now()) {
  return !!(fix && now - (fix.ts || 0) < 60000 && Number.isFinite(fix.speed) && fix.speed > DRIVING_SPEED);
}

/** A prefilled GitHub issue for the people who keep the camera list. No personal data in it. */
export function reportUrl(rec, reason) {
  const title = `Camera report: ${rec.id} (${reason})`;
  const body = [`Camera: ${rec.name}`, `Id: ${rec.id}`, `Source: ${rec.src}`, `Position: ${rec.lat}, ${rec.lon}`, `Problem: ${reason}`, '', 'Details (optional):', ''].join('\n');
  return `${CONFIG.live.report}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

export default function cameraView(ctx, params) {
  const live = ctx.liveCtl;
  const units = ctx.settings().units;
  const el = h('div', { class: 'view cam-view' });
  let rec = params.rec || null;
  let player = null, index = 0, disposed = false, approved = false;

  const back = () => ctx.router.back();

  // What YouTube's player says about the stream on screen replaces what the last check said.
  function showStatus(s) {
    // the stream ended since Disha last asked: take it off the map too
    if ((s === 'recording' || s === 'scheduled') && live.onAir.liveVideo(rec.id)) { live.onAir.notLive(rec.id); live.refresh(); }
    const st = youtubeStatus(s);
    const line = el.querySelector('.cam-check');
    if (st && line) { line.className = `cam-check ${st.tone}`; line.replaceChildren(h('i', { class: 'cam-dot' }), st.text); }
  }

  function stopPlayer() { if (player) { player.destroy(); player = null; } }

  function startPlayer(host) {
    stopPlayer();
    host.replaceChildren();
    player = createPlayer(rec, index, { lowData: !!getSettings().liveLowData, onYouTube: showStatus });
    host.append(player.el);
  }

  function gate(host) {
    host.replaceChildren(h('div', { class: 'cam-gate' },
      ic('warn', { size: 26 }),
      h('b', null, t('Are you driving?')),
      h('div', null, t('Don’t watch cameras while you drive. If someone else is driving, you can go ahead.')),
      h('button', { type: 'button', class: 'btn primary', onClick: () => { approved = true; startPlayer(host); } }, t('I’m not driving'))));
  }

  function views() {
    if (rec.views.length < 2) return null;
    return h('div', { class: 'pills cam-views' }, ...rec.views.map((v, i) => h('button', {
      type: 'button', class: `pill${i === index ? ' on' : ''}`,
      onClick: () => { index = i; render(); },
    }, h('span', null, v.label || t('View {n}', { n: i + 1 })))));
  }

  function actions() {
    const saved = isSaved(rec.id);
    const save = h('button', { type: 'button', class: `pill${saved ? ' on' : ''}`, onClick: () => {
      const now = toggleSaved(rec);
      toast(now ? t('Camera saved on this phone') : t('Removed from saved cameras'));
      render();
    } }, ic(saved ? 'star-fill' : 'star', { size: 19 }), h('span', null, saved ? t('Saved') : t('Save')));
    const share = h('button', { type: 'button', class: 'pill', onClick: () => shareLink({
      title: rec.name,
      text: t('Live camera on Disha: {name}', { name: rec.name }),
      url: cameraLink(location.origin + location.pathname, rec),
    }) }, ic('share', { size: 19 }), h('span', null, t('Share')));
    const go = h('button', { type: 'button', class: 'pill', onClick: () => ctx.directionsTo({ id: pinId(rec.lat, rec.lon), name: rec.name, lat: rec.lat, lon: rec.lon, kind: 'generic', address: rec.region || '' }) },
      ic('directions', { size: 19 }), h('span', null, t('Directions')));
    const report = h('button', { type: 'button', class: 'pill', onClick: openReport }, ic('flag', { size: 19 }), h('span', null, t('Report')));
    return h('div', { class: 'pills cam-acts' }, save, share, go, report);
  }

  function openReport() {
    const send = (reason, hide = false) => {
      window.open(reportUrl(rec, reason), '_blank', 'noopener');
      if (hide) { hideCamera(rec.id); live.layer.redraw(); }
      closeModal();
      if (hide) { toast(t('Thanks. This camera is now hidden on this phone.'), { ms: 5000 }); back(); }
    };
    const choice = (label, reason, hide) => h('button', { type: 'button', class: 'setting', onClick: () => send(reason, hide) },
      h('span', { class: 's-main' }, h('div', { class: 's-title' }, label)), ic('external', { size: 18 }));
    openModal(h('div', null,
      h('p', { class: 'modal-body' }, t('Tell the people who keep the camera list. This opens a short form on GitHub, which needs a free GitHub account. Nothing about you is added to it.')),
      h('div', { class: 'list' },
        choice(t('It doesn’t work'), 'not working'),
        choice(t('The place or the name is wrong'), 'wrong place or name'),
        choice(t('It shows something private'), 'shows something private', true),
        choice(t('Something else'), 'other')),
      h('div', { class: 'modal-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => { hideCamera(rec.id); live.layer.redraw(); closeModal(); toast(t('Hidden on this phone. You can show it again from Live cameras.'), { ms: 5000 }); back(); } }, t('Just hide it on this phone')),
        h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal() }, t('Cancel')))),
    { title: t('Report this camera') });
  }

  function facts() {
    const src = live.catalog.source(rec.src) || {};
    const lines = [];
    const cad = cadenceText(rec);
    if (cad) lines.push(h('div', { class: 'cam-line' }, ic('history', { size: 18 }), h('span', null, cad)));
    if (rec.about) lines.push(h('div', { class: 'cam-line' }, ic('info', { size: 18 }), h('span', null, rec.about)));
    const looking = lookingText(rec.dir);
    if (looking) lines.push(h('div', { class: 'cam-line' }, ic('navigate', { size: 18 }), h('span', null, looking)));
    if (rec.hours) lines.push(h('div', { class: 'cam-line' }, ic('clock', { size: 18 }), h('span', null, t('Usually streams {hours} ({tz})', { hours: rec.hours, tz: rec.tz || t('local time') }))));
    if (rec.by) lines.push(h('div', { class: 'cam-line' }, ic('video', { size: 18 }), h('span', null, t('Stream by {by}, shown in YouTube’s player', { by: rec.by }))));
    return h('div', { class: 'cam-facts-list' }, ...lines,
      h('div', { class: 'notice' }, ic('warn', { size: 18 }), h('span', null, t('A camera shows one moment and can be late or wrong. Never use it to decide that a road is safe or open.'))),
      h('div', { class: 'cam-credit' },
        h('div', null, src.credit || src.name || ''),
        src.licenceUrl ? h('a', { href: src.licenceUrl, target: '_blank', rel: 'noopener noreferrer' }, src.licence) : null));
  }

  function nearby() {
    const list = nearest(live.catalog.loaded().filter((r) => showsNow(r, live.onAir)), rec.lat, rec.lon, 6, rec.id).filter((x) => x.d < 50000);
    if (!list.length) return null;
    return section(t('Nearby cameras'), h('div', { class: 'list' }, ...list.map(({ r, d }) => cameraRow(r, { distance: d, units, onClick: () => live.open(r) }))));
  }

  function render() {
    if (disposed) return;
    stopPlayer();
    el.replaceChildren();
    const src = live.catalog.source(rec.src);
    el.append(viewHead({ title: rec.name, sub: [rec.region, src && src.name].filter(Boolean).join(' · '), onBack: back }));
    const st = checkStatus(rec);
    el.append(h('div', { class: 'cam-facts' },
      h('span', { class: `cam-kind ${isVideo(rec) ? 'vid' : 'pic'}` }, ic(isVideo(rec) ? 'video' : 'camera', { size: 15, sw: 2.2 }), kindLabel(rec)),
      h('span', { class: `cam-check ${st.tone}` }, h('i', { class: 'cam-dot' }), st.text)));
    const host = h('div', { class: 'cam-host' });
    el.append(host);
    if (ctx.navActive) {
      host.append(h('div', { class: 'cam-gate' }, ic('navigate', { size: 26 }), h('b', null, t('Camera views are off while you navigate.')), h('div', null, t('They come back when navigation ends.'))));
    } else if (!rec.views.length) {
      host.append(h('div', { class: 'cam-gate' }, ic('external', { size: 26 }), h('div', null, t('This camera can only be watched on its owner’s website.'))));
    } else if (!approved && seemsDriving(ctx.loc.last)) gate(host);
    else startPlayer(host);
    const v = views();
    if (v) el.append(v);
    el.append(actions());
    if (rec.page) el.append(h('div', { class: 'cam-page' }, h('a', { class: 'btn', href: rec.page, target: '_blank', rel: 'noopener noreferrer' }, ic('external', { size: 18 }), t('Open the owner’s page'))));
    el.append(facts());
    const n = nearby();
    if (n) el.append(n);
  }

  function showOnMap(fly) {
    // flown in from elsewhere (Live around the world): far enough out to see where in the city it is
    const zoom = Math.max(params.fly ? Math.min(ctx.map.view().zoom, 13.5) : ctx.map.view().zoom, DETAIL_ZOOM + 3);
    if (fly) ctx.map.goTo(rec.lon, rec.lat, { zoom });
    live.layer.select(rec.id);
  }

  async function resolve() {
    el.replaceChildren(viewHead({ title: t('Live camera'), sub: t('Loading…'), onBack: back }), skeletonRows(2));
    let found = null;
    try { found = await live.catalog.find(params.id, params.lat, params.lon); } catch { found = undefined; }
    if (disposed) return;
    if (found) { rec = found; render(); showOnMap(true); return; }
    el.replaceChildren(viewHead({ title: t('Live camera'), onBack: back }), found === undefined
      ? emptyState('warn', t('Couldn’t load the camera list'), t('Check your connection and try again.'), h('button', { type: 'button', class: 'btn primary', onClick: resolve }, t('Try again')))
      : emptyState('camera', t('This camera isn’t in the list any more'), t('Its owner may have moved or removed it.')));
  }

  if (rec) render();
  return {
    el, snap: 'half', peek: 150,
    onShow() {
      if (rec) showOnMap(ctx.map.view().zoom < DETAIL_ZOOM + 1 || !!params.fly);
      else resolve();
    },
    dispose() {
      disposed = true;
      stopPlayer();
      live.layer.select(null);
    },
  };
}
