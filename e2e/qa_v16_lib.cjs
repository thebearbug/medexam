/**
 * QA v1.6 E2E 公共助手（只新增文件，不改任何业务代码 / 既有脚本 / 既有 lib）。
 *
 * 口径（v1.6 最终口径，写断言以此为准）：
 *  - FR-A 做题记录全局同步：G 组（seq/random/quick/chapter/type 且 filter.source 非 wrong/fav）合并全局 progress；
 *    有效答案 4 级：① 会话已判定且 ts>=progress.lastTs ② progress.attempts>0 ③ 会话草稿 ④ 未做；①/② 锁定只读。
 *    历史提示行：<p data-answer-source="history" data-inherited-answer="correct|wrong">
 *    文案「历史记录：上次答对 · 重做可清空记录后重练」/「…上次答错…」。
 *  - FR-B 章节定位（仅 PracticeSetupPage 章节弹层）：行容器 [data-chapter-key] 增 data-chapter-expanded="true|false"，
 *    滚动目标唯一带 data-chapter-anchor="true"；折叠一次生效；题库详情目录保持默认全折叠。
 *  - FR-C 最近记录：设置页卡片/首页卡片新增第 3 行 [data-recent-chapter]（章节文案），
 *    首页「继续练习」提示区新增 [data-resume-chapter]（仅 resumable.filter.chapters 非空时渲染）。
 *
 * 说明：本轮产品侧对 DOM 钩子的命名存在两套历史写法（ARCH v1.6 早期 `data-historical-answer` /
 * `data-recent-chapters` / 提示行内嵌 vs PRD 最终口径 `data-answer-source="history"` /
 * `data-recent-chapter` / 独立 `[data-resume-chapter]`）。本 lib 的读取器**同时兼容两种写法**，
 * 并在 detail 中回传实际命中的选择器，便于定位；断言只依赖"语义与文案"，不依赖某一套具体属性名。
 */
'use strict';
const path = require('path');

// 必须在 require qa_18_lib 之前由调用脚本设置 QA_PROFILE（本文件不设置，避免互相覆盖）
const H = require('./qa_18_lib.cjs');
const { L, sleep } = H;

const enc = encodeURIComponent;

/* ------------------------------------------------------------------ */
/* 导航                                                                */
/* ------------------------------------------------------------------ */

async function toBank(page, bankId, wait = 1500) {
  await L.go(page, `/bank/${bankId}`, wait);
  await L.waitText(page, /章节目录|该题库暂无题目/, 20000);
  await sleep(350);
}

async function toSetup(page, bankId, qs = '', wait = 1500) {
  await L.go(page, `/practice/${bankId}${qs ? `?${qs}` : ''}`, wait);
  await L.waitText(page, /当前范围|模式：/, 20000);
  await sleep(350);
}

async function toHome(page, wait = 1300) {
  await L.go(page, '/', wait);
  await L.waitText(page, /今日已答|还没有题库/, 20000);
  await sleep(300);
}

async function toQuizById(page, sid, wait = 1600) {
  await L.go(page, `/quiz/${sid}`, wait);
  await sleep(300);
}

/** 当前 hash 里的 quiz sid（非答题页返回 null） */
async function curSid(page) {
  const h = await page.evaluate(() => location.hash);
  const m = /^#\/quiz\/([^/?#]+)/.exec(h);
  return m ? m[1] : null;
}

/** 点设置页主按钮（开始练习 / 继续练习 / 开始模拟考试 / 继续模拟考试）→ 返回 { ok, text, sid } */
async function startPrimary(page, wait = 1800, timeout = 9000) {
  const r = await page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) =>
      /^(开始练习|继续练习|开始模拟考试|继续模拟考试)$/.test((x.innerText || '').trim()),
    );
    if (!b) return { ok: false, reason: 'no-primary' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true, text: (b.innerText || '').trim() };
  });
  await sleep(wait);
  const t0 = Date.now();
  let sid = null;
  for (;;) {
    sid = await curSid(page);
    if (sid) break;
    if (Date.now() - t0 > timeout) break;
    await sleep(150);
  }
  return { ...r, sid };
}

/* ------------------------------------------------------------------ */
/* 答题页读取                                                          */
/* ------------------------------------------------------------------ */

/**
 * 历史记录提示行（FR-A A3-5）。
 * 兼容：p[data-answer-source="history"][data-inherited-answer] / [data-historical-answer] / 纯文案兜底。
 */
async function historyInfo(page) {
  return page.evaluate(() => {
    const txt = (e) => (e.textContent || '').replace(/\s+/g, ' ').trim();
    let el =
      [...document.querySelectorAll('[data-inherited-answer]')].find((e) => /历史记录/.test(txt(e))) ||
      [...document.querySelectorAll('p[data-answer-source="history"], [data-answer-source="history"]')].find((e) => /历史记录/.test(txt(e))) ||
      [...document.querySelectorAll('[data-historical-answer]')].find((e) => /历史记录|此前已作答/.test(txt(e))) ||
      [...document.querySelectorAll('main p')].find((e) => /^历史记录：上次答/.test(txt(e))) ||
      null;
    if (!el) {
      // 兜底：任何含「历史记录：上次答」的短文本块
      el = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && /历史记录：上次答/.test(txt(e))) || null;
    }
    if (!el) return { found: false, text: '', inherited: null, selector: null };
    const t = txt(el);
    const inherited = el.getAttribute('data-inherited-answer') || (/上次答对/.test(t) ? 'correct' : /上次答错/.test(t) ? 'wrong' : null);
    const src = el.getAttribute('data-answer-source');
    return {
      found: true,
      text: t,
      inherited,
      selector: `${el.tagName.toLowerCase()}${src ? `[data-answer-source="${src}"]` : ''}${el.hasAttribute('data-inherited-answer') ? '[data-inherited-answer]' : ''}`,
      hasRetrainHint: /重做可清空记录后重练/.test(t),
    };
  });
}

/** 答题页 main 上的 data-*（v1.6 钩子；缺省返回 null，仅作 INFO / 辅助判断，不作硬断言） */
async function mainHooks(page) {
  return page.evaluate(() => {
    const m = document.querySelector('main');
    if (!m) return { found: false };
    return {
      found: true,
      mergeGlobal: m.getAttribute('data-merge-global'),
      answerSource: m.getAttribute('data-answer-source'),
      answerStatus: m.getAttribute('data-answer-status'),
    };
  });
}

/** 「提交答案」按钮是否存在（返回信息或 null） */
async function submitInfo(page) {
  return page.evaluate(() => {
    const bs = [...document.querySelectorAll('button')].filter((x) =>
      (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'),
    );
    if (bs.length === 0) return null;
    return { disable: !!bs[0].disabled, disabled: !!bs[0].disabled, text: (bs[0].textContent || '').trim() };
  });
}

/** 答题页当前题的可见状态汇总（用于「锁定只读」断言） */
async function quizState(page) {
  const body = await page.locator('body').innerText();
  const opts = await H.optStates(page);
  const hist = await historyInfo(page);
  const sub = await submitInfo(page);
  return {
    body,
    opts,
    history: hist,
    submit: sub,
    hasAnswerText: /正确答案：/.test(body),
    judgeText: /回答正确/.test(body) ? 'correct' : /回答错误/.test(body) ? 'wrong' : /尚未作答/.test(body) ? 'none' : 'absent',
    hasSelfRate: /我答对了|我答错了/.test(body),
    selfRateOk: /我答对了/.test(body),
    allDisabled: opts.length > 0 && opts.every((o) => o.disabled),
    anyDisabled: opts.some((o) => o.disabled),
    correctOpts: opts.filter((o) => o.st === 'correct').map((o) => o.letter),
    wrongOpts: opts.filter((o) => o.st === 'wrong').map((o) => o.letter),
    selectedOpts: opts.filter((o) => o.st === 'selected').map((o) => o.letter),
    isEssayHint: /简答\/主观题|我答对了|我答错了/.test(body),
  };
}

/** 当前题（session 行 + 题目行） */
const curQuiz = H.curQuiz;

/**
 * 常规作答当前题（点选 → 提交答案）。want: 'correct' | 'wrong'
 * 返回 { ok, judge, key, letter, mode, index }
 */
async function answerCurrent(page, want = 'correct', wait = 700) {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-q' };
  const letters = ['A', 'B', 'C', 'D', 'E'].slice(0, Math.max(1, q.optionCount || 5));
  const right = letters.find((l) => String(q.answer).includes(l)) || letters[0];
  const letter =
    want === 'correct' ? right : letters.find((l) => !String(q.answer).includes(l)) || letters[letters.length - 1];
  const c = await H.clickOption(page, letter);
  await sleep(240);
  const sub = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) =>
      (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'),
    );
    if (!b) return { ok: false, reason: 'no-btn' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  const body = await page.locator('body').innerText();
  const judge = /回答正确/.test(body) ? 'correct' : /回答错误/.test(body) ? 'wrong' : 'none';
  return { ok: c.ok === true && sub.ok === true, key: q.key, letter, judge, mode: q.mode, index: q.index, click: c, submit: sub };
}

/* ------------------------------------------------------------------ */
/* 答题卡读取                                                          */
/* ------------------------------------------------------------------ */

async function openSheet(page) {
  return H.clickBottom(page, '答题卡', { exact: true, wait: 500 });
}

/** 答题卡（FR-A A3-3 / A3-4）结构：统计行 / 只看错题行 / 宫格 */
async function sheetInfo(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const grid = d.querySelector('div.grid.grid-cols-5');
    const chip = d.querySelector('[data-filter="wrong"]');
    const chipRow = chip ? chip.parentElement : null;
    const mini = chipRow ? [...chipRow.children].find((e) => e !== chip) : null;
    // 统计行：chip 行或宫格的兄弟中含「已答/正确/错误/未做」或「共 N 题 · 背题」的那一行
    let statsEl = chipRow ? chipRow.previousElementSibling : null;
    if (!statsEl || !/已答|共\s*\d+\s*题/.test(statsEl.textContent || '')) {
      statsEl =
        [...d.querySelectorAll('div')].find((e) => {
          const kids = [...e.children];
          if (kids.length === 0 || kids.length > 4) return false;
          if (!kids.every((x) => x.tagName === 'SPAN')) return false;
          return /已答\s*\d+|共\s*\d+\s*题/.test(txt(e.textContent));
        }) || statsEl;
    }
    const cellState = (b) => {
      const cls = String(b.className || '');
      const ds = b.getAttribute('data-state');
      // 颜色只按**可见 class** 判定（data-state 是口径标记，背题下会话有答案也会是 correct/wrong 但视觉为中性）；
      // 蓝色用 `primary-50` / `primary-200` 的精确片段匹配，避免命中 `ring-primary-500` 里的 `primary-50`。
      let color = 'gray';
      if (/\bgreen\b|green-/.test(cls)) color = 'green';
      else if (/\bred\b|red-/.test(cls)) color = 'red';
      else if (/primary-50(\s|$)|primary-200(\s|$)/.test(cls)) color = 'blue';
      return {
        n: txt(b.textContent),
        color,
        state: ds,
        source: b.getAttribute('data-source'),
        answered: b.getAttribute('data-answered'),
        cls,
        ring: /ring-2/.test(cls),
      };
    };
    const cells = grid ? [...grid.children].map(cellState) : [];
    return {
      open: true,
      statsSpans: statsEl ? [...statsEl.children].map((e) => txt(e.textContent)) : [],
      statsText: statsEl ? txt(statsEl.textContent) : '',
      hasChip: !!chip,
      chipPressed: chip ? chip.getAttribute('aria-pressed') : null,
      miniText: mini ? txt(mini.textContent) : null,
      gridCount: cells.length,
      cells,
      labels: cells.map((c) => c.n),
      green: cells.filter((c) => c.color === 'green').length,
      red: cells.filter((c) => c.color === 'red').length,
      blue: cells.filter((c) => c.color === 'blue').length,
      gray: cells.filter((c) => c.color === 'gray').length,
      emptyText: /本次练习暂无错题/.test(d.innerText || '') ? '本次练习暂无错题' : null,
      dialogText: (d.innerText || '').replace(/\s*\n\s*/g, ' | ').trim().slice(0, 400),
    };
  });
}

/** 点「只看错题」chip */
async function clickChip(page, wait = 500) {
  const r = await page.evaluate(() => {
    const b = document.querySelector('[data-filter="wrong"]');
    if (!b) return { ok: false, reason: 'no-chip' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  return r;
}

/** 答题卡点题号（原始序号 n，1 基）→ 跳题并关闭弹层 */
async function jumpByNumber(page, n, wait = 800) {
  await openSheet(page);
  const r = await page.evaluate((num) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const grid = d.querySelector('div.grid.grid-cols-5');
    const btn = grid ? [...grid.children].find((b) => (b.textContent || '').trim() === String(num)) : null;
    if (!btn) return { ok: false, reason: 'no-item' };
    btn.click();
    return { ok: true };
  }, n);
  await sleep(wait);
  return r;
}

/** 底部栏切模式（答题卡内 [data-mode] 分段控件）：quick | seq | recite */
async function switchModeInSheet(page, mode, wait = 800) {
  if ((await H.dialogCount(page)) === 0) await openSheet(page);
  const r = await page.evaluate((m) => {
    const b = document.querySelector(`[data-mode="${m}"]`);
    if (!b) return { ok: false, reason: 'no-switch' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    if (b.getAttribute('aria-pressed') === 'true') return { ok: true, noop: true };
    b.click();
    return { ok: true };
  }, mode);
  await sleep(wait);
  if ((await H.dialogCount(page)) > 0) await H.closeSheet(page);
  return r;
}

/* ------------------------------------------------------------------ */
/* 章节树读取（FR-B）                                                   */
/* ------------------------------------------------------------------ */

/** 行列表：[{key, expanded, anchor, hasArrow, arrowLabel}] */
async function chapterRows(page, rootSel = '') {
  return page.evaluate((sel) => {
    const root = sel ? document.querySelector(sel) : document;
    if (!root) return [];
    return [...root.querySelectorAll('[data-chapter-key]')].map((row) => {
      const key = row.getAttribute('data-chapter-key');
      const exp = row.getAttribute('data-chapter-expanded');
      const line = row.firstElementChild;
      const btns = line ? [...line.querySelectorAll('button')] : [];
      const arrow = btns.find((b) => ['展开', '收起'].includes(b.getAttribute('aria-label')));
      const r = line ? line.getBoundingClientRect() : null;
      return {
        key,
        expanded: exp === 'true' ? true : exp === 'false' ? false : null,
        anchor: row.getAttribute('data-chapter-anchor') === 'true',
        hasArrow: !!arrow,
        arrowLabel: arrow ? arrow.getAttribute('aria-label') : null,
        top: r ? +r.top.toFixed(1) : null,
        bottom: r ? +r.bottom.toFixed(1) : null,
        text: (line ? line.innerText || '' : '').replace(/\s+/g, ' ').trim().slice(0, 60),
      };
    });
  }, rootSel);
}

/** 章节弹层（Sheet）内的行列表 */
const sheetRows = (page) => chapterRows(page, '[role="dialog"]');

/** 点某行的箭头（不传 want 则直接点），返回 { ok, before, after } */
async function clickArrow(page, key, opts = {}) {
  const want = opts.want || null; // '展开' | '收起' | null
  const r = await page.evaluate(
    ({ k, w }) => {
      const row = [...document.querySelectorAll('[data-chapter-key]')].find((el) => el.getAttribute('data-chapter-key') === k);
      if (!row) return { ok: false, reason: 'no-row' };
      const line = row.firstElementChild;
      const arrow = [...line.querySelectorAll('button')].find((b) => ['展开', '收起'].includes(b.getAttribute('aria-label')));
      if (!arrow) return { ok: false, reason: 'no-arrow' };
      const label = arrow.getAttribute('aria-label');
      if (w && label !== w) return { ok: false, reason: 'label-mismatch', label };
      arrow.click();
      return { ok: true, label };
    },
    { k: key, w: want },
  );
  await sleep(opts.wait ?? 600);
  return r;
}

/** 点某行章节名（行按钮，非箭头） */
async function clickRowName(page, key, opts = {}) {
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
  await sleep(opts.wait ?? 700);
  return r;
}

/** 章节弹层滚动容器 + anchor 行可视性量测 */
async function focusGeometry(page, anchorKey) {
  return page.evaluate((k) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const rows = [...d.querySelectorAll('[data-chapter-key]')];
    const anchors = rows.filter((r) => r.getAttribute('data-chapter-anchor') === 'true');
    const target = k ? rows.find((r) => r.getAttribute('data-chapter-key') === k) : anchors[0];
    // 最近的纵向可滚动祖先
    let scroller = null;
    if (target) {
      let cur = target.parentElement;
      while (cur && cur !== d && cur !== document.body) {
        const oy = getComputedStyle(cur).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 1) {
          scroller = cur;
          break;
        }
        cur = cur.parentElement;
      }
    }
    const dr = d.getBoundingClientRect();
    const box = scroller ? scroller.getBoundingClientRect() : dr;
    const tr = target ? target.getBoundingClientRect() : null;
    return {
      open: true,
      rowCount: rows.length,
      anchorCount: anchors.length,
      anchorKeys: anchors.map((r) => r.getAttribute('data-chapter-key')),
      scrollerFound: !!scroller,
      scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
      scrollHeight: scroller ? scroller.scrollHeight : null,
      clientHeight: scroller ? scroller.clientHeight : null,
      box: { top: +box.top.toFixed(1), bottom: +box.bottom.toFixed(1), left: +box.left.toFixed(1), right: +box.right.toFixed(1) },
      target: tr ? { top: +tr.top.toFixed(1), bottom: +tr.bottom.toFixed(1), h: +tr.height.toFixed(1) } : null,
      visible: tr ? tr.top >= box.top - 1 && tr.bottom <= box.bottom + 1 : false,
      pageScrollY: Math.round(window.scrollY),
      innerW: window.innerWidth,
      docScrollW: document.documentElement.scrollWidth,
    };
  }, anchorKey || '');
}

/* ------------------------------------------------------------------ */
/* FR-B 设置页章节弹层（SelectorCard / Sheet / 滚动）                    */
/* ------------------------------------------------------------------ */

/** 等待章节树行就绪（避免冷启动 seed 未完成时读到空树） */
async function waitChapterRows(page, min = 1, timeout = 25000) {
  const t0 = Date.now();
  let n = 0;
  for (;;) {
    n = await page.locator('[data-chapter-key]').count();
    if (n >= min) break;
    if (Date.now() - t0 > timeout) break;
    await sleep(200);
  }
  return n;
}

/** 设置页「章节」SelectorCard 的值文本 */
async function chaptersCardValue(page) {
  return page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].filter((x) => {
      const first = x.querySelector('span span');
      return first && (first.textContent || '').trim() === '章节';
    })[0];
    if (!b) return null;
    const spans = [...b.querySelectorAll('span')].filter((s) => !s.querySelector('span'));
    return spans.length ? (spans[spans.length - 1].textContent || '').replace(/\s+/g, ' ').trim() : (b.innerText || '').trim();
  });
}

/** 点开设置页「章节」SelectorCard → 章节弹层；返回 { ok, title } */
async function openChapterSheet(page, wait = 900) {
  const r = await page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].filter((x) => {
      const first = x.querySelector('span span');
      return first && (first.textContent || '').trim() === '章节';
    })[0];
    if (!b) return { ok: false, reason: 'no-card' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  const title = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    const h = d ? d.querySelector('h3') : null;
    return h ? (h.textContent || '').trim() : null;
  });
  return { ...r, title };
}

/** 点章节弹层底部「完成」按钮（关闭弹层并保留选中） */
async function clickSheetDone(page, wait = 650) {
  const r = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const b = [...d.querySelectorAll('button')].find((x) => /^完成/.test((x.textContent || '').trim()));
    if (!b) return { ok: false, reason: 'no-done' };
    b.click();
    return { ok: true, text: (b.textContent || '').trim() };
  });
  await sleep(wait);
  return r;
}

/** 章节弹层的滚动/定位快照（不依赖 anchor 是否存在） */
async function sheetScroll(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const h = d.querySelector('h3');
    const sc = [...d.querySelectorAll('div')].find((e) => {
      const oy = getComputedStyle(e).overflowY;
      return (oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 1;
    });
    const rows = [...d.querySelectorAll('[data-chapter-key]')];
    return {
      open: true,
      title: h ? (h.textContent || '').trim() : '',
      scrollerFound: !!sc,
      scrollTop: sc ? Math.round(sc.scrollTop) : 0,
      scrollHeight: sc ? sc.scrollHeight : null,
      clientHeight: sc ? sc.clientHeight : null,
      maxScroll: sc ? Math.max(0, sc.scrollHeight - sc.clientHeight) : 0,
      rowCount: rows.length,
      topRows: rows.filter((r) => r.getAttribute('data-chapter-expanded') === 'true').length,
      anchorKeys: rows.filter((r) => r.getAttribute('data-chapter-anchor') === 'true').map((r) => r.getAttribute('data-chapter-key')),
      subRowCount: rows.filter((r) => String(r.getAttribute('data-chapter-key') || '').includes(' / ')).length,
    };
  });
}

/** 某行的完整状态（弹层内） */
async function sheetRow(page, key) {
  const rows = await chapterRows(page, '[role="dialog"]');
  return rows.find((r) => r.key === key) || null;
}

/* ------------------------------------------------------------------ */
/* 最近记录章节文案（FR-C）                                             */
/* ------------------------------------------------------------------ */

/**
 * 读取最近记录/继续练习的章节文案元素。
 * 兼容 PRD 最终口径 [data-recent-chapter] / [data-resume-chapter] 与 ARCH 早期 [data-recent-chapters]；
 * 并回传该行相对卡片的位置（是否最后一行）与文本，供「章节文案是卡片最后一行」的断言使用。
 */
async function labelEls(page, which = 'recent') {
  return page.evaluate((w) => {
    const sel =
      w === 'resume'
        ? '[data-resume-chapter], [data-resume-chapters]'
        : '[data-recent-chapter], [data-recent-chapters]';
    return [...document.querySelectorAll(sel)].map((e) => {
      const b = e.getBoundingClientRect();
      const card = e.closest('button') || e.parentElement;
      const lines = card ? [...card.querySelectorAll('span, p')].filter((x) => !x.querySelector('span,p')) : [];
      const last = lines.length ? lines[lines.length - 1] : null;
      return {
        text: (e.textContent || '').replace(/\s+/g, ' ').trim(),
        attr: e.getAttribute('data-recent-chapters') || e.getAttribute('data-recent-chapter') || e.getAttribute('data-resume-chapter') || '',
        title: e.getAttribute('title') || '',
        tag: e.tagName,
        isLastLine: last ? last === e : null,
        h: +b.height.toFixed(1),
        sw: e.scrollWidth,
        cw: e.clientWidth,
        whiteSpace: getComputedStyle(e).whiteSpace,
        cls: String(e.className || ''),
      };
    });
  }, which);
}

/** 首页「继续练习」提示区（主按钮下方文本 + 是否有第二行元素） */
async function resumeHint(page) {
  return page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /继续练习|继续模拟考试/.test((b.innerText || '').trim()));
    const section = btn ? btn.closest('section') : null;
    if (!section) return { found: false };
    const ps = [...section.querySelectorAll('p')].map((p) => (p.innerText || '').replace(/\s+/g, ' ').trim());
    const el = section.querySelector('[data-resume-chapter], [data-resume-chapters]');
    return {
      found: true,
      lines: ps,
      hasEl: !!el,
      elText: el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null,
      elAttr: el ? el.getAttribute('data-resume-chapter') || el.getAttribute('data-resume-chapters') || '' : null,
      elTitle: el ? el.getAttribute('title') || '' : '',
      elInViewport: el ? el.getBoundingClientRect().width > 0 : null,
      html: section.innerText.replace(/\s*\n\s*/g, ' | ').slice(0, 240),
    };
  });
}

/** 首页「最近学习记录」卡片列表（行 1 / 行 2 / 行 3 + 章节文案元素） */
async function homeRecentCards(page) {
  return page.evaluate(() => {
    const head = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && (e.textContent || '').trim() === '最近学习记录');
    if (!head) return { has: false, cards: [] };
    const box = head.parentElement;
    const cards = [...box.querySelectorAll('button')].map((b) => {
      const lines = [...b.querySelectorAll('span')].filter((s) => !s.querySelector('span') && (s.textContent || '').trim());
      const r = b.getBoundingClientRect();
      const label = b.querySelector('[data-recent-chapter], [data-recent-chapters]');
      return {
        lines: lines.map((l) => (l.textContent || '').replace(/\s+/g, ' ').trim()),
        text: (b.innerText || '').replace(/\s*\n\s*/g, ' | ').trim(),
        h: +r.height.toFixed(1),
        hasLabel: !!label,
        labelText: label ? (label.textContent || '').replace(/\s+/g, ' ').trim() : null,
        labelTitle: label ? label.getAttribute('title') || '' : null,
      };
    });
    return { has: true, cards };
  });
}

/** 设置页「最近练习记录」卡片（行文本 + 章节文案元素） */
async function setupRecentCards(page) {
  return page.evaluate(() => {
    const head = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && (e.textContent || '').trim() === '最近练习记录');
    if (!head) return { has: false, cards: [] };
    const box = head.parentElement;
    const cards = [...box.querySelectorAll('button')].map((b) => {
      const lines = [...b.querySelectorAll('span')].filter((s) => !s.querySelector('span') && (s.textContent || '').trim());
      const r = b.getBoundingClientRect();
      const label = b.querySelector('[data-recent-chapter], [data-recent-chapters]');
      return {
        lines: lines.map((l) => (l.textContent || '').replace(/\s+/g, ' ').trim()),
        text: (b.innerText || '').replace(/\s*\n\s*/g, ' | ').trim(),
        h: +r.height.toFixed(1),
        hasLabel: !!label,
        labelText: label ? (label.textContent || '').replace(/\s+/g, ' ').trim() : null,
        labelTitle: label ? label.getAttribute('title') || '' : null,
      };
    });
    return { has: true, cards };
  });
}

/** 首页「最近学习章节」卡（回归 FR-C C5） */
async function homeLastChapter(page) {
  return page.evaluate(() => {
    const head = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && (e.textContent || '').trim() === '最近学习章节');
    if (!head) return { has: false };
    const btn = head.parentElement ? head.parentElement.querySelector('button') : null;
    if (!btn) return { has: false };
    const lines = [...btn.querySelectorAll('span')].filter((s) => !s.querySelector('span') && (s.textContent || '').trim());
    return { has: true, lines: lines.map((l) => (l.textContent || '').replace(/\s+/g, ' ').trim()), text: (btn.innerText || '').replace(/\s*\n\s*/g, ' | ').trim() };
  });
}

/** 完成总结/完成页的「范围内已做 a / N 题」（FR-A A8，[data-range-done]） */
async function rangeDone(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-range-done]');
    if (el) return { found: true, text: (el.textContent || '').replace(/\s+/g, ' ').trim(), selector: '[data-range-done]' };
    const m = /范围内已做\s*\d+\s*\/\s*\d+\s*题/.exec(document.body.innerText || '');
    return { found: !!m, text: m ? m[0] : '', selector: m ? '(text-fallback)' : null };
  });
}

/* ------------------------------------------------------------------ */
/* DB 快照                                                            */
/* ------------------------------------------------------------------ */

/** progress / attempts / daily / sessions 内容指纹（校验"不写库"） */
async function dbFp(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const names = ['progress', 'attempts', 'daily', 'sessions'];
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(names, 'readonly');
          const out = {};
          let left = names.length;
          for (const n of names) {
            const g = tx.objectStore(n).getAll();
            g.onsuccess = () => {
              const rows = g.result || [];
              out[n] = { count: rows.length, json: JSON.stringify(rows) };
              if (--left === 0) {
                db.close();
                res(out);
              }
            };
            g.onerror = () => rej(g.error);
          }
        };
      }),
  );
}

const sameFp = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** 只比较三张答题表（progress/attempts/daily）的内容 */
const sameAnswersFp = (a, b) =>
  JSON.stringify([a.progress, a.attempts, a.daily]) === JSON.stringify([b.progress, b.attempts, b.daily]);

/**
 * 期望值：某组 items 的「合并后已答态」（独立实现 v1.6 A1 口径：只读 progress.attempts / lastCorrect）。
 * progressRows: 来自 H.progressRows(page, bankId) 的行数组。
 */
function expectedMerged(items, progressRows) {
  const map = new Map();
  for (const p of progressRows) map.set(p.key, p);
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  const wrongKeys = [];
  const answeredKeys = [];
  for (const k of items) {
    const p = map.get(k);
    if (p && (p.attempts || 0) > 0) {
      answered++;
      answeredKeys.push(k);
      if (p.lastCorrect === true) correct++;
      else {
        wrong++;
        wrongKeys.push(k);
      }
    }
  }
  return {
    total: items.length,
    answered,
    correct,
    wrong,
    unanswered: items.length - answered,
    answeredKeys,
    wrongKeys,
    statsSpans: [`已答 ${answered}`, `正确 ${correct}`, `错误 ${wrong}`, `未做 ${items.length - answered}`],
  };
}

/** 第一道未做的下标（v1.6 A4；全部已做 / 空 → 0） */
function firstUnanswered(items, progressRows) {
  const map = new Map();
  for (const p of progressRows) map.set(p.key, p);
  for (let i = 0; i < items.length; i++) {
    const p = map.get(items[i]);
    if (!(p && (p.attempts || 0) > 0)) return i;
  }
  return 0;
}

/** 「第 x / N 题」 */
const curIndex = H.curIndex;
const waitIndex = H.waitIndex;

/** 表行数（8 表） */
const allCounts = H.allCounts;
const pickCounts = (c) => ({
  progress: c.progress,
  attempts: c.attempts,
  daily: c.daily,
  sessions: c.sessions,
  kv: c.kv,
  banks: c.banks,
  questions: c.questions,
});

/* ------------------------------------------------------------------ */
/* 兼容旧命名导出（其余沿用 qa_18_lib / qa_17_lib / qa_lib）             */
/* ------------------------------------------------------------------ */

module.exports = {
  ...H,
  enc,
  toBank,
  toSetup,
  toHome,
  toQuizById,
  curSid,
  startPrimary,
  historyInfo,
  mainHooks,
  submitInfo,
  quizState,
  answerCurrent,
  openSheet,
  sheetInfo,
  clickChip,
  jumpByNumber,
  switchModeInSheet,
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
  labelEls,
  resumeHint,
  homeRecentCards,
  setupRecentCards,
  homeLastChapter,
  rangeDone,
  dbFp,
  sameFp,
  sameAnswersFp,
  expectedMerged,
  firstUnanswered,
  pickCounts,
};
