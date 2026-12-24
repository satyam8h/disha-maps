// Installing Disha to the home screen, and the offline shell (service worker).

import { CONFIG } from './config.js';
import { tileAddresses } from './tiles.js';
import { Updates } from './updates.js';

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** On the very first visit the map loads before the service worker is there to save it. Tell the
 *  worker what the map has, so that the second visit already works without internet. */
async function keepFirstVisit(map) {
  const { active } = await navigator.serviceWorker.ready;
  const told = new Set();
  const tell = () => {
    const loaded = [...performance.getEntriesByType('resource').map((e) => e.name), ...tileAddresses(map, CONFIG.streets.source)];
    const keep = [...new Set(loaded)].filter((u) => u.startsWith('https://tiles.openfreemap.org/') && !told.has(u));
    if (!keep.length) return;
    keep.forEach((u) => told.add(u));
    active.postMessage({ keep });
  };
  if (map.loaded()) tell();
  map.on('idle', tell);
}

/** Removes the map that is saved on this device ("Clear all data": it shows where someone looked). */
async function forgetMap() {
  if (!('caches' in window)) return;
  const names = await caches.keys();
  await Promise.all(names.filter((n) => /^(disha-(tiles|extra)|area)-/.test(n)).map((n) => caches.delete(n)));
}

/** `onUpdate` is called when a newer version is ready to start, and again each time the app comes back. */
export function setupPWA(map, { onUpdate } = {}) {
  // Only on https: the worker would otherwise serve stale files while developing on localhost.
  // A preview copy (<meta name="disha-no-sw">) shares the installed app's web address, so it must
  // not install its own worker: the two would clear each other's saved files.
  const preview = !!document.querySelector('meta[name="disha-no-sw"]');
  let updates = null;
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !preview) {
    updates = new Updates(navigator.serviceWorker, { onReady: onUpdate, atStart: window.__servedBy });
    const first = !navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(() => (first && map ? keepFirstVisit(map) : null)).catch((e) => console.warn('Offline mode unavailable', e));
  }
  return {
    standalone: isStandalone(),
    ios: isIOS() && !isStandalone(),
    forgetMap,
    updates, // null where the app is not saved on the phone
    canInstall: () => !!window.__installPrompt && !isStandalone(),
    async install() {
      const e = window.__installPrompt;
      if (!e) return false;
      window.__installPrompt = null;
      e.prompt();
      try { return (await e.userChoice).outcome === 'accepted'; } catch { return false; }
    },
  };
}
