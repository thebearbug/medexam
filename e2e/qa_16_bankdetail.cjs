/**
 * QA v1.1 / qa_16_bankdetail.cjs —— 变更 B：题库详情页章节目录优先（默认折叠）+ 完整概览卡在前。
 * 期望布局（最新需求）：PageHeader → 完整概览与操作卡 → 章节目录（默认折叠）→ 题型分类 → 底部统计。
 * 只读验收：不改业务代码；只新增本脚本与截图 qa-v11-*.png。
 */
'use strict';
const H = require('./qa_reg_v11_lib.cjs');
const { L, sleep, makeRunner, dialogText, closeSheet } = H;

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


const enc = encodeURIComponent;
const NEIKE = 'builtin-neike';

/** 章节目录中渲染出的章节名（span.block.truncate.leading-snug） */
async function chapNames(page) {
  return page.evaluate(() => {
    const h3 = [...document.querySelectorAll('h3')].find((e) => (e.textContent || '').trim() === '章节目录');
    const sec = h3 ? h3.closest('section') : null;
    if (!sec) return [];
    return [...sec.querySelectorAll('span')]
      .filter((s) => /truncate/.test(s.className || '') && /leading-snug/.test(s.className || ''))
      .map((s) => (s.textContent || '').trim());
  });
}

async function geo(page) {
  return page.evaluate(() => {
    const RC = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height), w: Math.round(r.width) };
    };
    const all = [...document.querySelectorAll('button')];
    const norm = (b) => (b.textContent || '').replace(/\s+/g, ' ').trim();
    const findBtn = (t) => all.find((b) => norm(b) === t) || all.find((b) => norm(b).includes(t));
    const h3s = [...document.querySelectorAll('h3')];
    const h3chap = h3s.find((e) => (e.textContent || '').trim() === '章节目录');
    const h3type = h3s.find((e) => (e.textContent || '').trim() === '题型分类');
    const seqBtn = findBtn('顺序练习');
    const randBtn = findBtn('随机练习');
    const chapSec = h3chap ? h3chap.closest('section') : null;
    const typeSec = h3type ? h3type.closest('section') : null;
    const ovSec = seqBtn ? seqBtn.closest('section') : null;
    const chapRow = chapSec ? [...chapSec.querySelectorAll('button')].find((b) => norm(b).includes('呼吸系统疾病')) : null;
    const chapBtns = chapSec
      ? [...chapSec.querySelectorAll('button')].filter((b) => norm(b).length > 0 && !b.getAttribute('aria-label'))
      : [];
    const firstRow = chapBtns[0] || null;
    const shell = document.querySelector('main') ? document.querySelector('main').parentElement : null;
    const rel = (a, b) =>
      a && b ? (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? 'before' : 'after') : 'unknown';
    const ring = document.querySelector('svg circle') ? true : false;
    return {
      scrollY,
      innerW: innerWidth,
      innerH: innerHeight,
      scrollW: document.documentElement.scrollWidth,
      scrollH: document.documentElement.scrollHeight,
      h3chap: RC(h3chap),
      h3type: RC(h3type),
      seq: RC(seqBtn),
      rand: RC(randBtn),
      chapRow: RC(chapRow),
      firstRow: RC(firstRow),
      firstRowText: firstRow ? norm(firstRow).slice(0, 40) : null,
      ring,
      shell: RC(shell),
      order: { ovVsChap: rel(ovSec, chapSec), chapVsType: rel(chapSec, typeSec) },
      text: document.body.innerText,
      btnTexts: all.map(norm).filter((x) => x && x.length <= 8),
      compactBar: [...document.querySelectorAll('p')].some((p) => /^已完成\s*\d+%\s*·\s*已做/.test((p.textContent || '').trim())),
    };
  });
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_16_bankdetail');

  try {
    await L.go(page, '/');
    await L.waitReady(page);
  } catch (e) {
    R.ok('初始化失败', false, String(e));
  }

  /* ==================== B1 / B2 / B3 / B4（内科学） ==================== */
  await R.section('B-neike', async () => {
    await L.go(page, `/bank/${NEIKE}`, 1600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(500);
    const g = await geo(page);
    R.ok('B1-1 scrollY=0 且无横向溢出', g.scrollY === 0 && g.scrollW <= g.innerW + 1, `scrollY=${g.scrollY} scrollW=${g.scrollW} innerW=${g.innerW}`);
    R.ok(
      'B1-2 首屏完整概览卡可见（顺序练习/随机练习按钮在视口内）',
      !!g.seq && !!g.rand && g.seq.top >= 0 && g.seq.bottom <= g.innerH && g.rand.bottom <= g.innerH,
      JSON.stringify({ seq: g.seq, rand: g.rand, innerH: g.innerH }),
    );
    R.ok(
      'B1-3 首屏可见「章节目录」标题',
      !!g.h3chap && g.h3chap.top >= 0 && g.h3chap.top < g.innerH,
      JSON.stringify(g.h3chap),
    );
    R.ok(
      'B1-4 首屏可见并可点顶层章节「呼吸系统疾病」',
      !!g.chapRow && g.chapRow.top >= 0 && g.chapRow.top < g.innerH && g.chapRow.h > 0 && g.chapRow.left >= 0 && g.chapRow.right <= g.innerW + 1,
      JSON.stringify(g.chapRow),
    );
    await R.shot(page, '30-bankdetail-neike');

    // B2 默认折叠
    R.ok('B2-1 默认不出现子章节「支气管哮喘」', !g.text.includes('支气管哮喘'), (g.text.match(/支气管哮喘/) || [''])[0]);
    const names0 = await chapNames(page);
    R.ok(
      'B2-1b 渲染的章节节点均为顶层（8 个顶层章节，无「 / 」子节点）',
      names0.length === 8 && names0.includes('呼吸系统疾病') && !names0.some((x) => x.includes(' / ')),
      JSON.stringify(names0),
    );
    const expand = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').replace(/\s+/g, ' ').includes('呼吸系统疾病'));
      if (!btn) return { ok: false };
      const row = btn.parentElement;
      const arrow = row ? row.querySelector('button[aria-label="展开"]') : null;
      if (!arrow) return { ok: false, reason: 'no-arrow' };
      arrow.click();
      return { ok: true };
    });
    await sleep(600);
    let t2 = await page.locator('body').innerText();
    const names1 = await chapNames(page);
    R.ok('B2-2 点箭头展开后出现子章节「支气管哮喘」', expand.ok && t2.includes('支气管哮喘') && names1.length > 8 && names1.includes('支气管哮喘'), `clicked=${JSON.stringify(expand)} 渲染节点数=${names1.length}（折叠前 8） 示例=${names1.slice(0, 12).join(',')}`);
    await R.shot(page, '31-bankdetail-expanded');
    const collapse = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').replace(/\s+/g, ' ').includes('呼吸系统疾病'));
      const row = btn ? btn.parentElement : null;
      const arrow = row ? row.querySelector('button[aria-label="收起"]') : null;
      if (!arrow) return false;
      arrow.click();
      return true;
    });
    await sleep(600);
    t2 = await page.locator('body').innerText();
    const names2 = await chapNames(page);
    R.ok('B2-3 再点收起子章节消失（回到 8 个顶层节点）', collapse && !t2.includes('支气管哮喘') && names2.length === 8 && !names2.some((x) => x.includes(' / ')), `collapse=${collapse} names=${names2.length}`);

    // B4 DOM 顺序（完整概览卡 → 章节目录 → 题型分类）
    R.ok('B4-1 完整概览卡位于章节目录之前', g.order.ovVsChap === 'before', JSON.stringify(g.order));
    R.ok('B4-2 章节目录位于题型分类之前', g.order.chapVsType === 'before', JSON.stringify(g.order));
    R.ok('B4-3 不存在「紧凑概览条」（已完成 x% · 已做 m / N 题 · 正确率）', g.compactBar === false);
    const need = ['顺序练习', '随机练习', '追加导入', '导出', '重命名', '删除'];
    R.ok('B4-4 完整概览卡含 6 个操作按钮', need.every((x) => g.btnTexts.includes(x)), g.btnTexts.join('|'));
    const ovText = (await page.locator('body').innerText()).replace(/\n/g, '|');
    R.ok('B4-5 概览卡含 进度环/共N题/已做/正确率/错题/收藏/题库描述', g.ring && /共\s*8678\s*题/.test(ovText.replace(/\s+/g, ' ')) && /已做/.test(ovText) && /正确率/.test(ovText) && /错题/.test(ovText) && /收藏/.test(ovText) && /内科学（8大系统/.test(ovText), ovText.slice(0, 260));
    R.ok('B4-6 「题型分类」区域存在（内科学题型 chips）', /题型分类/.test(ovText) && /A1型题/.test(ovText) && /X型题|简答题/.test(ovText), (ovText.match(/题型分类[^|]*/) || [''])[0]);
    R.ok('B4-7 底部统计文字存在', /共\s*8\s*个章节\s*·\s*\d+\s*个题型分类/.test(ovText.replace(/\s+/g, ' ')), (ovText.match(/共 \d+ 个章节[^|]*/) || [''])[0] || ovText.slice(-80));

    // 弹层可用性：导出 / 重命名 / 删除
    await page.locator('button').filter({ hasText: /^导出$/ }).first().click();
    await sleep(700);
    let dlg = await dialogText(page);
    R.ok('B4-8 点「导出」弹出导出格式选择弹层', /导出题库|Excel 表格|JSON 题库文件/.test(dlg), dlg.slice(0, 80).replace(/\n/g, '|'));
    await R.shot(page, '32-bankdetail-export-sheet');
    await closeSheet(page);

    await page.locator('button').filter({ hasText: /^重命名$/ }).first().click();
    await sleep(700);
    dlg = await dialogText(page);
    const inputVal = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      const i = d ? d.querySelector('input') : null;
      return i ? i.value : null;
    });
    R.ok('B4-9 点「重命名」弹出重命名弹窗且预填当前名称（未改数据）', /重命名题库/.test(dlg) && inputVal === '内科学', `input=${inputVal}`);
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '取消' }).first().click();
    await sleep(500);

    await page.locator('button').filter({ hasText: /^删除$/ }).first().click();
    await sleep(700);
    dlg = await dialogText(page);
    R.ok('B4-10 点「删除」弹出删除确认弹窗（未确认，数据保留）', /删除题库？/.test(dlg) && /操作不可恢复/.test(dlg), dlg.slice(0, 120).replace(/\n/g, '|'));
    await R.shot(page, '33-bankdetail-delete-dialog');
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '取消' }).first().click();
    await sleep(500);
    const stillNeike = await page.locator('body').innerText();
    R.ok('B4-11 取消删除后仍在内科学详情页', /内科学/.test(stillNeike) && /章节目录/.test(stillNeike));

    // 追加导入入口可用（跳转后再返回）
    await page.locator('button').filter({ hasText: /^追加导入$/ }).first().click();
    await sleep(1400);
    R.ok('B4-12 「追加导入」跳转 /import?bankId=builtin-neike', /#\/import\?bankId=builtin-neike/.test(page.url()), page.url());
    await L.go(page, `/bank/${NEIKE}`, 1400);

    // B3 点顶层章节
    const chapBtn = page.locator('main button').filter({ hasText: '呼吸系统疾病' }).first();
    await chapBtn.click();
    await sleep(1500);
    const url = page.url();
    R.ok('B3-1 点顶层章节跳转 /#/practice/builtin-neike?chapter=…', /#\/practice\/builtin-neike\?chapter=/.test(url) && url.includes(enc('呼吸系统疾病')), url);
    const setup = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('B3-2 设置页显示该章节且题量 1405', /章节：[^|]*呼吸系统疾病/.test(setup) && /当前范围\s*1405\s*题/.test(setup), `${(setup.match(/当前范围[^|]*/) || [''])[0]} | ${(setup.match(/章节：[^|]*/) || [''])[0]}`);
    await R.shot(page, '34-practice-setup-chapter');
  });

  /* ==================== B5 外科学（无题型）/ 全科医学 ==================== */
  await R.section('B5', async () => {
    const wkJson = L.bankJson('waike.json');
    const wkTop = new Set(wkJson.questions.map((q) => (q.chapter || [])[0]).filter(Boolean));
    const qkJson = L.bankJson('quanke.json');
    const qkTop = new Set(qkJson.questions.map((q) => (q.chapter || [])[0]).filter(Boolean));

    await L.go(page, `/bank/builtin-waike`, 1600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(500);
    const g1 = await geo(page);
    const namesWk = await chapNames(page);
    R.ok('B5-1 外科学：概览卡在章节目录之前', g1.order.ovVsChap === 'before', JSON.stringify(g1.order));
    R.ok('B5-2 外科学：首屏可见章节目录标题与顶层章节', !!g1.h3chap && g1.h3chap.top >= 0 && g1.h3chap.top < g1.innerH && !!g1.firstRow && g1.firstRow.top >= 0 && g1.firstRow.top < g1.innerH, JSON.stringify({ h3: g1.h3chap, firstRow: g1.firstRow, text: g1.firstRowText, innerH: g1.innerH }));
    R.ok('B5-3 外科学：默认折叠（仅渲染顶层章节节点，无「 / 」子节点）', namesWk.length === wkTop.size && !namesWk.some((x) => x.includes(' / ')), `渲染=${namesWk.length} 顶层=${wkTop.size}`);
    R.ok('B5-4 外科学：题型区保留「没有题型标记」提示', /没有题型标记/.test(g1.text), (g1.text.match(/[^\n]*没有题型标记[^\n]*/) || [''])[0]);
    await R.shot(page, '35-bankdetail-waike');

    await L.go(page, `/bank/builtin-quanke`, 1600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(500);
    const g2 = await geo(page);
    const namesQk = await chapNames(page);
    R.ok('B5-5 全科医学：概览卡在前、章节目录在后且首屏可见', g2.order.ovVsChap === 'before' && !!g2.h3chap && g2.h3chap.top >= 0 && g2.h3chap.top < g2.innerH, JSON.stringify({ order: g2.order, h3: g2.h3chap }));
    R.ok(
      'B5-6 全科医学：章节树仅渲染顶层节点（数据集为单层章节，无子节点）',
      namesQk.length === qkTop.size && !namesQk.some((x) => x.includes(' / ')),
      `渲染=${namesQk.length} 顶层=${qkTop.size} 示例=${namesQk.slice(0, 2).join(',')}`,
    );
    await R.shot(page, '36-bankdetail-quanke');
  });

  /* ==================== B6 空题库空态 ==================== */
  await R.section('B6', async () => {
    const name = 'QA空库v11-' + Date.now().toString().slice(-6);
    await L.go(page, '/banks', 1400);
    await page.locator('button[aria-label="更多操作"]').first().click();
    await sleep(700);
    const sheetTxt = await dialogText(page);
    R.ok('B6-1 题库页「+」弹出操作弹层含「新建空题库」', /新建空题库/.test(sheetTxt), sheetTxt.slice(0, 80).replace(/\n/g, '|'));
    await page.locator('[role="dialog"]').last().getByRole('button', { name: /新建空题库/ }).first().click();
    await sleep(700);
    const dlgTxt = await dialogText(page);
    R.ok('B6-2 新建题库弹窗', /新建题库/.test(dlgTxt), dlgTxt.slice(0, 60).replace(/\n/g, '|'));
    await page.locator('[role="dialog"]').last().locator('input').first().fill(name);
    await sleep(200);
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '创建', exact: true }).click();
    await sleep(1800);
    const id = (page.url().split('/bank/')[1] || '').split('?')[0];
    R.ok('B6-3 创建后进入新空题库详情', /#\/bank\//.test(page.url()), `url=${page.url()} id=${id}`);
    await sleep(600);
    const t = await page.locator('body').innerText();
    R.ok('B6-4 空题库章节目录区显示空态文案', /该题库暂无题目/.test(t) && /导入题目后会自动生成章节目录/.test(t), (t.match(/该题库暂无题目[^\n]*/) || [''])[0]);
    const goImport = page.locator('button').filter({ hasText: '去导入题目' }).first();
    R.ok('B6-5 空态含「去导入题目」按钮', (await goImport.count()) > 0);
    await R.shot(page, '37-empty-bank-detail');
    await goImport.click();
    await sleep(1500);
    R.ok('B6-6 「去导入题目」跳 /import?bankId=…', /#\/import\?bankId=/.test(page.url()) && page.url().includes(enc(id)), page.url());
    await R.shot(page, '38-import-from-empty');

    // 删除该空库
    await L.go(page, `/bank/${id}`, 1400);
    await page.locator('button').filter({ hasText: /^删除$/ }).first().click();
    await sleep(700);
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '确认删除', exact: true }).click();
    await sleep(1600);
    const after = await page.locator('body').innerText();
    R.ok('B6-7 删除空题库后回到题库列表且列表中不再出现该库', /#\/banks/.test(page.url()) && !after.includes(name), `url=${page.url()}`);
  });

  /* ==================== B7 桌面 1280×800 ==================== */
  await R.section('B7', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await sleep(400);
    await L.go(page, `/bank/${NEIKE}`, 1800);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(600);
    const g = await geo(page);
    R.ok('B7-1 桌面无横向滚动', g.scrollW <= g.innerW + 1, `scrollW=${g.scrollW} innerW=${g.innerW}`);
    R.ok('B7-2 桌面内容居中（480 容器）', !!g.shell && g.shell.w <= 482 && Math.abs(g.shell.left - (g.innerW - g.shell.w) / 2) <= 2, JSON.stringify(g.shell));
    R.ok('B7-3 桌部首屏可见完整概览卡与章节目录 + 顶层章节', !!g.seq && g.seq.top >= 0 && g.seq.bottom <= g.innerH && !!g.h3chap && g.h3chap.top < g.innerH && !!g.chapRow && g.chapRow.top < g.innerH, JSON.stringify({ seq: g.seq, h3: g.h3chap, row: g.chapRow, innerH: g.innerH }));
    await R.shot(page, 'desktop-bankdetail');
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(300);
  });

  const sum = R.summary(logs);
  console.log(`\nSCRIPT qa_16_bankdetail ${sum.pass} passed / ${sum.fail} failed`);
  await ctx.close();
  process.exit(sum.fail ? 1 : 0);
})();
