// Building blocks shared by the views: badges, list rows, headers, empty states.

import { h, ic, button } from './dom.js';
import { kindInfo } from '../kinds.js';
import { fmtDistance } from '../format.js';
import { haversine } from '../geo.js';
import { t, placeName } from '../i18n.js';

/** Round coloured badge with the icon for a kind of place. */
export function kindBadge(kindId, { size = '' } = {}) {
  const info = kindInfo(kindId);
  const b = h('span', { class: `badge colored ${size}`, style: { background: info.color } });
  b.append(ic(info.icon, { size: size === 'lg' ? 24 : size === 'sm' ? 16 : 20 }));
  return b;
}

export function iconBadge(name, { size = '', soft = true, color } = {}) {
  const b = h('span', { class: `badge ${soft ? 'soft' : ''} ${size}`, style: color ? { background: color, color: '#fff' } : null });
  b.append(ic(name, { size: size === 'lg' ? 24 : size === 'sm' ? 16 : 20 }));
  return b;
}

/** "350 m" from a point, or '' when we don't know where "from" is. */
export function distanceFrom(place, from, units) {
  if (!from || !Number.isFinite(place.lat)) return '';
  return fmtDistance(haversine(from.lat, from.lon, place.lat, place.lon), units);
}

export function statusEl(hours) {
  if (!hours) return null;
  return h('span', { class: `status ${hours.state === 'open' ? (hours.soon ? 'soon' : 'open') : 'closed'}` }, hours.text);
}

/**
 * A tappable list row for a place.
 * opts: { onClick, units, from, sub, end, active, badge, showStatus }
 */
export function placeRow(place, opts = {}) {
  const sub = h('div', { class: 'item-sub' });
  const bits = [];
  if (opts.sub !== undefined) bits.push(opts.sub);
  else {
    if (place.label && place.kind !== 'house' && place.kind !== 'street') bits.push(t(place.label));
    if (place.spot === 2) bits.push(t('approximate spot'));
    if (place.address) bits.push(place.address);
  }
  const text = bits.filter(Boolean).join(' · ');
  if (opts.showStatus !== false && place.hours) {
    sub.append(statusEl(place.hours));
    if (text) sub.append(' · ', text);
  } else sub.append(text);
  const dist = opts.from ? distanceFrom(place, opts.from, opts.units) : (place.distance !== undefined ? fmtDistance(place.distance, opts.units) : '');
  const row = h('button', { type: 'button', class: `item${opts.active ? ' active' : ''}`, onClick: opts.onClick, dataset: { id: place.id || '' } },
    opts.badge || kindBadge(place.kind),
    h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, placeName(place.name) || (place.label ? t(place.label) : t('Place'))), sub),
    opts.end || (dist ? h('span', { class: 'item-end' }, dist) : null));
  return row;
}

/** Sticky header with optional back/close buttons and extra actions. */
export function viewHead({ title, sub, onBack, onClose, actions = [], tight = false }) {
  return h('div', { class: `view-head${onBack ? ' tight' : ''}${tight ? ' tight' : ''}` },
    onBack ? button({ icon: 'back', cls: 'icon-btn plain', title: t('Back'), onClick: onBack }) : null,
    h('div', { style: { flex: '1', minWidth: '0' } },
      h('div', { class: 'view-title' }, title),
      // an empty string still gets its element: views fill it in later ("Searching…", "12 places")
      sub !== undefined && sub !== null ? h('div', { class: 'view-sub' }, sub) : null),
    ...actions,
    onClose ? button({ icon: 'close', cls: 'icon-btn', title: t('Close'), onClick: onClose }) : null);
}

export function emptyState(iconName, title, text, action) {
  return h('div', { class: 'empty' },
    h('div', { class: 'badge lg' }, ic(iconName, { size: 24 })),
    h('b', null, title),
    text ? h('div', null, text) : null,
    action ? h('div', { style: { marginTop: '14px' } }, action) : null);
}

export function skeletonRows(n = 4) {
  const wrap = h('div', { class: 'list', 'aria-hidden': 'true' });
  for (let i = 0; i < n; i++) {
    wrap.append(h('div', { class: 'item' },
      h('div', { class: 'badge skel' }),
      h('div', { class: 'item-main' }, h('div', { class: 'skel', style: { height: '14px', width: `${55 + ((i * 17) % 35)}%`, marginBottom: '8px' } }), h('div', { class: 'skel', style: { height: '11px', width: `${35 + ((i * 23) % 30)}%` } }))));
  }
  return wrap;
}

export function pill({ icon: name, label, primary = false, go = false, onClick, title, on = false }) {
  const b = h('button', { type: 'button', class: `pill${primary ? ' primary' : ''}${go ? ' go' : ''}${on ? ' on' : ''}`, onClick, title: title || label });
  if (name) b.append(ic(name, { size: 19 }));
  b.append(h('span', null, label));
  return b;
}

export function section(title, ...children) {
  return h('div', { class: 'sec' }, title ? h('div', { class: 'sec-title' }, h('span', null, title)) : null, ...children);
}

/** A labelled toggle switch row. */
export function switchRow({ icon: name, title, sub, checked, onChange }) {
  const sw = h('span', { class: 'switch', role: 'switch', 'aria-checked': String(!!checked) });
  const row = h('button', { type: 'button', class: 'setting', onClick: () => {
    const next = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(next));
    onChange(next);
  } }, name ? ic(name, { size: 22 }) : null, h('span', { class: 's-main' }, h('div', { class: 's-title' }, title), sub ? h('div', { class: 's-sub' }, sub) : null), sw);
  return row;
}

export function segmented(options, value, onChange) {
  const wrap = h('div', { class: 'segmented', role: 'group' });
  for (const [val, label] of options) {
    const b = h('button', { type: 'button', class: val === value ? 'on' : '', onClick: () => {
      for (const x of wrap.children) x.classList.remove('on');
      b.classList.add('on');
      onChange(val);
    } }, label);
    wrap.append(b);
  }
  return wrap;
}

/** A list's name for display. The two lists every install starts with are kept in English and translated here; a name someone typed is theirs. */
export const listName = (l) => ((l.id === 'fav' && l.name === 'Favorites') || (l.id === 'want' && l.name === 'Want to go') ? t(l.name) : l.name);
