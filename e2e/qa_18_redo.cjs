/**
 * QA v1.3 / qa_18_redo.cjs —— 刷题设置页「重做（清空答题记录）」端到端验收
 * 依据：docs/PRD-v1.3-重做与答题卡切换模式与版本号.md（验收 #1–#8、#17）
 *       docs/ARCH-v1.3-重做与答题卡切换模式与版本号.md（§2/§4/§6/§7）
 *       主理人裁决口径：recorded 只认真实答题痕迹（progress attempts>0 / attempts 行 / 会话 answers 已判定）；
 *         Toast N = recorded；弹窗题数 = 范围题数；会话整条删；其余章节 progress/attempts/错题/收藏不受影响；
 *         Dialog 确认后按钮/loading 不按忙碌文案断言。
 * 环境：preview http://localhost:4173（v1.3 构建 index-BaMAmV-O.js），playwright-core 驱动系统 Chrome，
 *       独立 profile e2e/.qa-v13-run（冷启动前用同源探针页 deleteDatabase 重置）。
 * 只读验收：不改业务代码；只新增本脚本 / qa_18_lib.cjs / 截图 qa-v13-*.png。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const enc = encodeURIComponent;
const H = require('./qa_18_lib.cjs');
const {
  L,
  sleep,
  injectProbes,
  resetOriginData,
  waitToast,
  currentToast,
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
  curIndex,
  openSheet,
  closeSheet,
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
  questionsByKeys,
  allCounts,
  banksSig,
  kvSettings,
  autoBrief,
  autoPayload,
  menuRow,
  clickMenuRow,
  clickRestoreItem,
  metricCards,
  metricVal,
  setVisibility,
  backToForeground,
  todayKey,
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


const BASE = L.BASE;
const BANK = 'builtin-neike';
const BANK_NAME = '内科学';

const CH_ZERO = '呼吸系统疾病 / 绪论'; // 2 题（A1×2）
const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题（A1×5）
const CH_B = '泌尿系统疾病 / 遗传性肾病'; // 3 题（A2×3）
const CH_X = '血液系统疾病 / 总论'; // 6 题（A1×3、A2×1、B×2）
const CH_PARENT = '循环系统疾病'; // 含 CH_A 的父章节
const CUSTOM_NAME = 'QA13自建库';
const CUSTOM_CH = '测试章节 / 第一组';
const CUSTOM_CSV = path.resolve(__dirname, 'qa-v13-custom.csv');

const HOME_LABELS = ['今日已答', '今日正确率', '今日时长', '累计已答', '累计正确率', '连续学习'];
const STATS_LABELS = ['累计已答', '累计正确率', '错题数', '收藏数'];

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

const normText = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, '');
const sortedUnique = (arr) => [...new Set(arr.map(String))].sort();
const sameSet = (a, b) => JSON.stringify(sortedUnique(a)) === JSON.stringify(sortedUnique(b));

function normProg(rows) {
  return rows
    .map((p) => ({
      key: p.key,
      attempts: p.attempts,
      correctCount: p.correctCount,
      wrongCount: p.wrongCount,
      lastSelected: p.lastSelected,
      lastCorrect: p.lastCorrect,
      lastTs: p.lastTs,
      inWrong: p.inWrong,
      mastered: p.mastered,
      favorite: p.favorite,
      favTs: p.favTs,
    }))
    .sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

function normAtt(rows) {
  return rows
    .map((a) => ({ key: a.key, mode: a.mode, correct: a.correct, selected: a.selected, ts: a.ts, durationMs: a.durationMs }))
    .sort((x, y) => x.ts - y.ts || String(x.key).localeCompare(String(y.key)));
}

/** 从 attempts 聚合出 daily 期望（与 rebuildDaily 同口径：dateKey(本地) / attempts / correct / durationMs） */
function dailyFromAttempts(rows) {
  const m = new Map();
  for (const a of rows) {
    const d = todayKey(a.ts);
    const r = m.get(d) || { date: d, attempts: 0, correct: 0, durationMs: 0 };
    r.attempts += 1;
    if (a.correct) r.correct += 1;
    r.durationMs += a.durationMs || 0;
    m.set(d, r);
  }
  return [...m.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** 真实答题痕迹：progress attempts>0 ∪ attempts key ∪ 非 exam 会话 answers[k].correct ∈ {true,false} */
/**
 * v1.4 口径（PRD §2.5.4 / redo.ts collectRecordedKeys）：范围内的「真实答题痕迹」
 * = progress attempts>0 ∪ attempts 行；会话 answers 仅用于清理（不参与可用性/Toast N 判定），
 * 因此这里不再把「answers 已判定但无 attempts」的异常会话数据计入 recorded。
 */
function recordedKeys(pre, sSet) {
  const out = new Set();
  for (const p of pre.progress) if (sSet.has(p.key) && p.attempts > 0) out.add(p.key);
  for (const a of pre.attempts) if (sSet.has(a.key)) out.add(a.key);
  return out;
}

async function snap(page, bankId) {
  const progress = await progressRows(page, bankId);
  const attempts = await attemptRows(page, bankId);
  const sessions = await sessionsAll(page, bankId);
  const daily = await dailyRows(page);
  const counts = await allCounts(page);
  const sig = await banksSig(page);
  const kv = await kvSettings(page);
  const autos = await autoBrief(page);
  return { progress, attempts, sessions, daily, counts, sig, kv, autos };
}

async function toSetup(page, qs, wait = 1100) {
  await L.go(page, `/practice/${BANK}${qs ? `?${qs}` : ''}`, wait);
}

async function startSession(page) {
  await L.clickBtn(page, /开始练习|继续练习|开始模拟考试|继续模拟考试|开始背题|继续背题/, { wait: 1600 });
  return curQuiz(page);
}

async function submitIfAny(page, wait = 450) {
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

/** 当前题作答（seq / quick 通用）：want='correct'|'wrong'。返回判分结果 */
async function answerCurrent(page, want = 'correct') {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-quiz' };
  const letters = ['A', 'B', 'C', 'D', 'E'];
  const n = Math.max(1, Math.min(5, q.optionCount || 4));
  const pool = letters.slice(0, n);
  const ans = String(q.answer || '');
  const letter = want === 'correct' ? pool.find((l) => ans.includes(l)) : pool.find((l) => !ans.includes(l));
  if (!letter) return { ok: false, reason: 'no-letter', q };
  const clicked = await clickOption(page, letter);
  if (!clicked.ok) return { ok: false, reason: 'click:' + clicked.reason, q, letter };
  await sleep(180);
  const sb = await submitBtn(page);
  if (sb && !sb.disabled) await submitIfAny(page, 500);
  else await sleep(400);
  const st = await optStates(page);
  const me = st.find((o) => o.letter === letter) || {};
  return { ok: true, letter, judge: me.st, disabledAll: st.length > 0 && st.every((o) => o.disabled), q, qKey: q.key };
}

async function jumpTo(page, n1) {
  await openSheet(page);
  const ok = await page.evaluate((n) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const btn = [...d.querySelectorAll('button')].find(
      (b) => ((b.innerText || '').trim().split('\n')[0] || '').trim() === String(n),
    );
    if (!btn) return { ok: false, reason: 'no-item' };
    btn.click();
    return { ok: true };
  }, n1);
  await sleep(650);
  return ok;
}

/** 点底部栏「收藏」并等落库（不依赖 Toast 累积） */
async function clickFav(page) {
  const r = await clickBottom(page, '收藏', { exact: true, wait: 500 });
  return r;
}

function currentToastNow(page) {
  return currentToast(page);
}

/* ------------------------------------------------------------------ */
/* 版本号静态检查（node 侧，只读）                                       */
/* ------------------------------------------------------------------ */

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

function staticVersionChecks(R) {
  const root = path.resolve(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  R.eq('V13-V1 package.json version = 1.3.0', pkg.version, '1.3.0');

  const models = fs.readFileSync(path.join(root, 'src/types/models.ts'), 'utf8');
  const m = /export const APP_VERSION\s*=\s*'([^']+)'/.exec(models);
  R.eq('V13-V2 models.ts APP_VERSION = v1.3', m && m[1], 'v1.3');

  const prof = fs.readFileSync(path.join(root, 'src/pages/ProfilePage.tsx'), 'utf8');
  R.ok(
    'V13-V3 ProfilePage 三处版本展示均引用 APP_VERSION（版本 ${APP_VERSION} ×2 + 医考智练 ${APP_VERSION} ×1）',
    prof.includes('版本 ${APP_VERSION}') &&
      prof.includes('医考智练 ${APP_VERSION} · 离线刷题 · 数据本地存储') &&
      (prof.match(/APP_VERSION/g) || []).length >= 3,
    `count=${(prof.match(/APP_VERSION/g) || []).length}`,
  );
  R.ok('V13-V4 ProfilePage 无 1.0.0 / v1.0.0 硬编码残留', !/(^|[^.\d])v?1\.0\.0/.test(prof));

  // 全局（src 非测试文件 + package.json）无 1.0.0 残留
  const srcFiles = walkFiles(path.join(root, 'src')).filter(
    (f) => !/[\\/]__tests__[\\/]/.test(f) && /\.(ts|tsx)$/.test(f),
  );
  const hits = [];
  for (const f of srcFiles) {
    const t = fs.readFileSync(f, 'utf8');
    if (/1\.0\.0/.test(t)) hits.push(path.relative(root, f));
  }
  R.eq('V13-V5 src（非测试）无 1.0.0 残留', hits.join(','), '');

  const testHits = walkFiles(path.join(root, 'src'))
    .filter((f) => /[\\/]__tests__[\\/]/.test(f))
    .filter((f) => /1\.0\.0/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(root, f));
  R.info(`V13-V5b 单测守卫文件中提及 1.0.0（禁止回潮断言/注释）: ${testHits.join(', ') || '无'}`);

  // android build.gradle（由主理人维护；这里仅核对文案值，不在本轮 Web E2E 执行范围内）
  const gradlePath = path.join(root, 'android/app/build.gradle');
  if (fs.existsSync(gradlePath)) {
    const g = fs.readFileSync(gradlePath, 'utf8');
    R.ok(
      'V13-V6 android/app/build.gradle versionCode 3 / versionName "1.3"',
      /versionCode\s+3\b/.test(g) && /versionName\s+"1\.3"/.test(g),
      (g.match(/versionCode[^\n]*|versionName[^\n]*/g) || []).join(' | '),
    );
  } else {
    R.info('V13-V6 未找到 android/app/build.gradle，跳过（Android 原生不在本轮 Web E2E 范围）');
  }
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_18_redo');
  const st = {};

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${BASE}`);
  await L.go(page, '/');
  await L.waitText(page, /今日已答/, 20000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);

  /* ================================================================ */
  /* S0 版本号（静态 + 我的页三处）                                     */
  /* ================================================================ */
  await R.section('S0 版本号', async () => {
    staticVersionChecks(R);

    await L.go(page, '/profile', 1000);
    const body = await page.locator('body').innerText();
    const rowAbout = await menuRow(page, '关于医考智练');
    R.ok('V13-V7 我的页「关于医考智练」菜单行 desc = 版本 v1.3', !!rowAbout && rowAbout.spans.includes('版本 v1.3'), JSON.stringify(rowAbout && rowAbout.spans));
    R.ok(
      'V13-V8 我的页页脚 = 医考智练 v1.3 · 离线刷题 · 数据本地存储',
      body.includes('医考智练 v1.3 · 离线刷题 · 数据本地存储'),
      (body.match(/医考智练[^\n]*/) || [''])[0],
    );
    R.ok('V13-V9 我的页无 1.0.0 / v1.0.0 残留', !/1\.0\.0/.test(body), (body.match(/[^\n]*1\.0\.0[^\n]*/) || [''])[0]);
    const rowSet = await menuRow(page, '设置');
    R.ok(
      'V13-V10 「设置」菜单行 desc 仍为字号信息（未被误改成版本号）',
      !!rowSet && /^当前字号 \d+px · 交互偏好$/.test(rowSet.spans[rowSet.spans.length - 1] || ''),
      JSON.stringify(rowSet && rowSet.spans),
    );
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await R.shot(page, '15-profile-footer-v1.3');

    await clickMenuRow(page, '关于医考智练');
    const dlg = await dialogText(page);
    const aboutMsg = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      const p = d ? d.querySelector('p') : null;
      return {
        title: d && d.querySelector('h3') ? (d.querySelector('h3').textContent || '').trim() : null,
        firstLine: p ? (p.textContent || '').split('\n')[0].trim() : null,
      };
    });
    R.ok('V13-V11 「关于医考智练」弹窗标题 = 关于医考智练', aboutMsg.title === '关于医考智练', String(aboutMsg.title));
    R.eq('V13-V12 关于弹窗消息首行 = 版本 v1.3', aboutMsg.firstLine, '版本 v1.3');
    R.ok('V13-V13 关于弹窗含「版本 v1.3」且无 1.0.0', /版本 v1\.3/.test(dlg) && !/1\.0\.0/.test(dlg));
    await R.shot(page, '16-about-version-v1.3');
    await clickDialogBtn(page, '知道了', { wait: 400 });
  });

  /* ================================================================ */
  /* S1 空态：无记录置灰、位置尺寸、0 题范围                             */
  /* ================================================================ */
  await R.section('S1 空态', async () => {
    await toSetup(page, `chapter=${enc(CH_ZERO)}`);
    const s = await setupInfo(page);
    R.eq('V13-1.1 章节「绪论」范围题数 = 2', s.scopeCount, 2);
    R.eq('V13-1.2 新库该章节 已做 0', s.doneCount, 0);
    R.eq('V13-1.3 新库该章节 未做 2', s.undoneCount, 2);

    const b = await waitRedoState(page, true);
    R.ok('V13-1.4 重做按钮存在且 aria-label/title = 重做（清空答题记录）', b.exists && b.aria === '重做（清空答题记录）' && b.title === '重做（清空答题记录）', JSON.stringify({ exists: b.exists, aria: b.aria }));
    R.ok('V13-1.5 按钮位于设置页顶栏右上角（标题行内）', b.inTopRight === true, JSON.stringify({ rect: b.rect, header: b.headerRect }));
    R.ok('V13-1.6 按钮 40×40（与 Aa/Pencil 同规格）', b.rect.w === 40 && b.rect.h === 40, JSON.stringify(b.rect));
    R.ok('V13-1.7 按钮内有图标（RotateCcw svg）', b.hasIcon === true);
    R.ok('V13-1.8 无记录 → disabled 且置灰（opacity 0.35）', b.disabled === true && b.opacity === '0.35', `disabled=${b.disabled} opacity=${b.opacity}`);
    const c = await clickRedo(page, 400);
    R.ok('V13-1.9 无记录点按钮无效、不弹窗', c.ok === false && c.reason === 'disabled' && (await dialogCount(page)) === 0, JSON.stringify(c));
    await R.shot(page, '01-redo-disabled-empty');

    // 范围为空（筛选后 0 题）：绪论只有 A1 → +type=A2 → 0 题
    await toSetup(page, `chapter=${enc(CH_ZERO)}&type=A2`);
    const s0 = await setupInfo(page);
    const b0 = await waitRedoState(page, true);
    R.eq('V13-1.10 空范围（绪论 ∩ A2）= 0 题', s0.scopeCount, 0);
    R.ok('V13-1.11 空范围 → 重做按钮 disabled、点击无弹窗', b0.disabled === true && (await clickRedo(page, 350)).ok === false && (await dialogCount(page)) === 0, JSON.stringify({ d: b0.disabled }));
  });

  /* ================================================================ */
  /* S2 仅背题浏览 / 仅进入未作答 → 仍置灰（最终口径）                    */
  /* ================================================================ */
  await R.section('S2 无真实记录的会话', async () => {
    await toSetup(page, `chapter=${enc(CH_ZERO)}&mode=recite`);
    const q = await startSession(page);
    const h = await quizHeader(page);
    R.ok(
      'V13-2.1 进入背题浏览（显示正确答案 + 解析 + 不计入统计提示）',
      !!q && q.mode === 'recite' && h.hasAnswerText && h.hasReciteTip,
      JSON.stringify({ mode: q && q.mode, h }),
    );
    st.reciteSid = q && q.sid;
    // 不点击任何选项
    await toSetup(page, `chapter=${enc(CH_ZERO)}`);
    const s = await setupInfo(page);
    R.eq('V13-2.2 背题浏览后 已做 仍为 0', s.doneCount, 0);
    const b = await waitRedoState(page, true);
    R.ok('V13-2.3 [最终口径] 仅背题浏览（answers 空）→ 重做按钮 disabled', b.disabled === true, `disabled=${b.disabled} opacity=${b.opacity} cursor=${b.cursor}`);
    const c = await clickRedo(page, 450);
    R.ok('V13-2.4 仅背题浏览点重做无效、不弹窗（不删会话）', c.ok === false && (await dialogCount(page)) === 0, JSON.stringify(c));
    const ses = await sessionOne(page, st.reciteSid);
    R.ok('V13-2.5 背题会话仍在（未被误删）', !!ses && ses.mode === 'recite', ses ? ses.mode : 'null');
    await R.shot(page, '02-redo-disabled-after-recite');

    // 仅进入顺序（不作答）→ 仍置灰
    await toSetup(page, `chapter=${enc(CH_ZERO)}&mode=seq`);
    const q2 = await startSession(page);
    st.seqNoAnsSid = q2 && q2.sid;
    R.ok('V13-2.6 进入顺序答题页（未作答）', !!q2 && q2.mode === 'seq' && q2.answerKeys === 0, JSON.stringify({ sid: q2 && q2.sid, mode: q2 && q2.mode }));
    await toSetup(page, `chapter=${enc(CH_ZERO)}`);
    const s2 = await setupInfo(page);
    const b2 = await waitRedoState(page, true);
    R.eq('V13-2.7 进入顺序未作答后 已做 仍为 0', s2.doneCount, 0);
    R.ok('V13-2.8 [最终口径] 仅进入顺序未作答 → 重做按钮 disabled', b2.disabled === true, `disabled=${b2.disabled}`);
    const c2 = await clickRedo(page, 400);
    R.ok('V13-2.9 仅进入顺序未作答点重做无效、不弹窗', c2.ok === false && (await dialogCount(page)) === 0, JSON.stringify(c2));

    // 只点选但未提交（answers.selected 有值、correct=null）→ 仍不算记录
    await toSetup(page, `chapter=${enc(CH_ZERO)}&mode=seq`);
    await L.go(page, `/quiz/${st.seqNoAnsSid}`, 1400);
    const qq = await curQuiz(page);
    await clickOption(page, ['A', 'B', 'C', 'D', 'E'].find((l) => !String(qq.answer).includes(l)));
    await sleep(400);
    await toSetup(page, `chapter=${enc(CH_ZERO)}`);
    const b3 = await waitRedoState(page, true);
    const ses3 = await sessionOne(page, st.seqNoAnsSid);
    const ans3 = ses3 && ses3.answers ? ses3.answers[qq.key] : null;
    R.ok('V13-2.10 只点选未提交（answers.selected 有值、correct=null）→ 按钮仍 disabled', b3.disabled === true, JSON.stringify({ disabled: b3.disabled, ans: ans3 && { sel: ans3.selected, c: ans3.correct } }));
    st.unjudgedKey = qq.key;
  });

  /* ================================================================ */
  /* S3 主场景：章节级重做（S = 循环系统疾病 / 心血管神经症，5 题）      */
  /* ================================================================ */
  await R.section('S3 造数据', async () => {
    // --- SA：顺序会话（答 Q1 错、Q2 对+收藏、Q3 对；跳 Q4 仅收藏） ---
    await toSetup(page, `chapter=${enc(CH_A)}&mode=seq`);
    let q = await startSession(page);
    st.sidSA = q.sid;
    R.ok('V13-3.1 进入章节 A 顺序会话（5 题）', q.mode === 'seq' && q.total === 5, JSON.stringify({ mode: q.mode, total: q.total }));

    const r1 = await answerCurrent(page, 'wrong');
    R.ok('V13-3.2 第 1 题故意答错并判分', r1.ok && r1.judge === 'wrong' && r1.disabledAll === true, JSON.stringify({ letter: r1.letter, judge: r1.judge }));
    st.q1Key = r1.qKey;

    await clickBottom(page, '下一题', { wait: 700 });
    const r2 = await answerCurrent(page, 'correct');
    R.ok('V13-3.3 第 2 题答对', r2.ok && r2.judge === 'correct', JSON.stringify({ letter: r2.letter, judge: r2.judge }));
    st.q2Key = r2.qKey;
    await clickFav(page);
    await sleep(300);
    let pr = await progressRows(page, BANK);
    st.favToast = await waitToast(page, /已收藏/, 2500);
    R.ok('V13-3.4 第 2 题收藏成功（progress.favorite=1 且有 attempts）', (pr.find((p) => p.key === st.q2Key) || {}).favorite === true && /已收藏/.test(String(st.favToast || '')), JSON.stringify(pr.find((p) => p.key === st.q2Key) || null));

    await clickBottom(page, '下一题', { wait: 700 });
    const r3 = await answerCurrent(page, 'correct');
    R.ok('V13-3.5 第 3 题答对', r3.ok && r3.judge === 'correct', JSON.stringify({ judge: r3.judge }));
    st.q3Key = r3.qKey;

    const j4 = await jumpTo(page, 4);
    q = await curQuiz(page);
    R.ok('V13-3.6 答题卡跳到第 4 题（未作答）', j4.ok && q.index === 3, JSON.stringify({ j4, idx: q.index }));
    await clickFav(page);
    await sleep(350);
    pr = await progressRows(page, BANK);
    const p4 = pr.find((p) => p.key === q.key);
    R.ok('V13-3.7 第 4 题仅收藏、不作答（attempts=0, favorite=1）', !!p4 && p4.favorite === true && p4.attempts === 0 && p4.lastTs === 0, JSON.stringify(p4 || null));
    st.q4Key = q.key;

    // --- SA2：章节模式会话，跳第 5 题作答后完成练习（finished） ---
    // v1.4 口径：章节练习与顺序练习共用刷题进度（PRD v1.4 §2.1），同范围进入会复用同一 active/finished 会话；
    // 因此这里断言「复用同一会话（同 id）且会话 mode 切到 chapter」，不再要求新建第二会话。
    await toSetup(page, `chapter=${enc(CH_A)}&mode=chapter`);
    q = await startSession(page);
    st.sidSA2 = q.sid;
    R.ok('V13-3.8 [v1.4 共享进度] 章节模式（mode=chapter）复用同范围同一会话（sid 同 SA）且 mode=chapter', !!q && q.sid === st.sidSA && q.mode === 'chapter', JSON.stringify({ sid: q.sid, sidSA: st.sidSA, mode: q.mode }));
    await jumpTo(page, 5);
    const r5 = await answerCurrent(page, 'correct');
    st.q5Key = r5.qKey;
    R.ok('V13-3.9 第二会话第 5 题答对', r5.ok && r5.judge === 'correct', JSON.stringify({ judge: r5.judge }));
    // 完成练习（若自动弹出总结 Sheet 则直接点返回题库详情）
    if ((await dialogCount(page)) === 0) await clickBottom(page, '完成练习', { exact: true, wait: 700 });
    const finTxt = await dialogText(page);
    R.ok('V13-3.10 末题点「完成练习」弹出「本次练习完成」总结', /本次练习完成/.test(finTxt), finTxt.replace(/\n/g, '|').slice(0, 80));
    await clickDialogBtn(page, '返回题库详情', { wait: 1200 });
    const sa2 = await sessionOne(page, st.sidSA2);
    R.ok('V13-3.11 第二会话已 finished', !!sa2 && sa2.status === 'finished', sa2 ? sa2.status : 'null');

    // --- SR：背题会话（只看不作答） ---
    await toSetup(page, `chapter=${enc(CH_A)}&mode=recite`);
    q = await startSession(page);
    st.sidSR = q.sid;
    R.ok('V13-3.12 章节 A 背题会话（只看不作答）', !!q && q.mode === 'recite' && q.answerKeys === 0, JSON.stringify({ sid: q.sid, mode: q.mode, ans: q.answerKeys }));

    // --- SB：另一章节 B 的顺序会话（答 2 题，1 对 1 错） ---
    await toSetup(page, `chapter=${enc(CH_B)}&mode=seq`);
    q = await startSession(page);
    st.sidSB = q.sid;
    const rb1 = await answerCurrent(page, 'correct');
    await clickBottom(page, '下一题', { wait: 700 });
    const rb2 = await answerCurrent(page, 'wrong');
    st.qbWrongKey = rb2.qKey;
    R.ok('V13-3.13 章节 B 顺序会话答 2 题（1 对 1 错）', rb1.ok && rb1.judge === 'correct' && rb2.ok && rb2.judge === 'wrong', JSON.stringify({ rb1: rb1.judge, rb2: rb2.judge }));

    // --- SX：跨章节会话（父章节 循环系统疾病）答 1 题 ---
    await toSetup(page, `chapter=${enc(CH_PARENT)}&mode=chapter`);
    q = await startSession(page);
    st.sidSX = q.sid;
    const rx = await answerCurrent(page, 'wrong');
    st.qxKey = rx.qKey;
    R.ok('V13-3.14 父章节跨章节会话答 1 题', !!q && q.total > 5 && rx.ok, JSON.stringify({ sid: q.sid, total: q.total, key: rx.qKey }));

    // --- EXAM：章节 A 模拟考（答第 1 题正确 → 交卷） ---
    await toSetup(page, `chapter=${enc(CH_A)}&mode=exam`);
    await L.waitText(page, /模拟考试设置|开始模拟考试/, 12000);
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 2200 });
    q = await curQuiz(page);
    st.examSid = q.sid;
    R.ok('V13-3.15 章节 A 模拟考会话（exam, 5 题）', !!q && q.mode === 'exam' && q.total === 5, JSON.stringify({ sid: q.sid, mode: q.mode, total: q.total }));
    const qe = await curQuiz(page);
    // 答第 1 题（正确选项），点选即选中，不判分
    const rightLetter = ['A', 'B', 'C', 'D', 'E'].find((l) => String(qe.answer).includes(l));
    const ce = await clickOption(page, rightLetter);
    R.ok('V13-3.16 模拟考第 1 题点选正确项（不判分）', ce.ok, JSON.stringify(ce));
    await sleep(300);
    await jumpTo(page, 5);
    await L.clickBtn(page, '交卷', { wait: 700 });
    const cf = await dialogText(page);
    R.ok('V13-3.17 交卷确认弹窗', /确认交卷/.test(cf), cf.replace(/\n/g, '|').slice(0, 60));
    await clickDialogBtn(page, '确认交卷', { wait: 2400 });
    const resTxt = await page.locator('body').innerText();
    R.ok('V13-3.18 交卷后进入模拟考成绩页', /#\/exam-result\//.test(page.url()) && /模拟考成绩/.test(resTxt), `url=${page.url()}`.slice(0, 90));
    st.examResultText = resTxt;
    const examRow = await sessionOne(page, st.examSid);
    R.ok('V13-3.19 模拟考会话 finished 且含 result.score', !!examRow && examRow.status === 'finished' && !!examRow.result && typeof examRow.result.score === 'number', JSON.stringify({ status: examRow && examRow.status, score: examRow && examRow.result && examRow.result.score }));
    R.info(`模拟考成绩：${examRow && examRow.result ? JSON.stringify({ score: examRow.result.score, correct: examRow.result.correctCount, total: examRow.result.total }) : 'null'}`);
  });

  await R.section('S3 重做前状态与确认弹窗', async () => {
    // 触发一次退出自动备份（快照 = 重做前状态，用于 #7 回滚验证）
    await L.go(page, '/', 900);
    await setVisibility(page, 'hidden');
    await sleep(1300);
    await backToForeground(page);
    await sleep(300);

    await toSetup(page, `chapter=${enc(CH_A)}`);
    const s = await setupInfo(page);
    st.preSetup = s;
    R.eq('V13-3.20 重做前章节 A 范围 5 题', s.scopeCount, 5);
    R.eq('V13-3.21 重做前 已做 4（Q1/Q2/Q3/Q5）', s.doneCount, 4);
    R.eq('V13-3.22 重做前 未做 1（Q4 仅收藏）', s.undoneCount, 1);
    R.ok('V13-3.23 重做前有「继续上次：第 x / 5 题」', s.hasContinue === true && s.continueTotal === 5, JSON.stringify({ c: s.continueText }));
    R.ok('V13-3.24 重做前「最近练习记录」含 章节练习/背题模式/模拟考试', /章节练习/.test(s.recent.rows.join('|')) && /背题模式/.test(s.recent.rows.join('|')) && /模拟考试/.test(s.recent.rows.join('|')), s.recent.rows.join(' || ').slice(0, 200));

    const b = await waitRedoState(page, false);
    R.ok('V13-3.25 有真实记录 → 重做按钮可点（opacity 1）', b.disabled === false && b.opacity === '1', JSON.stringify({ d: b.disabled, o: b.opacity }));

    st.pre = await snap(page, BANK);
    st.autoPre = st.pre.autos;
    st.rawSB = await sessionOne(page, st.sidSB);
    st.rawExam = await sessionOne(page, st.examSid);
    R.ok('V13-3.26 退出后台已生成自动备份快照（最新 trigger=exit）', st.autoPre.length > 0 && st.autoPre[0].trigger === 'exit', JSON.stringify(st.autoPre.map((r) => r.trigger)));

    // S 集合 = 会话 SA 的 items（= 章节 A 全部 5 题）
    const sa = await sessionOne(page, st.sidSA);
    st.S = sa.items.slice();
    const sSet = new Set(st.S);
    R.info(`重做前 sessions：${JSON.stringify(st.pre.sessions.map((x) => ({ id: x.id.slice(0, 14), mode: x.mode, st: x.status, ans: x.answerKeys, isect: x.items.some((k) => sSet.has(k)) })))}`);
    R.eq('V13-3.27 重做范围 S = 章节 A 全部 5 个 key', st.S.length, 5);
    st.recordedExpect = recordedKeys(st.pre, sSet);
    R.info(`recorded(真实答题痕迹) = ${st.recordedExpect.size} → [${[...st.recordedExpect].map((k) => k.split('::')[1]).join(',')}]`);
    R.eq('V13-3.28 真实记录 = 4 题（Q1/Q2/Q3/Q5；Q4 仅收藏不计）', st.recordedExpect.size, 4);

    // 点开确认弹窗
    const c = await clickRedo(page, 500);
    R.ok('V13-3.29 点重做按钮弹出确认弹窗', c.ok === true && (await dialogCount(page)) === 1, JSON.stringify(c));
    const d = await redoDialog(page);
    st.dlg = d;
    R.ok('V13-3.30 弹窗标题 = 重做（清空答题记录）？', d.title === '重做（清空答题记录）？', d.title);
    R.ok('V13-3.31 弹窗正文第一行：将清空当前范围内 5 题的答题记录，这些题可以重新练习。', /^将清空当前范围内 5 题的答题记录，这些题可以重新练习。$/.test(d.messageLines[0] || ''), d.messageLines[0]);
    R.eq('V13-3.32 弹窗范围行（题库名 · 章节 · 题型 + 共 5 题）', d.messageLines[1], `范围：${BANK_NAME} · 心血管神经症 · 全部题型（共 5 题）`);
    R.ok('V13-3.33 弹窗含「将清除：…错题本中该范围内的错题…每日统计按剩余记录重算」', /^将清除：答题次数与正确率、已做数、错题本中该范围内的错题、与该范围相关的练习进度与最近练习记录；每日统计按剩余记录重算。$/.test(d.messageLines[2] || ''), d.messageLines[2]);
    R.ok('V13-3.34 弹窗含「将保留：收藏夹、题库与题目、自动备份（如需找回可从「我的 → 自动备份」恢复）」', /^将保留：收藏夹、题库与题目、自动备份（如需找回可从「我的 → 自动备份」恢复）。$/.test(d.messageLines[3] || ''), d.messageLines[3]);
    R.eq('V13-3.35 弹窗末行「操作不可撤销，确定继续吗？」', d.messageLines[4], '操作不可撤销，确定继续吗？');
    R.ok('V13-3.36 弹窗 5 行（white-space: pre-line）', d.messageLines.length === 5 && d.whiteSpace === 'pre-line', `lines=${d.messageLines.length} ws=${d.whiteSpace}`);
    const btnCancel = d.btns.find((x) => x.text === '取消');
    const btnOk = d.btns.find((x) => x.text === '清空并重做');
    R.ok('V13-3.37 弹窗按钮 = 取消 / 清空并重做（危险色）', !!btnCancel && !!btnOk && btnOk.danger === true && btnOk.disabled === false && btnCancel.disabled === false, JSON.stringify(d.btns.map((x) => [x.text, x.danger, x.disabled])));
    await R.shot(page, '03-redo-confirm-dialog');

    // 点取消 → DB 零变化、无「已清空」Toast
    const toastsBefore = (await readToasts(page)).filter((t) => /已清空/.test(t)).length;
    await clickDialogBtn(page, '取消', { wait: 500 });
    const postCancel = await snap(page, BANK);
    R.ok('V13-3.38 取消后弹窗关闭', (await dialogCount(page)) === 0);
    R.ok(
      'V13-3.39 取消后 DB 零变化（progress / attempts / sessions / daily / autoBackups 全等）',
      JSON.stringify(normProg(postCancel.progress)) === JSON.stringify(normProg(st.pre.progress)) &&
        JSON.stringify(normAtt(postCancel.attempts)) === JSON.stringify(normAtt(st.pre.attempts)) &&
        sameSet(postCancel.sessions.map((x) => x.id), st.pre.sessions.map((x) => x.id)) &&
        JSON.stringify(postCancel.daily) === JSON.stringify(st.pre.daily) &&
        JSON.stringify(postCancel.autos.map((x) => x.id)) === JSON.stringify(st.pre.autos.map((x) => x.id)),
      JSON.stringify({ p: postCancel.progress.length, a: postCancel.attempts.length, s: postCancel.sessions.length, d: postCancel.daily.length }),
    );
    const toastsAfterCancel = (await readToasts(page)).filter((t) => /已清空/.test(t)).length;
    R.eq('V13-3.40 取消后无「已清空」Toast', toastsAfterCancel, toastsBefore);
    const btnAfterCancel = await redoBtnInfo(page);
    R.ok('V13-3.41 取消后按钮仍可点（记录未变）', btnAfterCancel.disabled === false);
  });

  await R.section('S3 确认重做：Toast + DB 校验', async () => {
    const c = await clickRedo(page, 450);
    R.ok('V13-3.42 再次点重做打开弹窗', c.ok === true && (await dialogCount(page)) === 1, JSON.stringify(c));
    const preConfirm = await redoDialog(page);
    R.ok('V13-3.43 确认前按钮文案 = 清空并重做（非忙碌态）', preConfirm.btns.some((x) => x.text === '清空并重做' && !x.disabled), JSON.stringify(preConfirm.btns.map((x) => x.text)));

    // 确认（同时抓一次 loading 态，仅记录不硬断言）
    await page.evaluate(() => {
      const dd = [...document.querySelectorAll('[role="dialog"]')].pop();
      const b = [...dd.querySelectorAll('button')].find((x) => (x.textContent || '').includes('清空并重做'));
      b.click();
    });
    await sleep(120);
    const busy = await page.evaluate(() => {
      const dd = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!dd) return { closed: true };
      return {
        closed: false,
        btns: [...dd.querySelectorAll('button')].map((b) => ({ t: (b.innerText || '').trim(), d: !!b.disabled })),
        hasOverlay: true,
      };
    });
    R.info(`确认后 ~120ms 弹窗状态（供参考，不作硬断言）: ${JSON.stringify(busy)}`);

    const toast = await waitToast(page, /已清空 \d+ 题的答题记录/, 8000);
    R.eq('V13-3.44 Toast 文案（N = recorded = 4，不是范围题数 5）', toast, `已清空 ${st.recordedExpect.size} 题的答题记录`);
    R.ok('V13-3.45 重做完成后弹窗关闭', (await dialogCount(page)) === 0);
    await R.shot(page, '04-redo-success-toast');

    // 页面即时刷新（同一页面，不刷新）
    const s = await setupInfo(page);
    st.postSetup = s;
    R.eq('V13-3.46 重做后（未刷新）已做 = 0', s.doneCount, 0);
    R.eq('V13-3.47 重做后（未刷新）未做 = 5', s.undoneCount, 5);
    R.ok('V13-3.48 重做后「继续上次」消失', s.hasContinue === false, JSON.stringify({ c: s.continueText }));
    const rec = s.recent.rows.join('|');
    // 说明：范围外的陈旧会话（绪论 2 题，第 1 / 2 题）仍会出现在「最近练习记录」；此处核对被删的章节 A 会话（5 题）已消失
    R.ok(
      'V13-3.49 最近练习记录：章节 A 相关会话消失（无「章节练习」行、无「第 x / 5 题」行）',
      !/章节练习/.test(rec) && !/第\s*\d+\s*\/\s*5\s*题/.test(rec),
      rec.slice(0, 240),
    );
    R.ok(
      'V13-3.50 最近练习记录：不相关会话保留（B 章节顺序练习 第 2 / 3 题 + 模拟考试 20 分）',
      /模拟考试 · \d+ 分/.test(rec) && /顺序练习 · 进行中 · 第 2 \/ 3 题/.test(rec),
      rec.slice(0, 240),
    );
    const bAfter = await waitRedoState(page, true);
    R.ok('V13-3.51 重做后已无记录 → 按钮再次 disabled', bAfter.disabled === true, `disabled=${bAfter.disabled}`);
    await R.shot(page, '05-setup-after-redo');

    const post = await snap(page, BANK);
    st.post = post;

    // ---- DB 断言 ----
    const sSet = new Set(st.S);
    const preFavInS = st.pre.progress.filter((p) => sSet.has(p.key) && p.favorite);
    const preNonSProg = st.pre.progress.filter((p) => !sSet.has(p.key));
    const postProgMap = new Map(post.progress.map((p) => [p.key, p]));

    // 1) S 内非收藏 progress 行删除；收藏行保留并重置
    const nonFavInS = st.pre.progress.filter((p) => sSet.has(p.key) && !p.favorite);
    R.ok('V13-3.52 S 内非收藏 progress 行全部删除（Q1/Q3/Q5）', nonFavInS.every((p) => !postProgMap.has(p.key)) && nonFavInS.length === 3, JSON.stringify(nonFavInS.map((p) => [p.key.split('::')[1], postProgMap.has(p.key)])));
    const favChecks = preFavInS.map((p) => {
      const q = postProgMap.get(p.key);
      return {
        key: p.key,
        kept: !!q,
        favorite: q && q.favorite,
        favTsSame: q && q.favTs === p.favTs,
        zeroed: q && q.attempts === 0 && q.correctCount === 0 && q.wrongCount === 0 && q.lastSelected === '' && q.lastCorrect === false && q.lastTs === 0 && q.inWrong === false && q.mastered === false,
        preFav: p.favorite,
      };
    });
    R.ok('V13-3.53 S 内收藏行保留（Q2 已答收藏、Q4 仅收藏共 2 行）', preFavInS.length === 2 && favChecks.every((x) => x.kept && x.favorite === true), JSON.stringify(favChecks));
    R.ok('V13-3.54 收藏行 resetToFavoriteOnly（attempts/correctCount/wrongCount/lastSelected/lastCorrect/lastTs/inWrong/mastered 归零，favorite/favTs 原样）', favChecks.every((x) => x.zeroed && x.favTsSame), JSON.stringify(favChecks));
    const q2Pre = st.pre.progress.find((p) => p.key === st.q2Key);
    const q2Post = postProgMap.get(st.q2Key);
    R.ok('V13-3.55 已答收藏题 Q2：重做前 attempts>0 且 favorite=1 → 重做后 attempts=0 且 favorite=1', !!q2Pre && q2Pre.attempts >= 1 && q2Pre.favorite === true && !!q2Post && q2Post.attempts === 0 && q2Post.favorite === true, JSON.stringify({ pre: q2Pre && { a: q2Pre.attempts, f: q2Pre.favorite }, post: q2Post && { a: q2Post.attempts, f: q2Post.favorite } }));

    // 2) 非 S 的 progress 行不变
    const postNonSProg = post.progress.filter((p) => !sSet.has(p.key));
    R.ok(
      'V13-3.56 其它章节 progress 行不受影响（逐字段相等）',
      JSON.stringify(normProg(postNonSProg)) === JSON.stringify(normProg(preNonSProg)),
      JSON.stringify({ pre: preNonSProg.length, post: postNonSProg.length }),
    );
    R.ok('V13-3.57 其它章节 progress 含 B 章节与父章节其它子章节的记录', preNonSProg.length >= 3 && preNonSProg.some((p) => p.key === st.qbWrongKey), `nonS=${preNonSProg.map((p) => p.key.split('::')[1]).join(',')}`);

    // 3) attempts：S 内全删（含 exam 产生），S 外逐条不变
    R.ok('V13-3.58 attempts 中无 S 内 key 行', post.attempts.every((a) => !sSet.has(a.key)), JSON.stringify(post.attempts.filter((a) => sSet.has(a.key)).map((a) => a.key)));
    R.ok(
      'V13-3.59 attempts 中 S 外行逐条不变（含条数/字段）',
      JSON.stringify(normAtt(post.attempts.filter((a) => !sSet.has(a.key)))) === JSON.stringify(normAtt(st.pre.attempts.filter((a) => !sSet.has(a.key)))),
      JSON.stringify({ pre: st.pre.attempts.filter((a) => !sSet.has(a.key)).length, post: post.attempts.filter((a) => !sSet.has(a.key)).length }),
    );
    R.ok('V13-3.60 删除的 attempts 含 mode=exam 的行（模拟考作答痕迹同步清除）', st.pre.attempts.some((a) => a.mode === 'exam' && sSet.has(a.key)) && !post.attempts.some((a) => a.mode === 'exam'), `preExam=${st.pre.attempts.filter((a) => a.mode === 'exam').length} postExam=${post.attempts.filter((a) => a.mode === 'exam').length}`);

    // 4) sessions：交集非 exam 整条删；exam 与不相关会话保留；逐字段核对保留会话
    const expectedDel = st.pre.sessions.filter((s) => s.mode !== 'exam' && s.items.some((k) => sSet.has(k))).map((s) => s.id);
    const expectedKeep = st.pre.sessions.filter((s) => s.mode === 'exam' || !s.items.some((k) => sSet.has(k))).map((s) => s.id);
    // v1.4 共享进度下 SA2 与 SA 为同一会话（3.8），去重后应删 3 条：共享会话 SA(=SA2) / SR 背题 / SX 父章节
    const delIds = [...new Set([st.sidSA, st.sidSA2, st.sidSR, st.sidSX])];
    R.ok(
      'V13-3.61 [v1.4 共享进度去重] 交集非 exam 会话整条删除（SA=SA2 共享会话 / SR 背题 / SX 跨章节父章节 共 3 条），其余保留',
      sameSet(post.sessions.map((s) => s.id), expectedKeep) && expectedDel.length === delIds.length && delIds.every((id) => expectedDel.includes(id)),
      JSON.stringify({ del: expectedDel.length, delIds: delIds.length, keep: expectedKeep.length, post: post.sessions.map((s) => s.id) }),
    );
    R.ok('V13-3.62 无作答的背题会话 SR 也被整条删除（会话整删口径）', !post.sessions.some((s) => s.id === st.sidSR), JSON.stringify(post.sessions.map((s) => [s.id, s.mode])));
    R.ok('V13-3.63 不相关章节会话 SB（顺序·B）保留', post.sessions.some((s) => s.id === st.sidSB), JSON.stringify(post.sessions.map((s) => s.id)));
    R.ok('V13-3.64 模拟考会话（mode=exam）保留', post.sessions.some((s) => s.id === st.examSid && s.mode === 'exam'), JSON.stringify(post.sessions.map((s) => [s.id, s.mode])));
    const rawSB2 = await sessionOne(page, st.sidSB);
    const rawExam2 = await sessionOne(page, st.examSid);
    R.ok(
      'V13-3.65 保留会话 SB 逐字段不变（answers/items/index/status/signature 全等）',
      JSON.stringify(rawSB2) === JSON.stringify(st.rawSB),
      JSON.stringify({ preAns: Object.keys((st.rawSB && st.rawSB.answers) || {}).length, postAns: Object.keys((rawSB2 && rawSB2.answers) || {}).length, preIdx: st.rawSB && st.rawSB.index, postIdx: rawSB2 && rawSB2.index }),
    );
    R.ok(
      'V13-3.65b 模拟考会话逐字段不变（result / answers / items 保留，成绩单不受影响）',
      JSON.stringify(rawExam2) === JSON.stringify(st.rawExam) && !!rawExam2 && !!rawExam2.result,
      JSON.stringify({ score: rawExam2 && rawExam2.result && rawExam2.result.score, status: rawExam2 && rawExam2.status }),
    );

    // 5) daily 与剩余 attempts 汇总一致
    const expDaily = dailyFromAttempts(post.attempts);
    R.ok(
      'V13-3.66 daily 按剩余 attempts 全量重建（逐行/逐字段一致）',
      JSON.stringify(post.daily) === JSON.stringify(expDaily),
      JSON.stringify({ got: post.daily, exp: expDaily }).slice(0, 300),
    );
    R.ok(
      'V13-3.67 今日统计同步下降（attempts 减少 + durationMs 减少）',
      (() => {
        const tk = todayKey();
        const a = st.pre.daily.find((d) => d.date === tk) || { attempts: 0, correct: 0, durationMs: 0 };
        const b = post.daily.find((d) => d.date === tk) || { attempts: 0, correct: 0, durationMs: 0 };
        return b.attempts < a.attempts && b.durationMs <= a.durationMs;
      })(),
      JSON.stringify({ pre: st.pre.daily, post: post.daily }).slice(0, 260),
    );

    // 6) banks / questions / kv / autoBackups 不变
    R.ok(
      'V13-3.68 banks/questions/kv 逐项不变（题库与题目签名一致）',
      JSON.stringify(post.sig) === JSON.stringify(st.pre.sig) && JSON.stringify(post.kv) === JSON.stringify(st.pre.kv),
      JSON.stringify({ preQ: st.pre.sig.qCount, postQ: post.sig.qCount, preBanks: st.pre.sig.banks.length, postBanks: post.sig.banks.length }),
    );
    R.ok(
      'V13-3.69 autoBackups 条数与 id 完全不变（历史快照保留，供回滚）',
      JSON.stringify(post.autos.map((r) => r.id)) === JSON.stringify(st.pre.autos.map((r) => r.id)),
      JSON.stringify({ pre: st.pre.autos.map((r) => r.id), post: post.autos.map((r) => r.id) }),
    );
    R.eq('V13-3.70 题库总数不变（仍 4 个内置库 / 20713 题）', `${post.sig.banks.length}/${post.sig.qCount}`, `4/${st.pre.sig.qCount}`);
    R.ok('V13-3.71 题库题目总数与重做前一致（20713）', post.sig.qCount === 20713, String(post.sig.qCount));
  });

  await R.section('S3 重做后 UI 即时性与各页', async () => {
    const post = st.post;
    const sSet = new Set(st.S);
    const tk = todayKey();

    // 首页（不刷新，仅 hash 路由）
    await L.go(page, '/', 1200);
    await L.waitText(page, /今日已答/, 12000);
    const M = await metricCards(page, HOME_LABELS);
    const mv = (k) => metricVal(M[k]);
    const dailyToday = post.daily.find((d) => d.date === tk) || { attempts: 0, correct: 0, durationMs: 0 };
    const totalAtt = post.attempts.length;
    const totalCorr = post.attempts.filter((a) => a.correct).length;
    R.eq('V13-3.72 首页「今日已答」= 重建后 daily 今日 attempts', mv('今日已答'), String(dailyToday.attempts));
    R.eq('V13-3.73 首页「累计已答」= 剩余 attempts 总数', mv('累计已答'), String(totalAtt));
    R.ok('V13-3.74 首页累计已答 < 重做前（同步下降）', totalAtt < st.pre.attempts.length, JSON.stringify({ pre: st.pre.attempts.length, post: totalAtt }));
    R.eq(
      'V13-3.75 首页「今日正确率」= 剩余 attempts 汇总口径',
      mv('今日正确率'),
      dailyToday.attempts > 0 ? `${Math.round((dailyToday.correct / dailyToday.attempts) * 1000) / 10}%` : '—',
    );
    R.ok('V13-3.76 首页「累计正确率」与剩余 attempts 口径一致', totalAtt > 0 ? mv('累计正确率') === `${Math.round((totalCorr / totalAtt) * 1000) / 10}%` : mv('累计正确率') === '—', `${mv('累计正确率')} vs ${totalAtt}/${totalCorr}`);
    await R.shot(page, '06-home-after-redo');

    // 题库详情：已做数下降（题库卡片）
    await L.go(page, `/bank/${BANK}`, 1300);
    const bankTxt = await page.locator('body').innerText();
    const doneM = /已做\s*(\d+)/.exec(bankTxt.replace(/\s+/g, ' '));
    const donePost = doneM ? Number(doneM[1]) : null;
    const postDoneAll = post.progress.filter((p) => p.attempts > 0).length;
    R.eq('V13-3.77 题库详情「已做」= 重做后 attempts>0 的 progress 行数', donePost, postDoneAll);
    R.ok('V13-3.78 题库详情「已做」较重做前下降', postDoneAll < st.pre.progress.filter((p) => p.attempts > 0).length, JSON.stringify({ pre: st.pre.progress.filter((p) => p.attempts > 0).length, post: postDoneAll }));
    await R.shot(page, '07-bank-detail-after-redo');

    // 统计页
    await L.go(page, '/stats', 1300);
    await L.waitText(page, /累计已答|学习统计/, 12000);
    const S = await metricCards(page, STATS_LABELS);
    const postWrong = post.progress.filter((p) => p.inWrong && !p.mastered).length;
    const postFav = post.progress.filter((p) => p.favorite).length;
    R.eq('V13-3.79 统计页「累计已答」= 剩余 attempts 总数', metricVal(S['累计已答']), String(totalAtt));
    R.eq('V13-3.80 统计页「错题数」= 重做后 inWrong 且未掌握', metricVal(S['错题数']), String(postWrong));
    R.eq('V13-3.81 统计页「收藏数」不变（= 收藏 progress 行数）', metricVal(S['收藏数']), String(postFav));
    R.ok('V13-3.82 统计页错题数较重做前下降', postWrong < st.pre.progress.filter((p) => p.inWrong && !p.mastered).length, JSON.stringify({ pre: st.pre.progress.filter((p) => p.inWrong && !p.mastered).length, post: postWrong }));
    await R.shot(page, '08-stats-after-redo');

    // 收藏夹：收藏题仍在（Q2、Q4 题干可检索）
    const qs = await questionsByKeys(page, [st.q2Key, st.q4Key, st.q1Key, st.qbWrongKey]);
    await L.go(page, '/favorites', 1300);
    const favTxt = normText(await page.locator('body').innerText());
    R.ok('V13-3.83 收藏夹仍含已答收藏题 Q2 题干', favTxt.includes(normText(qs[st.q2Key].stem).slice(0, 14)), normText(qs[st.q2Key].stem).slice(0, 20));
    R.ok('V13-3.84 收藏夹仍含仅收藏题 Q4 题干', favTxt.includes(normText(qs[st.q4Key].stem).slice(0, 14)), normText(qs[st.q4Key].stem).slice(0, 20));
    await R.shot(page, '09-favorites-kept');

    // 错题本：S 内错题（Q1）消失、其它章节错题（B）仍在
    await L.go(page, '/wrong', 1300);
    const wrongTxt = normText(await page.locator('body').innerText());
    R.ok('V13-3.85 错题本中该范围内错题 Q1 已消失', !wrongTxt.includes(normText(qs[st.q1Key].stem).slice(0, 14)), normText(qs[st.q1Key].stem).slice(0, 20));
    R.ok('V13-3.86 错题本中其它章节错题（B 章节）仍在', wrongTxt.includes(normText(qs[st.qbWrongKey].stem).slice(0, 14)), normText(qs[st.qbWrongKey].stem).slice(0, 20));
    await R.shot(page, '10-wrong-book-after-redo');

    // 旧会话链接 → 练习记录不存在
    await L.go(page, `/quiz/${st.sidSA}`, 1300);
    const nf = await page.locator('body').innerText();
    R.ok('V13-3.87 访问被删除会话旧链接 → 「练习记录不存在」空态', /练习记录不存在/.test(nf), nf.replace(/\s+/g, ' ').slice(0, 80));
    await R.shot(page, '11-quiz-not-found');
    await L.go(page, `/quiz/${st.sidSR}`, 1200);
    const nf2 = await page.locator('body').innerText();
    R.ok('V13-3.88 无作答背题会话被删后旧链接同样为空态', /练习记录不存在/.test(nf2), nf2.replace(/\s+/g, ' ').slice(0, 60));

    // 模拟考成绩单仍可打开
    await L.go(page, `/exam-result/${st.examSid}`, 1400);
    const er = await page.locator('body').innerText();
    R.ok('V13-3.89 模拟考成绩单仍可打开（模拟考成绩 / 正确题数 / 正确率）', /模拟考成绩/.test(er) && /正确题数/.test(er) && /正确率/.test(er), er.replace(/\s+/g, ' ').slice(0, 80));
    await R.shot(page, '12-exam-result-kept');

    // 页面刷新后一致
    await toSetup(page, `chapter=${enc(CH_A)}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(600);
    const s2 = await setupInfo(page);
    R.ok('V13-3.90 刷新后设置页仍 已做 0 · 未做 5', s2.doneCount === 0 && s2.undoneCount === 5, JSON.stringify({ d: s2.doneCount, u: s2.undoneCount }));
    R.ok('V13-3.91 刷新后仍未记录 → 重做按钮 disabled', (await waitRedoState(page, true)).disabled === true);
  });

  await R.section('S3 autoBackups 回滚验证（#7）', async () => {
    // 说明：本脚本重做后做过一次 reload（会再产生一对 exit+open 快照，内容为重做后状态），
    // 因此回滚目标按「payload 内容 = 重做前状态」定位，不假定一定是列表第 1 项。
    await L.go(page, '/profile', 1200);
    // 等 open 快照异步落库稳定（避免读到「正在进行中」的快照数量）
    let autosNow = await autoBrief(page);
    for (let i = 0; i < 8; i++) {
      await sleep(350);
      const again = await autoBrief(page);
      const same = again.length === autosNow.length && again.every((r, k) => r.id === autosNow[k].id);
      autosNow = again;
      if (same) break;
    }
    st.autosBeforeRestore = autosNow.map((r) => r.id);
    let targetIdx = -1;
    let payload = null;
    for (let i = 0; i < autosNow.length; i++) {
      const p = await autoPayload(page, autosNow[i].id);
      if (
        p &&
        p.data.attempts.length === st.pre.attempts.length &&
        p.data.progress.length === st.pre.progress.length &&
        p.data.sessions.length === st.pre.sessions.length
      ) {
        targetIdx = i;
        payload = p;
        break;
      }
    }
    R.ok(
      `V13-3.91b 定位到内容 = 重做前状态的自动备份快照（列表第 ${targetIdx + 1} 项）`,
      targetIdx >= 0,
      JSON.stringify(autosNow.map((r) => [r.id, r.trigger, r.counts && r.counts.attempts])),
    );
    await clickMenuRow(page, '自动备份');
    const si = await H.sheetInfo(page);
    R.ok(
      'V13-3.92 自动备份弹层打开：含「退出或切后台」来源快照、每项有「恢复」按钮',
      !!si && si.rows.length === autosNow.length && si.restoreButtons === si.rows.length && si.rows.some((x) => x.spans.includes('退出或切后台')),
      si ? JSON.stringify(si.rows.map((x) => x.spans)).slice(0, 240) : 'null',
    );
    R.ok(
      'V13-3.93 目标快照 payload 含重做前的 attempts/progress/sessions（条数逐项一致）',
      !!payload && payload.data.attempts.length === st.pre.attempts.length && payload.data.progress.length === st.pre.progress.length && payload.data.sessions.length === st.pre.sessions.length,
      JSON.stringify(payload && { a: payload.data.attempts.length, p: payload.data.progress.length, s: payload.data.sessions.length }),
    );
    await R.shot(page, '13-auto-backup-sheet');
    const r1 = await clickRestoreItem(page, targetIdx);
    R.ok('V13-3.92b 点目标快照「恢复」弹出确认框', r1 === true && (await dialogCount(page)) === 1, JSON.stringify({ r1, d: await dialogCount(page) }));
    const dlg = await dialogText(page);
    R.ok('V13-3.94 确认弹窗为「恢复自动备份？」含「覆盖并恢复」', /恢复自动备份？/.test(dlg) && /覆盖并恢复/.test(dlg), dlg.replace(/\n/g, '|').slice(0, 120));
    await clickDialogBtn(page, '覆盖并恢复', { wait: 600 });
    const toast = await waitToast(page, /已从自动备份恢复/, 8000);
    R.ok('V13-3.95 恢复成功 Toast「已从自动备份恢复」', !!toast && /已从自动备份恢复/.test(toast), String(toast));
    await sleep(900);

    const restored = await snap(page, BANK);
    R.ok('V13-3.96 恢复后 attempts 条数回到重做前', restored.attempts.length === st.pre.attempts.length, `${restored.attempts.length} vs ${st.pre.attempts.length}`);
    R.ok('V13-3.97 恢复后 progress 逐字段回到重做前（含错题/收藏/已做数）', JSON.stringify(normProg(restored.progress)) === JSON.stringify(normProg(st.pre.progress)), JSON.stringify({ pre: st.pre.progress.length, got: restored.progress.length }));
    R.ok('V13-3.98 恢复后 sessions 回到重做前（被删会话回来）', sameSet(restored.sessions.map((s) => s.id), st.pre.sessions.map((s) => s.id)), JSON.stringify({ got: restored.sessions.map((s) => s.id) }));
    R.ok('V13-3.99 恢复后 daily 回到重做前', JSON.stringify(restored.daily) === JSON.stringify(st.pre.daily), JSON.stringify(restored.daily).slice(0, 160));
    R.ok(
      'V13-3.100 恢复后题库/题目不变（banks/qCount/qHash/qStemSum/seededVersion 一致），自动备份行不变（恢复不新增/不删除快照）',
      restored.sig.qCount === st.pre.sig.qCount &&
        restored.sig.qHash === st.pre.sig.qHash &&
        restored.sig.qStemSum === st.pre.sig.qStemSum &&
        JSON.stringify(restored.sig.banks) === JSON.stringify(st.pre.sig.banks) &&
        restored.sig.seededVersion === st.pre.sig.seededVersion &&
        JSON.stringify(restored.autos.map((r) => r.id)) === JSON.stringify(st.autosBeforeRestore),
      JSON.stringify({
        q: restored.sig.qCount,
        qHash: [restored.sig.qHash, st.pre.sig.qHash],
        banksSame: JSON.stringify(restored.sig.banks) === JSON.stringify(st.pre.sig.banks),
        seeded: [restored.sig.seededVersion, st.pre.sig.seededVersion],
        kvKeys: [st.pre.sig.kvKeys, restored.sig.kvKeys],
        autos: restored.autos.length,
        before: st.autosBeforeRestore,
        after: restored.autos.map((r) => r.id),
      }),
    );

    await toSetup(page, `chapter=${enc(CH_A)}`);
    const s = await setupInfo(page);
    R.ok('V13-3.101 恢复后章节 A 设置页回到 已做 4 · 未做 1 且「继续上次」回来', s.doneCount === 4 && s.undoneCount === 1 && s.hasContinue === true, JSON.stringify({ d: s.doneCount, u: s.undoneCount, c: s.continueText }));
    R.ok('V13-3.102 恢复后重做按钮可点', (await waitRedoState(page, false)).disabled === false);
    await R.shot(page, '14-restored-after-rollback');
  });

  /* ================================================================ */
  /* S4 混合场景：真实记录 1 条 + 未作答会话；N=recorded ≠ 范围题数        */
  /* ================================================================ */
  await R.section('S4 N=recorded（章节 X 混合筛选）', async () => {
    // S4-A：先只做 chapter=X ∩ type=A1 的 3 题会话，答 1 题
    await toSetup(page, `chapter=${enc(CH_X)}&type=A1&mode=seq`);
    const sA = await setupInfo(page);
    R.eq('V13-4.1 章节 X ∩ A1 范围 = 3 题', sA.scopeCount, 3);
    let q = await startSession(page);
    st.sidX1 = q.sid;
    const r = await answerCurrent(page, 'correct');
    R.ok('V13-4.2 章节 X（A1）第 1 题答对', r.ok && r.judge === 'correct', JSON.stringify({ judge: r.judge }));
    st.qx1Key = r.qKey;
    // 不做第 2/3 题，直接返回（answers 只有 1 条已判定）
    await toSetup(page, `chapter=${enc(CH_X)}`);
    const s = await setupInfo(page);
    R.eq('V13-4.3 去掉 type 筛选后范围 = 6 题', s.scopeCount, 6);
    R.eq('V13-4.4 已做 1 · 未做 5', `${s.doneCount}/${s.undoneCount}`, '1/5');
    const pre = await snap(page, BANK);
    const sesX = await sessionOne(page, st.sidX1);
    const sSetX = new Set(sesX.items); // A1 的 3 个 key
    R.eq('V13-4.5 会话 items = 3 个 A1 key（⊂ 范围 S 6 题）', sSetX.size, 3);
    // 全量 S = 章节 X 的 6 个 key：用 setup 弹窗验证范围题数 + Toast N = recorded = 1
    const c = await clickRedo(page, 450);
    R.ok('V13-4.6 可点重做并弹窗', c.ok === true && (await dialogCount(page)) === 1);
    const d = await redoDialog(page);
    R.ok('V13-4.7 弹窗范围行：内科学 · 总论 · 全部题型（共 6 题）', /^范围：内科学 · 总论 · 全部题型（共 6 题）$/.test(d.messageLines[1] || ''), d.messageLines[1]);
    R.ok('V13-4.8 弹窗正文首行题数 = 范围题数 6', /^将清空当前范围内 6 题的答题记录/.test(d.messageLines[0] || ''), d.messageLines[0]);
    await R.shot(page, '17-redo-dialog-count-vs-recorded');
    await clickDialogBtn(page, '清空并重做', { wait: 600 });
    const toast = await waitToast(page, /已清空 \d+ 题的答题记录/, 8000);
    R.eq('V13-4.9 Toast N = recorded = 1（不是范围题数 6，也不是会话 items 3）', toast, '已清空 1 题的答题记录');
    await sleep(500);
    const post = await snap(page, BANK);
    R.ok('V13-4.10 范围 X 内 attempts 已清空（仅少 1 条，范围外 attempts 逐条不变）', post.attempts.every((a) => a.key !== st.qx1Key) && post.attempts.length === pre.attempts.length - 1 && JSON.stringify(normAtt(post.attempts)) === JSON.stringify(normAtt(pre.attempts.filter((a) => a.key !== st.qx1Key))), JSON.stringify({ pre: pre.attempts.length, post: post.attempts.length }));
    R.ok('V13-4.11 会话（A1 子集）被整条删除', !post.sessions.some((x) => x.id === st.sidX1), JSON.stringify(post.sessions.map((x) => x.id)));
    R.ok('V13-4.12 范围 X 的 progress 行已删除（非收藏）', !post.progress.some((x) => x.key === st.qx1Key), JSON.stringify(post.progress.map((x) => x.key.split('::')[1])));
    const sAfter = await setupInfo(page);
    R.ok('V13-4.13 重做后 已做 0 · 未做 6', sAfter.doneCount === 0 && sAfter.undoneCount === 6, JSON.stringify({ d: sAfter.doneCount, u: sAfter.undoneCount }));
    const expDailyX = dailyFromAttempts(post.attempts);
    R.ok(
      'V13-4.14 daily 与剩余 attempts 一致（今日已答 -1）',
      JSON.stringify(post.daily) === JSON.stringify(expDailyX) &&
        (() => {
          const tk2 = todayKey();
          const a = pre.daily.find((x) => x.date === tk2) || { attempts: 0 };
          const b = post.daily.find((x) => x.date === tk2) || { attempts: 0 };
          return b.attempts === a.attempts - 1;
        })(),
      JSON.stringify({ got: post.daily, exp: expDailyX }).slice(0, 220),
    );
  });

  await R.section('S4-B 真实记录 + 无作答背题会话共存', async () => {
    // 仅背题浏览 → 仍置灰
    await toSetup(page, `chapter=${enc(CH_X)}&mode=recite`);
    let q = await startSession(page);
    st.sidXR = q.sid;
    R.ok('V13-4.15 章节 X 背题会话（不作答）', !!q && q.mode === 'recite' && q.answerKeys === 0);
    await toSetup(page, `chapter=${enc(CH_X)}`);
    R.ok('V13-4.16 仅背题浏览章节 X → 重做按钮 disabled', (await waitRedoState(page, true)).disabled === true);
    // 再产生 1 条真实记录（type=A1 顺序会话答 1 题）
    await toSetup(page, `chapter=${enc(CH_X)}&type=A1&mode=seq`);
    q = await startSession(page);
    st.sidX2 = q.sid;
    const r = await answerCurrent(page, 'correct');
    st.qx2Key = r.qKey;
    R.ok('V13-4.17 章节 X（A1）答对 1 题', r.ok && r.judge === 'correct', JSON.stringify({ judge: r.judge }));
    await toSetup(page, `chapter=${enc(CH_X)}`);
    const preB = await snap(page, BANK);
    const b = await waitRedoState(page, false);
    R.ok('V13-4.18 [最终口径] 有 1 条真实记录（另有 1 条无作答背题会话）→ 按钮可点', b.disabled === false, `disabled=${b.disabled}`);
    const c = await clickRedo(page, 450);
    R.ok('V13-4.19 打开确认弹窗', c.ok === true && (await dialogCount(page)) === 1);
    const d = await redoDialog(page);
    R.ok('V13-4.20 弹窗范围行仍为 共 6 题', /（共 6 题）/.test(d.messageLines[1] || ''), d.messageLines[1]);
    await clickDialogBtn(page, '清空并重做', { wait: 600 });
    const toast = await waitToast(page, /已清空 \d+ 题的答题记录/, 8000);
    R.eq('V13-4.21 Toast N = 真实记录数 1（不含无作答背题会话的题）', toast, '已清空 1 题的答题记录');
    await sleep(500);
    const post = await snap(page, BANK);
    R.ok('V13-4.22 无作答背题会话 SR2 也被整条删除（交集非 exam 整删）', !post.sessions.some((x) => x.id === st.sidXR) && !post.sessions.some((x) => x.id === st.sidX2), JSON.stringify(post.sessions.map((x) => [x.id, x.mode])));
    R.ok('V13-4.23 范围 X 无 progress / attempts 残留（attempts 仅少 1 条）', !post.progress.some((x) => x.key === st.qx2Key) && post.attempts.length === preB.attempts.length - 1 && post.attempts.every((a) => a.key !== st.qx2Key), JSON.stringify({ pre: preB.attempts.length, post: post.attempts.length, prog: post.progress.length }));
    const s = await setupInfo(page);
    R.ok('V13-4.24 重做后 已做 0 · 未做 6 且无继续上次', s.doneCount === 0 && s.undoneCount === 6 && s.hasContinue === false, JSON.stringify({ d: s.doneCount, u: s.undoneCount, c: s.continueText }));
  });

  /* ================================================================ */
  /* S5 未筛选（全部章节 · 全部题型）重做 = 全库                         */
  /* ================================================================ */
  await R.section('S5 全库重做', async () => {
    await toSetup(page, '');
    const s = await setupInfo(page);
    R.eq('V13-5.1 未筛选范围 = 全库 8678 题', s.scopeCount, 8678);
    const pre = await snap(page, BANK);
    st.preBankAll = pre;
    const allKeys = new Set(await H.questionKeys(page, BANK));
    const recAll = recordedKeys(pre, allKeys);
    R.ok('V13-5.2 全库有真实记录（可点）', recAll.size > 0 && (await waitRedoState(page, false)).disabled === false, JSON.stringify({ recorded: recAll.size }));
    const c = await clickRedo(page, 500);
    R.ok('V13-5.3 打开确认弹窗', c.ok === true && (await dialogCount(page)) === 1);
    const d = await redoDialog(page);
    R.ok('V13-5.4 弹窗范围行 = 内科学 · 全部章节 · 全部题型（共 8678 题）', d.messageLines[1] === '范围：内科学 · 全部章节 · 全部题型（共 8678 题）', d.messageLines[1]);
    R.ok('V13-5.5 弹窗首行题数 = 8678', /^将清空当前范围内 8678 题的答题记录/.test(d.messageLines[0] || ''), d.messageLines[0]);
    await R.shot(page, '18-redo-dialog-whole-bank');
    await clickDialogBtn(page, '清空并重做', { wait: 800 });
    const toast = await waitToast(page, /已清空 \d+ 题的答题记录/, 12000);
    R.eq('V13-5.6 全库重做 Toast N = 全库真实记录题数', toast, `已清空 ${recAll.size} 题的答题记录`);
    await sleep(800);
    const post = await snap(page, BANK);
    const tk = todayKey();
    const favKeys = pre.progress.filter((p) => p.favorite).map((p) => p.key).sort();
    R.ok(
      'V13-5.7 全库 progress 仅剩收藏行（favorite=true、attempts=0、其它归零）',
      JSON.stringify(post.progress.map((p) => p.key).sort()) === JSON.stringify(favKeys) &&
        post.progress.every((p) => p.favorite === true && p.attempts === 0 && p.correctCount === 0 && p.wrongCount === 0 && p.inWrong === false && p.mastered === false),
      JSON.stringify({ favKeys: favKeys.length, got: post.progress.map((p) => [p.key.split('::')[1], p.favorite, p.attempts]) }),
    );
    R.eq('V13-5.8 全库 attempts 清空为 0', post.attempts.length, 0);
    R.ok('V13-5.9 全库非 exam 会话全部删除，仅剩 mode=exam 会话', post.sessions.every((s2) => s2.mode === 'exam') && post.sessions.length === pre.sessions.filter((s2) => s2.mode === 'exam').length, JSON.stringify(post.sessions.map((s2) => [s2.id, s2.mode])));
    R.ok('V13-5.10 daily 随 0 条 attempts 清空（无记录日期消失）', post.daily.length === 0, JSON.stringify(post.daily));
    R.ok('V13-5.11 全库重做后 题库/题目/kv 不变', JSON.stringify(post.sig) === JSON.stringify(pre.sig) && JSON.stringify(post.kv) === JSON.stringify(pre.kv), JSON.stringify({ q: post.sig.qCount }));
    R.ok(
      'V13-5.12 全库重做后 autoBackups 条数/id 不变',
      JSON.stringify(post.autos.map((r) => r.id)) === JSON.stringify(pre.autos.map((r) => r.id)),
      JSON.stringify({ before: pre.autos.length, after: post.autos.length }),
    );
    const sAfter = await setupInfo(page);
    R.ok('V13-5.13 全库重做后 已做 0 · 未做 8678', sAfter.doneCount === 0 && sAfter.undoneCount === 8678, JSON.stringify({ d: sAfter.doneCount, u: sAfter.undoneCount }));
    R.ok('V13-5.14 全库重做后重做按钮 disabled', (await waitRedoState(page, true)).disabled === true);
    await R.shot(page, '19-whole-bank-after-redo');
    // 首页归零（今日已答 0 / 累计已答 0）
    await L.go(page, '/', 1300);
    await L.waitText(page, /今日已答/, 12000);
    const M = await metricCards(page, HOME_LABELS);
    R.ok('V13-5.15 全库重做后首页 今日已答=0 且 累计已答=0', metricVal(M['今日已答']) === '0' && metricVal(M['累计已答']) === '0', JSON.stringify({ t: metricVal(M['今日已答']), c: metricVal(M['累计已答']), tk }));
    await R.shot(page, '20-home-after-whole-bank-redo');
  });

  /* ================================================================ */
  /* S6 自建导入库：重做同样生效（按 bankId，不做区分）                   */
  /* ================================================================ */
  await R.section('S6 自建导入库', async () => {
    // 写入 4 题 CSV 并导入为新题库
    const header = '题目编号,题干,题型,选项A,选项B,选项C,选项D,选项E,正确答案,答案解析,科目,章节,难度,材料编号,共用材料';
    const rows = [1, 2, 3, 4].map(
      (i) =>
        `Q130${i},QA13自建题${i}：关于自建库测试的说法哪项正确,A1,选项甲${i},选项乙${i},选项丙${i},选项丁${i},,${'ABCD'[i - 1]},解析${i},测试科目,测试章节/第一组,2,,`,
    );
    fs.writeFileSync(CUSTOM_CSV, '\uFEFF' + [header, ...rows].join('\n') + '\n', 'utf8');

    await L.go(page, '/import', 1200);
    await L.waitText(page, /选择文件/, 15000);
    const [fc] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 20000 }),
      page.getByRole('button', { name: '选择文件' }).click(),
    ]);
    await fc.setFiles(CUSTOM_CSV);
    await sleep(1600);
    if (/下一步：预览/.test(await page.locator('main').innerText())) {
      await L.clickBtn(page, '下一步：预览', { wait: 1300 });
    }
    await page.getByRole('button', { name: '下一步：设置目标' }).click();
    await sleep(1000);
    await page.locator('button').filter({ hasText: '新建题库' }).first().click();
    await sleep(500);
    await page.getByPlaceholder('如：内科学强化题库').fill(CUSTOM_NAME);
    await sleep(400);
    const startBtn = page.locator('button').filter({ hasText: /开始导入（\d+\s*题）/ }).first();
    await startBtn.click();
    const impToast = await waitToast(page, /导入完成：新增\s*\d+\s*题/, 15000);
    R.ok('V13-6.1 自建库导入成功（新增 4 题）', /导入完成：新增\s*4\s*题/.test(String(impToast || '')), String(impToast));
    await sleep(1300);
    const url = page.url();
    const bankId = (/\/bank\/([^/?#]+)/.exec(url) || [])[1];
    st.customBankId = bankId;
    R.ok('V13-6.2 导入后跳转新题库详情页且取得 bankId', !!bankId && /#\/bank\//.test(url), url);
    const bankTxt = await page.locator('body').innerText();
    R.ok('V13-6.3 新题库名 = QA13自建库 · 共 4 题', bankTxt.includes(CUSTOM_NAME) && /共\s*4\s*题/.test(bankTxt.replace(/\s+/g, ' ')), bankTxt.replace(/\s+/g, ' ').slice(0, 80));

    // 设置页：无记录 disabled → 做 2 题 → 重做
    await L.go(page, `/practice/${bankId}?chapter=${enc(CUSTOM_CH)}`, 1300);
    let s = await setupInfo(page);
    R.eq('V13-6.4 自建库章节范围 = 4 题', s.scopeCount, 4);
    R.ok('V13-6.5 自建库初始无记录 → 重做按钮 disabled', (await waitRedoState(page, true)).disabled === true);
    await R.shot(page, '21-custom-bank-empty');

    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    let q = await curQuiz(page);
    st.customSid = q.sid;
    R.ok('V13-6.6 自建库进入答题页（4 题）', !!q && q.total === 4 && q.bankId === bankId, JSON.stringify({ total: q && q.total, bankId: q && q.bankId }));
    const cr1 = await answerCurrent(page, 'wrong');
    await clickBottom(page, '下一题', { wait: 700 });
    const cr2 = await answerCurrent(page, 'correct');
    R.ok('V13-6.7 自建库答 2 题（1 错 1 对）', cr1.ok && cr1.judge === 'wrong' && cr2.ok && cr2.judge === 'correct', JSON.stringify({ a: cr1.judge, b: cr2.judge }));

    await L.go(page, `/practice/${bankId}?chapter=${enc(CUSTOM_CH)}`, 1300);
    s = await setupInfo(page);
    R.ok('V13-6.8 自建库重做前 已做 2 · 未做 2', s.doneCount === 2 && s.undoneCount === 2, JSON.stringify({ d: s.doneCount, u: s.undoneCount }));
    R.ok('V13-6.9 自建库重做按钮可点（opacity 1）', (await waitRedoState(page, false)).disabled === false);
    await R.shot(page, '22-custom-bank-records');

    const c = await clickRedo(page, 450);
    const d = await redoDialog(page);
    R.ok('V13-6.10 自建库弹窗范围行 = QA13自建库 · 第一组 · 全部题型（共 4 题）', d.messageLines[1] === '范围：QA13自建库 · 第一组 · 全部题型（共 4 题）', d.messageLines[1]);
    await clickDialogBtn(page, '清空并重做', { wait: 600 });
    const toast = await waitToast(page, /已清空 \d+ 题的答题记录/, 8000);
    R.eq('V13-6.11 自建库 Toast = 已清空 2 题的答题记录', toast, '已清空 2 题的答题记录');
    await sleep(500);
    const sAfter = await setupInfo(page);
    R.ok('V13-6.12 自建库重做后 已做 0 · 未做 4', sAfter.doneCount === 0 && sAfter.undoneCount === 4, JSON.stringify({ d: sAfter.doneCount, u: sAfter.undoneCount }));
    const cProg = await progressRows(page, bankId);
    const cAtt = await attemptRows(page, bankId);
    const cSes = await sessionsAll(page, bankId);
    R.ok('V13-6.13 自建库 progress/attempts/sessions 清空且题库题目仍在', cProg.length === 0 && cAtt.length === 0 && cSes.length === 0, JSON.stringify({ p: cProg.length, a: cAtt.length, s: cSes.length }));
    const sig = await banksSig(page);
    const cq = await H.questionKeys(page, bankId);
    R.ok('V13-6.14 自建库题目（4 题）与其它库题目不受影响', cq.length === 4 && sig.banks.some((b) => b.id === bankId) && sig.qCount === 20713 + 4, JSON.stringify({ cq: cq.length, qCount: sig.qCount, banks: sig.banks.length }));
    await R.shot(page, '23-custom-bank-after-redo');
    R.info(`自建库 id=${bankId}，customSid=${st.customSid}`);
  });

  /* ================================================================ */
  /* 收尾：错误日志                                                        */
  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V13-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V13-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V13-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v13-run.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_18_redo FATAL', e);
  process.exit(2);
});
