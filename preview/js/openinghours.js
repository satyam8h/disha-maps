// A small, dependency-free parser and evaluator for the common subset of OpenStreetMap's
// `opening_hours` syntax. Anything it cannot read safely is reported as `ok: false`, and the
// caller shows the raw text instead of guessing.
//
// Supported: "24/7", weekday lists and ranges (Mo-Fr, Sa,Su, Fr-Mo), several time ranges
// per day, overnight spans (18:00-02:00), "off"/"closed", "open", rules separated by ";"
// (later rules override earlier ones for the days they name), the first to fifth or last such day
// of a month (Sa[2,4] off: banks in India). "PH"/"SH" rules are ignored.
// Not supported: months, week numbers, dates, sunrise/sunset, conditions.

import { dayLabel, fmtClock } from './format.js';
import { t, formatLocale } from './i18n.js';

const DAYS = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'];
const SEL_TOKEN = '(?:mo|tu|we|th|fr|sa|su|ph|sh)(?:\\s*-\\s*(?:mo|tu|we|th|fr|sa|su))?';
const SELECTOR_RE = new RegExp(`^(${SEL_TOKEN}(?:\\s*,\\s*${SEL_TOKEN})*)\\s*(.*)$`, 'i');
const TIME_RANGE_RE = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;
const TIME_OPEN_END_RE = /^(\d{1,2}):(\d{2})\s*\+$/;

const NTH_RE = /^(mo|tu|we|th|fr|sa|su)\s*\[\s*(-?[1-5](?:\s*[,-]\s*-?[1-5])*)\s*\]\s*(.*)$/i;

const emptyDays = () => Array.from({ length: 7 }, () => []);

function expandDays(selector) {
  const set = new Set();
  let holidays = false;
  for (const tok of selector.split(',')) {
    const t = tok.trim().toLowerCase();
    if (t === 'ph' || t === 'sh') { holidays = true; continue; }
    const [a, b] = t.split('-').map((x) => DAYS.indexOf(x.trim()));
    if (b === undefined || Number.isNaN(b)) { set.add(a); continue; }
    for (let i = a; ; i = (i + 1) % 7) { set.add(i); if (i === b) break; }
  }
  return { days: [...set], holidays };
}

function parseTimes(text) {
  const out = [];
  for (const part of text.split(',')) {
    const p = part.trim();
    let m = p.match(TIME_RANGE_RE);
    if (m) {
      const s = +m[1] * 60 + +m[2];
      let e = +m[3] * 60 + +m[4];
      if (+m[1] > 24 || +m[3] > 24 || +m[2] > 59 || +m[4] > 59) return null;
      if (e <= s) e += 1440; // runs past midnight (18:00-02:00), or 24:00
      out.push([s, e]);
      continue;
    }
    m = p.match(TIME_OPEN_END_RE);
    if (m) { out.push([+m[1] * 60 + +m[2], 1440]); continue; }
    return null;
  }
  return out;
}

export function parseOpeningHours(input) {
  const raw = String(input ?? '').trim();
  const res = { raw, ok: false, is247: false, days: emptyDays(), nth: [] };
  if (!raw) return res;
  const s = raw.replace(/[–—−]/g, '-').replace(/\s+/g, ' ').replace(/\|\|/g, ';').replace(/;\s*$/, '').trim();
  if (/^24\/7$/i.test(s)) {
    res.ok = true; res.is247 = true;
    res.days = DAYS.map(() => [[0, 1440]]);
    return res;
  }
  if (/(sunrise|sunset|dawn|dusk|week|easter|unknown|\d{4}|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b)/i.test(s)) return res;

  let sawRule = false;
  for (const part of s.split(';')) {
    const rule = part.replace(/"[^"]*"/g, '').trim();
    if (!rule) continue;
    let days = [0, 1, 2, 3, 4, 5, 6];
    let rest = rule, nth = null;
    const one = rule.match(NTH_RE), m = one ? null : rule.match(SELECTOR_RE);
    if (one) {
      nth = whichOnes(one[2]);
      days = [DAYS.indexOf(one[1].toLowerCase())];
      rest = one[3].trim();
    } else if (m) {
      const sel = expandDays(m[1]);
      rest = m[2].trim();
      if (!sel.days.length) { sawRule = true; continue; } // PH-only rule: ignore
      days = sel.days;
    }
    let intervals;
    if (/^(off|closed)$/i.test(rest)) intervals = [];
    else if (/^open$/i.test(rest)) intervals = [[0, 1440]];
    else {
      intervals = parseTimes(rest);
      if (!intervals) return { ...res, ok: false };
    }
    if (nth) res.nth.push({ day: days[0], nth, spans: intervals });
    else for (const d of days) { res.days[d] = intervals.map((x) => x.slice()); res.nth = res.nth.filter((n) => n.day !== d); }
    sawRule = true;
  }
  res.ok = sawRule;
  return res;
}

/** "1,3-5,-1" -> the numbers. */
function whichOnes(list) {
  const out = new Set();
  for (const part of list.split(',')) {
    const m = part.trim().match(/^(-?\d)(?:\s*-\s*(\d))?$/);
    if (m) for (let i = +m[1]; i <= +(m[2] ?? m[1]); i++) out.add(i);
  }
  return out;
}

/** The hours of one date. The second Saturday of a month can have others than the third. */
function spansOn(parsed, date) {
  const d = (date.getDay() + 6) % 7, n = Math.ceil(date.getDate() / 7);
  const left = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate() - date.getDate(), fromEnd = -(Math.floor(left / 7) + 1);
  return [...(parsed.nth || [])].reverse().find((r) => r.day === d && (r.nth.has(n) || r.nth.has(fromEnd)))?.spans ?? parsed.days[d];
}

function merge(spans) {
  const sorted = spans.slice().sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const sp of sorted) {
    const last = out[out.length - 1];
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]);
    else out.push([sp[0], sp[1]]);
  }
  return out;
}

/**
 * Is the place open at `now`? Returns { state: 'open' | 'closed' | 'unknown', text, soon, changeAt }.
 * Times use the device clock, so they are only exact when you are in the place's time zone.
 */
export function openStatus(parsed, now = new Date(), locale = formatLocale()) {
  if (!parsed || !parsed.ok) return { state: 'unknown', text: '', soon: false, changeAt: null };
  if (parsed.is247) return { state: 'open', text: t('Open 24 hours'), soon: false, changeAt: null };

  const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const spans = [];
  for (let off = -1; off <= 7; off++) {
    for (const [s, e] of spansOn(parsed, new Date(now.getFullYear(), now.getMonth(), now.getDate() + off))) spans.push([off * 1440 + s, off * 1440 + e]);
  }
  const merged = merge(spans);
  const at = (min) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, Math.round(min), 0, 0);
  const cur = merged.find(([s, e]) => s <= nowMin && nowMin < e);

  if (cur) {
    if (cur[1] - nowMin > 6 * 1440) return { state: 'open', text: t('Open 24 hours'), soon: false, changeAt: null };
    const closes = at(cur[1]);
    const when = dayLabel(closes, now, locale);
    const clock = fmtClock(closes, locale);
    const soon = cur[1] - nowMin <= 60;
    // The day word sits in its own placeholder so another language can put it before the time.
    const text = when === 'today'
      ? (soon ? t('Closing soon · {time}', { time: clock }) : t('Open · Closes {time}', { time: clock }))
      : (soon ? t('Closing soon · {time} {day}', { time: clock, day: t(when) }) : t('Open · Closes {time} {day}', { time: clock, day: t(when) }));
    return { state: 'open', text, soon, changeAt: closes };
  }
  const next = merged.find(([s]) => s > nowMin);
  if (!next) return { state: 'closed', text: t('Closed'), soon: false, changeAt: null };
  const opens = at(next[0]);
  const when = dayLabel(opens, now, locale);
  const soon = next[0] - nowMin <= 60;
  return {
    state: 'closed',
    text: when === 'today' ? t('Closed · Opens {time}', { time: fmtClock(opens, locale) }) : t('Closed · Opens {time} {day}', { time: fmtClock(opens, locale), day: t(when) }),
    soon,
    changeAt: opens,
  };
}

/** Seven rows Monday..Sunday for display: [{ day: 'Monday', text: '9:00 AM – 5:00 PM', today: true }]. */
export function weeklyTable(parsed, now = new Date(), locale = formatLocale()) {
  const todayIdx = (now.getDay() + 6) % 7;
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const clock = (min) => fmtClock(new Date(2024, 0, 1, 0, min % 1440), locale);
  return DAYS.map((_, i) => {
    const day = fmt.format(new Date(2024, 0, 1 + i)); // 1 Jan 2024 was a Monday
    let text;
    if (parsed.is247) text = t('Open 24 hours');
    else {
      const spans = merge(spansOn(parsed, new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((i - todayIdx + 7) % 7)))); // (of the coming one)
      if (!spans.length) text = t('Closed');
      else if (spans.length === 1 && spans[0][0] === 0 && spans[0][1] >= 1440) text = t('Open 24 hours');
      else text = spans.map(([s, e]) => `${clock(s)} – ${clock(e)}`).join(', ');
    }
    return { day, text, today: i === todayIdx };
  });
}

/** "Sa[2,4] off" in words, or "" when every week is alike. */
export function weeksNote(parsed) {
  if (!parsed?.ok || !parsed.nth?.length) return '';
  const [r] = parsed.nth;
  return parsed.nth.length === 1 && r.day === 5 && !r.spans.length && [...r.nth].join() === '2,4' ? t('Closed on the 2nd and 4th Saturday of the month') : t('Not the same every week. This is the coming week.');
}
