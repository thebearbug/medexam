const { chromium } = require('playwright-core');
const fs = require('fs');
(async () => {
  const profile = 'e2e/.profile';
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  const t0 = Date.now();
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'e2e/01-seeding.png' });
  console.log('seeding text:', (await page.locator('body').innerText()).slice(0, 200).replace(/\n/g, ' | '));
  // wait for home
  await page.waitForFunction(() => !document.body.innerText.includes('正在准备内置题库'), { timeout: 120000 });
  console.log('seeded in ms:', Date.now() - t0);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'e2e/02-home.png', fullPage: false });
  console.log('HOME TEXT:/n' + (await page.locator('body').innerText()).slice(0, 1200));
  console.log('LOGS:', logs.slice(0, 20));
  await ctx.close();
})();
