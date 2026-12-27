const { chromium } = require('playwright-core');
const BASE = 'http://localhost:4173';
async function run(tag) {
  const ctx = await chromium.launchPersistentContext('e2e/.qa-profile', {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 390, height: 844 }, args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const info = await page.evaluate(async () => {
    const t = document.body.innerText;
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    return { splash: /正在准备内置题库/.test(t), head: t.slice(0, 120).replace(/\n/g, ' | '), dbs: dbs.map(d => d.name + ':' + d.version) };
  });
  console.log(tag, JSON.stringify(info));
  await page.waitForTimeout(1500);
  await ctx.close();
}
(async () => { await run('open1'); await run('open2'); })();
