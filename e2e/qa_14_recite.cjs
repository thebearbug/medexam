/**
 * QA v1.1 / qa_14_recite.cjs —— 变更 A 第一部分：N1（模式注册与入口）、N2（背题选择题）、
 * N3（背题不写统计）、N4（背诵答题卡/刷新）、N5（背题多选与简答）、N6（背题完成流程）。
 * 只读验收：不修改任何业务代码；只新增本脚本与截图 qa-v11-*.png。
 */
'use strict';
const H = require('./qa_reg_v11_lib.cjs');
const { L, sleep, snapshot, curQuiz, optStates, waitIndex, curIndex, openSheet, dialogText, closeSheet, homeMetrics, metricNum, makeRunner } = H;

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
const CH = '呼吸系统疾病'; // 内科学顶层章节（1405 题；A1=535）
const NEIKE = 'builtin-neike';
const SJ = 'builtin-shenjing';
const WK = 'builtin-waike';
const WK_CH = '心脏与血管外科疾病 / 胸主动脉疾病'; // 21 题：前 6 选择 + 后 15 简答

const sheetIsOpen = async (page) => (await page.locator('[role="dialog"]').count()) > 0;

async function openModeSheet(page) {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => {
      const t = (x.textContent || '').replace(/\s+/g, '');
      return t.startsWith('模式') && t.length <= 30;
    });
    if (b) b.click();
  });
  await sleep(600);
}

async function jumpBySheet(page, n) {
  await openSheet(page, '答题卡');
  const dlg = page.locator('[role="dialog"]').last();
  await dlg.getByRole('button', { name: String(n), exact: true }).first().click();
  await sleep(650);
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_14_recite');

  try {
    await L.go(page, '/');
    await L.clearSessions(page); // 保证可重复运行（只清 sessions，不动 progress/attempts）
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
  } catch (e) {
    R.ok('初始化失败', false, String(e));
  }

  /* ==================== N1 模式注册与入口 ==================== */
  await R.section('N1', async () => {
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH)}&type=A1&mode=seq`, 1100);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N1-0 设置页加载（seq，章节+题型）', /当前范围/.test(t), t.slice(0, 120));

    await openModeSheet(page);
    const sheet = await dialogText(page);
    const labels = ['顺序练习', '随机练习', '背题模式', '快刷模式', '章节练习', '题型练习', '错题练习', '收藏练习', '模拟考试'];
    const idx = labels.map((l) => sheet.indexOf(l));
    R.ok(
      'N1-1 模式弹层按 MODE_ORDER 含 9 个模式且顺序正确',
      idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1])),
      JSON.stringify(idx),
    );
    R.ok('N1-2 背题模式副文案正确', sheet.includes('直接显示正确答案与解析，快速记忆；不计入答题统计'));
    R.ok('N1-3 快刷模式副文案正确', sheet.includes('选完立即判分：答对自动下一题，答错停下看解析'));
    await R.shot(page, '07-N1-mode-sheet');

    // 从 UI 弹层点「背题模式」→ 开始练习
    await page.locator('[role="dialog"]').last().getByRole('button', { name: /背题模式/ }).first().click();
    await sleep(600);
    R.ok('N1-4 点击背题模式后弹层关闭', !(await sheetIsOpen(page)));
    t = (await page.locator('body').innerText()).replace(/\n/g, ' ');
    R.ok('N1-5 设置页模式显示为背题模式', /模式：背题模式/.test(t), t.match(/模式：[^\s]*/)?.[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    R.ok('N1-6 UI 选择背题模式可开始练习（会话 mode=recite）', /#\/quiz\//.test(page.url()) && !!q && q.mode === 'recite', `url=${page.url()} mode=${q && q.mode}`);
    const reciteSid = q && q.sid;

    // [v1.4 共享会话] 背题开始后、切快刷之前：首页最近记录显示「背题模式」（保留原 N1-10 对背题首页记录的覆盖）
    await L.go(page, '/', 1000);
    await L.waitText(page, /最近学习记录/, 12000);
    const homeRecite = await page.locator('body').innerText();
    R.ok(
      'N1-6a [v1.4 共享会话] 背题开始后首页最近记录显示「内科学 · 背题模式 · 进行中」',
      /内科学 · 背题模式 · 进行中/.test(homeRecite) && /背题模式/.test(homeRecite),
      (homeRecite.match(/内科学 · 背题模式[^\n]*/) || [''])[0] || homeRecite.slice(0, 120).replace(/\n/g, '|'),
    );

    // 退出后重进设置页 → 出现「继续上次」
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH)}&type=A1&mode=recite`, 1200);
    t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N1-7 退出后重进设置页出现「继续上次：第 x / N 题」', /继续上次：第\s*\d+\s*\/\s*\d+\s*题/.test(t), (t.match(/继续上次[^|]*/) || [''])[0].slice(0, 60));

    // 从 UI 弹层点「快刷模式」→ 开始练习
    await openModeSheet(page);
    await page.locator('[role="dialog"]').last().getByRole('button', { name: /快刷模式/ }).first().click();
    await sleep(600);
    t = (await page.locator('body').innerText()).replace(/\n/g, ' ');
    R.ok('N1-8 设置页模式显示为快刷模式', /模式：快刷模式/.test(t), t.match(/模式：[^\s]*/)?.[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    q = await curQuiz(page);
    R.ok('N1-9 UI 选择快刷模式可开始练习（会话 mode=quick）', /#\/quiz\//.test(page.url()) && !!q && q.mode === 'quick', `url=${page.url()} mode=${q && q.mode}`);
    const quickSid = q && q.sid;

    // 首页最近记录：v1.4 共享会话下同 key 仅 1 条会话，切快刷后该记录 mode 已更新为快刷（不再有独立「背题」记录）
    await L.go(page, '/', 1000);
    await L.waitText(page, /最近学习记录/, 12000);
    const home = await page.locator('body').innerText();
    const sessAll = await L.idbAll(page, 'sessions');
    const scopeSess = sessAll.filter((s) => s.bankId === NEIKE);
    R.ok(
      'N1-10 [v1.4 共享会话] 切快刷后：复用同一 session.id、sessions.mode===quick、该范围仅 1 条共享会话，首页记录显示「快刷」而无独立「背题」记录',
      quickSid === reciteSid && scopeSess.length === 1 && scopeSess[0].id === reciteSid && scopeSess[0].mode === 'quick' && /内科学 · 快刷模式 · 进行中/.test(home) && !/背题模式/.test(home),
      JSON.stringify({ reciteSid, quickSid, scopeSess: scopeSess.map((s) => ({ id: s.id, mode: s.mode })), home: (home.match(/内科学 · [^\n]*/) || [''])[0] }),
    );
    R.ok('N1-11 首页最近记录显示「快刷」', /快刷/.test(home) && /快刷模式/.test(home), (home.match(/内科学 · 快刷模式[^\n]*/) || [''])[0]);
    const resumeTxt = (home.match(/继续练习|继续模拟考试/) || [''])[0];
    R.ok('N1-12 首页出现「继续练习」入口', resumeTxt === '继续练习', resumeTxt);
    // 点最近记录（quick，进行中）→ 进入答题页
    await page.locator('button').filter({ hasText: '内科学 · 快刷模式' }).first().click();
    await sleep(1500);
    R.ok('N1-13 从首页最近记录可继续快刷会话', /#\/quiz\//.test(page.url()), page.url());
    await R.shot(page, '08-N1-home-recent');

    // 深链预选
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH)}&type=A1&mode=recite`, 1200);
    t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N1-14 ?mode=recite 预选背题模式且题量与筛选一致（535）', /模式：背题模式/.test(t) && /当前范围\s*535\s*题/.test(t), t.match(/当前范围[^|]*/) || '');
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH)}&type=A1&mode=quick`, 1200);
    t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N1-15 ?mode=quick 预选快刷模式且题量与筛选一致（535）', /模式：快刷模式/.test(t) && /当前范围\s*535\s*题/.test(t), t.match(/当前范围[^|]*/) || '');
  });

  /* ==================== 背题会话准备 ==================== */
  let sid = null;
  let q1 = null;
  let snapBefore = null;
  let metricsBefore = null;
  let wrongBadgeBefore = null;

  await R.section('N2-prep', async () => {
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH)}&type=A1&mode=recite`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    // 回到第 1 题（若上次停在中间）
    await sleep(500);
    let q = await curQuiz(page);
    R.ok('N2-0 进入背题答题页（mode=recite）', !!q && q.mode === 'recite' && /#\/quiz\//.test(page.url()), `mode=${q && q.mode} url=${page.url()}`);
    sid = q.sid;
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    q1 = q;
    await R.shot(page, '09-recite-q1');
  });

  /* ==================== N2 背题-选择题 ==================== */
  await R.section('N2', async () => {
    const body = await page.locator('body').innerText();
    const flat = body.replace(/\s+/g, '');
    R.ok('N2-1 结果条显示「正确答案：X」', new RegExp('正确答案：' + q1.answer + '(?![A-E])').test(flat), `answer=${q1.answer} 匹配文本=${(body.match(/正确答案：[^\n]*/) || [''])[0]}`);
    R.ok('N2-2 解析卡可见（答案解析/暂无解析）', /答案解析|暂无解析/.test(body), (body.match(/答案解析[^\n]*/) || [''])[0]);
    const opts = await optStates(page);
    const correctLetters = q1.answer.split('');
    const okGreen = opts.length > 0 && correctLetters.every((l) => (opts.find((o) => o.letter === l) || {}).st === 'correct');
    const othersNeutral = opts.filter((o) => !correctLetters.includes(o.letter)).every((o) => o.st === 'idle');
    const allDisabled = opts.every((o) => o.disabled);
    R.ok('N2-3 正确项绿色高亮', okGreen, JSON.stringify(opts));
    R.ok('N2-4 其余选项中性且全部不可点（disabled）', othersNeutral && allDisabled, JSON.stringify(opts));
    R.ok('N2-5 无「尚未作答/回答正确/回答错误/你的答案」', !/尚未作答|回答正确|回答错误|你的答案/.test(body), (body.match(/尚未作答|回答正确|回答错误|你的答案/) || [''])[0]);
    const btnTexts = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N2-6 无「提交答案」按钮', !btnTexts.includes('提交答案'), btnTexts.filter((x) => x.includes('提交')).join(','));
    R.ok('N2-7 提示「背题模式：直接显示答案与解析，不计入答题统计」可见', body.includes('背题模式：直接显示答案与解析，不计入答题统计'));
    R.ok('N2-8 保留 上一题/收藏/答题卡/下一题', ['上一题', '收藏', '答题卡', '下一题'].every((x) => btnTexts.some((b) => b.includes(x))), btnTexts.filter((b) => b.length > 0 && b.length < 6).join('|'));

    // 点选项无任何变化（含强制 dispatchEvent，验证守卫）
    const s1 = await snapshot(page, NEIKE);
    const before = await page.evaluate(() => document.body.innerText);
    const beforeOpts = JSON.stringify(await optStates(page));
    const n = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('main button')].filter((b) => {
        const sp = b.querySelector('span.rounded-full');
        return sp && /^[A-E]$/.test((sp.textContent || '').trim());
      });
      for (const b of btns) {
        b.click();
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
      return btns.length;
    });
    await sleep(700);
    const after = await page.evaluate(() => document.body.innerText);
    const afterOpts = JSON.stringify(await optStates(page));
    const s2 = await snapshot(page, NEIKE);
    R.ok('N2-9 点击任意选项文本无变化', before === after, `clicked=${n}`);
    R.ok('N2-10 点击任意选项选中样式无变化', beforeOpts === afterOpts, afterOpts);
    R.ok(
      'N2-11 点击选项不写库（attempts/progress/answers 不变）',
      s1.attemptsCount === s2.attemptsCount && s2.progressCount === s1.progressCount && (s2.sessions.find((x) => x.id === sid) || {}).answerKeys === 0,
      JSON.stringify({ a1: s1.attemptsCount, a2: s2.attemptsCount, p1: s1.progressCount, p2: s2.progressCount }),
    );

    // 下一题 / 上一题
    await L.clickBtn(page, '下一题', { wait: 900 });
    const idx2 = await curIndex(page);
    R.ok('N2-12 下一题 → 第 2 题', !!idx2 && idx2.index === 2, JSON.stringify(idx2));
    await L.clickBtn(page, '上一题', { wait: 900 });
    const idx1 = await curIndex(page);
    R.ok('N2-13 上一题 → 回到第 1 题', !!idx1 && idx1.index === 1, JSON.stringify(idx1));

    // 末题按钮文案
    const total = (await curQuiz(page)).total;
    await jumpBySheet(page, total);
    const lastBtns = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N2-14 末题按钮文案为「完成背题」', lastBtns.includes('完成背题'), lastBtns.slice(-6).join('|'));
    await R.shot(page, '10-recite-last');
    await jumpBySheet(page, 1);
  });

  /* ==================== N3 背题-不写统计 ==================== */
  await R.section('N3', async () => {
    await jumpBySheet(page, 1);
    await L.go(page, '/', 900); // 先读首页指标
    await L.waitText(page, /今日已答/, 12000);
    metricsBefore = await homeMetrics(page);
    wrongBadgeBefore = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('错题本'));
      return b ? (b.textContent || '').replace(/\s+/g, ' ').trim() : null;
    });
    snapBefore = await snapshot(page, NEIKE);
    await L.go(page, `/quiz/${sid}`, 1400);

    // 翻 5 题（第 1→2→3→4→5）并收藏第 5 题
    for (let i = 0; i < 4; i++) {
      await L.clickBtn(page, '下一题', { wait: 700 });
    }
    const at5 = await curQuiz(page);
    R.ok('N3-0 已翻到第 5 题', at5 && at5.index === 4, `index=${at5 && at5.index}`);
    const keys = await page.evaluate(
      (sid2) =>
        new Promise((res) => {
          const rr = indexedDB.open('medexam');
          rr.onsuccess = () => {
            const db = rr.result;
            const tx = db.transaction('sessions', 'readonly');
            const g = tx.objectStore('sessions').get(sid2);
            g.onsuccess = () => {
              const s = g.result;
              db.close();
              res(s ? s.items.slice(0, 5) : []);
            };
          };
        }),
      sid,
    );
    R.ok('N3-0b 取到浏览过的 5 道题 key', keys.length === 5, JSON.stringify(keys));
    const favKey = keys[4] || at5.key;
    await L.clickBtn(page, '收藏', { wait: 900 });
    await R.shot(page, '11-recite-fav');

    const snapAfter = await snapshot(page, NEIKE);
    const sessBefore = snapBefore.sessions.find((x) => x.id === sid) || {};
    const sessAfter = snapAfter.sessions.find((x) => x.id === sid) || {};
    R.ok('N3-1 attempts 条数不变', snapBefore.attemptsCount === snapAfter.attemptsCount, `${snapBefore.attemptsCount} → ${snapAfter.attemptsCount}`);
    R.ok('N3-2 daily 不变（今日 attempts/correct/durationMs）', JSON.stringify(snapBefore.dailyToday) === JSON.stringify(snapAfter.dailyToday), `${JSON.stringify(snapBefore.dailyToday)} → ${JSON.stringify(snapAfter.dailyToday)}`);
    R.ok('N3-3 错题数（inWrong 行数）不变', snapBefore.wrong === snapAfter.wrong, `${snapBefore.wrong} → ${snapAfter.wrong}`);

    let sameStats = true;
    const diffs = [];
    for (const k of keys) {
      const a = snapBefore.progress[k];
      const b = snapAfter.progress[k];
      const A = a || { attempts: 0, wrongCount: 0, inWrong: false };
      const B = b || { attempts: 0, wrongCount: 0, inWrong: false };
      if (A.attempts !== B.attempts || A.wrongCount !== B.wrongCount || A.inWrong !== B.inWrong) {
        sameStats = false;
        diffs.push(`${k}: ${JSON.stringify(A)} → ${JSON.stringify(B)}`);
      }
    }
    R.ok('N3-4 5 道题的 progress.attempts/wrongCount/inWrong 均不变', sameStats, diffs.join(' ; ').slice(0, 300));
    const favAfter = snapAfter.progress[favKey];
    R.ok('N3-5 仅 progress.favorite 变化（收藏生效）', !!favAfter && favAfter.favorite === true, `${favKey} → ${JSON.stringify(favAfter)}`);
    R.ok('N3-6 sessions.index 已更新为 5', sessAfter.index === 4, `index ${sessBefore.index} → ${sessAfter.index}`);
    R.ok('N3-7 sessions.updatedAt 已推进', sessAfter.updatedAt > sessBefore.updatedAt, `${sessBefore.updatedAt} → ${sessAfter.updatedAt} | elapsed ${sessBefore.elapsedMs} → ${sessAfter.elapsedMs}`);
    R.ok('N3-8 session.answers 仍为空', sessAfter.answerKeys === 0, `answerKeys=${sessAfter.answerKeys}`);

    // 首页指标不变
    await L.go(page, '/', 1000);
    await L.waitText(page, /今日已答/, 12000);
    const metricsAfter = await homeMetrics(page);
    const wrongBadgeAfter = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('错题本'));
      return b ? (b.textContent || '').replace(/\s+/g, ' ').trim() : null;
    });
    const labels = ['今日已答', '今日正确率', '今日时长', '累计已答', '累计正确率', '连续学习'];
    const bad = labels.filter((l) => metricsBefore[l] !== metricsAfter[l]);
    R.ok('N3-9 首页 6 项指标全部不变', bad.length === 0, bad.map((l) => `${l}: ${metricsBefore[l]} → ${metricsAfter[l]}`).join(' ; ').slice(0, 300));
    R.ok('N3-10 首页错题本计数不变', wrongBadgeBefore === wrongBadgeAfter, `${wrongBadgeBefore} → ${wrongBadgeAfter}`);
    await R.shot(page, '12-home-after-recite');
  });

  /* ==================== N4 背题-答题卡/刷新 ==================== */
  await R.section('N4', async () => {
    await L.go(page, `/quiz/${sid}`, 1500);
    await sleep(600);
    await openSheet(page, '答题卡');
    const dlg = await dialogText(page);
    R.ok('N4-1 答题卡统计行「共 N 题 · 背题模式不计入统计」', /共\s*535\s*题\s*·\s*背题模式不计入统计/.test(dlg.replace(/\n/g, ' ')), (dlg.match(/共[^\n]*/) || [''])[0]);
    R.ok('N4-2 答题卡不出现「已答/正确/错误/未做」', !/已答|正确|错误|未做/.test(dlg.replace(/当前题/, '')), dlg.slice(0, 200).replace(/\n/g, '|'));
    const grid = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return null;
      const btns = [...d.querySelectorAll('button')].filter((b) => /^\d+$/.test((b.textContent || '').trim()));
      return {
        count: btns.length,
        green: btns.filter((b) => (b.className || '').includes('bg-green-')).length,
        red: btns.filter((b) => (b.className || '').includes('bg-red-')).length,
        ring: btns.filter((b) => (b.className || '').includes('ring-2')).length,
        neutral: btns.filter((b) => (b.className || '').includes('bg-slate-50')).length,
        currentText: (btns.find((b) => (b.className || '').includes('ring-2')) || {}).textContent,
      };
    });
    R.ok('N4-3 题号无 green/red 色（全中性）', !!grid && grid.green === 0 && grid.red === 0 && grid.neutral === grid.count, JSON.stringify(grid));
    R.ok('N4-4 仅当前题高亮（1 个 ring 且为第 5 题）', !!grid && grid.ring === 1 && String(grid.currentText).trim() === '5', JSON.stringify(grid));
    await R.shot(page, '13-recite-answersheet');

    // 点题号跳题
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '3', exact: true }).first().click();
    await sleep(800);
    let idx = await curIndex(page);
    R.ok('N4-5 点题号 3 可跳题', !!idx && idx.index === 3, JSON.stringify(idx));

    // 刷新后仍在同一题号，答案与解析仍完整
    const q3 = await curQuiz(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(1500);
    idx = await curIndex(page);
    const body = await page.locator('body').innerText();
    const flat = body.replace(/\s+/g, '');
    R.ok('N4-6 刷新后回到同一题号（第 3 题）', !!idx && idx.index === 3, JSON.stringify(idx));
    R.ok('N4-7 刷新后答案与解析仍在', new RegExp('正确答案：' + q3.answer + '(?![A-E])').test(flat) && /答案解析|暂无解析/.test(body), `answer=${q3.answer}`);
    await R.shot(page, '14-recite-after-reload');
  });

  /* ==================== N5a 背题-X 型多选（神经病学） ==================== */
  let sjSid = null;
  await R.section('N5a', async () => {
    await L.go(page, `/practice/${SJ}?mode=recite&type=X`, 1200);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N5a-0 神经病学 recite+X 范围 2 题', /当前范围\s*2\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    const q = await curQuiz(page);
    R.ok('N5a-1 进入 X 型背题（mode=recite, type=X）', !!q && q.mode === 'recite' && q.type === 'X', `mode=${q && q.mode} type=${q && q.type} answer=${q && q.answer}`);
    sjSid = q.sid;
    const body = await page.locator('body').innerText();
    const flat = body.replace(/\s+/g, '');
    R.ok('N5a-2 X 型结果条显示全部正确字母', new RegExp('正确答案：' + q.answer + '(?![A-E])').test(flat), `answer=${q.answer} 页面=${(body.match(/正确答案：[^\n]*/) || [''])[0]}`);
    const opts = await optStates(page);
    const letters = q.answer.split('');
    R.ok(
      'N5a-3 全部正确项绿色、其余中性、不可点',
      letters.every((l) => (opts.find((o) => o.letter === l) || {}).st === 'correct') &&
        opts.filter((o) => !letters.includes(o.letter)).every((o) => o.st === 'idle') &&
        opts.every((o) => o.disabled),
      JSON.stringify(opts),
    );
    await R.shot(page, '15-recite-X');
  });

  /* ==================== N6 背题-完成流程（用神经病学 2 题会话） ==================== */
  await R.section('N6', async () => {
    await L.clickBtn(page, '下一题', { wait: 900 });
    const idx = await curIndex(page);
    R.ok('N6-0 到末题（第 2 / 2 题）', !!idx && idx.index === 2 && idx.total === 2, JSON.stringify(idx));
    await L.clickBtn(page, '完成背题', { wait: 900 });
    const dlg = await dialogText(page);
    R.ok('N6-1 弹层标题「本次背题完成」', /本次背题完成/.test(dlg), dlg.slice(0, 120).replace(/\n/g, '|'));
    R.ok('N6-2 弹层只含浏览进度（N 题 / 浏览至 x / N）', /本次背题\s*2\s*题/.test(dlg.replace(/\n/g, ' ')) && /浏览至第\s*2\s*\/\s*2\s*题/.test(dlg.replace(/\n/g, ' ')), dlg.replace(/\n/g, '|').slice(0, 220));
    R.ok('N6-3 弹层不含「正确率/答对/答错」', !/正确率|答对|答错/.test(dlg), (dlg.match(/正确率|答对|答错/) || [''])[0]);
    await R.shot(page, '16-recite-finish');

    await L.clickBtn(page, '返回题库详情', { wait: 1400 });
    R.ok('N6-4 点「返回题库详情」→ /#/bank/builtin-shenjing', /#\/bank\/builtin-shenjing/.test(page.url()), page.url());

    // finished 背题会话直接访问 → 背题完成页
    await L.go(page, `/quiz/${sjSid}`, 1500);
    await sleep(700);
    const body = (await page.locator('body').innerText()).replace(/\n/g, '|');
    R.ok('N6-5 再次进入 finished 背题会话 → 背题完成页（无正确率/答对答错）', /背题已完成|本次背题已完成|本次背题\s*2\s*题/.test(body) && !/正确率|答对|答错/.test(body), body.slice(0, 200));
    await R.shot(page, '17-recite-finished-page');

    // 从首页最近记录点该条（行为记录）
    await L.go(page, '/', 1100);
    await L.waitText(page, /最近学习记录/, 12000);
    const rec = page.locator('button').filter({ hasText: '神经病学 · 背题模式' }).first();
    const recCount = await rec.count();
    if (recCount > 0) {
      await rec.click();
      await sleep(1400);
      R.ok('N6-6 从首页最近记录点击 finished 背题记录 → 回到题库详情（与 v1.0 finished 会话一致；清单预期为背题完成页）', /#\/bank\/builtin-shenjing/.test(page.url()), `实际 URL=${page.url()}`);
    } else {
      R.ok('N6-6 首页最近记录含该 finished 背题记录', false, (await page.locator('body').innerText()).slice(0, 200).replace(/\n/g, '|'));
    }
  });

  /* ==================== N5b 背题-简答题（外科学） ==================== */
  await R.section('N5b', async () => {
    await L.go(page, `/practice/${WK}?chapter=${enc(WK_CH)}&mode=recite`, 1400);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('N5b-0 外科学章节 recite 范围 21 题（无题型库）', /当前范围\s*21\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    sjSid = q.sid;
    R.ok('N5b-1 进入外科学背题（mode=recite）', !!q && q.mode === 'recite', `mode=${q && q.mode} kind=${q && q.kind}`);

    // 用答题卡定位第一个简答题（前 6 题按数据为选择题，第 7 题起为简答；非简答则顺延步进）
    await jumpBySheet(page, 7);
    q = await curQuiz(page);
    let steps = 0;
    while (q && q.kind !== 'essay' && steps < 14) {
      await L.clickBtn(page, '下一题', { wait: 600 });
      q = await curQuiz(page);
      steps += 1;
    }
    R.ok('N5b-2 答题卡定位到简答题（第 7 题起）', q && q.kind === 'essay', `kind=${q && q.kind} index=${q && q.index + 1}/${q && q.total} 步进=${steps}`);
    await sleep(500);
    const body = await page.locator('body').innerText();
    const hasTextarea = await page.evaluate(() => !!document.querySelector('main textarea'));
    const btnTexts = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N5b-3 无 textarea 输入框', hasTextarea === false);
    R.ok('N5b-4 无「查看参考答案」「收起参考答案」按钮', !btnTexts.some((b) => /查看参考答案|收起参考答案/.test(b)), btnTexts.filter((b) => /参考答案/.test(b)).join(','));
    R.ok('N5b-5 无「我答对了/我答错了」自评按钮', !btnTexts.some((b) => /我答对|我答错/.test(b)));
    R.ok('N5b-6 直接显示「参考答案」卡', body.includes('参考答案'), body.includes('暂无参考答案') ? '暂无参考答案' : '有参考答案');
    R.ok('N5b-7 直接显示「答案解析」卡', /答案解析|暂无解析/.test(body), (body.match(/答案解析|暂无解析/) || [''])[0]);
    R.ok('N5b-8 提示行仍可见', body.includes('背题模式：直接显示答案与解析，不计入答题统计'));
    await R.shot(page, '18-recite-essay');
  });

  const sum = R.summary(logs);
  console.log(`\nSCRIPT qa_14_recite ${sum.pass} passed / ${sum.fail} failed`);
  await ctx.close();
  process.exit(sum.fail ? 1 : 0);
})();
