// Disha Live: "Add your camera". An owner gives the YouTube link of their own camera, its name and
// its spot. It goes to the people who keep the camera list; nothing is on the map before they have
// looked at it. What is filled in stays until it is sent, also while a spot is picked on the map.

import { h, ic, toast, openModal, closeModal, copyText } from '../dom.js';
import { viewHead, segmented, section } from '../parts.js';
import { missing, sendCamera } from '../../live/addcam.js';
import { t } from '../../i18n.js';

function howTo() {
  openModal(h('div', null,
    h('ol', { class: 'modal-body addcam-steps' },
      h('li', null, t('Point a camera or an old phone at the road, not into homes, shops or anyone’s windows.')),
      h('li', null, t('In YouTube, turn on live streaming for your channel. The first time, YouTube can take a day to allow it.')),
      h('li', null, t('Start the live stream and make it Public. Allow embedding, so that it can play in Disha.')),
      h('li', null, t('Copy the link of your channel and paste it here.'))),
    h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn primary', onClick: () => closeModal() }, t('Done')))),
  { title: t('How to stream your camera') });
}

export default function addCamView(ctx) {
  const live = ctx.liveCtl;
  const d = (live.draft ||= { link: '', name: '', shows: 'road', spot: null, owner: false });
  const el = h('div', { class: 'view addcam-view' });
  const body = h('div', { class: 'live-body addcam' });
  let disposed = false, sending = false;

  const SAY = {
    link: () => t('That is not a YouTube link. Copy the link of your channel or of the live stream.'),
    name: () => t('Give the camera a name, like the road and the town.'),
    spot: () => t('Mark the spot on the map.'),
    owner: () => t('Only the owner can add a camera.'),
  };

  function pickSpot() {
    ctx.pickOnMap({ title: t('Tap the spot the camera shows'), onPick: (p) => {
      if (p && Number.isFinite(p.lat)) d.spot = { lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5) };
      if (!disposed) { render(); ctx.panel.setSnap('full'); }
    } });
  }

  async function send() {
    if (sending) return;
    const lack = missing(d);
    if (lack) { toast(SAY[lack](), { ms: 5000 }); return; }
    sending = true; render();
    try {
      const code = await sendCamera(d);
      live.draft = null;
      if (!disposed) done(code);
    } catch (e) {
      sending = false;
      if (!disposed) render();
      toast(e.why === 'busy' ? t('Too many cameras came in today. Please try again tomorrow.') : t('Couldn’t send it. Check your connection and try again.'), { ms: 6000 });
    }
  }

  function done(code) {
    ctx.panel.setSnap('full');
    const scroller = document.getElementById('panel-scroll');
    if (scroller) scroller.scrollTop = 0;
    body.replaceChildren(
      h('div', { class: 'addcam-done' }, ic('check', { size: 30 }), h('h3', null, t('Thank you. One last step')),
        h('p', null, t('Put this code in your channel’s description on YouTube. It shows that the camera is really yours.')),
        h('div', { class: 'addcam-code' }, code),
        h('button', { type: 'button', class: 'btn primary', onClick: async () => { toast(await copyText(code) ? t('Copied') : code); } }, t('Copy the code')),
        h('p', { class: 'hint' }, t('Someone then looks at the camera. If all is well, it shows on the map whenever it is live. You can remove the code after that.'))),
      h('button', { type: 'button', class: 'btn', onClick: () => ctx.router.back() }, t('Done')));
  }

  function render() {
    const field = (key, attrs) => h('input', { class: 'field', value: d[key], autocomplete: 'off', onInput: (e) => { d[key] = e.target.value; }, ...attrs });
    body.replaceChildren(
      h('div', { class: 'live-hint' }, h('div', null, t('Do you have a camera that shows a road, a market or a view? Stream it on your own YouTube channel, and it can be on Disha’s map for everyone.')),
        h('button', { type: 'button', class: 'pill', onClick: howTo }, ic('info', { size: 18 }), h('span', null, t('How to stream your camera')))),
      section(t('YouTube link'), field('link', { type: 'url', placeholder: 'youtube.com/@…', 'aria-label': t('YouTube link'), maxlength: '300' })),
      section(t('Name of the camera'), field('name', { type: 'text', placeholder: t('Like: Station Road, Gaya'), 'aria-label': t('Name of the camera'), maxlength: '60' })),
      section(t('What it shows'), segmented([['road', t('Road')], ['market', t('Market')], ['nature', t('Scenery')], ['other', t('Other')]], d.shows, (v) => { d.shows = v; })),
      section(t('Where it is'), h('button', { type: 'button', class: `btn addcam-spot${d.spot ? ' on' : ''}`, onClick: pickSpot }, ic(d.spot ? 'check' : 'crosshair', { size: 18 }), d.spot ? t('Spot marked. Tap to change it') : t('Mark the spot on the map')),
        h('div', { class: 'hint' }, t('Everyone can see this spot. If the camera is at your home, mark the road near it.'))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.owner, onChange: (e) => { d.owner = e.target.checked; } }),
        h('span', null, t('This is my own camera, it shows a public place, and Disha may show it.'))),
      h('button', { type: 'button', class: 'btn primary addcam-send', disabled: sending, onClick: send }, sending ? t('Sending…') : t('Send')),
      h('div', { class: 'hint' }, t('Each camera is looked at before it goes on the map. Disha does not ask for your name or number.')));
  }

  el.append(viewHead({ title: t('Add your camera'), onBack: () => ctx.router.back() }), body);
  render();
  return { el, snap: 'full', peek: 150, dispose() { disposed = true; } };
}
