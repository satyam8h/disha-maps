// Where the car is parked: saved on this device, shown on the map, one tap to walk back to it.

/** "just now", "12 min ago", "3 h ago", "yesterday", "5 days ago". */
export function parkedAgo(ts, now = Date.now()) {
  const secs = Math.max(0, Math.floor((now - ts) / 1000));
  if (secs < 90) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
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
