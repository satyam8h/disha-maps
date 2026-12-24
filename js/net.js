// Network helpers: JSON fetch with timeout and abort, plus a polite per-service rate limiter.

/** Serialises calls to one service and keeps a minimum gap between their start times. */
export class Limiter {
  constructor(gapMs) {
    this.gap = gapMs;
    this.last = 0;
    this.chain = Promise.resolve();
  }

  run(fn, signal) {
    const task = this.chain.then(async () => {
      if (signal?.aborted) throw abortError(signal);
      const wait = this.last + this.gap - Date.now();
      if (wait > 0) await sleep(wait, signal);
      if (signal?.aborted) throw abortError(signal);
      this.last = Date.now();
      return fn();
    });
    // keep the chain alive even when a task fails
    this.chain = task.catch(() => {});
    return task;
  }
}

const limiters = new Map();
export function limiter(name, gapMs) {
  if (!limiters.has(name)) limiters.set(name, new Limiter(gapMs));
  return limiters.get(name);
}

export function abortError(signal) {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  e.reason = signal?.reason;
  return e;
}

export const isAbort = (e) => e && (e.name === 'AbortError' || e.code === 20);

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError(signal)); }, { once: true });
  });
}

/**
 * GET/POST and parse JSON. Throws an Error with `.status` (HTTP code) and `.body` (parsed JSON
 * error body when there is one). Times out after `timeout` ms. Honors an AbortSignal. `read` is how the
 * answer is read, for one that is not plain JSON.
 */
export async function getJSON(url, { signal, timeout = 15000, init = {}, read = (res) => res.json() } = {}) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeout);
  const onAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) { clearTimeout(timer); throw abortError(signal); }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      try { err.body = await res.json(); } catch { /* not JSON */ }
      throw err;
    }
    return await read(res);
  } catch (e) {
    if (timedOut) { const err = new Error('Request timed out'); err.name = 'TimeoutError'; throw err; }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Can this browser unpack our packed files? (Chrome 80 of 2020, Safari 16.4 and Firefox 113 of 2023) */
export const canUnpack = () => typeof DecompressionStream === 'function';
/** The JSON in a gzip file (an ArrayBuffer), or in one that something on the way has unpacked already. */
export async function unpackJSON(data) {
  const [a, b] = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  if (a !== 0x1f || b !== 0x8b) return JSON.parse(new TextDecoder().decode(data));
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

/** Tiny in-memory cache with a size cap (oldest entries drop first). */
export class Cache {
  constructor(max = 100, ttlMs = 10 * 60 * 1000) { this.max = max; this.ttl = ttlMs; this.map = new Map(); }
  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.t > this.ttl) { this.map.delete(key); return undefined; }
    return hit.v;
  }
  set(key, v) {
    this.map.delete(key);
    this.map.set(key, { v, t: Date.now() });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    return v;
  }
}

export const debounce = (fn, ms) => {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
};
