// The coverage report: what is in the catalogue and how much of it was seen working.
// Every number is counted from this build's data; nothing is estimated.

import { SOURCES, REJECTED } from '../sources.mjs';

export const RECENT_MS = 48 * 3600 * 1000;

/** How long after its last new photo a camera counts as stale. */
export const staleAfter = (rec) => Math.max(3600, 3 * (rec.every || 600));

/**
 * One label per camera, by the best thing seen working within the last 48 hours:
 * live (a stream was live) > clip > photo > external (only an official page) > stale > failing > untested.
 */
export function classify(rec, check, now) {
  if (rec.kind === 'page') return 'external';
  if (!check || !check.at || now - check.at > RECENT_MS || check.ok == null) return 'untested';
  const v = rec.views[0] || {};
  if (v.hls || v.yt) {
    if (check.ok && check.live === true) return 'live';
    if (v.yt && check.ok && check.live == null) return 'untested'; // embeddable, but live not checked
    const p = check.photo;
    if (p && p.ok) return Number.isFinite(p.age) && p.age > staleAfter(rec) ? 'stale' : 'photo';
    if (check.ok && check.live === false) return 'stale';
    return 'failing';
  }
  if (!check.ok) return 'failing';
  if (Number.isFinite(check.age) && check.age > staleAfter(rec)) return 'stale';
  return v.vid ? 'clip' : 'photo';
}

export function buildReport({ generated, build, records, status, sources, dupes, invalid, skipped, checkedNow, full, budget }) {
  const now = Date.parse(generated);
  const cls = {}, bySrc = {};
  const countries = new Set();
  let views = 0, india = 0, liveCors = 0, liveWithPhoto = 0;
  for (const r of records) {
    const c = classify(r, status[r.id], now);
    cls[c] = (cls[c] || 0) + 1;
    const s = (bySrc[r.src] = bySrc[r.src] || { entries: 0, views: 0, kinds: {}, classes: {} });
    s.entries++;
    s.views += r.views.length;
    s.kinds[r.kind] = (s.kinds[r.kind] || 0) + 1;
    s.classes[c] = (s.classes[c] || 0) + 1;
    views += r.views.length;
    if (r.cc) countries.add(r.cc);
    if (r.cc === 'IN') india++;
    if (c === 'live') {
      if (status[r.id]?.cors) liveCors++;
      if (status[r.id]?.photo?.ok) liveWithPhoto++;
    }
  }
  const kinds = {};
  for (const r of records) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
  const providerOff = skipped.filter((s) => /^provider:/.test(s.why)).length;

  return {
    generated, build,
    definitions: {
      entries: 'Rows read from the providers that passed the checks on position, name and https media.',
      uniqueCameras: 'Entries left after removing the same camera listed twice (same id, same feed address, or same place and name in two sources). These are what the app shows.',
      views: 'Separate feeds: some camera sites have several (one per direction).',
      live: 'A video stream that answered as a live stream (playlist with video, no end marker, newest piece of video loads) when checked in the last 48 hours.',
      clip: 'A short recent video clip that loaded and was under an hour old (or under 3 update intervals) when checked in the last 48 hours. Not live video.',
      photo: 'A photo that loaded and was fresh by the same rule. Photos are never counted as live video.',
      external: 'Only an official page to open; nothing plays inside Disha.',
      stale: 'Loaded, but older than allowed, or a stream that had ended.',
      failing: 'Did not load when last checked.',
      untested: 'Not checked in the last 48 hours (checks are spread over builds), or a YouTube stream whose live state needs the API key.',
      providerOff: 'Cameras the provider itself marks as off, removed or out of service; left out of the app.',
    },
    totals: {
      providerRows: records.length + dupes.length + invalid.length + skipped.length,
      entries: records.length + dupes.length,
      duplicatesRemoved: dupes.length,
      uniqueCameras: records.length,
      views,
      byKind: kinds,
      verified: { live: cls.live || 0, liveAlsoPlayableWithHlsJs: liveCors, liveWithWorkingPhoto: liveWithPhoto, clip: cls.clip || 0, photo: cls.photo || 0 },
      externalOnly: cls.external || 0,
      stale: cls.stale || 0,
      failing: cls.failing || 0,
      untested: cls.untested || 0,
      providerOff,
      invalid: invalid.length,
      countries: [...countries].sort(),
      india,
    },
    checks: { thisBuild: checkedNow, fullCheck: !!full, perSourceBudget: full ? null : budget },
    sources: sources.map((s) => ({ ...s, ...(bySrc[s.id] || { entries: 0, views: 0, kinds: {}, classes: {} }), licence: SOURCES[s.id]?.licence, credit: SOURCES[s.id]?.credit })),
    rejected: REJECTED,
    samples: {
      invalid: invalid.slice(0, 20),
      duplicates: dupes.slice(0, 20),
      skipped: skipped.slice(0, 20),
    },
  };
}
