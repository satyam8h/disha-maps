// Finding a place by its name from anywhere in India: "SBI Ranchi", "school in Khajuri", "Kendriya Vidyalaya Hinoo", or a
// village that OpenStreetMap does not have. moreplaces.js alone only looks 25 km around.
//
// There is no server for it, only a dictionary cut into small files (states/names.py of github.com/satyam8h/disha-live-data):
//   p/<n>.json  the names of our places by each of their words, less the words that thousands of names have
//   t/<n>.json  cities, towns, villages and hamlets by their whole name (OpenStreetMap; Ministry of Rural Development)
// names/index.json says which file a word is in. A search reads one to three of them, of about 35 KB each.
//
// An extra, like moreplaces.js: whatever goes wrong, the answer is "nothing", and the search service's own is shown.

import { CONFIG } from './config.js';
import { getJSON, Cache, isAbort, canUnpack } from './net.js';
import { haversine } from './geo.js';
import { keys, fold, readyFor } from './fold.js';
import { fitting, findNames, placeAt, unpacked, LONG } from './moreplaces.js';
import { CATEGORIES, categoryById, matchCategory } from './kinds.js';
import { openOwnPlaces } from './ownplaces.js';

const HOUR = 3600 * 1000;
const files = new Cache(24, HOUR);
let index = null;

async function loadIndex() {
  if (index && Date.now() - index.at < (index.none ? HOUR / 12 : HOUR)) return index.wait;
  if (!canUnpack()) return null;
  const mine = index = { at: Date.now() };
  mine.wait = getJSON(`${CONFIG.places.more}names/index.json`, { timeout: 12000 }).then((d) => {
    if (d?.v !== 1 || !d.first || !d.districts) throw new Error('unknown index');
    const areas = new Map(); // "ranci" -> the districts it can mean: itself, or all those of a state
    const add = (name, i) => { const k = keys(name).join(' '); if (k) areas.set(k, (areas.get(k) || new Set()).add(i)); };
    d.districts.forEach(([district, state], i) => { add(district, i); add(state, i); });
    return { common: new Set(d.common.split(' ')), first: d.first.split('\n'), firstTown: d.firstTown.split('\n'), districts: d.districts, areas, words: d.districts.map((x) => keys(x.join(' '))), areaWords: new Set([...areas.keys()].flatMap((k) => k.split(' '))) };
  }).catch((e) => { mine.none = true; console.info('Names of India:', e.message); return null; });
  return mine.wait;
}

/** The last file that begins with this key or an earlier one. */
function fileOf(first, key) {
  let a = 0, b = first.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (first[m] <= key) a = m; else b = m - 1; }
  return a;
}
async function load(path, signal) { return files.get(path) || files.set(path, await unpacked(`names/${path}.json`, signal)); }

/** The lines under a key; with `begin`, also those under longer keys that begin with it (in that file). */
async function under(kind, first, key, signal, begin = false) {
  const file = await load(`${kind}/${fileOf(first, key)}`, signal);
  const list = Object.hasOwn(file, key) ? file[key].split('\n') : [];
  if (begin) for (const k of Object.keys(file)) if (k !== key && k.startsWith(key)) list.push(...file[k].split('\n'));
  return list.map((l) => l.split('\t'));
}

// ---------------------------------------------------------------------------------------------
// towns and villages

const KIND = ['city', 'town', 'suburb', 'village', 'suburb', 'village', 'locality'], LABEL = { city: 'City', town: 'Town', suburb: 'Neighbourhood', village: 'Village', locality: 'Locality' };
const toTown = (data, [name, lat, lon, d, kind, people, block, said]) => ({ name, said: said || name, lat: lat / 1e5, lon: lon / 1e5, d: +d, rank: +kind - (+kind < 2 && name === data.districts[d]?.[0] ? 0.5 : 0), // (a district's own town is the one people mean)
  people: +people || 0, area: [block && block !== name && block !== data.districts[d]?.[0] ? block : '', ...(data.districts[d] || [])].filter((x, i, all) => x && x !== name && all.indexOf(x) === i).join(', ') });

const bare = (s) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''), same = (a, b) => bare(a) === bare(b); // Khalīlābād is Khalilabad

/** Of all the towns and villages with one name: the best known ones, and the nearest. `within`: only in these districts. */
function choose(towns, said, { lat, lon }, within) {
  const all = towns.filter((t) => !within || within.has(t.d)).map((t) => ({ ...t, m: haversine(lat, lon, t.lat, t.lon), exact: same(t.said, said) }));
  if (!all.length) return [];
  // The keys are generous: Rampura comes with Rampur. As it is spelled counts first, but Bhubaneshwar the city is still
  // meant before a hamlet that is spelled Bhubaneswar.
  const cost = (t) => t.rank + (t.exact ? 0 : 1.2), closest = (list) => [...list].sort((a, b) => a.m - b.m)[0];
  const known = all.filter((t) => t.rank < 2).sort((a, b) => cost(a) - cost(b) || b.people - a.people || a.m - b.m).slice(0, 2);
  const near = closest(all.filter((t) => t.exact)) || closest(all), large = [...all].sort((a, b) => b.people - a.people)[0];
  if (!known.length) return within ? [large] : large !== near && large.people >= 3000 && large.people > 3 * near.people ? [near, large] : [near];
  if (known[1] && (cost(known[0]) < cost(known[1]) || within)) known.pop(); // the city of Rampur, but both towns called Manali
  return near.m < 40000 && !known.includes(near) ? [near, known[0]] : known;
}

// Said between a thing and its town, and of no use to find either: "school in Khajuri", "ATM near Hatia"
const FILL = new Set(['in', 'near', 'nearby', 'at', 'around', 'close', 'to', 'me', 'mein', 'men', 'pas', 'paas'].map(fold));
const AFTER = new Set(['me', 'mein', 'men', 'pas', 'paas'].map(fold)); // in Hindi the town comes first: "रांची में स्कूल"
const THINGS = new Set(CATEGORIES.flatMap((c) => c.words).flatMap(keys)); // "Sharma Medical" is not in a village called Medical
const SHORT = { up: 'uttar pradesh', mp: 'madhya pradesh', hp: 'himachal pradesh', ap: 'andhra pradesh', wb: 'west bengal', tn: 'tamil nadu', jk: 'jammu and kashmir', uk: 'uttarakhand', cg: 'chhattisgarh' };

/** What someone typed -> the thing and the town: "sbi main branch ranchi jharkhand" -> "sbi main branch", Ranchi. */
async function townIn(data, words, where, signal, deep) {
  const one = (w) => keys(w).join(' '), turn = words.findIndex((w, i) => i > 0 && i < words.length - 1 && AFTER.has(one(w)));
  let turned = false;
  if (turn > 0) words = [...words.slice(turn + 1), ...words.slice(0, turn)];
  else if (words.length > 1 && data.areas.has(one(words[0])) && !data.areas.has(one(words.at(-1)))) { words = [...words.slice(1), words[0]]; turned = true; } // "Ranchi SBI", or is it "Delhi Public School"?
  let end = words.length, within = null;
  for (let n = Math.min(3, end - 1); n > 0 && !within; n--) { // a district or state at the end
    const said = words.slice(end - n), short = n === 1 && SHORT[said[0].toLowerCase()];
    const areas = data.areas.get(keys(short || said.join(' ')).join(' '));
    if (areas) { within = areas; end -= n; }
  }
  const thing = (list) => { const out = [...list]; while (out.length && FILL.has(fold(out.at(-1).toLowerCase()))) out.pop(); return out.join(' '); };
  const find = async (stop, area, worst = 9) => {
    const asked = [2, 1].filter((n) => stop - n > 0).map(async (n) => {
      const said = words.slice(stop - n, stop), key = keys(said.join(' ')).join(' ');
      if (!key || (!deep && key.length < 4 && !data.areas.has(key)) || keys(said.join(' ')).length < n || said.some((w) => FILL.has(fold(w.toLowerCase())) || keys(w).some((k) => THINGS.has(k)))) return null;
      const towns = choose((await under('t', data.firstTown, key, signal)).map((l) => toTown(data, l)).filter((t) => t.rank <= worst), said.join(' '), where, area);
      const rest = thing(words.slice(0, stop - n));
      return towns.length && rest ? { rest, towns, turned } : null;
    });
    return (await Promise.all(asked)).find(Boolean) || null;
  };
  if (within) {
    const found = end > 1 ? await find(end, within) : null;
    if (found) return found;
  }
  return find(words.length, null, within ? 1 : 9); // (a hamlet called Bihar is not what "Sharma Sweets Bihar" means)
}

/** Towns and villages called just this, also with their district or state behind it. As places for the search box. */
async function settlements(data, words, where, limit, signal) {
  if (words.every((w) => LONG[w.toLowerCase()] || keys(w).every((k) => THINGS.has(k)))) return []; // "hospital"
  const out = [];
  const look = async (list, within) => {
    const key = keys(list.join(' ')).join(' ');
    if (key.length < 3 || out.length) return;
    let lines = await under('t', data.firstTown, key, signal);
    if (!lines.length && key.length > 3) lines = await under('t', data.firstTown, key, signal, true);
    let towns = lines.map((l) => toTown(data, l)).filter((t) => !within || within.has(t.d));
    if (towns.some((t) => same(t.said, list.join(' ')))) towns = towns.filter((t) => t.rank < 1 || same(t.said, list.join(' ')));
    if (key.split(' ').every((k) => data.common.has(k))) towns = towns.filter((t) => t.rank < 3); // no hamlet called "Bus Stand"
    out.push(...towns.map((t) => ({ ...t, m: haversine(where.lat, where.lon, t.lat, t.lon) })).sort((a, b) => (a.rank < 2 ? a.rank * 1e5 : a.m + 1e6) - (b.rank < 2 ? b.rank * 1e5 : b.m + 1e6)));
  };
  await look(words, null);
  for (let n = Math.min(3, words.length - 1); n > 0 && !out.length; n--) {
    const said = words.slice(-n), within = data.areas.get(keys((n === 1 && SHORT[said[0].toLowerCase()]) || said.join(' ')).join(' '));
    if (within) await look(words.slice(0, -n), within);
  }
  return out.slice(0, limit).map((t) => {
    const kind = KIND[Math.max(0, Math.ceil(t.rank))] || 'locality';
    return { id: `m:${t.lon.toFixed(5)},${t.lat.toFixed(5)}`, name: t.name, address: t.area, lat: t.lat, lon: t.lon, kind, label: LABEL[kind], osmType: null, osmId: null, extent: null, source: 'names' };
  });
}

// ---------------------------------------------------------------------------------------------
// places by name

/** All names in India that may fit a text: those with its rarest word, or with two of its common ones. -> { lines, rare } */
async function candidates(data, text, signal) {
  const asked = keys(text), last = asked.at(-1), long = asked.filter((k) => k.length > 2);
  const longest = (list) => [...list].sort((a, b) => b.length - a.length);
  // a word of a district's name ("Durga" is Durg as well) only when there is no other
  const own = long.filter((k) => !data.areaWords.has(k)), listed = (list) => list.filter((k) => !data.common.has(k));
  const rare = listed(own).length ? listed(own) : listed(long), done = rare.filter((k) => k !== last);
  let lines = [];
  if (done.length) lines = await under('p', data.first, longest(done)[0], signal);
  else if (rare.length) lines = await under('p', data.first, rare[0], signal, rare[0].length > 3); // (still being typed, perhaps)
  else if (long.length > 1) lines = await under('p', data.first, longest(own.length > 1 ? own : long).slice(0, 2).sort().join(' '), signal);
  if (!lines.length && done.length && rare.length > done.length) lines = await under('p', data.first, last, signal);
  await readyFor(lines.map((l) => l[0]).join(' '));
  return { lines: lines.map(([name, a, b, d]) => ({ name, lat: a / 1e5, lon: b / 1e5, d })), rare: rare.length > 0 };
}

/** The best of them as [{ element, area, exact }], from where someone is. `reach`: no further away than this. */
async function best(data, lines, text, { lat, lon }, { limit, reach = Infinity, signal }) {
  const fit = fitting(text), hits = [], seen = new Set();
  for (const l of lines) {
    const m = haversine(lat, lon, l.lat, l.lon), key = `${l.name}|${l.lat}|${l.lon}`;
    if (m > reach || seen.has(key)) continue;
    seen.add(key);
    const how = fit([l.name], data.words[l.d]);
    if (how !== null) hits.push({ ...l, exact: how === 0, score: how + Math.log2(1 + m / 1000) / (reach < Infinity ? 4 : 2) });
  }
  hits.sort((x, y) => x.score - y.score);
  const got = await Promise.all(hits.slice(0, limit).map(async (h) => { const element = await placeAt(h.name, h.lat, h.lon, signal).catch(() => null); return element && { element, exact: h.exact, area: data.districts[h.d]?.join(', ') || '' }; }));
  return got.filter(Boolean);
}

// ---------------------------------------------------------------------------------------------

/**
 * "Hospital in Khajuri" is not about names: the places of this kind around the town, the nearest first, or null.
 * With `fit`: only those with a fitting name. That is how OpenStreetMap's own places are found, which the dictionary does not have.
 */
async function kindIn(cat, { lat, lon }, signal, fit = null) {
  const look = await openOwnPlaces(cat, [lon, lat], { signal });
  for (const r of fit ? [12000] : [3000, 10000]) {
    const list = (await look(r)).map((el) => [haversine(lat, lon, el.lat ?? el.center?.lat, el.lon ?? el.center?.lon), el]).filter(([m, el]) => m <= r && el.tags?.name && (!fit || fit([el.tags.name, el.tags['name:en'], el.tags['name:latn'], el.tags.brand].filter(Boolean)) !== null)).sort((a, b) => a[0] - b[0]);
    if (list.length >= 3 || (r > 3000 && list.length)) return list.map(([, el]) => el);
  }
  return null;
}
const BANKS = new Set(['sbi', 'pnb', 'bob', 'boi', 'ubi', 'cbi', 'hdfc', 'icici', 'axis', 'canara']), PUMPS = new Set(['iocl', 'bpcl', 'hpcl', 'hp']);
/** The kind that a name tells of: "Apollo Hospital", "SBI". */
function kindOf(name) {
  const list = name.split(' ');
  return list.map(matchCategory).find(Boolean) || categoryById(list.some((w) => BANKS.has(w.toLowerCase())) ? 'banks' : list.some((w) => PUMPS.has(w.toLowerCase())) ? 'fuel' : '') || null;
}

/**
 * @param deep read more files: for Enter, not while typing
 * @returns { inTown, far, towns }: places in the town that was named (`loose`: only of that kind); places anywhere with this name; the towns and villages
 *   themselves. inTown and far are [{ element, area, loose | exact }], towns are places for the search box. All empty when there is nothing.
 */
export async function findFar(text, { lat, lon, limit = 5, signal, deep = false } = {}) {
  const none = { inTown: [], far: [], towns: [] };
  text = await readyFor(String(text || '').normalize('NFC'));
  const words = text.split(/[\s,;/]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.join('').length < 3 || words.length > 9) return none;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) [lon, lat] = CONFIG.homeViews.india.center;
  const data = await loadIndex();
  if (!data) return none;
  const quiet = (p) => p.catch((e) => { if (signal?.aborted || isAbort(e)) throw e; return null; });
  const last = SHORT[words.at(-1).toLowerCase()], plain = words.filter((w) => !FILL.has(keys(w).join(' '))), full = (last && words.length > 1 ? [...plain.slice(0, -1), last] : plain).join(' ');
  const [said, towns] = await Promise.all([words.length > 1 ? quiet(townIn(data, words, { lat, lon }, signal, deep)) : null, quiet(settlements(data, words, { lat, lon }, 3, signal))]);
  const cat = said ? matchCategory(said.rest) : null, part = said && !cat ? kindOf(said.rest) : null;
  const inside = async (town) => {
    const reach = town.rank < 1 ? 35000 : town.rank < 2 ? 15000 : 8000, names = cat ? null : await quiet(candidates(data, said.rest, signal));
    const area = [town.name, town.area].filter(Boolean).join(', ');
    const known = names ? (await best(data, names.lines, said.rest, town, { limit, reach, signal })).map((x) => ({ ...x, exact: false, area })) : [];
    // "PNB" is Punjab National Bank first, and PNB MetLife after that
    const named = part && (!known.length || said.rest.split(' ').some((w) => LONG[w.toLowerCase()])) ? await quiet(kindIn(part, town, signal, fitting(said.rest))) : null;
    if (named?.length) return [...named.map((element) => ({ element, area })), ...known.filter((x) => !named.some((el) => el.id === x.element.id))].slice(0, limit);
    if (known.length && (names.rare || known.length >= limit)) return known; // (without a rare word that list has gaps)
    const list = (cat && await quiet(kindIn(cat, town, signal))) || await quiet(findNames(said.rest, { lat: town.lat, lon: town.lon, limit, signal, reach: town.rank < 1 ? 20000 : 10000, most: (deep ? 16 : 8) / said.towns.length }));
    const loose = !list?.length && !known.length;
    if (known.length) return [...known, ...list.filter((el) => !known.some((x) => x.element.id === el.id)).map((element) => ({ element, area }))].slice(0, limit);
    let found = (loose ? part && await quiet(kindIn(part, town, signal)) : list) || []; // "pathology lab dhanbad": then any lab there
    if (loose) { // those with more of the words first: "hp petrol pump"
      const asked = said.rest.split(' ').flatMap((w) => keys(LONG[w.toLowerCase()] || w)), much = (el) => { const have = keys(el.tags.name); return asked.filter((w) => have.some((x) => x.startsWith(w))).length; };
      found = found.slice(0, 60).map((el) => [much(el), el]).sort((a, b) => b[0] - a[0]).map(([, el]) => el);
    }
    return found.slice(0, limit).map((element) => ({ element, loose, area }));
  };
  const anywhere = async () => { const names = await quiet(candidates(data, full, signal)); return names ? best(data, names.lines, full, { lat, lon }, { limit: deep ? limit : Math.min(3, limit), signal }) : []; };
  const early = said?.turned ? await anywhere() : null;
  const [far, lists] = await Promise.all([early || anywhere(), early?.length ? [] : Promise.all((said?.towns || []).map(inside))]);
  const inTown = Array.from({ length: limit }, (_, i) => lists.map((l) => l[i])).flat().filter(Boolean); // of two towns in turn
  return { inTown, far: cat ? far.map((x) => ({ ...x, exact: false })) : far, towns: towns || [] }; // ("hotel in Manali" is not about the Hotel Manali in Gujarat)
}

/** For tests. */
export function forgetNames() { index = null; files.map.clear(); }
