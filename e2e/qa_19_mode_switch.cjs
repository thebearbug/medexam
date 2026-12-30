/**
 * QA v1.3/v1.4 / qa_19_mode_switch.cjs —— 答题卡「快刷 | 顺序 | 背题」分段控件与即时切换模式
 * 依据：docs/PRD-v1.3-重做与答题卡切换模式与版本号.md（验收 #9–#16）
 *       docs/ARCH-v1.3-重做与答题卡切换模式与版本号.md（§3/§6/§7）
 *       docs/PRD-v1.4-共享刷题进度与只看错题.md（§2 签名归一 / §3 只看错题 / §6 验收 6、11）
 *       docs/ARCH-v1.4-共享刷题进度与只看错题.md（§7.5）
 *       v1.4 口径更新：共享组（无 filter.source 的 seq/quick/recite…）切换后 signature **不变**（G 归一）；
 *       wrong/fav 混合会话（filter.source 存在）仍按原算法随 mode 变化且不进共享「继续上次」，可从最近记录进。
 * 环境：preview http://localhost:4173（v1.4 构建 index-PTIJ9RJm.js），独立 profile e2e/.qa-v14-switch。
 * 只读验收：不改业务代码；截图 qa-v14-24..34-*.png（保留 v1.3 的 qa-v13-* 证据）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

// 独立 profile（必须在 require qa_18_lib → qa_lib 之前设置）
if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v14-switch');

const enc = encodeURIComponent;
const H = require('./qa_18_lib.cjs');
const {
  L,
  sleep,
  injectProbes,
  resetOriginData,
  waitToast,
  readToasts,
  clickDialogBtn,
  dialogCount,
  dialogText,
  optStates,
  submitBtn,
  clickOption,
  clickBottom,
  bottomBtns,
  quizHeader,
  curQuiz,
  openSheet,
  closeSheet,
  sheetSwitchInfo,
  sheetNumbers,
  summarizeSwitch,
  setupInfo,
  sessionsAll,
  sessionOne,
  progressRows,
  attemptRows,
  dailyRows,
  allCounts,
  questionsByKeys,
  waitIndex,
  waitRedoState,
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
const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题 A1（单选）

async function toSetup(page, qs, wait = 1200) {
  await L.go(page, `/practice/${BANK}${qs ? `?${qs}` : ''}`, wait);
}

async function startSession(page) {
  await L.clickBtn(page, /开始练习|继续练习|开始模拟考试|继续模拟考试/, { wait: 1700 });
  return curQuiz(page);
}

async function clickSubmit(page, wait = 550) {
  const r = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) =>
      (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'),
    );
    if (!b) return { ok: false, reason: 'no-btn' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  return r;
}

async function jumpTo(page, n1) {
  await openSheet(page);
  const r = await page.evaluate((n) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const grid = d.querySelector('div.grid.grid-cols-5');
    if (!grid) return { ok: false, reason: 'no-grid' };
    const btn = [...grid.children].find((b) => (b.textContent || '').trim() === String(n));
    if (!btn) return { ok: false, reason: 'no-item' };
    btn.click();
    return { ok: true };
  }, n1);
  await sleep(650);
  return r;
}

/** 快刷待跳转窗口内：立即打开答题卡并点目标模式（尽量 < 600ms） */
async function fastOpenAndSwitch(page, target, maxWait = 380) {
  const t0 = Date.now();
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('div.fixed.bottom-0 button')].find((x) => /答题卡/.test(x.innerText || ''));
    if (b) b.click();
  });
  let clicked = false;
  let atMs = -1;
  for (;;) {
    const r = await page.evaluate((t) => {
      const b = document.querySelector(`[data-mode="${t}"]`);
      if (!b || b.disabled) return false;
      b.click();
      return true;
    }, target);
    if (r) {
      clicked = true;
      atMs = Date.now() - t0;
      break;
    }
    if (Date.now() - t0 > maxWait) break;
    await sleep(25);
  }
  if (!clicked) atMs = Date.now() - t0;
  return { clicked, ms: atMs };
}

const mainCounts = (c) => ({ progress: c.progress, attempts: c.attempts, sessions: c.sessions, daily: c.daily });
const sameCounts = (a, b) => JSON.stringify(mainCounts(a)) === JSON.stringify(mainCounts(b));

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_19_mode_switch');
  const st = {};
  // v1.4：截图写到 qa-v14-* 前缀（保留 v1.3 的 qa-v13-* 证据）
  R.shot = async (pg, name2) => {
    await sleep(300);
    const p = path.resolve(__dirname, `qa-v14-${name2}.png`);
    await pg.screenshot({ path: p });
    return p;
  };

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}`);
  await L.go(page, '/');
  await L.waitText(page, /今日已答/, 20000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);
  R.ok('V14-0 被测构建为当前构建 dist（v1.7：index-B3_VKqAn.js）[v1.4 阶段为 index-PTIJ9RJm.js，构建升级仅换构建标识，不涉产品行为]', JSON.stringify(distInfo).includes('index-B3_VKqAn.js'), JSON.stringify(distInfo));

  /* ================================================================ */
  /* S1 建立顺序会话 + 答题卡控件（#9）                                 */
  /* ================================================================ */
  await R.section('S1 答题卡分段控件', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    const s = await setupInfo(page);
    R.eq('V13-9.0 章节 A 范围 = 5 题', s.scopeCount, 5);
    const q = await startSession(page);
    st.sid = q.sid;
    st.q1Key = q.key;
    R.ok('V13-9.0b 进入顺序会话第 1 题', q.mode === 'seq' && q.index === 0 && q.answerKeys === 0, JSON.stringify({ sid: q.sid, mode: q.mode }));

    await openSheet(page);
    const info = await sheetSwitchInfo(page);
    const items = (info && info.items) || [];
    const sum = summarizeSwitch(info);
    R.ok('V13-9.1 答题卡标题行出现 [data-mode] 分段控件 3 项', info && info.count === 3, JSON.stringify({ count: info && info.count }));
    R.ok(
      'V13-9.2 固定顺序 快刷 | 顺序 | 背题（data-mode = quick,seq,recite）',
      items.map((i) => i.mode).join(',') === 'quick,seq,recite' && items.map((i) => i.text).join(',') === '快刷,顺序,背题',
      JSON.stringify(items.map((i) => [i.mode, i.text])),
    );
    R.ok(
      'V13-9.3 位置：标题「答题卡」右侧、× 左侧，同一行、顺序正确、不溢出',
      sum.sameRowTitle && sum.sameRowClose && sum.inOrder && sum.afterTitle && sum.beforeClose && sum.noOverflow,
      JSON.stringify(sum),
    );
    R.ok(
      'V13-9.4 标题「答题卡」不截断（scrollWidth<=clientWidth、单行）',
      info.title.text === '答题卡' && info.title.truncated === false && info.title.lineCount === 1,
      JSON.stringify(info.title),
    );
    R.ok(
      'V13-9.5 默认选中 = 顺序（seq aria-pressed=true，其余 false）',
      items[0].pressed === 'false' && items[1].pressed === 'true' && items[2].pressed === 'false',
      JSON.stringify(items.map((i) => [i.mode, i.pressed])),
    );
    R.ok(
      'V13-9.6 选中项 = 主色深色胶囊底 + 白字（bg-primary-600 / rgb(37,99,235) / text-white）',
      items[1].active === true && items[1].whiteText === true && items[1].bg === 'rgb(37, 99, 235)' && items[1].color === 'rgb(255, 255, 255)',
      JSON.stringify({ bg: items[1].bg, color: items[1].color, cls: items[1].active }),
    );
    R.ok(
      'V13-9.7 未选项白底 + slate-500（无深色底）',
      items[0].bg === 'rgba(0, 0, 0, 0)' && items[0].color === 'rgb(100, 116, 139)' && items[2].bg === 'rgba(0, 0, 0, 0)' && items[2].color === 'rgb(100, 116, 139)',
      JSON.stringify({ a: [items[0].bg, items[0].color], c: [items[2].bg, items[2].color] }),
    );
    const ws = items.map((i) => i.rect.w);
    const hs = items.map((i) => i.rect.h);
    R.ok(
      'V13-9.8 三项等宽（44px ±1，区间 40–48）',
      Math.abs(ws[0] - ws[1]) <= 1 && Math.abs(ws[1] - ws[2]) <= 1 && ws.every((w) => w >= 40 && w <= 48),
      JSON.stringify(ws),
    );
    R.ok(
      'V13-9.9 控件高度符合 PRD 28–32px（外胶囊 28–32px；按钮 22–28px）',
      info.wrap.rect.h >= 28 && info.wrap.rect.h <= 32 && hs.every((h) => h >= 22 && h <= 28),
      JSON.stringify({ capsule: info.wrap.rect.h, btn: hs }),
    );
    R.ok(
      'V13-9.10 字号 12px（PRD 12–13px）+ 不换行（white-space: nowrap）',
      items.every((i) => parseInt(i.fontSize, 10) >= 12 && parseInt(i.fontSize, 10) <= 13) && items.every((i) => i.whiteSpace === 'nowrap'),
      JSON.stringify(items.map((i) => [i.fontSize, i.whiteSpace])),
    );
    R.ok(
      'V13-9.11 控件与 × 间距 8px（胶囊右缘 → × 左缘）',
      Math.abs(info.close.rect.x - (info.wrap.rect.x + info.wrap.rect.w) - 8) <= 1.5,
      JSON.stringify({ capsuleRight: info.wrap.rect.x + info.wrap.rect.w, closeX: info.close.rect.x }),
    );
    R.ok(
      'V13-9.12 × 可点（未禁用、36×36、位于 390 视口内）',
      info.close.disabled === false && info.close.rect.w >= 30 && info.close.rect.x + info.close.rect.w <= 390 && info.close.rect.y > 0,
      JSON.stringify(info.close.rect),
    );
    R.ok('V13-9.13 答题卡弹层在 390 视口内（x=0,w=390）不横向溢出', info.dialogInViewport === true && info.dialog.x === 0 && info.dialog.w === 390, JSON.stringify(info.dialog));
    // v1.4 新增「只看错题」筛选行：不应影响标题行三段控件的位置/布局
    const fr = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return { open: false };
      const chip = d.querySelector('[data-filter="wrong"]');
      const h3 = d.querySelector('h3');
      const header = h3 ? h3.parentElement : null;
      const r = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), bottom: +b.bottom.toFixed(1) };
      };
      return {
        open: true,
        chips: d.querySelectorAll('[data-filter]').length,
        chipText: chip ? (chip.textContent || '').trim() : null,
        aria: chip ? chip.getAttribute('aria-pressed') : null,
        chipRect: r(chip),
        headerRect: r(header),
      };
    });
    R.ok(
      'V13-9.15 [v1.4] 答题卡新增「只看错题」筛选行位于标题行下方、不挤压三段控件（chip 唯一、aria=false、标题行底 ≤ chip 顶）',
      fr.open === true && fr.chips === 1 && fr.chipText === '只看错题' && fr.aria === 'false' && !!fr.chipRect && !!fr.headerRect && fr.headerRect.bottom <= fr.chipRect.y + 1,
      JSON.stringify(fr),
    );
    await R.shot(page, '24-answer-sheet-mode-switch');

    // 点当前已选中项（顺序）：不关弹层、无 Toast、无数据变化
    const preRow = await sessionOne(page, st.sid);
    const preC = await allCounts(page);
    const tBefore = (await readToasts(page)).filter((t) => /已切换为/.test(t)).length;
    await page.evaluate(() => {
      const b = document.querySelector('[data-mode="seq"]');
      if (b) b.click();
    });
    await sleep(550);
    const postRow = await sessionOne(page, st.sid);
    const tAfter = (await readToasts(page)).filter((t) => /已切换为/.test(t)).length;
    R.ok(
      'V13-9.14 点已选中项「顺序」：弹层不关、不 Toast、sessions 行不变、三表行数不变',
      (await dialogCount(page)) === 1 && tAfter === tBefore && JSON.stringify(postRow) === JSON.stringify(preRow) && sameCounts(await allCounts(page), preC),
      JSON.stringify({ dlg: await dialogCount(page), toast: tAfter - tBefore, updatedAt: [preRow.updatedAt, postRow.updatedAt] }),
    );
  });

  /* ================================================================ */
  /* S2 顺序 → 快刷（#11）                                            */
  /* ================================================================ */
  await R.section('S2 顺序 → 快刷', async () => {
    const preRow = await sessionOne(page, st.sid);
    st.sigG = preRow.signature; // v1.4：G 共享组归一签名（后续 quick/recite/seq 切换后应保持不变）
    const preC = await allCounts(page);
    const clicked = await clickDialogBtn(page, '快刷', { exact: true, wait: 120 });
    const toast = await waitToast(page, /已切换为快刷模式/, 5000);
    R.ok('V13-11.1 点「快刷」→ 关闭答题卡 + Toast「已切换为快刷模式」', clicked.ok === true && (await dialogCount(page)) === 0 && toast === '已切换为快刷模式', JSON.stringify({ clicked, dlg: await dialogCount(page), toast }));
    const h = await quizHeader(page);
    R.eq('V13-11.2 顶栏显示「第 1 / 5 题 · 快刷模式」', h.raw, '第 1 / 5 题 · 快刷模式');

    const postRow = await sessionOne(page, st.sid);
    R.ok(
      'V13-11.3 [v1.4] DB：同一会话 sessions.mode=quick、items/index/answers/status/startedAt/filter 不变、signature **不变**（G 无 source 归一）、updatedAt 推进',
      postRow.mode === 'quick' &&
        postRow.id === preRow.id &&
        JSON.stringify(postRow.items) === JSON.stringify(preRow.items) &&
        postRow.index === preRow.index &&
        JSON.stringify(postRow.answers) === JSON.stringify(preRow.answers) &&
        postRow.status === preRow.status &&
        postRow.startedAt === preRow.startedAt &&
        JSON.stringify(postRow.filter) === JSON.stringify(preRow.filter) &&
        postRow.signature === preRow.signature &&
        postRow.updatedAt >= preRow.updatedAt,
      JSON.stringify({ mode: postRow.mode, idx: postRow.index, sig: [preRow.signature, postRow.signature], same: postRow.signature === preRow.signature, upd: [preRow.updatedAt, postRow.updatedAt] }),
    );
    R.ok(
      'V13-11.4 切换本身不写统计：attempts/progress/daily/sessions 行数不变',
      sameCounts(await allCounts(page), preC),
      JSON.stringify({ before: mainCounts(preC), after: mainCounts(await allCounts(page)) }),
    );
    await R.shot(page, '25-quick-mode-header');

    // 快刷单选：点选即判分 + ~0.6s 自动下一题
    const q = await curQuiz(page);
    const right = String(q.answer).split('').find((l) => ['A', 'B', 'C', 'D', 'E'].includes(l));
    const attBefore = (await attemptRows(page, BANK)).length;
    const t0 = Date.now();
    const clk = await clickOption(page, right);
    await sleep(140);
    const mid = { opts: await optStates(page), header: await quizHeader(page) };
    R.ok(
      'V13-11.5 快刷单选点选即判分（正确项变绿 + 「回答正确，即将进入下一题…」）',
      clk.ok === true && (mid.opts.find((o) => o.letter === right) || {}).st === 'correct' && mid.header.hasCorrectSoon === true,
      JSON.stringify({ clk, st: (mid.opts.find((o) => o.letter === right) || {}).st, soon: mid.header.hasCorrectSoon }),
    );
    const arrived = await waitIndex(page, 2, 3500);
    const dt = Date.now() - t0;
    R.ok('V13-11.6 答对后约 0.6s 自动进入第 2 题（400–1200ms）', !!arrived && dt >= 400 && dt <= 1200, `dt=${dt}ms arrived=${JSON.stringify(arrived)}`);
    const h2 = await quizHeader(page);
    R.eq('V13-11.7 第 2 题顶栏 = 第 2 / 5 题 · 快刷模式', h2.raw, '第 2 / 5 题 · 快刷模式');
    const att1 = await attemptRows(page, BANK);
    const row1 = await sessionOne(page, st.sid);
    const last1 = att1[att1.length - 1];
    R.ok(
      'V13-11.8 DB：新增 1 条 attempts（mode=quick、correct=true），会话 index=1 / answers=1',
      att1.length === attBefore + 1 && last1.mode === 'quick' && last1.correct === true && row1.index === 1 && Object.keys(row1.answers).length === 1,
      JSON.stringify({ n: [attBefore, att1.length], mode: last1.mode, correct: last1.correct, idx: row1.index }),
    );
    await R.shot(page, '26-quick-auto-next');
  });

  /* ================================================================ */
  /* S3 快刷待跳转时切「顺序」→ 无幽灵跳转（#12）                        */
  /* ================================================================ */
  await R.section('S3 待跳转切顺序', async () => {
    const q = await curQuiz(page);
    R.ok('V13-12.0 前置：第 2 题未作答、快刷模式', q.index === 1 && q.mode === 'quick' && !q.answers[q.key], JSON.stringify({ idx: q.index, mode: q.mode }));
    const attBefore = (await attemptRows(page, BANK)).length;
    const right = String(q.answer).split('').find((l) => ['A', 'B', 'C', 'D', 'E'].includes(l));
    const t0 = Date.now();
    await clickOption(page, right);
    await sleep(80);
    const sw = await fastOpenAndSwitch(page, 'seq', 360);
    const dtSwitch = Date.now() - t0;
    R.info(`快刷答对 → 切顺序的时刻：${sw.ms}ms（自点击选项起 ${dtSwitch}ms）`);
    R.ok('V13-12.1 在 600ms 待跳转窗口内成功点到「顺序」', sw.clicked === true && sw.ms < 600, JSON.stringify(sw));
    const toast = await waitToast(page, /已切换为顺序练习/, 4000);
    R.ok('V13-12.2 切换 Toast「已切换为顺序练习」且弹层关闭', toast === '已切换为顺序练习' && (await dialogCount(page)) === 0, JSON.stringify({ toast, dlg: await dialogCount(page) }));
    await sleep(1600); // 越过多余的 600ms 定时器窗口
    const after = await curQuiz(page);
    const h = await quizHeader(page);
    R.ok('V13-12.3 等 1.6s 后仍停在第 2 题（无幽灵跳转）', after.index === 1 && h.raw === '第 2 / 5 题 · 顺序练习', JSON.stringify({ idx: after.index, raw: h.raw }));
    const atts = await attemptRows(page, BANK);
    R.ok(
      'V13-12.4 未产生额外 attempts（仅刚答对那 1 条 quick）',
      atts.length === attBefore + 1 && atts[atts.length - 1].mode === 'quick',
      JSON.stringify({ n: atts.length, last: [atts[atts.length - 1].mode, atts[atts.length - 1].correct] }),
    );
    const opts = await optStates(page);
    R.ok(
      'V13-12.5 该题保持已判定（正确项绿、全禁用、无「提交答案」）',
      (opts.find((o) => o.letter === right) || {}).st === 'correct' && opts.every((o) => o.disabled) && (await submitBtn(page)) === null,
      JSON.stringify(opts.map((o) => o.letter + o.st + (o.disabled ? 'd' : ''))),
    );
    await R.shot(page, '27-no-ghost-switch-seq');
    await clickBottom(page, '下一题', { wait: 700 });
    R.ok('V13-12.6 手动点「下一题」正常进入第 3 题', (await curQuiz(page)).index === 2, JSON.stringify(await curQuiz(page).then((x) => x.index)));
  });

  /* ================================================================ */
  /* S4 顺序 → 背题（#13）                                            */
  /* ================================================================ */
  await R.section('S4 顺序 → 背题', async () => {
    const q = await curQuiz(page);
    R.ok('V13-13.0 前置：第 3 题未作答、顺序模式', q.index === 2 && q.mode === 'seq' && !q.answers[q.key], JSON.stringify({ idx: q.index, mode: q.mode }));
    st.q3 = q;
    const preRow = await sessionOne(page, st.sid);
    const preC = await allCounts(page);
    await openSheet(page);
    const c = await clickDialogBtn(page, '背题', { exact: true, wait: 400 });
    const toast = await waitToast(page, /已切换为背题模式/, 5000);
    R.ok('V13-13.1 点「背题」→ 关闭答题卡 + Toast「已切换为背题模式」', c.ok === true && (await dialogCount(page)) === 0 && toast === '已切换为背题模式', JSON.stringify({ c, dlg: await dialogCount(page), toast }));
    const h = await quizHeader(page);
    R.eq('V13-13.2 顶栏 = 第 3 / 5 题 · 背题模式', h.raw, '第 3 / 5 题 · 背题模式');
    const body = await page.locator('body').innerText();
    const ansLine = (body.match(/正确答案：[^\n]*/g) || [])[0] || '';
    R.ok('V13-13.3 立即显示「正确答案：X」+ 解析', ansLine.trim() === `正确答案：${q.answer}` && h.hasExplain === true, JSON.stringify({ ansLine: ansLine.trim(), expect: q.answer, explain: h.hasExplain }));
    R.ok('V13-13.4 出现「背题模式：直接显示答案与解析，不计入答题统计」提示', h.hasReciteTip === true);
    const opts = await optStates(page);
    R.ok(
      'V13-13.5 选项全部禁用且无「提交答案」按钮',
      opts.length > 0 && opts.every((o) => o.disabled) && (await submitBtn(page)) === null,
      JSON.stringify(opts.map((o) => o.letter + o.st + (o.disabled ? 'd' : ''))),
    );
    const postRow = await sessionOne(page, st.sid);
    const postC = await allCounts(page);
    R.ok(
      'V13-13.6 [v1.4] DB：sessions.mode=recite，仅 sessions 一行变化（items/index/answers/status 不变、signature 不变（G 归一）），三表行数不变（历史记录不回滚）',
      postRow.mode === 'recite' &&
        JSON.stringify(postRow.items) === JSON.stringify(preRow.items) &&
        postRow.index === preRow.index &&
        JSON.stringify(postRow.answers) === JSON.stringify(preRow.answers) &&
        postRow.status === preRow.status &&
        postRow.signature === preRow.signature &&
        postRow.signature === st.sigG &&
        sameCounts(postC, preC),
      JSON.stringify({ mode: postRow.mode, idx: [preRow.index, postRow.index], ans: [Object.keys(preRow.answers).length, Object.keys(postRow.answers).length], sig: [preRow.signature, postRow.signature, st.sigG], counts: [mainCounts(preC), mainCounts(postC)] }),
    );
    const wrongLetter = ['A', 'B', 'C', 'D', 'E'].find((l) => !String(q.answer).includes(l));
    const forced = await clickOption(page, wrongLetter);
    await sleep(500);
    const c2 = await allCounts(page);
    R.ok('V13-13.7 背题下选项禁用：强点无效、不写库（attempts/progress/daily 不变）', forced.ok === false && forced.reason === 'disabled' && sameCounts(c2, preC), JSON.stringify({ forced, counts: mainCounts(c2) }));

    await openSheet(page);
    const si = await sheetSwitchInfo(page);
    const txt = (await dialogText(page)).replace(/\n+/g, '|');
    R.ok(
      'V13-13.8 重开答题卡选中项 = 背题（aria-pressed）',
      (si.items.find((i) => i.mode === 'recite') || {}).pressed === 'true' && (si.items.find((i) => i.mode === 'seq') || {}).pressed === 'false',
      JSON.stringify(si.items.map((i) => [i.mode, i.pressed])),
    );
    R.ok('V13-13.9 背题统计行 = 「共 5 题 · 背题模式不计入统计」', txt.includes('共 5 题 · 背题模式不计入统计'), txt.slice(0, 160));
    const nums = await sheetNumbers(page);
    R.ok(
      'V13-13.10 背题题号全中性（无红绿对错色、仅当前题高亮）',
      nums.count === 5 && nums.items.every((n) => !/green|red/.test(n.cls) && /text-slate-600/.test(n.cls)) && nums.items[2].current === true,
      JSON.stringify(nums.items.map((n) => [n.n, n.current, /green|red/.test(n.cls), /text-slate-600/.test(n.cls)])),
    );
    await R.shot(page, '28-answer-sheet-recite');
    await closeSheet(page);
    await sleep(1300);
    R.ok('V13-13.11 背题停留：1.3s 后仍第 3 题（不自动跳题）', (await curQuiz(page)).index === 2, JSON.stringify(await curQuiz(page).then((x) => x.index)));
    await R.shot(page, '29-quiz-recite');
  });

  /* ================================================================ */
  /* S5 背题 → 顺序（#14）                                            */
  /* ================================================================ */
  await R.section('S5 背题 → 顺序', async () => {
    const preC = await allCounts(page);
    await openSheet(page);
    const c = await clickDialogBtn(page, '顺序', { exact: true, wait: 450 });
    const toast = await waitToast(page, /已切换为顺序练习/, 4000);
    R.ok('V13-14.1 背题 → 顺序：Toast「已切换为顺序练习」+ 顶栏 顺序练习', c.ok === true && toast === '已切换为顺序练习' && (await quizHeader(page)).raw === '第 3 / 5 题 · 顺序练习', JSON.stringify({ c, toast, raw: (await quizHeader(page)).raw }));
    const h = await quizHeader(page);
    const opts = await optStates(page);
    const sb = await submitBtn(page);
    R.ok('V13-14.2 切回顺序后未作答当前题不再直接显示答案（无 正确答案/背题提示）', h.hasAnswerText === false && h.hasReciteTip === false, JSON.stringify({ a: h.hasAnswerText, t: h.hasReciteTip }));
    R.ok(
      'V13-14.3 恢复点选 + 「提交答案」（选项可点、未判定 idle、提交按钮初始禁用）',
      opts.length > 0 && opts.every((o) => !o.disabled && o.st === 'idle') && !!sb && sb.disabled === true,
      JSON.stringify({ opts: opts.map((o) => o.letter + o.st + (o.disabled ? 'd' : '')), sb }),
    );
    const attBefore = (await attemptRows(page, BANK)).length;
    const q = st.q3;
    const wrongLetter = ['A', 'B', 'C', 'D', 'E'].find((l) => !String(q.answer).includes(l));
    await clickOption(page, wrongLetter);
    await sleep(280);
    const sb2 = await submitBtn(page);
    R.ok('V13-14.4 点选后「提交答案」变为可点', !!sb2 && sb2.disabled === false, JSON.stringify(sb2));
    const sub = await clickSubmit(page, 650);
    const atts = await attemptRows(page, BANK);
    const last = atts[atts.length - 1];
    R.ok('V13-14.5 新提交产生 1 条 attempts：mode=seq、correct=false（统计 +1）', sub.ok === true && atts.length === attBefore + 1 && last.mode === 'seq' && last.correct === false, JSON.stringify({ n: [attBefore, atts.length], mode: last.mode, correct: last.correct }));
    const o2 = await optStates(page);
    const body = await page.locator('body').innerText();
    R.ok(
      'V13-14.6 判分显示：错项红 / 正确项绿 / 全禁用 + 「回答错误」+ 解析',
      (o2.find((o) => o.letter === wrongLetter) || {}).st === 'wrong' && (o2.find((o) => o.letter === q.answer[0]) || {}).st === 'correct' && o2.every((o) => o.disabled) && /回答错误/.test(body) && /答案解析|暂无解析/.test(body),
      JSON.stringify({ o2: o2.map((o) => o.letter + o.st + (o.disabled ? 'd' : '')), err: /回答错误/.test(body) }),
    );
    // 历史已判定题（第 2 题）切回顺序后仍按 answers 规则显示为已判定
    const j2 = await jumpTo(page, 2);
    const q2now = await curQuiz(page);
    const o3 = await optStates(page);
    R.ok(
      'V13-14.7 历史已判定题（第 2 题）切回顺序后仍显示为已判定（绿 + 禁用 + 无提交答案）',
      j2.ok === true && q2now.index === 1 && (o3.find((o) => o.letter === q2now.answer[0]) || {}).st === 'correct' && o3.every((o) => o.disabled) && (await submitBtn(page)) === null,
      JSON.stringify({ idx: q2now.index, opts: o3.map((o) => o.letter + o.st + (o.disabled ? 'd' : '')) }),
    );
    const j3 = await jumpTo(page, 3);
    const q3now = await curQuiz(page);
    const o4 = await optStates(page);
    R.ok('V13-14.8 回到第 3 题：仍为已判定（错项红 + 禁用）', j3.ok === true && q3now.index === 2 && (o4.find((o) => o.st === 'wrong') || {}).st === 'wrong' && o4.every((o) => o.disabled), JSON.stringify({ idx: q3now.index, opts: o4.map((o) => o.letter + o.st + (o.disabled ? 'd' : '')) }));
    await R.shot(page, '30-seq-restored');
    void preC;
  });

  /* ================================================================ */
  /* S6 背题 → 快刷（未作答恢复、点选即判分）                           */
  /* ================================================================ */
  await R.section('S6 背题 → 快刷', async () => {
    await clickBottom(page, '下一题', { wait: 700 });
    let q = await curQuiz(page);
    R.ok('V13-15.0 到第 4 题（未作答）', q.index === 3 && !q.answers[q.key], JSON.stringify({ idx: q.index }));
    // 先切背题
    await openSheet(page);
    await clickDialogBtn(page, '背题', { exact: true, wait: 450 });
    const t1 = await waitToast(page, /已切换为背题模式/, 4000);
    const h1 = await quizHeader(page);
    R.ok('V13-15.1 顺序 → 背题：第 4 题立即显示答案（标题 · 背题模式）', t1 === '已切换为背题模式' && h1.hasAnswerText === true && h1.raw === '第 4 / 5 题 · 背题模式', JSON.stringify({ t1, raw: h1.raw, ans: h1.hasAnswerText }));
    const attB = (await attemptRows(page, BANK)).length;
    // 再切快刷
    await openSheet(page);
    const c2 = await clickDialogBtn(page, '快刷', { exact: true, wait: 450 });
    const t2 = await waitToast(page, /已切换为快刷模式/, 4000);
    const h2 = await quizHeader(page);
    R.ok('V13-15.2 背题 → 快刷：Toast「已切换为快刷模式」+ 顶栏 第 4 / 5 题 · 快刷模式', c2.ok === true && t2 === '已切换为快刷模式' && h2.raw === '第 4 / 5 题 · 快刷模式', JSON.stringify({ c2, t2, raw: h2.raw }));
    const opts = await optStates(page);
    R.ok(
      'V13-15.3 背题切回快刷后恢复可作答（选项可用、未直接显示答案、无背题提示）',
      opts.length > 0 && opts.every((o) => !o.disabled && o.st === 'idle') && h2.hasAnswerText === false && h2.hasReciteTip === false,
      JSON.stringify({ opts: opts.map((o) => o.letter + o.st + (o.disabled ? 'd' : '')), a: h2.hasAnswerText, t: h2.hasReciteTip }),
    );
    const right = String(q.answer).split('').find((l) => ['A', 'B', 'C', 'D', 'E'].includes(l));
    const t0 = Date.now();
    await clickOption(page, right);
    await sleep(140);
    const mid = { opts: await optStates(page), h: await quizHeader(page) };
    const arrived = await waitIndex(page, 5, 3500);
    const dt = Date.now() - t0;
    R.ok(
      'V13-15.4 快刷单选点选即判分 + ~0.6s 自动进入第 5 题',
      (mid.opts.find((o) => o.letter === right) || {}).st === 'correct' && mid.h.hasCorrectSoon === true && !!arrived && dt >= 400 && dt <= 1200,
      JSON.stringify({ st: (mid.opts.find((o) => o.letter === right) || {}).st, soon: mid.h.hasCorrectSoon, dt }),
    );
    const atts = await attemptRows(page, BANK);
    const last = atts[atts.length - 1];
    R.ok('V13-15.5 第 4 题 attempts.mode=quick、+1 条（背题期间未写库）', atts.length === attB + 1 && last.mode === 'quick' && last.correct === true, JSON.stringify({ n: [attB, atts.length], mode: last.mode }));
    await R.shot(page, '31-quick-from-recite');
  });

  /* ================================================================ */
  /* S7 快刷答错停留 + 答错后切顺序（不写新记录不自动跳）                 */
  /* ================================================================ */
  await R.section('S7 快刷答错与答错后切顺序', async () => {
    const q = await curQuiz(page);
    R.ok('V13-16.0 前置：第 5 题（末题）未作答、快刷模式', q.index === 4 && q.mode === 'quick' && !q.answers[q.key], JSON.stringify({ idx: q.index, mode: q.mode }));
    const attBefore = (await attemptRows(page, BANK)).length;
    const wrongLetter = ['A', 'B', 'C', 'D', 'E'].find((l) => !String(q.answer).includes(l));
    await clickOption(page, wrongLetter);
    await sleep(500);
    const body = await page.locator('body').innerText();
    const opts = await optStates(page);
    R.ok(
      'V13-16.1 快刷答错：立即判分（错项红/正确答案绿）+ 显示解析 + 停留解析',
      (opts.find((o) => o.letter === wrongLetter) || {}).st === 'wrong' && /回答错误/.test(body) && /答案解析|暂无解析/.test(body),
      JSON.stringify({ opts: opts.map((o) => o.letter + o.st), err: /回答错误/.test(body) }),
    );
    await sleep(1300);
    R.ok('V13-16.2 答错后不自动下一题、不弹完成总结（1.3s 后仍第 5 题、无弹层）', (await curQuiz(page)).index === 4 && (await dialogCount(page)) === 0, JSON.stringify({ idx: await curQuiz(page).then((x) => x.index), dlg: await dialogCount(page) }));
    const atts = await attemptRows(page, BANK);
    const last = atts[atts.length - 1];
    R.ok('V13-16.3 答错写入 1 条 attempts（mode=quick、correct=false）', atts.length === attBefore + 1 && last.mode === 'quick' && last.correct === false, JSON.stringify({ n: atts.length, mode: last.mode, c: last.correct }));
    // 答错后切顺序：不写新记录、不自动跳
    const preC = await allCounts(page);
    await openSheet(page);
    const c = await clickDialogBtn(page, '顺序', { exact: true, wait: 450 });
    const toast = await waitToast(page, /已切换为顺序练习/, 4000);
    await sleep(1300);
    const after = await curQuiz(page);
    const h = await quizHeader(page);
    R.ok(
      'V13-16.4 快刷答错后切顺序：不写新记录、不自动跳（仍 第 5 / 5 题 · 顺序练习）',
      c.ok === true && toast === '已切换为顺序练习' && after.index === 4 && h.raw === '第 5 / 5 题 · 顺序练习' && sameCounts(await allCounts(page), preC),
      JSON.stringify({ idx: after.index, raw: h.raw, counts: [mainCounts(preC), mainCounts(await allCounts(page))] }),
    );
  });

  /* ================================================================ */
  /* S8 刷新后模式保持                                                 */
  /* ================================================================ */
  await R.section('S8 刷新后模式保持', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(700);
    let h = await quizHeader(page);
    let q = await curQuiz(page);
    R.ok('V13-17.1 刷新后会话模式保持 = 顺序（第 5 / 5 题 · 顺序练习）', h.raw === '第 5 / 5 题 · 顺序练习' && q.mode === 'seq' && q.index === 4, JSON.stringify({ raw: h.raw, mode: q.mode }));
    await openSheet(page);
    const si = await sheetSwitchInfo(page);
    R.ok('V13-17.2 刷新后重开答题卡选中项 = 顺序（与 mode 一致）', (si.items.find((i) => i.mode === 'seq') || {}).pressed === 'true', JSON.stringify(si.items.map((i) => [i.mode, i.pressed])));
    await clickDialogBtn(page, '快刷', { exact: true, wait: 450 });
    await waitToast(page, /已切换为快刷模式/, 4000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(700);
    h = await quizHeader(page);
    q = await curQuiz(page);
    R.ok('V13-17.3 切快刷后刷新仍保持快刷（第 5 / 5 题 · 快刷模式）', h.raw === '第 5 / 5 题 · 快刷模式' && q.mode === 'quick', JSON.stringify({ raw: h.raw, mode: q.mode }));
  });

  /* ================================================================ */
  /* S9 设置页 / 首页「继续上次」（#16）                                */
  /* ================================================================ */
  await R.section('S9 继续上次', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=quick`, 1300);
    const s = await setupInfo(page);
    R.ok('V13-16.5 设置页以新模式（quick）+ 同章节：出现「继续上次：第 5 / 5 题」', s.hasContinue === true && s.continueIndex === 5 && s.continueTotal === 5, JSON.stringify({ c: s.continueText }));
    R.ok('V13-16.6 设置页 已做 5 · 未做 0（切换+作答统计正确）', s.doneCount === 5 && s.undoneCount === 0, JSON.stringify({ d: s.doneCount, u: s.undoneCount }));
    await R.shot(page, '34-setup-continue-quick');
    await page.locator('button').filter({ hasText: /继续练习/ }).first().click();
    await sleep(1600);
    const hash = await page.evaluate(() => location.hash);
    R.ok('V13-16.7 点「继续练习」回到同一会话（同 sid）', hash === `#/quiz/${st.sid}`, `${hash} vs #/quiz/${st.sid}`);
    await L.go(page, '/', 1300);
    await L.waitText(page, /今日已答/, 12000);
    const homeTxt = await page.locator('body').innerText();
    R.ok('V13-16.8 首页出现「继续练习」入口（同会话）', /继续练习/.test(homeTxt), (homeTxt.match(/继续[^\n]*/) || [''])[0]);
    await page.locator('button').filter({ hasText: /继续练习/ }).first().click();
    await sleep(1700);
    const hash2 = await page.evaluate(() => location.hash);
    R.ok('V13-16.9 首页「继续练习」也能回到同一会话', hash2 === `#/quiz/${st.sid}`, hash2);
  });

  /* ================================================================ */
  /* S10 切换只写 sessions 一行 / 三条 Toast / 统计口径（#15）           */
  /* ================================================================ */
  await R.section('S10 切换统计口径', async () => {
    const toasts = (await readToasts(page)).map((t) => String(t).replace(/^[EI]:/, ''));
    const sw = toasts.filter((t) => /^已切换为/.test(t));
    R.ok(
      'V13-15.6 三条切换 Toast 均命中（已切换为快刷模式 / 已切换为顺序练习 / 已切换为背题模式）',
      ['已切换为快刷模式', '已切换为顺序练习', '已切换为背题模式'].every((x) => sw.includes(x)),
      JSON.stringify(sw),
    );
    const atts = await attemptRows(page, BANK);
    R.ok(
      'V13-15.7 全程 5 题作答 → 恰 5 条 attempts，attempts.mode = 作答瞬间的会话模式（quick×4 + seq×1）',
      atts.length === 5 && atts.filter((a) => a.mode === 'quick').length === 4 && atts.filter((a) => a.mode === 'seq').length === 1,
      JSON.stringify(atts.map((a) => [a.key.split('::')[1], a.mode, a.correct])),
    );
    const counts = await allCounts(page);
    R.ok('V13-15.8 切换未新增会话（sessions=1）、progress=5、daily=1 行', counts.sessions === 1 && counts.progress === 5 && counts.daily === 1, JSON.stringify(counts));
    const daily = await dailyRows(page);
    R.ok('V13-15.9 daily 今日 attempts = 5（与 5 条 attempts 一致，切换本身未计入）', daily.length === 1 && daily[0].attempts === 5, JSON.stringify(daily));
    const sess = await sessionsAll(page, BANK);
    R.ok('V13-15.10 仅 1 条会话行，mode=quick（最后一次切换），answers=5', sess.length === 1 && sess[0].id === st.sid && sess[0].mode === 'quick' && sess[0].answerKeys.length === 5, JSON.stringify(sess.map((x) => [x.id, x.mode, x.answerKeys.length])));
  });

  /* ================================================================ */
  /* S10b [v1.4] 共享组切换后设置页继续上次（seq→quick→recite 同会话）    */
  /* ================================================================ */
  await R.section('S10b 共享继续上次（recite）', async () => {
    const rowPre = await sessionOne(page, st.sid);
    const preC = await allCounts(page);
    await toSetup(page, `chapter=${enc(CH_A)}&mode=recite`, 1300);
    const s = await setupInfo(page);
    R.ok(
      'V13-19.1 [v1.4 共享] 设置页以 recite + 同章节：显示「继续上次：第 5 / 5 题」、模式背题模式、主按钮继续练习',
      s.modeText === '背题模式' && s.hasContinue === true && s.continueIndex === 5 && s.continueTotal === 5 && /继续练习/.test(s.text),
      JSON.stringify({ c: s.continueText, m: s.modeText }),
    );
    await page.locator('button').filter({ hasText: /继续练习/ }).first().click();
    await sleep(1700);
    const q = await curQuiz(page);
    const h = await quizHeader(page);
    R.ok(
      'V13-19.2 [v1.4] 进入同一会话（同 sid）、按新 mode=recite 显示（第 5 / 5 题 · 背题模式 + 立即显示答案/背题提示）',
      q.sid === st.sid && q.mode === 'recite' && h.raw === '第 5 / 5 题 · 背题模式' && h.hasAnswerText === true && h.hasReciteTip === true,
      JSON.stringify({ sid: q.sid, mode: q.mode, raw: h.raw, ans: h.hasAnswerText }),
    );
    const opts = await optStates(page);
    R.ok(
      'V13-19.3 [v1.4] 背题下选项全禁用且无「提交答案」按钮',
      opts.length > 0 && opts.every((o) => o.disabled) && (await submitBtn(page)) === null,
      JSON.stringify(opts.map((o) => o.letter + o.st + (o.disabled ? 'd' : ''))),
    );
    const row = await sessionOne(page, st.sid);
    R.ok(
      'V13-19.4 [v1.4] DB：同一会话 mode=recite、signature 不变（= 创建时 G 归一值 = 切换前）、items/index/answers/status 不变，仅 sessions 一行变化（三表行数不变）',
      row.mode === 'recite' &&
        row.signature === st.sigG &&
        row.signature === rowPre.signature &&
        JSON.stringify(row.items) === JSON.stringify(rowPre.items) &&
        row.index === rowPre.index &&
        JSON.stringify(row.answers) === JSON.stringify(rowPre.answers) &&
        row.status === rowPre.status &&
        sameCounts(await allCounts(page), preC),
      JSON.stringify({ mode: row.mode, sig: [rowPre.signature, row.signature, st.sigG], idx: row.index }),
    );
    await openSheet(page);
    const c = await clickDialogBtn(page, '顺序', { exact: true, wait: 450 });
    const toast = await waitToast(page, /已切换为顺序练习/, 4000);
    const row2 = await sessionOne(page, st.sid);
    R.ok(
      'V13-19.5 [v1.4] 回切顺序：Toast + 顶栏 第 5 / 5 题 · 顺序练习 + sessions.mode=seq、signature 仍不变',
      c.ok === true && toast === '已切换为顺序练习' && (await quizHeader(page)).raw === '第 5 / 5 题 · 顺序练习' && row2.mode === 'seq' && row2.signature === st.sigG,
      JSON.stringify({ toast, raw: (await quizHeader(page)).raw, mode: row2.mode, sig: row2.signature }),
    );
  });

  /* ================================================================ */
  /* S11 wrong / fav 会话切模式保留 filter.source（记录预期）            */
  /* ================================================================ */
  await R.section('S11 wrong/fav source 保留', async () => {
    // wrong 会话
    await L.go(page, `/practice/${BANK}?mode=wrong`, 1400);
    let s = await setupInfo(page);
    R.ok('V13-18.1 错题练习范围 ≥2（第 3、5 题答错）', s.scopeCount >= 2, String(s.scopeCount));
    const qw = await startSession(page);
    R.ok('V13-18.2 进入错题练习会话（mode=wrong，新会话）', !!qw && qw.mode === 'wrong' && qw.sid !== st.sid, JSON.stringify({ sid: qw && qw.sid, mode: qw && qw.mode }));
    const rowW0 = await sessionOne(page, qw.sid);
    R.ok('V13-18.3 wrong 会话 filter.source = wrong', !!(rowW0 && rowW0.filter && rowW0.filter.source === 'wrong'), JSON.stringify(rowW0 && rowW0.filter));
    await openSheet(page);
    const siW = await sheetSwitchInfo(page);
    R.ok('V13-18.4 wrong 会话（非 quick/recite）默认选中 = 顺序', (siW.items.find((i) => i.mode === 'seq') || {}).pressed === 'true' && (siW.items.find((i) => i.mode === 'quick') || {}).pressed === 'false', JSON.stringify(siW.items.map((i) => [i.mode, i.pressed])));
    const cw = await clickDialogBtn(page, '快刷', { exact: true, wait: 500 });
    const tw = await waitToast(page, /已切换为快刷模式/, 4000);
    const rowW1 = await sessionOne(page, qw.sid);
    R.ok(
      'V13-18.5 [v1.4 保留原算法] wrong 混合会话切快刷：mode=quick、filter.source=wrong 保留、signature **仍随 mode 变化**、items 不变',
      cw.ok === true && tw === '已切换为快刷模式' && rowW1.mode === 'quick' && rowW1.filter && rowW1.filter.source === 'wrong' && JSON.stringify(rowW1.filter) === JSON.stringify(rowW0.filter) && rowW1.signature !== rowW0.signature && JSON.stringify(rowW1.items) === JSON.stringify(rowW0.items),
      JSON.stringify({ mode: rowW1.mode, filter: rowW1.filter, sig: [rowW0.signature, rowW1.signature] }),
    );
    await R.shot(page, '33-wrong-source-switch-quick');
    await L.go(page, `/practice/${BANK}?mode=quick`, 1400);
    const sQ = await setupInfo(page);
    R.info(`ARCH §7.5：wrong 会话切 quick 后 filter 带 source=wrong → 设置页 quick（无 source）继续上次=${sQ.hasContinue}（预期 false）`);
    R.ok(
      'V13-18.6 [v1.4 记录预期] wrong 混合会话（filter.source=wrong）不进共享「继续上次」：设置页 quick（无 source、整库范围）不显示继续上次',
      sQ.hasContinue === false,
      JSON.stringify({ c: sQ.continueText, recent: sQ.recent.rows.slice(0, 3) }),
    );
    const rowWtxt = sQ.recent.rows.join(' || ');
    R.ok(
      'V13-18.6a [v1.4] 混合会话仍在「最近练习记录」中（快刷模式 · 第 1 / 2 题）',
      /快刷模式/.test(rowWtxt) && /第 1 \/ 2 题/.test(rowWtxt),
      rowWtxt.slice(0, 260),
    );
    const clkW = await page.evaluate(() => {
      const all = [...document.querySelectorAll('main button')];
      const b = all.find((x) => {
        const t = (x.innerText || '').replace(/\s*\n\s*/g, ' · ').trim();
        return /快刷模式/.test(t) && /第 1 \/ 2 题/.test(t);
      });
      if (!b) return { ok: false };
      b.click();
      return { ok: true, t: (b.innerText || '').replace(/\s*\n\s*/g, ' · ').trim().slice(0, 90) };
    });
    await sleep(1500);
    const hashW = await page.evaluate(() => location.hash);
    R.ok(
      'V13-18.6b [v1.4] 不进共享继续上次的混合会话可从最近练习记录进入（#/quiz/<sidW>，mode=quick、filter.source=wrong 保留）',
      clkW.ok === true && hashW === `#/quiz/${qw.sid}`,
      JSON.stringify({ clkW, hashW, want: qw.sid }),
    );
    const rowW2 = await sessionOne(page, qw.sid);
    R.ok(
      'V13-18.6c [v1.4] 进入后混合会话仍 mode=quick、filter.source=wrong、items 不变（未被合并/改写）',
      rowW2.mode === 'quick' && rowW2.filter && rowW2.filter.source === 'wrong' && JSON.stringify(rowW2.items) === JSON.stringify(rowW0.items),
      JSON.stringify({ mode: rowW2.mode, filter: rowW2.filter }),
    );

    // fav 会话：先收藏主会话第 1 题
    await L.go(page, `/quiz/${st.sid}`, 1500);
    await jumpTo(page, 1);
    await clickBottom(page, '收藏', { exact: true, wait: 500 });
    await sleep(300);
    const prog = await progressRows(page, BANK);
    const q1f = prog.find((p) => p.favorite === true);
    R.ok('V13-18.7 主会话第 1 题收藏成功（progress.favorite=1）', !!q1f && q1f.attempts === 1, JSON.stringify(q1f && { key: q1f.key.split('::')[1], a: q1f.attempts, f: q1f.favorite }));
    await L.go(page, `/practice/${BANK}?mode=fav`, 1400);
    s = await setupInfo(page);
    R.ok('V13-18.8 收藏练习范围 = 1 题', s.scopeCount === 1, String(s.scopeCount));
    const qf = await startSession(page);
    R.ok('V13-18.9 进入收藏练习会话（mode=fav，新会话）', !!qf && qf.mode === 'fav' && qf.sid !== st.sid && qf.sid !== qw.sid, JSON.stringify({ sid: qf && qf.sid, mode: qf && qf.mode }));
    const rowF0 = await sessionOne(page, qf.sid);
    R.ok('V13-18.10 fav 会话 filter.source = fav', !!(rowF0 && rowF0.filter && rowF0.filter.source === 'fav'), JSON.stringify(rowF0 && rowF0.filter));
    await openSheet(page);
    const cf = await clickDialogBtn(page, '背题', { exact: true, wait: 500 });
    const tf = await waitToast(page, /已切换为背题模式/, 4000);
    const rowF1 = await sessionOne(page, qf.sid);
    R.ok(
      'V13-18.11 [v1.4 保留原算法] fav 混合会话切背题：mode=recite、filter.source=fav 保留、signature **仍随 mode 变化**、items 不变',
      cf.ok === true && tf === '已切换为背题模式' && rowF1.mode === 'recite' && rowF1.filter && rowF1.filter.source === 'fav' && JSON.stringify(rowF1.filter) === JSON.stringify(rowF0.filter) && rowF1.signature !== rowF0.signature && JSON.stringify(rowF1.items) === JSON.stringify(rowF0.items),
      JSON.stringify({ mode: rowF1.mode, filter: rowF1.filter }),
    );
  });

  /* ================================================================ */
  /* S12 模拟考答题卡无控件（#10）                                     */
  /* ================================================================ */
  await R.section('S12 模拟考无控件', async () => {
    await L.go(page, `/practice/${BANK}?mode=exam`, 1400);
    await L.waitText(page, /模拟考试设置|开始模拟考试/, 12000);
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 2200 });
    const qe = await curQuiz(page);
    R.ok('V13-10.1 进入模拟考答题页（mode=exam）', !!qe && qe.mode === 'exam', JSON.stringify({ mode: qe && qe.mode, total: qe && qe.total }));
    const h = await quizHeader(page);
    R.ok('V13-10.2 模拟考顶栏 = 第 1 / N 题 · 模拟考试', /^第 1 \/ \d+ 题 · 模拟考试$/.test(h.raw || ''), String(h.raw));
    const bottom = (await bottomBtns(page)).map((b) => b.t);
    R.ok('V13-10.3 模拟考底栏无「收藏」入口（既有考试规则）', !bottom.includes('收藏'), JSON.stringify(bottom));
    await openSheet(page);
    const cnt = await page.locator('[data-mode]').count();
    R.ok('V13-10.4 模拟考答题卡 [data-mode] 数量 = 0（无模式切换控件）', cnt === 0, `count=${cnt}`);
    const fcnt = await page.locator('[data-filter]').count();
    R.ok('V13-10.7 [v1.4] 模拟考答题卡 [data-filter] 数量 = 0（无「只看错题」筛选行）', fcnt === 0, `count=${fcnt}`);
    const siE = await sheetSwitchInfo(page);
    const txtE = (await dialogText(page)).replace(/\n+/g, '|');
    R.ok('V13-10.5 模拟考答题卡：控件 0 项、无快刷/背题入口，统计行 = 已答/未答', !!siE && siE.count === 0 && !/快刷/.test(txtE) && !/背题/.test(txtE) && /已答/.test(txtE) && /未答/.test(txtE), txtE.slice(0, 160));
    await R.shot(page, '32-exam-sheet-no-switch');
    await closeSheet(page);
    const bodyE = await page.locator('body').innerText();
    R.ok('V13-10.6 模拟考答题页无「快刷/背题」文案（考试中无任何模式切换入口）', !/快刷|背题/.test(bodyE), (bodyE.match(/快刷|背题/) || [''])[0]);
  });

  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V13-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V13-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V13-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v14-switch.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_19_mode_switch FATAL', e);
  process.exit(2);
});
