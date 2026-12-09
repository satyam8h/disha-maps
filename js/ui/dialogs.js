// Dialogs used by more than one view.

import { h, ic, openModal, closeModal, promptDialog, toast } from './dom.js';
import { getLists, findSaved, setPlaceLists, addList } from '../storage.js';
import { iconBadge } from './parts.js';

/** Choose which lists a place belongs to. Unticking all of them removes it from Saved. */
export async function listPicker(place, current = new Set(findSaved(place)?.lists || [])) {
  let wantNew = false;
  const rows = h('div', { class: 'list', style: { margin: '0 -18px' } });
  for (const l of getLists()) {
    const sw = h('span', { class: 'switch', role: 'switch', 'aria-checked': String(current.has(l.id)) });
    rows.append(h('button', { type: 'button', class: 'setting', onClick: () => {
      if (current.has(l.id)) current.delete(l.id); else current.add(l.id);
      sw.setAttribute('aria-checked', String(current.has(l.id)));
    } }, iconBadge(l.icon || 'bookmark', { size: 'sm' }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, l.name)), sw));
  }
  const newList = h('button', { type: 'button', class: 'setting', style: { margin: '0 -18px', width: 'calc(100% + 36px)' }, onClick: () => { wantNew = true; closeModal(false); } },
    iconBadge('plus', { size: 'sm' }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, 'New list')));
  const body = h('div', null, rows, newList, h('div', { class: 'modal-actions' },
    h('button', { type: 'button', class: 'btn', onClick: () => closeModal(false) }, 'Cancel'),
    h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal(true) }, 'Done')));
  const ok = await openModal(body, { title: 'Save to…' });
  if (wantNew) {
    const name = await promptDialog({ title: 'New list', label: 'List name', placeholder: 'e.g. Weekend trips', confirmLabel: 'Create' });
    if (name) current.add(addList(name));
    return listPicker(place, current); // show the picker again with the selection kept
  }
  if (ok) {
    setPlaceLists(place, [...current]);
    toast(current.size ? 'Saved' : 'Removed from saved places');
  }
  return ok;
}

/** Route preferences. `value` has avoidTolls / avoidHighways / avoidFerries / avoidHills. */
export function routeOptions(value, onChange) {
  const cur = { ...value };
  const sw = (key, title, sub, iconName) => {
    const s = h('span', { class: 'switch', role: 'switch', 'aria-checked': String(!!cur[key]) });
    return h('button', { type: 'button', class: 'setting', style: { margin: '0 -18px', width: 'calc(100% + 36px)' }, onClick: () => {
      cur[key] = !cur[key];
      s.setAttribute('aria-checked', String(cur[key]));
    } }, ic(iconName, { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, title), sub ? h('div', { class: 's-sub' }, sub) : null), s);
  };
  const body = h('div', null,
    sw('avoidTolls', 'Avoid tolls', 'Prefer roads without toll booths', 'ticket'),
    sw('avoidHighways', 'Avoid highways', 'Use smaller roads where possible', 'route'),
    sw('avoidFerries', 'Avoid ferries', '', 'ferry'),
    sw('avoidHills', 'Avoid hills', 'Flatter routes for walking and cycling', 'wave'),
    h('div', { class: 'modal-actions' },
      h('button', { type: 'button', class: 'btn', onClick: () => closeModal(false) }, 'Cancel'),
      h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal(true) }, 'Apply')));
  return openModal(body, { title: 'Route options' }).then((ok) => { if (ok) onChange(cur); return ok; });
}
