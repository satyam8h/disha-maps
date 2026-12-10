// Route planning: where from and to, how you travel, the alternatives, the steps, and the
// buttons that start navigation. The plan lives in ctx.dir so it survives the search overlay
// (picking a point) and coming back from navigation.

import { h, ic, button, toast, shareLink } from '../dom.js';
import { fetchRoutes, MODES, MODE_ORDER, RouteError } from '../../routing.js';
import { routeLink } from '../../places.js';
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
    wpHost.replaceChildren(list, add);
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

  function changed() {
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
    try {
      const { routes, provider } = await fetchRoutes({
        waypoints: wps.map((w) => ({ lat: w.lat, lon: w.lon })),
        mode: s.mode,
        options: { avoidTolls: o.avoidTolls, avoidHighways: o.avoidHighways, avoidFerries: o.avoidFerries, avoidHills: o.avoidHills },
        lang: o.voiceLang,
        alternatives: wps.length === 2,
        signal: mine.signal,
      });
      if (mine.signal.aborted) return;
      s.routes = routes;
      s.selectedId = routes[0].id;
      s.provider = provider;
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

  function showOnMap(fit) {
    ctx.map.setRoutes(s.routes, s.selectedId);
    ctx.map.setWaypoints(s.waypoints);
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
    if (r.approx) tags.append(h('span', { class: 'tag' }, t('Approximate')));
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
      h('button', { type: 'button', class: 'btn', onClick: () => shareLink({ title: t('Route on Disha'), text: t('Route to {name}', { name: placeName(s.waypoints[s.waypoints.length - 1].name) || t('destination') }), url: routeLink(s.waypoints.map((w) => (w.isMe ? { lat: w.lat, lon: w.lon } : w)), s.mode) }), 'aria-label': t('Share route') }, ic('share', { size: 20 })));
    bodyHost.append(go);
    if (s.mode === 'moto') bodyHost.append(h('div', { class: 'notice', style: { marginTop: '4px' } }, ic('info', { size: 20 }), h('span', null, t('Two-wheeler routes use scooter-friendly roads. Times are estimates.'))));
    if (s.provider === 'osrm') bodyHost.append(h('div', { class: 'notice', style: { marginTop: '4px' } }, ic('info', { size: 20 }), h('span', null, t('Using the backup routing server: alternatives and avoid-options are unavailable.'))));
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
