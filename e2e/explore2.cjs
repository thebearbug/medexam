const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  page.on('response', r => { if (r.status() >= 400) logs.push(`[${r.status()}] ${r.url()}`); });
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.innerText.includes('正在准备内置题库'), { timeout: 30000 });
  await page.waitForTimeout(500);
  // 去题库
  await page.getByText('题库', { exact: true }).last().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'e2e/03-banks.png' });
  console.log('BANKS:/n' + (await page.locator('body').innerText()).slice(0, 1500));
  await ctx.close();
  console.log('LOGS', logs);
})();
