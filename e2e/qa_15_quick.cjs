/**
 * QA v1.1 / qa_15_quick.cjs —— 变更 A 第二部分：N7（快刷单选答对）、N8（答错）、N9（边界与防抖）、
 * N10（末题）、N11（X 型多选）、N12（简答）。
 * 只读验收：不改业务代码；只新增本脚本与截图 qa-v11-*.png。
 */
'use strict';
const H = require('./qa_reg_v11_lib.cjs');
const { L, sleep, snapshot, curQuiz, optStates, clickOption, waitIndex, curIndex, openSheet, dialogText, closeSheet, homeMetrics, metricNum, makeRunner } = H;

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
const CH = '呼吸系统疾病'; // 内科学：呼吸系统疾病（A1=535）
const CH_SMALL = '呼吸系统疾病 / 绪论'; // 2 题（A1,A1）
const CH_SMALL2 = '循环系统疾病 / 循环总论'; // 2 题（A2,A2）
// v1.6 基线调整：N7/N8 的范围（呼吸系统疾病 + A1，535 题）已把「呼吸系统疾病 / 绪论」2 题做掉；
// v1.6 起同一题跨入口合并全局已答态（A1 规则②）→ N10a 再用绪论会整组历史锁定只读、点选项无效。
// 改用未被本脚本任何场景覆盖的小章节（风湿免疫病 / 7特发性炎症性肌病：A1×2 + J×2，配 type=A1 → 2 题）。
const CH_SMALL3 = '风湿免疫病 / 7特发性炎症性肌病'; // 配 type=A1 → 2 题（A1,A1）
const NEIKE = 'builtin-neike';
const SJ = 'builtin-shenjing';
const WK = 'builtin-waike';
const WK_CH = '心脏与血管外科疾病 / 胸主动脉疾病';

/** 精确计时：从调用时刻到「第 idx / N 题」出现（ms），超时返回 -1 */
async function timeToIndex(page, idx, timeout = 5000, interval = 50) {
  const t0 = Date.now();
  for (;;) {
    const t = await page.locator('body').innerText();
    const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
    if (m && Number(m[1]) === idx) return Date.now() - t0;
    if (Date.now() - t0 > timeout) return -1;
    await sleep(interval);
  }
}

async function submitBtn(page) {
  return page.evaluate(() => {
    const bs = [...document.querySelectorAll('button')].filter((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'));
    if (bs.length === 0) return null;
    return { disabled: bs[0].disabled, text: (bs[0].textContent || '').trim() };
  });
}

async function jumpBySheet(page, n) {
  await openSheet(page, '答题卡');
  const dlg = page.locator('[role="dialog"]').last();
  await dlg.getByRole('button', { name: String(n), exact: true }).first().click();
  await sleep(650);
}

const wrongLetterOf = (answer) => ['A', 'B', 'C', 'D', 'E'].find((x) => !String(answer).includes(x)) || 'E';

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_15_quick');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
  } catch (e) {
    R.ok('初始化失败', false, String(e));
  }

  /* ==================== N7 快刷-单选答对 ==================== */
  let sid = null;
  let M0 = null;
  let S0 = null;
  await R.section('N7', async () => {
    await L.go(page, '/', 1000);
    await L.waitText(page, /今日已答/, 12000);
    M0 = await homeMetrics(page);
    S0 = await snapshot(page, NEIKE);

    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH)}&type=A1&mode=quick`, 1200);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N7-0 设置页快刷模式 + 范围 535', /模式：快刷模式/.test(t) && /当前范围\s*535\s*题/.test(t), t.match(/当前范围[^|]*/) || '');
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    R.ok('N7-1 进入快刷答题页（mode=quick, A1）', !!q && q.mode === 'quick' && q.kind === 'choice', `mode=${q && q.mode} kind=${q && q.kind} answer=${q && q.answer}`);
    sid = q.sid;
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    const sb = await submitBtn(page);
    R.ok('N7-2 单选题不显示「提交答案」按钮', sb === null, JSON.stringify(sb));

    const t0 = Date.now();
    const clicked = await clickOption(page, q.answer[0]);
    R.ok('N7-3 点击正确选项 ' + q.answer[0], clicked.ok, JSON.stringify(clicked));
    await sleep(170);
    const midBody = await page.locator('body').innerText();
    const midOpts = await optStates(page);
    // 立即精确测量自动跳转耗时（在 600ms 通知窗口内，不插入截图等耗时操作）
    const ms = await timeToIndex(page, 2, 4000, 45);
    R.ok('N7-4 答对 → 正确项绿色', (midOpts.find((o) => o.letter === q.answer[0]) || {}).st === 'correct', JSON.stringify(midOpts));
    R.ok('N7-5 答对 → 显示「回答正确，即将进入下一题…」', /回答正确，即将进入下一题…/.test(midBody), (midBody.match(/回答正确[^\n]*/) || [''])[0]);
    R.ok('N7-6 答对结果条含「回答正确」与解析', /回答正确/.test(midBody) && /答案解析|暂无解析/.test(midBody));
    const dt = Date.now() - t0;
    R.ok('N7-7 答对后约 0.6s 自动进入第 2 题', ms > 0 && ms >= 400 && ms <= 1100, `到达第 2 题耗时=${ms}ms（含点击+轮询开销，总耗时 ${dt}ms）`);

    const S1 = await snapshot(page, NEIKE);
    const lastAttempt = S1.attempts[S1.attempts.length - 1] || {};
    R.ok('N7-8 attempts +1 且 mode=quick/correct=true/selected=正确字母', S1.attemptsCount === S0.attemptsCount + 1 && lastAttempt.mode === 'quick' && lastAttempt.correct === true && lastAttempt.selected === q.answer, JSON.stringify({ count: `${S0.attemptsCount}→${S1.attemptsCount}`, lastAttempt }));
    const pBefore = (S0.progress[q.key] || {}).attempts || 0;
    const pAfter = (S1.progress[q.key] || {}).attempts || 0;
    R.ok('N7-9 该题 progress.attempts +1', pAfter === pBefore + 1, `${pBefore}→${pAfter}`);
    R.ok('N7-10 daily.attempts +1 且 correct +1', S1.dailyToday.attempts === S0.dailyToday.attempts + 1 && S1.dailyToday.correct === S0.dailyToday.correct + 1, `${JSON.stringify(S0.dailyToday)} → ${JSON.stringify(S1.dailyToday)}`);

    await jumpBySheet(page, 1); // 回第 1 题截图（已判定态：绿色 + 回答正确）
    await R.shot(page, '19-quick-correct');
    await jumpBySheet(page, 2);

    await L.go(page, '/', 1000);
    await L.waitText(page, /今日已答/, 12000);
    const M1 = await homeMetrics(page);    R.ok('N7-11 首页今日已答 +1', metricNum(M1['今日已答']) === String(Number(metricNum(M0['今日已答'])) + 1), `${M0['今日已答']} → ${M1['今日已答']}`);
    R.ok('N7-12 首页累计已答 +1', metricNum(M1['累计已答']) === String(Number(metricNum(M0['累计已答'])) + 1), `${M0['累计已答']} → ${M1['累计已答']}`);
    await R.shot(page, '20-home-after-quick');
  });

  /* ==================== N8 快刷-单选答错 ==================== */
  await R.section('N8', async () => {
    await L.go(page, `/quiz/${sid}`, 1500);
    await sleep(600);
    const q2 = await curQuiz(page);
    R.ok('N8-0 当前为第 2 题', q2 && q2.index === 1, `index=${q2 && q2.index + 1} answer=${q2 && q2.answer}`);
    const before = await snapshot(page, NEIKE);
    const wrong = wrongLetterOf(q2.answer);
    const clicked = await clickOption(page, wrong);
    R.ok('N8-1 点击错误选项 ' + wrong, clicked.ok, JSON.stringify(clicked));
    await sleep(300);
    const body = await page.locator('body').innerText();
    const opts = await optStates(page);
    R.ok('N8-2 错选项红色', (opts.find((o) => o.letter === wrong) || {}).st === 'wrong', JSON.stringify(opts));
    R.ok('N8-3 正确项绿色', (opts.find((o) => o.letter === q2.answer[0]) || {}).st === 'correct', JSON.stringify(opts));
    R.ok('N8-4 结果条「回答错误」', /回答错误/.test(body), (body.match(/回答错误[^\n]*/) || [''])[0]);
    const flat = body.replace(/\s+/g, '');
    R.ok('N8-5 结果条「正确答案：X · 你的答案：Y」', new RegExp('正确答案：' + q2.answer + '(?![A-E])').test(flat) && new RegExp('你的答案：' + wrong).test(flat), `${(body.match(/正确答案：[^\n]*/) || [''])[0]} | ${(body.match(/你的答案：[^\n]*/) || [''])[0]}`);
    R.ok('N8-6 解析卡可见', /答案解析|暂无解析/.test(body));
    await R.shot(page, '21-quick-wrong');

    await sleep(2200);
    const idxAfter = await curIndex(page);
    const body2 = await page.locator('body').innerText();
    R.ok('N8-7 等待 2.2s 仍停留在第 2 题', !!idxAfter && idxAfter.index === 2, JSON.stringify(idxAfter));
    R.ok('N8-8 答错无「即将进入下一题/即将结束/倒计时」文案', !/即将进入下一题|即将结束本次练习|倒计时/.test(body2), (body2.match(/即将进入下一题|即将结束本次练习|倒计时/) || [''])[0]);

    const after = await snapshot(page, NEIKE);
    const pB = before.progress[q2.key] || { attempts: 0, wrongCount: 0, inWrong: false };
    const pA = after.progress[q2.key] || { attempts: 0, wrongCount: 0, inWrong: false };
    R.ok('N8-9 progress.inWrong=true 且 wrongCount +1', pA.inWrong === true && pA.wrongCount === pB.wrongCount + 1, `${JSON.stringify(pB)} → ${JSON.stringify(pA)}`);
    R.ok('N8-10 attempts +1（mode=quick, correct=false）', after.attemptsCount === before.attemptsCount + 1 && (after.attempts[after.attempts.length - 1] || {}).correct === false && (after.attempts[after.attempts.length - 1] || {}).mode === 'quick', JSON.stringify(after.attempts[after.attempts.length - 1]));

    // 错题本列表含该题
    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题/, 12000);
    await sleep(800);
    const wrongPage = await page.locator('body').innerText();
    const snippet = q2.stem.replace(/<[^>]*>/g, '').slice(0, 10);
    R.ok('N8-11 /#/wrong 列表含该题（题干片段）', wrongPage.includes(snippet), `期望片段=${snippet}`);
    await R.shot(page, '22-wrongpage');
    await L.go(page, `/quiz/${sid}`, 1500);
    await sleep(500);
    await L.clickBtn(page, '下一题', { wait: 900 });
    const idx3 = await curIndex(page);
    R.ok('N8-12 答错后点「下一题」进入第 3 题', !!idx3 && idx3.index === 3, JSON.stringify(idx3));
  });

  /* ==================== N10a 末题答对 → 0.6s 自动弹总结（新小章节 2 题） ==================== */
  await R.section('N10a', async () => {
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH_SMALL3)}&type=A1&mode=quick`, 1200);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N10a-0 小范围快刷（风湿免疫病 / 7特发性炎症性肌病 + A1，未被前序场景覆盖）2 题', /当前范围\s*2\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    // 第 1 题答错 → 停留
    await clickOption(page, wrongLetterOf(q.answer));
    await sleep(1200);
    let idx = await curIndex(page);
    R.ok('N10a-1 第 1 题答错后停留', !!idx && idx.index === 1, JSON.stringify(idx));
    await L.clickBtn(page, '下一题', { wait: 900 });
    q = await curQuiz(page);
    idx = await curIndex(page);
    R.ok('N10a-2 到第 2 / 2 题（末题）', !!idx && idx.index === 2 && idx.total === 2, JSON.stringify(idx));
    const btnTxt = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N10a-3 末题底部按钮文案为「完成练习」', btnTxt.includes('完成练习'), btnTxt.slice(-5).join('|'));

    const urlBefore = page.url();
    await clickOption(page, q.answer[0]);
    await sleep(250);
    const mid = await page.locator('body').innerText();
    R.ok('N10a-4 末题答对显示「回答正确，即将结束本次练习…」', /回答正确，即将结束本次练习…/.test(mid), (mid.match(/回答正确[^\n]*/) || [''])[0]);
    await sleep(700);
    const dlg = await dialogText(page);
    R.ok('N10a-5 约 0.6s 后自动弹出完成总结（标题「本次练习完成」）', /本次练习完成/.test(dlg), dlg.slice(0, 100).replace(/\n/g, '|'));
    R.ok('N10a-6 不越界、URL 不变', page.url() === urlBefore && /#\/quiz\//.test(page.url()), `url=${page.url()}`);
    const flat = dlg.replace(/\s+/g, '');
    R.ok('N10a-7 总结正确率 50%、总题数 2、答对 1、答错 1', flat.includes('50%') && /2总题数/.test(flat) && /1答对/.test(flat) && /1答错/.test(flat), dlg.replace(/\n/g, '|').slice(0, 180));
    await R.shot(page, '23-quick-finish-summary');
    await closeSheet(page);
  });

  /* ==================== N10b 末题答错 → 停留，点「完成练习」才弹总结（循环总论 2 题） ==================== */
  await R.section('N10b', async () => {
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH_SMALL2)}&mode=quick`, 1200);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N10b-0 小范围快刷（循环总论）2 题', /当前范围\s*2\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    await clickOption(page, q.answer[0]);
    await sleep(1200);
    let idx = await curIndex(page);
    R.ok('N10b-1 第 1 题答对自动到第 2 题', !!idx && idx.index === 2, JSON.stringify(idx));
    q = await curQuiz(page);
    await clickOption(page, wrongLetterOf(q.answer));
    await sleep(1600);
    idx = await curIndex(page);
    const dlgOpen = (await page.locator('[role="dialog"]').count()) > 0;
    const body = await page.locator('body').innerText();
    R.ok('N10b-2 末题答错停留且未自动弹总结', !!idx && idx.index === 2 && !dlgOpen && !/即将结束本次练习/.test(body), JSON.stringify({ idx, dlgOpen }));
    await L.clickBtn(page, '完成练习', { wait: 900 });
    const dlg = await dialogText(page);
    R.ok('N10b-3 点「完成练习」才弹出总结', /本次练习完成/.test(dlg), dlg.slice(0, 80).replace(/\n/g, '|'));
    R.ok('N10b-4 总结正确率 50%（答对 1 / 答错 1）', /50%/.test(dlg.replace(/\s+/g, '')) && /1答对/.test(dlg.replace(/\s+/g, '')) && /1答错/.test(dlg.replace(/\s+/g, '')), dlg.replace(/\n/g, '|').slice(0, 160));
    await R.shot(page, '24-quick-finish-last-wrong');
    await closeSheet(page);
  });

  /* ==================== N11 快刷-X 型多选（神经病学 2 题） ==================== */
  await R.section('N11', async () => {
    await L.go(page, `/practice/${SJ}?mode=quick&type=X`, 1200);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N11-0 神经病学 quick+X 范围 2 题', /当前范围\s*2\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    R.ok('N11-1 进入 X 型快刷（mode=quick, type=X）', !!q && q.mode === 'quick' && q.type === 'X', `mode=${q && q.mode} type=${q && q.type} answer=${q && q.answer}`);
    const sid2 = q.sid;
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    let sb = await submitBtn(page);
    R.ok('N11-2 X 型仍保留「提交答案」按钮', !!sb, JSON.stringify(sb));
    R.ok('N11-3 未选答案时「提交答案」不可用（disabled）', !!sb && sb.disabled === true, JSON.stringify(sb));

    // 只选部分正确字母 → 判错
    const partial = q.answer.slice(0, Math.max(1, q.answer.length - 1));
    for (const ch2 of partial) {
      await clickOption(page, ch2);
      await sleep(150);
    }
    const sel = await optStates(page);
    R.ok('N11-4 点选项为多选切换（选中部分选项）', sel.filter((o) => o.st === 'selected').length === partial.length, JSON.stringify(sel));
    sb = await submitBtn(page);
    R.ok('N11-5 已选后可提交', !!sb && sb.disabled === false, JSON.stringify(sb));
    await L.clickBtn(page, '提交答案', { wait: 700 });
    const body = await page.locator('body').innerText();
    R.ok('N11-6 部分正确提交 → 判错（回答错误 + 解析）', /回答错误/.test(body) && /答案解析|暂无解析/.test(body), (body.match(/回答错误[^\n]*/) || [''])[0]);
    await sleep(1400);
    let idx = await curIndex(page);
    R.ok('N11-7 判错后不自动跳（仍第 1 题）', !!idx && idx.index === 1, JSON.stringify(idx));
    await R.shot(page, '25-quick-X-partial-wrong');

    // 第 2 题：全选正确 → 自动跳（末题 → 弹总结）
    await L.clickBtn(page, '下一题', { wait: 900 });
    q = await curQuiz(page);
    R.ok('N11-8 进入第 2 个 X 题', q && q.index === 1, `index=${q && q.index + 1} answer=${q && q.answer}`);
    sb = await submitBtn(page);
    R.ok('N11-9 新题未选时不可提交', !!sb && sb.disabled === true, JSON.stringify(sb));
    for (const ch2 of q.answer.split('')) {
      await clickOption(page, ch2);
      await sleep(150);
    }
    await L.clickBtn(page, '提交答案', { wait: 400 });
    await sleep(250);
    const mid = await page.locator('body').innerText();
    R.ok('N11-10 全选提交 → 判对（回答正确 + 即将结束本次练习）', /回答正确/.test(mid) && /即将结束本次练习/.test(mid), (mid.match(/回答正确[^\n]*/) || [''])[0]);
    await sleep(800);
    const dlg = await dialogText(page);
    R.ok('N11-11 末题答对约 0.6s 后弹出总结', /本次练习完成/.test(dlg), dlg.slice(0, 80).replace(/\n/g, '|'));
    const snap = await snapshot(page, SJ);
    const qk = snap.attempts.filter((a) => a.mode === 'quick');
    R.ok('N11-12 attempts 记录 mode=quick（本次 2 条：1 错 1 对）', qk.length >= 2 && qk[qk.length - 1].correct === true && qk[qk.length - 2].correct === false, JSON.stringify(qk.slice(-2)));
    await R.shot(page, '26-quick-X-finish');
    await closeSheet(page);
  });

  /* ==================== N12 快刷-简答（外科学 21 题章节，第 7 题起为简答） ==================== */
  await R.section('N12', async () => {
    await L.go(page, `/practice/${WK}?chapter=${enc(WK_CH)}&mode=quick`, 1400);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N12-0 外科学章节快刷 21 题', /当前范围\s*21\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    const sid3 = q.sid;
    await jumpBySheet(page, 7);
    q = await curQuiz(page);
    let steps = 0;
    while (q && q.kind !== 'essay' && steps < 14) {
      await L.clickBtn(page, '下一题', { wait: 600 });
      q = await curQuiz(page);
      steps += 1;
    }
    R.ok('N12-1 定位到简答题', q && q.kind === 'essay', `kind=${q && q.kind} index=${q && q.index + 1} 步进=${steps}`);
    const hasTa = await page.evaluate(() => !!document.querySelector('main textarea'));
    const btns = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N12-2 快刷简答保留 textarea 与「查看参考答案」', hasTa && btns.some((x) => x.includes('查看参考答案')), JSON.stringify({ hasTa, hasRef: btns.some((x) => x.includes('查看参考答案')) }));
    R.ok('N12-3 简答题不显示「提交答案」按钮', !btns.some((x) => x.startsWith('提交答案')));

    // 填答案 → 查看参考答案 → 我答对了 → 0.6s 自动下一题
    await page.fill('main textarea', '我的作答：术前评估、术中规范、术后观察。');
    await sleep(400);
    await L.clickBtn(page, '查看参考答案', { wait: 700 });
    const btns2 = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N12-4 查看参考答案后出现自评按钮', btns2.some((x) => x.includes('我答对了')) && btns2.some((x) => x.includes('我答错了')), btns2.filter((x) => /我答|参考答案/.test(x)).join('|'));
    const bodyRef = await page.locator('body').innerText();
    R.ok('N12-5 查看参考答案后显示参考答案/解析', /参考答案/.test(bodyRef) && /答案解析|暂无解析/.test(bodyRef));
    await R.shot(page, '27-quick-essay-ref');

    const idxBefore = (await curIndex(page)).index;
    await L.clickBtn(page, '我答对了', { wait: 250 });
    const tip = await page.locator('body').innerText();
    R.ok('N12-6 自评答对显示「回答正确，即将进入下一题…」（或末题文案）', /回答正确，即将进入下一题…|回答正确，即将结束本次练习…/.test(tip), (tip.match(/回答正确[^\n]*/) || [''])[0]);
    await sleep(700);
    const idxAfter = (await curIndex(page)) || {};
    R.ok('N12-7 自评答对约 0.6s 后自动下一题', idxAfter.index === idxBefore + 1, `${idxBefore} → ${idxAfter.index}`);

    // 下一题：自评答错 → 停留
    let q2 = await curQuiz(page);
    let guard = 0;
    while (q2 && q2.kind !== 'essay' && guard < 10) {
      await L.clickBtn(page, '下一题', { wait: 600 });
      q2 = await curQuiz(page);
      guard += 1;
    }
    R.ok('N12-8 下一题为简答题', !!q2 && q2.kind === 'essay', `kind=${q2 && q2.kind} index=${q2 && q2.index + 1}`);
    await page.fill('main textarea', '我的作答：第二题作答。');
    await sleep(400);
    await L.clickBtn(page, '查看参考答案', { wait: 700 });
    await L.clickBtn(page, '我答错了', { wait: 700 });
    await sleep(1500);
    const idxStill = (await curIndex(page)) || {};
    const bodyWrong = await page.locator('body').innerText();
    R.ok('N12-9 自评答错后停留本题（1.5s 未自动跳）', idxStill.index === q2.index + 1, `${q2.index + 1} → ${idxStill.index}`);
    R.info('自评答错页面文案：' + bodyWrong.replace(/\n+/g, ' | ').slice(0, 220));
    R.ok('N12-10 自评答错显示参考答案与解析（观察实际展示）', /参考答案/.test(bodyWrong) && /答案解析|暂无解析/.test(bodyWrong), (bodyWrong.match(/回答错误|回答正确|尚未作答|可对照参考答案自我评估/) || ['无对错文案'])[0]);
    await R.shot(page, '28-quick-essay-selfwrong');

    const s = await snapshot(page, WK);
    const qa = s.attempts.filter((a) => a.mode === 'quick');
    R.ok('N12-11 两次自评均写 attempts(mode=quick)', qa.length >= 2 && qa.filter((a) => a.correct === true).length >= 1 && qa.filter((a) => a.correct === false).length >= 1, JSON.stringify(qa.slice(-3)));
    R.info(`essay quick session=${sid3}`);
  });

  /* ==================== N9 边界与防抖 ==================== */
  await R.section('N9', async () => {
    // 回到 neike 快刷（呼吸系统疾病 + A1）
    await L.go(page, `/quiz/${sid}`, 1500);
    await sleep(600);
    let q = await curQuiz(page);
    R.ok('N9-0 回到快刷会话', !!q && q.mode === 'quick', `mode=${q && q.mode} index=${q && q.index + 1}`);

    // (a) 答对后 0.6s 内立即点「下一题」→ 不连跳两题
    await jumpBySheet(page, 3);
    q = await curQuiz(page);
    await clickOption(page, q.answer[0]);
    await sleep(80);
    await L.clickBtn(page, '下一题', { wait: 0 });
    await sleep(1300);
    let idx = await curIndex(page);
    R.ok('N9-1 答对后 0.6s 内点「下一题」不连跳（停在第 4 题）', !!idx && idx.index === 4, JSON.stringify(idx));

    // (b) 答对后立即打开答题卡弹层 → 取消自动跳转
    q = await curQuiz(page);
    R.ok('N9-2 当前为第 4 题', q && q.index === 3, `index=${q && q.index + 1}`);
    await clickOption(page, q.answer[0]);
    await sleep(80);
    await openSheet(page, '答题卡');
    await sleep(1200);
    const dlgText = await dialogText(page);
    R.ok('N9-3 答题卡弹层已打开', /背题模式|已答|未做|当前题/.test(dlgText), dlgText.slice(0, 80).replace(/\n/g, '|'));
    await closeSheet(page);
    await sleep(300);
    idx = await curIndex(page);
    R.ok('N9-4 打开答题卡弹层后自动跳转被取消（仍第 4 题）', !!idx && idx.index === 4, JSON.stringify(idx));

    // (c) 同 tick 连点两次正确选项 → 只 1 条 attempts / 1 次 daily
    await L.clickBtn(page, '下一题', { wait: 800 });
    q = await curQuiz(page);
    R.ok('N9-5 到第 5 题（未作答）', q && q.index === 4, `index=${q && q.index + 1}`);
    const s1 = await snapshot(page, NEIKE);
    const dbl = await page.evaluate((letter) => {
      const btn = [...document.querySelectorAll('main button')].find((b) => {
        const sp = b.querySelector('span.rounded-full');
        return sp && (sp.textContent || '').trim() === letter;
      });
      if (!btn) return { ok: false };
      btn.click();
      btn.click();
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return { ok: true };
    }, q.answer[0]);
    await sleep(1300);
    const s2 = await snapshot(page, NEIKE);
    R.ok('N9-6 同 tick 连点两次只产生 1 条 attempts', dbl.ok && s2.attemptsCount === s1.attemptsCount + 1, `${s1.attemptsCount} → ${s2.attemptsCount}`);
    R.ok('N9-7 daily.attempts 只 +1', s2.dailyToday.attempts === s1.dailyToday.attempts + 1, `${s1.dailyToday.attempts} → ${s2.dailyToday.attempts}`);
    const idx6 = await curIndex(page);
    R.ok('N9-8 连点后仍只前进一题（第 6 题）', !!idx6 && idx6.index === 6, JSON.stringify(idx6));

    // (d) settings.autoNext 在 quick 下不生效
    await L.go(page, '/settings', 1200);
    await L.waitText(page, /提交后自动跳下一题/, 12000);
    const toggleState = async () =>
      page.evaluate(() => {
        const t = [...document.querySelectorAll('[role="switch"]')].find((x) => (x.textContent || '').includes('提交后自动跳下一题'));
        return t ? t.getAttribute('aria-checked') : null;
      });
    let cur = await toggleState();
    if (cur !== 'true') {
      await page.locator('[role="switch"]').filter({ hasText: '提交后自动跳下一题' }).first().click();
      await sleep(500);
    }
    R.ok('N9-9 已开启 settings.autoNext', (await toggleState()) === 'true', `aria-checked=${await toggleState()}`);

    await L.go(page, `/quiz/${sid}`, 1500);
    await sleep(600);
    // 答对：应仍为 600ms 级（<1000ms），不是 1100ms
    q = await curQuiz(page);
    R.info(`N9 autoNext 测试起点：第 ${q.index + 1} 题 answer=${q.answer}`);
    const beforeIdx = q.index;
    await clickOption(page, q.answer[0]);
    const ms = await timeToIndex(page, beforeIdx + 2, 4000, 45);
    R.ok('N9-10 autoNext 开启时 quick 答对仍按 600ms 跳转（<1000ms）', ms > 300 && ms < 1000, `实测 ${ms}ms`);

    // 答错：即使 autoNext 开启也不跳（普通模式会 1100ms 跳）
    q = await curQuiz(page);
    await clickOption(page, wrongLetterOf(q.answer));
    await sleep(1600);
    idx = await curIndex(page);
    R.ok('N9-11 autoNext 开启时 quick 答错仍不自动跳（1.6s 停留）', !!idx && idx.index === q.index + 1, JSON.stringify(idx));

    // 复原设置
    await L.go(page, '/settings', 1200);
    await L.waitText(page, /提交后自动跳下一题/, 12000);
    if ((await toggleState()) === 'true') {
      await page.locator('[role="switch"]').filter({ hasText: '提交后自动跳下一题' }).first().click();
      await sleep(500);
    }
    R.ok('N9-12 已复原 settings.autoNext=false', (await toggleState()) === 'false', `aria-checked=${await toggleState()}`);
  });

  const sum = R.summary(logs);
  console.log(`\nSCRIPT qa_15_quick ${sum.pass} passed / ${sum.fail} failed`);
  await ctx.close();
  process.exit(sum.fail ? 1 : 0);
})();
