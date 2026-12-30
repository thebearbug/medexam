/**
 * QA v1.7 E2E 公共助手（只新增，不改任何业务代码 / 既有 lib）。
 *
 * 口径来源：docs/PRD-v1.7-答题体验增强与页面状态记忆.md（验收 59–102）、
 *           docs/ARCH-v1.7-答题体验增强与页面状态记忆.md（§13 既有脚本处置）。
 *
 * 提供：
 *  - localStorage UI 记忆读写（medexam.ui.*）：clearUiMemory / uiKeys / uiJson
 *  - 滚动：scrollY / scrollToY / scrollBottom
 *  - 答题数据隔离：purgeAnswerData（只清 progress/attempts/daily/sessions，便于脚本可重复运行）
 *  - 零写库快照：retrySnap / snapDiff（只比 progress/attempts/daily/kv/banks + sessions.answers/count）
 *  - 设置页 SelectorCard / 模式弹层 / 题型弹层（data-type-option / data-type-count）
 *  - ChapterTree 行状态（count / checked / expanded）
 *  - 合成 TouchEvent 滑动（headless Chrome 390×844）
 *  - 错题重练 DOM 读取（data-retry-* / data-action="retry-wrong" / data-filter）
 *  - ToggleRow（role=switch）/ 主区域按钮点击
 */
'use strict';
const H = require('./qa_v16_lib.cjs');
const { L, sleep } = H;
const enc = encodeURIComponent;

/* ------------------------------------------------------------------ */
/* UI 记忆 / 滚动                                                      */
/* ------------------------------------------------------------------ */

async function clearUiMemory(page) {
  return page.evaluate(() => {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('medexam.ui.'));
    for (const k of keys) localStorage.removeItem(k);
    return keys.length;
  });
}

async function uiKeys(page) {
  return page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('medexam.ui.')).sort());
}

async function uiJson(page, key) {
  return page.evaluate((k) => {
    try {
      const raw = localStorage.getItem(k);
      return raw == null ? null : JSON.parse(raw);
    } catch (e) {
      return '__bad__';
    }
  }, key);
}

async function scrollY(page) {
  return page.evaluate(() => Math.round(window.scrollY || 0));
}

async function scrollToY(page, y) {
  await page.evaluate((v) => window.scrollTo(0, v), y);
  await sleep(180);
  return scrollY(page);
}

async function scrollBottom(page) {
  await page.evaluate(() => {
    const max = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight || 0 : 0);
    window.scrollTo(0, Math.max(0, max));
  });
  await sleep(220);
  return scrollY(page);
}

/* ------------------------------------------------------------------ */
/* 答题数据隔离（测试侧复位；不动 banks / questions / kv）               */
/* ------------------------------------------------------------------ */

async function purgeAnswerData(page) {
  const ok = await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const req = indexedDB.open('medexam');
        req.onerror = () => rej(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['progress', 'attempts', 'daily', 'sessions'], 'readwrite');
          for (const s of ['progress', 'attempts', 'daily', 'sessions']) tx.objectStore(s).clear();
          tx.oncomplete = () => {
            db.close();
            res(true);
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
  );
  await sleep(260);
  // 测试侧复位补充：直接清库不经过 Dexie 写路径，页面内存里的 useLiveQuery 快照
  // （如 QuizPage 的 progressMap，依赖 [bankId] 不重算）不会收到变更事件；
  // 整页重载让页面内存与库状态对齐，避免「库已清空但界面仍显示历史记录」的假失败。
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(650);
  } catch (e) {
    /* ignore */
  }
  return ok;
}

/**
 * v1.7 零写库快照：progress / attempts / daily / kv / banks 整表 JSON；
 * sessions 只记录每条 id → answers JSON（index / elapsedMs / updatedAt 允许变化）。
 */
async function retrySnap(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const names = ['progress', 'attempts', 'daily', 'kv', 'banks', 'sessions'];
          const tx = db.transaction(names, 'readonly');
          const out = { sessionsAnswers: {}, sessionsIndex: {}, sessionsMode: {} };
          let left = names.length;
          for (const n of names) {
            const g = tx.objectStore(n).getAll();
            g.onsuccess = () => {
              const rows = g.result || [];
              if (n === 'sessions') {
                out.sessionsCount = rows.length;
                for (const s of rows) {
                  out.sessionsAnswers[s.id] = JSON.stringify(s.answers || {});
                  out.sessionsIndex[s.id] = s.index;
                  out.sessionsMode[s.id] = s.mode;
                }
              } else {
                out[n] = JSON.stringify(rows);
                out[n + 'Count'] = rows.length;
              }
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

/** 快照差异（严格比对 progress/attempts/daily/kv/banks 与 sessions.answers 内容与条数） */
function snapDiff(a, b) {
  const diffs = [];
  for (const k of ['progress', 'attempts', 'daily', 'kv', 'banks', 'sessionsCount']) {
    if (a[k] !== b[k]) diffs.push(`${k} 变化`);
  }
  const ids = new Set([...Object.keys(a.sessionsAnswers || {}), ...Object.keys(b.sessionsAnswers || {})]);
  for (const id of ids) {
    if (a.sessionsAnswers[id] !== b.sessionsAnswers[id]) diffs.push(`sessions.answers[${id}] 变化`);
  }
  return diffs;
}

/* ------------------------------------------------------------------ */
/* 设置页：SelectorCard / 模式弹层 / 题型弹层                            */
/* ------------------------------------------------------------------ */

async function cardInfo(page, label) {
  return page.evaluate((lb) => {
    const b = [...document.querySelectorAll('main button')].filter((x) => {
      const first = x.querySelector('span span');
      return first && (first.textContent || '').trim() === lb;
    })[0];
    if (!b) return null;
    const spans = [...b.querySelectorAll('span')].filter((s) => !s.querySelector('span'));
    return {
      label: lb,
      value: spans.length ? (spans[spans.length - 1].textContent || '').replace(/\s+/g, ' ').trim() : (b.innerText || '').trim(),
      disabled: !!b.disabled,
    };
  }, label);
}

async function openCard(page, label, wait = 850) {
  const r = await page.evaluate((lb) => {
    const b = [...document.querySelectorAll('main button')].filter((x) => {
      const first = x.querySelector('span span');
      return first && (first.textContent || '').trim() === lb;
    })[0];
    if (!b) return { ok: false, reason: 'no-card' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  }, label);
  await sleep(wait);
  return r;
}

/** 模式弹层（或任意弹层）标题 + 可点按钮（去重后文本） */
async function modeSheetInfo(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const h = d.querySelector('h3');
    const rows = [...d.querySelectorAll('button')]
      .map((b) => ({
        spans: [...b.querySelectorAll('span')]
          .filter((s) => s.children.length === 0)
          .map((s) => (s.textContent || '').trim())
          .filter(Boolean),
        text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        disabled: !!b.disabled,
      }))
      .filter((x) => x.spans.length > 0);
    return { open: true, title: h ? (h.textContent || '').trim() : null, rows };
  });
}

async function pickMode(page, label, wait = 750) {
  const r = await page.evaluate((lb) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-dialog' };
    const b = [...d.querySelectorAll('button')].find((x) =>
      [...x.querySelectorAll('span')].some((s) => s.children.length === 0 && (s.textContent || '').trim() === lb),
    );
    if (!b) return { ok: false, reason: 'no-btn' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  }, label);
  await sleep(wait);
  return r;
}

/** 题型弹层内容（PRD 59–64） */
async function typeSheetInfo(page) {
  return page.evaluate(() => {
    const d = document.querySelector('[data-type-sheet="1"]');
    if (!d) return { open: false };
    const dlg = d.closest('[role="dialog"]') || d;
    const h = dlg.querySelector('h3');
    const read = (b) => {
      const opt = b.getAttribute('data-type-option');
      const cnt = b.querySelector('[data-type-count]');
      const cls = String(b.className || '');
      const mark = [...b.querySelectorAll('span')].find(
        (s) => /rounded-md/.test(String(s.className || '')) && /border/.test(String(s.className || '')),
      );
      return {
        opt,
        count: cnt ? Number((cnt.textContent || '').trim()) : null,
        countAttr: cnt ? cnt.getAttribute('data-type-count') : null,
        text: (b.innerText || '').replace(/\s+/g, ' ').trim(),
        cls,
        active: /border-primary-500/.test(cls) && /bg-primary-50/.test(cls),
        checked: mark ? /bg-primary-600/.test(String(mark.className || '')) : null,
      };
    };
    const opts = [...d.querySelectorAll('button[data-type-option]')].map(read);
    const all = opts.find((o) => o.opt === 'all') || null;
    const rows = opts.filter((o) => o.opt !== 'all');
    const buttons = [...dlg.querySelectorAll('button')].map((b) => (b.innerText || '').replace(/\s+/g, ' ').trim());
    const doneText = buttons.find((t) => /^完成/.test(t)) || null;
    return {
      open: true,
      title: h ? (h.textContent || '').trim() : null,
      all,
      rows,
      sum: rows.reduce((s, r) => s + (r.count || 0), 0),
      doneText,
      scroll: { sw: dlg.scrollWidth, cw: dlg.clientWidth },
      text: (dlg.innerText || '').replace(/\s*\n\s*/g, ' | ').slice(0, 600),
    };
  });
}

async function openTypeSheet(page, wait = 950) {
  const r = await openCard(page, '题型', wait);
  const info = await typeSheetInfo(page);
  return { ...r, ...info };
}

async function clickTypeOption(page, opt, wait = 350) {
  const r = await page.evaluate((o) => {
    const d = document.querySelector('[data-type-sheet="1"]');
    if (!d) return { ok: false, reason: 'no-sheet' };
    const b = d.querySelector(`button[data-type-option="${o}"]`);
    if (!b) return { ok: false, reason: 'no-opt' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  }, opt);
  await sleep(wait);
  return r;
}

/* ------------------------------------------------------------------ */
/* ChapterTree 行状态（含徽标 / 勾选态）                                  */
/* ------------------------------------------------------------------ */

async function treeInfo(page, rootSel = '') {
  return page.evaluate((sel) => {
    const root = sel ? document.querySelector(sel) : document;
    if (!root) return { hasTree: false, rows: [] };
    const rows = [...root.querySelectorAll('[data-chapter-key]')].map((row) => {
      const line = row.firstElementChild;
      const btns = line ? [...line.querySelectorAll('button')] : [];
      const arrow = btns.find((b) => ['展开', '收起'].includes(b.getAttribute('aria-label')));
      const main = btns.find((b) => !b.getAttribute('aria-label'));
      const mark = main
        ? [...main.querySelectorAll('span')].find(
            (s) => /rounded-md/.test(String(s.className || '')) && /border/.test(String(s.className || '')),
          )
        : null;
      const cnt = main ? main.querySelector('[data-node-count]') : null;
      const markCls = mark ? String(mark.className || '') : '';
      return {
        key: row.getAttribute('data-chapter-key'),
        expanded: row.getAttribute('data-chapter-expanded') === 'true',
        hasArrow: !!arrow,
        arrowLabel: arrow ? arrow.getAttribute('aria-label') : null,
        checked: mark ? /bg-primary-600/.test(markCls) : null,
        partial: mark ? /border-primary-400/.test(markCls) && !/bg-primary-600/.test(markCls) : null,
        count: cnt ? Number((cnt.textContent || '').trim()) : null,
        countAttr: cnt ? cnt.getAttribute('data-node-count') : null,
        text: (main ? main.innerText || '' : '').replace(/\s+/g, ' ').trim().slice(0, 60),
      };
    });
    return { hasTree: !!root.querySelector('[data-chapter-tree]'), rows };
  }, rootSel);
}

/* ------------------------------------------------------------------ */
/* 合成 TouchEvent 滑动（headless Chrome）                              */
/* ------------------------------------------------------------------ */

/**
 * 在页面内派发 touchstart → touchend（可选 touchcancel）并返回 defaultPrevented。
 * target: 'main'（默认，派发到 main[data-swipe-root]）| 'option'（派发到第一个选项按钮）
 * fingers: 2 = 双指（touchstart touches.length=2 → 应被忽略）
 * thenClick: 同一 evaluate 内 touchend 后立即点击指定字母选项（验证 300ms 误触抑制）
 */
async function touchSwipe(page, opts = {}) {
  const {
    dx = -120,
    dy = 0,
    x0 = 200,
    y0 = 420,
    target = 'main',
    fingers = 1,
    thenClick = null,
    cancel = false,
    wait = 500,
  } = opts;
  const r = await page.evaluate(
    ({ dx, dy, x0, y0, target, fingers, thenClick, cancel }) => {
      const main = document.querySelector('main[data-swipe-root]') || document.querySelector('main');
      if (!main) return { ok: false, reason: 'no-main' };
      let el = main;
      if (target === 'option') {
        const b = [...document.querySelectorAll('main button')].find((x) => {
          const sp = x.querySelector('span.rounded-full');
          return sp && /^[A-E]$/.test((sp.textContent || '').trim());
        });
        if (!b) return { ok: false, reason: 'no-option' };
        el = b;
      }
      const rect = el.getBoundingClientRect();
      let sx = x0;
      let sy = y0;
      if (target === 'option') {
        sx = Math.round(rect.left + rect.width / 2);
        sy = Math.round(rect.top + Math.min(28, Math.max(10, rect.height / 2)));
      }
      sx = Math.max(10, Math.min(window.innerWidth - 10, sx));
      sy = Math.max(10, Math.min(window.innerHeight - 20, sy));
      const mk = (id, x, y) =>
        new Touch({
          identifier: id,
          target: el,
          clientX: x,
          clientY: y,
          pageX: x + window.scrollX,
          pageY: y + window.scrollY,
        });
      const st = [mk(1, sx, sy)];
      if (fingers > 1) st.push(mk(2, sx + 24, sy));
      el.dispatchEvent(
        new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: st, targetTouches: st, changedTouches: st }),
      );
      const end1 = mk(1, sx + dx, sy + dy);
      const rest = fingers > 1 ? [st[1]] : [];
      const ev = new TouchEvent(cancel ? 'touchcancel' : 'touchend', {
        bubbles: true,
        cancelable: true,
        touches: cancel ? [] : rest,
        targetTouches: cancel ? [] : rest,
        changedTouches: [end1],
      });
      el.dispatchEvent(ev);
      let clicked = null;
      if (thenClick) {
        const b = [...document.querySelectorAll('main button')].find((x) => {
          const sp = x.querySelector('span.rounded-full');
          return sp && (sp.textContent || '').trim() === thenClick;
        });
        if (b) {
          b.click();
          clicked = true;
        }
      }
      return {
        ok: true,
        prevented: ev.defaultPrevented,
        start: [sx, sy],
        targetTag: el.tagName,
        clicked,
      };
    },
    { dx, dy, x0, y0, target, fingers, thenClick, cancel },
  );
  await sleep(wait);
  return r;
}

/* ------------------------------------------------------------------ */
/* 错题重练 DOM（PRD 76–81）                                           */
/* ------------------------------------------------------------------ */

async function retryInfo(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop() || null;
    const btn = document.querySelector('[data-action="retry-wrong"]');
    const chip = document.querySelector('[data-filter="wrong"]');
    const main = document.querySelector('main');
    const banner = document.querySelector('[data-retry-banner]');
    const orig = document.querySelector('[data-retry-original]');
    const hist = document.querySelector('[data-answer-source="history"]');
    let info = {
      exists: false,
      dialogOpen: !!d,
      retryMode: main ? main.getAttribute('data-retry-mode') : null,
      banner: banner ? (banner.textContent || '').trim() : null,
      original: orig
        ? {
            kind: orig.getAttribute('data-retry-original'),
            selected: orig.getAttribute('data-original-selected'),
            text: (orig.textContent || '').trim(),
          }
        : null,
      hasHistory: !!hist,
      chipExists: !!chip,
      chipPressed: chip ? chip.getAttribute('aria-pressed') : null,
    };
    if (btn) {
      const row = btn.parentElement;
      const kids = row ? [...row.children] : [];
      const cls = String(btn.className || '');
      const filters = d ? [...d.querySelectorAll('[data-filter]')] : [];
      info = {
        ...info,
        exists: true,
        text: (btn.innerText || '').replace(/\s+/g, ' ').trim(),
        ariaPressed: btn.getAttribute('aria-pressed'),
        hasDataFilter: btn.hasAttribute('data-filter'),
        filterCount: filters.length,
        filtersOnlyWrong: filters.length === 1 && filters[0] === chip,
        isLastChild: kids.length ? kids[kids.length - 1] === btn : null,
        rowChildren: kids.length,
        active: /bg-primary-600/.test(cls) && /text-white/.test(cls),
        inactive: /border-slate-200/.test(cls) && /bg-white/.test(cls),
        cls: cls.slice(0, 180),
      };
    }
    return info;
  });
}

async function clickRetry(page, wait = 550) {
  const r = await page.evaluate(() => {
    const b = document.querySelector('[data-action="retry-wrong"]');
    if (!b) return { ok: false, reason: 'not-found' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  return r;
}

/* ------------------------------------------------------------------ */
/* ToggleRow / 主区域按钮 / 弹层内文案                                   */
/* ------------------------------------------------------------------ */

async function toggleRow(page, label, wait = 450) {
  const r = await page.evaluate((lb) => {
    const sw = [...document.querySelectorAll('main [role="switch"]')].find((b) =>
      (b.innerText || '').includes(lb),
    );
    if (!sw) return { ok: false, reason: 'not-found' };
    const before = sw.getAttribute('aria-checked');
    sw.click();
    return { ok: true, before };
  }, label);
  await sleep(wait);
  const after = await page.evaluate((lb) => {
    const sw = [...document.querySelectorAll('main [role="switch"]')].find((b) =>
      (b.innerText || '').includes(lb),
    );
    return sw ? sw.getAttribute('aria-checked') : null;
  }, label);
  return { ...r, after };
}

async function clickMainBtn(page, text, opts = {}) {
  const exact = !!opts.exact;
  const r = await page.evaluate(
    ({ t, ex }) => {
      const b = [...document.querySelectorAll('main button')].find((x) => {
        const s = (x.innerText || '').replace(/\s+/g, ' ').trim();
        return ex ? s === t : s.includes(t);
      });
      if (!b) return { ok: false, reason: 'not-found' };
      if (b.disabled) return { ok: false, reason: 'disabled' };
      b.click();
      return { ok: true };
    },
    { t: text, ex: exact },
  );
  await sleep(opts.wait ?? 500);
  return r;
}

/** 当前可见主区域的 data-answer-status 等 <main> 钩子 */
async function quizHooks(page) {
  return page.evaluate(() => {
    const m = document.querySelector('main');
    if (!m) return { found: false };
    return {
      found: true,
      answerStatus: m.getAttribute('data-answer-status'),
      retryMode: m.getAttribute('data-retry-mode'),
      mergeGlobal: m.getAttribute('data-merge-global'),
      swipeArea: m.getAttribute('data-swipe-area'),
      swipeRoot: m.getAttribute('data-swipe-root'),
    };
  });
}

/* ------------------------------------------------------------------ */
/* 错题本（筛选记忆 / 章节树 / 题库切换）                                */
/* ------------------------------------------------------------------ */

const BANK_NAMES = ['全部题库', '内科学', '外科学', '全科医学概论', '神经病学'];

async function wrongPageInfo(page) {
  return page.evaluate((names) => {
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const labels = [];
    const seen = new Set();
    for (const s of [...document.querySelectorAll('main span')]) {
      const t = txt(s.textContent);
      if (!/^(章节：|题型：|含已掌握$)/.test(t)) continue;
      /* 外层 span 与其内层纯文本 span 文案相同 → 去重，只保留一条 */
      if (seen.has(t)) continue;
      seen.add(t);
      labels.push(t);
    }
    const items = [...document.querySelectorAll('main button')].filter((b) => /错\s*\d+\s*次/.test(txt(b.innerText)));
    const head = document.querySelector('header');
    const bankBtn = [...document.querySelectorAll('main button')].find((b) => names.includes(txt(b.innerText)));
    return {
      header: head ? txt(head.innerText) : '',
      bankName: bankBtn ? txt(bankBtn.innerText) : null,
      labels,
      listCount: items.length,
      filterDot: !!document.querySelector('button[aria-label="筛选"] span.bg-primary-600'),
      hasClear: [...document.querySelectorAll('main button')].some((b) => txt(b.innerText) === '清空'),
      hasBatch: [...document.querySelectorAll('main button')].some((b) => ['批量', '完成'].includes(txt(b.innerText))),
      hasPractice: [...document.querySelectorAll('main button')].some((b) => /错题练习|准备中/.test(txt(b.innerText))),
      body: txt(document.querySelector('main') ? document.querySelector('main').innerText : ''),
    };
  }, BANK_NAMES);
}

/** 错题本「选择题库」弹层：打开当前题库切换并选一项 */
async function wrongBankPick(page, name, wait = 850) {
  const opened = await page.evaluate((names) => {
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const b = [...document.querySelectorAll('main button')].find((x) => names.includes(txt(x.innerText)));
    if (!b) return { ok: false, reason: 'no-switch' };
    b.click();
    return { ok: true };
  }, BANK_NAMES);
  await sleep(520);
  const picked = await page.evaluate((nm) => {
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-sheet' };
    const b = [...d.querySelectorAll('button')].find((x) =>
      [...x.querySelectorAll('span')].some((s) => s.children.length === 0 && txt(s.textContent) === nm),
    );
    if (!b) return { ok: false, reason: 'no-item' };
    b.click();
    return { ok: true };
  }, name);
  await sleep(wait);
  return { ...opened, picked };
}

async function openWrongFilter(page, wait = 850) {
  const r = await page.evaluate(() => {
    const b = document.querySelector('button[aria-label="筛选"]');
    if (!b) return { ok: false, reason: 'no-btn' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  return r;
}

async function wrongFilterDialog(page) {
  return page.evaluate(() => {
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { open: false };
    const h = d.querySelector('h3');
    const sw = d.querySelector('[role="switch"]');
    const buttons = [...d.querySelectorAll('button')].map((b) => txt(b.innerText));
    const chips = [...d.querySelectorAll('button')]
      .filter((b) => /型题|简答题|未分类/.test(txt(b.innerText)) && !/^完成/.test(txt(b.innerText)))
      .map((b) => ({ text: txt(b.innerText), active: /border-primary-300/.test(String(b.className || '')) }));
    return {
      open: true,
      title: h ? txt(h.textContent) : null,
      toggleText: sw ? txt(sw.innerText) : null,
      toggleChecked: sw ? sw.getAttribute('aria-checked') : null,
      chips,
      doneBtn: buttons.find((t) => /^完成（\d+\s*题）$/.test(t)) || null,
      resetBtn: buttons.find((t) => t === '重置') || null,
      unlimited: buttons.filter((t) => t === '不限').length,
      hasEmptyChapter: /暂无可选章节/.test(d.innerText || ''),
      text: txt(d.innerText).slice(0, 600),
    };
  });
}

async function clickFilterChip(page, label, wait = 450) {
  const r = await page.evaluate((lb) => {
    const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { ok: false, reason: 'no-dialog' };
    const b = [...d.querySelectorAll('button')].find((x) => txt(x.innerText).startsWith(lb));
    if (!b) return { ok: false, reason: 'no-chip' };
    b.click();
    return { ok: true };
  }, label);
  await sleep(wait);
  return r;
}

/** 弹层内 ToggleRow（role=switch）点击，返回 before/after aria-checked */
async function dialogToggle(page, labelFragment, wait = 450) {
  const before = await page.evaluate((lb) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return null;
    const sw = [...d.querySelectorAll('[role="switch"]')].find((b) => (b.innerText || '').includes(lb));
    if (!sw) return null;
    const v = sw.getAttribute('aria-checked');
    sw.click();
    return v;
  }, labelFragment);
  await sleep(wait);
  const after = await page.evaluate((lb) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return null;
    const sw = [...d.querySelectorAll('[role="switch"]')].find((b) => (b.innerText || '').includes(lb));
    return sw ? sw.getAttribute('aria-checked') : null;
  }, labelFragment);
  return { ok: before !== null, before, after };
}

module.exports = {
  ...H,
  enc,
  clearUiMemory,
  uiKeys,
  uiJson,
  scrollY,
  scrollToY,
  scrollBottom,
  purgeAnswerData,
  retrySnap,
  snapDiff,
  cardInfo,
  openCard,
  modeSheetInfo,
  pickMode,
  typeSheetInfo,
  openTypeSheet,
  clickTypeOption,
  treeInfo,
  touchSwipe,
  retryInfo,
  clickRetry,
  toggleRow,
  clickMainBtn,
  quizHooks,
  wrongPageInfo,
  wrongBankPick,
  openWrongFilter,
  wrongFilterDialog,
  clickFilterChip,
  dialogToggle,
};
