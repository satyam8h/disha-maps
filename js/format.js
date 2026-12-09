// Formatting helpers for distances, durations and clock times. Pure functions.

const FT_PER_M = 3.28084;
const M_PER_MILE = 1609.344;

/** "350 m", "3.2 km", "24 km", "300 ft", "1.4 mi". */
export function fmtDistance(m, units = 'metric') {
  if (!Number.isFinite(m)) return '';
  m = Math.max(0, m);
  if (units === 'imperial') {
    const ft = m * FT_PER_M;
    if (ft < 500) return `${Math.round(ft / 10) * 10} ft`;
    const mi = m / M_PER_MILE;
    return `${mi < 10 ? Math.round(mi * 10) / 10 : Math.round(mi)} mi`;
  }
  const r = m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10;
  if (r < 1000) return `${r} m`;
  const km = m / 1000;
  return `${km < 10 ? Math.round(km * 10) / 10 : Math.round(km)} km`;
}

/** "5 min", "1 hr 5 min", "2 hr", "1 d 3 hr". Never shows "0 min". */
export function fmtDuration(sec) {
  if (!Number.isFinite(sec)) return '';
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), mm = min % 60;
  if (h < 24) return mm ? `${h} hr ${mm} min` : `${h} hr`;
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? `${d} d ${hh} hr` : `${d} d`;
}

/** Compact duration for tight spaces: "5m", "1h 5m". */
export function fmtDurationShort(sec) {
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60), mm = min % 60;
  return mm ? `${h}h ${mm}m` : `${h}h`;
}

export function fmtClock(date, locale) {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(date);
}

/** Distance as spoken aloud: "300 meters", "1.5 kilometers", "500 feet", "half a mile". */
export function fmtSpokenDistance(m, units = 'metric') {
  if (units === 'imperial') {
    const ft = m * FT_PER_M;
    if (ft < 1000) return `${Math.max(50, Math.round(ft / 50) * 50)} feet`;
    const mi = m / M_PER_MILE;
    if (mi < 0.65) return 'half a mile';
    const r = Math.round(mi * 10) / 10;
    return r === 1 ? 'one mile' : `${r} miles`;
  }
  if (m < 950) {
    const r = m < 150 ? Math.max(20, Math.round(m / 10) * 10) : Math.round(m / 50) * 50;
    return `${r} meters`;
  }
  const km = Math.round((m / 1000) * 10) / 10;
  return km === 1 ? 'one kilometer' : `${km} kilometers`;
}

export function lowerFirst(s) { return s ? s[0].toLowerCase() + s.slice(1) : s; }
export function upperFirst(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
export function titleCase(s) { return String(s).replace(/(^|\s)\S/g, (c) => c.toUpperCase()); }

/** Default units from a locale: imperial for the US, Liberia and Myanmar, metric elsewhere. */
export function defaultUnits(locale = 'en-IN') {
  const region = (locale.split('-')[1] || '').toUpperCase();
  return ['US', 'LR', 'MM'].includes(region) ? 'imperial' : 'metric';
}

/** "Today", "Tomorrow", "Mon" relative to `now`. */
export function dayLabel(date, now = new Date(), locale) {
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(date) - start(now)) / 86400000);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date);
}

export function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
