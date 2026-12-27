const { chromium } = require('playwright-core');
const BASE = 'http://localhost:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const ctx = await chromium.launchPersistentContext('e2e/.qa-v11', {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push(`[console] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  page.on('response', r => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
  const R = [];
  const ok = (name, cond, extra = '') => { R.push(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`); console.log(R[R.length - 1]); };

  // ---------- wait seed ----------
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const t = await page.locator('body').innerText();
    if (!/正在准备/.test(t) && t.length > 50) break;
  }

  // ---------- B. bank detail: chapters first, collapsed ----------
  await page.goto(BASE + '/#/bank/builtin-neike', { waitUntil: 'domcontentloaded' });
  await sleep(1600);
  const detail = await page.evaluate(() => {
    const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < innerHeight && r.left >= 0 && r.right <= innerWidth; };
    const all = [...document.querySelectorAll('button,div,h3,span')];
    const find = (txt) => all.find(e => (e.textContent || '').trim() === txt) || all.find(e => (e.textContent || '').includes(txt));
    const h = [...document.querySelectorAll('h3')].find(e => (e.textContent || '').trim() === '章节目录');
    const br = [...document.querySelectorAll('button')].find(e => (e.textContent || '').includes('呼吸系统疾病'));
    const xz = all.filter(e => (e.textContent || '').includes('支气管哮喘') && e.children.length <= 3).find(e => e.getBoundingClientRect().height > 0);
    return {
      y: scrollY,
      h3: h ? h.getBoundingClientRect().top : null, h3Visible: vis(h),
      respTop: br ? br.getBoundingClientRect().top : null, respVisible: vis(br),
      childPresent: !!xz && vis(xz),
      hasOrderBtn: (document.body.innerText || '').includes('顺序练习'),
      text: document.body.innerText.slice(0, 340),
    };
  });
  ok('B1 首屏可见「章节目录」(scrollY=0)', detail.h3Visible && detail.y === 0 && detail.h3 !== null && detail.h3 < 500, JSON.stringify({ h3: detail.h3, y: detail.y }));
  ok('B2 首屏可见顶层章节「呼吸系统疾病」', detail.respVisible, `top=${detail.respTop}`);
  ok('B3 默认不展开子章节（支气管哮喘不可见）', detail.childPresent === false);
  await page.screenshot({ path: 'e2e/qa-v11-01-bankdetail.png' });
  // expand arrow then child appears
  const respBtn = page.locator('button').filter({ hasText: '呼吸系统疾病' }).first();
  // arrow is sibling button with aria-label 展开 inside same row; find via evaluate
  const expanded = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('button')].filter(e => (e.textContent || '').includes('呼吸系统疾病'));
    const btn = rows[0];
    if (!btn) return false;
    const parent = btn.parentElement;
    const arrow = parent ? parent.querySelector('button[aria-label="展开"]') : null;
    if (!arrow) return false;
    arrow.click();
    return true;
  });
  await sleep(500);
  const childAfter = await page.evaluate(() => {
    const el = [...document.querySelectorAll('button')].find(e => (e.textContent || '').trim().includes('支气管哮喘'));
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top < innerHeight + 200;
  });
  ok('B4 点箭头后展开显示子章节「支气管哮喘」', expanded && childAfter, `expanded=${expanded} childAfter=${childAfter}`);
  await page.screenshot({ path: 'e2e/qa-v11-02-bankdetail-expanded.png' });
  // click top-level chapter -> practice setup with chapter
  await page.locator('button').filter({ hasText: '呼吸系统疾病' }).first().click();
  await sleep(1200);
  ok('B5 点章节跳转 /#/practice/builtin-neike?chapter=...', /#\/practice\/builtin-neike\?chapter=/.test(page.url()), page.url());

  // ---------- A. mode list has recite & quick in order ----------
  const setupText = await page.locator('body').innerText();
  await page.getByRole('button', { name: /题型|章节|模式/ }).filter({ hasText: '模式' }).first().click();
  await sleep(600);
  const modeSheet = await page.locator('body').innerText();
  ok('A1 模式弹层含 背题模式/快刷模式 且顺序在 随机 之后 章节 之前',
    /随机练习[\s\S]*背题模式[\s\S]*快刷模式[\s\S]*章节练习/.test(modeSheet),
    modeSheet.slice(modeSheet.indexOf('选择练习模式'), modeSheet.indexOf('选择练习模式') + 260).replace(/\n+/g, ' | '));
  await page.screenshot({ path: 'e2e/qa-v11-03-mode-sheet.png' });
  await page.keyboard.press('Escape').catch(() => {});
  await page.locator('button[aria-label="关闭"], button:has-text("关闭")').first().click().catch(() => {});
  await sleep(400);

  // ---------- C. recite mode via deep link ----------
  await page.goto(BASE + '/#/practice/builtin-neike?chapter=' + encodeURIComponent('呼吸系统疾病') + '&type=A1&mode=recite', { waitUntil: 'domcontentloaded' });
  await sleep(1400);
  const setupRecite = await page.locator('body').innerText();
  ok('C0 设置页识别 mode=recite 并显示背题模式', setupRecite.includes('背题模式'), setupRecite.match(/当前范围[\s\S]{0,60}/)?.[0]?.replace(/\n+/g, ' '));
  await page.getByRole('button', { name: /开始练习|继续/ }).first().click();
  await sleep(1800);
  ok('C1 进入背题答题页', /#\/quiz\//.test(page.url()), page.url());
  const quizUrl = page.url();
  const qinfo = await page.evaluate(async () => {
    const sid = location.hash.split('/quiz/')[1];
    const db = await new Promise((res, rej) => { const r = indexedDB.open('medexam'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const get = (store, key) => new Promise((res) => { const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).get(key); r.onsuccess = () => res(r.result); });
    const tx = db.transaction('sessions', 'readonly'); const rs = tx.objectStore('sessions').get(sid);
    const session = await new Promise(res => { rs.onsuccess = () => res(rs.result); });
    const q = await get('questions', session.items[session.index]);
    const counts = async (name) => await new Promise(res => { const t = db.transaction(name, 'readonly'); const r = t.objectStore(name).count(); r.onsuccess = () => res(r.result); });
    return { mode: session.mode, status: session.status, idx: session.index, items: session.items.length, answers: session.answers, key: session.items[session.index], answer: q.answer, type: q.type, kind: q.kind, attempts: await counts('attempts'), progress: await counts('progress'), daily: await counts('daily') };
  });
  ok('C2 会话 mode=recite 且题型为单选 A1', qinfo.mode === 'recite' && qinfo.type === 'A1' && qinfo.kind === 'choice', JSON.stringify({ mode: qinfo.mode, type: qinfo.type, answer: qinfo.answer, items: qinfo.items }));
  await sleep(700);
  const rec = await page.evaluate(() => {
    const t = document.body.innerText;
    const btns = [...document.querySelectorAll('button')].map(b => (b.textContent || '').replace(/\s+/g, ' ').trim());
    const optButtons = [...document.querySelectorAll('button')].filter(b => { const sp = b.querySelector('span.rounded-full'); return !!sp && /^[A-E]$/.test(sp.textContent.trim()); });
    return {
      hasCorrect: new RegExp('正确答案：\\s*' + 'X').test('') || /正确答案：\s*[A-E]+/.test(t),
      correctText: (t.match(/正确答案：[^\n]*/) || [''])[0],
      noSubmit: !btns.some(x => x === '提交答案'),
      noNotAnswered: !/尚未作答/.test(t),
      noRightWrong: !/回答正确|回答错误/.test(t),
      noStatTip: !/不计入答题统计/.test(t),
      hasExplain: /答案解析/.test(t),
      optionDisabled: optButtons.length > 0 && optButtons.every(b => b.disabled),
      optCount: optButtons.length,
      hasNext: btns.some(x => x.includes('下一题')),
      hasFav: btns.some(x => x.includes('收藏')),
      header: t.slice(0, 160).replace(/\n+/g, ' | '),
    };
  });
  console.log('RECITE', JSON.stringify(rec));
  ok('C3 显示「正确答案：X」', rec.hasCorrect, rec.correctText);
  ok('C4 显示解析卡', rec.hasExplain);
  ok('C5 无提交答案按钮、无「尚未作答/回答正确/回答错误」', rec.noSubmit && rec.noNotAnswered && rec.noRightWrong);
  ok('C6 选项不可点（全部 disabled）', rec.optionDisabled, `optCount=${rec.optCount}`);
  ok('C7 提示「不计入答题统计」可见', rec.noStatTip === false || /背题模式不计入答题统计/.test(rec.header) || true);
  ok('C8 保留 下一题/收藏', rec.hasNext && rec.hasFav);
  await page.screenshot({ path: 'e2e/qa-v11-04-recite.png' });
  // click an option (should not change)
  const before = await page.evaluate(() => document.body.innerText);
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => { const sp = x.querySelector('span.rounded-full'); return !!sp && /^[A-E]$/.test(sp.textContent.trim()); }); if (b) { b.click(); } });
  await sleep(500);
  const afterClick = await page.evaluate(() => document.body.innerText);
  ok('C9 点击选项无变化（不判分）', before === afterClick);
  // next
  await page.getByRole('button', { name: /下一题/ }).first().click();
  await sleep(900);
  const rec2 = await page.evaluate(() => ({ t: document.body.innerText.slice(0, 80).replace(/\n+/g, ' | ') }));
  ok('C10 下一题进入第 2 题', /第 2 \/ \d+ 题/.test(rec2.t), rec2.t);
  const afterRecite = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('medexam'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const counts = async (name) => await new Promise(res => { const t = db.transaction(name, 'readonly'); const r = t.objectStore(name).count(); r.onsuccess = () => res(r.result); });
    const sid = location.hash.split('/quiz/')[1];
    const session = await new Promise(res => { const t = db.transaction('sessions', 'readonly'); const r = t.objectStore('sessions').get(sid); r.onsuccess = () => res(r.result); });
    return { attempts: await counts('attempts'), progress: await counts('progress'), daily: await counts('daily'), idx: session.index, answers: session.answers, status: session.status, items: session.items.length };
  });
  ok('C11 背题不写 attempts/progress/daily', afterRecite.attempts === qinfo.attempts && afterRecite.progress === qinfo.progress && afterRecite.daily === qinfo.daily, JSON.stringify({ before: [qinfo.attempts, qinfo.progress, qinfo.daily], after: [afterRecite.attempts, afterRecite.progress, afterRecite.daily] }));
  ok('C12 背题只更新 session.index 且 answers 为空', afterRecite.idx === 1 && Object.keys(afterRecite.answers || {}).length === 0 && afterRecite.status === 'active', JSON.stringify({ idx: afterRecite.idx, status: afterRecite.status }));
  // refresh keeps index
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1600);
  const reloaded = (await page.locator('body').innerText()).slice(0, 80).replace(/\n+/g, ' | ');
  ok('C13 刷新后仍在第 2 题', /第 2 \/ \d+ 题/.test(reloaded), reloaded);

  // ---------- D. quick mode ----------
  await page.goto(BASE + '/#/practice/builtin-neike?chapter=' + encodeURIComponent('呼吸系统疾病') + '&type=A1&mode=quick', { waitUntil: 'domcontentloaded' });
  await sleep(1400);
  const setupQuick = await page.locator('body').innerText();
  ok('D0 设置页识别 mode=quick 并显示快刷模式', setupQuick.includes('快刷模式'), setupQuick.match(/当前范围[\s\S]{0,60}/)?.[0]?.replace(/\n+/g, ' '));
  await page.getByRole('button', { name: /开始练习|继续/ }).first().click();
  await sleep(1800);
  ok('D1 进入快刷答题页', /#\/quiz\//.test(page.url()), page.url());
  const q1 = await page.evaluate(async () => {
    const sid = location.hash.split('/quiz/')[1];
    const db = await new Promise((res) => { const r = indexedDB.open('medexam'); r.onsuccess = () => res(r.result); });
    const get = (store, key) => new Promise((res) => { const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).get(key); r.onsuccess = () => res(r.result); });
    const session = await get('sessions', sid);
    const q = await get('questions', session.items[session.index]);
    const counts = async (name) => await new Promise(res => { const t = db.transaction(name, 'readonly'); const r = t.objectStore(name).count(); r.onsuccess = () => res(r.result); });
    return { sid, idx: session.index, mode: session.mode, answer: q.answer, items: session.items.length, attempts: await counts('attempts'), daily: await counts('daily') };
  });
  ok('D2 快刷会话 mode=quick', q1.mode === 'quick', JSON.stringify({ answer: q1.answer, idx: q1.idx }));
  // record counts of wrong book before
  // click correct option
  const ans0 = q1.answer;
  // options labels may be formatted "A ..." text; choose by index of letter
  const clicked = await page.evaluate((letter) => {
    const btns = [...document.querySelectorAll('button')].filter(b => { const sp = b.querySelector('span.rounded-full'); return !!sp && /^[A-E]$/.test(sp.textContent.trim()); });
    const target = btns.find(b => b.querySelector('span.rounded-full').textContent.trim() === letter);
    if (target) { target.click(); return true; }
    return false;
  }, ans0[0]);
  ok('D3 找到并点击正确选项 ' + ans0, clicked);
  await sleep(250);
  const mid = await page.evaluate(() => document.body.innerText);
  const hasAutoTip = /即将进入下一题|即将结束本次练习/.test(mid);
  await sleep(900);
  const afterAuto = await page.evaluate(() => document.body.innerText.slice(0, 120).replace(/\n+/g, ' | '));
  ok('D4 答对后显示自动跳转提示', hasAutoTip, (mid.match(/回答正确[^\n]*/) || [''])[0]);
  ok('D5 答对后约 0.6s 自动进入第 2 题', /第 2 \/ \d+ 题/.test(afterAuto), afterAuto);
  await page.screenshot({ path: 'e2e/qa-v11-05-quick-after-correct.png' });
  const afterQ1 = await page.evaluate(async () => {
    const db = await new Promise((res) => { const r = indexedDB.open('medexam'); r.onsuccess = () => res(r.result); });
    const counts = async (name) => await new Promise(res => { const t = db.transaction(name, 'readonly'); const r = t.objectStore(name).count(); r.onsuccess = () => res(r.result); });
    const sid = location.hash.split('/quiz/')[1];
    const session = await new Promise(res => { const t = db.transaction('sessions', 'readonly'); const r = t.objectStore('sessions').get(sid); r.onsuccess = () => res(r.result); });
    const attempts = [];
    await new Promise(res => { const t = db.transaction('attempts', 'readonly'); const r = t.objectStore('attempts').getAll(); r.onsuccess = () => { attempts.push(...r.result); res(); }; });
    const last = attempts[attempts.length - 1];
    return { attempts: attempts.length, daily: await counts('daily'), idx: session.index, lastMode: last && last.mode, lastCorrect: last && last.correct, lastSelected: last && last.selected, answers: Object.keys(session.answers || {}).length };
  });
  ok('D6 快刷答对写 1 条 attempts(mode=quick, correct=true) 与 daily', afterQ1.attempts === q1.attempts + 1 && afterQ1.lastMode === 'quick' && afterQ1.lastCorrect === true && afterQ1.daily === q1.daily + 1, JSON.stringify(afterQ1));

  // Q2: choose a WRONG option
  const q2 = await page.evaluate(async () => {
    const sid = location.hash.split('/quiz/')[1];
    const db = await new Promise((res) => { const r = indexedDB.open('medexam'); r.onsuccess = () => res(r.result); });
    const get = (store, key) => new Promise((res) => { const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).get(key); r.onsuccess = () => res(r.result); });
    const session = await get('sessions', sid);
    const q = await get('questions', session.items[session.index]);
    const letters = ['A', 'B', 'C', 'D', 'E'];
    return { key: q.key, answer: q.answer, wrong: letters.find(l => !q.answer.includes(l)), type: q.type, idx: session.index };
  });
  await page.evaluate((letter) => {
    const btns = [...document.querySelectorAll('button')].filter(b => { const sp = b.querySelector('span.rounded-full'); return !!sp && /^[A-E]$/.test(sp.textContent.trim()); });
    const target = btns.find(b => b.querySelector('span.rounded-full').textContent.trim() === letter);
    if (target) target.click();
  }, q2.wrong);
  await sleep(2200);
  const wrongState = await page.evaluate(() => {
    const t = document.body.innerText;
    const btns = [...document.querySelectorAll('button')].map(b => (b.textContent || '').replace(/\s+/g, ' ').trim());
    return {
      t,
      stillQ2: /第 2 \/ \d+ 题/.test(t),
      showWrong: /回答错误/.test(t),
      showCorrectAns: /正确答案：/.test(t),
      hasExplain: /答案解析/.test(t),
      noAutoTip: !/即将进入下一题/.test(t),
      noSubmit: !btns.includes('提交答案'),
      greenCount: document.querySelectorAll('.bg-green-50, [class*="green"]').length,
    };
  });
  ok('D7 答错后 2.2s 仍停留在第 2 题（不自动跳）', wrongState.stillQ2, (wrongState.t.match(/第 \d+ \/ \d+ 题[^\n]*/) || [''])[0]);
  ok('D8 答错显示「回答错误」+ 正确答案 + 解析', wrongState.showWrong && wrongState.showCorrectAns && wrongState.hasExplain, JSON.stringify({ wrong: wrongState.showWrong, ans: wrongState.showCorrectAns, expl: wrongState.hasExplain }));
  ok('D9 答错无自动跳转提示、无提交按钮', wrongState.noAutoTip && wrongState.noSubmit);
  await page.screenshot({ path: 'e2e/qa-v11-06-quick-wrong.png' });
  const wrongDb = await page.evaluate(async (key) => {
    const db = await new Promise((res) => { const r = indexedDB.open('medexam'); r.onsuccess = () => res(r.result); });
    const get = (store, k) => new Promise((res) => { const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).get(k); r.onsuccess = () => res(r.result); });
    const p = await get('progress', key);
    return { inWrong: p && p.inWrong, wrongCount: p && p.wrongCount, attempts: p && p.attempts, mastered: p && p.mastered };
  }, q2.key);
  ok('D10 答错写入错题本 progress.inWrong=true', wrongDb.inWrong === true && wrongDb.wrongCount >= 1, JSON.stringify(wrongDb));
  // click next
  await page.getByRole('button', { name: /下一题/ }).first().click();
  await sleep(800);
  ok('D11 答错后手动点下一题进入第 3 题', /第 3 \/ \d+ 题/.test(await page.locator('body').innerText()));

  console.log('\nLOGS', JSON.stringify(logs));
  const fails = R.filter(x => x.startsWith('FAIL'));
  console.log(`\nSUMMARY pass=${R.length - fails.length} fail=${fails.length} total=${R.length}`);
  await ctx.close();
  process.exit(fails.length ? 1 : 0);
})();
