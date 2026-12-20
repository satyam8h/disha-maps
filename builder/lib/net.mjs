// Polite HTTP for the builder: a clear User-Agent, timeouts, a few retries on the camera lists,
// and a small cap on parallel requests per host so no provider sees a burst from us.

export const UA = 'DishaLive/1.0 (+https://github.com/satyam8h/disha-live-data)';
export const ORIGIN = 'https://satyam8h.github.io';

const perHost = new Map(); // host -> { active, queue }
const MAX_PER_HOST = Number(process.env.MAX_PER_HOST || 4);

function slot(host) {
  let s = perHost.get(host);
  if (!s) { s = { active: 0, queue: [] }; perHost.set(host, s); }
  return s;
}

async function acquire(host) {
  const s = slot(host);
  if (s.active < MAX_PER_HOST) { s.active++; return; }
  await new Promise((resolve) => s.queue.push(resolve));
  s.active++;
}

function release(host) {
  const s = slot(host);
  s.active--;
  const next = s.queue.shift();
  if (next) next();
}

export class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status}`);
    this.status = status;
    this.url = url;
  }
}

/** fetch with a timeout and the per-host cap. Returns the Response (body not read). */
export async function request(url, { timeout = 15000, headers = {}, method = 'GET' } = {}) {
  const u = new URL(url);
  await acquire(u.host);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), timeout);
  try {
    const h = { 'user-agent': UA, accept: '*/*', ...headers };
    if (u.host.endsWith('digitraffic.fi')) h['digitraffic-user'] = 'DishaLive/1.0';
    const res = await fetch(url, { method, headers: h, signal: ctl.signal, redirect: 'follow' });
    return { res, done: () => { clearTimeout(timer); release(u.host); }, abort: () => ctl.abort() };
  } catch (e) {
    clearTimeout(timer);
    release(u.host);
    throw e.name === 'AbortError' || /timeout/.test(String(e.message)) ? Object.assign(new Error('timeout'), { code: 'timeout' }) : e;
  }
}

async function readText(url, opts) {
  const r = await request(url, opts);
  try {
    if (!r.res.ok) throw new HttpError(r.res.status, url);
    return await r.res.text();
  } finally { r.done(); }
}

/** GET a camera list. Retries twice on timeouts and 5xx answers. */
export async function getText(url, { timeout = 45000, headers = {}, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await readText(url, { timeout, headers }); } catch (e) {
      last = e;
      const retry = e.code === 'timeout' || (e instanceof HttpError && e.status >= 500) || e.name === 'TypeError';
      if (!retry || i === tries - 1) break;
      await new Promise((r) => setTimeout(r, Number(process.env.RETRY_MS ?? 2000) * (i + 1)));
    }
  }
  throw last;
}

export async function getJSON(url, opts) {
  const text = await getText(url, { ...opts, headers: { accept: 'application/json', ...(opts?.headers || {}) } });
  return JSON.parse(text);
}

/** Look at a media URL without downloading all of it: status, type, size and Last-Modified. */
export async function peek(url, { timeout = 12000, headers = {}, bytes = 0 } = {}) {
  const r = await request(url, { timeout, headers: { origin: ORIGIN, ...headers } });
  try {
    const res = r.res;
    const out = {
      status: res.status,
      ok: res.ok,
      type: (res.headers.get('content-type') || '').toLowerCase(),
      length: Number(res.headers.get('content-length')) || null,
      lastModified: Date.parse(res.headers.get('last-modified') || '') || null,
      date: Date.parse(res.headers.get('date') || '') || null,
      cors: corsAllowed(res.headers.get('access-control-allow-origin')),
      url: res.url,
    };
    if (bytes > 0 && res.ok && res.body) {
      // read just enough to tell a real file from an error page
      const reader = res.body.getReader();
      let got = 0;
      const chunks = [];
      while (got < bytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
      }
      try { await reader.cancel(); } catch { /* already closed */ }
      out.head = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, bytes);
      out.read = got;
    } else {
      try { await res.body?.cancel(); } catch { /* nothing to cancel */ }
    }
    return out;
  } finally { r.done(); }
}

/** GET a small text file (an HLS playlist) with its status and whether the app may read it. */
export async function textWithHeaders(url, { timeout = 12000, headers = {} } = {}) {
  const r = await request(url, { timeout, headers: { origin: ORIGIN, ...headers } });
  try {
    const res = r.res;
    const text = res.ok ? (await res.text()).slice(0, 200000) : '';
    if (!res.ok) { try { await res.body?.cancel(); } catch { /* nothing to cancel */ } }
    return {
      status: res.status, ok: res.ok, text, url: res.url || url,
      cors: corsAllowed(res.headers.get('access-control-allow-origin')),
      date: Date.parse(res.headers.get('date') || '') || null,
    };
  } finally { r.done(); }
}

export function corsAllowed(value) {
  if (!value) return false;
  const v = value.trim();
  return v === '*' || v === ORIGIN;
}

/** Run fn over items with at most `n` running at once. */
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: e }; }
    }
  });
  await Promise.all(workers);
  return out;
}
