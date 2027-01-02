// Everything Disha remembers lives on your device (localStorage). Nothing of it is sent anywhere, but for the answers to
// "Is this place here?" (js/answers.js).
// If storage is blocked (private mode, embedded views) the app still works for the session.

import { defaultUnits } from './format.js';
import { haversine } from './geo.js';
import { t } from './i18n.js';

const PREFIX = 'disha:';
const memory = new Map();

function read(key) {
  try { return localStorage.getItem(PREFIX + key); } catch { return memory.get(key) ?? null; }
}
function write(key, value) {
  try { localStorage.setItem(PREFIX + key, value); } catch { memory.set(key, value); }
}

export function getJSON(key, fallback) {
  const raw = read(key);
  if (raw == null) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}
export function setJSON(key, value) { write(key, JSON.stringify(value)); }
export function removeKey(key) {
  try { localStorage.removeItem(PREFIX + key); } catch { memory.delete(key); }
}

// ---- tiny event bus ----
const listeners = new Map();
export function on(evt, cb) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(cb);
  return () => listeners.get(evt).delete(cb);
}
export function emit(evt, data) { (listeners.get(evt) || []).forEach((cb) => { try { cb(data); } catch (e) { console.error(e); } }); }

// ---- settings ----
export function settingDefaults() {
  const locale = (typeof navigator !== 'undefined' && navigator.language) || 'en-IN';
  return {
    theme: 'system',            // system | light | dark
    basemap: 'map',             // map | satellite
    units: defaultUnits(locale),
    voice: true,
    voiceLang: 'en-US',         // language for turn-by-turn text and speech (en-US, hi-IN)
    mapLang: 'both',            // both | en | local
    uiLang: 'auto',             // language of the app's own words: auto (follow the device) | en | hi
    buildings3d: true,
    hillshade: false,
    terrain3d: false,
    rail: false,
    traffic: false,             // live traffic colours; off, because everyone shares one daily limit
    closures: false,            // signs for closed roads and road works; off, for the same reason
    globe: false,
    globeSun: 'best',           // light on the globe: best | now (the real sun and today's clouds)
    avoidTolls: false,
    avoidHighways: false,
    avoidFerries: false,
    avoidHills: false,
    mode: 'drive',
    keepAwake: true,
    weather: true,              // show the weather and air quality chip on the map
    haptics: true,
    allModeTimes: false,
    liveTimes: true,            // count live traffic in driving times
    shareAnswers: true,         // send the answers to "Is this place here?", without a name
    roadAlerts: true,           // speed limits, and heads-ups for crossings, tolls and speed breakers
    limitsSeen: false,          // the note that speed limits are a guide has been shown
    liveLowData: false,         // Disha Live: load pictures and video only when tapped
  };
}

let settings = { ...settingDefaults(), ...getJSON('settings', {}) };
export const getSettings = () => settings;
export function setSetting(key, value) {
  if (settings[key] === value) return;
  settings = { ...settings, [key]: value };
  setJSON('settings', settings);
  emit('settings', { key, value, settings });
}

// ---- recents ----
const MAX_RECENTS = 12;
export const getRecents = () => getJSON('recents', []).filter((p) => !hiddenPlaces().has(p.id));
export function addRecent(place) {
  if (!place || !Number.isFinite(place.lat)) return;
  const item = slimPlace(place);
  const list = getRecents().filter((p) => p.id !== item.id);
  list.unshift({ ...item, ts: Date.now() });
  setJSON('recents', list.slice(0, MAX_RECENTS));
  emit('recents');
}
export function clearRecents() { setJSON('recents', []); emit('recents'); }

/** Only what we need to show and re-open a place later. */
export function slimPlace(p) {
  return {
    id: p.id || pinId(p.lat, p.lon),
    name: p.name || '',
    address: p.address || '',
    lat: +p.lat, lon: +p.lon,
    kind: p.kind || 'generic',
    label: p.label || '',
    osmType: p.osmType || null,
    osmId: p.osmId || null,
    extent: p.extent || null,
    ...(p.src ? { src: p.src, spot: p.spot, ...(p.was ? { was: p.was } : {}) } : {}), // a place of moreplaces.js
  };
}
export const pinId = (lat, lon) => `p:${(+lat).toFixed(5)},${(+lon).toFixed(5)}`;

// ---- "Is this place here?" ----
// What this person said about places of moreplaces.js: { id: 'yes' | 'no' | { at: [lat, lon], from: [lat, lon] } }, the
// last for one that is in another spot. js/answers.js sends it, if that is allowed, and gets what others agree on.
let hidden = null;
let others = null;
export const placeAnswer = (id) => getJSON('here', {})[id] || null;
export function setPlaceAnswer(id, answer) {
  const { [id]: _, ...rest } = getJSON('here', {});
  setJSON('here', answer ? { ...rest, [id]: answer } : rest);
  hidden = null;
  emit('here', id);
}
/** What enough people agree on: { gone: Set, doubt: Set, here: Set, moved: { id: [lat, lon, from lat, from lon] } }. */
export function othersSay() {
  if (others) return others;
  const d = getJSON('others', null) || {}, set = (l) => new Set(Array.isArray(l) ? l : []);
  return (others = { gone: set(d.gone), doubt: set(d.doubt), here: set(d.here), moved: d.moved && typeof d.moved === 'object' ? d.moved : {} });
}
export function setOthers(data) {
  setJSON('others', data);
  others = hidden = null;
  emit('here');
}
/** The ids that are not shown: this person's own word counts more than everyone else's. */
export const hiddenPlaces = () => (hidden ||= (() => {
  const mine = Object.entries(getJSON('here', {})), said = new Set(mine.map(([id]) => id));
  return new Set([...mine.filter(([, a]) => a === 'no').map(([id]) => id), ...[...othersSay().gone].filter((id) => !said.has(id))]);
})());

// ---- saved places, lists, home and work ----
const DEFAULT_LISTS = [
  { id: 'fav', name: 'Favorites', icon: 'star' },
  { id: 'want', name: 'Want to go', icon: 'flag' },
];
let saved = normalizeSaved(getJSON('saved', null));

function normalizeSaved(s) {
  const out = { lists: DEFAULT_LISTS.map((l) => ({ ...l })), places: [], home: null, work: null };
  if (!s || typeof s !== 'object') return out;
  if (Array.isArray(s.lists)) {
    for (const l of s.lists) if (l && l.id && !out.lists.some((x) => x.id === l.id)) out.lists.push({ id: String(l.id), name: String(l.name || 'List'), icon: l.icon || 'bookmark' });
  }
  if (Array.isArray(s.places)) out.places = s.places.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  out.home = s.home && Number.isFinite(s.home.lat) ? s.home : null;
  out.work = s.work && Number.isFinite(s.work.lat) ? s.work : null;
  return out;
}
function persist() { setJSON('saved', saved); emit('saved'); }

export const getLists = () => saved.lists;
export const getSavedPlaces = () => saved.places;
export const getHome = () => saved.home;
export const getWork = () => saved.work;

export function setHome(place) { saved = { ...saved, home: place ? slimPlace(place) : null }; persist(); }
export function setWork(place) { saved = { ...saved, work: place ? slimPlace(place) : null }; persist(); }

/** Find a saved copy of this place (same id, or same name within 40 m). */
export function findSaved(place) {
  if (!place) return null;
  const id = place.id || pinId(place.lat, place.lon);
  return saved.places.find((p) => p.id === id)
    || saved.places.find((p) => p.name && p.name === place.name && haversine(p.lat, p.lon, place.lat, place.lon) < 40)
    || null;
}
export const isSaved = (place) => !!findSaved(place);

export function savePlace(place, listIds = ['fav']) {
  const existing = findSaved(place);
  if (existing) {
    existing.lists = [...new Set([...(existing.lists || []), ...listIds])];
  } else {
    saved.places = [...saved.places, { ...slimPlace(place), lists: [...listIds], ts: Date.now() }];
  }
  persist();
}

export function setPlaceLists(place, listIds) {
  const existing = findSaved(place);
  if (!listIds.length) {
    if (existing) saved.places = saved.places.filter((p) => p !== existing);
  } else if (existing) existing.lists = [...listIds];
  else saved.places = [...saved.places, { ...slimPlace(place), lists: [...listIds], ts: Date.now() }];
  persist();
}

export function removeSaved(place) {
  const existing = findSaved(place);
  if (!existing) return;
  saved.places = saved.places.filter((p) => p !== existing);
  persist();
}

export function addList(name) {
  const id = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  saved.lists = [...saved.lists, { id, name: String(name).trim().slice(0, 40) || 'New list', icon: 'bookmark' }];
  persist();
  return id;
}
export function renameList(id, name) {
  const l = saved.lists.find((x) => x.id === id);
  if (l && name.trim()) { l.name = name.trim().slice(0, 40); persist(); }
}
export function deleteList(id) {
  if (DEFAULT_LISTS.some((l) => l.id === id)) return;
  saved.lists = saved.lists.filter((l) => l.id !== id);
  saved.places = saved.places
    .map((p) => ({ ...p, lists: (p.lists || []).filter((x) => x !== id) }))
    .filter((p) => p.lists.length);
  persist();
}

/** GeoJSON backup of everything saved, for export. */
export function exportGeoJSON() {
  return {
    type: 'FeatureCollection',
    properties: { app: 'Disha', version: 1, lists: saved.lists, home: saved.home, work: saved.work },
    features: saved.places.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: { id: p.id, name: p.name, address: p.address, kind: p.kind, lists: p.lists, ts: p.ts, osmType: p.osmType, osmId: p.osmId },
    })),
  };
}

/** Merge a GeoJSON export (or any GeoJSON points) into the saved places. Returns how many were added. */
export function importGeoJSON(obj) {
  if (!obj || obj.type !== 'FeatureCollection' || !Array.isArray(obj.features)) throw new Error(t('That file is not a GeoJSON export.'));
  const meta = obj.properties || {};
  if (Array.isArray(meta.lists)) {
    for (const l of meta.lists) if (l?.id && !saved.lists.some((x) => x.id === l.id)) saved.lists.push({ id: String(l.id), name: String(l.name || 'List'), icon: l.icon || 'bookmark' });
  }
  let added = 0;
  // Home and Work travel in the export too; restore them only where none is set yet
  const spot = (v) => (v && Number.isFinite(v.lat) && Number.isFinite(v.lon) && Math.abs(v.lat) <= 90 && Math.abs(v.lon) <= 180 ? slimPlace(v) : null);
  for (const key of ['home', 'work']) {
    const v = spot(meta[key]);
    if (v && !saved[key]) { saved[key] = v; added++; }
  }
  for (const f of obj.features) {
    const c = f?.geometry?.type === 'Point' ? f.geometry.coordinates : null;
    if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const props = f.properties || {};
    const place = { id: props.id || pinId(c[1], c[0]), name: String(props.name || ''), address: String(props.address || ''), lat: c[1], lon: c[0], kind: props.kind || 'generic', osmType: props.osmType || null, osmId: props.osmId || null };
    if (findSaved(place)) continue;
    const lists = (Array.isArray(props.lists) ? props.lists : ['fav']).filter((id) => saved.lists.some((l) => l.id === id));
    saved.places.push({ ...slimPlace(place), lists: lists.length ? lists : ['fav'], ts: Date.now() });
    added++;
  }
  persist();
  return added;
}

// ---- parked car ----
export function getParking() {
  const p = getJSON('parking', null);
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? p : null;
}
export function setParking({ lat, lon, address = '' }) {
  if (!Number.isFinite(+lat) || !Number.isFinite(+lon)) return null;
  const p = { lat: +lat, lon: +lon, address: String(address || ''), ts: Date.now() };
  setJSON('parking', p);
  emit('parking');
  return p;
}
export function clearParking() { removeKey('parking'); emit('parking'); }

// ---- road choices: roads to keep to or stay off, on trips that come that way ----
// Only on this device; never shared. See roadchoice.js for what a choice holds.
export function getRoadChoices() {
  const list = getJSON('roadchoices', []);
  return Array.isArray(list) ? list.filter((c) => c && typeof c.id === 'string' && (c.kind === 'keep' || c.kind === 'avoid')) : [];
}
function setRoadChoices(list) { setJSON('roadchoices', list.slice(-50)); emit('roadchoices'); }
export function saveRoadChoice(choice) { setRoadChoices([...getRoadChoices().filter((c) => c.id !== choice.id), choice]); }
export function updateRoadChoice(id, patch) { setRoadChoices(getRoadChoices().map((c) => (c.id === id ? { ...c, ...patch } : c))); }
export function removeRoadChoice(id) { setRoadChoices(getRoadChoices().filter((c) => c.id !== id)); }

export function clearAll() {
  for (const k of ['settings', 'recents', 'saved', 'lastview', 'parking', 'locask', 'roadchoices', 'offline', 'here', 'added', 'addedall', 'addedgone', 'addedout', 'addedbad', 'addme', 'addhelper', 'myhours', 'addedhours']) removeKey(k);
  hidden = null;
  settings = { ...settingDefaults() };
  saved = normalizeSaved(null);
  emit('settings', { settings });
  emit('saved');
  emit('recents');
  emit('parking');
  emit('roadchoices');
  emit('added');
}

export const getLastView = () => getJSON('lastview', null);
export const setLastView = (v) => setJSON('lastview', { ...v, ts: Date.now() }); // ts: how fresh the view is on the next start
