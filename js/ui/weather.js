// The weather and air-quality chips under the search bar, and the card they open.
// They follow the middle of the map, hide while navigating, and stay quiet if the service is down.

import { h, ic, openModal, closeModal } from './dom.js';
import { fetchConditions, tempText, windText, snap } from '../weather.js';
import { getSettings, on } from '../storage.js';
import { debounce, isAbort } from '../net.js';
import { fmtClock } from '../format.js';
import { t } from '../i18n.js';

const MIN_ZOOM = 6; // zoomed out past a region the weather for "the middle of the map" means little

export function initWeather(ctx) {
  const host = document.getElementById('wx');
  if (!host) return;
  let data = null;      // { weather, air, at, lat, lon }
  let ctl = null;
  let seq = 0;

  const units = () => getSettings().units;
  const enabled = () => getSettings().weather !== false;

  function stat(iconName, label, value) {
    return h('div', { class: 'wx-stat' }, ic(iconName, { size: 20 }), h('div', null, h('div', { class: 'wx-stat-v' }, value), h('div', { class: 'wx-stat-l' }, label)));
  }

  function openCard() {
    if (!data) return;
    const { weather: w, air: a } = data;
    const u = units();
    const body = h('div', { class: 'wx-card' });
    if (w) {
      body.append(h('div', { class: 'wx-head' },
        h('span', { class: 'wx-bigicon' }, ic(w.icon, { size: 46 })),
        h('div', null,
          h('div', { class: 'wx-temp' }, tempText(w.temp, u)),
          h('div', { class: 'wx-label' }, w.label + (w.feels !== null ? t(' · feels like {temp}', { temp: tempText(w.feels, u) }) : '')))));
      const grid = h('div', { class: 'wx-grid' });
      if (w.high !== null && w.low !== null) grid.append(stat('thermo', t('High / low'), `${tempText(w.high, u)} / ${tempText(w.low, u)}`));
      if (w.humidity !== null) grid.append(stat('drop', t('Humidity'), `${Math.round(w.humidity)}%`));
      if (w.wind !== null) grid.append(stat('wind', t('Wind'), windText(w.wind, u)));
      if (w.rainChance !== null) grid.append(stat('rain', t('Chance of rain today'), `${Math.round(w.rainChance)}%`));
      if (grid.children.length) body.append(grid);
    }
    if (a) {
      const pct = Math.min(100, Math.round((a.value / 300) * 100));
      body.append(h('div', { class: 'wx-air' },
        h('div', { class: 'wx-aqi-row' },
          h('span', { class: 'wx-aqi-num', style: `background:${a.color}` }, String(a.value)),
          h('div', null, h('div', { class: 'wx-aqi-label' }, t('Air quality: {label}', { label: a.label })), h('div', { class: 'wx-stat-l' }, t('US AQI') + (a.pm25 !== null ? ` · PM2.5 ${Math.round(a.pm25)} µg/m³` : '')))),
        h('div', { class: 'wx-bar', 'aria-hidden': 'true' }, h('span', { style: `left:${pct}%;background:${a.color}` })),
        h('p', { class: 'wx-advice' }, a.advice)));
    }
    const when = data.at ? fmtClock(new Date(data.at)) : '';
    body.append(h('p', { class: 'wx-foot' }, (when ? t('For the middle of the map, updated {time}. Weather and air quality from Open-Meteo; the air quality figure is a model estimate for the area, not a reading at a street corner.', { time: when }) : t('For the middle of the map. Weather and air quality from Open-Meteo; the air quality figure is a model estimate for the area, not a reading at a street corner.'))));
    body.append(h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal() }, t('Done'))));
    openModal(body, { title: t('Weather and air quality') });
  }

  function paint() {
    host.replaceChildren();
    const zoom = ctx.map.view?.().zoom;
    const show = enabled() && data && !(Number.isFinite(zoom) && zoom < MIN_ZOOM);
    host.hidden = !show;
    if (!show) return;
    const u = units();
    if (data.weather) {
      const w = data.weather;
      host.append(h('button', { type: 'button', class: 'wx-chip', 'aria-label': t('Weather: {label}, {temp}. Tap for details.', { label: w.label, temp: tempText(w.temp, u) }), onClick: openCard },
        ic(w.icon, { size: 20 }), h('span', null, tempText(w.temp, u))));
    }
    if (data.air) {
      const a = data.air;
      host.append(h('button', { type: 'button', class: 'wx-chip', 'aria-label': t('Air quality {value}, {label}. Tap for details.', { value: a.value, label: a.label }), onClick: openCard },
        h('span', { class: 'wx-dot', style: `background:${a.color}` }), h('span', null, t('AQI {value}', { value: a.value }))));
    }
  }

  async function refresh() {
    if (!enabled() || ctx.navActive || navigator.onLine === false) return;
    const v = ctx.map.view?.();
    if (!v) return;
    const [lon, lat] = v.center;
    if (v.zoom < MIN_ZOOM) { paint(); return; }
    // the same grid cell as what is already showing: nothing to fetch
    if (data && Date.now() - data.at < 15 * 60 * 1000 && snap(lat) === data.lat && snap(lon) === data.lon) { paint(); return; }
    ctl?.abort();
    ctl = new AbortController();
    const mine = ++seq;
    try {
      const got = await fetchConditions(lat, lon, { signal: ctl.signal });
      if (mine !== seq) return;
      data = got;
    } catch (e) {
      if (isAbort(e) || mine !== seq) return;
      // keep what is showing only if it is for roughly the same area, otherwise hide it
      if (data && (Math.abs(data.lat - lat) > 0.5 || Math.abs(data.lon - lon) > 0.5)) data = null;
    }
    paint();
  }

  const later = debounce(refresh, 1200);
  ctx.map.on('moveend', later);
  on('settings', ({ key }) => {
    if (!key || key === 'weather') { paint(); if (enabled()) refresh(); } else if (key === 'units') paint();
  });
  window.addEventListener('online', () => later());
  // a first look shortly after start, once the map has settled
  setTimeout(refresh, 1500);
}
