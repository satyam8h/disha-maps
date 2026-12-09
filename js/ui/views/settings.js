// Settings: appearance, map details, navigation, your data, and about.

import { h, ic, button, toast, confirmDialog } from '../dom.js';
import { getSettings, setSetting, exportGeoJSON, importGeoJSON, clearAll, getSavedPlaces } from '../../storage.js';
import { viewHead, switchRow, segmented, section } from '../parts.js';

const VOICES = [
  ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['hi-IN', 'हिन्दी (Hindi)'], ['es-ES', 'Español'], ['fr-FR', 'Français'],
  ['de-DE', 'Deutsch'], ['it-IT', 'Italiano'], ['pt-BR', 'Português (Brasil)'], ['ru-RU', 'Русский'], ['ja-JP', '日本語'],
  ['nl-NL', 'Nederlands'], ['tr-TR', 'Türkçe'], ['pl-PL', 'Polski'], ['sv-SE', 'Svenska'],
];

export default function settingsView(ctx) {
  const el = h('div', { class: 'view' });
  const s = getSettings();

  const block = (title, ...nodes) => h('div', { class: 'sec', style: { paddingLeft: '0', paddingRight: '0' } },
    h('div', { class: 'sec-title', style: { padding: '0 16px' } }, h('span', null, title)), ...nodes);
  const blk = (title, node) => h('div', { class: 's-block' }, title ? h('div', { class: 's-title' }, title) : null, node);

  const voiceSelect = h('select', { class: 'select', 'aria-label': 'Instruction language', onChange: (e) => setSetting('voiceLang', e.target.value) },
    ...VOICES.map(([v, l]) => h('option', { value: v, selected: v === s.voiceLang }, l)));

  const fileInput = h('input', { type: 'file', accept: '.json,.geojson,application/geo+json,application/json', hidden: true, onChange: async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const n = importGeoJSON(JSON.parse(await f.text()));
      toast(n ? `Imported ${n} place${n === 1 ? '' : 's'}` : 'Nothing new to import');
    } catch (err) { toast(err.message || 'That file could not be read'); }
    e.target.value = '';
  } });

  const installRow = ctx.pwa && ctx.pwa.canInstall()
    ? h('button', { type: 'button', class: 'setting', onClick: async () => { await ctx.pwa.install(); } }, ic('download', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, 'Install Disha'), h('div', { class: 's-sub' }, 'Add to your home screen, opens full-screen')))
    : (ctx.pwa && ctx.pwa.ios
      // iOS Safari has no install prompt; the only route is Share → Add to Home Screen.
      ? h('div', { class: 'setting' }, ic('share', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, 'Add Disha to your Home Screen'), h('div', { class: 's-sub' }, 'In Safari tap Share, then “Add to Home Screen”')))
      : null);

  el.append(
    viewHead({ title: 'Settings', onBack: () => ctx.router.back() }),
    block('Appearance',
      blk('Theme', segmented([['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], s.theme, (v) => setSetting('theme', v))),
      blk('Map labels', segmented([['both', 'Both'], ['en', 'English'], ['local', 'Local']], s.mapLang, (v) => setSetting('mapLang', v))),
      blk('Units', segmented([['metric', 'Kilometers'], ['imperial', 'Miles']], s.units, (v) => setSetting('units', v)))),
    block('Map details',
      switchRow({ icon: 'cube', title: '3D buildings', sub: 'Shown when you zoom in and tilt', checked: s.buildings3d, onChange: (v) => setSetting('buildings3d', v) }),
      switchRow({ icon: 'layers', title: 'Terrain shading', sub: 'Hills and valleys on the map', checked: s.hillshade, onChange: (v) => setSetting('hillshade', v) }),
      switchRow({ icon: 'cube', title: '3D terrain', sub: 'Real relief when you tilt the map', checked: s.terrain3d, onChange: (v) => setSetting('terrain3d', v) }),
      switchRow({ icon: 'train', title: 'Railway lines', sub: 'Train, metro and tram tracks', checked: s.rail, onChange: (v) => setSetting('rail', v) }),
      switchRow({ icon: 'globe', title: 'Globe view', sub: 'Round Earth when zoomed far out', checked: s.globe, onChange: (v) => setSetting('globe', v) }),
      switchRow({ icon: 'cloud-sun', title: 'Weather and air quality', sub: 'Shows the temperature and AQI near the middle of the map. Sends that area, rounded to about 11 km, to Open-Meteo.', checked: s.weather !== false, onChange: (v) => setSetting('weather', v) })),
    block('Navigation',
      switchRow({ icon: 'volume', title: 'Voice guidance', sub: 'Spoken turn-by-turn instructions', checked: s.voice, onChange: (v) => setSetting('voice', v) }),
      blk('Instruction language', voiceSelect),
      switchRow({ icon: 'sun', title: 'Keep screen on', sub: 'While navigating', checked: s.keepAwake, onChange: (v) => setSetting('keepAwake', v) }),
      switchRow({ icon: 'clock', title: 'Exact times for every mode', sub: 'Asks the routing server for walking, cycling and more. Uses more data.', checked: s.allModeTimes, onChange: (v) => setSetting('allModeTimes', v) }),
      switchRow({ icon: 'ticket', title: 'Avoid tolls', checked: s.avoidTolls, onChange: (v) => setSetting('avoidTolls', v) }),
      switchRow({ icon: 'route', title: 'Avoid highways', checked: s.avoidHighways, onChange: (v) => setSetting('avoidHighways', v) }),
      switchRow({ icon: 'ferry', title: 'Avoid ferries', checked: s.avoidFerries, onChange: (v) => setSetting('avoidFerries', v) })),
    block('Your data',
      h('div', { class: 's-block', style: { color: 'var(--text-2)', fontSize: '13.5px' } }, 'Saved places, recent searches and settings stay on this device. There is no account and no tracking.'),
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
        toast(`Exported ${n} saved place${n === 1 ? '' : 's'}`);
      } }, ic('download', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, 'Export saved places'), h('div', { class: 's-sub' }, 'A GeoJSON file you can keep or open in other map tools'))),
      h('button', { type: 'button', class: 'setting', onClick: () => fileInput.click() }, ic('upload', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title' }, 'Import saved places'), h('div', { class: 's-sub' }, 'From a Disha export or any GeoJSON points file'))),
      fileInput,
      h('button', { type: 'button', class: 'setting', onClick: async () => {
        if (await confirmDialog({ title: 'Clear all data?', body: 'This removes saved places, lists, Home, Work, recents and settings from this device.', confirmLabel: 'Clear everything', danger: true })) { clearAll(); toast('All data cleared'); ctx.router.refresh(); }
      } }, ic('trash', { size: 22 }), h('span', { class: 's-main' }, h('div', { class: 's-title', style: { color: 'var(--danger)' } }, 'Clear all data')))),
    block('About',
      installRow,
      h('div', { class: 's-block about-block', style: { fontSize: '13.5px', color: 'var(--text-2)', lineHeight: '1.55' } },
        h('p', { style: { margin: '0 0 8px', color: 'var(--text)' } }, h('b', null, 'Disha'), ' · Maps for everyone'),
        h('p', { style: { margin: '0 0 8px' } }, 'Disha is open-source and runs entirely in your browser. When you search or plan a route, your query goes to the free public services below. Nothing is sent to us, because there is no “us”.'),
        h('p', { style: { margin: '0 0 8px' } }, 'Map data © ', h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' }, 'OpenStreetMap contributors'), ' · Tiles ', h('a', { href: 'https://openfreemap.org', target: '_blank', rel: 'noopener noreferrer' }, 'OpenFreeMap'), ' · Search ', h('a', { href: 'https://photon.komoot.io', target: '_blank', rel: 'noopener noreferrer' }, 'Photon'), ' · Routing ', h('a', { href: 'https://valhalla.github.io/valhalla/', target: '_blank', rel: 'noopener noreferrer' }, 'Valhalla'), ' (', h('a', { href: 'https://fossgis.de', target: '_blank', rel: 'noopener noreferrer' }, 'FOSSGIS'), ') · Satellite © Esri, Maxar · Rendering ', h('a', { href: 'https://maplibre.org', target: '_blank', rel: 'noopener noreferrer' }, 'MapLibre'), '.'),
        h('p', { style: { margin: '0 0 8px' } }, 'There is no live traffic, and no reviews, photos of businesses or Street View. Opening hours come from OpenStreetMap volunteers and can be out of date. Always follow real road signs.'),
        h('p', { style: { margin: '0' } }, 'Missing a place or a road? ', h('a', { href: 'https://www.openstreetmap.org/', target: '_blank', rel: 'noopener noreferrer' }, 'Add it to OpenStreetMap'), ' and everyone benefits.'))));

  return { el, snap: 'full', peek: 150 };
}
