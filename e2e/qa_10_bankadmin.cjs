/**
 * K 题库管理 E2E：更多操作面板 / 新建空题库 / 重命名 / 删除（空库 + 级联）/ 删除内置库并恢复 / 跨库已做数隔离。
 * 运行：node e2e/qa_10_bankadmin.cjs
 * 前置：与 qa_09_import.cjs 共用 profile 顺序执行（级联删除目标取自 qa_09 生成的自建导入库）。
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


/** 短间隔轮询 body 文本直到匹配 re（Toast 约 2 秒后自动消失） */
async function waitToast(page, re, timeout = 30000) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < timeout) {
    const b = (await L.bodyText(page)).replace(/\n/g, ' ');
    last = b;
    if (re.test(b)) return { ok: true, text: b };
    await L.sleep(100);
  }
  return { ok: false, text: last };
}

const mainText = async (page) => (await page.locator('main').innerText()).replace(/\n/g, ' ');

function doneOf(text) {
  const m = /已做\s*(\d+)/.exec(text);
  return m ? Number(m[1]) : -1;
}

/** 在答题页选第一个（或正确）选项并提交 */
async function answerFirst(page, json) {
  const text = await mainText(page);
  const q = json ? L.findQByPageText(json, text) : null;
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  const n = await opts.count();
  if (n === 0) return { answered: false, q };
  let pick = 0;
  if (q && q.answer) {
    const idx = 'ABCDEFGH'.indexOf(String(q.answer[0]).toUpperCase());
    if (idx >= 0 && idx < n) pick = idx;
  }
  await opts.nth(pick).click();
  await L.sleep(250);
  await L.clickBtn(page, '提交答案', { wait: 900 });
  return { answered: true, q, pick };
}

/** 打开题库详情页读取「已做 N」 */
async function bankDone(page, id) {
  await L.go(page, `/bank/${id}`, 900);
  await L.waitText(page, /已做/, 15000);
  await L.sleep(400);
  return doneOf(await mainText(page));
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_10_bankadmin');
  const sjJson = L.bankJson('shenjing.json');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await L.go(page, '/banks', 1000);
    await L.waitText(page, /共 \d+ 个题库/, 15000);
    await L.sleep(600);

    let banks = await L.idbAll(page, 'banks');
    const n0 = banks.length;
    R.info(`初始题库数=${n0} :: ${banks.map((b) => `${b.name}(${b.qcount})`).join(' | ')}`);
    const body0 = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('K /banks 副标题显示「共 N 个题库」', body0.includes(`共 ${n0} 个题库`), body0.slice(0, 220));

    // ---------- 1. 更多操作面板 ----------
    await page.getByRole('button', { name: '更多操作' }).click();
    await L.sleep(500);
    let sheet = page.locator('[role="dialog"]').last();
    const sheetText = (await sheet.innerText()).replace(/\n/g, ' ');
    R.ok(
      'K 右上角「更多操作」打开题库操作面板（新建空题库 / 导入题库文件 / 恢复内置题库）',
      /题库操作/.test(sheetText) && /新建空题库/.test(sheetText) && /导入题库文件/.test(sheetText) && /恢复内置题库/.test(sheetText),
      sheetText.slice(0, 240),
    );
    await L.shot(page, 'k01-bank-actions-sheet');
    await sheet.locator('button').filter({ hasText: '导入题库文件' }).first().click();
    await L.sleep(1200);
    R.ok('K 面板「导入题库文件」跳转导入页 /#/import', /#\/import/.test(page.url()) && /选择文件/.test(await L.bodyText(page)), page.url());

    // ---------- 2. 新建空题库 ----------
    await L.go(page, '/banks', 1000);
    await L.waitText(page, /共 \d+ 个题库/, 15000);
    await page.getByRole('button', { name: '更多操作' }).click();
    await L.sleep(500);
    sheet = page.locator('[role="dialog"]').last();
    await sheet.locator('button').filter({ hasText: '新建空题库' }).first().click();
    await L.sleep(600);
    let dlg = page.locator('[role="dialog"]').last();
    const dlgText = (await dlg.innerText()).replace(/\n/g, ' ');
    R.ok(
      'K 新建题库弹窗含「题库名称（必填）」「科目（可选）」输入项',
      /新建题库/.test(dlgText) && /题库名称（必填）/.test(dlgText) && /科目（可选）/.test(dlgText),
      dlgText.slice(0, 200),
    );
    await dlg.getByRole('button', { name: '创建' }).click();
    let t = await waitToast(page, /请输入题库名称/, 4000);
    R.ok('K 名称为空点「创建」提示「请输入题库名称」', t.ok, t.text.slice(-160));
    R.ok(
      'K 名称为空时不跳转、不新建题库',
      /#\/banks/.test(page.url()) && (await L.idbAll(page, 'banks')).length === n0,
      `url=${page.url()}`,
    );

    const stamp = Date.now().toString().slice(-6);
    const newName = `QA管理库-${stamp}`;
    const renamed = `${newName}-改名`;
    dlg = page.locator('[role="dialog"]').last();
    await dlg.getByPlaceholder('例如：内科学期中复习').fill(newName);
    await dlg.getByPlaceholder('例如：内科学', { exact: true }).fill('QA科目');
    await L.sleep(300);
    await dlg.getByRole('button', { name: '创建' }).click();
    t = await waitToast(page, /题库已创建/, 10000);
    R.ok('K 新建题库成功提示「题库已创建」', t.ok, t.text.slice(-160));
    R.ok('K 新建后跳转新题库详情页 /bank/bank-*', /#\/bank\/bank-/.test(page.url()), page.url());
    const newId = page.url().split('/bank/')[1];
    await L.sleep(1200);
    const detail = await mainText(page);
    R.ok(
      'K 新库详情显示名称 / 科目 / 共 0 题',
      detail.includes(newName) && /QA科目/.test(detail) && /共\s*0\s*题/.test(detail),
      detail.slice(0, 260),
    );
    R.ok('K 空题库详情：无题型分类（显示「没有题型标记」）', /没有题型标记/.test(detail), detail.slice(0, 500));
    R.ok('K 空题库详情：章节数为 0（共 0 个章节）', /共 0 个章节/.test(detail), detail.slice(-160));
    await L.shot(page, 'k02-new-empty-bank');

    // 空题库进入练习设置
    await L.go(page, `/practice/${newId}?mode=seq`, 1200);
    await L.waitText(page, /当前范围|当前筛选范围/, 15000);
    const setup = await mainText(page);
    R.ok('K 空题库进入练习设置提示「当前筛选范围没有题目」', /当前筛选范围没有题目/.test(setup), setup.slice(0, 320));
    const startDisabled = await page.locator('button').filter({ hasText: '开始练习' }).first().isDisabled();
    R.ok('K 空题库「开始练习」按钮禁用', startDisabled, '按钮未禁用');
    await L.shot(page, 'k03-empty-bank-practice');

    // ---------- 3. 重命名 ----------
    await L.go(page, `/bank/${newId}`, 1000);
    await L.waitText(page, /共\s*0\s*题/, 15000);
    await page.locator('button').filter({ hasText: '重命名' }).first().click();
    await L.sleep(600);
    dlg = page.locator('[role="dialog"]').last();
    const prefill = await dlg.locator('input').first().inputValue();
    R.ok('K 重命名弹窗预填当前题库名', prefill === newName, `prefill=${prefill}`);
    await dlg.locator('input').first().fill('');
    await dlg.getByRole('button', { name: '保存' }).click();
    t = await waitToast(page, /题库名称不能为空/, 4000);
    R.ok(
      'K 重命名为空提示「题库名称不能为空」且弹窗未关闭',
      t.ok && (await page.locator('[role="dialog"]').count()) > 0,
      t.text.slice(-160),
    );
    await dlg.locator('input').first().fill(renamed);
    await L.sleep(200);
    await dlg.getByRole('button', { name: '保存' }).click();
    t = await waitToast(page, /已重命名/, 8000);
    R.ok('K 重命名成功提示「已重命名」', t.ok, t.text.slice(-160));
    await L.sleep(600);
    const bodyAfterRename = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('K 详情页显示重命名后的名称', bodyAfterRename.includes(renamed), bodyAfterRename.slice(0, 200));
    banks = await L.idbAll(page, 'banks');
    const renamedRow = banks.find((b) => b.id === newId);
    R.ok(
      'K 数据库题库名已更新',
      !!renamedRow && renamedRow.name === renamed,
      `db name=${renamedRow && renamedRow.name}`,
    );
    await L.go(page, '/banks', 1000);
    await L.sleep(600);
    const listAfterRename = await mainText(page);
    R.ok('K 题库列表卡片显示重命名后的名称', listAfterRename.includes(renamed), listAfterRename.slice(0, 200));

    // ---------- 4. 删除空题库 ----------
    await L.go(page, `/bank/${newId}`, 1000);
    await L.waitText(page, /共\s*0\s*题/, 15000);
    await page.locator('button').filter({ hasText: '删除' }).first().click();
    await L.sleep(600);
    dlg = page.locator('[role="dialog"]').last();
    const delText = (await dlg.innerText()).replace(/\n/g, ' ');
    R.ok(
      'K 删除确认弹窗含题库名、题数与不可恢复提示',
      /删除题库？/.test(delText) && delText.includes(`「${renamed}」`) && /0 道题目/.test(delText) && /不可恢复/.test(delText),
      delText.slice(0, 260),
    );
    await L.shot(page, 'k04-delete-confirm');
    await dlg.getByRole('button', { name: '取消' }).click();
    await L.sleep(500);
    banks = await L.idbAll(page, 'banks');
    R.ok(
      'K 取消删除后题库仍存在且弹窗关闭',
      banks.some((b) => b.id === newId) && (await page.locator('[role="dialog"]').count()) === 0,
      `banks=${banks.length}`,
    );
    await page.locator('button').filter({ hasText: '删除' }).first().click();
    await L.sleep(600);
    dlg = page.locator('[role="dialog"]').last();
    await dlg.getByRole('button', { name: '确认删除' }).click();
    t = await waitToast(page, /题库已删除/, 10000);
    R.ok('K 删除成功提示「题库已删除」', t.ok, t.text.slice(-160));
    await L.sleep(1000);
    R.ok('K 删除后回到题库列表', /#\/banks/.test(page.url()), page.url());
    banks = await L.idbAll(page, 'banks');
    R.ok(
      'K 自建空题库已从数据库删除',
      !banks.some((b) => b.id === newId) && banks.length === n0,
      `banks=${banks.length}`,
    );
    const listAfterDel = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok(
      'K 列表不再显示已删除题库且总数恢复',
      !listAfterDel.includes(renamed) && listAfterDel.includes(`共 ${n0} 个题库`),
      listAfterDel.slice(0, 220),
    );

    // ---------- 5. 级联删除（含题目/进度的自建导入库）----------
    banks = await L.idbAll(page, 'banks');
    const cands = banks
      .filter((b) => !b.builtin && b.qcount === 7)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const target = cands[0] || banks.filter((b) => !b.builtin && b.qcount > 0)[0];
    if (!target) {
      R.info('未找到含题目的自建题库（需先运行 qa_09_import.cjs 生成），跳过级联删除用例');
    } else {
      R.info(`级联删除目标: ${target.name} (${target.id}, qcount=${target.qcount})`);
      const qBefore = await L.idbCount(page, 'questions', 'bankId', target.id);
      R.ok('K 级联目标自建库含 7 道题目', qBefore === 7, `questions=${qBefore}`);

      await L.go(page, `/practice/${target.id}?mode=seq`, 1200);
      await L.waitText(page, /当前范围/, 15000);
      await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
      await L.waitText(page, /第\s*1\s*\/\s*\d+\s*题/, 20000);
      const ans = await answerFirst(page, null);
      R.ok('K 在自建库中作答 1 题', ans.answered, '未找到选项按钮');
      await L.sleep(900);
      const mid = {
        p: await L.idbCount(page, 'progress', 'bankId', target.id),
        a: await L.idbCount(page, 'attempts', 'bankId', target.id),
        s: await L.idbCount(page, 'sessions', 'bankId', target.id),
      };
      R.info('作答后计数: ' + JSON.stringify(mid));
      R.ok(
        'K 作答后该库产生 progress / attempts / session 记录',
        mid.p >= 1 && mid.a >= 1 && mid.s >= 1,
        JSON.stringify(mid),
      );

      await L.go(page, `/bank/${target.id}`, 1000);
      await L.waitText(page, /共 7 题/, 15000);
      await page.locator('button').filter({ hasText: '删除' }).first().click();
      await L.sleep(600);
      dlg = page.locator('[role="dialog"]').last();
      const delText2 = (await dlg.innerText()).replace(/\n/g, ' ');
      R.ok('K 删除含题目题库时弹窗提示「7 道题目」', /7 道题目/.test(delText2), delText2.slice(0, 220));
      await dlg.getByRole('button', { name: '确认删除' }).click();
      t = await waitToast(page, /题库已删除/, 10000);
      R.ok('K 删除含题目题库成功', t.ok, t.text.slice(-160));
      await L.sleep(1000);
      const after = {
        q: await L.idbCount(page, 'questions', 'bankId', target.id),
        p: await L.idbCount(page, 'progress', 'bankId', target.id),
        a: await L.idbCount(page, 'attempts', 'bankId', target.id),
        s: await L.idbCount(page, 'sessions', 'bankId', target.id),
        bank: (await L.idbAll(page, 'banks')).some((b) => b.id === target.id),
      };
      R.ok(
        'K 级联删除：题目 / 进度 / 流水 / 会话全部清空且题库移除',
        after.q === 0 && after.p === 0 && after.a === 0 && after.s === 0 && after.bank === false,
        JSON.stringify(after),
      );
    }

    // ---------- 6. 删除内置题库 → 恢复内置题库 ----------
    banks = await L.idbAll(page, 'banks');
    const sj = banks.find((b) => b.name === '神经病学');
    const nk = banks.find((b) => b.name === '内科学');
    const wk = banks.find((b) => b.name === '外科学');
    const qk = banks.find((b) => b.name === '全科医学概论');
    R.ok(
      'K 四个内置题库齐全且均标记 builtin',
      !!sj && !!nk && !!wk && !!qk && [sj, nk, wk, qk].every((b) => b.builtin === true),
      banks.map((b) => b.name).join(','),
    );
    const banksN = banks.length;
    const pre = {
      sjQ: await L.idbCount(page, 'questions', 'bankId', sj.id),
      sjP: await L.idbCount(page, 'progress', 'bankId', sj.id),
      nkP: await L.idbCount(page, 'progress', 'bankId', nk.id),
      nkQ: await L.idbCount(page, 'questions', 'bankId', nk.id),
      wkQ: await L.idbCount(page, 'questions', 'bankId', wk.id),
      qkQ: await L.idbCount(page, 'questions', 'bankId', qk.id),
    };
    R.info('删除内置库前: ' + JSON.stringify(pre));
    R.ok(
      'K 神经病学内置题库题数 = 2707',
      pre.sjQ === 2707 && sj.qcount === 2707,
      `db=${pre.sjQ} qcount=${sj.qcount}`,
    );

    await L.go(page, `/bank/${sj.id}`, 1000);
    await L.waitText(page, /共 2707 题/, 15000);
    await page.locator('button').filter({ hasText: '删除' }).first().click();
    await L.sleep(600);
    dlg = page.locator('[role="dialog"]').last();
    const delSj = (await dlg.innerText()).replace(/\n/g, ' ');
    R.ok(
      'K 删除内置库弹窗提示「将永久删除题库「神经病学」及其全部 2707 道题目…」',
      delSj.includes('「神经病学」') && /2707 道题目/.test(delSj),
      delSj.slice(0, 260),
    );
    await dlg.getByRole('button', { name: '确认删除' }).click();
    t = await waitToast(page, /题库已删除/, 15000);
    R.ok('K 删除内置题库成功提示「题库已删除」', t.ok, t.text.slice(-160));
    await L.sleep(1200);
    banks = await L.idbAll(page, 'banks');
    R.ok(
      'K 内置题库从数据库移除，总数 -1',
      banks.length === banksN - 1 && !banks.some((b) => b.id === sj.id),
      `banks=${banks.length}`,
    );
    const afterDel = {
      sjQ: await L.idbCount(page, 'questions', 'bankId', sj.id),
      sjP: await L.idbCount(page, 'progress', 'bankId', sj.id),
      nkP: await L.idbCount(page, 'progress', 'bankId', nk.id),
      wkQ: await L.idbCount(page, 'questions', 'bankId', wk.id),
    };
    R.ok('K 删除内置库级联清空其题目与进度', afterDel.sjQ === 0 && afterDel.sjP === 0, JSON.stringify(afterDel));
    R.ok(
      'K 删除内置库不影响其他内置库数据（内科学进度 / 外科学题数不变）',
      afterDel.nkP === pre.nkP && afterDel.wkQ === pre.wkQ,
      JSON.stringify({ pre, afterDel }),
    );
    await L.go(page, '/banks', 1000);
    await L.sleep(500);
    const listNoSj = await mainText(page);
    R.ok('K 题库列表不再显示神经病学', !/神经病学/.test(listNoSj), listNoSj.slice(0, 200));
    await L.shot(page, 'k05-after-delete-builtin');

    // 我的 → 恢复内置题库
    await L.go(page, '/profile', 1000);
    await L.waitText(page, /恢复内置题库/, 15000);
    await page.locator('button').filter({ hasText: '恢复内置题库' }).first().click();
    t = await waitToast(page, /已恢复\s*1\s*个内置题库/, 90000);
    const restoreToast = (t.text.match(/已恢复 \d+ 个内置题库[^ ]*(?:跳过 \d+ 个已存在)?/) || [''])[0];
    R.info('恢复内置题库 toast: ' + restoreToast);
    R.ok(
      'K 「我的 → 恢复内置题库」提示「已恢复 1 个内置题库，跳过 3 个已存在」',
      t.ok && /已恢复 1 个内置题库/.test(t.text) && /跳过 3 个已存在/.test(t.text),
      t.text.slice(-220),
    );
    await L.sleep(1000);
    banks = await L.idbAll(page, 'banks');
    const sj2 = banks.find((b) => b.name === '神经病学');
    R.ok('K 恢复后神经病学回到题库列表，题库总数恢复', !!sj2 && banks.length === banksN, `banks=${banks.length}`);
    const post = {
      sjQ: await L.idbCount(page, 'questions', 'bankId', sj2.id),
      sjP: await L.idbCount(page, 'progress', 'bankId', sj2.id),
      nkP: await L.idbCount(page, 'progress', 'bankId', nk.id),
      nkQ: await L.idbCount(page, 'questions', 'bankId', nk.id),
      wkQ: await L.idbCount(page, 'questions', 'bankId', wk.id),
      qkQ: await L.idbCount(page, 'questions', 'bankId', qk.id),
    };
    R.info('恢复内置库后: ' + JSON.stringify(post));
    R.ok(
      'K 恢复后神经病学 2707 题且仍标记 builtin',
      post.sjQ === 2707 && sj2.qcount === 2707 && sj2.builtin === true,
      JSON.stringify({ sjQ: post.sjQ, qcount: sj2.qcount, builtin: sj2.builtin }),
    );
    R.ok(
      'K 恢复内置库不覆盖其他库（内科学 8678 / 外科学 8000 / 全科 1328 且内科学进度不变）',
      post.nkQ === 8678 && post.wkQ === 8000 && post.qkQ === 1328 && post.nkP === pre.nkP,
      JSON.stringify({ post, nkP0: pre.nkP }),
    );
    await L.go(page, `/bank/${sj2.id}`, 1000);
    await L.waitText(page, /共 2707 题/, 15000);
    const sjDetail = await mainText(page);
    R.ok(
      'K 恢复后题库详情显示共 2707 题、已做 0（旧进度随删除清除）',
      /共\s*2707\s*题/.test(sjDetail) && /已做\s*0/.test(sjDetail),
      sjDetail.slice(0, 260),
    );
    await L.shot(page, 'k06-restored-builtin-detail');

    // 再次恢复：全部已存在
    await L.go(page, '/profile', 1000);
    await L.waitText(page, /恢复内置题库/, 15000);
    await page.locator('button').filter({ hasText: '恢复内置题库' }).first().click();
    t = await waitToast(page, /内置题库已存在/, 15000);
    R.ok('K 内置题库齐全时再次恢复提示「内置题库已存在，跳过 4 个」', t.ok && /跳过 4 个/.test(t.text), t.text.slice(-220));

    // ---------- 7. 跨库隔离：A 库答题不影响 B 库已做数 ----------
    const nkDone0 = await bankDone(page, nk.id);
    const wkDone0 = await bankDone(page, wk.id);
    const qkDone0 = await bankDone(page, qk.id);
    await L.go(page, `/practice/${sj2.id}?mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\/\s*\d+\s*题/, 20000);
    const ans2 = await answerFirst(page, sjJson);
    R.ok('K 在恢复后的神经病学作答 1 题', ans2.answered, '未找到选项按钮');
    await L.sleep(800);
    const sjDone1 = await bankDone(page, sj2.id);
    const nkDone1 = await bankDone(page, nk.id);
    const wkDone1 = await bankDone(page, wk.id);
    R.info(
      `已做数：神经病学 0→${sjDone1} · 内科学 ${nkDone0}→${nkDone1} · 外科学 ${wkDone0}→${wkDone1} · 全科 ${qkDone0}`,
    );
    R.ok('K 神经病学答 1 题后已做数 = 1', sjDone1 === 1, `done=${sjDone1}`);
    R.ok(
      'K 其他题库已做数不受影响（内科学 / 外科学不变）',
      nkDone1 === nkDone0 && wkDone1 === wkDone0,
      `内科学 ${nkDone0}→${nkDone1}, 外科学 ${wkDone0}→${wkDone1}`,
    );
    await L.shot(page, 'k07-isolation-neike-detail');
  } catch (e) {
    R.info('脚本异常: ' + (e && e.stack ? e.stack : e));
    R.ok('K 脚本完整执行（无异常中断）', false, e && e.message ? e.message : String(e));
  } finally {
    R.summary(logs);
    await ctx.close().catch(() => {});
  }
})();
