/**
 * QA v1.4 / qa_21_wrong_filter.cjs —— 变更 B：答题卡「只看错题」（PRD v1.4 §6 验收 13–20）
 * 依据：docs/PRD-v1.4-共享刷题进度与只看错题.md §3/§6；docs/ARCH-v1.4-...md
 *   - 错题口径：本次会话 answers[k].correct === false（不混用全局 progress.inWrong）
 *   - 位置：统计行下方、题号宫格上方独占一行；chip「只看错题」+ 右小字「错题 M 题 · 共 N 题」
 *   - 交互：点 chip 只切视图（不关弹层、不 Toast、不写库），宫格只渲染错题原始序号（红色），当前题高亮照常
 *   - 统计行不随筛选变化；空态「本次练习暂无错题」；模拟考不显示；离开答题页后重置为关闭
 * 环境：preview http://localhost:4173（v1.4 构建 index-PTIJ9RJm.js），独立 profile e2e/.qa-v14-wrong。
 * 只读验收：不改业务代码；截图 qa-v14-11..16-*.png。
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v14-wrong');

const enc = encodeURIComponent;
const H = require('./qa_18_lib.cjs');
const {
  L,
  sleep,
  injectProbes,
  resetOriginData,
  waitToast,
  readToasts,
  dialogCount,
  closeSheet,
  clickOption,
  clickBottom,
  curQuiz,
  openSheet,
  setupInfo,
  sessionOne,
  progressRows,
} = H;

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
const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题 A1
const CH_B = '呼吸系统疾病 / 绪论'; // 2 题 A1
const CH_LEG = '泌尿系统疾病 / 遗传性肾病'; // 3 题 A2

const shot = async (page, name) => {
  await sleep(250);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v14-${name}.png`) });
};

async function toSetup(page, qs, wait = 1300) {
  await L.go(page, `/practice/${BANK}${qs ? `?${qs}` : ''}`, wait);
}

async function waitQuizSid(page, timeout = 6000) {
  const t0 = Date.now();
  for (;;) {
    const h = await page.evaluate(() => location.hash);
    const m = /^#\/quiz\/([^/?#]+)/.exec(h);
    if (m) return m[1];
    if (Date.now() - t0 > timeout) return null;
    await sleep(120);
  }
}

/** 点设置页主按钮（开始练习 / 继续练习），返回进入的 sid */
async function clickPrimaryStart(page, wait = 1800) {
  const r = await page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => /^(开始练习|继续练习)$/.test((x.innerText || '').trim()));
    if (!b) return { ok: false, reason: 'no-primary' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true, text: (b.innerText || '').trim() };
  });
  await sleep(wait);
  const sid = await waitQuizSid(page);
  return { ...r, sid };
}

/** 常规作答（点选 → 提交答案），返回 { ok, key, judge, index } */
async function answerSubmit(page, want = 'correct', wait = 650) {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-q' };
  const letters = ['A', 'B', 'C', 'D', 'E'];
  const right = letters.find((l) => String(q.answer).includes(l)) || letters[0];
  const letter = want === 'correct' ? right : letters.find((l) => !String(q.answer).includes(l)) || 'E';
  const c = await clickOption(page, letter);
  await sleep(260);
  const sub = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'));
    if (!b) return { ok: false, reason: 'no-btn' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  const body = await page.locator('body').innerText();
  const judge = /回答正确/.test(body) ? 'correct' : /回答错误/.test(body) ? 'wrong' : 'none';
  return { ok: c.ok === true && sub.ok === true, key: q.key, letter, judge, mode: q.mode, index: q.index };
}

/** 答题卡「只看错题」筛选行 + 布局 + 宫格/空态 量测 */
async function filterInfo(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
    };
    const dr = d.getBoundingClientRect();
    const dialog = { x: +dr.x.toFixed(1), y: +dr.y.toFixed(1), w: +dr.width.toFixed(1), h: +dr.height.toFixed(1), right: +dr.right.toFixed(1), bottom: +dr.bottom.toFixed(1) };
    const chips = [...d.querySelectorAll('[data-filter]')];
    const chip = d.querySelector('[data-filter="wrong"]');
    const h3 = d.querySelector('h3');
    const titleRow = h3 ? h3.parentElement : null;
    const sw = d.querySelector('[data-mode]');
    const swWrap = sw ? sw.parentElement : null;
    const row = chip ? chip.parentElement : null;
    let statsEl = row && row.previousElementSibling ? row.previousElementSibling : null;
    if (!statsEl) {
      // 模拟考无筛选行：按内容定位统计行（直接子元素全为 span，含「已答 N / 未答 N / 共 N 题」）
      statsEl =
        [...d.querySelectorAll('div')].find((e) => {
          const kids = [...e.children];
          if (kids.length === 0 || kids.length > 4) return false;
          if (!kids.every((c) => c.tagName === 'SPAN')) return false;
          return /已答\s*\d+|共\s*\d+\s*题/.test((e.textContent || '').replace(/\s+/g, ' '));
        }) || null;
    }
    const afterRow = row ? row.nextElementSibling : null;
    const grid = d.querySelector('div.grid.grid-cols-5');
    const cs = chip ? getComputedStyle(chip) : null;
    const mini = row ? [...row.children].find((e) => e !== chip) : null;
    const mcs = mini ? getComputedStyle(mini) : null;
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const dTxt = d.innerText || '';
    return {
      open: true,
      dialog,
      chipCount: chips.length,
      hasChip: !!chip,
      chipText: chip ? txt(chip.textContent) : null,
      aria: chip ? chip.getAttribute('aria-pressed') : null,
      chipCls: chip ? String(chip.className || '') : null,
      chipActive: chip ? /bg-primary-600/.test(chip.className || '') && /text-white/.test(chip.className || '') : null,
      chipBg: cs ? cs.backgroundColor : null,
      chipWhiteSpace: cs ? cs.whiteSpace : null,
      chipRect: rectOf(chip),
      chipScroll: chip ? { sw: chip.scrollWidth, cw: chip.clientWidth } : null,
      miniText: mini ? txt(mini.textContent) : null,
      miniRect: rectOf(mini),
      miniWhiteSpace: mcs ? mcs.whiteSpace : null,
      miniScroll: mini ? { sw: mini.scrollWidth, cw: mini.clientWidth } : null,
      row: row ? { rect: rectOf(row), scrollW: row.scrollWidth, clientW: row.clientWidth, children: row.children.length } : null,
      statsText: statsEl ? txt(statsEl.textContent) : null,
      statsSpans: statsEl ? [...statsEl.children].map((e) => txt(e.textContent)) : null,
      statsRect: rectOf(statsEl),
      titleText: h3 ? txt(h3.textContent) : null,
      titleRect: rectOf(titleRow),
      swCount: swWrap ? swWrap.children.length : 0,
      swRect: rectOf(swWrap),
      swItems: [...d.querySelectorAll('[data-mode]')].map((b) => ({ mode: b.getAttribute('data-mode'), text: txt(b.textContent), pressed: b.getAttribute('aria-pressed') })),
      grid: grid
        ? {
            count: grid.children.length,
            labels: [...grid.children].map((b) => txt(b.textContent)),
            classes: [...grid.children].map((b) => String(b.className || '')),
            rect: rectOf(grid),
          }
        : { count: 0, labels: [], classes: [], rect: null },
      afterRect: rectOf(afterRow),
      afterText: afterRow ? txt(afterRow.textContent) : null,
      emptyText: /本次练习暂无错题/.test(dTxt) ? '本次练习暂无错题' : null,
      dialogText: dTxt.replace(/\s*\n\s*/g, ' | ').trim(),
    };
  });
}

/** progress/attempts/daily/sessions 四表原始内容指纹（校验筛选不写库） */
async function dbFp(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const names = ['progress', 'attempts', 'daily', 'sessions'];
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(names, 'readonly');
          const out = {};
          let left = names.length;
          for (const n of names) {
            const g = tx.objectStore(n).getAll();
            g.onsuccess = () => {
              const rows = g.result || [];
              out[n] = { count: rows.length, json: JSON.stringify(rows) };
              if (--left === 0) {
                db.close();
                res(out);
              }
            };
            g.onerror = () => rej(g.error);
          }
        };
      }),
  );
}

const sameFp = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const clickChip = async (page) => {
  const r = await page.evaluate(() => {
    const b = document.querySelector('[data-filter="wrong"]');
    if (!b) return { ok: false, reason: 'no-chip' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(480);
  return r;
};

const newToastCount = async (page) => (await readToasts(page)).length;

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_21_wrong_filter');
  const st = {};
  const T = Date.now();

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/');
  await L.waitText(page, /今日已答/, 20000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);
  // v1.6 基线调整：仅换构建标识（v1.5 index-CSs3tugN.js → v1.6 index-AjQOB5Da.js → v1.7 index-B3_VKqAn.js），不涉产品行为
  R.ok('V14W-0 被测构建为当前构建 dist（v1.7：index-B3_VKqAn.js）[v1.5 阶段为 index-CSs3tugN.js，构建升级仅换构建标识，不涉产品行为]', JSON.stringify(distInfo).includes('index-B3_VKqAn.js'), JSON.stringify(distInfo));

  /* ================================================================ */
  /* S1 5 题顺序会话：3 对 2 错（错题为第 3、5 题）                      */
  /* ================================================================ */
  await R.section('S1 5 题会话（3 对 2 错）', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    const s0 = await setupInfo(page);
    R.ok('V14W-1.0 章节 A / 顺序：范围 5 题、无「继续上次」（新库）、模式顺序练习', s0.scopeCount === 5 && s0.hasContinue === false && s0.modeText === '顺序练习', JSON.stringify({ sc: s0.scopeCount, c: s0.hasContinue, m: s0.modeText }));
    const start = await clickPrimaryStart(page);
    const q = await curQuiz(page);
    st.sid = q.sid;
    const row0 = await sessionOne(page, st.sid);
    st.items = row0.items.slice();
    R.ok('V14W-1.1 点「开始练习」进入 5 题顺序会话（index=0、total=5）', start.ok === true && q.mode === 'seq' && q.index === 0 && q.total === 5, JSON.stringify({ sid: q.sid, mode: q.mode, idx: q.index, total: q.total }));

    const pat = ['correct', 'correct', 'wrong', 'correct', 'wrong'];
    for (let i = 0; i < 5; i++) {
      const a = await answerSubmit(page, pat[i]);
      if (i < 4) await clickBottom(page, '下一题', { wait: 760 });
      if (i === 4) R.ok('V14W-1.2 第 5 题答错（末题，判分错误）', a.ok === true && a.judge === 'wrong', JSON.stringify(a));
    }
    const row1 = await sessionOne(page, st.sid);
    const ansVals = Object.values(row1.answers);
    const wrongIdx = st.items.map((k, i) => (row1.answers[k] && row1.answers[k].correct === false ? i + 1 : 0)).filter((x) => x > 0);
    R.ok('V14W-1.3 DB：answers 5 题（3 对 2 错），错题原始题号 = 3、5，index=4（当前第 5 题）', ansVals.length === 5 && ansVals.filter((a) => a.correct === true).length === 3 && ansVals.filter((a) => a.correct === false).length === 2 && wrongIdx.join(',') === '3,5' && row1.index === 4, JSON.stringify({ n: ansVals.length, idx: row1.index, wrongIdx }));
  });

  /* ================================================================ */
  /* S2 答题卡筛选行（全量态）+ 布局（PRD 13 / 15）                      */
  /* ================================================================ */
  await R.section('S2 筛选行与布局（全量态）', async () => {
    await openSheet(page);
    const f = await filterInfo(page);
    R.ok('V14W-2.1 非模拟考会话显示筛选行：chip「只看错题」+ 右侧「错题 2 题 · 共 5 题」（data-filter 唯一）', f.open === true && f.hasChip === true && f.chipCount === 1 && f.chipText === '只看错题' && f.miniText === '错题 2 题 · 共 5 题', JSON.stringify({ chip: f.chipText, mini: f.miniText, n: f.chipCount }));
    R.ok('V14W-2.2 chip 初始 aria-pressed=false、白底浅灰描边 text-slate-600（未选中态）', f.aria === 'false' && f.chipActive === false && /border-slate-200/.test(f.chipCls) && /text-slate-600/.test(f.chipCls), JSON.stringify({ aria: f.aria, bg: f.chipBg, cls: (f.chipCls || '').slice(0, 100) }));
    R.ok('V14W-2.3 统计行照旧全量：已答 5 / 正确 3 / 错误 2 / 未做 0', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 5', '正确 3', '错误 2', '未做 0']), JSON.stringify(f.statsSpans));
    const posOk = !!f.titleRect && !!f.statsRect && !!f.row && !!f.row.rect && !!f.grid.rect && f.titleRect.bottom <= f.statsRect.y + 1 && f.statsRect.bottom <= f.row.rect.y + 1 && f.row.rect.bottom <= f.grid.rect.y + 1;
    R.ok('V14W-2.4 筛选行独占一行：位于统计行下方、题号宫格上方（标题行在三者之上）', posOk, JSON.stringify({ title: f.titleRect, stats: f.statsRect, row: f.row && f.row.rect, grid: f.grid.rect }));
    const sameLine = Math.abs(f.chipRect.y + f.chipRect.h / 2 - (f.miniRect.y + f.miniRect.h / 2)) < 4;
    const inDialog = f.chipRect.x >= f.dialog.x - 0.5 && f.miniRect.right <= f.dialog.right + 0.5;
    const noTrunc = f.miniScroll.sw <= f.miniScroll.cw + 1 && f.chipScroll.sw <= f.chipScroll.cw + 1;
    R.ok('V14W-2.5 390 宽不换行/不溢出：chip 与右侧小字同一行、单行高度、无截断、行宽不超出弹层', sameLine && inDialog && noTrunc && f.chipWhiteSpace === 'nowrap' && f.miniWhiteSpace === 'nowrap' && f.chipRect.h <= 30 && f.row.scrollW <= f.row.clientW + 1, JSON.stringify({ sameLine, inDialog, noTrunc, chipH: f.chipRect.h, row: { sw: f.row.scrollW, cw: f.row.clientW }, mini: f.miniScroll }));
    const cyTitle = f.titleRect ? f.titleRect.y + f.titleRect.h / 2 : -999;
    const cySw = f.swRect ? f.swRect.y + f.swRect.h / 2 : -1;
    const swOk =
      f.swCount === 3 &&
      f.swItems.map((i) => i.text).join('|') === '快刷|顺序|背题' &&
      f.swItems[1].pressed === 'true' &&
      !!f.swRect &&
      Math.abs(cySw - cyTitle) < 6 &&
      f.swRect.y >= f.titleRect.y - 1 &&
      f.swRect.bottom <= f.titleRect.bottom + 1 &&
      f.titleRect.bottom <= f.statsRect.y + 1;
    R.ok('V14W-2.6 v1.3 三段模式控件仍在标题行（快刷|顺序|背题，当前顺序）且被筛选行顶掉/重叠 = 否', swOk, JSON.stringify({ sw: f.swRect, title: f.titleRect, cySw, cyTitle, items: f.swItems }));
    R.ok('V14W-2.7 全量态宫格 5 个题号 1..5：3 绿 2 红（未筛选）', f.grid.count === 5 && f.grid.labels.join(',') === '1,2,3,4,5' && f.grid.classes.filter((c) => /green/.test(c)).length === 3 && f.grid.classes.filter((c) => /red/.test(c)).length === 2, JSON.stringify({ labels: f.grid.labels, g: f.grid.classes.filter((c) => /green/.test(c)).length, r: f.grid.classes.filter((c) => /red/.test(c)).length }));
    await shot(page, '11-filter-row-full');
  });

  /* ================================================================ */
  /* S3 点 chip → 只看错题（PRD 14 / 15 / 20）                          */
  /* ================================================================ */
  await R.section('S3 只看错题（2 题红色原始题号）', async () => {
    const fpBefore = await dbFp(page);
    const tBefore = await newToastCount(page);
    const cl = await clickChip(page);
    const f = await filterInfo(page);
    R.ok('V14W-3.1 点 chip：aria-pressed=true、primary-600 底 + 白字（选中态）', cl.ok === true && f.aria === 'true' && f.chipActive === true && f.chipBg !== 'rgb(255, 255, 255)', JSON.stringify({ aria: f.aria, bg: f.chipBg, cls: (f.chipCls || '').slice(0, 100) }));
    R.ok('V14W-3.2 宫格只剩 2 个原始题号 3、5（非 1、2），且均为红色（border-red-300/bg-red-50/text-red-700）', f.grid.count === 2 && f.grid.labels.join(',') === '3,5' && f.grid.classes.every((c) => /border-red-300/.test(c) && /bg-red-50/.test(c) && /text-red-700/.test(c)), JSON.stringify({ labels: f.grid.labels, cls: f.grid.classes.map((c) => c.slice(-70)) }));
    R.ok('V14W-3.3 当前题（第 5 题）高亮照常：题号 5 带 ring-2，题号 3 无 ring', /ring-2/.test(f.grid.classes[1]) && !/ring-2/.test(f.grid.classes[0]), JSON.stringify(f.grid.classes.map((c) => /ring-2/.test(c))));
    R.ok('V14W-3.4 统计行不随筛选变化：仍为已答 5 / 正确 3 / 错误 2 / 未做 0', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 5', '正确 3', '错误 2', '未做 0']), JSON.stringify(f.statsSpans));
    R.ok('V14W-3.5 右侧小字仍「错题 2 题 · 共 5 题」（不随筛选变化）', f.miniText === '错题 2 题 · 共 5 题', String(f.miniText));
    const dc = await dialogCount(page);
    R.ok('V14W-3.6 点 chip 不关闭答题卡弹层', dc === 1 && f.open === true, `dialogs=${dc}`);
    const tAfter = await newToastCount(page);
    R.ok('V14W-3.7 点 chip 不产生 Toast', tAfter === tBefore, `toasts ${tBefore} -> ${tAfter}`);
    const fpAfter = await dbFp(page);
    R.ok('V14W-3.8 点 chip 不写库：progress/attempts/daily/sessions 四表行数与内容完全不变', sameFp(fpBefore, fpAfter), JSON.stringify({ before: { p: fpBefore.progress.count, a: fpBefore.attempts.count, d: fpBefore.daily.count, s: fpBefore.sessions.count }, after: { p: fpAfter.progress.count, a: fpAfter.attempts.count, d: fpAfter.daily.count, s: fpAfter.sessions.count } }));
    await shot(page, '12-filter-wrong-only');
  });

  /* ================================================================ */
  /* S4 筛选态点题号跳题 + 上一题/下一题走错题集合（v1.7 导航口径）       */
  /* ================================================================ */
  await R.section('S4 筛选态跳题与错题集合导航', async () => {
    const jr = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return { ok: false, reason: 'no-sheet' };
      const grid = d.querySelector('div.grid.grid-cols-5');
      const btn = grid ? [...grid.children].find((b) => (b.textContent || '').trim() === '3') : null;
      if (!btn) return { ok: false, reason: 'no-btn-3' };
      btn.click();
      return { ok: true };
    });
    await sleep(750);
    const dc = await dialogCount(page);
    const q1 = await curQuiz(page);
    R.ok('V14W-4.1 筛选态点题号「3」：答题卡关闭并跳到第 3 题（原始序号 → index=2，题目 key 对应 items[2]）', jr.ok === true && dc === 0 && !!q1 && q1.index === 2 && q1.key === st.items[2], JSON.stringify({ dc, idx: q1 && q1.index, key: q1 && q1.key, want: st.items[2] }));

    const pv = await clickBottom(page, '上一题', { wait: 750 });
    const q2 = await curQuiz(page);
    R.ok('V14W-4.2 「上一题」在错题集合首项（第 3 题，prevIdx=-1）时禁用，仍停在第 3 题', pv.ok === false && pv.reason === 'disabled' && !!q2 && q2.index === 2, JSON.stringify({ pv, idx: q2 && q2.index }));

    const nx1 = await clickBottom(page, '下一题', { wait: 750 });
    const q3 = await curQuiz(page);
    R.ok('V14W-4.3 「下一题」按错题集合走：第 3 题 → 第 5 题（index 2 → 4，跳过已答对的第 4 题）', nx1.ok === true && !!q3 && q3.index === 4, JSON.stringify({ nx1: nx1.ok, idx: q3 && q3.index }));

    const nextLast = await page.evaluate(() => {
      const b = document.querySelector('[data-action="next"]');
      return b ? { text: (b.innerText || '').replace(/\s+/g, ' ').trim(), disabled: !!b.disabled } : null;
    });
    R.ok('V14W-4.4 末题（第 5 题）按钮文案「完成练习」且可用（isLast 时不因 onlyWrong 禁用）', !!nextLast && nextLast.text === '完成练习' && nextLast.disabled === false, JSON.stringify(nextLast));

    const pv2 = await clickBottom(page, '上一题', { wait: 750 });
    const q4 = await curQuiz(page);
    R.ok('V14W-4.5 末题点「上一题」按错题集合回退：第 5 题 → 第 3 题（index 4 → 2）', pv2.ok === true && !!q4 && q4.index === 2, JSON.stringify({ pv2, idx: q4 && q4.index }));

    // 关闭只看错题后，全量 ±1 导航恢复：第 3 题 → 第 4 题（为后续 S5/S6 复原原始基线 index=3）
    await openSheet(page);
    const off = await clickChip(page);
    await closeSheet(page);
    const nx2 = await clickBottom(page, '下一题', { wait: 750 });
    const q5 = await curQuiz(page);
    R.ok('V14W-4.6 关闭只看错题后「下一题」恢复全量顺序：第 3 题 → 第 4 题（index 2 → 3）', off.ok === true && nx2.ok === true && !!q5 && q5.index === 3, JSON.stringify({ off: off.ok, nx2: nx2.ok, idx: q5 && q5.index }));
  });

  /* ================================================================ */
  /* S5 关开答题卡 onlyWrong 保留；再点恢复全部（PRD 14 / 18）           */
  /* ================================================================ */
  await R.section('S5 关开保留 + 切回全部', async () => {
    await openSheet(page);
    let f = await filterInfo(page);
    R.ok('V14W-5.0 重开答题卡：只看错题为关闭态（aria=false、全量 5 个题号 1..5）', f.aria === 'false' && f.grid.count === 5 && f.grid.labels.join(',') === '1,2,3,4,5', JSON.stringify({ aria: f.aria, labels: f.grid.labels }));
    const on = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-5.1 点 chip 开启只看错题：aria=true、宫格只 3、5 两题', on.ok === true && f.aria === 'true' && f.grid.count === 2 && f.grid.labels.join(',') === '3,5', JSON.stringify({ aria: f.aria, labels: f.grid.labels }));
    R.ok('V14W-5.2 当前题为第 4 题（不在筛选集合）：筛选宫格内无题号高亮（不误标）', f.grid.classes.every((c) => !/ring-2/.test(c)), JSON.stringify(f.grid.classes.map((c) => /ring-2/.test(c))));
    R.ok('V14W-5.3 切题后统计行不变：已答 5 / 正确 3 / 错误 2 / 未做 0', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 5', '正确 3', '错误 2', '未做 0']), JSON.stringify(f.statsSpans));

    await closeSheet(page);
    await openSheet(page);
    f = await filterInfo(page);
    R.ok('V14W-5.3b 关闭答题卡再打开：onlyWrong 保留开启（aria=true），宫格仍只有 3、5', f.aria === 'true' && f.grid.count === 2 && f.grid.labels.join(',') === '3,5', JSON.stringify({ aria: f.aria, labels: f.grid.labels }));

    const cl = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-5.4 再点 chip 恢复全部 5 个题号（1..5，3 绿 2 红），aria=false 且回到未选中样式', cl.ok === true && f.aria === 'false' && f.grid.count === 5 && f.grid.labels.join(',') === '1,2,3,4,5' && f.grid.classes.filter((c) => /green/.test(c)).length === 3 && f.grid.classes.filter((c) => /red/.test(c)).length === 2 && f.chipActive === false, JSON.stringify({ aria: f.aria, labels: f.grid.labels }));
    R.ok('V14W-5.5 恢复全量后统计行仍不变（已答 5 / 正确 3 / 错误 2 / 未做 0）', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 5', '正确 3', '错误 2', '未做 0']), JSON.stringify(f.statsSpans));
    await closeSheet(page);
  });

  /* ================================================================ */
  /* S6 v1.3 三段控件切模式后 onlyWrong 保留（PRD 18）                   */
  /* ================================================================ */
  await R.section('S6 切模式后保留', async () => {
    await openSheet(page);
    let cl = await clickChip(page);
    let f = await filterInfo(page);
    R.ok('V14W-6.1 再次开启只看错题（aria=true、2 题）', cl.ok === true && f.aria === 'true' && f.grid.count === 2, JSON.stringify({ aria: f.aria, n: f.grid.count }));

    const sw = await page.evaluate(() => {
      const b = document.querySelector('[data-mode="quick"]');
      if (!b) return { ok: false, reason: 'no-switch' };
      if (b.disabled) return { ok: false, reason: 'disabled' };
      b.click();
      return { ok: true };
    });
    const tw = await waitToast(page, /已切换为快刷模式/, 4000);
    R.ok('V14W-6.2 v1.3 三段控件切「快刷」成功（Toast「已切换为快刷模式」）', sw.ok === true && tw === '已切换为快刷模式', JSON.stringify({ sw, tw }));

    const dc6 = await dialogCount(page);
    if (dc6 === 0) await openSheet(page);
    f = await filterInfo(page);
    R.ok('V14W-6.3 v1.3 切模式后重开答题卡：onlyWrong 保留（aria=true，仍只 3、5 两题红色）', f.open === true && f.aria === 'true' && f.grid.count === 2 && f.grid.labels.join(',') === '3,5' && f.grid.classes.every((c) => /red/.test(c)), JSON.stringify({ aria: f.aria, labels: f.grid.labels, dc: dc6 }));
    R.ok('V14W-6.4 切模式后统计行仍不变（已答 5 / 正确 3 / 错误 2 / 未做 0），三段控件当前项为快刷', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 5', '正确 3', '错误 2', '未做 0']) && f.swItems && f.swItems[0].pressed === 'true', JSON.stringify({ stats: f.statsSpans, sw: f.swItems }));
    const row6 = await sessionOne(page, st.sid);
    R.ok('V14W-6.5 DB：会话 mode=quick、answers 仍 5 题（错题口径基于 answers，不因切模式变化）', row6.mode === 'quick' && Object.keys(row6.answers).length === 5, JSON.stringify({ mode: row6.mode, n: Object.keys(row6.answers).length }));
  });

  /* ================================================================ */
  /* S7 离开答题页后重置（返回设置页 / 重新加载）                          */
  /* ================================================================ */
  await R.section('S7 离开答题页后重置', async () => {
    if ((await dialogCount(page)) > 0) await closeSheet(page);
    await toSetup(page, `chapter=${enc(CH_A)}&mode=quick`);
    const s7 = await setupInfo(page);
    R.ok('V14W-7.0 回设置页：共享复用 → 继续上次：第 4 / 5 题（同一会话）', s7.hasContinue === true && s7.continueIndex === 4 && s7.continueTotal === 5 && s7.modeText === '快刷模式', JSON.stringify({ c: s7.continueText, m: s7.modeText }));
    const e7 = await clickPrimaryStart(page);
    R.ok('V14W-7.1 重新进入同一会话（同 sid）', e7.ok === true && e7.sid === st.sid, JSON.stringify({ got: e7.sid, want: st.sid }));
    await openSheet(page);
    let f = await filterInfo(page);
    R.ok('V14W-7.2 离开答题页再进后重开答题卡：onlyWrong 已重置为关闭（aria=false，全量 5 个题号 3 绿 2 红）', f.aria === 'false' && f.grid.count === 5 && f.grid.labels.join(',') === '1,2,3,4,5' && f.grid.classes.filter((c) => /green/.test(c)).length === 3 && f.grid.classes.filter((c) => /red/.test(c)).length === 2, JSON.stringify({ aria: f.aria, labels: f.grid.labels }));

    const cl = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-7.3 重新加载前先开启筛选成立（aria=true，2 题）', cl.ok === true && f.aria === 'true' && f.grid.count === 2, JSON.stringify({ aria: f.aria, n: f.grid.count }));
    await closeSheet(page);

    // 真刷新（同一 #/quiz/<sid> 用 page.goto 只会做同文档 hash 导航，不触发卸载 → 必须 reload）
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1600);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 12000);
    const q7 = await curQuiz(page);
    await openSheet(page);
    f = await filterInfo(page);
    R.ok('V14W-7.4 刷新（reload）答题页后：重开答题卡恢复关闭态（aria=false，全量 5 题）', !!q7 && q7.sid === st.sid && f.aria === 'false' && f.grid.count === 5 && f.grid.labels.join(',') === '1,2,3,4,5', JSON.stringify({ sid: q7 && q7.sid, idx: q7 && q7.index, aria: f.aria, labels: f.grid.labels }));
    await closeSheet(page);
  });

  /* ================================================================ */
  /* S8 无错题空态（全对范围，PRD 16）                                   */
  /* ================================================================ */
  await R.section('S8 无错题空态（全对）', async () => {
    await toSetup(page, `chapter=${enc(CH_B)}&mode=seq`);
    const s8 = await setupInfo(page);
    R.ok('V14W-8.0 章节 B / 顺序：范围 2 题、无继续上次（新 key）', s8.scopeCount === 2 && s8.hasContinue === false && s8.modeText === '顺序练习', JSON.stringify({ sc: s8.scopeCount, c: s8.hasContinue }));
    const start = await clickPrimaryStart(page);
    R.ok('V14W-8.1 进入新会话（章节 B、2 题）', start.ok === true && !!start.sid && start.sid !== st.sid, JSON.stringify({ sid: start.sid }));
    st.sidB = start.sid;
    for (let i = 0; i < 2; i++) {
      const a = await answerSubmit(page, 'correct');
      if (i === 0) await clickBottom(page, '下一题', { wait: 760 });
      if (i === 1) R.ok('V14W-8.2 第 2 题答对（2 题全对）', a.ok === true && a.judge === 'correct', JSON.stringify(a));
    }
    const row8 = await sessionOne(page, st.sidB);
    R.ok('V14W-8.3 DB：answers 2 题且无 correct=false（错题 0）', Object.keys(row8.answers).length === 2 && Object.values(row8.answers).every((a) => a.correct === true), JSON.stringify(row8.answers));

    await openSheet(page);
    let f = await filterInfo(page);
    R.ok('V14W-8.4 无错题会话仍显示筛选行：「错题 0 题 · 共 2 题」+ 统计 已答 2 / 正确 2 / 错误 0 / 未做 0', f.hasChip === true && f.miniText === '错题 0 题 · 共 2 题' && JSON.stringify(f.statsSpans) === JSON.stringify(['已答 2', '正确 2', '错误 0', '未做 0']), JSON.stringify({ mini: f.miniText, stats: f.statsSpans }));

    const fpBefore = await dbFp(page);
    const tBefore = await newToastCount(page);
    const cl = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-8.5 点只看错题（M=0）：宫格区空态「本次练习暂无错题」，无题号宫格（grid=0）', cl.ok === true && f.aria === 'true' && f.grid.count === 0 && f.emptyText === '本次练习暂无错题' && f.afterText === '本次练习暂无错题', JSON.stringify({ aria: f.aria, grid: f.grid.count, empty: f.emptyText, after: f.afterText }));
    R.ok('V14W-8.6 空态下统计行/小字不变、弹层未关闭、无 Toast', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 2', '正确 2', '错误 0', '未做 0']) && f.miniText === '错题 0 题 · 共 2 题' && (await dialogCount(page)) === 1 && (await newToastCount(page)) === tBefore, JSON.stringify({ stats: f.statsSpans, mini: f.miniText }));
    await shot(page, '14-empty-no-wrong');
    const fpAfter = await dbFp(page);
    R.ok('V14W-8.7 空态切换不写库（四表行数/内容不变）', sameFp(fpBefore, fpAfter), JSON.stringify({ before: fpBefore.attempts.count, after: fpAfter.attempts.count }));

    const back = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-8.8 空态下 chip 仍可点回全部：aria=false、2 个绿色题号 1、2', back.ok === true && f.aria === 'false' && f.grid.count === 2 && f.grid.labels.join(',') === '1,2' && f.grid.classes.every((c) => /green/.test(c)) && f.emptyText === null, JSON.stringify({ aria: f.aria, labels: f.grid.labels }));
    await closeSheet(page);
  });

  /* ================================================================ */
  /* S9 背题会话（无 answers）筛选行与空态（PRD 15 / 16 + B 口径）        */
  /* ================================================================ */
  await R.section('S9 背题会话（无 answers）', async () => {
    const prog = await progressRows(page, BANK);
    const inWrongN = prog.filter((p) => p.inWrong === true).length;
    R.ok('V14W-9.0 前置：全局错题本 progress.inWrong ≥ 2（S1 答错 2 题），用于验证答题卡不混用全局口径', inWrongN >= 2, `inWrong=${inWrongN}`);

    await toSetup(page, `chapter=${enc(CH_LEG)}&mode=recite`);
    const s9 = await setupInfo(page);
    R.ok('V14W-9.1 章节 LEG / 背题：范围 3 题、无「继续上次」、模式背题模式', s9.scopeCount === 3 && s9.hasContinue === false && s9.modeText === '背题模式', JSON.stringify({ sc: s9.scopeCount, c: s9.hasContinue, m: s9.modeText }));
    const start = await clickPrimaryStart(page);
    const row9 = await sessionOne(page, start.sid);
    R.ok('V14W-9.2 背题新会话：mode=recite、answers 为空（纯浏览无作答）', start.ok === true && row9.mode === 'recite' && Object.keys(row9.answers).length === 0, JSON.stringify({ sid: start.sid, mode: row9.mode, ans: Object.keys(row9.answers).length }));
    st.sidR = start.sid;

    await openSheet(page);
    let f = await filterInfo(page);
    R.ok('V14W-9.3 背题会话显示筛选行：「错题 0 题 · 共 3 题」+ 统计行仍「共 3 题 · 背题模式不计入统计」', f.hasChip === true && f.miniText === '错题 0 题 · 共 3 题' && f.statsSpans.length === 1 && f.statsSpans[0] === '共 3 题 · 背题模式不计入统计', JSON.stringify({ mini: f.miniText, stats: f.statsSpans }));
    R.ok('V14W-9.4 背题全量宫格 3 个题号均为中性色（无红绿对错色）', f.grid.count === 3 && f.grid.classes.every((c) => !/green/.test(c) && !/red/.test(c)), JSON.stringify(f.grid.classes.map((c) => c.slice(-70))));
    await shot(page, '15-recite-filter-row');

    const cl = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-9.5 背题（无 answers）点只看错题：空态「本次练习暂无错题」，不混用全局错题本（inWrong≥2 也不显示）', cl.ok === true && f.aria === 'true' && f.grid.count === 0 && f.emptyText === '本次练习暂无错题' && f.miniText === '错题 0 题 · 共 3 题', JSON.stringify({ aria: f.aria, grid: f.grid.count, mini: f.miniText, empty: f.emptyText }));
    R.ok('V14W-9.6 背题空态下统计行仍为「共 3 题 · 背题模式不计入统计」', f.statsSpans.length === 1 && f.statsSpans[0] === '共 3 题 · 背题模式不计入统计', JSON.stringify(f.statsSpans));
    await shot(page, '16-recite-empty');

    const back = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-9.7 背题空态 chip 可点回全部 3 个中性题号', back.ok === true && f.aria === 'false' && f.grid.count === 3 && f.grid.classes.every((c) => !/green/.test(c) && !/red/.test(c)), JSON.stringify({ aria: f.aria, labels: f.grid.labels }));
    await closeSheet(page);
  });

  /* ================================================================ */
  /* S10 背题复用含历史错题的共享会话（回顾历史错题，onlyWrong 一律红）    */
  /* ================================================================ */
  await R.section('S10 背题共享会话的历史错题', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=recite`);
    const s10 = await setupInfo(page);
    R.ok('V14W-10.1 章节 A / 背题：共享复用同一会话 → 继续上次：第 4 / 5 题', s10.hasContinue === true && s10.continueIndex === 4 && s10.continueTotal === 5 && s10.modeText === '背题模式', JSON.stringify({ c: s10.continueText, m: s10.modeText }));
    const e10 = await clickPrimaryStart(page);
    const q10 = await curQuiz(page);
    R.ok('V14W-10.2 进入同一会话（同 sid）、mode=recite', e10.ok === true && e10.sid === st.sid && !!q10 && q10.mode === 'recite', JSON.stringify({ sid: e10.sid, mode: q10 && q10.mode }));

    await openSheet(page);
    let f = await filterInfo(page);
    R.ok('V14W-10.3 背题答题卡：统计「共 5 题 · 背题模式不计入统计」，小字「错题 2 题 · 共 5 题」（按会话 answers 统计历史错题）', f.miniText === '错题 2 题 · 共 5 题' && f.statsSpans.length === 1 && f.statsSpans[0] === '共 5 题 · 背题模式不计入统计', JSON.stringify({ mini: f.miniText, stats: f.statsSpans }));
    R.ok('V14W-10.4 未筛选时背题宫格 5 题全部中性（不出现红绿对错色）', f.grid.count === 5 && f.grid.classes.every((c) => !/green/.test(c) && !/red/.test(c)), JSON.stringify(f.grid.classes.map((c) => c.slice(-60))));

    const cl = await clickChip(page);
    f = await filterInfo(page);
    R.ok('V14W-10.5 背题下开启只看错题：宫格只剩历史错题原始题号 3、5 且一律红（onlyWrong 着色优先）', cl.ok === true && f.aria === 'true' && f.grid.count === 2 && f.grid.labels.join(',') === '3,5' && f.grid.classes.every((c) => /border-red-300/.test(c) && /bg-red-50/.test(c)), JSON.stringify({ labels: f.grid.labels, cls: f.grid.classes.map((c) => c.slice(-60)) }));
    R.ok('V14W-10.6 背题筛选态统计行仍不变（共 5 题 · 背题模式不计入统计）', f.statsSpans.length === 1 && f.statsSpans[0] === '共 5 题 · 背题模式不计入统计', JSON.stringify(f.statsSpans));
    await closeSheet(page);
  });

  /* ================================================================ */
  /* S11 模拟考不显示筛选行（PRD 19）                                    */
  /* ================================================================ */
  await R.section('S11 模拟考无筛选行', async () => {
    await toSetup(page, 'mode=exam');
    await sleep(400);
    const sw = await setupInfo(page);
    R.ok('V14W-11.0 模拟考设置页：出现「开始模拟考试」而非「继续模拟考试」（G 进度不影响考试）', /开始模拟考试/.test(sw.text) && !/继续模拟考试/.test(sw.text), (sw.text.match(/开始模拟考试|继续模拟考试/) || [''])[0]);
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 2400 });
    const q11 = await curQuiz(page);
    R.ok('V14W-11.1 进入模拟考会话（mode=exam）', !!q11 && q11.mode === 'exam', JSON.stringify({ sid: q11 && q11.sid, mode: q11 && q11.mode, total: q11 && q11.total }));
    await openSheet(page);
    const f = await filterInfo(page);
    R.ok('V14W-11.2 模拟考答题卡不显示「只看错题」：data-filter 数量 0、无 chip/小字文案', f.open === true && f.chipCount === 0 && f.hasChip === false && !/只看错题/.test(f.dialogText) && !/错题 \d+ 题 · 共/.test(f.dialogText), JSON.stringify({ chipCount: f.chipCount, text: (f.dialogText || '').slice(0, 160) }));
    R.ok('V14W-11.3 模拟考统计行仍为 已答 / 未答 两段', f.statsSpans.length === 2 && /^已答 \d+$/.test(f.statsSpans[0]) && /^未答 \d+$/.test(f.statsSpans[1]), JSON.stringify(f.statsSpans));
    R.ok('V14W-11.4 模拟考题号宫格照常渲染（列数不受影响）', f.grid.count > 0 && !!f.grid.rect, `grid=${f.grid.count}`);
    await closeSheet(page);
  });

  /* ================================================================ */
  /* S12 v1.6 追加：历史错题被「只看错题」筛到（合并口径）                */
  /*   PRD v1.6 验收 42：G 会话里「历史答错 2 题、本次未新答」→ 错题 2 题 · 共 5 题 */
  /* ================================================================ */
  await R.section('S12 历史错题被只看错题筛到（v1.6 合并口径）', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&type=A1&mode=seq`);
    const s12 = await setupInfo(page);
    R.ok('V16W-12.0 v1.6 追加 前置：同范围换入口（章节 A + A1 题型）→ 范围仍 5 题、新会话（无「继续上次」）', s12.scopeCount === 5 && s12.hasContinue === false, JSON.stringify({ sc: s12.scopeCount, c: s12.hasContinue }));
    const start = await clickPrimaryStart(page);
    const q = await curQuiz(page);
    const row = q ? await sessionOne(page, q.sid) : null;
    R.ok('V16W-12.1 v1.6 追加 新会话 answers 为空（本次未作答）；A4 首题定位：本范围 5 题均已做 → 第 1 / 5 题', start.ok === true && !!q && q.index === 0 && q.total === 5 && !!row && Object.keys(row.answers).length === 0, JSON.stringify({ idx: q && q.index, ans: row ? Object.keys(row.answers).length : null }));
    await openSheet(page);
    const f = await filterInfo(page);
    R.ok('V16W-12.2 v1.6 追加 验收42 本次未作答但历史已答 5 题（3 对 2 错）→ 统计行合并口径「已答 5 / 正确 3 / 错误 2 / 未做 0」、小字「错题 2 题 · 共 5 题」', JSON.stringify(f.statsSpans) === JSON.stringify(['已答 5', '正确 3', '错误 2', '未做 0']) && f.miniText === '错题 2 题 · 共 5 题', JSON.stringify({ stats: f.statsSpans, mini: f.miniText }));
    const cl = await clickChip(page);
    const f2 = await filterInfo(page);
    R.ok('V16W-12.3 v1.6 追加 开启只看错题 → 宫格只剩历史错题原始题号 3、5 且均为红色（会话未答，红题完全来自历史 progress）', cl.ok === true && f2.aria === 'true' && f2.grid.count === 2 && f2.grid.labels.join(',') === '3,5' && f2.grid.classes.every((c) => /border-red-300/.test(c) && /bg-red-50/.test(c) && /text-red-700/.test(c)), JSON.stringify({ aria: f2.aria, labels: f2.grid.labels }));
    await closeSheet(page);
  });

  /* ================================================================ */
  /* 收尾                                                              */
  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V14W-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V14W-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V14W-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v14-wrong.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_21_wrong_filter FATAL', e);
  process.exit(2);
});
