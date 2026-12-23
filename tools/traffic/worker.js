// The relay for live traffic: a Cloudflare Worker. Disha is a public web page, so a key inside it
// could be read by anyone. The page asks this relay, which adds the TomTom key and passes the picture on.
//
// To set up your own (free): make a Worker with this code, add your TomTom key to it as a secret named
// TOMTOM_API_KEY, put your site's address in SITE below, and the Worker's address in js/config.js.
// Never put the key itself in a file.

const SITE = 'https://satyam8h.github.io';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== SITE) return new Response('Forbidden', { status: 403 });

    const path = new URL(request.url).pathname;
    const tile = path.match(/^\/flow\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/);
    if (request.method !== 'GET' || !tile) return new Response('Not found', { status: 404 });

    const [, z, x, y] = tile;
    const res = await fetch(
      `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${z}/${x}/${y}.png?key=${env.TOMTOM_API_KEY}`
    );
    return new Response(res.ok ? res.body : null, {
      status: res.status,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': res.ok ? 'public, max-age=60' : 'no-store',
        'Access-Control-Allow-Origin': SITE,
      },
    });
  },
};
