const { chromium } = require('playwright-core');
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.qa-v11', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'] });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto('http://localhost:4173/#/bank/builtin-neike', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  const r = await page.evaluate(() => {
    const vis = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.width > 0; };
    const btns = [...document.querySelectorAll('button')];
    const txt = (t) => btns.find(b => (b.textContent || '').trim() === t) || btns.find(b => (b.textContent || '').includes(t));
    const seq = txt('顺序练习'), rnd = txt('随机练习');
    const h3s = [...document.querySelectorAll('h3')];
    const chH = h3s.find(h => h.textContent.trim() === '章节目录');
    const tyH = h3s.find(h => h.textContent.trim() === '题型分类');
    const resp = btns.find(b => (b.textContent || '').includes('呼吸系统疾病'));
    const xz = btns.find(b => (b.textContent || '').includes('支气管哮喘'));
    const body = document.body.innerText;
    return {
      y: scrollY,
      seq: seq ? { top: Math.round(seq.getBoundingClientRect().top), bottom: Math.round(seq.getBoundingClientRect().bottom), vis: vis(seq) } : null,
      rndVis: vis(rnd),
      chH: chH ? { top: Math.round(chH.getBoundingClientRect().top), vis: vis(chH) } : null,
      tyTop: tyH ? Math.round(tyH.getBoundingClientRect().top) : null,
      resp: resp ? { top: Math.round(resp.getBoundingClientRect().top), bottom: Math.round(resp.getBoundingClientRect().bottom), vis: vis(resp) } : null,
      childVisible: xz ? vis(xz) : false,
      hasCompact: /已完成 \d+% · 已做 \d+ \/ \d+ 题 · 正确率/.test(body),
      actions: ['追加导入','导出','重命名','删除'].map(t => !!txt(t)),
      sw: document.documentElement.scrollWidth, iw: innerWidth,
    };
  });
  console.log(JSON.stringify(r, null, 1));
  await page.screenshot({ path: 'e2e/qa-v11-07-bankdetail-v2.png' });
  await ctx.close();
})();
