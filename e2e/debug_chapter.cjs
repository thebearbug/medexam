const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.profile', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto('http://localhost:4173/#/bank/builtin-neike', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  const info = await page.evaluate(() => {
    const el = [...document.querySelectorAll('span')].find(e => e.textContent.trim() === '呼吸系统疾病');
    if (!el) return 'not found';
    const chain = [];
    let cur = el;
    for (let i = 0; i < 6 && cur; i++) {
      const cs = getComputedStyle(cur);
      chain.push({ tag: cur.tagName, cls: cur.className?.toString().slice(0, 90), w: cur.getBoundingClientRect().width, display: cs.display, flex: cs.flex, minW: cs.minWidth, ws: cs.whiteSpace, ov: cs.overflow });
      cur = cur.parentElement;
    }
    return chain;
  });
  console.log(JSON.stringify(info, null, 1));
  await ctx.close();
})();
