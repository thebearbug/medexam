/**
 * QA v1.4 / qa_22_redo_grey.cjs —— 缺陷 D2 修复验证：重做成功后「同一页面内」重做按钮即时置灰
 * 依据：v1.4 构建（index-PTIJ9RJm.js）；缺陷 D2 裁决「随 v1.4 修复后复验」；
 *       D2 旧行为见 e2e/qa_18_probe6.cjs 与 e2e/.qa-v13-d2-probe.log。
 * 断言（不刷新页面）：
 *   S1 答 1 题 → 按钮可点（opacity 1）
 *   S2 点重做 → 确认 → ≤800ms 内按钮 disabled===true 且 opacity<0.5；Toast N=recorded；DB 归零；强制点击不弹弹窗
 *   S3 再答 1 题（重进答题页）→ 按钮恢复 enabled / opacity 1
 *   S4 再重做 → 又即时置灰（≤800ms）；强点不弹窗
 *   S5 刷新后仍置灰（与同页一致）
 * 环境：preview http://localhost:4173，独立 profile e2e/.qa-v14-grey（冷启动前同源探针页删库重置）。
 * 只读验收：不改业务代码；截图 qa-v14-01/02。
 */
'use strict';
const fs = require('fs');
const path = require('path');

// 独立 profile（必须在 require qa_18_lib → qa_17_lib → qa_lib 之前设置）
if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v14-grey');

const enc = encodeURIComponent;
const H = require('./qa_18_lib.cjs');
const {
  L,
  sleep,
  injectProbes,
  resetOriginData,
  waitToast,
  clickDialogBtn,
  dialogCount,
  redoBtnInfo,
  waitRedoState,
  clickRedo,
  redoDialog,
  setupInfo,
  clickOption,
  submitBtn,
  curQuiz,
  progressRows,
  attemptRows,
  sessionsAll,
  dailyRows,
  allCounts,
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
const CH = '呼吸系统疾病 / 绪论'; // 2 题（A1、A1）

async function toSetup(page, wait = 1200) {
  await L.go(page, `/practice/${BANK}?chapter=${enc(CH)}`, wait);
}

/** 点「提交答案」（返回是否点到） */
async function clickSubmit(page, wait = 600) {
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

/** 答题页答对当前题（放置 1 条真实答题记录） */
async function answerOne(page, wait = 600) {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-session' };
  const right = ['A', 'B', 'C', 'D', 'E'].find((l) => String(q.answer).includes(l));
  const c = await clickOption(page, right);
  await sleep(260);
  const sub = await clickSubmit(page, wait);
  return { ok: c.ok === true && sub.ok === true, key: q.key, sid: q.sid, mode: q.mode, right };
}

/** 轮询：确认后按钮在 maxMs 内进入 disabled && opacity<0.5（同页，不刷新） */
async function waitGreyWithin(page, maxMs = 800) {
  const t0 = Date.now();
  let last = await redoBtnInfo(page);
  for (;;) {
    if (last.exists && last.disabled === true && parseFloat(last.opacity) < 0.5) return { ok: true, ms: Date.now() - t0, ...last };
    if (Date.now() - t0 > maxMs) return { ok: false, ms: Date.now() - t0, ...last };
    await sleep(30);
    last = await redoBtnInfo(page);
  }
}

/** 轮询：等到 opacity 过渡结束稳定在目标值（0.35±0.02） */
async function waitOpacitySettle(page, target = 0.35, maxMs = 1000) {
  const t0 = Date.now();
  let last = await redoBtnInfo(page);
  for (;;) {
    if (last.exists && Math.abs(parseFloat(last.opacity) - target) <= 0.02) return { ok: true, ms: Date.now() - t0, ...last };
    if (Date.now() - t0 > maxMs) return { ok: false, ms: Date.now() - t0, ...last };
    await sleep(40);
    last = await redoBtnInfo(page);
  }
}

/** 强制点击重做按钮（不看 disabled，直接 el.click()） */
async function forceClickRedo(page) {
  return page.evaluate(() => {
    const b = document.querySelector('button[aria-label="重做（清空答题记录）"]');
    if (!b) return { ok: false, reason: 'not-found' };
    const wasDisabled = !!b.disabled;
    b.click();
    return { ok: true, wasDisabled };
  });
}

const shot = async (page, name) => {
  await sleep(250);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v14-${name}.png`) });
};

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_22_redo_grey');
  const st = {};

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/');
  await L.waitText(page, /今日已答/, 20000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);
  R.ok(
    'V14G-0 被测构建为当前构建 dist（v1.7：index-B3_VKqAn.js）[v1.4 阶段为 index-PTIJ9RJm.js，构建升级仅换构建标识，不涉产品行为]',
    JSON.stringify(distInfo).includes('index-B3_VKqAn.js'),
    JSON.stringify(distInfo),
  );

  /* ================================================================ */
  /* S1 答 1 题 → 按钮可点                                              */
  /* ================================================================ */
  await R.section('S1 答 1 题', async () => {
    await toSetup(page);
    const s0 = await setupInfo(page);
    R.ok('V14G-1.1 初始：章节「绪论」范围 2 题、已做 0 · 未做 2', s0.scopeCount === 2 && s0.doneCount === 0 && s0.undoneCount === 2, JSON.stringify({ sc: s0.scopeCount, d: s0.doneCount, u: s0.undoneCount }));
    const b0 = await waitRedoState(page, true);
    R.ok('V14G-1.2 无记录 → 重做按钮 disabled（opacity 0.35）', b0.disabled === true && parseFloat(b0.opacity) === 0.35, JSON.stringify({ d: b0.disabled, o: b0.opacity }));

    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    const a = await answerOne(page, 650);
    R.ok('V14G-1.3 进入答题页并答对第 1 题（写入 1 条 attempts）', a.ok === true, JSON.stringify(a));
    st.sid1 = a.sid;

    const atts = await attemptRows(page, BANK);
    R.ok('V14G-1.4 DB：attempts = 1 条', atts.length === 1, `n=${atts.length}`);

    await toSetup(page);
    const s1 = await setupInfo(page);
    R.ok('V14G-1.5 返回设置页：已做 1 · 未做 1', s1.doneCount === 1 && s1.undoneCount === 1, JSON.stringify({ d: s1.doneCount, u: s1.undoneCount }));
    const b1 = await waitRedoState(page, false);
    R.ok('V14G-1.6 有记录 → 重做按钮 enabled、opacity 1', b1.disabled === false && parseFloat(b1.opacity) === 1, JSON.stringify({ d: b1.disabled, o: b1.opacity }));
    await shot(page, '02-redo-enabled-after-answer');
  });

  /* ================================================================ */
  /* S2 第一次重做 → 同页 ≤800ms 即时置灰（D2 修复核心）                  */
  /* ================================================================ */
  await R.section('S2 重做后同页即时置灰', async () => {
    const c = await clickRedo(page, 320);
    const dlg = await redoDialog(page);
    R.ok('V14G-2.1 点重做弹出确认弹窗（标题 + 清空并重做）', c.ok === true && !!dlg && dlg.title === '重做（清空答题记录）？' && dlg.btns.some((x) => x.text === '清空并重做'), JSON.stringify({ c, title: dlg && dlg.title }));

    const t0 = Date.now();
    const cc = await clickDialogBtn(page, '清空并重做', { wait: 40 });
    const grey = await waitGreyWithin(page, 800);
    st.firstMs = grey.ms;
    R.ok('V14G-2.2 确认后 ≤800ms 内同页按钮 disabled===true 且 opacity<0.5（不刷新）', cc.ok === true && grey.ok === true, JSON.stringify({ ms: grey.ms, disabled: grey.disabled, opacity: grey.opacity, sinceClick: Date.now() - t0 }));
    const settle = await waitOpacitySettle(page, 0.35, 1000);
    st.greySettleMs = settle.ms;
    R.info(`opacity 过渡完成（1 → 0.35）耗时 ${settle.ms}ms（按钮 transition 动画，非缺陷）`);
    R.ok('V14G-2.3 置灰 opacity 过渡结束后稳定 = 0.35（与无记录初始态一致）', settle.ok === true, JSON.stringify({ opacity: settle.opacity, settleMs: settle.ms }));
    R.info(`D2 复验：确认后按钮进入置灰耗时 ${grey.ms}ms（判据 ≤800ms）`);

    const toast = await waitToast(page, /已清空 1 题的答题记录/, 4000);
    R.ok('V14G-2.4 Toast = 已清空 1 题的答题记录（N = recorded = 1）', toast === '已清空 1 题的答题记录', String(toast));
    await shot(page, '01-redo-grey-immediately');

    const s = await setupInfo(page);
    R.ok('V14G-2.5 同页（未刷新）已做 0 · 未做 2、继续上次消失', s.doneCount === 0 && s.undoneCount === 2 && s.hasContinue === false, JSON.stringify({ d: s.doneCount, u: s.undoneCount, cont: s.hasContinue }));

    const counts = await allCounts(page);
    const prog = await progressRows(page, BANK);
    const atts = await attemptRows(page, BANK);
    const sess = await sessionsAll(page, BANK);
    const daily = await dailyRows(page);
    R.ok(
      'V14G-2.6 DB：attempts/progress/sessions 清空、daily 无今日 attempts 行',
      atts.length === 0 && prog.filter((p) => (p.attempts || 0) > 0).length === 0 && sess.length === 0 && daily.every((d) => (d.attempts || 0) === 0),
      JSON.stringify({ counts, prog: prog.length, atts: atts.length, sess: sess.length, daily: daily.length }),
    );

    // 强制点击（disabled 状态下 el.click()）：不应弹窗、不应有新 Toast
    const tBefore = (await H.readToasts(page)).length;
    const f = await forceClickRedo(page);
    await sleep(500);
    const tAfter = (await H.readToasts(page)).length;
    R.ok('V14G-2.7 置灰状态下强制点击：不弹确认框、无新 Toast', f.ok === true && f.wasDisabled === true && (await dialogCount(page)) === 0 && tAfter === tBefore, JSON.stringify({ f, dlg: await dialogCount(page), toast: tAfter - tBefore }));
  });

  /* ================================================================ */
  /* S3 再答 1 题 → 按钮恢复可点                                        */
  /* ================================================================ */
  await R.section('S3 再答 1 题恢复可点', async () => {
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    const a = await answerOne(page, 650);
    R.ok('V14G-3.1 重新进入答题页并答对 1 题（新会话）', a.ok === true, JSON.stringify(a));
    R.ok('V14G-3.2 新会话 sid 与首次不同（旧会话已被重做整删）', !!a.sid && a.sid !== st.sid1, JSON.stringify({ old: st.sid1, now: a.sid }));

    const atts = await attemptRows(page, BANK);
    R.ok('V14G-3.3 DB：attempts 重新累计为 1 条', atts.length === 1, `n=${atts.length}`);

    await toSetup(page);
    const s = await setupInfo(page);
    const b = await waitRedoState(page, false);
    R.ok('V14G-3.4 设置页 已做 1 · 未做 1 且重做按钮恢复 enabled / opacity 1', s.doneCount === 1 && s.undoneCount === 1 && b.disabled === false && parseFloat(b.opacity) === 1, JSON.stringify({ d: s.doneCount, u: s.undoneCount, dis: b.disabled, o: b.opacity }));
  });

  /* ================================================================ */
  /* S4 再重做 → 又即时置灰                                             */
  /* ================================================================ */
  await R.section('S4 再重做又即时置灰', async () => {
    const c = await clickRedo(page, 320);
    R.ok('V14G-4.1 第二次点重做弹出确认弹窗', c.ok === true && (await dialogCount(page)) === 1, JSON.stringify(c));
    const cc = await clickDialogBtn(page, '清空并重做', { wait: 40 });
    const grey = await waitGreyWithin(page, 800);
    R.ok('V14G-4.2 第二次确认后 ≤800ms 内同样即时置灰（disabled=true / opacity<0.5）', cc.ok === true && grey.ok === true, JSON.stringify({ ms: grey.ms, disabled: grey.disabled, opacity: grey.opacity }));
    const toast = await waitToast(page, /已清空 1 题的答题记录/, 4000);
    R.ok('V14G-4.3 第二次 Toast = 已清空 1 题的答题记录', toast === '已清空 1 题的答题记录', String(toast));
    const f = await forceClickRedo(page);
    await sleep(450);
    R.ok('V14G-4.4 第二次置灰后强点仍不弹窗', f.ok === true && f.wasDisabled === true && (await dialogCount(page)) === 0, JSON.stringify(f));
    R.info(`两次置灰耗时：第一次 ${st.firstMs}ms / 第二次 ${grey.ms}ms`);
  });

  /* ================================================================ */
  /* S5 刷新一致性 + 收尾                                                */
  /* ================================================================ */
  await R.section('S5 刷新一致性', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(700);
    const s = await setupInfo(page);
    const b = await waitRedoState(page, true);
    R.ok('V14G-5.1 刷新后 已做 0 · 未做 2、按钮仍 disabled / opacity 0.35（与同页一致）', s.doneCount === 0 && s.undoneCount === 2 && b.disabled === true && parseFloat(b.opacity) === 0.35, JSON.stringify({ d: s.doneCount, u: s.undoneCount, dis: b.disabled, o: b.opacity }));
  });

  await R.section('收尾', async () => {
    R.ok('V14G-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V14G-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V14G-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v14-grey.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_22_redo_grey FATAL', e);
  process.exit(2);
});
