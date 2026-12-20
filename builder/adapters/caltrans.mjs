// California: Caltrans traffic cameras. Many have a live video stream (HLS) as well as a still
// that is replaced every few minutes. One list per Caltrans district (12 calls per build).

const DISTRICTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
export const listUrl = (d) => `https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${String(d).padStart(2, '0')}.json`;

const isUrl = (s) => typeof s === 'string' && /^https?:\/\//i.test(s.trim());

/** "I-110 : (196) Avenue 26 Off Ramp" -> "I-110: Avenue 26 Off Ramp" */
export function cleanName(s) {
  return String(s || '').replace(/\s*:\s*/, ': ').replace(/\(\d+\)\s*/g, '').replace(/\s+/g, ' ').trim();
}

/** A stable id from the camera's own file name, which does not change when the list is reordered. */
export function stableId(d, c) {
  const img = c.imageData?.static?.currentImageURL || '';
  const m = /\/([A-Za-z0-9_\-]+)\.jpe?g$/i.exec(img);
  if (m) return `ca:d${d}-${m[1].toLowerCase()}`;
  const v = /\/([A-Za-z0-9_\-]+)\.stream\//i.exec(c.imageData?.streamingVideoURL || '');
  if (v) return `ca:d${d}-${v[1].toLowerCase()}`;
  return `ca:d${d}-n${c.index}`;
}

export function parseDistrict(d, json) {
  const out = [], skipped = [];
  for (const row of json?.data || []) {
    const c = row.cctv;
    if (!c) continue;
    const loc = c.location || {};
    const id = stableId(d, c);
    if (String(c.inService).toLowerCase() !== 'true') { skipped.push({ id, why: 'provider: not in service' }); continue; }
    const img = c.imageData?.static?.currentImageURL;
    const hls = c.imageData?.streamingVideoURL;
    const mins = Number(c.imageData?.static?.currentImageUpdateFrequency);
    const stem = /\/([A-Za-z0-9_\-]+)\.jpe?g$/i.exec(img || '')?.[1];
    out.push({
      id,
      src: 'caltrans',
      name: cleanName(loc.locationName) || cleanName(c.imageData?.imageDescription),
      lat: Number(loc.latitude), lon: Number(loc.longitude),
      cc: 'US',
      region: [loc.nearbyPlace, loc.county].filter(Boolean)[0] || 'California',
      cat: 'road',
      views: [{ img: isUrl(img) ? img : '', hls: isUrl(hls) ? hls : '' }],
      every: Number.isFinite(mins) && mins > 0 ? mins * 60 : undefined,
      dir: loc.direction || '',
      page: stem ? `https://cwwp2.dot.ca.gov/vm/loc/d${d}/${stem.toLowerCase()}.htm` : '',
      prov: { on: true },
    });
  }
  return { cameras: out, skipped };
}

export async function fetchCameras({ getJSON, log }) {
  const cameras = [], skipped = [], errors = [];
  for (const d of DISTRICTS) {
    try {
      const r = parseDistrict(d, await getJSON(listUrl(d), { timeout: 60000 }));
      cameras.push(...r.cameras);
      skipped.push(...r.skipped);
    } catch (e) {
      errors.push(`district ${d}: ${e.message}`);
      log(`caltrans district ${d}: ${e.message}`);
    }
  }
  if (!cameras.length && errors.length) throw new Error(errors.join('; '));
  return { cameras, skipped, errors };
}
