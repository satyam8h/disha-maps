import { t } from './i18n.js';
// Search by speaking. Inside the Android app the phone's own speech recogniser does the listening
// (a web view cannot use the microphone itself); in browsers that have it, the Web Speech API does.
// Both are optional, and the mic button only appears when one of them can work.

const clean = (s) => String(s ?? '');

/** The language to listen for: the speaking language, or the browser's own regional variant of it. */
export function recognitionLang(voiceLang = 'en-US', navLang = '') {
  const prim = (l) => clean(l).toLowerCase().split('-')[0];
  if (navLang && prim(navLang) === prim(voiceLang)) return navLang;
  return voiceLang || 'en-US';
}

/** Tidy what was heard into a search: single spaces, no trailing full stop, a sane length. */
export function cleanTranscript(text) {
  return clean(text).replace(/\s+/g, ' ').trim().replace(/[.。।]+$/, '').slice(0, 200);
}

/** A short, friendly line for each way listening can fail; null means say nothing. */
export function voiceErrorMessage(code) {
  switch (clean(code)) {
    case 'cancelled': case 'aborted': return null;
    case 'no-speech': case 'no-match': return t('Didn’t catch that. Tap the mic and try again.');
    case 'not-allowed': case 'service-not-allowed': return t('The microphone is blocked. Allow it in your settings to search by voice.');
    case 'audio-capture': return t('No microphone was found.');
    case 'network': return t('Voice search needs an internet connection.');
    case 'unavailable': case 'language-not-supported': return t('Voice search isn’t available here.');
    default: return t('Voice search didn’t work. Try typing instead.');
  }
}

/** 'native' (the Android app), 'web' (browser speech recognition) or null when neither can listen. */
export function voiceKind(win = typeof window !== 'undefined' ? window : {}) {
  try {
    const app = win.DishaAndroid;
    if (app) {
      // The app's web view has no speech recognition of its own, so an older app without the voice
      // bridge simply has no mic.
      if (typeof app.startVoiceSearch !== 'function') return null;
      if (typeof app.hasVoiceSearch === 'function' && !app.hasVoiceSearch()) return null;
      return 'native';
    }
    if (win.SpeechRecognition || win.webkitSpeechRecognition) return 'web';
  } catch { /* treat as unsupported */ }
  return null;
}

export class VoiceSearch {
  constructor(win = typeof window !== 'undefined' ? window : {}) {
    this.win = win;
    this.listening = false;
    this._rec = null;
    this._cb = {};
    this._done = true;
  }

  get kind() { return voiceKind(this.win); }

  /**
   * Start listening. Options: lang, prompt (shown by the phone's own dialog), and the callbacks
   * onState(listening), onInterim(text), onResult(text), onError(code).
   * Each listen ends with exactly one of onResult or onError. Returns false if it could not start.
   */
  start({ lang = 'en-US', prompt = 'Search', onState, onInterim, onResult, onError } = {}) {
    if (this.listening) return false;
    const kind = this.kind;
    this._cb = { onState, onInterim, onResult, onError };
    if (!kind) { onError?.('unavailable'); return false; }
    this._done = false;
    this._set(true);
    try {
      if (kind === 'native') {
        this.win.dishaVoiceResult = (t) => this._finish(t);
        this.win.dishaVoiceError = (c) => this._fail(c);
        this.win.DishaAndroid.startVoiceSearch(lang, prompt);
      } else {
        const SR = this.win.SpeechRecognition || this.win.webkitSpeechRecognition;
        const rec = new SR();
        rec.lang = lang;
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;
        let heard = '';
        // Handlers belong to this recogniser only: a late event from an old one must not end a new listen.
        const mine = () => this._rec === rec && !this._done;
        rec.onresult = (e) => {
          if (!mine()) return;
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const r = e.results[i];
            if (r.isFinal) heard += r[0].transcript; else interim += r[0].transcript;
          }
          if (heard) this._finish(heard);
          else if (interim) onInterim?.(cleanTranscript(interim));
        };
        rec.onerror = (e) => { if (mine()) this._fail(e?.error || 'error'); };
        rec.onend = () => { if (mine()) this._fail('no-speech'); };
        this._rec = rec;
        rec.start();
      }
    } catch {
      this._fail('unavailable');
      return false;
    }
    return true;
  }

  /** Stop listening and use what was heard so far (the phone's own dialog is closed by the person). */
  stop() {
    try { this._rec?.stop(); } catch { /* already stopped */ }
  }

  _finish(text) {
    if (this._done) return;
    const t = cleanTranscript(text);
    if (!t) { this._fail('no-speech'); return; }
    const cb = this._cb;
    this._end();
    cb.onResult?.(t);
  }

  _fail(code) {
    if (this._done) return;
    const cb = this._cb;
    this._end();
    cb.onError?.(clean(code) || 'error');
  }

  _end() {
    this._done = true;
    const rec = this._rec;
    this._rec = null;
    try { rec?.abort?.(); } catch { /* ignore */ }
    try { delete this.win.dishaVoiceResult; delete this.win.dishaVoiceError; } catch { /* ignore */ }
    this._set(false);
  }

  _set(on) {
    this.listening = on;
    this._cb.onState?.(on);
  }
}
