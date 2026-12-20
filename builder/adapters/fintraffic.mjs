// Finland: Fintraffic's road weather cameras (Digitraffic API). Photos, a new one about every
// 10 minutes. Two calls per build: the station list and the time of each camera's last photo.

const LIST = 'https://tie.digitraffic.fi/api/weathercam/v1/stations';
const DATA = 'https://tie.digitraffic.fi/api/weathercam/v1/stations/data';

const ROAD = { vt: 'Highway', kt: 'Main road', st: 'Road', mt: 'Road', tie: 'Road' };

/** "vt2_Karkkila_Korpi" -> "Karkkila Korpi, Highway 2"; other names just lose their underscores. */
export function roadName(raw) {
  const s = String(raw || '').trim();
  const m = /^(vt|kt|st|mt|tie)\s*_?(\d+)[_\s]+(.+)$/i.exec(s);
  if (!m) return s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const place = m[3].replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return `${place}, ${ROAD[m[1].toLowerCase()]} ${m[2]}`;
}

export async function fetchCameras({ getJSON }) {
  const [list, data] = await Promise.all([getJSON(LIST), getJSON(DATA).catch(() => null)]);
  const measured = new Map();
  for (const s of data?.stations || []) for (const p of s.presets || []) {
    const t = Date.parse(p.measuredTime || '');
    if (t) measured.set(p.id, t);
  }
  const out = [], skipped = [];
  for (const f of list.features || []) {
    const pr = f.properties || {};
    const [lon, lat] = f.geometry?.coordinates || [];
    if (pr.collectionStatus !== 'GATHERING') { skipped.push({ id: `fi:${pr.id}`, why: `provider: ${pr.collectionStatus || 'unknown'}` }); continue; }
    const presets = (pr.presets || []).filter((p) => p.inCollection && /^C\d+$/.test(p.id));
    if (!presets.length) { skipped.push({ id: `fi:${pr.id}`, why: 'provider: no cameras in use' }); continue; }
    const times = presets.map((p) => measured.get(p.id)).filter(Boolean);
    out.push({
      id: `fi:${pr.id}`,
      src: 'fintraffic',
      name: roadName(pr.name),
      lat, lon,
      cc: 'FI',
      cat: 'road',
      views: presets.map((p) => ({ img: `https://weathercam.digitraffic.fi/${p.id}.jpg` })),
      every: 600,
      prov: { on: true, ...(times.length ? { at: Math.max(...times) } : {}) },
    });
  }
  return { cameras: out, skipped };
}
