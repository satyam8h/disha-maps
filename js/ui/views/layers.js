// The map layers dialog: map type, extra details, and theme.

import { h, ic, openModal, closeModal } from '../dom.js';
import { getSettings, setSetting } from '../../storage.js';
import { segmented, switchRow } from '../parts.js';
import { t } from '../../i18n.js';

export function openLayers(ctx) {
  const s = getSettings();
  const type = s.basemap === 'satellite' ? 'sat' : s.hillshade && s.terrain3d ? 'terrain' : 'map';

  const choose = (id) => {
    if (id === 'map') { setSetting('basemap', 'map'); setSetting('hillshade', false); setSetting('terrain3d', false); }
    if (id === 'sat') { setSetting('basemap', 'satellite'); }
    if (id === 'terrain') {
      setSetting('basemap', 'map'); setSetting('hillshade', true); setSetting('terrain3d', true);
      if (ctx.map.view().pitch < 20) ctx.map.ease({ pitch: 55, duration: 700 });
    }
    closeModal();
  };

  const opt = (id, label, cls) => h('button', { type: 'button', class: `layer-opt${type === id ? ' on' : ''}`, onClick: () => choose(id), 'aria-pressed': String(type === id) },
    h('span', { class: `sw ${cls}` }), h('span', null, label));

  const body = h('div', null,
    h('div', { class: 'layer-grid' }, opt('map', t('Default'), 'map'), opt('sat', t('Satellite'), 'sat'), opt('terrain', t('Terrain'), 'terrain')),
    h('div', { style: { margin: '14px -18px 0' } },
      ctx.map.plain || ctx.map.degraded ? null : switchRow({ icon: 'traffic', title: t('Live traffic'), sub: t('Green is moving, orange is slow, red is jammed. Zoom in to a city to see it.'), checked: s.traffic, onChange: (v) => setSetting('traffic', v) }),
      ctx.map.plain || ctx.map.degraded ? null : switchRow({ icon: 'noentry', title: t('Closed roads and road works'), sub: t('Zoom in to see the signs, and tap one for more.'), checked: s.closures, onChange: (v) => setSetting('closures', v) }),
      switchRow({ icon: 'train', title: t('Transit lines'), checked: s.rail, onChange: (v) => setSetting('rail', v) }),
      switchRow({ icon: 'cube', title: t('3D buildings'), checked: s.buildings3d, onChange: (v) => setSetting('buildings3d', v) })),
    h('div', { style: { marginTop: '10px' } }, segmented([['system', t('Auto')], ['light', t('Light')], ['dark', t('Dark')]], s.theme, (v) => setSetting('theme', v))),
    h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn', onClick: () => closeModal() }, t('Done'))));
  return openModal(body, { title: t('Map layers') });
}
