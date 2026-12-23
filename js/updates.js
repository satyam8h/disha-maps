// Knows which version of Disha is running, and notices when a newer one has been saved on the phone.
//
// The service worker (sw.js) serves the app from a saved copy. A new version is downloaded in the
// background and takes over, but a page that is already open keeps running the old code until it is
// loaded again. This says so, instead of leaving people on an old version without knowing it.

const HOUR = 3600 * 1000;

export class Updates {
  /** `atStart` is the worker that served this page (js/main.js notes it before anything else runs). */
  constructor(sw, { onReady = () => {}, atStart = sw?.controller || null, page = globalThis.document, now = Date.now } = {}) {
    this.sw = sw;
    this.onReady = onReady;
    this.now = now;
    this.ready = false;     // a newer version is saved: loading the page again starts it
    this.version = null;    // the one that is running, such as "h31fcdd7166"
    this.checkedAt = now(); // opening the app is a check as well
    this.served = atStart;
    if (!sw) return;
    sw.addEventListener('controllerchange', () => this._changed());
    page?.addEventListener?.('visibilitychange', () => { if (page.visibilityState === 'visible') this.back(); });
    if (this.served && sw.controller && sw.controller !== this.served) this._changed();
    this.known = this._version(this.served);
  }

  _changed() {
    // The very first worker taking over a page that came from the network: that is the same version.
    if (!this.served) { this.served = this.sw.controller; this.known = this._version(this.served); return; }
    if (this.sw.controller === this.served || this.ready) return;
    this.ready = true;
    this.onReady();
  }

  /** Asks a worker which version it is. Older ones do not answer. */
  async _version(worker) {
    if (!worker) return null;
    const version = await new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const done = (v) => { clearTimeout(timer); port1.close(); resolve(v); };
      const timer = setTimeout(() => done(null), 3000);
      port1.onmessage = (e) => done(typeof e.data === 'string' ? e.data : null);
      try { worker.postMessage({ ask: 'version' }, [port2]); } catch { done(null); }
    });
    if (worker === this.served) this.version = version;
    return version;
  }

  /** The app is on screen again. Phones keep it open for days, so opening it is not the only check. */
  back() {
    if (this.ready) this.onReady();
    else if (this.now() - this.checkedAt > HOUR) this.check().catch(() => {});
  }

  /**
   * Looks for a newer version now -> 'ready' (saved: load the page again), 'newest', or 'failed' (there
   * is one, but it could not be saved). Throws without a connection.
   */
  async check() {
    if (this.ready) return 'ready';
    const reg = await this.sw.getRegistration();
    if (!reg) throw new Error('Not installed');
    await reg.update();
    this.checkedAt = this.now();
    const coming = reg.installing || reg.waiting;
    if (!coming) return this.ready ? 'ready' : 'newest';
    const end = await new Promise((resolve) => {
      const look = () => { if (['activated', 'redundant'].includes(coming.state)) resolve(coming.state); };
      coming.addEventListener('statechange', look);
      look();
    });
    if (end === 'redundant') return 'failed';
    if (!this.served) return 'newest';
    if (reg.active === this.served) return 'newest';
    if (!this.ready) { this.ready = true; this.onReady(); }
    return 'ready';
  }
}
