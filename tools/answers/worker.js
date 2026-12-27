// "Is this place here?": collects the answers of everyone who uses Disha. A Cloudflare Worker with a D1 database.
//
//   POST /answer    one answer: { v: 1, me, place, say, at, from }
//                     say: 'yes' | 'no' (closed, or never there) | 'moved' (it is at `at`) | '' (taken back)
//   GET  /tally/o0  how many said what, for the places whose id begins with o0 (to of, and ga to gz). Only of places that more
//                   than one phone spoke about. github.com/satyam8h/disha-live-data asks every 3 hours (answers/), judges
//                   what enough people agree on, and puts that in one small file for all phones; they never ask here.
//                   (The judging is not done here because the free plan gives a Worker 10 ms for each question.)
//   GET  /check     open it in a browser to see whether it works
//
// To set up your own (free): make a Worker with this code, make a D1 database, and bind it to the Worker under the
// name DB. The tables make themselves. Then put the Worker's address in js/config.js (places.answers).
//
// What is kept about a person: nothing that says who it was. `me` is a random number the app made up. That and the
// network address are only kept scrambled (hashed) together with a secret and the place, so even this database cannot
// tell that two answers about different places came from one phone. Nobody's location is sent; `at` is the spot on the
// map that someone marked for the place.

const SITE = 'https://satyam8h.github.io';
const PLACE = /^(o[0-9a-f]{32}|g[a-z]{1,2}\d{1,8})$/;
const PER_NETWORK = 200, PER_DAY = 15000; // answers a day: a whole village can share one network, and the free plan has its limits
const FARTHEST = 10000; // metres a place can be moved
const HOUR = 3600 * 1000, FRESH = 2.5 * HOUR; // a tally is counted again at most this often, whoever asks: reading has its limit too

const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status, headers: { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': SITE },
});
const isSpot = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] > 6 && p[0] < 37.6 && p[1] > 68 && p[1] < 97.6;
function metres([a, b], [c, d]) {
  const rad = Math.PI / 180, s = Math.sin(((c - a) * rad) / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(((d - b) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(s));
}
async function scramble(...parts) {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n')));
  return [...new Uint8Array(sum).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** One home or phone: with the long new addresses (IPv6) everyone has many, which begin alike. */
function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::'), a = head.split(':').filter(Boolean), b = tail.split(':').filter(Boolean);
  return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}

let ready = null; // the secret, once the tables are there
async function open(db) {
  if (ready) return ready;
  await db.batch([
    'CREATE TABLE IF NOT EXISTS answers (place TEXT, phone TEXT, network TEXT, say TEXT, lat REAL, lon REAL, flat REAL, flon REAL, at INTEGER, PRIMARY KEY (place, phone)) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS busy (day INTEGER, network TEXT, n INTEGER, PRIMARY KEY (day, network)) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS kept (name TEXT PRIMARY KEY, value TEXT, at INTEGER) WITHOUT ROWID',
  ].map((sql) => db.prepare(sql)));
  const fresh = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await db.prepare("INSERT OR IGNORE INTO kept VALUES ('secret', ?, 0)").bind(fresh).run();
  return (ready = (await db.prepare("SELECT value FROM kept WHERE name = 'secret'").first()).value);
}

async function answer(request, db, now) {
  if (request.headers.get('Origin') !== SITE) return reply('Forbidden', 403); // (browsers always say which site a POST comes from)
  const text = await request.text();
  let q = null;
  if (text.length < 1000) { try { q = JSON.parse(text); } catch { /* not JSON */ } }
  if (q?.v !== 1 || !/^[0-9a-f]{32}$/.test(q.me) || !PLACE.test(q.place) || !['yes', 'no', 'moved', ''].includes(q.say)) return reply('Bad request', 400);
  if (q.say === 'moved' && !(isSpot(q.at) && isSpot(q.from) && metres(q.at, q.from) <= FARTHEST)) return reply('Bad request', 400);

  const secret = await open(db), day = Math.floor(now / (24 * HOUR)), ip = network(request.headers.get('CF-Connecting-IP') || '');
  const here = await scramble(secret, day, ip); // (for counting: another one every day)
  const { results: busy } = await db.prepare("SELECT network, n FROM busy WHERE day = ? AND network IN (?, 'all')").bind(day, here).all();
  if (busy.some((b) => b.n >= (b.network === 'all' ? PER_DAY : PER_NETWORK))) return reply('Too many today', 429);

  const [phone, net] = await Promise.all([scramble(secret, q.place, q.me), scramble(secret, q.place, ip)]);
  const [lat, lon, flat, flon] = q.say === 'moved' ? [...q.at, ...q.from].map((x) => Math.round(x * 1e5) / 1e5) : [null, null, null, null];
  const count = db.prepare('INSERT INTO busy VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1');
  await db.batch([
    count.bind(day, here), count.bind(day, 'all'),
    q.say ? db.prepare('INSERT OR REPLACE INTO answers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(q.place, phone, net, q.say, lat, lon, flat, flon, now)
      : db.prepare('DELETE FROM answers WHERE place = ? AND phone = ?').bind(q.place, phone),
  ]);
  return reply({ ok: true });
}

/** { votes: [[place, say, networks, first, last]], spots: [[place, network, lat, lon, from lat, from lon]] }, put together by the database. */
async function tally(db, part, now) {
  await open(db);
  const kept = await db.prepare('SELECT value, at FROM kept WHERE name = ?').bind(part).first();
  if (kept && now - kept.at < FRESH) return kept.value;
  const from = part, to = part.slice(0, -1) + String.fromCharCode(part.charCodeAt(part.length - 1) + 1); // a stretch of the primary key
  const { text } = await db.prepare(`WITH mine AS (SELECT * FROM answers WHERE place >= ?1 AND place < ?2),
    some AS (SELECT * FROM mine WHERE place IN (SELECT place FROM mine GROUP BY place HAVING COUNT(*) > 1))
    SELECT json_object('v', 1, 'at', ?3,
      'votes', json((SELECT json_group_array(json_array(place, say, n, a, b)) FROM (SELECT place, say, COUNT(DISTINCT network) AS n, MIN(at) AS a, MAX(at) AS b FROM some GROUP BY place, say))),
      'spots', json((SELECT json_group_array(json_array(place, network, lat, lon, flat, flon)) FROM (SELECT * FROM some WHERE say = 'moved' ORDER BY place, at DESC)))) AS text`).bind(from, to, now).first();
  await db.batch([db.prepare('INSERT OR REPLACE INTO kept VALUES (?, ?, ?)').bind(part, text, now), db.prepare('DELETE FROM busy WHERE day < ?').bind(Math.floor(now / (24 * HOUR)))]);
  return text;
}

async function check(db) {
  await open(db);
  const { n, places } = await db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT place) AS places FROM answers').first();
  return reply(`Working. ${n} answers about ${places} places so far.`);
}

export default {
  async fetch(request, env, _ctx, now = Date.now()) {
    const { pathname } = new URL(request.url), what = `${request.method} ${pathname}`;
    if (!env.DB) return reply('Not working yet: this Worker has no database. Make a D1 database and bind it here under the name DB.', what === 'GET /check' ? 200 : 503);
    try {
      if (what === 'POST /answer') return await answer(request, env.DB, now);
      if (/^GET \/tally\/(o[0-9a-f]|g[a-z])$/.test(what)) return new Response(await tally(env.DB, pathname.slice(7), now), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      if (what === 'GET /check') return await check(env.DB);
    } catch (e) {
      ready = null;
      console.error(e);
      return reply(what === 'GET /check' ? `Not working: ${e.message}` : 'Not now', what === 'GET /check' ? 200 : 503);
    }
    return reply('Not found', 404);
  },
};
/** For tests. */
export function forget() { ready = null; }
