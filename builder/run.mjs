// Builds the Disha Live camera catalogue.
//
//   node builder/run.mjs
//
// Environment (all optional):
//   OUT_DIR        where the site is written (default _site)
//   CARRY_DIR      what is kept between builds: check results and the last good list of each
//                  source (default .carry; GitHub Actions keeps it with actions/cache)
//   FULL_CHECK=1   check every camera now instead of a sample (run by hand for a report)
//   CHECK_BUDGET   cameras checked per source per build (default 120)
//   ONLY           comma-separated source ids, to build just those
//   TFL_APP_KEY, ON511_KEY, YOUTUBE_API_KEY   provider keys, from GitHub secrets; never printed

import fs from 'node:fs';
import path from 'node:path';
import { getJSON, getText, request } from './lib/net.mjs';
import { normalize } from './lib/record.mjs';
import { dedupe } from './lib/dedupe.mjs';
import { pickForCheck, runChecks } from './lib/check.mjs';
import { buildTiles } from './lib/tiles.mjs';
import { buildReport } from './lib/report.mjs';
import { renderPage } from './lib/page.mjs';
import { SOURCES, REJECTED } from './sources.mjs';
import * as fintraffic from './adapters/fintraffic.mjs';
import * as tfl from './adapters/tfl.mjs';
import * as caltrans from './adapters/caltrans.mjs';
import * as hktd from './adapters/hktd.mjs';
import * as drivebc from './adapters/drivebc.mjs';
import * as on511 from './adapters/on511.mjs';
import * as youtube from './adapters/youtube.mjs';

export const ADAPTERS = { fintraffic, tfl, caltrans, hktd, drivebc, on511, youtube };

const KEEP_LIST_MS = 48 * 3600 * 1000;      // a failed source falls back to its last list this long
const KEEP_CHECK_MS = 14 * 24 * 3600 * 1000; // checks of cameras no longer listed are dropped after this

const readJSON = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const writeJSON = (f, obj, pretty = false) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj, null, pretty ? 2 : 0)); };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

export async function build(env = process.env) {
  const now = Date.now();
  const generated = new Date(now).toISOString();
  const buildId = generated.replace(/[-:TZ.]/g, '').slice(0, 12);
  const OUT = path.resolve(env.OUT_DIR || '_site');
  const CARRY = path.resolve(env.CARRY_DIR || '.carry');
  const FULL = /^(1|true|yes)$/i.test(env.FULL_CHECK || '');
  const BUDGET = Number(env.CHECK_BUDGET || 120);
  const ONLY = env.ONLY ? new Set(env.ONLY.split(',').map((s) => s.trim())) : null;

  const prevStatus = readJSON(path.join(CARRY, 'status.json'), {});
  const ctx = { getJSON, getText, request, env, now, log };

  const sources = [], all = [], invalid = [], skipped = [];
  const adapterChecks = {};
  for (const [id, mod] of Object.entries(ADAPTERS)) {
    if (ONLY && !ONLY.has(id)) continue;
    const t0 = Date.now();
    const r = { id, name: SOURCES[id].name, status: 'ok', rows: 0, published: 0, skipped: 0, invalid: 0 };
    let out = null;
    try {
      out = await mod.fetchCameras(ctx);
      writeJSON(path.join(CARRY, `list-${id}.json`), { at: now, out });
    } catch (e) {
      r.status = e.needsKey ? 'needs key' : 'failed';
      r.error = e.message;
      log(`${id}: ${r.status}: ${e.message}`);
      const last = !e.needsKey && readJSON(path.join(CARRY, `list-${id}.json`), null);
      if (last && now - last.at < KEEP_LIST_MS) {
        out = last.out;
        r.status = 'stale list';
        r.note = `the source did not answer; using its list from ${new Date(last.at).toISOString()}`;
      }
    }
    if (out) {
      r.rows = out.cameras.length + out.skipped.length;
      r.skipped = out.skipped.length;
      for (const raw of out.cameras) {
        const n = normalize(raw);
        if (n.error) { r.invalid++; invalid.push({ id: raw.id, src: id, why: n.error }); continue; }
        all.push(n.rec);
      }
      skipped.push(...out.skipped.map((s) => ({ ...s, src: id })));
      if (out.checks) Object.assign(adapterChecks, out.checks);
      if (out.errors?.length) r.warnings = out.errors;
      if (id === 'youtube' && !out.keyed) r.note = 'no YOUTUBE_API_KEY: streams are checked for existing and being embeddable only, not for being live';
    }
    r.ms = Date.now() - t0;
    sources.push(r);
    log(`${id}: ${r.status}, ${r.rows} rows, ${r.skipped} left out by the provider, ${r.invalid} invalid (${r.ms} ms)`);
  }

  const { kept, dupes } = dedupe(all);
  for (const s of sources) s.published = kept.filter((r) => r.src === s.id).length;
  log(`${kept.length} cameras after removing ${dupes.length} duplicates`);

  const toCheck = pickForCheck(kept, prevStatus, { budget: BUDGET, full: FULL });
  log(`checking ${toCheck.length} cameras${FULL ? ' (full check)' : ''}`);
  const fresh = await runChecks(toCheck, { now, log });

  const keptIds = new Set(kept.map((r) => r.id));
  const status = {};
  for (const [id, c] of Object.entries(prevStatus)) if (keptIds.has(id) || now - (c?.at || 0) < KEEP_CHECK_MS) status[id] = c;
  Object.assign(status, fresh, adapterChecks);
  writeJSON(path.join(CARRY, 'status.json'), status);

  // ---- the site ----
  fs.rmSync(path.join(OUT, 'v1'), { recursive: true, force: true });
  const { tiles, cells } = buildTiles(kept, status);
  for (const [key, list] of tiles) writeJSON(path.join(OUT, 'v1', 'tiles', `${key}.json`), { build: buildId, cell: key, cameras: list });
  const srcMeta = {};
  for (const s of sources) if (s.published) srcMeta[s.id] = { ...SOURCES[s.id], key: undefined };
  writeJSON(path.join(OUT, 'v1', 'index.json'), {
    version: 1, generated, build: buildId, cell: 4,
    total: kept.length, cells, sources: srcMeta,
    report: 'report.json',
  });
  writeJSON(path.join(OUT, 'v1', 'sources.json'), { generated, sources: SOURCES, rejected: REJECTED }, true);
  const report = buildReport({ generated, build: buildId, records: kept, status, sources, dupes, invalid, skipped, checkedNow: toCheck.length, full: FULL, budget: BUDGET });
  writeJSON(path.join(OUT, 'v1', 'report.json'), report, true);
  fs.writeFileSync(path.join(OUT, 'index.html'), renderPage(report));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  log(`wrote ${tiles.size} tiles to ${OUT}`);
  return { report, kept, status };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  build().then(({ report }) => {
    const t = report.totals;
    console.log(JSON.stringify({ uniqueCameras: t.uniqueCameras, verified: t.verified, untested: t.untested, failing: t.failing, stale: t.stale, countries: t.countries, sources: report.sources.map((s) => `${s.id}: ${s.status} ${s.published}`) }, null, 2));
  }).catch((e) => { console.error(e); process.exit(1); });
}
