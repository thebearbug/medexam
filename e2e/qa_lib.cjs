/**
 * QA E2E 公共库：真实 Chrome（playwright-core）+ 持久 profile。
 * 只被 e2e/qa_*.cjs 引用，不修改任何业务代码。
 */
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:4173';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROFILE = process.env.QA_PROFILE || path.resolve(__dirname, '.qa-run');
const ERRLOG = path.resolve(__dirname, '.qa-errors.log');

const VIEWPORT = { width: 390, height: 844 };

function resetProfile() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
}

/** 打开持久 context，收集 console error / pageerror / http>=400 */
async function open(opts = {}) {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    executablePath: CHROME,
    headless: true,
    viewport: opts.viewport || VIEWPORT,
    deviceScaleFactor: 2,
    args: ['--no-sandbox'],
    acceptDownloads: true,
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  const logs = { console: [], pageerror: [], http: [] };
  page.on('console', (m) => {
    if (m.type() === 'error') logs.console.push(m.text());
  });
  page.on('pageerror', (e) => logs.pageerror.push(String(e && e.message ? e.message : e)));
  page.on('response', (r) => {
    if (r.status() >= 400) logs.http.push(`${r.status()} ${r.url()}`);
  });
  return { ctx, page, logs };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 等待启动 seed 完成（「正在准备内置题库」消失且页面已渲染） */
async function waitReady(page, timeout = 150000) {
  await page.waitForFunction(
    () => {
      const t = document.body ? document.body.innerText || '' : '';
      if (/正在准备内置题库|首次启动需要/.test(t)) return false;
      if (/正在加载|初始化失败/.test(t)) return false;
      return t.length > 20;
    },
    undefined,
    { timeout },
  );
  await sleep(300);
}

/** 轮询等待页面文本满足条件 */
async function waitText(page, re, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    const t = await page.locator('body').innerText();
    if (re instanceof RegExp ? re.test(t) : t.includes(re)) return t;
    if (Date.now() - start > timeout) return t;
    await sleep(250);
  }
}

/** 跳转 hash 路由 */
async function go(page, hash, waitMs = 700) {
  await page.goto(`${BASE}/#${hash}`, { waitUntil: 'domcontentloaded' });
  await sleep(waitMs);
  await waitReady(page);
}

const bodyText = (page) => page.locator('body').innerText();

async function shot(page, name) {
  await sleep(400);
  const p = path.resolve(__dirname, `qa-${name}.png`);
  await page.screenshot({ path: p });
  return p;
}

/** 断言记录器 */
function recorder(scriptName) {
  const rows = [];
  const api = {
    rows,
    ok(name, cond, detail = '') {
      const pass = !!cond;
      rows.push({ name, pass, detail });
      if (pass) console.log(`PASS ${name}`);
      else console.log(`FAIL ${name}: ${detail}`);
      return pass;
    },
    eq(name, actual, expected, extra = '') {
      const pass = String(actual) === String(expected);
      rows.push({ name, pass, detail: pass ? '' : `expected=${expected} actual=${actual} ${extra}` });
      if (pass) console.log(`PASS ${name} (${actual})`);
      else console.log(`FAIL ${name}: expected=${expected} actual=${actual} ${extra}`);
      return pass;
    },
    info(msg) {
      console.log(`INFO ${msg}`);
    },
    summary(extraLogs) {
      const pass = rows.filter((r) => r.pass).length;
      const fail = rows.length - pass;
      console.log(`\n===== ${scriptName} SUMMARY: ${pass} passed / ${fail} failed =====`);
      rows.filter((r) => !r.pass).forEach((r) => console.log(`  FAILED: ${r.name} :: ${r.detail}`));
      if (extraLogs) {
        const c = extraLogs.console || [];
        const pe = extraLogs.pageerror || [];
        const ht = extraLogs.http || [];
        console.log(`  console.error=${c.length} pageerror=${pe.length} http>=400=${ht.length}`);
        [...c.slice(0, 10), ...pe.slice(0, 10), ...ht.slice(0, 10)].forEach((x) =>
          console.log('   - ' + String(x).slice(0, 300)),
        );
        // 追加写入全局错误日志，供 M 汇总
        try {
          const lines = [];
          c.forEach((x) => lines.push(`[${scriptName}][console] ${String(x).slice(0, 500)}`));
          pe.forEach((x) => lines.push(`[${scriptName}][pageerror] ${String(x).slice(0, 500)}`));
          ht.forEach((x) => lines.push(`[${scriptName}][http] ${x}`));
          if (lines.length) fs.appendFileSync(ERRLOG, lines.join('\n') + '\n', 'utf8');
        } catch (_) {
          /* ignore */
        }
      }
      return { pass, fail };
    },
  };
  return api;
}

/** 读取内置题库 JSON（用于计算期望值） */
function bankJson(file) {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'public', 'banks', file), 'utf8'));
}

/** 点击底部/页面上按名称匹配的按钮 */
async function clickBtn(page, name, opts = {}) {
  const loc = opts.exact
    ? page.getByRole('button', { name, exact: true })
    : page.getByRole('button', { name });
  await loc.first().click({ timeout: opts.timeout || 10000 });
  await sleep(opts.wait ?? 450);
}

/** 读取答题页当前题的类型徽标（QuestionCard 顶部第一个 span） */
async function currentType(page) {
  const t = await bodyText(page);
  const m = /(A1型题|A2型题|A3型题|A4型题|B型题|X型题|简答题|未分类)/.exec(t);
  return m ? m[1] : '';
}

/** 读取答题页「第 x / N 题」 */
async function progress(page) {
  const t = await bodyText(page);
  const m = /第\s*(\d+)\s*\/\s*(\d+)\s*题/.exec(t);
  return m ? { index: Number(m[1]), total: Number(m[2]) } : null;
}

/** 打开答题卡并按题号跳转 */
async function jumpTo(page, no) {
  await clickBtn(page, '答题卡');
  await sleep(300);
  const sheet = page.locator('[role="dialog"]').last();
  await sheet.getByRole('button', { name: String(no), exact: true }).first().click();
  await sleep(500);
}

/** 清空 sessions 表（仅清理练习会话状态，便于脚本可重复运行；不动 progress/attempts） */
async function clearSessions(page) {
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('medexam');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('sessions', 'readwrite');
          tx.objectStore('sessions').clear();
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await sleep(200);
}

/** 删除指定题目的 progress 行（让脚本可重复运行：错题次数 / 收藏状态回到初始） */
async function deleteProgress(page, key) {
  await page.evaluate(
    (k) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('medexam');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('progress', 'readwrite');
          tx.objectStore('progress').delete(k);
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    key,
  );
  await sleep(200);
}

/** 读取 IndexedDB 某表记录数（可按索引过滤） */
async function idbCount(page, store, index, value) {
  return page.evaluate(
    ({ store: s, index: idx, value: v }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('medexam');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(s, 'readonly');
          const os = tx.objectStore(s);
          const src = idx ? os.index(idx) : os;
          const rq = idx ? src.count(IDBKeyRange.only(v)) : src.count();
          rq.onsuccess = () => {
            db.close();
            resolve(rq.result);
          };
          rq.onerror = () => reject(rq.error);
        };
      }),
    { store, index: index || null, value: value === undefined ? null : value },
  );
}

/** 读取 IndexedDB 某表全部记录（可按索引过滤） */
async function idbAll(page, store, index, value) {
  return page.evaluate(
    ({ store: s, index: idx, value: v }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('medexam');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(s, 'readonly');
          const os = tx.objectStore(s);
          const src = idx ? os.index(idx) : os;
          const rq = idx ? src.getAll(IDBKeyRange.only(v)) : src.getAll();
          rq.onsuccess = () => {
            db.close();
            resolve(rq.result);
          };
          rq.onerror = () => reject(rq.error);
        };
      }),
    { store, index: index || null, value: value === undefined ? null : value },
  );
}

/** 去掉 HTML 标签与空白，用于题干比对 */
function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, '')
    .trim();
}

/** 用页面文本反查内置题库中的题目（取最长匹配的题干） */
function findQByPageText(json, pageText) {
  const p = stripHtml(pageText);
  let best = null;
  let bestLen = 0;
  for (const q of json.questions) {
    const s = stripHtml(q.stem);
    if (s.length >= 4 && p.includes(s) && s.length > bestLen) {
      best = q;
      bestLen = s.length;
    }
  }
  return best;
}

module.exports = {
  BASE,
  CHROME,
  PROFILE,
  ERRLOG,
  resetProfile,
  open,
  sleep,
  waitReady,
  waitText,
  go,
  bodyText,
  shot,
  recorder,
  bankJson,
  clickBtn,
  currentType,
  progress,
  jumpTo,
  clearSessions,
  deleteProgress,
  idbCount,
  idbAll,
  stripHtml,
  findQByPageText,
};
