// Settings: appearance, map details, navigation, your data, and about.

import { h, ic, button, toast, confirmDialog, promptDialog, openModal, closeModal } from '../dom.js';
import { getSettings, setSetting, exportGeoJSON, importGeoJSON, clearAll, getSavedPlaces, getRoadChoices, updateRoadChoice, removeRoadChoice } from '../../storage.js';
import { viewHead, switchRow, segmented, section } from '../parts.js';
import { t, tn, formatLocale } from '../../i18n.js';
import { MODES } from '../../routing.js';
import { readChoice } from '../../roadchoice.js';
import { togglePerfOverlay } from '../../perf.js';
import { canSave, summary } from './offline.js';
import { CONFIG } from '../../config.js';
import { isHelper, becomeHelper } from '../../added.js';
import { readCode } from '../../placerules.js';

// Seven quick taps on the credits line switch the hidden frame-rate meter on or off.
function makeDevTap() {
  let taps = 0;
  let timer = 0;
  return (e) => {
    if (e.target && e.target.closest && e.target.closest('a')) return;
    taps++;
    clearTimeout(timer);
    timer = setTimeout(() => { taps = 0; }, 2500);
    if (taps >= 7) { taps = 0; togglePerfOverlay(); }
  };
}

const VOICES = [
  ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['hi-IN', 'हिन्दी (Hindi)'], ['es-ES', 'Español'], ['fr-FR', 'Français'],
  ['de-DE', 'Deutsch'], ['it-IT', 'Italiano'], ['pt-BR', 'Português (Brasil)'], ['ru-RU', 'Русский'], ['ja-JP', '日本語'],
  ['nl-NL', 'Nederlands'], ['tr-TR', 'Türkçe'], ['pl-PL', 'Polski'], ['sv-SE', 'Svenska'],
];

/** The road choices remembered on this phone: see what each is, show it, switch it off, delete it. */
export function roadChoicesDialog(ctx) {
  const list = h('div', { class: 'rc-list' });
  const draw = () => {
    const items = getRoadChoices();
    if (!items.length) {
      list.replaceChildren(h('p', { class: 'modal-body' }, t('None yet. In Directions, tap Choose a road or pick another route, then Remember on this phone.')));
      return;
    }
    list.replaceChildren(...items.slice().reverse().map((c) => {
      const title = c.kind === 'keep'
        ? (c.name ? t('Use {name}', { name: c.name }) : t('Use a road you chose'))
        : (c.name ? t('Avoid {name}', { name: c.name }) : t('Avoid a road you chose'));
      const on = c.active !== false;
      let date = '';
      try { date = new Date(c.created).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short' }); } catch { date = ''; }
      const bits = [c.instead ? t('instead of {name}', { name: c.instead }) : '', MODES[c.mode] ? MODES[c.mode].label : '', date ? t('saved {date}', { date }) : '', on ? '' : t('Off')].filter(Boolean);
      return h('div', { class: `rc-item${on ? '' : ' off'}` },
        h('div', { class: 'rc-main' }, h('div', { class: 'rc-title' }, title), h('div', { class: 'rc-sub' }, bits.join(' · '))),
        h('div', { class: 'rc-acts' },
          h('button', { type: 'button', class: 'btn sm', onClick: () => { const rc = readChoice(c); if (!rc) return; closeModal(); ctx.showStretch(rc.coords, title); } }, t('Show')),
          h('button', { type: 'button', class: 'btn sm', onClick: () => { updateRoadChoice(c.id, { active: !on }); draw(); } }, on ? t('Turn off') : t('Turn on')),
          h('button', { type: 'button', class: 'btn sm rc-del', onClick: () => { removeRoadChoice(c.id); draw(); } }, t('Delete'))));
    }));
  };
  draw();
  return openModal(h('div', null,
    h('p', { class: 'modal-body' }, t('Each is used only on trips that come that way, for that way of travelling, and stays on this phone.')),
    list,
    h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal() }, t('Done')))), { title: t('Your road choices'), onClose: () => ctx.router.refresh() });
}

export default function settingsView(ctx) {
  const el = h('div', { class: 'view' });
  const s = getSettings();

  const block = (title, ...nodes) => h('div', { class: 'sec', style: { paddingLeft: '0', paddingRight: '0' } },
    h('div', { class: 'sec-title', style: { padding: '0 16px' } }, h('span', null, title)), ...nodes);
  const blk = (title, node) => h('div', { class: 's-block' }, title ? h('div', { class: 's-title' }, title) : null, node);

  const voiceSelect = h('select', { class: 'select', 'aria-label': t('Instruction language'), onChange: (e) => setSetting('voiceLang', e.target.value) },
    ...VOICES.map(([v, l]) => h('option', { value: v, selected: v === s.voiceLang }, l)));

  const fileInput = h('input', { type: 'file', accept: '.json,.geojson,application/geo+json,application/json', hidden: true, onChange: async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const n = importGeoJSON(JSON.parse(await f.text()));
      toast(n ? tn(n, 'Imported {n} place', 'Imported {n} places') : t('Nothing new to import'));
    } catch (err) { toast(err.message || t('That file could not be read')); }
    e.target.value = '';
  } });

  const installRow = ctx.pwa && ctx.pwa.canInstall()
    ? h('button', { type: 'button', class: 'setting', onClick: async () => { await ctx.pwa.install(); } }, ic('download', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Install Disha')), h('div', { class: 's-sub' }, t('Add to your home screen, opens full-screen'))))
    : (ctx.pwa && ctx.pwa.ios
      // iOS Safari has no install prompt; the only route is Share → Add to Home Screen.
      ? h('div', { class: 'setting' }, ic('share', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Add Disha to your Home Screen')), h('div', { class: 's-sub' }, t('In Safari tap Share, then “Add to Home Screen”'))))
      : null);

  // Which version is running, and a way to get the newest one without waiting for it.
  const updates = ctx.pwa?.updates;
  const versionRow = updates ? (() => {
    const title = h('div', { class: 's-title' }, t('Version'));
    const sub = h('div', { class: 's-sub' }, t('Tap to look for a new version'));
    updates.known.then((v) => { const name = v || updates.version; if (name) title.textContent = `${t('Version')} ${name.replace(/^h/, '')}`; });
    if (updates.ready) sub.textContent = t('A new version is ready. Tap to update.');
    let busy = false;
    return h('button', { type: 'button', class: 'setting', id: 'version-row', onClick: async () => {
      if (updates.ready) { location.reload(); return; }
      if (busy) return;
      busy = true;
      sub.textContent = t('Looking for a new version…');
      let found;
      try { found = await updates.check(); } catch { found = 'offline'; }
      busy = false;
      sub.textContent = { ready: t('A new version is ready. Tap to update.'), newest: t('You have the newest version.'), failed: t('The new version could not be downloaded. Try again with a better connection.'), offline: t('Could not check. Look at your internet connection.') }[found];
    } }, ic('refresh', { size: 22 }), h('span', { class: 's-main' }, title, sub));
  })() : null;

  el.append(
    viewHead({ title: t('Settings'), onBack: () => ctx.router.back() }),
    block(t('Appearance'),
      blk(t('Theme'), segmented([['system', t('Auto')], ['light', t('Light')], ['dark', t('Dark')]], s.theme, (v) => setSetting('theme', v))),
      blk(t('Map labels'), segmented([['both', t('Both')], ['en', t('English')], ['local', t('Local')]], s.mapLang, (v) => setSetting('mapLang', v))),
      blk(t('Units'), segmented([['metric', t('Kilometers')], ['imperial', t('Miles')]], s.units, (v) => setSetting('units', v))),
      blk(t('Language'), segmented([['auto', t('Auto')], ['en', 'English'], ['hi', 'हिन्दी']], s.uiLang || 'auto', (v) => { setSetting('uiLang', v); setTimeout(() => location.reload(), 150); }))),
    block(t('Map details'),
      switchRow({ icon: 'cube', title: t('3D buildings'), sub: t('Shown when you zoom in and tilt'), checked: s.buildings3d, onChange: (v) => setSetting('buildings3d', v) }),
      switchRow({ icon: 'layers', title: t('Terrain shading'), sub: t('Hills and valleys on the map'), checked: s.hillshade, onChange: (v) => setSetting('hillshade', v) }),
      switchRow({ icon: 'cube', title: t('3D terrain'), sub: t('Real relief when you tilt the map'), checked: s.terrain3d, onChange: (v) => setSetting('terrain3d', v) }),
      ctx.map.plain || ctx.map.degraded ? null : switchRow({ icon: 'traffic', title: t('Live traffic'), sub: t('Colours on the roads, from TomTom'), checked: s.traffic, onChange: (v) => setSetting('traffic', v) }),
      ctx.map.plain || ctx.map.degraded ? null : switchRow({ icon: 'noentry', title: t('Closed roads and road works'), sub: t('Signs on the map, from TomTom'), checked: s.closures, onChange: (v) => setSetting('closures', v) }),
      switchRow({ icon: 'train', title: t('Railway lines'), sub: t('Train, metro and tram tracks'), checked: s.rail, onChange: (v) => setSetting('rail', v) }),
      switchRow({ icon: 'globe', title: t('Globe view'), sub: t('Round Earth when zoomed far out'), checked: s.globe, onChange: (v) => setSetting('globe', v) }),
      switchRow({ icon: 'cloud-sun', title: t('Weather and air quality'), sub: t('Shows the temperature and AQI near the middle of the map. Sends that area, rounded to about 11 km, to Open-Meteo.'), checked: s.weather !== false, onChange: (v) => setSetting('weather', v) })),
    canSave(ctx) ? block(t('Without internet'),
      h('button', { type: 'button', class: 'setting', onClick: () => ctx.router.open('offline') }, ic('download', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Offline maps')), h('div', { class: 's-sub' }, summary(ctx.offline))), ic('chev-right', { size: 20 }))) : '',
    block(t('Navigation'),
      switchRow({ icon: 'volume', title: t('Voice guidance'), sub: t('Spoken turn-by-turn instructions'), checked: s.voice, onChange: (v) => setSetting('voice', v) }),
      blk(t('Instruction language'), voiceSelect),
      switchRow({ icon: 'sun', title: t('Keep screen on'), sub: t('While navigating'), checked: s.keepAwake, onChange: (v) => setSetting('keepAwake', v) }),
      switchRow({ icon: 'clock', title: t('Exact times for every mode'), sub: t('Asks the routing server for walking, cycling and more. Uses more data.'), checked: s.allModeTimes, onChange: (v) => setSetting('allModeTimes', v) }),
      switchRow({ icon: 'traffic', title: t('Traffic in driving times'), sub: t('Counts jams, looks for a faster way and warns of closed roads. Sends the route to TomTom through Disha’s relay.'), checked: s.liveTimes !== false, onChange: (v) => setSetting('liveTimes', v) }),
      switchRow({ icon: 'warn', title: t('Speed limits and road alerts'), sub: t('Speed limits for cars, and a heads-up for railway crossings, tolls and speed breakers on the map. Not every one is there, and a limit can be wrong: follow the road signs. Limits come with traffic in driving times.'), checked: s.roadAlerts !== false, onChange: (v) => setSetting('roadAlerts', v) }),
      switchRow({ icon: 'mappin', title: t('Share my answers about places'), sub: t('“Is this place here?”: your answer helps everyone. Sent without your name and location.'), checked: s.shareAnswers !== false, onChange: (v) => setSetting('shareAnswers', v) }),
      switchRow({ icon: 'ticket', title: t('Avoid tolls'), checked: s.avoidTolls, onChange: (v) => setSetting('avoidTolls', v) }),
      switchRow({ icon: 'route', title: t('Avoid highways'), checked: s.avoidHighways, onChange: (v) => setSetting('avoidHighways', v) }),
      switchRow({ icon: 'ferry', title: t('Avoid ferries'), checked: s.avoidFerries, onChange: (v) => setSetting('avoidFerries', v) }),
      (() => {
        const n = getRoadChoices().length;
        return h('button', { type: 'button', class: 'setting', onClick: () => roadChoicesDialog(ctx) }, ic('route', { size: 22 }),
          h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Your road choices')),
            h('div', { class: 's-sub' }, n ? tn(n, '{n} road choice saved on this phone', '{n} road choices saved on this phone') : t('Roads you choose to use or avoid, kept on this phone'))));
      })()),
    block(t('Your data'),
      h('div', { class: 's-block', style: { color: 'var(--text-2)', fontSize: '13.5px' } }, t('Saved places, recent searches and settings stay on this device. There is no account and no tracking.')),
      h('button', { type: 'button', class: 'setting', onClick: () => {
        const n = getSavedPlaces().length;
        const json = JSON.stringify(exportGeoJSON(), null, 2);
        let savedByApp = false;
        try { savedByApp = !!(window.DishaAndroid && typeof window.DishaAndroid.saveFile === 'function' && window.DishaAndroid.saveFile('disha-saved-places.geojson', 'application/geo+json', json)); } catch { savedByApp = false; }
        if (!savedByApp) {
          const blob = new Blob([json], { type: 'application/geo+json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: 'disha-saved-places.geojson' });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }
        toast(tn(n, 'Exported {n} saved place', 'Exported {n} saved places'));
      } }, ic('download', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Export saved places')), h('div', { class: 's-sub' }, t('A GeoJSON file you can keep or open in other map tools')))),
      CONFIG.added ? h('button', { type: 'button', class: 'setting', id: 'helper-row', onClick: async () => {
        if (isHelper()) { toast(t('The places you add are shown to everyone without a check. Thank you!'), { ms: 5000 }); return; }
        const typed = await promptDialog({ title: t('Trusted helper'), label: t('The code you got from Disha'), placeholder: 'ABCDE-12345', confirmLabel: t('Use the code') });
        if (!typed) return;
        const how = readCode(typed) ? await becomeHelper(readCode(typed)) : 'code';
        toast({ ok: t('You are a trusted helper now. Thank you!'), code: t('This code is wrong, too old or was used already.'), many: t('Too many tries today. Try again tomorrow.'), net: t('That did not work. Check your internet connection and try again.') }[how], { ms: 6000 });
        if (how === 'ok') ctx.router.refresh();
      } }, ic('shield', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Trusted helper')), h('div', { class: 's-sub' }, isHelper() ? t('On: the places you add need no check') : t('Got a code from Disha? Enter it here')))) : null,
      h('button', { type: 'button', class: 'setting', onClick: () => fileInput.click() }, ic('upload', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, t('Import saved places')), h('div', { class: 's-sub' }, t('From a Disha export or any GeoJSON points file')))),
      fileInput,
      h('button', { type: 'button', class: 'setting', onClick: async () => {
        if (await confirmDialog({ title: t('Clear all data?'), body: t('This removes saved places, lists, Home, Work, recents, road choices, settings, offline maps and the rest of the saved map from this device.'), confirmLabel: t('Clear everything'), danger: true })) { await ctx.offline.clear().catch(() => {}); await ctx.mainFile.remove().catch(() => {}); clearAll(); await ctx.pwa?.forgetMap().catch(() => {}); toast(t('All data cleared')); ctx.router.refresh(); }
      } }, ic('trash', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title', style: { color: 'var(--danger)' } }, t('Clear all data'))))),
    block(t('About'),
      installRow,
      versionRow,
      h('div', { class: 's-block about-block', style: { fontSize: '13.5px', color: 'var(--text-2)', lineHeight: '1.55' } },
        h('p', { style: { margin: '0 0 8px', color: 'var(--text)' } }, h('b', null, 'Disha'), t(' · Maps for everyone')),
        h('p', { style: { margin: '0 0 8px' } }, t('Disha is open-source and runs entirely in your browser. When you search or plan a route, your query goes to the free public services below. Nothing is sent to us, because there is no “us”.')),
        h('p', { style: { margin: '0 0 8px' }, onClick: makeDevTap() }, t('Map data © '), h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' }, 'OpenStreetMap contributors'), t(' · Tiles '), h('a', { href: 'https://openfreemap.org', target: '_blank', rel: 'noopener noreferrer' }, 'OpenFreeMap'), t(' · India’s border '), h('a', { href: 'https://github.com/datameet/maps', target: '_blank', rel: 'noopener noreferrer' }, 'DataMeet'), ', ', h('a', { href: 'https://www.naturalearthdata.com', target: '_blank', rel: 'noopener noreferrer' }, 'Natural Earth'), t(' · Ground '), h('a', { href: 'https://esa-worldcover.org', target: '_blank', rel: 'noopener noreferrer' }, '© ESA WorldCover 2021'), ' (CC BY 4.0, Copernicus Sentinel)', t(' · Village roads '), h('a', { href: 'https://geosadak-pmgsy.nic.in/opendata/', target: '_blank', rel: 'noopener noreferrer' }, t('PMGSY, Ministry of Rural Development, 2022')), ' (GODL-India)', t(' · Houses '), h('a', { href: 'https://source.coop/vida/google-microsoft-open-buildings', target: '_blank', rel: 'noopener noreferrer' }, 'Google, Microsoft, VIDA'), ' (ODbL)', t(' · City sizes '), h('a', { href: 'https://www.geonames.org', target: '_blank', rel: 'noopener noreferrer' }, 'GeoNames'), ' (CC BY 4.0)', t(' · Search '), h('a', { href: 'https://photon.komoot.io', target: '_blank', rel: 'noopener noreferrer' }, 'Photon'), t(' · Routing '), h('a', { href: 'https://valhalla.github.io/valhalla/', target: '_blank', rel: 'noopener noreferrer' }, 'Valhalla'), ' (', h('a', { href: 'https://fossgis.de', target: '_blank', rel: 'noopener noreferrer' }, 'FOSSGIS'), t(') · Satellite © Esri, Maxar, NASA · Rendering '), h('a', { href: 'https://maplibre.org', target: '_blank', rel: 'noopener noreferrer' }, 'MapLibre'), '.'),
        h('p', { style: { margin: '0 0 8px' } }, t('Live traffic is counted for driving only. There are no reviews, photos of businesses or Street View. Opening hours come from OpenStreetMap volunteers and can be out of date. Always follow real road signs.')),
        h('p', { style: { margin: '0' } }, t('Missing a place or a road? '), h('a', { href: 'https://www.openstreetmap.org/', target: '_blank', rel: 'noopener noreferrer' }, t('Add it to OpenStreetMap')), t(' and everyone benefits.')))));

  return { el, snap: 'full', peek: 150 };
}
