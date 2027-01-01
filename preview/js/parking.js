import { t } from './i18n.js';
// Where the car is parked: saved on this device, shown on the map, one tap to walk back to it.

/** t("just now"), "12 min ago", "3 h ago", t("yesterday"), "5 days ago". */
export function parkedAgo(ts, now = Date.now()) {
  const secs = Math.max(0, Math.floor((now - ts) / 1000));
  if (secs < 90) return t('just now');
  const mins = Math.floor(secs / 60);
  if (mins < 60) return t('{n} min ago', { n: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('{n} h ago', { n: hrs });
  const days = Math.floor(hrs / 24);
  return days === 1 ? t('yesterday') : t('{n} days ago', { n: days });
}

/** The saved parking spot as a place the rest of the app can open (null if nothing is saved). */
export function parkingPlace(p) {
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return null;
  return {
    id: 'parked-car',
    name: 'Parked car',
    address: p.address || '',
    lat: p.lat,
    lon: p.lon,
    kind: 'parking',
    label: 'Saved parking',
    isPin: true,
    isParking: true,
    parkedAt: p.ts || Date.now(),
    source: 'parking',
  };
}
