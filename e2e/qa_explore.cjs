const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://localhost:5173';
const PROFILE = 'e2e/.qa-profile';
(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  page.on('response', r => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  // wait for seeding to finish
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(1000);
    const t = await page.locator('body').innerText();
    if (!/正在准备|准备内置题库|初始化/.test(t) && t.length > 30) break;
  }
  const snap = async (name) => {
    await page.waitForTimeout(700);
    await page.screenshot({ path: `e2e/qa-${name}.png` });
    const t = (await page.locator('body').innerText()).replace(/\n{2,}/g, '\n');
    console.log(`\n===== ${name} [${page.url().replace(BASE, '')}] =====\n` + t.slice(0, 1200));
  };
  await snap('01-home');
  for (const [name, hash] of [['02-banks', '/banks'], ['03-wrong', '/wrong'], ['04-fav', '/favorites'], ['05-stats', '/stats'], ['06-profile', '/profile'], ['07-import', '/import'], ['08-settings', '/settings']]) {
    await page.goto(BASE + '/#' + hash, { waitUntil: 'domcontentloaded' });
    await snap(name);
  }
  console.log('\nLOGS', JSON.stringify(logs.slice(0, 30), null, 1));
  await ctx.close();
})();
