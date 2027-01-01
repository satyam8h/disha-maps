// Entry point. Waits for the map library (loaded by the inline script in index.html), starts the
// app, and shows a plain-language error with a retry button if something is missing.

window.__dishaStarted = true;

// The saved copy of the app that this page came from, before a newer one can take over (js/updates.js).
window.__servedBy = navigator.serviceWorker?.controller || null;

// Chrome fires this once, early, when the app can be installed. Keep it for the Settings button.
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });

// `say` is the translate function once the interface language is loaded, and plain English before.
function fail(message, detail, say = (x) => x) {
  const spin = document.getElementById('boot-spin');
  const box = document.getElementById('boot-error');
  if (spin) spin.hidden = true;
  if (!box) return;
  box.hidden = false;
  box.replaceChildren();
  const text = document.createElement('div');
  text.textContent = message;
  box.append(text);
  if (detail) {
    const small = document.createElement('div');
    small.style.cssText = 'margin-top:8px;font-size:12.5px;opacity:.75;word-break:break-word';
    small.textContent = detail;
    box.append(small);
  }
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn primary';
  retry.textContent = say('Try again');
  retry.addEventListener('click', () => location.reload());
  box.append(retry);
}

async function boot() {
  // The interface language is settled first, so that even a start-up problem is shown in it.
  let say = (x) => x;
  try {
    const { resolveLanguage, loadLanguage, translatePage, t } = await import('./i18n.js');
    const { getSettings } = await import('./storage.js');
    await loadLanguage(resolveLanguage(getSettings().uiLang, navigator.languages || [navigator.language]));
    translatePage();
    say = t;
  } catch (e) { console.error(e); }
  // The app code is fetched while the map library is still downloading; it only runs after it.
  const appModule = import('./app.js');
  appModule.catch(() => {});
  try {
    await window.__ml;
  } catch {
    fail(say("The map couldn't be loaded. Check your internet connection and try again."), '', say);
    return;
  }
  try {
    const { initApp } = await appModule;
    await initApp();
  } catch (e) {
    console.error(e);
    fail(say('Something went wrong while starting Disha.'), e && e.message ? String(e.message).slice(0, 160) : '', say);
  }
}

boot();
