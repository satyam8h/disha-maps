import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  t, tn, tx, placeName, language, formatLocale, resolveLanguage, loadLanguage, useTable, UI_LANGUAGES,
} from '../js/i18n.js';
import hi from '../js/i18n-hi.js';
import { KINDS, CATEGORIES, RELIGION_LABELS, matchCategory, isNearMeQuery, labelFor } from '../js/kinds.js';
import { describeWeather, aqiInfo, windText } from '../js/weather.js';
import { fmtDistance, fmtDuration } from '../js/format.js';
import { parseOpeningHours, openStatus } from '../js/openinghours.js';
import { MODES } from '../js/routing.js';
import { etaMessage } from '../js/trip.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const inHindi = () => useTable('hi', hi);
// Every language table; a new language is added here and gets the same checks.
const TABLES = { hi };
const eachTable = (title, fn) => { for (const [lang, table] of Object.entries(TABLES)) test(`${title} [${lang}]`, () => fn(lang, table)); };
afterEach(() => useTable('en', null));

// ---- choosing the language ----

test('an explicit choice wins; "auto" follows the first language the device lists that we have', () => {
  assert.equal(resolveLanguage('hi', ['en-US']), 'hi');
  assert.equal(resolveLanguage('en', ['hi-IN']), 'en');
  assert.equal(resolveLanguage('auto', ['hi-IN', 'en-US']), 'hi');
  assert.equal(resolveLanguage('auto', ['en-IN', 'hi-IN']), 'en'); // English comes first on this device
  assert.equal(resolveLanguage('auto', ['fr-FR', 'hi']), 'hi');
  assert.equal(resolveLanguage('auto', ['fr-FR']), 'en');
  assert.equal(resolveLanguage('auto', []), 'en');
  assert.equal(resolveLanguage(undefined, undefined), 'en');
  assert.equal(resolveLanguage('klingon', ['hi']), 'hi'); // an unknown saved value behaves like auto
  assert.deepEqual(UI_LANGUAGES, ['en', 'hi']);
});

test('loadLanguage loads the Hindi table, and English means no table at all', async () => {
  assert.equal(await loadLanguage('hi'), 'hi');
  assert.equal(language(), 'hi');
  assert.equal(t('Settings'), hi.Settings);
  assert.equal(formatLocale(), 'hi-IN');
  assert.equal(await loadLanguage('en'), 'en');
  assert.equal(t('Settings'), 'Settings');
  assert.equal(formatLocale(), undefined);
});

// ---- t, tn, tx, placeName ----

test('t fills {placeholders} and falls back to the English text when there is no entry', () => {
  useTable('hi', { 'Hello {name}': 'नमस्ते {name}', Plain: 'सादा' });
  assert.equal(t('Hello {name}', { name: 'Asha' }), 'नमस्ते Asha');
  assert.equal(t('Plain'), 'सादा');
  assert.equal(t('Not in the table'), 'Not in the table');
  assert.equal(t('Not in the table {n}', { n: 3 }), 'Not in the table 3');
  assert.equal(t('Hello {name}'), 'नमस्ते {name}'); // no values given: the placeholder stays visible
  assert.equal(t('Hello {name}', { other: 1 }), 'नमस्ते {name}');
  assert.equal(t('{n} left', { n: 0 }), '0 left'); // zero is a value
  assert.equal(t('toString'), 'toString'); // inherited object properties are not translations
});

test('tn picks the singular for exactly one', () => {
  assert.equal(tn(1, '{n} place', '{n} places'), '1 place');
  assert.equal(tn(0, '{n} place', '{n} places'), '0 places');
  assert.equal(tn(2, '{n} place', '{n} places'), '2 places');
  useTable('hi', { '{n} place': '{n} स्थान', '{n} places': '{n} स्थान' });
  assert.equal(tn(3, '{n} place', '{n} places'), '3 स्थान');
});

test('tx tells apart two meanings of one English word, and falls back to the plain word', () => {
  useTable('hi', { Clear: 'हटाएँ', 'weather|Clear': 'साफ़' });
  assert.equal(t('Clear'), 'हटाएँ');
  assert.equal(tx('weather', 'Clear'), 'साफ़');
  assert.equal(tx('other', 'Clear'), 'हटाएँ');
  useTable('en', null);
  assert.equal(tx('weather', 'Clear'), 'Clear');
});

test('names the app makes up are translated; real place names never are', () => {
  inHindi();
  assert.equal(placeName('Dropped pin'), hi['Dropped pin']);
  assert.equal(placeName('Your location'), hi['Your location']);
  assert.notEqual(placeName('Dropped pin'), 'Dropped pin');
  // A bar that happens to be called "Rain" or "Fuel" keeps its own name.
  assert.equal(placeName('Rain'), 'Rain');
  assert.equal(placeName('Fuel station'), 'Fuel station');
  assert.equal(placeName('Hotel Taj'), 'Hotel Taj');
  assert.equal(placeName(''), '');
  assert.equal(placeName(undefined), undefined);
  useTable('en', null);
  assert.equal(placeName('Dropped pin'), 'Dropped pin');
});

// ---- the Hindi table itself ----

const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

eachTable('every entry keeps the same {placeholders} as its English key and is not empty', (lang, table) => {
  const bad = [];
  for (const [key, value] of Object.entries(table)) {
    if (typeof value !== 'string' || !value.trim()) bad.push(`empty: ${key}`);
    const k = key.includes('|') && !key.includes(' ') ? key.split('|')[1] : key;
    if (holes(k).join() !== holes(value).join()) bad.push(`placeholders differ: ${key}  ->  ${value}`);
    // Text that is glued to other text must keep its spaces on the same side.
    if (/^\s/.test(key) !== /^\s/.test(value) || /\s$/.test(key) !== /\s$/.test(value)) bad.push(`edge spaces differ: ${JSON.stringify(key)}  ->  ${JSON.stringify(value)}`);
  }
  assert.deepEqual(bad, []);
});

test('the table has no left-over English: each value has Devanagari letters unless it is a unit, a name or a number format', () => {
  const allowed = new Set(['US AQI', 'AQI {value}', 'Wi-Fi', 'weather|Clear']);
  const noDevanagari = Object.entries(hi).filter(([k, v]) => !/[ऀ-ॿ]/.test(v) && !allowed.has(k));
  assert.deepEqual(noDevanagari, []);
});

// ---- the table covers the code ----

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : e.name.endsWith('.js') ? [p] : [];
  });
}
const unescape = (quote, s) => (quote === "'" ? s.replace(/\\'/g, "'") : s.replace(/\\"/g, '"')).replace(/\\\\/g, '\\');

/** Every sentence the code passes to t(), tn() or tx() as a plain string, with where it is. */
function wrappedSentences() {
  const found = new Map();
  const template = [];
  const SKIP = new Set(['i18n.js', 'i18n-hi.js']);
  for (const file of jsFiles(path.join(ROOT, 'js'))) {
    if (SKIP.has(path.basename(file))) continue;
    const src = fs.readFileSync(file, 'utf8');
    const at = (i) => `${path.relative(ROOT, file)}:${src.slice(0, i).split('\n').length}`;
    const add = (key, i) => { if (!found.has(key)) found.set(key, at(i)); };
    for (const m of src.matchAll(/(?<![\w$.])t\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) add(unescape(m[1] !== undefined ? "'" : '"', m[1] ?? m[2]), m.index);
    for (const m of src.matchAll(/(?<![\w$.])tx\(\s*'([^']*)'\s*,\s*'((?:[^'\\]|\\.)*)'/g)) add(`${m[1]}|${unescape("'", m[2])}`, m.index);
    for (const m of src.matchAll(/(?<![\w$.])tn\(\s*[^,]+,\s*'((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'/g)) { add(unescape("'", m[1]), m.index); add(unescape("'", m[2]), m.index); }
    for (const m of src.matchAll(/(?<![\w$.])t\(\s*`/g)) template.push(at(m.index));
  }
  return { found, template };
}

eachTable('every sentence wrapped in t() has an entry', (lang, table) => {
  const { found } = wrappedSentences();
  const missing = [...found].filter(([key]) => !Object.prototype.hasOwnProperty.call(table, key)).map(([key, where]) => `${where}  ${JSON.stringify(key)}`);
  assert.deepEqual(missing, []);
  assert.ok(found.size > 300, `only ${found.size} sentences found: the scan is probably broken`);
});

test('no t() call is given a template string, which could never be looked up', () => {
  assert.deepEqual(wrappedSentences().template, []);
});

eachTable('every entry is still used somewhere (none left behind after wording changes)', (lang, table) => {
  const all = jsFiles(path.join(ROOT, 'js')).filter((f) => !f.endsWith('i18n-hi.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n')
    + fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const quoted = (s) => ["'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'", '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'];
  // Words that come out of the map data (cuisines) sit under a "data words" heading in the table and are checked below.
  const dataWords = new Set();
  let inData = false;
  for (const line of fs.readFileSync(path.join(ROOT, `js/i18n-${lang}.js`), 'utf8').split('\n')) {
    const head = line.match(/^\s*\/\/ ---- (.*) ----$/);
    if (head) { inData = head[1].startsWith('data words'); continue; }
    const key = inData && line.match(/^\s*("(?:[^"\\]|\\.)*"):/);
    if (key) dataWords.add(JSON.parse(key[1]));
  }
  assert.ok(dataWords.size > 40, `only ${dataWords.size} data words found`);
  const unused = Object.keys(table).filter((key) => {
    if (dataWords.has(key)) return false;
    if (key.includes('|') && !key.includes(' ')) { const [ctx, word] = key.split('|'); return !(all.includes(`'${ctx}'`) && quoted(word).some((q) => all.includes(q))); }
    if (quoted(key).some((q) => all.includes(q))) return false;
    return !all.includes(key); // sentences that sit in index.html as text or attributes
  });
  assert.deepEqual(unused, []);
});

eachTable('the words in the data tables (place types, categories, weather, air quality) are all translated', (lang, table) => {
  const words = new Set();
  for (const [label] of Object.values(KINDS)) words.add(label);
  for (const label of Object.values(RELIGION_LABELS)) words.add(label);
  for (const c of CATEGORIES) words.add(c.label);
  words.add('Guest house');
  for (const code of [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97, 99, 1234]) {
    for (const day of [true, false]) {
      useTable('en', null);
      const label = describeWeather(code, day).label;
      words.add(label);
    }
  }
  const bands = [10, 60, 120, 180, 250, 400].map((v) => aqiInfo(v));
  for (const b of bands) { words.add(b.label); words.add(b.advice); }
  const missing = [...words].filter((w) => !Object.prototype.hasOwnProperty.call(table, w) && !(w === 'Clear' && table['weather|Clear']));
  assert.deepEqual(missing, []);
});

eachTable('the words written straight into index.html (labels, placeholders, titles, data-t text) are translated', (lang, table) => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const words = new Set();
  for (const m of html.matchAll(/\b(?:aria-label|placeholder|title)="([^"]+)"/g)) words.add(m[1]);
  for (const m of html.matchAll(/data-t[^>]*>([^<]+)</g)) words.add(m[1].trim());
  // the page <title> and <meta> are for the browser tab and search engines, not the interface
  words.delete('Disha');
  words.delete('');
  const missing = [...words].filter((w) => !Object.prototype.hasOwnProperty.call(table, w));
  assert.deepEqual(missing, []);
  assert.ok(words.size >= 15, `only ${words.size} words found in index.html`);
});

// ---- Hindi in use ----

test('distances, durations and wind speed read naturally in Hindi, and English is untouched', () => {
  assert.equal(fmtDistance(1500), '1.5 km');
  assert.equal(fmtDuration(5400), '1 hr 30 min');
  inHindi();
  assert.equal(fmtDistance(1500), '1.5 किमी');
  assert.equal(fmtDistance(350), '350 मी');
  assert.equal(fmtDistance(2000, 'imperial'), '1.2 मील');
  assert.equal(fmtDuration(300), '5 मिनट');
  assert.equal(fmtDuration(3900), '1 घंटा 5 मिनट');
  assert.equal(fmtDuration(7500), '2 घंटे 5 मिनट');
  assert.equal(fmtDuration(3600), '1 घंटा');
  assert.equal(fmtDuration(10800), '3 घंटे');
  assert.equal(fmtDuration(90000), '1 दिन 1 घंटे');
  assert.equal(windText(18), '18 किमी/घं');
  assert.equal(windText(18, 'imperial'), '11 मील/घं');
});

test('weather and air quality are in Hindi', () => {
  inHindi();
  assert.equal(describeWeather(0, true).label, 'धूप');
  assert.equal(describeWeather(0, false).label, 'साफ़');
  assert.equal(describeWeather(95).label, 'आँधी-तूफ़ान');
  const a = aqiInfo(180);
  assert.equal(a.label, 'अस्वस्थ');
  assert.match(a.advice, /[ऀ-ॿ]/);
  assert.equal(a.color, '#e03b3b'); // colours and ids are not text
  assert.equal(a.id, 'unhealthy');
});

test('opening hours are in Hindi, with the day word before the time', () => {
  const week = parseOpeningHours('Mo-Fr 09:00-17:00');
  const wed = (h, m = 0) => new Date(2026, 11, 9, h, m); // a Wednesday
  inHindi();
  assert.match(openStatus(week, wed(12)).text, /^खुला · बंद होगा /);
  assert.match(openStatus(week, wed(16, 30)).text, /^जल्द बंद होगा · /);
  const later = openStatus(week, wed(18)).text;
  assert.match(later, /^बंद · खुलेगा कल /);
  assert.equal(openStatus(parseOpeningHours('24/7'), wed(12)).text, '24 घंटे खुला');
  // a different day name comes from the Hindi calendar, not from English
  const fri = openStatus(week, new Date(2026, 11, 11, 18)).text; // Friday evening -> Monday
  assert.match(fri, /^बंद · खुलेगा \S+ /);
  assert.doesNotMatch(fri, /Mon/);
});

test('place types, the travel modes and the arrival message are in Hindi, but saved data stays English', () => {
  inHindi();
  assert.equal(t(labelFor('restaurant')), 'रेस्टोरेंट');
  assert.equal(labelFor('worship', { religion: 'sikh' }), 'Gurdwara'); // what is saved is English
  assert.equal(t(labelFor('worship', { religion: 'sikh' })), 'गुरुद्वारा');
  assert.equal(MODES.drive.label, 'ड्राइव');
  assert.equal(MODES.walk.label, 'पैदल');
  assert.match(etaMessage({ name: 'Taj Mahal', seconds: 600, now: Date.UTC(2026, 11, 10, 6, 0), locale: 'hi-IN' }), /Taj Mahal/);
  useTable('en', null);
  assert.equal(MODES.drive.label, 'Drive');
});

test('typed or spoken Hindi finds the same categories as the English words', () => {
  const id = (q) => matchCategory(q)?.id;
  assert.equal(id('petrol pump near me'), 'fuel'); // English as before
  assert.equal(id('पेट्रोल पंप'), 'fuel');
  assert.equal(id('मेरे पास एटीएम'), 'atm');
  assert.equal(id('अस्पताल'), 'hospital');
  assert.equal(id('पास में रेस्टोरेंट'), 'restaurants');
  assert.equal(id('दवा की दुकान'), 'pharmacy');
  assert.equal(id('मंदिर'), 'worship');
  assert.equal(id('ईवी चार्जिंग'), 'ev');
  assert.equal(id('  होटल  '), 'hotels');
  assert.equal(id('कैफ़े'), 'cafes');
  assert.equal(id('कैफ़े'.normalize('NFD')), 'cafes'); // the nukta typed as a separate mark
  assert.equal(id('नज़दीकी पार्किंग'), 'parking');
  assert.equal(id('नजदीकी पार्किंग'), 'parking'); // without the nukta
  assert.equal(id('ताज महल'), undefined); // a place name is not a category
  assert.equal(id('Taj Mahal'), undefined);
  // a global regular expression remembers where it stopped; asking twice must give the same answer
  assert.equal(isNearMeQuery('पास में होटल'), true);
  assert.equal(isNearMeQuery('पास में होटल'), true);
  assert.equal(isNearMeQuery('पास में होटल'), true);
  assert.equal(isNearMeQuery('होटल ताज'), false);
  assert.equal(isNearMeQuery('hotels near me'), true);
});

test('cuisines from the map data are shown in Hindi, in the way the place sheet writes them', async () => {
  // The place sheet turns tags such as cuisine=north_indian into "North indian" before translating.
  const { humanize } = await import('../js/kinds.js');
  const words = ['north_indian', 'coffee_shop', 'burger', 'ice_cream', 'street_food', 'chinese', 'biryani', 'steak_house', 'middle_eastern'];
  inHindi();
  for (const w of words) {
    const shown = humanize(w.replace(/_/g, ' '));
    assert.ok(/[\u0900-\u097F]/.test(t(shown)), `${w} -> ${shown} has no Hindi entry`);
  }
  assert.equal(t(humanize('coffee_shop'.replace(/_/g, ' '))), 'कॉफ़ी शॉप');
  assert.equal(t('Tamil nadu thali special'), 'Tamil nadu thali special'); // anything not listed stays as the map data has it
});
