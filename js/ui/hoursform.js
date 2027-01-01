// The form for opening hours: day and night, or some days from one time to another. In "Add a missing place", and for a
// place that is on the map already.

import { h, openModal, closeModal } from './dom.js';
import { segmented } from './parts.js';
import { hoursText, readHours } from '../placerules.js';
import { t } from '../i18n.js';

/** What the form works on, from hours as they are kept ('' or what it does not know: nothing chosen yet). */
export function hoursState(text, mode = '') {
  const was = readHours(text);
  return { mode: !was ? mode : was.all ? 'all' : 'some', days: was?.days || [true, true, true, true, true, true, false], from: was?.from || '09:00', to: was?.to || '20:00' };
}
/** ... and back. '' when it is not complete. */
export const hoursOf = (st) => (st.mode === 'all' ? '24/7' : st.mode === 'some' ? hoursText(st) : '');

/** @param st from hoursState(); it is changed as people fill it in  @param must there is no "Not sure" */
export function hoursForm(st, { must = false } = {}) {
  const el = h('div', { class: 'add-hours' });
  const draw = () => {
    const time = (key, label) => h('label', null, h('span', null, label), h('input', { class: 'field', type: 'time', value: st[key], onChange: (e) => { st[key] = e.target.value; } }));
    const names = [t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat'), t('Sun')];
    el.replaceChildren(segmented([...(must ? [] : [['', t('Not sure')]]), ['some', t('Set times')], ['all', t('24 hours')]], st.mode, (v) => { st.mode = v; draw(); }),
      ...(st.mode !== 'some' ? [] : [h('div', { class: 'add-days', role: 'group', 'aria-label': t('Open on') }, names.map((n, i) => h('button', { type: 'button', 'aria-pressed': String(st.days[i]), class: st.days[i] ? 'on' : '', onClick: () => { st.days[i] = !st.days[i]; draw(); } }, n))),
        h('div', { class: 'add-times' }, time('from', t('Opens')), time('to', t('Closes')))]));
  };
  draw();
  return el;
}

/** Asks when a place is open. -> the hours, '' to take back what this phone said, or null */
export async function askHours({ name, was = '', mine = false, note = '' }) {
  const st = hoursState(was, 'some'), problem = h('div', { class: 'add-problem', role: 'alert' });
  const done = () => { const text = hoursOf(st); if (text) closeModal(text); else problem.textContent = t('Choose the days and both times.'); };
  const body = h('div', { class: 'hours-box' }, name ? h('p', { class: 'modal-body' }, name) : null, hoursForm(st, { must: true }), problem, h('p', { class: 'add-note' }, note),
    h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onClick: () => closeModal(mine ? '' : null) }, mine ? t('Remove mine') : t('Cancel')), h('button', { type: 'button', class: 'btn primary', id: 'hours-save', onClick: done }, t('Save'))));
  const said = await openModal(body, { title: t('When is it open?') });
  return typeof said === 'string' ? said : null;
}
