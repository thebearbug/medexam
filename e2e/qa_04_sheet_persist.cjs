/**
 * QA-04 / E 答题卡 · 切题 · 持久化 · 首页统计 · 字号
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


function num(s) {
  const m = /-?\d+(\.\d+)?/.exec(String(s || ''));
  return m ? Number(m[0]) : NaN;
}

async function homeStats(page) {
  const t = (await page.locator('main').innerText()).replace(/\n/g, ' ');
  const pick = (re) => {
    const m = re.exec(t);
    return m ? m[1] : '';
  };
  return {
    todayAttempts: num(pick(/今日已答\s*([\d]+)/)),
    todayAccuracy: pick(/今日正确率\s*([\d.]+%|—)/),
    todayMs: pick(/今日时长\s*([^ ]+)/),
    totalAttempts: num(pick(/累计已答\s*([\d]+)/)),
    totalAccuracy: pick(/累计正确率\s*([\d.]+%|—)/),
    streak: num(pick(/连续学习\s*([\d]+)/)),
    raw: t.slice(0, 600),
  };
}

async function optionStates(page) {
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  const n = await opts.count();
  const out = [];
  for (let i = 0; i < n; i++) {
    const cls = (await opts.nth(i).getAttribute('class')) || '';
    let st = 'idle';
    if (cls.includes('bg-green-50')) st = 'correct';
    else if (cls.includes('bg-red-50')) st = 'wrong';
    else if (cls.includes('bg-primary-50')) st = 'selected';
    out.push(st);
  }
  return out;
}

async function submitWith(page, json, wantCorrect) {
  const text = await page.locator('main').innerText();
  const q = L.findQByPageText(json, text);
  if (!q) return null;
  const idx = 'ABCDEFGH'.indexOf(q.answer[0]);
  const pick = wantCorrect ? idx : idx === 0 ? 1 : 0;
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  await opts.nth(pick).click();
  await L.sleep(250);
  await L.clickBtn(page, '提交答案', { wait: 900 });
  return q;
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_04_sheet_persist');
  const nk = L.bankJson('neike.json');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);

    // 首页基线统计
    const s0 = await homeStats(page);
    R.info('首页基线: ' + JSON.stringify({ ...s0, raw: undefined }));
    R.ok('E 首页展示 6 项指标', /今日已答/.test(s0.raw) && /今日正确率/.test(s0.raw) && /今日时长/.test(s0.raw) && /累计已答/.test(s0.raw) && /累计正确率/.test(s0.raw) && /连续学习/.test(s0.raw), s0.raw);

    // 开始练习
    const ch = '呼吸系统疾病 / 慢性支气管炎和慢阻肺';
    await L.go(page, `/practice/builtin-neike?chapter=${encodeURIComponent(ch)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\/\s*114\s*题/, 20000);

    // 第 1 题答对，第 2 题答错
    const q1 = await submitWith(page, nk, true);
    R.ok('E 第 1 题提交正确', !!q1, '未能定位题目');
    await L.jumpTo(page, 2);
    await L.sleep(400);
    const q2 = await submitWith(page, nk, false);
    R.ok('E 第 2 题提交错误', !!q2, '未能定位题目');
    await L.shot(page, 'e01-q2-wrong');

    // ---------- 答题卡 ----------
    await L.clickBtn(page, '答题卡', { wait: 600 });
    const sheet = page.locator('[role="dialog"]').last();
    const sheetText = (await sheet.innerText()).replace(/\n/g, ' ');
    R.info('答题卡摘要: ' + sheetText.slice(0, 120));
    R.ok('E 答题卡统计 已答=2', /已答\s*2/.test(sheetText), sheetText.slice(0, 120));
    R.ok('E 答题卡统计 正确=1 错误=1', /正确\s*1/.test(sheetText) && /错误\s*1/.test(sheetText), sheetText.slice(0, 120));
    R.ok('E 答题卡统计 未做=112', /未做\s*112/.test(sheetText), sheetText.slice(0, 120));
    const tile1 = sheet.getByRole('button', { name: '1', exact: true }).first();
    const tile2 = sheet.getByRole('button', { name: '2', exact: true }).first();
    const tile3 = sheet.getByRole('button', { name: '3', exact: true }).first();
    const c1 = (await tile1.getAttribute('class')) || '';
    const c2 = (await tile2.getAttribute('class')) || '';
    const c3 = (await tile3.getAttribute('class')) || '';
    R.ok('E 答题卡：第 1 题已答对（绿色）', c1.includes('bg-green-50'), c1.slice(0, 120));
    R.ok('E 答题卡：第 2 题已答错（红色）', c2.includes('bg-red-50'), c2.slice(0, 120));
    R.ok('E 答题卡：第 3 题未做（灰色）', c3.includes('bg-slate-50') && !c3.includes('bg-green') && !c3.includes('bg-red'), c3.slice(0, 120));
    R.ok('E 答题卡：当前题（第 2 题）有高亮环', c2.includes('ring-2'), c2.slice(0, 160));
    await L.shot(page, 'e02-answer-sheet');

    // 跳题到第 5 题
    await tile1.click(); // 先跳第 1 题验证
    await L.sleep(600);
    let p = await L.progress(page);
    R.ok('E 答题卡跳转到第 1 题', p && p.index === 1, JSON.stringify(p));
    let t = await page.locator('main').innerText();
    R.ok('E 已提交题目在跳回后仍显示判定结果', /回答正确/.test(t), t.slice(0, 200).replace(/\n/g, ' | '));

    // 上一题/下一题
    await L.clickBtn(page, '下一题', { wait: 700 });
    p = await L.progress(page);
    R.ok('E 下一题 → 第 2 题', p && p.index === 2, JSON.stringify(p));
    await L.clickBtn(page, '上一题', { wait: 700 });
    p = await L.progress(page);
    R.ok('E 上一题 → 第 1 题', p && p.index === 1, JSON.stringify(p));
    const prevBtnDisabled = await page.getByRole('button', { name: /上一题/ }).first().isDisabled();
    R.ok('E 第 1 题时「上一题」按钮禁用', prevBtnDisabled === true, `disabled=${prevBtnDisabled}`);
    // 跳到第 5 题
    await L.jumpTo(page, 5);
    p = await L.progress(page);
    R.ok('E 答题卡跳转到第 5 题', p && p.index === 5, JSON.stringify(p));

    // ---------- 刷新持久化 ----------
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await L.sleep(900);
    p = await L.progress(page);
    R.ok('E 刷新后回到原题号（第 5 题）', p && p.index === 5, JSON.stringify(p));
    await L.clickBtn(page, '答题卡', { wait: 600 });
    const sheetText2 = (await page.locator('[role="dialog"]').last().innerText()).replace(/\n/g, ' ');
    R.ok('E 刷新后已提交状态仍在（已答 2 / 正确 1 / 错误 1）', /已答\s*2/.test(sheetText2) && /正确\s*1/.test(sheetText2) && /错误\s*1/.test(sheetText2), sheetText2.slice(0, 140));
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '关闭' }).click();
    await L.sleep(300);

    // ---------- 首页「继续练习」恢复 ----------
    await L.go(page, '/', 1000);
    const homeAfter = await page.locator('main').innerText();
    R.ok('E 首页显示「继续练习」', /继续练习/.test(homeAfter), homeAfter.slice(0, 300).replace(/\n/g, ' | '));
    R.ok('E 首页显示恢复进度「第 5 / 114 题」', /第\s*5\s*\/\s*114\s*题/.test(homeAfter), homeAfter.slice(0, 400).replace(/\n/g, ' | '));
    await L.clickBtn(page, /继续练习/, { wait: 1600 });
    p = await L.progress(page);
    R.ok('E 「继续练习」恢复到第 5 题', p && p.index === 5, JSON.stringify(p));
    await L.shot(page, 'e03-resumed');

    // ---------- 首页统计与操作一致 ----------
    await L.go(page, '/', 1000);
    const s1 = await homeStats(page);
    R.info('首页当前: ' + JSON.stringify({ ...s1, raw: undefined }));
    R.eq('E 累计已答 +2（相对基线）', s1.totalAttempts - s0.totalAttempts, 2);
    R.eq('E 今日已答 +2（相对基线）', s1.todayAttempts - s0.todayAttempts, 2);
    R.ok('E 今日时长 > 0', /秒|分/.test(s1.todayMs) && s1.todayMs !== '0秒', s1.todayMs);
    R.ok('E 连续学习 = 1 天', s1.streak === 1, String(s1.streak));
    const correct0 = Math.round(s0.totalAttempts * num(s0.totalAccuracy) / 100);
    const expectAcc = ((correct0 + 1) / (s0.totalAttempts + 2)) * 100;
    R.ok(
      'E 累计正确率与操作一致（(基线正确数+1)/(基线已答+2)）',
      Math.abs(num(s1.totalAccuracy) - expectAcc) < 0.15,
      `基线 ${s0.totalAttempts} 题 / ${s0.totalAccuracy}（正确约 ${correct0}），本次 +2 题 1 对 → 期望 ${expectAcc.toFixed(1)}%，实际 ${s1.totalAccuracy}`,
    );
    await L.shot(page, 'e04-home-stats');

    // ---------- 字号 5 档 ----------
    await L.go(page, `/practice/builtin-neike?chapter=${encodeURIComponent(ch)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*\d+\s*\/\s*114\s*题/, 20000);
    const fontOf = () =>
      page.locator('main .quiz-body').first().evaluate((el) => getComputedStyle(el).fontSize);
    const f0 = await fontOf();
    R.eq('E 默认题干字号 18px（标准）', f0, '18px');
    await page.getByRole('button', { name: '字体大小' }).click();
    await L.sleep(600);
    const fontSheet = page.locator('[role="dialog"]').last();
    const fsText = await fontSheet.innerText();
    R.ok('E 字号弹层含 5 档', (fsText.match(/医考智练 · /g) || []).length === 5, fsText.slice(0, 200).replace(/\n/g, ' | '));
    await L.shot(page, 'e05-font-sheet');
    await fontSheet.getByRole('button', { name: /大（22px）/ }).click();
    await L.sleep(700);
    const f1 = await fontOf();
    R.eq('E 切换字号后题干变为 22px', f1, '22px');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await L.sleep(900);
    const f2 = await fontOf();
    R.eq('E 刷新后字号保持 22px', f2, '22px');
    await L.shot(page, 'e06-font-22');

    // 恢复标准字号，避免影响后续截图
    await page.getByRole('button', { name: '字体大小' }).click();
    await L.sleep(600);
    await page.locator('[role="dialog"]').last().getByRole('button', { name: /标准（18px）/ }).click();
    await L.sleep(600);
    const f3 = await fontOf();
    R.eq('E 恢复标准字号 18px', f3, '18px');
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
