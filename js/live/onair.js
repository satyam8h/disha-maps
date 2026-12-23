// Disha Live: which of the Indian streams are on air at this moment. A small relay (tools/onair)
// asks YouTube, because that needs a key; Disha asks the relay only while that list is open.
//
// An answer is used for a few minutes. After that the app says nothing about what is live until it
// has a new one: an old "live" is worse than none.

import { CONFIG } from '../config.js';

export const OLD_MS = 15 * 60 * 1000; // an answer older than this is not used

const isVideo = (v) => typeof v === 'string' && /^[\w-]{11}$/.test(v);

/** The relay's answer, with anything odd in it left out; null if it is no answer at all. */
export function cleanAnswer(j) {
  if (!j || !Number.isFinite(j.at) || !j.streams || typeof j.streams !== 'object') return null;
  const streams = new Map();
  for (const [id, s] of Object.entries(j.streams)) {
    if (s?.s === 'live' && isVideo(s.v)) streams.set(id, { s: 'live', v: s.v, since: Number.isFinite(s.since) ? s.since : null });
    else if (s?.s === 'soon' && Number.isFinite(s.next)) streams.set(id, { s: 'soon', next: s.next });
    else if (s?.s === 'off') streams.set(id, { s: 'off' });
  }
  return { at: j.at, streams };
}

export class OnAir {
  constructor({ url = CONFIG.live.onair.url, every = CONFIG.live.onair.refreshMs, fetchFn, now = () => Date.now() } = {}) {
    this.url = url;
    this.every = every;
    this.fetch = fetchFn || ((...a) => fetch(...a));
    this.now = now;
    this.answer = null;
    this.failedAt = -Infinity; // when a try last failed
    this.asking = null;
  }

  /** The answer, while it is recent enough to go by. */
  get current() { return this.answer && this.now() - this.answer.at < OLD_MS ? this.answer : null; }
  get due() { return this.now() - Math.max(this.answer ? this.answer.at : -Infinity, this.failedAt) >= this.every; }

  /**
   * Asks the relay if it is time to; after a failed try, sooner only if the person asked for it.
   * Resolves to the answer to go by, or null; never rejects.
   */
  async check({ asked = false } = {}) {
    if (asked) this.failedAt = -Infinity;
    if (!this.due) return this.current;
    this.asking ||= (async () => {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 20000);
      try {
        const res = await this.fetch(this.url, { signal: stop.signal });
        const got = res.ok ? cleanAnswer(await res.json()) : null;
        if (!got) throw new Error(`On air: ${res.status}`);
        // a phone whose clock is wrong would otherwise call every answer old, or never ask again
        const behind = this.now() - got.at;
        if (behind < 0 || behind > OLD_MS) got.at = this.now();
        this.answer = got;
      } catch { this.failedAt = this.now(); } finally { clearTimeout(timer); this.asking = null; }
    })();
    await this.asking;
    return this.current;
  }
}

/**
 * The streams in the order to list them: live (the one that began last comes first, so a morning
 * aarti is not under the all-day streams), then those that start soon, then the rest.
 */
export function sortStreams(recs, answer) {
  const out = { live: [], soon: [], off: [], unknown: [] };
  for (const rec of recs) {
    const st = answer?.streams.get(rec.id) || { s: 'unknown' };
    out[st.s].push({ rec, st });
  }
  const byName = (a, b) => a.rec.name.localeCompare(b.rec.name);
  out.live.sort((a, b) => (b.st.since || 0) - (a.st.since || 0) || byName(a, b));
  out.soon.sort((a, b) => a.st.next - b.st.next || byName(a, b));
  out.off.sort(byName);
  out.unknown.sort(byName);
  return out;
}

/** The camera, set to open on the very video that is live, so the player need not look for it. */
export const onVideo = (rec, video) => ({ ...rec, views: [{ ...rec.views[0], yt: { v: video } }, ...rec.views.slice(1)] });
