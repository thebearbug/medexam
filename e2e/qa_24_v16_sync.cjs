/**
 * QA v1.6 / qa_24_v16_sync.cjs —— 变更 A：做题记录跨入口全局同步（PRD v1.6 验收 34–45 / 58）
 *
 * 口径来源：docs/PRD-v1.6-做题记录全局同步与章节定位.md §3 FR-A、§6 验收 34–45、§4.3、§6-58，
 *           以及 team-lead 下发的「v1.6 最终口径」（章节文案/继续练习行/首题定位范围/只看错题为合并口径）。
 *
 * 断言编号 V16A-1.x / 2.x …（每条断言均有可读描述；PASS/FAIL 由 qa_lib.recorder 输出）。
 *
 * 数据全部用真实 UI 流程产生（进入题库设置页 → 开始练习 → 点选 + 提交答案 / 快刷点选）；
 * 仅两处使用 page.evaluate 直接写库并已在条文里注明：
 *   1) S7 注入「旧会话」（answers 为空 + filter.chapters 缺失）验证 v1.6 A1 规则② / 边界 7；
 *   2) 读取 questions 表取「未做过」的章节 key（只读）。
 *
 * 独立 profile：e2e/.qa-v16-sync（可用 QA_PROFILE 覆盖）；脚本开头 deleteDatabase 清库，可重复运行。
 * 运行：node e2e/qa_24_v16_sync.cjs > e2e/.qa-v16-sync.log
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v16-sync');

const H = require('./qa_v16_lib.cjs');
const {
  L,
  sleep,
  enc,
  injectProbes,
  resetOriginData,
  waitToast,
  readToasts,
  dialogCount,
  dialogText,
  clickDialogBtn,
  closeSheet,
  clickBottom,
  curQuiz,
  curIndex,
  waitIndex,
  sessionOne,
  progressRows,
  attemptRows,
  dailyRows,
  allCounts,
  setupInfo,
  waitRedoState,
  clickRedo,
  redoDialog,
  toSetup,
  startPrimary,
  historyInfo,
  mainHooks,
  submitInfo,
  quizState,
  answerCurrent,
  openSheet,
  sheetInfo,
  clickChip,
  jumpByNumber,
  switchModeInSheet,
  rangeDone,
  dbFp,
  sameAnswersFp,
  expectedMerged,
  firstUnanswered,
  pickCounts,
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


const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题，全部 A1（内科学）
const CH_X = '循环系统疾病 / 循环总论'; // 2 题，全部 A2
const BANK = 'builtin-neike';
const LEGACY_SID = 'qa-v16-legacy-1';

const shot = async (page, name) => {
  await sleep(280);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v16-${name}.png`) });
};

/* ---------------- 脚本内小工具 ---------------- */

/** 快刷模式下单击选项即判分（无「提交答案」按钮） */
async function quickAnswer(page, want = 'correct', wait = 900) {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-q' };
  const letters = ['A', 'B', 'C', 'D', 'E'].slice(0, Math.max(1, q.optionCount || 5));
  const right = letters.find((l) => String(q.answer).includes(l)) || letters[0];
  const letter = want === 'correct' ? right : letters.find((l) => !String(q.answer).includes(l)) || letters[letters.length - 1];
  const c = await H.clickOption(page, letter);
  await sleep(wait);
  return { ok: c.ok === true, letter, key: q.key, index: q.index };
}

/** 直接写一条 sessions 行（仅 S7 旧会话兼容用） */
async function putSession(page, row) {
  return page.evaluate(
    (r0) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put(r0);
          tx.oncomplete = () => {
            db.close();
            res({ ok: true });
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
    row,
  );
}

/** 只读取：取某章节（按章节完整路径）的前 n 个题目 key（order 升序） */
async function pickKeysByChapter(page, bankId, chKey, n) {
  return page.evaluate(
    ({ bid, ch, cnt }) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('questions', 'readonly');
          const q = tx.objectStore('questions').index('bankId').getAll(IDBKeyRange.only(bid));
          q.onsuccess = () => {
            db.close();
            const rows = (q.result || [])
              .filter((x) => Array.isArray(x.chapter) && x.chapter.join(' / ') === ch)
              .sort((a, b) => (a.order || 0) - (b.order || 0));
            res(rows.slice(0, cnt).map((x) => x.key));
          };
          q.onerror = () => rej(q.error);
        };
      }),
    { bid: bankId, ch: chKey, cnt: n },
  );
}

/** 数值格式化（sheet 统计行比对用） */
const statsStr = (arr) => (arr || []).join(' | ');

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_24_v16_sync');
  const st = {};

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/', 1500);
  await L.waitText(page, /今日已答/, 90000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);

  /* ================================================================ */
  /* S1 小章节顺序做 2 题（1 对 1 错）：写库范围与「新建会话只多 sessions」 */
  /* ================================================================ */
  await R.section('S1 小章节顺序做 2 题', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_A)}&mode=seq`);
    const s0 = await setupInfo(page);
    R.ok(
      'V16A-1.0 设置页：章节 A / 顺序，范围 5 题、无「继续上次」',
      s0.scopeCount === 5 && s0.hasContinue === false && s0.modeText === '顺序练习',
      JSON.stringify({ sc: s0.scopeCount, c: s0.hasContinue, m: s0.modeText }),
    );

    const c0 = await allCounts(page);
    const start = await startPrimary(page);
    const c1 = await allCounts(page);
    const q = await curQuiz(page);
    st.sidA = q && q.sid;
    R.ok(
      'V16A-1.1 新建会话：sessions +1，progress/attempts/daily/kv/banks/questions 行数均不变（A9/验收58 写库范围）',
      start.ok === true &&
        c1.sessions === c0.sessions + 1 &&
        c1.progress === c0.progress &&
        c1.attempts === c0.attempts &&
        c1.daily === c0.daily &&
        c1.kv === c0.kv &&
        c1.banks === c0.banks &&
        c1.questions === c0.questions,
      JSON.stringify({ before: pickCounts(c0), after: pickCounts(c1) }),
    );
    R.ok(
      'V16A-1.2 新会话 mode=seq、第 1 / 5 题（干净库：无历史进度 → 首题定位 0）',
      q && q.mode === 'seq' && q.index === 0 && q.total === 5,
      JSON.stringify({ mode: q && q.mode, idx: q && q.index, total: q && q.total }),
    );
    st.itemsA = (await sessionOne(page, st.sidA)).items.slice();

    const z = await quizState(page);
    R.ok(
      'V16A-1.3 首题未被历史记录锁定：无历史提示行、出现「提交答案」按钮',
      z.history.found === false && z.submit !== null,
      JSON.stringify({ hist: z.history.found, submit: z.submit }),
    );
    R.ok(
      'V16A-1.4 v1.6 答题页钩子存在：main[data-merge-global] / main[data-answer-status]（G 模式 = 合并口径 1）',
      (await mainHooks(page)).mergeGlobal === '1',
      JSON.stringify(await mainHooks(page)),
    );

    const a1 = await answerCurrent(page, 'correct');
    R.ok('V16A-1.5 第 1 题答对（顺序模式：点选 + 提交答案 → 回答正确）', a1.ok === true && a1.judge === 'correct', JSON.stringify(a1));
    await clickBottom(page, '下一题', { wait: 760 });
    const a2 = await answerCurrent(page, 'wrong');
    R.ok('V16A-1.6 第 2 题答错（回答错误）', a2.ok === true && a2.judge === 'wrong', JSON.stringify(a2));

    const prog = await progressRows(page, BANK);
    const atts = await attemptRows(page, BANK);
    const dly = await dailyRows(page);
    const sum = dly.reduce((s, d) => s + d.attempts, 0);
    R.ok(
      'V16A-1.7 写库只来自真实作答：progress 2 行（attempts>0）、attempts 2 行、daily 合计 2 次（1 对 1 错）',
      prog.filter((p) => (p.attempts || 0) > 0).length === 2 && atts.length === 2 && sum === 2 && prog.filter((p) => p.lastCorrect === true).length === 1,
      JSON.stringify({ prog: prog.map((p) => [p.key.split('::')[1], p.attempts, p.lastCorrect, p.inWrong]), atts: atts.length, dailySum: sum }),
    );
    st.progA = prog;
  });

  /* ================================================================ */
  /* S2 同范围换入口（题型入口，新会话）：历史已答态 / 答题卡合并口径 / 只看错题 /
   *    快刷跳做已做 / 完成总结 [data-range-done]                        */
  /* ================================================================ */
  await R.section('S2 同范围换入口（题型入口新增会话）', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_A)}&type=A1&mode=seq`);
    const s = await setupInfo(page);
    R.ok('V16A-2.0 题型入口（章节 A + A1）：范围仍 5 题、无「继续上次」（签名不同 → 新会话）', s.scopeCount === 5 && s.hasContinue === false, JSON.stringify({ sc: s.scopeCount, c: s.hasContinue }));

    const fp0 = await dbFp(page);
    const start = await startPrimary(page);
    const fp1 = await dbFp(page);
    const q = await curQuiz(page);
    st.sidB = q && q.sid;
    R.ok(
      'V16A-2.1 新建会话（≠ S1 会话）：只多 1 条 sessions；progress/attempts/daily 内容逐字节不变',
      start.ok === true && !!st.sidB && st.sidB !== st.sidA && fp1.sessions.count === fp0.sessions.count + 1 && sameAnswersFp(fp0, fp1),
      JSON.stringify({ a: st.sidA, b: st.sidB, s: [fp0.sessions.count, fp1.sessions.count] }),
    );

    const rowB = await sessionOne(page, st.sidB);
    R.ok('V16A-2.2 同范围不同入口：items 与 S1 会话完全一致（顺序一致，仅会话不同）', JSON.stringify(rowB.items) === JSON.stringify(st.itemsA), JSON.stringify({ n: rowB.items.length }));

    const exp = expectedMerged(rowB.items, st.progA);
    st.expMerged = exp;
    const expIdx = firstUnanswered(rowB.items, st.progA);
    const idx = await curIndex(page);
    R.ok(
      'V16A-2.3 A4 首题定位：新建会话 index = items 第一道全局未做（第 3 / 5 题），该题未做可作答',
      q && q.index === expIdx && idx && idx.index === expIdx + 1 && idx.total === 5,
      JSON.stringify({ wantIdx: expIdx, got: q && q.index, hdr: idx }),
    );
    const z0 = await quizState(page);
    R.ok('V16A-2.4 定位到的首题确实未做：无历史提示行 + 有「提交答案」按钮', z0.history.found === false && z0.submit !== null, JSON.stringify({ hist: z0.history.found, submit: z0.submit }));

    /* --- 验收 34：历史已答（答对）题 → 锁定只读 + 历史提示行 --- */
    const j1 = await jumpByNumber(page, 1);
    const z1 = await quizState(page);
    const h1 = z1.history;
    R.ok(
      'V16A-2.5 验收34 历史答对题：出现 <p data-answer-source="history" data-inherited-answer="correct">，文案「历史记录：上次答对 · 重做可清空记录后重练」',
      j1.ok === true && h1.found === true && h1.inherited === 'correct' && /历史记录：上次答对/.test(h1.text) && h1.hasRetrainHint === true,
      JSON.stringify(h1),
    );
    R.ok(
      'V16A-2.6 已答题只读：选项全部 disabled、无「提交答案」按钮、显示「回答正确」+ 正确答案（不可改答案）',
      z1.allDisabled === true && z1.submit === null && z1.judgeText === 'correct' && z1.hasAnswerText === true,
      JSON.stringify({ allDis: z1.allDisabled, submit: z1.submit, judge: z1.judgeText, ansText: z1.hasAnswerText }),
    );
    R.ok(
      'V16A-2.7 历史选项着色 = 上次答对（正确项绿色，且不含红色错项——上次所选即正确项）',
      z1.correctOpts.length >= 1 && z1.wrongOpts.length === 0,
      JSON.stringify({ correct: z1.correctOpts, wrong: z1.wrongOpts }),
    );
    await shot(page, '02-history-correct-locked');

    /* --- 验收 34：历史已答（答错）题 --- */
    await jumpByNumber(page, 2);
    const z2 = await quizState(page);
    const h2 = z2.history;
    R.ok(
      'V16A-2.8 验收34 历史答错题：data-inherited-answer="wrong"，文案「历史记录：上次答错 · 重做可清空记录后重练」',
      h2.found === true && h2.inherited === 'wrong' && /历史记录：上次答错/.test(h2.text) && h2.hasRetrainHint === true,
      JSON.stringify(h2),
    );
    R.ok(
      'V16A-2.9 历史答错题同样锁定：选项 disabled、无「提交答案」、显示「回答错误」（红项=上次所选 + 绿项=正确答案）',
      z2.allDisabled === true && z2.submit === null && z2.judgeText === 'wrong' && z2.wrongOpts.length === 1 && z2.correctOpts.length >= 1,
      JSON.stringify({ allDis: z2.allDisabled, submit: z2.submit, judge: z2.judgeText, w: z2.wrongOpts, c: z2.correctOpts }),
    );

    /* --- 验收 35：答题卡（合并口径）+ 只看错题（合并口径） --- */
    await openSheet(page);
    let sh = await sheetInfo(page);
    R.ok(
      'V16A-2.10 验收35 答题卡统计行 = 合并口径：已答 2 · 正确 1 · 错误 1 · 未做 3（本次会话仅 0 答）',
      statsStr(sh.statsSpans) === statsStr(exp.statsSpans),
      JSON.stringify({ got: sh.statsSpans, want: exp.statsSpans }),
    );
    R.ok(
      'V16A-2.11 验收35 宫格着色与全局记录一致：5 个题号 1..5，1 绿 1 红 3 灰',
      sh.gridCount === 5 && sh.labels.join(',') === '1,2,3,4,5' && sh.green === 1 && sh.red === 1 && sh.gray === 3,
      JSON.stringify({ labels: sh.labels, g: sh.green, r: sh.red, gray: sh.gray }),
    );
    R.ok(
      'V16A-2.12 只看错题（合并口径）：右侧「错题 1 题 · 共 5 题」= 合并后红题数（本次会话 0 答也统计历史错题）',
      sh.miniText === `错题 ${exp.wrong} 题 · 共 5 题`,
      JSON.stringify({ mini: sh.miniText, wrong: exp.wrong }),
    );
    const cl1 = await clickChip(page);
    sh = await sheetInfo(page);
    R.ok(
      'V16A-2.13 开启只看错题：宫格仅历史错题原始序号「2」且为红色（原序号，非 1）',
      cl1.ok === true && sh.chipPressed === 'true' && sh.gridCount === 1 && sh.labels.join(',') === '2' && sh.red === 1 && sh.emptyText === null,
      JSON.stringify({ labels: sh.labels, red: sh.red, empty: sh.emptyText }),
    );
    await shot(page, '03-sheet-merged-onlywrong');
    await clickChip(page); // 关掉筛选
    sh = await sheetInfo(page);
    R.ok('V16A-2.14 关闭只看错题：宫格恢复 5 个题号（1 绿 1 红 3 灰）', sh.chipPressed === 'false' && sh.gridCount === 5 && sh.labels.join(',') === '1,2,3,4,5', JSON.stringify(sh.labels));
    await closeSheet(page);

    /* --- 快刷跳做已做 + 完成总结 --- */
    await jumpByNumber(page, 4); // index 3（第 4 题，未做）
    const a4 = await answerCurrent(page, 'correct');
    R.ok('V16A-2.15 第 4 题在顺序模式下答对（写作答：progress 再 +1）', a4.ok === true && a4.judge === 'correct', JSON.stringify(a4));

    const sw = await switchModeInSheet(page, 'quick');
    const tSw = await waitToast(page, /已切换为快刷模式/, 4000);
    R.ok('V16A-2.16 切「快刷」模式（Toast 已切换为快刷模式）', sw.ok === true && tSw === '已切换为快刷模式', JSON.stringify({ sw, tSw }));

    await jumpByNumber(page, 3); // index 2（第 3 题，未做）
    const q2 = await curQuiz(page);
    R.ok('V16A-2.17 跳到第 3 题（未做，快刷可作答）', q2 && q2.index === 2, JSON.stringify({ idx: q2 && q2.index }));
    const qa = await quickAnswer(page, 'correct', 350);
    R.ok('V16A-2.18 快刷点选正确项即判分（无提交按钮）', qa.ok === true, JSON.stringify(qa));

    const arrived = await waitIndex(page, 5, 3500);
    R.ok(
      'V16A-2.19 快刷答对自动跳「下一道未做」：跳过已做过的第 4 题，直接落到第 5 / 5 题',
      !!arrived && arrived.index === 5,
      JSON.stringify({ arrived, cur: await curIndex(page) }),
    );

    const qa2 = await quickAnswer(page, 'correct', 300);
    const fin = await page.waitForFunction(() => !!document.querySelector('[role="dialog"]'), undefined, { timeout: 6000 }).then(() => true).catch(() => false);
    const dlg = await dialogText(page);
    R.ok(
      'V16A-2.20 快刷在「其后无未做题」时直接弹出「本次练习完成」总结（不再往下走）',
      qa2.ok === true && fin === true && /本次练习完成/.test(dlg),
      JSON.stringify({ fin, dlg: dlg.replace(/\n/g, '|').slice(0, 120) }),
    );
    const flat = dlg.replace(/\s*\n\s*/g, ' ');
    R.ok(
      'V16A-2.21 完成总结数字仍为「本次会话」口径：总题数 5 · 已答 3 · 答对 3 · 答错 0 · 本次正确率 100%',
      /5\s*总题数/.test(flat) && /3\s*已答/.test(flat) && /3\s*答对/.test(flat) && /0\s*答错/.test(flat) && /100%/.test(flat),
      flat.slice(0, 200),
    );
    const rd = await rangeDone(page);
    R.ok(
      'V16A-2.22 完成总结新增 [data-range-done]「范围内已做 a / N 题」= 合并口径 a（5 / 5）',
      rd.found === true && /范围内已做\s*5\s*\/\s*5\s*题/.test(rd.text),
      JSON.stringify(rd),
    );
    await shot(page, '04-finish-summary-range-done');
    if ((await dialogCount(page)) > 0) await clickDialogBtn(page, '继续查看', { wait: 700 });

    const progNow = await progressRows(page, BANK);
    R.ok(
      'V16A-2.23 本轮写库只来自 3 次真实作答：章节 A 内 5 题全部 attempts>0（1 错 4 对），attempts 行数 5',
      progNow.filter((p) => p.attempts > 0).length === 5 && (await attemptRows(page, BANK)).length === 5 && progNow.filter((p) => p.lastCorrect === false).length === 1,
      JSON.stringify(progNow.map((p) => [p.key.split('::')[1], p.attempts, p.lastCorrect])),
    );
  });

  /* ================================================================ */
  /* S3 「全部已做 + 本次未新答」→ 正确率位显示 —（验收 43 / A8）           */
  /* ================================================================ */
  await R.section('S3 完成总结 — 分支（验收 43）', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_X)}&mode=seq`);
    const s0 = await setupInfo(page);
    R.ok('V16A-3.0 章节「循环总论」范围 2 题', s0.scopeCount === 2, String(s0.scopeCount));
    const start0 = await startPrimary(page);
    st.itemsX = (await sessionOne(page, start0.sid)).items.slice();
    for (let i = 0; i < 2; i++) {
      const a = await answerCurrent(page, 'correct');
      if (i === 0) {
        R.ok('V16A-3.1 第 1 题答对', a.ok === true && a.judge === 'correct', JSON.stringify({ judge: a.judge }));
        await clickBottom(page, '下一题', { wait: 760 });
      } else {
        R.ok('V16A-3.2 第 2 题答对（2 题全已做）', a.ok === true && a.judge === 'correct', JSON.stringify({ judge: a.judge }));
      }
    }
    st.sidX = start0.sid;

    // 同范围、不同签名（加 A2 题型）→ 新会话，items 全部已做、本次未作答
    await toSetup(page, BANK, `chapter=${enc(CH_X)}&type=A2&mode=seq`);
    const s1 = await setupInfo(page);
    const start1 = await startPrimary(page);
    const q1 = await curQuiz(page);
    st.sidX2 = start1.sid;
    R.ok(
      'V16A-3.3 A4 全已做：新建会话 index = 0（回到第 1 / 2 题），且为只读已答态',
      s1.scopeCount === 2 && q1 && q1.index === 0 && q1.total === 2 && start1.sid !== st.sidX,
      JSON.stringify({ sc: s1.scopeCount, idx: q1 && q1.index, total: q1 && q1.total }),
    );
    const z = await quizState(page);
    R.ok('V16A-3.4 该题（历史已答）锁定只读 + 历史提示行（上次答对）', z.history.found === true && z.history.inherited === 'correct' && z.allDisabled === true && z.submit === null, JSON.stringify({ hist: z.history, dis: z.allDisabled, submit: z.submit }));

    // 从第 1 题（只读已答）点「下一题」→ 第 2 题；末题按钮文案为「完成练习」→ 点它弹完成总结（本次已答 0）
    await clickBottom(page, '下一题', { wait: 900 });
    const qLast = await curQuiz(page);
    await clickBottom(page, '完成练习', { wait: 900 });
    const dlg = await dialogText(page);
    const flat = dlg.replace(/\s*\n\s*/g, ' ');
    R.ok('V16A-3.5 第 2 题（末题）按钮为「完成练习」→ 弹层为「本次练习完成」总结', !!qLast && qLast.index === 1 && /本次练习完成/.test(dlg), JSON.stringify({ idx: qLast && qLast.index, dlg: dlg.replace(/\n/g, '|').slice(0, 80) }));
    R.ok(
      'V16A-3.6 验收43 本次已答 0 → 正确率位显示「—」（不是 0%）',
      /—/.test(flat) && !/0%/.test(flat),
      flat.slice(0, 200),
    );
    R.ok(
      'V16A-3.7 数字卡：总题数 2 · 已答 0 · 答对 0 · 答错 0（仍为本次会话口径）',
      /2\s*总题数/.test(flat) && /0\s*已答/.test(flat) && /0\s*答对/.test(flat) && /0\s*答错/.test(flat),
      flat.slice(0, 200),
    );
    const rd = await rangeDone(page);
    R.ok('V16A-3.8 [data-range-done] 显示「范围内已做 2 / 2 题」（a = 合并口径已答）', rd.found === true && /范围内已做\s*2\s*\/\s*2\s*题/.test(rd.text), JSON.stringify(rd));
    await shot(page, '05-finish-dash');

    // 「练习已完成」页（finished 会话再进入）
    await clickDialogBtn(page, '返回首页', { wait: 1500 });
    await L.go(page, `/quiz/${st.sidX2}`, 1600);
    const body = await page.locator('body').innerText();
    const flat2 = body.replace(/\s*\n\s*/g, ' ');
    R.ok(
      'V16A-3.9 验收43「练习已完成」页：正确率位为「—」+ 总题数 2 · 答对 0 · 答错 0 + 范围内已做 2 / 2 题',
      /练习已完成/.test(body) && /—/.test(flat2) && /2\s*总题数/.test(flat2) && /0\s*答对/.test(flat2) && /0\s*答错/.test(flat2) && /范围内已做\s*2\s*\/\s*2\s*题/.test(flat2),
      flat2.slice(0, 240),
    );
    await shot(page, '06-finished-page-dash');
  });

  /* ================================================================ */
  /* S4 错题 / 收藏：可重刷（不继承全局已答）+ 作答即锁 + 写库生效（验收 38/39） */
  /* ================================================================ */
  await R.section('S4 错题练习可重刷（验收 38）', async () => {
    const progBefore = await progressRows(page, BANK);
    const wrongRows = progBefore.filter((p) => p.inWrong === true && p.mastered !== true);
    R.ok('V16A-4.0 前置：错题本有 1 题（S1 答错题）', wrongRows.length === 1, JSON.stringify(wrongRows.map((p) => [p.key, p.inWrong, p.lastCorrect])));

    await toSetup(page, BANK, 'mode=wrong');
    const s = await setupInfo(page);
    R.ok('V16A-4.1 错题练习范围 = 错题本未掌握题数（1 题）', s.scopeCount === wrongRows.length && s.modeText === '错题练习', JSON.stringify({ sc: s.scopeCount, m: s.modeText }));

    const fp0 = await dbFp(page);
    const start = await startPrimary(page);
    const fp1 = await dbFp(page);
    const q = await curQuiz(page);
    st.sidW = start.sid;
    const z = await quizState(page);
    R.ok(
      'V16A-4.2 验收38 错题练习进入：该题（全局已答过）显示未做、可作答、无历史提示行',
      q && q.mode === 'wrong' && q.index === 0 && z.history.found === false && z.submit !== null && z.anyDisabled === false,
      JSON.stringify({ mode: q && q.mode, idx: q && q.index, hist: z.history.found, submit: z.submit }),
    );
    R.ok(
      'V16A-4.3 进入错题练习只多 1 条 sessions（progress/attempts/daily 不变）',
      fp1.sessions.count === fp0.sessions.count + 1 && sameAnswersFp(fp0, fp1),
      JSON.stringify({ s: [fp0.sessions.count, fp1.sessions.count] }),
    );

    await openSheet(page);
    let sh = await sheetInfo(page);
    R.ok(
      'V16A-4.4 验收39 错题答题卡为「本次会话」口径：已答 0 · 未做 1、错题 0 题 · 共 1 题（不整入全局已答）',
      statsStr(sh.statsSpans) === statsStr(['已答 0', '正确 0', '错误 0', '未做 1']) && sh.miniText === '错题 0 题 · 共 1 题',
      JSON.stringify({ stats: sh.statsSpans, mini: sh.miniText }),
    );
    await closeSheet(page);

    const ans = await answerCurrent(page, 'correct');
    R.ok('V16A-4.5 错题练习作答当前题（答对）', ans.ok === true && ans.judge === 'correct', JSON.stringify(ans));
    const zAfter = await quizState(page);
    R.ok(
      'V16A-4.6 作答后本题立即锁定（无提交按钮、选项禁用、显示回答正确）—— 规则① 生效',
      zAfter.submit === null && zAfter.allDisabled === true && zAfter.judgeText === 'correct' && zAfter.history.found === false,
      JSON.stringify({ submit: zAfter.submit, dis: zAfter.allDisabled, hist: zAfter.history.found }),
    );
    await openSheet(page);
    sh = await sheetInfo(page);
    R.ok('V16A-4.7 答题卡计入本次作答：已答 1 · 正确 1 · 未做 0', statsStr(sh.statsSpans) === statsStr(['已答 1', '正确 1', '错误 0', '未做 0']), JSON.stringify(sh.statsSpans));
    await closeSheet(page);

    const row = (await progressRows(page, BANK)).find((p) => p.key === ans.key);
    R.ok(
      'V16A-4.8 验收38 作答照常写库：attempts 累加（2）、lastCorrect=true；答对不自动移出错题本（inWrong 仍 true）',
      !!row && row.attempts >= 2 && row.lastCorrect === true && row.inWrong === true,
      JSON.stringify({ key: ans.key, attempts: row && row.attempts, last: row && row.lastCorrect, inWrong: row && row.inWrong }),
    );
    st.wrongKey = ans.key;

    // 收藏该题（供 fav 重刷验证）
    const fav = await clickBottom(page, '收藏', { exact: true, wait: 600 });
    const t = await waitToast(page, /已收藏/, 3000);
    R.ok('V16A-4.9 收藏当前题（供收藏练习重刷验证）', fav.ok === true && /已收藏/.test(String(t || '')), JSON.stringify({ fav: fav.ok, t }));
  });

  await R.section('S4-B 收藏练习可重刷（验收 39）', async () => {
    const prog = await progressRows(page, BANK);
    const favRows = prog.filter((p) => p.favorite === true);
    await toSetup(page, BANK, 'mode=fav');
    const s = await setupInfo(page);
    R.ok('V16A-4.10 收藏练习范围 = 收藏数（1 题）', s.scopeCount === favRows.length && s.modeText === '收藏练习', JSON.stringify({ sc: s.scopeCount, m: s.modeText }));
    const fp0 = await dbFp(page);
    const start = await startPrimary(page);
    const fpStart = await dbFp(page); // 会话已建但尚未作答（写库对照基线）
    const q = await curQuiz(page);
    st.sidF = start.sid;
    const z = await quizState(page);
    R.ok(
      'V16A-4.11 验收39 收藏练习进入：可重刷（未做、可作答、无历史提示行）',
      q && q.mode === 'fav' && q.index === 0 && z.history.found === false && z.submit !== null && z.anyDisabled === false,
      JSON.stringify({ mode: q && q.mode, hist: z.history.found, submit: z.submit }),
    );
    await openSheet(page);
    let sh = await sheetInfo(page);
    R.ok('V16A-4.12 收藏答题卡 = 本次会话口径（已答 0 · 未做 1）', statsStr(sh.statsSpans) === statsStr(['已答 0', '正确 0', '错误 0', '未做 1']), JSON.stringify(sh.statsSpans));
    await closeSheet(page);
    const ans = await answerCurrent(page, 'wrong');
    const fp1 = await dbFp(page);
    R.ok(
      'V16A-4.13 收藏练习作答即锁 + 写库生效（作答后 attempts +1、progress 行数不变但内容变更、daily 变更、sessions 不变；新建会话本身只多 1 条 sessions）',
      ans.ok === true &&
        ans.judge === 'wrong' &&
        fpStart.sessions.count === fp0.sessions.count + 1 &&
        fp1.attempts.count === fpStart.attempts.count + 1 &&
        fp1.progress.count === fpStart.progress.count &&
        fp1.sessions.count === fpStart.sessions.count &&
        !sameAnswersFp(fpStart, fp1),
      JSON.stringify({ judge: ans.judge, att: [fpStart.attempts.count, fp1.attempts.count], prog: [fpStart.progress.count, fp1.progress.count], ses: [fpStart.sessions.count, fp1.sessions.count] }),
    );
  });

  /* ================================================================ */
  /* S5 模拟考隔离：不继承全局已答、放弃不写库（验收 40）                  */
  /* ================================================================ */
  await R.section('S5 模拟考隔离（验收 40）', async () => {
    const fp0 = await dbFp(page);
    await toSetup(page, BANK, 'mode=exam');
    const start = await startPrimary(page, 2400, 12000);
    const q = await curQuiz(page);
    st.sidE = start.sid;
    R.ok('V16A-5.1 进入模拟考会话（mode=exam）', start.ok === true && q && q.mode === 'exam' && q.total > 0, JSON.stringify({ mode: q && q.mode, total: q && q.total }));
    const z = await quizState(page);
    R.ok(
      'V16A-5.2 验收40 模拟考不被全局已答锁定：无历史提示行、选项可点（无 disabled）、无「提交答案」',
      z.history.found === false && z.anyDisabled === false && z.submit === null,
      JSON.stringify({ hist: z.history.found, anyDis: z.anyDisabled, submit: z.submit }),
    );
    await openSheet(page);
    const sh = await sheetInfo(page);
    R.ok(
      'V16A-5.3 模拟考答题卡为「已答 x / 未答 y」两段、无「只看错题」控件，进入时 已答 0',
      sh.statsSpans.length === 2 && /^已答 0$/.test(String(sh.statsSpans[0]).trim()) && /^未答 \d+$/.test(String(sh.statsSpans[1]).trim()) && sh.hasChip === false,
      JSON.stringify({ spans: sh.statsSpans, chip: sh.hasChip }),
    );
    R.ok('V16A-5.4 模拟考宫格无色（本次会话口径：未答一律中性/未做色）', sh.green === 0 && sh.red === 0, JSON.stringify({ g: sh.green, r: sh.red }));
    await closeSheet(page);

    const fp1 = await dbFp(page);
    R.ok('V16A-5.5 进入模拟考不写答题表（progress/attempts/daily 内容不变，仅 sessions +1）', sameAnswersFp(fp0, fp1) && fp1.sessions.count === fp0.sessions.count + 1, JSON.stringify({ s: [fp0.sessions.count, fp1.sessions.count] }));

    // 放弃考试 → 不写任何记录
    const ab = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="放弃考试"]');
      if (!b) return { ok: false, reason: 'no-btn' };
      b.click();
      return { ok: true };
    });
    await sleep(700);
    const dlg = await dialogText(page);
    await clickDialogBtn(page, '放弃考试', { wait: 1500 });
    const t = await waitToast(page, /已放弃本次模拟考/, 6000);
    const fp2 = await dbFp(page);
    R.ok(
      'V16A-5.6 验收40 放弃考试：确认弹层 + Toast，且 progress/attempts/daily 无新增行（四表内容不变）',
      ab.ok === true && /确认放弃本次考试/.test(dlg) && t === '已放弃本次模拟考，不计成绩' && sameAnswersFp(fp0, fp2),
      JSON.stringify({ ab: ab.ok, t, sa: sameAnswersFp(fp0, fp2) }),
    );
  });

  /* ================================================================ */
  /* S6 背题：不接入已答态 / 提示条追加 已做 x / N / 不写统计（验收 41 / A7） */
  /* ================================================================ */
  await R.section('S6 背题口径（验收 41）', async () => {
    const progBefore = await progressRows(page, BANK);
    const doneAll = progBefore.filter((p) => p.attempts > 0).length;

    // 章节 A（5 题全已做）→ 共享会话复用（同一 session），mode 切为 recite
    await toSetup(page, BANK, `chapter=${enc(CH_A)}&mode=recite`);
    const s = await setupInfo(page);
    R.ok('V16A-6.0 章节 A / 背题：范围 5 题、模式背题模式', s.scopeCount === 5 && s.modeText === '背题模式', JSON.stringify({ sc: s.scopeCount, m: s.modeText }));
    const start = await startPrimary(page);
    const q = await curQuiz(page);
    R.ok('V16A-6.1 进入背题会话（mode=recite；共享会话复用同一 sid）', start.ok === true && q && q.mode === 'recite' && q.sid === st.sidA, JSON.stringify({ mode: q && q.mode, sid: q && q.sid, want: st.sidA }));

    const body = await page.locator('body').innerText();
    R.ok(
      'V16A-6.2 验收41 背题提示条：文案「背题模式：直接显示答案与解析，不计入答题统计 · 已做 5 / 5 题」',
      /背题模式：直接显示答案与解析，不计入答题统计\s*·\s*已做\s*5\s*\/\s*5\s*题/.test(body.replace(/\s*\n\s*/g, ' ')),
      (body.match(/背题模式[^\n]*/) || [''])[0].slice(0, 80),
    );
    const z = await quizState(page);
    R.ok(
      'V16A-6.3 验收41 背题不接入已答态：无历史提示行、选项不可点、无对/错结论文案',
      z.history.found === false && z.allDisabled === true && z.judgeText === 'absent' && z.hasAnswerText === true,
      JSON.stringify({ hist: z.history.found, dis: z.allDisabled, judge: z.judgeText, ans: z.hasAnswerText }),
    );
    R.ok('V16A-6.4 验收41 背题不因全局记录打红叉：无红色错项（正确答案项仍为原有绿色展示）', z.wrongOpts.length === 0, JSON.stringify({ wrong: z.wrongOpts, correct: z.correctOpts }));

    await openSheet(page);
    const sh = await sheetInfo(page);
    R.ok(
      'V16A-6.5 验收41 背题答题卡：统计行「共 5 题 · 背题模式不计入统计」、宫格全中性（无红绿）',
      statsStr(sh.statsSpans) === '共 5 题 · 背题模式不计入统计' && sh.green === 0 && sh.red === 0 && sh.gridCount === 5,
      JSON.stringify({ stats: sh.statsSpans, g: sh.green, r: sh.red }),
    );
    await closeSheet(page);
    await shot(page, '07-recite-tip-done-count');

    const fp0 = await dbFp(page);
    await clickBottom(page, '下一题', { wait: 700 });
    await clickBottom(page, '上一题', { wait: 700 });
    const fp1 = await dbFp(page);
    R.ok(
      'V16A-6.6 验收41 背题翻 2 题：progress/attempts/daily 行数为 0 增量（内容逐字节不变）',
      sameAnswersFp(fp0, fp1),
      JSON.stringify({ p: [fp0.progress.count, fp1.progress.count], a: [fp0.attempts.count, fp1.attempts.count], d: [fp0.daily.count, fp1.daily.count] }),
    );
    R.info(`背题只读统计基线：全库 progress.attempts>0 = ${doneAll} 行`);
  });

  /* ================================================================ */
  /* S7 旧会话兼容（验收 45 / 边界 7）：answers 为空 + filter.chapters 缺失   */
  /* ================================================================ */
  await R.section('S7 旧会话兼容（验收 45）', async () => {
    const unkKeys = await pickKeysByChapter(page, BANK, '呼吸系统疾病 / 绪论', 2);
    R.ok('V16A-7.0 取到 2 个「从未做过」的题目 key（绪论，供旧会话 items 使用）', unkKeys.length === 2, JSON.stringify(unkKeys));

    // 直接写库注入旧会话（注释见文件头）：answers 空、mode seq、filter 无 chapters
    const items = [st.itemsA[0], st.itemsA[1], st.itemsX[0], unkKeys[0], unkKeys[1]];
    const ts = Date.now();
    const okPut = await putSession(page, {
      id: LEGACY_SID,
      bankId: BANK,
      mode: 'seq',
      filter: {},
      signature: 'qa-v16-legacy-sig',
      items,
      index: 0,
      answers: {},
      status: 'active',
      startedAt: ts,
      updatedAt: ts,
      elapsedMs: 0,
    });
    const rowInj = await sessionOne(page, LEGACY_SID);
    // 测试侧调整（v1.6 定稿轮）：先回到首页再进入旧会话，复刻真实用户路径（首页/错题本/设置页 → 会话）。
    // 原因：QuizPage 在同一路由仅换 :sessionId 参数时不卸载，其「离开页面保存题号」effect 的 cleanup 会把
    // 上一个会话渲染期的 indexRef.current（旧题号）写入新 sessionId，导致注入的 index 被改写为旧值
    // （已单独记录为潜在缺陷 P3，见 docs/QA-REPORT-v1.6.md 观察项；当前 UI 无「答题页 → 另一会话」入口，
    //   属直改 URL 才能触达的潜伏问题，与验收 45 无关）。经首页切换后 index 保持 0，断言 7.1 校验的是验收 45 语义。
    await L.go(page, '/', 900);
    await L.go(page, `/quiz/${LEGACY_SID}`, 1700);
    const q = await curQuiz(page);
    const head7 = await page.evaluate(() => {
      const t = document.body.innerText || '';
      const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
      return m ? m[0] : null;
    });
    R.ok(
      'V16A-7.1 注入的旧会话（写入 index=0）可正常打开且停在第 1 / 5 题（不被重定位、无报错）',
      okPut.ok === true && !!rowInj && rowInj.index === 0 && q && q.index === 0 && q.total === 5 && /^第 1 \/ 5 题$/.test(String(head7)),
      JSON.stringify({ idxWritten: rowInj && rowInj.index, idxDb: q && q.index, total: q && q.total, head: head7 }),
    );

    const z1 = await quizState(page);
    R.ok(
      'V16A-7.2 验收45 旧会话 answers 为空时按 progress 显示：第 1 题（有进度）→ 已答锁定 + 历史提示行（上次答对）',
      z1.history.found === true && z1.history.inherited === 'correct' && z1.allDisabled === true && z1.submit === null && z1.judgeText === 'correct',
      JSON.stringify({ hist: z1.history.text, dis: z1.allDisabled, judge: z1.judgeText }),
    );
    await jumpByNumber(page, 4);
    const z2 = await quizState(page);
    R.ok(
      'V16A-7.3 无 progress 的题保持未做（可作答、无历史提示行）；页面无 NaN',
      z2.history.found === false && z2.submit !== null && !/NaN/.test(z2.body),
      JSON.stringify({ hist: z2.history.found, submit: z2.submit, nan: /NaN/.test(z2.body) }),
    );
    await openSheet(page);
    const sh = await sheetInfo(page);
    R.ok(
      'V16A-7.4 旧会话答题卡统计与宫格同样按合并口径（已答 3 · 正确 ? 错误 ? · 未做 2；宫格 5 格）',
      sh.gridCount === 5 && sh.gray === 2 && sh.green + sh.red === 3 && /已答 3/.test(String(sh.statsSpans[0])),
      JSON.stringify({ spans: sh.statsSpans, g: sh.green, r: sh.red, gray: sh.gray }),
    );
    await closeSheet(page);
    await shot(page, '08-legacy-session');
  });

  /* ================================================================ */
  /* S8 重做 → 重新进入全新（验收 44 后半）                               */
  /* ================================================================ */
  await R.section('S8 重做后重新进入（验收 44）', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_A)}&mode=seq`);
    await waitRedoState(page, false, 4000);
    const cr = await clickRedo(page, 450);
    const dlg = await redoDialog(page);
    const r = await clickDialogBtn(page, '清空并重做', { wait: 700 });
    const toast = await waitToast(page, /已清空 5 题的答题记录/, 9000);
    R.ok(
      'V16A-8.1 对章节 A（5 题）重做：确认弹层 + Toast「已清空 5 题的答题记录」',
      cr.ok === true && /清空并重做/.test(dlg.text) && r.ok === true && toast === '已清空 5 题的答题记录',
      JSON.stringify({ cr: cr.ok, toast }),
    );
    const prog = await progressRows(page, BANK);
    const aKeys = new Set(st.itemsA);
    R.ok(
      'V16A-8.2 重做后章节 A 的 5 条 progress 全部清空（其它题不受影响）',
      prog.filter((p) => aKeys.has(p.key) && p.attempts > 0).length === 0,
      JSON.stringify({ left: prog.filter((p) => aKeys.has(p.key)).map((p) => [p.key, p.attempts]) }),
    );

    const start = await startPrimary(page);
    const q = await curQuiz(page);
    const z = await quizState(page);
    R.ok(
      'V16A-8.3 验收44 重做后再进入：全新会话（第 1 / 5 题，A4 首题定位 0）、无历史提示行、可作答',
      start.ok === true && q && q.index === 0 && q.total === 5 && z.history.found === false && z.submit !== null && z.anyDisabled === false,
      JSON.stringify({ idx: q && q.index, hist: z.history.found, submit: z.submit, anyDis: z.anyDisabled }),
    );
    st.sidA2 = start.sid;
    await shot(page, '09-after-redo-fresh');
  });

  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V16A-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V16A-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V16A-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v16-sync.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_24_v16_sync FATAL', e);
  process.exit(2);
});
