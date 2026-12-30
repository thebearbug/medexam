/**
 * QA v1.1 / qa_reg_v11_timing.cjs —— 自动跳转时延实测（为报告提供精确数值证据）：
 *  - 快刷答对 → 约 600ms
 *  - 普通 seq + settings.autoNext → 约 1100ms
 * 只读验收：不改业务代码。
 */
'use strict';
const H = require('./qa_reg_v11_lib.cjs');
const { L, sleep, curQuiz, clickOption, curIndex, openSheet, makeRunner } = H;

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
const CH_SMALL = '呼吸系统疾病 / 绪论';
const CH_SMALL2 = '循环系统疾病 / 循环总论';

/** 细粒度轮询：返回「第 idx 题」出现耗时（ms） */
async function timeToIndex(page, idx, timeout = 5000, interval = 25) {
  const t0 = Date.now();
  for (;;) {
    const t = await page.locator('body').innerText();
    const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
    if (m && Number(m[1]) === idx) return Date.now() - t0;
    if (Date.now() - t0 > timeout) return -1;
    await sleep(interval);
  }
}

async function timeToFinishSheet(page, timeout = 5000, interval = 25) {
  const t0 = Date.now();
  for (;;) {
    const dlg = await page.locator('[role="dialog"]').count();
    if (dlg > 0) return Date.now() - t0;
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

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_reg_v11_timing');
  const out = {};

  try {
    await L.go(page, '/');
    await L.clearSessions(page); // 清掉旧会话，避免复用已判定题导致「点选项无效」
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
  } catch (e) {
    R.ok('初始化失败', false, String(e));
  }

  await R.section('quick', async () => {
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH_SMALL)}&type=A1&mode=quick`, 1300);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    const t0 = Date.now();
    await clickOption(page, q.answer[0]);
    out.quickJump = await timeToIndex(page, 2, 4000, 25);
    out.quickTotal = Date.now() - t0;
    R.ok('T1 快刷答对后自动到下一题（约 600ms，判据 450–1000ms）', out.quickJump >= 450 && out.quickJump <= 1000, `timeToIndex=${out.quickJump}ms 总=${out.quickTotal}ms`);

    // 末题答对 → 完成弹层耗时
    q = await curQuiz(page);
    const t1 = Date.now();
    await clickOption(page, q.answer[0]);
    out.quickFinish = await timeToFinishSheet(page, 4000, 25);
    out.quickFinishTotal = Date.now() - t1;
    R.ok('T2 快刷末题答对 → 完成弹层（约 600ms，判据 450–1000ms）', out.quickFinish >= 450 && out.quickFinish <= 1000, `timeToSheet=${out.quickFinish}ms 总=${out.quickFinishTotal}ms`);
    const dlg = await page.locator('[role="dialog"]').last().innerText();
    R.ok('T2b 末题为完成弹层（非越界到第 3 题）', /本次练习完成/.test(dlg) && (await curIndex(page)).index === 2, dlg.slice(0, 40).replace(/\n/g, '|'));
  });

  await R.section('seq-autoNext', async () => {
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
    await L.go(page, `/practice/${NEIKE}?chapter=${enc(CH_SMALL2)}&mode=seq`, 1300);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    let q = await curQuiz(page);
    if (q.index !== 0) {
      await jumpBySheet(page, 1);
      q = await curQuiz(page);
    }
    await clickOption(page, q.answer[0]);
    await sleep(260);
    await L.clickBtn(page, '提交答案', { wait: 0 });
    out.seqJump = await timeToIndex(page, 2, 4000, 25);
    R.ok('T3 普通 seq + autoNext 提交后自动跳下一题（约 1100ms，判据 950–1700ms）', out.seqJump >= 950 && out.seqJump <= 1700, `timeToIndex=${out.seqJump}ms`);

    await L.go(page, '/settings', 1200);
    await L.waitText(page, /提交后自动跳下一题/, 12000);
    if ((await st()) === 'true') {
      await page.locator('[role="switch"]').filter({ hasText: '提交后自动跳下一题' }).first().click();
      await sleep(500);
    }
  });

  console.log('TIMING ' + JSON.stringify(out));
  const sum = R.summary(logs);
  console.log(`\nSCRIPT qa_reg_v11_timing ${sum.pass} passed / ${sum.fail} failed`);
  await ctx.close();
  process.exit(sum.fail ? 1 : 0);
})();
