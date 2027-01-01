// Small pieces of trip logic that do not need the screen: what to say when sharing an arrival
// time, and which trips can end with "I've parked here".

import { fmtClock, fmtDuration } from './format.js';
import { t } from './i18n.js';

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * The words for "share my arrival time". It is a snapshot of now, not live tracking: it holds the
 * destination and the clock time, and nothing about where you are.
 */
export function etaMessage({ name, seconds, now = Date.now(), locale } = {}) {
  const dest = tidy(name);
  const lead = dest ? t('On my way to {name}.', { name: dest }) : t('On my way.');
  if (!Number.isFinite(seconds) || seconds < 0) return lead;
  const when = fmtClock(new Date(now + seconds * 1000), locale);
  return `${lead} ${t('I should arrive around {when} ({left} to go).', { when, left: fmtDuration(seconds) })}`;
}

/** Only trips in a vehicle end with a parked car to remember. */
export function canPark(mode) {
  return mode === 'drive' || mode === 'moto';
}
