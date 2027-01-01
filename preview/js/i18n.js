// Interface language. English is the source language: every visible sentence in the code is
// written in English and passed through t(). In another language t() looks the sentence up in that
// language's table and, when the table has no entry, shows the English text instead of nothing,
// so an untranslated corner reads as English rather than as a blank or a code.
//
// t() must only be called when something is drawn (inside a function), never to fill a value that
// is kept for later, because the language can differ from one visit to the next. The table is
// loaded before the app starts (see main.js), so a call made while the app's modules load is fine.

let current = 'en';
let table = null;

export const UI_LANGUAGES = ['en', 'hi'];

/** The language to use: an explicit choice, or (for 'auto') the first language the device lists that we have. */
export function resolveLanguage(pref, deviceLanguages = []) {
  if (UI_LANGUAGES.includes(pref)) return pref;
  for (const l of deviceLanguages || []) {
    const base = String(l || '').toLowerCase().split('-')[0];
    if (UI_LANGUAGES.includes(base)) return base;
  }
  return 'en';
}

/** Load a language's table. Falls back to English if it cannot be loaded. Returns the language in use. */
export async function loadLanguage(lang) {
  current = 'en';
  table = null;
  if (lang === 'hi') {
    try {
      const mod = await import('./i18n-hi.js');
      table = mod.default;
      current = 'hi';
    } catch { /* offline with no cached copy: English still works */ }
  }
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  return current;
}

/** Use a table directly (tests). */
export function useTable(lang, entries) {
  current = lang;
  table = entries;
}

export const language = () => current;

/** The locale for dates and times: Hindi's own when the app is in Hindi, else the device's (undefined). */
export const formatLocale = () => (current === 'hi' ? 'hi-IN' : undefined);

/**
 * The text in the current language. `{name}` placeholders are filled from `vars`:
 * t('{n} places', { n: 3 }). Unknown placeholders are left as they are.
 */
export function t(text, vars) {
  const key = String(text);
  return fill(table && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key, vars);
}

function fill(s, vars) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k]))) : s;
}

/**
 * A translate function for one language ('en' or 'hi'), whatever language the interface is in: for
 * text written for someone else, such as a message in the language its reader chose.
 */
export async function translatorFor(lang) {
  if (lang === current) return t;
  if (lang !== 'hi') return (text, vars) => fill(String(text), vars);
  let tab = {};
  try { tab = (await import('./i18n-hi.js')).default; } catch { /* offline: English */ }
  return (text, vars) => fill(Object.prototype.hasOwnProperty.call(tab, String(text)) ? tab[String(text)] : String(text), vars);
}

/**
 * For an English word that means two different things (a button "Clear" and the weather "Clear"): the
 * table key is `context|word`. Without such an entry the plain word's translation is used.
 */
export function tx(context, text, vars) {
  const key = `${context}|${text}`;
  return t(table && Object.prototype.hasOwnProperty.call(table, key) ? key : text, vars);
}

/** One form for exactly one thing, another for any other number: tn(n, '{n} place', '{n} places'). */
export function tn(n, one, many) {
  return t(n === 1 ? one : many, { n });
}

/** Translate the words that sit in the page's own HTML (labels, placeholders, titles, [data-t] text). */
export function translatePage(root = document) {
  if (!table) return;
  for (const el of root.querySelectorAll('[aria-label], [placeholder], [title], [data-t]')) {
    for (const attr of ['aria-label', 'placeholder', 'title']) {
      const v = el.getAttribute(attr);
      if (v && Object.prototype.hasOwnProperty.call(table, v)) el.setAttribute(attr, table[v]);
    }
    if (el.hasAttribute('data-t')) el.textContent = t(el.textContent.trim());
  }
}

/**
 * Names the app makes up itself ("Dropped pin", "Your location"). They are kept in English in anything
 * saved, and translated here when drawn. A real place name is never translated.
 */
const MADE_UP_NAMES = ['Dropped pin', 'Shared place', 'Parked car', 'Saved parking', 'Your location', 'Home', 'Work'];
export const placeName = (name) => (MADE_UP_NAMES.includes(name) ? t(name) : name);
