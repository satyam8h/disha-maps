// "Add a missing place": its name, what it is, and the pin, which a tap on the map moves. Before it is added Disha looks
// whether it is there already, maybe under a slightly different name or a little way off (js/twins.js).

import { h, ic, toast, button } from '../dom.js';
import { viewHead, kindBadge, segmented } from '../parts.js';
import { ADD_KINDS, addKind, nameTrouble, NAME_MAX, hoursText, readHours } from '../../placerules.js';
import { addPlace, addedBy, canAdd, tagsOf, isHelper } from '../../added.js';
import { placesIn, toElement } from '../../moreplaces.js';
import { overpassToPlace } from '../../search.js';
import { findTwins } from '../../twins.js';
import { readyFor } from '../../fold.js';
import { boxAround } from '../../squares.js';
import { answer } from '../../answers.js';
import { kindFromTags, kindInfo, GROUP_COLORS } from '../../kinds.js';
import { fmtDistance } from '../../format.js';
import { pinId } from '../../storage.js';
import { t } from '../../i18n.js';

const FIRST = 11; // kinds that are there at once; the others are behind "More"

const troubleText = (why) => ({
  short: t('Write the name as it is on the signboard.'), long: t('This name is too long. Keep only the main part.'), letters: t('Use normal letters, without emoji or many signs.'),
  number: t('Please leave out phone numbers.'), link: t('Please leave out websites and links.'), words: t('This name has a word that is not allowed.'), home: t('Homes cannot be added, only places that are open to people.'),
})[why] || '';

/** An added place as a card shows it. */
export const placeOfMine = (p) => ({ ...overpassToPlace(toElement([p.id, p.lat, p.lon, tagsOf(p), 0, 'u'])), source: 'more' });

export default function addView(ctx, params) {
  const el = h('div', { class: 'view' });
  const st = params.st ||= { name: '', kind: '', ...(params.id ? addedBy(params.id) : {}), lat: params.lat, lon: params.lon };
  let all = ADD_KINDS.findIndex(([id]) => id === st.kind) >= FIRST, twins = null, busy = false, gone = false;

  const problem = h('div', { class: 'add-problem', role: 'alert', id: 'add-problem' });
  const name = h('input', { class: 'field', type: 'text', id: 'add-name', maxlength: String(NAME_MAX + 20), value: st.name, placeholder: t('e.g. Sharma Medical Hall'), autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', 'aria-label': t('Name of the place'), 'aria-describedby': 'add-problem',
    onInput: () => { st.name = name.value; problem.textContent = ''; }, onKeydown: (e) => { if (e.key === 'Enter') name.blur(); } });
  const kinds = h('div', { class: 'cats addkinds', role: 'radiogroup', 'aria-label': t('What is it?') });
  const foot = h('div', { class: 'add-foot' }), hours = h('div', { class: 'add-hours' });
  // no hours | day and night | some days from one time to another
  if (!st.h) { const was = readHours(st.hours); st.h = { mode: !was ? '' : was.all ? 'all' : 'some', days: was?.days || [true, true, true, true, true, true, false], from: was?.from || '09:00', to: was?.to || '20:00' }; }
  const hoursNow = () => (st.h.mode === 'all' ? '24/7' : st.h.mode === 'some' ? hoursText(st.h) : '');
  function drawHours() {
    const time = (key, label) => h('label', null, h('span', null, label), h('input', { class: 'field', type: 'time', value: st.h[key], onChange: (e) => { st.h[key] = e.target.value; } }));
    const names = [t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat'), t('Sun')];
    hours.replaceChildren(segmented([['', t('Not sure')], ['some', t('Set times')], ['all', t('24 hours')]], st.h.mode, (v) => { st.h.mode = v; drawHours(); }),
      ...(st.h.mode !== 'some' ? [] : [h('div', { class: 'add-days', role: 'group', 'aria-label': t('Open on') }, names.map((n, i) => h('button', { type: 'button', 'aria-pressed': String(st.h.days[i]), class: st.h.days[i] ? 'on' : '', onClick: () => { st.h.days[i] = !st.h.days[i]; drawHours(); } }, n))),
        h('div', { class: 'add-times' }, time('from', t('Opens')), time('to', t('Closes')))]));
  }

  function drawKinds() {
    const tile = ([id, label, tags]) => {
      const info = kindInfo(kindFromTags(tags)), on = id === st.kind;
      return h('button', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on ? 'on' : '', onClick: () => { st.kind = id; problem.textContent = ''; drawKinds(); } },
        h('span', { class: 'badge colored lg', style: { background: GROUP_COLORS[info.group] } }, ic(info.icon, { size: 22 })), h('span', null, t(label)));
    };
    kinds.replaceChildren(...ADD_KINDS.slice(0, all ? undefined : FIRST).map(tile));
    if (!all) kinds.append(h('button', { type: 'button', 'aria-expanded': 'false', onClick: () => { all = true; drawKinds(); } }, h('span', { class: 'badge soft lg' }, ic('chev-down', { size: 22 })), h('span', null, t('More'))));
  }

  const showPin = (fly) => {
    ctx.map.setPlace({ id: pinId(st.lat, st.lon), name: '', lat: st.lat, lon: st.lon, kind: 'generic', isPin: true });
    if (fly) ctx.map.goTo(st.lon, st.lat, { minZoom: 17, duration: 500 });
  };
  const movePin = ({ lat, lon }) => {
    if (!Number.isFinite(lat) || busy) return;
    if (!canAdd(lat, lon)) { toast(t('Places can only be added in India for now.')); return; }
    st.lat = lat; st.lon = lon;
    twins = null;
    showPin();
    drawFoot();
  };

  function drawFoot() {
    if (twins) {
      const km = (m) => fmtDistance(m, ctx.settings().units);
      foot.replaceChildren(h('h3', { class: 'add-q' }, t('Is it one of these?')),
        h('div', { class: 'list' }, twins.map((p) => h('div', { class: 'item twin' }, kindBadge(p.kind),
          h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, p.name), h('div', { class: 'item-sub' }, [p.label ? t(p.label) : '', t('{d} from your pin', { d: km(p.m) }), p.spot === 2 ? t('approximate spot') : ''].filter(Boolean).join(' · '))),
          button({ label: t('Yes, this one'), cls: 'btn sm tonal', onClick: () => itIs(p) })))),
        h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onClick: () => { twins = null; drawFoot(); } }, t('Back')), h('button', { type: 'button', class: 'btn primary', id: 'add-new', onClick: () => finish() }, t('No, mine is new'))));
      foot.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    foot.replaceChildren(h('button', { type: 'button', class: 'btn primary add-go', id: 'add-go', disabled: busy, onClick: check }, busy ? t('Looking if it is there already…') : params.id ? t('Save changes') : t('Add this place')),
      h('p', { class: 'add-note' }, isHelper() ? t('You are a trusted helper: everyone sees it in a few hours, without a check.') : t('You see it at once. Others see it after a check. Only what you fill in here and the pin are sent, not your name or your location.')));
  }

  /** It was there: then only its spot may have been wrong, and the pin says where it is. */
  function itIs(p) {
    gone = true;
    if (p.spot === 2 && p.id) {
      answer(p, [st.lat, st.lon]);
      toast(t('Thank you. It is at the new spot on this phone.'));
      p = { ...p, lat: st.lat, lon: st.lon, spot: 0 };
    }
    ctx.router.open('place', { place: p, fly: 'pan' }, { replace: true });
  }

  async function check() {
    const why = nameTrouble(st.name), say = !st.kind ? t('Choose what it is.') : st.h.mode === 'some' && !hoursNow() ? t('Choose the days and both times, or “Not sure”.') : '';
    if (why || say) {
      problem.textContent = why ? troubleText(why) : say;
      problem.scrollIntoView?.({ block: 'center' });
      if (why) name.focus();
      return;
    }
    busy = true;
    drawFoot();
    let found = [];
    try {
      await readyFor(st.name);
      const kind = kindFromTags(addKind(st.kind).tags);
      const near = placesIn(boxAround([st.lon, st.lat], 1600), { max: 24 }).then((list) => list.map((e) => ({ ...overpassToPlace(e), source: 'more' })));
      const listed = await Promise.race([near, new Promise((r) => setTimeout(() => r([]), 5000))]).catch(() => []);
      const others = [...listed, ...ctx.map.namedNear(st.lat, st.lon, 300)].filter((p) => p && p.id !== params.id);
      await readyFor(others.map((p) => p.name).join(' '));
      found = findTwins({ name: st.name, kind, lat: st.lat, lon: st.lon }, others);
    } catch (e) { console.warn(e); } // then it is added without looking
    if (gone) return;
    busy = false;
    if (found.length) { twins = found; drawFoot(); ctx.panel.setSnap('full'); } else finish();
  }

  function finish() {
    gone = true;
    const id = addPlace({ id: params.id, name: st.name, kind: st.kind, lat: st.lat, lon: st.lon, hours: hoursNow() });
    toast(params.id ? t('Changed') : t('Thank you! Your place is on the map.'));
    ctx.router.open('place', { place: placeOfMine(addedBy(id)), fly: 'pan' }, { replace: true });
  }

  drawKinds();
  drawHours();
  drawFoot();
  el.append(viewHead({ title: params.id ? t('Correct this place') : t('Add a missing place'), sub: t('Tap the map to move the pin to the exact spot.'), onBack: () => ctx.router.back() }),
    h('div', { class: 'add-form' }, h('label', { class: 'add-l', for: 'add-name' }, t('Name of the place')), name, problem, h('div', { class: 'add-l' }, t('What is it?')), kinds, h('div', { class: 'add-l' }, t('Opening hours (optional)')), hours), foot);

  return {
    el, snap: 'half', peek: 120,
    onShow() { ctx.showResults([]); ctx.movePin = movePin; showPin(true); },
    dispose() { gone = true; ctx.movePin = null; ctx.map.setPlace(null); },
  };
}
