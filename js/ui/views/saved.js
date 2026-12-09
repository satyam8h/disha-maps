// Saved places: Home and Work, plus the person's lists (Favorites, Want to go, and their own).

import { h, ic, button, toast, confirmDialog, promptDialog } from '../dom.js';
import { getLists, getSavedPlaces, getHome, getWork, setHome, setWork, removeSaved, addList, renameList, deleteList, setPlaceLists, on, findSaved } from '../../storage.js';
import { viewHead, placeRow, iconBadge, emptyState, section } from '../parts.js';

export default function saved(ctx, params) {
  const el = h('div', { class: 'view' });
  let current = params.list || 'all';
  const unsubs = [on('saved', render)];
  const units = ctx.settings().units;

  function homeWorkRow(kind) {
    const p = kind === 'home' ? getHome() : getWork();
    const label = kind === 'home' ? 'Home' : 'Work';
    const set = () => ctx.pickPlace({ title: `Set ${label.toLowerCase()} address`, allowMe: false, onPick: (pl) => { (kind === 'home' ? setHome : setWork)(pl); toast(`${label} saved`); } });
    return h('div', { class: 'item', style: { paddingRight: '8px' } },
      h('button', { type: 'button', class: 'item-main', style: { display: 'flex', alignItems: 'center', gap: '12px', textAlign: 'left', minWidth: '0', flex: '1' }, onClick: () => (p ? ctx.openPlace(p, { remember: false }) : set()) },
        iconBadge(kind),
        h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, label), h('div', { class: 'item-sub' }, p ? (p.name || p.address || 'Saved') : 'Set address'))),
      p ? button({ icon: 'edit', cls: 'icon-btn plain', title: `Change ${label}`, onClick: set }) : null,
      p ? button({ icon: 'trash', cls: 'icon-btn plain', title: `Remove ${label}`, onClick: () => { (kind === 'home' ? setHome : setWork)(null); } }) : null);
  }

  function render() {
    el.replaceChildren();
    const lists = getLists();
    const all = getSavedPlaces();
    el.append(viewHead({
      title: 'Saved', onBack: () => ctx.router.back(),
      actions: [button({ icon: 'plus', cls: 'icon-btn', title: 'New list', onClick: async () => {
        const name = await promptDialog({ title: 'New list', placeholder: 'e.g. Weekend trips', confirmLabel: 'Create' });
        if (name) { current = addList(name); render(); }
      } })],
    }));
    el.append(h('div', { class: 'list' }, homeWorkRow('home'), homeWorkRow('work')));

    const tabs = h('div', { class: 'pills', style: { paddingTop: '12px' } });
    const tab = (id, label, n) => tabs.append(h('button', { type: 'button', class: `pill${current === id ? ' on' : ''}`, onClick: () => { current = id; render(); } }, h('span', null, `${label}${n ? ` · ${n}` : ''}`)));
    tab('all', 'All', all.length);
    for (const l of lists) tab(l.id, l.name, all.filter((p) => (p.lists || []).includes(l.id)).length);
    el.append(tabs);

    const shown = current === 'all' ? all : all.filter((p) => (p.lists || []).includes(current));
    if (!shown.length) {
      el.append(emptyState('star', 'Nothing here yet', 'Open a place and tap Save to keep it. Your saved places stay on this device.'));
    } else {
      const list = h('div', { class: 'list' });
      for (const p of [...shown].sort((a, b) => (b.ts || 0) - (a.ts || 0))) {
        const del = h('button', { type: 'button', class: 'del', title: 'Remove', 'aria-label': `Remove ${p.name || 'place'}`, onClick: (e) => {
          e.stopPropagation();
          if (current === 'all') removeSaved(p);
          else setPlaceLists(p, (p.lists || []).filter((x) => x !== current));
        } }, ic('trash', { size: 18 }));
        list.append(placeRow(p, { units, onClick: () => ctx.openPlace(p, { remember: false }), end: del }));
      }
      el.append(list);
    }

    const l = lists.find((x) => x.id === current);
    if (l && !['fav', 'want'].includes(l.id)) {
      el.append(h('div', { class: 'go-row' },
        h('button', { type: 'button', class: 'btn', onClick: async () => { const n = await promptDialog({ title: 'Rename list', value: l.name }); if (n) renameList(l.id, n); } }, 'Rename'),
        h('button', { type: 'button', class: 'btn danger', onClick: async () => { if (await confirmDialog({ title: `Delete “${l.name}”?`, body: 'Places only in this list will be removed from Saved.', confirmLabel: 'Delete', danger: true })) { deleteList(l.id); current = 'all'; } } }, 'Delete')));
    }
  }

  render();
  return { el, snap: 'half', peek: 150, dispose() { unsubs.forEach((u) => u()); } };
}
