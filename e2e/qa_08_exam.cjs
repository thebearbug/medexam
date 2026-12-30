/**
 * QA-08 / I 模拟考试
 * - 设置小题量/短时长 → 开始考试 → 交卷前不泄答案（无对错/解析/提交按钮）
 * - 中途返回可续做 → 手动交卷二次确认 → 成绩页（得分/正确率/用时/题型正确率/逐题解析）
 * - 交卷只记一次成绩（刷新结果页、重新进入不重复计分）
 * - 超时自动交卷；放弃考试（无 UI 入口，记录实际行为）
 */
const L = require('./qa_lib.cjs');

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

function num(s) {
  const m = /-?\d+(\.\d+)?/.exec(String(s || ''));
  return m ? Number(m[0]) : NaN;
}

async function totalAttempts(page) {
  await L.go(page, '/', 1000);
  const t = (await page.locator('main').innerText()).replace(/\n/g, ' ');
  const m = /累计已答\s*(\d+)/.exec(t);
  return m ? Number(m[1]) : -1;
}

async function startExam(page, count, minutes) {
  await L.go(page, `/practice/${BANK}`, 1200);
  await L.waitText(page, /当前范围/, 15000);
  // 打开模式弹层
  await page.locator('button').filter({ hasText: /顺序练习|随机练习|模拟考试|错题练习|收藏练习|题型练习|章节练习/ }).first().click();
  await L.sleep(700);
  let sheet = page.locator('[role="dialog"]').last();
  await sheet.getByRole('button', { name: /模拟考试/ }).first().click();
  await L.sleep(900);
  // 设置题量与时长
  const nums = page.locator('input[type=number]');
  await nums.nth(0).fill(String(count));
  await L.sleep(400);
  await nums.nth(1).fill(String(minutes));
  await L.sleep(600);
  const setupText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
  return setupText;
}

async function answerCurrent(page, json, wantCorrect) {
  const t = await page.locator('main').innerText();
  const q = L.findQByPageText(json, t);
  if (!q) return null;
  const idx = 'ABCDEFGH'.indexOf(q.answer[0]);
  const pick = wantCorrect ? idx : idx === 0 ? 1 : 0;
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  await opts.nth(pick).click();
  await L.sleep(300);
  return q;
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_08_exam');
  const nk = L.bankJson('neike.json');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    const base = await totalAttempts(page);
    R.info(`交卷前首页累计已答=${base}`);

    // ================= 1. 配置并开始模拟考（5 题 / 1 分钟）=================
    let setup = await startExam(page, 5, 1);
    R.ok('I 模拟考设置区出现', /模拟考试设置/.test(setup), setup.slice(0, 300));
    R.ok('I 题量已设为 5', /抽取 5 题/.test(setup), setup.slice(0, 400));
    R.ok('I 时长已设为 1 分钟', /1 分钟/.test(setup), setup.slice(0, 400));
    await L.shot(page, 'i01-exam-setup');
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 1800 });

    let p = await L.progress(page);
    R.ok('I 进入模拟考答题页', !!p, page.url());
    if (!p) throw new Error('未进入答题页');
    R.eq('I 模拟考题量 = 5', p.total, 5);

    let mainText = await page.locator('main').innerText();
    const headText = await page.locator('header').first().innerText();
    R.ok('I 顶部显示倒计时', /\d{2}:\d{2}/.test(headText), headText.replace(/\n/g, ' | '));
    R.ok('I 交卷前不显示「提交答案」逐题反馈', !/提交答案/.test(mainText), mainText.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('I 交卷前不显示对错结果', !/回答正确|回答错误/.test(mainText), mainText.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('I 交卷前不显示解析', !/答案解析/.test(mainText), mainText.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('I 页面说明「模拟考试中不显示对错与解析」', /模拟考试中不显示对错与解析/.test(mainText), mainText.slice(-200).replace(/\n/g, ' | '));
    const favBtn = await page.getByRole('button', { name: '收藏', exact: true }).count();
    R.eq('I 模拟考中不提供收藏按钮', favBtn, 0);
    await L.shot(page, 'i02-exam-quiz');

    // ================= 2. 作答 3 题（2 对 1 错），第 4/5 题不作答 =================
    const a1 = await answerCurrent(page, nk, true);
    R.ok('I 第 1 题已作答（正确）', !!a1, '未定位');
    await L.clickBtn(page, '下一题', { wait: 700 });
    const a2 = await answerCurrent(page, nk, false);
    R.ok('I 第 2 题已作答（错误）', !!a2, '未定位');
    await L.clickBtn(page, '下一题', { wait: 700 });
    const a3 = await answerCurrent(page, nk, true);
    R.ok('I 第 3 题已作答（正确）', !!a3, '未定位');
    mainText = await page.locator('main').innerText();
    R.ok('I 作答后仍不显示对错', !/回答正确|回答错误/.test(mainText), mainText.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('I 已答题数提示更新为 3', /已答 3 \/ 5 题/.test(mainText), mainText.slice(-200).replace(/\n/g, ' | '));

    // 答题卡（考试模式：只区分已答/未答）
    await L.clickBtn(page, '答题卡', { wait: 700 });
    const sheetText = (await page.locator('[role="dialog"]').last().innerText()).replace(/\n/g, ' ');
    R.ok('I 模拟考答题卡显示已答 3 / 未答 2', /已答\s*3/.test(sheetText) && /未答\s*2/.test(sheetText), sheetText.slice(0, 140));
    R.ok('I 模拟考答题卡不显示正确/错误统计', !/正确/.test(sheetText) && !/错误/.test(sheetText), sheetText.slice(0, 140));
    await L.shot(page, 'i03-exam-sheet');
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '关闭' }).click();
    await L.sleep(400);

    // ================= 3. 中途返回 → 继续模拟考试 =================
    await page.getByRole('button', { name: '返回' }).first().click();
    await L.sleep(1200);
    await L.go(page, '/', 1000);
    let homeText = await page.locator('main').innerText();
    R.ok('I 首页出现「继续模拟考试」', /继续模拟考试/.test(homeText), homeText.slice(0, 300).replace(/\n/g, ' | '));
    const midAttempts = await totalAttempts(page);
    R.eq('I 中途返回不计成绩（累计已答不变）', midAttempts, base);
    await L.shot(page, 'i04-home-continue-exam');
    await L.clickBtn(page, /继续模拟考试/, { wait: 1600 });
    p = await L.progress(page);
    R.ok('I 续做恢复到原题号（第 3 题）', p && p.index === 3, JSON.stringify(p));
    mainText = await page.locator('main').innerText();
    R.ok('I 续做后已答进度保留（已答 3 / 5 题）', /已答 3 \/ 5 题/.test(mainText), mainText.slice(-200).replace(/\n/g, ' | '));

    // 检查是否存在「放弃考试」入口
    await L.go(page, '/profile', 900);
    const profileText = await page.locator('main').innerText();
    R.info(`我的页是否提供「放弃」入口: ${/放弃/.test(profileText)}（core/session.ts abandonSession 未被任何页面调用）`);
    await L.go(page, '/settings', 900);
    const settingsText = await page.locator('main').innerText();
    R.info(`设置页是否提供「放弃」入口: ${/放弃/.test(settingsText)}`);

    // ================= 4. 手动交卷（二次确认）=================
    await L.go(page, '/', 900);
    await L.clickBtn(page, /继续模拟考试/, { wait: 1600 });
    await L.jumpTo(page, 5);
    await L.sleep(400);
    const lastBtn = page.getByRole('button', { name: '交卷' });
    R.eq('I 末题显示「交卷」按钮', await lastBtn.count(), 1);
    await lastBtn.click();
    await L.sleep(700);
    let dlg = page.locator('[role="dialog"]').last();
    const dlgText = (await dlg.innerText()).replace(/\n/g, ' ');
    R.ok('I 交卷需二次确认', /确认交卷？/.test(dlgText), dlgText.slice(0, 200));
    R.ok('I 确认框说明未作答按错误计分', /未作答的题目按错误计分/.test(dlgText), dlgText.slice(0, 200));
    await L.shot(page, 'i05-exam-confirm');
    await dlg.getByRole('button', { name: '确认交卷' }).click();
    await L.sleep(2200);
    R.ok('I 交卷后进入成绩页', /#\/exam-result\//.test(page.url()), page.url());
    const resultUrl = page.url();
    const resText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.info('成绩页: ' + resText.slice(0, 400));
    R.ok('I 成绩页显示得分 40 分（2/5）', /\b40\b/.test(resText) && /2\s*\/\s*5/.test(resText), resText.slice(0, 200));
    R.ok('I 成绩页显示正确率 40%', /40%/.test(resText), resText.slice(0, 300));
    R.ok('I 成绩页显示用时', /用时/.test(resText), resText.slice(0, 300));
    R.ok('I 成绩页显示已作答 3 / 5', /已作答 3 \/ 5/.test(resText), resText.slice(0, 400));
    R.ok('I 成绩页显示各题型正确率', /各题型正确率/.test(resText), resText.slice(0, 500));
    R.ok('I 成绩页显示逐题解析', /逐题解析/.test(resText), resText.slice(0, 600));
    const resultItems = await page.locator('main button[aria-expanded]').count();
    R.eq('I 逐题解析列出 5 题', resultItems, 5);
    // 展开第 1 题
    await page.locator('main button[aria-expanded]').first().click();
    await L.sleep(700);
    const expanded = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('I 展开逐题解析显示正确答案与解析', /正确答案：/.test(expanded) && /答案解析/.test(expanded), expanded.slice(0, 500));
    await L.shot(page, 'i06-exam-result');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await L.sleep(500);
    await L.shot(page, 'i07-exam-result-bottom');

    // ================= 5. 只记一次成绩 =================
    const after = await totalAttempts(page);
    R.eq('I 交卷后累计已答 +3（仅统计已作答题）', after - base, 3);
    await page.goto(resultUrl, { waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await L.sleep(1200);
    const afterReload = await totalAttempts(page);
    R.eq('I 刷新/重进成绩页不重复计分', afterReload, after);
    // 直接访问 quiz 会话地址应跳到成绩页
    const sid = resultUrl.split('/exam-result/')[1];
    await L.go(page, `/quiz/${sid}`, 1500);
    R.ok('I 已交卷会话访问 /quiz 自动跳成绩页', /#\/exam-result\//.test(page.url()), page.url());
    const afterReenter = await totalAttempts(page);
    R.eq('I 重新进入不重复计分', afterReenter, after);

    // ================= 6. 超时自动交卷（1 题 / 1 分钟）=================
    setup = await startExam(page, 1, 1);
    R.ok('I 第二次模拟考配置生效（1 题 / 1 分钟）', /抽取 1 题/.test(setup) && /1 分钟/.test(setup), setup.slice(0, 300));
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 1600 });
    const p2 = await L.progress(page);
    R.eq('I 第二次模拟考题量 = 1', p2 && p2.total, 1);
    const beforeTimeout = await page.locator('main').innerText();
    R.ok('I 第二次模拟考已开始（显示倒计时）', /\d{2}:\d{2}/.test(await page.locator('header').first().innerText()), beforeTimeout.slice(0, 100));
    R.info('等待 1 分钟超时自动交卷…');
    const t0 = Date.now();
    let autoSubmitted = false;
    while (Date.now() - t0 < 90000) {
      await L.sleep(3000);
      if (/#\/exam-result\//.test(page.url())) {
        autoSubmitted = true;
        break;
      }
    }
    R.ok('I 超时自动交卷并跳转成绩页', autoSubmitted, `90s 内未自动交卷，url=${page.url()}`);
    if (autoSubmitted) {
      await L.sleep(1200);
      const autoText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
      R.ok('I 超时交卷成绩页为 0 分（未作答）', /0\s*分|未作答 1 题/.test(autoText), autoText.slice(0, 300));
      await L.shot(page, 'i08-exam-auto-submit');
    }
    const afterAuto = await totalAttempts(page);
    R.eq('I 超时交卷未作答不计入累计已答', afterAuto, after);
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
