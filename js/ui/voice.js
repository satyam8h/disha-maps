// Spoken turn-by-turn instructions through the browser's speech synthesis. It is a free,
// on-device feature (no network, no keys); the voices available depend on the phone or computer.

/** Rank a voice for a wanted language and the person's own locale. Higher is better. */
export function scoreVoice(voice, wantLang, userLang = '') {
  const v = String(voice.lang || '').replace('_', '-').toLowerCase();
  const want = String(wantLang || '').toLowerCase();
  const user = String(userLang || '').toLowerCase();
  const prim = (l) => l.split('-')[0];
  if (!v || prim(v) !== prim(want)) return -1;
  let score = 1;
  if (v === want) score += 2;
  if (user && v === user && prim(user) === prim(want)) score += 3; // the accent they are used to
  if (voice.localService) score += 0.5;
  if (/enhanced|premium|natural/i.test(voice.name || '')) score += 0.25;
  return score;
}

export class Voice {
  constructor() {
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
    this.enabled = true;
    this.lang = 'en-US';
    this.voice = null;
    this.rate = 1;
    if (this.supported) {
      this._pick = () => this.pick();
      try { window.speechSynthesis.addEventListener('voiceschanged', this._pick); } catch { /* old browsers */ }
      this.pick();
    }
  }

  setLang(lang) { this.lang = lang || 'en-US'; this.pick(); }

  pick() {
    if (!this.supported) return;
    let voices = [];
    try { voices = window.speechSynthesis.getVoices() || []; } catch { /* no voices yet */ }
    let best = null, bestScore = -1;
    for (const v of voices) {
      const sc = scoreVoice(v, this.lang, navigator.language);
      if (sc > bestScore) { best = v; bestScore = sc; }
    }
    this.voice = best;
  }

  get speaking() { return this.supported && window.speechSynthesis.speaking; }

  /** Speak `text`. interrupt: cut off whatever is being said (new instructions are more current). */
  speak(text, { interrupt = true } = {}) {
    if (!this.supported || !this.enabled || !text) return;
    // Speech is a nicety: whatever a browser does wrong here must never get in the way of the drive.
    try {
      const synth = window.speechSynthesis;
      if (!interrupt && synth.speaking) return;
      if (interrupt) synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = (this.voice && this.voice.lang) || this.lang;
      try { if (this.voice) u.voice = this.voice; } catch { /* keep the default voice */ }
      u.rate = this.rate;
      u.volume = 1;
      synth.speak(u);
    } catch (e) {
      console.warn('Speech failed', e);
    }
  }

  /** iOS only lets speech start from a tap; call this inside the "Start" click handler. */
  unlock() {
    if (!this.supported) return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }

  cancel() { if (this.supported) window.speechSynthesis.cancel(); }
}
