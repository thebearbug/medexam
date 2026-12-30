/**
 * QA v1.5 / qa_23_chapter_progress.cjs —— 章节目录右侧进度条（PRD v1.5 验收 21–33）
 * 依据：docs/PRD-v1.5-章节目录进度条.md §2/§3/§6；docs/ARCH-v1.5-章节目录进度条.md §3/§7
 * 口径：已答=progress.attempts>0；绿=上次答对(lastCorrect=true)、红=上次答错、灰=未答；
 *       父节点含子孙累计；分母=节点含子孙总题数；段序 红→绿→灰；段宽=题数/总数*100%。
 * 选择器（ARCH §7.1 固定）：行 [data-chapter-key]；右列 [data-chapter-stat]；进度条 [data-chapter-bar]；
 *       三段 [data-seg="wrong|correct|unanswered"]；title/aria = `<章节名>：已答 a / 共 b · 答对 c · 答错 d · 未答 e`
 * 环境：preview http://localhost:4173（v1.7 构建 index-B3_VKqAn.js），独立 profile e2e/.qa-v15-progress。
 * 只读验收：不改业务代码；截图 qa-v15-01..10-*.png。
 */
'use strict';
const fs = require('fs');
const path = require('path');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v15-progress');

const enc = encodeURIComponent;
const H = require('./qa_18_lib.cjs');
const {
  L,
  sleep,
  injectProbes,
  resetOriginData,
  waitToast,
  dialogText,
  clickDialogBtn,
  dialogCount,
  clickOption,
  clickBottom,
  curQuiz,
  setupInfo,
  progressRows,
  attemptRows,
  allCounts,
  waitRedoState,
  clickRedo,
  redoDialog,
  clickMenuRow,
  autoBrief,
  setVisibility,
  backToForeground,
  clickRestoreItem,
  readToasts,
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


const BANK = 'builtin-neike';
const CH_TOP = '呼吸系统疾病'; // 1405 题（direct=0）
const CH_LEAF = '呼吸系统疾病 / 绪论'; // 2 题
const CH_TOP2 = '风湿免疫病'; // 245 题（用于点章节名跳转）
const CUSTOM_NAME = 'QA15进度条库';
const CUSTOM_CSV = path.resolve(__dirname, 'qa-v15-custom.csv');
const CH_RATIO = '比例章'; // 5 题（自建）
const CH_P = '进度父章'; // 10 题（direct=0，两子章 6+4）
const CH_PA = '进度父章 / 子章甲'; // 6 题
const CH_PB = '进度父章 / 子章乙'; // 4 题
const CH_LONG = '超长章节名称用于验证单行截断与不换行测试'; // 1 题（自建，长名截断）
const CSV_HEADER = '题目编号,题干,题型,选项A,选项B,选项C,选项D,选项E,正确答案,答案解析,科目,章节,难度,材料编号,共用材料';

const shot = async (page, name) => {
  await sleep(260);
  await page.screenshot({ path: path.resolve(__dirname, `qa-v15-${name}.png`) });
};

const pctStr = (n, total) => (total > 0 ? `${(n / total) * 100}%` : '0%');
/** 浏览器会把 style.width 的数字序列化到约 7 位有效数字（如 66.6667%），用数值比较而非字符串等值 */
const pctNum = (style) => parseFloat(String(style || '').replace('%', ''));
const pctOk = (style, n, total, tol = 0.05) => (total > 0 ? Math.abs(pctNum(style) - (n / total) * 100) <= tol : pctNum(style) === 0);
const ariaFor = (name, e) => `${name}：已答 ${e.done} / 共 ${e.total} · 答对 ${e.correct} · 答错 ${e.wrong} · 未答 ${Math.max(0, e.total - e.done)}`;
const leafName = (key) => key.split(' / ').pop();
const segPx = (n, total) => (total > 0 ? (72 * n) / total : 0);

async function toBank(page, bankId, wait = 1400) {
  await L.go(page, `/bank/${bankId}`, wait);
  await L.waitText(page, /章节目录|该题库暂无题目/, 15000);
  await sleep(350);
}

async function waitRows(page, min = 1, timeout = 15000) {
  const t0 = Date.now();
  for (;;) {
    const n = await page.evaluate(() => document.querySelectorAll('[data-chapter-key]').length);
    if (n >= min) return n;
    if (Date.now() - t0 > timeout) return n;
    await sleep(150);
  }
}

const rowKeys = (page) => page.evaluate(() => [...document.querySelectorAll('[data-chapter-key]')].map((el) => el.getAttribute('data-chapter-key')));

/** 单行完整量测（行容器 / 名称 span / 右列 / 进度条 / 三段） */
async function rowInfo(page, key) {
  return page.evaluate((k) => {
    const row = [...document.querySelectorAll('[data-chapter-key]')].find((el) => el.getAttribute('data-chapter-key') === k);
    if (!row) return { exists: false };
    const line = row.firstElementChild;
    if (!line) return { exists: false, reason: 'no-line' };
    const r = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(3), h: +b.height.toFixed(2), right: +b.right.toFixed(2), bottom: +b.bottom.toFixed(2) };
    };
    const nameSpan = line.querySelector('span.truncate.leading-snug');
    const btns = [...line.querySelectorAll('button')];
    const rowBtn = btns.find((b) => !b.getAttribute('aria-label'));
    const arrowBtn = btns.find((b) => ['展开', '收起'].includes(b.getAttribute('aria-label')));
    const col = line.querySelector('[data-chapter-stat]');
    const bar = line.querySelector('[data-chapter-bar]');
    const seg = (n) => line.querySelector(`[data-seg="${n}"]`);
    const segInfo = (n) => {
      const el = seg(n);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: +b.x.toFixed(2), w: +b.width.toFixed(3), style: el.style.width || '', cls: String(el.className || '') };
    };
    const numLine = col ? col.firstElementChild : null;
    const sw = seg('wrong');
    const sc = seg('correct');
    const su = seg('unanswered');
    const orderByX = sw && sc && su ? sw.getBoundingClientRect().x <= sc.getBoundingClientRect().x && sc.getBoundingClientRect().x <= su.getBoundingClientRect().x : null;
    const orderByDom = sw && sc && su ? (sw.compareDocumentPosition(sc) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && (sc.compareDocumentPosition(su) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 : null;
    return {
      exists: true,
      key: row.getAttribute('data-chapter-key'),
      name: nameSpan ? (nameSpan.textContent || '').trim() : null,
      nameClasses: nameSpan ? String(nameSpan.className || '') : null,
      nameScroll: nameSpan ? { sw: nameSpan.scrollWidth, cw: nameSpan.clientWidth, sh: nameSpan.scrollHeight, ch: nameSpan.clientHeight } : null,
      lineH: r(line) ? r(line).h : null,
      btn: rowBtn ? { h: r(rowBtn).h, text: (rowBtn.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40) } : null,
      hasArrow: !!arrowBtn,
      arrowLabel: arrowBtn ? arrowBtn.getAttribute('aria-label') : null,
      stat: col
        ? {
            key: col.getAttribute('data-chapter-stat'),
            rect: r(col),
            title: col.getAttribute('title'),
            numText: numLine ? (numLine.textContent || '').trim() : null,
            numWhiteSpace: numLine ? getComputedStyle(numLine).whiteSpace : null,
            numAriaHidden: numLine ? numLine.getAttribute('aria-hidden') : null,
            numRect: r(numLine),
          }
        : null,
      bar: bar ? { role: bar.getAttribute('role'), aria: bar.getAttribute('aria-label'), rect: r(bar), cls: String(bar.className || '') } : null,
      barBg: bar ? getComputedStyle(bar).backgroundColor : null,
      segs: { wrong: segInfo('wrong'), correct: segInfo('correct'), unanswered: segInfo('unanswered') },
      segOrderX: orderByX,
      segOrderDom: orderByDom,
      oldBadge: !!line.querySelector('span.rounded-full.bg-slate-100'),
      hasSubtitle: /正确率|已做/.test(line.innerText || ''),
      rowText: (line.innerText || '').replace(/\s+/g, ' ').trim(),
    };
  }, key);
}

/** 从 DB 计算节点级（含子孙）章节进度：与 PRD §3 口径一致（独立实现，作为期望值） */
async function dbStats(page, bankId) {
  return page.evaluate(
    (bid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(['questions', 'progress'], 'readonly');
          const qReq = tx.objectStore('questions').getAll();
          const pReq = tx.objectStore('progress').getAll();
          let qs = null;
          let ps = null;
          const done = () => {
            if (!qs || !ps) return;
            db.close();
            const prog = new Map();
            for (const p of ps) prog.set(p.key, p);
            const out = {};
            for (const q of qs) {
              if (q.bankId !== bid) continue;
              const p = prog.get(q.key);
              const answered = !!p && (p.attempts || 0) > 0;
              const correct = answered && p.lastCorrect === true ? 1 : 0;
              const wrong = answered && p.lastCorrect !== true ? 1 : 0;
              const segs = Array.isArray(q.chapter) && q.chapter.length ? q.chapter.slice() : ['未分类章节'];
              for (let i = 1; i <= segs.length; i++) {
                const k = segs.slice(0, i).join(' / ');
                let s = out[k];
                if (!s) {
                  s = { total: 0, done: 0, correct: 0, wrong: 0 };
                  out[k] = s;
                }
                s.total += 1;
                s.done += correct + wrong;
                s.correct += correct;
                s.wrong += wrong;
              }
            }
            res(out);
          };
          qReq.onsuccess = () => {
            qs = qReq.result || [];
            done();
          };
          pReq.onsuccess = () => {
            ps = pReq.result || [];
            done();
          };
          qReq.onerror = () => rej(qReq.error);
          pReq.onerror = () => rej(pReq.error);
        };
      }),
    bankId,
  );
}

async function questionByKey(page, key) {
  return page.evaluate(
    (k) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('questions', 'readonly');
          const g = tx.objectStore('questions').get(k);
          g.onsuccess = () => {
            db.close();
            res(g.result || null);
          };
          g.onerror = () => rej(g.error);
        };
      }),
    key,
  );
}

async function putBank(page, bank) {
  return page.evaluate(
    (b) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('banks', 'readwrite');
          tx.objectStore('banks').put(b);
          tx.oncomplete = () => {
            db.close();
            res({ ok: true });
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
    bank,
  );
}

/** 展开/收起某节点（点箭头）；返回是否点击 */
async function toggleArrow(page, key, wait = 550) {
  const r = await page.evaluate((k) => {
    const row = [...document.querySelectorAll('[data-chapter-key]')].find((el) => el.getAttribute('data-chapter-key') === k);
    if (!row) return { ok: false, reason: 'no-row' };
    const line = row.firstElementChild;
    const arrow = [...line.querySelectorAll('button')].find((b) => ['展开', '收起'].includes(b.getAttribute('aria-label')));
    if (!arrow) return { ok: false, reason: 'no-arrow' };
    const label = arrow.getAttribute('aria-label');
    if ((label === '收起') === false) {
      // 需要展开
      arrow.click();
      return { ok: true, clicked: true, label };
    }
    arrow.click();
    return { ok: true, clicked: true, label };
  }, key);
  await sleep(wait);
  return r;
}

async function expandNode(page, key, wait = 550) {
  const r = await page.evaluate((k) => {
    const row = [...document.querySelectorAll('[data-chapter-key]')].find((el) => el.getAttribute('data-chapter-key') === k);
    if (!row) return { ok: false, reason: 'no-row' };
    const line = row.firstElementChild;
    const arrow = [...line.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '展开');
    if (!arrow) {
      const isOpen = [...line.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === '收起');
      return { ok: true, opened: null, alreadyOpen: isOpen };
    }
    arrow.click();
    return { ok: true, clicked: true };
  }, key);
  await sleep(wait);
  return r;
}

async function collapseNode(page, key, wait = 550) {
  const r = await page.evaluate((k) => {
    const row = [...document.querySelectorAll('[data-chapter-key]')].find((el) => el.getAttribute('data-chapter-key') === k);
    if (!row) return { ok: false, reason: 'no-row' };
    const line = row.firstElementChild;
    const arrow = [...line.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '收起');
    if (!arrow) return { ok: false, reason: 'not-open' };
    arrow.click();
    return { ok: true };
  }, key);
  await sleep(wait);
  return r;
}

/** 点章节名（行按钮，非箭头）→ 跳设置页 */
async function clickRowName(page, key, wait = 1400) {
  const r = await page.evaluate((k) => {
    const row = [...document.querySelectorAll('[data-chapter-key]')].find((el) => el.getAttribute('data-chapter-key') === k);
    if (!row) return { ok: false, reason: 'no-row' };
    const line = row.firstElementChild;
    const btn = [...line.querySelectorAll('button')].find((b) => !b.getAttribute('aria-label'));
    if (!btn) return { ok: false, reason: 'no-btn' };
    if (btn.disabled) return { ok: false, reason: 'disabled' };
    btn.click();
    return { ok: true };
  }, key);
  await sleep(wait);
  return r;
}

/** 作答当前题（点选 → 提交答案），返回 { ok, key, letter, judge } */
async function answerSubmit(page, want = 'correct', wait = 650) {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-q' };
  const letters = ['A', 'B', 'C', 'D', 'E'].slice(0, q.optionCount || 5);
  const right = letters.find((l) => String(q.answer).includes(l)) || letters[0];
  const letter = want === 'correct' ? right : letters.find((l) => !String(q.answer).includes(l)) || letters[letters.length - 1];
  const c = await clickOption(page, letter);
  await sleep(240);
  const sub = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'));
    if (!b) return { ok: false, reason: 'no-btn' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  const body = await page.locator('body').innerText();
  const judge = /回答正确/.test(body) ? 'correct' : /回答错误/.test(body) ? 'wrong' : 'none';
  return { ok: c.ok === true && sub.ok === true, key: q.key, letter, judge, answer: q.answer, mode: q.mode, index: q.index };
}

async function clickPrimaryStart(page, wait = 1700) {
  const r = await page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => /^(开始练习|继续练习)$/.test((x.innerText || '').trim()));
    if (!b) return { ok: false, reason: 'no-primary' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true, text: (b.innerText || '').trim() };
  });
  await sleep(wait);
  const q = await curQuiz(page);
  return { ...r, sid: q && q.sid };
}

/** 答题卡跳到第 n 题（1 基） */
async function jumpToNumber(page, n) {
  await clickBottom(page, '答题卡', { exact: true, wait: 450 });
  const r = await page.evaluate((num) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const grid = d.querySelector('div.grid.grid-cols-5');
    if (!grid) return { ok: false, reason: 'no-grid' };
    const btn = [...grid.children].find((b) => (b.textContent || '').trim() === String(num));
    if (!btn) return { ok: false, reason: 'no-item' };
    btn.click();
    return { ok: true };
  }, n);
  await sleep(750);
  return r;
}

/** 行的语义投影（数字/aria/段宽与%值/顺序/行高/名称/列宽）——用于「逐像素不变」比较，不含绝对坐标 */
const semOf = (i) => ({
  exists: i.exists === true,
  name: i.name,
  num: i.stat && i.stat.numText,
  title: i.stat && i.stat.title,
  aria: i.bar && i.bar.aria,
  barW: i.bar && i.bar.rect && i.bar.rect.w,
  barH: i.bar && i.bar.rect && i.bar.rect.h,
  colW: i.stat && i.stat.rect && i.stat.rect.w,
  lineH: i.lineH,
  classes: i.nameClasses,
  order: [i.segOrderX, i.segOrderDom],
  segW: i.segs ? [i.segs.wrong && i.segs.wrong.w, i.segs.correct && i.segs.correct.w, i.segs.unanswered && i.segs.unanswered.w] : null,
  segStyle: i.segs ? [i.segs.wrong && i.segs.wrong.style, i.segs.correct && i.segs.correct.style, i.segs.unanswered && i.segs.unanswered.style] : null,
  oldBadge: i.oldBadge,
  subtitle: i.hasSubtitle,
  rowText: i.rowText,
});
const diffRow = (a, b) => {
  const A = JSON.stringify(semOf(a));
  const B = JSON.stringify(semOf(b));
  return { same: A === B, a: A.slice(0, 320), b: B.slice(0, 320) };
};

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = H.makeRunner('qa_23_chapter_progress');
  const st = {};

  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：deleteDatabase('medexam') => ${JSON.stringify(reset)}; profile=${L.PROFILE}; BASE=${H.BASE}`);
  await L.go(page, '/', 1500);
  await L.waitText(page, /今日已答/, 20000);
  const distInfo = await page.evaluate(() => ({
    js: [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')),
    css: [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href')),
  }));
  R.info(`被测 dist：${JSON.stringify(distInfo)}`);
  R.ok('V15-0.1 被测构建为 v1.7 dist（index-B3_VKqAn.js）', JSON.stringify(distInfo.js).includes('index-B3_VKqAn.js'), JSON.stringify(distInfo.js));
  R.ok('V15-0.2 被测样式为 v1.6（index-hRln9DMn.css）', JSON.stringify(distInfo.css).includes('index-hRln9DMn.css'), JSON.stringify(distInfo.css));

  /* ================================================================ */
  /* S1 初始态（干净库）：题库详情章节目录进度条 + 布局 + 首屏 + 展开       */
  /* ================================================================ */
  await R.section('S1 初始态与布局（builtin-neike）', async () => {
    await toBank(page, BANK);
    await waitRows(page, 8);
    const keys = await rowKeys(page);
    R.ok('V15-1.1 默认折叠：仅渲染 8 个顶层章节行（无子章节行）', keys.length === 8 && !keys.some((k) => k.includes(' / ')), JSON.stringify(keys));
    const stats0 = await dbStats(page, BANK);
    st.statsBuiltin0 = stats0;
    const bad = [];
    const tops = [];
    for (const k of keys) {
      const info = await rowInfo(page, k);
      const e = stats0[k] || { total: -1, done: -1, correct: -1, wrong: -1 };
      tops.push({ k, num: info.stat && info.stat.numText, total: e.total, rowH: info.lineH, colW: info.stat && info.stat.rect && info.stat.rect.w, name: info.name });
      const ok =
        info.exists &&
        !!info.stat &&
        info.stat.key === k &&
        info.stat.numText === `0/${e.total}` &&
        !!info.bar &&
        Math.abs(info.bar.rect.w - 72) <= 1 &&
        Math.abs(info.bar.rect.h - 5) <= 0.6 &&
        !!info.segs.wrong &&
        info.segs.wrong.w <= 0.05 &&
        info.segs.correct.w <= 0.05 &&
        info.segs.unanswered.w >= 71.5 &&
        info.segs.unanswered.style === '100%' &&
        info.segOrderX === true &&
        info.segOrderDom === true &&
        info.oldBadge === false &&
        info.hasSubtitle === false &&
        info.stat.title === ariaFor(k, e) &&
        info.bar.aria === ariaFor(k, e) &&
        info.bar.role === 'img' &&
        /truncate/.test(info.nameClasses || '') &&
        /leading-snug/.test(info.nameClasses || '') &&
        info.lineH >= 47.5 &&
        info.lineH <= 52.5 &&
        Math.abs(info.stat.rect.w - 72) <= 1 &&
        info.stat.numWhiteSpace === 'nowrap' &&
        info.stat.numAriaHidden === 'true';
      if (!ok) bad.push({ k, info, want: ariaFor(k, e) });
    }
    R.ok(
      'V15-1.2 8 个顶层行：`0/N`（无空格）+ 72×5 进度条全灰（wrong/correct=0、unanswered=100%）+ aria/title 规范 + 无旧徽标/副标题 + 行高 48–52 + 右列 72 + 保留 truncate/leading-snug',
      bad.length === 0,
      JSON.stringify(bad).slice(0, 700),
    );
    R.info(`顶层行实测：${JSON.stringify(tops)}`);
    const byKey = Object.fromEntries(tops.map((t) => [t.k, t]));
    R.ok('V15-1.3 首个顶层「呼吸系统疾病」= 0/1405、「循环系统疾病」= 0/1936', byKey[CH_TOP] && byKey[CH_TOP].num === '0/1405' && byKey['循环系统疾病'] && byKey['循环系统疾病'].num === '0/1936', JSON.stringify({ a: byKey[CH_TOP], b: byKey['循环系统疾病'] }));
    const body0 = await page.locator('body').innerText();
    R.ok('V15-1.4 题库详情无 NaN；概览卡仍保留「已做」文案（PRD §4.9 术语并存，未改）', !/NaN/.test(body0) && /已做/.test(body0), (body0.match(/已做[^\n]*/) || [''])[0].slice(0, 40));

    // 390×844 首屏 + 无横向溢出
    const geo = await page.evaluate(() => {
      const all = [...document.querySelectorAll('*')];
      const t = all.find((e) => e.children.length === 0 && (e.textContent || '').trim() === '章节目录');
      const btn = [...document.querySelectorAll('button')].find((b) => /顺序练习/.test(b.innerText || ''));
      const r = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), left: +b.left.toFixed(1), right: +b.right.toFixed(1), h: +b.height.toFixed(1) };
      };
      const rows = [...document.querySelectorAll('[data-chapter-key]')].map((el) => {
        const b = el.firstElementChild.getBoundingClientRect();
        return { k: el.getAttribute('data-chapter-key'), top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1) };
      });
      return {
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        docSW: document.documentElement.scrollWidth,
        scrollY: window.scrollY,
        chapTitle: r(t),
        seqBtn: r(btn),
        rows,
      };
    });
    st.geo1 = geo;
    const rowsAllVisible = geo.rows.length === 8 && geo.rows.every((x) => x.top >= 0 && x.bottom <= geo.innerH + 1);
    R.ok(
      'V15-1.5 390×844：8 个顶层行仍全部首屏可见 + 章节目录标题/顺序练习按钮在视口内且顺序未变',
      rowsAllVisible && geo.innerH === 844 && geo.innerW === 390 && geo.scrollY === 0 && !!geo.chapTitle && geo.chapTitle.top >= 0 && geo.chapTitle.top < geo.innerH && !!geo.seqBtn && geo.seqBtn.bottom <= geo.chapTitle.top && geo.rows[0].top > geo.chapTitle.top,
      JSON.stringify(geo),
    );
    R.ok('V15-1.6 页面无横向滚动（scrollWidth ≤ innerWidth+1）', geo.docSW <= geo.innerW + 1, `sw=${geo.docSW} iw=${geo.innerW}`);
    R.info(`首屏实测：章节目录标题 top=${geo.chapTitle && geo.chapTitle.top}、首个顶层行 top=${geo.rows[0] && geo.rows[0].top}、8 行底边=${geo.rows.length ? geo.rows[geo.rows.length - 1].bottom : null}（视口 844）、行高=${tops[0] && tops[0].rowH}`);
    await shot(page, '01-detail-collapsed-0-gray');

    // 展开顶层（点箭头：不跳转）
    const before = page.url();
    const exp = await expandNode(page, CH_TOP);
    const afterUrl = page.url();
    R.ok('V15-1.7 点箭头仅展开：不跳转（URL 不变）、无弹层', exp.ok === true && afterUrl === before && (await dialogCount(page)) === 0, JSON.stringify({ exp, before, afterUrl }));
    const keys2 = await rowKeys(page);
    const children = keys2.filter((k) => k.startsWith(`${CH_TOP} / `));
    R.ok('V15-1.8 展开后出现子章节行（呼吸系统疾病 / 绪论、烟草病等）', children.length > 3 && children.includes(CH_LEAF) && keys2.includes('呼吸系统疾病 / 烟草病'), JSON.stringify(children.slice(0, 8)));
    const stats1 = await dbStats(page, BANK);
    const infoLeaf = await rowInfo(page, CH_LEAF);
    const eLeaf = stats1[CH_LEAF];
    R.ok(
      'V15-1.9 子章节行同样显示进度列：绪论 0/2 全灰 + title/aria 用章节名（绪论：已答 0 / 共 2 · 答对 0 · 答错 0 · 未答 2）',
      infoLeaf.exists === true && infoLeaf.stat && infoLeaf.stat.numText === '0/2' && infoLeaf.stat.title === `绪论：已答 0 / 共 2 · 答对 0 · 答错 0 · 未答 2` && infoLeaf.bar && infoLeaf.bar.aria === infoLeaf.stat.title && infoLeaf.segs.wrong.w <= 0.05 && infoLeaf.segs.correct.w <= 0.05 && infoLeaf.segs.unanswered.w >= 71.5 && infoLeaf.oldBadge === false && infoLeaf.hasSubtitle === false,
      JSON.stringify(infoLeaf).slice(0, 500),
    );
    R.ok('V15-1.10 子章节行高同样 48–52、无横向溢出', infoLeaf.lineH >= 47.5 && infoLeaf.lineH <= 52.5 && (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)), JSON.stringify({ h: infoLeaf.lineH }));

    // 展开后所有子行：单行（不换行）、保留 truncate 类、不横向溢出
    let longBad = [];
    for (const k of children) {
      const inf = await rowInfo(page, k);
      const okRow =
        !!inf.nameScroll &&
        inf.nameScroll.sh < 30 &&
        /truncate/.test(inf.nameClasses || '') &&
        inf.lineH >= 47.5 &&
        inf.lineH <= 52.5 &&
        (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)) &&
        inf.stat &&
        inf.stat.rect.right <= 390.5;
      if (!okRow) longBad.push({ k, name: inf.name, scroll: inf.nameScroll, h: inf.lineH, right: inf.stat && inf.stat.rect && inf.stat.rect.right });
    }
    R.ok('V15-1.11 展开后所有子行：章节名单行不换行（scrollHeight<30）、保留 truncate 类、行高 48–52、右列不超 390、无横向滚动', longBad.length === 0, JSON.stringify(longBad).slice(0, 500));
    await shot(page, '02-detail-expanded-sub-progress');

    // 收起 → 回到 8 行
    const col = await collapseNode(page, CH_TOP);
    const keys3 = await rowKeys(page);
    R.ok('V15-1.12 再点箭头收起：回到 8 个顶层行（子行消失）', col.ok === true && keys3.length === 8, JSON.stringify({ col, n: keys3.length }));

    // 点章节名跳转：顶层（风湿免疫病 245 题）
    const cn = await clickRowName(page, CH_TOP2);
    const url2 = page.url();
    const s1 = await setupInfo(page);
    R.ok(
      'V15-1.13 点顶层章节名跳 /#/practice/builtin-neike?chapter=<编码>& 设置页范围 = 245 题',
      cn.ok === true && /#\/practice\/builtin-neike\?chapter=/.test(url2) && url2.includes(enc(CH_TOP2)) && s1.scopeCount === 245,
      JSON.stringify({ url: url2.slice(-60), sc: s1.scopeCount }),
    );
    // 子章节名跳转（绪论 2 题）
    await toBank(page, BANK);
    await waitRows(page, 8);
    await expandNode(page, CH_TOP);
    const cn2 = await clickRowName(page, CH_LEAF);
    const url3 = page.url();
    const s2 = await setupInfo(page);
    R.ok(
      'V15-1.14 点子章节名跳转：?chapter=<编码 呼吸系统疾病 / 绪论> 且设置页范围 = 2 题',
      cn2.ok === true && url3.includes(enc(CH_LEAF)) && s2.scopeCount === 2,
      JSON.stringify({ url: url3.slice(-80), sc: s2.scopeCount }),
    );
  });

  /* ================================================================ */
  /* S2 模拟考交卷 → 章节进度按最近一次结果更新（PRD 27）                 */
  /* ================================================================ */
  await R.section('S2 模拟考交卷联动', async () => {
    const before = await dbStats(page, BANK);
    await L.go(page, `/practice/${BANK}?mode=exam`, 1400);
    await L.waitText(page, /开始模拟考试|继续模拟考试/, 15000);
    await L.clickBtn(page, /开始模拟考试|继续模拟考试/, { wait: 2300 });
    const q = await curQuiz(page);
    R.ok('V15-2.1 进入模拟考会话（mode=exam）', !!q && q.mode === 'exam', JSON.stringify({ mode: q && q.mode, total: q && q.total }));
    const right = String(q.answer).split('').find((l) => ['A', 'B', 'C', 'D', 'E'].includes(l));
    const qrow = await questionByKey(page, q.key);
    const ch = Array.isArray(qrow && qrow.chapter) && qrow.chapter.length ? qrow.chapter : ['未分类章节'];
    const topKey = ch[0];
    const leafKey = ch.join(' / ');
    st.examQ = { key: q.key, answer: q.answer, topKey, leafKey };
    R.info(`模拟考答第 1 题：key=${q.key} 章节=${JSON.stringify(ch)}`);
    await clickOption(page, right);
    await sleep(300);
    const sel = await page.evaluate(() => {
      const t = document.body.innerText;
      const m = /已答\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
      return m ? Number(m[1]) : null;
    });
    // 模拟考底栏「交卷」只在末题出现 → 用答题卡跳到第 N 题
    const jl = await jumpToNumber(page, q.total);
    await L.clickBtn(page, '交卷', { wait: 800 });
    const cf = await dialogText(page);
    await clickDialogBtn(page, '确认交卷', { wait: 2600 });
    const urlNow = page.url();
    R.ok('V15-2.2 模拟考答 1 题（已选 1 项）→ 跳到末题点「交卷」→ 确认 → 成绩页', jl.ok === true && sel === 1 && /确认交卷/.test(cf) && /#\/exam-result\//.test(urlNow), JSON.stringify({ sel, jl, cf: cf.slice(0, 40), url: urlNow.slice(-40) }));

    await toBank(page, BANK);
    await waitRows(page, 8);
    const after = await dbStats(page, BANK);
    const eBefore = before[leafKey] || { total: 0, done: 0, correct: 0, wrong: 0 };
    const eAfter = after[leafKey];
    R.ok('V15-2.3 DB 期望：被考章节（含子孙）已答 +1、答对 +1，总数不变', !!eAfter && eAfter.done === eBefore.done + 1 && eAfter.correct === eBefore.correct + 1 && eAfter.wrong === eBefore.wrong && eAfter.total === eBefore.total, JSON.stringify({ leafKey, eBefore, eAfter }));

    if (leafKey !== topKey) await expandNode(page, topKey);
    const iLeaf = await rowInfo(page, leafKey);
    const iTop = await rowInfo(page, topKey);
    const eTopAfter = after[topKey];
    const eTopBefore = before[topKey];
    const leafOk =
      iLeaf.exists === true &&
      !!iLeaf.stat &&
      iLeaf.stat.numText === `${eAfter.done}/${eAfter.total}` &&
      iLeaf.stat.title === ariaFor(leafName(leafKey), eAfter) &&
      iLeaf.bar && iLeaf.bar.aria === iLeaf.stat.title &&
      pctOk(iLeaf.segs.wrong.style, eAfter.wrong, eAfter.total) &&
      pctOk(iLeaf.segs.correct.style, eAfter.correct, eAfter.total) &&
      pctOk(iLeaf.segs.unanswered.style, eAfter.total - eAfter.done, eAfter.total);
    R.ok(
      'V15-2.4 交卷后被考章节行同步更新：已答/总数、绿/红/灰段宽（%）与 aria 数字 = 最近一次交卷结果',
      leafOk,
      JSON.stringify({ leafKey, exp: eAfter, stat: iLeaf.stat, segs: iLeaf.segs, aria: iLeaf.bar && iLeaf.bar.aria }).slice(0, 600),
    );
    const topOk =
      iTop.exists === true &&
      !!iTop.stat &&
      iTop.stat.numText === `${eTopAfter.done}/${eTopAfter.total}` &&
      iTop.stat.title === ariaFor(leafName(topKey), eTopAfter) &&
      iTop.bar && iTop.bar.aria === iTop.stat.title &&
      eTopAfter.done === eTopBefore.done + 1 &&
      eTopAfter.correct === eTopBefore.correct + 1 &&
      pctOk(iTop.segs.correct.style, eTopAfter.correct, eTopAfter.total);
    R.ok(
      'V15-2.5 父章节（含子孙）同步 +1：顶层 已答/总数、绿段 %、aria 与 DB 聚合一字不差（展开/折叠下均更新）',
      topOk && pctOk(iTop.segs.wrong.style, eTopAfter.wrong, eTopAfter.total),
      JSON.stringify({ topKey, eTopBefore, eTopAfter, stat: iTop.stat, segs: iTop.segs }).slice(0, 600),
    );
    await shot(page, '03-exam-answered-leaf-and-parent');
    if (leafKey !== topKey) await collapseNode(page, topKey);
  });

  /* ================================================================ */
  /* S3 背题浏览不写 progress → 行与段宽逐像素不变（PRD 26）              */
  /* ================================================================ */
  await R.section('S3 背题不改变进度条', async () => {
    await toBank(page, BANK);
    await waitRows(page, 8);
    await expandNode(page, CH_TOP);
    const beforeRow = await rowInfo(page, CH_LEAF);
    const beforeTop = await rowInfo(page, CH_TOP);
    const beforeCounts = await allCounts(page);

    await L.go(page, `/practice/${BANK}?chapter=${enc(CH_LEAF)}&mode=recite`, 1400);
    const s = await setupInfo(page);
    R.ok('V15-3.1 进入背题设置页（范围 2 题）', s.scopeCount === 2 && s.modeText === '背题模式', JSON.stringify({ sc: s.scopeCount, m: s.modeText }));
    await clickPrimaryStart(page);
    const h1 = await page.locator('body').innerText();
    R.ok('V15-3.2 背题页立即显示答案与解析（背题模式）', /背题模式：直接显示答案与解析/.test(h1) && /正确答案：/.test(h1), (h1.match(/第 \d+ \/ \d+ 题[^\n]*/) || [''])[0]);
    await clickBottom(page, '下一题', { wait: 700 });
    await clickBottom(page, '上一题', { wait: 700 });
    const afterCounts = await allCounts(page);
    const pick3 = (c) => ({ progress: c.progress, attempts: c.attempts, daily: c.daily });
    R.ok('V15-3.3 背题浏览（下一题/上一题）不写答题记录：progress/attempts/daily 不变（sessions 因进入背题共享会话新建 +1，属 v1.4 共享会话语义，非 progress 写入）', JSON.stringify(pick3(beforeCounts)) === JSON.stringify(pick3(afterCounts)), JSON.stringify({ b: pick3(beforeCounts), a: pick3(afterCounts), s: [beforeCounts.sessions, afterCounts.sessions] }));

    await toBank(page, BANK);
    await waitRows(page, 8);
    await expandNode(page, CH_TOP);
    const afterRow = await rowInfo(page, CH_LEAF);
    const afterTop = await rowInfo(page, CH_TOP);
    const d1 = diffRow(beforeRow, afterRow);
    const d2 = diffRow(beforeTop, afterTop);
    R.ok('V15-3.4 返回题库详情：绪论行数字/段宽/aria 与背题前完全一致（背题不写 progress）', d1.same === true, JSON.stringify(d1).slice(0, 500));
    R.ok('V15-3.5 父章节「呼吸系统疾病」行同样完全一致（含子孙累计不受背题影响）', d2.same === true, JSON.stringify(d2).slice(0, 500));
    await collapseNode(page, CH_TOP);
  });

  /* ================================================================ */
  /* S4 极小比例 + 子章节实数据（PRD 33 / 24）                            */
  /* ================================================================ */
  await R.section('S4 极小比例（1/1405）', async () => {
    await L.go(page, `/practice/${BANK}?chapter=${enc(CH_LEAF)}&mode=seq`, 1400);
    await clickPrimaryStart(page);
    const a = await answerSubmit(page, 'wrong');
    R.ok('V15-4.1 绪论（2 题）答错 1 题', a.ok === true && a.judge === 'wrong', JSON.stringify(a));

    await toBank(page, BANK);
    await waitRows(page, 8);
    await expandNode(page, CH_TOP);
    const stats = await dbStats(page, BANK);
    const eLeaf = stats[CH_LEAF];
    const eTop = stats[CH_TOP];
    const iLeaf = await rowInfo(page, CH_LEAF);
    const iTop = await rowInfo(page, CH_TOP);
    R.ok(
      'V15-4.2 绪论行：1/2、红 50%（约 36px）、灰 50%、绿 0、aria 数字正确',
      iLeaf.stat && iLeaf.stat.numText === '1/2' && iLeaf.stat.title === ariaFor('绪论', eLeaf) && iLeaf.segs.wrong.style === '50%' && iLeaf.segs.correct.style === '0%' && iLeaf.segs.unanswered.style === '50%' && Math.abs(iLeaf.segs.wrong.w - 36) <= 2 && Math.abs(iLeaf.segs.unanswered.w - 36) <= 2 && iLeaf.segs.correct.w <= 0.05,
      JSON.stringify({ eLeaf, stat: iLeaf.stat, segs: iLeaf.segs }).slice(0, 500),
    );
    const tinyW = iTop.segs.wrong.w;
    R.ok(
      'V15-4.3 父章节「呼吸系统疾病」：已答/1405 数字与 aria 正确（含子孙累计），极小比例红段 <1px 但 aria 可读（不靠颜色传信息）',
      iTop.stat && iTop.stat.numText === `${eTop.done}/${eTop.total}` && iTop.stat.title === ariaFor(CH_TOP, eTop) && iTop.bar.aria === iTop.stat.title && /答错 \d+/.test(iTop.stat.title) && tinyW < 1 && pctOk(iTop.segs.wrong.style, eTop.wrong, eTop.total),
      JSON.stringify({ eTop, stat: iTop.stat, tinyW, segs: iTop.segs }).slice(0, 500),
    );
    R.info(`父章节 呼吸系统疾病：已答 ${eTop.done}/${eTop.total}、答对 ${eTop.correct}、答错 ${eTop.wrong}；红段实测宽 ${tinyW}px（style=${iTop.segs.wrong.style}）`);
    R.ok('V15-4.4 展开多行后仍无横向滚动、行高均 48–52', (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)) && iTop.lineH >= 47.5 && iTop.lineH <= 52.5 && iLeaf.lineH >= 47.5 && iLeaf.lineH <= 52.5, JSON.stringify({ topH: iTop.lineH, leafH: iLeaf.lineH }));
    await shot(page, '04-tiny-ratio-1of1405');
    await collapseNode(page, CH_TOP);
  });

  /* ================================================================ */
  /* S5 自建库（15 题：比例章 5 + 进度父章/子章甲 6 + 进度父章/子章乙 4）   */
  /* ================================================================ */
  await R.section('S5 自建库导入与初始态', async () => {
    const rows = [];
    for (let i = 1; i <= 5; i++) rows.push(`Q150${i},QA15题${i}：进度条比例测试题干,A1,甲${i},乙${i},丙${i},丁${i},,A,解析${i},QA科目,${CH_RATIO},2,,`);
    for (let i = 6; i <= 11; i++) rows.push(`Q15${String(i).padStart(2, '0')},QA15题${i}：父章子章甲题干,A1,甲${i},乙${i},丙${i},丁${i},,A,解析${i},QA科目,${CH_P}/${leafName(CH_PA)},2,,`);
    for (let i = 12; i <= 15; i++) rows.push(`Q15${String(i).padStart(2, '0')},QA15题${i}：父章子章乙题干,A1,甲${i},乙${i},丙${i},丁${i},,A,解析${i},QA科目,${CH_P}/${leafName(CH_PB)},2,,`);
    rows.push(`Q1516,QA15题16：超长章节名题干,A1,甲16,乙16,丙16,丁16,,A,解析16,QA科目,${CH_LONG},2,,`);
    fs.writeFileSync(CUSTOM_CSV, '\uFEFF' + [CSV_HEADER, ...rows].join('\n') + '\n', 'utf8');

    await L.go(page, '/import', 1300);
    await L.waitText(page, /选择文件/, 15000);
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 20000 }), page.getByRole('button', { name: '选择文件' }).click()]);
    await fc.setFiles(CUSTOM_CSV);
    await sleep(1700);
    if (/下一步：预览/.test(await page.locator('main').innerText())) await L.clickBtn(page, '下一步：预览', { wait: 1400 });
    await page.getByRole('button', { name: '下一步：设置目标' }).click();
    await sleep(1000);
    await page.locator('button').filter({ hasText: '新建题库' }).first().click();
    await sleep(500);
    await page.getByPlaceholder('如：内科学强化题库').fill(CUSTOM_NAME);
    await sleep(400);
    await page.locator('button').filter({ hasText: /开始导入（\d+\s*题）/ }).first().click();
    const impToast = await waitToast(page, /导入完成：新增\s*\d+\s*题/, 15000);
    await sleep(1400);
    const bankId = (/\/bank\/([^/?#]+)/.exec(page.url()) || [])[1];
    st.cb = bankId;
    R.ok('V15-5.1 自建库导入成功（新增 16 题）且跳转新题库详情', /新增\s*16\s*题/.test(String(impToast || '')) && !!bankId, JSON.stringify({ toast: impToast, bankId }));

    await waitRows(page, 3);
    const keys = await rowKeys(page);
    R.ok('V15-5.2 自建库详情：3 个顶层节点（比例章 / 进度父章 / 超长名章），默认折叠', keys.length === 3 && keys.includes(CH_RATIO) && keys.includes(CH_P) && keys.includes(CH_LONG), JSON.stringify(keys));
    const iR = await rowInfo(page, CH_RATIO);
    const iP = await rowInfo(page, CH_P);
    const iL = await rowInfo(page, CH_LONG);
    R.ok(
      'V15-5.3 初始全灰：比例章 0/5、进度父章 0/10（direct=0 的父节点也显示子树累计）、超长名章 0/1，三段全灰无 NaN',
      iR.stat && iR.stat.numText === '0/5' && iP.stat && iP.stat.numText === '0/10' && iL.stat && iL.stat.numText === '0/1' && iR.segs.wrong.w <= 0.05 && iR.segs.correct.w <= 0.05 && iR.segs.unanswered.w >= 71.5 && iP.segs.wrong.w <= 0.05 && iP.segs.correct.w <= 0.05 && iP.segs.unanswered.w >= 71.5 && !/NaN/.test(await page.locator('body').innerText()),
      JSON.stringify({ r: iR.stat && iR.stat.numText, p: iP.stat && iP.stat.numText, l: iL.stat && iL.stat.numText }).slice(0, 300),
    );
    R.ok(
      'V15-5.3b 超长章节名：单行不换行 + truncate（scrollWidth>clientWidth、scrollHeight<30）、不横向溢出、行高 48–52',
      !!iL.nameScroll && iL.nameScroll.sh < 30 && iL.nameScroll.sw > iL.nameScroll.cw && /truncate/.test(iL.nameClasses || '') && iL.stat.rect.right <= 390.5 && iL.lineH >= 47.5 && iL.lineH <= 52.5 && (await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)),
      JSON.stringify({ name: iL.name, scroll: iL.nameScroll, h: iL.lineH, right: iL.stat && iL.stat.rect && iL.stat.rect.right }).slice(0, 400),
    );
    await expandNode(page, CH_P);
    const iA = await rowInfo(page, CH_PA);
    const iB = await rowInfo(page, CH_PB);
    R.ok(
      'V15-5.4 展开进度父章：子章甲 0/6、子章乙 0/4 各自显示进度列（父 10 = 6 + 4）',
      iA.stat && iA.stat.numText === '0/6' && iB.stat && iB.stat.numText === '0/4' && iA.stat.title === '子章甲：已答 0 / 共 6 · 答对 0 · 答错 0 · 未答 6' && iB.stat.title === '子章乙：已答 0 / 共 4 · 答对 0 · 答错 0 · 未答 4' && iP.stat.title === '进度父章：已答 0 / 共 10 · 答对 0 · 答错 0 · 未答 10',
      JSON.stringify({ a: iA.stat && iA.stat.title, b: iB.stat && iB.stat.title }).slice(0, 400),
    );
    await shot(page, '05-custom-initial-0-gray');
  });

  /* ================================================================ */
  /* S6 比例章：5 题 答对 3 答错 2 → 5/5，绿 60% 红 40%（PRD 22）        */
  /* ================================================================ */
  await R.section('S6 比例 5 题 3 对 2 错', async () => {
    await L.go(page, `/practice/${st.cb}?chapter=${enc(CH_RATIO)}&mode=seq`, 1400);
    const s = await setupInfo(page);
    R.ok('V15-6.1 设置页范围 = 5 题（比例章）', s.scopeCount === 5, String(s.scopeCount));
    await clickPrimaryStart(page);
    const pat = ['correct', 'wrong', 'correct', 'wrong', 'correct'];
    const got = [];
    for (let i = 0; i < 5; i++) {
      const a = await answerSubmit(page, pat[i]);
      got.push(a.judge);
      if (i < 4) await clickBottom(page, '下一题', { wait: 720 });
    }
    R.ok('V15-6.2 逐题作答 5 题：对/错/对/错/对', JSON.stringify(got) === JSON.stringify(['correct', 'wrong', 'correct', 'wrong', 'correct']), JSON.stringify(got));
    const prog = await progressRows(page, st.cb);
    R.ok('V15-6.3 DB：5 条 progress（3 条 lastCorrect=true、2 条 false）', prog.length === 5 && prog.filter((p) => p.lastCorrect === true).length === 3 && prog.filter((p) => p.lastCorrect === false).length === 2, JSON.stringify(prog.map((p) => [p.key.split('::')[1], p.lastCorrect, p.inWrong])));

    await toBank(page, st.cb);
    await waitRows(page, 2);
    const iR = await rowInfo(page, CH_RATIO);
    const w = iR.segs.wrong.w;
    const c = iR.segs.correct.w;
    const ok =
      iR.stat.numText === '5/5' &&
      iR.stat.title === '比例章：已答 5 / 共 5 · 答对 3 · 答错 2 · 未答 0' &&
      iR.bar.aria === iR.stat.title &&
      Math.abs(c - 43.2) <= 2 &&
      Math.abs(w - 28.8) <= 2 &&
      iR.segs.unanswered.w <= 1 &&
      iR.segs.correct.style === '60%' &&
      iR.segs.wrong.style === '40%' &&
      iR.segs.unanswered.style === '0%' &&
      iR.segOrderX === true &&
      iR.segOrderDom === true &&
      iR.segs.wrong.cls.includes('bg-red-500') &&
      iR.segs.correct.cls.includes('bg-emerald-500');
    R.ok('V15-6.4 返回详情：比例章 5/5，绿 60%（≈43.2px）+ 红 40%（≈28.8px）+ 灰 0，段序 红→绿→灰，色值 red-500/emerald-500', ok, JSON.stringify({ stat: iR.stat, segs: iR.segs, w, c }).slice(0, 500));
    await shot(page, '06-ratio-5of5-3c2w');
  });

  /* ================================================================ */
  /* S7 父章节含子孙汇总（PRD 29）                                       */
  /* ================================================================ */
  await R.section('S7 父章节含子孙汇总', async () => {
    await L.go(page, `/practice/${st.cb}?chapter=${enc(CH_PA)}&mode=seq`, 1400);
    const sA = await setupInfo(page);
    R.ok('V15-7.1 子章甲范围 = 6 题', sA.scopeCount === 6, String(sA.scopeCount));
    await clickPrimaryStart(page);
    const patA = ['correct', 'correct', 'wrong', 'correct', 'correct'];
    for (let i = 0; i < 5; i++) {
      await answerSubmit(page, patA[i]);
      if (i < 4) await clickBottom(page, '下一题', { wait: 720 });
    }
    await L.go(page, `/practice/${st.cb}?chapter=${enc(CH_PB)}&mode=seq`, 1400);
    const sB = await setupInfo(page);
    R.ok('V15-7.2 子章乙范围 = 4 题', sB.scopeCount === 4, String(sB.scopeCount));
    await clickPrimaryStart(page);
    const ab = await answerSubmit(page, 'correct');
    R.ok('V15-7.3 子章甲 5 题（4 对 1 错）+ 子章乙 1 题（对）', ab.ok === true && ab.judge === 'correct', JSON.stringify(ab));

    await toBank(page, st.cb);
    await waitRows(page, 2);
    await expandNode(page, CH_P);
    const stats = await dbStats(page, st.cb);
    const eP = stats[CH_P];
    const eA = stats[CH_PA];
    const eB = stats[CH_PB];
    const iP = await rowInfo(page, CH_P);
    const iA = await rowInfo(page, CH_PA);
    const iB = await rowInfo(page, CH_PB);
    const sumOk = eP.total === eA.total + eB.total && eP.done === eA.done + eB.done && eP.correct === eA.correct + eB.correct && eP.wrong === eA.wrong + eB.wrong;
    R.ok('V15-7.4 DB 交叉校验：父节点 total/done/correct/wrong = 两子章之和（10=6+4、6=5+1、5=4+1、1=1+0）', sumOk && eP.total === 10 && eP.done === 6 && eP.correct === 5 && eP.wrong === 1, JSON.stringify({ eP, eA, eB }));
    const okP =
      iP.stat.numText === '6/10' &&
      iP.stat.title === '进度父章：已答 6 / 共 10 · 答对 5 · 答错 1 · 未答 4' &&
      iP.bar.aria === iP.stat.title &&
      Math.abs(iP.segs.correct.w - 36) <= 2 &&
      Math.abs(iP.segs.wrong.w - 7.2) <= 2 &&
      Math.abs(iP.segs.unanswered.w - 28.8) <= 2 &&
      iP.segs.correct.style === '50%' &&
      iP.segs.wrong.style === '10%' &&
      iP.segs.unanswered.style === '40%' &&
      iP.segOrderX === true;
    R.ok('V15-7.5 父行 6/10：绿 50%（36px）+ 红 10%（7.2px）+ 灰 40%（28.8px），红在左→绿居中→灰在右', okP, JSON.stringify({ stat: iP.stat, segs: iP.segs }).slice(0, 500));
    R.ok(
      'V15-7.6 展开后子行各自：子章甲 5/6（4 对 1 错 1 未答）、子章乙 1/4（1 对），aria 用章节名（子章甲/子章乙）',
      iA.stat.numText === '5/6' && iA.stat.title === '子章甲：已答 5 / 共 6 · 答对 4 · 答错 1 · 未答 1' && pctOk(iA.segs.correct.style, 4, 6) && pctOk(iA.segs.wrong.style, 1, 6) && iB.stat.numText === '1/4' && iB.stat.title === '子章乙：已答 1 / 共 4 · 答对 1 · 答错 0 · 未答 3' && iB.segs.correct.style === '25%' && iB.segs.wrong.style === '0%',
      JSON.stringify({ a: iA.stat && iA.stat.title, b: iB.stat && iB.stat.title, aSeg: iA.segs }).slice(0, 500),
    );
    await shot(page, '07-parent-aggregate-6of10');
  });

  /* ================================================================ */
  /* S8 最近一次原则：重答错题答对 → 红变绿、已答不变（PRD 25）            */
  /* ================================================================ */
  await R.section('S8 最近一次：答对原错题', async () => {
    const beforeR = await rowInfo(page, CH_RATIO);
    const beforeP = await rowInfo(page, CH_P);
    const progBefore = await progressRows(page, st.cb);
    const wrongKeys = progBefore.filter((p) => p.lastCorrect === false && p.key.startsWith(`${st.cb}::Q150`)).map((p) => p.key);
    R.info(`比例章错题 keys=${JSON.stringify(wrongKeys)}`);

    await L.go(page, `/practice/${st.cb}?mode=wrong`, 1400);
    const sw = await setupInfo(page);
    R.ok('V15-8.1 错题练习范围 = 3 题（比例章 2 + 子章甲 1）', sw.scopeCount === 3, String(sw.scopeCount));
    await clickPrimaryStart(page);
    const q = await curQuiz(page);
    R.ok('V15-8.2 错题会话首题为比例章错题（Q1502/Q1504 之一）', !!q && wrongKeys.includes(q.key), JSON.stringify({ key: q && q.key, wrongKeys }));
    const ans = await answerSubmit(page, 'correct');
    R.ok('V15-8.3 将该错题再答对一次', ans.ok === true && ans.judge === 'correct', JSON.stringify(ans));
    const progAfter = await progressRows(page, st.cb);
    const row = progAfter.find((p) => p.key === ans.key);
    R.ok('V15-8.4 DB：attempts 累加、lastCorrect=true、inWrong 仍为 true（错题本残留不影响进度条口径）', !!row && row.attempts >= 2 && row.lastCorrect === true && row.inWrong === true && row.wrongCount >= 1, JSON.stringify({ key: ans.key, attempts: row && row.attempts, last: row && row.lastCorrect, inWrong: row && row.inWrong, wc: row && row.wrongCount }));

    await toBank(page, st.cb);
    await waitRows(page, 2);
    const afterR = await rowInfo(page, CH_RATIO);
    const afterP = await rowInfo(page, CH_P);
    R.ok(
      'V15-8.5 比例章：已答不变仍 5/5，绿增（80%≈57.6px）、红减（20%≈14.4px），aria 4 对 1 错',
      afterR.stat.numText === '5/5' && afterR.stat.title === '比例章：已答 5 / 共 5 · 答对 4 · 答错 1 · 未答 0' && afterR.segs.correct.style === '80%' && afterR.segs.wrong.style === '20%' && Math.abs(afterR.segs.correct.w - 57.6) <= 2 && Math.abs(afterR.segs.wrong.w - 14.4) <= 2 && afterR.segs.correct.w > beforeR.segs.correct.w && afterR.segs.wrong.w < beforeR.segs.wrong.w,
      JSON.stringify({ before: { c: beforeR.segs.correct.w, w: beforeR.segs.wrong.w }, after: { c: afterR.segs.correct.w, w: afterR.segs.wrong.w }, title: afterR.stat.title }),
    );
    R.ok('V15-8.6 父章节（进度父章）不受影响：与作答前完全一致（该题不在父章子树内）', diffRow(beforeP, afterP).same === true, JSON.stringify(diffRow(beforeP, afterP)).slice(0, 400));
    await shot(page, '08-answered-wrong-turns-green');
    st.reAnsweredKey = ans.key;
    st.reAnsweredNo = String(ans.key).split('::')[1];
  });

  /* ================================================================ */
  /* S9 收藏 / 标记已掌握 / 移出错题本 不影响进度条（PRD 25 后半）        */
  /* ================================================================ */
  await R.section('S9 收藏/掌握/移出错题本不影响', async () => {
    await toBank(page, st.cb);
    await waitRows(page, 2);
    const beforeR = await rowInfo(page, CH_RATIO);
    const beforeP = await rowInfo(page, CH_P);

    await L.go(page, `/review/${st.cb}/${st.reAnsweredNo}`, 1400);
    await L.waitText(page, /最近作答|在错题本中|加入错题本|移出错题本/, 12000);
    await L.clickBtn(page, '收藏', { wait: 800 });
    const t1 = await waitToast(page, /已收藏/, 4000);
    await L.clickBtn(page, /标记已掌握/, { wait: 800 });
    const t2 = await waitToast(page, /已标记为已掌握/, 4000);
    await L.clickBtn(page, /移出错题本/, { wait: 800 });
    const t3 = await waitToast(page, /已移出错题本/, 4000);
    R.ok('V15-9.1 错题详情页完成 收藏 / 标记已掌握 / 移出错题本（Toast 命中）', t1 === '已收藏' && t2 === '已标记为已掌握' && t3 === '已移出错题本', JSON.stringify({ t1, t2, t3 }));
    const prog = await progressRows(page, st.cb);
    const row = prog.find((p) => p.key === st.reAnsweredKey);
    R.ok('V15-9.2 DB：favorite=true、mastered=true、inWrong=false，而 attempts/lastCorrect 未变', !!row && row.favorite === true && row.mastered === true && row.inWrong === false && row.lastCorrect === true, JSON.stringify({ fav: row && row.favorite, m: row && row.mastered, inW: row && row.inWrong, last: row && row.lastCorrect, a: row && row.attempts }));

    await toBank(page, st.cb);
    await waitRows(page, 2);
    const afterR = await rowInfo(page, CH_RATIO);
    const afterP = await rowInfo(page, CH_P);
    R.ok('V15-9.3 收藏/掌握/移出错题本后：比例章行数字与三段宽度逐像素不变', diffRow(beforeR, afterR).same === true, JSON.stringify(diffRow(beforeR, afterR)).slice(0, 400));
    R.ok('V15-9.4 父章节行同样不变', diffRow(beforeP, afterP).same === true, JSON.stringify(diffRow(beforeP, afterP)).slice(0, 400));
  });

  /* ================================================================ */
  /* S10 重做清空 → 0/N；自动备份恢复 → 同步恢复（PRD 28）               */
  /* ================================================================ */
  await R.section('S10 重做与自动备份恢复', async () => {
    await toBank(page, st.cb);
    await waitRows(page, 2);
    await expandNode(page, CH_P);
    const snap = {
      r: await rowInfo(page, CH_RATIO),
      p: await rowInfo(page, CH_P),
      a: await rowInfo(page, CH_PA),
      b: await rowInfo(page, CH_PB),
    };
    st.snap = snap;

    // 触发退出快照（记录当前 progress）
    await L.go(page, '/', 1300);
    await L.waitText(page, /今日已答/, 15000);
    await setVisibility(page, 'hidden');
    await sleep(1400);
    await backToForeground(page);
    await sleep(600);
    const autos = await autoBrief(page);
    const snapId = autos.length ? autos[0].id : null;
    R.ok('V15-10.1 已生成自动备份快照（用于恢复验证）', autos.length >= 1 && !!snapId, JSON.stringify(autos.slice(0, 2).map((a) => [a.id, a.trigger, a.createdAt])));

    // 重做子章甲（5 条记录）
    await L.go(page, `/practice/${st.cb}?chapter=${enc(CH_PA)}&mode=seq`, 1400);
    await waitRedoState(page, false, 3500);
    const cr = await clickRedo(page, 450);
    const dlg = await redoDialog(page);
    await clickDialogBtn(page, '清空并重做', { wait: 700 });
    const toast = await waitToast(page, /已清空 5 题的答题记录/, 8000);
    R.ok('V15-10.2 对子章甲点重做：确认框 + Toast「已清空 5 题的答题记录」', cr.ok === true && /清空并重做|清空/.test(dlg.text) && toast === '已清空 5 题的答题记录', JSON.stringify({ cr: cr.ok, toast }));

    await toBank(page, st.cb);
    await waitRows(page, 2);
    await expandNode(page, CH_P);
    const rAfterRedo = { r: await rowInfo(page, CH_RATIO), p: await rowInfo(page, CH_P), a: await rowInfo(page, CH_PA), b: await rowInfo(page, CH_PB) };
    R.ok(
      'V15-10.3 重做后：子章甲 0/6 全灰（红绿段 0、灰 100%），aria 归零',
      rAfterRedo.a.stat.numText === '0/6' && rAfterRedo.a.stat.title === '子章甲：已答 0 / 共 6 · 答对 0 · 答错 0 · 未答 6' && rAfterRedo.a.segs.wrong.w <= 0.05 && rAfterRedo.a.segs.correct.w <= 0.05 && rAfterRedo.a.segs.unanswered.w >= 71.5,
      JSON.stringify({ stat: rAfterRedo.a.stat, segs: rAfterRedo.a.segs }).slice(0, 400),
    );
    R.ok(
      'V15-10.4 父章节同步下降：进度父章 1/10（绿 10%、灰 90%，分母不变），子章乙不受影响仍 1/4',
      rAfterRedo.p.stat.numText === '1/10' && rAfterRedo.p.stat.title === '进度父章：已答 1 / 共 10 · 答对 1 · 答错 0 · 未答 9' && rAfterRedo.p.segs.correct.style === '10%' && rAfterRedo.p.segs.unanswered.style === '90%' && rAfterRedo.p.segs.wrong.w <= 0.05 && rAfterRedo.b.stat.numText === '1/4' && diffRow(snap.b, rAfterRedo.b).same === true,
      JSON.stringify({ p: rAfterRedo.p.stat, pSeg: rAfterRedo.p.segs, b: rAfterRedo.b.stat }).slice(0, 400),
    );
    R.ok('V15-10.5 兄弟/其它顶层章节不受重做影响：比例章与重做前完全一致（5/5、80/20）', diffRow(snap.r, rAfterRedo.r).same === true, JSON.stringify(diffRow(snap.r, rAfterRedo.r)).slice(0, 400));
    await shot(page, '09-after-redo-parent-drop');

    // 自动备份恢复
    await L.go(page, '/profile', 1400);
    await L.waitText(page, /自动备份|备份/, 12000);
    await clickMenuRow(page, '自动备份');
    await sleep(700);
    const idx = autos.findIndex((a) => a.id === snapId);
    const okR = await clickRestoreItem(page, idx);
    const rdlg = await dialogText(page);
    await clickDialogBtn(page, '覆盖并恢复', { wait: 1200 });
    const rt = await waitToast(page, /已从自动备份恢复/, 8000);
    R.ok('V15-10.6 从含记录的快照恢复成功（确认框 + Toast）', okR === true && /恢复自动备份/.test(rdlg) && rt === '已从自动备份恢复', JSON.stringify({ okR, rt, idx }));

    await toBank(page, st.cb);
    await waitRows(page, 2);
    await expandNode(page, CH_P);
    const rAfterRestore = { r: await rowInfo(page, CH_RATIO), p: await rowInfo(page, CH_P), a: await rowInfo(page, CH_PA), b: await rowInfo(page, CH_PB) };
    R.ok('V15-10.7 恢复后：比例章行完全回到快照（数字+段宽+aria）', diffRow(snap.r, rAfterRestore.r).same === true, JSON.stringify(diffRow(snap.r, rAfterRestore.r)).slice(0, 400));
    R.ok('V15-10.8 恢复后：进度父章/子章甲/子章乙行均回到快照（父 6/10 50-10-40、子章甲 5/6、子章乙 1/4）', diffRow(snap.p, rAfterRestore.p).same === true && diffRow(snap.a, rAfterRestore.a).same === true && diffRow(snap.b, rAfterRestore.b).same === true, JSON.stringify({ p: diffRow(snap.p, rAfterRestore.p), a: diffRow(snap.a, rAfterRestore.a) }).slice(0, 500));
  });

  /* ================================================================ */
  /* S11 设置页章节多选树无进度条（PRD 33 / 边界 1）                      */
  /* ================================================================ */
  await R.section('S11 设置页多选树保持原样', async () => {
    await L.go(page, `/practice/${st.cb}`, 1400);
    await L.waitText(page, /章节/, 15000);
    const opened = await page.evaluate(() => {
      const b = [...document.querySelectorAll('main button')].find((x) => /^章节/.test((x.innerText || '').replace(/\s+/g, ' ').trim()));
      if (!b) return { ok: false };
      b.click();
      return { ok: true, text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40) };
    });
    await sleep(700);
    const info = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return { open: false };
      const badges = [...d.querySelectorAll('span.rounded-full.bg-slate-100')].map((e) => (e.textContent || '').trim());
      return {
        open: true,
        title: (d.querySelector('h3')?.textContent || '').trim(),
        bars: d.querySelectorAll('[data-chapter-bar]').length,
        stats: d.querySelectorAll('[data-chapter-stat]').length,
        chapterKeys: d.querySelectorAll('[data-chapter-key]').length,
        badges,
        text: (d.innerText || '').replace(/\s+/g, ' ').slice(0, 260),
      };
    });
    R.ok('V15-11.1 打开「选择章节（可多选）」弹层', opened.ok === true && info.open === true && /选择章节/.test(info.title || ''), JSON.stringify({ opened, title: info.title }));
    R.ok('V15-11.2 多选树无进度条/无进度列：[data-chapter-bar]=0、[data-chapter-stat]=0、无「已答」文案', info.bars === 0 && info.stats === 0 && !/已答/.test(info.text), JSON.stringify({ bars: info.bars, stats: info.stats, text: info.text.slice(0, 120) }));
    R.ok('V15-11.3 多选树仍显示原灰底 {题数} 徽标（rounded-full bg-slate-100，含 5 / 10 等）', info.badges.length >= 2 && info.badges.includes('5') && info.badges.includes('10'), JSON.stringify(info.badges.slice(0, 10)));
    await shot(page, '10-setup-multiselect-no-bar');
  });

  /* ================================================================ */
  /* S12 空题库（total=0 防御，PRD 24 / 边界 7）                         */
  /* ================================================================ */
  await R.section('S12 空题库不渲染进度行', async () => {
    const now = Date.now();
    await putBank(page, {
      id: 'qb-v15-empty',
      name: 'V15空题库',
      subject: '',
      createdAt: now,
      updatedAt: now,
      qcount: 0,
      typeCounts: {},
      chapterOrder: [],
      chapterCounts: {},
    });
    await toBank(page, 'qb-v15-empty');
    await sleep(500);
    const t = await page.locator('body').innerText();
    const rows = await page.evaluate(() => document.querySelectorAll('[data-chapter-key]').length);
    R.ok('V15-12.1 空题库详情走既有空态（无章节行、无 NaN、无 0/0 进度条）', rows === 0 && /该题库暂无题目/.test(t) && !/NaN/.test(t) && !/0\/0/.test(t), JSON.stringify({ rows, t: t.slice(0, 120) }));
  });

  /* ================================================================ */
  await R.section('收尾', async () => {
    R.ok('V15-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 5).join(' | '));
    R.ok('V15-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 5).join(' | '));
    R.ok('V15-Z3 全程无 HTTP >= 400', logs.http.length === 0, logs.http.slice(0, 5).join(' | '));
  });

  const sum = R.summary(logs);
  fs.writeFileSync(path.resolve(__dirname, '.qa-v15-progress.log'), JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1), 'utf8');
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('qa_23_chapter_progress FATAL', e);
  process.exit(2);
});
