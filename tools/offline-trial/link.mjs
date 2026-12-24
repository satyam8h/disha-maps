// The test link that goes to the phone: does it work like the real site, also without internet?
//   node link.mjs <out> <address>
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const [, , out, LINK] = process.argv;
fs.mkdirSync(out, { recursive: true });
let cut = false;
const sockets = new Set(), refused = {};
const cable = http.createServer((req, res) => res.destroy()).listen(8098);
cable.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); });
cable.on('connect', (req, down, head) => {
  const [host, port] = req.url.split(':');
  if (cut) { refused[host] = (refused[host] || 0) + 1; down.destroy(); return; }
  const up = net.connect(+port || 443, host, () => { down.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(down); down.pipe(up); });
  for (const [a, b] of [[up, down], [down, up]]) { a.on('error', () => b.destroy()); a.on('close', () => b.destroy()); }
  sockets.add(up); up.on('close', () => sockets.delete(up));
});
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-'));
const open = async (address) => {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata', hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; CPH2621) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    args: ['--proxy-server=http://127.0.0.1:8098', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (e) => console.log('  page error', String(e).slice(0, 300)));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/shield/.test(m.text())) console.log(`  ${m.type()}: ${m.text().slice(0, 200)}`); });
  const res = await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 60000 });
  console.log('opened', res?.status(), await page.title(), page.url());
  return { context, page };
};
const shot = async (page, name) => { await page.waitForTimeout(800); await page.screenshot({ path: path.join(out, `link-${name}.png`) }); };
let phone;
try {
  phone = await open(LINK);
  let { page } = phone;
  await page.waitForTimeout(3000);
  await shot(page, '1-first');
  console.log('text at first:', (await page.locator('body').innerText()).slice(0, 300).replace(/\s+/g, ' '));
  if (!(await page.locator('#app').count())) { // a notice of the host comes first
    console.log('a notice:', (await page.content()).slice(0, 1500));
    const go = page.locator('a, button').filter({ hasText: /open|continue|proceed|visit/i }).first();
    await go.click();
    await page.waitForTimeout(5000);
    console.log('then', page.url(), await page.title());
  }
  await page.locator('#sb-menu').waitFor({ timeout: 60000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
  await page.waitForTimeout(6000);
  await shot(page, '2-home');
  console.log('saved app:', await page.evaluate(async () => {
    const name = (await caches.keys()).find((n) => n.startsWith('disha-shell-')), all = await (await caches.open(name)).keys(), page = await (await (await caches.open(name)).match('index.html')).text(), root = await (await (await caches.open(name)).match('./')).text();
    return JSON.stringify({ name, files: all.length, index: /id="app"/.test(page), root: /id="app"/.test(root), rootStart: root.slice(0, 200) });
  }));
  await page.locator('#sb-menu').click();
  await page.locator('#panel .setting', { hasText: 'Offline maps' }).click();
  await page.locator('#panel .item[data-city]').first().waitFor({ timeout: 20000 });
  await page.locator('#panel input[type=search]').fill('hosur');
  await page.waitForTimeout(500);
  await page.locator('#panel .item[data-city="Hosur"]').click();
  await page.waitForFunction(() => /MB · saved/.test(document.querySelector('.omap')?.innerText || ''), null, { timeout: 120000 });
  await shot(page, '3-saved');
  console.log(await page.locator('.omap').innerText());
  await page.waitForTimeout(1500);
  await phone.context.close();
  cut = true; for (const s of sockets) s.destroy();
  phone = await open(`${LINK}?ll=12.7360,77.8300&z=15.5`);
  page = phone.page;
  const told = await page.locator('#toasts .toast', { hasText: 'No internet. Saved on this phone' }).innerText({ timeout: 20000 }).catch((e) => `never: ${String(e).slice(0, 200)}`);
  console.log('without internet:', told);
  await page.waitForTimeout(5000);
  await shot(page, '4-without-internet');
  for (const q of ['bus stand', 'hosur railway']) { await page.click('#q'); await page.fill('#q', ''); await page.waitForTimeout(500); await page.fill('#q', q); await page.locator('#suggest .suggest-hint', { hasText: 'maps saved' }).waitFor({ timeout: 10000 }); console.log('search', q, JSON.stringify((await page.locator('#suggest .item').allInnerTexts()).slice(0, 3))); }
  await page.keyboard.press('Escape'); await page.waitForTimeout(800);
  await page.goto(LINK + '?ll=12.7360,77.8300&z=15.5'); await page.locator('#toasts .toast', { hasText: 'No internet' }).waitFor({ timeout: 20000 });
  await page.keyboard.press('Escape'); await page.locator('#panel .icon-btn[aria-label="Close"]').first().click(); await page.waitForTimeout(800);
  await page.locator('#chips .chip', { hasText: 'Fuel' }).click(); await page.locator('#panel .view-sub', { hasText: 'on your phone' }).waitFor({ timeout: 15000 });
  console.log('fuel', await page.locator('#panel .view-sub').first().innerText());
  console.log('refused', JSON.stringify(refused));
  await phone.context.close();
  console.log('Done.');
} catch (e) { console.log(String(e.stack || e)); try { await phone.page.screenshot({ path: path.join(out, 'link-failed.png') }); } catch { /* closed */ } }
process.exit(0);
