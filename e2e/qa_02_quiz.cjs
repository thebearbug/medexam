/**
 * QA-02 / B 排序与答题
 * - 章节内题型顺序 A1→A2→A3→A4→B→X→J、未分类在末尾
 * - 提交正确 → 回答正确 + 正确项绿色对勾；提交错误 → 红色叉 + 正确答案 + 解析卡
 * - 单选只能选一个
 * - X 型多选漏选判错 / 全对判对（神经病学 第14章）
 * - 外科学简答题：文本域 + 查看参考答案 + 自评计入统计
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


function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, '')
    .trim();
}

function findQ(json, uiStem) {
  const target = stripHtml(uiStem);
  return json.questions.find((q) => {
    const s = stripHtml(q.stem);
    return s && (s === target || target.startsWith(s) || s.startsWith(target));
  });
}

/** 当前题题干（QuestionCard 题干节点：div.rich-text 中第一个） */
async function stemOf(page) {
  const t = await page.locator('main').innerText();
  return t;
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
    const letter = ((await opts.nth(i).locator('span.rounded-full').first().innerText()) || '').trim();
    out.push({ i, letter, st });
  }
  return out;
}

const LETTERS = 'ABCDEFGH';

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_02_quiz');
  const nk = L.bankJson('neike.json');
  const sj = L.bankJson('shenjing.json');
  const wk = L.bankJson('waike.json');

  try {
    // 清空旧会话，保证本脚本可重复运行（不动 progress / attempts）
    await L.go(page, '/');
    await L.clearSessions(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);

    // ================= B1 未分类在末尾（内科学 呼吸系统疾病/慢性支气管炎和慢阻肺）=================
    const ch1 = '呼吸系统疾病 / 慢性支气管炎和慢阻肺';
    await L.go(page, `/practice/builtin-neike?chapter=${encodeURIComponent(ch1)}&mode=seq`, 1000);
    let tp = await L.waitText(page, /当前范围/, 15000);
    await L.shot(page, 'b01-setup-manzufeixing');
    const mCount = /当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' '));
    R.eq('B1 慢阻肺章节范围题量', mCount && mCount[1], 114);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1500 });
    tp = await L.waitText(page, /第\s*1\s*\/\s*114\s*题/, 20000);
    R.ok('B1 进入答题页第 1 题', /第\s*1\s*\/\s*114\s*题/.test(tp), tp.slice(0, 200).replace(/\n/g, ' | '));
    const t1 = await L.currentType(page);
    R.eq('B1 第 1 题题型 = A1型题', t1, 'A1型题');

    const sample = [1, 2, 10, 16, 17, 40, 60, 90, 110, 112, 113, 114];
    const seen = [];
    for (const n of sample) {
      await L.jumpTo(page, n);
      seen.push({ n, type: await L.currentType(page) });
    }
    R.info('慢阻肺章节题型抽样: ' + seen.map((s) => `${s.n}:${s.type}`).join(' '));
    const order = ['A1型题', 'A2型题', 'A3型题', 'A4型题', 'B型题', 'X型题', '简答题'];
    const rankOf = (t) => (t === '未分类' ? 99 : order.indexOf(t));
    let mono = true;
    let lastRank = -1;
    for (const s of seen) {
      const r = rankOf(s.type);
      if (r < lastRank) mono = false;
      lastRank = r;
    }
    R.ok('B1 章节内题型顺序单调不回头（A1→A2→A3→B→未分类）', mono, seen.map((s) => `${s.n}:${s.type}`).join(' '));
    R.eq('B1 末题（第 114 题）= 未分类', seen[seen.length - 1].type, '未分类');
    await L.shot(page, 'b02-last-unclassified');

    // ================= B2 答题：单选只能选一个 / 正确 / 错误 / 解析 =================
    await L.jumpTo(page, 1);
    await L.sleep(300);
    // 单选互斥：先点 A 再点 B，应只有 B 选中
    let opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
    await opts.nth(0).click();
    await L.sleep(250);
    await opts.nth(1).click();
    await L.sleep(300);
    let sts = await optionStates(page);
    const selectedCount = sts.filter((s) => s.st === 'selected').length;
    R.eq('B2 单选题只能选中 1 项', selectedCount, 1);
    R.ok('B2 单选最后一次点击生效（B 选中）', sts[1].st === 'selected' && sts[0].st === 'idle', JSON.stringify(sts));

    // 用题干匹配 JSON 得到正确答案
    const pageText1 = await page.locator('main').innerText();
    const q1 = L.findQByPageText(nk, pageText1);
    R.ok('B2 能在内置数据中定位当前题', !!q1, pageText1.slice(0, 200).replace(/\n/g, ' | '));
    if (q1) {
      R.info(`当前题 no=${q1.no} type=${q1.type} answer=${q1.answer}`);
      // 先点错（如果不是正确项）
      const wrongIdx = LETTERS.indexOf(q1.answer[0]) === 0 ? 1 : 0;
      await opts.nth(wrongIdx).click();
      await L.sleep(250);
      await L.clickBtn(page, '提交答案', { wait: 900 });
      let t = await page.locator('main').innerText();
      R.ok('B2 错误提交 → 结果条「回答错误」', /回答错误/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
      R.ok('B2 错误提交 → 显示正确答案', new RegExp('正确答案：\\s*' + q1.answer).test(t.replace(/\n/g, '')), t.slice(0, 400).replace(/\n/g, ' | '));
      R.ok('B2 错误提交 → 显示解析卡「答案解析」', /答案解析/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
      sts = await optionStates(page);
      const correctOpt = sts.find((s) => s.letter === q1.answer[0]);
      R.ok('B2 正确项显示绿色（correct）', correctOpt && correctOpt.st === 'correct', JSON.stringify(sts));
      const wrongOpt = sts[wrongIdx];
      R.ok('B2 误选项显示红色（wrong）', wrongOpt && wrongOpt.st === 'wrong', JSON.stringify(sts));
      await L.shot(page, 'b03-wrong-feedback');

      // 正确提交：第 2 题
      await L.jumpTo(page, 2);
      await L.sleep(400);
      const pageText2 = await page.locator('main').innerText();
      const q2 = L.findQByPageText(nk, pageText2);
      R.ok('B2 第 2 题可定位', !!q2, pageText2.slice(0, 150));
      if (q2) {
        R.info(`第 2 题 no=${q2.no} type=${q2.type} answer=${q2.answer}`);
        opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
        const ansIdx = LETTERS.indexOf(q2.answer[0]);
        await opts.nth(ansIdx).click();
        await L.sleep(250);
        await L.clickBtn(page, '提交答案', { wait: 900 });
        const t = await page.locator('main').innerText();
        R.ok('B2 正确提交 → 结果条「回答正确」', /回答正确/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
        const st2 = await optionStates(page);
        const co = st2.find((s) => s.letter === q2.answer[0]);
        R.ok('B2 正确项显示绿色对勾', co && co.st === 'correct', JSON.stringify(st2));
        await L.shot(page, 'b04-correct-feedback');
      }
    }

    // ================= B3 题型顺序含 J（内科学 血液系统疾病/再生障碍性贫血）=================
    const ch2 = '血液系统疾病 / 再生障碍性贫血';
    await L.go(page, `/practice/builtin-neike?chapter=${encodeURIComponent(ch2)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1500 });
    tp = await L.waitText(page, /第\s*1\s*\/\s*61\s*题/, 20000);
    R.ok('B3 进入 61 题的章节练习', /第\s*1\s*\/\s*61\s*题/.test(tp), tp.slice(0, 200).replace(/\n/g, ' | '));
    const samples2 = [
      [1, 'A1型题'],
      [12, 'A1型题'],
      [13, 'A2型题'],
      [33, 'A2型题'],
      [34, 'A3型题'],
      [52, 'A3型题'],
      [53, 'B型题'],
      [55, 'B型题'],
      [56, '简答题'],
      [61, '简答题'],
    ];
    const bad = [];
    for (const [n, expect] of samples2) {
      await L.jumpTo(page, n);
      const got = await L.currentType(page);
      if (got !== expect) bad.push(`#${n} 期望${expect} 实际${got}`);
    }
    R.ok('B3 题型顺序 A1(1-12)→A2(13-33)→A3(34-52)→B(53-55)→J(56-61)', bad.length === 0, bad.join('; '));
    await L.shot(page, 'b05-type-order-j');

    // ================= B4 X 型多选（神经病学 第14章 2 题）=================
    await L.go(page, '/practice/builtin-shenjing?type=X&mode=seq', 1200);
    tp = await L.waitText(page, /当前范围/, 15000);
    const mx = /当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' '));
    R.eq('B4 神经病学 X 型题范围题量 = 2', mx && mx[1], 2);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1500 });
    tp = await L.waitText(page, /第\s*1\s*\/\s*2\s*题/, 20000);
    R.ok('B4 进入 X 型题第 1 题', /第\s*1\s*\/\s*2\s*题/.test(tp), tp.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('B4 页面标注多选', /多选/.test(tp), tp.slice(0, 300).replace(/\n/g, ' | '));
    // 第 1 题 answer=ABC：只选 A、B（漏选 C）
    opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
    await opts.nth(0).click();
    await L.sleep(200);
    await opts.nth(1).click();
    await L.sleep(250);
    sts = await optionStates(page);
    R.eq('B4 多选可同时选中 2 项', sts.filter((s) => s.st === 'selected').length, 2);
    await L.clickBtn(page, '提交答案', { wait: 900 });
    let t = await page.locator('main').innerText();
    R.ok('B4 X 型漏选判错', /回答错误/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
    R.ok('B4 漏选时显示正确答案 ABC', /正确答案：\s*ABC/.test(t.replace(/\n/g, ' ')), t.slice(0, 400).replace(/\n/g, ' | '));
    await L.shot(page, 'b06-x-partial-wrong');

    // 第 2 题 answer=ABCDE：全选
    await L.jumpTo(page, 2);
    await L.sleep(400);
    const x2 = sj.questions.find((q) => q.no === 'sh-14-X-002');
    R.ok('B4 第 2 题数据为 ABCDE', x2 && x2.answer === 'ABCDE', x2 && x2.answer);
    opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
    const nOpts = await opts.count();
    for (let i = 0; i < nOpts; i++) {
      await opts.nth(i).click();
      await L.sleep(120);
    }
    sts = await optionStates(page);
    R.eq('B4 第 2 题选中全部 5 项', sts.filter((s) => s.st === 'selected').length, 5);
    await L.clickBtn(page, '提交答案', { wait: 900 });
    t = await page.locator('main').innerText();
    R.ok('B4 X 型全对判对', /回答正确/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
    await L.shot(page, 'b07-x-all-correct');

    // ================= B5 外科学简答题（essay）=================
    const ch3 = '外科总论 / 绪论';
    await L.go(page, `/practice/builtin-waike?chapter=${encodeURIComponent(ch3)}&mode=seq`, 1200);
    tp = await L.waitText(page, /当前范围/, 15000);
    const mw = /当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' '));
    R.eq('B5 外科学「外科总论 / 绪论」范围题量', mw && mw[1], 37);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1500 });
    await L.waitText(page, /第\s*1\s*\/\s*37\s*题/, 20000);
    // 该章节第 34 题（索引 33）为简答题
    await L.jumpTo(page, 34);
    await L.sleep(500);
    t = await page.locator('main').innerText();
    R.ok('B5 第 34 题为简答题（含文本域与简答标识）', /简答/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
    const ta = page.locator('textarea');
    R.eq('B5 简答题渲染文本域', await ta.count(), 1);
    // 未写内容直接点「查看参考答案」应提示（Toast 渲染在 main 之外）
    await L.clickBtn(page, '查看参考答案', { wait: 500 });
    t = await L.bodyText(page);
    R.ok('B5 未作答时查看参考答案给出提示', /请先写下你的答案/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
    await ta.fill('严于术前、精于术中、勤于术后。');
    await L.sleep(700);
    await L.clickBtn(page, '查看参考答案', { wait: 800 });
    t = await page.locator('main').innerText();
    R.ok('B5 查看参考答案展开「参考答案」卡', /参考答案/.test(t) && /严于术前/.test(t), t.slice(0, 400).replace(/\n/g, ' | '));
    R.ok('B5 展开后出现自评按钮', /我答对了/.test(t) && /我答错了/.test(t), t.slice(0, 400).replace(/\n/g, ' | '));
    await L.shot(page, 'b08-essay-ref');
    await L.clickBtn(page, '我答对了', { wait: 1200 });
    t = await page.locator('main').innerText();
    R.ok('B5 自评「我答对了」→ 回答正确', /回答正确/.test(t), t.slice(0, 300).replace(/\n/g, ' | '));
    R.ok('B5 自评后提示按自评结果计入统计', /按自评结果计入统计/.test(t), t.slice(0, 400).replace(/\n/g, ' | '));
    await L.shot(page, 'b09-essay-selfrated');
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
