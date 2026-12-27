/**
 * QA v1.1 E2E 公共助手（只新增，不改任何业务代码 / 旧脚本）。
 * 独立 profile：e2e/.qa-v11-run（通过 QA_PROFILE 注入 qa_lib，避免复用旧 profile）。
 * 只用 playwright-core 驱动系统 Chrome。
 */
'use strict';
const path = require('path');

// 必须在 require qa_lib 之前设置（qa_lib 在模块加载时读取 QA_PROFILE）
process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v11-run');
const L = require('./qa_lib.cjs');
const sleep = L.sleep;

/* ---------------- IndexedDB 读取（不写任何业务数据） ---------------- */

async function dbOpen(page) {
  // no-op helper（DB 读取一律内联在 page.evaluate 中，避免跨导航注入）
  return page;
}

async function dbCount(page, store) {
  return page.evaluate(
    (s) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(s, 'readonly');
          const q = tx.objectStore(s).count();
          q.onsuccess = () => {
            db.close();
            res(q.result);
          };
          q.onerror = () => rej(q.error);
        };
      }),
    store,
  );
}

async function dbAll(page, store) {
  return page.evaluate(
    (s) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(s, 'readonly');
          const q = tx.objectStore(s).getAll();
          q.onsuccess = () => {
            db.close();
            res(q.result);
          };
          q.onerror = () => rej(q.error);
        };
      }),
    store,
  );
}

async function dbGet(page, store, key) {
  return page.evaluate(
    ({ s, k }) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(s, 'readonly');
          const q = tx.objectStore(s).get(k);
          q.onsuccess = () => {
            db.close();
            res(q.result);
          };
          q.onerror = () => rej(q.error);
        };
      }),
    { s: store, k: key },
  );
}

/**
 * 全局统计快照（用于 N3 背题不写统计 / N7 快刷写统计）。
 * progress 只回传紧凑结构，避免 8000 行的大对象跨进程传输。
 */
async function snapshot(page, bankId) {
  return page.evaluate(
    (bid) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('medexam');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction(['attempts', 'daily', 'progress', 'sessions'], 'readonly');
          const out = {};
          const d = new Date();
          const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
            d.getDate(),
          ).padStart(2, '0')}`;
          const done = () => {
            db.close();
            res(out);
          };
          let pending = 4;
          const fin = () => {
            pending -= 1;
            if (pending === 0) done();
          };
          const qa = tx.objectStore('attempts').getAll();
          qa.onsuccess = () => {
            const arr = qa.result || [];
            out.attemptsCount = arr.length;
            out.attempts = arr
              .map((a) => ({ key: a.key, mode: a.mode, correct: a.correct, selected: a.selected, ts: a.ts }))
              .sort((x, y) => (x.ts || 0) - (y.ts || 0));
            fin();
          };
          const qd = tx.objectStore('daily').getAll();
          qd.onsuccess = () => {
            const arr = qd.result || [];
            out.dailyCount = arr.length;
            const todayRow = arr.find((x) => x.date === today) || null;
            out.dailyToday = todayRow
              ? { attempts: todayRow.attempts || 0, correct: todayRow.correct || 0, durationMs: todayRow.durationMs || 0 }
              : { attempts: 0, correct: 0, durationMs: 0 };
            out.dailyAll = arr.map((x) => ({ date: x.date, attempts: x.attempts || 0, correct: x.correct || 0 }));
            fin();
          };
          const os = tx.objectStore('progress');
          const qp = bid ? os.index('bankId').getAll(IDBKeyRange.only(bid)) : os.getAll();
          qp.onsuccess = () => {
            const arr = qp.result || [];
            out.progressCount = arr.length;
            out.wrong = arr.filter((p) => p.inWrong).length;
            out.fav = arr.filter((p) => p.favorite).length;
            const map = {};
            for (const p of arr) {
              map[p.key] = {
                attempts: p.attempts || 0,
                correctCount: p.correctCount || 0,
                wrongCount: p.wrongCount || 0,
                inWrong: !!p.inWrong,
                favorite: !!p.favorite,
                mastered: !!p.mastered,
                lastSelected: p.lastSelected || '',
                lastTs: p.lastTs || 0,
              };
            }
            out.progress = map;
            fin();
          };
          const qs = tx.objectStore('sessions').getAll();
          qs.onsuccess = () => {
            const arr = qs.result || [];
            out.sessions = arr.map((s) => ({
              id: s.id,
              mode: s.mode,
              bankId: s.bankId,
              status: s.status,
              index: s.index,
              items: (s.items || []).length,
              answerKeys: Object.keys(s.answers || {}).length,
              updatedAt: s.updatedAt,
              elapsedMs: s.elapsedMs || 0,
              signature: s.signature,
            }));
            fin();
          };
        };
      }),
    bankId || null,
  );
}

/** 当前 quiz 会话 + 当前题（key / type / kind / answer / stem） */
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
                stem: q.stem || '',
                explanation: q.explanation || '',
                refAnswer: q.refAnswer || '',
                optionCount: (q.options || []).length,
                chapter: (q.chapter || []).join(' / '),
              });
            };
          };
        };
      }),
  );
}

/* ---------------- DOM 读取 ---------------- */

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

/** 点击指定字母的选项（返回是否点上） */
async function clickOption(page, letter) {
  const r = await page.evaluate((L) => {
    const btn = [...document.querySelectorAll('main button')].find((b) => {
      const sp = b.querySelector('span.rounded-full');
      return sp && (sp.textContent || '').trim() === L;
    });
    if (!btn) return { ok: false, reason: 'not-found' };
    if (btn.disabled) return { ok: false, reason: 'disabled' };
    btn.click();
    return { ok: true };
  }, letter);
  return r;
}

/** 轮询等待「第 x / N 题」= idx（timeout 返回 null） */
async function waitIndex(page, idx, timeout = 9000) {
  const start = Date.now();
  for (;;) {
    const t = await page.locator('body').innerText();
    const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
    if (m && Number(m[1]) === Number(idx)) return { index: Number(m[1]), total: Number(m[2]) };
    if (Date.now() - start > timeout) return null;
    await sleep(120);
  }
}

/** 当前「第 x / N 题」 */
async function curIndex(page) {
  const t = await page.locator('body').innerText();
  const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
  return m ? { index: Number(m[1]), total: Number(m[2]) } : null;
}

/** 打开答题卡 / 字号弹层（底部栏按钮） */
async function openSheet(page, name) {
  const r = await page.evaluate((n) => {
    const btns = [...document.querySelectorAll('button')];
    const b = btns.find((x) => (x.textContent || '').replace(/\s+/g, '').includes(n) && !x.closest('[role="dialog"]'));
    if (!b) return false;
    b.click();
    return true;
  }, name);
  await sleep(450);
  return r;
}

/** 弹层内文本 */
async function dialogText(page) {
  const dlg = page.locator('[role="dialog"]').last();
  if ((await dlg.count()) === 0) return '';
  return dlg.innerText();
}

/** 关闭当前弹层（Sheet 右上「关闭」按钮） */
async function closeSheet(page) {
  const ok = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return false;
    const b = d.querySelector('button[aria-label="关闭"]');
    if (!b) return false;
    b.click();
    return true;
  });
  await sleep(400);
  return ok;
}

/** 首页 6 项指标（文本） */
async function homeMetrics(page) {
  return page.evaluate(() => {
    const labels = ['今日已答', '今日正确率', '今日时长', '累计已答', '累计正确率', '连续学习'];
    const spans = [...document.querySelectorAll('span')];
    const out = {};
    for (const label of labels) {
      const s = spans.find((x) => (x.textContent || '').trim() === label);
      if (!s) {
        out[label] = null;
        continue;
      }
      const card = s.closest('div.rounded-2xl');
      out[label] = card ? (card.innerText || '').replace(/\s*\n\s*/g, '|').trim() : null;
    }
    return out;
  });
}

/** 从「今日已答|5|题」中取数字 */
function metricNum(cardText) {
  if (!cardText) return null;
  const m = /^[^|]*\|([^|]+)/.exec(cardText);
  return m ? m[1].trim() : null;
}

/** 运行区块（失败不中断） */
function makeRunner(name) {
  const R = L.recorder(name);
  R.section = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      const msg = e && e.stack ? String(e.stack).split('\n').slice(0, 2).join(' | ') : String(e);
      R.ok(`${label} 区块异常`, false, msg.slice(0, 240));
    }
  };
  R.shot = async (page, name2) => {
    await sleep(350);
    const p = path.resolve(__dirname, `qa-v11-${name2}.png`);
    await page.screenshot({ path: p });
    return p;
  };
  return R;
}

module.exports = {
  L,
  sleep,
  dbOpen,
  dbCount,
  dbAll,
  dbGet,
  snapshot,
  curQuiz,
  optStates,
  clickOption,
  waitIndex,
  curIndex,
  openSheet,
  dialogText,
  closeSheet,
  homeMetrics,
  metricNum,
  makeRunner,
};
