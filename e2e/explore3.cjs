const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  await page.goto('http://localhost:4173/#/banks', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  await page.locator('button, a, div').filter({ hasText: /^内科学/ }).first().click({ force: true }).catch(async e => { console.log('click err', e.message.slice(0,100)); await page.getByText('内科学', { exact: true }).first().click(); });
  await page.waitForTimeout(800);
  console.log('URL', page.url());
  await page.screenshot({ path: 'e2e/04-bank-detail.png' });
  const txt = await page.locator('body').innerText();
  console.log('DETAIL:/n' + txt.slice(0, 1800));
  console.log('LOGS', logs);
  await ctx.close();
})();
