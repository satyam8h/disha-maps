// Entry point. Waits for the map library (loaded by the inline script in index.html), starts the
// app, and shows a plain-language error with a retry button if something is missing.

window.__dishaStarted = true;

// Chrome fires this once, early, when the app can be installed. Keep it for the Settings button.
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });

function fail(message, detail) {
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
  retry.textContent = 'Try again';
  retry.addEventListener('click', () => location.reload());
  box.append(retry);
}

async function boot() {
  try {
    await window.__ml;
  } catch {
    fail("The map couldn't be loaded. Check your internet connection and try again.");
    return;
  }
  try {
    const { initApp } = await import('./app.js');
    await initApp();
  } catch (e) {
    console.error(e);
    fail('Something went wrong while starting Disha.', e && e.message ? String(e.message).slice(0, 160) : '');
  }
}

boot();
