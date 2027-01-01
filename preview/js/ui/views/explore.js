// The home view: shortcuts (home, work, saved, measure), things to search for nearby, and recents.

import { h, ic } from '../dom.js';
import { getHome, getWork, getRecents, clearRecents, setHome, setWork, getParking, on } from '../../storage.js';
import { parkingPlace } from '../../parking.js';
import { CATEGORIES } from '../../kinds.js';
import { GROUP_COLORS } from '../../kinds.js';
import { iconBadge, placeRow, section } from '../parts.js';
import { toast } from '../dom.js';
import { canSave, summary } from './offline.js';
import { CONFIG } from '../../config.js';
import { t } from '../../i18n.js';

export default function explore(ctx) {
  const el = h('div', { class: 'view' });
  const saving = h('div', { class: 's-sub' }); // the row of the offline maps says how a download is going
  const paintSaving = () => { const words = summary(ctx.offline); if (saving.textContent !== words) saving.textContent = words; };
  const unsubs = [on('saved', render), on('recents', render), on('parking', render), ctx.offline.on('change', paintSaving)];

  const quick = (name, label, onClick, { soft = true, set = true } = {}) =>
    h('button', { type: 'button', onClick, 'aria-label': label },
      iconBadge(name, { size: 'lg', soft }),
      h('span', { class: 'lbl' }, label));

  function setPlaceFlow(kind) {
    ctx.pickPlace({
      title: kind === 'home' ? t('Set home address') : t('Set work address'),
      allowMe: false,
      onPick: (p) => {
        (kind === 'home' ? setHome : setWork)(p);
        toast(kind === 'home' ? t('Home saved') : t('Work saved'));
      },
    });
  }

  let all = false; // are the kinds behind "More" shown too?

  function render() {
    const home = getHome(), work = getWork();
    el.replaceChildren();

    if (ctx.locAsk) {
      el.append(h('div', { class: 'askcard' },
        h('span', { class: 'ask-ico' }, ic('locate-fill', { size: 24 })),
        h('div', { class: 'ask-main' },
          h('div', { class: 'ask-title' }, t('See where you are')),
          h('div', { class: 'ask-sub' }, t('Until Disha knows your location the map shows the whole country. It is used on this device to centre the map and draw the blue dot.')),
          h('div', { class: 'ask-actions' },
            h('button', { type: 'button', class: 'btn primary', onClick: () => { ctx.dismissLocAsk(true); ctx.goToMe(); } }, t('Use my location')),
            h('button', { type: 'button', class: 'btn', onClick: () => ctx.dismissLocAsk(true) }, t('Not now'))))));
    }

    const parked = getParking();
    el.append(h('div', { class: 'quick', style: { paddingTop: '2px' } },
      quick('home', home ? t('Home') : t('Set home'), () => (home ? ctx.directionsTo(home) : setPlaceFlow('home'))),
      quick('work', work ? t('Work') : t('Set work'), () => (work ? ctx.directionsTo(work) : setPlaceFlow('work'))),
      quick('parking', parked ? t('My car') : t('Park here'), () => (parked ? ctx.openPlace(parkingPlace(parked), { fly: 'focus', remember: false }) : ctx.saveParking())),
      quick('star', t('Saved'), () => ctx.router.open('saved')),
      quick('ruler', t('Measure'), () => ctx.measure.start())));

    const cats = h('div', { class: 'cats' });
    const tile = (c) => h('button', { type: 'button', onClick: () => ctx.openCategory(c) },
      h('span', { class: 'badge colored lg', style: { background: GROUP_COLORS[c.group] } }, ic(c.icon, { size: 24 })),
      h('span', null, t(c.label)));
    cats.append(...CATEGORIES.filter((c) => all || !c.more).map(tile));
    if (!all) {
      cats.append(h('button', { type: 'button', 'aria-expanded': 'false', onClick: () => { all = true; cats.lastElementChild.replaceWith(...CATEGORIES.filter((c) => c.more).map(tile)); } },
        h('span', { class: 'badge soft lg' }, ic('chev-down', { size: 24 })), h('span', null, t('More'))));
    }
    el.append(section(t('Explore nearby'), cats));

    const recents = getRecents();
    if (recents.length) {
      const list = h('div', { class: 'list', style: { margin: '0 -16px' } });
      for (const p of recents.slice(0, 6)) {
        list.append(placeRow(p, { units: ctx.settings().units, onClick: () => ctx.openPlace(p, { remember: false }), badge: iconBadge('history', { size: '' }) }));
      }
      const clear = h('button', { type: 'button', onClick: () => clearRecents() }, t('Clear'));
      el.append(h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', null, t('Recent')), clear), list));
    }

    const row = (view, icon, title, sub) => h('button', { type: 'button', class: 'setting', style: { margin: '0 -16px', width: 'calc(100% + 32px)' }, onClick: () => ctx.router.open(view) },
      ic(icon, { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, title), sub), ic('chev-right', { size: 20 }));
    paintSaving();
    el.append(h('div', { class: 'sec' },
      canSave(ctx) ? row('offline', 'download', t('Offline maps'), saving) : null,
      CONFIG.added ? h('button', { type: 'button', class: 'setting', id: 'add-place', style: { margin: '0 -16px', width: 'calc(100% + 32px)' }, onClick: () => ctx.addPlaceAt() },
        ic('plus', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Add a missing place')), h('div', { class: 's-sub' }, t('A shop, school, temple or clinic that is not on the map'))), ic('chev-right', { size: 20 })) : null,
      row('settings', 'settings', t('Settings'), h('div', { class: 's-sub' }, t('Theme, units, voice, map details, data')))));
  }

  render();

  return {
    el, snap: ctx.locAsk ? 'half' : 'peek', peek: 132, allowed: ['peek', 'half', 'full'],
    onShow() { ctx.showResults([]); ctx.map.setPlace(null); ctx.map.setIsochrone(null); },
    dispose() { unsubs.forEach((u) => u()); },
  };
}
