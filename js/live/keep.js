// Disha Live on this phone: cameras the person saved, and cameras they hid. Kept in this
// browser's storage like everything else in Disha; nothing is sent anywhere.

import { getJSON, setJSON, emit } from '../storage.js';

const SAVED = 'live:saved';
const HIDDEN = 'live:hidden';
const MAX_SAVED = 100;
const MAX_HIDDEN = 500;

export const savedCameras = () => {
  const list = getJSON(SAVED, []);
  return Array.isArray(list) ? list.filter((c) => c && typeof c.id === 'string' && Number.isFinite(c.lat) && Number.isFinite(c.lon)) : [];
};

export const isSaved = (id) => savedCameras().some((c) => c.id === id);

/** Save or unsave. Returns true when it is now saved. */
export function toggleSaved(rec) {
  const list = savedCameras();
  const i = list.findIndex((c) => c.id === rec.id);
  if (i >= 0) list.splice(i, 1);
  else list.unshift({ id: rec.id, name: rec.name, lat: rec.lat, lon: rec.lon, kind: rec.kind, src: rec.src, region: rec.region || '', ts: Date.now() });
  setJSON(SAVED, list.slice(0, MAX_SAVED));
  emit('live-saved');
  return i < 0;
}

export function removeSaved(id) {
  setJSON(SAVED, savedCameras().filter((c) => c.id !== id));
  emit('live-saved');
}

export const hiddenIds = () => new Set(getJSON(HIDDEN, []));

export function hideCamera(id) {
  const ids = [...hiddenIds()].filter((x) => x !== id);
  ids.unshift(id);
  setJSON(HIDDEN, ids.slice(0, MAX_HIDDEN));
  emit('live-hidden');
}

export function unhideAll() {
  setJSON(HIDDEN, []);
  emit('live-hidden');
}
