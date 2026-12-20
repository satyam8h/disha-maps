// The small page at the root of the data site: what this is, where the cameras come from, and
// the latest counts. Plain HTML, no scripts.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderPage(report) {
  const t = report.totals;
  const v = t.verified;
  const rows = report.sources.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.status)}${s.error ? `<br><small>${esc(s.error)}</small>` : ''}${s.note ? `<br><small>${esc(s.note)}</small>` : ''}</td><td>${s.published}</td><td>${s.classes?.live || 0}</td><td>${(s.classes?.clip || 0) + (s.classes?.photo || 0)}</td><td>${s.classes?.untested || 0}</td><td>${(s.classes?.failing || 0) + (s.classes?.stale || 0)}</td><td><small>${esc(s.licence)}</small></td></tr>`).join('\n');
  const rejected = report.rejected.map((r) => `<li><b>${esc(r.name)}</b>: ${esc(r.why)}</li>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Disha Live camera catalogue</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:980px;margin:0 auto;padding:20px;color:#1d1d1f}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f4f4f2}small{color:#666}.big{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0}
.big div{background:#f4f4f2;border-radius:10px;padding:10px 14px}.big b{display:block;font-size:22px}
</style></head><body>
<h1>Disha Live camera catalogue</h1>
<p>Public cameras that their owners publish for everyone to see (road agencies, official streams), listed for the
<a href="https://satyam8h.github.io/disha-maps/">Disha</a> map. Disha shows each camera from its owner's own server; nothing is copied,
relayed or recorded here. This list is rebuilt every 3 hours. Built ${esc(report.generated)}.</p>
<div class="big">
<div><b>${t.uniqueCameras}</b>cameras</div>
<div><b>${v.live}</b>live video seen working</div>
<div><b>${v.clip}</b>video clips seen working</div>
<div><b>${v.photo}</b>photos seen working</div>
<div><b>${t.untested}</b>not checked yet</div>
<div><b>${t.failing + t.stale}</b>not working or old</div>
<div><b>${t.countries.length}</b>countries</div>
</div>
<table><thead><tr><th>Source</th><th>Status</th><th>Cameras</th><th>Live</th><th>Clips and photos</th><th>Not checked</th><th>Not working</th><th>Licence</th></tr></thead>
<tbody>
${rows}
</tbody></table>
<p><small>"Seen working" means a check from the build server in the last 48 hours. Checks are spread over builds, so most cameras are checked within a day or two. A photo or a clip is never counted as live video.</small></p>
<h2>Left out on purpose</h2><ul>${rejected}</ul>
<p>Data files: <a href="v1/index.json">v1/index.json</a> · <a href="v1/report.json">v1/report.json</a> · <a href="v1/sources.json">v1/sources.json</a> ·
code: <a href="https://github.com/satyam8h/disha-live-data">github.com/satyam8h/disha-live-data</a>.
To report a camera that should not be here, <a href="https://github.com/satyam8h/disha-live-data/issues/new">open an issue</a>.</p>
</body></html>
`;
}
