// Disha Live: showing one camera feed. Everything loads straight from the camera's owner.
//
//   photo  an <img>, fetched again as often as the owner puts up a new one (not in low-data mode)
//   clip   a short recent video (<video>, muted, looping), with its photo as the poster
//   hls    a live stream: played by the phone itself where it can, else by hls.js (loaded only
//          then, and only for a stream that allows it); if it fails, the photo, if there is one
//   yt     YouTube's own player (youtube-nocookie.com), muted; youtube.js finds what is live
//
// "LIVE" is shown only once the stream is playing and says it is a live one: never for a photo or
// a clip. Video starts muted. Everything stops and is let go when the player is destroyed, when
// the page is hidden, and in low-data mode nothing loads until it is tapped.

import { h, ic } from '../ui/dom.js';
import { CONFIG } from '../config.js';
import { feedOf, streamDown } from './data.js';
import { youtubeSrc, followPlayer, watchUrl } from './youtube.js';
import { t } from '../i18n.js';

let hlsLoading = null;

/** hls.js, from the CDN, once. Rejects if it cannot be loaded. */
export function loadHlsJs() {
  if (typeof window !== 'undefined' && window.Hls) return Promise.resolve(window.Hls);
  if (hlsLoading) return hlsLoading;
  hlsLoading = (async () => {
    for (const src of CONFIG.live.hlsjs) {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = src;
          s.async = true;
          s.crossOrigin = 'anonymous';
          s.onload = resolve;
          s.onerror = () => { s.remove(); reject(new Error('load failed')); };
          document.head.append(s);
        });
        if (window.Hls) return window.Hls;
      } catch { /* try the next copy */ }
    }
    throw new Error('hls.js could not be loaded');
  })();
  hlsLoading.catch(() => { hlsLoading = null; });
  return hlsLoading;
}

export const playsHlsItself = (video) => !!(video && video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl'));

/** The same photo address, made new each update period so the phone does not show an old copy. */
export function freshUrl(url, everySec, now = Date.now()) {
  const period = Math.max(30, everySec || 120) * 1000;
  const u = new URL(url);
  u.searchParams.set('disha', String(Math.floor(now / period)));
  return u.toString();
}

/**
 * @param rec   the camera
 * @param index which of its views
 * @param opts  { lowData, onState({ state, live }), onFallback(reason), onYouTube(status of youtube.js) }
 */
export function createPlayer(rec, index = 0, opts = {}) {
  const view = rec.views[index] || rec.views[0] || {};
  const feed = feedOf(view);
  const box = h('div', { class: `cam-media ${feed || 'none'}` });
  const stage = h('div', { class: 'cam-stage' });
  const badge = h('div', { class: 'cam-live', hidden: true }, t('LIVE'));
  const note = h('div', { class: 'cam-note', hidden: true });
  const bar = h('div', { class: 'cam-bar' });
  box.append(stage, badge, note, bar);

  let video = null, img = null, frame = null, unfollow = null, hls = null, timer = 0, stall = 0, destroyed = false;
  let live = false, muted = true, state = 'idle', wasPlaying = false, full = false;
  let noteKind = ''; // what the note on the picture is about: a passing problem is cleared once things work, a reason for a fallback stays

  const setState = (s, extra = {}) => {
    state = s;
    box.dataset.state = s;
    try { opts.onState?.({ state: s, live, ...extra }); } catch (e) { console.error(e); }
  };
  const say = (text, actions = [], kind = 'passing') => {
    note.replaceChildren(h('span', null, text), ...actions);
    note.hidden = !text;
    noteKind = text ? kind : '';
  };
  const clearPassing = () => { if (noteKind === 'passing') say(''); };
  const btn = (name, label, onClick, cls = '') => h('button', { type: 'button', class: `cam-btn ${cls}`, title: label, 'aria-label': label, onClick: (e) => { e.stopPropagation(); onClick(); } }, ic(name, { size: 20 }));

  // ---- photo ----
  function showPhoto(url, every) {
    stage.replaceChildren();
    img = h('img', { class: 'cam-img', alt: t('Camera picture: {name}', { name: rec.name }), decoding: 'async' });
    img.addEventListener('load', () => { if (!destroyed) { clearPassing(); setState('showing'); } });
    img.addEventListener('error', () => {
      if (destroyed) return;
      setState('error');
      say(t('The picture didn’t load. The camera may be off right now.'), [h('button', { type: 'button', class: 'linkbtn', onClick: () => reloadPhoto(url, every) }, t('Try again'))]);
    });
    stage.append(img);
    setState('loading');
    img.src = freshUrl(url, every);
    if (!opts.lowData) {
      const ms = Math.max(60, every || 120) * 1000;
      clearInterval(timer);
      timer = setInterval(() => { if (document.visibilityState === 'visible') reloadPhoto(url, every, true); }, ms);
    }
  }
  function reloadPhoto(url, every, quiet = false) {
    if (!img || destroyed) return;
    const next = new Image();
    next.onload = () => { if (img && !destroyed) { img.src = next.src; clearPassing(); setState('showing'); } };
    next.onerror = () => { if (!quiet && !destroyed) img.dispatchEvent(new Event('error')); };
    next.src = freshUrl(url, every, Date.now() + (quiet ? 0 : 1));
  }

  // ---- video ----
  function makeVideo(poster) {
    stage.replaceChildren();
    video = h('video', { class: 'cam-video', playsinline: true, 'webkit-playsinline': true, preload: opts.lowData ? 'none' : 'auto', poster: poster || null, disablepictureinpicture: true });
    video.muted = true;
    video.playsInline = true;
    video.addEventListener('playing', () => {
      clearTimeout(stall);
      clearPassing();
      if (video && video.duration === Infinity) live = true;
      badge.hidden = !(live && (feed === 'hls'));
      setState('playing');
    });
    video.addEventListener('durationchange', () => { if (video && video.duration === Infinity) live = true; });
    video.addEventListener('pause', () => { if (!destroyed && state === 'playing') setState('paused'); });
    stage.append(video);
    return video;
  }
  function tryPlay() {
    if (!video) return;
    setState('loading');
    clearTimeout(stall);
    stall = setTimeout(() => {
      if (state === 'loading' && !destroyed) say(t('Still loading. The video may be slow or down.'), view.img && feed === 'hls' ? [h('button', { type: 'button', class: 'linkbtn', onClick: () => fallback('slow') }, t('Show the photo'))] : []);
    }, 15000);
    const v = video;
    const p = v.play();
    // a refusal (autoplay blocked, or the source failed and the fallback already took over) is
    // only "paused" if this is still the video on screen
    if (p && p.catch) p.catch(() => { if (!destroyed && video === v && state === 'loading') { clearTimeout(stall); setState('paused'); } });
  }

  function showClip() {
    makeVideo(view.img ? freshUrl(view.img, rec.every) : null);
    video.loop = true;
    video.addEventListener('error', () => {
      if (destroyed) return;
      if (view.img) fallback('clip-error');
      else { setState('error'); say(t('The video didn’t load. The camera may be off right now.')); }
    });
    video.src = freshUrl(view.vid, rec.every || 180);
    if (!opts.lowData) tryPlay(); else setState('paused');
  }

  function showStream() {
    makeVideo(view.img ? freshUrl(view.img, rec.every) : null);
    video.addEventListener('error', () => { if (!destroyed && !hls) fallback('stream-error'); });
    if (opts.lowData) { setState('paused'); return; }
    startStream();
  }
  function startStream() {
    if (playsHlsItself(video)) {
      video.src = view.hls;
      tryPlay();
      return;
    }
    if (rec.check && rec.check.cors === false) { fallback('no-cors'); return; }
    setState('loading');
    loadHlsJs().then((Hls) => {
      if (destroyed) return;
      if (!Hls.isSupported()) { fallback('unsupported'); return; }
      hls = new Hls({ maxBufferLength: 12, backBufferLength: 10, liveSyncDurationCount: 3, enableWorker: true });
      hls.on(Hls.Events.LEVEL_LOADED, (_, d) => { live = !!(d && d.details && d.details.live); badge.hidden = !(live && state === 'playing'); });
      hls.on(Hls.Events.ERROR, (_, d) => { if (d && d.fatal && !destroyed) fallback('stream-error'); });
      hls.loadSource(view.hls);
      hls.attachMedia(video);
      tryPlay();
    }).catch(() => { if (!destroyed) fallback('no-player'); });
  }

  // When the video cannot play: the photo of the same camera if there is one, with the reason.
  function fallback(reason) {
    teardownVideo();
    badge.hidden = true;
    live = false;
    const why = reason === 'no-cors' ? t('This stream plays only on its owner’s website.')
      : reason === 'clip-error' ? t('The video clip didn’t load, so here is the latest photo.')
      : reason === 'slow' ? t('Showing the latest photo instead of the video.')
      : t('The video stream isn’t working right now.');
    try { opts.onFallback?.(reason); } catch (e) { console.error(e); }
    if (view.img) {
      showPhoto(view.img, rec.every);
      say(why, [], 'fallback');
    } else {
      stage.replaceChildren();
      setState('error');
      say(why, [], 'fallback');
    }
    drawBar();
  }

  // ---- YouTube ----
  function showYouTube() {
    stage.replaceChildren();
    const load = () => {
      frame = h('iframe', {
        class: 'cam-yt', src: youtubeSrc(view.yt, location.origin), title: rec.name,
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
        referrerpolicy: 'strict-origin-when-cross-origin',
      });
      // loaded again after the page was hidden: look again, the stream may have ended meanwhile
      frame.addEventListener('load', () => { if (!destroyed && frame.src !== 'about:blank') follow(); });
      stage.replaceChildren(frame);
      setState('showing');
    };
    const follow = () => {
      unfollow?.();
      unfollow = followPlayer(frame, view.yt, (s) => {
        live = s === 'live' || s === 'blocked';
        if (s === 'failed' || s === 'blocked') say(t('YouTube couldn’t show this stream here.'), [h('a', { class: 'linkbtn', href: watchUrl(view.yt), target: '_blank', rel: 'noopener noreferrer' }, t('Open in YouTube'))]);
        else clearPassing();
        try { opts.onYouTube?.(s); } catch (e) { console.error(e); }
      });
    };
    if (opts.lowData) {
      stage.append(h('button', { type: 'button', class: 'cam-play', 'aria-label': t('Play'), onClick: load }, ic('play', { size: 34 })));
      setState('paused');
    } else load();
  }

  function teardownVideo() {
    clearTimeout(stall);
    if (hls) { try { hls.destroy(); } catch { /* already gone */ } hls = null; }
    if (video) {
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* ignore */ }
      video = null;
    }
  }

  // ---- controls ----
  function drawBar() {
    bar.replaceChildren();
    if (video) {
      bar.append(btn(state === 'playing' ? 'pause' : 'play', state === 'playing' ? t('Pause') : t('Play'), () => {
        if (!video) return;
        if (video.paused) { if (feed === 'hls' && !video.src && !hls) startStream(); else tryPlay(); } else video.pause();
      }, 'pp'));
      bar.append(btn(muted ? 'volume-off' : 'volume', muted ? t('Turn sound on') : t('Turn sound off'), () => {
        muted = !muted;
        if (video) video.muted = muted;
        drawBar();
      }));
    }
    if (img) bar.append(btn('refresh', t('Load the latest picture'), () => reloadPhoto(view.img, rec.every)));
    bar.append(btn(full ? 'shrink' : 'expand', full ? t('Exit full screen') : t('Full screen'), toggleFull));
  }

  // Full screen: the browser's own where it works; otherwise the picture fills the window.
  function onFsChange() {
    const on = document.fullscreenElement === box;
    if (!on && full && !box.classList.contains('cam-full')) { full = false; drawBar(); }
  }
  async function toggleFull() {
    if (full) {
      full = false;
      if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* ignore */ } }
      box.classList.remove('cam-full');
      try { screen.orientation?.unlock?.(); } catch { /* ignore */ }
      drawBar();
      return;
    }
    full = true;
    try {
      if (!box.requestFullscreen) throw new Error('no fullscreen');
      await box.requestFullscreen({ navigationUI: 'hide' });
      try { await screen.orientation?.lock?.('landscape'); } catch { /* phones that can't */ }
    } catch {
      box.classList.add('cam-full');
    }
    drawBar();
  }

  // A hidden page plays nothing: video pauses, and YouTube's player is unloaded and comes back.
  function onVisibility() {
    if (destroyed) return;
    const hidden = document.visibilityState === 'hidden';
    if (frame) {
      if (hidden && frame.src !== 'about:blank') { unfollow?.(); unfollow = null; frame.dataset.src = frame.src; frame.src = 'about:blank'; }
      else if (!hidden && frame.dataset.src) { frame.src = frame.dataset.src; delete frame.dataset.src; }
    }
    if (!video) return;
    if (hidden) { wasPlaying = !video.paused; if (wasPlaying) video.pause(); } else if (wasPlaying) tryPlay();
  }
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onFsChange);

  // ---- go ----
  if (feed === 'photo') showPhoto(view.img, rec.every);
  else if (feed === 'clip') showClip();
  else if (feed === 'hls' && index === 0 && view.img && streamDown(rec)) {
    // the stream was down at the last check: start on the photo and let the person try the video
    showPhoto(view.img, rec.every);
    say(t('The video wasn’t working when Disha last checked.'), [h('button', { type: 'button', class: 'linkbtn', onClick: () => {
      clearInterval(timer);
      img = null;
      say('');
      showStream();
      if (video) { video.addEventListener('playing', drawBar); video.addEventListener('pause', drawBar); }
      drawBar();
    } }, t('Try the video'))], 'fallback');
  } else if (feed === 'hls') showStream();
  else if (feed === 'yt') showYouTube();
  else { setState('none'); }
  if (video) { video.addEventListener('playing', drawBar); video.addEventListener('pause', drawBar); }
  drawBar();

  return {
    el: box,
    feed,
    get state() { return state; },
    get live() { return live; },
    toggleFull,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearInterval(timer);
      teardownVideo();
      if (unfollow) { unfollow(); unfollow = null; }
      if (frame) { frame.src = 'about:blank'; frame.remove(); frame = null; }
      if (img) { img.removeAttribute('src'); img = null; }
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement === box) document.exitFullscreen?.().catch(() => {});
      box.remove();
    },
  };
}
