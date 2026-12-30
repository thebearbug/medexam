/**
 * QA v1.4 / qa_20_shared_progress.cjs —— 变更 A：共享刷题进度（PRD v1.4 §6 验收 1–12）
 * 依据：docs/PRD-v1.4-共享刷题进度与只看错题.md §2/§6；docs/ARCH-v1.4-...md §2
 *   - G 组（seq/random/recite/quick/chapter/type，无 source）共享同一会话：同 key（bankId + chapters 集合 + types 集合）
 *   - 复用：items 不动（随机不重洗）、index/answers 保留，只写 mode/signature/updatedAt
 *   - finished 不复用；wrong/fav/exam 独立；旧签名会话语义匹配兼容；自动备份恢复后仍可复用
 * 环境：preview http://localhost:4173（v1.4 构建 index-PTIJ9RJm.js），独立 profile e2e/.qa-v14-shared。
 * 只读验收：不改业务代码；截图 qa-v14-03..05。
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v14-shared');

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
  sheetNumbers,
  sheetSwitchInfo,
  redoBtnInfo,
  waitRedoState,
  clickRedo,
  redoDialog,
  setupInfo,
  sessionsAll,
  sessionOne,
  progressRows,
  attemptRows,
  dailyRows,
  allCounts,
  waitIndex,
  clickMenuRow,
  autoBrief,
  autoPayload,
  setVisibility,
  backToForeground,
  clickRestoreItem,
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
const CH_LEG = '泌尿系统疾病 / 遗传性肾病'; // 3 题 A2（旧签名兼容用）

const shot = async (page, name) => {
  await sleep(250);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v14-${name}.png`) });
};

async function toSetup(page, qs, wait = 1300) {
  await L.go(page, `/practice/${BANK}${qs ? `?${qs}` : ''}`, wait);
}

/** 等 hash 变为 #/quiz/<sid>，返回 sid 或 null */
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

/** 点「继续上次：第 x / N 题」按钮，返回进入的 sid */
async function clickContinueLast(page, wait = 1700) {
  const r = await page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => /^继续上次：/.test((x.innerText || '').trim()));
    if (!b) return { ok: false, reason: 'no-continue-last' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true, text: (b.innerText || '').trim() };
  });
  await sleep(wait);
  const sid = await waitQuizSid(page);
  return { ...r, sid };
}

/** 顺序/随机/背题/题型 的常规作答（点选 → 提交答案） */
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

/** 答题卡跳到第 n 题（1 基） */
async function jumpBySheet(page, n) {
  await openSheet(page);
  const r = await page.evaluate((num) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const grid = d.querySelector('div.grid.grid-cols-5');
    if (!grid) return { ok: false, reason: 'no-grid' };
    const btn = [...grid.children].find((b) => (b.textContent || '').trim() === String(num));
    if (!btn) return { ok: false, reason: 'no-item' };
    btn.click();
    return { ok: true };
  }, n);
  await sleep(650);
  return r;
}

/** 应答卡题号着色统计 */
async function numStat(page) {
  const nums = await sheetNumbers(page);
  const items = (nums && nums.items) || [];
  return {
    count: items.length,
    green: items.filter((i) => /green/.test(i.cls)).length,
    red: items.filter((i) => /red/.test(i.cls)).length,
    neutral: items.filter((i) => !/green|red/.test(i.cls)).length,
    labels: items.map((i) => i.n),
    cur: items.filter((i) => i.current).map((i) => i.n),
  };
}

/** 点重做并确认（返回 Toast 文本） */
async function doRedo(page, expectRe) {
  await waitRedoState(page, false, 3500);
  const c = await clickRedo(page, 400);
  if (!c.ok) return { ok: false, reason: 'redo-click-' + c.reason };
  const cc = await clickDialogBtn(page, '清空并重做', { wait: 380 });
  const toast = await waitToast(page, expectRe || /已清空 \d+ 题的答题记录/, 5000);
  return { ok: cc.ok === true, toast };
}

/** 读某章节的题目 key 列表（用于构造旧签名会话） */
async function chapterKeys(page, chapterName) {
  return page.evaluate(
    (ch) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('questions', 'readonly');
          const out = [];
          const c = tx.objectStore('questions').openCursor();
          c.onsuccess = () => {
            const cur = c.result;
            if (!cur) {
              db.close();
              res(out.sort((a, b) => String(a.no).localeCompare(String(b.no), undefined, { numeric: true })));
              return;
            }
            const q = cur.value;
            if (q && q.bankId === 'builtin-neike' && Array.isArray(q.chapter) && q.chapter.join(' / ') === ch) out.push(q.key);
            cur.continue();
          };
          c.onerror = () => rej(c.error);
        };
      }),
    chapterName,
  );
}

/** 直插一条会话（旧签名兼容用例） */
async function putSession(page, row) {
  return page.evaluate(
    (s) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').put(s);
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

/** 当前最新 active 且有题目的会话 id（与首页 getLatestResumable 一致：listActiveSessions 按 updatedAt 倒序） */
async function latestResumable(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('sessions', 'readonly');
          const g = tx.objectStore('sessions').getAll();
          g.onsuccess = () => {
            db.close();
            const rows = (g.result || [])
              .filter((s) => s.status === 'active' && Array.isArray(s.items) && s.items.length > 0)
              .sort((a, b) => b.updatedAt - a.updatedAt);
            const s = rows[0];
            res(s ? { id: s.id, mode: s.mode, index: s.index, total: s.items.length, bankId: s.bankId } : null);
          };
          g.onerror = () => rej(g.error);
        };
      }),
  );
}

const sessCount = (c) => ({ attempts: c.attempts, progress: c.progress, daily: c.daily, sessions: c.sessions });
const sameC = (a, b) => JSON.stringify(sessCount(a)) === JSON.stringify(sessCount(b));

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_20_shared_progress');
  const st = {};
  const T = Date.now();

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/');
  await L.waitText(page, /今日已答/, 20000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);
  R.ok('V14S-0 被测构建为当前构建 dist（v1.7：index-B3_VKqAn.js）[v1.4 阶段为 index-PTIJ9RJm.js，构建升级仅换构建标识，不涉产品行为]', JSON.stringify(distInfo).includes('index-B3_VKqAn.js'), JSON.stringify(distInfo));

  /* ================================================================ */
  /* S1 顺序做 3 题（index=3）→ 切快刷继续同一会话                       */
  /* ================================================================ */
  await R.section('S1 seq 3题 → quick 共享', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    let s = await setupInfo(page);
    R.ok('V14S-1.1 章节 A / 顺序：范围 5 题、无「继续上次」、主按钮为「开始练习」', s.scopeCount === 5 && s.hasContinue === false && s.modeText === '顺序练习', JSON.stringify({ sc: s.scopeCount, c: s.hasContinue, m: s.modeText }));
    R.ok('V14S-1.2 初始 body 无「继续上次：」', !/继续上次：/.test(s.text));

    const start = await clickPrimaryStart(page);
    R.ok('V14S-1.3 点「开始练习」进入新会话（mode=seq、index=0、共 5 题）', start.ok === true && start.text === '开始练习' && !!start.sid, JSON.stringify(start));
    let q = await curQuiz(page);
    st.gsid = q.sid;
    R.ok('V14S-1.4 会话 mode=seq、index=0、total=5', q.mode === 'seq' && q.index === 0 && q.total === 5, JSON.stringify({ sid: q.sid, mode: q.mode, idx: q.index, total: q.total }));
    const row0 = await sessionOne(page, st.gsid);
    st.itemsA = row0.items.slice();
    st.sigShared = row0.signature;

    const a1 = await answerSubmit(page, 'correct');
    R.ok('V14S-1.5 第 1 题答对（seq 提交）', a1.ok === true && a1.judge === 'correct', JSON.stringify(a1));
    await clickBottom(page, '下一题', { wait: 750 });
    const a2 = await answerSubmit(page, 'correct');
    R.ok('V14S-1.6 第 2 题答对', a2.ok === true && a2.judge === 'correct', JSON.stringify(a2));
    await clickBottom(page, '下一题', { wait: 750 });
    const a3 = await answerSubmit(page, 'correct');
    R.ok('V14S-1.7 第 3 题答对', a3.ok === true && a3.judge === 'correct', JSON.stringify(a3));
    await clickBottom(page, '下一题', { wait: 750 });
    const idx4 = await waitIndex(page, 4, 3000);
    R.ok('V14S-1.8 点「下一题」进入第 4 题（index=3）', !!idx4 && idx4.index === 4, JSON.stringify(idx4));

    const row1 = await sessionOne(page, st.gsid);
    R.ok('V14S-1.9 DB：sessions.index=3、answers=3 题、mode=seq', row1.index === 3 && Object.keys(row1.answers).length === 3 && row1.mode === 'seq', JSON.stringify({ idx: row1.index, ans: Object.keys(row1.answers).length, mode: row1.mode }));
    const atts1 = await attemptRows(page, BANK);
    const prog1 = await progressRows(page, BANK);
    const c1 = await allCounts(page);
    R.ok('V14S-1.10 DB：attempts=3、progress(attempts>0)=3、sessions=1、daily=1 行 3 次', atts1.length === 3 && prog1.filter((p) => (p.attempts || 0) > 0).length === 3 && c1.sessions === 1 && (await dailyRows(page))[0].attempts === 3, JSON.stringify(sessCount(c1)));

    // 选「快刷」进入
    await toSetup(page, `chapter=${enc(CH_A)}&mode=quick`);
    s = await setupInfo(page);
    R.ok('V14S-1.11 设置页切「快刷」：显示「继续上次：第 4 / 5 题」+ 主按钮「继续练习」+ 已做 3 · 未做 2', s.modeText === '快刷模式' && s.hasContinue === true && s.continueIndex === 4 && s.continueTotal === 5 && s.doneCount === 3 && s.undoneCount === 2, JSON.stringify({ m: s.modeText, c: s.continueText, d: s.doneCount, u: s.undoneCount }));
    await shot(page, '03-shared-setup-quick-continue');

    const before = await allCounts(page);
    const enter = await clickPrimaryStart(page);
    R.ok('V14S-1.12 点「继续练习」进入同一 session.id', enter.ok === true && enter.text === '继续练习' && enter.sid === st.gsid, JSON.stringify({ got: enter.sid, want: st.gsid }));
    q = await curQuiz(page);
    R.ok('V14S-1.13 进入后 mode=quick、index=3、items 未重排（全等）', q.mode === 'quick' && q.index === 3 && q.total === 5, JSON.stringify({ mode: q.mode, idx: q.index, total: q.total }));
    let rowQ = await sessionOne(page, st.gsid);
    R.ok('V14S-1.14 进入后 DB：sessions.mode=quick、items 全等、index/answers/filter 不变', rowQ.mode === 'quick' && JSON.stringify(rowQ.items) === JSON.stringify(st.itemsA) && rowQ.index === 3 && Object.keys(rowQ.answers).length === 3, JSON.stringify({ mode: rowQ.mode, idx: rowQ.index, ans: Object.keys(rowQ.answers).length }));
    R.ok('V14S-1.15 v1.4 归一签名：quick 与 seq 同一签名（不随 mode 变）', rowQ.signature === st.sigShared, JSON.stringify({ seq: st.sigShared, quick: rowQ.signature }));
    R.ok('V14S-1.16 复用进入不写统计：attempts/progress/daily/sessions 四表行数不变', sameC(before, await allCounts(page)), JSON.stringify({ before: sessCount(before), after: sessCount(await allCounts(page)) }));

    // 答题卡：已答 3 题状态保留
    await openSheet(page);
    const ns = await numStat(page);
    const shTxt = (await dialogText(page)).replace(/\n+/g, '|');
    R.ok('V14S-1.17 答题卡保留已答 3 题（5 个题号中 3 绿）且统计行=已答 3', ns.count === 5 && ns.green === 3 && /已答\s*3/.test(shTxt), JSON.stringify({ ns, shTxt: shTxt.slice(0, 90) }));
    await closeSheet(page);

    // 第 4 题：快刷单选点选即判分（一次点击），答对后 0.6s 自动下一题
    q = await curQuiz(page);
    const right = ['A', 'B', 'C', 'D', 'E'].find((l) => String(q.answer).includes(l));
    const t0 = Date.now();
    const clk = await clickOption(page, right);
    await sleep(140);
    const opts = await optStates(page);
    const midHeader = await quizHeader(page);
    R.ok('V14S-1.18 第 4 题一次点击即按快刷判分（正确项绿 + 回答正确…）', clk.ok === true && (opts.find((o) => o.letter === right) || {}).st === 'correct' && midHeader.hasCorrectSoon === true, JSON.stringify({ st: (opts.find((o) => o.letter === right) || {}).st, soon: midHeader.hasCorrectSoon }));
    const arrived = await waitIndex(page, 5, 3500);
    const dt = Date.now() - t0;
    R.ok('V14S-1.19 答对后约 0.6s 自动进入第 5 题（400–1200ms）', !!arrived && dt >= 400 && dt <= 1200, `dt=${dt}ms arrived=${JSON.stringify(arrived)}`);
    const attsQ = await attemptRows(page, BANK);
    const lastAtt = attsQ[attsQ.length - 1];
    rowQ = await sessionOne(page, st.gsid);
    R.ok('V14S-1.20 第 4 题作答写入 1 条 attempts（mode=quick, correct=true），会话 index=4、answers=4', attsQ.length === 4 && lastAtt.mode === 'quick' && lastAtt.correct === true && rowQ.index === 4 && Object.keys(rowQ.answers).length === 4, JSON.stringify({ n: attsQ.length, mode: lastAtt.mode, idx: rowQ.index, ans: Object.keys(rowQ.answers).length }));
  });

  /* ================================================================ */
  /* S2 随机：复用同一会话、items 不重洗                                  */
  /* ================================================================ */
  await R.section('S2 随机不重洗', async () => {
    const rowBefore = await sessionOne(page, st.gsid);
    st.itemsAfterS1 = rowBefore.items.slice();
    const before = await allCounts(page);
    await toSetup(page, `chapter=${enc(CH_A)}&mode=random`);
    const s = await setupInfo(page);
    R.ok('V14S-2.1 设置页切「随机」：继续上次：第 5 / 5 题 + 模式随机练习', s.modeText === '随机练习' && s.hasContinue === true && s.continueIndex === 5 && s.continueTotal === 5, JSON.stringify({ m: s.modeText, c: s.continueText }));
    R.ok('V14S-2.2 MODE_DESC.random 新文案含「接着该进度继续」与「如需重新洗牌请先「重做」」', /接着该进度继续/.test(s.text) && /如需重新洗牌请先「重做」/.test(s.text), (s.text.match(/在所选范围内随机出题[^\n]*/) || [''])[0].slice(0, 80));

    const enter = await clickPrimaryStart(page);
    R.ok('V14S-2.3 点「继续练习」仍是同一 session.id（未新建）', enter.ok === true && enter.sid === st.gsid, JSON.stringify({ got: enter.sid, want: st.gsid }));
    const q = await curQuiz(page);
    const rowR = await sessionOne(page, st.gsid);
    R.ok('V14S-2.4 随机进入：同一会话、items 顺序完全不变（未重洗）、index=4、answers=4、mode=random', q.mode === 'random' && JSON.stringify(rowR.items) === JSON.stringify(st.itemsA) && rowR.index === 4 && Object.keys(rowR.answers).length === 4, JSON.stringify({ mode: rowR.mode, idx: rowR.index, sameItems: JSON.stringify(rowR.items) === JSON.stringify(st.itemsA) }));
    R.ok('V14S-2.5 随机复用后签名仍为归一值（与 seq 同签名）、四表行数不变', rowR.signature === st.sigShared && sameC(before, await allCounts(page)), JSON.stringify({ sig: rowR.signature, cs: sessCount(await allCounts(page)) }));
    await shot(page, '05-shared-random-same-session');
  });

  /* ================================================================ */
  /* S3 背题：复用同一会话；背题推进 index；切回顺序继续                  */
  /* ================================================================ */
  await R.section('S3 背题与切回顺序', async () => {
    const before = await allCounts(page);
    await toSetup(page, `chapter=${enc(CH_A)}&mode=recite`);
    const s0 = await setupInfo(page);
    R.ok('V14S-3.1 设置页切「背题」：模式背题模式 + 继续上次：第 5 / 5 题', s0.modeText === '背题模式' && s0.hasContinue === true && s0.continueIndex === 5, JSON.stringify({ m: s0.modeText, c: s0.continueText }));
    const enter = await clickPrimaryStart(page);
    R.ok('V14S-3.2 背题进入同一会话（同 sid）', enter.ok === true && enter.sid === st.gsid, JSON.stringify({ got: enter.sid }));
    const q = await curQuiz(page);
    const body = await page.locator('body').innerText();
    const hdr = await quizHeader(page);
    R.ok('V14S-3.3 背题：第 5 / 5 题 · 背题模式，立即显示「正确答案：X」+ 解析 + 不计统计提示', hdr.raw === '第 5 / 5 题 · 背题模式' && hdr.hasAnswerText === true && hdr.hasExplain === true && hdr.hasReciteTip === true && new RegExp('正确答案：' + q.answer).test(body), JSON.stringify({ raw: hdr.raw, ans: hdr.hasAnswerText, exp: hdr.hasExplain, tip: hdr.hasReciteTip }));
    const opts = await optStates(page);
    R.ok('V14S-3.4 背题：选项全部禁用且无「提交答案」', opts.length > 0 && opts.every((o) => o.disabled) && (await submitBtn(page)) === null, JSON.stringify(opts.map((o) => o.letter + (o.disabled ? 'd' : ''))));
    const rowT = await sessionOne(page, st.gsid);
    R.ok('V14S-3.5 背题不写答案不写统计：mode=recite、answers 仍 4、attempts 仍 4、四表行数不变', rowT.mode === 'recite' && Object.keys(rowT.answers).length === 4 && (await attemptRows(page, BANK)).length === 4 && sameC(before, await allCounts(page)), JSON.stringify({ mode: rowT.mode, ans: Object.keys(rowT.answers).length, cs: sessCount(await allCounts(page)) }));
    await shot(page, '04-shared-recite');

    // 背题下 上一题 → index 前进/后退照常写回
    const p1 = await clickBottom(page, '上一题', { wait: 650 });
    const rowB = await sessionOne(page, st.gsid);
    R.ok('V14S-3.6 背题点「上一题」→ index 3（第 4 题），DB index 已推进', p1.ok === true && rowB.index === 3 && (await waitIndex(page, 4, 2000)) !== null, JSON.stringify({ idx: rowB.index }));
    const n1 = await clickBottom(page, '下一题', { wait: 650 });
    const rowC = await sessionOne(page, st.gsid);
    R.ok('V14S-3.7 背题点「下一题」→ index 4（第 5 题）', n1.ok === true && rowC.index === 4, JSON.stringify({ idx: rowC.index }));
    const p2 = await clickBottom(page, '上一题', { wait: 650 });
    const rowD = await sessionOne(page, st.gsid);
    R.ok('V14S-3.8 再点「上一题」→ index 3（供切回顺序续做）', p2.ok === true && rowD.index === 3, JSON.stringify({ idx: rowD.index }));

    // 切回顺序：设置页 ?mode=seq
    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    const s1 = await setupInfo(page);
    R.ok('V14S-3.9 设置页切回顺序：继续上次：第 4 / 5 题（跟着背题推进后的 index）', s1.modeText === '顺序练习' && s1.hasContinue === true && s1.continueIndex === 4 && s1.continueTotal === 5, JSON.stringify({ c: s1.continueText }));
    const enterS = await clickPrimaryStart(page);
    R.ok('V14S-3.10 顺序继续同一会话（同 sid）', enterS.ok === true && enterS.sid === st.gsid, JSON.stringify({ got: enterS.sid }));
    const qS = await curQuiz(page);
    const hdrS = await quizHeader(page);
    R.ok('V14S-3.11 回到顺序：第 4 / 5 题 · 顺序练习，无背题答案/提示（当前题已判定，按已判定显示）', qS.mode === 'seq' && qS.index === 3 && hdrS.raw === '第 4 / 5 题 · 顺序练习' && hdrS.hasReciteTip === false, JSON.stringify({ raw: hdrS.raw, mode: qS.mode, idx: qS.index }));
    await openSheet(page);
    const ns = await numStat(page);
    await closeSheet(page);
    R.ok('V14S-3.12 前 3 题已答状态保留（答题卡 5 题号中 ≥3 绿，且第 4 题亦为已判定）', ns.count === 5 && ns.green === 4, JSON.stringify(ns));
    const rowS = await sessionOne(page, st.gsid);
    R.ok('V14S-3.13 切回顺序后 DB：mode=seq、signature 仍为归一值、index=3、answers=4', rowS.mode === 'seq' && rowS.signature === st.sigShared && rowS.index === 3 && Object.keys(rowS.answers).length === 4, JSON.stringify({ mode: rowS.mode, idx: rowS.index, sig: rowS.signature }));

    // 收藏第 4 题（为 fav 独立会话准备）
    const favR = await clickBottom(page, '收藏', { exact: true, wait: 600 });
    const favToast = await waitToast(page, /已收藏/, 2500);
    const progFav = (await progressRows(page, BANK)).find((p) => p.key === qS.key);
    R.ok('V14S-3.14 收藏第 4 题成功（progress.favorite=1，供 fav 模式用）', favR.ok === true && /已收藏/.test(String(favToast || '')) && !!progFav && progFav.favorite === true, JSON.stringify({ t: favToast, fav: progFav && progFav.favorite }));
    st.favKey = qS.key;
  });

  /* ================================================================ */
  /* S4 题型练习：A1 与 顺序+A1 共享；A2 不共享                          */
  /* ================================================================ */
  await R.section('S4 题型共享', async () => {
    await toSetup(page, 'type=A1&mode=type');
    let s = await setupInfo(page);
    R.ok('V14S-4.1 题型练习(A1)：模式题型练习、范围=A1 题量（>500）、无继续上次', s.modeText === '题型练习' && s.scopeCount > 500 && s.hasContinue === false, JSON.stringify({ m: s.modeText, sc: s.scopeCount, c: s.hasContinue }));
    const startT = await clickPrimaryStart(page);
    R.ok('V14S-4.2 开始题型练习 → 新会话（≠ 共享章节会话 gsid），mode=type、index=0', startT.ok === true && !!startT.sid && startT.sid !== st.gsid, JSON.stringify({ sid: startT.sid }));
    st.sidT = startT.sid;
    let q = await curQuiz(page);
    R.ok('V14S-4.3 会话 mode=type、index=0，当前题为 A1', q.mode === 'type' && q.index === 0 && q.type === 'A1', JSON.stringify({ mode: q.mode, type: q.type }));
    const a1 = await answerSubmit(page, 'correct');
    await clickBottom(page, '下一题', { wait: 750 });
    const a2 = await answerSubmit(page, 'correct');
    await clickBottom(page, '下一题', { wait: 750 });
    await waitIndex(page, 3, 3000);
    R.ok('V14S-4.4 题型练习做 2 题答对（index=2）', a1.ok === true && a1.judge === 'correct' && a2.ok === true && a2.judge === 'correct', JSON.stringify({ a1: a1.judge, a2: a2.judge }));
    const rowT = await sessionOne(page, st.sidT);
    st.sigA1 = rowT.signature;
    st.itemsT = rowT.items.slice(0, 12);
    R.ok('V14S-4.5 DB：题型 session index=2、answers=2、mode=type', rowT.index === 2 && Object.keys(rowT.answers).length === 2 && rowT.mode === 'type', JSON.stringify({ idx: rowT.index, ans: Object.keys(rowT.answers).length }));

    await toSetup(page, 'type=A1&mode=seq');
    s = await setupInfo(page);
    R.ok('V14S-4.6 切「顺序 + 只勾 A1」：继续上次：第 3 / N 题（共享同一 key）', s.modeText === '顺序练习' && s.hasContinue === true && s.continueIndex === 3 && s.continueTotal === rowT.items.length, JSON.stringify({ c: s.continueText, total: s.continueTotal }));
    const enterT = await clickPrimaryStart(page);
    R.ok('V14S-4.7 进入同一题型会话（同 sid）、mode=seq、index=2、items 相同', enterT.ok === true && enterT.sid === st.sidT, JSON.stringify({ got: enterT.sid }));
    const rowT2 = await sessionOne(page, st.sidT);
    R.ok('V14S-4.8 共享后：mode=seq、index=2、answers=2、signature 仍为 A1 归一签名（与 type 同）', rowT2.mode === 'seq' && rowT2.index === 2 && Object.keys(rowT2.answers).length === 2 && rowT2.signature === st.sigA1 && JSON.stringify(rowT2.items.slice(0, 12)) === JSON.stringify(st.itemsT), JSON.stringify({ mode: rowT2.mode, sig: rowT2.signature }));

    await toSetup(page, 'type=A2&mode=seq');
    s = await setupInfo(page);
    R.ok('V14S-4.9 改选 A2：无「继续上次」（key 不同）、主按钮为「开始练习」', s.hasContinue === false && s.modeText === '顺序练习' && s.scopeCount > 0, JSON.stringify({ c: s.hasContinue, sc: s.scopeCount }));
    const startA2 = await clickPrimaryStart(page);
    R.ok('V14S-4.10 开始 A2 练习 → 新会话（≠ A1 会话、≠ gsid）', startA2.ok === true && !!startA2.sid && startA2.sid !== st.sidT && startA2.sid !== st.gsid, JSON.stringify({ sid: startA2.sid }));
    st.sidA2 = startA2.sid;
    const qA2 = await curQuiz(page);
    const rowA2 = await sessionOne(page, st.sidA2);
    R.ok('V14S-4.11 A2 会话 index=0、items 为 A2 题（与 A1 会话 items 不同、当前题 type=A2）', qA2.mode === 'seq' && qA2.index === 0 && qA2.type === 'A2' && JSON.stringify(rowA2.items.slice(0, 12)) !== JSON.stringify(st.itemsT), JSON.stringify({ type: qA2.type, idx: qA2.index }));
    const rowT3 = await sessionOne(page, st.sidT);
    R.ok('V14S-4.12 A1 会话未受影响（仍 active、index=2、answers=2、mode=seq）', rowT3 && rowT3.status === 'active' && rowT3.index === 2 && Object.keys(rowT3.answers).length === 2 && rowT3.mode === 'seq', JSON.stringify(rowT3 && { st: rowT3.status, idx: rowT3.index }));
  });

  /* ================================================================ */
  /* S5 章节练习共享；顺序无筛选不共享                                   */
  /* ================================================================ */
  await R.section('S5 章节共享与无筛选隔离', async () => {
    await toSetup(page, `chapter=${enc(CH_B)}&mode=chapter`);
    let s = await setupInfo(page);
    R.ok('V14S-5.1 章节练习（绪论/2题）：模式章节练习、范围 2 题、无继续上次', s.modeText === '章节练习' && s.scopeCount === 2 && s.hasContinue === false, JSON.stringify({ m: s.modeText, sc: s.scopeCount, c: s.hasContinue }));
    const startC = await clickPrimaryStart(page);
    R.ok('V14S-5.2 开始章节练习 → 新会话 sidC（≠ gsid/sidT/sidA2）、mode=chapter', startC.ok === true && !!startC.sid && ![st.gsid, st.sidT, st.sidA2].includes(startC.sid), JSON.stringify({ sid: startC.sid }));
    st.sidC = startC.sid;
    let q = await curQuiz(page);
    R.ok('V14S-5.3 章节会话 mode=chapter；本范围 2 题均已在 S4 的 A1 会话做过 → A4「全部已做」→ index=0', q.mode === 'chapter' && q.index === 0, JSON.stringify({ mode: q.mode, idx: q.index }));

    /* v1.6：G 组合并全局已答态（A1 规则②）→ 本章节会话第 1 题为历史记录（S4 的「A1 题型」会话已答对）→ 锁定只读 */
    const histC = await page.evaluate(() => {
      const p = document.querySelector('p[data-answer-source="history"]');
      const m = document.querySelector('main');
      return {
        p: p ? { txt: (p.innerText || '').replace(/\s+/g, ' ').trim(), inh: p.getAttribute('data-inherited-answer') } : null,
        m: m ? { merge: m.getAttribute('data-merge-global'), st: m.getAttribute('data-answer-status') } : null,
      };
    });
    const optsC = await optStates(page);
    const subC = await submitBtn(page);
    const attBefore = (await attemptRows(page, BANK)).length;
    const forceC = await clickOption(page, 'A'); // 强点历史已答选项
    await sleep(450);
    const rowC1 = await sessionOne(page, st.sidC);
    const attAfter = (await attemptRows(page, BANK)).length;
    R.ok(
      'V14S-5.4 v1.6 验收34 章节会话第 1 题 = 历史记录：出现 <p data-answer-source="history" data-inherited-answer="correct"> + main[data-merge-global="1"][data-answer-status="correct"]、选项全禁用、无「提交答案」；强点选项无效、不写 answers / 不产生新 attempt',
      !!histC.p && /历史记录：上次答对/.test(histC.p.txt) && histC.p.inh === 'correct' &&
        !!histC.m && histC.m.merge === '1' && histC.m.st === 'correct' &&
        optsC.length > 0 && optsC.every((o) => o.disabled) && subC === null &&
        !!rowC1 && Object.keys(rowC1.answers).length === 0 && rowC1.index === 0 &&
        attAfter === attBefore && forceC && forceC.ok === false,
      JSON.stringify({ hist: histC, opts: optsC.map((o) => o.letter + (o.disabled ? 'd' : '')), submit: subC, ans: rowC1 && Object.keys(rowC1.answers).length, att: [attBefore, attAfter], force: forceC }),
    );
    await clickBottom(page, '下一题', { wait: 750 });
    R.ok('V14S-5.5 点「下一题」→ 第 2 / 2 题（index=1，同样为历史记录只读）；会话 answers 仍为 0（v1.6 不再写入历史已答题）', (await curQuiz(page)).index === 1 && Object.keys((await sessionOne(page, st.sidC)).answers).length === 0, JSON.stringify({ idx: (await curQuiz(page)).index, ans: Object.keys((await sessionOne(page, st.sidC)).answers).length }));
    const rowCc = await sessionOne(page, st.sidC);
    st.itemsC = rowCc.items.slice();

    await toSetup(page, `chapter=${enc(CH_B)}&mode=seq`);
    s = await setupInfo(page);
    R.ok('V14S-5.6 「顺序 + 同一章节」：继续上次：第 2 / 2 题（与章节练习共享）', s.modeText === '顺序练习' && s.hasContinue === true && s.continueIndex === 2 && s.continueTotal === 2, JSON.stringify({ c: s.continueText }));
    const enterC = await clickPrimaryStart(page);
    R.ok('V14S-5.7 进入同一章节会话（同 sidC）、mode=seq、items/index/answers 不变', enterC.ok === true && enterC.sid === st.sidC, JSON.stringify({ got: enterC.sid }));
    const rowCs = await sessionOne(page, st.sidC);
    R.ok('V14S-5.8 章节会话切 seq 后：mode=seq、index=1、answers=0（未新写答案）、items 全等、签名归一相同', rowCs.mode === 'seq' && rowCs.index === 1 && Object.keys(rowCs.answers).length === 0 && JSON.stringify(rowCs.items) === JSON.stringify(st.itemsC) && rowCs.signature === rowCc.signature, JSON.stringify({ mode: rowCs.mode, sig: rowCs.signature, ans: Object.keys(rowCs.answers).length }));

    // 顺序无筛选（整库）不共享
    await toSetup(page, 'mode=seq');
    s = await setupInfo(page);
    R.ok('V14S-5.9 顺序无筛选（整库 8678 题）：无「继续上次」（与章节/题型会话不同 key）', s.scopeCount === 8678 && s.hasContinue === false && s.modeText === '顺序练习', JSON.stringify({ sc: s.scopeCount, c: s.hasContinue }));
    const startAll = await clickPrimaryStart(page, 2600);
    R.ok('V14S-5.10 整库顺序 → 新会话（≠ 所有已有共享会话）', startAll.ok === true && !!startAll.sid && ![st.gsid, st.sidT, st.sidA2, st.sidC].includes(startAll.sid), JSON.stringify({ sid: startAll.sid }));
    st.sidAll = startAll.sid;
    const qAll = await curQuiz(page);
    // v1.6 A4：整库顺序 items[0..1] = `呼吸系统疾病 / 绪论` 的 2 题（已在 S4 的 A1 会话做对），
    // items[2] = 呼吸总论首题（未做）→ 新建会话 index = 2（数据口径：chapterOrder 首章 = 绪论，共 2 题）。
    R.ok('V14S-5.11 整库顺序会话：total=8678、index=2（A4 首道未做：绪论 2 题已做 → 第 3 题为首道未做）、mode=seq', qAll.total === 8678 && qAll.index === 2 && qAll.mode === 'seq', JSON.stringify({ total: qAll.total, idx: qAll.index }));
    // 答错 1 题（为 wrong 模式准备错题数据）——当前题（index=2）是首道未做题，可作答
    const aw = await answerSubmit(page, 'wrong');
    R.ok('V14S-5.12 整库顺序首道未做题（index=2）答错（progress 进入错题本，供 wrong 模式用）', aw.ok === true && aw.judge === 'wrong', JSON.stringify(aw));
    st.wrongKey = aw.key;
    // 顺序模式判分后不自动跳题：手动下一题，使整库会话 index 推进到 3（后续 6.5 期望「第 4 / 8678 题」）
    await clickBottom(page, '下一题', { wait: 800 });
    R.ok('V14S-5.13 点「下一题」后整库顺序会话 index=3（第 4 / 8678 题）', (await curQuiz(page)).index === 3, JSON.stringify({ idx: (await curQuiz(page)).index }));
  });

  /* ================================================================ */
  /* S6 wrong / fav / exam 独立                                        */
  /* ================================================================ */
  await R.section('S6 wrong/fav/exam 独立', async () => {
    await toSetup(page, 'mode=wrong');
    let s = await setupInfo(page);
    R.ok('V14S-6.1 错题练习：范围 ≥1 题、无「继续上次」（独立 key，不复用 G）', s.scopeCount >= 1 && s.hasContinue === false && s.modeText === '错题练习', JSON.stringify({ sc: s.scopeCount, c: s.hasContinue, m: s.modeText }));
    const startW = await clickPrimaryStart(page);
    R.ok('V14S-6.2 进入错题会话：新 sid（≠ 所有 G 会话）、mode=wrong', startW.ok === true && !!startW.sid && ![st.gsid, st.sidT, st.sidA2, st.sidC, st.sidAll].includes(startW.sid), JSON.stringify({ sid: startW.sid }));
    st.sidW = startW.sid;
    const rowW0 = await sessionOne(page, st.sidW);
    R.ok('V14S-6.3 wrong 会话 filter.source=wrong、mode=wrong', rowW0 && rowW0.filter && rowW0.filter.source === 'wrong' && rowW0.mode === 'wrong', JSON.stringify(rowW0 && { m: rowW0.mode, f: rowW0.filter }));
    const wItems = rowW0.items.slice();

    // 混合会话：wrong 会话切快刷
    await openSheet(page);
    await clickDialogBtn(page, '快刷', { exact: true, wait: 400 });
    const tw = await waitToast(page, /已切换为快刷模式/, 4000);
    const rowW1 = await sessionOne(page, st.sidW);
    R.ok('V14S-6.4 wrong 会话切快刷（混合会话）：mode=quick、filter.source 保留、items 不变', tw === '已切换为快刷模式' && rowW1.mode === 'quick' && rowW1.filter.source === 'wrong' && JSON.stringify(rowW1.items) === JSON.stringify(wItems), JSON.stringify({ m: rowW1.mode, f: rowW1.filter }));

    // 进「顺序无筛选 quick」：应命中 G 的 sidAll，不会被混合会话污染
    await toSetup(page, 'mode=quick');
    s = await setupInfo(page);
    R.ok('V14S-6.5 顺序无筛选 → 快刷：继续上次指向 G 共享会话（v1.6：继续上次与首题定位同源，index=3 → 第 4 / 8678 题），命中不是混合 wrong 会话', s.hasContinue === true && s.continueIndex === 4 && s.continueTotal === 8678, JSON.stringify({ c: s.continueText }));
    const enterAll = await clickPrimaryStart(page);
    R.ok('V14S-6.6 进入的是 sidAll（G 共享会话），不是 wrong 混合会话 sidW', enterAll.ok === true && enterAll.sid === st.sidAll && enterAll.sid !== st.sidW, JSON.stringify({ got: enterAll.sid, all: st.sidAll, w: st.sidW }));
    const rowW2 = await sessionOne(page, st.sidW);
    R.ok('V14S-6.7 混合 wrong 会话仍在（未删未合并，mode=quick、filter.source=wrong、active）', rowW2 && rowW2.status === 'active' && rowW2.mode === 'quick' && rowW2.filter.source === 'wrong', JSON.stringify(rowW2 && { st: rowW2.status, m: rowW2.mode }));
    // 可从最近练习记录进入（最近记录里该混合会话是一行「快刷模式」且第 1 题）
    await toSetup(page, 'mode=seq');
    const sRec = await setupInfo(page);
    const rowsTxt = sRec.recent.rows.join(' || ');
    R.ok('V14S-6.8 最近练习记录含混合会话行（快刷模式 · 第 1 / N 题）与 G 共享会话行', /快刷模式/.test(rowsTxt) && /顺序练习/.test(rowsTxt), rowsTxt.slice(0, 220));
    const clicked = await page.evaluate(() => {
      const all = [...document.querySelectorAll('main button')];
      const b = all.find((x) => {
        const t = (x.innerText || '').replace(/\s*\n\s*/g, ' · ').trim();
        return /快刷模式/.test(t) && /第 1 \/ /.test(t) && !/8678/.test(t);
      });
      if (!b) return { ok: false };
      b.click();
      return { ok: true, t: (b.innerText || '').replace(/\s*\n\s*/g, ' · ').trim().slice(0, 80) };
    });
    await sleep(1400);
    const hashW = await page.evaluate(() => location.hash);
    R.ok('V14S-6.9 从最近练习记录点混合会话行 → 进入 #/quiz/<sidW>', clicked.ok === true && hashW === `#/quiz/${st.sidW}`, JSON.stringify({ clicked, hash: hashW, want: st.sidW }));

    // fav
    await toSetup(page, 'mode=fav');
    s = await setupInfo(page);
    R.ok('V14S-6.10 收藏练习：范围 1 题、无「继续上次」、模式收藏练习', s.scopeCount === 1 && s.hasContinue === false && s.modeText === '收藏练习', JSON.stringify({ sc: s.scopeCount, c: s.hasContinue, m: s.modeText }));
    const startF = await clickPrimaryStart(page);
    const rowF = await sessionOne(page, startF.sid);
    R.ok('V14S-6.11 收藏会话独立：新 sid（≠ 其它）、mode=fav、filter.source=fav、items=1', startF.ok === true && ![st.gsid, st.sidT, st.sidA2, st.sidC, st.sidAll, st.sidW].includes(startF.sid) && rowF.mode === 'fav' && rowF.filter.source === 'fav' && rowF.items.length === 1, JSON.stringify({ sid: startF.sid, m: rowF && rowF.mode, f: rowF && rowF.filter }));
    st.sidF = startF.sid;

    // exam
    await toSetup(page, 'mode=exam');
    await sleep(400);
    s = await setupInfo(page);
    R.ok('V14S-6.12 模拟考设置页：出现「开始模拟考试」而非「继续模拟考试」（G 进度不影响考试）', /开始模拟考试/.test(s.text) && !/继续模拟考试/.test(s.text), (s.text.match(/开始模拟考试|继续模拟考试/) || [''])[0]);
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 2200 });
    const qe = await curQuiz(page);
    R.ok('V14S-6.13 模拟考会话独立：新 sid（≠ G）、mode=exam、非共享', !!qe && qe.mode === 'exam' && ![st.gsid, st.sidT, st.sidA2, st.sidC, st.sidAll].includes(qe.sid), JSON.stringify({ sid: qe && qe.sid, mode: qe && qe.mode, total: qe && qe.total }));
    st.examSid = qe.sid;
    // 交卷：跳到末题 → 交卷 → 确认
    const jl = await jumpBySheet(page, qe.total);
    await L.clickBtn(page, '交卷', { wait: 700 });
    const cfTxt = await dialogText(page);
    await clickDialogBtn(page, '确认交卷', { wait: 2400 });
    const urlNow = page.url();
    const exRow = await sessionOne(page, st.examSid);
    R.ok('V14S-6.14 模拟考交卷进入成绩页且 exam 会话 finished（未参与共享）', jl.ok === true && /确认交卷/.test(cfTxt) && /#\/exam-result\//.test(urlNow) && !!exRow && exRow.status === 'finished', JSON.stringify({ url: urlNow.slice(-40), st: exRow && exRow.status }));
  });

  /* ================================================================ */
  /* S7 finished 不复用                                                */
  /* ================================================================ */
  await R.section('S7 finished 不复用', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    let s = await setupInfo(page);
    R.ok('V14S-7.1 章节 A/顺序：继续上次：第 4 / 5 题（G 会话仍 active）', s.hasContinue === true && s.continueIndex === 4, JSON.stringify({ c: s.continueText }));
    const enter = await clickPrimaryStart(page);
    R.ok('V14S-7.2 进入 G 共享会话（同 sid）', enter.ok === true && enter.sid === st.gsid, JSON.stringify({ got: enter.sid }));
    // 第 4 题（index=3）已判定 → 下一题到第 5 题（未作答）
    const nb = await clickBottom(page, '下一题', { wait: 750 });
    const q5 = await curQuiz(page);
    R.ok('V14S-7.3 下一题到第 5 / 5 题（未作答）', nb.ok === true && q5.index === 4 && !q5.answers[q5.key], JSON.stringify({ idx: q5.index }));
    const a5 = await answerSubmit(page, 'correct');
    R.ok('V14S-7.4 第 5 题答对（末题）', a5.ok === true && a5.judge === 'correct', JSON.stringify(a5));
    if ((await dialogCount(page)) === 0) await clickBottom(page, '完成练习', { exact: true, wait: 700 });
    const finTxt = await dialogText(page);
    R.ok('V14S-7.5 末题点「完成练习」弹出「本次练习完成」总结', /本次练习完成/.test(finTxt), finTxt.replace(/\n/g, '|').slice(0, 60));
    await clickDialogBtn(page, '返回题库详情', { wait: 1300 });
    const rowFin = await sessionOne(page, st.gsid);
    R.ok('V14S-7.6 G 会话已 finished（index=4、answers=5）', rowFin && rowFin.status === 'finished' && rowFin.index === 4 && Object.keys(rowFin.answers).length === 5, JSON.stringify(rowFin && { st: rowFin.status, idx: rowFin.index, ans: Object.keys(rowFin.answers).length }));

    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    s = await setupInfo(page);
    R.ok('V14S-7.7 finished 后设置页不再出现「继续上次」，主按钮为「开始练习」；已做 5 · 未做 0 保留', s.hasContinue === false && s.doneCount === 5 && s.undoneCount === 0, JSON.stringify({ c: s.hasContinue, d: s.doneCount, u: s.undoneCount }));
    const startN = await clickPrimaryStart(page);
    R.ok('V14S-7.8 进入后为新一轮：新 sid（≠ gsid）、index=0、answers 空、mode=seq', startN.ok === true && !!startN.sid && startN.sid !== st.gsid && startN.text === '开始练习', JSON.stringify({ sid: startN.sid }));
    st.sidNew = startN.sid;
    const qN = await curQuiz(page);
    const rowN = await sessionOne(page, st.sidNew);
    R.ok('V14S-7.9 新会话 index=0、answers=0，全局 progress 已做仍 5（不因新会话归零）', qN.index === 0 && Object.keys(qN.answers).length === 0 && (await progressRows(page, BANK)).filter((p) => (p.attempts || 0) > 0).length >= 5, JSON.stringify({ idx: qN.index, ans: Object.keys(qN.answers).length }));
    R.ok('V14S-7.10 旧 finished 会话仍在（未删除）', !!rowN && rowN.status === 'active' && (await sessionOne(page, st.gsid)).status === 'finished', JSON.stringify({ old: rowFin.status, new: rowN && rowN.status }));
  });

  /* ================================================================ */
  /* S8 重做 → 再进随机重新洗牌                                          */
  /* ================================================================ */
  await R.section('S8 重做后随机重新洗牌', async () => {
    await toSetup(page, `chapter=${enc(CH_A)}&mode=random`);
    const red = await doRedo(page, /已清空 5 题的答题记录/);
    R.ok('V14S-8.1 对章节 A 点重做：Toast「已清空 5 题的答题记录」（N=真实答题痕迹）', red.ok === true && red.toast === '已清空 5 题的答题记录', JSON.stringify(red));
    const sesA = (await sessionsAll(page, BANK)).filter((s) => s.items.some((k) => st.itemsA.includes(k)) === false); // 仅占位
    const allSes = await sessionsAll(page, BANK);
    const leftA = allSes.filter((s) => s.items.some((k) => st.itemsA.includes(k)));
    R.ok('V14S-8.2 重做后章节 A 相关会话（含 finished gsid 与 sidNew）全部删除', leftA.length === 0 && !allSes.some((s) => s.id === st.gsid || s.id === st.sidNew), JSON.stringify({ leftA: leftA.length, all: allSes.length }));
    const progA = (await progressRows(page, BANK)).filter((p) => st.itemsA.includes(p.key));
    R.ok('V14S-8.3 章节 A 范围内 attempts 清空、progress 仅剩收藏行（第 4 题 attempts=0、favorite 保留）', (await attemptRows(page, BANK)).every((a) => !st.itemsA.includes(a.key)) && progA.length === 1 && progA[0].favorite === true && (progA[0].attempts || 0) === 0, JSON.stringify(progA.map((p) => ({ k: p.key.slice(-6), a: p.attempts, f: p.favorite }))));

    // 再进随机：新会话且已洗牌（若偶发与顺序一致则再重做一次重试，最多 3 次）
    let tries = 0;
    let shuffled = false;
    let sidR = null;
    let itemsR = null;
    for (let k = 0; k < 3 && !shuffled; k++) {
      tries += 1;
      await toSetup(page, `chapter=${enc(CH_A)}&mode=random`);
      const s0 = await setupInfo(page);
      if (s0.hasContinue) {
        // 上一轮洗牌结果相同 → 作答 1 题后重做，再试
        const st1 = await clickPrimaryStart(page);
        await answerSubmit(page, 'correct');
        await L.go(page, `/practice/${BANK}?chapter=${enc(CH_A)}&mode=random`, 1300);
        await doRedo(page, /已清空 1 题的答题记录/);
      }
      await toSetup(page, `chapter=${enc(CH_A)}&mode=random`);
      const s1 = await setupInfo(page);
      if (k === 0) R.ok('V14S-8.4 重做后设置页随机：无继续上次、主按钮开始练习', s1.hasContinue === false, JSON.stringify({ c: s1.hasContinue }));
      const st2 = await clickPrimaryStart(page);
      sidR = st2.sid;
      const rowR = await sessionOne(page, sidR);
      itemsR = rowR.items;
      shuffled = JSON.stringify(itemsR) !== JSON.stringify(st.itemsA);
      if (k === 0) {
        R.ok('V14S-8.5 新会话 ≠ 旧 gsid/sidNew、mode=random、items 5 题', !!sidR && sidR !== st.gsid && sidR !== st.sidNew && rowR.mode === 'random' && itemsR.length === 5, JSON.stringify({ sid: sidR, mode: rowR.mode, n: itemsR.length }));
      }
    }
    R.ok(`V14S-8.6 随机会话重新洗牌：items 顺序与顺序列表不同（尝试 ${tries} 次）`, shuffled === true, JSON.stringify({ tries, seq: st.itemsA.map((k) => k.slice(-3)), rnd: (itemsR || []).map((k) => k.slice(-3)) }));
    st.sidR = sidR;
    await shot(page, '06-shared-random-reshuffled');
  });

  /* ================================================================ */
  /* S9 旧签名会话兼容（CH_LEG 3 题：仅用于语义匹配/多会话）              */
  /* ================================================================ */
  await R.section('S9 旧签名兼容', async () => {
    const keys = await chapterKeys(page, CH_LEG);
    st.legKeys = keys;
    R.ok('V14S-9.1 章节「遗传性肾病」取到 3 个题 key', keys.length === 3, JSON.stringify(keys.map((k) => k.slice(-8))));
    const t0 = Date.now();
    const ans0 = { selected: 'A', correct: true, ts: t0 - 50000 };
    const L1 = {
      id: 's-legacy-0001',
      bankId: BANK,
      mode: 'seq',
      filter: { chapters: [CH_LEG] },
      signature: 'legacy-aaaaaaaa',
      items: keys,
      index: 2,
      answers: { [keys[0]]: ans0 },
      status: 'active',
      startedAt: t0 - 90000,
      updatedAt: t0 - 60000,
      elapsedMs: 0,
    };
    const L2 = {
      id: 's-legacy-0002',
      bankId: BANK,
      mode: 'quick',
      filter: { chapters: [CH_LEG] },
      signature: 'legacy-bbbbbbbb',
      items: keys,
      index: 1,
      answers: { [keys[0]]: { selected: 'B', correct: false, ts: t0 - 30000 } },
      status: 'active',
      startedAt: t0 - 80000,
      updatedAt: t0,
      elapsedMs: 0,
    };
    await putSession(page, L1);
    await putSession(page, L2);
    const r1 = await sessionOne(page, 's-legacy-0001');
    const r2 = await sessionOne(page, 's-legacy-0002');
    R.ok('V14S-9.2 直插两条旧签名 active 会话（同章节、updatedAt L2 较新）成功', !!r1 && !!r2 && r1.signature === 'legacy-aaaaaaaa' && r2.signature === 'legacy-bbbbbbbb', JSON.stringify({ l1: r1 && r1.signature, l2: r2 && r2.signature }));

    await toSetup(page, `chapter=${enc(CH_LEG)}&mode=quick`);
    const s = await setupInfo(page);
    R.ok('V14S-9.3 升级后进入同 key 任一 G 模式：命中最新 active 会话 → 继续上次：第 2 / 3 题', s.hasContinue === true && s.continueIndex === 2 && s.continueTotal === 3, JSON.stringify({ c: s.continueText }));
    const enter = await clickPrimaryStart(page);
    R.ok('V14S-9.4 命中 updatedAt 最新那条（s-legacy-0002），未新建重复会话', enter.ok === true && enter.sid === 's-legacy-0002', JSON.stringify({ got: enter.sid }));
    const row2 = await sessionOne(page, 's-legacy-0002');
    R.ok('V14S-9.5 命中后惰性迁移：signature 已为归一值（≠ legacy-bbbbbbbb）、mode=quick、index=1、answers=1 保留', row2 && row2.signature !== 'legacy-bbbbbbbb' && row2.mode === 'quick' && row2.index === 1 && Object.keys(row2.answers).length === 1 && row2.updatedAt >= t0, JSON.stringify({ sig: row2 && row2.signature, mode: row2 && row2.mode, idx: row2 && row2.index }));
    st.legSig = row2.signature;
    const row1 = await sessionOne(page, 's-legacy-0001');
    R.ok('V14S-9.6 另一条旧会话不删除不合并（signature 仍 legacy-aaaaaaaa、index=2、active）', row1 && row1.id === 's-legacy-0001' && row1.signature === 'legacy-aaaaaaaa' && row1.index === 2 && row1.status === 'active', JSON.stringify(row1 && { sig: row1.signature, idx: row1.index }));
    const inRange = (await sessionsAll(page, BANK)).filter((x) => x.items.length === 3 && x.items.every((k) => keys.includes(k)));
    R.ok('V14S-9.7 该范围仍只有 2 条会话（未新建第 3 条）', inRange.length === 2, JSON.stringify(inRange.map((x) => x.id)));

    // 以另一 G 模式进入：仍命中 L2（latest），签名保持同一归一值
    await toSetup(page, `chapter=${enc(CH_LEG)}&mode=seq`);
    const s2 = await setupInfo(page);
    R.ok('V14S-9.8 换 seq 进入：仍命中 updatedAt 最新的 L2（第 2 / 3 题，而非 L1 的第 3 / 3）', s2.hasContinue === true && s2.continueIndex === 2, JSON.stringify({ c: s2.continueText }));
    const enter2 = await clickPrimaryStart(page);
    const row2b = await sessionOne(page, 's-legacy-0002');
    R.ok('V14S-9.9 进 L2 且 mode 写回 seq、signature 不变（G 归一：seq/quick 同签名）、index=1/answers=1 保留', enter2.sid === 's-legacy-0002' && row2b.mode === 'seq' && row2b.signature === st.legSig && row2b.index === 1 && Object.keys(row2b.answers).length === 1, JSON.stringify({ mode: row2b.mode, sig: row2b.signature }));
    const sRep = await setupInfo(page);
    void sRep;
  });

  /* ================================================================ */
  /* S10 自动备份恢复后共享复用仍成立                                    */
  /* ================================================================ */
  await R.section('S10 自动备份恢复兼容', async () => {
    await L.go(page, '/', 900);
    await setVisibility(page, 'hidden');
    await sleep(1300);
    await backToForeground(page);
    await sleep(300);
    const autos1 = await autoBrief(page);
    let target = null;
    let payload = null;
    for (const a of autos1) {
      const p = await autoPayload(page, a.id);
      if (p && p.data.sessions.some((x) => x.id === 's-legacy-0002')) {
        target = a;
        payload = p;
        break;
      }
    }
    R.ok('V14S-10.1 退后台生成 exit 快照（payload 含共享会话 s-legacy-0002）', !!target && target.trigger === 'exit', JSON.stringify({ id: target && target.id, trig: target && target.trigger, n: autos1.length }));
    const snapL2 = payload.data.sessions.find((x) => x.id === 's-legacy-0002');

    // 改动数据：进 L2 答当前题并下一题（index 前进 + attempts 写入）
    await L.go(page, '/quiz/s-legacy-0002', 1500);
    let q = await curQuiz(page);
    R.ok('V14S-10.2 进入 L2 会话第 2 / 3 题（mode=seq）', !!q && q.mode === 'seq' && q.index === 1, JSON.stringify({ mode: q && q.mode, idx: q && q.index }));
    const a2 = await answerSubmit(page, 'correct');
    await clickBottom(page, '下一题', { wait: 750 });
    const rowMut = await sessionOne(page, 's-legacy-0002');
    R.ok('V14S-10.3 改动：作答并 index → 2（与快照不同）', a2.ok === true && rowMut.index === 2 && Object.keys(rowMut.answers).length === 2, JSON.stringify({ idx: rowMut.index, ans: Object.keys(rowMut.answers).length }));

    // 恢复
    await L.go(page, '/profile', 1300);
    await clickMenuRow(page, '自动备份');
    const idx = autos1.findIndex((a) => a.id === target.id);
    const rr = await clickRestoreItem(page, idx);
    const dlg = await dialogText(page);
    await clickDialogBtn(page, '覆盖并恢复', { wait: 700 });
    const toast = await waitToast(page, /已从自动备份恢复/, 8000);
    await sleep(900);
    R.ok('V14S-10.4 从含共享会话的自动备份恢复成功（确认框 + Toast）', rr === true && /恢复自动备份？/.test(dlg) && toast === '已从自动备份恢复', JSON.stringify({ rr, toast }));
    const rowBack = await sessionOne(page, 's-legacy-0002');
    R.ok('V14S-10.5 恢复后会话回到快照（mode/index/answers/signature 与快照一致）', !!rowBack && rowBack.index === snapL2.index && JSON.stringify(rowBack.answers) === JSON.stringify(snapL2.answers) && rowBack.mode === snapL2.mode && rowBack.signature === snapL2.signature, JSON.stringify({ idx: rowBack && rowBack.index, mode: rowBack && rowBack.mode, sig: rowBack && rowBack.signature }));

    // 恢复后仍能按语义匹配继续
    await toSetup(page, `chapter=${enc(CH_LEG)}&mode=quick`);
    const s = await setupInfo(page);
    R.ok('V14S-10.6 恢复后共享复用仍成立：quick 继续上次：第 2 / 3 题', s.hasContinue === true && s.continueIndex === 2 && s.continueTotal === 3, JSON.stringify({ c: s.continueText }));
    const enter = await clickPrimaryStart(page);
    const rowR = await sessionOne(page, 's-legacy-0002');
    R.ok('V14S-10.7 进入仍是 s-legacy-0002、mode=quick、index/answers 保持、签名仍归一', enter.sid === 's-legacy-0002' && rowR.mode === 'quick' && rowR.index === snapL2.index && rowR.signature === st.legSig, JSON.stringify({ sid: enter.sid, mode: rowR.mode, sig: rowR.signature }));
  });

  /* ================================================================ */
  /* S11 首页「继续练习」→ 最新 active 共享会话                          */
  /* ================================================================ */
  await R.section('S11 首页继续练习', async () => {
    await L.go(page, '/', 1400);
    await L.waitText(page, /今日已答/, 15000);
    const exp = await latestResumable(page);
    const btn = await page.evaluate(() => {
      const b = [...document.querySelectorAll('main button')].find((x) => /^继续(练习|模拟考试)/.test((x.innerText || '').trim()));
      return b ? { text: (b.innerText || '').replace(/\s+/g, ' ').trim(), ok: true } : { ok: false };
    });
    R.ok('V14S-11.1 首页出现「继续练习/继续模拟考试」入口（指向最新 active 会话）', btn.ok === true && !!exp, JSON.stringify({ btn, exp }));
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('main button')].find((x) => /^继续(练习|模拟考试)/.test((x.innerText || '').trim()));
      if (b) b.click();
    });
    await sleep(1600);
    const hash = await page.evaluate(() => location.hash);
    R.ok('V14S-11.2 首页「继续练习」进入的是 updatedAt 最新的 active 共享会话（同 sid）', hash === `#/quiz/${exp.id}`, JSON.stringify({ hash, want: exp.id }));
    const q = await curQuiz(page);
    R.ok('V14S-11.3 按该会话自己的 mode 继续（mode/index 与 DB 一致）', !!q && q.mode === exp.mode && q.index === exp.index, JSON.stringify({ mode: q && q.mode, idx: q && q.index, exp }));
  });

  await R.section('收尾', async () => {
    R.ok('V14S-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V14S-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V14S-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v14-shared.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_20_shared_progress FATAL', e);
  process.exit(2);
});
