// A row of photos to swipe through on a card, and the same photos on the whole screen after a tap.
// Whoever took a photo is named under it on the whole screen, one tap from the row, with the licence and the way to
// the original: their licences ask for that. The small photos in the row carry no text, so the row stays calm.

import { h, ic } from './dom.js';
import { t } from '../i18n.js';
import { length } from '../videos.js';

/** On a slow or costly line the smaller photo does. */
const slowLine = () => { const line = globalThis.navigator?.connection; return !!(line?.saveData || /2g|3g/.test(line?.effectiveType || '')); };
const byLine = (p) => (p.wikipedia ? t('Wikipedia') : [p.author || t('Wikimedia Commons'), p.licence].filter(Boolean).join(' · '));
/** What is written under a photo. One of the street must never carry the name of the place. */
const nameOf = (p, name) => (p.road ? (p.year ? t('Street nearby, {year}', { year: p.year }) : t('Street nearby')) : p.title || name());
/** YouTube's own player, as it is. It needs to know which site it is on, and nothing may lie over it. */
const player = (p) => h('iframe', { class: 'v-yt', src: `https://www.youtube-nocookie.com/embed/${p.yt}?autoplay=1&playsinline=1&rel=0`, title: p.title, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', referrerpolicy: 'strict-origin-when-cross-origin' });
const small = (p) => (slowLine() ? p.tiny || p.image.replace(/\/500px-/, '/330px-') : p.image);
const outside = (href) => ({ href, target: '_blank', rel: 'noopener noreferrer' });

/** -> { el, show(photos, { live, wait }), close }. `wait`: more may come, so its place is kept free until then. */
export function photoRow(ctx, { title = '', note = '', name = () => '' } = {}) {
  const row = h('div', { class: 'p-row' });
  const el = h('div', { class: `photos${title ? ' near' : ''}`, hidden: true }, title ? h('div', { class: 'p-head' }, title, note ? h('span', null, note) : null) : null, row);
  let list = [], viewer = null;
  const tiles = new Map(); // photo's file -> its tile, so that a photo which is there already stays as it is

  const broken = new Set(); // what did not load; it must not come back when more photos arrive

  const settle = () => { el.hidden = !row.children.length; };
  function gone(photo, tile) {
    tile.remove();
    broken.add(photo.image);
    list = list.filter((p) => p !== photo);
    settle();
  }

  function tileOf(photo) {
    const tile = h('div', { class: photo.yt ? 'hero yt' : 'hero' });
    tile.style.setProperty('--r', String(Math.min(1.8, Math.max(0.65, photo.ratio || 1.5))));
    const img = h('img', { src: small(photo), alt: nameOf(photo, name), loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onError: () => gone(photo, tile) });
    tile.append(
      h('button', { type: 'button', class: 'p-open', 'aria-label': t(photo.yt ? 'Video: {name}' : 'Photo: {name}', { name: nameOf(photo, name) }), onClick: () => open(photo) }, img));
    if (photo.video || photo.yt) tile.append(h('span', { class: 'p-play' }, ic('play', { size: 28 })), h('span', { class: 'p-tag' }, photo.yt ? `${t('Video')} · ${length(photo.seconds)}` : t('Video')));
    return tile;
  }

  const liveTile = (cam) => h('div', { class: 'hero live' },
    h('button', { type: 'button', class: 'p-open', onClick: () => ctx.openCamera({ id: cam.id, lat: cam.lat, lon: cam.lon, rec: cam, fly: false }) }, ic('live', { size: 34 }), h('span', null, cam.name)),
    h('span', { class: 'p-tag' }, t('Live camera')));

  function show(photos, { live = null, wait = false } = {}) {
    list = photos.filter((p) => !broken.has(p.image));
    const now = list.map((p) => {
      const key = `${p.file || p.image}|${byLine(p)}`; // (the same photo, now with the name of who took it, is a new tile)
      if (!tiles.has(key)) tiles.set(key, tileOf(p));
      return tiles.get(key);
    });
    if (live) now.splice(Math.min(1, now.length), 0, liveTile(live));
    if (wait && now.length < 2) now.push(...[0, 1].slice(now.length).map(() => h('div', { class: 'hero skel', 'aria-hidden': 'true' })));
    // (moving a tile that is in its place already would load it again on some phones)
    now.forEach((n, i) => { if (row.children[i] !== n) row.insertBefore(n, row.children[i] || null); });
    while (row.children.length > now.length) row.lastChild.remove();
    settle();
  }

  // ---- on the whole screen ----
  function open(photo) {
    const shots = list.slice(), at = Math.max(0, shots.indexOf(photo)), before = document.activeElement;
    const strip = h('div', { class: 'v-row', tabindex: '-1' }), count = h('span', { 'aria-live': 'polite' }), foot = h('div', { class: 'v-foot' });
    const side = (cls, icon, label, by) => h('button', { type: 'button', class: `v-btn v-side ${cls}`, 'aria-label': label, onClick: () => go(now + by) }, ic(icon, { size: 24 }));
    const prev = side('prev', 'chev-left', t('Previous photo'), -1), next = side('next', 'chev-right', t('Next photo'), 1);
    const shut = h('button', { type: 'button', class: 'v-btn', title: t('Close'), 'aria-label': t('Close'), onClick: () => ctx.router.closeOverlay('photo') }, ic('close', { size: 24 }));
    const box = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Photos') }, strip, h('div', { class: 'v-top' }, count, shut), prev, next, foot);
    const ones = shots.map(() => h('div', { class: 'v-one' }));
    strip.append(...ones);
    let now = -1;

    const fill = (i) => { // only the one on screen and its neighbours are loaded
      const p = shots[i], one = ones[i];
      if (!p || one.firstChild) return;
      if (p.yt) { one.append(h('img', { src: p.image, alt: '', referrerpolicy: 'no-referrer' })); return; } // (see() puts the player there)
      if (p.video) { one.append(h('video', { src: p.video, poster: p.image, controls: true, playsinline: true, preload: 'none' })); return; }
      const img = h('img', { src: (!slowLine() && p.large) || p.image, alt: nameOf(p, name), referrerpolicy: 'no-referrer', onError: () => {
        if (img.src !== p.image && p.large) { img.src = p.image; p.large = ''; } else one.replaceChildren(h('span', null, t('This photo did not load')));
      } });
      one.append(img);
    };
    const see = (i) => {
      if (i === now || !shots[i]) return;
      ones[now]?.querySelector('video')?.pause();
      if (shots[now]?.yt) { ones[now].replaceChildren(); fill(now); } // it stops when it is out of sight
      now = i;
      fill(i); fill(i + 1); fill(i - 1);
      box.classList.toggle('yt', !!shots[i].yt);
      if (shots[i].yt) ones[i].replaceChildren(player(shots[i]));
      count.textContent = shots.length > 1 ? t('Photo {n} of {total}', { n: i + 1, total: shots.length }) : '';
      prev.hidden = i === 0; next.hidden = i === shots.length - 1;
      const p = shots[i];
      foot.replaceChildren(h('b', { dir: 'auto' }, nameOf(p, name)), p.page ? h('a', { class: 'v-by', ...outside(p.page), 'aria-label': `${byLine(p)}. ${t('See the original')}` }, byLine(p)) : h('span', { class: 'v-by' }, byLine(p)));
    };
    const go = (i) => ones[i]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    strip.addEventListener('scroll', () => see(Math.round(Math.abs(strip.scrollLeft) / (strip.clientWidth || 1))), { passive: true });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); ctx.router.closeOverlay('photo'); } else if (e.key === 'ArrowRight') go(now + 1); else if (e.key === 'ArrowLeft') go(now - 1);
    };
    const keep = () => { strip.scrollLeft = now * strip.clientWidth; }; // the phone was turned
    viewer = () => {
      viewer = null;
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', keep);
      box.remove();
      before?.focus?.({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', keep);
    document.body.append(box);
    strip.scrollLeft = at * strip.clientWidth;
    see(at);
    shut.focus({ preventScroll: true });
    ctx.router.overlay('photo', () => viewer?.());
  }

  return { el, show, close: () => viewer?.() };
}
