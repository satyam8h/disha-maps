// "Add a missing place": collects the places that people add in Disha, and lets the one who runs Disha look at each
// before everyone sees it. A Cloudflare Worker with a D1 database.
//
//   POST /add       { v: 1, me, id, name, kind, lat, lon }   a place, or the same one again with a correction
//                   { v: 1, me, id, gone: true }             taken back by the phone that added it
//   POST /mine      { v: 1, me } -> { p: { id: 'waiting' | 'live' | 'no' } }   what became of this phone's places
//   POST /report    { v: 1, me, id, why }                    something is wrong with a place that everyone sees
//   GET  /added     the places that were let through: { v: 1, built, p: [[id, lat, lon, tags]] }
//   GET  /check     open it in a browser to see whether it works
//   GET  /review    the review page (review.js). Only a phone that was let in with a one-time link can use it.
//
// To set up your own (free): make a Worker with worker.js, review.js and js/placerules.js, make a D1 database and bind it
// under the name DB, and set the variable SITES to the addresses the app runs at, with a comma between. The tables make
// themselves. For the first reviewer put the SHA-256 (hex) of a long random code in the table `codes` with a time it ends,
// and open /review#c=<the code> once: from then on that browser has a key of its own, and can make links for others.
//
// What is kept about a person: nothing that says who it was. `me` is a random number the app made up for this, kept only
// scrambled, so that everything from one phone can be taken out together. The network address is only used to count, and
// is scrambled another way every day. Nobody's location is sent: lat and lon are the pin that was put on the map.

import { addKind, ADD_ID, cleanName, nameTrouble, inIndia } from '../../js/placerules.js';
import { PAGE, CSP } from './review.js';

const DAY = 24 * 3600 * 1000;
const PER_PHONE = 40, PER_NETWORK = 150, PER_DAY = 3000; // a day. Many phones share one network in India, so that is not blocked for good, ever
const WAITING = 60; // places of one phone that nobody looked at yet
const LINK_ENDS = 24 * 3600 * 1000;
const WHY = ['gone', 'wrong', 'home', 'bad'];

const TEXT = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (body, status = 200, more = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { ...TEXT, ...(typeof body === 'string' ? {} : { 'Content-Type': 'application/json' }), ...more } });
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (text) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const scramble = async (...parts) => (await sha(parts.join('\n'))).slice(0, 24);
/** One home or phone: with the long new addresses (IPv6) everyone has many, which begin alike. */
function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::'), a = head.split(':').filter(Boolean), b = tail.split(':').filter(Boolean);
  return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}
async function body(request, most = 1500) {
  const text = await request.text();
  if (text.length > most) return null;
  try { const q = JSON.parse(text); return q && typeof q === 'object' && !Array.isArray(q) ? q : null; } catch { return null; }
}

let ready = null; // the secret, once the tables are there
async function open(db) {
  if (ready) return ready;
  await db.batch([
    // state: waiting | live | no (not let through, or taken out) | gone (taken back by the one who added it)
    'CREATE TABLE IF NOT EXISTS places (id TEXT PRIMARY KEY, who TEXT, name TEXT, kind TEXT, lat REAL, lon REAL, state TEXT, at INTEGER, decided INTEGER) WITHOUT ROWID',
    'CREATE INDEX IF NOT EXISTS by_state ON places (state, at)',
    'CREATE INDEX IF NOT EXISTS by_who ON places (who)',
    'CREATE INDEX IF NOT EXISTS by_lat ON places (lat)',
    'CREATE TABLE IF NOT EXISTS reports (place TEXT, who TEXT, why TEXT, at INTEGER, PRIMARY KEY (place, who)) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS blocked (who TEXT PRIMARY KEY, at INTEGER) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS busy (day INTEGER, who TEXT, n INTEGER, PRIMARY KEY (day, who)) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS reviewers (key TEXT PRIMARY KEY, at INTEGER) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, until INTEGER) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS kept (name TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID',
  ].map((sql) => db.prepare(sql)));
  await db.prepare("INSERT OR IGNORE INTO kept VALUES ('secret', ?)").bind(hex(crypto.getRandomValues(new Uint8Array(24)))).run();
  return (ready = (await db.prepare("SELECT value FROM kept WHERE name = 'secret'").first()).value);
}

// ---- what the app asks ----

async function fromApp(what, request, db, now) {
  const q = await body(request);
  if (q?.v !== 1 || !/^[0-9a-f]{32}$/.test(q.me)) return reply({ error: 'bad' }, 400);
  const secret = await open(db), who = await scramble(secret, 'phone', q.me);

  if (what === '/mine') {
    const { results } = await db.prepare("SELECT id, state FROM places WHERE who = ? AND state <> 'gone' LIMIT 500").bind(who).all();
    return reply({ v: 1, p: Object.fromEntries(results.map((r) => [r.id, r.state])) });
  }
  if (!ADD_ID.test(q.id)) return reply({ error: 'bad' }, 400);
  if (what === '/add' && q.gone === true) {
    const { results } = await db.prepare("UPDATE places SET state = 'gone', decided = ? WHERE id = ? AND who = ? AND state IN ('waiting', 'live') RETURNING id").bind(now, q.id, who).all();
    if (results.length) await publish(db, now);
    return reply({ ok: true });
  }

  const name = cleanName(q.name), kind = addKind(q.kind);
  if (what === '/add') {
    if (!kind || !inIndia(q.lat, q.lon)) return reply({ error: 'bad' }, 400);
    const trouble = nameTrouble(name);
    if (trouble) return reply({ error: 'name', why: trouble }, 400);
  } else if (!WHY.includes(q.why)) return reply({ error: 'bad' }, 400);

  const day = Math.floor(now / DAY), net = await scramble(secret, day, network(request.headers.get('CF-Connecting-IP') || ''));
  const [counts, mine, there] = await db.batch([
    db.prepare("SELECT who, n FROM busy WHERE day = ? AND who IN (?, ?, 'all')").bind(day, who, net),
    db.prepare("SELECT (SELECT COUNT(*) FROM blocked WHERE who = ?1) AS blocked, (SELECT COUNT(*) FROM places WHERE who = ?1 AND state = 'waiting') AS waiting").bind(who),
    db.prepare('SELECT who, state FROM places WHERE id = ?').bind(q.id),
  ]);
  const most = { [who]: PER_PHONE, [net]: PER_NETWORK, all: PER_DAY }, old = there.results[0];
  if (mine.results[0].blocked) return reply({ error: 'refused' }, 403);
  if (counts.results.some((b) => b.n >= most[b.who])) return reply({ error: 'many' }, 429);
  const count = ['all', net, who].map((x) => db.prepare('INSERT INTO busy VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1').bind(day, x));

  if (what === '/report') {
    if (old?.state !== 'live') return reply({ ok: true }); // (out already)
    await db.batch([...count, db.prepare('INSERT OR REPLACE INTO reports VALUES (?, ?, ?, ?)').bind(q.id, who, q.why, now)]);
    return reply({ ok: true });
  }
  if (old && (old.who !== who || !['waiting', 'gone'].includes(old.state))) return reply({ error: 'decided', state: old.who === who ? old.state : undefined }, 409);
  if (!old && mine.results[0].waiting >= WAITING) return reply({ error: 'many' }, 429);
  await db.batch([...count, db.prepare("INSERT OR REPLACE INTO places VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, NULL)").bind(q.id, who, name, kind.id, +q.lat.toFixed(5), +q.lon.toFixed(5), now)]);
  return reply({ ok: true });
}

/** The list for everyone is put together when something changes, not when somebody asks: asking then reads one row. */
async function publish(db, now) {
  const { results } = await db.prepare("SELECT id, lat, lon, name, kind FROM places WHERE state = 'live' ORDER BY id").all();
  const p = results.map((r) => [r.id, r.lat, r.lon, { name: r.name, ...addKind(r.kind)?.tags }]);
  await db.prepare("INSERT OR REPLACE INTO kept VALUES ('added', ?)").bind(JSON.stringify({ v: 1, built: new Date(now).toISOString(), p })).run();
}

// ---- what the review page asks ----

const LIST = `SELECT p.id, p.name, p.kind, p.lat, p.lon, p.state, p.at, substr(p.who, 1, 6) AS who,
  (SELECT COUNT(*) FROM places x WHERE x.who = p.who AND x.state = 'live') AS good, (SELECT COUNT(*) FROM places x WHERE x.who = p.who AND x.state = 'no') AS bad,
  (SELECT json_group_array(json_array(n.name, n.kind, n.state, n.lat, n.lon)) FROM (SELECT * FROM places n WHERE n.lat BETWEEN p.lat - 0.003 AND p.lat + 0.003 AND n.lon BETWEEN p.lon - 0.003 AND p.lon + 0.003 AND n.id <> p.id AND n.state IN ('waiting', 'live') LIMIT 6) n) AS near,
  (SELECT json_group_array(r.why) FROM reports r WHERE r.place = p.id) AS reports FROM places p`;

async function review(what, request, db, now) {
  await open(db);
  if (what === 'POST /review/in') { // a one-time link becomes a key that only this browser knows
    const q = await body(request);
    if (!q || !/^[\w-]{20,80}$/.test(q.code) || !/^[0-9a-f]{64}$/.test(q.key)) return reply({ error: 'bad' }, 400);
    const { results } = await db.prepare('DELETE FROM codes WHERE code = ? AND until > ? RETURNING code').bind(await sha(q.code), now).all();
    if (!results.length) return reply({ error: 'used' }, 403);
    await db.prepare('INSERT INTO reviewers VALUES (?, ?)').bind(await sha(q.key), now).run();
    return reply({ ok: true });
  }
  const key = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
  const me = key && await db.prepare('SELECT at FROM reviewers WHERE key = ?').bind(await sha(key)).first();
  if (!me) return reply({ error: 'who' }, 401);

  if (what === 'GET /review/list') {
    const [waiting, live, reported, counts] = await db.batch([
      db.prepare(`${LIST} WHERE p.state = 'waiting' ORDER BY p.at LIMIT 40`),
      db.prepare(`${LIST} WHERE p.state = 'live' ORDER BY p.decided DESC LIMIT 60`),
      db.prepare(`${LIST} WHERE p.state = 'live' AND p.id IN (SELECT place FROM reports) LIMIT 40`),
      db.prepare('SELECT state, COUNT(*) AS n FROM places GROUP BY state'),
    ]);
    const open_ = (r) => r.results.map((x) => ({ ...x, near: JSON.parse(x.near), reports: JSON.parse(x.reports) }));
    return reply({ v: 1, waiting: open_(waiting), live: open_(live), reported: open_(reported), counts: Object.fromEntries(counts.results.map((c) => [c.state, c.n])) });
  }
  if (what === 'POST /review/link') {
    const code = hex(crypto.getRandomValues(new Uint8Array(20)));
    await db.batch([db.prepare('DELETE FROM codes WHERE until <= ?').bind(now), db.prepare('INSERT INTO codes VALUES (?, ?)').bind(await sha(code), now + LINK_ENDS)]);
    return reply({ v: 1, code });
  }
  if (what !== 'POST /review/do') return reply('Not found', 404);

  const q = await body(request);
  if (!q || !ADD_ID.test(q.id)) return reply({ error: 'bad' }, 400);
  const place = await db.prepare('SELECT * FROM places WHERE id = ?').bind(q.id).first();
  if (!place || place.state === 'gone') return reply({ error: 'gone' }, 404);
  const forget = db.prepare('DELETE FROM reports WHERE place = ?').bind(q.id);
  const set = (state) => db.prepare('UPDATE places SET state = ?, decided = ? WHERE id = ?').bind(state, now, q.id);
  if (q.do === 'yes') {
    const name = cleanName(q.name ?? place.name), kind = addKind(q.kind ?? place.kind), trouble = nameTrouble(name);
    if (!kind) return reply({ error: 'bad' }, 400);
    if (trouble) return reply({ error: 'name', why: trouble }, 400);
    await db.batch([db.prepare("UPDATE places SET state = 'live', name = ?, kind = ?, decided = ? WHERE id = ?").bind(name, kind.id, now, q.id), forget]);
  } else if (q.do === 'no') await db.batch([set('no'), forget]);
  else if (q.do === 'wait') await db.batch([set('waiting')]); // undo
  else if (q.do === 'block') { // everything from this phone goes, and nothing more is taken from it
    await db.batch([db.prepare("DELETE FROM reports WHERE place IN (SELECT id FROM places WHERE who = ?)").bind(place.who),
      db.prepare("UPDATE places SET state = 'no', decided = ? WHERE who = ? AND state IN ('waiting', 'live')").bind(now, place.who), db.prepare('INSERT OR REPLACE INTO blocked VALUES (?, ?)').bind(place.who, now)]);
  } else return reply({ error: 'bad' }, 400);
  await publish(db, now);
  await db.prepare('DELETE FROM busy WHERE day < ?').bind(Math.floor(now / DAY)).run();
  return reply({ ok: true });
}

// ----

export default {
  async fetch(request, env, _ctx, now = Date.now()) {
    const { pathname } = new URL(request.url), what = `${request.method} ${pathname}`;
    if (what === 'GET /review') return new Response(PAGE(env.APP || ''), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex' } });
    if (!env.DB) return reply('Not working yet: this Worker has no database. Make a D1 database and bind it here under the name DB.', what === 'GET /check' ? 200 : 503);
    const from = request.headers.get('Origin'), known = (env.SITES || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = known.includes(from) ? { 'Access-Control-Allow-Origin': from, Vary: 'Origin' } : {};
    const withCors = (res) => { for (const [k, v] of Object.entries(cors)) res.headers.set(k, v); return res; };
    try {
      if (['POST /add', 'POST /mine', 'POST /report'].includes(what)) return cors.Vary ? withCors(await fromApp(pathname, request, env.DB, now)) : reply('Forbidden', 403); // (browsers always say which site a POST comes from)
      if (what === 'GET /added') {
        await open(env.DB);
        const text = (await env.DB.prepare("SELECT value FROM kept WHERE name = 'added'").first())?.value;
        return new Response(text || JSON.stringify({ v: 1, built: '', p: [] }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
      }
      if (pathname.startsWith('/review/')) return await review(what, request, env.DB, now);
      if (what === 'GET /check') {
        await open(env.DB);
        const { n, live } = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(state = 'live') AS live FROM places").first();
        return reply(`Working. ${n} places so far, ${live || 0} of them for everyone.`);
      }
    } catch (e) {
      ready = null;
      console.error(e);
      return withCors(reply(what === 'GET /check' ? `Not working: ${e.message}` : 'Not now', what === 'GET /check' ? 200 : 503));
    }
    return reply('Not found', 404);
  },
};
/** For tests. */
export function forget() { ready = null; }
