// Road tips: the one part of a journey that is easy to get wrong, sent by someone who knows it.
//
//   ?tip=1.<mode>.<yyyymmdd>.<extra seconds>.<path>[&to=lat,lon&name=...][&note=...]
//
// The extra seconds are left empty when nothing was compared: a stretch that is simply the router's
// own way between its ends has nothing to be longer or shorter than.
//
// A tip carries no one's start, home or trip: only a stretch of public road, in the direction to
// drive it (the path), the way of travelling, the day it was shared, how much longer or shorter it
// was than the router's own way between its ends (an estimate), and, if the sender wants, where it
// leads and a short note. Anyone with the link can read it and it can be forwarded, so it must
// never carry codes or private details. Disha joins it to the reader's own start, checks that the
// route really uses it, and never speaks the note while driving: guidance comes from the route.
//
//   ?ask=1&mode=drive&to=lat,lon&name=...&question=...
//
// A question, "how should I get to this place?": only the place, never the asker's start.

import { encodePath, decodePath, simplify } from './routelock.js';
import { cumulative, pointAlong } from './geo.js';

const MODES = ['drive', 'moto', 'walk', 'bike'];
export const NOTE_MAX = 200;
export const QUESTION_MAX = 200;
export const OLD_DAYS = 30;

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
export function fromYmd(s) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
}

// The Android app opens links whose query is up to 2,000 characters, so a tip or a question stays
// under this with room to spare. Letters outside English take up to 9 characters each in a link.
export const LINK_MAX = 1900;

/** The stretch as a path of at most `max` characters (the finest simplification that fits), or null. */
export function tipPath(coords, max = 1400) {
  if (!(max > 0)) return null;
  for (const eps of [3, 5, 8, 12, 20, 35, 60]) {
    const path = encodePath(simplify(coords, eps));
    if (path.length <= max) return path;
  }
  return null;
}

export function formatTip({ mode, date, extra = null, path }) {
  return ['1', mode, ymd(date), Number.isFinite(extra) ? Math.round(extra) : '', path].join('.');
}

/** Read a "tip" value. Null when it is damaged or not a sensible stretch of road. */
export function parseTip(value) {
  const parts = String(value || '').split('.');
  if (parts.length !== 5 || parts[0] !== '1' || !MODES.includes(parts[1])) return null;
  const date = fromYmd(parts[2]);
  const extra = parts[3] === '' ? null : Number(parts[3]);
  if (!date || (extra !== null && (!/^-?\d+$/.test(parts[3]) || Math.abs(extra) > 6 * 3600))) return null;
  const coords = decodePath(parts[4]);
  if (!coords) return null;
  const length = cumulative(coords)[coords.length - 1];
  if (!(length >= 20 && length <= 300000)) return null;
  return { mode: parts[1], date, extra, path: parts[4], coords, length };
}

const point = (p) => `${(+p.lat).toFixed(6)},${(+p.lon).toFixed(6)}`;
const readPoint = (s) => {
  const [lat, lon] = String(s || '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
};
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** A link to a road tip. `to`/`name`: where it leads (optional), `note`: the sender's words (optional). */
export function tipLink({ tip, to, name, note }, base) {
  const q = new URLSearchParams();
  q.set('tip', formatTip(tip));
  if (to) {
    q.set('to', point(to));
    if (name) q.set('name', clean(name, 80));
  }
  if (note) q.set('note', clean(note, NOTE_MAX));
  return `${base}?${q}`;
}

/**
 * A tip link that fits LINK_MAX, with the road simplified as far as needed, or null when even the
 * coarsest road does not fit beside the note and the name.
 */
export function fitTipLink({ coords, mode, date, extra, to, name, note }, base) {
  const rest = tipLink({ tip: { mode, date, extra, path: '' }, to, name, note }, '').length;
  const path = tipPath(coords, Math.min(1400, LINK_MAX - rest));
  return path ? tipLink({ tip: { mode, date, extra, path }, to, name, note }, base) : null;
}

/** A link asking how to get to a place: the place and the question, nothing about the asker. */
export function askLink({ mode, to, name, question }, base) {
  const make = (text) => {
    const q = new URLSearchParams();
    q.set('ask', '1');
    if (mode && mode !== 'drive') q.set('mode', mode);
    q.set('to', point(to));
    if (name) q.set('name', clean(name, 80));
    if (text) q.set('question', text);
    return `?${q}`;
  };
  // The question also goes in the message itself, so a link that would be too long keeps less of it.
  let text = question ? clean(question, QUESTION_MAX) : '';
  let query = make(text);
  while (query.length > LINK_MAX && text) {
    text = [...text].slice(0, -10).join('').trimEnd();
    query = make(text);
  }
  return `${base}${query}`;
}

/** The tip and question parts of a link's query string: { tip?, ask? }. */
export function parseTipParams(p) {
  const out = {};
  const to = readPoint(p.get('to'));
  const name = clean(p.get('name'), 80);
  const tip = parseTip(p.get('tip'));
  if (tip) out.tip = { ...tip, to, name: to ? name : '', note: clean(p.get('note'), NOTE_MAX) };
  else if (p.get('ask') === '1' && to) {
    out.ask = { mode: MODES.includes(p.get('mode')) ? p.get('mode') : 'drive', to, name, question: clean(p.get('question'), QUESTION_MAX) };
  }
  return out;
}

/** Whole days since a tip was shared (0 for today, or for a date in the future). */
export function tipAge(date, now = new Date()) {
  const a = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((b - a) / 86400000));
}

/** The road tip as a remembered road choice (Disha keeps to it whatever start the trip has). */
export function tipChoice(tip) {
  const c = tip.coords;
  return {
    kind: 'keep', force: true, mode: tip.mode, coords: c, name: '', instead: '',
    approach: [c[0][0], c[0][1], null], exit: [c[c.length - 1][0], c[c.length - 1][1], null],
  };
}

const GOOGLE_MODES = { drive: 'driving', moto: 'two-wheeler', walk: 'walking', bike: 'bicycling' };

/**
 * The tip in Google Maps, for someone who wants their usual app. Points along the stretch go as
 * waypoints (at most three, the mobile browser limit), so Google Maps treats them as stops and may
 * still choose its own roads between them: say so before opening it.
 */
export function googleMapsLink({ coords, to, mode }) {
  const cum = cumulative(coords);
  const len = cum[cum.length - 1];
  const at = (f) => pointAlong(coords, cum, len * f).coord;
  const shares = to ? [0.1, 0.5, 0.9] : [0.1, 0.5];
  const end = to ? { lat: to.lat, lon: to.lon } : { lat: coords[coords.length - 1][1], lon: coords[coords.length - 1][0] };
  const q = new URLSearchParams();
  q.set('api', '1');
  q.set('destination', point(end));
  q.set('waypoints', shares.map((f) => { const c = at(f); return point({ lat: c[1], lon: c[0] }); }).join('|'));
  q.set('travelmode', GOOGLE_MODES[mode] || 'driving');
  return `https://www.google.com/maps/dir/?${q}`;
}

/**
 * The tip as plain text for a message, readable without the app, in the language of `t`. `steps` are
 * the turn-by-turn instructions along the stretch, in that language; `fmt(m)` writes a distance.
 */
export function tipSummary({ t, steps = [], length, extra = null, mode, date, name, note, fmt, dateText }) {
  const modeName = { drive: t('Drive'), moto: t('Two-wheeler'), walk: t('Walk'), bike: t('Cycle') }[mode] || '';
  const lines = [];
  lines.push(name ? t('Road tip for getting to {name}: take this way for {length}.', { name, length: fmt(length) }) : t('Road tip: take this way for {length}.', { length: fmt(length) }));
  const said = steps.map((s) => clean(s, 140)).filter(Boolean).slice(0, 8);
  said.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  if (Number.isFinite(extra)) {
    const min = Math.round(extra / 60);
    lines.push(min >= 1 ? t('About {min} min longer than the usual way (estimate).', { min })
      : min <= -1 ? t('About {min} min shorter than the usual way (estimate).', { min: -min })
        : t('About the same time as the usual way (estimate).'));
  }
  lines.push(t('For: {mode}. Shared {date}.', { mode: modeName, date: dateText || ymd(date) }));
  if (note) lines.push(t('Note: {note}', { note: clean(note, NOTE_MAX) }));
  return lines.join('\n');
}
