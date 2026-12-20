// Hong Kong: the Transport Department's traffic snapshots. Photos, a new one about every 2
// minutes. One XML list per build.

const LIST = 'https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e.toLowerCase()] ?? m;
});

export function parseList(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<image>([\s\S]*?)<\/image>/g)) {
    const rec = {};
    for (const f of m[1].matchAll(/<([a-z_]+)>([\s\S]*?)<\/\1>/gi)) rec[f[1].toLowerCase()] = decode(f[2].trim());
    out.push(rec);
  }
  return out;
}

export async function fetchCameras({ getText }) {
  const rows = parseList(await getText(LIST, { timeout: 60000 }));
  const cameras = [], skipped = [];
  const seen = new Set();
  for (const r of rows) {
    if (!/^[A-Z0-9]+$/i.test(r.key || '')) { skipped.push({ id: `hk:${r.key}`, why: 'bad key' }); continue; }
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    cameras.push({
      id: `hk:${r.key}`,
      src: 'hktd',
      name: String(r.description || '').replace(/\s*\[[A-Z0-9]+\]\s*$/i, ''),
      lat: Number(r.latitude), lon: Number(r.longitude),
      cc: 'HK',
      region: r.district || r.region || 'Hong Kong',
      cat: 'road',
      views: [{ img: r.url || `https://tdcctv.data.one.gov.hk/${r.key}.JPG` }],
      every: 120,
      prov: { on: true },
    });
  }
  return { cameras, skipped };
}
