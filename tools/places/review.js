// The review page of worker.js: what people added, one card each, with "Show to everyone" and "Don't show".
// One page without any other file. Everything that people wrote is put in as text, never as HTML.

import { ADD_KINDS } from '../../js/placerules.js';

export const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-src https://www.openstreetmap.org; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function page() { // runs in the browser
  const $ = (s) => document.querySelector(s);
  const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === 'onclick') e.onclick = v; else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } e.append(...kids.flat().filter((x) => x != null && x !== '')); return e; };
  const label = Object.fromEntries(KINDS);
  let key = null, tab = 'waiting', data = null;
  try { key = localStorage.getItem('review-key'); } catch { /* private mode */ }
  const say = (text, undo) => { const t = $('#toast'); t.replaceChildren(h('span', null, text), undo ? h('button', { onclick: () => { t.hidden = true; undo(); } }, 'Undo') : ''); t.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => { t.hidden = true; }, undo ? 9000 : 4000); };
  const ask = async (path, body) => {
    const r = await fetch(`/review/${path}`, { method: body ? 'POST' : 'GET', headers: key ? { Authorization: `Bearer ${key}` } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { status: r.status, d });
    return d;
  };
  const ago = (at) => { const m = Math.max(1, Math.round((Date.now() - at) / 60000)); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  const metres = (a, b) => Math.round(Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180)));
  const WHY = { gone: 'closed or not there', wrong: 'wrong name, type or spot', home: 'somebody’s home', bad: 'rude or advertising' };
  const TROUBLE = { short: 'The name is too short.', long: 'The name is too long.', letters: 'The name has too many signs.', number: 'The name has a phone number in it.', link: 'The name has a link in it.', words: 'The name has a word that is not allowed.', home: 'This looks like a home.' };

  async function act(p, what, more = {}) {
    try {
      await ask('do', { id: p.id, do: what, ...more });
      const words = { yes: 'Everyone will see it', no: 'Not shown', wait: 'Back in the list', block: 'Everything from this phone is out' }[what];
      say(words, what === 'no' || (what === 'yes' && p.state === 'waiting') ? () => act(p, p.state === 'live' ? 'yes' : 'wait') : null);
      await load();
    } catch (e) { say(TROUBLE[e.d?.why] || (e.status === 404 ? 'It was taken back by the person who added it.' : 'That did not work. Try again.')); if (e.status === 404) load(); }
  }
  function card(p) {
    const name = h('input', { value: p.name, maxlength: 60, 'aria-label': 'Name' });
    const kind = h('select', { 'aria-label': 'Type' }, KINDS.map(([id, l]) => h('option', { value: id, selected: id === p.kind }, l)));
    const d = 0.0025, map = h('div', { class: 'map' });
    const show = h('button', { class: 'quiet', onclick: () => { show.hidden = true; map.append(h('iframe', { title: 'Map', loading: 'lazy', referrerpolicy: 'no-referrer', sandbox: 'allow-scripts allow-same-origin', src: `https://www.openstreetmap.org/export/embed.html?bbox=${p.lon - d},${p.lat - d},${p.lon + d},${p.lat + d}&layer=mapnik&marker=${p.lat},${p.lon}` })); } }, 'Show on map');
    const leave = p.hours ? h('input', { type: 'checkbox' }) : null, edits = () => ({ name: name.value, kind: kind.value, noHours: !!leave?.checked });
    const near = p.near.map(([n, k, s, a, o]) => ({ n, k, s, m: metres([p.lat, p.lon], [a, o]) })).sort((a, b) => a.m - b.m);
    return h('article', { 'data-id': p.id },
      p.reports.length ? h('p', { class: 'warn' }, `Reported: ${[...new Set(p.reports)].map((w) => WHY[w] || w).join(', ')} (${p.reports.length})`) : null,
      name, kind,
      leave ? h('p', { class: 'hours' }, `Open: ${p.hours === '24/7' ? 'day and night' : p.hours}`, h('label', null, leave, ' Leave the hours out')) : null,
      h('p', { class: 'sub' }, `${ago(p.at)} · from ${p.helper ? `${p.helper} (trusted, phone ${p.who})` : `phone ${p.who}`} · before: ${p.good} shown, ${p.bad} refused`),
      near.length ? h('p', { class: 'warn' }, 'Also added close by: ', near.map((x) => `${x.n} (${label[x.k] || x.k}, ${x.m} m${x.s === 'live' ? ', shown' : ''})`).join('; ')) : null,
      h('div', { class: 'row' }, show, APP ? h('a', { class: 'quiet', target: '_blank', rel: 'noopener noreferrer', href: `${APP}?ll=${p.lat},${p.lon}&name=${encodeURIComponent(p.name)}&z=17` }, 'Open in Disha') : null), map,
      h('div', { class: 'row main' },
        p.state === 'waiting' ? h('button', { class: 'yes', onclick: () => act(p, 'yes', edits()) }, 'Show to everyone') : h('button', { class: 'yes', onclick: () => act(p, 'yes', edits()) }, p.reports.length ? 'It is fine, keep it' : 'Save changes'),
        h('button', { class: 'no', onclick: () => act(p, 'no') }, p.state === 'waiting' ? 'Don’t show' : 'Take it out')),
      h('button', { class: 'quiet danger', onclick: () => { if (confirm(`Take out everything that phone ${p.who} added, and accept nothing more from it? This cannot be undone here.`)) act(p, 'block'); } }, 'Remove everything from this phone'));
  }
  function hoursCard(x) {
    const nice = (s) => (s === '24/7' ? 'day and night' : s);
    const go = async (what, undo) => { try { await ask('hours', { place: x.place, phone: x.phone, do: what }); say({ yes: 'Everyone will see these hours', no: 'Not shown', wait: 'Back in the list' }[what], undo); await load(); } catch (e) { say(e.status === 404 ? 'It was taken back by the person who sent it.' : 'That did not work. Try again.'); if (e.status === 404) load(); } };
    return h('article', { 'data-hours': x.place }, h('b', null, `Opening hours: ${x.name || 'a place without a name'}`), h('p', { class: 'hours big' }, nice(x.hours)),
      x.now ? h('p', { class: 'warn' }, `Shown now: ${nice(x.now)}`) : null,
      h('p', { class: 'sub' }, `${ago(x.at)} · from ${x.helper ? `${x.helper} (trusted)` : `phone ${x.phone.slice(0, 6)}`}`),
      APP ? h('a', { class: 'quiet', target: '_blank', rel: 'noopener noreferrer', href: `${APP}?place=${x.place}&ll=${x.lat},${x.lon}&name=${encodeURIComponent(x.name)}&z=17` }, 'Open in Disha') : null,
      h('div', { class: 'row main' }, x.state === 'waiting' ? h('button', { class: 'yes', onclick: () => go('yes', x.now ? null : () => go('wait')) }, 'Show to everyone') : null, h('button', { class: 'no', onclick: () => go('no', () => go(x.state === 'live' ? 'yes' : 'wait')) }, x.state === 'waiting' ? 'Don’t show' : 'Take it out')));
  }
  function helpers() {
    const who = h('input', { maxlength: 40, placeholder: 'e.g. Ravi, Sonepur', 'aria-label': 'Who is it for?' }), made = h('div', null);
    const go = async () => {
      if (!who.value.trim()) { say('Write who the code is for.'); who.focus(); return; }
      try {
        const label = who.value.trim(), { code } = await ask('invite', { label });
        made.replaceChildren(h('p', { class: 'code' }, code), h('p', { class: 'sub' }, `For ${label}. Works once, for 7 days. In Disha: Settings, Trusted helper, then this code. It is not shown again.`),
          h('button', { class: 'quiet', onclick: async () => { try { await navigator.clipboard.writeText(code); say('Copied'); } catch { say('Press the code and hold to copy it.'); } } }, 'Copy the code'));
        who.value = '';
        data = await ask('list');
      } catch { say('That did not work. Try again.'); }
    };
    const stop = (x, label, words, done) => h('button', { class: 'quiet danger', onclick: async () => { if (!confirm(words)) return; try { await ask('distrust', { id: x.id }); say(done); await load(); } catch { say('That did not work. Try again.'); } } }, label);
    return [h('article', null, h('b', null, 'Trust somebody you know'), h('p', { class: 'sub' }, 'Their places are shown to everyone without waiting for you. You still see them under Shown, and can take them out.'), who, h('button', { class: 'yes wide', onclick: go }, 'Make a code'), made),
      ...data.helpers.map((x) => h('article', { class: 'line' }, h('div', null, h('b', null, x.label), h('p', { class: 'sub' }, `${x.n} shown · since ${new Date(x.at).toLocaleDateString()}`)), stop(x, 'Stop trusting', `Stop trusting ${x.label}? The places stay, and new ones wait for your check.`, 'Not trusted any more'))),
      ...data.invites.map((x) => h('article', { class: 'line' }, h('div', null, h('b', null, x.label), h('p', { class: 'sub' }, `Code not used yet · until ${new Date(x.until).toLocaleDateString()}`)), stop(x, 'Cancel', `Cancel the code for ${x.label}?`, 'The code no longer works')))];
  }
  function draw() {
    const names = { waiting: 'Waiting', reported: 'Reported', live: 'Shown', helpers: 'Trusted' }, count = { waiting: (data.counts.waiting || 0) + (data.hours.counts.waiting || 0), reported: data.reported.length, live: (data.counts.live || 0) + (data.hours.counts.live || 0), helpers: data.helpers.length };
    $('#tabs').replaceChildren(...Object.keys(names).map((t) => h('button', { class: t === tab ? 'on' : '', onclick: () => { tab = t; draw(); } }, `${names[t]} ${count[t]}`)));
    $('#foot').hidden = false;
    if (tab === 'helpers') { $('#list').replaceChildren(...helpers()); return; }
    const list = [...data[tab].map((p) => [card, p]), ...(data.hours[tab] || []).map((x) => [hoursCard, x])];
    $('#list').replaceChildren(...(list.length ? list.map(([f, x]) => f(x)) : [h('p', { class: 'empty' }, { waiting: 'Nothing is waiting. New places come here.', reported: 'Nothing was reported.', live: 'No place is shown yet.' }[tab])]),
      list.length < count[tab] ? h('p', { class: 'sub' }, `${count[tab] - list.length} more come after these.`) : '');
  }
  async function load() {
    try { data = await ask('list'); draw(); } catch (e) {
      if (e.status === 401) { $('#list').replaceChildren(h('p', { class: 'empty' }, 'This page is private. Open it with a review link.')); $('#tabs').replaceChildren(); $('#foot').hidden = true; } else say('No answer. Check your connection and try again.');
    }
  }
  $('#again').onclick = load;
  $('#link').onclick = async () => {
    try { const { code } = await ask('link', {}); const url = `${location.origin}/review#c=${code}`; $('#made').replaceChildren(h('p', null, 'Works once, for one day. Whoever opens it can review places:'), h('input', { readonly: true, value: url, 'aria-label': 'Link' })); } catch { say('That did not work. Try again.'); }
  };
  (async () => {
    const code = new URLSearchParams(location.hash.slice(1)).get('c');
    if (code) {
      history.replaceState(null, '', location.pathname);
      if (!key) {
        const mine = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
        try { await ask('in', { code, key: mine }); key = mine; try { localStorage.setItem('review-key', mine); } catch { say('This browser cannot remember you. Use a normal window.'); } } catch (e) { say(e.status === 403 ? 'This link was used already, or it is too old.' : 'That did not work. Try again.'); }
      }
    }
    load();
  })();
}

const STYLE = `:root{color-scheme:light dark;--b:#f4f2ee;--s:#fff;--t:#1d1d1f;--u:#66645f;--l:#dcd8d0;--a:#b3125a;--w:#fff0d6}@media(prefers-color-scheme:dark){:root{--b:#131417;--s:#1e2024;--t:#eee;--u:#a5a8ae;--l:#353840;--a:#ff7fb0;--w:#3b2f16}}
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--b);color:var(--t);font:16px/1.45 system-ui,sans-serif}main{max-width:620px;margin:0 auto;padding:16px 16px 90px}h1{font-size:22px;margin:4px 0 12px}
.code{font:700 28px/1.3 ui-monospace,monospace;letter-spacing:2px;text-align:center;margin:14px 0 4px;user-select:all}.wide{width:100%;background:#14804a;color:#fff}.line{display:flex;justify-content:space-between;align-items:center}.line .sub{margin:2px 0 0}.hours{margin:0 0 8px}.big{font-size:19px;font-weight:650;margin:6px 0}.hours label{display:block;padding:6px 0;color:var(--u)}.hours input{width:auto;min-height:0;margin:0 6px 0 0}
#tabs{display:flex;gap:6px;margin-bottom:12px}button,.quiet{font:inherit;font-weight:600;border:0;border-radius:22px;padding:10px 16px;min-height:44px;background:var(--s);color:var(--t);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}#tabs button{flex:1;padding:8px 2px;font-size:14px}#tabs .on{background:var(--a);color:var(--b)}
article{background:var(--s);border-radius:18px;padding:16px;margin-bottom:14px}input,select{width:100%;font:inherit;padding:10px 12px;min-height:46px;border:1.5px solid var(--l);border-radius:12px;background:var(--b);color:var(--t);margin-bottom:8px}article input{font-weight:650}
.sub{color:var(--u);font-size:14px;margin:4px 0 8px}.warn{background:var(--w);border-radius:10px;padding:8px 12px;font-size:14.5px;margin:0 0 10px}.row{display:flex;gap:8px;flex-wrap:wrap}.row.main{margin-top:10px}.row.main button{flex:1;background:var(--b)}.row.main .yes{background:#14804a;color:#fff}.quiet{background:none;color:var(--a);padding:8px 4px;margin-right:12px}.danger{font-size:14px;color:var(--u)}
.map iframe{width:100%;height:260px;border:0;border-radius:12px;margin-top:6px}.empty{text-align:center;color:var(--u);padding:40px 10px}#toast{position:fixed;left:16px;right:16px;bottom:20px;max-width:588px;margin:0 auto;background:var(--t);color:var(--b);border-radius:14px;padding:12px 16px;display:flex;gap:12px;align-items:center;justify-content:space-between}#toast button{background:none;color:inherit;text-decoration:underline;padding:0 6px}`;
const js = (x) => JSON.stringify(x).replace(/</g, '\\u003c');
/** @param app where the app runs, for the "Open in Disha" links */
export const PAGE = (app) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Disha: places to review</title><style>${STYLE}</style></head><body><main><h1>Places to review</h1><div id="tabs"></div><div id="list"></div><div id="foot" hidden><button class="quiet" id="again">Refresh</button><button class="quiet" id="link">Let another phone review</button><div id="made"></div></div></main><div id="toast" role="status" hidden></div><script>const KINDS=${js(ADD_KINDS.map(([id, label]) => [id, label]))},APP=${js(/^https:\/\//.test(app) ? app : '')};(${page})();</script></body></html>`;
