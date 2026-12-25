// The worker that finds ways without internet. It reads the tiles of the saved maps, makes a road network of
// them once, and keeps that for the next question. js/phoneroutes.js talks to it.

import { RoadMaker, lonOf, latOf } from './roadnet.js';
import { applyRules, speedsAt, inIndia } from './roadrules.js';
import { weigh, spotsNear, findWay, otherWays } from './roadfind.js';
import { routeOf } from './roadsteps.js';
import { MainRoads, joined } from './mainroads.js';

const TILE = 'https://tiles.openfreemap.org/planet/14/'; // as keyOf() in offline.js
let net = null, netKey = '', making = null, weights = new Map(), rules = null, main = null;

const rulesOf = async (job) => (rules ||= await caches.match(job.rules).then((r) => r?.json()).catch(() => null));

/**
 * @param job { key, parts: [{ store, tiles: [x * 2^14 + y] }], rules: the address of offline/roads.json }, and for a
 * way over main roads: main: { store, url }, points: [{ lat, lon }], close: the saved tiles right around those points
 */
async function network(job) {
  if (netKey === job.key && net) return net;
  if (making?.key === job.key) return making.promise;
  const promise = job.main ? wide(job) : (async () => { forget(); return keep(job.key, await fromTiles(job)); })();
  making = { key: job.key, promise };
  try { return await promise; } finally { if (making?.promise === promise) making = null; }
}
const forget = () => { net = null; netKey = ''; weights = new Map(); }; // (two at once would be a lot of memory)
const keep = (key, made) => { net = made; netKey = key; return made; };

/** Every road of the saved tiles. */
async function fromTiles(job) {
  await rulesOf(job);
  const maker = new RoadMaker();
  for (const { store, tiles } of job.parts) {
    const cache = await caches.open(store);
    let next = 0;
    await Promise.all(Array.from({ length: 12 }, async () => {
      while (next < tiles.length) {
        const t = tiles[next++], x = Math.floor(t / 16384), y = t % 16384;
        const res = await cache.match(`${TILE}${x}/${y}.pbf`);
        if (!res) continue;
        try { maker.addTile(new Uint8Array(await res.arrayBuffer()), x, y); } catch (e) { console.warn('Roads: a tile that cannot be read', x, y, e); }
      }
    }));
  }
  const made = applyRules(maker.finish(), rules);
  const [x0, y0, x1, y1] = made.box, lon = lonOf((x0 + x1) / 2), lat = latOf((y0 + y1) / 2);
  made.speeds = made.E ? speedsAt(rules, lon, lat) : null;
  made.keepRight = !!made.E && !inIndia(rules, lon, lat);
  return made;
}

/** Every road close to the places, as far as it is saved, and the main roads of India between them. */
async function wide(job) {
  await rulesOf(job);
  if (main?.url !== job.main.url || main.at !== job.main.at) {
    const res = await (await caches.open(job.main.store)).match(job.main.url);
    if (!res) throw new Error('The main roads are gone');
    main = { url: job.main.url, at: job.main.at, roads: await MainRoads.open(await res.blob()) };
  }
  // On the way, a new route from somewhere else to the same place needs nothing more, mostly
  const need = main.roads.between(job.points, 1.1, 30000);
  if (net?.wide && net.source === main && job.close.every((t) => net.tiles.has(t)) && [...need].every((k) => net.blocks.has(k))) return net;
  forget();
  const blocks = main.roads.between(job.points), own = job.parts.length ? await fromTiles(job) : null, tiles = new Set(job.parts.flatMap((p) => p.tiles));
  const made = joined(own, tiles, await main.roads.read(blocks), await main.roads.names(), rules);
  return keep(job.key, Object.assign(made, { source: main, tiles, blocks }));
}

/** -> [{ coords, steps, distance, duration, flags, legs }], or an empty list if there is no way */
export function answer(roads, { waypoints, mode, options = {}, lang, alternatives = false, exclude = [] }, known = new Map()) {
  const key = `${mode}|${!!options.avoidTolls}|${!!options.avoidHighways}`;
  if (!known.has(key)) { if (known.size > 5) known.clear(); known.set(key, weigh(roads, { mode, options, speeds: roads.speeds })); }
  const w = known.get(key);
  const avoid = new Set(exclude.map((p) => roads.near(p.lon, p.lat, (e) => w.cost[e] < Infinity, 60)[0]?.e).filter((e) => e !== undefined));
  const began = Date.now(), legs = [], stops = waypoints.filter((p) => !p.through);
  let starts = spotsNear(roads, w, waypoints[0]), part = null, first = null;
  for (let i = 1; i < waypoints.length; i++) {
    const p = waypoints[i];
    let goals = spotsNear(roads, w, p, { strict: !!p.through }), way = findWay(roads, w, starts, goals, { avoid });
    if (!way && !p.through && !waypoints[i - 1].through) { // both on a part that hangs together with nothing else?
      starts = spotsNear(roads, w, waypoints[i - 1], { any: true }); goals = spotsNear(roads, w, p, { any: true });
      way = findWay(roads, w, starts, goals, { avoid });
    }
    if (!way) return [];
    if (waypoints.length === 2) first = { way, starts, goals };
    part = part ? { runs: [...part.runs, ...way.runs.slice(1)], from: part.from, to: way.to } : way;
    if (p.through) starts = [{ ...way.to, off: 0 }]; // on along the same road, without turning round
    else { legs.push(part); part = null; starts = spotsNear(roads, w, p); }
  }
  const ways = [legs];
  if (alternatives && first && Date.now() - began < 2500) for (const way of otherWays(roads, w, first.starts, first.goals, first.way, { avoid })) ways.push([way]);
  return ways.map((l) => {
    const r = routeOf(roads, w, l, stops, lang);
    if (roads.wide) Object.assign(r, { wide: true, gaps: [Math.round(l[0].from.d), Math.round(l[l.length - 1].to.d)] }); // metres from the places to the roads that are known
    return r;
  });
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data: { id, job, ask } }) => {
    try {
      const roads = await network(job);
      postMessage({ id, routes: ask ? answer(roads, ask, weights) : [] });
    } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
  };
}
