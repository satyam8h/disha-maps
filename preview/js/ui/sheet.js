// The panel: a bottom sheet with three snap heights on phones, a fixed left column on desktop.
// Views put their content in it with mount(); the rest of the app learns about size changes
// through onChange so the map controls and camera padding follow the sheet.

import { isDesktopLayout } from './dom.js';

const ORDER = ['peek', 'half', 'full'];

export class Panel {
  /**
   * @param root     the #panel element (the sheet itself)
   * @param scroller the element inside it that holds view content
   */
  constructor(root, scroller, { onChange, onDismiss } = {}) {
    this.root = root;
    this.scroller = scroller;
    this.app = root.parentElement;
    this.onChange = onChange || (() => {});
    this.onDismiss = onDismiss || null;
    this.snap = 'half';
    this.peekPx = 132;
    this.allowed = ORDER;
    this.height = 0;
    this.locked = false;
    this.drag = null;
    this.mq = window.matchMedia('(min-width: 700px)');
    this._bind();
    window.addEventListener('resize', () => this.apply(false));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this.apply(false));
    this.apply(false);
  }

  get desktop() { return isDesktopLayout(); }

  _inset(name) {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    return Number.isFinite(v) ? v : 0;
  }

  /** Pixel height of each snap on this screen. */
  metrics() {
    const vh = this.app.clientHeight || window.innerHeight;
    const safeB = this._inset('--safe-b');
    const safeT = this._inset('--safe-t');
    const peek = Math.min(this.peekPx + safeB, vh * 0.4);
    const full = vh - safeT - 10;
    const half = Math.max(peek + 90, Math.min(Math.round(vh * 0.5), full - 60));
    return { peek, half, full, vh };
  }

  /** Change the content. `view` options: { snap, peek, allowed } */
  mount(node, { snap, peek, allowed, keepScroll = false } = {}) {
    this.scroller.replaceChildren(node);
    if (!keepScroll) this.scroller.scrollTop = 0;
    if (peek) this.peekPx = peek;
    this.allowed = allowed && allowed.length ? allowed : ORDER;
    let next = snap || this.snap;
    if (!this.allowed.includes(next)) next = this.allowed.reduce((best, s) => (Math.abs(ORDER.indexOf(s) - ORDER.indexOf(next)) < Math.abs(ORDER.indexOf(best) - ORDER.indexOf(next)) ? s : best), this.allowed[0]);
    this.setSnap(next);
  }

  setSnap(name, { animate = true } = {}) {
    if (!ORDER.includes(name)) return;
    this.snap = name;
    this.root.dataset.snap = name;
    this.apply(animate);
  }

  /** Make the panel the right height for the current snap and layout. */
  apply(animate = true) {
    if (this.desktop) {
      this.app.style.setProperty('--ph', '0px');
      this.height = 0;
      this.root.classList.remove('dragging');
      this.onChange({ snap: this.snap, height: 0, desktop: true });
      return;
    }
    const m = this.metrics();
    const target = m[this.snap];
    if (!animate) this.root.classList.add('dragging');
    this._setHeight(target);
    if (!animate) requestAnimationFrame(() => this.root.classList.remove('dragging'));
    this.onChange({ snap: this.snap, height: target, desktop: false });
  }

  _setHeight(px) {
    this.height = px;
    this.root.style.setProperty('--ph', `${px}px`);
    this.app.style.setProperty('--ph', `${px}px`);
  }

  /** Space the sheet takes at the bottom of the map (0 on desktop, where it is a side column). */
  coveredBottom() { return this.desktop ? 0 : this.height; }

  lock(on) {
    this.locked = !!on;
    this.root.hidden = !!on;
  }

  // ---- dragging ----

  _bind() {
    const r = this.root;
    r.addEventListener('pointerdown', (e) => this._down(e));
    r.addEventListener('pointermove', (e) => this._move(e));
    r.addEventListener('pointerup', (e) => this._up(e));
    r.addEventListener('pointercancel', (e) => this._up(e, true));
    // A drag that ends on a button must not also "click" it.
    r.addEventListener('click', (e) => { if (this._swallow) { e.stopPropagation(); e.preventDefault(); } }, true);
    // Pulling down while the content is scrolled to the top collapses the sheet (touch only).
    r.addEventListener('touchstart', (e) => this._touchStart(e), { passive: true });
    r.addEventListener('touchmove', (e) => this._touchMove(e), { passive: false });
    r.addEventListener('touchend', (e) => this._touchEnd(e), { passive: true });
  }

  _down(e) {
    if (this.desktop || this.locked) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const handle = e.target.closest('[data-drag]');
    const inBody = this.scroller.contains(e.target);
    if (!handle && !(inBody && this.snap !== 'full')) return;
    if (e.target.closest('input, textarea, select')) return;
    this.drag = { id: e.pointerId, y0: e.clientY, h0: this.height, started: false, samples: [{ y: e.clientY, t: e.timeStamp }] };
    // Touch follows its finger wherever it goes; a mouse does not, so hold on to it from the start
    // when it is on the handle (which has nothing to click). Body drags capture once they move.
    if (handle) {
      try { this.root.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      // No focus changes or text selection while the handle is held (the search bar slides back
      // under the pointer mid-drag and would otherwise take focus).
      if (e.cancelable) e.preventDefault();
    }
  }

  _move(e) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dy = d.y0 - e.clientY;
    if (!d.started) {
      if (Math.abs(dy) < 7) return;
      d.started = true;
      this.root.classList.add('dragging');
      try { this.root.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }
    this._dragTo(d, dy, e.clientY, e.timeStamp);
  }

  _dragTo(d, dy, y, t) {
    const m = this.metrics();
    const min = m.peek * 0.55;
    const h = Math.max(min, Math.min(m.full, d.h0 + dy));
    this._setHeight(h);
    d.samples.push({ y, t });
    if (d.samples.length > 6) d.samples.shift();
    this.onChange({ snap: this.snap, height: h, desktop: false, dragging: true });
  }

  _up(e, cancelled = false) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    if (!d.started) return;
    this._finish(d, cancelled);
  }

  _finish(d, cancelled) {
    this.root.classList.remove('dragging');
    this._swallow = true;
    setTimeout(() => { this._swallow = false; }, 60);
    const m = this.metrics();
    const s = d.samples;
    let v = 0; // px per ms, positive = upward
    if (s.length >= 2) {
      const a = s[0], b = s[s.length - 1];
      if (b.t > a.t) v = (a.y - b.y) / (b.t - a.t);
    }
    const cur = this.height;
    const allowed = this.allowed;
    let target;
    if (cur < m.peek - 40 && v <= 0.2 && !cancelled && this.onDismiss) {
      this.setSnap(this.allowed.includes('peek') ? 'peek' : this.allowed[0]);
      this.onDismiss();
      return;
    }
    if (Math.abs(v) > 0.45) {
      // A flick goes to the next stop in its direction from wherever the sheet is now, so a long
      // fast pull from the bottom can reach the top instead of always taking one step.
      const stops = allowed.map((n) => ({ n, px: m[n] })).sort((a, b) => a.px - b.px);
      if (v > 0) target = (stops.find((x) => x.px > cur + 24) || stops[stops.length - 1]).n;
      else target = ([...stops].reverse().find((x) => x.px < cur - 24) || stops[0]).n;
    } else {
      target = allowed.reduce((best, name) => (Math.abs(m[name] - cur) < Math.abs(m[best] - cur) ? name : best), allowed[0]);
    }
    this.setSnap(target);
  }

  // Touch fallback for "pull the content down when it is already at the top".
  _touchStart(e) {
    if (this.desktop || this.locked || this.snap !== 'full' || e.touches.length !== 1) { this.t = null; return; }
    if (!this.scroller.contains(e.target)) { this.t = null; return; }
    this.t = { y0: e.touches[0].clientY, top: this.scroller.scrollTop, active: false, h0: this.height, samples: [{ y: e.touches[0].clientY, t: e.timeStamp }] };
  }

  _touchMove(e) {
    const t = this.t;
    if (!t) return;
    const y = e.touches[0].clientY;
    const pull = y - t.y0;
    if (!t.active) {
      if (t.top > 0 || this.scroller.scrollTop > 0 || pull < 10) return;
      t.active = true;
      t.y0 = y;
      this.root.classList.add('dragging');
    }
    if (e.cancelable) e.preventDefault();
    this._dragTo(t, -(y - t.y0), y, e.timeStamp);
  }

  _touchEnd() {
    const t = this.t;
    this.t = null;
    if (!t || !t.active) return;
    this._finish(t, false);
  }
}
