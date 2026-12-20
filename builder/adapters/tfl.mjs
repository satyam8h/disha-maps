// London: Transport for London's JamCams. Each camera has a still and a short recent video clip,
// both replaced every few minutes. One call per build. An app key is optional (free, from
// api-portal.tfl.gov.uk); without one, TfL's anonymous limit applies, which one call never reaches.

const LIST = 'https://api.tfl.gov.uk/Place/Type/JamCam';

export async function fetchCameras({ getJSON, env }) {
  const key = env.TFL_APP_KEY;
  const url = key ? `${LIST}?app_key=${encodeURIComponent(key)}` : LIST;
  const list = await getJSON(url, { timeout: 60000 });
  const out = [], skipped = [];
  for (const p of Array.isArray(list) ? list : []) {
    const props = {};
    for (const a of p.additionalProperties || []) props[a.key] = a;
    const id = `tfl:${p.id}`;
    const available = String(props.available?.value).toLowerCase() === 'true';
    if (!available) { skipped.push({ id, why: 'provider: not available' }); continue; }
    const img = props.imageUrl?.value, vid = props.videoUrl?.value;
    const at = Date.parse(props.available?.modified || '') || undefined;
    out.push({
      id,
      src: 'tfl',
      name: p.commonName,
      lat: p.lat, lon: p.lon,
      cc: 'GB',
      region: 'London',
      cat: 'road',
      views: [{ img, vid }],
      dir: props.view?.value || '',
      prov: { on: true, ...(at ? { at } : {}) },
    });
  }
  return { cameras: out, skipped };
}
