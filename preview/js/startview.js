// Where the map opens. A returning person who was just looking at the map keeps their view; anyone
// else is taken to where they are, if that is already allowed, or offered a one-tap way to allow it.
// The decision is a plain function so it can be tested without a browser.

/** A saved view older than this is "yesterday's map", so the app looks for the person instead. */
export const STALE_MS = 30 * 60 * 1000;

/**
 * What to do at start-up.
 *   'none'   keep the camera where it is
 *   'locate' fly to the person's position (permission already granted)
 *   'ask'    show the one-time "See where you are" card
 */
export function startPlan({ permission, lastView, now = Date.now(), hadLink = false, dismissed = false } = {}) {
  if (hadLink) return 'none'; // opened from a link: it has its own destination
  const age = lastView && Number.isFinite(lastView.ts) ? now - lastView.ts : Infinity;
  if (age < STALE_MS) return 'none';
  if (permission === 'granted') return 'locate';
  if (permission === 'denied') return 'none';
  if (!lastView && !dismissed) return 'ask'; // first run, and nothing on screen says where we are
  return 'none';
}

/**
 * Whether location is allowed: 'granted', 'denied', 'prompt' or 'unknown'. The Android app knows
 * its own permission, which the browser's Permissions API often cannot see inside a WebView.
 */
export async function locationPermission(env = {}) {
  const app = 'app' in env ? env.app : (typeof window !== 'undefined' ? window.DishaAndroid : null);
  try {
    if (app && typeof app.hasLocationPermission === 'function') return app.hasLocationPermission() ? 'granted' : 'prompt';
  } catch { /* fall through to the browser */ }
  const perms = 'permissions' in env ? env.permissions : (typeof navigator !== 'undefined' ? navigator.permissions : null);
  try {
    if (perms && typeof perms.query === 'function') {
      // never let a slow or odd Permissions API hold up the start of the app
      const r = await Promise.race([perms.query({ name: 'geolocation' }), new Promise((resolve) => setTimeout(resolve, env.timeoutMs ?? 800))]);
      if (r && ['granted', 'denied', 'prompt'].includes(r.state)) return r.state;
    }
  } catch { /* not supported */ }
  return 'unknown';
}
