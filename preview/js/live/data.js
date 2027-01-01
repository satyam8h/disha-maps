// Disha Live: the parts with no screen or network in them. Which 4° squares of the catalogue a
// map view needs, grouping cameras into bubbles, and the honest words for what a camera gives and
// when it was last seen working. The catalogue itself is built by github.com/satyam8h/disha-live-data.

import { t, tn } from '../i18n.js';
import { haversine } from '../geo.js';

export const CELL = 4;              // degrees per catalogue square
export const DETAIL_ZOOM = 6.5;     // below this the map shows counts per square, above it cameras
export const RECENT_S = 48 * 3600;  // a check older than this is not shown as "seen working"

export function cellKey(lon, lat) {
  const x = Math.min(Math.max(Math.floor((lon + 180) / CELL), 0), 360 / CELL - 1);
  const y = Math.min(Math.max(Math.floor((lat + 90) / CELL), 0), 180 / CELL - 1);
  return `${x}_${y}`;
}

/** The squares that cover a view [west, south, east, north], with a margin. */
export function cellsForBBox(bbox, margin = 0.2) {
  let [w, s, e, n] = bbox;
  if (![w, s, e, n].every(Number.isFinite)) return [];
  const dx = (e - w) * margin, dy = (n - s) * margin;
  w -= dx; e += dx; s -= dy; n += dy;
  if (e - w >= 360) { w = -180; e = 179.999; }
  s = Math.max(s, -89.999); n = Math.min(n, 89.999);
  const cols = 360 / CELL, rows = 180 / CELL;
  const keys = new Set();
  const x0 = Math.floor((w + 180) / CELL), x1 = Math.floor((e + 180) / CELL);
  const y0 = Math.max(0, Math.floor((s + 90) / CELL)), y1 = Math.min(rows - 1, Math.floor((n + 90) / CELL));
  for (let x = x0; x <= x1 && x - x0 < cols; x++) {
    for (let y = y0; y <= y1; y++) keys.add(`${((x % cols) + cols) % cols}_${y}`);
  }
  return [...keys];
}

/** A point's position in world pixels at a zoom (512-px tiles, as MapLibre). */
export function worldPx(lon, lat, zoom) {
  const size = 512 * 2 ** zoom;
  const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180);
  return { x: ((lon + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
}

/**
 * Group points into bubbles on a grid of `cellPx` screen pixels. The grid is laid on the world at
 * the zoom rounded down to a half step, so bubbles stay put while the map pans and only regroup
 * when the zoom changes enough. Points carry a weight `n` (1 for a camera; a count for a square).
 * Returns [{ key, lon, lat, n, items }].
 */
export function cluster(points, zoom, cellPx = 64) {
  const z = Math.floor(zoom * 2) / 2;
  const groups = new Map();
  for (const p of points) {
    const w = worldPx(p.lon, p.lat, z);
    const key = `${z}:${Math.floor(w.x / cellPx)}:${Math.floor(w.y / cellPx)}`;
    let g = groups.get(key);
    if (!g) { g = { key, sx: 0, sy: 0, n: 0, items: [] }; groups.set(key, g); }
    const n = p.n || 1;
    g.sx += p.lon * n; g.sy += p.lat * n; g.n += n;
    g.items.push(p);
  }
  return [...groups.values()].map((g) => ({ key: g.key, lon: g.sx / g.n, lat: g.sy / g.n, n: g.n, items: g.items }));
}

/** Short count for a bubble: 7, 86, 1.2k, 12k. */
export function shortCount(n) {
  if (n < 1000) return String(n);
  if (n < 10000) return `${(Math.round(n / 100) / 10).toString().replace(/\.0$/, '')}k`;
  return `${Math.round(n / 1000)}k`;
}

// ---------------------------------------------------------------------------------------------
// what a camera gives

/** A camera's feeds as the viewer plays them, best first. */
export function feedOf(view) {
  if (!view) return null;
  if (view.yt) return 'yt';
  if (view.hls) return 'hls';
  if (view.vid) return 'clip';
  if (view.img) return 'photo';
  return null;
}

/**
 * A stream that was down at Disha's last check while its photo loaded. Many road cameras list a
 * stream that is off for long stretches; such a camera opens on its photo and offers the video.
 */
export function streamDown(rec, now = Date.now()) {
  const c = rec.check;
  return !!(feedOf(rec.views?.[0]) === 'hls' && c && c.ok === false && c.photo && c.photo.ok && now / 1000 - c.at <= RECENT_S);
}

/** What the camera gives now, as far as Disha knows: a camera whose stream is down counts as a photo. */
export const effectiveKind = (rec, now = Date.now()) => (streamDown(rec, now) ? 'photo' : rec.kind);

export const isVideo = (rec) => { const k = effectiveKind(rec); return k === 'live' || k === 'clip'; };

/** What the camera gives, in a few words. Never says "live" for a photo or a clip. */
export function kindLabel(rec) {
  const f = feedOf(rec.views?.[0]);
  if (f === 'yt') return t('Live stream on YouTube');
  if (f === 'hls') return streamDown(rec) ? t('Photo (its video was down)') : t('Live video');
  if (f === 'clip') return t('Recent video clip');
  if (f === 'photo') return t('Photo');
  return t('Official page');
}

/** The same words from a saved camera's kind alone (saved cameras keep no feeds). */
export function kindWord(kind) {
  if (kind === 'live') return t('Live video');
  if (kind === 'clip') return t('Recent video clip');
  if (kind === 'photo') return t('Photo');
  return t('Official page');
}

/** Which way the camera looks, from the compass point the catalogue gives; null if it doesn't say. */
export function lookingText(dir) {
  switch (dir) {
    case 'N': return t('Looking north');
    case 'NE': return t('Looking northeast');
    case 'E': return t('Looking east');
    case 'SE': return t('Looking southeast');
    case 'S': return t('Looking south');
    case 'SW': return t('Looking southwest');
    case 'W': return t('Looking west');
    case 'NW': return t('Looking northwest');
    default: return null;
  }
}

/** "5 min", "2 h", "3 days" for a number of seconds. */
export function spanText(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s < 3540) return tn(Math.max(1, Math.round(s / 60)), '{n} min', '{n} min');
  if (s < 36 * 3600) return tn(Math.round(s / 3600), '{n} hour', '{n} hours');
  return tn(Math.round(s / 86400), '{n} day', '{n} days');
}

export function agoText(sec) {
  if (sec < 60) return t('just now');
  return t('{span} ago', { span: spanText(sec) });
}

/** How often the provider puts up a new photo or clip, or null when it doesn't say. */
export function cadenceText(rec) {
  const f = feedOf(rec.views?.[0]);
  if (f === 'yt' || f === 'hls') return null;
  if (!rec.every) return f === 'clip' ? t('The clip is replaced every few minutes') : null;
  const min = Math.max(1, Math.round(rec.every / 60));
  return f === 'clip'
    ? tn(min, 'A new clip about every {n} minute', 'A new clip about every {n} minutes')
    : tn(min, 'A new photo about every {n} minute', 'A new photo about every {n} minutes');
}

/** How long after its last new photo a camera counts as old (as the catalogue's report counts it). */
export const staleAfter = (rec) => Math.max(3600, 3 * (rec.every || 600));

/** What YouTube's player says about the stream on screen, or null while it says nothing useful. */
export function youtubeStatus(s) {
  switch (s) {
    case 'looking': return { tone: 'none', text: t('Looking for the live video…') };
    case 'live':
    case 'blocked': return { tone: 'ok', text: t('Live now') };
    case 'recording': return { tone: 'warn', text: t('Not live right now. This is the latest recording.') };
    case 'scheduled': return { tone: 'warn', text: t('Not live yet. The next stream is scheduled.') };
    case 'failed': return { tone: 'bad', text: t('YouTube couldn’t show this stream here.') };
    default: return null;
  }
}

/**
 * What Disha's own checks found, from the catalogue: { tone: ok | warn | bad | none, text }.
 * `now` is in ms. The text always says when the check was made.
 */
export function checkStatus(rec, now = Date.now()) {
  const c = rec.check;
  const f = feedOf(rec.views?.[0]);
  if (!c || !c.at || c.ok == null) {
    return { tone: 'none', text: f === 'yt' ? t('Not checked yet. YouTube shows whether it is live.') : t('Not checked by Disha yet') };
  }
  const ago = now / 1000 - c.at;
  if (ago > RECENT_S) return { tone: 'none', text: t('Last checked {ago}', { ago: agoText(ago) }) };
  if (f === 'yt') {
    if (c.ok && c.live === true) return { tone: 'ok', text: t('Was live when checked {ago}', { ago: agoText(ago) }) };
    if (c.ok && c.live === false) return { tone: 'warn', text: t('Was not live when checked {ago}', { ago: agoText(ago) }) };
    if (c.ok) return { tone: 'none', text: t('Can be shown here. YouTube shows whether it is live.') };
    return { tone: 'bad', text: t('Not available when checked {ago}', { ago: agoText(ago) }) };
  }
  if (f === 'hls') {
    if (c.ok && c.live) return { tone: 'ok', text: t('Video was live when checked {ago}', { ago: agoText(ago) }) };
    if (c.photo?.ok) return { tone: 'warn', text: t('Video was down when checked {ago}; the photo worked', { ago: agoText(ago) }) };
    return { tone: 'bad', text: t('Not working when checked {ago}', { ago: agoText(ago) }) };
  }
  if (!c.ok) return { tone: 'bad', text: t('Not working when checked {ago}', { ago: agoText(ago) }) };
  if (Number.isFinite(c.age) && c.age > staleAfter(rec)) {
    return { tone: 'warn', text: t('Working when checked {ago}, but the picture was {age} old', { ago: agoText(ago), age: spanText(c.age) }) };
  }
  return { tone: 'ok', text: t('Working when checked {ago}', { ago: agoText(ago) }) };
}

/** Whether to send a person to a camera at all: false when the last check found it broken. */
export const looksBroken = (rec, now = Date.now()) => checkStatus(rec, now).tone === 'bad';

/** The nearest cameras to a point, from a list, leaving out one id. */
export function nearest(records, lat, lon, n = 5, exceptId = null) {
  return records
    .filter((r) => r.id !== exceptId)
    .map((r) => ({ r, d: haversine(lat, lon, r.lat, r.lon) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n);
}

// ---------------------------------------------------------------------------------------------
// links

export function cameraLink(base, rec) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('cam', rec.id);
  u.searchParams.set('ll', `${rec.lat.toFixed(5)},${rec.lon.toFixed(5)}`);
  return u.toString();
}
