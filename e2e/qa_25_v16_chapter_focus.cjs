/**
 * QA v1.6 / qa_25_v16_chapter_focus.cjs —— 变更 B：章节定位 + 折叠一次生效（PRD v1.6 验收 46–51）+ 题库详情回归
 *
 * 口径来源：docs/PRD-v1.6-做题记录全局同步与章节定位.md §3 FR-B、§6 验收 46–51 / 57 / 58，
 *           以及 team-lead 下发的「v1.6 最终口径」FR-B 段。
 *
 * 断言编号 V16B-x.y（每条均可读；PASS/FAIL 由 qa_lib.recorder 输出）。
 *
 * 数据：全程真实 UI 流程（进入题库详情 / 设置页章节弹层 / 点箭头 / 点章节选中 / 开始练习答 1 题）；
 *       无任何直接写库（仅 deleteDatabase 清库做冷启动）。
 *
 * ⚠️ 数据事实（public/banks/waike.json 静态统计，本脚本常量）：
 *   - builtin-waike（外科学，8000 题）章节只有 **2 级**（顶层 8 个、子章节 71 个，合计 79 行）；
 *     全站 4 个内置题库最深均为 2 级 → PRD 验收 47 的「3 级章节」在本轮数据下不可构造，
 *     本脚本用 2 级完整路径 `神经外科疾病 / 颅脑损伤`（PRD 47 示例原句）等价验证：
 *     祖先链（顶层）展开 + 该行 data-chapter-anchor + 滚入弹层可视范围。
 *
 * 独立 profile：e2e/.qa-v16-chapter（可用 QA_PROFILE 覆盖）；脚本开头 deleteDatabase 清库，可重复运行。
 * 运行：node e2e/qa_25_v16_chapter_focus.cjs > e2e/.qa-v16-chapter.log
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v16-chapter');

const H = require('./qa_v16_lib.cjs');
const {
  L,
  sleep,
  enc,
  injectProbes,
  resetOriginData,
  dialogCount,
  closeSheet,
  clickBottom,
  curQuiz,
  toBank,
  toSetup,
  startPrimary,
  answerCurrent,
  chapterRows,
  sheetRows,
  clickArrow,
  clickRowName,
  focusGeometry,
  waitChapterRows,
  chaptersCardValue,
  openChapterSheet,
  clickSheetDone,
  sheetScroll,
  sheetRow,
} = H;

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


const BANK = 'builtin-waike'; // 外科学：2 级章节（8 顶层 + 71 子 = 79 行）
const TOP_NS = '神经外科疾病'; // 顶层（823 题，5 个子章节）
const CH_SUB = '神经外科疾病 / 颅脑损伤'; // 2 级（199 题）—— PRD 验收 47 示例
const TOP_GK = '骨科疾病'; // 顶层（1062 题，15 个子章节）
const CH_GK = '骨科疾病 / 骨肿瘤'; // 2 级（71 题）多选第 2 个章节
const TOP_COUNT = 8;
const SUB_COUNT = 71;
const ROW_ALL = TOP_COUNT + SUB_COUNT; // 79
const CHILDREN_OF_NS = 5;

const shot = async (page, name) => {
  await sleep(280);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v16-${name}.png`) });
};

/** 当前最上层弹层的纯文本（判定文案/选中集合） */
const sheetText = (page) =>
  page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    return d ? (d.innerText || '').replace(/\s+/g, ' ').trim() : '';
  });

/** 当前 hash */
const hash = (page) => page.evaluate(() => location.hash);

/** 行容器 / 行的基本 DOM 状态（只读） */
async function domInfo(page, key) {
  return page.evaluate((k) => {
    const row = [...document.querySelectorAll('[data-chapter-key]')].find((r) => r.getAttribute('data-chapter-key') === k);
    if (!row) return { found: false };
    const line = row.firstElementChild;
    const r = line.getBoundingClientRect();
    return {
      found: true,
      expanded: row.getAttribute('data-chapter-expanded'),
      anchor: row.getAttribute('data-chapter-anchor'),
      left: +r.left.toFixed(1),
      top: +r.top.toFixed(1),
      text: (line.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    };
  }, key);
}

/** 树内缩进 / 竖线 / 横向溢出（验收 51 样式不变） */
async function treeStyleInfo(page, parentKey) {
  return page.evaluate((pk) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const rows = [...d.querySelectorAll('[data-chapter-key]')];
    const pRow = rows.find((r) => r.getAttribute('data-chapter-key') === pk);
    const cRow = rows.find((r) => String(r.getAttribute('data-chapter-key') || '').startsWith(`${pk} / `));
    if (!pRow || !cRow) return { open: true, pair: false };
    const pLeft = pRow.firstElementChild.getBoundingClientRect().left;
    const cLeft = cRow.firstElementChild.getBoundingClientRect().left;
    const branch = cRow.parentElement; // 子节点容器（ml-3 border-l）
    const bs = branch ? getComputedStyle(branch) : null;
    const sc = [...d.querySelectorAll('div')].find((e) => {
      const oy = getComputedStyle(e).overflowY;
      return (oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 1;
    }) || d;
    return {
      open: true,
      pair: true,
      indentDelta: +(cLeft - pLeft).toFixed(1),
      branchBorderLeft: bs ? bs.borderLeftWidth : null,
      sheetScrollW: sc.scrollWidth,
      sheetClientW: sc.clientWidth,
      pageScrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      hasCountBadge: [...pRow.firstElementChild.querySelectorAll('span')].some((s) =>
        /^\d+$/.test((s.textContent || '').trim()),
      ),
    };
  }, parentKey);
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_25_v16_chapter_focus');

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/', 1500);
  await L.waitText(page, /今日已答/, 90000);
  const distInfo = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')));
  R.info(`被测 dist 脚本：${JSON.stringify(distInfo)}`);

  /* ================================================================ */
  /* S0 题库详情（干净库）：默认全折叠只显示顶层 + 折叠一次生效（验收 46/50） */
  /* ================================================================ */
  await R.section('S0 题库详情（干净库）', async () => {
    await toBank(page, BANK);
    const n = await waitChapterRows(page, TOP_COUNT, 25000);
    R.info(`题库详情章节行数（等待后）：${n}`);

    const rows0 = await chapterRows(page);
    const topRows = rows0.filter((r) => !String(r.key).includes(' / '));
    const subRows = rows0.filter((r) => String(r.key).includes(' / '));
    R.ok(
      'V16B-0.0 验收50 干净库进入题库详情：章节目录默认全折叠，只渲染 8 个顶层行（无任何子章节行）',
      rows0.length === TOP_COUNT && topRows.length === TOP_COUNT && subRows.length === 0,
      JSON.stringify({ total: rows0.length, tops: topRows.length, subs: subRows.length }),
    );
    R.ok(
      'V16B-0.1 v1.6 钩子：顶层行容器均带 data-chapter-expanded="false"（且都有折叠箭头）',
      topRows.length === TOP_COUNT && topRows.every((r) => r.expanded === false && r.hasArrow === true),
      JSON.stringify(topRows.slice(0, 3).map((r) => [r.key, r.expanded, r.arrowLabel])),
    );
    const g0 = await page.evaluate(() => ({
      anchors: document.querySelectorAll('[data-chapter-anchor="true"]').length,
      scrollY: Math.round(window.scrollY),
      hasHeading: /章节目录/.test(document.body.innerText || ''),
      hasBankName: /外科学/.test(document.body.innerText || ''),
    }));
    R.ok(
      'V16B-0.2 验收50 无 data-chapter-anchor（未定位）、页面 scrollY === 0、概览卡与「章节目录」标题在屏',
      g0.anchors === 0 && g0.scrollY === 0 && g0.hasHeading === true && g0.hasBankName === true,
      JSON.stringify(g0),
    );

    const hBefore = await hash(page);
    const rExp = await clickArrow(page, TOP_NS, { want: '展开' });
    const rows1 = await chapterRows(page);
    const rowNS = rows1.find((r) => r.key === TOP_NS);
    const rowSub = rows1.find((r) => r.key === CH_SUB);
    R.ok(
      'V16B-0.3 验收46/50 题库详情（默认折叠）点顶层箭头**一次**即展开：data-chapter-expanded="true"，子章节行出现（8 → 8+5 行）',
      rExp.ok === true &&
        !!rowNS &&
        rowNS.expanded === true &&
        rows1.length === TOP_COUNT + CHILDREN_OF_NS &&
        !!rowSub &&
        rowSub.hasArrow === false,
      JSON.stringify({ rows: rows1.length, ns: rowNS && rowNS.expanded, sub: rowSub && { hasArrow: rowSub.hasArrow, expanded: rowSub.expanded } }),
    );
    R.ok(
      'V16B-0.4 验收46 点箭头不跳转（hash 仍为题库详情）、不滚动页面（scrollY 仍 0）、无弹层',
      (await hash(page)) === hBefore &&
        /^#\/bank\//.test(hBefore) &&
        (await dialogCount(page)) === 0 &&
        (await page.evaluate(() => Math.round(window.scrollY))) === 0,
      JSON.stringify({ before: hBefore, after: await hash(page), dlg: await dialogCount(page) }),
    );

    const rCol = await clickArrow(page, TOP_NS, { want: '收起' });
    const rows2 = await chapterRows(page);
    const rowNS2 = rows2.find((r) => r.key === TOP_NS);
    R.ok(
      'V16B-0.5 验收46/50 再点一次即收起（一次生效）：回到 8 行、子章节行消失、data-chapter-expanded="false"',
      rCol.ok === true && rows2.length === TOP_COUNT && !!rowNS2 && rowNS2.expanded === false && !rows2.some((r) => r.key === CH_SUB),
      JSON.stringify({ rows: rows2.length, ns: rowNS2 && rowNS2.expanded }),
    );
    await shot(page, '10-bankdetail-collapsed');
  });

  /* ================================================================ */
  /* S1 设置页弹层（未选章节 + 无最近会话）：默认只展开顶层、无 anchor、不滚动（验收 48 后半） */
  /* ================================================================ */
  await R.section('S1 设置页弹层（无已选 / 无最近会话）', async () => {
    await toSetup(page, BANK);
    const cardVal = await chaptersCardValue(page);
    const op = await openChapterSheet(page);
    await waitChapterRows(page, ROW_ALL, 25000);
    const sc = await sheetScroll(page);
    const rows = await sheetRows(page);
    const tops = rows.filter((r) => !String(r.key).includes(' / '));
    const subs = rows.filter((r) => String(r.key).includes(' / '));

    R.ok(
      'V16B-1.0 设置页「章节」卡片值为「全部章节」；点开弹层标题 = 选择章节（可多选），章节树完整渲染（8 顶层 + 71 子 = 79 行）',
      cardVal === '全部章节' && op.ok === true && op.title === '选择章节（可多选）' && rows.length === ROW_ALL,
      JSON.stringify({ cardVal, title: op.title, rows: rows.length }),
    );
    R.ok(
      'V16B-1.1 验收48 设置页弹层顶层默认展开：所有顶层行 data-chapter-expanded="true"，子行（叶子）为 "false" 且无箭头',
      tops.length === TOP_COUNT && tops.every((r) => r.expanded === true) && subs.length === SUB_COUNT && subs.every((r) => r.expanded === false && r.hasArrow === false),
      JSON.stringify({ tops: tops.length, expandedTops: tops.filter((r) => r.expanded === true).length, subs: subs.length }),
    );
    R.ok(
      'V16B-1.2 验收48 两者皆无（新库）→ 无 data-chapter-anchor、未滚动（scrollTop === 0）',
      sc.open === true && sc.anchorKeys.length === 0 && sc.scrollTop === 0 && sc.subRowCount === SUB_COUNT,
      JSON.stringify({ anchors: sc.anchorKeys, scrollTop: sc.scrollTop, maxScroll: sc.maxScroll, rows: sc.rowCount }),
    );
    await shot(page, '11-setup-sheet-default');

    /* 验收 46：设置页弹层（顶层默认展开）点顶层箭头**一次**即收起 */
    const hBefore = await hash(page);
    const r1 = await clickArrow(page, TOP_NS, { want: '收起' });
    const sc1 = await sheetScroll(page);
    const rowNS = await sheetRow(page, TOP_NS);
    R.ok(
      'V16B-1.3 验收46 设置页弹层（顶层默认展开）点顶层箭头**一次**即收起：expanded="false"、子行消失（79 → 74 行）',
      r1.ok === true && !!rowNS && rowNS.expanded === false && sc1.rowCount === ROW_ALL - CHILDREN_OF_NS && (await sheetRow(page, CH_SUB)) === null,
      JSON.stringify({ rows: sc1.rowCount, ns: rowNS && rowNS.expanded, sub: await sheetRow(page, CH_SUB) }),
    );
    const txt1 = await sheetText(page);
    R.ok(
      'V16B-1.4 验收46 点箭头不跳转（hash 不变、弹层仍在）、不改选中集合（「当前：全部章节」、章节卡片仍「全部章节」）',
      (await hash(page)) === hBefore && (await dialogCount(page)) === 1 && /当前：全部章节/.test(txt1) && (await chaptersCardValue(page)) === '全部章节',
      JSON.stringify({ hash: await hash(page), cur: /当前：全部章节/.test(txt1), card: await chaptersCardValue(page) }),
    );

    const r2 = await clickArrow(page, TOP_NS, { want: '展开' });
    const sc2 = await sheetScroll(page);
    const rowNS2 = await sheetRow(page, TOP_NS);
    R.ok(
      'V16B-1.5 验收46 再点一次即展开（一次生效）：expanded="true"、子行回来（79 行）、子章节行无箭头',
      r2.ok === true && !!rowNS2 && rowNS2.expanded === true && sc2.rowCount === ROW_ALL && (await sheetRow(page, CH_SUB)) !== null,
      JSON.stringify({ rows: sc2.rowCount, ns: rowNS2 && rowNS2.expanded }),
    );

    /* 验收 49 前半：手动收起后，后续 state / focus 变化不把它弹回展开（touched 一次性 latch） */
    await clickArrow(page, TOP_NS, { want: '收起' });
    await clickRowName(page, CH_GK, { wait: 900 }); // 选中另一个章节 → chapters / focusKeys / 组件状态均更新（模拟"数据刷新"引发的重算）
    const rowNS3 = await sheetRow(page, TOP_NS);
    const sc3 = await sheetScroll(page);
    R.ok(
      'V16B-1.6 验收49 手动收起的节点保持收起：选中其它章节触发一次 focus 变化后，data-chapter-expanded 仍为 false（不弹回展开）',
      !!rowNS3 && rowNS3.expanded === false && sc3.anchorKeys.length === 0,
      JSON.stringify({ ns: rowNS3 && rowNS3.expanded, anchors: sc3.anchorKeys, rows: sc3.rowCount }),
    );
    const closed = await clickSheetDone(page);
    // 说明：设置页「章节」卡片值用 shortKey（只显示末段名），故这里断言末段名而非完整路径
    R.ok('V16B-1.7 点弹层「完成」可关闭弹层（选中保留：章节卡片显示 1 个章节 = 骨肿瘤）', closed.ok === true && (await dialogCount(page)) === 0 && /骨肿瘤/.test(String(await chaptersCardValue(page))), JSON.stringify({ closed, card: await chaptersCardValue(page) }));
  });

  /* ================================================================ */
  /* S2 设置页已选章节（?chapter=）：祖先链展开 + anchor + 滚入可视（验收 47/51） */
  /* ================================================================ */
  await R.section('S2 设置页已选章节（URL 预选）', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_SUB)}`);
    const op = await openChapterSheet(page);
    await waitChapterRows(page, ROW_ALL, 25000);
    const sc = await sheetScroll(page);
    const geo = await focusGeometry(page, CH_SUB);

    R.ok(
      'V16B-2.0 验收47 已选章节（神经外科疾病 / 颅脑损伤）打开弹层：data-chapter-anchor 唯一且 = 该章节 key',
      op.ok === true && sc.anchorKeys.length === 1 && sc.anchorKeys[0] === CH_SUB && geo.anchorCount === 1,
      JSON.stringify({ anchors: sc.anchorKeys, geoAnchors: geo.anchorCount }),
    );
    R.ok(
      'V16B-2.1 验收47 祖先链自动展开：顶层「神经外科疾病」data-chapter-expanded="true"，目标行在树中且为叶子（无箭头）',
      sc.rowCount === ROW_ALL && (await sheetRow(page, TOP_NS)).expanded === true && (await sheetRow(page, CH_SUB)) !== null && (await sheetRow(page, CH_SUB)).hasArrow === false,
      JSON.stringify({ rows: sc.rowCount, ns: (await sheetRow(page, TOP_NS)).expanded }),
    );
    R.ok(
      'V16B-2.2 验收47 目标行被滚入弹层滚动区可视范围（居中定位，不滚动页面）',
      geo.open === true && geo.visible === true && geo.scrollerFound === true && geo.pageScrollY === 0,
      JSON.stringify({ visible: geo.visible, scrollTop: geo.scrollTop, box: geo.box, target: geo.target, pageScrollY: geo.pageScrollY }),
    );
    R.ok(
      'V16B-2.3 验收51 390 宽无横向滚动（页面 scrollWidth ≤ innerWidth，弹层滚动区无横向溢出）',
      geo.innerW === 390 && geo.docScrollW <= geo.innerW && (await treeStyleInfo(page, TOP_NS)).sheetScrollW <= (await treeStyleInfo(page, TOP_NS)).sheetClientW,
      JSON.stringify({ innerW: geo.innerW, docScrollW: geo.docScrollW, style: await treeStyleInfo(page, TOP_NS) }),
    );
    const st = await treeStyleInfo(page, TOP_NS);
    R.ok(
      'V16B-2.4 验收51 缩进 / 竖线 / 数量徽标样式不变：子行缩进约 16px、子容器有 border-left、行内保留数量徽标',
      st.pair === true && st.indentDelta >= 12 && st.indentDelta <= 24 && parseFloat(String(st.branchBorderLeft)) >= 1 && st.hasCountBadge === true,
      JSON.stringify(st),
    );
    await shot(page, '12-setup-sheet-anchor');

    /* 关闭再打开 → 重新计算（验收 49 后半） */
    await clickSheetDone(page);
    const op2 = await openChapterSheet(page);
    await waitChapterRows(page, ROW_ALL, 20000);
    const sc2 = await sheetScroll(page);
    const geo2 = await focusGeometry(page, CH_SUB);
    R.ok(
      'V16B-2.5 验收49 关闭弹层再打开 → 按当前章节重新展开定位（anchor 唯一 = 该章节、行可见）',
      op2.ok === true && sc2.anchorKeys.length === 1 && sc2.anchorKeys[0] === CH_SUB && geo2.visible === true,
      JSON.stringify({ anchors: sc2.anchorKeys, visible: geo2.visible, scrollTop: geo2.scrollTop }),
    );

    /* 验收 51：多选 2 个小章节 */
    const t1 = await clickRowName(page, CH_GK, { wait: 900 }); // 选中第 2 个章节（2 级）
    const txt2 = await sheetText(page);
    await clickSheetDone(page);
    const card2 = await chaptersCardValue(page);
    const op3 = await openChapterSheet(page);
    await waitChapterRows(page, ROW_ALL, 20000);
    const sc3 = await sheetScroll(page);
    const rows3 = await sheetRows(page);
    const orderIdx = (k) => rows3.findIndex((r) => r.key === k);
    const firstOfTwo = orderIdx(CH_SUB) < orderIdx(CH_GK) ? CH_SUB : CH_GK;
    const rown = rows3.find((r) => r.key === TOP_NS);
    const rowg = rows3.find((r) => r.key === TOP_GK);
    R.ok(
      'V16B-2.6 验收51 多选 2 个章节（弹层提示「当前：2 个章节」，选择不因点箭头/重开而丢）',
      t1.ok === true && /当前：2 个章节/.test(txt2) && /颅脑损伤/.test(String(card2)) && /骨肿瘤/.test(String(card2)) && op3.ok === true,
      JSON.stringify({ prompt2: /当前：2 个章节/.test(txt2), card2 }),
    );
    R.ok(
      'V16B-2.7 验收51 两个章节的祖先链均展开（神经外科疾病 / 骨科疾病 均 expanded="true"），两个目标行均在树中',
      !!rown && rown.expanded === true && !!rowg && rowg.expanded === true && orderIdx(CH_SUB) >= 0 && orderIdx(CH_GK) >= 0,
      JSON.stringify({ ns: rown && rown.expanded, gk: rowg && rowg.expanded, iSub: orderIdx(CH_SUB), iGk: orderIdx(CH_GK) }),
    );
    R.ok(
      'V16B-2.8 验收51 data-chapter-anchor 唯一，且为树内顺序最靠前的目标章节（期望 = 两 key 中先出现者）',
      sc3.anchorKeys.length === 1 && sc3.anchorKeys[0] === firstOfTwo,
      JSON.stringify({ anchors: sc3.anchorKeys, firstOfTwo }),
    );
    const geo3 = await focusGeometry(page, firstOfTwo);
    R.ok(
      'V16B-2.9 验收51 多选场景下 anchor 行同样在弹层可视范围内（滚动定位生效）',
      geo3.visible === true && geo3.pageScrollY === 0,
      JSON.stringify({ visible: geo3.visible, scrollTop: geo3.scrollTop }),
    );
    await clickSheetDone(page);
    R.ok('V16B-2.10 关闭弹层（无残留 dialog）', (await dialogCount(page)) === 0, `dialogCount=${await dialogCount(page)}`);
  });

  /* ================================================================ */
  /* S3 未选章节但有最近练习记录 → 按最近会话章节展开定位（验收 48 前半） */
  /* ================================================================ */
  await R.section('S3 最近会话驱动定位', async () => {
    await toSetup(page, BANK, `chapter=${enc(CH_SUB)}&mode=seq`);
    const st0 = await startPrimary(page);
    const q0 = await curQuiz(page);
    R.ok(
      'V16B-3.0 前置：从「神经外科疾病 / 颅脑损伤」开始顺序练习 → 新会话（第 1 / 199 题，干净库首题定位 0）',
      st0.ok === true && !!st0.sid && q0 && q0.index === 0 && q0.total === 199,
      JSON.stringify({ sid: st0.sid, idx: q0 && q0.index, total: q0 && q0.total }),
    );
    const a0 = await answerCurrent(page, 'correct');
    R.ok('V16B-3.1 前置：答对第 1 题（产生 1 条 progress + 1 条 attempt，供后续题库详情"有练习记录"场景）', a0.ok === true && a0.judge === 'correct', JSON.stringify({ judge: a0.judge }));

    await toSetup(page, BANK); // 不带 ?chapter= → 未手工选章节
    const cardVal = await chaptersCardValue(page);
    const op = await openChapterSheet(page);
    await waitChapterRows(page, ROW_ALL, 25000);
    const sc = await sheetScroll(page);
    const geo = await focusGeometry(page, CH_SUB);
    R.ok(
      'V16B-3.2 验收48 未选章节（卡片「全部章节」）但有最近会话 → 打开弹层按最近会话 filter.chapters 展开祖先链并定位',
      cardVal === '全部章节' && op.ok === true && sc.rowCount === ROW_ALL && (await sheetRow(page, TOP_NS)).expanded === true && sc.anchorKeys.length === 1 && sc.anchorKeys[0] === CH_SUB,
      JSON.stringify({ cardVal, rows: sc.rowCount, anchors: sc.anchorKeys, ns: (await sheetRow(page, TOP_NS)).expanded }),
    );
    R.ok('V16B-3.3 验收48 最近会话定位的目标行在弹层可视范围内（滚动定位生效）', geo.visible === true && geo.pageScrollY === 0, JSON.stringify({ visible: geo.visible, scrollTop: geo.scrollTop }));
    await clickSheetDone(page);
  });

  /* ================================================================ */
  /* S4 题库详情（有练习记录）回归：仍全折叠、scrollY=0、折叠一次生效（验收 50） */
  /* ================================================================ */
  await R.section('S4 题库详情（有练习记录）', async () => {
    await toBank(page, BANK);
    await waitChapterRows(page, TOP_COUNT, 20000);
    const rows = await chapterRows(page);
    const g = await page.evaluate(() => ({
      anchors: document.querySelectorAll('[data-chapter-anchor="true"]').length,
      scrollY: Math.round(window.scrollY),
      headingTop: (() => {
        const h = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && (e.textContent || '').trim() === '章节目录');
        return h ? +h.getBoundingClientRect().top.toFixed(1) : null;
      })(),
      innerW: window.innerWidth,
      docScrollW: document.documentElement.scrollWidth,
    }));
    R.ok(
      'V16B-4.0 验收50 有练习记录（1 条 progress + 1 条活跃会话）进入题库详情：仍全折叠只显示 8 个顶层行、无 data-chapter-anchor、scrollY === 0',
      rows.length === TOP_COUNT && rows.every((r) => r.expanded === false) && !rows.some((r) => String(r.key).includes(' / ')) && g.anchors === 0 && g.scrollY === 0,
      JSON.stringify({ rows: rows.length, anchors: g.anchors, scrollY: g.scrollY }),
    );
    R.ok(
      'V16B-4.1 验收50 「章节目录」标题仍在首屏（位置未被定位逻辑挤动），390 宽无横向滚动',
      g.headingTop !== null && g.headingTop > 0 && g.headingTop < 844 && g.docScrollW <= g.innerW,
      JSON.stringify(g),
    );
    const r1 = await clickArrow(page, TOP_NS, { want: '展开' });
    const rows1 = await chapterRows(page);
    const r2 = await clickArrow(page, TOP_NS, { want: '收起' });
    const rows2 = await chapterRows(page);
    R.ok(
      'V16B-4.2 验收46/50 有练习记录时题库详情同样「一次点击」生效：展开 → 8+5 行；再点 → 回到 8 行',
      r1.ok === true && rows1.length === TOP_COUNT + CHILDREN_OF_NS && r2.ok === true && rows2.length === TOP_COUNT,
      JSON.stringify({ after1: rows1.length, after2: rows2.length }),
    );
    await shot(page, '13-bankdetail-with-progress');
  });

  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V16B-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V16B-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V16B-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v16-chapter.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_25_v16_chapter_focus FATAL', e);
  process.exit(2);
});
