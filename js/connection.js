// Is there internet? The browser's own answer (navigator.onLine) can be believed when it says no. Its yes
// only means that the phone is on some network, and inside the Android app it says yes even in airplane
// mode. So when something could not be loaded we ask our own site for next to nothing, and as long as there
// is no answer, we ask again every now and then.

import { Emitter } from './ui/dom.js';

const WAIT_MS = 8000;

/** Tells 'change' with true when the internet is gone, and false when it is back. */
export class Connection extends Emitter {
  constructor({ url = 'manifest.webmanifest', fetch = (...a) => globalThis.fetch(...a), nav = globalThis.navigator, win = globalThis.window, doc = globalThis.document, every = 20000 } = {}) {
    super();
    Object.assign(this, { url, fetch, nav, doc, every });
    this.offline = nav?.onLine === false;
    this.asking = null;
    this.timer = 0;
    win?.addEventListener('offline', () => this._set(true));
    win?.addEventListener('online', () => this.check());
    doc?.addEventListener('visibilitychange', () => { if (this.offline && !doc.hidden) this.check(); });
    if (this.offline) this._set(true);
  }

  /** Something could not be loaded. Is it the internet? -> true if there is internet */
  check() {
    this.asking ||= this._ask().then((there) => { this.asking = null; this._set(!there); return there; });
    return this.asking;
  }

  async _ask() {
    if (this.nav?.onLine === false) return false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), WAIT_MS);
    // (HEAD and no-store: our service worker leaves this one alone, and no saved copy will do)
    try { await this.fetch(this.url, { method: 'HEAD', cache: 'no-store', signal: ctl.signal }); return true; } catch { return false; } finally { clearTimeout(timer); }
  }

  _set(offline) {
    clearTimeout(this.timer);
    if (offline) this.timer = setTimeout(() => { if (this.doc?.hidden) this._set(true); else this.check(); }, this.every);
    if (offline === this.offline) return;
    this.offline = offline;
    this.emit('change', offline);
  }
}
