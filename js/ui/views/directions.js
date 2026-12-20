// Route planning: where from and to, how you travel, the alternatives, the steps, and the
// buttons that start navigation. The plan lives in ctx.dir so it survives the search overlay
// (picking a point) and coming back from navigation.

import { h, ic, button, toast, shareLink, openModal, closeModal } from '../dom.js';
import { fetchRoutes, MODES, MODE_ORDER, RouteError, activeOptions, settingNames } from '../../routing.js';
import { routeLink, linkStops } from '../../places.js';
import { lockRoad, followRoad, sameRoad, judge } from '../../routelock.js';
import { fmtDistance, fmtDuration, fmtClock } from '../../format.js';
import { isAbort } from '../../net.js';
import { icon } from '../icons.js';
import { pill, skeletonRows, emptyState } from '../parts.js';
import { routeOptions } from '../dialogs.js';
import { setSetting } from '../../storage.js';
import { t, tn, placeName } from '../../i18n.js';

const SPEED = { walk: 1.35, bike: 4.4, drive: 11, moto: 10 }; // m/s, for the "≈" estimates

/** A rough time for a mode we haven't asked the server about. */
export function estimate(mode, base) {
  if (!base) return null;
  if (mode === base.mode) return base.duration;
  if (mode === 'moto' && base.mode === 'drive') return base.duration * 1.05;
  if (mode === 'drive' && base.mode === 'moto') return base.duration / 1.05;
  return base.distance / SPEED[mode];
}

export default function directionsView(ctx, params) {
  const s = ctx.dir;
  const units = ctx.settings().units;
  const el = h('div', { class: 'view' });
  const unsubs = [];
  let ctl = null;
  let prefetchCtl = null;
  let stepsOpen = !!params.stepsOpen;

  const headHost = h('div');
  const wpHost = h('div');
  const bodyHost = h('div');
  el.append(headHost, wpHost, bodyHost);

  const selected = () => s.routes.find((r) => r.id === s.selectedId) || s.routes[0] || null;
  const originIsMe = () => !!(s.waypoints[0] && s.waypoints[0].isMe);

  // ---- header: back, modes, options ----
  function drawHead() {
    const sel = selected();
    const modes = h('div', { class: 'modes', role: 'tablist' });
    for (const id of MODE_ORDER) {
      const m = MODES[id];
      let t = '';
      const exact = s.est[id];
      if (exact) t = fmtDuration(exact.duration);
      else if (sel) { const e = estimate(id, sel); if (e) t = `≈ ${fmtDuration(e)}`; }
      modes.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === s.mode), class: `mode${id === s.mode ? ' on' : ''}`, title: m.label, onClick: () => setMode(id) },
        ic(m.icon, { size: 22 }), h('span', { class: 't' }, t || m.label)));
    }
    headHost.replaceChildren(h('div', { class: 'dir-head' },
      button({ icon: 'back', cls: 'icon-btn plain', title: t('Back'), onClick: () => ctx.router.back() }),
      modes,
      button({ icon: 'more', cls: 'icon-btn plain', title: t('Route options'), onClick: openOptions })));
  }

  function openOptions() {
    const o = ctx.settings();
    routeOptions({ avoidTolls: o.avoidTolls, avoidHighways: o.avoidHighways, avoidFerries: o.avoidFerries, avoidHills: o.avoidHills }, (v) => {
      for (const [k, val] of Object.entries(v)) setSetting(k, val);
      plan();
    });
  }

  // ---- waypoints ----
  function wpLabel(w, i) {
    if (!w) return { text: i === 0 ? t('Choose starting point') : t('Choose destination'), cls: 'ph' };
    if (w.isMe) return { text: t('Your location'), cls: 'me' };
    return { text: placeName(w.name) || w.address || `${w.lat.toFixed(4)}, ${w.lon.toFixed(4)}`, cls: '' };
  }

  function drawWaypoints() {
    const list = h('div', { class: 'wps' });
    const n = s.waypoints.length;
    s.waypoints.forEach((w, i) => {
      const last = i === n - 1;
      const { text, cls } = wpLabel(w, i);
      const row = h('div', { class: 'wpr' },
        h('div', { class: 'dotcell' }, h('i', { class: last ? 'end' : i === 0 ? '' : 'mid' })),
        h('button', { type: 'button', class: 'wp', onClick: () => editWaypoint(i), 'aria-label': `${i === 0 ? t('Starting point') : last ? t('Destination') : t('Stop')}: ${text}` },
          h('span', { class: `txt ${cls}` }, text),
          !last && i > 0 ? h('span', { class: 'x', role: 'button', 'aria-label': t('Remove stop'), onClick: (e) => { e.stopPropagation(); removeStop(i); } }, ic('close', { size: 18 })) : null));
      list.append(row);
    });
    list.append(button({ icon: 'swap', cls: 'icon-btn plain wp-swap', title: t('Swap start and destination'), onClick: swap }));
    const add = n < 6 ? h('button', { type: 'button', class: 'btn sm', style: { margin: '2px 12px 6px 46px' }, onClick: addStop }, ic('plus', { size: 16 }), t('Add stop')) : null;
    wpHost.replaceChildren(...[list, add].filter(Boolean)); // with six stops there is no Add button, and no "null" either
  }

  function editWaypoint(i) {
    const n = s.waypoints.length;
    ctx.pickPlace({
      title: i === 0 ? t('Choose starting point') : i === n - 1 ? t('Choose destination') : t('Choose stop'),
      allowMe: true,
      allowMap: true,
      onPick: (p) => { s.waypoints[i] = toWaypoint(p); changed(); },
    });
  }

  function addStop() {
    ctx.pickPlace({
      title: t('Add a stop'), allowMe: false, allowMap: true,
      onPick: (p) => { s.waypoints.splice(s.waypoints.length - 1, 0, toWaypoint(p)); changed(); },
    });
  }

  function removeStop(i) { s.waypoints.splice(i, 1); changed(); }

  function swap() {
    s.waypoints.reverse();
    changed();
  }

  /** Editing the stops or the way of travelling makes it a new plan: a road from a link no longer applies. */
  function dropShared() {
    if (s.shared) s.shared.status = 'dropped';
    ctx.map.setReference(null);
  }

  function changed() {
    dropShared();
    s.routes = [];
    s.selectedId = null;
    s.est = {};
    drawHead();
    drawWaypoints();
    ctx.map.setWaypoints(s.waypoints.filter(Boolean));
    ctx.map.clearRoutes();
    plan();
  }

  function setMode(id) {
    if (id === s.mode) return;
    dropShared();
    s.mode = id;
    setSetting('mode', id);
    s.routes = [];
    s.selectedId = null;
    drawHead();
    plan();
  }

  // ---- planning ----
  async function plan({ fit = true } = {}) {
    ctl?.abort();
    prefetchCtl?.abort();
    ctl = new AbortController();
    const mine = ctl;
    const wps = s.waypoints;
    if (wps.length < 2 || wps.some((w) => !w)) {
      s.status = 'idle';
      drawBody();
      ctx.map.setWaypoints(wps.filter(Boolean));
      return;
    }
    s.status = 'loading';
    drawBody();
    // t("Your location") needs a position; ask for it now if we don't have one
    if (originIsMe() && !Number.isFinite(wps[0].lat)) {
      try {
        const f = await ctx.loc.once();
        wps[0].lat = f.lat; wps[0].lon = f.lon;
      } catch (e) {
        if (mine.signal.aborted) return;
        s.status = 'error';
        s.error = { kind: 'nolocation', message: t("We couldn't find your location. Allow location access, or choose a starting point.") };
        drawBody();
        return;
      }
    }
    ctx.map.setWaypoints(wps);
    const o = ctx.settings();
    const options = { avoidTolls: o.avoidTolls, avoidHighways: o.avoidHighways, avoidFerries: o.avoidFerries, avoidHills: o.avoidHills };
    // A link that carries a road: ask for that road and check it, and still plan the ordinary way, so
    // a road that cannot be kept is never passed off as the shared one.
    const road = s.shared && s.shared.status !== 'dropped' ? s.shared : null;
    let kept = null;
    if (road) {
      road.status = 'pending';
      ctx.map.setReference(road.ref);
      try {
        kept = await followRoad({ road, stops: linkStops(wps), mode: s.mode, options, lang: o.voiceLang, signal: mine.signal, routeFn: fetchRoutes });
      } catch (e) {
        if (isAbort(e) || mine.signal.aborted) return;
        kept = { route: null, verdict: e instanceof RouteError && e.kind === 'noroute' ? 'different' : 'unchecked' };
      }
      if (mine.signal.aborted) return;
      road.status = kept.verdict;
    }
    const keep = kept && kept.route && (kept.verdict === 'same' || kept.verdict === 'unsure') ? kept.route : null;
    try {
      let ordinary;
      try {
        ordinary = await fetchRoutes({
          waypoints: wps.map((w) => ({ lat: w.lat, lon: w.lon })),
          mode: s.mode,
          options,
          lang: o.voiceLang,
          alternatives: wps.length === 2,
          signal: mine.signal,
        });
      } catch (e) {
        if (!keep || isAbort(e)) throw e;
        ordinary = { routes: [], provider: 'valhalla', dropped: [] };
      }
      if (mine.signal.aborted) return;
      let routes = ordinary.routes;
      if (keep) {
        keep.shared = kept.verdict;
        routes = [keep, ...routes.filter((r) => !sameRoad(road.ref, r.coords, road.eps).same)];
      } else if (road) {
        // The pinned request failed, but one of the ordinary routes may be the shared road itself.
        const match = routes.find((r) => judge(r, road) === 'same');
        if (match) {
          match.shared = 'same';
          road.status = 'same';
          routes = [match, ...routes.filter((r) => r !== match)];
        }
      }
      s.routes = routes;
      s.selectedId = routes[0].id;
      s.provider = routes[0].provider;
      s.status = 'ready';
      s.est[s.mode] = { duration: routes[0].duration, distance: routes[0].distance };
      s.planAt = { lat: wps[0].lat, lon: wps[0].lon };
      drawHead();
      drawBody();
      showOnMap(fit);
      if (o.allModeTimes) prefetchOthers();
      if (s.autoStart && originIsMe()) { s.autoStart = false; ctx.startNavigation(); }
    } catch (e) {
      if (isAbort(e) || mine.signal.aborted) return;
      s.status = 'error';
      s.error = e instanceof RouteError ? { kind: e.kind, message: e.message } : { kind: 'unavailable', message: t("Routing isn't responding right now. Check your connection and try again.") };
      ctx.map.clearRoutes();
      drawBody();
    }
  }

  /** The shared road is drawn dotted while it is being checked, and when the route shown is not it. */
  function showReference() {
    const road = s.shared;
    ctx.map.setReference(road && ['pending', 'unsure', 'different', 'unchecked'].includes(road.status) ? road.ref : null);
  }

  function showOnMap(fit) {
    ctx.map.setRoutes(s.routes, s.selectedId);
    ctx.map.setWaypoints(s.waypoints);
    showReference();
    const r = selected();
    if (fit && r) ctx.map.fitCoords(r.coords, { maxZoom: 16 });
  }

  /** Quietly fetch the other travel modes so every tab shows a real time. */
  async function prefetchOthers() {
    prefetchCtl = new AbortController();
    const sig = prefetchCtl.signal;
    const o = ctx.settings();
    for (const id of MODE_ORDER) {
      if (id === s.mode || s.est[id]) continue;
      try {
        const { routes } = await fetchRoutes({ waypoints: s.waypoints.map((w) => ({ lat: w.lat, lon: w.lon })), mode: id, options: {}, lang: o.voiceLang, alternatives: false, signal: sig });
        if (sig.aborted) return;
        s.est[id] = { duration: routes[0].duration, distance: routes[0].distance };
        drawHead();
      } catch (e) { if (isAbort(e)) return; }
    }
  }

  function selectRoute(id) {
    if (id === s.selectedId) return;
    s.selectedId = id;
    ctx.map.setRoutes(s.routes, id);
    drawBody();
    drawHead();
  }

  // ---- body ----
  function routeCard(r, i) {
    const best = Math.min(...s.routes.map((x) => x.duration));
    const short = Math.min(...s.routes.map((x) => x.distance));
    const tags = h('div', { class: 'tags' });
    if (s.routes.length > 1 && r.duration === best) tags.append(h('span', { class: 'tag good' }, t('Fastest')));
    else if (s.routes.length > 1 && r.distance === short) tags.append(h('span', { class: 'tag' }, t('Shortest')));
    if (r.hasToll) tags.append(h('span', { class: 'tag warn' }, t('Tolls')));
    if (r.hasFerry) tags.append(h('span', { class: 'tag warn' }, t('Ferry')));
    if (r.shared === 'same') tags.append(h('span', { class: 'tag good' }, t('Shared road')));
    if (r.shared === 'unsure') tags.append(h('span', { class: 'tag warn' }, t('Shared road, not confirmed')));
    const eta = fmtClock(new Date(Date.now() + r.duration * 1000));
    const card = h('button', { type: 'button', class: `route${r.id === s.selectedId ? ' on' : ''}`, onClick: () => selectRoute(r.id), 'aria-pressed': String(r.id === s.selectedId) },
      h('div', { class: 'r1' }, h('span', { class: 'time' }, fmtDuration(r.duration)), h('span', { class: 'dist' }, fmtDistance(r.distance, units)), h('span', { class: 'dist' }, t('· Arrive {eta}', { eta }))),
      r.via ? h('div', { class: 'via' }, t('via {road}', { road: r.via })) : null,
      tags.children.length ? tags : null);
    return card;
  }

  function stepsList(r) {
    const wrap = h('div', { class: 'steps' });
    r.steps.forEach((st, i) => {
      const last = i === r.steps.length - 1;
      const cls = i === 0 ? ' start' : last ? ' dest' : '';
      wrap.append(h('button', { type: 'button', class: `step${cls}`, onClick: () => ctx.map.goTo(st.location[0], st.location[1], { zoom: 17, duration: 600 }) },
        h('span', { class: 'ico', html: icon(st.icon || 'arrow-up', { size: 24, flip: !!st.flip }) }),
        h('span', { class: 's-main' }, h('div', { class: 's-text' }, st.text), st.distance > 0 && !last ? h('div', { class: 's-dist' }, fmtDistance(st.distance, units)) : null)));
    });
    return wrap;
  }

  /** A notice with buttons under its words. */
  function notice(kind, text, actions = [], role = 'status') {
    return h('div', { class: `notice${kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : ''}`, role, style: { marginTop: '4px' } },
      ic(kind === 'ok' ? 'check' : kind === 'info' ? 'info' : 'warn', { size: 20 }),
      h('div', { class: 'n-body' }, h('span', null, text), actions.length ? h('div', { class: 'n-acts' }, ...actions) : null));
  }

  /** What became of the road in the link this plan was opened from. */
  function sharedNotice() {
    const road = s.shared;
    if (!road || road.status === 'dropped' || road.status === 'pending') return null;
    if (road.status === 'same' || road.status === 'unsure') {
      // With another route picked, the tag on the shared road's card is enough.
      if (!selected()?.shared) return null;
      return road.status === 'same'
        ? notice('ok', t('This is the road that was shared with you.'))
        : notice('warn', t('This follows the shared road on the map, but Disha couldn’t confirm every turn. Check it before you go.'));
    }
    const why = activeOptions(s.mode, ctx.settings()).length ? ` ${t('Your route options may be the reason.')}` : '';
    if (road.status === 'different') return notice('warn', t('Disha couldn’t find the shared road. It’s drawn as a dotted line, and the routes below are different.') + why);
    return notice('warn', t('Disha couldn’t check the shared road right now. It’s drawn as a dotted line.'), [h('button', { type: 'button', onClick: () => plan({ fit: false }) }, t('Try again'))]);
  }

  /**
   * Share the plan. A start at "Your location" stays out of the link unless the sender chooses to
   * include it; with a fixed start the link also keeps the chosen road, checked before it is sent.
   */
  function shareRoute() {
    const r = selected();
    if (!r) return;
    const wps = s.waypoints;
    const dest = wps[wps.length - 1];
    const title = t('Route on Disha');
    const text = t('Route to {name}', { name: placeName(dest.name) || t('destination') });
    const fromMe = originIsMe();
    let withStart = !fromMe;
    let url = '';
    let lockCtl = null;
    const locks = new Map(); // one check per chosen route while the dialog is open

    const status = h('div', { class: 'share-status', role: 'status' });
    const go = h('button', { type: 'button', class: 'btn primary', disabled: true, onClick: () => { closeModal(true); shareLink({ title, text, url }); } }, t('Share'));
    const say = (kind, words) => {
      status.className = `share-status ${kind}`;
      status.replaceChildren(kind === 'busy' ? h('span', { class: 'spin', 'aria-hidden': 'true' }) : ic(kind === 'ok' ? 'check' : kind === 'warn' ? 'warn' : 'info', { size: 18 }), h('span', null, words));
    };

    async function update() {
      lockCtl?.abort();
      if (!withStart) {
        url = routeLink([{ here: true }, ...wps.slice(1)], s.mode);
        say('info', t('They’ll get directions from where they are.'));
        go.disabled = false;
        return;
      }
      const stops = linkStops(wps);
      const plain = routeLink(wps, s.mode);
      go.disabled = true;
      say('busy', t('Checking that the link opens on this road…'));
      lockCtl = new AbortController();
      const mine = lockCtl;
      const o = ctx.settings();
      let res = locks.get(r.id);
      if (!res) {
        try {
          res = await lockRoad({ route: r, stops, mode: s.mode, options: { avoidTolls: o.avoidTolls, avoidHighways: o.avoidHighways, avoidFerries: o.avoidFerries, avoidHills: o.avoidHills }, lang: o.voiceLang, signal: mine.signal, routeFn: fetchRoutes });
        } catch (e) {
          if (isAbort(e) || mine.signal.aborted) return;
          res = { ok: false, reason: 'unavailable' };
        }
        locks.set(r.id, res);
      }
      if (mine.signal.aborted) return;
      if (res.ok) {
        url = routeLink(wps, s.mode, undefined, { road: res.value });
        say('ok', t('The link opens on this same road.'));
      } else {
        url = plain;
        say('warn', t('Disha couldn’t lock this road, so they may get a different one.'));
      }
      go.disabled = false;
    }

    const choice = (value, label, sub) => h('button', { type: 'button', class: 'choice', role: 'radio', 'aria-checked': String(withStart === value), onClick: (e) => {
      if (withStart === value) return;
      withStart = value;
      for (const b of e.currentTarget.parentElement.querySelectorAll('.choice')) b.setAttribute('aria-checked', String(b === e.currentTarget));
      update();
    } }, h('span', { class: 'radio', 'aria-hidden': 'true' }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, label), h('div', { class: 's-sub' }, sub)));

    const body = h('div', null,
      fromMe ? h('div', { class: 'choices', role: 'radiogroup', 'aria-label': t('Starting point') },
        choice(false, t('From their location'), t('Keeps where you are private. They may get a different road.')),
        choice(true, t('From where you are'), t('They get this same road. The link shows where you are now.'))) : null,
      status,
      h('div', { class: 'modal-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => closeModal(false) }, t('Cancel')),
        go));
    openModal(body, { title: t('Share route'), onClose: () => lockCtl?.abort() });
    update();
  }

  function drawBody() {
    bodyHost.replaceChildren();
    if (s.status === 'idle') {
      bodyHost.append(emptyState('directions', t('Where to?'), s.waypoints[0] ? t('Choose a destination.') : t('Choose a starting point and a destination.')));
      return;
    }
    if (s.status === 'loading') {
      bodyHost.append(h('div', { class: 'routes' }, h('div', { class: 'route', 'aria-busy': 'true' },
        h('div', { class: 'skel', style: { height: '24px', width: '45%', marginBottom: '10px' } }), h('div', { class: 'skel', style: { height: '13px', width: '65%' } }))));
      return;
    }
    if (s.status === 'error') {
      const e = s.error || {};
      if (e.kind === 'modeunavailable') {
        // No two-wheeler route right now. A car route may use roads closed to two-wheelers, so it is
        // offered only as a car route, by choice.
        bodyHost.append(notice('err', e.message, [
          h('button', { type: 'button', onClick: () => plan() }, t('Try again')),
          h('button', { type: 'button', onClick: () => setMode('drive') }, t('Plan by car instead')),
        ], 'alert'));
        return;
      }
      const action = e.kind === 'unavailable' ? h('button', { type: 'button', onClick: () => plan() }, t('Try again'))
        : e.kind === 'nolocation' ? h('button', { type: 'button', onClick: () => editWaypoint(0) }, t('Choose start')) : null;
      bodyHost.append(h('div', { class: 'notice err', role: 'alert' }, ic('warn', { size: 20 }), h('span', null, e.message), action));
      return;
    }
    const r = selected();
    if (!r) return;
    const preview = !originIsMe();
    const go = h('div', { class: 'go-row' },
      preview
        ? h('button', { type: 'button', class: 'btn go', onClick: () => ctx.startNavigation({ simulate: true }) }, ic('navigate', { size: 20 }), t('Preview'))
        : h('button', { type: 'button', class: 'btn go', onClick: () => ctx.startNavigation() }, ic('navigate', { size: 20 }), t('Start')),
      preview ? null : h('button', { type: 'button', class: 'btn', onClick: () => ctx.startNavigation({ simulate: true }), title: t('Watch a simulated drive along this route') }, ic('route', { size: 20 }), t('Preview')),
      h('button', { type: 'button', class: 'btn', onClick: () => shareRoute(), 'aria-label': t('Share route') }, ic('share', { size: 20 })));
    bodyHost.append(go);
    const sharedNote = sharedNotice();
    if (sharedNote) bodyHost.append(sharedNote);
    if (s.mode === 'moto') bodyHost.append(h('div', { class: 'notice', style: { marginTop: '4px' } }, ic('info', { size: 20 }), h('span', null, t('Two-wheeler routes use scooter-friendly roads. Times are estimates.'))));
    if (r.provider === 'osrm') {
      // Say exactly which settings the backup server could not apply, rather than dropping them quietly.
      const dropped = r.dropped || [];
      const text = dropped.length
        ? t('The backup routing server is in use. It has no alternative routes and can’t apply: {settings}.', { settings: settingNames(dropped) })
        : t('The backup routing server is in use, so there are no alternative routes.');
      bodyHost.append(h('div', { class: 'notice', style: { marginTop: '4px' } }, ic('info', { size: 20 }), h('span', null, text)));
    }
    const cards = h('div', { class: 'routes' });
    s.routes.forEach((x, i) => cards.append(routeCard(x, i)));
    bodyHost.append(cards);

    const toggle = h('button', { type: 'button', class: 'setting', onClick: () => { stepsOpen = !stepsOpen; drawBody(); } },
      ic('route', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Steps')), h('div', { class: 's-sub' }, tn(r.steps.length, '{n} instruction', '{n} instructions'))), ic(stepsOpen ? 'chev-up' : 'chev-down', { size: 20 }));
    bodyHost.append(h('div', { style: { marginTop: '8px', borderTop: '1px solid var(--line)' } }, toggle, stepsOpen ? stepsList(r) : null));
  }

  // ---- events ----
  unsubs.push(ctx.map.on('route-click', (id) => selectRoute(id)));
  unsubs.push(ctx.map.on('wp-drag', ({ index, lon, lat }) => {
    const prev = s.waypoints[index];
    s.waypoints[index] = { lat, lon, name: 'Dropped pin', address: '', kind: 'generic', isPin: true, id: `p:${lat.toFixed(5)},${lon.toFixed(5)}` };
    if (prev && prev.isMe) { /* the start is no longer "my location" */ }
    changed();
  }));

  drawHead();
  drawWaypoints();
  drawBody();

  return {
    el, snap: 'half', peek: 150,
    onShow() {
      ctx.setTopVisible(false);
      ctx.showResults([]);
      ctx.map.setWaypoints(s.waypoints.filter(Boolean));
      if (s.status === 'ready' && s.routes.length) { drawBody(); showOnMap(!params.restore); }
      else plan();
    },
    dispose() {
      ctl?.abort();
      prefetchCtl?.abort();
      unsubs.forEach((u) => u());
      if (!ctx.navActive) {
        ctx.map.clearRoutes();
        ctx.map.setWaypoints([]);
        ctx.map.setReference(null);
      }
      ctx.setTopVisible(true);
    },
  };
}

/** Any place (or "my location") as a plain waypoint. */
export function toWaypoint(p) {
  return {
    id: p.id, lat: p.lat, lon: p.lon, name: p.isMe ? 'Your location' : (p.name || ''), address: p.address || '',
    kind: p.kind || 'generic', isPin: !!p.isPin, isMe: !!p.isMe, osmType: p.osmType || null, osmId: p.osmId || null,
  };
}
