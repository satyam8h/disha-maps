// The places of js/moreplaces.js on the map, from street zoom: those around what is on screen, a moment after
// it stands still. Without internet, those that are kept with a saved map.

import { placesIn } from '../moreplaces.js';
import { overpassToPlace } from '../search.js';
import { debounce, isAbort } from '../net.js';
import { on } from '../storage.js';

export const MORE_ZOOM = 15.5;

export function showMorePlaces(ctx) {
  const { map } = ctx;
  let ctl = null;
  const draw = async () => {
    ctl?.abort();
    const v = map.view();
    if (v.zoom < MORE_ZOOM || map.plain) { map.setMore([]); return; }
    const my = ctl = new AbortController();
    const [w, s, e, n] = v.bbox, dx = (e - w) * 0.2, dy = (n - s) * 0.2; // a little more, for the next small move
    const box = [w - dx, s - dy, e + dx, n + dy];
    let list;
    try { list = ctx.net.offline ? await ctx.phone.inBox(box) : await placesIn(box, { signal: my.signal }); } catch (err) {
      if (isAbort(err) || my.signal.aborted) return;
      list = await ctx.phone.inBox(box).catch(() => []);
    }
    if (my.signal.aborted) return;
    const nameLang = ctx.settings().mapLang === 'local' ? 'local' : 'en';
    map.setMore(list.map((el) => ({ ...overpassToPlace(el, { nameLang }), source: 'more' })));
  };
  const soon = debounce(draw, 250);
  map.on('moveend', soon);
  on('here', draw);
  soon();
}
