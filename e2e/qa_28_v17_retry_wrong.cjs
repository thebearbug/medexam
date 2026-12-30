/**
 * QA v1.7 / qa_28_v17_retry_wrong.cjs —— 错题重练全链路 + 零写库快照 + 清理路径（PRD v1.7 验收 76–83）
 *
 * 覆盖：
 *   S1  入口条件与 DOM（全量态 / 只看错题态 / 错题 0 道 / recite / exam）（验收 76）
 *   S2  开启跳转与提示条（当前非错题 → 第一道错题；已在错题 → 不跳；banner 逐字；无 history 行）（验收 77）
 *   S3  重练可作答并反馈（解除锁定 / 提交答案按钮 / 判定与解析 / 判后不可改 / 简答见 S9）（验收 78）
 *   S4  零写库（核心）+ 退出后回原保存结果（验收 79）
 *   S5  统计口径不变（答题卡统计行 / 宫格 / 小字与重练前一致）（验收 80）
 *   S6  清理路径 5 条（①再点按钮 ②取消只看错题 ③切模式 ④离开重进 ⑤切另一会话）+ 不持久化（验收 81）
 *   S7  快刷重练（600ms 下一错题 / 无下一道停住不弹总结 / 答错停住看解析）（验收 82）
 *   S8  autoNext（1100ms 下一错题 / 无下一道停住 / 未开不跳）（验收 83）
 *   S9  简答题重练（空草稿 Toast → 输入 → 看参考答案 → 自评 → 零写库）（验收 78 简答部分）
 *
 * 口径（team-lead 已确认）：
 *   - 点「错题重练」不关闭答题卡（ARCH §3.2）；本脚本先把「答题卡仍打开」记为观察断言，后续动作前显式 closeSheet。
 *   - 重练地址：`[data-action="retry-wrong"]` 是筛选行 div 的最后一个子节点、无 `data-filter`、aria-pressed 标记。
 *   - 快照比对：progress / attempts / daily / kv / banks 整表 JSON + sessions 条数 + 每条 sessions.answers JSON
 *     （仅 sessions.index / elapsedMs / updatedAt 允许变化）。
 *
 * 数据全部通过真实 UI 流程产生；测试侧仅：开头 resetOriginData、区块间 purgeAnswerData（隔离前置数据）、
 * S9 前清一次答题表。断言编号 V17D-…。
 * 独立 profile：e2e/.qa-v17-retry（可用 QA_PROFILE 覆盖）。
 * 运行：node e2e/qa_28_v17_retry_wrong.cjs > e2e/.qa-v17-retry.log
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v17-retry');

const H = require('./qa_v17_lib.cjs');
const { L, sleep, enc, resetOriginData, injectProbes, makeRunner } = H;

const BANK = 'builtin-neike';
const CH_B = '泌尿系统疾病 / 遗传性肾病'; // 3 题，全 A2（主链路会话）
const CH_X = '循环系统疾病 / 循环总论'; // 2 题，全 A2（recite 检查）
const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题，全 A1（错题 0 道检查）
const CH_LEG = '血液系统疾病 / 凝血障碍性疾病'; // 8 题，含 3 道简答题

async function newSession(page, chapter, mode = 'seq', type = '') {
  await H.toSetup(page, BANK, `chapter=${enc(chapter)}&type=${type}&mode=${mode}`);
  const st = await H.startPrimary(page);
  if (!st.ok || !st.sid) throw new Error('无法创建/进入会话: ' + JSON.stringify(st));
  await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
  await sleep(380);
  return st.sid;
}

async function answerAll(page, wants) {
  const out = [];
  for (let i = 0; i < wants.length; i++) {
    const r = await H.answerCurrent(page, wants[i], 650);
    out.push({ i, want: wants[i], judge: r.judge, ok: r.ok === true });
    if (i < wants.length - 1) {
      const c = await H.clickBottom(page, '下一题', { exact: true, wait: 480 });
      await H.waitIndex(page, i + 2, 7000);
      await sleep(220);
      out[out.length - 1].next = c.ok === true;
    }
  }
  return out;
}

function pickLetters(q, want) {
  const letters = ['A', 'B', 'C', 'D', 'E'].slice(0, Math.max(1, q.optionCount || 5));
  const right = letters.find((l) => String(q.answer).includes(l)) || letters[0];
  if (want === 'correct') return right;
  return letters.find((l) => !String(q.answer).includes(l)) || letters[letters.length - 1];
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_28_v17_retry_wrong');
  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info('reset=' + JSON.stringify(reset));
  await L.go(page, '/');
  await L.waitText(page, /今日已答|还没有题库/, 60000);
  await sleep(500);

  let sidB = '';
  let sidX = '';
  let origSel0 = '';
  let origSel2 = '';
  let right2 = '';
  let snap0 = null;
  let inWrong0 = 0;

  /* ================================================================ */
  /* S1 入口条件与 DOM（PRD 76）                                       */
  /* ================================================================ */
  await R.section('S1 入口条件与 DOM（PRD 76）', async () => {
    await H.purgeAnswerData(page);
    sidB = await newSession(page, CH_B, 'seq');
    const ansB = await answerAll(page, ['wrong', 'correct', 'wrong']);
    R.ok('V17D-1.1 预设：CH_B 3 题会话答成 错/对/错（错题 2 道，原始下标 0 与 2）', ansB.length === 3 && ansB.every((x) => x.ok && x.judge === x.want), JSON.stringify(ansB.map((x) => [x.i, x.want, x.judge])));
    const sB = await H.sessionOne(page, sidB);
    const qB = await H.questionsByKeys(page, sB.items);
    origSel0 = (sB.answers || {})[sB.items[0]].selected;
    origSel2 = (sB.answers || {})[sB.items[2]].selected;
    right2 = String(qB[sB.items[2]].answer || '');

    // 全量态（未勾只看错题）：不渲染重练按钮
    await H.openSheet(page);
    let rt = await H.retryInfo(page);
    R.ok('V17D-1.2 未勾「只看错题」时不渲染 [data-action="retry-wrong"]（只看错题 chip 存在）', rt.exists === false && rt.chipExists === true, JSON.stringify({ exists: rt.exists, chip: rt.chipExists }));
    let si = await H.sheetInfo(page);
    R.ok('V17D-1.3 全量态答题卡小字「错题 2 题 · 共 3 题」', si.miniText === '错题 2 题 · 共 3 题', String(si.miniText));

    // 勾只看错题 → 重练按钮出现（DOM 契约）
    const chipR = await H.clickChip(page);
    rt = await H.retryInfo(page);
    R.ok('V17D-1.4 勾「只看错题」后筛选行出现 [data-action="retry-wrong"]，文案恰为「错题重练」', chipR.ok === true && rt.exists === true && rt.text === '错题重练', JSON.stringify({ text: rt.text, exists: rt.exists }));
    R.ok('V17D-1.5 重练按钮初始 aria-pressed="false" 且为未激活态（border-slate-200 bg-white）', rt.ariaPressed === 'false' && rt.inactive === true && rt.active === false, JSON.stringify({ aria: rt.ariaPressed, inactive: rt.inactive }));
    R.ok('V17D-1.6 重练按钮不带 data-filter 属性；弹层内 [data-filter] 仅「只看错题」一个节点', rt.hasDataFilter === false && rt.filterCount === 1 && rt.filtersOnlyWrong === true, JSON.stringify({ has: rt.hasDataFilter, cnt: rt.filterCount }));
    R.ok('V17D-1.7 重练按钮是筛选行 div 的最后一个子节点（位于右侧小字 span 之后）', rt.isLastChild === true && rt.rowChildren >= 3, JSON.stringify({ last: rt.isLastChild, children: rt.rowChildren }));
    await H.closeSheet(page);

    // 错题 0 道：CH_A 5 题全答对
    await newSession(page, CH_A, 'seq');
    const ansA = await answerAll(page, ['correct', 'correct', 'correct', 'correct', 'correct']);
    R.ok('V17D-1.8 预设：CH_A 5 题会话全答对（错题 0 道）', ansA.length === 5 && ansA.every((x) => x.ok && x.judge === 'correct'), JSON.stringify(ansA.map((x) => [x.i, x.judge])));
    await H.openSheet(page);
    await H.clickChip(page);
    rt = await H.retryInfo(page);
    si = await H.sheetInfo(page);
    R.ok('V17D-1.9 错题 0 道（只看错题开）→ 不渲染重练按钮，宫格区显示空态「本次练习暂无错题」', rt.exists === false && si.emptyText === '本次练习暂无错题' && si.gridCount === 0, JSON.stringify({ exists: rt.exists, empty: si.emptyText, grid: si.gridCount }));
    await H.closeSheet(page);

    // recite：CH_X 2 题答成 错/对（错题 1 道），切背题模式后不渲染重练按钮
    sidX = await newSession(page, CH_X, 'seq');
    const ansX = await answerAll(page, ['wrong', 'correct']);
    R.ok('V17D-1.10 预设：CH_X 2 题会话答成 错/对（错题 1 道）', ansX.length === 2 && ansX.every((x) => x.ok), JSON.stringify(ansX.map((x) => [x.i, x.judge])));
    const sw1 = await H.switchModeInSheet(page, 'recite');
    const sx1 = await H.sessionOne(page, sidX);
    R.ok('V17D-1.11 预设：CH_X 会话切到背题模式（mode=recite）', sw1.ok === true && sx1.mode === 'recite', JSON.stringify({ sw: sw1, mode: sx1.mode }));
    await H.openSheet(page);
    await H.clickChip(page);
    rt = await H.retryInfo(page);
    si = await H.sheetInfo(page);
    R.ok(
      'V17D-1.12 recite 会话：即使错题 1 道且只看错题开，也不渲染重练按钮（筛选行仍存在、chip 仍可点）',
      rt.exists === false && rt.chipExists === true && si.chipPressed === 'true',
      JSON.stringify({ exists: rt.exists, chip: rt.chipPressed }),
    );
    await H.closeSheet(page);
    const sw2 = await H.switchModeInSheet(page, 'seq');
    R.ok('V17D-1.13 复原：CH_X 会话切回顺序模式（mode=seq）', sw2.ok === true && (await H.sessionOne(page, sidX)).mode === 'seq', '');

    // exam：无筛选行（不渲染只看错题 chip / 重练按钮）
    await H.toSetup(page, BANK, `chapter=${enc(CH_B)}&type=&mode=exam`);
    const ex = await H.startPrimary(page);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(450);
    await H.openSheet(page);
    rt = await H.retryInfo(page);
    si = await H.sheetInfo(page);
    R.ok('V17D-1.14 exam 会话：答题卡无筛选行（无只看错题 chip、无重练按钮）', ex.ok === true && rt.chipExists === false && rt.exists === false && si.hasChip === false, JSON.stringify({ chip: rt.chipExists, exists: rt.exists, hasChip: si.hasChip }));
    await H.closeSheet(page);
    await H.toQuizById(page, sidB);
    await sleep(350);

    // 零写库基线快照（此后 S2–S4 的点击/重练/作答都不得改动库内作答数据）
    snap0 = await H.retrySnap(page);
    inWrong0 = (await H.progressRows(page, BANK)).filter((p) => p.inWrong).length;
    R.eq('V17D-1.15 基线：错题本中 inWrong 的 progress 行数 = 3（CH_B 2 + CH_X 1）', inWrong0, 3);
  });

  /* ================================================================ */
  /* S2 开启跳转与提示条（PRD 77）                                     */
  /* ================================================================ */
  await R.section('S2 开启跳转与提示条（PRD 77）', async () => {
    await H.jumpByNumber(page, 2); // 第 2 题（答对，非错题）
    await H.waitIndex(page, 2, 6000);
    await H.openSheet(page);
    await H.clickChip(page);
    let rt = await H.retryInfo(page);
    R.ok('V17D-2.0 预设：在第 2 题（非错题）勾只看错题后重练按钮出现且 aria-pressed="false"', rt.exists === true && rt.ariaPressed === 'false', '');

    const cr = await H.clickRetry(page);
    rt = await H.retryInfo(page);
    R.ok('V17D-2.1 点「错题重练」→ aria-pressed="true" 且视觉为 primary 填充（bg-primary-600 text-white）', cr.ok === true && rt.ariaPressed === 'true' && rt.active === true, JSON.stringify({ aria: rt.ariaPressed, active: rt.active, cls: rt.cls }));
    R.ok('V17D-2.2 观察：点「错题重练」后答题卡仍保持打开（不主动关闭，符合 ARCH §3.2 裁决）', rt.dialogOpen === true, JSON.stringify({ dialogOpen: rt.dialogOpen }));
    R.ok('V17D-2.3 答题卡打开时 DOM 已出现 [data-retry-banner] 且文案逐字「错题重练中：本次作答不保存、不计入统计」，<main data-retry-mode="1">', rt.banner === '错题重练中：本次作答不保存、不计入统计' && rt.retryMode === '1', JSON.stringify({ banner: rt.banner, mode: rt.retryMode }));
    await H.closeSheet(page);

    let ci = await H.curIndex(page);
    R.ok('V17D-2.4 当前在第 2 题（非错题）开启重练 → 落到错题集合第一道（原始下标最小者，第 1 / 3 题）', ci && ci.index === 1, JSON.stringify(ci));

    rt = await H.retryInfo(page);
    R.ok('V17D-2.5 重练态不渲染历史提示行 [data-answer-source="history"]', rt.hasHistory === false, '');
    R.ok(
      'V17D-2.6 未重练错题显示原保存结论行：[data-retry-original="wrong"]、data-original-selected=原所选、文案「上次作答：答错（你选了 X） · 本次重练不计入统计」',
      !!rt.original && rt.original.kind === 'wrong' && rt.original.selected === origSel0 && rt.original.text === `上次作答：答错（你选了 ${origSel0}） · 本次重练不计入统计`,
      JSON.stringify({ orig: rt.original, origSel0 }),
    );

    // 已在错题上 → 保持当前题不跳
    await H.openSheet(page);
    await H.clickRetry(page); // 关闭
    rt = await H.retryInfo(page);
    R.ok('V17D-2.7 再点「错题重练」关闭：aria-pressed="false"、banner 消失、data-retry-mode="0"', rt.ariaPressed === 'false' && rt.banner === null && rt.retryMode === '0', JSON.stringify({ aria: rt.ariaPressed, banner: rt.banner, mode: rt.retryMode }));
    await H.clickRetry(page); // 在第 1 题（错题）上再次开启
    await H.closeSheet(page);
    ci = await H.curIndex(page);
    rt = await H.retryInfo(page);
    R.ok('V17D-2.8 当前已在错题（第 1 题）上开启重练 → 保持当前题不跳（仍第 1 / 3 题、banner 存在）', ci && ci.index === 1 && rt.banner !== null && rt.retryMode === '1', JSON.stringify({ ci, banner: rt.banner }));
  });

  /* ================================================================ */
  /* S3 重练可作答并反馈（PRD 78）                                     */
  /* ================================================================ */
  await R.section('S3 重练可作答并反馈（PRD 78）', async () => {
    let qs = await H.quizState(page);
    R.ok('V17D-3.1 重练态错题解除锁定：选项非 disabled（allDisabled=false、anyDisabled=false）', qs.opts.length >= 2 && qs.allDisabled === false && qs.anyDisabled === false, JSON.stringify({ n: qs.opts.length, all: qs.allDisabled, any: qs.anyDisabled }));

    let sb = await H.submitBtn(page);
    R.ok('V17D-3.2 重练态未选选项时「提交答案」为禁用态', !!sb && sb.disabled === true, JSON.stringify(sb));

    const q0 = await H.curQuiz(page);
    const wrong0 = pickLetters(q0, 'wrong');
    const co = await H.clickOption(page, wrong0);
    await sleep(260);
    sb = await H.submitBtn(page);
    R.ok('V17D-3.3 选中选项后「提交答案」变为可用（文本以「提交答案」开头）', co.ok === true && !!sb && sb.disabled === false && /^提交答案/.test(sb.text), JSON.stringify({ co, sb }));

    const sub = await H.clickMainBtn(page, '提交答案', { wait: 700 });
    const hk = await H.quizHooks(page);
    let body = await page.locator('body').innerText();
    R.ok(
      'V17D-3.4 重练提交后显示本次重练对错与解析：data-answer-status="wrong"、含「回答错误」与「答案解析」',
      sub.ok === true && hk.answerStatus === 'wrong' && /回答错误/.test(body) && /答案解析|暂无解析/.test(body),
      JSON.stringify({ sub, status: hk.answerStatus, exp: /答案解析/.test(body) }),
    );

    const optAfter = await H.optStates(page);
    const clickAgain = await H.clickOption(page, wrong0);
    R.ok('V17D-3.5 本题本次重练判定后再点选项无效（选项全部 disabled、点击返回 disabled）', optAfter.length > 0 && optAfter.every((o) => o.disabled === true) && clickAgain.ok === false, JSON.stringify({ clickAgain, st: optAfter.slice(0, 2) }));

    const rtNow = await H.retryInfo(page);
    R.ok('V17D-3.6 本题已有重练结果后不再显示「上次作答」原结论行（[data-retry-original] 消失）', rtNow.original === null, JSON.stringify(rtNow.original));

    // 另一道错题（第 3 题）在重练中答对
    await H.jumpByNumber(page, 3);
    await H.waitIndex(page, 3, 6000);
    const r3 = await H.answerCurrent(page, 'correct', 750);
    const hk3 = await H.quizHooks(page);
    body = await page.locator('body').innerText();
    R.ok(
      'V17D-3.7 第 3 题（另一错题）在重练中可重新作答：答对 → data-answer-status="correct"、含「回答正确」',
      r3.ok === true && r3.judge === 'correct' && hk3.answerStatus === 'correct' && /回答正确/.test(body),
      JSON.stringify({ r3: { ok: r3.ok, judge: r3.judge }, status: hk3.answerStatus }),
    );
  });

  /* ================================================================ */
  /* S4 零写库（PRD 79）+ 退出后回原保存结果                            */
  /* ================================================================ */
  await R.section('S4 零写库（PRD 79）', async () => {
    const snap1 = await H.retrySnap(page);
    const diffs = H.snapDiff(snap0, snap1);
    R.ok(
      'V17D-4.1 零写库（核心）：重练开启 / 切题 / 作答 / 判定前后 progress、attempts、daily、kv、banks、sessions.answers 全部一致（仅 sessions.index、elapsedMs 可变）',
      diffs.length === 0,
      diffs.join('; '),
    );
    R.eq('V17D-4.2 sessions 条数不变', snap1.sessionsCount, snap0.sessionsCount);
    const inWrongNow = (await H.progressRows(page, BANK)).filter((p) => p.inWrong).length;
    R.eq('V17D-4.3 错题本条数不变（progress.inWrong 行数与基线一致）', inWrongNow, inWrong0);
    const mastered = (await H.progressRows(page, BANK)).filter((p) => p.mastered).length;
    R.eq('V17D-4.4 mastered 不变（无行被标记已掌握）', mastered, 0);

    // 退出重练 → 回原保存结果并重新锁定（答题卡保持打开时读取 aria-pressed，closeSheet 后按钮不在 DOM）
    await H.openSheet(page);
    await H.clickRetry(page); // 关闭
    const rt = await H.retryInfo(page);
    await H.closeSheet(page);
    R.ok('V17D-4.5 退出重练：banner 消失、data-retry-mode="0"、重练按钮 aria-pressed="false"', rt.banner === null && rt.retryMode === '0' && rt.ariaPressed === 'false', JSON.stringify({ banner: rt.banner, mode: rt.retryMode, aria: rt.ariaPressed }));

    // 当前在第 3 题（原错题）
    const qs = await H.quizState(page);
    R.ok(
      'V17D-4.6 退出后第 3 题回到原保存结果并重新锁定：选项全 disabled、判定答错、正确项标绿',
      qs.allDisabled === true && qs.judgeText === 'wrong' && qs.correctOpts.length >= 1 && qs.correctOpts.every((l) => right2.includes(l)),
      JSON.stringify({ allDisabled: qs.allDisabled, judge: qs.judgeText, correct: qs.correctOpts, right2 }),
    );
    R.ok('V17D-4.7 退出后第 3 题仍显示原保存的错选（红）选项', qs.wrongOpts.join(',') === origSel2, JSON.stringify({ wrong: qs.wrongOpts, origSel2 }));
  });

  /* ================================================================ */
  /* S5 统计口径不变（PRD 80）                                         */
  /* ================================================================ */
  await R.section('S5 统计口径不变（PRD 80）', async () => {
    // 基线：只看错题开、重练关
    await H.openSheet(page);
    const base = await H.sheetInfo(page);
    await H.closeSheet(page);
    R.ok('V17D-5.0 基线答题卡（只看错题开、重练关）：小字「错题 2 题 · 共 3 题」、红格 2、宫格 2 格', base.miniText === '错题 2 题 · 共 3 题' && base.red === 2 && base.gridCount === 2, JSON.stringify({ mini: base.miniText, red: base.red, n: base.gridCount }));

    // 开启重练（答题卡保持打开时读取）
    await H.openSheet(page);
    await H.clickRetry(page);
    const during = await H.sheetInfo(page);
    const rtDuring = await H.retryInfo(page);
    R.ok('V17D-5.1 重练开启（答题卡打开）：统计行 / 宫格 / 小字与基线完全一致（重练答案不进统计）', JSON.stringify(during.statsSpans) === JSON.stringify(base.statsSpans) && JSON.stringify(during.labels) === JSON.stringify(base.labels) && during.red === base.red && during.green === base.green && during.gray === base.gray && during.miniText === base.miniText && rtDuring.ariaPressed === 'true', JSON.stringify({ stats: during.statsSpans, base: base.statsSpans, labels: during.labels }));
    await H.closeSheet(page);

    // 在重练中改写第 3 题（原错题）为答对 → 统计仍不变
    const q2 = await H.curQuiz(page);
    const rightNow = pickLetters(q2, 'correct');
    await H.clickOption(page, rightNow);
    await sleep(250);
    const subAgain = await H.clickMainBtn(page, '提交答案', { wait: 650 });
    const hk = await H.quizHooks(page);
    R.ok('V17D-5.2 重练中把第 3 题答对（重练态 status=correct）', subAgain.ok === true && hk.answerStatus === 'correct', JSON.stringify({ sub: subAgain.ok, status: hk.answerStatus }));

    await H.openSheet(page);
    const after = await H.sheetInfo(page);
    await H.closeSheet(page);
    R.ok(
      'V17D-5.3 重练答对后答题卡：已答/正确/错误/未做、宫格颜色、题号与重练前完全一致（3 题仍为 2 错 1 对）',
      JSON.stringify(after.statsSpans) === JSON.stringify(base.statsSpans) &&
        JSON.stringify(after.labels) === JSON.stringify(base.labels) &&
        after.red === base.red &&
        after.green === base.green &&
        after.gray === base.gray &&
        after.miniText === base.miniText,
      JSON.stringify({ stats: after.statsSpans, base: base.statsSpans, red: after.red, green: after.green }),
    );
  });

  /* ================================================================ */
  /* S6 清理路径 5 条（PRD 81）                                        */
  /* ================================================================ */
  await R.section('S6 清理路径（PRD 81）', async () => {
    // ① 再点一次「错题重练」
    await H.openSheet(page);
    await H.clickRetry(page); // 关
    let rt = await H.retryInfo(page);
    await H.closeSheet(page);
    let qs = await H.quizState(page);
    R.ok('V17D-6.1 清理①：再点「错题重练」→ banner 消失、data-retry-mode="0"、aria-pressed="false"，题目回原保存结果并重新锁定', rt.banner === null && rt.retryMode === '0' && rt.ariaPressed === 'false' && qs.allDisabled === true && qs.judgeText === 'wrong', JSON.stringify({ banner: rt.banner, mode: rt.retryMode, aria: rt.ariaPressed, judge: qs.judgeText }));

    // ② 取消勾选「只看错题」
    await H.openSheet(page);
    await H.clickRetry(page); // 开
    await H.clickChip(page); // 取消只看错题 → 立即 clearRetry
    rt = await H.retryInfo(page);
    await H.closeSheet(page);
    qs = await H.quizState(page);
    R.ok('V17D-6.2 清理②：取消「只看错题」→ 立即退出重练（banner 消失、data-retry-mode="0"、题目回原保存结果并锁定）', rt.banner === null && rt.retryMode === '0' && rt.exists === false && qs.allDisabled === true && qs.judgeText === 'wrong', JSON.stringify({ banner: rt.banner, mode: rt.retryMode, exists: rt.exists, judge: qs.judgeText }));

    // 重新勾上只看错题（后续路径需要）
    await H.openSheet(page);
    await H.clickChip(page);
    await H.closeSheet(page);

    // ③ 答题卡切模式（顺序 → 快刷）
    await H.openSheet(page);
    await H.clickRetry(page); // 开
    await H.closeSheet(page);
    R.ok('V17D-6.3 进入重练态（banner 存在、data-retry-mode="1"）', (await H.retryInfo(page)).banner !== null && (await H.quizHooks(page)).retryMode === '1', '');
    const sm1 = await H.switchModeInSheet(page, 'quick');
    await sleep(350);
    rt = await H.retryInfo(page);
    const sAfterQuick = await H.sessionOne(page, sidB);
    R.ok('V17D-6.4 清理③：答题卡切模式（顺序→快刷）成功后退出重练（banner 消失、data-retry-mode="0"），会话 mode=quick', sm1.ok === true && rt.banner === null && rt.retryMode === '0' && sAfterQuick.mode === 'quick', JSON.stringify({ sm: sm1, banner: rt.banner, mode: rt.retryMode, smode: sAfterQuick.mode }));
    const sm2 = await H.switchModeInSheet(page, 'seq');
    R.ok('V17D-6.5 切回顺序模式（mode=seq）', sm2.ok === true && (await H.sessionOne(page, sidB)).mode === 'seq', JSON.stringify(sm2));

    // ④ 离开答题页再进入（整页重建）→ 重练态不持久化
    await H.openSheet(page);
    await H.clickRetry(page); // 开
    await H.closeSheet(page);
    R.ok('V17D-6.6 进入重练态（banner 存在）后再离开', (await H.retryInfo(page)).banner !== null, '');
    await L.go(page, '/', 900); // 离开答题页（路由卸载）
    await page.reload({ waitUntil: 'domcontentloaded' }); // 整页重建（非重练持久化验证要求全新文档）
    await sleep(900);
    await H.toQuizById(page, sidB);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(420);
    rt = await H.retryInfo(page);
    qs = await H.quizState(page);
    R.ok('V17D-6.7 清理④：离开再进入（整页重建）→ 重练态不持久化（banner 消失、data-retry-mode="0"）', rt.banner === null && rt.retryMode === '0', JSON.stringify({ banner: rt.banner, mode: rt.retryMode }));
    R.ok('V17D-6.8 重建后题目为原保存结果并锁定（选项全 disabled、判定答错）', qs.allDisabled === true && qs.judgeText === 'wrong', JSON.stringify({ all: qs.allDisabled, judge: qs.judgeText }));
    await H.openSheet(page);
    const rtReset = await H.retryInfo(page);
    R.ok('V17D-6.9 重建后答题卡「只看错题」已重置为未勾选（aria-pressed="false"）→ 重练按钮不渲染', rtReset.chipPressed === 'false' && rtReset.exists === false, JSON.stringify({ chipPressed: rtReset.chipPressed, exists: rtReset.exists }));
    await H.clickChip(page);
    rt = await H.retryInfo(page);
    R.ok('V17D-6.10 重建后重新勾选「只看错题」→ 重练按钮出现且 aria-pressed="false"', rt.exists === true && rt.ariaPressed === 'false', JSON.stringify({ exists: rt.exists, aria: rt.ariaPressed }));
    await H.closeSheet(page);

    // ⑤ 切到另一会话（SPA 内 hash 切换）再切回
    await H.openSheet(page);
    await H.clickRetry(page); // 开
    await H.closeSheet(page);
    R.ok('V17D-6.11 进入重练态（banner 存在）', (await H.retryInfo(page)).banner !== null, '');
    await H.hashTo(page, `/quiz/${sidX}`, 1100);
    const otherSid = await H.curSid(page);
    await H.hashTo(page, `/quiz/${sidB}`, 1100);
    rt = await H.retryInfo(page);
    qs = await H.quizState(page);
    R.ok('V17D-6.12 清理⑤：切到另一会话再切回 → 重练态清除（banner 消失、data-retry-mode="0"），题目回原保存结果并锁定', otherSid === sidX && rt.banner === null && rt.retryMode === '0' && qs.allDisabled === true && qs.judgeText === 'wrong', JSON.stringify({ otherSid, banner: rt.banner, mode: rt.retryMode, judge: qs.judgeText }));
  });

  /* ================================================================ */
  /* S7 快刷重练（PRD 82）                                             */
  /* ================================================================ */
  await R.section('S7 快刷重练（PRD 82）', async () => {
    await H.openSheet(page);
    const sw = await H.switchModeInSheet(page, 'quick');
    R.ok('V17D-7.0 预设：CH_B 会话切到快刷模式（mode=quick）', sw.ok === true && (await H.sessionOne(page, sidB)).mode === 'quick', JSON.stringify(sw));

    await H.toQuizById(page, sidB);
    await sleep(400);
    await H.openSheet(page);
    await H.clickChip(page);
    await H.clickRetry(page);
    await H.closeSheet(page);
    await H.jumpByNumber(page, 1); // 只看错题宫格只有 1、3 → 点「1」= 原始下标 0
    await H.waitIndex(page, 1, 6000);
    R.ok('V17D-7.1 快刷+重练：从第 1 题（错题）开始', (await H.curIndex(page)).index === 1 && (await H.quizHooks(page)).retryMode === '1', '');

    const q1 = await H.curQuiz(page);
    const right1 = pickLetters(q1, 'correct');
    const c1 = await H.clickOption(page, right1);
    await sleep(240);
    const hk1 = await H.quizHooks(page);
    const body1 = await page.locator('body').innerText();
    R.ok('V17D-7.2 快刷重练点选正确选项即判分（data-answer-status="correct"、含「回答正确」与解析）', c1.ok === true && hk1.answerStatus === 'correct' && /回答正确/.test(body1) && /答案解析|暂无解析/.test(body1), JSON.stringify({ c1: c1.ok, status: hk1.answerStatus }));
    R.ok('V17D-7.3 快刷重练答对且有下一道错题时保留提示行「回答正确，即将进入下一题…」', /回答正确，即将进入下一题…/.test(body1), body1.replace(/\n/g, ' | ').slice(0, 200));
    await sleep(760);
    let ci = await H.curIndex(page);
    R.ok('V17D-7.4 快刷重练答对 → 约 600ms 后跳到错题列表下一道错题（第 3 / 3 题）', ci && ci.index === 3, JSON.stringify(ci));

    // 最后一道错题答对 → 停住、无提示行、不弹总结
    const q2 = await H.curQuiz(page);
    const right2 = pickLetters(q2, 'correct');
    await H.clickOption(page, right2);
    await sleep(240);
    const hk2 = await H.quizHooks(page);
    const body2 = await page.locator('body').innerText();
    const dlg2 = await H.dialogCount(page);
    R.ok(
      'V17D-7.5 快刷重练答对（最后一道错题）→ 不渲染「即将进入下一题 / 即将结束本次练习」提示行、不弹完成总结',
      hk2.answerStatus === 'correct' && !/回答正确，即将进入下一题…|回答正确，即将结束本次练习…/.test(body2) && dlg2 === 0,
      JSON.stringify({ status: hk2.answerStatus, dlg: dlg2, soon: /即将/.test(body2) }),
    );
    await sleep(950);
    ci = await H.curIndex(page);
    R.ok('V17D-7.6 无下一道错题时 600ms 后仍停在当前题（第 3 / 3 题）且不弹完成总结', ci && ci.index === 3 && (await H.dialogCount(page)) === 0, JSON.stringify(ci));

    // 答错 → 停在当前并展开解析（先退出再进入重练清空临时答案，使第 1 题可重新作答；PRD D3）
    await H.openSheet(page);
    await H.clickRetry(page); // 退出重练（清空临时答案）
    await H.clickRetry(page); // 再进入重练（retryAnswers 为空）
    await H.closeSheet(page);
    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);
    const q3 = await H.curQuiz(page);
    const wrong3 = pickLetters(q3, 'wrong');
    const c3 = await H.clickOption(page, wrong3);
    await sleep(950);
    ci = await H.curIndex(page);
    const hk3 = await H.quizHooks(page);
    const body3 = await page.locator('body').innerText();
    R.ok(
      'V17D-7.7 快刷重练答错 → 停在当前并展开解析（data-answer-status="wrong"、含「回答错误」与解析、未自动跳）',
      c3.ok === true && hk3.answerStatus === 'wrong' && ci && ci.index === 1 && /回答错误/.test(body3) && /答案解析|暂无解析/.test(body3),
      JSON.stringify({ status: hk3.answerStatus, ci, exp: /答案解析/.test(body3) }),
    );
  });

  /* ================================================================ */
  /* S8 autoNext（PRD 83）                                             */
  /* ================================================================ */
  await R.section('S8 普通模式 autoNext（PRD 83）', async () => {
    await L.go(page, '/settings');
    await L.waitText(page, /交互偏好|题目字号/, 15000);
    await sleep(450);
    const tgOn = await H.toggleRow(page, '提交后自动跳下一题');
    R.ok('V17D-8.1 设置页打开「提交后自动跳下一题」（aria-checked=true）', tgOn.ok === true && tgOn.after === 'true', JSON.stringify(tgOn));

    await H.toQuizById(page, sidB);
    await sleep(400);
    const swSeq = await H.switchModeInSheet(page, 'seq');
    R.ok('V17D-8.2 预设：CH_B 会话切回顺序模式（mode=seq）', swSeq.ok === true && (await H.sessionOne(page, sidB)).mode === 'seq', JSON.stringify(swSeq));

    await H.openSheet(page);
    await H.clickChip(page);
    await H.clickRetry(page);
    await H.closeSheet(page);
    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);

    // 第 1 题答对 → 约 1100ms 后到第 3 题（下一道错题）
    const q1 = await H.curQuiz(page);
    const right1 = pickLetters(q1, 'correct');
    const c1 = await H.clickOption(page, right1);
    await sleep(240);
    const s1 = await H.clickMainBtn(page, '提交答案', { wait: 400 });
    const hk1 = await H.quizHooks(page);
    const ciMid = await H.curIndex(page);
    R.ok('V17D-8.3 autoNext 触发前：已判定（data-answer-status="correct"）且提交后约 400ms 仍在第 1 题', c1.ok === true && s1.ok === true && hk1.answerStatus === 'correct' && ciMid && ciMid.index === 1, JSON.stringify({ status: hk1.answerStatus, ci: ciMid && ciMid.index }));
    await sleep(900);
    let ci = await H.curIndex(page);
    R.ok('V17D-8.4 普通模式 autoNext：重练答对 → 约 1100ms 后跳到错题列表下一道错题（第 3 / 3 题）', ci && ci.index === 3, JSON.stringify(ci));

    // 最后一道错题答对 → 不自动跳、不弹总结
    const q2 = await H.curQuiz(page);
    const right2b = pickLetters(q2, 'correct');
    await H.clickOption(page, right2b);
    await sleep(240);
    const s2 = await H.clickMainBtn(page, '提交答案', { wait: 400 });
    await sleep(1350);
    ci = await H.curIndex(page);
    R.ok('V17D-8.5 重练答对且无下一道错题 → 不自动跳（仍第 3 / 3 题）、不弹完成总结', s2.ok === true && ci && ci.index === 3 && (await H.dialogCount(page)) === 0, JSON.stringify({ ci, dlg: await H.dialogCount(page) }));

    // 关掉 autoNext → 不自动跳
    await L.go(page, '/settings');
    await L.waitText(page, /交互偏好|题目字号/, 15000);
    await sleep(450);
    const tgOff = await H.toggleRow(page, '提交后自动跳下一题');
    R.ok('V17D-8.6 复原：关闭「提交后自动跳下一题」（aria-checked=false）', tgOff.ok === true && tgOff.after === 'false', JSON.stringify(tgOff));

    await H.toQuizById(page, sidB);
    await sleep(400);
    await H.openSheet(page);
    await H.clickChip(page);
    await H.clickRetry(page);
    await H.closeSheet(page);
    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);
    const q3 = await H.curQuiz(page);
    const right3 = pickLetters(q3, 'correct');
    await H.clickOption(page, right3);
    await sleep(250);
    const s3 = await H.clickMainBtn(page, '提交答案', { wait: 1500 });
    ci = await H.curIndex(page);
    R.ok('V17D-8.7 未开 autoNext → 重练提交后不自动跳（仍在第 1 题、data-answer-status="correct"）', s3.ok === true && ci && ci.index === 1 && (await H.quizHooks(page)).answerStatus === 'correct', JSON.stringify({ ci, status: (await H.quizHooks(page)).answerStatus }));
  });

  /* ================================================================ */
  /* S9 简答题重练（PRD 78 简答部分）                                   */
  /* ================================================================ */
  await R.section('S9 简答题重练（PRD 78）', async () => {
    await H.purgeAnswerData(page); // 测试侧复位：隔离前面会话，保证 CH_LEG 干净
    const sidL = await newSession(page, CH_LEG, 'seq');
    const sl = await H.sessionOne(page, sidL);
    const qsL = await H.questionsByKeys(page, sl.items);
    const essayIdx = sl.items.findIndex((k) => qsL[k] && qsL[k].kind === 'essay');
    R.ok('V17D-9.1 预设：凝血障碍性疾病会话共 8 题且含简答题（kind=essay）', sl.items.length === 8 && essayIdx >= 0, JSON.stringify({ total: sl.items.length, essayIdx }));

    await H.jumpByNumber(page, essayIdx + 1);
    await sleep(450);
    const ta = page.locator('main textarea').first();
    R.ok('V17D-9.2 简答题正常态显示作答输入框与「查看参考答案」', (await ta.count()) > 0 && /查看参考答案/.test(await page.locator('body').innerText()), '');

    await ta.fill('qa 重练前的作答');
    await sleep(380);
    const ref1 = await H.clickMainBtn(page, '查看参考答案', { wait: 550 });
    const self1 = await H.clickMainBtn(page, '我答错了', { wait: 850 });
    const hk9 = await H.quizHooks(page);
    R.ok('V17D-9.3 预设：输入草稿 → 查看参考答案 → 自评答错（data-answer-status="wrong"）', ref1.ok === true && self1.ok === true && hk9.answerStatus === 'wrong', JSON.stringify({ ref1, self1, status: hk9.answerStatus }));

    // 进入重练
    await H.openSheet(page);
    await H.clickChip(page);
    await H.clickRetry(page);
    await H.closeSheet(page);
    let rt = await H.retryInfo(page);
    R.ok(
      'V17D-9.4 简答错题进入重练：banner 存在、data-retry-mode="1"、显示原保存结论行（data-retry-original="wrong"、data-original-selected=原作答文本、文案含「上次作答：答错（你选了 qa 重练前的作答）」）',
      rt.banner !== null && rt.retryMode === '1' && !!rt.original && rt.original.kind === 'wrong' && rt.original.selected === 'qa 重练前的作答' && /上次作答：答错（你选了 qa 重练前的作答） · 本次重练不计入统计/.test(rt.original.text),
      JSON.stringify(rt.original),
    );
    const snapE0 = await H.retrySnap(page);
    const val0 = await page.locator('main textarea').first().inputValue();
    R.ok('V17D-9.5 重练态简答输入框为空（不继承原作答）', val0 === '', 'value=' + JSON.stringify(val0));

    // 空草稿点「查看参考答案」→ Toast
    // 观察项（非缺陷）：同一题从「已作答（参考答案展开）」直接开启重练时 essayRefOpen 未被 toggleRetry 重置，
    // 按钮仍是「收起参考答案」；PRD D2/D3 未规定此项，测试侧先收起再验证空草稿拦截。
    const refOpen0 = /收起参考答案/.test(await page.locator('body').innerText());
    R.info('V17D-9.5b 观察：同题开启重练时参考答案保持展开=' + refOpen0);
    if (refOpen0) await H.clickMainBtn(page, '收起参考答案', { wait: 420 });
    const refEmpty = await H.clickMainBtn(page, '查看参考答案', { wait: 450 });
    let toast = await H.currentToast(page);
    R.ok('V17D-9.6 重练态空草稿点「查看参考答案」→ Toast「请先写下你的答案，再查看参考答案」', refEmpty.ok === true && /请先写下你的答案，再查看参考答案/.test(toast || ''), JSON.stringify({ refEmpty, toast }));

    // 输入草稿 → 查看参考答案展开
    await page.locator('main textarea').first().fill('本次重练的作答');
    await sleep(350);
    const ref2 = await H.clickMainBtn(page, '查看参考答案', { wait: 550 });
    const bodyRef = await page.locator('body').innerText();
    R.ok('V17D-9.7 重练态输入草稿后可查看参考答案（出现「收起参考答案」与「我答对了 / 我答错了」自评按钮）', ref2.ok === true && /收起参考答案/.test(bodyRef) && /我答对了/.test(bodyRef) && /我答错了/.test(bodyRef), JSON.stringify({ ref2, shou: /收起参考答案/.test(bodyRef), okBtn: /我答对了/.test(bodyRef) }));

    // 清空草稿点自评 → Toast
    await page.locator('main textarea').first().fill('');
    await sleep(320);
    await H.clickMainBtn(page, '我答错了', { wait: 450 });
    toast = await H.currentToast(page);
    R.ok('V17D-9.8 重练态空草稿点自评 → Toast「请先填写你的答案，再进行自评」', /请先填写你的答案，再进行自评/.test(toast || ''), JSON.stringify(toast));

    // 重新输入 → 自评答错
    await page.locator('main textarea').first().fill('本次重练的作答');
    await sleep(320);
    const self2 = await H.clickMainBtn(page, '我答错了', { wait: 850 });
    const hkE = await H.quizHooks(page);
    const bodyE = await page.locator('body').innerText();
    R.ok('V17D-9.9 重练态简答自评 → 显示本次重练结果与解析（data-answer-status="wrong"、含「回答错误」）', self2.ok === true && hkE.answerStatus === 'wrong' && /回答错误/.test(bodyE), JSON.stringify({ ok: self2.ok, status: hkE.answerStatus }));

    const snapE1 = await H.retrySnap(page);
    const dE = H.snapDiff(snapE0, snapE1);
    R.ok('V17D-9.10 简答重练全程零写库（progress / attempts / daily / kv / banks / sessions.answers 前后一致）', dE.length === 0, dE.join('; '));
  });

  /* ================================================================ */
  /* 收尾                                                             */
  /* ================================================================ */
  R.ok('V17D-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 3).join(' | ').slice(0, 300));
  R.ok('V17D-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 3).join(' | ').slice(0, 300));
  R.ok('V17D-Z3 全程无 HTTP>=400', logs.http.length === 0, logs.http.slice(0, 5).join(' | ').slice(0, 300));

  const sum = R.summary(logs);
  try {
    fs.writeFileSync(
      path.resolve(__dirname, '.qa-v17-retry.log'),
      JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1),
      'utf8',
    );
  } catch (e) {
    /* ignore */
  }
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
