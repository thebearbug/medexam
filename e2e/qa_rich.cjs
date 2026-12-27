const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://localhost:4173';
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile2', {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  page.on('response', r => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
  await page.goto(BASE + '/#/practice/builtin-neike?chapter=' + encodeURIComponent('呼吸系统疾病') + '&type=A1&mode=seq', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const start = page.getByRole('button', { name: /开始练习|继续/ }).first();
  await start.click();
  await page.waitForTimeout(1500);
  console.log('URL', page.url());
  // answer first question by picking A then submit
  await page.getByRole('button', { name: /^A/ }).first().click();
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: '提交答案' }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'e2e/qa-rich-1.png', fullPage: false });
  const info = await page.evaluate(() => {
    const h3 = [...document.querySelectorAll('h3,h4,p')].filter(e => /选项分析/.test(e.textContent || '')).map(e => e.tagName + ':' + (e.textContent || '').slice(0, 30));
    const lis = [...document.querySelectorAll('li')].map(e => (e.textContent || '').slice(0, 28));
    const strongs = document.querySelectorAll('li strong').length;
    const body = document.body.innerText;
    const idx = body.indexOf('选项分析');
    return { h3, liCount: lis.length, liSample: lis.slice(0, 6), strongs, literalHash: body.includes('### 选项分析'), literalBold: /\*\*[A-E]\./.test(body), excerpt: idx >= 0 ? body.slice(idx, idx + 220) : body.slice(0, 300) };
  });
  console.log(JSON.stringify(info, null, 1));
  // scroll to explanation and screenshot
  await page.evaluate(() => { const el = [...document.querySelectorAll('h3')].find(e => /选项分析/.test(e.textContent || '')); if (el) el.scrollIntoView({ block: 'start' }); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'e2e/qa-rich-2.png' });
  console.log('LOGS', JSON.stringify(logs));
  await ctx.close();
})();
