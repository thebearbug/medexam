const { chromium } = require('playwright-core');
const BASE = 'http://localhost:4173';
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.qa-run', {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  page.on('response', r => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
  // v1.7：先清 medexam.ui.*，并用空 chapter/type 明确「整库」范围
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('medexam.ui.'))
        .forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  });
  await page.goto(BASE + '/#/practice/builtin-quanke?chapter=&type=&mode=exam', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  console.log('setup url', page.url());
  const start = page.getByRole('button', { name: /开始模拟考试/ }).first();
  console.log('start count', await start.count());
  await start.click();
  await page.waitForTimeout(1600);
  console.log('quiz url', page.url());
  console.log('header has 放弃:', await page.getByRole('button', { name: '放弃考试' }).count());
  await page.screenshot({ path: 'e2e/qa-final-exam-abandon-1.png' });
  await page.getByRole('button', { name: '放弃考试' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'e2e/qa-final-exam-abandon-2.png' });
  const dlgText = (await page.locator('body').innerText()).match(/确认放弃本次考试？[\s\S]{0,160}/);
  console.log('dialog:', dlgText ? dlgText[0].replace(/\n/g, ' | ') : 'NOT FOUND');
  // cancel first: state should stay in quiz
  await page.getByRole('button', { name: '继续答题' }).click();
  await page.waitForTimeout(400);
  console.log('after cancel url', page.url(), 'still quiz:', (await page.locator('body').innerText()).includes('第 1 /'));
  // now abandon for real
  await page.getByRole('button', { name: '放弃考试' }).click();
  await page.waitForTimeout(400);
  const btns = page.getByRole('button', { name: '放弃考试' });
  console.log('放弃考试 buttons in dialog', await btns.count());
  await btns.last().click();
  await page.waitForTimeout(1800);
  console.log('after abandon url', page.url());
  const t = (await page.locator('body').innerText()).replace(/\n+/g, ' | ');
  console.log('result page:', t.slice(0, 260));
  await page.screenshot({ path: 'e2e/qa-final-exam-abandon-3.png' });
  const db = await page.evaluate(async () => {
    return await new Promise((resolve) => {
      const req = indexedDB.open('medexam');
      req.onsuccess = () => {
        const d = req.result;
        const tx = d.transaction(['sessions', 'attempts', 'progress'], 'readonly');
        const out = {};
        const s = tx.objectStore('sessions').getAll();
        s.onsuccess = () => {
          const ex = s.result.filter(x => x.mode === 'exam');
          out.exams = ex.map(x => ({ id: x.id, status: x.status, result: !!x.result, hasAbandoned: x.status === 'abandoned' }));
          const a = tx.objectStore('attempts').count();
          a.onsuccess = () => { out.attempts = a.result; resolve(out); };
        };
      };
    });
  });
  console.log('DB', JSON.stringify(db).slice(0, 500));
  // home: no continue should point to abandoned exam
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const home = (await page.locator('body').innerText()).replace(/\n+/g, ' | ');
  console.log('HOME:', home.slice(0, 200));
  console.log('LOGS', JSON.stringify(logs));
  await ctx.close();
})();
