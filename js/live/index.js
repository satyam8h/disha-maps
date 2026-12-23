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
import { OnAir } from './onair.js';

export { liveView, cameraView, onAirView };

export function setupLive(ctx) {
  if (ctx.liveCtl) return ctx.liveCtl;
  const listeners = new Set();
  const catalog = new Catalog();
  const ctl = {
    catalog,
    onAir: new OnAir(),
    layer: null,
    pick: null, // cameras sharing one spot, listed in the Live panel
    listen(fn) {
      listeners.add(fn);
      try { fn(ctl.layer.lastState); } catch (e) { console.error(e); }
      return () => listeners.delete(fn);
    },
    open(rec) {
      ctx.router.open('camera', { rec }, { replace: ctx.router.viewName === 'camera' });
    },
    openMany(recs) {
      ctl.pick = recs;
      const { viewName, states } = ctx.router;
      if (viewName === 'live') for (const fn of listeners) fn(ctl.layer.lastState);
      else if (states[states.length - 2]?.name === 'live') ctx.router.back();
      else ctx.router.open('live', {}, { replace: true });
    },
  };
  ctl.layer = new LiveLayer(ctx.map, catalog, {
    open: (rec) => ctl.open(rec),
    openMany: (recs) => ctl.openMany(recs),
    state: (s) => { for (const fn of listeners) { try { fn(s); } catch (e) { console.error(e); } } },
  });
  ctx.liveCtl = ctl;
  return ctl;
}

/** The screens of Disha Live. */
export const LIVE_VIEWS = new Set(['live', 'camera', 'onair']);

/** Called for every view the app shows: the camera layer belongs to the Live screens only. */
export function onView(ctx, name) {
  const ctl = ctx.liveCtl;
  if (!ctl) return;
  if (LIVE_VIEWS.has(name) && !ctx.navActive) ctl.layer.enable();
  else {
    ctl.layer.disable();
    ctl.pick = null;
  }
}
