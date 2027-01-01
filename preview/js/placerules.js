// What a place that somebody adds may be: its kinds, and how a name has to look. Used by the app (ui/views/add.js), by the
// server that collects them (tools/places/worker.js) and by its review page. Pure data and functions, no DOM, no network.

/** [id, label, tags as in OpenStreetMap]. The first ones are what people add most. There is no kind for a home. */
export const ADD_KINDS = [
  ['shop', 'Shop', { shop: 'yes' }],
  ['grocery', 'Grocery store', { shop: 'convenience' }],
  ['pharmacy', 'Medical store', { amenity: 'pharmacy' }],
  ['clinic', 'Clinic or doctor', { amenity: 'clinic' }],
  ['hospital', 'Hospital', { amenity: 'hospital' }],
  ['school', 'School', { amenity: 'school' }],
  ['coaching', 'Coaching centre', { amenity: 'prep_school' }],
  ['temple', 'Hindu temple', { amenity: 'place_of_worship', religion: 'hindu' }],
  ['restaurant', 'Restaurant or dhaba', { amenity: 'restaurant' }],
  ['cafe', 'Tea or coffee', { amenity: 'cafe' }],
  ['sweets', 'Sweets and bakery', { shop: 'confectionery' }],
  ['bank', 'Bank', { amenity: 'bank' }],
  ['atm', 'ATM', { amenity: 'atm' }],
  ['fuel', 'Fuel station', { amenity: 'fuel' }],
  ['clothes', 'Clothes or shoes', { shop: 'clothes' }],
  ['mobile', 'Mobiles & electronics', { shop: 'electronics' }],
  ['hardware', 'Hardware store', { shop: 'hardware' }],
  ['repair', 'Vehicle repair', { shop: 'car_repair' }],
  ['salon', 'Salon', { shop: 'hairdresser' }],
  ['hotel', 'Hotel', { tourism: 'hotel' }],
  ['mosque', 'Mosque', { amenity: 'place_of_worship', religion: 'muslim' }],
  ['gurdwara', 'Gurdwara', { amenity: 'place_of_worship', religion: 'sikh' }],
  ['church', 'Church', { amenity: 'place_of_worship', religion: 'christian' }],
  ['college', 'College or university', { amenity: 'college' }],
  ['library', 'Library', { amenity: 'library' }],
  ['lab', 'Medical lab', { healthcare: 'laboratory' }],
  ['post', 'Post office', { amenity: 'post_office' }],
  ['police', 'Police station', { amenity: 'police' }],
  ['office', 'Government office', { amenity: 'townhall' }],
  ['hall', 'Function hall', { amenity: 'events_venue' }],
  ['bus', 'Bus stop', { highway: 'bus_stop' }],
  ['toilets', 'Toilets', { amenity: 'toilets' }],
  ['park', 'Park or ground', { leisure: 'park' }],
  ['gym', 'Gym', { leisure: 'fitness_centre' }],
  ['gas', 'Gas agency', { shop: 'gas' }],
  ['sight', 'Attraction', { tourism: 'attraction' }],
];
const byId = new Map(ADD_KINDS.map(([id, label, tags]) => [id, { id, label, tags }]));
export const addKind = (id) => byId.get(id) || null;

export const ADD_ID = /^u[0-9a-f]{24}$/;
export const NAME_MAX = 60;
/** India, roughly: Disha's own places are for India. */
export const inIndia = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat > 6 && lat < 37.6 && lon > 68 && lon < 97.6;

/** As it is kept: one kind of space, no letters that cannot be seen or that turn the writing around. */
export const cleanName = (text) => String(text ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\uffff]/g, ' ').replace(/\s+/g, ' ').trim();

const LINK = /https?:|www\.|[\p{L}\d-]\.(com|in|net|org|co|shop|xyz|site|online|info|biz|app|me|link|top|live|io)\b|@|t\.me|wa\.me/iu;
// Only what is never part of a proper name. Everything else is for the person who reviews.
const BAD = /(^|[^\p{L}\p{M}])(f+u+c+k\w*|s+h+i+t+|bitch|porn\w*|xxx|sexy?|escorts?|call ?girls?|nude|madarchod\w*|ma+darcho?d|bhenchod|behenchod|bhosd\w*|chutiy\w*|chut|lund|gandu|gaand|randi|harami|betting|satta|matka|casino|jackpot|jeetbuzz|lottery|मादरचोद|बहनचोद|भोसड़ी\p{M}*|चूतिया|गांडू|रंडी|हरामी|सट्टा|मटका)($|[^\p{L}\p{M}])/iu;
const HOME = /\b(my|our|mera|meri|mere|hamara|apna)\s+(home|house|ghar|room|flat)\b|\b(home|flat|room) of\b|['’]s (home|house|flat|room)\b|\bka (ghar|makan)\b|(मेरा|हमारा|अपना|का) (घर|मकान)/iu;

/** What is wrong with a name -> '' | 'short' | 'long' | 'letters' | 'number' | 'link' | 'words' | 'home' */
export function nameTrouble(text) {
  const name = cleanName(text), letters = (name.match(/\p{L}/gu) || []).length;
  if (letters < 2) return 'short';
  if ([...name].length > NAME_MAX) return 'long';
  if (LINK.test(name)) return 'link';
  if (/(?:\p{Nd}[\s().+-]*){8,}/u.test(name)) return 'number';
  if (/(.)\1{4,}/u.test(name) || /\p{Extended_Pictographic}/u.test(name) || letters < [...name.replace(/\s/g, '')].length * 0.4) return 'letters';
  if (BAD.test(name)) return 'words';
  if (HOME.test(name)) return 'home';
  return '';
}

// Opening hours, as OpenStreetMap writes them, but only the simple ones that the form makes: "24/7", "Mo-Sa 09:00-20:00"
export const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const HOURS = /^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?){0,3}) ((?:[01]\d|2[0-3]):[0-5]\d)-((?:[01]\d|2[0-3]):[0-5]\d)$/;
/** { all: true } or { days: [7 x true | false], from, to } -> text, '' for nothing that makes sense */
export function hoursText(h) {
  if (h?.all) return '24/7';
  if (!h?.from || !h.to || h.from === h.to || !h.days?.some(Boolean)) return '';
  const parts = [];
  for (let i = 0; i < 7; i++) {
    if (!h.days[i]) continue;
    let j = i;
    while (j < 6 && h.days[j + 1]) j++;
    parts.push(j === i ? DAYS[i] : `${DAYS[i]}-${DAYS[j]}`);
    i = j;
  }
  return `${parts.join(',')} ${h.from}-${h.to}`;
}
/** The other way round, or null for what the form does not know. */
export function readHours(text) {
  if (text === '24/7') return { all: true };
  const m = HOURS.exec(String(text || ''));
  if (!m || m[2] === m[3]) return null;
  const days = DAYS.map(() => false);
  for (const part of m[1].split(',')) {
    const [a, b = a] = part.split('-').map((d) => DAYS.indexOf(d));
    if (b < a) return null;
    for (let i = a; i <= b; i++) days[i] = true;
  }
  return { days, from: m[2], to: m[3] };
}
/** A code for a trusted helper as it is typed or said -> as it is kept, or '' */
export const readCode = (text) => { const c = String(text || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(c) ? c : ''; };

/** A place that was on the map already, of OpenStreetMap or of moreplaces.js: people can say when it is open. */
export const KNOWN_ID = /^([nwr]\d{1,14}|o[0-9a-f]{32}|g[a-z]{1,2}\d{1,8})$/;
