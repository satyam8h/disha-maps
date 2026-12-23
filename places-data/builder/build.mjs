// node builder/build.mjs <places.geojsonseq> <out folder>
// Environment: KINDS (path to Disha's js/kinds.js), OSM_DATE (how old the map data is),
// PREVIOUS (address or file of the last published index.json, optional).

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { matcher, readPlace, keepTags, cut, Cover, BASE, MAX_LEVEL } from './lib.mjs';

export async function build(input, out, { categories, osmDate = '', previous = null, least = 0 }) {
  const cats = categories.map((c) => ({ id: c.id, tests: c.sel.map(matcher), places: new Map() }));
  const cover = new Cover();
  const all = new Set();
  let lines = 0;
  for await (const line of readline.createInterface({ input: fs.createReadStream(input), crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    lines++;
    const p = readPlace(line);
    if (!p) continue;
    let kept = null;
    for (const c of cats) {
      if (c.places.has(p[0]) || !c.tests.some((t) => t(p[3]))) continue; // a closed line comes as an area too
      kept ||= [p[0], p[1], p[2], keepTags(p[3])];
      c.places.set(p[0], kept);
    }
    if (kept) { cover.add(p[2], p[1]); all.add(p[0]); }
  }

  const counts = Object.fromEntries(cats.map((c) => [c.id, c.places.size]));
  // A broken download must not replace good data.
  const empty = cats.filter((c) => !c.places.size).map((c) => c.id);
  if (least && empty.length) throw new Error(`Nothing found for ${empty.join(', ')}`);
  if (all.size < least) throw new Error(`Only ${all.size} places, expected at least ${least}`);
  if (previous?.places && all.size < previous.places * 0.8) throw new Error(`Only ${all.size} places, the last build had ${previous.places}`);

  const leaves = {};
  let files = 0, bytes = 0, largest = 0;
  for (const c of cats) {
    const dir = path.join(out, c.id);
    fs.mkdirSync(dir, { recursive: true });
    const squares = cut([...c.places.values()]);
    for (const [key, p] of squares) {
      const body = JSON.stringify({ p });
      fs.writeFileSync(path.join(dir, `${key}.json`), body);
      files++; bytes += body.length; largest = Math.max(largest, body.length);
    }
    leaves[c.id] = [...squares.keys()].join(' ');
  }
  const index = {
    v: 1, built: new Date().toISOString(), osm: osmDate, places: all.size, counts,
    credit: '© OpenStreetMap contributors', licence: 'ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/',
    grid: { base: BASE, levels: MAX_LEVEL }, cover, leaves,
  };
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index));
  return { lines, places: all.size, counts, files, bytes, largest, indexBytes: fs.statSync(path.join(out, 'index.json')).size };
}

async function readPrevious(from) {
  if (!from) return null;
  try { return from.startsWith('http') ? await (await fetch(from)).json() : JSON.parse(fs.readFileSync(from, 'utf8')); }
  catch { return null; } // the first build has none
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { CATEGORIES } = await import(pathToFileURL(path.resolve(process.env.KINDS)).href);
  const report = await build(process.argv[2], process.argv[3], { categories: CATEGORIES, osmDate: process.env.OSM_DATE, previous: await readPrevious(process.env.PREVIOUS), least: 200000 });
  console.log(JSON.stringify(report, null, 1));
  fs.writeFileSync(path.join(process.argv[3], 'report.json'), JSON.stringify(report, null, 1));
}
