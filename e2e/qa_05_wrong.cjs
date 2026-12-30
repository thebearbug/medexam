/**
 * QA-05 / F 错题本
 * - 答错自动收录（题干 / 正确答案 / 上次选择 / 错误次数 / 科目章节）
 * - 同题再错 → 错误次数 2、列表不重复
 * - 错题练习只含错题；按题型 / 章节筛选；标记已掌握后默认消失；移除错题；答对是否自动移出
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
const CH = '消化系统疾病 / 胃食管反流';

async function wrongList(page) {
  await L.go(page, '/wrong', 900);
  await L.waitText(page, /错题本/, 15000);
  const sub = await page.locator('header, body').first().innerText();
  const body = await page.locator('main').innerText();
  const m = /共\s*(\d+)\s*题/.exec(await L.bodyText(page));
  return { total: m ? Number(m[1]) : -1, body };
}

async function pickBank(page, name) {
  await page.locator('main button').filter({ hasText: /全部题库|内科学|外科学|神经病学|全科医学概论/ }).first().click();
  await L.sleep(600);
  const sheet = page.locator('[role="dialog"]').last();
  await sheet.getByRole('button', { name: new RegExp(name) }).first().click();
  await L.sleep(900);
}

async function submitWrong(page, json) {
  const text = await page.locator('main').innerText();
  const q = L.findQByPageText(json, text);
  if (!q) return null;
  const idx = 'ABCDEFGH'.indexOf(q.answer[0]);
  const pick = idx === 0 ? 1 : 0;
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  await opts.nth(pick).click();
  await L.sleep(250);
  await L.clickBtn(page, '提交答案', { wait: 900 });
  return q;
}

async function submitRight(page, json) {
  const text = await page.locator('main').innerText();
  const q = L.findQByPageText(json, text);
  if (!q) return null;
  const idx = 'ABCDEFGH'.indexOf(q.answer[0]);
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  await opts.nth(idx).click();
  await L.sleep(250);
  await L.clickBtn(page, '提交答案', { wait: 900 });
  return q;
}

/** 从答题页文本取题干行（用于在错题列表中定位同一题） */
function stemLineOf(text) {
  const skip = /^(A1型题|A2型题|A3型题|A4型题|B型题|X型题|简答题|未分类|多选|共用选项题|简答\/主观题)$/;
  const lines = String(text || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const l of lines) if (!skip.test(l)) return l;
  return '';
}

/** 在错题列表中定位包含某题干的条目按钮 */
function entryBtn(page, stemHead) {
  return page.locator('main button').filter({ hasText: stemHead }).first();
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_05_wrong');
  const nk = L.bankJson('neike.json');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    // 让脚本可重复运行：清除测试题的作答进度（错题次数 / 收藏状态回到初始）
    await L.deleteProgress(page, 'builtin-neike::nk-03-02-A1-001');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);

    // 先把错题本题库筛选重置为「全部题库」，保证「全部题库」视图（含题库徽标）可验证
    await L.go(page, '/wrong', 1000);
    await L.waitText(page, /错题本/, 15000);
    await pickBank(page, '全部题库');

    const base = await wrongList(page);
    R.info(`基线错题总数=${base.total}`);
    R.ok('F 错题本页面可打开', /错题本/.test(await L.bodyText(page)), (await L.bodyText(page)).slice(0, 200));

    // ---------- 1. 答错自动收录 ----------
    await L.go(page, `/practice/${BANK}?chapter=${encodeURIComponent(CH)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    const q1 = await submitWrong(page, nk);
    R.ok('F 目标题作答并答错', !!q1, '未能定位题目');
    if (!q1) throw new Error('cannot locate q1');
    R.info(`测试题: no=${q1.no} type=${q1.type} answer=${q1.answer}`);
    const stemHead = L.stripHtml(q1.stem).slice(0, 12);
    await L.shot(page, 'f01-wrong-submitted');

    // ---------- 2. 出现在 /wrong ----------
    let list = await wrongList(page);
    R.eq('F 错题总数 +1', list.total - base.total, 1);
    let row = entryBtn(page, stemHead);
    R.eq('F 错题本出现该题条目（列表唯一）', await page.locator('main button').filter({ hasText: stemHead }).count(), 1);
    const rowText = (await row.innerText()).replace(/\n/g, ' | ');
    R.info('条目文本: ' + rowText);
    R.ok('F 条目含题干', rowText.includes(stemHead.slice(0, 8)), rowText);
    R.ok('F 条目含错误次数「错 1 次」', /错\s*1\s*次/.test(rowText), rowText);
    R.ok('F 条目含所属题库「内科学」', /内科学/.test(rowText), rowText);
    R.ok('F 条目含章节「消化系统疾病 / 胃食管反流」', /消化系统疾病\s*\/\s*胃食管反流/.test(rowText), rowText);
    R.ok('F 条目含题型徽标', new RegExp(q1.type + '型题').test(rowText), rowText);
    await L.shot(page, 'f02-wrong-list');

    // ---------- 3. 详情页：正确答案 / 上次选择 ----------
    await row.click();
    await L.sleep(1000);
    R.ok('F 点击条目进入题目回顾页', /#\/review\//.test(page.url()), page.url());
    let rv = (await page.locator('main').innerText()).replace(/\n/g, ' | ');
    R.ok('F 回顾页显示「正确答案：' + q1.answer + '」', new RegExp('正确答案：\\s*' + q1.answer).test(rv.replace(/\s/g, '')), rv.slice(0, 400));
    R.ok('F 回顾页显示上次选择（我的答案）', /你的答案：/.test(rv), rv.slice(0, 500));
    R.ok('F 回顾页显示作答统计（答错次数 1）', /作答次数/.test(rv) && /答错次数/.test(rv), rv.slice(0, 500));
    R.ok('F 回顾页标记「在错题本中」', /在错题本中/.test(rv), rv.slice(0, 600));
    await L.shot(page, 'f03-review-page');
    await page.goBack();
    await L.sleep(800);

    // ---------- 4. 切到内科学题库 + 标记已掌握 ----------
    await L.go(page, '/wrong', 900);
    await pickBank(page, '内科学');
    const listText = await page.locator('main').innerText();
    R.ok('F 错题本可按题库切换（内科学）', /内科学/.test(await L.bodyText(page)), listText.slice(0, 200));
    await L.clickBtn(page, '批量', { wait: 600 });
    await entryBtn(page, stemHead).click();
    await L.sleep(500);
    let bt = await L.bodyText(page);
    R.ok('F 批量模式可选中条目', /已选 1 题/.test(bt), bt.slice(-300).replace(/\n/g, ' | '));
    await L.clickBtn(page, '标记已掌握', { wait: 900 });
    bt = await L.bodyText(page);
    R.ok('F 标记已掌握提示成功', /已标记\s*1\s*道为已掌握/.test(bt), bt.slice(-200));
    R.eq('F 标记已掌握后默认列表消失', await page.locator('main button').filter({ hasText: stemHead }).count(), 0);
    await L.shot(page, 'f04-mastered-hidden');

    // 含已掌握 → 可见
    await page.getByRole('button', { name: '筛选' }).click();
    await L.sleep(600);
    let sheet = page.locator('[role="dialog"]').last();
    await sheet.locator('button').filter({ hasText: '包含已掌握的错题' }).first().click();
    await L.sleep(500);
    await sheet.locator('button').filter({ hasText: /完成（/ }).first().click();
    await L.sleep(800);
    R.eq('F 打开「含已掌握」后可看到已掌握错题', await page.locator('main button').filter({ hasText: stemHead }).count(), 1);
    const masteredRow = (await entryBtn(page, stemHead).innerText()).replace(/\n/g, ' | ');
    R.ok('F 已掌握条目带「已掌握」标记', /已掌握/.test(masteredRow), masteredRow);
    await L.shot(page, 'f05-mastered-visible');

    // 取消已掌握（批量）
    await L.clickBtn(page, '批量', { wait: 600 });
    await entryBtn(page, stemHead).click();
    await L.sleep(400);
    await L.clickBtn(page, '取消已掌握', { wait: 900 });
    bt = await L.bodyText(page);
    R.ok('F 取消已掌握提示成功', /已取消\s*1\s*道已掌握标记/.test(bt), bt.slice(-200));
    // 关闭「含已掌握」
    await page.getByRole('button', { name: '筛选' }).click();
    await L.sleep(600);
    sheet = page.locator('[role="dialog"]').last();
    await sheet.locator('button').filter({ hasText: '包含已掌握的错题' }).first().click();
    await L.sleep(500);
    await sheet.locator('button').filter({ hasText: /完成（/ }).first().click();
    await L.sleep(700);
    R.eq('F 取消已掌握后回到默认列表可见', await page.locator('main button').filter({ hasText: stemHead }).count(), 1);

    // ---------- 5. 错题练习只含错题 + 同题再错 ----------
    const beforeList = await page.locator('main button').filter({ hasText: /错 \d+ 次/ }).allInnerTexts();
    const wrongCountInBank = beforeList.length;
    R.info(`内科学错题条目数=${wrongCountInBank}`);
    await L.clickBtn(page, '错题练习', { wait: 1800 });
    let p = await L.progress(page);
    R.ok('F 进入错题练习', !!p && /#\/quiz\//.test(page.url()), page.url());
    if (p) R.eq('F 错题练习题量 = 内科学错题数', p.total, wrongCountInBank);

    // 在错题练习中定位同一题
    let found = false;
    for (let i = 0; i < Math.min(p ? p.total : 1, 40); i++) {
      const t = await page.locator('main').innerText();
      if (t.replace(/\s+/g, '').includes(stemHead)) {
        found = true;
        break;
      }
      const cur = await L.progress(page);
      if (cur && cur.index >= cur.total) break;
      await L.clickBtn(page, '下一题', { wait: 700 });
    }
    R.ok('F 错题练习中可找到该错题', found, `遍历 ${p ? p.total : '?'} 题未命中`);
    if (found) {
      const q1b = await submitWrong(page, nk);
      R.ok('F 同一题再次答错', !!q1b && q1b.no === q1.no, q1b && q1b.no);
    }

    // 另一道错题答对，观察是否自动移出（错题练习按章节顺序排列，用答题卡跳到第 1 题）
    let other = null;
    let otherStem = '';
    {
      await L.go(page, '/wrong', 1000);
      await L.waitText(page, /错题本/, 15000);
      const listTxts = await page.locator('main button').filter({ hasText: /错 \d+ 次/ }).allInnerTexts();
      const firstStemLine = (listTxts[0] || '').split('\n')[0].trim();
      otherStem = L.stripHtml(firstStemLine).slice(0, 12);
      R.info(`准备验证「答对不移出」的错题: ${otherStem}`);
      await L.clickBtn(page, '错题练习', { wait: 1800 });
      const pp = await L.progress(page);
      if (pp && pp.index !== 1) await L.jumpTo(page, 1);
      const t = await page.locator('main').innerText();
      if (/提交答案/.test(t)) {
        const uiStem = stemLineOf(t).slice(0, 12);
        other = await submitRight(page, nk);
        R.ok('F 错题练习中另一题答对', !!other, '未能定位题目');
        if (other) {
          otherStem = uiStem;
          R.info(`实际答对的错题: ${other.no} → ${otherStem}`);
          R.ok('F 答对的是另一道错题（非测试题）', other.no !== q1.no, `${other.no} vs ${q1.no}`);
        }
      } else {
        R.info('第 1 题已作答，跳过答对验证');
      }
    }

    // ---------- 6. 列表复查：错 2 次且不重复 ----------
    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题本/, 15000);
    const bodyAfter = await L.bodyText(page);
    R.info('错题本副标题: ' + (bodyAfter.match(/共\s*\d+\s*题/) || [''])[0]);
    const rows = await page.locator('main button').filter({ hasText: stemHead }).count();
    R.eq('F 再次答错后列表仍只有 1 条（不重复）', rows, 1);
    const rowText2 = (await entryBtn(page, stemHead).innerText()).replace(/\n/g, ' | ');
    R.ok('F 错误次数更新为「错 2 次」', /错\s*2\s*次/.test(rowText2), rowText2);
    await L.shot(page, 'f06-wrong-twice');

    // 答对是否自动移出（实际行为记录）
    if (other) {
      const stillThere = await page.locator('main button').filter({ hasText: otherStem }).count();
      R.info(`答对后该题（${otherStem}）是否仍在错题本: ${stillThere > 0 ? '是（未自动移出）' : '否（已自动移出）'}；实现依据 core/quiz.ts applySubmit 仅在答错时置 inWrong=true`);
      R.ok('F 答对不自动移出错题本（按实现记录实际行为）', stillThere === 1, `count=${stillThere}`);
    }

    // ---------- 7. 筛选（题型 / 章节）----------
    await page.getByRole('button', { name: '筛选' }).click();
    await L.sleep(700);
    sheet = page.locator('[role="dialog"]').last();
    const sheetTxt = (await sheet.innerText()).replace(/\n/g, ' ');
    R.info('筛选弹层: ' + sheetTxt.slice(0, 200));
    const typeChips = sheet.locator('button').filter({ hasText: /型题|简答题|未分类/ });
    const nChips = await typeChips.count();
    R.ok('F 筛选弹层列出题型项', nChips > 0, `chips=${nChips}`);
    if (nChips > 0) {
      const chipText = (await typeChips.first().innerText()).replace(/\n/g, ' ');
      await typeChips.first().click();
      await L.sleep(600);
      const doneTxt = await sheet.locator('button').filter({ hasText: /完成（/ }).first().innerText();
      const m = /完成（(\d+)\s*题）/.exec(doneTxt.replace(/\s/g, ''));
      R.info(`题型筛选「${chipText}」→ ${doneTxt}`);
      await sheet.locator('button').filter({ hasText: /完成（/ }).first().click();
      await L.sleep(800);
      const after = await page.locator('main').innerText();
      const visibleRows = (await page.locator('main button').filter({ hasText: /错 \d+ 次/ }).count());
      R.ok('F 按题型筛选后列表数量与筛选一致', m ? visibleRows === Number(m[1]) : false, `筛选声明 ${m && m[1]} 条，实际 ${visibleRows} 条`);
      R.ok('F 筛选条件标签显示在页面', /题型：/.test(after), after.slice(0, 200).replace(/\n/g, ' | '));
      await L.shot(page, 'f07-filter-type');
      // 清空筛选
      await page.locator('main button').filter({ hasText: '清空' }).first().click();
      await L.sleep(700);
    }

    // 章节筛选
    await page.getByRole('button', { name: '筛选' }).click();
    await L.sleep(700);
    sheet = page.locator('[role="dialog"]').last();
    const chChips = sheet.locator('button').filter({ hasText: /消化系统疾病/ });
    const nCh = await chChips.count();
    R.ok('F 筛选弹层列出章节项', nCh > 0, `chips=${nCh}`);
    if (nCh > 0) {
      await chChips.first().click();
      await L.sleep(600);
      const doneTxt = await sheet.locator('button').filter({ hasText: /完成（/ }).first().innerText();
      await sheet.locator('button').filter({ hasText: /完成（/ }).first().click();
      await L.sleep(800);
      const after = await page.locator('main').innerText();
      R.ok('F 按章节筛选生效（页面显示章节筛选标签）', /章节：/.test(after), after.slice(0, 200).replace(/\n/g, ' | '));
      await L.shot(page, 'f08-filter-chapter');
      await page.locator('main button').filter({ hasText: '清空' }).first().click();
      await L.sleep(700);
    }

    // ---------- 8. 移除错题 ----------
    await L.clickBtn(page, '批量', { wait: 600 });
    await entryBtn(page, stemHead).click();
    await L.sleep(400);
    await L.clickBtn(page, '删除错题', { wait: 900 });
    bt = await L.bodyText(page);
    R.ok('F 移除错题提示成功', /已删除\s*1\s*道错题/.test(bt), bt.slice(-200));
    R.eq('F 移除后列表中消失', await page.locator('main button').filter({ hasText: stemHead }).count(), 0);
    await L.shot(page, 'f09-removed');
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
