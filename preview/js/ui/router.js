// A tiny view router tied to the browser history, so the phone's Back button closes the top
// thing (a search, a place, a route) instead of leaving the app.
//
// The history stack holds "states": views (explore, place, directions...) and overlays (the
// search suggestions). Going back pops one. Views are rebuilt from their params when revisited.
// States are only ever added with pushState and removed with history.back()/go(), so the list
// here and the browser's list never drift apart.

export class Router {
  constructor(ctx) {
    this.ctx = ctx;
    this.factories = {};
    this.states = [];
    this.cur = null;        // { st, inst } for the mounted view
    this.waiters = [];      // callbacks to run after the next history change settles
    this.onNextPop = null;  // set while a multi-step history jump is in flight
    window.addEventListener('popstate', () => this._pop());
  }

  register(name, factory) { this.factories[name] = factory; }

  /** Mount the first (root) view. */
  start(name, params = {}) {
    this.states = [{ kind: 'view', name, params }];
    history.replaceState({ n: 1 }, '');
    this._show(this.states[0]);
  }

  get top() { return this.states[this.states.length - 1]; }
  get depth() { return this.states.length; }
  get viewName() { return this.cur ? this.cur.st.name : null; }
  get overlayOpen() { return !!this.top && this.top.kind === 'overlay'; }

  /** Show a view on top of the history. { replace: swap the top view instead of stacking } */
  open(name, params = {}, { replace = false } = {}) {
    if (this.overlayOpen) { this.closeOverlay().then(() => this.open(name, params, { replace })); return; }
    const st = { kind: 'view', name, params };
    if (replace && this.states.length > 1) {
      this.states[this.states.length - 1] = st;
      history.replaceState({ n: this.states.length }, '');
    } else {
      this.states.push(st);
      history.pushState({ n: this.states.length }, '');
    }
    this._show(st);
  }

  /** Show something on top of the current view that Back should dismiss (search suggestions). */
  overlay(id, close) {
    this.states.push({ kind: 'overlay', id, close });
    history.pushState({ n: this.states.length }, '');
  }

  /** Close the top overlay and resolve once the history has caught up. */
  closeOverlay(id) {
    const t = this.top;
    if (!t || t.kind !== 'overlay' || (id && t.id !== id)) return Promise.resolve();
    // asked for twice before the browser has done it: go back only once, or we would leave the app
    return new Promise((resolve) => { this.waiters.push(resolve); if (!t.leaving) { t.leaving = true; history.back(); } });
  }

  /** The Back arrows in the UI call this. */
  back() {
    if (this.overlayOpen) { this.closeOverlay(); return; }
    if (this.states.length > 1) history.back();
    else this.home();
  }

  /** Return to the root view, dropping everything stacked above it. */
  home(params) {
    if (this.overlayOpen) { this.closeOverlay().then(() => this.home(params)); return; }
    const root = { ...this.states[0], params: params || this.states[0].params };
    const n = this.states.length - 1;
    if (n <= 0) {
      this.states = [root];
      this._show(root);
      return;
    }
    this.onNextPop = () => { this.states = [root]; this._show(root); };
    history.go(-n);
  }

  /** Rebuild the mounted view (after a setting change, say). */
  refresh() { if (this.cur) this._show(this.cur.st, { keepScroll: true }); }

  // ---- internals ----

  _pop() {
    if (this.onNextPop) {
      const f = this.onNextPop;
      this.onNextPop = null;
      f();
      this._flush();
      return;
    }
    if (this.states.length <= 1) { this._flush(); return; } // Back from the root leaves the page
    const st = this.states.pop();
    if (st.kind === 'overlay') {
      try { st.close?.(); } catch (e) { console.error(e); }
    } else if (this.top.kind === 'view') {
      this._show(this.top);
    }
    this._flush();
  }

  _flush() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  _disposeCurrent() {
    if (!this.cur) return;
    try { this.cur.inst.dispose?.(); } catch (e) { console.error(e); }
    this.cur = null;
  }

  _show(st, { keepScroll = false } = {}) {
    this._disposeCurrent();
    const make = this.factories[st.name];
    if (!make) throw new Error(`No view named ${st.name}`);
    const inst = make(this.ctx, st.params);
    this.cur = { st, inst };
    this.ctx.panel.mount(inst.el, { snap: inst.snap, peek: inst.peek, allowed: inst.allowed, keepScroll });
    try { inst.onShow?.(); } catch (e) { console.error(e); }
    this.ctx.onView?.(st.name, inst);
  }
}
