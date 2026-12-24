// A list of places that match a category ("Petrol pumps") or a typed search ("biryani in Pune").
// Pins for every result appear on the map; “Search this area” re-runs a category search after
// the map has been moved.

import { h, ic, button, toast } from '../dom.js';
import { searchText } from '../../search.js';
import { searchCategory } from '../../nearby.js';
import { hiddenPlaces, on } from '../../storage.js';
import { isAbort } from '../../net.js';
import { haversine } from '../../geo.js';
import { viewHead, placeRow, skeletonRows, emptyState } from '../parts.js';
import { GROUP_COLORS } from '../../kinds.js';
import { fmtDistance } from '../../format.js';
import { t, tn } from '../../i18n.js';

export default function results(ctx, params) {
  const el = h('div', { class: 'view' });
  const units = ctx.settings().units;
  const cat = params.category || null;
  let places = params.places || null;
  let center = params.center;           // [lon, lat] the search was run around
  let anchor = params.anchor || null;   // middle of the map once the results were brought into view
  let settling = false;
  let onlyOpen = !!params.onlyOpen;
  let ctl = null;
  let activeId = null;
  let areaBtn = null;
  const unsubs = [];

  const listEl = h('div', { class: 'list' });
  const body = h('div');
  const head = viewHead({
    title: cat ? t(params.title) : params.title,
    sub: '',
    onBack: () => ctx.router.back(),
    onClose: () => ctx.router.home(),
  });
  const subEl = head.querySelector('.view-sub');
  const filters = h('div', { class: 'opt-row' });
  el.append(head, filters, body);

  function userPos() { return ctx.loc.last || null; }

  function visible() { return places ? places.filter((p) => !hiddenPlaces().has(p.id) && (!onlyOpen || (p.hours && p.hours.state === 'open'))) : []; }

  function renderFilters() {
    filters.replaceChildren();
    if (!cat || !places || !places.some((p) => p.hours)) return;
    filters.append(h('button', { type: 'button', class: `pill${onlyOpen ? ' on' : ''}`, onClick: () => { onlyOpen = !onlyOpen; params.onlyOpen = onlyOpen; renderFilters(); renderList(); showPins(); } },
      ic('clock', { size: 18 }), h('span', null, t('Open now'))));
  }

  function renderList() {
    const list = visible();
    body.replaceChildren();
    if (!places) { body.append(skeletonRows(5)); subEl.textContent = t('Searching…'); return; }
    const total = places.filter((p) => !hiddenPlaces().has(p.id)).length;
    const saved = params.saved && total ? [t('from the map on your phone')] : [];
    subEl.textContent = total ? [(onlyOpen ? tn(list.length, '{n} place open now', '{n} places open now') : tn(list.length, '{n} place', '{n} places')), ...saved].join(' · ') : '';
    if (!list.length) {
      body.append(emptyState('search', onlyOpen && total ? t('Nothing is open right now') : t('No matches here'),
        onlyOpen && total ? t('Turn off “Open now” to see all places.') : (params.saved ? t('No internet, and it isn’t in the maps saved on your phone.') : cat ? t('Nothing is mapped within {distance}. Move the map to search somewhere else.', { distance: fmtDistance(params.radius || 0, units) }) : t('Try different words, or check the spelling.'))));
      return;
    }
    listEl.replaceChildren();
    const from = userPos();
    for (const p of list) {
      const dist = from ? haversine(from.lat, from.lon, p.lat, p.lon) : p.distance;
      listEl.append(placeRow({ ...p, distance: dist }, { units, active: p.id === activeId, onClick: () => open(p) }));
    }
    body.append(listEl);
  }

  function showPins() {
    ctx.showResults(visible());
    ctx.map.setActiveResult(activeId);
  }

  function open(p) {
    activeId = p.id;
    ctx.openPlace(p, { fromResults: true });
  }

  function fail(e, retry) {
    const outside = ctx.net.offline && ctx.phone.any && cat;
    body.replaceChildren(emptyState('warn', t("Couldn't load places"),
      outside ? t('No internet, and the map around here isn’t saved on your phone.') : e?.why === 'offline' ? t('Disha could not get through. Check your internet connection and try again.')
        : e?.why === 'busy' ? t('Your internet works, but the places service is not answering. Try again in a few minutes.')
          : t('The map data service is busy or offline. Check your connection and try again.'),
      h('button', { type: 'button', class: 'btn primary', onClick: retry }, t('Try again'))));
    subEl.textContent = '';
    if (e) console.warn(e);
  }

  async function run() {
    ctl?.abort();
    ctl = new AbortController();
    places = null;
    renderList();
    const v = ctx.map.view();
    try {
      if (cat) {
        center = center || v.center;
        anchor = params.anchor = null;
        ({ places, radius: params.radius, saved: params.saved = false } = await searchCategory(cat, { center, reach: params.reach, signal: ctl.signal }));
      } else {
        const at = userPos() ? [userPos().lon, userPos().lat] : v.center;
        center = at;
        places = await searchText(params.query, { lat: at[1], lon: at[0], signal: ctl.signal });
        params.saved = !!places.saved;
      }
      params.places = places;
      params.center = center;
      ctx.searchedFrom = cat ? center : null;
      renderFilters();
      renderList();
      showPins();
      const [w, s, e, n] = v.bbox;
      const inView = places.some((p) => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n);
      if (places.length && !(params.noFit && inView)) {
        const pts = places.slice(0, 25).map((p) => [p.lon, p.lat]);
        if (params.radius > 10000) pts.push(center); // far away: show from where
        settling = true;
        ctx.map.fitCoords(pts, { maxZoom: 16, padding: ctx.map.padding({ top: 20, bottom: 20, left: 24, right: 24 }) });
      }
    } catch (e) {
      if (isAbort(e)) return;
      await ctx.net.check();
      fail(e, run);
    }
  }

  // “Search this area” after the map has moved far from where the search ran
  function watchMoves() {
    if (!cat) return;
    unsubs.push(ctx.map.on('userinteract', () => { ctx.searchedFrom = null; }));
    unsubs.push(ctx.map.on('moveend', (v) => {
      if (!center || !places) return;
      if (settling) { settling = false; anchor = params.anchor = v.center; }
      const from = anchor || center;
      const moved = haversine(from[1], from[0], v.center[1], v.center[0]);
      const span = haversine(v.bbox[1], v.bbox[0], v.bbox[3], v.bbox[2]) / 2.8;
      const far = moved > Math.max(250, span * 0.45);
      if (far && !areaBtn) {
        areaBtn = h('button', { type: 'button', class: 'search-area', onClick: () => { removeArea(); params.center = null; center = null; params.noFit = true; run(); } }, ic('search', { size: 18 }), h('span', null, t('Search this area')));
        document.getElementById('app').append(areaBtn);
      } else if (!far) removeArea();
    }));
  }
  function removeArea() { areaBtn?.remove(); areaBtn = null; }

  unsubs.push(on('here', () => { if (places) { renderList(); showPins(); } })); // one was hidden, or is back
  unsubs.push(ctx.map.on('result', (p) => {
    activeId = p.id;
    open(p);
  }));

  if (places) { renderFilters(); renderList(); showPins(); }
  else run();
  watchMoves();

  return {
    el, snap: 'half', peek: 150, categoryId: cat ? cat.id : null,
    dispose() { ctl?.abort(); removeArea(); unsubs.forEach((u) => u()); },
  };
}
