// The place card: name, status, quick actions, photo and description, address, hours, phone,
// website, facilities. Details load after the card appears so tapping a pin feels instant.

import { h, ic, toast, copyText, shareLink } from '../dom.js';
import { fetchDetails, placeLink } from '../../places.js';
import { reverseGeocode } from '../../search.js';
import { fetchIsochrone, MODES } from '../../routing.js';
import { openStatus, parseOpeningHours, weeklyTable, weeksNote } from '../../openinghours.js';
import { kindInfo } from '../../kinds.js';
import { encodeOLC } from '../../olc.js';
import { digipinFor, formatDigipin } from '../../digipin.js';
import { CONFIG } from '../../config.js';
import { formatCoord, haversine, bboxOf } from '../../geo.js';
import { fmtDistance } from '../../format.js';
import { isSaved, savePlace, clearParking, pinId, on, placeAnswer, setPlaceAnswer } from '../../storage.js';
import { parkedAgo } from '../../parking.js';
import { isAbort } from '../../net.js';
import { button, confirmDialog } from '../dom.js';
import { kindBadge, pill, statusEl, iconBadge } from '../parts.js';
import { listPicker } from '../dialogs.js';
import { canSave } from './offline.js';
import { GROUP_COLORS } from '../../kinds.js';
import { t, placeName } from '../../i18n.js';
import { answer, asSaid, FARTHEST } from '../../answers.js';
import { photosFor, isCollage } from '../../photos.js';
import { photoRow } from '../photorow.js';
import { videosFor, withVideos } from '../../videos.js';
import { liveAt } from '../../live/at.js';
import { askHours } from '../hoursform.js';
import { addedBy, askMine, canAdd, canSayHours, hoursFor, isHelper, reportPlace, sayHours, takeBack } from '../../added.js';
import { areaAt, areaOf, areaBox, isAreaKind, mayBeArea } from '../../areas.js';

const REACH_MINUTES = { drive: [10, 20, 30], moto: [10, 20, 30], bike: [10, 20, 30], walk: [5, 10, 15] };
const REACH_DOTS = ['#12b886', '#fab005', '#fd7e14', '#e03131'];
const PLACE_GROUPS = new Set(['place']);

export default function placeView(ctx, params) {
  let place = asSaid({ ...params.place });
  const units = ctx.settings().units;
  const el = h('div', { class: 'view' });
  const ctl = new AbortController();
  const unsubs = [];
  let reach = null; // { mode } while the reachable-area overlay is on

  // A whole area (a state, a city) is shown by its outline and its name, not by a pin on one spot of it.
  // Until its outline is here, one from a search keeps its pin, and one from the map has none.
  const nameOnMap = ['map', 'press'].includes(place.source) && isAreaKind(place.kind);
  const nameAt = place.source === 'map' ? { lat: place.lat, lon: place.lon } : {};
  const sizeKnown = !!place.extent;
  let moved = false; // did somebody move the map since? Then it is left alone

  ctx.state.place = place;
  if (!place.finding) { if (nameOnMap) ctx.map.setArea(place); else ctx.map.setPlace(place); }

  // ---- header ----
  const titleEl = h('div', { class: 'view-title' });
  const localEl = h('div', { class: 'view-sub' }); // an area's name in its own language
  const subEl = h('div', { class: 'view-sub' });
  const statusEl_ = h('div', { class: 'view-sub', style: { fontWeight: '600' } });
  const head = h('div', { class: 'view-head', style: { alignItems: 'flex-start', paddingTop: '4px' } },
    h('div', { style: { flex: '1', minWidth: '0', paddingTop: '6px' } }, titleEl, subEl, statusEl_),
    button({ icon: 'close', cls: 'icon-btn', title: t('Close'), onClick: () => ctx.router.back() }));
  const pills = h('div', { class: 'pills' });
  const reachHost = h('div');
  const body = h('div');
  el.append(head, pills, reachHost, body);

  function distanceText() {
    const f = ctx.loc.last;
    if (!f) return '';
    return t('{d} away', { d: fmtDistance(haversine(f.lat, f.lon, place.lat, place.lon), units) });
  }

  function drawHeader(info) {
    if (place.finding) { titleEl.textContent = t('Finding the area…'); return; }
    localEl.textContent = place.localName || '';
    if (place.localName) titleEl.after(localEl); else localEl.remove();
    titleEl.textContent = placeName(place.name) || (place.label ? t(place.label) : t('Place'));
    const bits = [];
    const word = (!isAreaKind(place.kind) && info?.label) || place.label;
    const label = word ? t(word) : '';
    if (place.isParking) bits.push(t('Parked {ago}', { ago: parkedAgo(place.parkedAt) }));
    else if (label && place.kind !== 'street' && place.kind !== 'house') bits.push(label);
    const area = place.address ? place.address.split(',').slice(0, 2).join(',').trim() : '';
    if (area && !(PLACE_GROUPS.has(kindInfo(place.kind).group) && !place.address)) bits.push(area);
    const dist = distanceText();
    if (dist) bits.push(dist);
    subEl.textContent = bits.join(' · ');
    statusEl_.replaceChildren();
    const parsed = info?.hours;
    if (parsed && parsed.ok) {
      const st = openStatus(parsed, new Date());
      if (st.state !== 'unknown') statusEl_.append(statusEl(st));
    }
  }

  function drawActions(info) {
    pills.replaceChildren();
    const exact = place.pressed && !place.isPin ? pill({ icon: 'mappin', label: t('Pin exact spot'), title: t('Drop a pin exactly where you pressed'), onClick: () => ctx.pinExactly(place.pressed.lat, place.pressed.lon) }) : null;
    if (place.finding) { pills.append(exact); return; }
    if (place.isParking) {
      pills.append(pill({ icon: 'walk', label: t('Walk back'), primary: true, onClick: () => ctx.directionsTo(place, { mode: 'walk' }) }));
      pills.append(pill({ icon: 'navigate', label: t('Start'), go: true, onClick: () => ctx.directionsTo(place, { autoStart: true, mode: 'walk' }) }));
      pills.append(pill({ icon: 'share', label: t('Share'), onClick: () => shareLink({ title: t('My parked car'), text: t('My car is parked here'), url: placeLink(place) }) }));
      pills.append(pill({ icon: 'trash', label: t('Clear'), onClick: () => { clearParking(); toast(t('Parking cleared')); ctx.router.back(); } }));
      return;
    }
    pills.append(pill({ icon: 'directions', label: t('Directions'), primary: true, onClick: () => ctx.directionsTo(place) }));
    pills.append(pill({ icon: 'navigate', label: t('Start'), go: true, onClick: () => ctx.directionsTo(place, { autoStart: true }) }));
    if (exact) pills.append(exact);
    const saved = isSaved(place);
    pills.append(pill({ icon: saved ? 'star-fill' : 'star', label: saved ? t('Saved') : t('Save'), on: saved, onClick: () => {
      if (isSaved(place)) listPicker(place);
      else {
        savePlace(place, ['fav']);
        toast(t('Saved to Favorites'), { action: { label: t('Change'), onClick: () => listPicker(place) } });
      }
    } }));
    pills.append(pill({ icon: 'share', label: t('Share'), onClick: () => shareLink({ title: place.name || t('Place on Disha'), text: [place.name, place.address].filter(Boolean).join(', '), url: placeLink(place) }) }));
    if (['district', 'city', 'town', 'village', 'suburb', 'locality'].includes(place.kind) && !place.isPin && canSave(ctx)) {
      const span = 0.1; // degrees around a place whose size we do not know: about 20 km
      pills.append(pill({ icon: 'download', label: t('Offline map'), title: t('Save the map around here for use without internet'), onClick: () => ctx.router.open('frame', { box: place.extent || [place.lon - span, place.lat - span, place.lon + span, place.lat + span] }) }));
    }
    if (place.isPin && canAdd(place.lat, place.lon)) pills.append(pill({ icon: 'plus', label: t('Add a place here'), title: t('Add a missing place at this spot'), onClick: () => ctx.addPlaceAt(place) }));
    if (place.isPin) pills.append(pill({ icon: 'parking', label: t('Park here'), title: t('Remember that the car is parked here'), onClick: () => ctx.parkHere(place) }));
    if (info?.phone) pills.append(h('a', { class: 'pill', href: `tel:${info.phone.replace(/[^\d+]/g, '')}` }, ic('phone', { size: 19 }), h('span', null, t('Call'))));
    if (info?.website) pills.append(h('a', { class: 'pill', href: info.website, target: '_blank', rel: 'noopener noreferrer' }, ic('globe', { size: 19 }), h('span', null, t('Website'))));
    pills.append(pill({ icon: 'reach', label: t('Reach'), on: !!reach, title: t('Show how far you can get in 10, 20 and 30 minutes'), onClick: () => toggleReach() }));
  }

  // ---- reachable area ----
  async function showReach(mode) {
    reach = { mode };
    drawReach();
    drawActions(lastInfo);
    const mins = REACH_MINUTES[mode];
    try {
      const fc = await fetchIsochrone({ lat: place.lat, lon: place.lon, mode, minutes: mins, signal: ctl.signal });
      if (!reach || reach.mode !== mode) return;
      ctx.map.setIsochrone(fc);
      const pts = [];
      for (const f of fc.features || []) {
        const g = f.geometry;
        if (!g) continue;
        const rings = g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
        for (const r of rings) pts.push(...r);
      }
      if (pts.length) ctx.map.fitCoords(pts, { maxZoom: 15, padding: ctx.map.padding({ top: 20, bottom: 20, left: 20, right: 20 }) });
    } catch (e) {
      if (isAbort(e)) return;
      toast(t("Couldn't work out the reachable area right now"));
      hideReach();
    }
  }

  function hideReach() {
    reach = null;
    ctx.map.setIsochrone(null);
    reachHost.replaceChildren();
    drawActions(lastInfo);
  }

  function toggleReach() {
    if (reach) hideReach();
    else showReach(ctx.settings().mode || 'drive');
  }

  function drawReach() {
    reachHost.replaceChildren();
    if (!reach) return;
    const mins = REACH_MINUTES[reach.mode];
    const modes = h('div', { class: 'segmented', style: { margin: '2px 16px 8px' } });
    for (const id of ['walk', 'bike', 'moto', 'drive']) {
      modes.append(h('button', { type: 'button', class: id === reach.mode ? 'on' : '', onClick: () => showReach(id) }, MODES[id].label));
    }
    const legend = h('div', { class: 'facts', style: { paddingTop: '0' } });
    mins.forEach((m, i) => legend.append(h('span', { class: 'fact' }, h('span', { style: { width: '10px', height: '10px', borderRadius: '50%', background: REACH_DOTS[i], display: 'inline-block' } }), t('{n} min', { n: m }))));
    reachHost.append(modes, legend);
  }

  // ---- details ----
  let lastInfo = null;
  let lastDetails = null;
  let reversing = false;

  // ---- photos (js/photos.js) ----
  // Both rows live as long as the card, so that drawing the details again does not move or reload them.
  const shots = photoRow(ctx, { name: () => placeName(place.name) });
  const around = photoRow(ctx, { title: t('Nearby'), note: t('Taken around here. They may not show this place.'), name: () => placeName(place.name) });
  let asked = 0;

  /** What is known already is there at once; the rest comes when it comes, and none of it is an error. */
  async function loadPhotos(d) {
    const turn = ++asked, mine = d?.photo || null, { info = null } = d || {};
    const more = place.isPin || place.isParking ? false : isAreaKind(place.kind) || place.kind === 'locality' || !!(info?.wikipedia || info?.wikidata || info?.panoramax?.length || info?.mapillary?.length);
    shots.show(mine && !(more && isCollage(mine.file)) ? [mine] : [], { wait: more }); // (a collage only when nothing better comes)
    around.show([]);
    const found = photosFor(place, info, { have: mine, signal: ctl.signal }).catch(() => ({ of: [], near: [] }));
    const live = liveAt(ctx, place, { signal: ctl.signal }).catch(() => null);
    const films = videosFor(place).catch(() => []);
    const [{ of, near, instead }, cam] = await Promise.all([found, live]);
    if (ctl.signal.aborted || turn !== asked) return;
    const all = mine && !instead && !of.some((p) => p === mine || p.file === mine.file) ? [mine, ...of] : of;
    shots.show(all, { live: cam });
    around.show(near);
    const clips = await films;
    if (clips.length && !ctl.signal.aborted && turn === asked) shots.show(withVideos(all, clips), { live: cam });
  }

  function kv({ icon: name, main, sub, onClick, href, end, newTab }) {
    const inner = [ic(name, { size: 22 }), h('div', { class: 'kv-main' }, main, sub ? h('div', { class: 'kv-sub' }, sub) : null)];
    if (end) inner.push(h('span', { class: 'end' }, end));
    if (href) return h('a', { class: 'kv', href, target: newTab ? '_blank' : null, rel: newTab ? 'noopener noreferrer' : null, style: { color: 'inherit', textDecoration: 'none' } }, ...inner);
    if (onClick) return h('button', { type: 'button', class: 'kv', onClick }, ...inner);
    return h('div', { class: 'kv' }, ...inner);
  }

  const copyRow = (name, text, label, sub, shown = text) => kv({ icon: name, main: shown, sub, end: ic('copy', { size: 18 }), onClick: async () => { toast((await copyText(text)) ? t('{label} copied', { label }) : t('Could not copy')); } });

  function hoursRow(info) {
    const parsed = info.hours;
    if (!parsed) return null;
    if (!parsed.ok) return kv({ icon: 'clock', main: t('Opening hours'), sub: info.hoursRaw });
    const now = new Date();
    const st = openStatus(parsed, now);
    const table = h('table', { class: 'hours-table', hidden: true });
    for (const r of weeklyTable(parsed, now)) table.append(h('tr', { class: r.today ? 'today' : '' }, h('td', null, r.day), h('td', null, r.text)));
    const chev = ic('chev-down', { size: 18 });
    const note = [weeksNote(parsed), info.hoursSaid ? { others: t('From a Disha user'), live: t('You added this'), no: t('Only on your phone') }[info.hoursSaid] || t('You added this. Others see it after a check.') : info.hoursBy ? t('As listed by {name}', { name: info.hoursBy }) : ''].filter(Boolean).join(' · ');
    const row = h('button', { type: 'button', class: 'kv', onClick: () => {
      table.hidden = !table.hidden;
      chev.style.transform = table.hidden ? '' : 'rotate(180deg)';
    } }, ic('clock', { size: 22 }), h('div', { class: 'kv-main' }, statusEl(st) || t('Opening hours'), note ? h('div', { class: 'kv-sub' }, note) : null, table), h('span', { class: 'end' }, chev));
    return row;
  }

  // ---- places that are not from OpenStreetMap (js/moreplaces.js) ----

  /** How sure the spot is, and what others say. Nothing is said about one that is exact. */
  function sureness() {
    const notice = (icon, title, words, cls = '') => h('div', { class: `notice${cls}`, id: 'sure' }, ic(icon, { size: 20 }), h('div', { class: 'n-body' }, h('b', null, title), h('span', null, words)));
    if (place.crowd === 'here') return notice('check', t('Confirmed by people'), t('Several people said this place is here.'), ' ok');
    if (place.crowd === 'moved') return notice('check', t('Spot corrected by people'), t('Several people marked this spot for it.'), ' ok');
    if (place.crowd === 'doubt') return notice('warn', t('It may be closed'), t('Some people said this place is closed or not there. Call or ask nearby before you go.'));
    if (!place.spot) return '';
    return place.spot === 2
      ? notice('crosshair', t('Approximate location'), t('The real spot is often within 1 km, but can be further. Call or ask nearby before a long trip.'))
      : notice('info', t('From a government village survey'), t('The spot was noted during the survey. The place may have changed since.'));
  }

  let wrong = false; // "No" was tapped: now the question is what is wrong
  function question() {
    const said = placeAnswer(place.id), here = said === 'yes', at = Array.isArray(said?.at); // (a string has an `at` as well)
    const say = (a) => {
      wrong = false;
      const { id } = place, undo = place;
      answer(place, a);
      if (a === 'no') {
        ctx.router.back();
        toast(t('Hidden on this phone'), { ms: 7000, action: { label: t('Undo'), onClick: () => answer({ ...undo, id }, null) } });
        return;
      }
      place = asSaid(place);
      params.place = ctx.state.place = place;
      ctx.map.setPlace(place);
      if (Array.isArray(a)) ctx.map.goTo(place.lon, place.lat, { duration: 600 }); // out from under the search bar
      drawDetails(lastDetails);
    };
    const pick = () => ctx.pickOnMap({ title: t('Tap the right spot for this place'), onPick: (p) => {
      if (!p || !Number.isFinite(p.lat)) return;
      const [lat, lon] = place.was || [place.lat, place.lon];
      if (haversine(lat, lon, p.lat, p.lon) > FARTHEST) { toast(t('That is more than 10 km away. Please check the spot.')); return; }
      say([p.lat, p.lon]);
      toast(t('Thank you. It is at the new spot on this phone.'));
    } });
    const pillOf = (label, onClick) => h('button', { type: 'button', class: 'pill', onClick }, label);
    const sub = ctx.settings().shareAnswers ? t('Your answer helps others. Your name and location are not sent.') : t('Your answer stays on this phone.');
    return h('div', { class: `askhere${wrong ? ' wrong' : ''}` },
      h('div', { class: 'ask-main' }, h('b', null, wrong ? t('What is wrong?') : here ? t('You said it is here') : at ? t('You marked the right spot') : t('Is this place here?')),
        h('div', { class: 'kv-sub' }, sub)),
      ...(wrong ? [pillOf(t('It is in another spot'), pick), pillOf(t('Closed or not there'), () => say('no')), pillOf(t('Cancel'), () => { wrong = false; drawDetails(lastDetails); })]
        : here || at ? [pillOf(t('Change'), () => say(null))]
          : [pillOf(t('Yes'), () => say('yes')), pillOf(t('No'), () => { wrong = true; drawDetails(lastDetails); })]));
  }

  // ---- places that people added (js/added.js) ----

  let reporting = false;
  function addedNotice() {
    const mine = addedBy(place.id);
    const box = (icon, title, words, cls, ...acts) => h('div', { class: `notice${cls}`, id: 'added' }, ic(icon, { size: 20 }), h('div', { class: 'n-body' }, h('b', null, title), h('span', null, words), acts.length ? h('div', { class: 'n-acts' }, ...acts) : null));
    const act = (label, onClick) => h('button', { type: 'button', onClick }, label);
    const back = act(t('Remove it'), async () => {
      if (!await confirmDialog({ title: t('Remove this place?'), body: t('It goes from your map, and from everyone’s map if it was shown there.'), confirmLabel: t('Remove'), danger: true })) return;
      ctx.router.back();
      takeBack(place.id);
      toast(t('Removed'));
    });
    if (mine) {
      const correct = act(t('Correct it'), () => ctx.router.open('add', { id: mine.id, lat: mine.lat, lon: mine.lon }));
      if (mine.state === 'live') return box('check', t('Everyone can see it'), t('You added this place. Thank you! It can take a few hours to reach every phone.'), ' ok', ...(isHelper() ? [correct] : []), back);
      if (mine.state === 'no') return box('info', t('Only on your phone'), t('This place was not added for everyone.'), '', back);
      return box('clock', t('Waiting for a check'), mine.state === 'here' ? t('It will be sent when there is internet. Until then only you see it.') : t('Only you see it now. After the check everyone can.'), '',
        correct, back);
    }
    const tell = (why) => {
      const { id } = place;
      reportPlace(id, why);
      setPlaceAnswer(id, 'no');
      ctx.router.back();
      toast(t('Thank you. It is hidden on this phone, and somebody will look at it.'), { ms: 7000, action: { label: t('Undo'), onClick: () => setPlaceAnswer(id, null) } });
    };
    return reporting
      ? box('warn', t('What is wrong?'), '', '', act(t('Closed or not there'), () => tell('gone')), act(t('Wrong name, type or spot'), () => tell('wrong')), act(t('It is somebody’s home'), () => tell('home')), act(t('Rude or advertising'), () => tell('bad')), act(t('Cancel'), () => { reporting = false; drawDetails(lastDetails); }))
      : box('info', t('Added by a Disha user'), t('It was checked before it was shown, but it can still have a mistake.'), ' ok', act(t('Report a problem'), () => { reporting = true; drawDetails(lastDetails); }));
  }

  // ---- when it is open, as people say (js/added.js) ----

  const NEVER = new Set(['bus', 'street', 'house', 'generic', 'peak', 'water', 'atm', 'artwork', 'viewpoint', 'railway', 'subway', 'tram', 'airport', 'beach']); // no hours, or not for people to say
  const opens = () => !place.isPin && canSayHours(place) && kindInfo(place.kind).group !== 'place' && !NEVER.has(place.kind);
  /** The details with what people say about the hours. */
  function withHours(info) {
    const people = info && opens() ? hoursFor(place.id) : null;
    return people ? { ...info, hoursRaw: people.hours, hours: parseOpeningHours(people.hours), hoursBy: '', hoursSaid: people.state } : info;
  }
  async function tellHours() {
    const people = hoursFor(place.id), mine = !!people && people.state !== 'others';
    const said = await askHours({ name: placeName(place.name), was: lastInfo?.hoursRaw, mine, note: isHelper() ? t('You are a trusted helper: everyone sees it in a few hours, without a check.') : t('You see it at once, others after a check. Your name and location are not sent.') });
    if (said === null) return;
    sayHours(place, said);
    toast(said ? t('Thank you! The opening hours are saved.') : t('Removed'));
  }

  function credit() {
    if (place.src === 'u') return t('Added by people who use Disha');
    const from = { o: 'Overture Maps Foundation', g: t('PMGSY survey, Government of India') };
    return place.src ? t('Place data: {names}', { names: [...place.src].map((s) => from[s]).join(', ') }) : t('Place data © OpenStreetMap contributors');
  }

  function drawDetails(d) {
    lastDetails = d;
    body.replaceChildren();
    const info = withHours(d?.info || null);
    lastInfo = info;
    const wiki = d?.wiki;

    body.append(shots.el);
    if (wiki && wiki.extract) {
      const about = h('div', { class: 'about' }, wiki.extract.length > 360 ? `${wiki.extract.slice(0, 340).replace(/\s+\S*$/, '')}…` : wiki.extract);
      if (wiki.url) about.append(h('div', { class: 'src' }, h('a', { href: wiki.url, target: '_blank', rel: 'noopener noreferrer' }, t('Read more on Wikipedia'))));
      body.append(about);
    } else if (info?.description) body.append(h('div', { class: 'about' }, info.description));

    if (info) {
      const facts = [];
      if (info.cuisine.length) facts.push({ icon: 'restaurant', text: info.cuisine.map((c) => t(c)).join(' · ') });
      if (info.fuels.length) facts.push({ icon: 'fuel', text: info.fuels.join(' · ') });
      if (info.sockets.length) facts.push({ icon: 'bolt', text: info.sockets.join(' · ') });
      for (const f of info.facts) facts.push(f);
      if (facts.length) {
        const wrap = h('div', { class: 'facts' });
        for (const f of facts) wrap.append(h('span', { class: `fact${f.icon === 'warn' ? ' warn' : ''}` }, ic(f.icon === 'check' ? 'check' : f.icon, { size: 15, sw: 2.4 }), f.text));
        body.append(wrap);
      }
    }

    if (place.src === 'u') body.append(addedNotice());
    else if (place.src) body.append(sureness(), question());

    const rows = h('div');
    const address = place.address || info?.address;
    if (address) rows.append(copyRow('pin', address, t('Address')));
    else if (reversing) rows.append(kv({ icon: 'pin', main: h('span', { class: 'skel', style: { display: 'inline-block', width: '60%', height: '14px' } }) }));
    if (info) {
      const hr = hoursRow(info);
      if (hr) rows.append(hr);
      if (opens()) rows.append(kv({ icon: hr ? 'edit' : 'clock', main: hr ? t('Correct the opening hours') : t('Add opening hours'), sub: hr ? null : t('Do you know when it is open?'), onClick: tellHours }));
      for (const ph of info.phones.slice(0, 3)) rows.append(kv({ icon: 'phone', main: ph, href: `tel:${ph.replace(/[^\d+]/g, '')}` }));
      if (info.website) rows.append(kv({ icon: 'globe', main: info.websiteLabel, href: info.website, newTab: true }));
      if (info.email) rows.append(kv({ icon: 'mail', main: info.email, href: `mailto:${info.email}` }));
      if (info.operator && info.operator !== place.name) rows.append(kv({ icon: 'info', main: info.operator, sub: t('Operator') }));
    }
    // the codes of one spot say nothing about a whole state
    const wide = ['country', 'state', 'district'].includes(place.kind);
    const digipin = wide ? null : digipinFor(place, CONFIG.places.area);
    if (digipin) rows.append(copyRow('mail', digipin, t('DIGIPIN'), t("DIGIPIN, India Post's address code"), formatDigipin(digipin)));
    const olc = encodeOLC(place.lat, place.lon);
    if (!wide) rows.append(copyRow('crosshair', olc, t('Plus code'), t('Plus code')));
    if (!wide) rows.append(copyRow('mappin', formatCoord(place.lat, place.lon), t('Coordinates'), t('Latitude, longitude')));
    if (place.osmType && place.osmId) {
      rows.append(kv({ icon: 'edit', main: t('Edit on OpenStreetMap'), sub: t('Fix a wrong or missing detail for everyone'), href: `https://www.openstreetmap.org/${place.osmType}/${place.osmId}`, newTab: true, end: ic('external', { size: 18 }) }));
    }
    body.append(rows, around.el);

    if (d?.error) {
      body.append(h('div', { class: 'notice' }, ic('info', { size: 20 }), h('span', null, t("Couldn't load more details.")), h('button', { type: 'button', onClick: () => load() }, t('Retry'))));
    }
    body.append(h('div', { class: 'about', style: { paddingTop: '14px' } }, h('div', { class: 'src' }, credit())));
    drawHeader(info);
    drawActions(info);
  }

  function skeleton() {
    body.replaceChildren(h('div', { style: { padding: '8px 16px' }, 'aria-hidden': 'true' },
      ...[70, 45, 60].map((w) => h('div', { class: 'skel', style: { height: '14px', width: `${w}%`, margin: '12px 0' } }))));
  }

  async function load() {
    skeleton();
    try {
      const d = await fetchDetails(place, { signal: ctl.signal });
      if (d.resolved) {
        place = { ...place, id: d.resolved.id, osmType: d.resolved.osmType, osmId: d.resolved.osmId, ...(d.resolved.src ? { src: d.resolved.src, spot: d.resolved.spot, was: d.resolved.was } : {}), address: place.address || d.resolved.address || '' };
        if (place.kind === 'generic' || place.source === 'map') { place.kind = d.resolved.kind || place.kind; place.label = d.resolved.label || place.label; }
        if (d.info?.name && (place.unnamed || !place.name)) place.name = d.info.name;
        ctx.state.place = place;
      }
      drawDetails(d);
      loadPhotos(d);
      maybeReverse();
    } catch (e) {
      if (isAbort(e)) return;
      drawDetails({ error: true });
    }
  }

  /** The outline of an area, its own name and its size; for a press on the map also which area it is. */
  async function findArea() {
    let area = null;
    try {
      area = place.finding
        ? await areaAt({ ...place.pressed, level: place.kind, view: ctx.map.view().bbox }, { signal: ctl.signal })
        : await areaOf(place, { signal: ctl.signal });
    } catch (e) {
      if (isAbort(e)) return;
      if (place.finding) toast(t('Couldn’t find the area, so here is the exact spot.'));
    }
    if (ctl.signal.aborted) return;
    const press = !!place.finding;
    if (press && !area) { // the sea, or no connection: then it is the spot after all
      place = { ...place, id: pinId(place.lat, place.lon), kind: 'generic', name: 'Dropped pin', label: 'Dropped pin', isPin: true, source: 'pin', finding: false };
    } else if (area) {
      const { source, extent } = place;
      place = { ...place, ...area.place, source, finding: false, extent: area.place.extent || extent };
    }
    params.place = ctx.state.place = place; // so that coming Back to this card finds it as it is now
    ctx.search.setText(placeName(place.name));
    if (place.isPin) {
      ctx.map.setPlace(place);
      if (!moved) ctx.map.goTo(place.lon, place.lat, { duration: 500 });
      drawDetails({ info: null });
      maybeReverse();
      return;
    }
    if (area) {
      const pin = !area.outline && (!nameOnMap || ctx.map.plain); // nothing better to show
      ctx.map.setPlace(pin ? place : null);
      ctx.map.setArea(pin ? null : { ...place, ...nameAt, outline: area.outline });
    }
    if (!moved && !sizeKnown) ctx.map.focus({ ...place, extent: areaBox(place.extent) });
    load();
  }

  async function maybeReverse() {
    if (place.address || place.reversed) return;
    const group = kindInfo(place.kind).group;
    if (!place.isPin && group === 'place') return;
    place.reversed = true;
    reversing = true;
    if (lastDetails) drawDetails(lastDetails);
    try {
      const r = await reverseGeocode(place.lat, place.lon, { signal: ctl.signal });
      reversing = false;
      if (r.address) place = { ...place, address: r.address };
      if (r.countryCode) place = { ...place, countryCode: r.countryCode };
      ctx.state.place = place;
    } catch (e) {
      reversing = false;
      if (isAbort(e)) return;
      console.warn(e);
    }
    drawDetails(lastDetails || { info: lastInfo });
  }

  // header first, so the card is useful immediately
  drawHeader(null);
  drawActions(null);
  if (place.isPin) {
    drawDetails({ info: null });
    maybeReverse();
  } else if (mayBeArea(place)) { skeleton(); findArea(); } else load();

  unsubs.push(ctx.map.on('userinteract', () => { moved = true; }));
  unsubs.push(on('saved', () => drawActions(lastInfo)));
  unsubs.push(on('added', () => { if (lastDetails && (addedBy(place.id) || opens())) drawDetails(lastDetails); }));
  if (addedBy(place.id) || hoursFor(place.id)) askMine(); // is it let through by now?
  unsubs.push(ctx.loc.on('fix', () => drawHeader(lastInfo)));

  return {
    el, snap: 'half', peek: 188,
    onShow() {
      if (params.fly === false) return;
      if (params.fly === 'pan') ctx.map.goTo(place.lon, place.lat, { duration: 500 });
      else ctx.map.focus(place);
    },
    dispose() {
      ctl.abort();
      shots.close(); around.close();
      unsubs.forEach((u) => u());
      ctx.map.setIsochrone(null);
      ctx.map.setPlace(null);
      ctx.map.setArea(null);
    },
  };
}
