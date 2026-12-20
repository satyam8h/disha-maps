// British Columbia: DriveBC highway cameras. Photos, usually a new one every few minutes (each
// camera reports its own average). The open-data listing points at an older address that no
// longer answers, so this reads the list from DriveBC's current public API, which serves the same
// Ministry cameras. One call per build.

const LIST = 'https://www.drivebc.ca/api/webcams/?format=json';

export function parseList(json) {
  const rows = Array.isArray(json) ? json : Array.isArray(json?.results) ? json.results : [];
  const cameras = [], skipped = [];
  for (const c of rows) {
    const id = `bc:${c.id}`;
    if (!Number.isInteger(c.id)) continue;
    if (c.should_appear === false) { skipped.push({ id, why: 'provider: hidden' }); continue; }
    if (c.is_on === false) { skipped.push({ id, why: 'provider: camera off' }); continue; }
    const [lon, lat] = c.location?.coordinates || [];
    const at = Date.parse(c.last_update_modified || '') || undefined;
    const hwy = c.highway_display || c.highway;
    cameras.push({
      id,
      src: 'drivebc',
      name: c.name_override || c.name,
      about: c.caption_override || c.caption || '',
      lat, lon,
      cc: 'CA',
      region: [c.region_name, hwy ? `Highway ${hwy}` : ''].filter(Boolean).join(' · ') || 'British Columbia',
      cat: 'road',
      views: [{ img: `https://www.drivebc.ca/images/${c.id}.jpg` }],
      every: Number.isFinite(c.update_period_mean) && c.update_period_mean > 0 ? c.update_period_mean : undefined,
      dir: c.orientation || '',
      prov: { on: !c.marked_stale, ...(at ? { at } : {}) },
    });
  }
  return { cameras, skipped };
}

export async function fetchCameras({ getJSON }) {
  return parseList(await getJSON(LIST, { timeout: 60000 }));
}
