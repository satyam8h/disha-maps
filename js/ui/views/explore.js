// The home view: shortcuts (home, work, saved, measure), things to search for nearby, and recents.

import { h, ic } from '../dom.js';
import { getHome, getWork, getRecents, clearRecents, setHome, setWork, getParking, on } from '../../storage.js';
import { parkingPlace } from '../../parking.js';
import { CATEGORIES } from '../../kinds.js';
import { GROUP_COLORS } from '../../kinds.js';
import { iconBadge, placeRow, section } from '../parts.js';
import { toast } from '../dom.js';

export default function explore(ctx) {
  const el = h('div', { class: 'view' });
  const unsubs = [on('saved', render), on('recents', render), on('parking', render)];

  const quick = (name, label, onClick, { soft = true, set = true } = {}) =>
    h('button', { type: 'button', onClick, 'aria-label': label },
      iconBadge(name, { size: 'lg', soft }),
      h('span', { class: 'lbl' }, label));

  function setPlaceFlow(kind) {
    ctx.pickPlace({
      title: kind === 'home' ? 'Set home address' : 'Set work address',
      allowMe: false,
      onPick: (p) => {
        (kind === 'home' ? setHome : setWork)(p);
        toast(kind === 'home' ? 'Home saved' : 'Work saved');
      },
    });
  }

  function render() {
    const home = getHome(), work = getWork();
    el.replaceChildren();

    const parked = getParking();
    el.append(h('div', { class: 'quick', style: { paddingTop: '2px' } },
      quick('home', home ? 'Home' : 'Set home', () => (home ? ctx.directionsTo(home) : setPlaceFlow('home'))),
      quick('work', work ? 'Work' : 'Set work', () => (work ? ctx.directionsTo(work) : setPlaceFlow('work'))),
      quick('parking', parked ? 'My car' : 'Park here', () => (parked ? ctx.openPlace(parkingPlace(parked), { fly: 'focus', remember: false }) : ctx.saveParking())),
      quick('star', 'Saved', () => ctx.router.open('saved')),
      quick('ruler', 'Measure', () => ctx.measure.start())));

    const cats = h('div', { class: 'cats' });
    for (const c of CATEGORIES) {
      cats.append(h('button', { type: 'button', onClick: () => ctx.openCategory(c) },
        h('span', { class: 'badge colored lg', style: { background: GROUP_COLORS[c.group] } }, ic(c.icon, { size: 24 })),
        h('span', null, c.label)));
    }
    el.append(section('Explore nearby', cats));

    const recents = getRecents();
    if (recents.length) {
      const list = h('div', { class: 'list', style: { margin: '0 -16px' } });
      for (const p of recents.slice(0, 6)) {
        list.append(placeRow(p, { units: ctx.settings().units, onClick: () => ctx.openPlace(p, { remember: false }), badge: iconBadge('history', { size: '' }) }));
      }
      const clear = h('button', { type: 'button', onClick: () => clearRecents() }, 'Clear');
      el.append(h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', null, 'Recent'), clear), list));
    }

    el.append(h('div', { class: 'sec' },
      h('button', { type: 'button', class: 'setting', style: { margin: '0 -16px', width: 'calc(100% + 32px)' }, onClick: () => ctx.router.open('settings') },
        ic('settings', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, 'Settings'), h('div', { class: 's-sub' }, 'Theme, units, voice, map details, data')), ic('chev-right', { size: 20 }))));
  }

  render();

  return {
    el, snap: 'peek', peek: 132, allowed: ['peek', 'half', 'full'],
    onShow() { ctx.showResults([]); ctx.map.setPlace(null); ctx.map.setIsochrone(null); },
    dispose() { unsubs.forEach((u) => u()); },
  };
}
