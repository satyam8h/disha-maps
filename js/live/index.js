// Disha Live: public cameras on the map. Loaded only when the person first opens it, so the rest
// of the app starts just as fast without it.
//
// ctx.liveCtl holds the catalogue and the map layer. The layer is on while the Live panel or a
// camera is open and off everywhere else (and always off while navigating).

import { Catalog } from './catalog.js';
import { LiveLayer } from './layer.js';
import liveView from '../ui/views/live.js';
import cameraView from '../ui/views/camera.js';
import onAirView from '../ui/views/onair.js';
import worldLiveView from '../ui/views/worldlive.js';
import { OnAir, onVideo } from './onair.js';

const LOOK_MS = 30 * 1000; // how often to see whether it is time to ask what is live

export { liveView, cameraView, onAirView, worldLiveView };

export function setupLive(ctx) {
  if (ctx.liveCtl) return ctx.liveCtl;
  const listeners = new Set();
  const catalog = new Catalog();
  const ctl = {
    catalog,
    onAir: new OnAir(),
    timer: 0,
    layer: null,
    world: { area: 'all', scroll: 0 }, // what Live around the world was showing
    pick: null, // cameras sharing one spot, listed in the Live panel
    listen(fn) {
      listeners.add(fn);
      try { fn(ctl.layer.lastState); } catch (e) { console.error(e); }
      return () => listeners.delete(fn);
    },
    /** { fly: true } takes the map there from anywhere, also when it is zoomed in on another place. */
    open(rec, { fly = false } = {}) {
      const v = rec.views[0]?.yt && ctl.onAir.liveVideo(rec.id);
      if (v) rec = onVideo(rec, v); // straight to the video that is live
      ctx.router.open('camera', { rec, fly }, { replace: ctx.router.viewName === 'camera' });
    },
    openMany(recs) {
      ctl.pick = recs;
      const { viewName, states } = ctx.router;
      if (viewName === 'live') for (const fn of listeners) fn(ctl.layer.lastState);
      else if (states[states.length - 2]?.name === 'live') ctx.router.back();
      else ctx.router.open('live', {}, { replace: true });
    },
  };
  // While a Live screen is open: ask what is live when it is time, and redraw only if that changed.
  const liveNow = () => [...(ctl.onAir.last?.streams.keys() || [])].filter((id) => ctl.onAir.liveVideo(id)).sort().join();
  let drawn = liveNow();
  ctl.refresh = async () => {
    if (document.visibilityState === 'visible') await ctl.onAir.check();
    const now = liveNow();
    if (now === drawn) return;
    drawn = now;
    ctl.layer.redraw();
  };
  ctl.watch = (on) => {
    if (on === !!ctl.timer) return;
    if (on) { ctl.timer = setInterval(ctl.refresh, LOOK_MS); ctl.refresh(); document.addEventListener('visibilitychange', ctl.refresh); }
    else { clearInterval(ctl.timer); ctl.timer = 0; document.removeEventListener('visibilitychange', ctl.refresh); }
  };
  ctl.layer = new LiveLayer(ctx.map, catalog, ctl.onAir, {
    open: (rec) => ctl.open(rec),
    openMany: (recs) => ctl.openMany(recs),
    state: (s) => { for (const fn of listeners) { try { fn(s); } catch (e) { console.error(e); } } },
  });
  ctx.liveCtl = ctl;
  return ctl;
}

/** The screens of Disha Live. */
export const LIVE_VIEWS = new Set(['live', 'camera', 'onair', 'worldlive']);

/** Called for every view the app shows: the camera layer belongs to the Live screens only. */
export function onView(ctx, name) {
  const ctl = ctx.liveCtl;
  if (!ctl) return;
  if (LIVE_VIEWS.has(name) && !ctx.navActive) { ctl.layer.enable(); ctl.watch(true); }
  else {
    ctl.layer.disable();
    ctl.watch(false);
    ctl.pick = null;
  }
}
