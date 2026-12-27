const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto('http://localhost:4173/#/bank/builtin-neike', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'e2e/04b-bank-detail-bottom.png' });
  const html = await page.evaluate(() => { const els = [...document.querySelectorAll('*')].filter(e => e.textContent === '呼吸系统疾病'); return els.map(e => e.outerHTML.slice(0, 600)); });
  console.log(html.slice(0, 3).join('\n---\n'));
  await ctx.close();
})();
