/**
 * QA v1.2 E2E 公共助手（只新增，不改任何业务代码 / 旧脚本）。
 * 独立 profile：e2e/.qa-v12-run（默认；迁移测试脚本可先用 QA_PROFILE 覆盖）。
 * 只用 playwright-core 驱动系统 Chrome。
 */
'use strict';
const path = require('path');
const fs = require('fs');

// 必须在 require qa_lib 之前设置（qa_lib 在模块加载时读取 QA_PROFILE）
if (!process.env.QA_PROFILE) {
  process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v12-run');
}
const L = require('./qa_lib.cjs');
const sleep = L.sleep;

/* ------------------------------------------------------------------ */
/* IndexedDB 读取（只读，不写任何业务数据）                            */
/* ------------------------------------------------------------------ */

/** 全部自动备份行（按 createdAt DESC, id DESC 排序；默认不含 payload 以减少传输） */
async function autoRows(page, withPayload = false) {
  return page.evaluate(
    (full) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('autoBackups')) {
            db.close();
            res({ missing: true, rows: [] });
            return;
          }
          const tx = db.transaction('autoBackups', 'readonly');
          const q = tx.objectStore('autoBackups').getAll();
          q.onsuccess = () => {
            db.close();
            const rows = (q.result || [])
              .map((row) => ({
                id: row.id,
                createdAt: row.createdAt,
                trigger: row.trigger,
                size: row.size,
                counts: row.counts,
                payload: full ? row.payload : undefined,
              }))
              .sort((a, b) => (b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : b.id - a.id));
            res({ missing: false, rows });
          };
          q.onerror = () => rej(q.error);
        };
      }),
    withPayload,
  );
}

/** 行摘要：`[{id,createdAt,trigger,size,counts}]` */
async function autoBrief(page) {
  const r = await autoRows(page, false);
  return r.rows;
}

/** 单行 payload */
async function autoPayload(page, id) {
  return page.evaluate(
    (rowId) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('autoBackups', 'readonly');
          const q = tx.objectStore('autoBackups').get(rowId);
          q.onsuccess = () => {
            db.close();
            res(q.result ? q.result.payload : null);
          };
          q.onerror = () => rej(q.error);
        };
      }),
    id,
  );
}

/** 各表条数 */
async function tableCounts(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const names = [
            'banks',
            'questions',
            'progress',
            'attempts',
            'sessions',
            'daily',
            'kv',
            'autoBackups',
          ].filter((n) => db.objectStoreNames.contains(n));
          const tx = db.transaction(names, 'readonly');
          const out = {};
          let pending = names.length;
          if (!pending) {
            db.close();
            res(out);
            return;
          }
          for (const n of names) {
            const q = tx.objectStore(n).count();
            q.onsuccess = () => {
              out[n] = q.result;
              pending -= 1;
              if (pending === 0) {
                db.close();
                res(out);
              }
            };
            q.onerror = () => rej(q.error);
          }
        };
      }),
  );
}

/**
 * 题库 / 题目「指纹」：banks 行 JSON + questions 条数与内容校验和 + kv 键集合。
 * 用于验证自动备份恢复 / 恢复出厂不会改动题库题目（条数与内容）。
 */
async function banksSig(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(['banks', 'questions', 'kv'], 'readonly');
          const out = { banks: [], qCount: 0, qStemSum: 0, qHash: 0, kvKeys: [], seededVersion: null };
          let pending = 3;
          const fin = () => {
            pending -= 1;
            if (pending === 0) {
              db.close();
              res(out);
            }
          };
          const qb = tx.objectStore('banks').getAll();
          qb.onsuccess = () => {
            out.banks = (qb.result || [])
              .map((b) => ({ id: b.id, name: b.name, qcount: b.qcount, updatedAt: b.updatedAt }))
              .sort((a, b) => String(a.id).localeCompare(String(b.id)));
            fin();
          };
          let qCount = 0;
          let stemSum = 0;
          let hash = 0;
          const cq = tx.objectStore('questions').openCursor();
          cq.onsuccess = () => {
            const cur = cq.result;
            if (!cur) {
              out.qCount = qCount;
              out.qStemSum = stemSum;
              out.qHash = hash;
              fin();
              return;
            }
            const q = cur.value || {};
            qCount += 1;
            stemSum += String(q.stem || '').length;
            const key = String(q.key || '');
            hash = (hash * 31 + key.length + String(q.answer || '').length + String(q.type || '').length) % 2147483647;
            cur.continue();
          };
          const qk = tx.objectStore('kv').getAll();
          qk.onsuccess = () => {
            const rows = qk.result || [];
            out.kvKeys = rows.map((x) => x.k).sort();
            const sv = rows.find((x) => x.k === 'seededVersion');
            out.seededVersion = sv ? sv.v : null;
            fin();
          };
        };
      }),
  );
}

/** 读取 kv['settings'] */
async function kvSettings(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('kv', 'readonly');
          const q = tx.objectStore('kv').get('settings');
          q.onsuccess = () => {
            db.close();
            res(q.result ? q.result.v : null);
          };
          q.onerror = () => rej(q.error);
        };
      }),
  );
}

/** 清空 autoBackups（仅测试「空态」用；产品路径无法再回到空表） */
async function clearAutoBackups(page) {
  const ok = await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('autoBackups', 'readwrite');
          tx.objectStore('autoBackups').clear();
          tx.oncomplete = () => {
            db.close();
            res(true);
          };
          tx.onerror = () => rej(tx.error);
        };
      }),
  );
  await sleep(200);
  return ok;
}

/* ------------------------------------------------------------------ */
/* 离场 / 可见性模拟                                                   */
/* ------------------------------------------------------------------ */

/** 覆写 document.visibilityState 并派发 visibilitychange */
async function setVisibility(page, state) {
  return page.evaluate((st) => {
    Object.defineProperty(document, 'visibilityState', { value: st, configurable: true });
    Object.defineProperty(document, 'hidden', { value: st === 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    return document.visibilityState;
  }, state);
}

/** 补派 pagehide + beforeunload + 再次 visibilitychange（模拟同一离场的多个事件） */
async function fireExtraExitEvents(page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
    document.dispatchEvent(new Event('visibilitychange'));
    return true;
  });
}

/** 离场（hidden）后等待写入落库 */
async function exitAndWait(page, ms = 1100) {
  await setVisibility(page, 'hidden');
  await sleep(ms);
}

/** 回到前台（复位离场标记） */
async function backToForeground(page) {
  await setVisibility(page, 'visible');
  await sleep(150);
}

/* ------------------------------------------------------------------ */
/* 页面 DOM 读取                                                       */
/* ------------------------------------------------------------------ */

/** 「我的」页菜单行（按标签精确匹配 span） */
async function menuRow(page, label) {
  return page.evaluate((lb) => {
    const btns = [...document.querySelectorAll('main button')];
    const b = btns.find(
      (x) =>
        !x.closest('[role="dialog"]') &&
        [...x.querySelectorAll('span')].some((s) => (s.textContent || '').trim() === lb),
    );
    if (!b) return null;
    const spans = [...b.querySelectorAll('span')]
      .map((s) => (s.textContent || '').trim())
      .filter(Boolean);
    return { text: (b.innerText || '').replace(/\n/g, '|').trim(), spans };
  }, label);
}

/** 点击「我的」页某菜单行 */
async function clickMenuRow(page, label) {
  const ok = await page.evaluate((lb) => {
    const btns = [...document.querySelectorAll('main button')];
    const b = btns.find(
      (x) =>
        !x.closest('[role="dialog"]') &&
        [...x.querySelectorAll('span')].some((s) => (s.textContent || '').trim() === lb),
    );
    if (!b) return false;
    b.click();
    return true;
  }, label);
  await sleep(600);
  return ok;
}

/** 「我的」页头部 4 项统计（累计答题 / 正确率 / 错题 / 收藏） */
async function profileHeader(page) {
  return page.evaluate(() => {
    const labels = ['累计答题', '正确率', '错题', '收藏'];
    const out = {};
    for (const label of labels) {
      const el = [...document.querySelectorAll('div')].find(
        (d) => d.children.length === 0 && (d.textContent || '').trim() === label,
      );
      const cell = el ? el.parentElement : null;
      out[label] = cell ? (cell.innerText || '').replace(/\s*\n\s*/g, '|').trim() : null;
    }
    return out;
  });
}

/** 从「3|累计答题」取数字 */
function headNum(cell) {
  if (!cell) return null;
  const m = /^([^|]+)/.exec(cell);
  return m ? m[1].trim() : null;
}

/** 当前弹层（Dialog/Sheet）文本 */
async function dialogText(page) {
  const dlg = page.locator('[role="dialog"]').last();
  if ((await dlg.count()) === 0) return '';
  return dlg.innerText();
}

/** 底部弹层（Sheet）文本与结构 */
async function sheetInfo(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return null;
    const rows = [...d.querySelectorAll('div.flex.items-center.gap-3.py-3')].map((row) => {
      const spans = [...row.querySelectorAll('span')].map((s) => (s.textContent || '').trim());
      const btn = row.querySelector('button');
      return {
        text: (row.innerText || '').replace(/\n/g, '|').trim(),
        spans,
        hasRestoreBtn: !!btn && /恢复/.test((btn.textContent || '').trim()),
        btnText: btn ? (btn.textContent || '').trim() : '',
      };
    });
    return {
      text: (d.innerText || '').trim(),
      rows,
      restoreButtons: [...d.querySelectorAll('button')].filter((b) => (b.textContent || '').trim() === '恢复')
        .length,
    };
  });
}

/** 点 Sheet 第 n 项（0 起）的「恢复」按钮 */
async function clickRestoreItem(page, n) {
  const ok = await page.evaluate((idx) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return false;
    const btns = [...d.querySelectorAll('button')].filter((b) => (b.textContent || '').trim() === '恢复');
    if (!btns[idx]) return false;
    btns[idx].click();
    return true;
  }, n);
  await sleep(500);
  return ok;
}

/** Toast 记录（由注入的 MutationObserver 写入 sessionStorage） */
async function readToasts(page) {
  return page.evaluate(() => {
    try {
      return JSON.parse(sessionStorage.getItem('__qaToasts') || '[]');
    } catch (e) {
      return [];
    }
  });
}

/** 当前可见 Toast 文本（如果没有则 null） */
async function currentToast(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[role="status"]');
    return el ? (el.innerText || '').trim() : null;
  });
}

/** 注入测试探针：记录 alert/confirm/prompt 调用、navigator.share 调用、Toast 文本（跨 reload 累计） */
async function injectProbes(ctx) {
  await ctx.addInitScript(() => {
    const push = (arrKey, v) => {
      try {
        const arr = JSON.parse(sessionStorage.getItem(arrKey) || '[]');
        if (arr[arr.length - 1] !== v) {
          arr.push(v);
          sessionStorage.setItem(arrKey, JSON.stringify(arr));
        }
      } catch (e) {
        /* ignore */
      }
    };
    try {
      window.alert = function () {
        push('__qaNativeDialogs', 'alert');
      };
      window.confirm = function () {
        push('__qaNativeDialogs', 'confirm');
        return true;
      };
      window.prompt = function () {
        push('__qaNativeDialogs', 'prompt');
        return null;
      };
    } catch (e) {
      /* ignore */
    }
    try {
      Object.defineProperty(navigator, 'share', {
        value: function () {
          push('__qaShare', 'share');
          return Promise.reject(new Error('qa-share-blocked'));
        },
        configurable: true,
      });
    } catch (e) {
      /* ignore */
    }
    const watch = () => {
      if (!document.documentElement) {
        setTimeout(watch, 50);
        return;
      }
      const mo = new MutationObserver(() => {
        const el = document.querySelector('[role="status"]');
        if (!el) return;
        const isErr = /\bbg-red-600\b/.test(String(el.className || ''));
        const msg = (el.innerText || '').trim();
        if (msg) push('__qaToasts', (isErr ? 'E:' : 'I:') + msg);
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    };
    watch();
  });
}

/* ------------------------------------------------------------------ */
/* 答题页 / 指标读取                                                   */
/* ------------------------------------------------------------------ */

/** 当前 quiz 会话 + 当前题（key / type / kind / answer / optionCount） */
async function curQuiz(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const sid = (location.hash.split('/quiz/')[1] || '').split('?')[0];
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(['sessions', 'questions'], 'readonly');
          const gs = tx.objectStore('sessions').get(sid);
          gs.onsuccess = () => {
            const s = gs.result;
            if (!s) {
              db.close();
              res(null);
              return;
            }
            const key = s.items[s.index];
            const gq = tx.objectStore('questions').get(key);
            gq.onsuccess = () => {
              const q = gq.result || {};
              db.close();
              res({
                sid,
                key,
                index: s.index,
                total: (s.items || []).length,
                mode: s.mode,
                status: s.status,
                bankId: s.bankId,
                answers: s.answers || {},
                answerKeys: Object.keys(s.answers || {}).length,
                type: q.type || '',
                kind: q.kind || '',
                answer: q.answer || '',
                optionCount: (q.options || []).length,
              });
            };
          };
        };
      }),
  );
}

/** 点击指定字母的选项（返回是否点上） */
async function clickOption(page, letter) {
  return page.evaluate((L2) => {
    const btn = [...document.querySelectorAll('main button')].find((b) => {
      const sp = b.querySelector('span.rounded-full');
      return sp && (sp.textContent || '').trim() === L2;
    });
    if (!btn) return { ok: false, reason: 'not-found' };
    if (btn.disabled) return { ok: false, reason: 'disabled' };
    btn.click();
    return { ok: true };
  }, letter);
}

/** 当前「第 x / N 题」 */
async function curIndex(page) {
  const t = await page.locator('body').innerText();
  const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
  return m ? { index: Number(m[1]), total: Number(m[2]) } : null;
}

/** daily 表聚合：今日行 + 全部行 */
async function dailyAgg(page) {
  return page.evaluate(
    (today) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('daily', 'readonly');
          const q = tx.objectStore('daily').getAll();
          q.onsuccess = () => {
            db.close();
            const rows = q.result || [];
            const t = rows.find((x) => x.date === today);
            res({
              count: rows.length,
              today: t
                ? { attempts: t.attempts || 0, correct: t.correct || 0, durationMs: t.durationMs || 0 }
                : { attempts: 0, correct: 0, durationMs: 0 },
              dates: rows.map((x) => x.date).sort(),
            });
          };
          q.onerror = () => rej(q.error);
        };
      }),
    todayKey(),
  );
}

/** 进度表聚合：条数 / 错题数 / 收藏数 / Σattempts / 键列表 */
async function progressAgg(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('progress', 'readonly');
          const q = tx.objectStore('progress').getAll();
          q.onsuccess = () => {
            db.close();
            const rows = q.result || [];
            res({
              count: rows.length,
              wrong: rows.filter((p) => p.inWrong && !p.mastered).length,
              inWrong: rows.filter((p) => p.inWrong).length,
              fav: rows.filter((p) => p.favorite).length,
              sumAttempts: rows.reduce((s, p) => s + (p.attempts || 0), 0),
              sumCorrect: rows.reduce((s, p) => s + (p.correctCount || 0), 0),
              keys: rows.map((p) => p.key).sort(),
            });
          };
          q.onerror = () => rej(q.error);
        };
      }),
  );
}

/** attempts 表键与时间戳（按 ts 升序） */
async function attemptsAgg(page) {
  return page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('attempts', 'readonly');
          const q = tx.objectStore('attempts').getAll();
          q.onsuccess = () => {
            db.close();
            const rows = (q.result || []).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0));
            res({
              count: rows.length,
              keys: rows.map((a) => a.key).sort(),
              lastTs: rows.length ? rows[rows.length - 1].ts : 0,
              firstTs: rows.length ? rows[0].ts : 0,
            });
          };
          q.onerror = () => rej(q.error);
        };
      }),
  );
}

/** 通用指标卡（StatCard：div.rounded-2xl 内 label span + value） */
async function metricCards(page, labels) {
  return page.evaluate((ls) => {
    const spans = [...document.querySelectorAll('span')];
    const out = {};
    for (const label of ls) {
      const s = spans.find((x) => (x.textContent || '').trim() === label);
      if (!s) {
        out[label] = null;
        continue;
      }
      const card = s.closest('div.rounded-2xl');
      out[label] = card ? (card.innerText || '').replace(/\s*\n\s*/g, '|').trim() : null;
    }
    return out;
  }, labels);
}

/** 从「今日已答|5|题」中取值（第 2 段） */
function metricVal(cell) {
  if (!cell) return null;
  const m = /^[^|]*\|([^|]+)/.exec(cell);
  return m ? m[1].trim() : null;
}

/** 页面文本工具 */
const bodyText = async (page) => (await page.locator('body').innerText()).replace(/[ \t]+/g, ' ');

/** hash 路由切换（不动 location.hash 之外的东西，不触发 reload） */
async function hashTo(page, hash, waitMs = 700) {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  await sleep(waitMs);
}

/** 时间格式化（与 src/core/utils.ts 对齐） */
const pad2 = (n) => String(n).padStart(2, '0');
function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(
    d.getMinutes(),
  )}`;
}
function fmtDateSec(ts) {
  const d = new Date(ts);
  return `${fmtDate(ts)}:${pad2(d.getSeconds())}`;
}
function fmtDateShort(ts) {
  const d = new Date(ts);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
/** 今日 dateKey（本地时区） */
function todayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 与 src/core/utils.ts 对齐的百分比 / 时长格式化 */
function fmtPct(v) {
  const r = Math.round(v * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}%`;
}
const pct = (a, b) => (!b || b <= 0 ? 0 : Math.round((a / b) * 1000) / 10);
function fmtDur(ms) {
  const s = Math.floor((Number.isFinite(ms) ? ms : 0) / 1000);
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  if (m < 60) {
    const ss = s % 60;
    return ss > 0 ? `${m}分${ss}秒` : `${m}分钟`;
  }
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm > 0 ? `${h}小时${mm}分` : `${h}小时`;
}

/** 运行区块（失败不中断）+ 截图（qa-v12-NN-*.png） */
function makeRunner(name) {
  const R = L.recorder(name);
  R.section = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      const msg = e && e.stack ? String(e.stack).split('\n').slice(0, 2).join(' | ') : String(e);
      R.ok(`${label} 区块异常`, false, msg.slice(0, 260));
    }
  };
  R.shot = async (page, name2) => {
    await sleep(250);
    const p = path.resolve(__dirname, `qa-v12-${name2}.png`);
    await page.screenshot({ path: p });
    return p;
  };
  return R;
}

/** 复制目录（迁移测试用） */
function copyDir(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

module.exports = {
  L,
  sleep,
  autoRows,
  autoBrief,
  autoPayload,
  tableCounts,
  banksSig,
  kvSettings,
  clearAutoBackups,
  setVisibility,
  fireExtraExitEvents,
  exitAndWait,
  backToForeground,
  menuRow,
  clickMenuRow,
  profileHeader,
  headNum,
  dialogText,
  sheetInfo,
  clickRestoreItem,
  readToasts,
  currentToast,
  injectProbes,
  curQuiz,
  clickOption,
  curIndex,
  dailyAgg,
  progressAgg,
  attemptsAgg,
  metricCards,
  metricVal,
  bodyText,
  hashTo,
  fmtDate,
  fmtDateSec,
  fmtDateShort,
  todayKey,
  fmtPct,
  pct,
  fmtDur,
  makeRunner,
  copyDir,
};
