// Places of one category around a point ("ATMs near me"). Who answers is a list of providers in
// js/config.js (`nearby.providers`), so a service can be added, removed or replaced here without
// touching the screens.
//
// A provider = {
//   complete,  // true when "nothing found" from it can be trusted
//   search(cat, { center: [lon, lat], signal, limit, nameLang }) -> { places, radius }
// }
// `places` are Place objects (js/search.js) with `distance`, nearest first; `radius` is how far it
// looked, in metres. It throws when the service could not answer. An error with `elsewhere: true` says
// that it has no data for this part of the world, which does not count as a failure.

import { CONFIG } from './config.js';
import { getJSON, limiter, isAbort, abortError } from './net.js';
import { haversine } from './geo.js';
import { overpass, overpassToPlaces, categoryQuery, photonToPlace } from './search.js';
import { openOwnPlaces } from './ownplaces.js';
import { onPhone } from './onphone.js';

// How far to look, one step after the other until there are `enough` places. One Overpass answer
// holds up to `fetch` places; if that is full, `crowded` metres are searched on their own as well.
// `far`: our own files cost no server anything, so where there is nothing at all they look further.
export const NEARBY = { radii: [2000, 5000, 10000], far: [25000, 50000], enough: 5, fetch: 600, crowded: 600 };

/** Look further and further, in something that costs no server anything: everything within `radius` at a time. */
async function widen(look, center, { reach = Infinity, limit, toPlaces }) {
  let places = [], radius = 0;
  for (const r of [...NEARBY.radii, ...NEARBY.far].filter((m) => m <= reach)) {
    if (r > 10000 && places.length) break;
    radius = r;
    places = toPlaces((await look(r)).filter((el) => haversine(center[1], center[0], el.lat, el.lon) <= r)).slice(0, limit);
    if (places.length >= NEARBY.enough) break;
  }
  return { places, radius };
}

// The maps that are saved on this phone. They end somewhere, so "nothing" from them is only believed when
// nobody else can tell.
const phoneProvider = {
  complete: false,
  async search(cat, { center, limit, nameLang, reach }) {
    const look = await onPhone.places.open(cat, center);
    const found = await widen(look, center, { reach, limit, toPlaces: (list) => list.map((el) => { const p = onPhone.places.toPlace(el, { nameLang }); p.distance = haversine(center[1], center[0], p.lat, p.lon); return p; }).sort((a, b) => a.distance - b.distance) });
    return { ...found, saved: true };
  },
};

// Our own files hold every place of a square, so nothing is cut off and `crowded` is not needed.
const ownProvider = {
  complete: true,
  first: true, // also after a failure: it is the quickest, and the only one that knows all of India
  async search(cat, { center, signal, limit, nameLang, reach = Infinity }) {
    const look = await openOwnPlaces(cat, center, { signal });
    return widen(look, center, { reach, limit, toPlaces: (elements) => overpassToPlaces({ elements }, center, { limit, nameLang }) });
  },
};

const overpassProvider = {
  complete: true,
  async search(cat, { center, signal, limit, nameLang }) {
    const found = new Map();
    const look = async (radius) => {
      const json = await overpass(categoryQuery(cat, center, radius, NEARBY.fetch), { signal });
      for (const el of json.elements) found.set(`${el.type}${el.id}`, el);
      return json.elements.length >= NEARBY.fetch; // cut off: not in order of distance
    };
    let radius = 0;
    try {
      for (const r of NEARBY.radii) {
        const cut = await look(r);
        radius = r;
        // A crowded place has more than one answer holds, and those left out may be the nearest.
        if (cut && r === NEARBY.radii[0]) await look(NEARBY.crowded);
        if (found.size >= NEARBY.enough) break;
      }
    } catch (e) {
      if (isAbort(e) || !found.size) throw e; // a wider search that fails does not undo what was found
    }
    return { places: overpassToPlaces({ elements: [...found.values()] }, center, { limit, nameLang }), radius };
  },
};

/** The main tags of a category as Photon's "key:value" filters, read from its Overpass selectors. */
export function photonTags(cat) {
  const out = [];
  for (const sel of cat.sel) {
    const [first, ...rest] = [...sel.matchAll(/\["([^"]+)"(!?[=~])"([^"]*)"\]/g)];
    // Photon knows one tag of a place: "a bank that also has an ATM" cannot be asked.
    if (!first || rest.some(([, , op]) => !op.startsWith('!'))) continue;
    const [, key, op, value] = first;
    for (const v of op === '~' ? value.replace(/^\^\(|\)\$$/g, '').split('|') : [value]) out.push(`${key}:${v}`);
  }
  return out;
}

// Photon gives the nearest first, so one question is enough. It has no opening hours, and leaves out
// many places without a name, so an empty answer from it does not prove that there is nothing.
const photonProvider = {
  complete: false,
  async search(cat, { center, signal, limit }) {
    const radius = NEARBY.radii[NEARBY.radii.length - 1];
    // dedupe=0: else two ATMs of one bank in the same postcode count as one
    const q = new URLSearchParams({ lat: center[1].toFixed(5), lon: center[0].toFixed(5), radius: String(radius / 1000), limit: String(limit), lang: 'en', dedupe: '0' });
    for (const tag of photonTags(cat)) q.append('osm_tag', tag);
    const json = await limiter('photon', CONFIG.throttle.photon).run(() => getJSON(`${CONFIG.photon}/reverse?${q}`, { signal, timeout: 10000 }), signal);
    if (!Array.isArray(json?.features)) throw new Error('Photon sent no data');
    const places = new Map();
    for (const f of json.features) {
      const p = photonToPlace(f);
      if (!p) continue;
      p.distance = haversine(center[1], center[0], p.lat, p.lon);
      if (p.distance > radius) continue;
      if (!f.properties.name) { p.name = ''; p.unnamed = true; } // not the name of its street
      places.set(p.id, p);
    }
    return { places: [...places.values()].sort((a, b) => a.distance - b.distance).slice(0, limit), radius };
  },
};

export const PROVIDERS = { disha: ownProvider, phone: phoneProvider, overpass: overpassProvider, photon: photonProvider };

const failedAt = new Map(); // provider id -> when it last failed

/**
 * One error for the screen. `why` is 'offline' when this phone could not get through, 'busy' when a
 * service answered but could not help, or missing when that cannot be told.
 */
function whatWentWrong(errors) {
  const err = new Error(errors.map(({ id, e }) => `${id}: ${e.message}`).join('; ') || 'No service could tell what is nearby');
  // Browsers do not tell a lost connection from a refusal, except for our own files: those come from
  // where the app itself comes from, so there it is the connection.
  const noAnswer = (e) => e instanceof TypeError || e.name === 'TimeoutError';
  if (globalThis.navigator?.onLine === false || errors.some(({ id, e }) => id === 'disha' && noAnswer(e))) err.why = 'offline';
  else if (errors.some(({ e }) => e.status || e instanceof SyntaxError)) err.why = 'busy';
  return err;
}

/**
 * Category search around `center` ([lon, lat]), whatever the map shows -> { places, radius, provider }.
 * Asks the first provider; the next one joins when that fails or takes longer than `patience`. The
 * first to find something wins. An empty list means that a provider that knows really answered
 * "nothing here"; when none could, this throws.
 */
export async function searchCategory(cat, { center, signal, limit = 40, nameLang = 'en', reach, ids = CONFIG.nearby.providers, providers = PROVIDERS, patience = CONFIG.nearby.patienceMs, retryAfter = CONFIG.nearby.retryAfterMs } = {}) {
  if (signal?.aborted) throw abortError(signal);
  // One that failed a moment ago goes last, so that not every tap has to wait for it.
  const resting = (id) => !providers[id].first && Date.now() - (failedAt.get(id) ?? -Infinity) < retryAfter;
  // The phone only knows the maps that are saved on it. Without internet it goes first.
  const here = ids.filter((id) => id !== 'phone' || onPhone.places?.covers(center));
  const queue = [...here.filter((id) => !resting(id)), ...here.filter(resting)];
  if (here.includes('phone') && onPhone.places.isOffline()) queue.unshift(...queue.splice(queue.indexOf('phone'), 1));
  const ctl = new AbortController(); // stops the others once there is an answer
  let timer, onAbort;
  try {
    return await new Promise((resolve, reject) => {
      let running = 0, empty = null;
      const errors = [];
      onAbort = () => reject(abortError(signal));
      signal?.addEventListener('abort', onAbort, { once: true });
      const next = () => {
        clearTimeout(timer);
        const id = queue.shift();
        if (!id) {
          if (running) return;
          // The phone found nothing, and nobody else answered. Without internet that is the answer there is.
          Promise.resolve(empty ? onPhone.places.failed() : true).then((there) => { if (there) reject(whatWentWrong(errors)); else resolve(empty); });
          return;
        }
        running++;
        if (queue.length) timer = setTimeout(next, queue[0] === 'phone' ? Math.min(patience, 2500) : patience);
        providers[id].search(cat, { center, signal: ctl.signal, limit, nameLang, reach }).then((r) => {
          failedAt.delete(id);
          if (r.places.length || providers[id].complete) resolve({ ...r, provider: id });
          else { if (r.saved) empty = { ...r, provider: id }; running--; next(); }
        }, (e) => {
          if (ctl.signal.aborted) return;
          if (!e.elsewhere) { failedAt.set(id, Date.now()); errors.push({ id, e }); }
          running--;
          next();
        });
      };
      next();
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    ctl.abort();
  }
}

/** For tests: forget which providers failed. */
export const forgetFailures = () => failedAt.clear();
