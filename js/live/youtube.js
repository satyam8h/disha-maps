// Disha Live: finding the video that is live now on a YouTube channel, and saying honestly
// whether what plays is live or a recording.
//
// Temples start a new video each day, so a fixed video goes stale, and YouTube's own "live stream
// of this channel" address often answers "This video is unavailable" while the channel is live.
// Every channel also has a public list of its live streams, newest first (its id is the
// channel's, with UULV in place of UC). The player opens that list; the newest entry is not always
// the live one, so Disha asks the player what it is showing and steps on until one is live. If
// none of the newest ones is, the newest recording plays and is called a recording.
//
// YouTube also says "live" about a stream that is only scheduled, or that never started. Those
// lack the marks of a real live feed, so they are passed over and never called live.
//
// It talks to the player with the messages YouTube's own iframe API uses, so no script of
// YouTube's runs in the app. If the player never answers, the newest entry simply plays.

export const YT_ORIGIN = 'https://www.youtube-nocookie.com';
export const LOOK_AT = 5; // how many of the newest streams to look at, not counting scheduled ones
export const LIST_MAX = 15; // and how far down the list to go at most
const SETTLE = 1200; // ms a "live" video gets to show that it is really on air

export const liveList = (channel) => `UULV${channel.slice(2)}`;
export const watchUrl = (yt) => (yt.v ? `https://www.youtube.com/watch?v=${yt.v}` : `https://www.youtube.com/channel/${yt.c}/live`);

export function youtubeSrc(yt, origin = '') {
  const q = `autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1${origin ? `&origin=${encodeURIComponent(origin)}` : ''}`;
  return yt.v ? `${YT_ORIGIN}/embed/${yt.v}?${q}` : `${YT_ORIGIN}/embed/videoseries?list=${liveList(yt.c)}&${q}`;
}

/**
 * The decisions, without any page around them.
 *   command(func, args)  tells the player something
 *   onStatus(status)     looking | live | blocked (live, but YouTube won't play it here) | recording | scheduled | failed
 */
export class LiveFinder {
  constructor({ list = true, command, onStatus }) {
    this.stepping = list; // a fixed video has nothing to step through
    this.command = command;
    this.onStatus = onStatus;
    this.ids = [];
    this.found = new Map(); // video id -> live | recording | scheduled | error
    this.now = {}; // what the player last said about the video on screen
    this.status = '';
    this.set('looking');
  }

  set(s) { if (s !== this.status) { this.status = s; this.onStatus(s); } }

  /** One message from the player, already parsed. */
  message(m) {
    if (!m || typeof m !== 'object') return;
    if (m.event === 'onError') { this.error(); return; }
    const i = m.info;
    if (!i || typeof i !== 'object') return;
    if (Array.isArray(i.playlist) && i.playlist.length) this.ids = i.playlist.slice(0, LIST_MAX);
    if (i.videoData && i.videoData.video_id) {
      if (i.videoData.video_id !== this.now.id) this.now = { id: i.videoData.video_id };
      if (typeof i.videoData.isLive === 'boolean') this.now.live = i.videoData.isLive;
      if (i.videoData.isManifestless || i.videoData.allowLiveDvr) this.now.onAir = true;
      if (i.videoData.errorCode) { this.error(); return; }
    }
    if (Number.isFinite(i.duration)) this.now.length = i.duration;
    if (i.playerState === 1) this.now.onAir = true; // it plays, whatever the marks say
    this.judge();
  }

  judge() {
    const { id, live, length } = this.now;
    if (!id || (this.wanted && id !== this.wanted)) return; // still on the way to another video
    // "Not live" counts only once the video itself has loaded, which is when it has a length.
    if (live === true) {
      if (!this.now.onAir) return; // perhaps only scheduled: settle() decides
      this.wanted = null;
      this.stepping = false;
      this.set(this.found.get(id) === 'error' ? 'blocked' : 'live');
      if (this.status === 'live') this.found.set(id, 'live');
      return;
    }
    if (live !== false || !(length > 0)) return;
    this.found.set(id, 'recording');
    if (this.stepping) this.next(); else this.set('recording');
  }

  /** Says "live" but shows no sign of being on air. */
  get doubtful() { const n = this.now; return this.status === 'looking' && n.live === true && !n.onAir && !this.found.has(n.id) && (!this.wanted || n.id === this.wanted) ? n.id : ''; }

  /** That video has had its time: it is scheduled, or was never started. */
  settle(id) {
    if (!id || this.doubtful !== id) return;
    this.found.set(id, 'scheduled');
    if (this.stepping) this.next(); else this.set('scheduled');
  }

  error() {
    const id = this.wanted || this.now.id;
    if (id) this.found.set(id, 'error');
    if (id === this.now.id && this.now.live === true && this.now.onAir) { this.judge(); return; }
    if (this.stepping) this.next(); else this.set('failed');
  }

  next() {
    const at = this.ids.findIndex((id) => !this.found.has(id));
    const looked = this.ids.filter((id) => this.found.has(id) && this.found.get(id) !== 'scheduled').length;
    if (at >= 0 && looked < LOOK_AT) { this.go(at); return; }
    this.stepping = false;
    const best = this.ids.findIndex((id) => this.found.get(id) === 'recording');
    if (best < 0 && this.found.get(this.now.id) !== 'recording') { this.set([...this.found.values()].includes('scheduled') ? 'scheduled' : 'failed'); return; }
    if (best >= 0 && this.ids[best] !== this.now.id) this.go(best);
    this.set('recording');
  }

  go(at) {
    this.wanted = this.ids[at];
    this.command('playVideoAt', [at]);
  }

  /** The player went quiet: stop looking if something was found out, and settle on that. */
  giveUp() {
    if (this.status !== 'looking' || !this.found.size) return;
    for (const id of this.ids) if (!this.found.has(id)) this.found.set(id, 'error');
    this.next();
  }
}

/** Follows one player on the page. Returns a function that stops it. */
export function followPlayer(frame, yt, onStatus) {
  const post = (o) => { try { frame.contentWindow?.postMessage(JSON.stringify({ id: 'disha', channel: 'widget', ...o }), YT_ORIGIN); } catch { /* the frame is going away */ } };
  const command = (func, args = []) => post({ event: 'command', func, args });
  const finder = new LiveFinder({ list: !yt.v, command, onStatus });
  let answered = false, quiet = 0, doubt = 0, doubted = '';
  const wait = () => { clearTimeout(quiet); if (finder.status === 'looking') quiet = setTimeout(() => finder.giveUp(), 8000); };
  const onMessage = (e) => {
    if (e.source !== frame.contentWindow || e.origin !== YT_ORIGIN) return;
    let m; try { m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
    if (!answered) { answered = true; clearInterval(hello); command('addEventListener', ['onError']); }
    const before = finder.found.size;
    finder.message(m);
    const id = finder.doubtful;
    if (id !== doubted) { clearTimeout(doubt); doubted = id; if (id) doubt = setTimeout(() => { finder.settle(id); wait(); }, SETTLE); }
    if (finder.found.size !== before) wait();
  };
  window.addEventListener('message', onMessage);
  const hello = setInterval(() => post({ event: 'listening' }), 250);
  post({ event: 'listening' });
  wait();
  return () => { clearInterval(hello); clearTimeout(quiet); clearTimeout(doubt); window.removeEventListener('message', onMessage); };
}
