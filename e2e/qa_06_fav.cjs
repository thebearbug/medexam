/**
 * QA-06 / G 收藏夹
 * - 答题页收藏 → /favorites 出现；再次点击取消 → 消失
 * - 收藏练习可用；按科目（题库）/章节筛选
 */
const L = require('./qa_lib.cjs');

/* v1.7 兼容（PRD §6 清单 / ARCH §13.2）：旧脚本按「URL 参数即全部选择 / 无 UI 记忆」断言。
   uiMemory 读顺序 = localStorage → 进程内镜像（mirror）→ 默认；同会话内只删 localStorage 不会清掉 mirror，
   因此这里把 medexam.ui.* 改写成「中性记忆」（practice: 全章/全题型/顺序；bankDetail/scroll/wrong: {}），
   等价于旧版「无记忆」基线，且对同一 JS 上下文立即生效。 */
(() => {
  if (typeof L === 'undefined' || !L || typeof L.go !== 'function' || L.go.__v17ui) return;
  const raw = L.go.bind(L);
  const wrapped = async (page, hash, waitMs) => {
    try {
      if (page && !page.isClosed()) {
        await page.evaluate(() => {
          try {
            const ls = window.localStorage;
            const keys = [];
            for (let i = 0; i < (ls.length || 0); i += 1) keys.push(ls.key(i));
            for (const k of keys) {
              if (!k || !k.startsWith('medexam.ui.')) continue;
              if (k.startsWith('medexam.ui.practice.')) {
                ls.setItem(k, '{"chapters":[],"types":[],"mode":"seq"}');
              } else if (k.startsWith('medexam.ui.bankDetail.')) {
                ls.setItem(k, '{}');
              } else if (k === 'medexam.ui.wrong' || k === 'medexam.ui.scroll') {
                ls.setItem(k, '{}');
              } else {
                ls.removeItem(k);
              }
            }
          } catch (e) { /* ignore */ }
        });
      }
    } catch (e) { /* ignore */ }
    return raw(page, hash, waitMs);
  };
  wrapped.__v17ui = true;
  L.go = wrapped;
})();


const BANK = 'builtin-neike';
const CH = '消化系统疾病 / 胃食管反流';
const TARGET_KEY = 'builtin-neike::nk-03-02-A1-001';

async function favTotal(page) {
  const t = await L.bodyText(page);
  const m = /共\s*(\d+)\s*题/.exec(t);
  return m ? Number(m[1]) : -1;
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_06_fav');
  const nk = L.bankJson('neike.json');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await L.deleteProgress(page, TARGET_KEY);
    await L.deleteProgress(page, 'builtin-neike::nk-01-05-A1-001');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);

    await L.go(page, '/favorites', 1000);
    await L.waitText(page, /收藏夹/, 15000);
    const base = await favTotal(page);
    R.info(`收藏基线=${base}`);

    // 进入答题页
    await L.go(page, `/practice/${BANK}?chapter=${encodeURIComponent(CH)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    const uiText = await page.locator('main').innerText();
    const q = L.findQByPageText(nk, uiText);
    R.ok('G 定位到目标题（nk-03-02-A1-001）', !!q && q.no === 'nk-03-02-A1-001', q && q.no);

    // 收藏
    const favBtn = page.getByRole('button', { name: '收藏', exact: true });
    await favBtn.click();
    await L.sleep(700);
    let bt = await L.bodyText(page);
    R.ok('G 点击收藏提示「已收藏」', /已收藏/.test(bt), bt.slice(-150).replace(/\n/g, ' | '));
    let cls = (await favBtn.getAttribute('class')) || '';
    R.ok('G 收藏按钮高亮（amber）', cls.includes('text-amber-500'), cls.slice(0, 160));
    await L.shot(page, 'g01-favorited');

    await L.go(page, '/favorites', 1200);
    await L.waitText(page, /收藏夹/, 15000);
    const afterFav = await favTotal(page);
    R.eq('G 收藏夹数量 +1', afterFav - base, 1);
    const stemHead = L.stripHtml(q ? q.stem : '').slice(0, 10);
    const favRows = await page.locator('main button').filter({ hasText: stemHead }).count();
    R.ok('G 收藏夹出现该题', favRows >= 1, `count=${favRows} stem=${stemHead}`);
    const rowTxt = (await page.locator('main button').filter({ hasText: stemHead }).first().innerText()).replace(/\n/g, ' | ');
    R.info('收藏条目: ' + rowTxt);
    R.ok('G 收藏条目含题库/题型/章节信息', /内科学/.test(rowTxt) && /消化系统疾病/.test(rowTxt), rowTxt);
    await L.shot(page, 'g02-fav-list');

    // 再次点击取消收藏（回到答题页）
    await L.go(page, `/practice/${BANK}?chapter=${encodeURIComponent(CH)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    const favBtn2 = page.getByRole('button', { name: '收藏', exact: true });
    await favBtn2.click();
    await L.sleep(700);
    bt = await L.bodyText(page);
    R.ok('G 再次点击提示「已取消收藏」', /已取消收藏/.test(bt), bt.slice(-150).replace(/\n/g, ' | '));
    cls = (await favBtn2.getAttribute('class')) || '';
    R.ok('G 取消后按钮不再高亮', !cls.includes('text-amber-500'), cls.slice(0, 160));

    await L.go(page, '/favorites', 1200);
    await L.waitText(page, /收藏夹/, 15000);
    const afterUnfav = await favTotal(page);
    R.eq('G 取消收藏后数量回到基线', afterUnfav, base);
    R.eq('G 收藏夹不再出现该题', await page.locator('main button').filter({ hasText: stemHead }).count(), 0);

    // 重新收藏，用于验证收藏练习与筛选
    await L.go(page, `/practice/${BANK}?chapter=${encodeURIComponent(CH)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    await page.getByRole('button', { name: '收藏', exact: true }).click();
    await L.sleep(700);

    // 再收藏另一章节的题，用于验证章节筛选确实生效
    const CH2 = '呼吸系统疾病 / 支气管哮喘';
    await L.go(page, `/practice/${BANK}?chapter=${encodeURIComponent(CH2)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    const ch2Text = await page.locator('main').innerText();
    const ch2Stem = (ch2Text.split('\n').map((s) => s.trim()).filter((s) => s && !/^(A1型题|A2型题|A3型题|B型题|X型题|简答题|未分类)$/.test(s))[0] || '').slice(0, 10);
    await page.getByRole('button', { name: '收藏', exact: true }).click();
    await L.sleep(700);
    R.info(`已在两个章节各收藏 1 题；第二题题干=${ch2Stem}`);

    // ---------- 按题库（科目）筛选 + 收藏练习 ----------
    await L.go(page, '/favorites', 1200);
    await L.waitText(page, /收藏夹/, 15000);
    const allCount = await favTotal(page);
    await page.locator('main button').filter({ hasText: /全部题库|内科学/ }).first().click();
    await L.sleep(600);
    await page.locator('[role="dialog"]').last().getByRole('button', { name: /内科学/ }).first().click();
    await L.sleep(900);
    const bankCount = await favTotal(page);
    R.ok('G 收藏夹可按题库（科目）筛选', /内科学/.test(await L.bodyText(page)) && bankCount <= allCount && bankCount > 0, `all=${allCount} neike=${bankCount}`);
    R.eq('G 内科学收藏夹包含该题', await page.locator('main button').filter({ hasText: stemHead }).count(), 1);
    R.eq('G 内科学收藏数 = 2（两个章节各 1 题）', bankCount, 2);
    await L.shot(page, 'g03-fav-filter-bank');

    await L.clickBtn(page, '收藏练习', { wait: 1800 });
    let p = await L.progress(page);
    R.ok('G 收藏练习可进入答题页', !!p && /#\/quiz\//.test(page.url()), page.url());
    if (p) R.eq('G 收藏练习题量 = 内科学收藏数', p.total, bankCount);
    const q1Text = await page.locator('main').innerText();
    const q1Flat = q1Text.replace(/\s+/g, '');
    R.ok(
      'G 收藏练习只含收藏题（第 1 题为两道收藏题之一）',
      q1Flat.includes(stemHead) || q1Flat.includes(ch2Stem.replace(/\s+/g, '')),
      q1Text.slice(0, 200).replace(/\n/g, ' | '),
    );
    await L.shot(page, 'g04-fav-practice');

    // ---------- 章节筛选（模式=收藏练习 + 章节）----------
    await L.go(page, `/practice/${BANK}?mode=fav`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    let tp = await page.locator('main').innerText();
    const mAll = /当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' '));
    R.eq('G 收藏练习（不限章节）范围题量 = 该库收藏数', mAll && mAll[1], bankCount);

    await L.go(page, `/practice/${BANK}?mode=fav&chapter=${encodeURIComponent(CH)}`, 1200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await L.waitText(page, /当前范围/, 15000);
    await L.sleep(500);
    tp = await page.locator('main').innerText();
    const mCh = /当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' '));
    R.eq('G 收藏练习 + 章节筛选后范围 = 1 题', mCh && mCh[1], 1);
    R.ok('G 练习设置页显示收藏模式与章节筛选标签', /收藏练习/.test(tp) && /章节：胃食管反流/.test(tp.replace(/\n/g, ' ')), tp.slice(0, 300).replace(/\n/g, ' | '));
    await L.shot(page, 'g05-fav-chapter-filter');
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
