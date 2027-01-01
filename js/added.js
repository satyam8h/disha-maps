// "Add a missing place": what this person added, what became of it, and what everyone added that was let through.
//
// A place counts on this phone at once. It also goes to our small server (tools/places/worker.js), where somebody looks at
// it before everyone gets it: the name, the kind, the pin and a random number, which is another one than that of answers.js.
// No name of the person, and not where the person is. Without internet it waits. What was let through comes back as one
// file for everyone, which is kept, so it is there without internet too.

import { CONFIG } from './config.js';
import { getJSON as fetchJSON } from './net.js';
import { getJSON, setJSON, emit } from './storage.js';
import { addKind, ADD_ID, cleanName, nameTrouble, inIndia, readHours } from './placerules.js';

const HOUR = 3600 * 1000;
export const canAdd = (lat, lon) => !!CONFIG.added && inIndia(lat, lon);

// ---- this phone ----
// one: { id, name, kind, lat, lon, hours, at, state }   state: 'here' (not sent yet) | 'waiting' | 'live' | 'no'

const load = () => { const d = getJSON('added', []); return Array.isArray(d) ? d.filter((p) => ADD_ID.test(p?.id) && addKind(p.kind) && Number.isFinite(p.lat) && Number.isFinite(p.lon)) : []; };
const store = (list) => { setJSON('added', list); emit('added'); };
export const addedBy = (id) => (id?.[0] === 'u' && load().find((p) => p.id === id)) || null;
const change = (id, patch) => store(load().map((p) => (p.id === id ? { ...p, ...patch } : p)));
const random = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const tagsOf = (p) => ({ name: p.name, ...addKind(p.kind).tags, ...(readHours(p.hours) ? { opening_hours: p.hours } : {}) });
const rowOf = (p) => [p.id, p.lat, p.lon, tagsOf(p), 0, 'u'];

/** Adds a place, or corrects one of this phone that nobody looked at yet. -> its id */
export function addPlace({ id, name, kind, lat, lon, hours = '' }) {
  const old = id && addedBy(id);
  const place = { id: old ? id : `u${random(12)}`, name: cleanName(name), kind, lat: +lat.toFixed(5), lon: +lon.toFixed(5), ...(hours ? { hours } : {}), at: old?.at || Date.now(), state: 'here' };
  store([place, ...load().filter((p) => p.id !== place.id)]);
  send();
  return place.id;
}
/** Takes one back, also from everyone. */
export function takeBack(id) {
  const old = addedBy(id);
  if (!old) return;
  setJSON('addedout', [...getJSON('addedout', []), id].slice(-200)); // the file for everyone has it for a few more hours
  if (old.state !== 'no') setJSON('addedgone', [...new Set([...getJSON('addedgone', []), id])]);
  store(load().filter((p) => p.id !== id));
  send();
}
/** Says that a place somebody else added is not right. @param why 'gone' | 'wrong' | 'home' | 'bad' */
export function reportPlace(id, why) {
  setJSON('addedbad', { ...getJSON('addedbad', {}), [id]: why });
  send();
}

// ---- the server ----

const post = (path, more) => {
  let me = getJSON('addme', null);
  if (!/^[0-9a-f]{32}$/.test(me)) setJSON('addme', me = random(16));
  // (as plain text: then the browser needs no extra question to the server first)
  return fetch(`${CONFIG.added.send}${path}`, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ v: 1, me, ...more }) });
};
let busy = false, again = false;
/** Sends what is waiting. What does not get through stays for the next time. */
export async function send() {
  if (!CONFIG.added || globalThis.navigator?.onLine === false) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    for (const id of getJSON('addedgone', [])) {
      const res = await post('/add', { id, gone: true });
      if (!res.ok && res.status !== 400) return;
      setJSON('addedgone', getJSON('addedgone', []).filter((x) => x !== id));
    }
    for (const [id, why] of Object.entries(getJSON('addedbad', {}))) {
      const res = await post('/report', { id, why });
      if (!res.ok && ![400, 403].includes(res.status)) return;
      const { [id]: _, ...rest } = getJSON('addedbad', {});
      setJSON('addedbad', rest);
    }
    for (const p of load().filter((x) => x.state === 'here').reverse()) {
      const { id, name, kind, lat, lon, hours } = p, res = await post('/add', { id, name, kind, lat, lon, ...(hours ? { hours } : {}) }), said = res.ok ? await res.json().catch(() => ({})) : null;
      const now = addedBy(id);
      if (!now || JSON.stringify(now) !== JSON.stringify(p)) { again = true; continue; } // it was changed in the meantime
      if (res.ok) change(id, { state: said.state === 'live' ? 'live' : 'waiting' });
      else if (res.status === 409) change(id, { state: (await res.json().catch(() => ({}))).state || 'no' });
      else if (res.status === 400 || res.status === 403) change(id, { state: 'no' });
      else return; // too many today, or it is not there: another time
    }
  } catch { /* no connection: another time */ } finally {
    busy = false;
    if (again) { again = false; setTimeout(send, 300); }
  }
}

/** Is this phone trusted? Then what it adds needs no check. */
export const isHelper = () => getJSON('addhelper', false) === true;
/** Uses a code of the reviewer. -> 'ok' | 'code' (wrong, used or too old) | 'many' | 'net' */
export async function becomeHelper(code) {
  try {
    const res = await post('/helper', { code });
    if (res.ok) { setJSON('addhelper', true); emit('added'); return 'ok'; }
    return res.status === 429 ? 'many' : res.status < 500 ? 'code' : 'net';
  } catch { return 'net'; }
}

let asked = 0;
/** What became of the places of this phone that somebody still has to look at. */
export async function askMine() {
  const open = load().filter((p) => p.state === 'waiting' || p.state === 'live');
  if (!CONFIG.added || (!open.length && !isHelper()) || Date.now() - asked < (CONFIG.added.every || HOUR)) return;
  asked = Date.now();
  try {
    const res = await post('/mine', {});
    const d = res.ok ? await res.json() : null;
    if (d?.v !== 1 || !d.p) return;
    if (isHelper() && d.helper === false) { setJSON('addhelper', false); emit('added'); }
    const changed = load().map((p) => (['waiting', 'live', 'no'].includes(d.p[p.id]) && p.state !== 'here' ? { ...p, state: d.p[p.id] } : p));
    if (JSON.stringify(changed) !== JSON.stringify(load())) store(changed);
  } catch { /* another time */ }
}

// ---- everyone ----

let all = null, got = 0, wait = null;
const proper = (r) => Array.isArray(r) && ADD_ID.test(r[0]) && inIndia(r[1], r[2]) && typeof r[3]?.name === 'string' && !nameTrouble(r[3].name) && Object.values(r[3]).every((v) => typeof v === 'string') && (!r[3].opening_hours || !!readHours(r[3].opening_hours));
async function refresh() {
  got = Date.now();
  try {
    const d = await fetchJSON(CONFIG.added.all, { timeout: 8000 });
    if (d?.v !== 1 || !Array.isArray(d.p)) throw new Error('unknown file');
    const before = JSON.stringify(all), rows = d.p.filter(proper).map(([id, lat, lon, tags]) => [id, lat, lon, tags, 0, 'u']);
    if (JSON.stringify(rows) !== before) { setJSON('addedall', rows); all = rows; emit('added'); }
  } catch (e) { if (e.status !== 404) got = Date.now() - (CONFIG.added.every || HOUR) * 0.8; }
}
/** All of them as rows of moreplaces.js, those of this phone first. Never an error, and it never makes anyone wait long. */
export async function addedRows() {
  if (!CONFIG.added) return [];
  if (!all) { const kept = getJSON('addedall', []); all = Array.isArray(kept) ? kept.filter(proper) : []; }
  if (Date.now() - got > (CONFIG.added.every || HOUR)) wait = refresh().finally(() => { wait = null; });
  if (wait && !all.length) await Promise.race([wait, new Promise((r) => setTimeout(r, 1500))]);
  const mine = load(), ids = new Set(mine.map((p) => p.id)), gone = new Set(getJSON('addedout', []));
  return [...mine.map(rowOf), ...all.filter((r) => !ids.has(r[0]) && !gone.has(r[0]))];
}

/** Once, when the app starts. */
export function startAdded() {
  if (!CONFIG.added) return;
  setTimeout(() => { send(); askMine(); }, 5000);
  globalThis.addEventListener?.('online', () => setTimeout(send, 3000));
}
/** For tests. */
export function forgetAdded() { all = null; got = asked = 0; wait = null; busy = again = false; }
