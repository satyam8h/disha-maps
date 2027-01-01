// Saved places: Home and Work, plus the person's lists (Favorites, Want to go, and their own).

import { h, ic, button, toast, confirmDialog, promptDialog } from '../dom.js';
import { getLists, getSavedPlaces, getHome, getWork, setHome, setWork, removeSaved, addList, renameList, deleteList, setPlaceLists, on, findSaved } from '../../storage.js';
import { viewHead, placeRow, iconBadge, emptyState, section, listName } from '../parts.js';
import { t, placeName } from '../../i18n.js';
import { savedCameras, removeSaved as removeCamera } from '../../live/keep.js';


export default function saved(ctx, params) {
  const el = h('div', { class: 'view' });
  let current = params.list || 'all';
  const unsubs = [on('saved', render), on('live-saved', render)];
  const units = ctx.settings().units;

  function homeWorkRow(kind) {
    const p = kind === 'home' ? getHome() : getWork();
    const label = kind === 'home' ? t('Home') : t('Work');
    const set = () => ctx.pickPlace({ title: kind === 'home' ? t('Set home address') : t('Set work address'), allowMe: false, onPick: (pl) => { (kind === 'home' ? setHome : setWork)(pl); toast(kind === 'home' ? t('Home saved') : t('Work saved')); } });
    return h('div', { class: 'item', style: { paddingRight: '8px' } },
      h('button', { type: 'button', class: 'item-main', style: { display: 'flex', alignItems: 'center', gap: '12px', textAlign: 'left', minWidth: '0', flex: '1' }, onClick: () => (p ? ctx.openPlace(p, { remember: false }) : set()) },
        iconBadge(kind),
        h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, label), h('div', { class: 'item-sub' }, p ? (placeName(p.name) || p.address || t('Saved')) : t('Set address')))),
      p ? button({ icon: 'edit', cls: 'icon-btn plain', title: t('Change {label}', { label }), onClick: set }) : null,
      p ? button({ icon: 'trash', cls: 'icon-btn plain', title: t('Remove {label}', { label }), onClick: () => { (kind === 'home' ? setHome : setWork)(null); } }) : null);
  }

  function render() {
    el.replaceChildren();
    const lists = getLists();
    const all = getSavedPlaces();
    el.append(viewHead({
      title: t('Saved'), onBack: () => ctx.router.back(),
      actions: [button({ icon: 'plus', cls: 'icon-btn', title: t('New list'), onClick: async () => {
        const name = await promptDialog({ title: t('New list'), placeholder: t('e.g. Weekend trips'), confirmLabel: t('Create') });
        if (name) { current = addList(name); render(); }
      } })],
    }));
    el.append(h('div', { class: 'list' }, homeWorkRow('home'), homeWorkRow('work')));

    const tabs = h('div', { class: 'pills', style: { paddingTop: '12px' } });
    const tab = (id, label, n) => tabs.append(h('button', { type: 'button', class: `pill${current === id ? ' on' : ''}`, onClick: () => { current = id; render(); } }, h('span', null, `${label}${n ? ` · ${n}` : ''}`)));
    tab('all', t('All'), all.length);
    for (const l of lists) tab(l.id, listName(l), all.filter((p) => (p.lists || []).includes(l.id)).length);
    el.append(tabs);

    const shown = current === 'all' ? all : all.filter((p) => (p.lists || []).includes(current));
    if (!shown.length) {
      el.append(emptyState('star', t('Nothing here yet'), t('Open a place and tap Save to keep it. Your saved places stay on this device.')));
    } else {
      const list = h('div', { class: 'list' });
      for (const p of [...shown].sort((a, b) => (b.ts || 0) - (a.ts || 0))) {
        const del = h('button', { type: 'button', class: 'del', title: t('Remove'), 'aria-label': t('Remove {name}', { name: placeName(p.name) || t('place') }), onClick: (e) => {
          e.stopPropagation();
          if (current === 'all') removeSaved(p);
          else setPlaceLists(p, (p.lists || []).filter((x) => x !== current));
        } }, ic('trash', { size: 18 }));
        list.append(placeRow(p, { units, onClick: () => ctx.openPlace(p, { remember: false }), end: del }));
      }
      el.append(list);
    }

    // Disha Live cameras saved on this phone
    const cams = current === 'all' ? savedCameras() : [];
    if (cams.length) {
      el.append(section(t('Saved cameras'), h('div', { class: 'list' }, ...cams.map((c) => h('button', { type: 'button', class: 'item', onClick: () => ctx.openCamera({ id: c.id, lat: c.lat, lon: c.lon, fly: true }) },
        iconBadge(c.kind === 'live' || c.kind === 'clip' ? 'video' : 'camera'),
        h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, c.name), h('div', { class: 'item-sub' }, c.region || t('Live camera'))),
        h('button', { type: 'button', class: 'del', title: t('Remove'), 'aria-label': t('Remove {name}', { name: c.name }), onClick: (e) => { e.stopPropagation(); removeCamera(c.id); } }, ic('trash', { size: 18 })))))));
    }

    const l = lists.find((x) => x.id === current);
    if (l && !['fav', 'want'].includes(l.id)) {
      el.append(h('div', { class: 'go-row' },
        h('button', { type: 'button', class: 'btn', onClick: async () => { const n = await promptDialog({ title: t('Rename list'), value: listName(l) }); if (n && n !== listName(l)) renameList(l.id, n); } }, t('Rename')),
        h('button', { type: 'button', class: 'btn danger', onClick: async () => { if (await confirmDialog({ title: t('Delete “{name}”?', { name: listName(l) }), body: t('Places only in this list will be removed from Saved.'), confirmLabel: t('Delete'), danger: true })) { deleteList(l.id); current = 'all'; } } }, t('Delete'))));
    }
  }

  render();
  return { el, snap: 'half', peek: 150, dispose() { unsubs.forEach((u) => u()); } };
}
