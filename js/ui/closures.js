// Closed roads and road works on the map: loads what is on screen while the switch is on, and says what is
// known about one when its sign is tapped. What they are and how sure: js/closures.js.

import { CONFIG } from '../config.js';
import { ageOf } from '../closures.js';
import { h, ic, openModal, closeModal, toast } from './dom.js';
import { getSettings } from '../storage.js';
import { t, tn, formatLocale } from '../i18n.js';

/** What to call one. Never surer than the source: "may be". */
export const closureName = (kind) => ({ closed: t('Road may be closed'), works: t('Road works'), lane: t('A lane may be closed'), flood: t('Road may be flooded'), accident: t('Accident reported') })[kind];
export const closureIcon = (kind) => ({ closed: 'noentry', works: 'cone' })[kind] || 'warn';

/** "Reported since yesterday", or null when it isn't known. */
export function ageText(start, until, now = Date.now()) {
  const age = ageOf(start, { until, now });
  if (!age) return null;
  const { days, old } = age;
  const months = Math.round(days / 30.4);
  const since = days === 0 ? t('Reported in the last 24 hours') : days === 1 ? t('Reported since yesterday') : days < 60 ? tn(days, 'Reported for {n} day', 'Reported for {n} days') : tn(months, 'Reported for about {n} month', 'Reported for about {n} months');
  return old ? `${since}. ${t('That is long ago, so it may be over by now.')}` : `${since}.`;
}

const dayOf = (at) => new Date(at).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short', year: 'numeric' });

export function openClosure(ctx, alert) {
  const facts = h('div', { class: 'modal-body', role: 'status' }, t('Checking since when…'));
  const box = h('div', null, facts,
    h('p', { class: 'fine', style: { padding: '0', margin: '0 0 12px' } }, t('From TomTom. It can be late or wrong: follow the signs on the road.')),
    h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal() }, t('OK'))));
  openModal(box, { title: closureName(alert.kind) });
  ctx.closures.about(alert.ids[0]).then((d) => {
    const until = d?.until || alert.until;
    const lines = [
      d?.from && d?.to ? t('Between {a} and {b}', { a: d.from, b: d.to }) : '',
      ageText(d?.start, until) || t('Since when isn’t known.'),
      until > Date.now() ? t('Planned until {date}.', { date: dayOf(until) }) : '',
      alert.both ? t('In both directions.') : t('In one direction.'),
    ].filter(Boolean);
    facts.replaceChildren(...lines.map((x) => h('div', null, x)));
  });
}

/** Keeps the signs on the map up to date. Call the function it returns when the switch is turned. */
export function watchClosures(ctx) {
  const { map, closures } = ctx;
  let ctl = null, timer = 0, told = false;
  const load = async () => {
    clearTimeout(timer);
    const { zoom, bbox } = map.view();
    if (!getSettings().closures || map.plain || map.degraded) { ctl?.abort(); map.setClosures([]); told = false; return; }
    if (zoom < CONFIG.traffic.alertsFrom || document.hidden) return;
    ctl?.abort();
    const mine = ctl = new AbortController();
    try {
      const list = await closures.inView(bbox, zoom, mine.signal);
      if (mine.signal.aborted) return;
      if (list) { map.setClosures(list); told = false; } else if (!told && !ctx.net.offline) { told = true; toast(t('Closed roads can’t be shown right now. Disha will try again in a while.'), { ms: 6000 }); }
    } catch (e) { if (!mine.signal.aborted) console.info(e.message); }
  };
  map.on('moveend', () => { clearTimeout(timer); if (getSettings().closures) timer = setTimeout(load, 500); });
  setInterval(() => { if (getSettings().closures) load(); }, CONFIG.traffic.alertsEveryMs);
  if (getSettings().closures) load();
  return load;
}
