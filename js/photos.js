// The photos of a card: several of the place itself, of a whole town, or of what is around a small shop.
//
// All are free photos of Wikimedia Commons. Where one was taken is known, what it shows often is not, so they
// are told apart. "Of it": in the place's own folder on Commons, in the Wikipedia article about it, or taken
// right there with its name in the title. Any photo taken in a town is a photo of that town. Everything else
// is only "nearby", and the card says so. Where even that is missing, photos of the street from Mapillary
// and Panoramax help. And some places have photos of their own on Panoramax, which OpenStreetMap names.
//
// Nothing here may hold up or break the card: no connection, no answer or no photo all mean an empty list.

import { CONFIG } from './config.js';
import { getJSON, limiter, Cache, isAbort, sleep } from './net.js';
import { haversine } from './geo.js';
import { isAreaKind } from './areas.js';

export const MOST = 12;          // on one card
const MOST_NEARBY = 6;
const NEARBY = 300, RIGHT_THERE = 200; // metres
const AROUND = { city: 8000, town: 3500, village: 2000, suburb: 1500, locality: 1500 }; // metres around the middle of an area
const SAME_EYES = 4;             // photos by one person before those of others
const ALIKE = 2;                 // photos of one series ("Bihar Museum 30", "Bihar Museum 31") on one card

// ---------------------------------------------------------------------------------------------
// What may be shown

const text = (html) => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

/** Who took it. Some fill this with a whole notice, and the name is in it only as the link to their page. */
export function authorOf(html) {
  const words = text(html), link = text((String(html ?? '').match(/<a [^>]*(?:User:|\/people\/|\/photos\/)[^>]*>(.*?)<\/a>/i) || [])[1]);
  if (words.length <= 60 && !/^this (file|image|photo|work)\b/i.test(words)) return words;
  return link && link.length <= 60 ? link : /^this /i.test(words) ? '' : `${words.slice(0, 57).replace(/\s+\S*$/, '')}…`;
}

const LICENCES = /^(CC0|CC[ -]BY([ -]SA)?[ -]\d|FAL$|GODL-India$|Public domain$|PD\b|No restrictions$)/i;

// Not photos of a place: drawings and papers, pictures of somebody, and what nobody wants to see on a map.
// Maps are left out for one more reason: many draw the borders of India differently from the official map.
const PAPERS = /\b(maps?|logos?|coats? of arms|flags?|diagrams?|charts?|graphs?|posters?|signatures?|stamps?|screenshots?|documents?|manuscripts?|book covers?|banknotes?|coins?|seals?|emblems?|watermarks?|icons?|certificates?|plans? of|timetables?|models? of|law of|act, \d{4}|advertisements?|inscriptions?|satellite (pictures|images)|landsat|sentinel-2|views? of earth|iss\d{3}|page \d+|scans?|crop of)\b/i;
const PERSON = /\b(portraits?|self-portraits?|selfies?|headshots?|people|men|women|boys?|girls?|children|births|deaths|politicians?|politics|ministers?|governors?|mlas?|mps?|actors?|actresses|composers|saints|missionaries|disciples|gurus|music groups|personal files|singers?|musicians?|players?|cricketers|sculptors|artists|writers|poets|authors|activists|journalists|wikimedians|wikipedians|meetups?|workshops?|edit-a-thons?|conferences?|ceremon(y|ies)|inaugurations?|press conferences?|elections?|rall(y|ies)|protests?)\b/i;
// Somebody important at work, as government offices photograph it.
const EVENT = /\b(inaugurat\w*|address(es|ing)|launch(es|ing)|laying|lays|unveil\w*|flagg?(s|ing) off|meet(s|ing)|visit(s|ing)|interact(s|ing)|presid(es|ing)|releas(es|ing)|with the)\b/i;
const UGLY = /\b(corpses?|cadavers?|dead|cremations?|autops(y|ies)|accidents?|crash(es)?|riots?|blood|wounds?|injur(y|ies)|slaughter|sacrifices?|nude|nudity|diseases?|surger(y|ies))\b/i;
const SOMEBODY = /^(the )?(mr|mrs|ms|dr|prof|shri|smt|sri|kumari|union minister|prime minister|president|vice president|chief minister|governor|minister|secretary|chairman)\b\.?\s/i;
const WILDLIFE = /\b(inaturalist|wiki loves birds|wiki loves butterflies|lepidoptera|insects?|butterfl(y|ies)|moths?|spiders?|aves|birds? of|fungi|flora of|fauna of|plants? of|reptiles|snakes?|taxon|species|macro photo(graphs?|graphy))\b/i;
const INSIDE = /\b(foods?|dish(es)?|cuisine|biryani|sweets|meals?|snacks?|drinks?|recipes?|jewell?ery|diamonds?|necklaces?|sarpech|dolls?|books?|mobile phones?|exhibits?)\b/i;
// Around a small shop only what helps to find it: the street, the market, the big building next to it.
const STREET = /\b(streets?|roads?|marg|path|chowk|circles?|squares?|markets?|bazaa?r|malls?|shops?|stores?|buildings?|towers?|complex|temples?|mandirs?|masjids?|mosques?|gurdwaras?|gurudwaras?|church(es)?|stations?|junction|bus|metro|bridges?|flyovers?|gates?|ghats?|parks?|gardens?|lakes?|forts?|palaces?|mahal|museums?|hotels?|colleges?|schools?|universit(y|ies)|hospitals?|courts?|stadiums?|views? of|skylines?|aerial|places?|villages?|nagar|colony|statues?|monuments?|memorials?|libraries|library|offices?|banks?|theatres?|cinemas?)\b/i;
const OLD = /\b(paint(ed|ings?)|lithographs?|engravings?|aquatints?|drawings?|watercolou?rs?|sketch(es)?|british library|google art project|1[6-8]\d\d|19[0-4]\d|(1[6-9]|early 20)th[- ]century)\b/i;
// Several pictures glued into one. In the row it is cut off on all sides and shows nothing well.
// ("Montage" is also the tool that judges Wiki Loves Monuments, and is named in the folders of its best photos.)
const COLLAGE = /montage|collage/i, GLUED = /^(photo ?)?(montages?|collages?)\b/i, PARTS = /\b(photo ?)?(montage|collage)s?\b(?! tool)|\b(anti|counter)?-?clockwise,? (from|starting)\b|\bfrom (the )?top[ -](left|right|to bottom)\b/i;
/** By its name alone, which is all we know of the picture that Wikipedia leads with. */
export const isCollage = (file) => COLLAGE.test(file || '');
const glued = (page) => { const e = page?.imageinfo?.[0]?.extmetadata || {}; return isCollage(page?.title) || String(e.Categories?.value || '').split('|').some((c) => GLUED.test(c.trim())) || PARTS.test(text(e.ImageDescription?.value).slice(0, 300)); };
// Folders on Commons that say how a photo came there and not what it shows.
const KEEPING = /^(self-published|files? |uploaded |images? from |cc-|photographs? taken on |photos? (taken|from|by) |taken with |godl|panoramio|flickr|pages? |media |all |license|artworks? |wiki |quality images|featured|valued|supported by|creative commons|copyright|pd |public domain|author|\d{4} in |(january|february|march|april|may|june|july|august|september|october|november|december) \d{4})/i;

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const titleOf = (file) => String(file || '').replace(/^[^:]+:/, '').replace(/_/g, ' ').replace(/\.[a-z]{3,4}$/i, '');
/** "Bihar Museum - Patna 30" and "Bihar Museum - Patna (31)" are one series. */
export const seriesOf = (title) => plain(title).replace(/\b(img|dsc|dscn|pxl|wp|vid)\b/g, ' ').replace(/[\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** A title a person can read, or nothing for "IMG 20190203 1". */
export const captionOf = (title) => (seriesOf(title).replace(/\s/g, '').length < 4 ? '' : String(title).replace(/\s+-\s+panoramio(\s*\(\d+\))?$/i, '').replace(/\s*\(\d+\)$/, '').trim());

/** One file in the answer of Commons or Wikipedia -> what the card needs, or null if it is not for a card. */
export function toPhoto(page, { taken = false } = {}) {
  const ii = page?.imageinfo?.[0];
  if (!ii || !ii.thumburl) return null;
  const video = /^video\//.test(ii.mime || '');
  if (!video && ii.mime !== 'image/jpeg') return null; // maps, logos and screenshots are PNG and SVG
  if (Math.min(ii.width, ii.height) < (video ? 200 : 400) || ii.width / ii.height > 3.5 || ii.height / ii.width > 2.2) return null;
  if (!video && glued(page)) return null;
  const e = ii.extmetadata || {}, title = titleOf(page.title);
  const licence = text(e.LicenseShortName?.value), all = String(e.Categories?.value || '').split('|').map((c) => c.trim()).filter(Boolean), folders = all.filter((c) => !KEEPING.test(c));
  if (!LICENCES.test(licence) || /personality/i.test(e.Restrictions?.value || '')) return null;
  const says = [title, ...folders];
  if (SOMEBODY.test(title) || (/^GODL/i.test(licence) && EVENT.test(title)) || says.some((s) => PAPERS.test(s) || UGLY.test(s)) || folders.some((s) => PERSON.test(s))) return null;
  // Found only by where it was taken: then it has to say what it shows, and not be one of a beetle or a visit of somebody.
  if (taken && (!folders.length || [title, ...all].some((s) => WILDLIFE.test(s)) || PERSON.test(title) || says.some((s) => INSIDE.test(s)) || /^GODL/i.test(licence))) return null;
  const image = ii.thumburl.replace(/\?.*$/, ''), at = page.coordinates?.[0];
  return {
    file: page.title.replace(/^[^:]+:/, '').replace(/_/g, ' '), title: captionOf(title), image,
    large: video || ii.width <= 960 ? '' : image.replace(/\/500px-/, '/960px-'),
    folders, ratio: ii.width / ii.height, page: ii.descriptionurl, author: authorOf(e.Artist?.value), licence,
    street: says.some((s) => STREET.test(s)) && !/\b(interiors? of|inside|indoors?|puja|pooja|festivals?|collections? of|sculptures?|galler(y|ies))\b/i.test(says.join(' ')),
    old: [...says, text(e.Artist?.value)].some((s) => OLD.test(s)) || /^(1[6-8]|19[0-4])\d/.test(text(e.DateTimeOriginal?.value)),
    ...(video ? { video: ii.url, type: ii.mime } : {}),
    ...(at ? { lat: at.lat, lon: at.lon } : {}),
  };
}

/** Does the title name this place? "Gol Ghar at Patna" names Golghar; "Patna Museum gate" does not name Bihar Museum. */
export function names(title, place) {
  const t = ` ${plain(title)} `, squeezed = t.replace(/ /g, '');
  return [place.name, place.rawName].map(plain).some((n) => {
    const words = n.split(' ').filter((w) => !['the', 'of', 'and', 'shri', 'sri', 'shree'].includes(w)), joined = words.join('');
    if (joined.length < 5) return false;
    return squeezed.includes(joined) || (words.length > 2 && words.every((w) => t.includes(` ${w} `)));
  });
}

/** The best first, no series of twenty, old pictures last and no more than two of them, none twice. */
export function choose(list, { most = MOST, have = [] } = {}) {
  const seen = new Set(have.map((p) => p.file).filter(Boolean)), series = new Map(), by = new Map(), out = [], old = [], rest = [];
  for (const p of have) if (p.title) series.set(seriesOf(p.title), 1);
  for (const p of list) {
    const s = seriesOf(titleOf(p.file)) || p.file;
    if (!p || seen.has(p.file) || (series.get(s) || 0) >= ALIKE) continue;
    seen.add(p.file); series.set(s, (series.get(s) || 0) + 1);
    if (p.old) { if (old.length < 2) old.push(p); continue; }
    by.set(p.author, (by.get(p.author) || 0) + 1);
    (by.get(p.author) > SAME_EYES ? rest : out).push(p); // one visitor's fifty come after everybody else's
  }
  out.push(...rest);
  // a video is worth seeing without scrolling to the end of the row
  const v = out.findIndex((p) => p.video);
  if (v > 2) out.splice(2, 0, ...out.splice(v, 1));
  return [...out.slice(0, Math.max(0, most - have.length - old.length)), ...old];
}

/**
 * Without the piles. Who does not know where a photo was taken sometimes puts it in the middle of the city, so
 * in Connaught Place there is a pile of photos of all of Delhi: three or more people, all on exactly one spot.
 */
export function withoutPiles(list) {
  const at = (p) => `${p.lat?.toFixed(4)},${p.lon?.toFixed(4)}`, who = new Map();
  for (const p of list) who.set(at(p), (who.get(at(p)) || new Set()).add(p.author));
  return list.filter((p) => who.get(at(p)).size < 3);
}

// ---------------------------------------------------------------------------------------------
// Asking

const INFO = { prop: 'imageinfo|coordinates', iiprop: 'url|mime|size|extmetadata', iiurlwidth: '500', iiextmetadatalanguage: 'en', iiextmetadatafilter: 'Artist|LicenseShortName|Restrictions|Categories|DateTimeOriginal|ImageDescription', colimit: 'max' };
const ask = (url, signal) => limiter('wiki', CONFIG.throttle.wiki).run(() => getJSON(url, { signal, timeout: 10000 }), signal);
async function api(base, params, signal, again = 2) {
  const json = await ask(`${base}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params })}`, signal);
  if (!json.error) return json;
  // ("too busy" comes with the status of a good answer, and is over a moment later)
  if (!again || !/busy|ratelimited|maxlag/.test(json.error.code || '')) throw new Error(json.error.code || 'no answer');
  await sleep(1200, signal);
  return api(base, params, signal, again - 1);
}
const inOrder = (pages) => Object.values(pages || {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
/** What one question brings, or nothing when it fails: the others may still answer. */
const orNothing = (p) => p.catch((e) => { if (isAbort(e)) throw e; return []; });

/** What Wikidata knows: the folder on Commons, where it is, and the article. */
async function subjectOf({ wikipedia = '', wikidata = '', commons = '' }, signal) {
  const [, lang, title] = wikipedia.match(/^([a-z-]{2,12}):(.+)$/i) || [];
  const out = { lang: lang?.toLowerCase(), title: title?.trim(), folder: (commons.match(/^Category:(.+)$/i) || [])[1] || '', at: null };
  const which = /^Q\d+$/.test(wikidata) ? { ids: wikidata } : title ? { sites: `${out.lang.replace(/-/g, '_')}wiki`, titles: title, normalize: '1' } : null;
  if (!which) return out;
  const json = await ask(`${CONFIG.wikidata}?${new URLSearchParams({ action: 'wbgetentities', ...which, props: 'claims|sitelinks', sitefilter: 'enwiki|hiwiki|commonswiki', format: 'json', origin: '*' })}`, signal);
  const entity = Object.values(json?.entities || {})[0], claim = (p) => entity?.claims?.[p]?.[0]?.mainsnak?.datavalue?.value, links = entity?.sitelinks || {};
  out.folder ||= claim('P373') || (links.commonswiki?.title.match(/^Category:(.+)$/) || [])[1] || '';
  const c = claim('P625');
  if (c) out.at = { lat: c.latitude, lon: c.longitude };
  if (links.enwiki) Object.assign(out, { lang: 'en', title: links.enwiki.title });
  else if (!out.title && links.hiwiki) Object.assign(out, { lang: 'hi', title: links.hiwiki.title });
  return out;
}

const ofFolder = async (folder, signal) => inOrder((await api(CONFIG.commons, { generator: 'categorymembers', gcmtitle: `Category:${folder}`, gcmtype: 'file', gcmlimit: '50', gcmsort: 'timestamp', gcmdir: 'desc', ...INFO }, signal)).query?.pages);

/** The photos in a Wikipedia article, in the order of the article: people chose them to show the place. */
async function ofArticle(lang, title, signal) {
  const at = encodeURIComponent(title.replace(/ /g, '_'));
  const [order, answer] = await Promise.all([
    ask(`${CONFIG.wikiMedia.replace('{lang}', lang)}${at}`, signal),
    api(CONFIG.wikiApi.replace('{lang}', lang), { generator: 'images', titles: title, redirects: '1', gimlimit: '100', ...INFO }, signal),
  ]);
  const key = (s) => String(s).replace(/^[^:]+:/, '').replace(/_/g, ' ');
  const place = new Map((order.items || []).map((x, i) => [key(x.title), i]));
  // (what the list does not have is a little picture in some box at the foot of the article)
  return Object.values(answer.query?.pages || {}).filter((p) => place.has(key(p.title)) && p.imagerepository !== 'local').sort((a, b) => place.get(key(a.title)) - place.get(key(b.title)));
}

const takenAround = async ({ lat, lon }, radius, signal) => inOrder((await api(CONFIG.commons, { generator: 'geosearch', ggscoord: `${lat.toFixed(5)}|${lon.toFixed(5)}`, ggsradius: String(Math.min(10000, Math.round(radius))), ggslimit: '50', ggsnamespace: '6', ...INFO }, signal)).query?.pages);

/**
 * What our relay answers -> photos for a card. `road`: they are of the street around here, from Mapillary or Panoramax,
 * and never of the place itself. Without it they are the ones that OpenStreetMap names for this very place.
 */
export function toStreet(list, { road = true } = {}) {
  const web = (u) => (/^https:\/\//.test(u || '') ? u : '');
  return (Array.isArray(list) ? list : []).filter((p) => (p?.from === 'panoramax' ? /^[0-9a-f-]{36}$/ : /^\d+$/).test(p?.id) && web(p.image)).map((p) => {
    const free = p.from === 'panoramax';
    return {
      file: `${free ? 'panoramax' : 'mapillary'} ${p.id}`, title: '', road, year: /^20\d\d$/.test(p.year) ? String(p.year) : '',
      image: p.image, tiny: web(p.tiny), large: web(p.large), ratio: p.ratio > 0 ? p.ratio : 4 / 3,
      page: free ? `https://api.panoramax.xyz/#focus=pic&pic=${p.id}` : `https://www.mapillary.com/app/?pKey=${p.id}&focus=photo`,
      author: String(p.by || ''), licence: free ? `Panoramax · ${p.licence || 'CC BY-SA 4.0'}` : 'Mapillary · CC BY-SA 4.0',
    };
  });
}
const relay = async (path, opts, signal) => toStreet((await getJSON(`${CONFIG.street}${path}`, { signal, timeout: 9000 })).photos, opts);
const streetAt = ({ lat, lon }, signal) => relay(`around/${lat.toFixed(4)},${lon.toFixed(4)}`, {}, signal);
const ownOf = (ids, signal) => relay(`own/${ids.join(',')}`, { road: false }, signal);

const kept = new Cache(40, 60 * 60 * 1000);

/**
 * The photos for a card. `place`: what the card shows; `info`: its details (describeTags), which name its article.
 * `have`: the photo that is on the card already. -> { of: [photos of it], near: [photos of what is around it],
 * instead: true when they take the place of `have`, which is a collage }
 */
export async function photosFor(place, info, { have = null, signal } = {}) {
  const none = { of: [], near: [] };
  if (!Number.isFinite(place?.lat) || place.isPin || place.isParking || globalThis.navigator?.onLine === false) return none;
  const key = `${place.id || ''}|${place.lat.toFixed(4)},${place.lon.toFixed(4)}|${place.name}`;
  const hit = kept.get(key);
  if (hit) return hit;
  const area = isAreaKind(place.kind) || place.kind === 'locality';
  const mine = have && !have.wikipedia ? [have] : [];
  let of = [], near = [], failed = false, collage = !!have && isCollage(have.file);
  const tried = (p) => orNothing(p.catch((e) => { failed = true; throw e; }));

  const ids = [...(info?.panoramax || []), ...(info?.mapillary || [])].slice(0, 8);
  const theirs = ids.length && CONFIG.street ? tried(ownOf(ids, signal)) : [];
  const named = info && (info.wikipedia || info.wikidata || /^Category:/i.test(info.commons || ''));
  if (named) {
    const s = await tried(subjectOf(info, signal).then((x) => [x]));
    const it = s[0];
    // a tag can also name the company that a branch belongs to, which is no place, or is somewhere else
    const here = it && (area || (it.at ? haversine(place.lat, place.lon, it.at.lat, it.at.lon) < 3000 : !!it.folder && !info.wikidata));
    if (here) {
      const [folder, article] = await Promise.all([
        it.folder && !area ? tried(ofFolder(it.folder, signal)) : [],
        it.title ? tried(ofArticle(it.lang, it.title, signal)) : [],
      ]);
      if (have?.file && article.some((p) => p.title.replace(/^[^:]+:/, '').replace(/_/g, ' ') === have.file && glued(p))) collage = true;
      const clean = (l) => l.map((p) => toPhoto(p)).filter(Boolean);
      // An article shows other things too. For one place its photos come first when they are of that place
      // (people chose them), then what is in its folder, then the rest of the article.
      const inFolder = new Set(folder.map((p) => p.title.replace(/^[^:]+:/, ''))), told = clean(article), sure = (p) => area || inFolder.has(p.file) || names(titleOf(p.file), place);
      of = [...told.filter(sure), ...clean(folder)];
      if (of.length < 4) of.push(...told.filter((p) => !sure(p) && !p.old));
    }
  }
  if (area ? AROUND[place.kind] && choose(of, { have: mine }).length < 8 : choose(of, { have: mine }).length < 3) {
    const around = (await tried(takenAround(place, AROUND[place.kind] || NEARBY, signal))).map((p) => toPhoto(p, { taken: true })).filter(Boolean);
    if (area) of.push(...around);
    else {
      const far = (p) => haversine(place.lat, place.lon, p.lat ?? 90, p.lon ?? 0);
      const named = around.filter((p) => far(p) < RIGHT_THERE && names(titleOf(p.file), place));
      // OpenStreetMap does not always say which article a place has. Its folder is then the one these photos are in.
      const folder = !of.length && named.flatMap((p) => p.folders).find((f) => names(f, place));
      if (folder) of.push(...(await tried(ofFolder(folder, signal))).map((p) => toPhoto(p)).filter(Boolean));
      of.push(...named);
      near = withoutPiles(around).filter((p) => !of.includes(p)).map((p) => ({ ...p, away: far(p) })).sort((a, b) => a.away - b.away);
    }
  }
  // of a town the streets and buildings come first, then its people, food and animals; of its old pictures only views
  if (area) of = [...of.filter((p) => p.street), ...of.filter((p) => !p.street && !p.old)];
  of = choose(of, { have: mine });
  const own = await theirs; // somebody stood there and took them for this place: before all others
  of = [...own, ...of].slice(0, Math.max(0, MOST - mine.length));
  // The picture that Wikipedia leads with is on the card already, without the name of who took it.
  const instead = collage && of.length > 0;
  if (instead) { // a wide photo of something to see leads in its place, when there is one
    const i = of.findIndex((p) => p.street && !p.video && !p.old && p.ratio >= 1.2 && p.ratio <= 2.2);
    if (i > 0) of.unshift(...of.splice(i, 1));
  } else if (have?.wikipedia && of.length) {
    const i = of.findIndex((p) => p.file === have.file);
    of.unshift(i < 0 ? have : of.splice(i, 1)[0]);
    of.length = Math.min(of.length, MOST);
  }
  // what is around is only worth showing when there is next to nothing of the place itself
  const few = of.length + mine.length < 2;
  near = few && !area ? choose(near.filter((p) => !p.old && p.street), { most: MOST_NEARBY, have: [] }) : [];
  if (few && near.length < 3 && CONFIG.street) near.push(...(await tried(streetAt(place, signal))).slice(0, MOST_NEARBY - near.length));
  const out = { of, near, ...(instead ? { instead } : {}) };
  return failed ? out : kept.set(key, out);
}
