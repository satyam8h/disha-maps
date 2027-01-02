// Route planning: where from and to, how you travel, the alternatives, the steps, and the
// buttons that start navigation. The plan lives in ctx.dir so it survives the search overlay
// (picking a point) and coming back from navigation.

import { h, ic, button, toast, shareLink, openModal, closeModal } from '../dom.js';
import { fetchRoutes, MODES, MODE_ORDER, RouteError, activeOptions, settingNames } from '../../routing.js';
import { routeLink, linkStops } from '../../places.js';
import { lockRoad, followRoad, sameRoad, judge } from '../../routelock.js';
import { planLive, comparable } from '../../livetimes.js';
import { stayOff } from '../../closures.js';
import { sliceLine, haversine, pointAlong } from '../../geo.js';
import { fmtDistance, fmtDuration, fmtClock } from '../../format.js';
import { isAbort } from '../../net.js';
import { icon } from '../icons.js';
import { pill, skeletonRows, emptyState } from '../parts.js';
import { routeOptions } from '../dialogs.js';
import { setSetting, getRoadChoices, saveRoadChoice } from '../../storage.js';
import { compareRoutes, differences, makeChoice, readChoice, planWithChoices } from '../../roadchoice.js';
import { askLink, tipChoice, tipAge, OLD_DAYS, QUESTION_MAX } from '../../roadtip.js';
import { RULES, partsOf, tilesOf, tooLong } from '../../offline.js';
import { packTrip, tripMap } from '../../savedtrip.js';
import { onPhone } from '../../onphone.js';
import { canSave, loadSizes, mapName, nameStop, percent, saveMap } from './offline.js';
import { t, tn, placeName, formatLocale } from '../../i18n.js';

const SPEED = { walk: 1.35, bike: 4.4, drive: 11, moto: 10 }; // m/s, for the "≈" estimates

const turnsText = (n) => (n === 0 ? t('no turns') : tn(n, '{n} turn', '{n} turns'));

/** "about 3 min longer (estimate)": the router's typical times, so never more exact than that. */
function timeText(seconds) {
  const m = Math.round(seconds / 60);
  if (m >= 1) return t('about {min} min longer (estimate)', { min: m });
  if (m <= -1) return t('about {min} min shorter (estimate)', { min: -m });
  return t('about the same time (estimate)');
}

/** How route b differs from route a, in words: the part that changes, its turns, and the time. */
export function differenceText(cmp, units) {
  const words = t('Where they differ: {length} and {turns}, instead of {baseLength} and {baseTurns}; {time}.', {
    length: fmtDistance(cmp.b.length, units), turns: turnsText(cmp.b.turns),
    baseLength: fmtDistance(cmp.a.length, units), baseTurns: turnsText(cmp.a.turns),
    time: timeText(cmp.b.time - cmp.a.time),
  });
  return cmp.more > 0 ? `${words} ${tn(cmp.more, 'They also differ in {n} more place.', 'They also differ in {n} more places.')}` : words;
}

/** A rough time for a mode we haven't asked the server about. */
export function estimate(mode, base) {
  if (!base) return null;
  if (mode === base.mode) return base.duration;
  // (a scooter passes much of a car's jam, so its estimate comes from the usual time)
  if (mode === 'moto' && base.mode === 'drive') return (base.live ? base.steps.reduce((sum, st) => sum + (st.typical ?? st.duration ?? 0), 0) : base.duration) * 1.05;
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
  let liveCtl = null;
  let closeCtl = null;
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

  /** A new plan: taps on roads and "not this time" belonged to the old one. */
  function freshChoices() {
    s.picks = [];
    s.useSaved = true;
    s.choice = null;
  }

  /**
   * A road tip leads to one place. It stays with a new start or an added stop, but once the trip ends
   * somewhere else (or is turned round) it no longer applies.
   */
  function dropTipIfElsewhere() {
    if (!s.tip) return;
    const end = s.waypoints[s.waypoints.length - 1];
    const c = s.tip.coords[s.tip.coords.length - 1];
    const target = s.tip.to || { lat: c[1], lon: c[0] };
    if (!end || end.isMe || !Number.isFinite(end.lat) || haversine(end.lat, end.lon, target.lat, target.lon) > 300) {
      s.tip = null;
      ctx.map.setReference(null);
    }
  }

  function changed() {
    dropShared();
    dropTipIfElsewhere();
    freshChoices();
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
    freshChoices();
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
    liveCtl?.abort();
    closeCtl?.abort();
    s.live = null;
    s.picked = false;
    s.savedAt = 0; // (a new plan is no longer the route that was saved)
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
      // Road choices: the roads tapped for this trip, and the ones remembered on this phone that
      // concern it. A road from a link is someone's advice for this very trip, so it comes first.
      s.choice = null;
      const sharedShown = !!routes[0].shared;
      const saved = s.useSaved !== false && !sharedShown
        ? getRoadChoices().filter((c) => c.active !== false && c.mode === s.mode).map(readChoice).filter(Boolean)
        : [];
      const picks = s.picks || [];
      // A road tip someone sent: joined to this trip whatever its start, for the way of travelling it is for.
      const tip = s.tip && s.tip.mode === s.mode ? tipChoice(s.tip) : null;
      if (tip) saved.unshift(tip);
      if (routes.length && (picks.length || saved.length)) {
        const base = routes[0];
        const res = await planWithChoices({ stops: wps.map((w) => ({ lat: w.lat, lon: w.lon })), mode: s.mode, options, lang: o.voiceLang, signal: mine.signal, routeFn: fetchRoutes, base, choices: [...saved, ...picks] });
        if (mine.signal.aborted) return;
        s.choice = { ...res, base };
        if (res.changed) {
          const r = res.route;
          // what the trip must keep to and stay off, also after a reroute
          r.keeps = [];
          r.avoids = [];
          for (const { choice, diff } of res.applied) {
            if (choice.kind === 'keep') r.keeps.push(choice.coords);
            else if (choice.kind === 'avoid') r.avoids.push({ coords: choice.coords, pins: null });
            else if (choice.kind === 'via' && diff) r.keeps.push(sliceLine(r.coords, r.cum, diff.b.from, diff.b.to));
            else if (choice.kind === 'block' && diff) r.avoids.push({ coords: sliceLine(res.before.coords, res.before.cum, diff.a.from, diff.a.to), pins: choice.pins || [{ lat: choice.lat, lon: choice.lon }] });
          }
          r.byChoice = true;
          r.byTip = !!(tip && res.applied.some((x) => x.choice === tip));
          routes = [r, ...routes.filter((x) => differences(r, x).length > 0)];
        }
        if (tip) {
          s.tip.state = res.applied.some((x) => x.choice === tip) || res.kept.includes(tip) ? 'used' : 'failed';
          s.tip.reason = (res.failed.find((x) => x.choice === tip) || {}).reason || '';
          if (s.tip.state === 'used' && !res.changed) { routes[0].keeps = [...(routes[0].keeps || []), tip.coords]; routes[0].byTip = true; }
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
      countTraffic(fit);
      findClosures();
      if (s.autoStart && originIsMe()) { s.autoStart = false; ctx.startNavigation(); }
    } catch (e) {
      if (isAbort(e) || mine.signal.aborted) return;
      s.status = 'error';
      s.error = e instanceof RouteError ? { kind: e.kind, message: e.message } : { kind: 'unavailable', message: t("Routing isn't responding right now. Check your connection and try again.") };
      ctx.map.clearRoutes();
      drawBody();
    }
  }

  /** Is part of a route closed? Asked once the routes are on screen. Nothing is said when nothing is known. */
  async function findClosures() {
    closeCtl?.abort();
    const o = ctx.settings();
    if ((s.mode !== 'drive' && s.mode !== 'moto') || o.liveTimes === false || ctx.net.offline) return;
    const { signal } = (closeCtl = new AbortController());
    let news = false;
    for (const r of s.routes) {
      if (r.closures) continue;
      try { r.closures = await ctx.closures.along(r.coords, signal); } catch { /* stopped, or not there */ }
      if (signal.aborted) return;
      news ||= !!r.closures?.length;
    }
    if (news) drawBody();
  }

  /** "Part of this route may be closed", with a way around it. */
  function closureNotice(r) {
    const shut = (r.closures || []).filter((c) => c.alert.kind === 'closed' || c.alert.kind === 'flood');
    if (!shut.length) return null;
    const c = shut[0], far = fmtDistance(c.from, units);
    const words = shut.length > 1 ? t('{n} parts of this route may be closed. The first is {far} from the start.', { n: shut.length, far }) : t('Part of this route may be closed, {far} from the start.', { far });
    const at = pointAlong(r.coords, r.cum, (c.from + c.to) / 2).coord;
    return notice('warn', words, [
      h('button', { type: 'button', onClick: () => { dropShared(); s.picks = [...shut.slice(0, 5).map((x) => stayOff(r, x)), ...(s.picks || []).filter((p) => p.closed)].slice(0, 8); s.pickDone = false; plan({ fit: false }); } }, t('Find a way around')),
      h('button', { type: 'button', onClick: () => { ctx.map.goTo(at[0], at[1], { zoom: 15, duration: 600 }); } }, t('See where')),
    ]);
  }

  /**
   * Count the traffic right now in the driving times, once the routes are on screen. When another road
   * is clearly faster at the moment it goes first, unless a route was already picked, or the road was
   * chosen by a person (a shared road, a road tip, a road choice).
   */
  async function countTraffic(fit = false) {
    liveCtl?.abort();
    const o = ctx.settings();
    if (s.mode !== 'drive' || o.liveTimes === false || !s.routes.length || s.routes[0].provider !== 'valhalla') { s.live = null; return; }
    liveCtl = new AbortController();
    const { signal } = liveCtl;
    const routes = s.routes;
    const usual = routes[0];
    const chosen = routes.some((r) => r.shared || r.byChoice || r.byTip);
    s.live = 'asking';
    drawBody();
    let res;
    try {
      res = await planLive({
        routes, mode: s.mode, lang: o.voiceLang, signal, routeFn: fetchRoutes, times: ctx.liveTimes, better: !chosen, limits: o.roadAlerts !== false,
        stops: s.waypoints.map((w) => ({ lat: w.lat, lon: w.lon })),
        options: { avoidTolls: o.avoidTolls, avoidHighways: o.avoidHighways, avoidFerries: o.avoidFerries },
      });
    } catch (e) {
      if (isAbort(e)) return;
      console.warn(e);
      res = { state: 'off', added: null };
    }
    if (signal.aborted) return;
    s.live = res.state;
    s.liveAt = Date.now();
    let next = res.added ? [...routes, res.added] : routes;
    let moved = false;
    if (usual.live && !chosen) {
      const fastest = comparable(next).reduce((x, y) => (y.duration < x.duration ? y : x));
      const saves = usual.duration - fastest.duration;
      if (fastest !== usual && saves >= 60) {
        fastest.byTraffic = true;
        fastest.saves = saves;
        // a reroute should come back to this road, not to the jam
        fastest.keeps = differences(usual, fastest).map((d) => sliceLine(fastest.coords, fastest.cum, d.b.from, d.b.to));
        if (!s.picked) {
          next = [fastest, ...next.filter((r) => r !== fastest)];
          s.selectedId = fastest.id;
          moved = true;
        }
      }
    }
    s.routes = next;
    if (res.added) findClosures();
    s.est[s.mode] = { duration: next[0].duration, distance: next[0].distance };
    drawHead();
    drawBody();
    showOnMap(moved && fit);
  }

  /** The shared road is drawn dotted while it is being checked, and when the route shown is not it. */
  function showReference() {
    const road = s.shared;
    if (road && ['pending', 'unsure', 'different', 'unchecked'].includes(road.status)) ctx.map.setReference(road.ref);
    else if (s.tip && (s.tip.state === 'failed' || s.tip.mode !== s.mode)) ctx.map.setReference(s.tip.coords);
    else ctx.map.setReference(null);
  }

  /** Where each other route leaves the selected one and comes back. */
  function showSplits() {
    const sel = selected();
    const pts = [];
    if (sel) for (const r of s.routes) if (r !== sel) for (const d of differences(sel, r)) pts.push(d.split, d.rejoin);
    ctx.map.setSplits(pts);
  }

  function showOnMap(fit) {
    ctx.map.setRoutes(s.routes, s.selectedId);
    ctx.map.setWaypoints(s.waypoints);
    showReference();
    showSplits();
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
    s.picked = true;
    ctx.map.setRoutes(s.routes, id);
    showSplits();
    drawBody();
    drawHead();
  }

  // ---- body ----
  function routeCard(r, i) {
    const fair = comparable(s.routes);
    const best = Math.min(...fair.map((x) => x.duration));
    const short = Math.min(...s.routes.map((x) => x.distance));
    const tags = h('div', { class: 'tags' });
    if (fair.length > 1 && fair.includes(r) && r.duration === best) tags.append(h('span', { class: 'tag good' }, t('Fastest')));
    else if (s.routes.length > 1 && r.distance === short) tags.append(h('span', { class: 'tag' }, t('Shortest')));
    if (r.live) {
      const min = Math.round(r.live.delay / 60);
      tags.append(min >= 1 ? h('span', { class: 'tag warn' }, t('Traffic: +{min} min', { min })) : h('span', { class: 'tag good' }, t('No traffic delay')));
    } else if (fair !== s.routes && fair.length) tags.append(h('span', { class: 'tag' }, t('Usual time, traffic unknown')));
    if (r.closures?.some((c) => c.alert.kind === 'closed' || c.alert.kind === 'flood')) tags.append(h('span', { class: 'tag warn' }, t('May be closed')));
    if (r.closures?.some((c) => c.alert.kind === 'works')) tags.append(h('span', { class: 'tag' }, t('Road works')));
    if (r.hasToll) tags.append(h('span', { class: 'tag warn' }, t('Tolls')));
    if (r.hasFerry) tags.append(h('span', { class: 'tag warn' }, t('Ferry')));
    if (r.byTip) tags.append(h('span', { class: 'tag good' }, t('Road tip')));
    else if (r.byChoice) tags.append(h('span', { class: 'tag good' }, t('Your road choice')));
    if (r.shared === 'same') tags.append(h('span', { class: 'tag good' }, t('Shared road')));
    if (r.shared === 'unsure') tags.append(h('span', { class: 'tag warn' }, t('Shared road, not confirmed')));
    const eta = fmtClock(new Date(Date.now() + r.duration * 1000));
    const card = h('button', { type: 'button', class: `route${r.id === s.selectedId ? ' on' : ''}`, onClick: () => selectRoute(r.id), 'aria-pressed': String(r.id === s.selectedId) },
      h('div', { class: 'r1' }, h('span', { class: 'time' }, fmtDuration(r.duration)), h('span', { class: 'dist' }, fmtDistance(r.distance, units)), h('span', { class: 'dist' }, t('· Arrive {eta}', { eta }))),
      r.via ? h('div', { class: 'via' }, t('via {road}', { road: r.via })) : null,
      cmpLine(r),
      tags.children.length ? tags : null);
    return card;
  }

  /** On another route's card: how it differs from the selected one, in one line. */
  function cmpLine(r) {
    const sel = selected();
    if (!sel || r === sel) return null;
    const c = compareRoutes(sel, r);
    if (!c) return null;
    const line = t('Differs for {length}: {turns}, {time}', { length: fmtDistance(c.b.length, units), turns: turnsText(c.b.turns), time: timeText(c.b.time - c.a.time) });
    return h('div', { class: 'cmp' }, line);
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

  /** Tap a road on the map, then say whether to go that way or stay off it. */
  function pickRoad() {
    ctx.pickOnMap({ title: t('Tap the road you want to use or avoid'), onPick: async (p) => {
      if (!p || !Number.isFinite(p.lat)) return;
      const kind = await openModal(h('div', null,
        h('p', { class: 'modal-body' }, placeName(p.name) || p.address || t('The road you tapped')),
        h('div', { class: 'choices' },
          h('button', { type: 'button', class: 'choice', onClick: () => closeModal('via') }, ic('route', { size: 20 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Go this way')), h('div', { class: 's-sub' }, t('The route will use this road.')))),
          h('button', { type: 'button', class: 'choice', onClick: () => closeModal('block') }, ic('close', { size: 20 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Avoid this road')), h('div', { class: 's-sub' }, t('The route will stay off this road.'))))),
        h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onClick: () => closeModal(null) }, t('Cancel')))), { title: t('This road') });
      if (kind !== 'via' && kind !== 'block') return;
      dropShared();
      s.picks = [{ kind, lat: p.lat, lon: p.lon, label: placeName(p.name) || p.address || '' }];
      s.pickDone = false;
      plan({ fit: false });
    } });
  }

  /** Remember a road choice on this phone. */
  function remember(kind, base, route, diff) {
    const c = makeChoice(kind, s.mode, base, route, diff);
    saveRoadChoice(c);
    toast(kind === 'keep' ? t('Saved on this phone. Disha will use this road on trips this way.') : t('Saved on this phone. Disha will stay off this road on trips this way.'), { ms: 5000 });
    s.picks = [];
    plan({ fit: false });
  }

  /** What became of the roads tapped for this trip and the road choices remembered on this phone. */
  function choiceNotices() {
    const out = [];
    const ch = s.choice;
    const r = selected();
    if (ch) {
      const pick = (s.picks || [])[0];
      const own = (x) => x.choice === pick;
      if (pick) {
        const ok = ch.applied.find(own), bad = ch.failed.find(own), skip = ch.skipped.includes(pick);
        if (ok && !s.pickDone) {
          const cmp = ok.diff ? compareRoutes(ch.before, ch.route) : null;
          const kept = pick.kind === 'via';
          out.push(notice('ok', `${kept ? t('This route uses the road you tapped.') : pick.closed ? t('This route stays off the road that may be closed.') : t('This route stays off the road you tapped.')}${cmp ? ` ${differenceText(cmp, units)}` : ''}`, [
            h('button', { type: 'button', onClick: () => { s.pickDone = true; drawBody(); } }, t('Use once')),
            ok.diff && !pick.closed ? h('button', { type: 'button', onClick: () => remember(kept ? 'keep' : 'avoid', ch.before, ch.route, ok.diff) }, t('Remember on this phone')) : null,
            h('button', { type: 'button', onClick: () => { s.picks = []; plan({ fit: false }); } }, t('Undo')),
          ].filter(Boolean)));
        } else if (ok) {
          out.push(notice('info', t('Using the road you chose, for this trip only.'), [h('button', { type: 'button', onClick: () => { s.picks = []; plan({ fit: false }); } }, t('Undo'))]));
        } else if (bad) {
          const words = pick.kind === 'via' ? t('There’s no route that uses that road.') : t('There’s no way around that road on this trip.');
          out.push(notice('warn', bad.reason === 'unavailable' ? t('Routing isn’t responding, so the road you tapped couldn’t be used. The route below is the usual one.') : `${words} ${t('The route below is the usual one.')}`, [h('button', { type: 'button', onClick: () => { s.picks = []; plan({ fit: false }); } }, t('OK'))]));
        } else if (skip) {
          out.push(notice('info', pick.kind === 'via' ? t('That road is already on your route.') : t('Your route doesn’t use that road.'), [h('button', { type: 'button', onClick: () => { s.picks = []; drawBody(); } }, t('OK'))]));
        }
      }
      // remembered choices (not the tap)
      const named = (c) => c.name || t('a road you saved');
      for (const { choice } of ch.applied.filter((x) => !own(x) && !x.choice.force && !x.choice.closed)) {
        const cmp = r && r.byChoice && !pick ? compareRoutes(ch.base, ch.route) : null;
        const words = choice.kind === 'keep' ? t('Using your saved road choice: {name}.', { name: named(choice) }) : t('Staying off a road you saved: {name}.', { name: named(choice) });
        out.push(notice('ok', `${words}${cmp ? ` ${differenceText(cmp, units)}` : ''}`, [h('button', { type: 'button', onClick: () => { s.useSaved = false; plan({ fit: false }); } }, t('Not this time'))]));
      }
      for (const { choice, reason } of ch.failed.filter((x) => !own(x) && !x.choice.force && !x.choice.closed)) {
        const why = reason === 'unavailable' ? t('Routing isn’t responding right now.') : reason === 'noroute' ? t('There’s no route that way for this way of travelling.') : t('The router chose another road.');
        out.push(notice('warn', `${t('Your saved road choice “{name}” couldn’t be used on this trip.', { name: named(choice) })} ${why}`));
      }
    }
    if (s.useSaved === false) {
      out.push(notice('info', t('Your saved road choices are off for this trip.'), [h('button', { type: 'button', onClick: () => { s.useSaved = true; plan({ fit: false }); } }, t('Use them'))]));
    }
    // An alternative picked from the list: what it changes, and whether to remember it.
    if (r && r !== s.routes[0] && !r.shared && !r.byChoice) {
      const base = s.routes[0];
      const [d] = differences(base, r);
      if (d) {
        // (Not offered against a road someone already chose: the two choices would contradict.)
        out.push(notice('info', differenceText(compareRoutes(base, r), units), base.byChoice ? [] : [
          h('button', { type: 'button', onClick: () => remember('keep', base, r, d) }, t('Remember on this phone')),
        ]));
      }
    }
    return out;
  }

  /** What became of a road tip someone sent, and what it says. */
  function tipNotices() {
    const tip = s.tip;
    if (!tip) return [];
    const out = [];
    const modeName = (MODES[tip.mode] || MODES.drive).label;
    if (tip.mode !== s.mode) {
      out.push(notice('info', t('This road tip is for: {mode}.', { mode: modeName }), [h('button', { type: 'button', onClick: () => setMode(tip.mode) }, t('Use {mode}', { mode: modeName }))]));
    } else if (tip.state === 'used') {
      out.push(notice('ok', t('This route uses the road tip.')));
    } else if (tip.state === 'failed') {
      const why = tip.reason === 'unavailable' ? t('Routing isn’t responding right now.') : t('From here there may be no way to drive it in that direction.');
      out.push(notice('warn', `${t('Disha couldn’t plan a route along the road tip from here.')} ${why} ${t('It’s drawn as a dotted line.')}`, [h('button', { type: 'button', onClick: () => plan({ fit: false }) }, t('Try again'))]));
    }
    const age = tipAge(tip.date);
    if (age > OLD_DAYS) out.push(notice('warn', tn(age, 'This tip is {n} day old. Roads change, so check it before you go.', 'This tip is {n} days old. Roads change, so check it before you go.')));
    if (tip.note) out.push(notice('info', t('Note from the sender: {note}', { note: tip.note })));
    return out;
  }

  /** Ask someone who knows the place how to get there: the place and a question, never the start. */
  function askSomeone() {
    const dest = s.waypoints[s.waypoints.length - 1];
    if (!dest || dest.isMe) return;
    const name = placeName(dest.name) || dest.address || '';
    const area = h('textarea', { class: 'field', rows: '3', maxlength: String(QUESTION_MAX), 'aria-label': t('Your question') });
    area.value = name ? t('How should I get to {name}? If you know the best way in, please mark the road in Disha.', { name }) : t('What’s the best way to get here? If you know it, please mark the road in Disha.');
    const go = () => {
      const question = area.value.trim();
      closeModal(true);
      shareLink({ title: t('A question about the way'), text: question, url: askLink({ mode: s.mode, to: dest, name, question }, location.origin + location.pathname), withText: true });
    };
    openModal(h('div', null,
      h('p', { class: 'modal-body' }, t('They get a link to the place and your question. Where you start from is not included.')),
      area,
      h('div', { class: 'modal-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => closeModal(false) }, t('Cancel')),
        h('button', { type: 'button', class: 'btn primary', onClick: go }, t('Send question')))), { title: t('Ask someone who knows') });
  }

  /** Send a road tip: the part of this route where it differs from the usual way, or any road marked. */
  function shareTip() {
    const dest = s.waypoints[s.waypoints.length - 1];
    const r = selected();
    let coords = null, extra = null;
    const base = r && r.byChoice && s.choice ? s.choice.base : s.routes[0];
    if (r && base && r !== base) {
      const [d] = differences(base, r);
      if (d) {
        coords = sliceLine(r.coords, r.cum, d.b.from, d.b.to);
        const cmp = compareRoutes(base, r);
        extra = cmp ? cmp.b.time - cmp.a.time : null;
      }
    }
    ctx.router.open('mark', { mode: s.mode, dest: dest && !dest.isMe ? { lat: dest.lat, lon: dest.lon, name: dest.name } : null, coords, extra });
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

  // ---- saving the trip for use without internet ----
  let saveBtn = null;
  const theTrip = () => (selected() ? tripMap({ route: selected(), waypoints: s.waypoints, mode: s.mode }) : null);

  /** This very road, among the saved ones. (The same trip by another road is not it.) */
  const savedAlready = (map) => { const m = map && ctx.offline.byKey(map.key); return m && m.line === map.line ? m : null; };

  /** The button says how far the download is, once this trip is being saved. */
  function paintSave() {
    if (!saveBtn?.isConnected) return;
    const m = savedAlready(theTrip());
    const words = m?.job ? t('Saving: {n}%', { n: percent(ctx.offline, m) }) : m?.store ? t('Saved offline') : t('Save offline');
    if (saveBtn.lastChild.textContent === words) return;
    saveBtn.replaceChildren(ic(m?.store && !m.job ? 'check' : 'download', { size: 16 }), h('span', null, words));
  }

  async function saveTrip() {
    const r = selected();
    if (!r) return;
    const map = theTrip();
    if (savedAlready(map)) { ctx.router.open('offline'); return; } // it is there, or on its way
    saveBtn.disabled = true;
    const tiles = tilesOf(map);
    let mb = 0;
    try { mb = (await loadSizes()).of(tiles, { road: true }) || 0; } catch { /* then without a size */ }
    const from = s.waypoints[0], to = s.waypoints[s.waypoints.length - 1];
    map.name = to.isMe ? '' : await nameStop(to);
    map.from = from.isMe ? '' : await nameStop(from);
    saveBtn.disabled = false;
    if (tooLong(tiles.length, mb)) { toast(t('This trip is too long to save. Save it in parts: plan it to a town on the way, then from there.'), { ms: 8000 }); return; }
    const parts = partsOf(tiles.length, mb);
    const ok = await openModal(h('div', null,
      h('p', { class: 'modal-body' }, t('This saves the map for about 3 km on both sides of the road, and this route with all its steps. You can then drive it without internet. If you leave the road, Disha finds a new way inside this strip.')),
      h('p', { class: 'modal-body' }, h('b', null, mb ? t('About {mb} to download', { mb: t('{n} MB', { n: Math.max(1, Math.round(mb)) }) }) : t('The size isn’t known here. A download stops at {mb}.', { mb: t('{n} MB', { n: RULES.bytes / 1e6 }) })), parts > 1 ? ` · ${t('in two downloads')}` : ''),
      ctx.offline.byKey(map.key) ? h('p', { class: 'modal-body' }, t('It takes the place of the other road that you saved for this trip.')) : null,
      h('div', { class: 'modal-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => closeModal(false) }, t('Cancel')),
        h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal(true) }, t('Save')))), { title: mapName(map) });
    if (!ok) return;
    if (await saveMap(ctx, { ...map, mb: +mb.toFixed(1), trip: packTrip({ route: r, waypoints: s.waypoints, mode: s.mode }) })) toast(t('Saving this trip. You can start driving meanwhile.'), { action: { label: t('Show'), onClick: () => ctx.router.open('offline') } });
  }

  /** A route from the saved trips: say so, and offer to plan it again. */
  function savedNote() {
    if (!s.savedAt) return null;
    let date = '';
    try { date = new Date(s.savedAt).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short' }); } catch { date = ''; }
    const again = () => {
      if (originIsMe()) Object.assign(s.waypoints[0], { lat: NaN, lon: NaN }); // (from where they are now)
      plan({ fit: false });
    };
    return notice('info', t('The route you saved on {date}.', { date }), ctx.net.offline && !onPhone.routes?.covers(s.waypoints.slice(originIsMe() ? 1 : 0), s.mode) ? [] : [h('button', { type: 'button', onClick: again }, t('Plan it again'))]);
  }

  /** A saved trip to the same place, for when no route can be had. */
  function savedTripThere() {
    const end = s.waypoints[s.waypoints.length - 1];
    if (!end || !Number.isFinite(end.lat)) return null;
    return ctx.offline.maps.find((m) => {
      const [lon, lat] = (m.kind === 'trip' && m.store && m.spots?.[m.spots.length - 1]) || [];
      return Number.isFinite(lat) && haversine(end.lat, end.lon, lat, lon) < 500;
    }) || null;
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
      if (onPhone.routes?.instead(s.waypoints, s.mode)) bodyHost.append(h('div', { class: 'live-note', role: 'status' }, t('No internet. Finding the way on your phone…')));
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
      const action = ['unavailable', 'notsaved', 'nophoneroute'].includes(e.kind) ? h('button', { type: 'button', onClick: () => plan() }, t('Try again'))
        : e.kind === 'nolocation' ? h('button', { type: 'button', onClick: () => editWaypoint(0) }, t('Choose start')) : null;
      bodyHost.append(h('div', { class: 'notice err', role: 'alert' }, ic('warn', { size: 20 }), h('span', null, e.message), action));
      const there = e.kind === 'noroute' ? null : savedTripThere();
      if (there) bodyHost.append(notice('info', t('You saved a trip to this place: {name}.', { name: mapName(there) }), [h('button', { type: 'button', onClick: () => ctx.openTrip(there) }, t('Open it'))]));
      return;
    }
    const r = selected();
    if (!r) return;
    const preview = !originIsMe() && !s.savedAt; // (a saved trip is there to be driven, whatever its start was called)
    const go = h('div', { class: 'go-row' },
      preview
        ? h('button', { type: 'button', class: 'btn go', onClick: () => ctx.startNavigation({ simulate: true }) }, ic('navigate', { size: 20 }), t('Preview'))
        : h('button', { type: 'button', class: 'btn go', onClick: () => ctx.startNavigation() }, ic('navigate', { size: 20 }), t('Start')),
      preview ? null : h('button', { type: 'button', class: 'btn', onClick: () => ctx.startNavigation({ simulate: true }), title: t('Watch a simulated drive along this route') }, ic('route', { size: 20 }), t('Preview')),
      h('button', { type: 'button', class: 'btn', onClick: () => shareRoute(), 'aria-label': t('Share route') }, ic('share', { size: 20 })));
    bodyHost.append(go);
    if (r.byTraffic && r === s.routes[0]) bodyHost.append(notice('ok', t('The usual way is slower right now. This one is about {min} min faster.', { min: Math.max(1, Math.round(r.saves / 60)) })));
    const shut = closureNotice(r);
    if (shut) bodyHost.append(shut);
    const sharedNote = sharedNotice() || savedNote();
    if (sharedNote) bodyHost.append(sharedNote);
    for (const n of tipNotices()) bodyHost.append(n);
    for (const n of choiceNotices()) bodyHost.append(n);
    // With one way to go and nothing chosen, say so rather than invent an alternative.
    if (s.routes.length === 1 && s.waypoints.length === 2 && !s.savedAt && !r.shared && !r.byChoice && !r.byTip && r.provider === 'valhalla') {
      bodyHost.append(notice('info', t('Disha found only one route for this trip.')));
    }
    if (s.mode === 'moto') bodyHost.append(h('div', { class: 'notice', style: { marginTop: '4px' } }, ic('info', { size: 20 }), h('span', null, t('Two-wheeler routes use scooter-friendly roads. Times are estimates.'))));
    if (r.provider === 'osrm') {
      // Say exactly which settings the backup server could not apply, rather than dropping them quietly.
      const dropped = r.dropped || [];
      const text = dropped.length
        ? t('The backup routing server is in use. It has no alternative routes and can’t apply: {settings}.', { settings: settingNames(dropped) })
        : t('The backup routing server is in use, so there are no alternative routes.');
      bodyHost.append(h('div', { class: 'notice', style: { marginTop: '4px' } }, ic('info', { size: 20 }), h('span', null, text)));
    }
    if (r.provider === 'phone') {
      const dropped = r.dropped || [];
      const words = r.wide
        ? [ctx.net.offline ? t('No internet, so your phone found this route on India’s main roads.') : t('The route service isn’t answering, so your phone found this route on India’s main roads.'), t('It knows small roads only in your saved maps.')]
        : [ctx.net.offline ? t('No internet, so your phone found this route in your saved maps.') : t('The route service isn’t answering, so your phone found this route in your saved maps.')];
      const [before, after] = (r.gaps || []).map((m) => (m > 300 ? fmtDistance(m, ctx.settings().units) : ''));
      if (before) words.push(t('It begins {far} from your start.', { far: before }));
      if (after) words.push(t('It ends {far} from your destination.', { far: after }));
      words.push(t('It doesn’t include live traffic.'));
      if (s.mode === 'walk' || s.mode === 'bike') words.push(t('Hills are not counted in the time.'));
      if (dropped.length) words.push(t('It can’t apply: {settings}.', { settings: settingNames(dropped) }));
      bodyHost.append(notice('info', words.join(' '), ctx.net.offline ? [] : [h('button', { type: 'button', onClick: () => plan({ fit: false }) }, t('Plan it again'))]));
    }
    const cards = h('div', { class: 'routes' });
    s.routes.forEach((x, i) => cards.append(routeCard(x, i)));
    bodyHost.append(cards);
    const live = { asking: t('Checking live traffic…'), live: t('Times count the traffic right now. Traffic © TomTom'), off: t('Usual times. Live traffic isn’t available right now.') }[s.live];
    if (live) bodyHost.append(h('div', { class: 'live-note', role: 'status' }, live));
    if (s.routes.some((x) => x.closures?.length)) bodyHost.append(h('div', { class: 'live-note' }, t('Closed roads and road works © TomTom')));
    const dest = s.waypoints[s.waypoints.length - 1];
    saveBtn = canSave(ctx) ? h('button', { type: 'button', class: 'btn sm', id: 'save-trip', onClick: () => saveTrip() }, ic('download', { size: 16 }), h('span', null, t('Save offline'))) : null;
    bodyHost.append(h('div', { class: 'choose-row' },
      saveBtn,
      h('button', { type: 'button', class: 'btn sm', onClick: () => pickRoad() }, ic('route', { size: 16 }), t('Choose a road')),
      dest && !dest.isMe ? h('button', { type: 'button', class: 'btn sm', onClick: () => askSomeone() }, ic('share', { size: 16 }), t('Ask someone who knows')) : null,
      h('button', { type: 'button', class: 'btn sm', onClick: () => shareTip() }, ic('share', { size: 16 }), t('Send a road tip'))));
    paintSave();

    const toggle = h('button', { type: 'button', class: 'setting', onClick: () => { stepsOpen = !stepsOpen; drawBody(); } },
      ic('route', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Steps')), h('div', { class: 's-sub' }, tn(r.steps.length, '{n} instruction', '{n} instructions'))), ic(stepsOpen ? 'chev-up' : 'chev-down', { size: 20 }));
    bodyHost.append(h('div', { style: { marginTop: '8px', borderTop: '1px solid var(--line)' } }, toggle, stepsOpen ? stepsList(r) : null));
  }

  // ---- events ----
  unsubs.push(ctx.offline.on('change', paintSave));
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
      if (s.status === 'ready' && s.routes.length) { drawBody(); showOnMap(!params.restore); if (s.live !== 'live' || Date.now() - s.liveAt > 3 * 60 * 1000) countTraffic(); }
      else plan();
    },
    dispose() {
      ctl?.abort();
      prefetchCtl?.abort();
      liveCtl?.abort();
      closeCtl?.abort();
      unsubs.forEach((u) => u());
      if (!ctx.navActive) {
        ctx.map.clearRoutes();
        ctx.map.setWaypoints([]);
        ctx.map.setReference(null);
        ctx.map.setSplits([]);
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
