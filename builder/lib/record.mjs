// The one shape every camera takes in the catalogue, whatever source it came from.
//
//   id      "<source prefix>:<the provider's own id>"
//   src     source key (see sources.mjs)
//   name    a readable place name
//   lat/lon WGS84, 5 decimals (about 1 m)
//   cc      ISO country code, region optional
//   cat     road | city | temple | nature | weather | other
//   kind    what the camera gives, best first: live (a video stream) | clip (a short recent video) |
//           photo (a still that the provider replaces now and then) | page (only an official page)
//   views   one or more feeds at the same spot: { label, img, vid, hls, yt: { v } | { c } }
//   about   a longer description from the provider, by: who runs a stream (YouTube channel)
//   every   seconds between the provider's new photos or clips, when the provider says
//   page    the provider's own page for this camera, if there is one
//   hours   when a scheduled stream is on, as the provider gives it (with tz)
//   dir     which way the camera looks, as a compass point (N, NE, ... NW), when the provider says
//   prov    what the provider itself reports: { on: bool, at: ms of its last update }
//
// Only https media is kept: the app is served over https and a browser blocks anything else.

export const KINDS = ['live', 'clip', 'photo', 'page'];
export const CATS = ['road', 'city', 'temple', 'nature', 'weather', 'other'];

const httpsUrl = (u) => {
  if (typeof u !== 'string' || !u) return '';
  try {
    const x = new URL(u.trim());
    return x.protocol === 'https:' ? x.toString() : '';
  } catch { return ''; }
};

const round5 = (n) => Math.round(n * 1e5) / 1e5;

const COMPASS = { n: 'N', north: 'N', ne: 'NE', northeast: 'NE', e: 'E', east: 'E', se: 'SE', southeast: 'SE', s: 'S', south: 'S', sw: 'SW', southwest: 'SW', w: 'W', west: 'W', nw: 'NW', northwest: 'NW' };

/** "North East", "Westbound", "w", "SB" -> a compass point (N, NE, ...), or '' when it is not one. */
export function compass(raw) {
  const s = String(raw || '').toLowerCase().replace(/[\s_-]+/g, '').replace(/bound$/, '');
  return COMPASS[s] || ({ nb: 'N', eb: 'E', sb: 'S', wb: 'W' })[s] || '';
}

export function cleanName(s, max = 120) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Returns { rec } or { error } with a short reason (kept in the report, never shown in the app). */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'not an object' };
  const id = String(raw.id || '').trim();
  if (!/^[a-z0-9]+:[\w.\-~:]+$/i.test(id) || id.length > 120) return { error: 'bad id' };
  const lat = Number(raw.lat), lon = Number(raw.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return { error: 'bad position' };
  if (Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01) return { error: 'position 0,0' };
  const name = cleanName(raw.name);
  if (!name) return { error: 'no name' };

  let insecure = 0;
  const views = [];
  for (const v of raw.views || []) {
    const view = { label: cleanName(v.label, 60) };
    for (const k of ['img', 'vid', 'hls']) {
      if (!v[k]) continue;
      const u = httpsUrl(v[k]);
      if (u) view[k] = u; else insecure++;
    }
    if (v.yt && (/^[\w-]{11}$/.test(v.yt.v || '') || /^UC[\w-]{22}$/.test(v.yt.c || ''))) view.yt = v.yt.v ? { v: v.yt.v } : { c: v.yt.c };
    if (view.img || view.vid || view.hls || view.yt) views.push(view);
  }
  const page = httpsUrl(raw.page);
  if (!views.length && !page) return { error: insecure ? 'only http media' : 'no media' };

  const has = (k) => views.some((v) => v[k]);
  const kind = has('hls') || has('yt') ? 'live' : has('vid') ? 'clip' : has('img') ? 'photo' : 'page';
  const rec = {
    id,
    src: raw.src,
    name,
    lat: round5(lat),
    lon: round5(lon),
    cc: String(raw.cc || '').toUpperCase().slice(0, 2),
    cat: CATS.includes(raw.cat) ? raw.cat : 'other',
    kind,
    views,
  };
  if (raw.region) rec.region = cleanName(raw.region, 60);
  if (raw.about) rec.about = cleanName(raw.about, 160);
  if (raw.by) rec.by = cleanName(raw.by, 80);
  if (Number.isFinite(raw.every) && raw.every > 0) rec.every = Math.round(raw.every);
  if (page) rec.page = page;
  if (raw.hours) rec.hours = cleanName(raw.hours, 40);
  if (raw.tz) rec.tz = String(raw.tz);
  if (raw.dir && compass(raw.dir)) rec.dir = compass(raw.dir);
  if (raw.prov && typeof raw.prov === 'object') {
    const prov = {};
    if (typeof raw.prov.on === 'boolean') prov.on = raw.prov.on;
    if (Number.isFinite(raw.prov.at)) prov.at = raw.prov.at;
    if (Object.keys(prov).length) rec.prov = prov;
  }
  return { rec };
}

/** The first media URL of a record, used to spot the same feed listed twice. */
export function mediaKey(rec) {
  const v = rec.views[0];
  if (!v) return rec.page || rec.id;
  return v.hls || v.vid || v.img || (v.yt ? `yt:${v.yt.v || v.yt.c}` : rec.page || rec.id);
}
