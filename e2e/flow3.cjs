const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile2', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  await page.goto('http://localhost:4173/#/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  console.log('HOME:/n' + (await page.locator('body').innerText()).slice(0, 500));
  const cont = page.getByRole('button', { name: /继续/ }).first();
  console.log('continue count', await cont.count());
  if (await cont.count()) { await cont.click(); } else { await page.goto('http://localhost:4173/#/banks'); }
  await page.waitForTimeout(900);
  console.log('URL', page.url());
  // choose C option
  await page.getByRole('button', { name: /^C/ }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: '提交答案' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'e2e/08-quiz-submitted.png' });
  console.log('AFTER SUBMIT:/n' + (await page.locator('body').innerText()).slice(0, 900));
  // favorite
  const fav = page.getByRole('button', { name: /收藏/ }).first();
  await fav.click();
  await page.waitForTimeout(500);
  console.log('FAV BTN after:', await fav.innerText());
  // next
  await page.getByRole('button', { name: /下一题/ }).first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'e2e/09-quiz-q2.png' });
  console.log('Q2 header:', (await page.locator('body').innerText()).slice(0, 160).replace(/\n/g, ' | '));
  console.log('LOGS', logs);
  await ctx.close();
})();
