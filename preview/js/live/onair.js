// Disha Live: which of the Indian streams are on air at this moment. A small relay (tools/onair)
// asks YouTube, because that needs a key; Disha asks the relay only while a Live screen is open.
//
// The map shows only the streams that are live. While the relay can't be reached it goes by the last
// answer, for a few hours at most, so the cameras don't all vanish because of one failed try. The
// app never says "live now" from an answer older than a few minutes.

import { CONFIG } from '../config.js';
import { getJSON, setJSON } from '../storage.js';
import { feedOf, looksBroken } from './data.js';

export const OLD_MS = 15 * 60 * 1000;       // an answer older than this is not called "now"
export const LAST_MS = 3 * 3600 * 1000;     // the map goes by the last answer no longer than this
export const INDIA = [68, 6, 98, 37.5];     // where the streams are: west, south, east, north
const KEPT = 'live:onair';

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
  constructor({ url = CONFIG.live.onair.url, every = CONFIG.live.onair.refreshMs, fetchFn, now = () => Date.now(), keep = { get: () => getJSON(KEPT, null), set: (v) => setJSON(KEPT, v) } } = {}) {
    this.url = url;
    this.every = every;
    this.fetch = fetchFn || ((...a) => fetch(...a));
    this.now = now;
    this.keep = keep;
    this.answer = cleanAnswer(keep.get()); // the last one this phone got, perhaps long ago
    if (this.answer && this.answer.at > now()) this.answer = null; // the phone's clock was changed
    this.ended = new Map(); // id -> when YouTube's own player said the stream is not live
    this.failedAt = -Infinity; // when a try last failed
    this.asking = null;
  }

  /** The answer, while it is recent enough to go by. */
  get current() { return this.answer && this.now() - this.answer.at < OLD_MS ? this.answer : null; }
  /** The last answer, also when it is too old to say "live now" but still a fair guide to what to show. */
  get last() { return this.answer && this.now() - this.answer.at < LAST_MS ? this.answer : null; }

  /** The video a stream is live with, as far as Disha knows; null when it is not live or not known to be. */
  liveVideo(id) {
    const a = this.last;
    const st = a?.streams.get(id);
    return st?.s === 'live' && !(this.ended.get(id) >= a.at) ? st.v : null;
  }

  /** YouTube's player found the stream not live: it is off until the relay says otherwise. */
  notLive(id) { this.ended.set(id, this.now()); }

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
        this.keep.set({ at: got.at, streams: Object.fromEntries(got.streams) });
      } catch { this.failedAt = this.now(); } finally { clearTimeout(timer); this.asking = null; }
    })();
    await this.asking;
    return this.current;
  }
}

/**
 * Is this camera worth a tap now? A YouTube stream only while it is live; a camera that Disha can only
 * link to, never, since nothing says whether it is on; a photo, clip or road stream unless Disha's
 * last check found it broken. `always` lists the kinds of camera (rec.cat) to show whatever they do.
 */
export function showsNow(rec, air, always = CONFIG.live.alwaysShow) {
  if (always.includes(rec.cat)) return true;
  const f = feedOf(rec.views?.[0]);
  if (!f) return false;
  return f === 'yt' ? !!air.liveVideo(rec.id) : !looksBroken(rec);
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
