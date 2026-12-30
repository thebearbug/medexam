/**
 * QA v1.2 / qa_17b_migrate.cjs —— 旧版本（v1.1，DB version 1 无 autoBackups 表）升级迁移验收
 * 做法：把 e2e/.qa-v11-run **复制一份** 到 e2e/.qa-v12-migrate（原 profile 只读、绝不打开），
 *       1) 先用同源静态探针页（拦截路由返回空白 HTML，不加载应用代码）读基线：version=1、无 autoBackups 表；
 *       2) 再用新构建（dist index-BcAN6s_R.js）打开，断言 DB 升到 version 2、旧 7 表数据逐项不变、
 *          autoBackups 表已创建并写入 1 条 open 快照，v1.1 功能（题库详情布局 / 快刷 / 背题）仍正常。
 * 只新增本脚本；不改业务代码、不改 e2e/.qa-v11-run。
 */
'use strict';
const fs = require('fs');
const path = require('path');

// 必须在 require qa_17_lib（其内部 require qa_lib）之前指定 profile
// 源 profile：优先用保留的 v1.1 原始副本 e2e/.qa-v11-run-v1（避免被后续回归脚本升级后再跑迁移）；
// 否则退回 e2e/.qa-v11-run。两者都只读，不打开。
// 临时目录：优先 e2e/.qa-v12-migrate（空/不存在时）；已存在且非空则用带时间戳的新目录。
const SRC = fs.existsSync(path.resolve(__dirname, '.qa-v11-run-v1'))
  ? path.resolve(__dirname, '.qa-v11-run-v1')
  : path.resolve(__dirname, '.qa-v11-run');
const MIG_BASE = path.resolve(__dirname, '.qa-v12-migrate');
const TMP =
  fs.existsSync(MIG_BASE) && fs.readdirSync(MIG_BASE).length > 0
    ? path.resolve(__dirname, `.qa-v12-migrate-${Date.now()}`)
    : MIG_BASE;
process.env.QA_PROFILE = TMP;
const H = require('./qa_17_lib.cjs');
const { L, sleep, autoPayload, menuRow, clickMenuRow, bodyText, hashTo, makeRunner } = H;

const BASE = L.BASE;

/** 目录摘要（相对路径 + 大小 + mtime），用于证明原始 profile 未被改动 */
function dirDigest(dir) {
  const rows = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else {
        let st = null;
        try {
          st = fs.statSync(p);
        } catch (e) {
          /* ignore */
        }
        rows.push(`${path.relative(dir, p)}|${st ? st.size : -1}|${st ? st.mtimeMs : -1}`);
      }
    }
  };
  walk(dir);
  rows.sort();
  let h = 0;
  for (const r of rows) for (let i = 0; i < r.length; i++) h = (h * 31 + r.charCodeAt(i)) % 2147483647;
  return { files: rows.length, hash: h };
}

/** 在页面里读整个 medexam 库的状态（不触发版本升级：indexedDB.open 不带版本号） */
function readState() {
  const openDb = () =>
    new Promise((res, rej) => {
      const r = indexedDB.open('medexam');
      r.onerror = () => rej(r.error || 'open-failed');
      r.onsuccess = () => res(r.result);
    });
  const all = (db, store) =>
    new Promise((res, rej) => {
      const tx = db.transaction(store, 'readonly');
      const q = tx.objectStore(store).getAll();
      q.onsuccess = () => res(q.result || []);
      q.onerror = () => rej(q.error);
    });
  return (async () => {
    const db = await openDb();
    try {
      const names = [...db.objectStoreNames].sort();
      const out = {
        version: db.version,
        stores: names,
        hasAuto: names.includes('autoBackups'),
        indexes: {},
        counts: {},
        banks: [],
        kvKeys: [],
        seededVersion: null,
        settings: null,
        agg: {},
        auto: null,
      };
      for (const n of names) {
        out.indexes[n] = await new Promise((res, rej) => {
          const tx = db.transaction(n, 'readonly');
          res([...tx.objectStore(n).indexNames].sort());
        });
        out.counts[n] = await new Promise((res, rej) => {
          const tx = db.transaction(n, 'readonly');
          const q = tx.objectStore(n).count();
          q.onsuccess = () => res(q.result);
          q.onerror = () => rej(q.error);
        });
      }
      // 内容校验和（cursor 遍历，不把 2 万题搬出页面）
      const cursors = (store, init, step) =>
        new Promise((res, rej) => {
          const acc = init();
          const tx = db.transaction(store, 'readonly');
          const cq = tx.objectStore(store).openCursor();
          cq.onsuccess = () => {
            const cur = cq.result;
            if (!cur) {
              res(acc);
              return;
            }
            step(acc, cur.value || {});
            cur.continue();
          };
          cq.onerror = () => rej(cq.error);
        });
      const hash = (acc, v) => (acc * 31 + v) % 2147483647;
      out.agg.questions = await cursors(
        'questions',
        () => ({ n: 0, stemSum: 0, h: 0 }),
        (a, q) => {
          a.n += 1;
          a.stemSum += String(q.stem || '').length;
          a.h = hash(a.h, String(q.key || '').length + String(q.answer || '').length + String(q.type || '').length);
        },
      );
      out.agg.progress = await cursors(
        'progress',
        () => ({ n: 0, sumAttempts: 0, sumCorrect: 0, wrong: 0, fav: 0, h: 0 }),
        (a, p) => {
          a.n += 1;
          a.sumAttempts += p.attempts || 0;
          a.sumCorrect += p.correctCount || 0;
          if (p.inWrong && !p.mastered) a.wrong += 1;
          if (p.favorite) a.fav += 1;
          a.h = hash(a.h, String(p.key || '').length + (p.attempts || 0) + (p.correctCount || 0) + (p.favorite ? 7 : 0) + (p.inWrong ? 11 : 0));
        },
      );
      out.agg.attempts = await cursors(
        'attempts',
        () => ({ n: 0, h: 0 }),
        (a, x) => {
          a.n += 1;
          a.h = hash(a.h, String(x.key || '').length + (x.ts || 0) + (x.correct ? 3 : 0));
        },
      );
      out.agg.sessions = await cursors(
        'sessions',
        () => ({ n: 0, h: 0 }),
        (a, s) => {
          a.n += 1;
          a.h = hash(a.h, String(s.id || '').length + (s.updatedAt || 0) + (s.status || '').length + (s.index || 0));
        },
      );
      out.agg.daily = await cursors(
        'daily',
        () => ({ n: 0, h: 0 }),
        (a, d) => {
          a.n += 1;
          a.h = hash(a.h, String(d.date || '').length + (d.attempts || 0) + (d.correct || 0));
        },
      );
      const banks = await all(db, 'banks');
      out.banks = banks
        .map((b) => ({ id: b.id, name: b.name, qcount: b.qcount, updatedAt: b.updatedAt }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const kv = await all(db, 'kv');
      out.kvKeys = kv.map((x) => x.k).sort();
      const sv = kv.find((x) => x.k === 'seededVersion');
      out.seededVersion = sv ? sv.v : null;
      const st = kv.find((x) => x.k === 'settings');
      out.settings = st ? st.v : null;
      if (out.hasAuto) {
        const rows = await all(db, 'autoBackups');
        out.auto = rows
          .map((r) => ({ id: r.id, createdAt: r.createdAt, trigger: r.trigger, size: r.size, counts: r.counts }))
          .sort((a, b) => (b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : b.id - a.id));
      }
      return out;
    } finally {
      db.close();
    }
  })();
}

/** 启动快刷 / 背题会话（v1.7：先清 medexam.ui.*，避免页面记忆改变参数字段含义） */
async function startMode(page, query) {
  await page.evaluate(() => {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('medexam.ui.'))
        .forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  });
  await hashTo(page, `/practice/builtin-neike?${query}`, 1300);
  await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
  return page.evaluate(() => (location.hash.split('/quiz/')[1] || '').split('?')[0]);
}

(async () => {
  const R = makeRunner('qa_17b_migrate');
  if (!fs.existsSync(SRC)) {
    R.ok('迁移前置：源 profile e2e/.qa-v11-run 存在', false, SRC);
    R.summary(null);
    process.exit(1);
  }
  const digestBefore = dirDigest(SRC);
  R.info(`源 profile 文件数=${digestBefore.files} hash=${digestBefore.hash}（只读复制，不打开）`);
  H.copyDir(SRC, TMP);
  const digestCopy = dirDigest(TMP);
  R.ok(`AC10-0 已把 e2e/.qa-v11-run 只读复制为 ${path.basename(TMP)}（原件不打开）`, fs.existsSync(TMP) && digestCopy.files === digestBefore.files, `${digestBefore.files} → ${digestCopy.files}`);

  const { ctx, page, logs } = await L.open();
  await H.injectProbes(ctx).catch(() => undefined);

  let pre = null;
  await R.section('M1 迁移前基线（不加载应用代码的同源探针页）', async () => {
    await page.route('**/qa-migrate-probe.html', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><p id="probe">qa-probe</p></body></html>',
      }),
    );
    await page.goto(`${BASE}/qa-migrate-probe.html`, { waitUntil: 'domcontentloaded' });
    pre = await page.evaluate(readState);
    R.info(`迁移前：version=${pre.version} stores=${JSON.stringify(pre.stores)}`);
    R.info(`迁移前计数：${JSON.stringify(pre.counts)}`);
    R.eq('AC10-1 迁移前 IDB version=10（Dexie version(1) × 10）', pre.version, 10);
    R.ok('AC10-2 迁移前不存在 autoBackups 表（v1.1 旧库）', pre.hasAuto === false && !pre.stores.includes('autoBackups'), pre.stores.join(','));
    R.ok(
      'AC10-3 迁移前旧数据基线非空（banks/questions/attempts/progress 有真实数据）',
      pre.counts.banks >= 1 && pre.counts.questions > 1000 && pre.counts.attempts >= 1 && pre.counts.progress >= 1,
      JSON.stringify(pre.counts),
    );
  });

  await R.section('M2 新构建打开：自动迁移 + 旧数据不丢', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(2600);
    const post = await page.evaluate(readState);
    R.info(`迁移后：version=${post.version} stores=${JSON.stringify(post.stores)}`);
    R.info(`迁移后计数：${JSON.stringify(post.counts)}`);
    R.eq('AC10-4 迁移后 IDB version=20（Dexie version(2) × 10，自动升级）', post.version, 20);
    R.ok('AC10-5 已创建 autoBackups 表（含 ++id 主键与 createdAt/trigger 索引）', post.hasAuto === true && JSON.stringify(post.indexes.autoBackups) === JSON.stringify(['createdAt', 'trigger']), JSON.stringify(post.indexes.autoBackups));
    const oldStores = pre.stores.slice();
    const idxSame = oldStores.every((s) => JSON.stringify((pre.indexes || {})[s]) === JSON.stringify((post.indexes || {})[s]));
    R.ok('AC10-6 旧 7 表的索引集合逐字未变', idxSame, oldStores.map((s) => `${s}:${JSON.stringify(pre.indexes[s])}→${JSON.stringify(post.indexes[s])}`).join(' ; '));
    R.ok('AC10-7 banks 行内容（id/name/qcount/updatedAt）不变', JSON.stringify(pre.banks) === JSON.stringify(post.banks), `${pre.banks.length} → ${post.banks.length}`);
    R.ok(
      'AC10-8 questions 条数与内容校验和不变',
      post.agg.questions.n === pre.agg.questions.n && post.agg.questions.stemSum === pre.agg.questions.stemSum && post.agg.questions.h === pre.agg.questions.h,
      `${JSON.stringify(pre.agg.questions)} → ${JSON.stringify(post.agg.questions)}`,
    );
    R.ok(
      'AC10-9 progress/attempts/sessions/daily 条数与内容校验和不变',
      ['progress', 'attempts', 'sessions', 'daily'].every((k) => JSON.stringify(pre.agg[k]) === JSON.stringify(post.agg[k])),
      ['progress', 'attempts', 'sessions', 'daily'].map((k) => `${k}:${JSON.stringify(pre.agg[k])}→${JSON.stringify(post.agg[k])}`).join(' ; '),
    );
    R.ok(
      'AC10-10 kv 键集合、seededVersion、settings 不变',
      JSON.stringify(pre.kvKeys) === JSON.stringify(post.kvKeys) &&
        pre.seededVersion === post.seededVersion &&
        JSON.stringify(pre.settings) === JSON.stringify(post.settings),
      `${JSON.stringify(pre.kvKeys)} → ${JSON.stringify(post.kvKeys)} seeded=${pre.seededVersion}→${post.seededVersion}`,
    );
    R.ok(
      'AC10-11 旧数据条数逐表未变（除新增 autoBackups）',
      ['banks', 'questions', 'progress', 'attempts', 'sessions', 'daily', 'kv'].every((k) => pre.counts[k] === post.counts[k]),
      JSON.stringify({ pre: pre.counts, post: post.counts }),
    );
    R.ok('AC10-12 正常进入首页（Splash 已离开，出现 6 项指标）', /今日已答/.test(await bodyText(page)) && /累计正确率/.test(await bodyText(page)), '');

    // 迁移后新写入的 open 快照应包含旧数据
    const rows = post.auto || [];
    R.eq('AC10-13 迁移后 autoBackups 恰 1 条', rows.length, 1, JSON.stringify(rows.map((r) => [r.id, r.trigger])));
    R.eq('AC10-14 该条 trigger=open', rows[0] && rows[0].trigger, 'open');
    R.eq('AC10-15 该 open 快照 counts 与旧数据条数一致（attempts）', rows[0] && rows[0].counts.attempts, pre.counts.attempts);
    R.eq('AC10-16 该 open 快照 counts 与旧数据条数一致（progress/daily/sessions）', rows[0] ? `${rows[0].counts.progress}/${rows[0].counts.daily}/${rows[0].counts.sessions}` : '', `${pre.counts.progress}/${pre.counts.daily}/${pre.counts.sessions}`);
    const p = rows[0] ? await autoPayload(page, rows[0].id) : null;
    R.ok(
      'AC10-17 open 快照 payload 含旧 attempts 明细且不含 banks/questions',
      !!p &&
        p.format === 'medexam-autobackup' &&
        p.data.attempts.length === pre.counts.attempts &&
        !/"banks"\s*:/.test(JSON.stringify(p)) &&
        !/"questions"\s*:/.test(JSON.stringify(p)),
      p ? `attempts=${p.data.attempts.length} keys=${Object.keys(p.data).join(',')}` : 'null',
    );

    // 我的页自动备份行
    await hashTo(page, '/profile', 1000);
    const row = await menuRow(page, '自动备份');
    R.ok(
      'AC10-18 迁移后「我的」页自动备份行显示「最近：…（打开应用）· 保留 5 份」',
      !!row && /^最近：.*（打开应用）· 保留 5 份$/.test(row.spans[row.spans.length - 1]),
      row ? row.spans[row.spans.length - 1] : 'null',
    );
  });

  await R.section('M3 迁移后 v1.1 功能仍正常', async () => {
    // 题库详情：v1.1 布局（完整概览 → 章节目录默认折叠 → 题型分类，无紧凑概览条）
    await hashTo(page, '/bank/builtin-neike', 1300);
    const info = await page.evaluate(() => {
      const main = document.querySelector('main');
      const t = main ? main.innerText : '';
      return {
        text: t,
        idxSeq: t.indexOf('顺序练习'),
        idxChap: t.indexOf('章节目录'),
        idxType: t.indexOf('题型分类'),
        idxRing: t.indexOf('已完成'),
      };
    });
    R.ok(
      'AC10-19 题库详情为 v1.1 新布局：完整概览卡（含顺序练习）→ 章节目录 → 题型分类',
      info.idxSeq >= 0 && info.idxChap > info.idxSeq && info.idxType > info.idxChap,
      JSON.stringify({ seq: info.idxSeq, chap: info.idxChap, type: info.idxType }),
    );
    R.ok('AC10-20 无已取消的「紧凑概览条」（已完成 X% · 已做 N 题）', !/已完成\s*\d+%\s*·\s*已做/.test(info.text), (info.text.match(/已完成[^\n]{0,20}/) || [''])[0]);
    const chapNames = await page.evaluate(() => {
      const h = [...document.querySelectorAll('h3')].find((x) => (x.textContent || '').includes('章节目录'));
      const sec = h ? h.closest('section') || h.parentElement : null;
      return sec ? (sec.innerText || '').replace(/\n+/g, '|').slice(0, 120) : '';
    });
    R.ok('AC10-21 章节目录区块渲染正常（默认折叠，仅顶层章节）', chapNames.length > 0 && chapNames.includes('呼吸系统疾病') && !chapNames.includes('支气管哮喘'), chapNames);

    // 清掉 v1.1 遗留会话（仅清理 sessions，便于从第 1 题开始新一轮快刷；不动其它表）
    await L.clearSessions(page);
    const st0 = await page.evaluate(readState);

    // 快刷：作答 1 题 → attempts +1
    const sidQ = await startMode(page, 'mode=quick&type=A1');
    R.ok('AC10-22 快刷模式仍能进入答题页', !!sidQ, sidQ);
    const qBefore = await page.evaluate((sid) => new Promise((res) => {
      const r = indexedDB.open('medexam');
      r.onsuccess = () => {
        const db = r.result;
        const tx = db.transaction('sessions', 'readonly');
        const g = tx.objectStore('sessions').get(sid);
        g.onsuccess = () => { db.close(); res(g.result ? { index: g.result.index, answers: Object.keys(g.result.answers || {}).length, total: (g.result.items || []).length, mode: g.result.mode } : null); };
      };
    }), sidQ);
    R.info('快刷会话：' + JSON.stringify(qBefore));
    // 点一个选项（A）
    const clickRes = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('main button')].find((b) => {
        const sp = b.querySelector('span.rounded-full');
        return sp && (sp.textContent || '').trim() === 'A';
      });
      if (!btn) return { ok: false, reason: 'not-found' };
      if (btn.disabled) return { ok: false, reason: 'disabled' };
      btn.click();
      return { ok: true };
    });
    await sleep(1400);
    const st1 = await page.evaluate(readState);
    R.ok('AC10-23 快刷作答 1 题后 attempts +1（旧数据保留）', clickRes.ok && st1.counts.attempts === st0.counts.attempts + 1, `click=${JSON.stringify(clickRes)} ${st0.counts.attempts}→${st1.counts.attempts}`);

    // 背题：进入背题模式 → 显示正确答案，点选项不写统计
    await hashTo(page, '/', 600);
    await L.clearSessions(page);
    const sidR = await startMode(page, 'mode=recite&type=A1');
    R.ok('AC10-24 背题模式仍能进入答题页', !!sidR, sidR);
    const reciteTxt = await bodyText(page);
    R.ok('AC10-25 背题模式直接显示「正确答案」与背题不计入统计提示', /正确答案/.test(reciteTxt), reciteTxt.slice(0, 120).replace(/\n/g, '|'));
    const st2 = await page.evaluate(readState);
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('main button')].find((b) => {
        const sp = b.querySelector('span.rounded-full');
        return sp && (sp.textContent || '').trim() === 'A';
      });
      if (btn && !btn.disabled) btn.click();
    });
    await sleep(900);
    const st3 = await page.evaluate(readState);
    R.ok(
      'AC10-26 背题模式点击选项不新增答题记录（attempts/daily 不变）',
      st3.counts.attempts === st2.counts.attempts && st3.agg.daily.h === st2.agg.daily.h,
      `attempts ${st2.counts.attempts}→${st3.counts.attempts}`,
    );
  });

  await R.section('M4 横向检查', async () => {
    R.eq('AC10-27 console.error = 0', logs.console.length, 0, logs.console.slice(0, 3).join(' | ').slice(0, 300));
    R.eq('AC10-28 pageerror = 0', logs.pageerror.length, 0, logs.pageerror.slice(0, 3).join(' | ').slice(0, 300));
    R.eq('AC10-29 HTTP ≥ 400 = 0', logs.http.length, 0, logs.http.slice(0, 3).join(' | ').slice(0, 300));
    const digestAfter = dirDigest(SRC);
    R.ok(
      'AC10-30 原始 e2e/.qa-v11-run 未被修改（文件数与摘要不变）',
      digestAfter.files === digestBefore.files && digestAfter.hash === digestBefore.hash,
      `${JSON.stringify(digestBefore)} → ${JSON.stringify(digestAfter)}`,
    );
  });

  R.summary(logs);
  await sleep(200);
  await ctx.close();
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
