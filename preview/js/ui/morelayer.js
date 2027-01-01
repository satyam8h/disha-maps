// The places of js/moreplaces.js on the map: those around what is on screen, a moment after it stands still. From
// far only the ones that matter most (js/standout.js), from street zoom all of them. Without internet, those that are kept with a saved map.

import { placesIn, addedIn } from '../moreplaces.js';
import { standout } from '../standout.js';
import { overpassToPlace } from '../search.js';
import { debounce, isAbort } from '../net.js';
import { on } from '../storage.js';

export const MORE_ZOOM = 13, LESS_DATA_ZOOM = 15.5;
const FILES = 48; // (at most, for one view: about half a megabyte in the middle of Delhi, and kept for an hour)
/** The phone is set to save data: then only what is close, which is little to load. */
const saving = () => globalThis.navigator?.connection?.saveData === true;

export function showMorePlaces(ctx) {
  const { map } = ctx;
  let ctl = null;
  const draw = async () => {
    ctl?.abort();
    const v = map.view();
    if (v.zoom < (saving() && !ctx.net.offline ? LESS_DATA_ZOOM : MORE_ZOOM) || map.plain) { map.setMore([]); return; }
    const my = ctl = new AbortController();
    const [w, s, e, n] = v.bbox, dx = (e - w) * 0.2, dy = (n - s) * 0.2; // a little more, for the next small move
    const box = [w - dx, s - dy, e + dx, n + dy];
    let list;
    try { list = ctx.net.offline ? await ctx.phone.inBox(box) : await placesIn(box, { signal: my.signal, max: FILES }); } catch (err) {
      if (isAbort(err) || my.signal.aborted) return;
      list = await ctx.phone.inBox(box).catch(() => []);
    }
    list = [...await addedIn(box), ...list];
    if (my.signal.aborted) return;
    const nameLang = ctx.settings().mapLang === 'local' ? 'local' : 'en';
    map.setMore(standout(list, v.zoom).map((el) => ({ ...overpassToPlace(el, { nameLang }), source: 'more', worth: el.worth })));
  };
  const soon = debounce(draw, 250);
  map.on('moveend', soon);
  on('here', draw);
  on('added', draw);
  soon();
}
