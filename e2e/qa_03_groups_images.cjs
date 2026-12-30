/**
 * QA-03 / C 题组渲染 + D 图片题
 * - 内科学 B 型题（type=B 第 1 题）：共用选项题标识 / 共用选项卡片
 * - 内科学 A3 题（type=A3 第 1 题）：共用病例材料卡 materialText，连续同组题材料一致
 * - 图片题：外科学 wk-01-05-044（wk1.png，解析内）、神经病学 sh-01-A1-044（sj4.png，解析内）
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


async function optionTexts(page) {
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  const n = await opts.count();
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (await opts.nth(i).innerText()).replace(/\n/g, ' ');
    out.push(t.replace(/^[A-H]\s*/, '').trim());
  }
  return out;
}

/** 病例材料卡正文：main 文本中「病例材料」标签到题型徽标之间的内容 */
async function materialCard(page) {
  const t = (await page.locator('main').innerText()).replace(/\n+/g, ' ');
  const i = t.indexOf('病例材料');
  if (i < 0) return '';
  const rest = t.slice(i + '病例材料'.length);
  const j = rest.indexOf('A3型题');
  return rest.slice(0, j > 0 ? j : 300).trim();
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_03_groups_images');
  const nk = L.bankJson('neike.json');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);

    // ================= C1 B 型题 =================
    await L.go(page, '/practice/builtin-neike?type=B&mode=seq', 1200);
    let tp = await L.waitText(page, /当前范围/, 15000);
    R.info('B 型题范围: ' + (/当前范围\s*(\d+)\s*题/.exec(tp.replace(/\n/g, ' ')) || [])[1]);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    tp = await L.waitText(page, /第\s*1\s*\//, 20000);
    const body1 = await page.locator('main').innerText();
    R.ok('C1 B 型题第 1 题带「共用选项题」标识', /共用选项题/.test(body1), body1.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('C1 B 型题第 1 题题型徽标为 B型题', /B型题/.test(body1), body1.slice(0, 120).replace(/\n/g, ' | '));
    const hasSharedCard = /共用选项（本组题目共用，不可点击）/.test(body1);
    R.info(`C1 共用选项卡片是否渲染 = ${hasSharedCard}（内科学 B 型题 options 与 sharedOptions 完全一致，QuestionCard.tsx:50-54 去重后不重复渲染）`);
    const opts1 = await optionTexts(page);
    R.eq('C1 B 型题第 1 题渲染 5 个可点击选项', opts1.length, 5);
    await L.shot(page, 'c01-b-type');

    // 连续同组题：材料/选项一致
    const q1 = L.findQByPageText(nk, body1);
    await L.clickBtn(page, '下一题', { wait: 800 });
    const body2 = await page.locator('main').innerText();
    const q2 = L.findQByPageText(nk, body2);
    R.ok('C1 第 1、2 题均可在数据中定位', !!q1 && !!q2, `${q1 && q1.no} / ${q2 && q2.no}`);
    if (q1 && q2) {
      const sameGroup = q1.materialId && q1.materialId === q2.materialId;
      R.info(`C1 第1题 ${q1.no}(mat=${q1.materialId}) / 第2题 ${q2.no}(mat=${q2.materialId}) 同组=${!!sameGroup}`);
      if (sameGroup) {
        const opts2 = await optionTexts(page);
        R.ok('C1 同组 B 型题连续出现且共用同一套选项', JSON.stringify(opts1) === JSON.stringify(opts2), `opts1=${opts1.length} opts2=${opts2.length}`);
      }
    }

    // ================= C2 A3 题（共用病例材料）=================
    await L.go(page, '/practice/builtin-neike?type=A3&mode=seq', 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    let mainText = await page.locator('main').innerText();
    R.ok('C2 A3 第 1 题渲染「病例材料」卡', /病例材料/.test(mainText), mainText.slice(0, 200).replace(/\n/g, ' | '));
    R.ok('C2 A3 第 1 题题型徽标为 A3型题', /A3型题/.test(mainText), mainText.slice(0, 120).replace(/\n/g, ' | '));
    const mat1 = await materialCard(page);
    R.ok('C2 病例材料卡含正文（非空）', mat1.length > 20, mat1.slice(0, 120));
    // 材料卡应在题干之前
    const idxMat = mainText.indexOf('病例材料');
    const q1a3 = L.findQByPageText(nk, mainText);
    const stemHead = q1a3 ? L.stripHtml(q1a3.stem).slice(0, 8) : '';
    const flat = mainText.replace(/\n+/g, ' ').replace(/\s+/g, '');
    const idxStem = stemHead ? flat.indexOf(stemHead) : -1;
    R.ok('C2 材料卡位于题干之前（与题干区分）', idxMat >= 0 && idxStem > 0 && flat.indexOf('病例材料') < idxStem, `idxMat=${idxMat} idxStem=${idxStem} stemHead=${stemHead}`);
    await L.shot(page, 'c02-a3-material');

    // 连续同组题材料一致
    await L.clickBtn(page, '下一题', { wait: 800 });
    const mat2 = await materialCard(page);
    const mainText2 = await page.locator('main').innerText();
    R.ok('C2 第 2 题同样显示病例材料', mat2.length > 20, mainText2.slice(0, 150).replace(/\n/g, ' | '));
    R.eq('C2 连续同组题材料文本一致', mat2, mat1);
    await L.clickBtn(page, '下一题', { wait: 800 });
    const mat3 = await materialCard(page);
    R.eq('C2 第 3 题材料文本一致', mat3, mat1);

    // ================= D 图片题 =================
    // D1 外科学 外科总论/外科休克 第 44 题（wk-01-05-044，解析内含 wk1.png）
    const chW = '外科总论 / 外科休克';
    await L.go(page, `/practice/builtin-waike?chapter=${encodeURIComponent(chW)}&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    await L.jumpTo(page, 44);
    await L.sleep(500);
    let t = await page.locator('main').innerText();
    R.ok('D1 定位到外科学图片题（题干含「休克代偿期」）', /休克代偿期/.test(t), t.slice(0, 200).replace(/\n/g, ' | '));
    // 提交正确答案 A 触发解析
    const optsW = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
    await optsW.nth(0).click();
    await L.sleep(250);
    await L.clickBtn(page, '提交答案', { wait: 1200 });
    t = await page.locator('main').innerText();
    R.ok('D1 图片题提交后展开解析', /答案解析/.test(t), t.slice(0, 200).replace(/\n/g, ' | '));
    const imgs = page.locator('main img');
    const nImg = await imgs.count();
    R.ok('D1 解析中出现 <img>', nImg > 0, `img count=${nImg}`);
    let loaded = false;
    let info = '';
    for (let i = 0; i < nImg; i++) {
      const s = await imgs.nth(i).evaluate((el) => ({ src: el.getAttribute('src'), nw: el.naturalWidth, nh: el.naturalHeight }));
      info += ` [${s.src} ${s.nw}x${s.nh}]`;
      if (s.nw > 0) loaded = true;
    }
    R.ok('D1 图片实际加载成功（naturalWidth>0）', loaded, info);
    R.info('D1 img: ' + info);
    await L.shot(page, 'd01-waike-image');

    // D2 神经病学 sh-01-A1-044（解析内含 sj4.png）
    await L.go(page, '/practice/builtin-shenjing?type=A1&mode=seq', 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\//, 20000);
    await L.jumpTo(page, 44);
    await L.sleep(500);
    t = await page.locator('main').innerText();
    R.ok('D2 定位到神经病学第 44 题（肱三头肌反射中枢）', /肱三头肌反射中枢/.test(t), t.slice(0, 200).replace(/\n/g, ' | '));
    const optsS = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
    await optsS.nth(3).click(); // 正确答案 D
    await L.sleep(250);
    await L.clickBtn(page, '提交答案', { wait: 1200 });
    const imgs2 = page.locator('main img');
    const nImg2 = await imgs2.count();
    let loaded2 = false;
    let info2 = '';
    for (let i = 0; i < nImg2; i++) {
      const s = await imgs2.nth(i).evaluate((el) => ({ src: el.getAttribute('src'), nw: el.naturalWidth }));
      info2 += ` [${s.src} ${s.nw}]`;
      if (s.nw > 0) loaded2 = true;
    }
    R.ok('D2 神经病学图片加载成功（naturalWidth>0）', loaded2, `img=${nImg2}${info2}`);
    R.info('D2 img: ' + info2);
    await L.shot(page, 'd02-shenjing-image');
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
