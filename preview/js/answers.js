// "Is this place here?": what this person says about a place of moreplaces.js, and what enough people agree on.
//
// An answer always counts on this phone, at once. If sharing is on (Settings), it also goes to our small server
// (tools/answers/worker.js): the place, the answer and a random number, so that one phone counts once. No name, and not
// where the person is. Answers from before there was a server, or while sharing was off, are never sent.
// Without internet they wait. What enough people agree on comes back as one file for everyone, which is kept for offline.

import { CONFIG } from './config.js';
import { getJSON as fetchJSON } from './net.js';
import { getJSON, setJSON, getSettings, placeAnswer, setPlaceAnswer, othersSay, setOthers, on } from './storage.js';
import { haversine } from './geo.js';

const HOUR = 3600 * 1000;
const UNDO = 8000; // an answer that is taken back at once is not sent at all
export const FARTHEST = 10000; // metres a place can be moved

// ---- what is known about a place ----

/** Where it was before somebody moved it: our files, and the server, know it there. */
export const originOf = (id, { lat, lon }) => {
  const mine = placeAnswer(id), theirs = othersSay().moved[id];
  return mine?.from || (theirs ? theirs.slice(2) : [lat, lon]);
};

/**
 * A place or an element of ours as people say it is: at its right spot, and how sure that is (`crowd`: 'here' | 'moved' |
 * 'doubt', when it was others who said so). `was` keeps what our files say. The same object when nobody said anything.
 */
export function asSaid(p) {
  if (!p.id || typeof p.id !== 'string') return p;
  if (p.was) { // it went through here before: from the beginning again, somebody may have changed their mind
    const { was, crowd, ...rest } = p;
    p = { ...rest, lat: was[0], lon: was[1], spot: was[2] };
  }
  const mine = placeAnswer(p.id), all = othersSay(), theirs = all.moved[p.id], was = [p.lat, p.lon, p.spot];
  if (Array.isArray(mine?.at)) return { ...p, lat: mine.at[0], lon: mine.at[1], spot: 0, was };
  if (mine === 'yes') return { ...p, spot: 0, was };
  if (theirs) return { ...p, lat: theirs[0], lon: theirs[1], spot: 0, was, crowd: 'moved' };
  if (all.here.has(p.id)) return { ...p, spot: 0, was, crowd: 'here' };
  return all.doubt.has(p.id) ? { ...p, was, crowd: 'doubt' } : p;
}

let asked = 0;
/** Gets what others say, once an hour at most. Never an error: without it the last file counts. */
export async function askOthers() {
  if (Date.now() - asked < HOUR) return;
  asked = Date.now();
  try {
    const d = await fetchJSON(CONFIG.answers.all, { timeout: 10000 });
    if (d?.v !== 1 || ![d.gone, d.doubt, d.here].every(Array.isArray) || typeof d.moved !== 'object') throw new Error('unknown file');
    const ok = ([a, b, c, e]) => [a, b, c, e].every(Number.isFinite) && haversine(a, b, c, e) <= FARTHEST;
    const { gone, doubt, here } = d, moved = Object.fromEntries(Object.entries(d.moved || {}).filter(([, m]) => Array.isArray(m) && ok(m)));
    const now = { built: d.built, gone, doubt, here, moved };
    if (getJSON('others', null)?.built !== d.built) setOthers(now);
  } catch (e) { if (e.status !== 404) asked = Date.now() - HOUR * 0.9; } // (404: nobody said anything yet)
}

// ---- telling the server ----

/** @param say 'yes' | 'no' | [lat, lon] of the right spot | null to take it back */
export function answer(place, say) {
  const from = originOf(place.id, place).map((x) => +x.toFixed(5)), at = Array.isArray(say) ? say.map((x) => +x.toFixed(5)) : null;
  setPlaceAnswer(place.id, at ? { at, from } : say);
  if (!getSettings().shareAnswers) { forget(place.id); if (!getJSON('told', {})[place.id]) return; }
  const waiting = getJSON('totell', {});
  // taken back: also at the server, if it was told
  if (!say && !getJSON('told', {})[place.id]) forget(place.id);
  else setJSON('totell', { ...waiting, [place.id]: { place: place.id, say: getSettings().shareAnswers ? (at ? 'moved' : say || '') : '', ...(at ? { at, from } : {}) } });
  later();
}
function forget(id) { const { [id]: _, ...rest } = getJSON('totell', {}); setJSON('totell', rest); }

let timer = null, busy = false;
function later(ms = UNDO) { clearTimeout(timer); timer = setTimeout(tell, ms); }
/** Sends what is waiting. What does not get through stays for the next time. */
export async function tell() {
  clearTimeout(timer);
  if (busy || globalThis.navigator?.onLine === false) return;
  busy = true;
  try {
    let me = getJSON('me', null);
    for (const [id, a] of Object.entries(getJSON('totell', {}))) {
      if (!me) setJSON('me', me = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''));
      // (as plain text: then the browser needs no extra question to the server first)
      const res = await fetch(CONFIG.answers.send, { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ v: 1, me, ...a }) });
      if (!res.ok && res.status !== 400) return; // it is busy, or not there: another time
      if (JSON.stringify(getJSON('totell', {})[id]) === JSON.stringify(a)) forget(id);
      const { [id]: _, ...told } = getJSON('told', {});
      setJSON('told', a.say ? { ...told, [id]: 1 } : told);
    }
  } catch { /* no connection: another time */ } finally { busy = false; }
}

/** Once, when the app starts. */
export function startAnswers() {
  if (Object.keys(getJSON('totell', {})).length) later(5000);
  globalThis.addEventListener?.('online', () => { if (Object.keys(getJSON('totell', {})).length) later(3000); });
  on('settings', ({ key, value }) => { if (key === 'shareAnswers' && !value) setJSON('totell', {}); });
}
/** For tests. */
export function forgetAsked() { asked = 0; clearTimeout(timer); }
