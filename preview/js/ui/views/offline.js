// The screens of offline maps: what is saved on this phone, India's cities to save, and choosing an area on
// the map. Trips are saved from the directions screen, with the same saveMap(). The downloads themselves are
// in js/offline.js.

import { h, ic, button, toast, openModal, closeModal, confirmDialog, promptDialog, frameThrottle } from '../dom.js';
import { viewHead, iconBadge } from '../parts.js';
import { Sizes, RULES, blockBox, boxTiles, countTiles } from '../../offline.js';
import { getJSON } from '../../net.js';
import { haversine } from '../../geo.js';
import { MAIN_BYTES } from '../../mainfile.js';
import { t, tn, language, formatLocale, placeName } from '../../i18n.js';

const OLD_DAYS = 120; // after this long a map is worth renewing
const START_ZOOM = 11; // choosing an area begins no closer than this: a town and its surroundings

// ---------------------------------------------------------------------------------------------
// words

const megabytes = (mb) => t('{n} MB', { n: Math.max(1, Math.round(mb)) });
export const percent = (maps, m) => Math.floor(100 * maps.share(m));

/** What a saved map is called. */
export function mapName(m) {
  const name = (language() === 'hi' && m.hi) || placeName(m.name) || '';
  if (m.kind === 'trip') return m.from ? t('{from} to {to}', { from: placeName(m.from), to: name || t('destination') }) : t('Trip to {name}', { name: name || t('destination') });
  if (!name) return t('Area on the map');
  return m.near ? t('Near {name}', { name }) : name;
}

/** All of it in a few words, for the rows that lead here. */
export function summary(maps) {
  const busy = maps.find(maps.current);
  if (busy) return t('Saving {name}: {n}%', { name: mapName(busy), n: percent(maps, busy) });
  const there = maps.maps.filter((m) => m.store);
  if (!there.length) return t('Save your city or a trip, for when there is no internet');
  return `${tn(there.length, '{n} map saved', '{n} maps saved')} · ${megabytes(there.reduce((sum, m) => sum + (m.bytes || 0), 0) / 1e6)}`;
}

/** The state of one map, under its name. */
function say(maps, m) {
  const { job } = m, n = percent(maps, m);
  if (job && maps.current === m.id) return m.store ? t('Updating: {n}%', { n }) : m.mb ? t('Saving: {n}% of about {mb}', { n, mb: megabytes(m.mb) }) : t('Saving: {n}%', { n });
  if (job?.go) return t('Waiting for its turn');
  if (job) {
    return {
      net: t('Stopped at {n}%: no internet. It goes on when the internet is back.', { n }),
      cell: t('Stopped at {n}%, because you began on Wi-Fi. Tap to go on with mobile data.', { n }),
      full: t('Stopped at {n}%: your phone is almost full. Free up some space, then tap to go on.', { n }),
      busy: t('Stopped at {n}%: the map service isn’t answering. Wait a little, then tap to try again.', { n }),
      part: t('{n}% is saved. A long trip comes in two downloads: tap for the second one.', { n }),
    }[job.why] || t('Paused at {n}%. Tap to go on.', { n });
  }
  if (!m.store) return t('Your phone deleted this map to free up space. Tap to save it again.');
  let date = '';
  try { date = new Date(m.at).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short' }); } catch { date = ''; }
  const bits = [megabytes((m.bytes || 0) / 1e6), date ? t('saved {date}', { date }) : ''];
  if (Date.now() - m.at > OLD_DAYS * 86400000) bits.push(t('worth updating'));
  return bits.filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------------------------
// the lists that come with the app (made by tools/offline)

const files = {};
const file = (name) => (files[name] ||= getJSON(`offline/${name}.json`, { timeout: 20000 }).catch(async (e) => {
  const kept = await globalThis.caches?.match(new URL(`offline/${name}.json`, document.baseURI).href).catch(() => null); // (it comes with the main roads)
  if (kept) return kept.json();
  files[name] = null;
  throw e;
}));
export const loadSizes = async () => (files.table ||= new Sizes(await file('sizes')));

async function loadCities() {
  const { states, cities } = await file('cities');
  return files.cityList ||= cities.map(([name, hi, state, x, y, w, high, mb, also = '']) => {
    const box = blockBox(x, y, w, high);
    return { key: `city:${name}:${state < 0 ? '' : states[state][0]}`, name, hi, state: state < 0 ? null : states[state], box, lon: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2, mb, words: [name, hi, ...also.split(' ')].filter(Boolean).map(plain) };
  });
}

/** For comparing what someone types: no accents, and the ways to write a nasal in Hindi are one. */
const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u093c]/g, '').replace(/\u0901/g, '\u0902').trim();
export function findCities(cities, text) {
  const q = plain(text);
  if (!q) return [];
  const starts = cities.filter((c) => c.words.some((w) => w.startsWith(q)));
  return [...starts, ...(q.length > 2 ? cities.filter((c) => !starts.includes(c) && (c.words.some((w) => w.includes(q)) || (c.state && c.state.some((s) => plain(s).startsWith(q))))) : [])];
}

/** India's towns as places for the search box, for trips over the main roads. */
export async function townPlaces(text, { lat, lon } = {}) {
  const q = plain(text), found = findCities((await loadCities()).filter((c) => c.state), text), hindi = language() === 'hi';
  return found.slice(0, 5).map((c) => {
    const i = hindi && c.hi ? 1 : 0;
    return {
      id: `m:${c.lon.toFixed(5)},${c.lat.toFixed(5)}`, name: i ? c.hi : c.name, address: c.state[i] || c.state[0], lat: c.lat, lon: c.lon, kind: 'city', label: 'City',
      osmType: null, osmId: null, extent: null, source: 'phone', exact: q.length > 2 && c.words.some((w) => w === q || (q.length > 3 && w.startsWith(q))),
      ...(Number.isFinite(lat) ? { distance: haversine(lat, lon, c.lat, c.lon) } : null),
    };
  });
}

const far = (c, [lon, lat]) => haversine(lat, lon, c.lat, c.lon);
const nearest = (cities, at, within = Infinity) => cities.filter((c) => far(c, at) < within).sort((a, b) => far(a, at) - far(b, at));

/** A name for an area: the largest city in it, or the nearest one. */
function nameFor(cities, [w, s, e, n]) {
  const inside = cities.find((c) => c.state && c.lon > w && c.lon < e && c.lat > s && c.lat < n); // (the list begins with the largest)
  const c = inside || nearest(cities.filter((x) => x.state), [(w + e) / 2, (s + n) / 2], 80000)[0];
  return c ? { name: c.name, hi: c.hi, near: !inside } : { name: '' };
}

/** What to call a stop of a trip that is only a spot on the map: its street, or the town there. */
export async function nameStop({ name, address, isPin, lat, lon }) {
  if (name && !isPin) return name;
  const street = String(address || '').split(',').slice(0, 2).join(',').trim();
  if (street) return street;
  const town = await loadCities().then((cities) => nearest(cities.filter((c) => c.state), [lon, lat], 25000)[0], () => null);
  return town ? town.name : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

// ---------------------------------------------------------------------------------------------

/** Starts saving, unless that cannot work now. @returns the map's id, or null */
export async function saveMap(ctx, what) {
  if (ctx.net.offline && !(await ctx.net.check())) { toast(t('No internet right now. Connect to save a map.')); return null; }
  try {
    const { storage } = navigator;
    await storage?.persist?.(); // (asks the browser not to delete it; it decides by itself)
    const { quota = 0, usage = 0 } = await storage?.estimate?.() || {};
    if (quota && quota - usage < (what.mb || 10) * 2.5e6) throw new Error('No room');
    return await ctx.offline.save(what);
  } catch (e) { console.warn(e); toast(t('There isn’t enough space on this phone to save this map.'), { ms: 6000 }); return null; }
}

/** Can this copy of Disha keep maps? A phone that cannot draw streets has no use for them either. */
export const canSave = (ctx) => ctx.offline.able && 'serviceWorker' in navigator && !ctx.map.plain;

export default function offlineView(ctx) {
  const maps = ctx.offline;
  const el = h('div', { class: 'view' });
  const mine = h('div'), india = h('div'), more = h('div'), foot = h('div');
  const painters = new Map(); // what to repaint as a download goes on: map id or city key -> function
  const unsubs = [];
  let drawn = null, query = '', cities = null, failed = false;

  el.append(viewHead({ title: t('Offline maps'), onBack: () => ctx.router.back() }), mine, india, more, foot);

  function show(m) {
    if (m.kind === 'trip') { ctx.openTrip(m); return; }
    ctx.panel.setSnap('peek');
    ctx.map.fitBBox(m.box, { maxZoom: 14 });
  }

  /** A tap on a map in the list: whatever it is waiting for, or else a look at it. */
  function tap(m) {
    if (m.job?.go) return;
    if (m.job) maps.go(m.id);
    else if (m.store) show(m);
    else if (m.kind === 'trip') ctx.openTrip(m); // (the route was deleted with it: plan it again, and save it from there)
    else maps.again(m.id);
  }

  async function menu(m) {
    const choice = (id, icon, title, sub) => h('button', { type: 'button', class: 'choice', onClick: () => closeModal(id) }, ic(icon, { size: 20 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, title), sub ? h('div', { class: 's-sub' }, sub) : null));
    const picked = await openModal(h('div', null,
      h('div', { class: 'choices' },
        m.store ? choice('show', m.kind === 'trip' ? 'route' : 'eye', m.kind === 'trip' ? t('Open the route') : t('Show on the map')) : null,
        m.store ? choice('again', 'refresh', t('Update'), m.mb ? t('Gets the newest map: about {mb}.', { mb: megabytes(m.mb) }) : t('Gets the newest map.')) : null,
        m.kind === 'trip' ? null : choice('name', 'edit', t('Rename')),
        choice('delete', 'trash', t('Delete'), m.bytes && m.store ? t('Frees {mb} on this phone.', { mb: megabytes(m.bytes / 1e6) }) : '')),
      h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onClick: () => closeModal(null) }, t('Cancel')))), { title: mapName(m) });
    if (picked === 'show') show(m);
    if (picked === 'again') { if (ctx.net.offline && !(await ctx.net.check())) toast(t('No internet right now.')); else maps.again(m.id); }
    if (picked === 'name') { const name = await promptDialog({ title: t('Rename'), value: mapName(m) }); if (name) maps.rename(m.id, name); }
    if (picked === 'delete' && await confirmDialog({ title: t('Delete “{name}”?', { name: mapName(m) }), body: t('This map will no longer work without internet.'), confirmLabel: t('Delete'), danger: true })) await maps.remove(m.id);
  }

  function row(m) {
    const { job } = m;
    const sub = h('div', { class: 'item-sub wrap' });
    const bar = job ? h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': mapName(m) }, h('i')) : null;
    painters.set(m.id, () => {
      const now = maps.find(m.id);
      if (!now) return;
      const words = say(maps, now);
      if (sub.textContent !== words) sub.textContent = words;
      if (bar) { bar.firstChild.style.width = `${percent(maps, now)}%`; bar.setAttribute('aria-valuenow', String(percent(maps, now))); }
    });
    return h('div', { class: `omap${job && !job.go ? ' still' : ''}`, dataset: { map: m.id } },
      h('button', { type: 'button', class: 'item', onClick: () => tap(maps.find(m.id) || m) },
        iconBadge(!m.store && !job ? 'warn' : m.kind === 'trip' ? 'route' : m.kind === 'city' ? 'pin' : 'expand'),
        h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, mapName(m)), sub, bar)),
      job ? button({ icon: job.go ? 'pause' : 'play', cls: 'icon-btn plain', size: 20, title: job.go ? t('Pause') : t('Go on'), onClick: () => (job.go ? maps.pause(m.id) : maps.go(m.id)) }) : null,
      job ? button({ icon: 'close', cls: 'icon-btn plain', size: 20, title: m.store ? t('Stop updating') : t('Cancel'), onClick: () => maps.cancel(m.id) }) : null,
      job ? null : button({ icon: 'more', cls: 'icon-btn plain', title: t('More for {name}', { name: mapName(m) }), onClick: () => menu(maps.find(m.id) || m) }));
  }

  function drawMine() {
    for (const id of painters.keys()) if (!id.startsWith('city:')) painters.delete(id);
    if (!maps.maps.length) {
      mine.replaceChildren(h('div', { class: 'askcard', style: { margin: '2px 16px 12px' } }, h('span', { class: 'ask-ico' }, ic('download', { size: 24 })),
        h('div', { class: 'ask-main' }, h('div', { class: 'ask-title' }, t('The map without internet')),
          h('div', { class: 'ask-sub' }, t('Save your city, or the road of a trip. The map then opens with no signal at all. You can search in it and get directions too.')))));
      foot.replaceChildren();
    } else {
      mine.replaceChildren(h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', null, t('On this phone'))), h('div', { class: 'list', style: { margin: '0 -16px' } }, ...maps.maps.map(row))));
      if (maps.maps.some((m) => m.job)) mine.firstChild.append(h('p', { class: 'fine', style: { margin: '6px 0 4px' } }, t('You can use Disha meanwhile. If you close it, the download goes on the next time you open it.')));
      foot.replaceChildren(h('p', { class: 'fine' }, t('Without internet, the normal map, search, Explore nearby and directions work where you saved the map, and saved trips open with their route. Satellite pictures and live traffic need the internet.')),
        h('p', { class: 'fine' }, t('A phone that runs out of space may delete saved maps. About 2 GB free is enough to keep them safe.')));
    }
    ctx.map.setSavedMaps(maps.maps.filter((m) => m.store || m.job));
  }

  // ---- the main roads of India ----
  const main = ctx.mainFile;
  let drawnMain = null, bar = null, sub = null;

  async function getMain() {
    if (main.busy) return;
    if (ctx.net.offline && !(await ctx.net.check())) { toast(t('No internet right now.')); return; }
    await navigator.storage?.persist?.().catch(() => {});
    if (await main.get() && !el.isConnected) toast(t('The main roads of India are saved. Directions from city to city now work without internet.'), { ms: 6000 });
  }

  async function mainMenu() {
    const choice = (id, icon, title, words) => h('button', { type: 'button', class: 'choice', onClick: () => closeModal(id) }, ic(icon, { size: 20 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, title), h('div', { class: 's-sub' }, words)));
    const mb = megabytes((main.saved?.bytes || MAIN_BYTES) / 1e6);
    const picked = await openModal(h('div', null, h('div', { class: 'choices' }, choice('again', 'refresh', t('Update'), t('Gets the newest roads: about {mb}.', { mb })), choice('delete', 'trash', t('Delete'), t('Frees {mb} on this phone.', { mb }))),
      h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onClick: () => closeModal(null) }, t('Cancel')))), { title: t('Main roads of India') });
    if (picked === 'again') getMain();
    if (picked === 'delete' && await confirmDialog({ title: t('Delete “{name}”?', { name: t('Main roads of India') }), body: t('Directions from city to city will no longer work without internet.'), confirmLabel: t('Delete'), danger: true })) await main.remove();
  }

  function mainWords() {
    const n = Math.floor(100 * (main.share || 0));
    if (main.busy) return main.there ? t('Updating: {n}%', { n }) : t('Saving: {n}% of about {mb}', { n, mb: megabytes(MAIN_BYTES / 1e6) });
    if (main.why) return main.why === 'full' ? t('Your phone is almost full. Free up some space, then tap to try again.') : t('That didn’t work. Check your internet connection, then tap to try again.');
    if (!main.there) return t('For directions from city to city without internet, by car or two-wheeler. One download of about {mb}.', { mb: megabytes(MAIN_BYTES / 1e6) });
    let date = '';
    try { date = new Date(main.saved.at).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short' }); } catch { date = ''; }
    return [megabytes(main.saved.bytes / 1e6), date ? t('saved {date}', { date }) : '', Date.now() - main.saved.at > OLD_DAYS * 86400000 ? t('worth updating') : ''].filter(Boolean).join(' · ');
  }

  function drawMain() {
    const now = canSave(ctx) ? `${main.there} ${main.busy} ${main.why}` : '';
    if (now !== drawnMain) {
      drawnMain = now;
      if (!now) { india.replaceChildren(); return; }
      const title = t('Main roads of India');
      sub = h('div', { class: 'item-sub wrap' });
      bar = main.busy ? h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': title }, h('i')) : null;
      const idle = main.there && !main.why;
      india.replaceChildren(h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', null, t('From city to city'))), h('div', { class: 'list', style: { margin: '0 -16px' } }, h('div', { class: 'omap', id: 'main-roads' },
        h('button', { type: 'button', class: 'item', onClick: () => { if (main.busy) return; if (main.there && !main.why) mainMenu(); else getMain(); } },
          iconBadge('route'), h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, title), sub, bar), main.busy || idle ? null : h('span', { class: 'item-end get' }, ic('download', { size: 20 }))),
        main.busy ? button({ icon: 'close', cls: 'icon-btn plain', size: 20, title: t('Cancel'), onClick: () => main.cancel() }) : null,
        idle && !main.busy ? button({ icon: 'more', cls: 'icon-btn plain', title: t('More for {name}', { name: title }), onClick: () => mainMenu() }) : null))));
    }
    if (!now) return;
    const words = mainWords();
    if (sub.textContent !== words) sub.textContent = words;
    if (bar) { const n = Math.floor(100 * (main.share || 0)); bar.firstChild.style.width = `${n}%`; bar.setAttribute('aria-valuenow', String(n)); }
  }

  // ---- saving more ----
  const field = h('input', { type: 'search', class: 'field', placeholder: t('Find a city or town'), 'aria-label': t('Find a city or town'), enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '60', onInput: () => { query = field.value; drawCities(); }, onFocus: () => ctx.panel.setSnap('full') });
  const cityList = h('div', { class: 'list', style: { margin: '0 -16px' } });

  function drawMore() {
    if (!canSave(ctx)) { more.replaceChildren(h('div', { class: 'notice' }, ic('info', { size: 20 }), h('span', null, t('This browser can’t keep maps.')))); return; }
    if (ctx.net.offline) { more.replaceChildren(h('div', { class: 'notice' }, ic('info', { size: 20 }), h('span', null, t('No internet right now. Connect to save more maps.')))); return; }
    const way = (icon, title, sub, onClick) => h('button', { type: 'button', class: 'setting', onClick }, ic(icon, { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, title), h('div', { class: 's-sub' }, sub)), ic('chev-right', { size: 20 }));
    more.replaceChildren(
      h('div', { class: 'sec', style: { paddingLeft: '0', paddingRight: '0' } },
        way('expand', t('Choose an area'), t('Move the map, and save what is in the frame'), () => ctx.router.open('frame', { fromList: true })),
        way('route', t('The road of a trip'), t('Plan a route, then tap Save offline'), () => ctx.directionsTo(null))),
      h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, h('span', null, t('Cities and towns'))), field, cityList));
    drawCities();
  }

  function cityRow(c) {
    const end = h('span', { class: 'item-end get' });
    painters.set(c.key, () => {
      const m = maps.byKey(c.key);
      const now = m?.job ? `${percent(maps, m)}%` : m?.store ? 'there' : megabytes(c.mb);
      if (end.dataset.now === now) return;
      end.dataset.now = now;
      end.replaceChildren(...(now === 'there' ? [ic('check', { size: 20 })] : m?.job ? [now] : [now, ic('download', { size: 20 })]));
      end.setAttribute('aria-label', now === 'there' ? t('Saved') : now);
    });
    const [name, state] = language() === 'hi' && c.hi ? [c.hi, c.state?.[1]] : [c.name, c.state?.[0]];
    return h('button', { type: 'button', class: 'item', dataset: { city: c.name }, onClick: () => {
      const m = maps.byKey(c.key);
      if (m) { tap(m); return; }
      saveMap(ctx, { key: c.key, kind: 'city', name: c.name, hi: c.hi, box: c.box, mb: c.mb });
    } }, iconBadge('pin'), h('span', { class: 'item-main' }, h('div', { class: 'item-title' }, name), h('div', { class: 'item-sub' }, c.state ? (state === name ? '' : state) : t('The whole state'))), end);
  }

  function drawCities() {
    for (const key of painters.keys()) if (key.startsWith('city:')) painters.delete(key);
    if (failed) {
      cityList.replaceChildren(h('div', { class: 'notice' }, ic('info', { size: 20 }), h('span', null, t('Couldn’t load the list of cities.')), h('button', { type: 'button', onClick: () => getCities() }, t('Retry'))));
      return;
    }
    if (!cities) { cityList.replaceChildren(...[62, 48, 70].map((w) => h('div', { class: 'item', 'aria-hidden': 'true' }, h('div', { class: 'badge skel' }), h('div', { class: 'item-main' }, h('div', { class: 'skel', style: { height: '14px', width: `${w}%` } }))))); return; }
    const found = findCities(cities, query);
    let list = found.slice(0, 30);
    if (!query.trim()) {
      const fix = ctx.loc.last, view = ctx.map.view();
      const here = fix ? [fix.lon, fix.lat] : view.zoom > 6 ? view.center : null;
      const close = here ? nearest(cities.filter((c) => c.state), here, 120000).slice(0, 5) : [];
      list = [...close, ...cities.filter((c) => !close.includes(c)).slice(0, 12)];
    }
    cityList.replaceChildren(...list.map(cityRow));
    if (query.trim() && !found.length) cityList.append(h('p', { class: 'fine' }, t('Not in the list. Tap “Choose an area” and save it from the map.')));
    if (!query.trim()) cityList.append(h('p', { class: 'fine' }, t('{n} cities and towns: type a name to find yours.', { n: cities.length })));
    paint();
  }

  async function getCities() {
    failed = false;
    drawCities();
    try { cities = await loadCities(); } catch { failed = true; }
    if (more.isConnected) drawCities();
  }

  function paint() { for (const f of painters.values()) f(); }

  /** Rows are only made anew when something other than the progress has changed: a finger may be on one. */
  function draw() {
    const now = JSON.stringify(maps.maps.map((m) => [m.id, m.name, !!m.store, !!m.job, m.job?.go, m.job?.why, m.at]));
    if (now !== drawn) { drawn = now; drawMine(); }
    paint();
  }

  unsubs.push(maps.on('change', frameThrottle(() => { if (el.isConnected) draw(); })));
  unsubs.push(ctx.net.on('change', () => { drawMore(); if (!ctx.net.offline && !cities) getCities(); }));
  unsubs.push(main.on('change', frameThrottle(() => { if (el.isConnected) drawMain(); })));
  draw();
  drawMain();
  drawMore();
  if (!ctx.net.offline) getCities();

  return {
    el, snap: 'full', peek: 190,
    onShow() { ctx.showResults([]); ctx.net.check(); },
    dispose() { unsubs.forEach((u) => u()); ctx.map.setSavedMaps([]); },
  };
}

/** Choosing an area: a frame over the map, and below it how large the download is. */
export function frameView(ctx, params = {}) {
  const el = h('div', { class: 'view' });
  const frame = h('div', { class: 'area-frame', 'aria-hidden': 'true' });
  const head = viewHead({ title: t('Choose an area'), sub: '', onBack: () => ctx.router.back() });
  const sub = head.querySelector('.view-sub');
  sub.setAttribute('role', 'status');
  const go = h('button', { type: 'button', class: 'btn primary', disabled: true, onClick: () => save() }, ic('download', { size: 20 }), t('Save this area'));
  const me = h('button', { type: 'button', class: 'btn round', 'aria-label': t('Show my location'), title: t('Show my location'), onClick: () => ctx.goToMe({ zoom: START_ZOOM }) }, ic('locate-fill', { size: 20 }));
  el.append(head, h('div', { class: 'go-row' }, me, go));
  const unsubs = [];
  let now = null; // { box, tiles, mb }
  let sizes = null;

  function measure() {
    if (!frame.isConnected) return;
    const box = ctx.map.boxOf(frame.getBoundingClientRect());
    const count = box ? countTiles(box) : Infinity;
    const mb = count <= RULES.tiles && sizes ? sizes.of(boxTiles(box)) : null;
    const large = count > RULES.tiles || (mb || 0) * 1e6 > RULES.bytes * 0.96;
    now = large ? null : { box, count, mb };
    go.disabled = large;
    sub.textContent = large ? t('Too large to save at once. Zoom in a little.') : mb ? t('About {mb} to download', { mb: megabytes(mb) }) : t('The size isn’t known here. A download stops at {mb}.', { mb: megabytes(RULES.bytes / 1e6) });
    frame.classList.toggle('large', large);
  }

  async function save() {
    if (!now) return;
    go.disabled = true;
    const { box, mb } = now;
    let name = { name: '' };
    try { name = nameFor(await loadCities(), box); } catch { /* it gets no name then */ }
    const id = await saveMap(ctx, { kind: 'area', ...name, box: box.map((v) => +v.toFixed(5)), mb: mb ? +mb.toFixed(1) : 0 });
    if (!id) { measure(); return; }
    if (params.fromList) ctx.router.back(); else ctx.router.open('offline', {}, { replace: true });
  }

  const app = document.getElementById('app');
  return {
    el, snap: 'peek', peek: 142, allowed: ['peek'],
    onShow() {
      ctx.setTopVisible(false);
      ctx.showResults([]);
      app.append(frame);
      app.classList.add('framing');
      ctx.map.setSavedMaps(ctx.offline.maps.filter((m) => m.store || m.job));
      unsubs.push(ctx.map.on('moveend', measure), ctx.map.on('rotate', frameThrottle(measure)));
      sub.textContent = t('Move and zoom the map until the frame holds what you need.');
      loadSizes().then((s) => { sizes = s; measure(); }, () => measure());
      const view = ctx.map.view();
      // (once the panel is as low as it gets: the frame ends above it)
      setTimeout(() => {
        if (!frame.isConnected) return;
        const padding = ctx.map.padding(), flat = { bearing: 0, pitch: 0, padding, duration: 500 };
        const fix = ctx.loc.last;
        if (params.box) ctx.map.fitBBox(params.box, { maxZoom: START_ZOOM + 1, duration: 500 });
        else if (view.zoom < 7 && fix) ctx.map.goTo(fix.lon, fix.lat, { zoom: START_ZOOM - 0.5, bearing: 0, pitch: 0 }); // from a view of the whole country
        else ctx.map.ease({ ...flat, zoom: Math.min(view.zoom, START_ZOOM) });
        measure();
      }, 360);
    },
    dispose() {
      unsubs.forEach((u) => u());
      frame.remove();
      app.classList.remove('framing');
      ctx.map.setSavedMaps([]);
      ctx.setTopVisible(true);
    },
  };
}
