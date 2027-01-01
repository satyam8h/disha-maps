// Mark a road to send as a road tip: to answer someone's question ("how do I get to this place?"),
// or to pass on the part of your own route that is easy to get wrong.
//
// Tap where the tricky part starts and where it ends (or end it at the place); Disha draws the road
// between, and a tap on another road makes it go that way instead. Before anything is sent you see
// the exact stretch on the map and the exact message: the turns along it, the time compared with
// the router's own way (an estimate), the way of travelling, the date and your note. Your own start
// is never in it, and the place it leads to only if you keep it in.

import { h, ic, toast, shareLink } from '../dom.js';
import { viewHead, segmented } from '../parts.js';
import { fetchRoutes, MODES, RouteError } from '../../routing.js';
import { fmtDistance } from '../../format.js';
import { isAbort } from '../../net.js';
import { cumulative } from '../../geo.js';
import { contains, stretchPins, turnsBetween } from '../../roadchoice.js';
import { fitTipLink, tipPath, tipSummary, NOTE_MAX } from '../../roadtip.js';
import { t, tn, placeName, language, translatorFor } from '../../i18n.js';

const LANG = { en: 'en-US', hi: 'hi-IN' };

export default function markView(ctx, params) {
  const el = h('div', { class: 'view' });
  const units = ctx.settings().units;
  const mode = MODES[params.mode] ? params.mode : (ctx.settings().mode || 'drive');
  const ask = params.ask || null;
  const dest = params.dest && Number.isFinite(params.dest.lat) ? { lat: +params.dest.lat, lon: +params.dest.lon, name: placeName(params.dest.name) || '' } : null;
  const named = !!(dest && dest.name);
  const st = {
    a: null, b: null, vias: [],
    coords: params.coords && params.coords.length > 1 ? params.coords : null,
    route: null, extra: Number.isFinite(params.extra) ? params.extra : null, // null: nothing to compare with
    status: 'idle', error: '',
    note: '', withDest: named, lang: language() === 'hi' ? 'hi' : 'en',
    steps: null, summary: '',
    prefilled: !!(params.coords && params.coords.length > 1), // a stretch handed over from a route
  };
  if (st.coords) {
    const c = st.coords;
    st.a = { lat: c[0][1], lon: c[0][0] };
    st.b = { lat: c[c.length - 1][1], lon: c[c.length - 1][0] };
  }
  let ctl = null;

  const head = h('div');
  const body = h('div');
  el.append(head, body);
  head.append(viewHead({ title: t('Mark a road'), sub: dest && dest.name ? t('To {name}', { name: dest.name }) : t('A road tip to send'), onBack: () => ctx.router.back() }));
  if (ask) {
    head.append(h('div', { class: 'tip-note' },
      h('div', { class: 'tip-note-k' }, t('Their question')),
      h('div', { class: 'tip-note-v' }, ask.question || t('How should I get here?')),
      h('div', { class: 'tip-note-s' }, t('They did not send where they are starting from. Mark the part that is easy to get wrong, usually the last bit.'))));
  }

  // ---- the stretch ----

  /** Ask the router for the road from A to B (through any taps), in the message's language. */
  async function route() {
    if (!st.a || !st.b) return;
    ctl?.abort();
    ctl = new AbortController();
    const sig = ctl.signal;
    st.status = 'loading';
    draw();
    try {
      let r;
      if (st.prefilled && !st.vias.length && !st.route) {
        // a stretch handed over from a route: ask for the same road again, pinned, for its turns in words
        const pins = stretchPins(st.coords).map((p) => ({ lat: p.lat, lon: p.lon, through: true, heading: p.heading }));
        ({ routes: [r] } = await fetchRoutes({ waypoints: [st.a, ...pins, st.b], mode, lang: LANG[st.lang], alternatives: false, signal: sig }));
        if (!contains(r, st.coords)) r = { ...r, steps: [] }; // the turns would not match the road: leave them out
        else st.coords = r.coords;
      } else {
        ({ routes: [r] } = await fetchRoutes({ waypoints: [st.a, ...st.vias.map((v) => ({ ...v, through: true })), st.b], mode, lang: LANG[st.lang], alternatives: false, signal: sig }));
        st.coords = r.coords;
        // how much longer or shorter than the router's own way between the same ends (an estimate)
        if (st.vias.length) {
          const { routes: [usual] } = await fetchRoutes({ waypoints: [st.a, st.b], mode, lang: LANG[st.lang], alternatives: false, signal: sig });
          st.extra = r.duration - usual.duration;
        } else if (!st.prefilled) st.extra = null;
      }
      if (sig.aborted) return;
      st.route = r;
      st.steps = r.steps.filter((s) => s.kind !== 'arrive' && s.kind !== 'waypoint').map((s) => s.text).filter(Boolean);
      st.status = 'ready';
    } catch (e) {
      if (isAbort(e) || sig.aborted) return;
      st.status = 'error';
      st.error = e instanceof RouteError ? e.message : t("Routing isn't responding right now. Check your connection and try again.");
    }
    await compose();
    draw();
    show();
  }

  /** The sheet goes down while a spot is picked; it comes back up so the next step shows. */
  function pick(title, done) {
    const up = () => ctx.panel.setSnap('half');
    ctx.pickOnMap({ title, onCancel: up, onPick: (p) => { up(); if (p && Number.isFinite(p.lat)) done({ lat: p.lat, lon: p.lon }); } });
  }

  const startAgain = () => { Object.assign(st, { a: null, b: null, vias: [], coords: null, route: null, extra: null, status: 'idle', steps: null, summary: '', prefilled: false }); ctx.map.clearRoutes(); show(); draw(); };

  // ---- the message ----

  async function compose() {
    if (!st.coords) { st.summary = ''; return; }
    const tr = await translatorFor(st.lang);
    const date = new Date();
    let dateText = '';
    try { dateText = date.toLocaleDateString(st.lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { dateText = ''; }
    st.summary = tipSummary({
      t: tr, steps: st.steps || [], length: cumulative(st.coords)[st.coords.length - 1], extra: st.extra, mode, date, dateText,
      name: st.withDest && dest ? dest.name : '', note: st.note, fmt: (m) => fmtDistance(m, units, tr),
    });
  }

  async function send() {
    if (!tipPath(st.coords)) { toast(t('This road is too long to send as a tip. Mark a shorter part.'), { ms: 5000 }); return; }
    const url = fitTipLink({ coords: st.coords, mode, date: new Date(), extra: st.extra, to: st.withDest ? dest : null, name: st.withDest && dest ? dest.name : '', note: st.note }, location.origin + location.pathname);
    if (!url) { toast(t('This tip is too long for a link. Shorten the note or mark a shorter part.'), { ms: 6000 }); return; }
    await compose();
    const tr = await translatorFor(st.lang);
    const res = await shareLink({ title: tr('Road tip'), text: st.summary, url, withText: true });
    if (res === 'shared') toast(t('Road tip sent'));
  }

  // ---- drawing ----

  function show() {
    if (st.coords) {
      ctx.map.setRoutes([{ id: 'mark', coords: st.coords, duration: 0 }], 'mark', { bubbles: false });
      ctx.map.fitCoords(st.withDest && dest ? [...st.coords, [dest.lon, dest.lat]] : st.coords, { maxZoom: 17 });
    }
    const pts = [st.a, st.b].filter(Boolean).map((p) => ({ ...p, name: '' }));
    if (dest && (!st.b || Math.abs(st.b.lat - dest.lat) > 1e-6 || Math.abs(st.b.lon - dest.lon) > 1e-6)) pts.push({ ...dest });
    ctx.map.setWaypoints(pts.length ? pts : [], { draggable: false });
    if (!st.coords && dest && !st.a) ctx.map.goTo(dest.lon, dest.lat, { zoom: 15, duration: 0 });
  }

  function draw() {
    body.replaceChildren();
    if (!st.a) {
      body.append(h('div', { class: 'mark-step' },
        h('p', null, t('Tap on the map where the tricky part starts.')),
        h('button', { type: 'button', class: 'btn primary', onClick: () => pick(t('Tap where the tricky part starts'), (p) => { st.a = p; show(); draw(); }) }, ic('crosshair', { size: 20 }), t('Mark the start'))));
      return;
    }
    if (!st.b) {
      body.append(h('div', { class: 'mark-step' },
        h('p', null, t('Now tap where it ends.')),
        h('div', { class: 'tip-acts' },
          h('button', { type: 'button', class: 'btn primary', onClick: () => pick(t('Tap where it ends'), (p) => { st.b = p; route(); }) }, ic('crosshair', { size: 20 }), t('Mark the end')),
          dest ? h('button', { type: 'button', class: 'btn', onClick: () => { st.b = { lat: dest.lat, lon: dest.lon }; route(); } }, ic('flag', { size: 20 }), dest.name ? t('End at {name}', { name: dest.name }) : t('End at the place')) : null,
          h('button', { type: 'button', class: 'btn', onClick: startAgain }, t('Start again')))));
      return;
    }
    if (st.status === 'loading') {
      body.append(h('div', { class: 'mark-step', 'aria-busy': 'true' }, h('div', { class: 'skel', style: { height: '18px', width: '60%' } })));
      return;
    }
    if (st.status === 'error') {
      body.append(h('div', { class: 'notice err', role: 'alert' }, ic('warn', { size: 20 }), h('span', null, st.error),
        h('button', { type: 'button', onClick: () => route() }, t('Try again'))),
      h('div', { class: 'tip-acts' }, h('button', { type: 'button', class: 'btn', onClick: startAgain }, t('Start again'))));
      return;
    }
    if (!st.coords) return;
    const len = cumulative(st.coords)[st.coords.length - 1];
    const turns = st.route ? turnsBetween(st.route, 0, len) : null;
    body.append(
      h('div', { class: 'mark-step' },
        h('p', null, h('b', null, t('Is this the road?')), ' ', [fmtDistance(len, units), turns === null ? '' : turns === 0 ? t('no turns') : tn(turns, '{n} turn', '{n} turns')].filter(Boolean).join(', ')),
        h('div', { class: 'tip-acts' },
          h('button', { type: 'button', class: 'btn', onClick: () => pick(t('Tap a road it should use'), (p) => { if (st.vias.length < 3) st.vias.push(p); st.route = null; route(); }) }, ic('route', { size: 20 }), t('Make it use another road')),
          h('button', { type: 'button', class: 'btn', onClick: startAgain }, t('Start again')))));

    const note = h('textarea', { class: 'field', rows: '2', maxlength: String(NOTE_MAX), placeholder: t('Add a note, like which gate to use (optional)'), 'aria-label': t('Note'), onInput: async (e) => { st.note = e.target.value; await compose(); preview.textContent = st.summary; } });
    note.value = st.note;
    const preview = h('pre', { class: 'tip-preview', 'aria-label': t('The message they will get') }, st.summary);
    // The turns come from the router in the language chosen, so changing it asks again.
    const langs = segmented([['en', 'English'], ['hi', 'हिन्दी']], st.lang, (k) => { if (st.lang === k) return; st.lang = k; if (st.prefilled && !st.vias.length) st.route = null; route(); });
    body.append(h('div', { class: 'mark-step' },
      h('div', { class: 's-title' }, t('Your road tip')),
      dest && dest.name ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.withDest, onChange: async (e) => { st.withDest = e.target.checked; await compose(); preview.textContent = st.summary; show(); } }), h('span', null, t('Say where it leads: {name}', { name: dest.name }))) : null,
      note,
      h('div', { class: 'tip-note-s' }, t('Anyone with the link can see this road and your note, and they can forward it. Don’t add codes or private details.')),
      h('div', { class: 's-title', style: { marginTop: '10px' } }, t('Message language')), langs,
      h('div', { class: 's-title', style: { marginTop: '10px' } }, t('The message they will get')), preview,
      h('div', { class: 'tip-acts' }, h('button', { type: 'button', class: 'btn primary', onClick: send }, ic('share', { size: 20 }), t('Send road tip')))));
  }

  return {
    el, snap: 'half', peek: 150,
    onShow() {
      ctx.setTopVisible(false);
      ctx.showResults([]);
      show();
      draw();
      if (st.a && st.b && !st.route && st.status === 'idle') route();
    },
    dispose() {
      ctl?.abort();
      if (!ctx.navActive) { ctx.map.clearRoutes(); ctx.map.setWaypoints([]); }
      ctx.setTopVisible(true);
    },
  };
}
