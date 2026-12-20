// Official live streams on YouTube, picked by hand in sources/youtube.json. Each entry names the
// official page that shows the same stream, so anyone can see why it counts as official.
//
// Checks: with the YOUTUBE_API_KEY secret (free, 1 quota unit per 50 videos) each video is
// checked for being live, embeddable and still on the expected channel. Without a key, YouTube's
// public oEmbed answer shows only that the video exists and may be embedded, so the entry stays
// "not checked" for being live. Channel-only entries (no fixed video) are never claimed as live.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIST_FILE = path.join(HERE, '..', '..', 'sources', 'youtube.json');

export function readList(file = LIST_FILE) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(list) ? list : list.streams || [];
}

function base(e) {
  return {
    id: e.id,
    src: 'youtube',
    name: e.name,
    about: e.about || '',
    by: e.channelName,
    lat: e.lat, lon: e.lon,
    cc: e.cc,
    region: e.region || '',
    cat: e.cat || 'other',
    views: [{ yt: e.video ? { v: e.video } : { c: e.channel } }],
    page: e.official,
    hours: e.hours || '',
    tz: e.tz || '',
    prov: { on: true },
  };
}

async function withKey(entries, key, getJSON, now) {
  const ids = entries.filter((e) => e.video).map((e) => e.video);
  const found = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50).join(',');
    const j = await getJSON(`https://www.googleapis.com/youtube/v3/videos?part=snippet,status,liveStreamingDetails&id=${batch}&key=${encodeURIComponent(key)}`);
    for (const it of j.items || []) found.set(it.id, it);
  }
  return entries.map((e) => {
    const rec = base(e);
    if (!e.video) return { rec, check: { at: now, ok: null, live: null, why: 'channel stream: not checked' } };
    const it = found.get(e.video);
    if (!it) return { rec, check: { at: now, ok: false, live: false, why: 'video not found or private' } };
    if (it.snippet?.channelId !== e.channel) return { rec, check: { at: now, ok: false, live: false, why: 'video is on a different channel now' } };
    if (it.status?.embeddable === false) return { rec, check: { at: now, ok: false, live: false, why: 'embedding turned off by the channel' } };
    const live = it.snippet?.liveBroadcastContent === 'live';
    return { rec, check: { at: now, ok: true, live, why: live ? '' : `not live now (${it.snippet?.liveBroadcastContent || 'none'})` } };
  });
}

async function withoutKey(entries, request, now) {
  const out = [];
  for (const e of entries) {
    const rec = base(e);
    if (!e.video) { out.push({ rec, check: { at: now, ok: null, live: null, why: 'channel stream: not checked' } }); continue; }
    let check;
    try {
      const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${e.video}`)}`;
      const r = await request(url, { timeout: 15000 });
      try {
        if (r.res.status === 200) check = { at: now, ok: true, live: null, why: 'embeddable; live not checked (no API key)' };
        else if (r.res.status === 401) check = { at: now, ok: false, live: false, why: 'embedding turned off by the channel' };
        else if (r.res.status === 404 || r.res.status === 400) check = { at: now, ok: false, live: false, why: 'video not found or private' };
        else check = { at: now, ok: null, live: null, why: `oEmbed HTTP ${r.res.status}` };
        try { await r.res.body?.cancel(); } catch { /* nothing to cancel */ }
      } finally { r.done(); }
    } catch (err) { check = { at: now, ok: null, live: null, why: `oEmbed: ${err.message}` }; }
    out.push({ rec, check });
  }
  return out;
}

export async function fetchCameras({ getJSON, request, env, now }) {
  const entries = readList();
  const key = env.YOUTUBE_API_KEY;
  const rows = key ? await withKey(entries, key, getJSON, now) : await withoutKey(entries, request, now);
  return { cameras: rows.map((r) => r.rec), checks: Object.fromEntries(rows.map((r) => [r.rec.id, r.check])), skipped: [], keyed: !!key };
}
