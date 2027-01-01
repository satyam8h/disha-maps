// "Add your camera": collects the cameras that owners offer for Disha Live. A Cloudflare Worker with a D1 database.
//
//   POST /add    one camera: { v: 1, yt, name, shows, lat, lon, owner: true }   ->  { code }
//                  yt: 'c:UC…' (channel) | 'h:@name' (channel by handle) | 'v:…' (video)
//   GET  /check  open it in a browser to see whether it works, and how many cameras wait
//
// Nothing goes on the map from here. The cameras wait in the table `cameras`, which only the owner of the
// Cloudflare account can read (D1 > the database > Console: SELECT * FROM cameras WHERE state = 'new'). For each one:
//   1. Open the channel. The code must be in its description: only the channel's owner can put it there.
//   2. Watch it: really live, a public place, not into homes or shops.
//   3. Good: add it to sources/youtube.json in github.com/satyam8h/disha-live-data, and set its state to 'yes'. Else 'no'.
//
// To set up your own (free): make a Worker with this code, make a D1 database, and bind it to the Worker under the
// name DB. The tables make themselves. Then put the Worker's address in js/config.js (live.add).
//
// What is kept about a person: nothing but what they typed. The network address is only kept scrambled, for counting,
// under another name every day.

const SITE = 'https://satyam8h.github.io';
const REF = /^(c:UC[\w-]{22}|v:[\w-]{11}|h:@[\p{L}\p{M}\p{N}._-]{3,30})$/u;
const PER_NETWORK = 5, PER_DAY = 200; // cameras a day
const DAY = 24 * 3600 * 1000;

const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status, headers: { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': SITE },
});
async function scramble(...parts) {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n')));
  return [...new Uint8Array(sum).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** One home or phone: with the long new addresses (IPv6) everyone has many, which begin alike. */
const network = (ip) => (ip.includes(':') ? ip.split('::')[0].split(':').slice(0, 4).join(':') : ip);
const isText = (s) => typeof s === 'string' && s.trim().length >= 3 && s.length <= 60 && !/[\p{Cc}<>]/u.test(s);

let ready = null; // the secret, once the tables are there
async function open(db) {
  if (ready) return ready;
  await db.batch([
    "CREATE TABLE IF NOT EXISTS cameras (yt TEXT, name TEXT, shows TEXT, lat REAL, lon REAL, code TEXT, at INTEGER, state TEXT DEFAULT 'new', PRIMARY KEY (yt, name)) WITHOUT ROWID",
    'CREATE TABLE IF NOT EXISTS busy (day INTEGER, network TEXT, n INTEGER, PRIMARY KEY (day, network)) WITHOUT ROWID',
    'CREATE TABLE IF NOT EXISTS kept (name TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID',
  ].map((sql) => db.prepare(sql)));
  const fresh = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await db.prepare("INSERT OR IGNORE INTO kept VALUES ('secret', ?)").bind(fresh).run();
  return (ready = (await db.prepare("SELECT value FROM kept WHERE name = 'secret'").first()).value);
}

async function add(request, db, now) {
  if (request.headers.get('Origin') !== SITE) return reply('Forbidden', 403); // (browsers always say which site a POST comes from)
  const text = await request.text();
  let q = null;
  if (text.length < 1000) { try { q = JSON.parse(text); } catch { /* not JSON */ } }
  const spot = Number.isFinite(q?.lat) && Number.isFinite(q?.lon) && Math.abs(q.lat) <= 85 && Math.abs(q.lon) <= 180;
  if (q?.v !== 1 || q.owner !== true || typeof q.yt !== 'string' || !REF.test(q.yt) || !isText(q.name) || !['road', 'market', 'nature', 'other'].includes(q.shows) || !spot) return reply('Bad request', 400);

  const secret = await open(db), day = Math.floor(now / DAY);
  const here = await scramble(secret, day, network(request.headers.get('CF-Connecting-IP') || ''));
  const { results: busy } = await db.prepare("SELECT network, n FROM busy WHERE day = ? AND network IN (?, 'all')").bind(day, here).all();
  if (busy.some((b) => b.n >= (b.network === 'all' ? PER_DAY : PER_NETWORK))) return reply('Too many today', 429);

  const code = `DISHA-${(await scramble(secret, 'code', q.yt)).slice(0, 6).toUpperCase()}`; // always the same for one channel
  const count = db.prepare('INSERT INTO busy VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1');
  const round = (x) => Math.round(x * 1e5) / 1e5;
  await db.batch([
    db.prepare('DELETE FROM busy WHERE day < ?').bind(day), count.bind(day, here), count.bind(day, 'all'),
    // (sent again before anyone looked: the newest counts; one that was judged stays as it was judged)
    db.prepare("INSERT INTO cameras (yt, name, shows, lat, lon, code, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET shows = excluded.shows, lat = excluded.lat, lon = excluded.lon, at = excluded.at WHERE state = 'new'")
      .bind(q.yt, q.name.trim(), q.shows, round(q.lat), round(q.lon), code, now),
  ]);
  return reply({ code });
}

export default {
  async fetch(request, env, _ctx, now = Date.now()) {
    const what = `${request.method} ${new URL(request.url).pathname}`;
    if (!env.DB) return reply('Not working yet: this Worker has no database. Make a D1 database and bind it here under the name DB.', what === 'GET /check' ? 200 : 503);
    try {
      if (what === 'POST /add') return await add(request, env.DB, now);
      if (what === 'GET /check') { await open(env.DB); return reply(`Working. ${(await env.DB.prepare("SELECT COUNT(*) AS n FROM cameras WHERE state = 'new'").first()).n} cameras wait.`); }
    } catch (e) {
      ready = null;
      console.error(e);
      return reply('Not now', 503);
    }
    return reply('Not found', 404);
  },
};
/** For tests. */
export function forget() { ready = null; }
