// The relay for "On air now": a Cloudflare Worker that says which of Disha's YouTube streams are
// live at this moment. Asking YouTube needs a key, and a key in a public page could be read by
// anyone, so the page asks this relay, which has the key.
//
// To set it up (free): make a Worker named disha-onair with this code and add your YouTube Data API
// key to it as a secret named YOUTUBE_API_KEY. Open the Worker's address: it says if the key is there.
// Its address goes in js/config.js. Never put the key itself in a file.
//
// It asks only about the streams in Disha's own public list, so it is no use to anyone for anything
// else, and new streams need no change here. YouTube's free plan is 10,000 units a day. One look
// costs about 5 units, and about 20 more when the channels' lists are read again. Answers are kept
// for a while in the Worker's own memory (Cloudflare's shared cache does nothing on workers.dev).

const STREAMS = 'https://raw.githubusercontent.com/satyam8h/disha-live-data/main/sources/youtube.json';
const API = 'https://www.googleapis.com/youtube/v3/';
const MIN = 60 * 1000;
const KEEP = { streams: 60 * MIN, lists: 15 * MIN, answer: 3 * MIN, pause: 10 * MIN, stale: 15 * MIN };
const NEWEST = 10; // how many of a channel's newest streams to look at
const SOON = 24 * 60 * MIN;

const fresh = () => ({ streams: null, lists: null, answer: null, pausedUntil: 0, why: '' });
let kept = fresh();
export const forget = () => { kept = fresh(); };

const problem = (why) => Object.assign(new Error(why), { why });

async function ask(what, params, key) {
  const res = await fetch(`${API}${what}?${new URLSearchParams(params)}`, { headers: { 'X-goog-api-key': key } });
  if (res.ok) return res.json();
  if (res.status === 404) return null;
  const text = await res.text().catch(() => '');
  throw problem(/quota|rateLimit/i.test(text) ? 'limit' : res.status === 400 || res.status === 403 ? 'key' : 'youtube');
}

async function readStreams(now) {
  if (kept.streams && now - kept.streams.at < KEEP.streams) return kept.streams.list;
  try {
    const res = await fetch(STREAMS);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = (await res.json()).streams.filter((s) => s && s.id && /^UC[\w-]{22}$/.test(s.channel || ''));
    if (!list.length) throw new Error('empty');
    kept.streams = { at: now, list };
  } catch {
    if (!kept.streams) throw problem('list');
  }
  return kept.streams.list;
}

/** The newest streams of each channel, by channel. Every channel has a public list of them (UULV…). */
async function readLists(streams, key, now) {
  const channels = [...new Set(streams.filter((s) => !s.video).map((s) => s.channel))];
  if (kept.lists && now - kept.lists.at < KEEP.lists && channels.every((c) => c in kept.lists.by)) return kept.lists.by;
  const by = {};
  await Promise.all(channels.map(async (c) => {
    // a channel without that list still has the list of everything it put up (UU…)
    for (const kind of ['UULV', 'UU']) {
      const j = await ask('playlistItems', { part: 'contentDetails', playlistId: kind + c.slice(2), maxResults: NEWEST, fields: 'items/contentDetails/videoId' }, key);
      by[c] = (j?.items || []).map((i) => i.contentDetails.videoId);
      if (j) break;
    }
  }));
  kept.lists = { at: now, by };
  return by;
}

async function look(key, now) {
  const streams = await readStreams(now);
  const lists = await readLists(streams, key, now);
  const videosOf = (s) => (s.video ? [s.video] : lists[s.channel] || []);
  const ids = [...new Set(streams.flatMap(videosOf))];
  const found = new Map();
  const parts = [];
  for (let i = 0; i < ids.length; i += 50) parts.push(ids.slice(i, i + 50));
  await Promise.all(parts.map(async (part) => {
    const j = await ask('videos', {
      part: 'snippet,liveStreamingDetails', id: part.join(','), maxResults: 50,
      fields: 'items(id,snippet(channelId,liveBroadcastContent),liveStreamingDetails(actualStartTime,actualEndTime,scheduledStartTime))',
    }, key);
    for (const v of j?.items || []) found.set(v.id, v);
  }));
  return { at: now, streams: Object.fromEntries(streams.map((s) => [s.id, stateOf(videosOf(s).map((id) => found.get(id)), s.channel, now)])) };
}

/** What one stream is doing: { s: 'live', v, since } | { s: 'soon', next } | { s: 'off' } */
export function stateOf(videos, channel, now) {
  const own = videos.filter((v) => v && v.snippet?.channelId === channel);
  // "live" alone is not enough: a stream that never started also says it. It must have begun.
  const live = own.find((v) => v.snippet.liveBroadcastContent === 'live' && v.liveStreamingDetails?.actualStartTime && !v.liveStreamingDetails.actualEndTime);
  if (live) return { s: 'live', v: live.id, since: Date.parse(live.liveStreamingDetails.actualStartTime) };
  const next = own.filter((v) => v.snippet.liveBroadcastContent === 'upcoming')
    .map((v) => Date.parse(v.liveStreamingDetails?.scheduledStartTime))
    .filter((t) => t > now && t - now < SOON).sort((a, b) => a - b)[0];
  return next ? { s: 'soon', next } : { s: 'off' };
}

const say = (body, status = 200, maxAge = 0) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store', 'Access-Control-Allow-Origin': '*' },
});

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const key = (env.YOUTUBE_API_KEY || '').trim();
    if (request.method !== 'GET') return say({ error: 'Not found' }, 404);
    if (path === '/') return say({ relay: 'Disha On air now', key: key ? 'added' : 'missing: add a secret named YOUTUBE_API_KEY' });
    if (path !== '/onair') return say({ error: 'Not found' }, 404);
    if (!key) return say({ error: 'key' }, 503);

    const now = Date.now();
    const age = kept.answer ? now - kept.answer.at : Infinity;
    const answer = (a) => say(a, 200, Math.max(0, Math.round((KEEP.answer - (now - a.at)) / 1000)));
    if (age < KEEP.answer) return answer(kept.answer);
    if (now >= kept.pausedUntil) {
      try {
        kept.answer = await look(key, now);
        return answer(kept.answer);
      } catch (e) {
        kept.why = e.why || 'youtube';
        // asking again at once would only use up more of the limit
        if (kept.why === 'limit' || kept.why === 'key') kept.pausedUntil = now + KEEP.pause;
      }
    }
    // The last answer says when it was made, so the app can tell people. After a while it is no use.
    return age < KEEP.stale ? answer(kept.answer) : say({ error: kept.why }, 503);
  },
};
