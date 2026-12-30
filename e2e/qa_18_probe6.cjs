/** 临时探针 6：重做后（同一页面不刷新）重做按钮是否即时置灰 */
'use strict';
const enc = encodeURIComponent;
const H = require('./qa_18_lib.cjs');
const { L, sleep, injectProbes, resetOriginData, redoBtnInfo, clickRedo, redoDialog, setupInfo, waitToast, clickDialogBtn, clickOption, submitBtn, clickBottom, curQuiz, dialogCount } = H;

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
const CH = '呼吸系统疾病 / 绪论';

(async () => {
  const { ctx, page, logs } = await L.open();
  await injectProbes(ctx);
  await resetOriginData(page);
  await L.go(page, '/');
  await L.waitText(page, /今日已答/, 20000);

  await L.go(page, `/practice/${BANK}?chapter=${enc(CH)}&mode=seq`, 1200);
  await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
  const q = await curQuiz(page);
  const right = ['A', 'B', 'C', 'D', 'E'].find((l) => String(q.answer).includes(l));
  await clickOption(page, right);
  await sleep(200);
  const sb = await submitBtn(page);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('提交答案'));
    if (b) b.click();
  });
  await sleep(500);
  console.log('submit', JSON.stringify(sb), 'opts', JSON.stringify(q.answer));

  await L.go(page, `/practice/${BANK}?chapter=${enc(CH)}`, 1200);
  console.log('setup before', JSON.stringify(await setupInfo(page).then((s) => ({ d: s.doneCount, u: s.undoneCount }))));
  const b0 = await redoBtnInfo(page);
  console.log('btn before', b0.disabled, b0.opacity);
  const c = await clickRedo(page, 450);
  console.log('click', JSON.stringify(c), 'dlg', JSON.stringify((await redoDialog(page)) && 'open'));
  await clickDialogBtn(page, '清空并重做', { wait: 300 });
  const toast = await waitToast(page, /已清空 \d+ 题/, 5000);
  console.log('toast', toast);
  for (const ms of [0, 300, 800, 1500, 3000, 6000]) {
    await sleep(ms);
    const b = await redoBtnInfo(page);
    const s = await setupInfo(page);
    console.log(`t+${ms} disabled=${b.disabled} opacity=${b.opacity} done=${s.doneCount} undone=${s.undoneCount}`);
  }
  // 点一下看是否还会弹窗
  const c2 = await clickRedo(page, 400);
  console.log('clickAgain', JSON.stringify(c2), 'dlgCount', await dialogCount(page), 'toast2', JSON.stringify(await waitToast(page, /暂无答题记录/, 1500)));
  if ((await dialogCount(page)) > 0) await clickDialogBtn(page, '取消', { wait: 300 });
  // 重新挂载（hash 路由切换再回来）
  await L.go(page, '/', 900);
  await L.go(page, `/practice/${BANK}?chapter=${enc(CH)}`, 1200);
  const b3 = await redoBtnInfo(page);
  console.log('remount disabled=', b3.disabled, 'opacity=', b3.opacity);
  console.log('logs', JSON.stringify({ c: logs.console.slice(0, 5), p: logs.pageerror.slice(0, 5) }));
  await ctx.close();
})().catch((e) => {
  console.error('PROBE6 FAIL', e);
  process.exit(1);
});
