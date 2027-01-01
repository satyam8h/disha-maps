// Live traffic: loads the coloured road pictures (TomTom, through the relay in tools/traffic).
//
// The map asks for them under an address of our own, 'disha-traffic://', so they pass through here.
// Loaded the normal way, the engine would ask again for every picture each minute, also while
// nobody is looking, and would keep on asking after the day's free limit is used up.

const REFUSED_MOST = 6;             // refusals in a row before we stop asking
const PAUSE_MS = 15 * 60 * 1000;    // how long we then leave the service alone

export const TRAFFIC_SCHEME = 'disha-traffic';
export const TRAFFIC_TILES = `${TRAFFIC_SCHEME}://{z}/{x}/{y}`;

export class TrafficFeed {
  /**
   * @param tiles   the real address, with {z}, {x} and {y}
   * @param onStop  called once when the service keeps refusing; its argument says if a limit is the reason
   */
  constructor({ tiles, onStop = () => {}, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now() }) {
    Object.assign(this, { tiles, onStop, fetch, now });
    this.refused = 0;
    this.until = 0;
    this.load = this.load.bind(this);
  }

  /** Are we leaving the service alone for now? */
  get paused() { return this.now() < this.until; }

  /** For MapLibre's addProtocol(). Without expiry in the answer, the engine sets no timers of its own. */
  async load({ url }, stopper) {
    if (this.paused) throw new Error('Traffic is paused');
    const [z, x, y] = url.slice(TRAFFIC_SCHEME.length + 3).split('/');
    const res = await this.fetch(this.tiles.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal: stopper?.signal });
    if (!res.ok) {
      if (++this.refused >= REFUSED_MOST && !this.paused) {
        this.until = this.now() + PAUSE_MS;
        this.refused = 0;
        this.onStop(res.status === 429);
      }
      throw Object.assign(new Error(`Traffic: ${res.status}`), { status: res.status });
    }
    const data = await res.arrayBuffer();
    this.refused = 0;
    return { data };
  }
}

/**
 * Says when to load the traffic afresh: every so often while it is on and Disha is on screen, and at
 * once when it is turned on or looked at again after longer than that.
 */
export class TrafficClock {
  constructor(refresh, every, { now = () => Date.now(), hidden = () => document.hidden } = {}) {
    Object.assign(this, { refresh, every, now, hidden });
    this.on = false;
    this.last = -Infinity;
    this.timer = 0;
  }

  set(on) {
    if (on === this.on) return;
    this.on = on;
    clearInterval(this.timer);
    if (!on) return;
    this.timer = setInterval(() => this.check(), Math.min(this.every, 10000));
    // The first time, the map loads everything new by itself. Asking as well would load it twice.
    if (this.last === -Infinity) this.last = this.now(); else this.check();
  }

  check() {
    if (!this.on || this.hidden() || this.now() - this.last < this.every) return;
    this.last = this.now();
    this.refresh();
  }
}
