// A road tip someone sent: the stretch of road (with its direction on the map), the way of
// travelling it is for, how old it is and the sender's note. From here: plan a trip along it from
// wherever you are, keep it for trips this way, or open it in Google Maps.

import { h, ic, toast, confirmDialog } from '../dom.js';
import { viewHead } from '../parts.js';
import { fmtDistance } from '../../format.js';
import { MODES } from '../../routing.js';
import { tipAge, OLD_DAYS, googleMapsLink } from '../../roadtip.js';
import { saveRoadChoice, pinId } from '../../storage.js';
import { t, tn, formatLocale } from '../../i18n.js';

/** "about 3 min longer than the usual way (estimate)", as the sender's router found it. */
export function tipTimeText(extra) {
  const min = Math.round(extra / 60);
  if (min >= 1) return t('About {min} min longer than the usual way (estimate).', { min });
  if (min <= -1) return t('About {min} min shorter than the usual way (estimate).', { min: -min });
  return t('About the same time as the usual way (estimate).');
}

export const tipDate = (date) => {
  try { return date.toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; }
};

/** The place a tip leads to: where the sender said, or the end of the stretch. */
export function tipDestination(tip) {
  const end = tip.coords[tip.coords.length - 1];
  const p = tip.to ? { lat: tip.to.lat, lon: tip.to.lon } : { lat: end[1], lon: end[0] };
  return { id: pinId(p.lat, p.lon), name: tip.name || '', address: '', lat: p.lat, lon: p.lon, kind: 'generic', isPin: !tip.name };
}

export default function tipView(ctx, params) {
  const tip = params.tip;
  const units = ctx.settings().units;
  const el = h('div', { class: 'view' });
  const mode = MODES[tip.mode] || MODES.drive;
  const age = tipAge(tip.date);

  const fact = (iconName, text) => h('div', { class: 'tip-fact' }, ic(iconName, { size: 20 }), h('span', null, text));
  const plan = () => ctx.directionsTo(tipDestination(tip), { mode: tip.mode, tip });
  const save = () => {
    const c = tip.coords;
    saveRoadChoice({
      id: `rc${Date.now().toString(36)}`, kind: 'keep', mode: tip.mode, name: '', instead: '', path: tip.path,
      approach: [c[0][0], c[0][1], null], exit: [c[c.length - 1][0], c[c.length - 1][1], null],
      length: Math.round(tip.length), created: Date.now(), active: true, from: 'tip',
    });
    toast(t('Saved on this phone. Disha will use this road on trips this way.'), { ms: 5000 });
  };
  const handOff = async () => {
    const ok = await confirmDialog({
      title: t('Open in Google Maps?'),
      body: t('Google Maps gets a few points along this road as stops. It may still choose other roads between them, so check that it follows the tip.'),
      confirmLabel: t('Open Google Maps'),
    });
    if (ok) window.open(googleMapsLink({ coords: tip.coords, to: tip.to, mode: tip.mode }), '_blank', 'noopener');
  };

  // (the native append would print "null" for the parts left out)
  el.append(...[
    viewHead({ title: tip.name ? t('Road tip for {name}', { name: tip.name }) : t('Road tip'), sub: t('Someone sent you the way they would go.'), onBack: () => ctx.router.back() }),
    h('div', { class: 'tip-facts' },
      fact(mode.icon, t('For: {mode}', { mode: mode.label })),
      fact('route', t('{length} of road, in the direction of the arrows', { length: fmtDistance(tip.length, units) })),
      Number.isFinite(tip.extra) ? fact('clock', tipTimeText(tip.extra)) : null,
      fact('history', t('Shared {date}', { date: tipDate(tip.date) }))),
    age > OLD_DAYS ? h('div', { class: 'notice', role: 'status' }, ic('warn', { size: 20 }), h('span', null, tn(age, 'This tip is {n} day old. Roads change, so check it before you go.', 'This tip is {n} days old. Roads change, so check it before you go.'))) : null,
    tip.note ? h('div', { class: 'tip-note' },
      h('div', { class: 'tip-note-k' }, t('Note from the sender')),
      h('div', { class: 'tip-note-v' }, tip.note),
      h('div', { class: 'tip-note-s' }, t('Notes are for planning. While you drive, Disha gives only its own directions.'))) : null,
    h('div', { class: 'tip-acts' },
      h('button', { type: 'button', class: 'btn primary', onClick: plan }, ic('navigate', { size: 20 }), t('Plan a route with this road')),
      h('button', { type: 'button', class: 'btn', onClick: save }, ic('route', { size: 20 }), t('Save for trips this way')),
      h('button', { type: 'button', class: 'btn', onClick: handOff }, ic('external', { size: 20 }), t('Open in Google Maps'))),
  ].filter(Boolean));

  return {
    el, snap: 'half', peek: 150,
    onShow() {
      ctx.setTopVisible(false);
      ctx.showResults([]);
      // drawn as a route, so its arrows show which way to drive it
      ctx.map.setRoutes([{ id: 'tip', coords: tip.coords, duration: 0 }], 'tip', { bubbles: false });
      const dest = tipDestination(tip);
      ctx.map.setWaypoints([{ lat: tip.coords[0][1], lon: tip.coords[0][0], name: '' }, { ...dest }], { draggable: false });
      ctx.map.fitCoords(tip.to ? [...tip.coords, [tip.to.lon, tip.to.lat]] : tip.coords, { maxZoom: 17 });
    },
    dispose() {
      if (!ctx.navActive) { ctx.map.clearRoutes(); ctx.map.setWaypoints([]); }
      ctx.setTopVisible(true);
    },
  };
}
