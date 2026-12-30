/**
 * QA v1.1 / qa_reg_v11_regression.cjs —— 回归：R2（顺序练习 + autoNext ≥1s 自动跳转 + 错题/收藏练习入口）、
 * N13（模拟考不回归，轻量）、R3（首页 6 指标与 IndexedDB 一致性 + 统计页 + 错题本/收藏夹）、R4（日志汇总）。
 * 只读验收：不改业务代码。
 */
'use strict';
const H = require('./qa_reg_v11_lib.cjs');
const { L, sleep, snapshot, curQuiz, optStates, clickOption, curIndex, openSheet, dialogText, closeSheet, homeMetrics, metricNum, makeRunner } = H;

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
const NEIKE = 'builtin-neike';
const CH_SMALL = '呼吸系统疾病 / 绪论'; // 2 题 A1
const CH_SMALL2 = '循环系统疾病 / 循环总论'; // 2 题 A2

const wrongLetterOf = (answer) => ['A', 'B', 'C', 'D', 'E'].find((x) => !String(answer).includes(x)) || 'E';

async function timeToIndex(page, idx, timeout = 5000, interval = 40) {
  const t0 = Date.now();
  for (;;) {
    const t = await page.locator('body').innerText();
    const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
    if (m && Number(m[1]) === idx) return Date.now() - t0;
    if (Date.now() - t0 > timeout) return -1;
    await sleep(interval);
  }
}

async function jumpBySheet(page, n) {
  await openSheet(page, '答题卡');
  const dlg = page.locator('[role="dialog"]').last();
  await dlg.getByRole('button', { name: String(n), exact: true }).first().click();
  await sleep(700);
}

const fmtPct = (v) => {
  const r = Math.round(v * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}%`;
};
const fmtDur = (ms) => {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  if (m < 60) {
    const ss = s % 60;
    return ss > 0 ? `${m}分${ss}秒` : `${m}分钟`;
  }
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm > 0 ? `${h}小时${mm}分` : `${h}小时`;
};

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_reg_v11_regression');

  try {
    await L.go(page, '/');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
  } catch (e) {
    R.ok('初始化失败', false, String(e));
  }

  /* ==================== R2a 顺序练习回归 ==================== */
  await R.section('R2a', async () => {
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH_SMALL)}&mode=seq`, 1200);
    const t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('R2a-0 seq 设置页：顺序练习 + 2 题', /模式：顺序练习/.test(t) && /当前范围\s*2\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    R.ok('R2a-1 进入 seq 答题页（mode=seq）', !!q && q.mode === 'seq', `mode=${q && q.mode}`);
    const sid = q.sid;
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    const hasSubmit = await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => (b.textContent || '').trim().startsWith('提交答案')));
    R.ok('R2a-2 普通练习显示「提交答案」按钮', hasSubmit === true);

    // 答错：选择 → 提交
    const w = wrongLetterOf(q.answer);
    await clickOption(page, w);
    await sleep(300);
    let opts = await optStates(page);
    R.ok('R2a-3 单选选中态为 primary（不是判对错）', (opts.find((o) => o.letter === w) || {}).st === 'selected', JSON.stringify(opts));
    let body = await page.locator('body').innerText();
    R.ok('R2a-4 提交前不显示对错/解析', !/回答正确|回答错误|尚未作答/.test(body) && !/答案解析/.test(body), (body.match(/回答正确|回答错误|尚未作答/) || [''])[0]);
    await L.clickBtn(page, '提交答案', { wait: 900 });
    body = await page.locator('body').innerText();
    const flat = body.replace(/\s+/g, '');
    opts = await optStates(page);
    R.ok('R2a-5 提交错误 → 回答错误 + 正确答案 + 你的答案', /回答错误/.test(body) && new RegExp('正确答案：' + q.answer + '(?![A-E])').test(flat) && new RegExp('你的答案：' + w).test(flat), `${(body.match(/正确答案：[^\n]*/) || [''])[0]} | ${(body.match(/你的答案：[^\n]*/) || [''])[0]}`);
    R.ok('R2a-6 提交错误 → 正确项绿色 / 错选项红色', (opts.find((o) => o.letter === q.answer[0]) || {}).st === 'correct' && (opts.find((o) => o.letter === w) || {}).st === 'wrong', JSON.stringify(opts));
    R.ok('R2a-7 提交错误 → 解析卡展开', /答案解析|暂无解析/.test(body));
    await R.shot(page, '40-seq-wrong');

    await L.clickBtn(page, '下一题', { wait: 900 });
    let idx = await curIndex(page);
    R.ok('R2a-8 下一题 → 第 2 题', !!idx && idx.index === 2, JSON.stringify(idx));
    q = await curQuiz(page);
    await clickOption(page, q.answer[0]);
    await sleep(250);
    await L.clickBtn(page, '提交答案', { wait: 900 });
    body = await page.locator('body').innerText();
    R.ok('R2a-9 提交正确 → 回答正确', /回答正确/.test(body), (body.match(/回答正确[^\n]*/) || [''])[0]);

    // 收藏
    await L.clickBtn(page, '收藏', { wait: 900 });
    const s = await snapshot(page, NEIKE);
    R.ok('R2a-10 收藏写入 progress.favorite', (s.progress[q.key] || {}).favorite === true, JSON.stringify(s.progress[q.key]));

    // 答题卡（普通模式仍有 已答/正确/错误/未做）
    await openSheet(page, '答题卡');
    const dlg = (await dialogText(page)).replace(/\n/g, ' ');
    R.ok('R2a-11 普通答题卡仍显示 已答/正确/错误/未做', /已答/.test(dlg) && /正确/.test(dlg) && /错误/.test(dlg) && /未做/.test(dlg), dlg.slice(0, 120));
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '1', exact: true }).first().click();
    await sleep(800);
    idx = await curIndex(page);
    R.ok('R2a-12 答题卡跳题到第 1 题', !!idx && idx.index === 1, JSON.stringify(idx));

    // 刷新继续
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(1400);
    idx = await curIndex(page);
    R.ok('R2a-13 刷新后仍在第 1 题且作答保留', !!idx && idx.index === 1 && /回答错误/.test(await page.locator('body').innerText()), JSON.stringify(idx));

    // 错题本收录
    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题/, 12000);
    await sleep(700);
    const wrongPage = await page.locator('body').innerText();
    const firstStemKey = await page.evaluate(
      (sidArg) =>
        new Promise((res) => {
          const r = indexedDB.open('medexam');
          r.onsuccess = () => {
            const db = r.result;
            const tx = db.transaction(['sessions', 'questions'], 'readonly');
            const g = tx.objectStore('sessions').get(sidArg);
            g.onsuccess = () => {
              const s2 = g.result;
              const key = s2.items[0];
              const gq = tx.objectStore('questions').get(key);
              gq.onsuccess = () => {
                const qq = gq.result;
                db.close();
                res((qq.stem || '').replace(/<[^>]*>/g, '').slice(0, 10));
              };
            };
          };
        }),
      sid,
    );
    R.ok('R2a-14 错题本收录答错题', wrongPage.includes(firstStemKey), `期望片段=${firstStemKey}`);
    await R.shot(page, '41-wrongpage-seq');
  });

  /* ==================== R2b 顺序练习 autoNext（约 1.1s 自动跳转） ==================== */
  await R.section('R2b', async () => {
    await L.go(page, '/settings', 1200);
    await L.waitText(page, /提交后自动跳下一题/, 12000);
    const st = async () =>
      page.evaluate(() => {
        const t = [...document.querySelectorAll('[role="switch"]')].find((x) => (x.textContent || '').includes('提交后自动跳下一题'));
        return t ? t.getAttribute('aria-checked') : null;
      });
    if ((await st()) !== 'true') {
      await page.locator('[role="switch"]').filter({ hasText: '提交后自动跳下一题' }).first().click();
      await sleep(500);
    }
    R.ok('R2b-0 已开启 settings.autoNext', (await st()) === 'true');

    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH_SMALL2)}&mode=seq`, 1200);
    const t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    R.ok('R2b-1 seq 小范围 2 题', /当前范围\s*2\s*题/.test(t), (t.match(/当前范围[^|]*/) || [''])[0]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    R.ok('R2b-2 当前第 1 题（seq）', q.mode === 'seq' && q.index === 0, `mode=${q.mode} idx=${q.index}`);
    await clickOption(page, q.answer[0]);
    await sleep(300);
    await L.clickBtn(page, '提交答案', { wait: 0 });
    const ms = await timeToIndex(page, 2, 4000, 40);
    R.ok('R2b-3 autoNext 在普通 seq 模式下仍约 1.1s 自动跳下一题', ms >= 900 && ms <= 1800, `实测 ${ms}ms（判据 900–1800ms）`);
    await R.shot(page, '42-seq-autonext');

    // 复原设置
    await L.go(page, '/settings', 1200);
    await L.waitText(page, /提交后自动跳下一题/, 12000);
    if ((await st()) === 'true') {
      await page.locator('[role="switch"]').filter({ hasText: '提交后自动跳下一题' }).first().click();
      await sleep(500);
    }
    R.ok('R2b-4 已复原 settings.autoNext=false', (await st()) === 'false');
  });

  /* ==================== R2c 错题/收藏练习入口 ==================== */
  await R.section('R2c', async () => {
    await L.go(page, `/practice/${NEIKE}?mode=wrong`, 1400);
    let t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    const wrongCount = Number((/当前范围\s*(\d+)\s*题/.exec(t) || [])[1] || 0);
    R.ok('R2c-1 错题练习设置页显示范围题量 ≥1', wrongCount >= 1, t.match(/当前范围[^|]*/)?.[0] || '');
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    R.ok('R2c-2 错题练习可进入答题页（mode=wrong）', !!q && q.mode === 'wrong', `mode=${q && q.mode} stem=${(q && q.stem || '').slice(0, 12)}`);
    await L.go(page, '/', 900);

    await L.go(page, `/practice/${NEIKE}?mode=fav`, 1400);
    t = (await L.waitText(page, /当前范围/, 15000)).replace(/\n/g, ' ');
    const favCount = Number((/当前范围\s*(\d+)\s*题/.exec(t) || [])[1] || 0);
    R.ok('R2c-3 收藏练习设置页显示范围题量 ≥1', favCount >= 1, t.match(/当前范围[^|]*/)?.[0] || '');
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    q = await curQuiz(page);
    R.ok('R2c-4 收藏练习可进入答题页（mode=fav）', !!q && q.mode === 'fav', `mode=${q && q.mode} stem=${(q && q.stem || '').slice(0, 12)}`);
    await R.shot(page, '43-fav-practice');
  });

  /* ==================== N13 模拟考不回归（轻量） ==================== */
  await R.section('N13', async () => {
    await L.go(page, `/practice/${NEIKE}?mode=exam`, 1400);
    let t = (await L.waitText(page, /模拟考试设置|开始模拟考试/, 15000)).replace(/\n/g, ' ');
    R.ok('N13-0 exam 设置页含模拟考试设置', /模拟考试设置/.test(t) && /题量/.test(t) && /时长/.test(t), (t.match(/模拟考试设置/) || [''])[0]);
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 2000 });
    let q = await curQuiz(page);
    R.ok('N13-1 进入模拟考答题页（mode=exam）', !!q && q.mode === 'exam', `mode=${q && q.mode} items=${q && q.total}`);
    let body = await page.locator('body').innerText();
    R.ok('N13-2 模拟考页无背题/快刷文案', !/背题|快刷/.test(body), (body.match(/背题|快刷/) || [''])[0]);
    R.ok('N13-3 模拟考页有倒计时', /\b\d{1,3}:\d{2}\b/.test(body), (body.match(/\d+:\d{2}/) || [''])[0]);
    const hasSubmit = await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => (b.textContent || '').trim().startsWith('提交答案')));
    R.ok('N13-4 模拟考无「提交答案」按钮', hasSubmit === false);
    // 点选项不判分、不跳题、无解析
    await clickOption(page, q.answer[0]);
    await sleep(1200);
    body = await page.locator('body').innerText();
    R.ok('N13-5 点选项不立即判对错、不出现解析', !/回答正确|回答错误|答案解析|尚未作答/.test(body), (body.match(/回答正确|回答错误|答案解析/) || [''])[0]);
    let idx = await curIndex(page);
    R.ok('N13-6 点选项不自动跳题（仍第 1 题）', !!idx && idx.index === 1, JSON.stringify(idx));
    await R.shot(page, '44-exam-quiz');

    // 退出再进 → 首页「继续模拟考试」可续做
    await page.locator('button[aria-label="返回"]').first().click();
    await sleep(1400);
    await L.go(page, '/', 1200);
    await L.waitText(page, /今日已答/, 12000);
    const home = await page.locator('body').innerText();
    R.ok('N13-7 首页出现「继续模拟考试」入口', /继续模拟考试/.test(home), (home.match(/继续模拟考试[^\n]*/) || [''])[0]);
    await page.locator('button').filter({ hasText: /继续模拟考试/ }).first().click();
    await sleep(1800);
    q = await curQuiz(page);
    idx = await curIndex(page);
    R.ok('N13-8 继续模拟考试可回到原进度（已作答保留）', /#\/quiz\//.test(page.url()) && !!q && q.mode === 'exam' && q.answerKeys === 1, JSON.stringify({ url: page.url(), answerKeys: q && q.answerKeys }));

    // 交卷 → 成绩页
    await jumpBySheet(page, q.total);
    const lastBtns = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()));
    R.ok('N13-9 末题为「交卷」按钮', lastBtns.includes('交卷'));
    await L.clickBtn(page, '交卷', { wait: 800 });
    const dlg = await dialogText(page);
    R.ok('N13-10 交卷确认弹窗', /确认交卷？/.test(dlg), dlg.slice(0, 80).replace(/\n/g, '|'));
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '确认交卷', exact: true }).click();
    await sleep(2200);
    const res = await page.locator('body').innerText();
    R.ok('N13-11 交卷后进入成绩页', /#\/exam-result\//.test(page.url()) && /模拟考成绩/.test(res), `url=${page.url()}`);
    R.ok('N13-12 成绩页含 正确题数/正确率/用时', /正确题数/.test(res) && /正确率/.test(res) && /用时/.test(res), res.slice(0, 120).replace(/\n/g, '|'));
    await R.shot(page, '45-exam-result');
    await L.go(page, '/', 1000);
  });

  /* ==================== R3 首页 6 指标与 IndexedDB 一致性 + 统计页/错题本/收藏夹 ==================== */
  await R.section('R3', async () => {
    await L.go(page, '/', 1200);
    await L.waitText(page, /今日已答/, 12000);
    await sleep(500);
    const M = await homeMetrics(page);
    const s = await page.evaluate(
      () =>
        new Promise((res, rej) => {
          const r = indexedDB.open('medexam');
          r.onerror = () => rej(r.error);
          r.onsuccess = () => {
            const db = r.result;
            const tx = db.transaction(['progress', 'daily'], 'readonly');
            const out = {};
            let n = 2;
            const fin = () => {
              n -= 1;
              if (n === 0) {
                db.close();
                res(out);
              }
            };
            const qp = tx.objectStore('progress').getAll();
            qp.onsuccess = () => {
              const arr = qp.result || [];
              out.totalAttempts = arr.reduce((a, p) => a + (p.attempts || 0), 0);
              out.totalCorrect = arr.reduce((a, p) => a + (p.correctCount || 0), 0);
              out.wrongCount = arr.filter((p) => p.inWrong && !p.mastered).length;
              out.favCount = arr.filter((p) => p.favorite).length;
              fin();
            };
            const qd = tx.objectStore('daily').getAll();
            qd.onsuccess = () => {
              const d = new Date();
              const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
              const rows = qd.result || [];
              const t = rows.find((x) => x.date === today) || { attempts: 0, correct: 0, durationMs: 0 };
              out.todayAttempts = t.attempts || 0;
              out.todayCorrect = t.correct || 0;
              out.todayMs = t.durationMs || 0;
              out.daysWithAttempts = rows.filter((x) => (x.attempts || 0) > 0).length;
              fin();
            };
          };
        }),
    );
    const exp = {
      todayAttempts: String(s.todayAttempts),
      todayAccuracy: s.todayAttempts > 0 ? fmtPct(Math.round((s.todayCorrect / s.todayAttempts) * 1000) / 10) : '—',
      todayMs: s.todayMs > 0 ? fmtDur(s.todayMs) : '0秒',
      totalAttempts: String(s.totalAttempts),
      accuracy: s.totalAttempts > 0 ? fmtPct(Math.round((s.totalCorrect / s.totalAttempts) * 1000) / 10) : '—',
    };
    const got = {
      todayAttempts: metricNum(M['今日已答']),
      todayAccuracy: metricNum(M['今日正确率']),
      todayMs: metricNum(M['今日时长']),
      totalAttempts: metricNum(M['累计已答']),
      accuracy: metricNum(M['累计正确率']),
    };
    R.ok('R3-1 首页今日已答 = daily.attempts', got.todayAttempts === exp.todayAttempts, `${got.todayAttempts} vs ${exp.todayAttempts}`);
    R.ok('R3-2 首页今日正确率 = daily 计算值', got.todayAccuracy === exp.todayAccuracy, `${got.todayAccuracy} vs ${exp.todayAccuracy}`);
    R.ok('R3-3 首页今日时长 = daily.durationMs', got.todayMs === exp.todayMs, `${got.todayMs} vs ${exp.todayMs}`);
    R.ok('R3-4 首页累计已答 = Σ progress.attempts', got.totalAttempts === exp.totalAttempts, `${got.totalAttempts} vs ${exp.totalAttempts}`);
    R.ok('R3-5 首页累计正确率 = Σ correctCount / Σ attempts', got.accuracy === exp.accuracy, `${got.accuracy} vs ${exp.accuracy}`);
    const streakNum = Number((metricNum(M['连续学习']) || '0').replace('天', ''));
    R.ok('R3-6 首页连续学习为正（今日有作答）', streakNum >= 1, `显示=${M['连续学习']} daysWithAttempts=${s.daysWithAttempts}`);
    const badge = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('错题本'));
      return b ? (b.textContent || '').replace(/\s+/g, ' ').trim() : null;
    });
    R.ok('R3-7 首页错题本计数 = progress(inWrong && !mastered)', String(s.wrongCount) === String((badge.match(/\d+/) || [''])[0]), `显示=${badge} 计算=${s.wrongCount}`);
    const favBadge = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('收藏夹'));
      return b ? (b.textContent || '').replace(/\s+/g, ' ').trim() : null;
    });
    R.ok('R3-8 首页收藏夹计数 = progress.favorite 数', String(s.favCount) === String((favBadge.match(/\d+/) || [''])[0]), `显示=${favBadge} 计算=${s.favCount}`);
    await R.shot(page, '46-home-metrics');

    // 统计页
    await L.go(page, '/stats', 1300);
    await L.waitText(page, /学习统计|学习趋势/, 12000);
    let st = await page.locator('body').innerText();
    R.ok('R3-9 统计页显示学习趋势', /学习趋势/.test(st), (st.match(/学习趋势/) || [''])[0]);
    const bankChip = page.locator('button').filter({ hasText: /^内科学$/ }).first();
    if ((await bankChip.count()) > 0) {
      await bankChip.click();
      await sleep(1200);
    }
    st = await page.locator('body').innerText();
    R.ok('R3-10 选定内科学后显示章节正确率与题型正确率', /章节正确率/.test(st) && /题型正确率/.test(st), `${(st.match(/章节正确率[^\n]*/) || [''])[0]} | ${(st.match(/题型正确率[^\n]*/) || [''])[0]}`);
    R.ok('R3-11 章节/题型统计非空（有作答数据）', /呼吸系统疾病|循环系统疾病/.test(st) && /A1型题/.test(st), '');
    await R.shot(page, '47-stats-bank');

    // 错题本 / 收藏夹列表
    await L.go(page, '/wrong', 1300);
    await L.waitText(page, /错题/, 12000);
    await sleep(700);
    const w = await page.locator('body').innerText();
    R.ok('R3-12 错题本列表正常显示', /错题/.test(w) && !/错题本是空的|还没有错题/.test(w), w.slice(0, 90).replace(/\n/g, '|'));
    await L.go(page, '/favorites', 1300);
    await L.waitText(page, /收藏/, 12000);
    await sleep(700);
    const fv = await page.locator('body').innerText();
    R.ok('R3-13 收藏夹列表正常显示（含已收藏题）', /收藏/.test(fv) && !/还没有收藏|收藏夹是空的/.test(fv), fv.slice(0, 90).replace(/\n/g, '|'));
    await R.shot(page, '48-favorites');
  });

  const sum = R.summary(logs);
  console.log(`\nSCRIPT qa_reg_v11_regression ${sum.pass} passed / ${sum.fail} failed`);
  await ctx.close();
  process.exit(sum.fail ? 1 : 0);
})();
