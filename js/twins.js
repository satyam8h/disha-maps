// Is the place that somebody wants to add there already? Pure functions, no DOM, no network.

import { keys } from './fold.js';
import { haversine } from './geo.js';
import { kindInfo } from './kinds.js';
import { LONG } from './moreplaces.js';

// Words that say what a place is, not which one
const COMMON = new Set(keys(`the and of a an new old shop store stores general medical medicals hall pharmacy clinic hospital nursing home school public high middle primary
  academy college institute coaching centre center classes hotel restaurant dhaba cafe tea stall sweets bakery bank atm branch petrol pump fuel station filling service garage
  repair works auto mobile mobiles electronics electric electrical hardware cloth house garments collection salon parlour beauty temple mandir masjid mosque church gurudwara shri sri shree
  maa dr doctor near road chowk bazar market office post police thana panchayat bhawan marriage palace lawn library gym fitness traders enterprises
  दुकान स्टोर जनरल मेडिकल हॉल क्लिनिक अस्पताल स्कूल विद्यालय होटल मंदिर बैंक श्री मां डॉ`));
const CHAIN = new Set(['bank', 'atm', 'fuel', 'post']); // the next branch can be one street on

const wordsOf = (name) => { const words = keys(name).flatMap((w) => (LONG[w] ? keys(LONG[w]) : [w])), own = words.filter((w) => !COMMON.has(w)); return { words, own }; };
/** 0 (nothing in common) to 1 (the same) */
export function alike(a, b) {
  const x = wordsOf(a), y = wordsOf(b);
  if (x.words.join(' ') === y.words.join(' ')) return 1;
  if (!x.own.length || !y.own.length) return 0;
  const both = x.own.filter((w) => y.own.includes(w)).length;
  return both / Math.max(Math.min(x.own.length, y.own.length), 1) * (both >= Math.max(x.own.length, y.own.length) / 2 ? 0.9 : 0.5);
}

/**
 * @param place { name, kind, lat, lon } (kind: one of kinds.js)
 * @param others [{ name, kind, lat, lon, spot }]   spot 2: only roughly there, so the same one can be further off
 * @returns those that may be the same, the nearest first, with their distance `m`
 */
export function findTwins(place, others, { most = 3 } = {}) {
  const group = kindInfo(place.kind).group, out = [];
  for (const o of others) {
    if (!o.name) continue;
    const m = haversine(place.lat, place.lon, o.lat, o.lon), same = kindInfo(o.kind).group === group, like = alike(place.name, o.name);
    const reach = CHAIN.has(place.kind) ? (o.spot === 2 ? 500 : 120) : o.spot === 2 ? 1500 : 300;
    const bare = like === 1 && !wordsOf(place.name).own.length; // "Medical Store" is every second one
    if (like >= 0.6 && m <= (bare ? 60 : same ? reach : Math.min(reach, 150))) out.push({ ...o, m, like });
  }
  return out.sort((a, b) => b.like - a.like || a.m - b.m).filter((o, i, l) => l.findIndex((x) => alike(x.name, o.name) === 1 && haversine(x.lat, x.lon, o.lat, o.lon) < 60) === i).slice(0, most).sort((a, b) => a.m - b.m);
}
