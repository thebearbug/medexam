/**
 * QA v1.6 / qa_26_v16_recent_label.cjs —— 变更 C：最近记录 / 继续练习精确到小章节（PRD v1.6 验收 52–56）
 *
 * 口径来源：docs/PRD-v1.6-做题记录全局同步与章节定位.md §3 FR-C、§6 验收 52–56 / 58，
 *           以及 team-lead 下发的「v1.6 最终口径」FR-C 段。
 *
 * 断言编号 V16C-x.y（每条均可读；PASS/FAIL 由 qa_lib.recorder 输出）。
 *
 * 期望文案（PRD C1 口径，脚本内硬编码常量，故意不复用产品实现）：
 *   0 个 → `全部章节`；1 个 → 完整路径；2 个 → `A、B`（按 key 升序）；
 *   ≥3 个 → `A、B 等 N 个章节`（N = 章节总数）。
 *   key 排序 = JS 字符串升序（UTF-16 码元）：外(5916) < 神(795E) < 骨(9AA8)。
 *   字符预算 ≤ 32 的原则下本脚本选用的 key 组合均满足预算：
 *     `外科总论 / 麻醉`(9) + `骨科疾病 / 骨肿瘤`(10) = 20；
 *     `外科总论 / 麻醉`(9) + `神经外科疾病 / 颅脑损伤`(13) = 23。
 *
 * 数据：5 个会话全部由真实 UI 流程创建（设置页选范围 → 开始练习），S3 额外答对 1 题
 *       （用于首页「最近学习章节」卡回归）；仅 deleteDatabase 清库做冷启动，无直接写库。
 *
 * 独立 profile：e2e/.qa-v16-recent（可用 QA_PROFILE 覆盖）；脚本开头清库，可重复运行。
 * 运行：node e2e/qa_26_v16_recent_label.cjs > e2e/.qa-v16-recent.log
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v16-recent');

const H = require('./qa_v16_lib.cjs');
const {
  L,
  sleep,
  enc,
  injectProbes,
  resetOriginData,
  dialogCount,
  toSetup,
  toHome,
  startPrimary,
  answerCurrent,
  openChapterSheet,
  clickRowName,
  clickSheetDone,
  chaptersCardValue,
  waitChapterRows,
  labelEls,
  resumeHint,
  homeRecentCards,
  setupRecentCards,
  homeLastChapter,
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


const BANK = 'builtin-waike'; // 外科学（8000 题，2 级章节）
const ALL_COUNT = 8000;
const TOP_NS = '神经外科疾病'; // 823 题（顶层）
const N_TOP = 823;
const CH_SUB = '神经外科疾病 / 颅脑损伤'; // 199 题（2 级）
const N_SUB = 199;
const CH_ZX = '外科总论 / 麻醉'; // 337 题（2 级）
const N_ZX = 337;
const CH_GK = '骨科疾病 / 骨肿瘤'; // 71 题（2 级）
const N_GK = 71;

const LBL_ALL = '全部章节';
const LBL_TOP = TOP_NS;
const LBL_SUB = CH_SUB;
const LBL_TWO = `${CH_ZX}、${CH_GK}`; // 20 字符 ≤ 32
const LBL_THREE = `${CH_ZX}、${CH_SUB} 等 3 个章节`; // 首两章合计 23 字符 ≤ 32

const shot = async (page, name) => {
  await sleep(280);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v16-${name}.png`) });
};

/** 某张「最近记录」卡片的完整信息（按 data-recent-session 精确定位） */
async function cardInfo(page, sid) {
  return page.evaluate((id) => {
    const b = document.querySelector(`[data-recent-session="${id}"]`);
    if (!b) return { found: false };
    const label = b.querySelector('[data-recent-chapter], [data-recent-chapters]');
    const r = b.getBoundingClientRect();
    const lr = label ? label.getBoundingClientRect() : null;
    const cs = label ? getComputedStyle(label) : null;
    const leaves = [...b.querySelectorAll('span, p')].filter((x) => !x.querySelector('span, p'));
    return {
      found: true,
      text: (b.innerText || '').replace(/\s*\n\s*/g, ' | '),
      h: +r.height.toFixed(1),
      labelText: label ? (label.textContent || '').replace(/\s+/g, ' ').trim() : null,
      labelTitle: label ? label.getAttribute('title') || '' : null,
      labelH: lr ? +lr.height.toFixed(1) : null,
      labelScrollW: label ? label.scrollWidth : null,
      labelClientW: label ? label.clientWidth : null,
      whiteSpace: cs ? cs.whiteSpace : null,
      overflow: cs ? cs.overflow : null,
      textOverflow: cs ? cs.textOverflow : null,
      isLast: label ? leaves[leaves.length - 1] === label : null,
      hasLabel: !!label,
    };
  }, sid);
}

/** 页面级几何：横向溢出 / 视口宽 */
const pageGeom = (page) =>
  page.evaluate(() => ({ innerW: window.innerWidth, docScrollW: document.documentElement.scrollWidth, scrollY: Math.round(window.scrollY) }));

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_26_v16_recent_label');
  const st = {};

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/', 1500);
  await L.waitText(page, /今日已答/, 90000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);

  /* ================================================================ */
  /* S0 空态（验收 53 空态不变；无 resumable 时不渲染提示元素）           */
  /* ================================================================ */
  await R.section('S0 首页空态', async () => {
    const s0 = await page.evaluate(() => {
      const t = document.body.innerText || '';
      return {
        empty: /还没有练习记录，选择一个题库开始刷题吧/.test(t),
        recentLabels: document.querySelectorAll('[data-recent-chapter], [data-recent-chapters]').length,
        resumeLabels: document.querySelectorAll('[data-resume-chapter], [data-resume-chapters]').length,
        startBtn: [...document.querySelectorAll('button')].some((b) => (b.innerText || '').trim() === '开始练习'),
        lastChapterCard: /最近学习章节/.test(t),
      };
    });
    R.ok(
      'V16C-0.0 验收53/54 干净库首页：最近学习记录空态文案保留、无 [data-recent-chapter]、无 [data-resume-chapter]、主按钮「开始练习」、无「最近学习章节」卡',
      s0.empty === true && s0.recentLabels === 0 && s0.resumeLabels === 0 && s0.startBtn === true && s0.lastChapterCard === false,
      JSON.stringify(s0),
    );
  });

  /* ================================================================ */
  /* S1 会话 A：不限章节（全部章节）                                     */
  /* ================================================================ */
  await R.section('S1 全部章节（无章节筛选）', async () => {
    await toSetup(page, BANK);
    const s = await startPrimary(page);
    st.sidAll = s.sid;
    R.ok('V16C-1.0 前置：从设置页（全部章节 / 顺序）开始练习 → 新会话 sid 取得', s.ok === true && !!st.sidAll, JSON.stringify({ sid: st.sidAll }));

    await toHome(page);
    const hint = await resumeHint(page);
    R.ok(
      'V16C-1.1 验收54 首页「继续练习」：chapters 为空 → 不渲染 [data-resume-chapter]；第一行仍 `顺序练习 · 外科学 · 第 1 / 8000 题`；按钮仍「继续练习」',
      hint.found === true &&
        hint.hasEl === false &&
        hint.lines.some((l) => l === `顺序练习 · 外科学 · 第 1 / ${ALL_COUNT} 题`) &&
        (await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => (b.innerText || '').trim() === '继续练习'))),
      JSON.stringify(hint),
    );

    const c = await cardInfo(page, st.sidAll);
    R.ok(
      'V16C-1.2 验收52/53 首页「最近学习记录」卡片：行1 `外科学 · 顺序练习 · 进行中`、行2 `第 1 / 8000 题 · 时间`、行3 [data-recent-chapter] = `全部章节`（title 同）',
      c.found === true &&
        /外科学 · 顺序练习 · 进行中/.test(c.text) &&
        new RegExp(`第 1 / ${ALL_COUNT} 题 · `).test(c.text) &&
        /\d{1,2}:\d{2}/.test(c.text) &&
        c.labelText === LBL_ALL &&
        c.labelTitle === LBL_ALL,
      JSON.stringify(c),
    );
    R.ok(
      'V16C-1.3 验收52 章节文案是卡片最后一行（新增行不打断既有行 1 / 行 2 结构）',
      c.isLast === true,
      JSON.stringify({ isLast: c.isLast, text: c.text }),
    );
  });

  /* ================================================================ */
  /* S2 会话 B：顶层大章节（神经外科疾病）                               */
  /* ================================================================ */
  await R.section('S2 顶层章节', async () => {
    await toSetup(page, BANK, `chapter=${enc(TOP_NS)}`);
    const s = await startPrimary(page);
    st.sidTop = s.sid;
    const q = await H.curQuiz(page);
    R.ok(
      'V16C-2.0 前置：顶层章节「神经外科疾病」开始顺序练习 → 第 1 / 823 题',
      s.ok === true && !!st.sidTop && q && q.total === N_TOP,
      JSON.stringify({ sid: st.sidTop, total: q && q.total, idx: q && q.index }),
    );

    await toHome(page);
    const hint = await resumeHint(page);
    R.ok(
      'V16C-2.1 验收54 有章节的会话 → 提示区在现有提示行之后渲染 [data-resume-chapter] = `神经外科疾病`（title 完整），第一行文案不变',
      hint.found === true &&
        hint.hasEl === true &&
        hint.elText === LBL_TOP &&
        hint.elTitle === LBL_TOP &&
        hint.lines.some((l) => l === `顺序练习 · 外科学 · 第 1 / ${N_TOP} 题`),
      JSON.stringify(hint),
    );
    const order = await page.evaluate(() => {
      const el = document.querySelector('[data-resume-chapter], [data-resume-chapters]');
      if (!el) return { ok: false };
      const sec = el.closest('section');
      const p = sec ? [...sec.querySelectorAll('p')].find((x) => /第 \d+ \/ \d+ 题/.test(x.innerText || '')) : null;
      if (!p) return { ok: false };
      const pr = p.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      return { ok: true, pTop: +pr.top.toFixed(1), elTop: +er.top.toFixed(1), after: er.top >= pr.bottom - 1 };
    });
    R.ok('V16C-2.2 验收54 新增的章节文案位于现有提示行之后（DOM 纵向在提示行下方）', order.ok === true && order.after === true, JSON.stringify(order));

    const c = await cardInfo(page, st.sidTop);
    R.ok(
      'V16C-2.3 验收52 从顶层大章节进入 → 卡片行3 文案 `神经外科疾病`；行2 `第 1 / 823 题 · 时间`',
      c.found === true && c.labelText === LBL_TOP && c.labelTitle === LBL_TOP && c.isLast === true && new RegExp(`第 1 / ${N_TOP} 题 · `).test(c.text),
      JSON.stringify(c),
    );
  });

  /* ================================================================ */
  /* S3 会话 C：2 级小章节（神经外科疾病 / 颅脑损伤）+ 答 1 题（最近学习章节回归） */
  /* ================================================================ */
  await R.section('S3 2 级小章节 + 最近学习章节回归', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_SUB)}`);
    const s = await startPrimary(page);
    st.sidSub = s.sid;
    const q = await H.curQuiz(page);
    const a = await answerCurrent(page, 'correct');
    R.ok(
      'V16C-3.0 前置：从 `神经外科疾病 / 颅脑损伤` 开始练习并答对第 1 题（第 1 / 199 题）',
      s.ok === true && !!st.sidSub && q && q.total === N_SUB && q.index === 0 && a.ok === true && a.judge === 'correct',
      JSON.stringify({ sid: st.sidSub, total: q && q.total, idx: q && q.index, judge: a.judge }),
    );

    await toHome(page);
    const hint = await resumeHint(page);
    R.ok(
      'V16C-3.1 验收52/54 从 2 级小章节进入 → [data-resume-chapter] 与卡片行3 均为完整路径 `神经外科疾病 / 颅脑损伤`（title 同）',
      hint.hasEl === true && hint.elText === LBL_SUB && hint.elTitle === LBL_SUB && hint.lines.some((l) => new RegExp(`顺序练习 · 外科学 · 第 \\d+ / ${N_SUB} 题`).test(l)),
      JSON.stringify(hint),
    );

    const c = await cardInfo(page, st.sidSub);
    R.ok(
      'V16C-3.2 验收52 卡片行3 = `神经外科疾病 / 颅脑损伤`（完整路径，` / ` 分隔）；行1/行2 结构保持',
      c.found === true &&
        c.labelText === LBL_SUB &&
        c.labelTitle === LBL_SUB &&
        c.isLast === true &&
        /外科学 · 顺序练习 · 进行中/.test(c.text) &&
        new RegExp(`第 \\d+ / ${N_SUB} 题 · \\d`).test(c.text),
      JSON.stringify(c),
    );

    const last = await homeLastChapter(page);
    R.ok(
      'V16C-3.3 验收56 首页「最近学习章节」卡仍显示完整路径（` / ` 分隔，与 C1 一致），副行为 `外科学 · 题型 · 时间`',
      last.has === true && last.lines.some((l) => l === LBL_SUB) && /外科学 · /.test(last.text),
      JSON.stringify(last),
    );
    await shot(page, '14-home-recent-cards');
  });

  /* ================================================================ */
  /* S4 会话 D：多选 2 个章节（`A、B`）                                   */
  /* ================================================================ */
  await R.section('S4 多选 2 个章节', async () => {
    await toSetup(page, BANK);
    const op = await openChapterSheet(page);
    await waitChapterRows(page, 79, 25000);
    const r1 = await clickRowName(page, CH_ZX, { wait: 800 });
    const r2 = await clickRowName(page, CH_GK, { wait: 800 });
    const done = await clickSheetDone(page);
    const card = await chaptersCardValue(page);
    R.ok(
      'V16C-4.0 前置：弹层内多选 2 个章节（外科总论 / 麻醉、骨科疾病 / 骨肿瘤）→ 完成 → 章节卡片显示 `麻醉、骨肿瘤`',
      op.ok === true && r1.ok === true && r2.ok === true && done.ok === true && (await dialogCount(page)) === 0 && /麻醉/.test(String(card)) && /骨肿瘤/.test(String(card)),
      JSON.stringify({ card, done: done.text }),
    );
    const s = await startPrimary(page);
    st.sidTwo = s.sid;
    const q = await H.curQuiz(page);
    R.ok(
      'V16C-4.1 前置：开始练习 → 新会话，范围 = 两章节合计 408 题',
      s.ok === true && !!st.sidTwo && q && q.total === N_ZX + N_GK,
      JSON.stringify({ sid: st.sidTwo, total: q && q.total }),
    );

    await toHome(page);
    const hint = await resumeHint(page);
    const c = await cardInfo(page, st.sidTwo);
    R.ok(
      `V16C-4.2 验收52 多选 2 个章节 → 文案 \`${LBL_TWO}\`（按 key 升序；继续练习 + 首页卡片一致，title 完整）`,
      hint.hasEl === true && hint.elText === LBL_TWO && hint.elTitle === LBL_TWO && c.found === true && c.labelText === LBL_TWO && c.labelTitle === LBL_TWO,
      JSON.stringify({ hintEl: hint.elText, card: c.labelText }),
    );
  });

  /* ================================================================ */
  /* S5 会话 E：多选 3 个章节（`A、B 等 N 个章节`）                       */
  /* ================================================================ */
  await R.section('S5 多选 3 个章节', async () => {
    await toSetup(page, BANK);
    const op = await openChapterSheet(page);
    await waitChapterRows(page, 79, 25000);
    const a1 = await clickRowName(page, CH_ZX, { wait: 800 });
    const a2 = await clickRowName(page, CH_SUB, { wait: 800 });
    const a3 = await clickRowName(page, CH_GK, { wait: 800 });
    const txt = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      return d ? (d.innerText || '').replace(/\s+/g, ' ').trim() : '';
    });
    await clickSheetDone(page);
    R.ok(
      'V16C-5.0 前置：弹层内多选 3 个章节（弹层提示「当前：3 个章节」）',
      op.ok === true && a1.ok === true && a2.ok === true && a3.ok === true && /当前：3 个章节/.test(txt),
      JSON.stringify({ prompt3: /当前：3 个章节/.test(txt) }),
    );
    const s = await startPrimary(page);
    st.sidThree = s.sid;
    const q = await H.curQuiz(page);
    R.ok(
      'V16C-5.1 前置：开始练习 → 新会话，范围 = 三章节合计 607 题',
      s.ok === true && !!st.sidThree && q && q.total === N_ZX + N_SUB + N_GK,
      JSON.stringify({ sid: st.sidThree, total: q && q.total }),
    );

    await toHome(page);
    const hint = await resumeHint(page);
    const c = await cardInfo(page, st.sidThree);
    R.ok(
      `V16C-5.2 验收52 ≥3 个章节 → 文案 \`${LBL_THREE}\`（N = 章节总数 3；继续练习 + 首页卡片一致，title 完整）`,
      hint.hasEl === true && hint.elText === LBL_THREE && hint.elTitle === LBL_THREE && c.found === true && c.labelText === LBL_THREE && c.labelTitle === LBL_THREE,
      JSON.stringify({ hintEl: hint.elText, card: c.labelText }),
    );
  });

  /* ================================================================ */
  /* S6 首页「最近学习记录」全部卡片核对 + 390 宽单行截断（验收 53/55）    */
  /* ================================================================ */
  await R.section('S6 首页最近学习记录全量核对 + 截断', async () => {
    const want = [
      [st.sidAll, LBL_ALL],
      [st.sidTop, LBL_TOP],
      [st.sidSub, LBL_SUB],
      [st.sidTwo, LBL_TWO],
      [st.sidThree, LBL_THREE],
    ];
    const list = await homeRecentCards(page);
    const info = [];
    for (const [sid, lbl] of want) info.push({ sid, lbl, c: await cardInfo(page, sid) });
    R.ok(
      'V16C-6.0 验收53 首页「最近学习记录」5 张卡片全部带 [data-recent-chapter]，文案按会话逐一 = 期望（全部章节 / 顶层 / 2 级 / 2 个 / ≥3 个）',
      list.has === true && list.cards.length === 5 && info.every((x) => x.c.found === true && x.c.hasLabel === true && x.c.labelText === x.lbl && x.c.labelTitle === x.lbl),
      JSON.stringify(info.map((x) => [x.lbl, x.c.labelText, x.c.labelTitle])),
    );
    R.ok(
      'V16C-6.1 验收53 行 1 仍 `外科学 · 顺序练习 · 进行中`、行 2 仍 `第 x / N 题 · 时间`、卡片带进行中图标（3 行结构不变）',
      info.every((x) => /外科学 · 顺序练习 · 进行中/.test(x.c.text) && /第 \d+ \/ \d+ 题 · \d{2}-\d{2} \d{2}:\d{2}/.test(x.c.text) && x.c.isLast === true),
      JSON.stringify(info.map((x) => x.c.text)),
    );
    const hs = info.map((x) => x.c.h);
    R.ok(
      'V16C-6.2 验收55 新增行不撑高卡片：5 张卡片高度一致（差 ≤ 1px）',
      hs.length === 5 && Math.max(...hs) - Math.min(...hs) <= 1,
      JSON.stringify({ heights: hs }),
    );
    const ls = await labelEls(page, 'recent');
    const longOne = info.find((x) => x.lbl === LBL_THREE).c;
    const g = await pageGeom(page);
    const elsOk = ls.length === 5 && ls.every((e) => e.whiteSpace === 'nowrap' && e.h <= 20);
    R.ok(
      'V16C-6.3 验收55 390×844：章节文案单行 truncate（nowrap / 高度 ≤ 20px 不换行）；超长文案（≥3 章节）出现省略号截断',
      ls.length === 5 && elsOk && longOne.textOverflow === 'ellipsis' && longOne.overflow === 'hidden' && longOne.whiteSpace === 'nowrap' && longOne.labelScrollW >= longOne.labelClientW,
      JSON.stringify({ n: ls.length, els: ls.map((e) => ({ h: e.h, ws: e.whiteSpace, sw: e.sw, cw: e.cw })) }),
    );
    R.ok(
      'V16C-6.4 验收55 首页无横向滚动（390 宽）：documentElement.scrollWidth ≤ innerWidth',
      g.innerW === 390 && g.docScrollW <= g.innerW,
      JSON.stringify(g),
    );
  });

  /* ================================================================ */
  /* S7 设置页「最近练习记录」卡片核对（验收 52/55）                       */
  /* ================================================================ */
  await R.section('S7 设置页最近练习记录', async () => {
    await toSetup(page, BANK);
    await sleep(400);
    const list = await setupRecentCards(page);
    const want = [
      [st.sidAll, LBL_ALL, ALL_COUNT],
      [st.sidTop, LBL_TOP, N_TOP],
      [st.sidSub, LBL_SUB, N_SUB],
      [st.sidTwo, LBL_TWO, N_ZX + N_GK],
      [st.sidThree, LBL_THREE, N_ZX + N_SUB + N_GK],
    ];
    const info = [];
    for (const [sid, lbl, total] of want) info.push({ sid, lbl, total, c: await cardInfo(page, sid) });
    R.ok(
      'V16C-7.0 验收52 设置页「最近练习记录」5 张卡片均带 [data-recent-chapter]，文案与首页一致（全部章节 / 顶层 / 2 级完整路径 / 2 个 / ≥3 个）',
      list.has === true && list.cards.length === 5 && info.every((x) => x.c.found === true && x.c.hasLabel === true && x.c.labelText === x.lbl && x.c.labelTitle === x.lbl),
      JSON.stringify(info.map((x) => [x.lbl, x.c.labelText])),
    );
    R.ok(
      'V16C-7.1 验收52 行 1 保持 `顺序练习 · 进行中`、行 2 保持 `第 x / N 题 · 时间`（N 与范围一致）、章节文案是最后一行',
      info.every(
        (x) =>
          /顺序练习 · 进行中/.test(x.c.text) &&
          new RegExp(`第 \\d+ / ${x.total} 题 · \\d{2}-\\d{2} \\d{2}:\\d{2}`).test(x.c.text) &&
          x.c.isLast === true,
      ),
      JSON.stringify(info.map((x) => x.c.text)),
    );
    const hs = info.map((x) => x.c.h);
    const ls = await labelEls(page, 'recent');
    const g = await pageGeom(page);
    R.ok(
      'V16C-7.2 验收55 设置页：卡片高度一致（不撑高）、章节文案单行 truncate（nowrap、高度 ≤ 20px）、390 宽无横向滚动',
      Math.max(...hs) - Math.min(...hs) <= 1 && ls.length === 5 && ls.every((e) => e.whiteSpace === 'nowrap' && e.h <= 20) && g.innerW === 390 && g.docScrollW <= g.innerW,
      JSON.stringify({ heights: hs, labels: ls.map((e) => ({ h: e.h, ws: e.whiteSpace })), geom: g }),
    );
    await shot(page, '15-setup-recent-cards');
  });

  /* ================================================================ */
  /* S8 验收54 模拟考回归：`继续模拟考试（剩余 n 分）`                      */
  /* ================================================================ */
  await R.section('S8 模拟考继续练习回归', async () => {
    await toSetup(page, BANK, 'mode=exam');
    const s = await startPrimary(page);
    st.sidExam = s.sid;
    R.ok(
      'V16C-8.0 前置：从设置页进入模拟考试（开始模拟考试）→ 新 exam 会话',
      s.ok === true && !!st.sidExam && /开始模拟考试|继续模拟考试/.test(String(s.text)),
      JSON.stringify(s),
    );
    await toHome(page);
    const hint = await resumeHint(page);
    const btn = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => /^继续模拟考试/.test((x.innerText || '').trim()));
      return b ? (b.innerText || '').trim() : null;
    });
    R.ok(
      'V16C-8.1 验收54 继续模拟考按钮文案保持 `继续模拟考试（剩余 n 分）`；提示行 `模拟考试 · 外科学 · 第 x / N 题` 不变',
      hint.found === true && !!btn && /^继续模拟考试（剩余 \d+ 分）$/.test(btn) && hint.lines.some((l) => /^模拟考试 · 外科学 · 第 \d+ \/ \d+ 题$/.test(l)),
      JSON.stringify({ btn, lines: hint.lines }),
    );
    R.ok('V16C-8.2 验收54 exam 会话无章节筛选 → 不渲染 [data-resume-chapter]', hint.hasEl === false, JSON.stringify({ hasEl: hint.hasEl }));

    const c = await cardInfo(page, st.sidExam);
    R.ok(
      'V16C-8.3 验收53 exam 会话在「最近学习记录」中：行 1 含 `模拟考试 · 进行中`、行 3 [data-recent-chapter] = `全部章节`',
      c.found === true && /外科学 · 模拟考试 · 进行中/.test(c.text) && c.labelText === LBL_ALL && c.isLast === true,
      JSON.stringify(c),
    );
    await shot(page, '16-home-exam-resume');
  });

  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V16C-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V16C-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V16C-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v16-recent.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_26_v16_recent_label FATAL', e);
  process.exit(2);
});
