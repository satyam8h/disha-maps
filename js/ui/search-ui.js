// The search box and its suggestions. Opens as an overlay (so Back closes it), shows recents and
// shortcuts when empty, live suggestions while typing, and can also be used to pick a point for
// directions ("choose starting point") or for Home and Work.

import { h, ic, clear } from './dom.js';
import { suggest, parseCoordinates, parsePlusCode, searchText } from '../search.js';
import { decodeDigipin, formatDigipin } from '../digipin.js';
import { matchCategory, CATEGORIES, GROUP_COLORS, isNearMeQuery } from '../kinds.js';
import { getRecents, getHome, getWork, getSavedPlaces } from '../storage.js';
import { fmtDistance } from '../format.js';
import { haversine, formatCoord } from '../geo.js';
import { isAbort, debounce } from '../net.js';
import { kindBadge, iconBadge } from './parts.js';
import { pinId } from '../storage.js';
import { icon } from './icons.js';
import { VoiceSearch, recognitionLang, voiceErrorMessage } from '../voicesearch.js';
import { t, placeName, language } from '../i18n.js';

export class SearchUI {
  constructor(ctx) {
    this.ctx = ctx;
    this.input = document.getElementById('q');
    this.host = document.getElementById('suggest');
    this.clearBtn = document.getElementById('sb-clear');
    this.micBtn = document.getElementById('sb-mic');
    this.menuBtn = document.getElementById('sb-menu');
    this.dirBtn = document.getElementById('sb-dir');
    this.open = false;
    this.mode = null;        // null (normal) or { title, allowMe, allowMap, onPick }
    this.items = [];
    this.index = -1;
    this.ctl = null;
    this.seq = 0;
    this.closing = false;

    this.menuBtn.innerHTML = icon('menu', { size: 22 });
    this.clearBtn.innerHTML = icon('close', { size: 20 });
    this.dirBtn.innerHTML = icon('directions', { size: 24 });

    // Speaking a search: only when this device can listen (the Android app, or a browser that can).
    this.voice = new VoiceSearch();
    if (this.voice.kind) {
      this.micBtn.innerHTML = icon('mic', { size: 22 });
      this.micBtn.addEventListener('click', () => this.listen());
    }

    const debounced = debounce(() => this.refresh(), 230);
    this.input.addEventListener('focus', () => this.show());
    this.input.addEventListener('input', () => { this.syncClear(); this.index = -1; this.renderQuick(); debounced(); });
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.clearBtn.addEventListener('click', () => {
      this.input.value = '';
      this.syncClear();
      if (!this.open) { ctx.router.home(); return; }
      this.input.focus();
      this.refresh();
    });
    this.menuBtn.addEventListener('click', () => {
      if (this.open) this.close();
      else ctx.router.open('settings');
    });
    this.dirBtn.addEventListener('click', () => {
      if (this.open) this.close().then(() => ctx.directionsTo(null));
      else ctx.directionsTo(null);
    });
    this.syncClear();
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !this.open && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { e.preventDefault(); this.input.focus(); }
    });
  }

  // ---- public ----

  /** Show a place name in the box (e.g. when a place is selected). */
  setText(text) { this.input.value = text || ''; this.syncClear(); }

  /** Use the box to pick a point for something else. */
  pick(mode) {
    this.mode = mode;
    this.input.value = '';
    this.syncClear();
    this.input.placeholder = mode.title;
    this.show();          // first: the box may be tucked away (directions screen) and cannot take focus until shown
    this.input.focus();
  }

  show() {
    if (this.open) return;
    this.open = true;
    // The directions screen tucks the search bar away; the box has to be on screen to type in.
    this.hidTop = this.ctx.topVisible === false;
    if (this.hidTop) this.ctx.setTopVisible(true);
    this.host.hidden = false;
    this.ctx.router.overlay('suggest', () => this.afterClose());
    this.menuBtn.innerHTML = icon('back', { size: 22 });
    this.menuBtn.setAttribute('aria-label', t('Back'));
    document.getElementById('top').classList.add('searching');
    this.renderQuick();
    this.refresh();
    if (this.ctx.net.offline) this.ctx.phone.warm();
  }

  close() {
    if (!this.open) return Promise.resolve();
    return this.ctx.router.closeOverlay('suggest');
  }

  /** Runs when the overlay's history entry is gone (Back pressed or close() finished). */
  afterClose() {
    this.open = false;
    this.ctl?.abort();
    this.host.hidden = true;
    clear(this.host);
    this.mode = null;
    this.input.placeholder = t('Search Disha');
    this.input.blur();
    this.menuBtn.innerHTML = icon('menu', { size: 22 });
    this.menuBtn.setAttribute('aria-label', t('Menu'));
    document.getElementById('top').classList.remove('searching');
    if (this.hidTop) {
      this.hidTop = false;
      if (this.ctx.router.viewName === 'directions') this.ctx.setTopVisible(false);
    }
    this.ctx.onSearchClosed?.();
  }

  /** The X shows when there is text to clear; otherwise the mic (if this device can listen) takes its place. */
  syncClear() {
    const has = !!this.input.value;
    this.clearBtn.hidden = !has;
    this.micBtn.hidden = !this.voice.kind || (has && !this.voice.listening);
  }

  placeholderText() { return this.mode ? this.mode.title : t('Search Disha'); }

  /** Tap the mic: listen, then search for what was said. Tapping again while listening finishes early. */
  listen() {
    if (this.voice.listening) { this.voice.stop(); return; }
    const ctx = this.ctx;
    this.voice.start({
      // Someone using the app in Hindi is most likely to speak Hindi to it.
      lang: recognitionLang(language() === 'hi' ? 'hi-IN' : ctx.settings().voiceLang, navigator.language),
      prompt: t('Search Disha'),
      onState: (on) => {
        this.micBtn.classList.toggle('listening', on);
        this.micBtn.setAttribute('aria-pressed', String(on));
        this.micBtn.setAttribute('aria-label', on ? t('Stop listening') : t('Search by voice'));
        this.input.placeholder = on ? t('Listening…') : this.placeholderText();
        this.syncClear();
      },
      onInterim: (text) => { this.input.placeholder = text; },
      onResult: (text) => this.heard(text),
      onError: (code) => { const m = voiceErrorMessage(code); if (m) ctx.toast(m); },
    });
  }

  /** What the person said: search for it, or (when picking a point) offer it as suggestions. */
  heard(text) {
    if (this.open || this.mode) {
      this.input.value = text;
      this.syncClear();
      this.index = -1;
      this.renderQuick();
      if (this.mode) this.refresh();   // choosing a point: let the person pick from the list
      else this.submit();
      return;
    }
    const cat = matchCategory(text);
    if (cat) { this.ctx.openCategory(cat); return; }
    this.ctx.openSearchResults(text);
  }

  // ---- rendering ----

  get center() {
    const f = this.ctx.loc.last;
    const v = this.ctx.map.view();
    return f ? { lat: f.lat, lon: f.lon } : { lat: v.center[1], lon: v.center[0] };
  }

  row({ badge, title, sub, end, onClick, strong }) {
    return h('button', { type: 'button', class: 'item', role: 'option', onClick },
      badge,
      h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, title), sub ? h('div', { class: 'item-sub' }, sub) : null),
      end ? h('span', { class: 'item-end' }, end) : null);
  }

  pickPlace(place) {
    const mode = this.mode;
    this.close().then(() => {
      if (mode) mode.onPick(place);
      else this.ctx.openPlace(place, { remember: true });
    });
  }

  /** Rows that do not need the network: shortcuts, categories, coordinates, recents. */
  quickItems() {
    const q = this.input.value.trim();
    const items = [];
    const mode = this.mode;
    const units = this.ctx.settings().units;

    if (mode?.allowMe && !q) {
      items.push({ key: 'me', node: this.row({ badge: iconBadge('locate-fill', { soft: true }), title: t('Your location'), sub: t('Use where you are now'), onClick: () => this.useMe() }) });
    }
    if (mode?.allowMap && !q) {
      items.push({ key: 'map', node: this.row({ badge: iconBadge('crosshair', { soft: true }), title: t('Choose on map'), sub: t('Tap a spot on the map'), onClick: () => this.chooseOnMap() }) });
    }
    if (!q) {
      const home = getHome(), work = getWork();
      if (!mode || mode.allowSaved !== false) {
        if (home) items.push({ key: 'home', node: this.row({ badge: iconBadge('home'), title: t('Home'), sub: home.name || home.address, onClick: () => this.pickPlace({ ...home, name: home.name || 'Home' }) }) });
        if (work) items.push({ key: 'work', node: this.row({ badge: iconBadge('work'), title: t('Work'), sub: work.name || work.address, onClick: () => this.pickPlace({ ...work, name: work.name || 'Work' }) }) });
      }
      const recents = getRecents().slice(0, 6);
      for (const p of recents) items.push({ key: `r:${p.id}`, node: this.row({ badge: iconBadge('history'), title: placeName(p.name) || (p.label ? t(p.label) : ''), sub: [p.label ? t(p.label) : '', p.address].filter(Boolean).join(' · '), onClick: () => this.pickPlace(p) }) });
      return items;
    }

    // typed: coordinates, plus codes, DIGIPINs, categories, saved places
    const pin = decodeDigipin(q);
    const coords = parseCoordinates(q) || parsePlusCode(q) || pin;
    if (coords) {
      items.push({ key: 'coords', node: this.row({ badge: iconBadge('mappin'), title: coords === pin ? formatDigipin(pin.code) : formatCoord(coords.lat, coords.lon), sub: coords === pin ? t('Go to this DIGIPIN') : t('Go to these coordinates'), onClick: () => this.pickPlace({ id: pinId(coords.lat, coords.lon), name: 'Dropped pin', address: '', lat: coords.lat, lon: coords.lon, kind: 'generic', label: 'Dropped pin', isPin: true, source: 'pin' }) }) });
    }
    const cat = !mode ? matchCategory(q) : null;
    if (cat) {
      items.push({ key: `cat:${cat.id}`, node: this.row({ badge: h('span', { class: 'badge colored', style: { background: GROUP_COLORS[cat.group] } }, ic(cat.icon, { size: 20 })), title: t(cat.label), sub: isNearMeQuery(q) ? t('Search near you') : t('Search nearby'), onClick: () => this.runCategory(cat) }) });
    }
    const ql = q.toLowerCase();
    const saved = getSavedPlaces().filter((p) => p.name && p.name.toLowerCase().includes(ql)).slice(0, 3);
    for (const p of saved) items.push({ key: `s:${p.id}`, node: this.row({ badge: iconBadge('star-fill'), title: p.name, sub: [t('Saved'), p.address].filter(Boolean).join(' · '), onClick: () => this.pickPlace(p) }) });
    return items;
  }

  renderQuick() {
    if (!this.open) return;
    this.quick = this.quickItems();
    this.draw();
  }

  draw() {
    clear(this.host);
    const wrap = h('div', { class: 'list', role: 'listbox' });
    const all = [...this.quick, ...(this.remote || [])];
    this.items = all;
    all.forEach((it, i) => { it.node.classList.toggle('kbd', i === this.index); wrap.append(it.node); });
    const q = this.input.value.trim();
    if (q && !this.mode) {
      wrap.append(this.row({ badge: iconBadge('search'), title: t('Search for “{q}”', { q }), sub: t('See all results on the map'), onClick: () => this.submit() }));
    }
    if (this.status) wrap.append(h('div', { class: 'suggest-hint' }, this.status));
    this.host.append(wrap);
    if (!q && !this.mode) {
      // First thing people see in an empty box: what they can look for nearby.
      const cats = h('div', { class: 'cats' });
      for (const c of CATEGORIES.slice(0, 12)) {
        cats.append(h('button', { type: 'button', onClick: () => this.runCategory(c) },
          h('span', { class: 'badge colored lg', style: { background: GROUP_COLORS[c.group] } }, ic(c.icon, { size: 24 })), h('span', null, t(c.label))));
      }
      this.host.append(h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', null, t('Explore nearby'))), cats));
    } else if (!q && !all.length) {
      this.host.append(h('div', { class: 'suggest-hint' }, t('Type a place or address, coordinates, a Plus Code or a DIGIPIN.')));
    }
  }

  async refresh() {
    if (!this.open) return;
    const q = this.input.value.trim();
    this.ctl?.abort();
    this.remote = [];
    this.status = '';
    if (q.length < 2) { this.draw(); return; }
    const my = ++this.seq;
    this.ctl = new AbortController();
    const c = this.center;
    this.status = t('Searching…');
    this.draw();
    try {
      const places = await suggest(q, { lat: c.lat, lon: c.lon, signal: this.ctl.signal });
      if (my !== this.seq) return;
      const units = this.ctx.settings().units;
      this.remote = places.map((p) => ({
        key: p.id,
        place: p,
        node: this.row({
          badge: kindBadge(p.kind),
          title: p.name || (p.label ? t(p.label) : ''),
          sub: [p.label && p.kind !== 'house' && p.kind !== 'street' ? t(p.label) : '', p.address].filter(Boolean).join(' · '),
          end: fmtDistance(haversine(c.lat, c.lon, p.lat, p.lon), units),
          onClick: () => this.pickPlace(p),
        }),
      }));
      this.status = places.saved ? (places.length ? (this.ctx.net.offline ? t('No internet: these are from the maps saved on your phone.') : t('These are from the maps saved on your phone.')) : t('No internet, and it isn’t in the maps saved on your phone.')) : places.length || this.quick.length ? '' : t('No matches. Try different words, or press Enter to search everywhere.');
      this.draw();
    } catch (e) {
      if (isAbort(e) || my !== this.seq) return;
      this.status = this.quick.length ? '' : t("Can't reach the search service. Check your connection.");
      this.draw();
    }
  }

  // ---- actions ----

  onKey(e) {
    if (e.key === 'Escape') { this.close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!this.items.length) return;
      e.preventDefault();
      const n = this.items.length;
      this.index = e.key === 'ArrowDown' ? (this.index + 1) % n : (this.index - 1 + n) % n;
      this.items.forEach((it, i) => it.node.classList.toggle('kbd', i === this.index));
      this.items[this.index].node.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (this.index >= 0 && this.items[this.index]) this.items[this.index].node.click();
      else this.submit();
    }
  }

  /** Enter: full search. In pick mode, take the first suggestion. */
  async submit() {
    const q = this.input.value.trim();
    if (!q) return;
    const coords = parseCoordinates(q) || parsePlusCode(q) || decodeDigipin(q);
    if (coords && this.quick[0]?.key === 'coords') { this.quick[0].node.click(); return; }
    const cat = !this.mode ? matchCategory(q) : null;
    if (cat) { this.runCategory(cat); return; }
    if (this.mode) {
      const first = this.remote?.[0];
      if (first) first.node.click();
      return;
    }
    this.close().then(() => this.ctx.openSearchResults(q));
  }

  runCategory(cat) {
    this.close().then(() => this.ctx.openCategory(cat));
  }

  async useMe() {
    const mode = this.mode;
    try {
      const f = await this.ctx.loc.once();
      this.close().then(() => mode.onPick({ isMe: true, name: 'Your location', lat: f.lat, lon: f.lon, kind: 'generic' }));
    } catch {
      this.ctx.toast(t('Could not get your location. Check that location access is allowed for this site.'));
    }
  }

  chooseOnMap() {
    const mode = this.mode;
    this.close().then(() => this.ctx.pickOnMap({ title: mode.title, onPick: mode.onPick }));
  }
}
