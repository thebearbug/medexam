/**
 * QA-01 / A 题库与章节
 * - /banks 显示 4 个内置库与题数
 * - /bank/builtin-neike 章节树（含 呼吸系统疾病 / 支气管哮喘，无单字拆分）
 * - 点击章节 → 练习设置页题量 = 该章节题数
 * - 外科学无题型数据时题型筛选入口的隐藏 / 提示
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


(async () => {
  if (process.env.QA_RESET === '1') L.resetProfile();
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_01_banks');

  try {
    // ---------- A1 题库列表 ----------
    await L.go(page, '/banks');
    const t = await L.waitText(page, /共 4 个题库/, 20000);
    await L.shot(page, 'a01-banks');
    R.ok('A1 /banks 显示「共 4 个题库」', /共 4 个题库/.test(t), t.slice(0, 200));
    for (const [name, count] of [
      ['外科学', 8000],
      ['内科学', 8678],
      ['全科医学概论', 1328],
      ['神经病学', 2707],
    ]) {
      const re = new RegExp(name + '[\\s\\S]{0,120}共 ' + count + ' 题');
      R.ok(`A1 /banks 显示 ${name} 共 ${count} 题`, re.test(t), `未匹配 ${name}/${count}`);
    }

    // ---------- A2 内科学章节树 ----------
    await L.go(page, '/bank/builtin-neike', 1200);
    const tb = await L.waitText(page, /章节目录/, 20000);
    await L.shot(page, 'a02-neike-top');
    R.ok('A2 内科学详情页出现章节目录', /章节目录/.test(tb), tb.slice(0, 200));
    R.ok('A2 章节树含「呼吸系统疾病」', tb.includes('呼吸系统疾病'), '未见 呼吸系统疾病');
    R.ok('A2 章节树含子章节「支气管哮喘」', tb.includes('支气管哮喘'), '未见 支气管哮喘');

    // 单字拆分检测：章节树区域内不应出现「整行只有 1 个汉字」的节点名
    const treeText = await page
      .locator('section')
      .filter({ has: page.locator('h3', { hasText: '章节目录' }) })
      .first()
      .innerText();
    const lines = treeText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const singleChar = lines.filter((s) => s.length === 1 && /[\u4e00-\u9fa5]/.test(s));
    R.ok('A2 章节树无单字拆分节点', singleChar.length === 0, `出现单字行: ${singleChar.slice(0, 10).join(',')}`);
    R.ok('A2 章节树节点名为完整章节名（含 慢性支气管炎和慢阻肺）', treeText.includes('慢性支气管炎和慢阻肺'), '未找到完整节点名');

    // ---------- A3 点击章节 → 练习设置页题量 ----------
    const nk = L.bankJson('neike.json');
    const expectRoot = nk.questions.filter((q) => (q.chapter || []).join(' / ').startsWith('呼吸系统疾病')).length;
    const rootRow = page.getByRole('button', { name: /呼吸系统疾病/ }).first();
    const rowText = (await rootRow.innerText()).replace(/\n/g, ' | ');
    R.info(`章节行文本: ${rowText}`);
    R.ok('A3 章节行显示题数徽标 = 期望题数', new RegExp(`\\b${expectRoot}\\b`).test(rowText), `期望 ${expectRoot}，实际行: ${rowText}`);
    await rootRow.click();
    await L.sleep(1200);
    const urlAfter = page.url();
    R.ok('A3 点击章节进入练习设置页', /#\/practice\/builtin-neike\?chapter=/.test(urlAfter), urlAfter);
    const tp = await L.waitText(page, /当前范围/, 15000);
    await L.shot(page, 'a03-practice-setup-chapter');
    const mCount = /当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' '));
    const uiCount = mCount ? Number(mCount[1]) : -1;
    R.eq('A3 练习设置页题量 = 章节题数', uiCount, expectRoot, `页面文本片段: ${tp.slice(0, 300).replace(/\n/g, ' ')}`);

    // ---------- A4 外科学（无题型数据） ----------
    await L.go(page, '/bank/builtin-waike', 1200);
    const tw = await L.waitText(page, /章节目录/, 20000);
    await L.shot(page, 'a04-waike-detail');
    R.ok(
      'A4 外科学详情页给出「没有题型标记」提示',
      /没有题型标记/.test(tw),
      tw.slice(0, 400).replace(/\n/g, ' | '),
    );

    await L.go(page, '/practice/builtin-waike', 1200);
    const twp = await L.waitText(page, /当前范围/, 15000);
    await L.shot(page, 'a05-waike-practice-setup');
    R.ok('A4 外科学练习设置页题型入口显示「无题型分类」', /无题型分类/.test(twp), twp.slice(0, 400).replace(/\n/g, ' | '));
    const typeCard = page.locator('button').filter({ hasText: '无题型分类' }).first();
    const disabled = await typeCard.isDisabled();
    R.ok('A4 「无题型分类」入口为禁用态（不可进入题型筛选）', disabled === true, `disabled=${disabled}`);
    // 模式弹层里「题型练习」应禁用
    await page.getByRole('button', { name: /^模式/ }).first().click();
    await L.sleep(500);
    const sheetText = await page.locator('[role="dialog"]').last().innerText();
    R.ok('A4 模式弹层说明题型练习不可用', /该题库没有题型分类，无法按题型练习/.test(sheetText), sheetText.slice(0, 300).replace(/\n/g, ' | '));
    await page.locator('[role="dialog"]').last().getByRole('button', { name: '关闭' }).click();
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
