// One way of writing for names, for searching: "Choudhary Vidhyalaya", "Chaudhari Vidyalay" and "चौधरी विद्यालय" come out
// alike. Our files of names (js/farnames.js) are written with the same rules, in states/fold.py of
// github.com/satyam8h/disha-live-data: both must stay alike, letter for letter (tests/farnames.test.js). No DOM, no network.

const INDIAN = /[\u0900-\u0d7f]/, SOUTH = /[\u0b00-\u0d7f]/; // from Odia on, a consonant keeps its a: Bengaluru
let script = null; // js/scripts.js, once it was needed

/** Before `keys` is used: loads the letters of India's scripts if there are any in the text. -> the text, "एसबीआई" as "sbi" */
export async function readyFor(text) {
  if (!INDIAN.test(text)) return text;
  script ||= await import('./scripts.js');
  return script.asWritten(text);
}

const plain = (s) => [...'ൺൻർൽൾൿ'].reduce((t, c, i) => t.replaceAll(c, ['ണ്', 'ന്', 'ര്', 'ല്', 'ള്', 'ക്'][i]), s).replace(/[\u200c\u200d]/g, '').normalize('NFC').replaceAll('\u093c', '');
const indian = (c) => c >= '\u0900' && c <= '\u0dff';

/** The scripts of India are built alike in Unicode: each letter as its Devanagari twin. */
function oneScript(s) {
  const text = [...s], out = [];
  text.forEach((c, i) => {
    const o = c.codePointAt(0), before = text[i - 1] || '', after = text[i + 1] || ' ';
    if (c === 'ৎ') out.push('त्');
    else if ('ৰৱ'.includes(c)) out.push(c === 'ৰ' ? 'र' : 'व');
    else if (c === 'ੱ') return; // Punjabi's sign for a double letter
    else if (c === 'ੰ') out.push('ं');
    else if ('ୟୱ'.includes(c)) out.push(c === 'ୟ' ? 'य' : 'व');
    else if (c === 'ଯ' && before !== '୍') out.push('ज');
    else if (c === 'য' && after !== '়' && before !== '্') out.push('ज');
    else if (o >= 0x980 && o < 0xd80) {
      const t = String.fromCharCode(0x900 + (o % 0x80));
      out.push(t);
      if (o >= 0xb80 && t === 'ं' && !indian(after)) out[out.length - 1] = 'म्';
      if (o >= 0xb80 && script.LETTERS[t] && !indian(after)) out.push('ा');
    } else out.push(c);
  });
  return out.join('').normalize('NFC').replace(/[०-९]/g, (d) => d.charCodeAt(0) - 0x966).replaceAll('\u093c', '');
}

/** A name in English letters. A short a between two syllables is silent in the north: Kanpur, not Kanapur. */
function roman(name) {
  if (!INDIAN.test(name) || !script) return name;
  const { WORDS, VOWELS, SIGNS, LETTERS } = script;
  let s = plain(name);
  for (const [from, to] of WORDS) if (s.includes(from)) s = s.replaceAll(from, ` ${to} `);
  const text = [...oneScript(s)];
  s = text.map((c, i) => {
    const n = text[i + 1] || ' ';
    if (LETTERS[c]) return LETTERS[c] + (SIGNS[n] || n === '्' || !(n >= '\u0900' && n <= '\u097f') ? '' : 'ə');
    if (VOWELS[c]) return VOWELS[c];
    if (SIGNS[c]) return SIGNS[c];
    if (c === 'ं' || c === 'ँ') return 'n';
    return c === '्' || c === 'ः' ? '' : c;
  }).join('');
  if (!SOUTH.test(name)) { const whole = s; s = s.replace(/ə(?=[^aeiouə\P{L}]h?[aeiou])/gu, (_, at) => (/[aeiouə][^aeiouə\P{L}]h?$/u.test(whole.slice(0, at)) ? '' : 'a')); }
  return s.replaceAll('ə', 'a');
}

const RULES = [[/sch/g, 'sk'], [/chh?/g, 'C'], [/c(?=[eiy])/g, 's'], [/ck/g, 'k'], [/c/g, 'k'], [/sh/g, 's'], [/ph/g, 'f'], [/([bdgjkt])h/g, '$1'], [/q/g, 'k'], [/x/g, 'ks'], [/w/g, 'v'], [/z/g, 'j'], [/ee/g, 'i'], [/oo/g, 'u'], [/au|ou/g, 'o'], [/y/g, 'i'], [/n(?=[pbm])/g, 'm'],
  [/(.)\1+/g, '$1'], [/([aeiou])h$/, '$1'], [/(..)a$/, '$1'], [/C/g, 'c']];
const ALIAS = { center: 'centre', stet: 'state', stor: 'store', stors: 'stores', galri: 'gallery', medikals: 'medicals', medikal: 'medical', govt: 'government', gurdwara: 'gurudwara', temple: 'mandir', mosque: 'masjid', vidyalya: 'vidyalaya', vidhalaya: 'vidyalaya', bidyalaya: 'vidyalaya', and: '', the: '', of: '', ka: '', ki: '', ke: '' };
const known = new Map();
export function fold(word) {
  let w = known.get(word);
  if (w !== undefined) return w;
  w = ALIAS[word] ?? word;
  for (const [a, b] of RULES) w = w.replace(a, b);
  if (known.size > 40000) known.clear();
  known.set(word, w);
  return w;
}
/** The words of a name, each as it is compared. */
export const keys = (name) => roman(String(name || '')).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[.'’]/g, '').split(/[^a-z0-9]+/).map((w) => w && fold(w)).filter(Boolean);
