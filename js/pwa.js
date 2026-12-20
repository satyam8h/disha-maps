// Installing Disha to the home screen, and the offline shell (service worker).

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function setupPWA() {
  // Only on https: the worker would otherwise serve stale files while developing on localhost.
  // A preview copy (<meta name="disha-no-sw">) shares the installed app's web address, so it must
  // not install its own worker: the two would clear each other's saved files.
  const preview = !!document.querySelector('meta[name="disha-no-sw"]');
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !preview) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline mode unavailable', e));
  }
  return {
    standalone: isStandalone(),
    ios: isIOS() && !isStandalone(),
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
