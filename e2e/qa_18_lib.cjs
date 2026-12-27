/**
 * QA v1.3 E2E 公共助手（只新增，不改任何业务代码 / 旧脚本）。
 * 复用 qa_17_lib.cjs 的探针 / DB 读取 / 格式化能力；本文件补充 v1.3 专用读取：
 *   - 重做（redo）按钮位置 / 禁用态 / 确认弹窗 / 设置页「已做 · 未做 / 继续上次 / 最近练习记录」
 *   - 答题卡模式分段控件几何量测、Toast 等待、选项状态、Sheet 开关
 *   - sessions / progress / attempts 原始行读取（含逐字段）
 * 独立 profile：e2e/.qa-v13-run（qa_19 可在 require 本文件前用 QA_PROFILE 覆盖为 .qa-v13-switch）。
 * 截图前缀：qa-v13-*.png
 */
'use strict';
const path = require('path');
const fs = require('fs');

// 必须在 require qa_17_lib -> qa_lib 之前设置（qa_lib 在模块加载时读取 QA_PROFILE）
if (!process.env.QA_PROFILE) {
  process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v13-run');
}
const H17 = require('./qa_17_lib.cjs');
const L = H17.L;
const sleep = H17.sleep;
const BASE = L.BASE;

/* ------------------------------------------------------------------ */
/* 冷启动前置：同源探针页清库（避免 fs.rmSync 批量删除被沙箱拦截）      */
/* ------------------------------------------------------------------ */

async function resetOriginData(page) {
  const url = '**/qa-reset-probe.html';
  await page.route(url, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><p>qa-reset-probe</p></body></html>',
    }),
  );
  await page.goto(`${BASE}/qa-reset-probe.html`, { waitUntil: 'domcontentloaded' });
  const r = await page.evaluate(
    () =>
      new Promise((res) => {
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch (e) {
          /* ignore */
        }
        const req = indexedDB.deleteDatabase('medexam');
        req.onsuccess = () => res({ ok: true });
        req.onerror = () => res({ ok: false, err: String(req.error) });
        req.onblocked = () => res({ ok: false, err: 'blocked' });
      }),
  );
  await page.unroute(url);
  await sleep(250);
  return r;
}

/* ------------------------------------------------------------------ */
/* Toast / Dialog / Sheet                                              */
/* ------------------------------------------------------------------ */

/** 轮询等待 Toast 文本（当前可见 Toast 或累计记录） */
async function waitToast(page, re, timeout = 8000) {
  const t0 = Date.now();
  for (;;) {
    const cur = await H17.currentToast(page);
    if (cur && (re instanceof RegExp ? re.test(cur) : cur.includes(re))) return cur;
    const list = await H17.readToasts(page);
    const hit = list
      .slice()
      .reverse()
      .find((x) => (re instanceof RegExp ? re.test(String(x).replace(/^[EI]:/, '')) : String(x).includes(re)));
    if (hit) return String(hit).replace(/^[EI]:/, '');
    if (Date.now() - t0 > timeout) return null;
    await sleep(110);
  }
}

/** 当前答题卡 / 弹窗文本 */
const dialogText = H17.dialogText;

/** 点弹窗内按钮（exact 优先；不可点则返回 false） */
async function clickDialogBtn(page, label, opts = {}) {
  const ok = await page.evaluate(
    ({ lb, exact }) => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return { ok: false, reason: 'no-dialog' };
      const b = [...d.querySelectorAll('button')].find((x) => {
        const t = (x.innerText || '').replace(/\s+/g, ' ').trim();
        return exact ? t === lb : t.includes(lb);
      });
      if (!b) return { ok: false, reason: 'no-btn' };
      if (b.disabled) return { ok: false, reason: 'disabled', text: (b.innerText || '').trim() };
      b.click();
      return { ok: true, text: (b.innerText || '').replace(/\s+/g, ' ').trim() };
    },
    { lb: label, exact: !!opts.exact },
  );
  await sleep(opts.wait ?? 250);
  return ok;
}

/** 关闭最上层 Sheet（右上「关闭」按钮） */
async function closeSheet(page) {
  const ok = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return false;
    const b = d.querySelector('button[aria-label="关闭"]');
    if (!b || b.disabled) return false;
    b.click();
    return true;
  });
  await sleep(400);
  return ok;
}

/** 弹层数量 */
async function dialogCount(page) {
  return page.locator('[role="dialog"]').count();
}

/* ------------------------------------------------------------------ */
/* 答题页                                                              */
/* ------------------------------------------------------------------ */

/** 选项按钮状态（含禁用） */
async function optStates(page) {
  return page.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll('main button')) {
      const sp = b.querySelector('span.rounded-full');
      if (!sp) continue;
      const letter = (sp.textContent || '').trim();
      if (!/^[A-E]$/.test(letter)) continue;
      const cls = b.className || '';
      let st = 'idle';
      if (cls.includes('bg-green-50')) st = 'correct';
      else if (cls.includes('bg-red-50')) st = 'wrong';
      else if (cls.includes('bg-primary-50')) st = 'selected';
      out.push({ letter, st, disabled: !!b.disabled });
    }
    return out;
  });
}

/** 「提交答案」按钮（快刷多选 / 顺序 / 简答用） */
async function submitBtn(page) {
  return page.evaluate(() => {
    const bs = [...document.querySelectorAll('button')].filter((x) =>
      (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith('提交答案'),
    );
    if (bs.length === 0) return null;
    return { disabled: !!bs[0].disabled, text: (bs[0].textContent || '').trim() };
  });
}

/** 答题页顶栏「第 x / N 题 · 模式」+ 当前题文本关键标记 */
async function quizHeader(page) {
  const t = await page.locator('body').innerText();
  const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题\s*·\s*([^\n|]+)/.exec(t);
  return {
    raw: m ? m[0].trim() : null,
    index: m ? Number(m[1]) : null,
    total: m ? Number(m[2]) : null,
    label: m ? m[3].trim() : null,
    hasAnswerText: /正确答案：/.test(t),
    hasReciteTip: /背题模式：直接显示答案与解析，不计入答题统计/.test(t),
    hasExplain: /答案解析|暂无解析/.test(t),
    hasCorrectSoon: /回答正确，即将进入下一题/.test(t),
    hasNoStat: /不计入答题统计/.test(t),
  };
}

/** 底部栏按钮（含禁用态）文本列表 */
async function bottomBtns(page) {
  return page.evaluate(() => {
    const bars = [...document.querySelectorAll('div.fixed.bottom-0')];
    const out = [];
    for (const bar of bars) {
      for (const b of bar.querySelectorAll('button')) {
        const t = (b.innerText || '').replace(/\s+/g, ' ').trim();
        if (t) out.push({ t, disabled: !!b.disabled });
      }
    }
    return out;
  });
}

/** 点底部栏按钮（按文本精确/包含） */
async function clickBottom(page, label, opts = {}) {
  const r = await page.evaluate(
    ({ lb, exact }) => {
      const bars = [...document.querySelectorAll('div.fixed.bottom-0')];
      for (const bar of bars) {
        for (const b of bar.querySelectorAll('button')) {
          const t = (b.innerText || '').replace(/\s+/g, ' ').trim();
          if (exact ? t === lb : t.includes(lb)) {
            if (b.disabled) return { ok: false, reason: 'disabled', t };
            b.click();
            return { ok: true, t };
          }
        }
      }
      return { ok: false, reason: 'not-found' };
    },
    { lb: label, exact: !!opts.exact },
  );
  await sleep(opts.wait ?? 350);
  return r;
}

/** 打开答题卡（底部栏「答题卡」） */
async function openSheet(page) {
  return clickBottom(page, '答题卡', { exact: true, wait: 450 });
}

/** 等待「第 x / N 题」= idx */
async function waitIndex(page, idx, timeout = 9000) {
  const start = Date.now();
  for (;;) {
    const t = await page.locator('body').innerText();
    const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
    if (m && Number(m[1]) === Number(idx)) return { index: Number(m[1]), total: Number(m[2]) };
    if (Date.now() - start > timeout) return null;
    await sleep(100);
  }
}

/** 当前「第 x / N 题」 */
async function curIndex(page) {
  const t = await page.locator('body').innerText();
  const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
  return m ? { index: Number(m[1]), total: Number(m[2]) } : null;
}

/* ------------------------------------------------------------------ */
/* 答题卡模式分段控件（[data-mode]）量测                                 */
/* ------------------------------------------------------------------ */

async function sheetSwitchInfo(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return null;
    const h3 = d.querySelector('h3');
    const close = d.querySelector('button[aria-label="关闭"]');
    const sw = d.querySelector('[data-mode]');
    const wrap = sw ? sw.parentElement : null;
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), bottom: +r.bottom.toFixed(1) };
    };
    const items = [...d.querySelectorAll('[data-mode]')].map((b) => {
      const cs = getComputedStyle(b);
      return {
        mode: b.getAttribute('data-mode'),
        text: (b.textContent || '').trim(),
        pressed: b.getAttribute('aria-pressed'),
        disabled: !!b.disabled,
        active: /bg-primary-600/.test(b.className || ''),
        whiteText: /text-white/.test(b.className || ''),
        rect: rectOf(b),
        bg: cs.backgroundColor,
        color: cs.color,
        fontSize: cs.fontSize,
        whiteSpace: cs.whiteSpace,
      };
    });
    const dr = d.getBoundingClientRect();
    return {
      dialog: rectOf(d),
      title: {
        text: h3 ? (h3.textContent || '').trim() : null,
        rect: rectOf(h3),
        truncated: h3 ? h3.scrollWidth > h3.clientWidth + 1 : null,
        whiteSpace: h3 ? getComputedStyle(h3).whiteSpace : null,
        lineCount: h3 ? Math.round(h3.getBoundingClientRect().height / parseFloat(getComputedStyle(h3).lineHeight || '20')) : null,
      },
      close: { rect: rectOf(close), disabled: close ? !!close.disabled : null },
      wrap: { rect: rectOf(wrap), children: wrap ? wrap.children.length : 0 },
      items,
      count: items.length,
      rowText: h3 && h3.parentElement ? (h3.parentElement.innerText || '').replace(/\n/g, '|') : null,
      dialogInViewport: dr.x >= 0 && dr.right <= 391,
    };
  });
}

/** 答题卡题号宫格（含当前题/颜色），用于背题中性色断言 */
async function sheetNumbers(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return null;
    const grid = d.querySelector('div.grid.grid-cols-5');
    if (!grid) return { count: 0, items: [] };
    return {
      count: grid.children.length,
      items: [...grid.children].map((b) => ({
        n: (b.textContent || '').trim(),
        cls: String(b.className || ''),
        current: /ring-2/.test(String(b.className || '')),
      })),
    };
  });
}

/** 简洁版：mode 列表 + 选中 + 是否全部同一行、无溢出 */
function summarizeSwitch(info) {
  if (!info) return { ok: false };
  const items = info.items || [];
  const ys = items.map((i) => i.rect.y);
  const sameRowTitle =
    info.title.rect && items.length ? Math.abs(ys[0] - info.title.rect.y) < 14 && items.every((i) => Math.abs(i.rect.y - ys[0]) < 1) : false;
  const sameRowClose = info.close.rect && items.length ? Math.abs(info.close.rect.y - ys[0]) < 14 : false;
  const inOrder = items.length === 3 && items[0].rect.x < items[1].rect.x && items[1].rect.x < items[2].rect.x;
  const afterTitle = items.length ? items[0].rect.x >= info.title.rect.x + info.title.rect.w - 2 : false;
  const beforeClose = items.length ? items[2].rect.x + items[2].rect.w <= info.close.rect.x + 2 : false;
  const noOverflow = items.every((i) => i.rect.x >= 0 && i.rect.x + i.rect.w <= info.dialog.w + info.dialog.x + 1);
  return { ok: true, sameRowTitle, sameRowClose, inOrder, afterTitle, beforeClose, noOverflow };
}

/* ------------------------------------------------------------------ */
/* 刷题设置页（重做按钮 / 范围统计 / 继续上次 / 最近练习记录）           */
/* ------------------------------------------------------------------ */

async function redoBtnInfo(page) {
  return page.evaluate(() => {
    const b = document.querySelector('button[aria-label="重做（清空答题记录）"]');
    if (!b) return { exists: false };
    const r = b.getBoundingClientRect();
    const header = b.closest('header') || b.parentElement;
    const hr = header ? header.getBoundingClientRect() : null;
    const svg = b.querySelector('svg');
    return {
      exists: true,
      disabled: !!b.disabled,
      aria: b.getAttribute('aria-label'),
      title: b.getAttribute('title'),
      rect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
      headerRect: hr ? { x: +hr.x.toFixed(1), y: +hr.y.toFixed(1), w: +hr.width.toFixed(1), h: +hr.height.toFixed(1) } : null,
      inTopRight: hr ? r.x > hr.x + hr.width / 2 && r.y < hr.y + hr.height : false,
      hasIcon: !!svg,
      opacity: getComputedStyle(b).opacity,
      cls: String(b.className || ''),
      cursor: getComputedStyle(b).cursor,
    };
  });
}

/** 轮询等待重做按钮进入期望禁用态（liveQuery 异步刷新 / 挂载时首帧未就绪） */
async function waitRedoState(page, wantDisabled, timeout = 4000) {
  const t0 = Date.now();
  let last = await redoBtnInfo(page);
  for (;;) {
    if (last.exists && last.disabled === wantDisabled) return last;
    if (Date.now() - t0 > timeout) return last;
    await sleep(160);
    last = await redoBtnInfo(page);
  }
}

/** 点重做按钮（真实点击；返回是否点上） */async function clickRedo(page, wait = 500) {
  const r = await page.evaluate(() => {
    const b = document.querySelector('button[aria-label="重做（清空答题记录）"]');
    if (!b) return { ok: false, reason: 'not-found' };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true };
  });
  await sleep(wait);
  return r;
}

/** 重做确认弹窗内容（含按钮） */
async function redoDialog(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return null;
    const btns = [...d.querySelectorAll('button')].map((b) => ({
      text: (b.innerText || '').replace(/\s+/g, ' ').trim(),
      disabled: !!b.disabled,
      danger: /bg-red-|bg-danger|red-600/.test(String(b.className || '')),
      cls: String(b.className || '').slice(0, 160),
    }));
    const title = d.querySelector('h3');
    const msgEl = d.querySelector('p');
    return {
      text: (d.innerText || '').trim(),
      title: title ? (title.textContent || '').trim() : null,
      message: msgEl ? (msgEl.textContent || '').trim() : null,
      messageLines: msgEl ? (msgEl.textContent || '').split('\n') : [],
      whiteSpace: msgEl ? getComputedStyle(msgEl).whiteSpace : null,
      btns,
    };
  });
}

/** 设置页关键信息：范围题数、已做/未做、继续上次、最近练习记录行、模式 */
async function setupInfo(page) {
  const text = await page.locator('body').innerText();
  const scope = /当前范围\s*(\d+)\s*题/.exec(text);
  const done = /已做\s*(\d+)\s*·\s*未做\s*(\d+)/.exec(text);
  const mode = /模式：\s*([^\n]+)/.exec(text);
  const cont = /继续上次：第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(text);
  const sessions = await page.evaluate(() => {
    const main = document.querySelector('main') || document.body;
    const cand = [...main.querySelectorAll('div,button,li')];
    const out = [];
    for (const el of cand) {
      const t = (el.innerText || '').trim();
      if (!t || t.length > 160) continue;
      if (/最近练习记录/.test(t) && out.length > 0) continue;
      out.push(t);
    }
    return [];
  });
  void sessions;
  // 「最近练习记录」区块行：解析最近的标题之后的兄弟文本
  const recent = await page.evaluate(() => {
    const all = [...document.querySelectorAll('main *')];
    const head = all.find((e) => e.children.length === 0 && (e.textContent || '').trim() === '最近练习记录');
    if (!head) return { has: false, rows: [] };
    let box = head.parentElement;
    for (let i = 0; i < 4 && box; i++) {
      const rows = [...box.querySelectorAll('button, div')]
        .map((e) => (e.innerText || '').replace(/\s*\n\s*/g, ' · ').trim())
        .filter((t) => /模式|第\s*\d+\s*\/\s*\d+\s*题|分/.test(t) && t.length < 120);
      const uniq = [...new Set(rows)];
      if (uniq.length > 0) return { has: true, rows: uniq };
      box = box.parentElement;
    }
    return { has: true, rows: [] };
  });
  return {
    text,
    scopeCount: scope ? Number(scope[1]) : null,
    doneCount: done ? Number(done[1]) : null,
    undoneCount: done ? Number(done[2]) : null,
    modeText: mode ? mode[1].trim() : null,
    continueText: cont ? cont[0].trim() : null,
    continueIndex: cont ? Number(cont[1]) : null,
    continueTotal: cont ? Number(cont[2]) : null,
    hasContinue: !!cont,
    recent,
    hasStartBtn: /开始练习|开始练习（|继续练习/.test(text),
  };
}

/* ------------------------------------------------------------------ */
/* DB 原始行读取                                                       */
/* ------------------------------------------------------------------ */

/** 全部 sessions 行（带 items/answers 摘要 + 完整 filter/signature） */
async function sessionsAll(page, bankId) {
  return page.evaluate(
    (bid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('sessions', 'readonly');
          const os = tx.objectStore('sessions');
          const q = bid ? os.index('bankId').getAll(IDBKeyRange.only(bid)) : os.getAll();
          q.onsuccess = () => {
            db.close();
            const rows = (q.result || []).map((s) => ({
              id: s.id,
              bankId: s.bankId,
              mode: s.mode,
              status: s.status,
              index: s.index,
              items: s.items || [],
              itemsCount: (s.items || []).length,
              answers: s.answers || {},
              answerKeys: Object.keys(s.answers || {}),
              filter: s.filter || null,
              signature: s.signature || null,
              updatedAt: s.updatedAt || 0,
              startedAt: s.startedAt || 0,
              elapsedMs: s.elapsedMs || 0,
              hasResult: !!s.result,
              result: s.result || null,
            }));
            res(rows);
          };
          q.onerror = () => rej(q.error);
        };
      }),
    bankId || null,
  );
}

/** 单条 session 行（原样，含 items 全量） */
async function sessionOne(page, id) {
  return page.evaluate(
    (sid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('sessions', 'readonly');
          const q = tx.objectStore('sessions').get(sid);
          q.onsuccess = () => {
            db.close();
            res(q.result || null);
          };
          q.onerror = () => rej(q.error);
        };
      }),
    id,
  );
}

/** 全部 progress 行（原样字段；默认按 bankId 过滤） */
async function progressRows(page, bankId) {
  return page.evaluate(
    (bid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('progress', 'readonly');
          const os = tx.objectStore('progress');
          const q = bid ? os.index('bankId').getAll(IDBKeyRange.only(bid)) : os.getAll();
          q.onsuccess = () => {
            db.close();
            res(
              (q.result || []).map((p) => ({
                key: p.key,
                bankId: p.bankId,
                attempts: p.attempts || 0,
                correctCount: p.correctCount || 0,
                wrongCount: p.wrongCount || 0,
                lastSelected: p.lastSelected || '',
                lastCorrect: !!p.lastCorrect,
                lastTs: p.lastTs || 0,
                inWrong: !!p.inWrong,
                mastered: !!p.mastered,
                favorite: !!p.favorite,
                favTs: p.favTs || 0,
                raw: p,
              })),
            );
          };
          q.onerror = () => rej(q.error);
        };
      }),
    bankId || null,
  );
}

/** 全部 attempts 行（默认按 bankId 过滤） */
async function attemptRows(page, bankId) {
  return page.evaluate(
    (bid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('attempts', 'readonly');
          const os = tx.objectStore('attempts');
          const q = bid ? os.index('bankId').getAll(IDBKeyRange.only(bid)) : os.getAll();
          q.onsuccess = () => {
            db.close();
            res(
              (q.result || [])
                .map((a) => ({
                  id: a.id,
                  key: a.key,
                  bankId: a.bankId,
                  mode: a.mode,
                  correct: !!a.correct,
                  selected: a.selected || '',
                  ts: a.ts || 0,
                  durationMs: a.durationMs || 0,
                  raw: a,
                }))
                .sort((x, y) => (x.ts || 0) - (y.ts || 0) || (x.id || 0) - (y.id || 0)),
            );
          };
          q.onerror = () => rej(q.error);
        };
      }),
    bankId || null,
  );
}

/** daily 全量行（按 date 排序） */
async function dailyRows(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('daily', 'readonly');
          const q = tx.objectStore('daily').getAll();
          q.onsuccess = () => {
            db.close();
            res(
              (q.result || [])
                .map((d) => ({ date: d.date, attempts: d.attempts || 0, correct: d.correct || 0, durationMs: d.durationMs || 0 }))
                .sort((a, b) => String(a.date).localeCompare(String(b.date))),
            );
          };
          q.onerror = () => rej(q.error);
        };
      }),
  );
}

/** 某题库题目 key 全量（用于核对 S 范围：按 bankId 索引取 key） */
async function questionKeys(page, bankId) {
  return page.evaluate(
    (bid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('questions', 'readonly');
          const q = tx.objectStore('questions').index('bankId').getAll(IDBKeyRange.only(bid));
          q.onsuccess = () => {
            db.close();
            res((q.result || []).map((x) => x.key));
          };
          q.onerror = () => rej(q.error);
        };
      }),
    bankId,
  );
}

/** 批量读取题目（key / stem / type / answer / chapter） */
async function questionsByKeys(page, keys) {
  return page.evaluate(
    (ks) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          try {
            const tx = db.transaction('questions', 'readonly');
            const os = tx.objectStore('questions');
            const out = {};
            let pending = ks.length;
            if (pending === 0) {
              db.close();
              res(out);
              return;
            }
            for (const k of ks) {
              const g = os.get(k);
              g.onsuccess = () => {
                const row = g.result;
                if (row) {
                  out[row.key] = {
                    key: row.key,
                    stem: row.stem || '',
                    type: row.type || '',
                    answer: row.answer || '',
                    kind: row.kind || '',
                    chapter: (row.chapter || []).join(' / '),
                  };
                }
                pending -= 1;
                if (pending === 0) {
                  db.close();
                  res(out);
                }
              };
              g.onerror = () => {
                db.close();
                rej(g.error);
              };
            }
          } catch (e) {
            db.close();
            rej(e);
          }
        };
      }),
    keys,
  );
}

/** DB 某表全量行数（8 表） */
async function allCounts(page) {
  return H17.tableCounts(page);
}

/** 原始 idbAll（按 store/index/value） */
async function idbAll(page, store, index, value) {
  return L.idbAll(page, store, index, value);
}

/* ------------------------------------------------------------------ */
/* 探针注入（复用 qa_17_lib）                                          */
/* ------------------------------------------------------------------ */

const injectProbes = H17.injectProbes;

/* ------------------------------------------------------------------ */
/* 运行区块 + 截图（qa-v13-NN-*.png）                                  */
/* ------------------------------------------------------------------ */

function makeRunner(name) {
  const R = L.recorder(name);
  R.section = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      const msg = e && e.stack ? String(e.stack).split('\n').slice(0, 2).join(' | ') : String(e);
      R.ok(`${label} 区块异常`, false, msg.slice(0, 300));
    }
  };
  R.shot = async (page, name2) => {
    await sleep(300);
    const p = path.resolve(__dirname, `qa-v13-${name2}.png`);
    await page.screenshot({ path: p });
    return p;
  };
  return R;
}

module.exports = {
  BASE,
  /* qa_17_lib / qa_lib 原样透传 */
  ...H17,
  L,
  sleep,
  /* 本文件新增 / 覆盖 */
  resetOriginData,
  waitToast,
  dialogText,
  clickDialogBtn,
  closeSheet,
  dialogCount,
  optStates,
  submitBtn,
  quizHeader,
  bottomBtns,
  clickBottom,
  openSheet,
  waitIndex,
  curIndex,
  sheetSwitchInfo,
  sheetNumbers,
  summarizeSwitch,
  redoBtnInfo,
  waitRedoState,
  clickRedo,
  redoDialog,
  setupInfo,
  sessionsAll,
  sessionOne,
  progressRows,
  attemptRows,
  dailyRows,
  questionKeys,
  questionsByKeys,
  allCounts,
  idbAll,
  injectProbes,
  makeRunner,
  copyDir: H17.copyDir,
  fs,
};
