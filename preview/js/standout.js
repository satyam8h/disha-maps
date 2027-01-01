// Which places of moreplaces.js to draw when the map shows more of them than anyone could read: the ones people
// look for first (hospitals, colleges, malls, well-known names), spread over the whole screen, and not ten hotels in a
// row. Nobody rates these places, so the order comes from what they are, their name and how much is known about them.
// Pure functions, no DOM, no network.

import { kindFromTags, kindInfo } from './kinds.js';
import { bare } from './moreplaces.js';

// How much a kind is looked for from a distance. A kind that is not here gets OTHER.
const KIND = {
  attraction: 80, museum: 80, stadium: 78, zoo: 80, theme_park: 78, castle: 80, monument: 74, memorial: 66,
  hospital: 64, college: 68, mall: 84, cinema: 70, theatre: 64, railway: 84, subway: 76, airport: 90,
  police: 60, courthouse: 60, townhall: 52, embassy: 54, post: 50, fire: 54, library: 54,
  lodging: 54, restaurant: 54, cafe: 50, fast_food: 52, bank: 50, fuel: 54, grocery: 46, park: 50, worship: 50, school: 50,
  pharmacy: 42, clothing: 42, electronics: 40, bookshop: 42, gym: 38, shop: 34, bakery: 44, hall: 36, clinic: 34, lab: 32,
  coaching: 30, hardware: 24, car_service: 24, salon: 24, atm: 20, gas: 26, office: 8,
};
const OTHER = 28;

// The lists often have the wrong kind ("Dental Health Center" as a hospital): the full worth only if the name says so too.
const SAYS = {
  hospital: /hospitals?\b|aiims|medical college|nursing home|medanta|fortis|अस्पताल/i,
  college: /college|university|institute of|polytechnic|\biit\b|\bnit\b|\biim\b|vishwavidyalaya|mahavidyalaya|कॉलेज|विश्वविद्यालय/i,
  townhall: /collectorate|secretariat|sachivalaya|nagar nigam|municipal|block office|district|bhawan|bhavan|high commission|embassy|passport|panchayat|high court|vidhan/i,
  police: /police|thana|पुलिस|थाना/i,
  school: /school|vidyalaya|academy|convent|विद्यालय/i,
  attraction: /fort|palace|mahal|museum|temple|mandir|masjid|gurudwara|ghat|park|garden|zoo|tomb|memorial|monument|stupa|dam|falls|lake|beach|golghar|market|haat/i,
  museum: /museum|gallery|planetarium|संग्रहालय/i,
  stadium: /stadium|ground|maidan|sports complex|arena|स्टेडियम/i,
  zoo: /zoo|safari|park|udyan/i,
  theme_park: /park|world|land|fun|water/i,
  monument: /memorial|monument|statue|smarak|tomb|maqbara|gate|stambh|baoli|fort|mahal|temple|mandir/i,
};
const MALL = /\b(mall|city centre|city center|shopping complex|multiplex)\b(\W+\w+)?$/i;
// The big ones among the many small hospitals and colleges
const BIG = /\b(aiims|medical college|sadar|sub-?divisional|district hospital|govt\.?|government|memorial|multi ?-?super|super ?-?special\w*|cancer|heart|university|central|national)\b|विश्वविद्यालय/i;
const SMALL = /\b(dental|dentist|eye|skin|hair|ivf|fertility|piles|physio\w*|homoeo\w*|ayurved\w*|veterinary|pet|health ?care|maternity|clinic)\b/i;
// Nothing that has a door to walk in by, or no name at all
const NOT_A_PLACE = /\b(jeetbuzz|betting|casino|satta|escorts?|call girls?|blog|news)\b/i;
// A part of something else, or a seat of a company that nobody visits
const PART = /\b(atm|collection cent(er|re)|customer service point|csp|kiosk|ward|canteen|parking|gate no|branch office|franchise|consultan\w*|advocate|opd)\b/i;
// Names that most people in India know
const KNOWN = new RegExp(`\\b(${[
  'taj', 'hyatt', 'marriott', 'radisson', 'lemon tree', 'novotel', 'oberoi', 'itc', 'leela', 'the lalit', 'le meridien', 'holiday inn', 'ginger', 'shangri-?la',
  "mc ?donald'?s?", 'kfc', "domino'?s?", 'pizza hut', 'burger king', 'starbucks', 'cafe coffee day', "haldiram'?s?", 'bikanervala', 'barista', 'subway', 'saravana bhavan', 'barbeque nation', "wow! momo", 'chaayos',
  'd-?mart', 'reliance (fresh|smart|trends|digital|mart)', 'smart bazaar', 'big bazaar', 'vishal mega mart', 'croma', 'pantaloons', 'westside', 'zudio', 'shoppers stop', 'lifestyle', 'v-?mart', 'spencer\'?s', 'more supermarket', 'decathlon', 'ikea', 'fabindia', 'khadi', 'tanishq', 'vijay sales', 'bata', 'max fashion',
  'pvr', 'inox', 'cinepolis', 'aiims', 'apollo hospitals?', 'fortis', 'medanta', 'paras', 'manipal hospitals?', 'max (super|hospital)\\w*', 'narayana',
  'iit', 'nit', 'iim', 'kendriya vidyalaya', 'delhi public school', 'dav', 'st\\.? [a-z]+\'?s',
].join('|')})\\b`, 'i');

/** A name as it fits on a map: "Cult Fraser Road, Patna | Fitness Center in Fraser Road, Patna" -> "Cult Fraser Road". */
export function shortName(name) {
  const all = String(name || '').trim();
  if (all.length <= 26) return all;
  let s = all.split(/\s*[|/•~]\s*|\s+[-–—:]\s*|[-–—:]\s+/)[0].trim();
  s = s.replace(/\s*\([^)]*\)?\s*$/, '').trim();
  if (s.length > 26 && s.includes(',')) s = s.split(',')[0].trim();
  if (s.length < 3) s = all;
  if (s.length <= 38) return s;
  const cut = s.slice(0, 36), at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > 14 ? at : 36).replace(/[\s,.&-]+$/, '')}…`;
}

/** How much a place (an element of moreplaces.js) deserves to be seen from a distance: more is better. */
export function worth(el) {
  const tags = el.tags || {}, name = tags.name || '', kind = kindFromTags(tags);
  let n = KIND[kind] ?? OTHER;
  if (SAYS[kind] && !SAYS[kind].test(name) && !SAYS[kind].test(tags['name:hi'] || '')) n -= 30;
  const group = kindInfo(kind).group, first = name.split(/\s*[|,/]\s*|\s+-\s+/)[0];
  if (group === 'shop' && kind !== 'electronics' && MALL.test(first)) n = Math.max(n, KIND.mall - 4);
  if (group === 'medical' || group === 'edu') {
    if (BIG.test(first)) n += 12;
    if (SMALL.test(name)) n -= 22;
    if (/\b(dr|prof)\b\.?|डॉ/i.test(name)) n -= 24; // one doctor
    if (/^(iit|nit|iim|aiims|apollo hospital|fortis|medanta|paras|manipal|max super|narayana|kendriya|delhi public|dav|st\b)/i.test(name)) n += 10;
  } else if (KNOWN.test(first)) n += 18;
  if (NOT_A_PLACE.test(name)) n -= 60;
  if (/^[\p{L}\p{M}]+$/u.test(name) && bare(name) === bare(kindInfo(kind).label)) n -= 40; // "Hospital"
  if (/\b(pvt|private|ltd|limited|llp|enterprises?|industries)\b/i.test(name) && !/bank/i.test(name)) n -= 20;
  if (PART.test(name)) n -= 28;
  if (/^(oyo|spot on|fab ?express)\b/i.test(name)) n -= 14;
  if (/[|]/.test(name) || /\b(best|top|no\.? ?1)\b/i.test(name)) n -= 14; // an advertisement, not a name
  else if (name.length > 45) n -= 8;
  if (tags.photo) n += 8;
  if (tags.opening_hours) n += 4;
  if (tags.website) n += 3;
  if (tags.phone) n += 2;
  if (el.spot !== 2) n += 6; // it is where it is drawn
  if (el.src === 'u') n += 24; // somebody took the trouble to add it
  if (el.mine) n += 100; // and wants to see it
  return n;
}

// From this zoom on all places are drawn, and the map leaves out those that have no room.
export const ALL_ZOOM = 16;
// [from this zoom on, how many in a cell, how little worth is still enough]
const STEPS = [[13, 2, 44], [13.5, 3, 42], [14, 3, 36], [14.5, 4, 30], [15, 5, 20], [15.5, 7, 0]];
const CELL = 150; // pixels: the side of a cell
const GAP = 44; // and between two places: closer together, the map would leave one of them out

/**
 * The places to draw at a zoom, the best first, each with its `worth`. The cells lie fixed on the ground, so a place does
 * not come and go while the map is moved.
 */
export function standout(list, zoom) {
  const ranked = list.map((el) => ({ el, n: worth(el) })).sort((a, b) => b.n - a.n || (a.el.id < b.el.id ? -1 : 1));
  const done = (rows) => rows.map(({ el, n }) => ({ ...el, worth: n }));
  const step = STEPS.filter(([z]) => zoom >= z).pop();
  if (zoom >= ALL_ZOOM) return done(ranked);
  if (!step) return [];
  const [z, most, least] = step, size = (360 / (512 * 2 ** z)) * CELL;
  const cells = new Map(), names = new Map();
  for (const r of ranked) {
    if (r.n < least) break;
    const y = Math.log(Math.tan(Math.PI / 4 + (r.el.lat * Math.PI) / 360)) * (180 / Math.PI); // (as the map is drawn)
    const key = `${Math.floor(r.el.lon / size)} ${Math.floor(y / size)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push({ ...r, y });
  }
  const out = [], apart = (a, b) => Math.hypot(a.el.lon - b.el.lon, a.y - b.y) / size * CELL; // pixels
  const taken = new Map(), around = (r) => { const [x, y] = [Math.floor(r.el.lon / size), Math.floor(r.y / size)]; return [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => taken.get(`${x + i} ${y + j}`) || [])); };
  for (const [key, rows] of cells) {
    const groups = {}, left = rows.slice(0, 120), mine = [];
    taken.set(key, mine);
    for (let i = 0; i < most && left.length;) {
      let best = 0, top = -Infinity;
      left.forEach((r, j) => { const s = r.n - 20 * (groups[kindInfo(kindFromTags(r.el.tags)).group] || 0); if (s > top) { top = s; best = j; } });
      if (top < least - 20) break;
      const [r] = left.splice(best, 1), name = bare(r.el.tags.name), same = names.get(name) || [];
      if (same.some((o) => apart(o, r) < CELL * 1.5)) continue; // the same bank again, next door
      if (around(r).some((o) => apart(o, r) < GAP)) continue;
      names.set(name, [...same, r]);
      const g = kindInfo(kindFromTags(r.el.tags)).group;
      groups[g] = (groups[g] || 0) + 1;
      out.push(r); mine.push(r); i++;
    }
  }
  return done(out.sort((a, b) => b.n - a.n));
}
