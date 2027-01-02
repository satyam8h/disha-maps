// Disha Live: the parts of "Live around the world" with no screen or network in them. Which part of the
// world a stream belongs to, what time it is there, and whether it is light, since a camera at night
// often shows little.

import { sunAt } from '../planet.js';
import { formatLocale } from '../i18n.js';

/** The parts of the world, in the order they are listed. */
export const AREAS = ['japan', 'asia', 'europe', 'americas', 'africa'];

/** The part of the world of a stream, from its country and time zone. */
export function areaOf(rec) {
  if (rec.cc === 'JP') return 'japan'; // so many that it is a part of its own
  const zone = String(rec.tz || '').split('/')[0];
  return { Europe: 'europe', Atlantic: 'europe', America: 'americas', Africa: 'africa' }[zone] || 'asia'; // Asia, Australia and the Pacific
}

/** Is there daylight at this spot? Counts the first ten minutes or so after sunset, when a camera still sees well. */
export function isLight(lat, lon, time = Date.now()) {
  const k = Math.PI / 180, sun = sunAt(time);
  const up = Math.cos(lat * k) * Math.sin(lon * k) * sun[0] + Math.sin(lat * k) * sun[1] + Math.cos(lat * k) * Math.cos(lon * k) * sun[2];
  return up > Math.sin(-3 * k);
}

/** "4:58 pm" in the stream's own time zone; '' when the zone is not known to this phone. */
export function clockThere(tz, time = Date.now(), locale = formatLocale()) {
  if (!tz) return '';
  try { return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(time); } catch { return ''; }
}

/** YouTube's cover picture of a stream. It is the owner's choice and often not the live view. */
export const coverOf = (video) => `https://i.ytimg.com/vi/${video}/mqdefault_live.jpg`;

/** The list in groups: [{ area, recs }], with those in daylight first in each. 'top' holds the picks. */
export function groupWorld(recs, { area = 'all', time = Date.now() } = {}) {
  const lit = new Map(recs.map((r) => [r.id, isLight(r.lat, r.lon, time)]));
  const sunFirst = (list) => [...list.filter((r) => lit.get(r.id)), ...list.filter((r) => !lit.get(r.id))];
  if (area === 'light') return [{ area: 'light', recs: recs.filter((r) => lit.get(r.id)) }].filter((g) => g.recs.length);
  const groups = [];
  if (area === 'all') groups.push({ area: 'top', recs: sunFirst(recs.filter((r) => r.pick)) });
  for (const a of AREAS) if (area === 'all' || area === a) groups.push({ area: a, recs: sunFirst(recs.filter((r) => areaOf(r) === a && !(area === 'all' && r.pick))) });
  return groups.filter((g) => g.recs.length);
}
