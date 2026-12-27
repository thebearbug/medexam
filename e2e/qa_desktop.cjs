const { chromium } = require('playwright-core');
const BASE = 'http://localhost:4173';
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.qa-profile', {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  for (const [name, hash] of [['home', '/'], ['banks', '/banks'], ['stats', '/stats'], ['bank', '/bank/builtin-neike'], ['practice', '/practice/builtin-neike'], ['import', '/import']]) {
    await page.goto(BASE + '/#' + hash, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, bodyW: document.body.getBoundingClientRect().width, rootW: document.getElementById('root')?.getBoundingClientRect().width }));
    console.log(name, JSON.stringify(m));
    await page.screenshot({ path: `e2e/qa-desktop-${name}.png`, fullPage: false });
  }
  console.log('LOGS', JSON.stringify(logs));
  await ctx.close();
})();
