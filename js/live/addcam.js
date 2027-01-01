// Disha Live: "Add your camera". The parts with no screen in them: which YouTube channel or video a
// link means, whether a request is complete, and sending it to the server (tools/cameras/worker.js).

import { CONFIG } from '../config.js';

/**
 * A YouTube link, however it was copied: 'c:UC…' (a channel), 'h:@name' (a channel by its handle),
 * 'v:…' (a video), or null when it is none of these.
 */
export function youtubeRef(text) {
  const s = String(text || '').trim();
  if (/^@[\p{L}\p{M}\p{N}._-]{3,30}$/u.test(s)) return `h:${s}`;
  // (an app's "share" puts words around the link)
  const link = /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/\S+/i.exec(s)?.[0];
  if (!link) return null;
  let u;
  try { u = new URL(/^https?:/i.test(link) ? link : `https://${link}`); } catch { return null; }
  const [first = '', second = ''] = u.pathname.split('/').filter(Boolean);
  const video = u.hostname.toLowerCase() === 'youtu.be' ? first : first === 'watch' ? u.searchParams.get('v') : ['live', 'embed', 'shorts'].includes(first) ? second : null;
  if (video) return /^[\w-]{11}$/.test(video) ? `v:${video}` : null;
  if (first === 'channel') return /^UC[\w-]{22}$/.test(second) ? `c:${second}` : null;
  let handle;
  try { handle = decodeURIComponent(first); } catch { return null; }
  return /^@[\p{L}\p{M}\p{N}._-]{3,30}$/u.test(handle) ? `h:${handle}` : null;
}

export const SHOWS = ['road', 'market', 'nature', 'other'];

/** What still stands in the way of sending: 'link' | 'name' | 'spot' | 'owner', or null when nothing does. */
export function missing({ link, name, spot, owner }) {
  if (!youtubeRef(link)) return 'link';
  if (String(name || '').trim().length < 3) return 'name';
  if (!spot) return 'spot';
  return owner ? null : 'owner';
}

/** Sends a request. Resolves to the code that proves the channel is theirs; rejects with .why = 'busy' | 'off'. */
export async function sendCamera({ link, name, shows, spot }, fetchFn = (...a) => fetch(...a)) {
  const fail = (why) => Object.assign(new Error(why), { why });
  let res;
  // (as plain text: then the browser needs no extra question to the server first)
  try {
    res = await fetchFn(CONFIG.live.add, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, signal: AbortSignal.timeout?.(20000),
      body: JSON.stringify({ v: 1, yt: youtubeRef(link), name: name.trim().slice(0, 60), shows, lat: spot.lat, lon: spot.lon, owner: true }) });
  } catch { throw fail('off'); }
  if (!res.ok) throw fail(res.status === 429 ? 'busy' : 'off');
  const code = (await res.json().catch(() => null))?.code;
  if (!/^DISHA-[0-9A-F]{6}$/.test(code || '')) throw fail('off');
  return code;
}
