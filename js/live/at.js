// The live camera of a place on a card, if Disha Live has one: a temple's own stream on the temple's card, and
// on a town's card the stream that is in it. Like the map it shows one only while it is live, and the relay that
// knows is asked only when the place has a stream at all.

import { Catalog } from './catalog.js';
import { cellKey } from './data.js';
import { OnAir, onVideo } from './onair.js';
import { haversine } from '../geo.js';

const WITHIN = { city: 8000, town: 4000, village: 2000, suburb: 1500, locality: 1500 };
const COMMON = new Set(['temple', 'mandir', 'shree', 'shri', 'road', 'street', 'the', 'near', 'sri', 'temples', 'and', 'of', 'lord', 'village', 'town']);
const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 3 && !COMMON.has(w));

/** Is this camera on this place? Streams of different temples can be 300 metres apart, so the name decides. */
export function shows(cam, place) {
  const d = haversine(place.lat, place.lon, cam.lat, cam.lon), town = WITHIN[place.kind];
  if (town) return d < town;
  const mine = words(`${place.name} ${place.rawName || ''}`);
  return d < 500 && words(cam.name).some((w) => mine.includes(w));
}

let own = null;
export async function liveAt(ctx, place, { signal, catalog = null, air = null } = {}) {
  if (!Number.isFinite(place?.lat) || place.isPin || place.isParking || globalThis.navigator?.onLine === false) return null;
  const mine = () => (own ||= { catalog: new Catalog(), onAir: new OnAir() });
  catalog ||= ctx.liveCtl?.catalog || mine().catalog;
  await catalog.loadIndex();
  const key = cellKey(place.lon, place.lat);
  if (signal?.aborted || !catalog.hasCell(key)) return null;
  const cams = (await catalog.tile(key)).filter((c) => c.kind === 'live' && c.views[0]?.yt && shows(c, place));
  if (!cams.length) return null;
  air ||= ctx.liveCtl?.onAir || mine().onAir;
  await air.check();
  const on = cams.filter((c) => air.liveVideo(c.id)).sort((a, b) => haversine(place.lat, place.lon, a.lat, a.lon) - haversine(place.lat, place.lon, b.lat, b.lon))[0];
  return on ? onVideo(on, air.liveVideo(on.id)) : null;
}
