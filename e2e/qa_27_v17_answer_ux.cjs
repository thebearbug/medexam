/**
 * QA v1.7 / qa_27_v17_answer_ux.cjs —— 答题体验增强（PRD v1.7 验收 59–75 / 97 / 98 部分）
 *
 * 覆盖：
 *   S1/S2/S3  FR-A 题型弹层按章节范围计数（验收 59–64）
 *   S4        FR-B 触摸滑动切题：左右滑 / 阈值 / 边界 / 弹层禁用 / 不误触 / 双指（验收 65–69）
 *   S5        FR-C 只看错题导航（验收 70 / 71–75，含 exam 左滑）
 *   S6        FR-G 切题回顶：按钮 / 宫格 / 滑动 / 快刷自动跳 / autoNext（验收 97–98）
 *
 * 断言编号 V17A-…（每条均有可读中文描述）。
 * 数据全部通过真实 UI 流程产生；测试侧只做两类复位（均在条文注明）：
 *   1) 开头 resetOriginData（清库 + localStorage，脚本可重复运行）；
 *   2) 区块间 purgeAnswerData（只清 progress/attempts/daily/sessions，隔离各区块前置数据）。
 * 独立 profile：e2e/.qa-v17-answer-ux（可用 QA_PROFILE 覆盖）。
 * 运行：node e2e/qa_27_v17_answer_ux.cjs > e2e/.qa-v17-answer-ux.log
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v17-answer-ux');

const H = require('./qa_v17_lib.cjs');
const { L, sleep, enc, resetOriginData, injectProbes, makeRunner } = H;

const BANK = 'builtin-neike';
const LEU = '血液系统疾病 / 白血病'; // 220 题 {A1:69,A2:70,A3:25,B:35,J:21}
const COPD = '呼吸系统疾病 / 慢性支气管炎和慢阻肺'; // 114 题 {A1:16,A2:42,A3:43,B:12,'':1}
const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题，全 A1
const CH_B = '泌尿系统疾病 / 遗传性肾病'; // 3 题，全 A2
const CH_X = '循环系统疾病 / 循环总论'; // 2 题，全 A2

/** 从设置页主按钮进入答题页，返回 sid */
async function newSession(page, chapter, mode = 'seq', type = '') {
  await H.toSetup(page, BANK, `chapter=${enc(chapter)}&type=${type}&mode=${mode}`);
  const st = await H.startPrimary(page);
  if (!st.ok || !st.sid) throw new Error('无法创建/进入会话: ' + JSON.stringify(st));
  await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
  await sleep(380);
  return st.sid;
}

/** 顺序作答整组题（点选 → 提交答案 → 下一题） */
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

/** 读底部 [data-action="next"] 状态 */
async function nextBtn(page) {
  return page.evaluate(() => {
    const b = document.querySelector('[data-action="next"]');
    return b ? { disabled: !!b.disabled, text: (b.innerText || '').replace(/\s+/g, ' ').trim(), cls: String(b.className || '') } : null;
  });
}

/** 读底部 [data-action="prev"] 状态 */
async function prevBtn(page) {
  return page.evaluate(() => {
    const b = document.querySelector('[data-action="prev"]');
    return b ? { disabled: !!b.disabled, text: (b.innerText || '').replace(/\s+/g, ' ').trim() } : null;
  });
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_27_v17_answer_ux');
  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info('reset=' + JSON.stringify(reset));
  await L.go(page, '/');
  await L.waitText(page, /今日已答|还没有题库/, 60000);
  await sleep(500);

  /* ================================================================ */
  /* S1 题型弹层按章节范围计数（PRD 59 / 60 / 64）                     */
  /* ================================================================ */
  await R.section('S1 题型弹层按章节范围计数（PRD 59/60/64）', async () => {
    await H.toSetup(page, BANK, `chapter=${enc(LEU)}&type=&mode=seq`);
    const info = await H.setupInfo(page);
    R.eq('V17A-1.1 白血病范围「当前范围 220 题」', info.scopeCount, 220);

    const ts = await H.openTypeSheet(page);
    R.ok(
      'V17A-1.2 打开「选择题型（可多选）」弹层且 [data-type-sheet="1"] 存在',
      ts.open && ts.title === '选择题型（可多选）',
      JSON.stringify({ open: ts.open, title: ts.title }),
    );
    R.eq(
      'V17A-1.3 「全部题型」[data-type-option="all"] [data-type-count]="220"',
      ts.all && ts.all.countAttr,
      '220',
    );
    R.ok(
      'V17A-1.4 「全部题型」副文案逐字「不限题型，共 220 题」（不再是 8678）',
      !!ts.all && /不限题型，共 220 题/.test(ts.all.text),
      ts.all && ts.all.text,
    );
    R.eq('V17A-1.5 「全部题型」计数与设置页「当前范围 220 题」一致（220=220）', ts.all && ts.all.count, info.scopeCount);

    const exp = [
      ['A1', 69],
      ['A2', 70],
      ['A3', 25],
      ['B', 35],
      ['J', 21],
      ['blank', 0],
    ];
    R.eq(
      'V17A-1.6 白血病范围题型行计数（A1 69 / A2 70 / A3 25 / B 35 / J 21 / 未分类 0）',
      JSON.stringify(ts.rows.map((r) => [r.opt, r.count])),
      JSON.stringify(exp),
    );
    R.eq('V17A-1.7 ΣN = 220（各题型行之和 = 全部题型计数）', ts.sum, 220);
    R.eq('V17A-1.8 题型排序 A1→A2→A3→B→J→未分类（整库无 A4/X，故不出现）', ts.rows.map((r) => r.opt).join(','), 'A1,A2,A3,B,J,blank');

    const blank = ts.rows.find((r) => r.opt === 'blank');
    R.ok(
      'V17A-1.9 整库有但范围内 0 题的题型仍渲染：未分类行 data-type-count="0"、文案含「未分类 / 0 题 /（未标记题型）」',
      !!blank && blank.countAttr === '0' && blank.count === 0 && /未分类/.test(blank.text) && /0 题/.test(blank.text) && /（未标记题型）/.test(blank.text),
      blank && JSON.stringify({ text: blank.text, countAttr: blank.countAttr }),
    );
    R.ok('V17A-1.10 题型弹层无横向滚动（scrollWidth ≤ clientWidth）', ts.scroll && ts.scroll.sw <= ts.scroll.cw + 1, JSON.stringify(ts.scroll));
    await H.closeSheet(page);
  });

  /* ================================================================ */
  /* S2 已选 0 题题型不被清除或隐藏（PRD 63）                           */
  /* ================================================================ */
  await R.section('S2 已选 0 题题型保持勾选（PRD 63）', async () => {
    await H.openCard(page, '题型');
    await H.clickTypeOption(page, 'blank');
    const ts = await H.typeSheetInfo(page);
    const blank = ts.rows.find((r) => r.opt === 'blank');
    R.ok(
      'V17A-2.1 勾选 0 题题型后该行保持勾选态（border-primary-500 bg-primary-50 + 勾选框 bg-primary-600）',
      !!blank && blank.active === true && blank.checked === true,
      JSON.stringify(blank),
    );
    R.eq('V17A-2.2 勾选后该行计数仍显示 0 题', blank && blank.count, 0);
    R.eq('V17A-2.3 底部按钮文案「完成（已选 1 项）」', ts.doneText, '完成（已选 1 项）');
    R.ok('V17A-2.4 「全部题型」行退出选中态', !!ts.all && ts.all.active === false && ts.all.checked === null, JSON.stringify(ts.all));
    R.eq('V17A-2.5 题型顺序不变（未分类仍在末尾）', ts.rows.map((r) => r.opt).join(','), 'A1,A2,A3,B,J,blank');
    await H.closeSheet(page);

    const card = await H.cardInfo(page, '题型');
    R.eq('V17A-2.6 关闭弹层后题型 SelectorCard 显示「未分类」', card && card.value, '未分类');
    const info = await H.setupInfo(page);
    R.eq('V17A-2.7 已选 0 题题型后「当前范围 0 题」', info.scopeCount, 0);
    R.ok(
      'V17A-2.8 范围 0 题警示文案「当前筛选范围没有题目，请调整题型 / 章节 / 模式。」可见',
      /当前筛选范围没有题目，请调整题型 \/ 章节 \/ 模式。/.test(info.text),
      info.text.slice(0, 160).replace(/\n/g, ' | '),
    );
  });

  /* ================================================================ */
  /* S3 清空章节回整库 / 多选 2 章节 / 深链（PRD 60 / 61 / 62）           */
  /* ================================================================ */
  await R.section('S3 整库口径 / 多选章节 / 深链（PRD 60/61/62）', async () => {
    await H.toSetup(page, BANK, 'chapter=&type=&mode=seq');
    const st = await H.setupInfo(page);
    R.eq('V17A-3.1 空值参数清空章节与题型后「当前范围 8678 题」', st.scopeCount, 8678);

    let ts = await H.openTypeSheet(page);
    R.eq('V17A-3.2 整库口径「全部题型」data-type-count="8678"', ts.all && ts.all.countAttr, '8678');
    R.ok('V17A-3.3 整库口径副文案「不限题型，共 8678 题」', /不限题型，共 8678 题/.test((ts.all && ts.all.text) || ''), ts.all && ts.all.text);
    R.eq(
      'V17A-3.4 整库口径各题型计数与 v1.1 基线一致（A1 2965 / A2 2218 / A3 1324 / B 1460 / J 710 / 未分类 1）',
      JSON.stringify(ts.rows.map((r) => [r.opt, r.count])),
      JSON.stringify([
        ['A1', 2965],
        ['A2', 2218],
        ['A3', 1324],
        ['B', 1460],
        ['J', 710],
        ['blank', 1],
      ]),
    );
    R.eq('V17A-3.5 整库口径 ΣN = 8678', ts.sum, 8678);
    await H.closeSheet(page);

    // 弹层外多选 2 个章节（UI 选择，不改 URL）
    await H.openChapterSheet(page);
    await H.clickRowName(page, LEU);
    await H.clickRowName(page, COPD);
    await H.clickSheetDone(page);
    const st2 = await H.setupInfo(page);
    R.eq('V17A-3.6 弹层外多选 2 章节（白血病 + 慢阻肺）→「当前范围 334 题」（无需刷新页面）', st2.scopeCount, 334);
    ts = await H.openTypeSheet(page);
    R.eq(
      'V17A-3.7 再次打开题型弹层 → 新范围计数（A1 85 / A2 112 / A3 68 / B 47 / J 21 / 未分类 1）',
      JSON.stringify(ts.rows.map((r) => [r.opt, r.count])),
      JSON.stringify([
        ['A1', 85],
        ['A2', 112],
        ['A3', 68],
        ['B', 47],
        ['J', 21],
        ['blank', 1],
      ]),
    );
    R.eq('V17A-3.8 多选范围「全部题型」计数 = 334', ts.all && ts.all.count, 334);
    R.eq('V17A-3.9 多选范围 ΣN = 334', ts.sum, 334);
    await H.closeSheet(page);

    // 深链进入另一章节（慢阻肺 114）
    await H.toSetup(page, BANK, `chapter=${enc(COPD)}&type=&mode=seq`);
    const st3 = await H.setupInfo(page);
    R.eq('V17A-3.10 深链 ?chapter=慢阻肺 →「当前范围 114 题」', st3.scopeCount, 114);
    ts = await H.openTypeSheet(page);
    R.eq(
      'V17A-3.11 慢阻肺范围题型计数（A1 16 / A2 42 / A3 43 / B 12 / J 0 / 未分类 1；整库 0 题的 J 仍渲染）',
      JSON.stringify(ts.rows.map((r) => [r.opt, r.count])),
      JSON.stringify([
        ['A1', 16],
        ['A2', 42],
        ['A3', 43],
        ['B', 12],
        ['J', 0],
        ['blank', 1],
      ]),
    );
    R.eq('V17A-3.12 慢阻肺范围 ΣN = 114', ts.sum, 114);
    await H.closeSheet(page);
  });

  /* ================================================================ */
  /* S4 滑动切题（PRD 65–69）                                          */
  /* ================================================================ */
  await R.section('S4 触摸滑动切题（PRD 65–69）', async () => {
    await H.purgeAnswerData(page); // 测试侧复位：隔离前面区块数据，保证 CH_A 会话干净
    const sid = await newSession(page, CH_A, 'seq');
    await H.waitIndex(page, 1, 6000);
    await sleep(300);

    const hooks = await H.quizHooks(page);
    R.eq('V17A-4.1 进入答题页初始 window.scrollY=0', await H.scrollY(page), 0);
    R.ok(
      'V17A-4.2 <main data-swipe-area="1" data-swipe-root="1"> 存在',
      hooks.swipeArea === '1' && hooks.swipeRoot === '1',
      JSON.stringify(hooks),
    );

    // 65：左滑 → 第 2 题；右滑 → 回第 1 题
    let sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 620 });
    let ci = await H.curIndex(page);
    R.ok(
      'V17A-4.3 第 1 题左滑（dx=-120,dy=0）→ 第 2 / 5 题（命中阈值时 touchend preventDefault=true）',
      ci && ci.index === 2 && sw.prevented === true,
      JSON.stringify({ ci, prevented: sw.prevented, sw }),
    );
    sw = await H.touchSwipe(page, { dx: 120, dy: 0, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.4 第 2 题右滑（dx=+120）→ 回到第 1 / 5 题', ci && ci.index === 1, JSON.stringify(ci));

    // 66：阈值
    sw = await H.touchSwipe(page, { dx: -40, dy: 0, wait: 460 });
    ci = await H.curIndex(page);
    R.ok(
      'V17A-4.5 阈值：dx=-40（|dx|<60）不切题（仍第 1 题，未 preventDefault）',
      ci && ci.index === 1 && sw.prevented === false,
      JSON.stringify({ ci, prevented: sw.prevented }),
    );
    sw = await H.touchSwipe(page, { dx: 80, dy: 70, wait: 460 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.6 阈值：dx=+80,dy=+70（|dx|<1.5|dy|）不切题（仍第 1 题）', ci && ci.index === 1 && sw.prevented === false, JSON.stringify({ ci, prevented: sw.prevented }));
    sw = await H.touchSwipe(page, { dx: -90, dy: -30, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.7 阈值：dx=-90,dy=-30（90≥60 且 90≥1.5×30）→ 切到第 2 题', ci && ci.index === 2, JSON.stringify(ci));

    // 67：第 1 题右滑无动作（无 Toast、sessions.index 不变）
    await H.clickBottom(page, '上一题', { exact: true, wait: 520 });
    await H.waitIndex(page, 1, 6000);
    const t0 = (await H.readToasts(page)).length;
    sw = await H.touchSwipe(page, { dx: 120, dy: 0, wait: 520 });
    ci = await H.curIndex(page);
    const q1 = await H.curQuiz(page);
    const t1 = (await H.readToasts(page)).length;
    R.ok(
      'V17A-4.8 边界：第 1 题右滑无动作（仍第 1 题、sessions.index=0、无 Toast）',
      ci && ci.index === 1 && q1 && q1.index === 0 && t1 === t0,
      JSON.stringify({ ci, idx: q1 && q1.index, t0, t1, prevented: sw.prevented }),
    );

    // 67b：最后一题左滑无动作（不弹完成总结 / 交卷 / 背题完成）
    await H.jumpByNumber(page, 5);
    await H.waitIndex(page, 5, 6000);
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 620 });
    ci = await H.curIndex(page);
    const dlgLast = await H.dialogCount(page);
    R.ok(
      'V17A-4.9 边界：最后一题左滑无动作（仍第 5 题、不弹完成总结/交卷确认）',
      ci && ci.index === 5 && dlgLast === 0,
      JSON.stringify({ ci, dlgLast }),
    );

    // 68：弹层打开时滑动不切题；关闭后恢复
    await H.jumpByNumber(page, 2);
    await H.waitIndex(page, 2, 6000);
    await H.openSheet(page);
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 480 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.10 答题卡打开时左滑不切题（仍第 2 题）', ci && ci.index === 2, JSON.stringify({ ci, prevented: sw.prevented }));
    await H.closeSheet(page);
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.11 关闭答题卡后可正常滑动切题（→ 第 3 题）', ci && ci.index === 3, JSON.stringify(ci));

    // 69：在选项按钮上起手做满足阈值的滑动 → 切题成功且该选项未被选中
    const att0 = (await H.attemptRows(page, BANK)).length;
    const sessBefore = await H.sessionOne(page, sid);
    const keyBefore = (await H.curQuiz(page)).key;
    sw = await H.touchSwipe(page, { target: 'option', dx: -120, dy: 0, wait: 760 });
    ci = await H.curIndex(page);
    const sessAfter = await H.sessionOne(page, sid);
    const att1 = (await H.attemptRows(page, BANK)).length;
    const hkAfter = await H.quizHooks(page);
    R.ok('V17A-4.12 在选项按钮上起手左滑 → 切题成功（第 3 → 第 4 题，preventDefault=true）', ci && ci.index === 4 && sw.prevented === true, JSON.stringify({ ci, prevented: sw.prevented }));
    R.ok(
      'V17A-4.13 该选项未被选中：sessions.answers 未新增、attempts 行数不变、新题 data-answer-status=unanswered',
      !(keyBefore in (sessAfter.answers || {})) &&
        JSON.stringify(sessBefore.answers || {}) === JSON.stringify(sessAfter.answers || {}) &&
        att1 === att0 &&
        hkAfter.answerStatus === 'unanswered',
      JSON.stringify({
        keyBefore,
        beforeKeys: Object.keys(sessBefore.answers || {}),
        afterKeys: Object.keys(sessAfter.answers || {}),
        att0,
        att1,
        status: hkAfter.answerStatus,
      }),
    );

    // 69b：仅纵向滚动不切题
    sw = await H.touchSwipe(page, { target: 'option', dx: 5, dy: -160, wait: 460 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.14 仅在选项上纵向滑动（dy=-160,dx=5）不切题（仍第 4 题）', ci && ci.index === 4 && sw.prevented === false, JSON.stringify({ ci, prevented: sw.prevented }));

    // 69c：双指不切题
    sw = await H.touchSwipe(page, { fingers: 2, dx: -120, dy: 0, wait: 460 });
    ci = await H.curIndex(page);
    R.ok('V17A-4.15 双指操作不切题（仍第 4 题）', ci && ci.index === 4, JSON.stringify(ci));

    // 69d：300ms 抑制窗口（末题左滑命中阈值但无目标 + 同一 evaluate 内立即点选项）
    await H.jumpByNumber(page, 5);
    await H.waitIndex(page, 5, 6000);
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 60, thenClick: 'A' });
    const st1 = await H.optStates(page);
    const sub1 = await H.submitBtn(page);
    R.ok(
      'V17A-4.16 滑动命中后 300ms 内点击选项被抑制（无 selected 态、提交按钮保持禁用）',
      sw.clicked === true && st1.length > 0 && st1.every((o) => o.st === 'idle') && (!sub1 || sub1.disabled === true),
      JSON.stringify({ st: st1.map((o) => o.st), sub: sub1, clicked: sw.clicked }),
    );
    await sleep(420);
    const cl = await H.clickOption(page, 'A');
    await sleep(260);
    const st2 = await H.optStates(page);
    R.ok(
      'V17A-4.17 抑制窗口结束后点击选项恢复正常（A 进入 selected）',
      cl.ok === true && st2.some((o) => o.st === 'selected' && o.letter === 'A'),
      JSON.stringify({ cl, st: st2 }),
    );
  });

  /* ================================================================ */
  /* S5 只看错题导航（PRD 70 / 71–75）                                  */
  /* ================================================================ */
  await R.section('S5 只看错题连续切题（PRD 70–75）', async () => {
    await H.purgeAnswerData(page); // 测试侧复位

    // (a) CH_A 5 题：错题 = 原始下标 0 与 2
    await newSession(page, CH_A, 'seq');
    const ansA = await answerAll(page, ['wrong', 'correct', 'wrong', 'correct', 'correct']);
    R.ok(
      'V17A-5.0 预设：CH_A 5 题会话答成 错/对/错/对/对（错题原始下标 0 与 2）',
      ansA.length === 5 && ansA.every((x) => x.ok && x.judge === x.want),
      JSON.stringify(ansA.map((x) => [x.i, x.want, x.judge, x.next])),
    );

    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);
    await H.openSheet(page);
    const chip1 = await H.clickChip(page);
    await H.closeSheet(page);
    R.ok('V17A-5.1 勾选「只看错题」成功', chip1.ok === true, JSON.stringify(chip1));

    // 71（5 题版）：第 1 题（错题）下一题 → 跳过第 2 题到第 3 题
    let nb = await H.clickBottom(page, '下一题', { exact: true, wait: 620 });
    let ci = await H.curIndex(page);
    R.ok('V17A-5.2 第 1 题（错题）点「下一题」→ 第 3 / 5 题（跳过答对的第 2 题）', nb.ok === true && ci && ci.index === 3, JSON.stringify({ nb, ci }));

    // 72：第 3 题（错题列表末位、非 isLast）→ next disabled 且点击无动作、左滑 no-op、不弹完成总结
    const nst = await nextBtn(page);
    R.ok(
      'V17A-5.3 第 3 题（错题列表末位、非 isLast）→ [data-action="next"] 为 disabled 且灰（bg-slate-300）',
      !!nst && nst.disabled === true && /bg-slate-300/.test(nst.cls),
      JSON.stringify(nst),
    );
    const nbClick = await H.clickBottom(page, '下一题', { exact: true, wait: 520 });
    ci = await H.curIndex(page);
    const dlgAfterNb = await H.dialogCount(page);
    R.ok(
      'V17A-5.4 点击禁用的「下一题」无动作（仍第 3 题、不弹完成总结/交卷确认）',
      nbClick.ok === false && nbClick.reason === 'disabled' && ci && ci.index === 3 && dlgAfterNb === 0,
      JSON.stringify({ nbClick, ci, dlgAfterNb }),
    );
    const tt0 = (await H.readToasts(page)).length;
    let sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 520 });
    ci = await H.curIndex(page);
    const tt1 = (await H.readToasts(page)).length;
    const dlgAfterSw = await H.dialogCount(page);
    R.ok(
      'V17A-5.5 错题列表末位左滑 no-op（仍第 3 题、无 Toast、不弹完成总结）',
      ci && ci.index === 3 && tt1 === tt0 && dlgAfterSw === 0,
      JSON.stringify({ ci, tt0, tt1, dlgAfterSw, prevented: sw.prevented }),
    );

    // 73：当前题不在错题集合（第 2 题，答对）→ 下一题 → 其后最近错题（第 3 题）；上一题 → 其前最近错题（第 1 题）
    await H.openSheet(page);
    await H.clickChip(page); // 关掉只看错题才能跳到第 2 题
    const offCells = await H.sheetInfo(page);
    R.eq('V17A-5.6 取消「只看错题」后宫格恢复全量 5 格（1,2,3,4,5）', offCells.labels.join(','), '1,2,3,4,5');
    await H.closeSheet(page);
    await H.jumpByNumber(page, 2);
    await H.waitIndex(page, 2, 6000);
    await H.openSheet(page);
    await H.clickChip(page); // 重新打开
    await H.closeSheet(page);

    await H.clickBottom(page, '下一题', { exact: true, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.7 当前题非错题（第 2 题）且只看错题开：点「下一题」→ 其后最近错题（第 3 题）', ci && ci.index === 3, JSON.stringify(ci));
    await H.clickBottom(page, '上一题', { exact: true, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.8 再点「上一题」→ 其前最近错题（第 1 题）', ci && ci.index === 1, JSON.stringify(ci));

    // 74：取消只看错题 → 恢复全量 ±1；再次勾选 → 恢复错题跳转
    await H.openSheet(page);
    await H.clickChip(page); // off
    await H.closeSheet(page);
    await H.clickBottom(page, '下一题', { exact: true, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.9 取消「只看错题」→ 立即恢复全量 ±1（第 1 题点下一题 → 第 2 题）', ci && ci.index === 2, JSON.stringify(ci));

    await H.openSheet(page);
    await H.clickChip(page); // on
    await H.closeSheet(page);
    await H.clickBottom(page, '下一题', { exact: true, wait: 620 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.10 再次勾选「只看错题」→ 恢复错题跳转（第 2 题点下一题 → 第 3 题）', ci && ci.index === 3, JSON.stringify(ci));

    // 75：答题卡一致性与宫格跳题（原始序号）
    await H.openSheet(page);
    const si = await H.sheetInfo(page);
    const ringCell = si.cells.find((c) => c.ring);
    R.ok(
      'V17A-5.11 答题卡一致：小字「错题 2 题 · 共 5 题」、宫格仅 2 格（题号 1/3）、全红、当前题（3）有 ring-2',
      si.miniText === '错题 2 题 · 共 5 题' && si.gridCount === 2 && si.red === 2 && si.labels.join(',') === '1,3' && !!ringCell && ringCell.n === '3',
      JSON.stringify({ mini: si.miniText, n: si.gridCount, red: si.red, labels: si.labels, ring: ringCell && ringCell.n }),
    );
    const jr = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      const g = d ? d.querySelector('div.grid.grid-cols-5') : null;
      if (!g) return { ok: false };
      const b = [...g.children].find((x) => (x.textContent || '').trim() === '1');
      if (!b) return { ok: false, reason: 'no-cell' };
      b.click();
      return { ok: true };
    });
    await sleep(720);
    ci = await H.curIndex(page);
    R.ok('V17A-5.12 只看错题下宫格跳题仍按原始序号（点「1」→ 第 1 / 5 题）', jr.ok === true && ci && ci.index === 1, JSON.stringify({ jr, ci }));

    // 70：只看错题下左滑（错题 0、2）→ 第 1 题直接到第 3 题
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 640 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.13 只看错题下左滑（错题下标 0 与 2）→ 第 1 题直接到第 3 题（与点下一题一致）', ci && ci.index === 3, JSON.stringify({ ci, prevented: sw.prevented }));

    // (b) CH_B 3 题：错题 = 下标 0 与 2 → 第 1 题下一题 → 第 3 / 3 题（isLast → 「完成练习」可用）
    await H.purgeAnswerData(page); // 测试侧复位
    await newSession(page, CH_B, 'seq');
    const ansB = await answerAll(page, ['wrong', 'correct', 'wrong']);
    R.ok(
      'V17A-5.14 预设：CH_B 3 题会话答成 错/对/错（错题下标 0 与 2）',
      ansB.length === 3 && ansB.every((x) => x.ok && x.judge === x.want),
      JSON.stringify(ansB.map((x) => [x.i, x.want, x.judge])),
    );
    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);
    await H.openSheet(page);
    await H.clickChip(page);
    await H.closeSheet(page);

    nb = await H.clickBottom(page, '下一题', { exact: true, wait: 640 });
    ci = await H.curIndex(page);
    const nbInfo = await nextBtn(page);
    R.ok('V17A-5.15 3 题会话（错题下标 0/2）：第 1 题点「下一题」→ 第 3 / 3 题', nb.ok === true && ci && ci.index === 3, JSON.stringify({ nb, ci }));
    R.ok(
      'V17A-5.16 到达第 3 / 3 题（isLast）后 [data-action="next"] 文案为「完成练习」且可用（非灰）',
      !!nbInfo && nbInfo.text === '完成练习' && nbInfo.disabled === false && /bg-primary-600/.test(nbInfo.cls),
      JSON.stringify(nbInfo),
    );

    // 回到第 1 题：左滑同样到第 3 题；第 1 题（错题列表首位）prev disabled
    await H.clickBottom(page, '上一题', { exact: true, wait: 620 });
    await H.waitIndex(page, 1, 6000);
    const pv = await prevBtn(page);
    R.ok('V17A-5.17 只看错题且第 1 题为错题列表首位 → [data-action="prev"] 为 disabled', !!pv && pv.disabled === true, JSON.stringify(pv));
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 640 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.18 3 题会话只看错题：第 1 题左滑同样 → 第 3 / 3 题', ci && ci.index === 3, JSON.stringify(ci));

    // 73b：CH_X 2 题、仅第 2 题错 → 第 1 题（答对）时 prev disabled、右滑 no-op；下一题 → 第 2 题
    await H.purgeAnswerData(page); // 测试侧复位
    await newSession(page, CH_X, 'seq');
    const ansX = await answerAll(page, ['correct', 'wrong']);
    R.ok('V17A-5.19 预设：CH_X 2 题会话答成 对/错（唯一错题在第 2 题）', ansX.length === 2 && ansX.every((x) => x.ok), JSON.stringify(ansX.map((x) => [x.i, x.judge])));
    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);
    await H.openSheet(page);
    await H.clickChip(page);
    await H.closeSheet(page);
    const pvX = await prevBtn(page);
    const nxX = await nextBtn(page);
    sw = await H.touchSwipe(page, { dx: 120, dy: 0, wait: 480 });
    ci = await H.curIndex(page);
    R.ok(
      'V17A-5.20 当前题前无错题（第 1 题答对）：[data-action="prev"] disabled、右滑 no-op（仍第 1 题）',
      !!pvX && pvX.disabled === true && !!nxX && nxX.disabled === false && ci && ci.index === 1,
      JSON.stringify({ pvX, nxX, ci }),
    );
    await H.clickBottom(page, '下一题', { exact: true, wait: 640 });
    ci = await H.curIndex(page);
    R.ok('V17A-5.21 同类场景点「下一题」→ 其后最近错题（第 2 题）', ci && ci.index === 2, JSON.stringify(ci));

    // 70（exam）：exam 模式下左滑可切题且交卷前不显示对错
    await H.toSetup(page, BANK, `chapter=${enc(CH_X)}&type=&mode=exam`);
    const ex = await H.startPrimary(page);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(450);
    const exBefore = await H.curIndex(page);
    sw = await H.touchSwipe(page, { dx: -120, dy: 0, wait: 640 });
    ci = await H.curIndex(page);
    const exBody = await page.locator('body').innerText();
    R.ok(
      'V17A-5.22 exam 会话左滑可切题（第 1 → 第 2 题）且交卷前不显示对错/解析',
      ex.ok === true && exBefore && exBefore.index === 1 && ci && ci.index === 2 && !/回答正确|回答错误|正确答案：/.test(exBody) && /模拟考试中不显示对错/.test(exBody),
      JSON.stringify({ ex: ex.ok, exBefore, ci, hasExamTip: /模拟考试中不显示对错/.test(exBody) }),
    );
  });

  /* ================================================================ */
  /* S6 切题回顶（PRD 97 / 98）                                        */
  /* ================================================================ */
  await R.section('S6 切题回顶（PRD 97/98）', async () => {
    await H.purgeAnswerData(page); // 测试侧复位
    const sid = await newSession(page, CH_A, 'seq');
    const ansAll = await answerAll(page, ['wrong', 'correct', 'wrong', 'wrong', 'wrong']);
    R.ok('V17A-6.0 预设：CH_A 5 题全部作答（解析可见、页面可滚动）', ansAll.length === 5 && ansAll.every((x) => x.ok), JSON.stringify(ansAll.map((x) => [x.i, x.judge])));

    await H.toQuizById(page, sid); // 整页加载
    await sleep(450);
    R.eq('V17A-6.1 整页进入答题页 window.scrollY=0（初始进入也置顶）', await H.scrollY(page), 0);

    await H.jumpByNumber(page, 1);
    await H.waitIndex(page, 1, 6000);
    let y = await H.scrollBottom(page);
    R.ok('V17A-6.2 第 1 题解析展开后滚到底部：可滚动且 scrollY>300', y > 300, 'scrollY=' + y);
    await H.clickBottom(page, '下一题', { exact: true, wait: 620 });
    await H.waitIndex(page, 2, 6000);
    let y2 = await H.scrollY(page);
    R.ok('V17A-6.3 点「下一题」→ 第 2 题且 window.scrollY === 0', y2 === 0, 'scrollY=' + y2);

    y = await H.scrollBottom(page);
    R.ok('V17A-6.4 第 2 题滚到底部：可滚动且 scrollY>300', y > 300, 'scrollY=' + y);
    await H.clickBottom(page, '上一题', { exact: true, wait: 620 });
    await H.waitIndex(page, 1, 6000);
    y2 = await H.scrollY(page);
    R.ok('V17A-6.5 点「上一题」→ 第 1 题且 window.scrollY === 0', y2 === 0, 'scrollY=' + y2);

    y = await H.scrollBottom(page);
    const jr = await H.jumpByNumber(page, 4);
    await H.waitIndex(page, 4, 6000);
    y2 = await H.scrollY(page);
    R.ok('V17A-6.6 滚到底 → 答题卡宫格跳题（第 4 题）→ window.scrollY === 0', jr.ok === true && y2 === 0, JSON.stringify({ y, jr, y2 }));

    y = await H.scrollBottom(page);
    await H.touchSwipe(page, { dx: -120, dy: 0, wait: 640 });
    await H.waitIndex(page, 5, 6000);
    y2 = await H.scrollY(page);
    R.ok('V17A-6.7 滚到底 → 左滑切题（第 5 题）→ window.scrollY === 0', y2 === 0, JSON.stringify({ y, y2 }));

    // 98：快刷答对自动下一题 → 回顶
    await H.purgeAnswerData(page); // 测试侧复位（保证 5 题未答，快刷可自动跳）
    await newSession(page, CH_A, 'quick');
    await H.waitIndex(page, 1, 6000);
    const q1 = await H.curQuiz(page);
    const right1 = ['A', 'B', 'C', 'D', 'E'].slice(0, Math.max(1, q1.optionCount || 5)).find((l) => String(q1.answer).includes(l)) || 'A';
    await H.scrollBottom(page);
    const ck = await H.clickOption(page, right1);
    await sleep(170);
    const yMid = await H.scrollBottom(page); // 答题后解析出现，制造滚动位置
    await sleep(900); // 600ms 后已自动下一题
    const ciQ = await H.curIndex(page);
    y2 = await H.scrollY(page);
    R.ok(
      'V17A-6.8 快刷答对自动下一题（第 1 → 第 2 题）→ window.scrollY === 0',
      ck.ok === true && ciQ && ciQ.index === 2 && y2 === 0,
      JSON.stringify({ ck: ck.ok, yMid, ci: ciQ && ciQ.index, y2 }),
    );

    // 98：普通模式 autoNext 自动下一题 → 回顶
    await L.go(page, '/settings');
    await L.waitText(page, /交互偏好|题目字号/, 15000);
    await sleep(450);
    const tgOn = await H.toggleRow(page, '提交后自动跳下一题');
    R.ok('V17A-6.9 设置页打开「提交后自动跳下一题」开关（aria-checked=true）', tgOn.ok === true && tgOn.after === 'true', JSON.stringify(tgOn));

    await H.purgeAnswerData(page); // 测试侧复位
    await newSession(page, CH_A, 'seq');
    await H.waitIndex(page, 1, 6000);
    const qa1 = await H.curQuiz(page);
    const rightA = ['A', 'B', 'C', 'D', 'E'].slice(0, Math.max(1, qa1.optionCount || 5)).find((l) => String(qa1.answer).includes(l)) || 'A';
    await H.clickOption(page, rightA);
    await sleep(230);
    const submitted = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim().startsWith('提交答案'));
      if (!b || b.disabled) return false;
      b.click();
      return true;
    });
    await sleep(320);
    const idxMid = await H.curIndex(page);
    await H.scrollBottom(page);
    await sleep(1050); // 1100ms 后自动跳
    const ciAuto = await H.curIndex(page);
    y2 = await H.scrollY(page);
    R.ok(
      'V17A-6.10 普通模式 autoNext：提交后约 1100ms 自动到第 2 题（提交后 ~320ms 仍在第 1 题）且 window.scrollY === 0',
      submitted === true && idxMid && idxMid.index === 1 && ciAuto && ciAuto.index === 2 && y2 === 0,
      JSON.stringify({ submitted, idxMid: idxMid && idxMid.index, ci: ciAuto && ciAuto.index, y2 }),
    );

    // 复原 autoNext 关闭
    await L.go(page, '/settings');
    await L.waitText(page, /交互偏好|题目字号/, 15000);
    await sleep(450);
    const tgOff = await H.toggleRow(page, '提交后自动跳下一题');
    R.ok('V17A-6.11 复原：关闭「提交后自动跳下一题」（aria-checked=false）', tgOff.ok === true && tgOff.after === 'false', JSON.stringify(tgOff));
  });

  /* ================================================================ */
  /* 收尾                                                             */
  /* ================================================================ */
  R.ok('V17A-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 3).join(' | ').slice(0, 300));
  R.ok('V17A-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 3).join(' | ').slice(0, 300));
  R.ok('V17A-Z3 全程无 HTTP>=400', logs.http.length === 0, logs.http.slice(0, 5).join(' | ').slice(0, 300));

  const sum = R.summary(logs);
  try {
    fs.writeFileSync(
      path.resolve(__dirname, '.qa-v17-answer-ux.log'),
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
