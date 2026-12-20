// The same camera listed twice: by id, by the same feed address, or (across two sources) at the
// same spot under the same name. The first one listed is kept.

import { mediaKey } from './record.mjs';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function dedupe(records) {
  const kept = [], dupes = [];
  const ids = new Set(), media = new Map(), spots = new Map();
  for (const r of records) {
    if (ids.has(r.id)) { dupes.push({ id: r.id, of: r.id, why: 'same id' }); continue; }
    const mk = mediaKey(r);
    if (media.has(mk)) { dupes.push({ id: r.id, of: media.get(mk), why: 'same feed' }); continue; }
    const spot = `${r.lat.toFixed(4)},${r.lon.toFixed(4)}|${norm(r.name)}`;
    const other = spots.get(spot);
    if (other && other.src !== r.src) { dupes.push({ id: r.id, of: other.id, why: 'same place and name' }); continue; }
    ids.add(r.id);
    media.set(mk, r.id);
    if (!other) spots.set(spot, r);
    kept.push(r);
  }
  return { kept, dupes };
}
