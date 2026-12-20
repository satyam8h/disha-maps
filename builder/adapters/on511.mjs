// Ontario: 511 cameras. The API asks for a developer key (free, from 511on.ca). Without the
// ON511_KEY secret the source is reported as needing a key and nothing is published from it.

import { HttpError } from '../lib/net.mjs';

const LIST = 'https://511on.ca/api/v2/get/cameras';

export function parseList(json) {
  const cameras = [], skipped = [];
  for (const c of Array.isArray(json) ? json : []) {
    const id = `on:${c.Id}`;
    const views = (c.Views || [{ Url: c.Url, Status: c.Status, Description: c.Name }])
      .filter((v) => v && v.Url && (!v.Status || /enabled/i.test(v.Status)))
      .map((v) => ({ img: v.Url, label: v.Description || '' }));
    if (!views.length) { skipped.push({ id, why: 'provider: no working view' }); continue; }
    cameras.push({
      id,
      src: 'on511',
      name: c.Location || c.Name || c.Roadway,
      lat: c.Latitude, lon: c.Longitude,
      cc: 'CA',
      region: c.Roadway || 'Ontario',
      cat: 'road',
      views,
      dir: c.Direction && !/^(none|unknown)$/i.test(c.Direction) ? c.Direction : '',
      prov: { on: true },
    });
  }
  return { cameras, skipped };
}

export async function fetchCameras({ getJSON, env }) {
  const key = env.ON511_KEY;
  if (!key) throw Object.assign(new Error('needs a free developer key from 511on.ca (secret ON511_KEY)'), { needsKey: true });
  try {
    return parseList(await getJSON(`${LIST}?format=json&lang=en&key=${encodeURIComponent(key)}`, { timeout: 60000 }));
  } catch (e) {
    if (e instanceof HttpError && [400, 401, 403].includes(e.status)) throw Object.assign(new Error(`key refused (HTTP ${e.status})`), { needsKey: true });
    throw e;
  }
}
