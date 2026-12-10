import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// android.html is the page people are sent to for the APK. These checks keep it from drifting away
// from the workflow that publishes the file and from the wording of the app it describes.

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const page = read('android.html');

test('the download page links to the APK that the workflow publishes', () => {
  const links = [...page.matchAll(/href="([^"]*Disha\.apk)"/g)].map((m) => m[1]);
  assert.equal(links.length, 1, 'exactly one download link');
  const workflow = read('.github/workflows/android.yml');
  assert.ok(workflow.includes(links[0]), `the workflow does not mention ${links[0]}`);
  assert.match(workflow, /gh release create android-latest Disha\.apk/);
});

test('the download page is plain: no scripts and no addresses outside this project', () => {
  assert.ok(!/<script/i.test(page), 'no scripts');
  assert.ok(!/@import|url\(\s*['"]?https?:/i.test(page), 'no remote styles or fonts');
  const urls = [...page.matchAll(/(?:href|src)="(https?:[^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 2);
  for (const u of urls) assert.match(u, /^https:\/\/github\.com\/satyam8h\/disha-maps(\/|$)/, `unexpected address: ${u}`);
});

test('the download page works on a phone and names the app\'s own settings correctly', () => {
  assert.match(page, /<html lang="en">/);
  assert.match(page, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  const settings = read('js/ui/views/settings.js');
  for (const label of ['Your data', 'Export saved places', 'Import saved places']) {
    assert.ok(page.includes(`<b>${label}</b>`) || page.includes(label), `page does not mention "${label}"`);
    assert.ok(settings.includes(`t('${label}')`), `Settings has no "${label}"`);
  }
});

test('the README points to the download page and it is a real file', () => {
  assert.ok(fs.existsSync(path.join(root, 'android.html')));
  assert.ok(read('README.md').includes('/android.html'));
});
