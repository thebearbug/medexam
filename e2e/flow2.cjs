const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile2', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  await page.goto('http://localhost:4173/#/practice/builtin-neike?chapter=' + encodeURIComponent('呼吸系统疾病'), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: /开始练习/ }).click();
  await page.waitForTimeout(1200);
  console.log('URL', page.url());
  await page.screenshot({ path: 'e2e/07-quiz.png' });
  console.log('QUIZ TEXT:/n' + (await page.locator('body').innerText()).slice(0, 1400));
  console.log('BUTTONS:', await page.locator('button').allInnerTexts());
  console.log('LOGS', logs);
  await ctx.close();
})();
