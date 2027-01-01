// The light on the globe. A sun button takes the place of the 3D one while you look at Earth from space (tilting
// means nothing there). It opens a small bar: the light that looks best, or Earth as it is right now, with the
// real sun and today's clouds, and a slider that moves the sun through the day.

import { h, $, ic, isDesktopLayout } from './dom.js';
import { icon } from './icons.js';
import { segmented } from './parts.js';
import { fmtClock } from '../format.js';
import { getSettings, setSetting } from '../storage.js';
import { t } from '../i18n.js';

const DAY = 1440;
const minuteOf = (d) => d.getHours() * 60 + d.getMinutes();
/** This minute of today, on the clock of this phone. */
export const todayAt = (minute, now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, minute).getTime();

export function setupSun(ctx) {
  const { map } = ctx, button = $('#c-sun'), tilt = $('#c-tilt'), app = $('#app');
  button.innerHTML = icon('sun', { size: 22 });
  let bar = null, space = false, clouds = null, tick = 0;

  const showButtons = () => {
    const here = space && !ctx.navActive && map.map.getPitch() < 3;
    button.hidden = !here; tilt.hidden = here;
    button.classList.toggle('on', map.sun !== null);
  };

  /** Earth makes room for the bar. On a wide screen there is room enough. */
  const makeRoom = () => map.aside(isDesktopLayout() ? null : { top: 100, right: 0, bottom: ctx.panel.height + 160, left: 0 });

  const taken = () => {
    if (!bar) return;
    clearInterval(tick);
    bar.root.remove(); bar = null;
    app.classList.remove('sun-open');
    map.aside(null);
    // a time from the slider is only for looking: afterwards the light is what was chosen
    if (typeof map.sun === 'number') map.setSun('now');
  };
  /** The bar is a step in the history, so the phone's Back button closes it, and so does opening a place. */
  const close = () => { if (bar) { taken(); ctx.router.closeOverlay('sun'); } };

  /** What the bar says about the light, in one short line. */
  const note = () => {
    if (map.sun === null) return t('The light that shows Earth best');
    if (getSettings().basemap !== 'satellite') return t('The real sun');
    if (!clouds) return t('The real sun. Loading today’s clouds…');
    if (clouds.ok && !clouds.at) return t('The real sun and today’s clouds');
    return clouds.ok ? t('The real sun, and clouds from {time}', { time: fmtClock(clouds.at) }) : t('The real sun. Today’s clouds aren’t available now');
  };

  const paint = () => {
    if (!bar) return;
    const date = new Date(typeof map.sun === 'number' ? map.sun : Date.now()), minute = minuteOf(date);
    if (typeof map.sun !== 'number') bar.slider.value = String(minute);
    bar.time.textContent = fmtClock(date);
    bar.time.hidden = map.sun === null; // the best light has nothing to do with the time
    bar.slider.setAttribute('aria-valuetext', fmtClock(date));
    bar.note.textContent = note();
    [...bar.modes.children].forEach((b, i) => { const on = i === (map.sun === null ? 0 : map.sun === 'now' ? 1 : -1); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    bar.root.classList.toggle('best', map.sun === null);
  };

  const choose = (mode) => { setSetting('globeSun', mode); map.setSun(mode === 'now' ? 'now' : null); };

  const open = () => {
    const slider = h('input', { type: 'range', min: 0, max: DAY - 1, step: 1, 'aria-label': t('Time of day') });
    slider.addEventListener('input', () => {
      if (getSettings().globeSun !== 'now') setSetting('globeSun', 'now');
      map.setSun(todayAt(+slider.value));
    });
    const modes = segmented([['best', t('Best light')], ['now', t('Right now')]], map.sun === null ? 'best' : 'now', choose);
    const time = h('b'), text = h('span');
    const root = h('div', { id: 'sunbar', role: 'group', 'aria-label': t('Sunlight on the globe') },
      h('div', { class: 'row' }, modes, h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Close'), onClick: close }, ic('close', { size: 20 }))),
      slider, h('div', { class: 'row say', role: 'status' }, time, text));
    bar = { root, slider, modes, time, note: text };
    app.append(root); app.classList.add('sun-open');
    if (ctx.panel.allowed?.includes('peek')) ctx.panel.setSnap('peek');
    bar.snap = ctx.panel.snap;
    makeRoom();
    ctx.router.overlay('sun', taken);
    tick = setInterval(paint, 20000);
    paint();
  };

  // Pulling the panel up puts the bar away. Turning the phone may leave it another place.
  ctx.onPanel = (snap) => { if (bar?.snap && snap !== bar.snap && !isDesktopLayout()) close(); };
  let turned = 0;
  window.addEventListener('resize', () => { clearTimeout(turned); turned = setTimeout(() => { if (bar) makeRoom(); }, 150); });

  button.addEventListener('click', () => (bar ? close() : open()));
  map.on('space', (on) => { space = on; if (!on) close(); showButtons(); });
  map.on('rotate', showButtons);
  map.on('sun', () => { showButtons(); paint(); });
  map.on('clouds', (got) => { clouds = got; paint(); });
  showButtons();
}
