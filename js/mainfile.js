// The file with the main roads of India on this phone (offline/main-roads.bin): getting it, keeping it and
// deleting it. js/mainroads.js reads it. It is only fetched when someone asks for it.

import { Emitter } from './ui/dom.js';
import { getJSON, setJSON, removeKey } from './storage.js';

export const MAIN_STORE = 'roads-india';
const FILE = 'offline/main-roads.bin', TOWNS = 'offline/cities.json', NOTE = 'mainroads';
/** About how large the download is, in bytes. */
export const MAIN_BYTES = 9e6;
const SILENT_MS = 30000; // nothing arrives for this long: stop

export class MainFile extends Emitter {
  constructor({ caches = globalThis.caches, fetch = (...a) => globalThis.fetch(...a), base = globalThis.document?.baseURI || 'https://disha.invalid/' } = {}) {
    super();
    Object.assign(this, { caches, fetch, url: new URL(FILE, base).href, towns: new URL(TOWNS, base).href });
    this.saved = getJSON(NOTE, null); // { at, bytes }
    this.share = null;                // 0 to 1 while it is on its way
    this.why = '';                    // 'net' or 'full', when it could not be had
  }

  get there() { return !!this.saved; }
  get busy() { return this.share !== null; }

  /** Is it still there? A phone that is almost full may have deleted it. */
  async start() {
    if (!this.saved || !this.caches) return;
    const there = await this.caches.has(MAIN_STORE).then(async (y) => y && !!(await (await this.caches.open(MAIN_STORE)).match(this.url)), () => true);
    if (!there) { this.saved = null; removeKey(NOTE); this.emit('change'); }
  }

  /** Fetches it, or a newer one. The one that is there works until then. @returns did it work? */
  async get() {
    if (this.busy) return false;
    const stopper = (this.stopper = new AbortController());
    let timer = 0;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stopper.abort(), SILENT_MS); };
    this.share = 0; this.why = '';
    this.emit('change');
    try {
      alive();
      // (no-store: the service worker leaves it alone, see sw.js)
      const [res, towns] = await Promise.all([this.fetch(this.url, { cache: 'no-store', signal: stopper.signal }), this.fetch(this.towns, { signal: stopper.signal })]);
      if (!res.ok || !towns.ok) throw new Error(`HTTP ${res.status} ${towns.status}`);
      const all = +res.headers.get('content-length') || MAIN_BYTES, parts = [], reader = res.body.getReader();
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        parts.push(value); bytes += value.length;
        this.share = Math.min(0.99, bytes / all);
        this.emit('change');
      }
      const list = await towns.blob();
      clearTimeout(timer);
      try {
        const store = await this.caches.open(MAIN_STORE);
        await store.put(this.towns, new Response(list, { headers: { 'content-type': 'application/json' } }));
        await store.put(this.url, new Response(new Blob(parts)));
      } catch (e) { this.why = 'full'; throw e; }
      if (stopper.signal.aborted) { await this._drop(); return false; } // (deleted meanwhile)
      this.saved = { at: Date.now(), bytes };
      setJSON(NOTE, this.saved);
      return true;
    } catch (e) {
      if (!this.stopped) this.why ||= 'net';
      console.info('Main roads:', e?.message || e);
      return false;
    } finally {
      clearTimeout(timer);
      this.share = null; this.stopped = false;
      this.emit('change');
    }
  }

  cancel() { if (this.busy) { this.stopped = true; this.stopper.abort(); } }

  async remove() {
    this.cancel();
    await this._drop();
    this.emit('change');
  }

  async _drop() {
    this.saved = null; this.why = '';
    removeKey(NOTE);
    await this.caches?.delete(MAIN_STORE);
  }
}
