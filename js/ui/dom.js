// Small DOM helpers. All text goes in through textContent, never innerHTML, because place names
// and addresses come from the open web. The only HTML we ever inject is our own icon SVG.

import { icon } from './icons.js';
import { t } from '../i18n.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
}

/** h('button', { class: 'btn', onClick: fn }, icon, 'Label') */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') el.innerHTML = v; // trusted markup only (our icons)
      else if (/^on[A-Z]/.test(k) && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

/** An icon as an element. */
export function ic(name, opts) {
  const s = document.createElement('span');
  s.className = 'ico';
  s.innerHTML = icon(name, opts);
  return s;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

/** A button with an icon and optional label. */
export function button({ icon: name, label, cls = '', title, onClick, size = 22, type = 'button', aria }) {
  const b = h('button', { type, class: cls, title: title || label || undefined, 'aria-label': aria || title || label || undefined, onClick });
  if (name) b.append(ic(name, { size }));
  if (label) b.append(h('span', { class: 'lbl' }, label));
  return b;
}

export class Emitter {
  constructor() { this.l = new Map(); }
  on(evt, cb) {
    if (!this.l.has(evt)) this.l.set(evt, new Set());
    this.l.get(evt).add(cb);
    return () => this.l.get(evt)?.delete(cb);
  }
  emit(evt, data) { for (const cb of [...(this.l.get(evt) || [])]) { try { cb(data); } catch (e) { console.error(e); } } }
}

// ---- toasts ----
let toastTimer = 0;
export function toast(message, { action, ms = 3800, kind = '' } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return null;
  clear(host);
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, h('span', null, message));
  if (action) {
    t.append(h('button', { type: 'button', class: 'toast-action', onClick: () => { clear(host); action.onClick(); } }, action.label));
  }
  host.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => clear(host), ms);
  return t;
}

/** Take down a toast that toast() returned, if no other has replaced it (a "please wait" once the wait is over). */
export function dismissToast(el) {
  if (!el || !el.isConnected) return;
  clearTimeout(toastTimer);
  el.remove();
}

// ---- modal dialogs ----
let modalCleanup = null;

export function closeModal(result) {
  if (modalCleanup) { const f = modalCleanup; modalCleanup = null; f(result); }
}

/** Show `content` in a centered (desktop) or bottom (mobile) dialog. Resolves when closed. */
export function openModal(content, { title = '', onClose, wide = false } = {}) {
  closeModal();
  const host = document.getElementById('modal');
  clear(host);
  const prevFocus = document.activeElement;
  const box = h('div', { class: `modal-box${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || t('Dialog') },
    title ? h('div', { class: 'modal-title' }, title) : null, content);
  const backdrop = h('div', { class: 'modal-backdrop', onClick: () => closeModal() });
  host.append(backdrop, box);
  host.hidden = false;
  requestAnimationFrame(() => host.classList.add('show'));
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeModal(); } };
  document.addEventListener('keydown', onKey, true);
  const first = box.querySelector('button, input, [tabindex]');
  if (first) first.focus({ preventScroll: true });
  return new Promise((resolve) => {
    modalCleanup = (result) => {
      document.removeEventListener('keydown', onKey, true);
      host.classList.remove('show');
      setTimeout(() => { if (!modalCleanup) { host.hidden = true; clear(host); } }, 200);
      prevFocus?.focus?.({ preventScroll: true });
      onClose?.(result);
      resolve(result);
    };
  });
}

export function confirmDialog({ title, body, confirmLabel = 'OK', cancelLabel = t('Cancel'), danger = false }) {
  const content = h('div', null,
    body ? h('p', { class: 'modal-body' }, body) : null,
    h('div', { class: 'modal-actions' },
      h('button', { type: 'button', class: 'btn', onClick: () => closeModal(false) }, cancelLabel),
      h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onClick: () => closeModal(true) }, confirmLabel)));
  return openModal(content, { title }).then((r) => r === true);
}

/** Single-line text prompt. Resolves with the string, or null if cancelled. */
export function promptDialog({ title, label = '', value = '', confirmLabel = t('Save'), placeholder = '' }) {
  const input = h('input', { type: 'text', class: 'field', value, placeholder, maxlength: '60', 'aria-label': label || title });
  const form = h('form', { onSubmit: (e) => { e.preventDefault(); closeModal(input.value.trim()); } },
    input,
    h('div', { class: 'modal-actions' },
      h('button', { type: 'button', class: 'btn', onClick: () => closeModal(null) }, t('Cancel')),
      h('button', { type: 'submit', class: 'btn primary' }, confirmLabel)));
  const p = openModal(form, { title });
  setTimeout(() => { input.focus(); input.select(); }, 30);
  return p.then((r) => (typeof r === 'string' && r ? r : null));
}

// ---- device helpers ----
export function haptic(ms = 12) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch { /* not supported */ }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0', top: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/** Native share sheet where there is one, otherwise copy the link. */
export async function shareLink({ title, text, url, withText = false }) {
  // Inside the Android app the page hands the text to the phone's own share sheet.
  const app = typeof window !== 'undefined' ? window.DishaAndroid : null;
  if (app && typeof app.share === 'function') {
    try { app.share(title || '', [text, url].filter(Boolean).join('\n')); return 'shared'; } catch { /* fall back to the web way */ }
  }
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  // With no share sheet the words are worth keeping along with the link when they are the point (an arrival time).
  const ok = await copyText(withText ? [text, url].filter(Boolean).join('\n') : url);
  toast(ok ? (withText ? t('Message copied') : t('Link copied')) : t('Could not copy the link'));
  return ok ? 'copied' : 'failed';
}

export const isDesktopLayout = () => window.matchMedia('(min-width: 700px)').matches;
export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Run `fn` on the next frame, once, however many times it's called before then. */
export function frameThrottle(fn) {
  let queued = false;
  return (...args) => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(...args); });
  };
}
