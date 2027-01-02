// Turn-by-turn navigation: the banner and bottom bar, the follow camera, voice prompts,
// re-routing when you leave the route, and a simulated drive for previews.
//
// The maths lives in ../navigation.js (NavSession). This file connects it to the GPS, the map
// and the screen.

import { h, ic, button, haptic, confirmDialog, toast, shareLink } from './dom.js';
import { icon } from './icons.js';
import { NavSession, Simulator } from '../navigation.js';
import { fetchRoutes, settingNames } from '../routing.js';
import { stretchPins, stopAlongs, rerouteWithChoices, differences } from '../roadchoice.js';
import { CONFIG } from '../config.js';
import { fmtDistance, fmtDuration, fmtClock } from '../format.js';
import { lerpAngle, sliceLine, haversine, snapToRoute, bearing } from '../geo.js';
import { applyLive, asRoute, worthIt } from '../livetimes.js';
import { WayWatch, spokenClosure } from '../closures.js';
import { closureName, closureIcon } from './closures.js';
import { RoadAlerts, spokenAlert, limitAt, isOver } from '../roadalerts.js';
import { setSetting } from '../storage.js';
import { placeLink } from '../places.js';
import { etaMessage, canPark } from '../trip.js';
import { Voice } from './voice.js';
import { t, placeName } from '../i18n.js';

const PITCH = { drive: 58, moto: 58, bike: 52, walk: 45 };

export function zoomForSpeed(mode, speed, distToNext) {
  if (mode === 'walk') return 18.3;
  if (mode === 'bike') return 17.7;
  let z;
  if (speed <= 2) z = 18;
  else if (speed <= 8) z = 17.4;
  else if (speed <= 14) z = 16.8;
  else if (speed <= 22) z = 16;
  else z = 15.4;
  if (distToNext < 160 && speed < 16) z += 0.4;
  return Math.round(z * 5) / 5;
}

export class Navigator {
  constructor(ctx) {
    this.ctx = ctx;
    this.host = document.getElementById('nav');
    this.voice = new Voice();
    this.active = false;
    this.ending = false;
    this._build();
    document.addEventListener('visibilitychange', () => { if (this.active && !document.hidden) this._wake(); });
  }

  // ---------------------------------------------------------------------------------------------
  // DOM

  _build() {
    const ui = (this.ui = {});
    ui.turn = h('div', { class: 'nav-turn' });
    ui.dist = h('div', { class: 'nav-dist' });
    ui.street = h('div', { class: 'nav-street' });
    ui.then = h('div', { class: 'nav-then', hidden: true });
    ui.notice = h('div', { class: 'nav-notice', hidden: true, role: 'status' });
    ui.offer = h('div', { class: 'nav-offer', hidden: true, role: 'status' });
    ui.alert = h('div', { class: 'nav-alert', hidden: true, role: 'status' });
    ui.top = h('div', { class: 'nav-top', 'aria-live': 'polite' },
      h('div', { class: 'nav-main' }, ui.turn, h('div', { style: { minWidth: '0' } }, ui.dist, ui.street)), ui.then, ui.alert, ui.notice, ui.offer);

    ui.eta = h('div', { class: 'nav-eta' });
    ui.rem = h('div', { class: 'nav-rem' });
    ui.end = h('button', { type: 'button', class: 'btn danger', onClick: () => this.askEnd(), 'aria-label': t('End navigation') }, ic('close', { size: 20 }), t('End'));
    ui.share = button({ icon: 'share', cls: 'icon-btn plain nav-share', title: t('Share arrival time'), onClick: () => this.shareEta() });
    ui.bottom = h('div', { class: 'nav-bottom' }, h('div', { class: 'nav-stats' }, ui.eta, ui.rem), ui.share, ui.end);

    ui.mute = button({ icon: 'volume', cls: 'fab', title: t('Mute voice'), onClick: () => this.toggleMute() });
    ui.overview = button({ icon: 'route', cls: 'fab', title: t('Route overview'), onClick: () => this.toggleOverview() });
    ui.recenter = button({ icon: 'navigate', cls: 'fab on', title: t('Re-center'), onClick: () => this.recenter() });
    ui.recenter.hidden = true;
    ui.fabs = h('div', { class: 'nav-fabs' }, ui.recenter, ui.overview, ui.mute);

    ui.speed = h('div', { class: 'nav-speed' });
    ui.limit = h('div', { class: 'nav-limit', hidden: true, role: 'img' });
    ui.simRow = h('div', { class: 'nav-sim', hidden: true }, h('span', null, t('Simulated drive')));
    this.simButtons = [1, 2, 4, 8].map((m) => h('button', { type: 'button', onClick: () => this.setSimSpeed(m) }, `${m}×`));
    this.simButtons.forEach((b) => ui.simRow.append(b));

    ui.arrive = h('div', { class: 'nav-arrive', hidden: true, role: 'dialog', 'aria-label': t('You have arrived') });
    ui.low = h('div', { class: 'nav-low' }, h('div', { class: 'nav-gauge' }, ui.speed, ui.limit), ui.simRow);
    this.host.append(ui.top, ui.fabs, ui.low, ui.bottom, ui.arrive);
    // The bar at the bottom is higher when its words need two rows. What stands above it moves up with it.
    if (window.ResizeObserver) new ResizeObserver(() => this.host.parentElement?.style.setProperty('--trip', `${ui.bottom.offsetHeight}px`)).observe(ui.bottom);
  }

  // ---------------------------------------------------------------------------------------------
  // lifecycle

  start({ route, waypoints, mode, simulate = false, chosen = false, keeps = [], avoids = [], byTraffic = false }) {
    if (this.active) this._teardown();
    const ctx = this.ctx;
    const s = ctx.settings();
    this.active = true;
    this.ending = false;
    this.arrived = false;
    this.route = route;
    this.wps = waypoints;
    this.mode = mode;
    this.simulate = simulate;
    this.units = s.units;
    this.follow = false;      // switches on with the first position
    this.overview = false;
    this.fix = null;
    this.state = null;
    this.heading = null;
    this.lastEase = 0;
    this.lastUserMove = 0;
    this.zoomSet = null;
    this.rerouting = false;
    this.strayed = false; // off the route without internet
    this.lastReroute = 0;
    this.noticeTimer = 0;
    this.chosen = !!chosen; // a road picked on purpose: say so if a new route has to leave it
    this.keeps = keeps.filter((k) => k && k.length > 1);     // stretches to keep to, as [lon, lat] lines
    // roads to stay off: the line, and the points that keep the router off it
    this.avoids = avoids.filter((a) => a && a.coords && a.coords.length > 1)
      .map((a) => ({ coords: a.coords, pins: a.pins || stretchPins(a.coords, { spacing: 800, max: 3 }).map((p) => ({ lat: p.lat, lon: p.lon })) }));

    // Offer a faster way only when nobody picked this road on purpose.
    this.mayOffer = !this.avoids.length && (byTraffic || (!this.chosen && !this.keeps.length));
    this.liveAt = route.live ? route.live.at : 0; // when the traffic ahead was last asked for
    this.liveBusy = false;
    this.liveDue = false;
    this.quietUntil = 0;
    this._dropOffer();
    this.alertsOn = s.roadAlerts !== false;
    this.promptAt = 0;
    this._newAlerts();

    const dest = waypoints[waypoints.length - 1];
    this.session = new NavSession(route, { mode, units: s.units, lang: s.voiceLang, dest: dest && Number.isFinite(+dest.lat) ? { lat: +dest.lat, lon: +dest.lon } : null });
    this.voice.enabled = !!s.voice;
    this.voice.setLang(s.voiceLang);
    this.voice.unlock();
    this._muteIcon();

    ctx.enterNav();
    this.host.hidden = false;
    this.ui.simRow.hidden = !simulate;
    this.ui.arrive.hidden = true;
    this._setSimButtons(1);
    this.ui.recenter.hidden = true;

    ctx.map.setRoutes([route], route.id, { bubbles: false });
    ctx.map.setReference(null);
    ctx.map.setWaypoints(waypoints.map((w, i) => (i === 0 ? { ...w, isMe: true } : w)), { draggable: false });
    this._renderIdle();
    this._overviewCamera();

    this.unsubs = [ctx.map.on('userinteract', () => this._onUserMove())];
    this.recenterTimer = setInterval(() => {
      if (this.active && !this.follow && !this.overview && Date.now() - this.lastUserMove > CONFIG.nav.recenterAfterMs) this.recenter();
    }, 2000);

    if (simulate) {
      this.sim = new Simulator(route, { mode });
      this.simSpeed = 1;
      this.timer = setInterval(() => { if (!this.arrived) this._onFix(this.sim.tick(1000, this.simSpeed)); }, 1000);
      this._onFix(this.sim.tick(0));
    } else {
      this._notice(t('Waiting for GPS…'), 0);
      ctx.loc.watch({ high: true });
      this.unsubs.push(ctx.loc.on('fix', (f) => this._onFix(f)));
      this.unsubs.push(ctx.loc.on('error', (e) => this._onGpsError(e)));
      if (ctx.loc.last && Date.now() - ctx.loc.last.ts < 8000) this._onFix(ctx.loc.last);
      this.gpsTimer = setTimeout(() => { if (this.active && !this.fix) this._notice(t('Still looking for GPS. Go outside or check that location is on.'), 0); }, 20000);
    }

    // Without internet, a new route comes from the saved maps. Their roads take a few seconds to get ready, so
    // that is done before anyone needs it.
    const ready = () => { if (this.active && !this.simulate && ctx.net.offline) ctx.phoneRoutes.warm([this.fix || waypoints[0], ...this.wps.slice(1)], this.mode); };
    this.unsubs.push(ctx.net.on('change', ready));
    ready();

    this._wake();
    this._app('navActive', true);
    ctx.router.overlay('nav', () => { if (this.active && !this.ending) this._onBack(); });
    const first = route.steps[0];
    if (first && !simulate) { /* the first prompt is spoken when the first position arrives */ }
  }

  /** Back pressed (or swiped): ask before ending. */
  async _onBack() {
    const ok = await confirmDialog({ title: t('End navigation?'), confirmLabel: t('End'), danger: true });
    if (!this.active) return;
    if (ok) { this.ending = true; this._finish(); }
    else this.ctx.router.overlay('nav', () => { if (this.active && !this.ending) this._onBack(); });
  }

  askEnd() {
    if (this.arrived) { this.end(); return; }
    confirmDialog({ title: t('End navigation?'), confirmLabel: t('End'), danger: true }).then((ok) => { if (ok) this.end(); });
  }

  /** End navigation from a button: remove our history entry first so Back stays consistent. */
  async end() {
    if (!this.active) return;
    this.ending = true;
    await this.ctx.router.closeOverlay('nav');
    this._finish();
  }

  _finish() {
    this._teardown();
    this.ctx.exitNav();
  }

  _teardown() {
    this.active = false;
    if (this.strayed) this._backOnRoad();
    clearInterval(this.timer);
    clearInterval(this.recenterTimer);
    clearTimeout(this.gpsTimer);
    clearTimeout(this.noticeTimer);
    clearTimeout(this.settleTimer);
    this._dropOffer();
    cancelAnimationFrame(this.raf);
    (this.unsubs || []).forEach((u) => u());
    this.unsubs = [];
    this.voice.cancel();
    this._release();
    this._showLimit(false);
    this._app('navActive', false);
    this.host.hidden = true;
    this.sim = null;
    this.puckPos = null;
  }

  // ---------------------------------------------------------------------------------------------
  // position updates

  _onFix(fix) {
    if (!this.active) return;
    clearTimeout(this.gpsTimer);
    const wasFirst = !this.fix;
    this.fix = fix;
    const st = this.session.update(fix);
    this.state = st;
    // Arriving takes two readings in a row. A phone standing still may not report a new one, so if
    // nothing new comes, the same reading counts again a few seconds later.
    clearTimeout(this.settleTimer);
    if (st.arriving && !this.simulate) {
      this.settleTimer = setTimeout(() => { if (this.active && this.fix === fix) this._onFix({ ...fix, ts: (Number.isFinite(fix.ts) ? fix.ts : Date.now()) + 3000 }); }, 3000);
    }
    if (wasFirst) { this.follow = true; this.overview = false; this._hideNotice(); }
    this._render(st, fix);
    this._movePuck(st, fix);
    this._camera(st, fix);
    this.ctx.map.setRouteProgress(st.progress);
    for (const p of st.prompts) this._say(p);
    this._watchRoad(st, fix);
    const strayed = this.strayed;
    if (st.offRoute && !this.simulate) this._reroute(fix);
    else if (this.strayed) { this._backOnRoad(); this._hideNotice(); }
    if (this.strayed) this.ctx.map.setReference([[fix.lon, fix.lat], st.snapped]); // a dotted line, straight to their route
    if (this.strayed !== strayed) this._render(st, fix);
    if (st.arrivedNow) this._arrive();
    this._watchOffer(st);
    this._countTraffic(st, fix);
  }

  _onGpsError(err) {
    if (!this.active) return;
    if (err && err.code === 1) this._notice(t('Location permission is off. Allow it for this site to get directions.'), 0);
    else if (!this.fix) this._notice(t('Waiting for GPS…'), 0);
  }

  _say(p) {
    this.promptAt = Date.now();
    this.voice.speak(p.text, { interrupt: p.kind !== 'post' });
    if (p.kind === 'now' || p.kind === 'arrive') haptic(30);
  }

  // ---------------------------------------------------------------------------------------------
  // drawing

  _renderIdle() {
    const first = this.route.steps[0];
    this.ui.turn.innerHTML = icon(first ? first.icon : 'arrow-up', { size: 60, sw: 2.2, flip: !!first?.flip });
    this.ui.dist.textContent = fmtDistance(this.route.distance, this.units);
    this.ui.street.textContent = first ? first.text : t('Starting…');
    this.ui.then.hidden = true;
    this._renderBottom(this.route.duration, this.route.distance);
  }

  _renderBottom(sec, meters, arrived = false) {
    // A simulated drive has no real arrival time to share, and neither has a trip that is over.
    this.ui.share.hidden = !!this.simulate || arrived;
    const label = fmtClock(new Date(Date.now() + sec * 1000));
    const m = /\s?(AM|PM)$/i.exec(label);
    this.ui.eta.replaceChildren(m ? label.slice(0, m.index) : label, m ? h('small', null, m[1]) : '');
    // At the destination "1 min · 0 m" reads oddly (durations round up), so say what happened.
    if (arrived) this.ui.rem.replaceChildren(h('b', null, t('Arrived')));
    else this.ui.rem.replaceChildren(h('b', null, fmtDuration(sec)), ' · ', fmtDistance(meters, this.units));
  }

  _render(st, fix) {
    const next = st.next;
    const stepForIcon = next || st.step;
    if (st.arrived) {
      this.ui.turn.innerHTML = icon('flag', { size: 60, sw: 2.2 });
      this.ui.dist.textContent = t('Arrived');
      this.ui.street.textContent = this._destName();
      this.ui.then.hidden = true;
    } else if (this.strayed) { // how far their route is, and which way
      this.ui.turn.innerHTML = icon('arrow-up', { size: 60, sw: 2.2 });
      this.ui.turn.firstElementChild.style.transform = `rotate(${Math.round(bearing(fix.lat, fix.lon, st.snapped[1], st.snapped[0]) - (this.heading ?? st.routeBearing))}deg)`;
      this.ui.dist.textContent = fmtDistance(st.distFromRoute, this.units);
      this.ui.street.textContent = t('back to your route');
      this.ui.then.hidden = true;
    } else {
      this.ui.turn.innerHTML = icon(stepForIcon.icon || 'arrow-up', { size: 60, sw: 2.2, flip: !!stepForIcon.flip });
      this.ui.dist.textContent = fmtDistance(st.distToNext, this.units);
      this.ui.street.textContent = next ? (next.text || next.street || '') : (st.step.text || '');
      const after = st.after;
      if (next && after && next.distance < 320 && next.kind !== 'arrive') {
        this.ui.then.hidden = false;
        this.ui.then.replaceChildren(h('span', null, t('Then')), ic(after.icon || 'arrow-up', { size: 22, flip: !!after.flip }), h('span', { style: { flex: '1', minWidth: '0' } }, after.text || ''));
      } else this.ui.then.hidden = true;
    }
    const back = this.strayed ? st.distFromRoute : 0;
    this._renderBottom(st.remainingTime + back / (this.mode === 'walk' ? 1.3 : this.mode === 'bike' ? 4 : 8), st.remaining + back, !!st.arrived);
    const sp = Number.isFinite(fix.speed) ? fix.speed : null;
    if (sp !== null) {
      const v = this.units === 'imperial' ? sp * 2.23694 : sp * 3.6;
      this.ui.speed.replaceChildren(String(Math.round(v)), h('small', null, this.units === 'imperial' ? t('mph') : t('km/h')));
    } else this.ui.speed.replaceChildren('–', h('small', null, this.units === 'imperial' ? t('mph') : t('km/h')));
  }

  // ---------------------------------------------------------------------------------------------
  // the speed limit, and what is on the road ahead

  _newAlerts() {
    this.alerts = this.alertsOn ? new RoadAlerts(this.route, { mode: this.mode }) : null;
    this.shut = this.alertsOn && this.mode !== 'walk' && this.mode !== 'bike' && this.ctx.settings().liveTimes !== false ? new WayWatch(this.route, this.ctx.closures) : null;
    this.ui.alert.hidden = true;
    this._showLimit(false);
    this.ui.speed.classList.remove('over');
  }

  _showLimit(on) {
    this.ui.limit.hidden = !on;
    document.getElementById('app').classList.toggle('has-limit', on); // the map credit makes room
  }

  _watchRoad(st, fix) {
    const ui = this.ui;
    const onRoad = this.alertsOn && !st.offRoute && !st.arrived;
    // Limits can be lower for two-wheelers, and TomTom is asked about cars.
    const kmh = onRoad && this.mode === 'drive' ? limitAt(this.route, st.along) : null;
    this._showLimit(!!kmh);
    ui.speed.classList.toggle('over', !!kmh && isOver(fix.speed, kmh));
    if (kmh) {
      const mph = this.units === 'imperial';
      const shown = String(Math.round(mph ? kmh / 1.609344 : kmh));
      if (ui.limit.textContent !== shown) {
        ui.limit.textContent = shown;
        ui.limit.setAttribute('aria-label', t('Speed limit {speed}', { speed: `${shown} ${mph ? t('mph') : t('km/h')}` }));
      }
      if (!this.ctx.settings().limitsSeen) {
        setSetting('limitsSeen', true);
        this._notice(t('Speed limits are a guide and can be wrong. Follow the road signs.'), 9000);
      }
    }

    const near = onRoad && this.alerts ? this.alerts.next(st.along, fix.speed) : null;
    const shut = onRoad && this.shut ? this.shut.next(st.along, fix.speed) : null;
    if (this.alerts && !st.arrived) this.alerts.fill(st.along);
    if (this.shut && !st.arrived && !this.ctx.net.offline) this.shut.fill(st.along);
    // One at a time: what has not been said yet first, then the nearer one.
    const a = near && shut ? (shut.say && !near.say ? shut : near.say && !shut.say ? near : shut.dist < near.dist ? shut : near) : near || shut;
    ui.alert.hidden = !a;
    if (!a) return;
    const [name, text] = a === shut ? [closureIcon(a.kind), closureName(a.kind)] : {
      crossing: ['crossing', t('Railway crossing')], toll: ['ticket', t('Toll plaza')],
      breaker: ['bump', a.count > 1 ? t('Speed breakers') : t('Speed breaker')], rumble: ['bump', t('Rumble strips')],
    }[a.kind];
    ui.alert.replaceChildren(ic(name, { size: 24 }), h('span', { class: 'a-text' }, text), h('span', { class: 'a-dist' }, a.dist > 15 ? fmtDistance(a.dist, this.units) : t('now')));
    // Turns come first: wait until what is being said is over.
    if (!a.say || this.voice.speaking || Date.now() - this.promptAt < 3500) return;
    (a === shut ? this.shut : this.alerts).said(a);
    const words = (a === shut ? spokenClosure : spokenAlert)(a, this.session.lang, this.units);
    if (words) this.voice.speak(words, { interrupt: false });
  }

  _destName() {
    const last = this.wps[this.wps.length - 1];
    return last ? (placeName(last.name) || last.address || t('Your destination')) : t('Your destination');
  }

  _notice(text, ms = 4000) {
    clearTimeout(this.noticeTimer);
    this.ui.notice.hidden = false;
    this.ui.notice.textContent = text;
    if (ms) this.noticeTimer = setTimeout(() => this._hideNotice(), ms);
  }

  _hideNotice() { this.ui.notice.hidden = true; }

  // ---------------------------------------------------------------------------------------------
  // puck and camera

  _movePuck(st, fix) {
    const onRoute = st.distFromRoute < 30;
    const target = onRoute ? { lon: st.snapped[0], lat: st.snapped[1] } : { lon: fix.lon, lat: fix.lat };
    const moving = (Number.isFinite(fix.speed) ? fix.speed : 0) > 1.2 || fix.simulated;
    let target_hd = this.heading;
    if (onRoute && moving) target_hd = st.routeBearing;
    else if (Number.isFinite(fix.heading) && moving) target_hd = fix.heading;
    else if (this.ctx.loc.compass !== null && this.ctx.loc.compass !== undefined && !moving) target_hd = this.ctx.loc.compass;
    if (target_hd !== null && target_hd !== undefined) this.heading = this.heading === null ? target_hd : lerpAngle(this.heading, target_hd, 0.45);

    const from = this.puckPos || target;
    const t0 = performance.now();
    const dur = 950;
    const hd = this.heading;
    cancelAnimationFrame(this.raf);
    const step = (now) => {
      if (!this.active) return;
      const k = Math.min(1, (now - t0) / dur);
      const lon = from.lon + (target.lon - from.lon) * k;
      const lat = from.lat + (target.lat - from.lat) * k;
      this.puckPos = { lon, lat };
      this.ctx.map.setUser({ lat, lon, accuracy: fix.accuracy, heading: hd }, { nav: true });
      if (k < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  _padding() {
    const el = document.getElementById('app');
    const h_ = el.clientHeight || window.innerHeight;
    const desktop = window.matchMedia('(min-width: 700px)').matches;
    return { top: Math.round(h_ * 0.4), bottom: 0, left: desktop ? 420 : 0, right: 0 };
  }

  _camera(st, fix) {
    if (!this.follow || this.overview) return;
    const now = Date.now();
    if (now - this.lastEase < 700) return;
    this.lastEase = now;
    const speed = Number.isFinite(fix.speed) ? fix.speed : (this.sim ? this.sim.lastSpeed : 0);
    let zoom = zoomForSpeed(this.mode, speed, st.distToNext);
    if (this.zoomSet !== null && Math.abs(zoom - this.zoomSet) < 0.3) zoom = this.zoomSet;
    this.zoomSet = zoom;
    const target = this.puckPos && st.distFromRoute < 30 ? [st.snapped[0], st.snapped[1]] : [fix.lon, fix.lat];
    this.ctx.map.ease({
      center: target,
      bearing: this.heading ?? st.routeBearing,
      zoom,
      pitch: PITCH[this.mode] ?? 55,
      padding: this._padding(),
      duration: 950,
      easing: (t) => t,
    });
  }

  _overviewCamera() {
    const st = this.state;
    const coords = st ? sliceLine(this.route.coords, this.route.cum, st.along, st.total) : this.route.coords;
    this.ctx.map.fitCoords(coords.length > 1 ? coords : this.route.coords, { maxZoom: 17, padding: { top: 150, bottom: 120, left: window.matchMedia('(min-width: 700px)').matches ? 440 : 30, right: 60 }, duration: 700 });
    this.ctx.map.ease({ pitch: 0, bearing: 0, duration: 700 });
  }

  _onUserMove() {
    if (!this.active) return;
    this.lastUserMove = Date.now();
    if (!this.fix) return;
    this.follow = false;
    this.ui.recenter.hidden = false;
  }

  recenter() {
    if (!this.active) return;
    this.overview = false;
    this.follow = true;
    this.zoomSet = null;
    this.lastEase = 0;
    this.ui.recenter.hidden = true;
    this.ui.overview.classList.remove('on');
    if (this.state && this.fix) this._camera(this.state, this.fix);
  }

  toggleOverview() {
    if (!this.active) return;
    if (this.overview) { this.recenter(); return; }
    this.overview = true;
    this.follow = false;
    this.ui.overview.classList.add('on');
    this.ui.recenter.hidden = false;
    this._overviewCamera();
  }

  // ---------------------------------------------------------------------------------------------
  // re-routing

  _passedWaypoints() {
    if (!this.state) return 0;
    let n = 0;
    this.route.steps.forEach((s, i) => { if (s.kind === 'waypoint' && i <= this.state.stepIndex) n++; });
    return n;
  }

  /** Show another route from here on, during a drive. `rest`: the stops still ahead. */
  _switchTo(r, rest, fix) {
    this._dropOffer();
    this.route = r;
    this.wps = [{ ...this.wps[0], lat: fix.lat, lon: fix.lon, isMe: true }, ...rest];
    this.session.setRoute(r);
    this._newAlerts();
    this.ctx.map.setRoutes([r], r.id, { bubbles: false });
    this.ctx.map.setWaypoints(this.wps.map((w, i) => (i === 0 ? { ...w, isMe: true } : w)), { draggable: false });
    if (this.ctx.dir) {
      this.ctx.dir.routes = [r];
      this.ctx.dir.selectedId = r.id;
      if (this.ctx.dir.shared) this.ctx.dir.shared.status = 'dropped';
    }
  }

  // ---------------------------------------------------------------------------------------------
  // live traffic

  /** Every few minutes: how long the road ahead takes now, and whether another way is clearly faster. */
  async _countTraffic(st, fix) {
    const { liveEveryMs, liveSoonestMs } = CONFIG.nav;
    const since = Date.now() - this.liveAt;
    if (this.liveBusy || since < liveSoonestMs || (since < liveEveryMs && !this.liveDue)) return;
    const s = this.ctx.settings();
    if (this.simulate || this.mode !== 'drive' || s.liveTimes === false || this.arrived || this.rerouting || st.offRoute || st.remaining < 1500) return;
    this.liveBusy = true;
    this.liveDue = false;
    this.liveAt = Date.now();
    const route = this.route, from = st.along;
    const rest = this.wps.slice(1 + this._passedWaypoints());
    const options = { avoidTolls: s.avoidTolls, avoidHighways: s.avoidHighways, avoidFerries: s.avoidFerries };
    const still = () => this.active && this.route === route && !this.rerouting && !this.arrived;
    try {
      const coords = sliceLine(route.coords, route.cum, from, st.total);
      // Leave time to hear the offer and answer it before the turn.
      const after = Math.min(3000, Math.max(500, (Number.isFinite(fix.speed) ? fix.speed : 10) * 45));
      const better = this.mayOffer && rest.length === 1 && !this.offer && Date.now() > this.quietUntil && st.remaining > after + 1500;
      const res = await this.ctx.liveTimes.ask({ coords, better, after, options, limits: this.alertsOn });
      if (!res || !still()) return;
      applyLive(route, res.road, { from });
      const saves = res.better ? res.road.seconds - res.better.seconds : 0;
      if (!worthIt(saves, res.road.seconds, 120)) return;
      const [a, b] = coords;
      const r = await asRoute({
        road: res.better, mode: this.mode, options, lang: s.voiceLang, routeFn: fetchRoutes,
        start: { lat: a[1], lon: a[0], heading: bearing(a[1], a[0], b[1], b[0]) }, end: { lat: rest[0].lat, lon: rest[0].lon },
      });
      if (!r || !still()) return;
      // (r starts here, so the road already driven also counts as a difference: leave that out)
      const parts = differences(route, r).filter((d) => d.a.to > from + 60);
      const split = Math.min(...parts.map((d) => d.a.from));
      if (!parts.length || this.state.along > split - 150) return;
      applyLive(r, res.better);
      this._offer({ route: r, split, saves, rest, keeps: parts.map((d) => sliceLine(r.coords, r.cum, d.b.from, d.b.to)) });
    } catch (e) { console.info('Live times:', e.message); } finally { this.liveBusy = false; }
  }

  _offer(o) {
    this.offer = o;
    const min = Math.max(1, Math.round(o.saves / 60));
    this.ui.offer.hidden = false;
    this.ui.offer.replaceChildren(
      h('span', { class: 'n-text' }, t('Faster way: saves about {min} min', { min })),
      h('button', { type: 'button', class: 'yes', onClick: () => this._takeOffer() }, t('Use it')),
      h('button', { type: 'button', onClick: () => { this.quietUntil = Date.now() + 15 * 60 * 1000; this._dropOffer(); } }, t('No thanks')));
    if (this.session.english) this.voice.speak(`There is a faster way. It saves about ${min} minute${min === 1 ? '' : 's'}.`);
  }

  _dropOffer() {
    this.offer = null;
    if (this.ui.offer) { this.ui.offer.hidden = true; this.ui.offer.replaceChildren(); }
  }

  /** The offer goes away by itself once it is too late to take the turn. */
  _watchOffer(st) { if (this.offer && (st.offRoute || st.arrived || st.along > this.offer.split - 40)) this._dropOffer(); }

  _takeOffer() {
    const o = this.offer;
    if (!o || !this.fix) return;
    if (snapToRoute(o.route.coords, o.route.cum, this.fix.lat, this.fix.lon).dist > CONFIG.nav.offRouteMeters) {
      this._dropOffer();
      this._notice(t('You’ve already passed the turn for that way.'));
      return;
    }
    this._switchTo(o.route, o.rest, this.fix);
    this.keeps = o.keeps; // a reroute comes back to this road, not to the jam
    this._notice(t('Now on the faster way'), 3000);
    this._onFix(this.fix);
  }

  _backOnRoad() {
    this.strayed = false;
    this.ctx.map.setReference(null);
  }

  /**
   * No new route to be had. That is said once; the old one stays, with a line to it, and goes on as soon as
   * they are back on it.
   */
  _stray() {
    if (this.strayed) return;
    this.strayed = true;
    this._notice(t('No internet, so Disha can’t find a new way. The dotted line leads back to your route.'), 0);
    if (this.session.english) this.voice.speak('You have left the route, and there is no internet to find a new one. Go back to your route.');
  }

  async _reroute(fix) {
    // Without internet a new route is only found inside the maps saved on this phone.
    if (this.ctx.net.offline && !this.ctx.phoneRoutes.covers([fix, ...this.wps.slice(1 + this._passedWaypoints())], this.mode)) { this._stray(); return; }
    if (this.strayed && this.ctx.net.offline && Date.now() - this.lastReroute < 30000) return; // (the phone found none a moment ago)
    if (this.rerouting || Date.now() - this.lastReroute < CONFIG.nav.rerouteMinGapMs) return;
    this.rerouting = true;
    this.lastReroute = Date.now();
    if (!this.strayed) { this._notice(t('Rerouting…'), 0); this.voice.speak('Rerouting.'); }
    const passed = this._passedWaypoints();
    const rest = this.wps.slice(1 + passed);
    const o = this.ctx.settings();
    const ask = (waypoints, exclude = []) => fetchRoutes({
      waypoints, mode: this.mode,
      options: { avoidTolls: o.avoidTolls, avoidHighways: o.avoidHighways, avoidFerries: o.avoidFerries, avoidHills: o.avoidHills },
      lang: o.voiceLang, alternatives: false, exclude,
    });
    // Leave in the direction of travel when it is clear, so the new route goes forward.
    const moving = Number.isFinite(fix.heading) && Number.isFinite(fix.speed) && fix.speed > 3;
    const start = moving ? { lat: fix.lat, lon: fix.lon, heading: fix.heading } : { lat: fix.lat, lon: fix.lon };
    try {
      // Keep to the chosen roads (only the parts still ahead, only going forward) and stay off the
      // avoided ones. If that cannot be done, take the usual way and say so.
      const along = this.state ? this.state.along : 0;
      const { route: r, lost, kept: keptRoad } = await rerouteWithChoices({
        start, route: this.route, along,
        rest: rest.map((w) => ({ lat: w.lat, lon: w.lon })),
        restAt: stopAlongs(this.route).slice(1 + passed),
        keeps: this.keeps, avoids: this.avoids,
        ask: async (waypoints, exclude) => (await ask(waypoints, exclude)).routes[0],
      });
      if (!this.active) return;
      // routing.js never returns a route for another way of travelling; this is the last line of defence.
      if (r.mode !== this.mode) throw new Error('mode changed');
      if (this.strayed) this._backOnRoad();
      this._switchTo(r, rest, fix);
      this.liveDue = true;
      // Never drop a setting or a chosen road without saying so.
      const english = this.session.english;
      if (r.dropped && r.dropped.length) {
        this._notice(t('New route found. Backup routing can’t apply: {settings}.', { settings: settingNames(r.dropped) }), 9000);
        if (english) this.voice.speak('New route found. Some of your route settings could not be applied.');
      } else if (lost === 'back') {
        this._notice(t('New route found. Getting back to your road would mean turning back, so this one doesn’t use it.'), 8000);
        if (english) this.voice.speak('New route found. It no longer uses your road.');
      } else if (lost === 'keep') {
        this._notice(t('New route found. It couldn’t keep to your road from here.'), 8000);
        if (english) this.voice.speak('New route found. It no longer uses your road.');
      } else if (lost === 'avoid') {
        this._notice(t('New route found. From here it can’t stay off the road you chose to avoid.'), 8000);
        if (english) this.voice.speak('New route found. It uses the road you chose to avoid.');
      } else if (keptRoad) {
        this._notice(t('New route found. It keeps to your road.'), 4000);
      } else if (this.chosen && !this.keeps.length) {
        this._notice(t('New route found. It may not use the road you chose.'), 7000);
        if (english) this.voice.speak('New route found. It may not use the road you chose.');
      } else if (r.provider === 'phone' && this.ctx.net.offline) this._notice(t('New route found, without internet'), 4000);
      else this._notice(t('New route found'), 2500);
      if (lost === 'keep' || lost === 'back') this.keeps = [];
      this.chosen = false;
      this._onFix(fix);
    } catch (e) {
      if (!this.active) return;
      if (e.kind === 'notsaved' || e.kind === 'nophoneroute') { this._stray(); this._onFix(fix); return; }
      this._notice(t("Can't find a new route right now. Retrying…"), 4000);
      this.ctx.net.check(); // (if it is the internet, say that next time)
      this.lastReroute = Date.now() - CONFIG.nav.rerouteMinGapMs + 5000; // try again in ~5 s
    } finally {
      this.rerouting = false;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // arrival, mute, simulation, wake lock

  _arrive() {
    this.arrived = true;
    this.follow = false;
    const a = this.ui.arrive;
    a.hidden = false;
    // In a vehicle, arriving is often the start of looking for somewhere to leave it.
    const extras = canPark(this.mode)
      ? h('div', { class: 'arrive-extra' },
        h('button', { type: 'button', class: 'btn', onClick: () => this.parkedHere() }, ic('parking', { size: 20 }), t('I’ve parked here')),
        h('button', { type: 'button', class: 'btn', onClick: () => this.findParking() }, ic('search', { size: 20 }), t('Find parking nearby')))
      : null;
    // The route ends at the nearest road point; when the place itself is well away, say so.
    const gap = this.session.endGap;
    const far = gap > CONFIG.nav.nearestRoadMeters
      ? h('p', { class: 'arrive-gap' }, t('This is the nearest road point. Your destination is about {distance} away.', { distance: fmtDistance(gap, this.units) }))
      : null;
    // (replaceChildren would write a missing part as the word "null", so leave those out)
    a.replaceChildren(...[
      h('div', { class: 'badge' }, ic('flag', { size: 28 })),
      h('h3', null, t('You have arrived')),
      h('p', null, this._destName()),
      far,
      extras,
      h('button', { type: 'button', class: 'btn primary', style: { width: '100%' }, onClick: () => this.end() }, t('Done')),
    ].filter(Boolean));
    if (!this.simulate) this.ctx.loc.watch({ high: false });
    clearInterval(this.timer);
    this.ctx.map.ease({ pitch: 0, duration: 800 });
  }

  /** Send your arrival time and destination to someone. A snapshot, not live tracking. */
  async shareEta() {
    if (!this.active || this.arrived) return;
    const last = this.wps[this.wps.length - 1];
    const seconds = this.state ? this.state.remainingTime : this.route.duration;
    const text = etaMessage({ name: last && (placeName(last.name) || last.address), seconds });
    const url = last && Number.isFinite(+last.lat) && Number.isFinite(+last.lon) ? placeLink(last) : '';
    await shareLink({ title: t('My arrival time'), text, url, withText: true });
  }

  /** "I've parked here": remember where the car is, then finish the trip. */
  async parkedHere() {
    const last = this.wps[this.wps.length - 1];
    // A preview drive is not really anywhere, so the destination stands in for the car.
    const ok = this.simulate && last
      ? this.ctx.parkHere({ lat: last.lat, lon: last.lon, address: last.address || '' })
      : await this.ctx.saveParking();
    if (ok) this.end();
  }

  /** t("Find parking nearby"): finish the trip and look around the destination. */
  async findParking() {
    const last = this.wps[this.wps.length - 1];
    await this.end();
    if (last) this.ctx.findParkingNear({ lat: last.lat, lon: last.lon });
  }

  toggleMute() {
    this.voice.enabled = !this.voice.enabled;
    setSetting('voice', this.voice.enabled);
    if (!this.voice.enabled) this.voice.cancel();
    this._muteIcon();
    toast(this.voice.enabled ? t('Voice guidance on') : t('Voice guidance muted'), { ms: 1800 });
  }

  _muteIcon() {
    const b = this.ui.mute;
    b.replaceChildren(ic(this.voice.enabled ? 'volume' : 'volume-off', { size: 22 }));
    b.setAttribute('aria-label', this.voice.enabled ? t('Mute voice') : t('Unmute voice'));
  }

  setSimSpeed(m) {
    this.simSpeed = m;
    this._setSimButtons(m);
  }

  _setSimButtons(m) { this.simButtons.forEach((b, i) => b.classList.toggle('on', [1, 2, 4, 8][i] === m)); }

  /** Call a function of the Android app's bridge if this build of the app has it. */
  _app(name, ...args) {
    try {
      const app = window.DishaAndroid;
      if (app && typeof app[name] === 'function') app[name](...args);
    } catch { /* the app is optional */ }
  }

  async _wake() {
    try {
      const app = window.DishaAndroid;
      if (app && typeof app.keepAwake === 'function') { app.keepAwake(!!this.ctx.settings().keepAwake); return; }
      if (!this.ctx.settings().keepAwake || !navigator.wakeLock) return;
      if (this.lock && !this.lock.released) return;
      this.lock = await navigator.wakeLock.request('screen');
    } catch { /* not allowed right now */ }
  }

  _release() {
    try { if (window.DishaAndroid && typeof window.DishaAndroid.keepAwake === 'function') window.DishaAndroid.keepAwake(false); } catch { /* ignore */ }
    try { this.lock?.release(); } catch { /* ignore */ }
    this.lock = null;
  }
}
