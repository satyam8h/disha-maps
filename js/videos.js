// Videos on a place's card, from the official YouTube channels of state tourism departments.
//
// Which video is about which place was worked out beforehand from the titles (videos/ of disha-live-data). Here a card
// only looks whether it is one of those places: near enough, and of the same name. A shop or hotel that is named after
// a temple is not the temple. Nothing of it holds up or breaks the card: without an answer there are simply no videos.

import { CONFIG } from './config.js';
import { getJSON } from './net.js';
import { haversine } from './geo.js';
import { isAreaKind } from './areas.js';
import { KINDS } from './kinds.js';

export const MOST = 4;
const KEEP_MS = 30 * 24 * 3600 * 1000; // YouTube lets an app keep its lists for 30 days

// What a place is. These words are no part of its own name, but they must not disagree: a mosque in Kovalam is not
// Kovalam Beach. (The same idea as in match.py there.)
const WHAT = {
  temple: 'temple temples mandir mandira kovil kshetram kshethram devasthan devasthanam dham kavu koil mandiram devalaya devasthana basadi basti derasar gompa monastery mahavihara math ashram मंदिर मन्दिर धाम आश्रम ക്ഷേത്രം', church: 'church basilica cathedral shrine', mosque: 'mosque masjid dargah juma मस्जिद दरगाह', synagogue: 'synagogue', gurudwara: 'gurudwara gurdwara takht takhat गुरुद्वारा',
  falls: 'waterfall waterfalls falls जलप्रपात', beach: 'beach ബീച്ച്', dam: 'dam barrage lake reservoir', lake: 'lake jheel jhil backwaters kund pokhar झील कुंड', hill: 'hill hills peak parvat pahad betta gudda mala para viewpoint mountain पर्वत पहाड़ी', museum: 'museum gallery संग्रहालय', stars: 'planetarium taramandal तारामंडल',
  palace: 'palace mahal haveli महल', fort: 'fort qila kila kotta किला', cave: 'cave caves गुफा', stupa: 'stupa pagoda स्तूप', park: 'park garden gardens udyan पार्क उद्यान', wild: 'sanctuary reserve wildlife wls अभयारण्य', island: 'island द्वीप', bridge: 'bridge setu', well: 'stepwell vav baori baoli bawdi', lighthouse: 'lighthouse', ghat: 'ghat घाट', tomb: 'tomb makbara मकबरा', ruins: 'ruins university mahavihara', pillar: 'pillar pillars स्तंभ', memorial: 'memorial smarak स्मारक',
};
const KIND_OF = new Map();
for (const [what, ws] of Object.entries(WHAT)) for (const w of ws.split(' ')) KIND_OF.set(w, [...(KIND_OF.get(w) || []), what]);
const PLAIN = new Set([...KIND_OF.keys(), ...('sahib district city municipality complex sree sri shri shree baba maa ma mata devi lord the of at in holy great st saint swami swamy thiru maha old ancient ' +
  'जिला श्री माँ मां बाबा माता देवी ജില്ല').split(' ')]);
const TRADE = /\b(hotel|lodge|resort|restaurant|caf[eé]|dhaba|store|stores|shop|mart|traders?|medical|pharmacy|clinic|hospital|school|college|academy|bank|atm|petrol|pump|motors?|jewell?ers|enterprises?|travels?|studio|salon|hostel|guest ?house|parking|station|halt|office|police|road|marg|nagar|colony|apartments?|hall|gate|bhandar|sweets|tailors?|electronics?|agency|services?)\b|होटल|स्टोर|मेडिकल|स्कूल|बैंक|दुकान/i;

/** One word, with the many spellings of one sound made alike: "Mundeshwari" and "Mundeswary". */
export function fold(w) {
  if (/[\u0900-\u0D7F]/.test(w)) return w.replace(/[\u093c\u200c\u200d]/g, '').replace(/ँ/g, 'ं').replace(/न्|म्/g, 'ं');
  if (!/[a-z0-9]/i.test(w.normalize('NFKD'))) return w; // Urdu and other scripts: only the very same word
  let s = w.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/'s?$|[^a-z0-9]/g, '');
  for (const [a, b] of [['ph', 'f'], ['zh', 'l'], ['sh', 's'], ['th', 't'], ['dh', 'd'], ['bh', 'b'], ['kh', 'k'], ['gh', 'g'], ['ch', 'c'], ['jh', 'j'], ['ee', 'i'], ['oo', 'u'], ['ou', 'u'], ['w', 'v'], ['z', 's'], ['y', 'i']]) s = s.replaceAll(a, b);
  return s.replace(/(.)\1+/g, '$1').replace(/^([a-z]{3}.*?)[ah]+$/, '$1');
}
const wordsOf = (s) => String(s || '').replace(/\(.*?\)/g, ' ').match(/[\p{L}\p{M}\p{N}\u200c\u200d’']+/gu) || [];
/** The name without what the place is, as one string; of "Lake Temple", where nothing is left, all of it. */
export function keyOf(name) {
  const ws = wordsOf(name), own = ws.filter((w) => !PLAIN.has(w.toLowerCase()));
  return (own.length ? own : ws).map(fold).join('');
}

const kindsIn = (name) => wordsOf(name).flatMap((w) => KIND_OF.get(w.toLowerCase()) || []);
const agree = (a, b, kind) => { const x = kindsIn(a), y = kindsIn(b).length ? kindsIn(b) : KIND_OF.get(kind) || []; return !x.length || !y.length || x.some((k) => y.includes(k)); };

/** Is the place of the card the one that these videos are about? `where`: names of towns and the state, which may follow a name. `kind`: what it is, for a name that does not say. */
export function isIt(place, names, where = new Set(), kind = '') {
  const mine = [...new Set([place.name, ...Object.values(place.names || {})].filter((n) => typeof n === 'string' && n))];
  const same = (n, key = keyOf(n)) => !!key && names.some((x) => keyOf(x) === key && agree(n, x, kind));
  return mine.some((n) => {
    if (TRADE.test(n)) return names.includes(n);
    if (same(n)) return true;
    const ws = wordsOf(n.split(',')[0]); // "Mahavir Mandir Patna", "ISKCON Temple, Patna"
    while (ws.length > 1 && where.has(fold(ws[ws.length - 1]))) ws.pop();
    return ws.length > 0 && same(ws.join(' '));
  });
}

const files = new Map(); // state -> the promise of its file
function fileOf(state) {
  if (!files.has(state)) {
    files.set(state, getJSON(`${CONFIG.videos.data}${state}.json`, { timeout: 12000 }).then((f) => {
      if (!(Date.now() - Date.parse(f.at) < KEEP_MS)) return { places: [], by: {}, where: new Set() };
      return { ...f, where: new Set([state, 'india', ...f.places.filter((p) => p.a).flatMap((p) => p.n)].map(fold)) };
    }).catch((e) => { files.delete(state); throw e; }));
  }
  return files.get(state);
}

/** A business that is named after the sight is not the sight. */
const NOT_IT = new Set(['food', 'shop', 'stay', 'transit', 'auto', 'medical', 'edu', 'service', 'sport']);
/** -> photo-like entries for the row of photos (js/ui/photorow.js), at most MOST. */
export async function videosFor(place) {
  if (!CONFIG.videos || !Number.isFinite(place?.lat) || !place.name || place.isPin || place.isParking || NOT_IT.has(KINDS[place.kind]?.[2]) || globalThis.navigator?.onLine === false) return [];
  const states = Object.entries(CONFIG.videos.states).filter(([, [w, s, e, n]]) => place.lon >= w && place.lon <= e && place.lat >= s && place.lat <= n).map(([k]) => k);
  const area = isAreaKind(place.kind) || place.kind === 'locality', out = [];
  for (const f of await Promise.all(states.map((s) => fileOf(s).catch(() => null)))) {
    if (!f) continue;
    const near = f.places.map((p) => ({ p, d: haversine(place.lat, place.lon, p.la, p.lo) })).filter(({ p, d }) => !!p.a === area && d <= p.r && isIt(place, p.n, f.where, p.k)).sort((a, b) => a.d - b.d);
    for (const { p } of near) for (const [id, title, seconds, year, by] of p.v) {
      if (!/^[\w-]{11}$/.test(id) || out.some((x) => x.yt === id)) continue;
      out.push({ file: `youtube ${id}`, yt: id, title, seconds, year: String(year), image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, large: '', ratio: 16 / 9, page: `https://www.youtube.com/watch?v=${id}`, author: f.by[by] || '', licence: 'YouTube' });
    }
  }
  return out.slice(0, MOST);
}

/** Photos first, but the first video is seen without scrolling far. */
export function withVideos(photos, videos) {
  if (!videos.length) return photos;
  const at = photos.length ? 1 : 0;
  return [...photos.slice(0, at), videos[0], ...photos.slice(at, at + 3), ...videos.slice(1), ...photos.slice(at + 3)];
}
export const length = (s) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}` : Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
