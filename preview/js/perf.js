// Keeps the map smooth on whatever phone it runs on. It watches how long frames take while the
// map is moving; if they are consistently slow it lowers the drawing resolution and hides the 3D
// buildings, one step at a time, and remembers the step for the next start. It never steps back
// up while in use, so the map cannot flicker between settings.
//
// The globe has steps of its own (js/planet.js). While it is on screen only those are used: a phone
// that is too slow for the globe may still be fast enough for the map.
import { getJSON, setJSON } from './storage.js';

/** Highest pixel ratio the map draws at, per step. Phones often report 2.6 to 3.5. */
export const PIXEL_CAPS = [2, 1.5, 1.25];
export const MAX_LEVEL = PIXEL_CAPS.length - 1;
/** Raise this when the map has become clearly faster: a phone that had to step down starts at full
 *  quality once more, and steps down again only if it is still slow. */
export const SPEED = 3;
export const WINDOW = 90;      // frames judged together
export const SLOW_MS = 28;     // average longer than this is under about 36 frames a second
export const STALL_MS = 200;   // a longer gap is a pause (tab hidden, tiles stalled), not slowness

export const clampLevel = (n) => Math.min(Math.max(Math.trunc(Number(n)) || 0, 0), MAX_LEVEL);

export function pixelRatioFor(dpr, level) {
  return Math.max(1, Math.min(Number(dpr) || 1, PIXEL_CAPS[clampLevel(level)]));
}

export const meanFrameMs = (deltas) => (deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0);

export const isSlow = (deltas) => deltas.length >= WINDOW && meanFrameMs(deltas) > SLOW_MS;

export function shouldDegrade(deltas, level) {
  return clampLevel(level) < MAX_LEVEL && isSlow(deltas);
}

export function loadPerf() {
  const p = getJSON('perf', {}) || {};
  const now = p.speed === SPEED;
  return { level: now ? clampLevel(p.level) : 0, globe: now ? clampLevel(p.globe) : 0, fps: !!p.fps };
}
export function savePerf(p) { setJSON('perf', { level: clampLevel(p.level), globe: clampLevel(p.globe), fps: !!p.fps, speed: SPEED }); }

/** Collects frame gaps while the map moves and hands over a full window at a time. */
export class FrameSampler {
  constructor(onWindow) {
    this.onWindow = onWindow;
    this.moving = false;
    this.last = null;
    this.deltas = [];
    this.recent = [];
  }

  start() { this.moving = true; this.last = null; }
  stop() { this.moving = false; this.last = null; }
  /** Something else is on screen now, so what was measured before does not count for it. */
  about(what) { if (what !== this.what) { this.what = what; this.deltas = []; this.last = null; } }

  tick(now) {
    if (!this.moving) return;
    if (this.last !== null) {
      const d = now - this.last;
      if (d <= STALL_MS) {
        this.deltas.push(d);
        this.recent.push(d);
        if (this.recent.length > 30) this.recent.shift();
        if (this.deltas.length >= WINDOW) { const w = this.deltas; this.deltas = []; this.onWindow(w); }
      }
    }
    this.last = now;
  }

  fps() { const m = meanFrameMs(this.recent); return m ? Math.round(1000 / m) : 0; }
}

/** Hidden developer meter: seven quick taps on the map credits in Settings, About. */
export function togglePerfOverlay() {
  const p = loadPerf();
  savePerf({ ...p, fps: !p.fps });
  window.dispatchEvent(new Event('disha-fps'));
}

export class FpsOverlay {
  constructor(read) {
    this.read = read;
    this.el = null;
    this.timer = null;
  }

  set(on) {
    if (on && !this.el) {
      this.el = document.createElement('div');
      this.el.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 4px);left:4px;z-index:99999;padding:3px 6px;border-radius:4px;background:rgba(0,0,0,.72);color:#fff;font:11px/1.3 monospace;pointer-events:none;white-space:pre';
      document.body.append(this.el);
      this.timer = setInterval(() => { this.el.textContent = this.read(); }, 250);
    } else if (!on && this.el) {
      clearInterval(this.timer);
      this.el.remove();
      this.el = null;
    }
  }
}
