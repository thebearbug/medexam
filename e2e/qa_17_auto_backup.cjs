/**
 * QA v1.2 / qa_17_auto_backup.cjs —— 「打开/退出自动备份学习进度」端到端验收
 * 依据：docs/PRD-v1.2-自动备份进度.md §5/§6/§8、docs/ARCH-v1.2-自动备份进度.md §7/§8
 * 环境：preview http://localhost:4173（当前 dist index-BcAN6s_R.js），playwright-core 驱动系统 Chrome，
 *       独立 profile e2e/.qa-v12-run（脚本启动时清空重建，保证冷启动口径可复现）。
 * 只读验收：不改业务代码；只新增本脚本 / qa_17_lib.cjs 与截图 qa-v12-*.png。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const H = require('./qa_17_lib.cjs');
const {
  L,
  sleep,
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
  makeRunner,
} = H;

const BASE = L.BASE;
const NEIKE = 'builtin-neike';
const TRIGGER_LABEL = { open: '打开应用', exit: '退出或切后台', restore: '恢复完整备份后' };
const HOME_LABELS = ['今日已答', '今日正确率', '今日时长', '累计已答', '累计正确率', '连续学习'];
const STATS_LABELS = ['累计已答', '累计正确率', '错题数', '收藏数'];

const idsOf = (rows) => rows.map((r) => r.id);
const newRows = (before, after) => {
  const s = new Set(before.map((r) => r.id));
  return after.filter((r) => !s.has(r.id));
};

/** 答题页底栏按钮（上一题/收藏/答题卡/下一题/完成练习/提交答案…） */
async function clickBottomBar(page, labels) {
  const clicked = await page.evaluate((ls) => {
    const bars = [...document.querySelectorAll('div.fixed.bottom-0')];
    for (const bar of bars) {
      for (const b of bar.querySelectorAll('button')) {
        if (b.disabled) continue;
        const t = (b.innerText || '').replace(/\s+/g, ' ').trim();
        if (ls.some((l) => t === l || t.includes(l))) {
          b.click();
          return t;
        }
      }
    }
    return '';
  }, labels);
  await sleep(200);
  return clicked;
}

/** 点当前弹窗里的按钮（按文本包含匹配） */
async function clickDialogBtn(page, label) {
  const ok = await page.evaluate((lb) => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return false;
    const b = [...d.querySelectorAll('button')].find(
      (x) => !x.disabled && (x.innerText || '').replace(/\s+/g, ' ').trim().includes(lb),
    );
    if (!b) return false;
    b.click();
    return true;
  }, label);
  await sleep(200);
  return ok;
}

/** 关闭最上层弹层（Sheet 右上「关闭」） */
async function closeTopDialog(page) {
  await page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    const b = d && d.querySelector('button[aria-label="关闭"]');
    if (b) b.click();
  });
  await sleep(400);
}

/** 轮询等待 Toast 文本（同时看当前可见 Toast 与累计记录） */
async function waitToast(page, re, timeout = 8000) {
  const t0 = Date.now();
  for (;;) {
    const cur = await currentToast(page);
    if (cur && re.test(cur)) return cur;
    const list = await readToasts(page);
    const hit = list
      .slice()
      .reverse()
      .find((x) => re.test(String(x).replace(/^[EI]:/, '')));
    if (hit) return String(hit).replace(/^[EI]:/, '');
    if (Date.now() - t0 > timeout) return null;
    await sleep(120);
  }
}

/**
 * 作答当前题并推进到下一题：
 * mode='any' 选 A；mode='wrong' 选一个必错选项；mode='correct' 选正确选项。
 * 快刷模式答对 600ms 自动跳下一题；答错则点底栏「下一题」。
 */
async function answerOne(page, mode = 'any', timeout = 1300) {
  const q = await curQuiz(page);
  if (!q) return { ok: false, reason: 'no-quiz' };
  const n = Math.min(5, Math.max(1, q.optionCount || 4));
  const letters = ['A', 'B', 'C', 'D', 'E'].slice(0, n);
  const ans = String(q.answer || '');
  let letter = 'A';
  if (mode === 'wrong') letter = letters.find((l) => !ans.includes(l)) || letters[letters.length - 1];
  else if (mode === 'correct') letter = letters.find((l) => ans.includes(l)) || letters[0];
  const before = q.index; // 0-based（sessions.index）
  const target = before + 2; // curIndex 是 1-based：推进后显示「第 before+2 / N 题」
  const r = await clickOption(page, letter);
  if (!r.ok) return { ok: false, reason: r.reason, q };
  let idx = null;
  const t0 = Date.now();
  for (;;) {
    idx = await curIndex(page);
    if (idx && idx.index >= target) break;
    if (Date.now() - t0 > timeout) break;
    await sleep(120);
  }
  let advanced = !!(idx && idx.index >= target);
  if (!advanced) {
    const clicked = await clickBottomBar(page, ['下一题', '完成练习']);
    if (clicked) {
      const t1 = Date.now();
      for (;;) {
        idx = await curIndex(page);
        if (idx && idx.index >= target) {
          advanced = true;
          break;
        }
        if (Date.now() - t1 > 2000) break;
        await sleep(120);
      }
    }
  }
  return { ok: true, letter, before, after: idx ? idx.index - 1 : null, advanced, q };
}

/**
 * 重置同源数据（保证「冷启动 / 首次安装」口径可复现）：
 * 不删除 profile 目录（沙箱对批量删除有阈值限制），而是在同源探针页里
 * deleteDatabase('medexam') + 清 localStorage/sessionStorage —— 探针页不加载应用代码，
 * 因此不会触发任何自动备份写入。
 */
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
  await sleep(200);
  return r;
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_17_auto_backup');
  const st = { sid: '', qTotal: 0, bankN: 0, downloads: [] };
  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info(`冷启动前置：同源数据已重置（deleteDatabase('medexam')）=> ${JSON.stringify(reset)} profile=${L.PROFILE}`);

  const reqs = [];
  page.on('request', (r) => reqs.push({ type: r.resourceType(), method: r.method(), url: r.url() }));
  page.on('download', (d) => st.downloads.push(d));

  R.info(`BASE=${BASE} profile=${L.PROFILE}`);

  /* ================================================================== */
  /* Q1 冷启动：Splash 期间无记录；离开 Splash 后恰 1 条 open            */
  /* ================================================================== */
  await R.section('Q1 冷启动与 Splash', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const samples = [];
    for (let i = 0; i < 300; i++) {
      const s = await page.evaluate(
        () =>
          new Promise((res) => {
            const text = (document.body ? document.body.innerText : '').slice(0, 80).replace(/\n/g, '|');
            const seeded = /正在准备内置题库|首次启动需要/.test(text);
            const r = indexedDB.open('medexam');
            r.onerror = () => res({ text, seeded, hasStore: false, n: -1 });
            r.onsuccess = () => {
              const db = r.result;
              if (!db.objectStoreNames.contains('autoBackups')) {
                db.close();
                res({ text, seeded, hasStore: false, n: -1 });
                return;
              }
              const tx = db.transaction('autoBackups', 'readonly');
              const q = tx.objectStore('autoBackups').count();
              q.onsuccess = () => {
                db.close();
                res({ text, seeded, hasStore: true, n: q.result });
              };
              q.onerror = () => {
                db.close();
                res({ text, seeded, hasStore: true, n: -1 });
              };
            };
          }),
      );
      samples.push(s);
      if (!s.seeded && s.n > 0) break;
      await sleep(300);
    }
    const seedSamples = samples.filter((s) => s.seeded && s.hasStore);
    R.info(
      `Splash 采样 ${samples.length} 次：seed 中 ${samples.filter((s) => s.seeded).length} 次，` +
        `其中 autoBackups 表已存在 ${seedSamples.length} 次，记录数序列=${JSON.stringify(seedSamples.map((s) => s.n))}`,
    );
    R.ok(
      'AC1-1 Splash（seed 进行中）期间 autoBackups 表已存在且记录数始终为 0',
      seedSamples.length >= 2 && seedSamples.every((s) => s.n === 0),
      `seedSamples=${seedSamples.length} counts=${JSON.stringify(seedSamples.map((s) => s.n))}`,
    );

    await L.waitReady(page);
    await sleep(2500);
    let rows = await autoBrief(page);
    R.eq(
      'AC1-2 冷启动离开 Splash 后 autoBackups 恰 1 条',
      rows.length,
      1,
      JSON.stringify(rows.map((r) => [r.id, r.trigger])),
    );
    R.eq('AC1-3 该条 trigger=open', rows[0] && rows[0].trigger, 'open');
    const p0 = rows[0] ? await autoPayload(page, rows[0].id) : null;
    R.ok(
      'AC1-4 冷启动快照为空进度（progress/attempts/sessions/daily 均 0 条）且格式正确',
      !!p0 &&
        p0.format === 'medexam-autobackup' &&
        p0.version === 1 &&
        ['progress', 'attempts', 'sessions', 'daily'].every(
          (k) => Array.isArray(p0.data[k]) && p0.data[k].length === 0,
        ),
      p0 ? JSON.stringify({ f: p0.format, v: p0.version, c: rows[0].counts }) : 'null',
    );
    await sleep(2500);
    rows = await autoBrief(page);
    R.eq('AC1-5 同一次加载等待 5s 不重复写（仍 1 条）', rows.length, 1, JSON.stringify(rows.map((r) => r.trigger)));
  });

  /* ================================================================== */
  /* Q2 刷新（reload）：每次只新增 1 条 open                             */
  /* ================================================================== */
  await R.section('Q2 刷新只新增 1 条 open', async () => {
    const b0 = await autoBrief(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(2500);
    const b1 = await autoBrief(page);
    const added1 = newRows(b0, b1);
    R.eq(
      'AC1-6 第 1 次 reload 后新增 open 恰 1 条',
      added1.filter((r) => r.trigger === 'open').length,
      1,
      JSON.stringify(added1.map((r) => r.trigger)),
    );
    R.eq(
      'AC1-7 reload 后 open 累计 1→2',
      b1.filter((r) => r.trigger === 'open').length,
      2,
      JSON.stringify(b1.map((r) => [r.id, r.trigger])),
    );
    R.info(
      `reload 期间同时新增 exit ${added1.filter((r) => r.trigger === 'exit').length} 条（pagehide/beforeunload 属 PRD §4 离场入口，观察项）`,
    );
    const b2before = await autoBrief(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await sleep(2500);
    const b2 = await autoBrief(page);
    const added2 = newRows(b2before, b2);
    R.eq(
      'AC1-8 第 2 次 reload 后新增 open 仍恰 1 条',
      added2.filter((r) => r.trigger === 'open').length,
      1,
      JSON.stringify(added2.map((r) => r.trigger)),
    );
    R.eq(
      'AC1-9 连续 reload 后 open 累计 2→3（每次加载 +1）',
      b2.filter((r) => r.trigger === 'open').length,
      3,
      JSON.stringify(b2.map((r) => [r.id, r.trigger])),
    );
    const b3 = await autoBrief(page);
    await sleep(2000);
    const b4 = await autoBrief(page);
    R.eq(
      'AC1-10 同一加载内不重复写（再等 2s 行集合不变）',
      idsOf(b3).join(','),
      idsOf(b4).join(','),
      `${idsOf(b3).join(',')} vs ${idsOf(b4).join(',')}`,
    );
  });

  /* ================================================================== */
  /* Q3 答 3 题 → 离场 → exit 快照内容                                   */
  /* ================================================================== */
  await R.section('Q3 答 3 题 + 离场快照内容', async () => {
    await hashTo(page, `/practice/${NEIKE}?mode=quick&type=A1`, 1300);
    const setupTxt = await bodyText(page);
    R.ok('AC2-0 进入练习设置页（快刷 + A1 型题）', /开始练习|继续练习/.test(setupTxt), setupTxt.slice(0, 80).replace(/\n/g, '|'));
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1700 });
    const sid = await page.evaluate(() => (location.hash.split('/quiz/')[1] || '').split('?')[0]);
    st.sid = sid;
    R.ok('AC2-1 已进入快刷答题页', !!sid, `sid=${sid} hash=${await page.evaluate(() => location.hash)}`);

    const results = [];
    for (let i = 0; i < 3; i++) results.push(await answerOne(page, 'any'));
    R.ok(
      'AC2-2 连续作答 3 题且每题推进到下一题',
      results.length === 3 && results.every((r) => r.ok && r.advanced),
      JSON.stringify(results.map((r) => ({ ok: r.ok, letter: r.letter, from: r.before, to: r.after, reason: r.reason }))),
    );

    const tc0 = await tableCounts(page);
    const att = await attemptsAgg(page);
    const agg = await progressAgg(page);
    const day = await dailyAgg(page);
    R.eq('AC2-3 答题后 attempts 表 3 条', att.count, 3);
    R.eq('AC2-4 progress 表 3 行', agg.count, 3);
    R.eq('AC2-5 daily 今日 attempts=3', day.today.attempts, 3);
    R.eq('AC2-6 sessions 表已记录本次会话（1 条）', tc0.sessions, 1);

    const b0 = await autoBrief(page);
    await exitAndWait(page, 1300);
    const b1 = await autoBrief(page);
    const added = newRows(b0, b1);
    R.eq(
      'AC2-7 离场（visibilitychange→hidden）新增恰 1 条',
      added.length,
      1,
      JSON.stringify(added.map((r) => [r.id, r.trigger])),
    );
    const row = added[0];
    R.eq('AC2-8 新增条 trigger=exit', row && row.trigger, 'exit');
    if (!row) return;

    const payload = await autoPayload(page, row.id);
    const json = JSON.stringify(payload);
    const dkeys = Object.keys(payload.data || {});
    const todayRow = (payload.data.daily || []).find((d) => d.date === todayKey());

    R.eq('AC2-9 payload.format=medexam-autobackup', payload.format, 'medexam-autobackup');
    R.eq('AC2-10 payload.version=1', payload.version, 1);
    R.eq('AC2-11 payload.trigger=exit', payload.trigger, 'exit');
    R.ok(
      'AC2-12 payload.createdAt(ISO) 与 row.createdAt 一致',
      Date.parse(payload.createdAt) === row.createdAt,
      `${payload.createdAt} vs ${row.createdAt}`,
    );
    R.ok(
      'AC2-13 data 恰 5 个键（progress/attempts/sessions/daily/settings）',
      dkeys.length === 5 && ['attempts', 'daily', 'progress', 'sessions', 'settings'].every((k) => dkeys.includes(k)),
      dkeys.join(','),
    );
    R.ok(
      'AC2-14 payload 不含 banks/questions/seededVersion/seededBanks/autoBackups',
      !/"banks"\s*:/.test(json) &&
        !/"questions"\s*:/.test(json) &&
        !/"seededVersion"\s*:/.test(json) &&
        !/"seededBanks"\s*:/.test(json) &&
        !/"autoBackups"\s*:/.test(json),
      json.slice(0, 120),
    );
    R.eq('AC2-15 data.attempts 恰 3 条', payload.data.attempts.length, 3);
    R.eq(
      'AC2-16 data.attempts 题键集合 = attempts 表',
      payload.data.attempts.map((a) => a.key).sort().join(','),
      att.keys.join(','),
    );
    R.eq('AC2-17 payload.daily 今日 attempts=3', todayRow && todayRow.attempts, 3);
    R.eq('AC2-18 payload.progress 条数=3', payload.data.progress.length, 3);
    R.eq('AC2-19 payload.sessions 条数 = sessions 表条数', payload.data.sessions.length, tc0.sessions);
    R.ok(
      'AC2-20 counts 与 payload 数组长度一致',
      row.counts.progress === payload.data.progress.length &&
        row.counts.attempts === payload.data.attempts.length &&
        row.counts.sessions === payload.data.sessions.length &&
        row.counts.daily === payload.data.daily.length,
      JSON.stringify(row.counts),
    );
    R.ok(
      'AC2-21 size 与 payload JSON 长度一致、合理（<1MB）',
      row.size === json.length && row.size > 100 && row.size < 1024 * 1024,
      `size=${row.size} jsonLen=${json.length}`,
    );
    R.ok(
      'AC2-22 data.settings 为归一化设置（fontSize=2 / autoNext=false / autoShowExplain=true）',
      payload.data.settings.fontSize === 2 &&
        payload.data.settings.autoNext === false &&
        payload.data.settings.autoShowExplain === true,
      JSON.stringify(payload.data.settings),
    );

    // 同一次离场的其它事件 / 重复事件不再新增
    const b2 = await autoBrief(page);
    await fireExtraExitEvents(page);
    await sleep(900);
    const b3 = await autoBrief(page);
    R.eq(
      'AC2-23 同一离场的 pagehide/beforeunload/再次 visibilitychange 不再新增（行集合不变）',
      idsOf(b3).join(','),
      idsOf(b2).join(','),
      `${idsOf(b2).join(',')} vs ${idsOf(b3).join(',')}`,
    );
    R.ok('AC2-24 exit 条数未增加（同一次离场只 1 条）', b3.filter((r) => r.trigger === 'exit').length === b2.filter((r) => r.trigger === 'exit').length);

    // 回到前台复位 → 再离场再 +1
    await backToForeground(page);
    const b4 = await autoBrief(page);
    await setVisibility(page, 'hidden');
    await sleep(1200);
    const b5 = await autoBrief(page);
    const added2 = newRows(b4, b5);
    R.eq('AC2-25 回到前台后再次离场再新增 1 条', added2.length, 1, JSON.stringify(added2.map((r) => [r.id, r.trigger])));
    R.eq('AC2-26 该条仍为 trigger=exit', added2[0] && added2[0].trigger, 'exit');
    await backToForeground(page);
  });

  /* ================================================================== */
  /* Q4 保留 5 份：再答 1 题（答错）后连续 7 次离场                       */
  /* ================================================================== */
  await R.section('Q4 保留 5 份', async () => {
    const q4 = await curQuiz(page);
    R.ok('AC3-0 仍停留在原会话（当前第 4 题，index=3）', !!q4 && q4.index === 3, JSON.stringify(q4 && { i: q4.index, k: q4.key, type: q4.type, opt: q4.optionCount, ans: q4.answer }));
    const r4 = await answerOne(page, 'wrong');
    R.ok('AC3-1 第 4 题（故意答错）作答并推进', r4.ok && r4.advanced, JSON.stringify({ ok: r4.ok, letter: r4.letter, from: r4.before, to: r4.after, ans: r4.q && r4.q.answer }));
    const att4 = await attemptsAgg(page);
    const day4 = await dailyAgg(page);
    const agg4 = await progressAgg(page);
    R.eq('AC3-2 attempts 表 4 条', att4.count, 4);
    R.eq('AC3-3 daily 今日 attempts=4', day4.today.attempts, 4);
    R.ok('AC3-4 错题数 ≥1（答错题进入错题本）', agg4.wrong >= 1, `wrong=${agg4.wrong}`);

    const oldIds = idsOf(await autoBrief(page));
    const steps = [];
    let oneEach = 0;
    for (let i = 0; i < 7; i++) {
      const prev = await autoBrief(page);
      await setVisibility(page, 'hidden');
      await sleep(1050);
      const cur = await autoBrief(page);
      const added = newRows(prev, cur);
      steps.push({ i: i + 1, added: added.map((r) => r.trigger), top: cur[0] && cur[0].id, n: cur.length });
      if (added.length === 1 && added[0].trigger === 'exit') oneEach += 1;
      await backToForeground(page);
    }
    R.eq('AC3-5 7 次离场每次都新增恰 1 条 exit', oneEach, 7, JSON.stringify(steps));

    const final = await autoBrief(page);
    R.eq('AC3-6 反复 7 次后表内恰 5 条', final.length, 5, JSON.stringify(final.map((r) => [r.id, r.trigger])));
    const descOk = final.every(
      (r, i) =>
        i === 0 ||
        final[i - 1].createdAt > r.createdAt ||
        (final[i - 1].createdAt === r.createdAt && final[i - 1].id > r.id),
    );
    R.ok('AC3-7 行序按 createdAt DESC, id DESC 降序', descOk, JSON.stringify(final.map((r) => [r.id, r.createdAt, r.trigger])));
    R.ok(
      'AC3-8 更早的行已被删除（序列前的旧 id 全部不在表内）',
      final.every((r) => !oldIds.includes(r.id)),
      `old=${oldIds.join(',')} now=${idsOf(final).join(',')}`,
    );

    const newest = final[0];
    const pNew = await autoPayload(page, newest.id);
    const newToday = (pNew.data.daily || []).find((d) => d.date === todayKey());
    R.eq('AC3-9 最新一条 trigger=exit（本次最后一次离场）', newest.trigger, 'exit');
    R.eq('AC3-10 最新一条 payload.attempts 为最新进度（4 条）', pNew.data.attempts.length, 4);
    R.eq('AC3-11 最新一条 payload.daily 今日 attempts=4', newToday && newToday.attempts, 4);
    R.eq(
      'AC3-12 最新一条 payload.attempts 末条 ts = DB 最新 attempt ts',
      pNew.data.attempts.map((a) => a.ts || 0).sort((x, y) => x - y).pop(),
      att4.lastTs,
    );
    R.ok(
      'AC3-13 保留的 5 条全部为最新进度（均为 4 条 attempts）',
      (await Promise.all(final.map(async (r) => (await autoPayload(page, r.id)).data.attempts.length))).every((n) => n === 4),
    );
  });

  /* ================================================================== */
  /* Q5 「我的」页入口行 + 自动备份弹层                                  */
  /* ================================================================== */
  await R.section('Q5 我的页入口与弹层', async () => {
    await hashTo(page, '/profile', 1000);
    const rowsDB = await autoBrief(page);
    const newest = rowsDB[0];
    const row = await menuRow(page, '自动备份');
    R.ok('AC4-1 「我的」页存在「自动备份」入口行', !!row, row ? row.text : 'null');
    const desc = row ? row.spans[row.spans.length - 1] : '';
    const expDesc = `最近：${fmtDateShort(newest.createdAt)}（${TRIGGER_LABEL[newest.trigger]}）· 保留 5 份`;
    R.eq('AC4-2 入口行副文案 = 最近：MM-DD HH:mm（来源）· 保留 5 份', desc, expDesc);
    R.ok(
      'AC4-3 副文案格式匹配「最近：…（打开应用|退出或切后台|恢复完整备份后）· 保留 5 份」',
      /^最近：\d{2}-\d{2} \d{2}:\d{2}（(打开应用|退出或切后台|恢复完整备份后)）· 保留 5 份$/.test(desc),
      desc,
    );
    const secTxt = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('main button')].find((x) =>
        [...x.querySelectorAll('span')].some((s) => (s.textContent || '').trim() === '自动备份'),
      );
      const sec = btn && btn.closest('section');
      return sec ? sec.innerText : '';
    });
    const idxs = ['导入题库', '备份学习数据', '恢复学习数据', '自动备份', '恢复内置题库'].map((k) => secTxt.indexOf(k));
    R.ok(
      'AC4-4 位于「数据与备份」区块：导入题库→备份学习数据→恢复学习数据→自动备份→恢复内置题库',
      idxs.every((i) => i >= 0) && idxs.slice(1).every((v, i) => v > idxs[i]),
      JSON.stringify(idxs),
    );
    await R.shot(page, '01-profile-autobackup-row');

    await clickMenuRow(page, '自动备份');
    const si = await sheetInfo(page);
    R.ok('AC4-5 点开弹层，标题「自动备份」', !!si && /^自动备份/.test(si.text), si ? si.text.slice(0, 40).replace(/\n/g, '|') : 'null');
    R.eq('AC4-6 弹层列出 5 项（≤5 份）', si && si.rows.length, 5);
    R.eq('AC4-7 每项都有「恢复」按钮（5 个）', si && si.restoreButtons, 5);
    const itemDetail = [];
    let itemOk = true;
    for (let i = 0; i < (si ? si.rows.length : 0); i++) {
      const dbRow = rowsDB[i];
      const it = si.rows[i];
      const timeOk = it.spans[0] === fmtDateSec(dbRow.createdAt);
      const labelOk = it.spans[1] === TRIGGER_LABEL[dbRow.trigger];
      const cntOk = it.text.includes(`做题记录 ${dbRow.counts.attempts} 条`);
      const kbOk = /\d+ KB/.test(it.text);
      if (!(timeOk && labelOk && cntOk && kbOk && it.hasRestoreBtn)) {
        itemOk = false;
        itemDetail.push({ i, got: it.text, exp: [fmtDateSec(dbRow.createdAt), TRIGGER_LABEL[dbRow.trigger], dbRow.counts.attempts] });
      }
    }
    R.ok(
      'AC4-8 每项含 YYYY-MM-DD HH:mm:ss / 来源标签 / 做题记录 N 条 / KB / 恢复按钮，且顺序与 DB 倒序一致',
      itemOk,
      JSON.stringify(itemDetail).slice(0, 400),
    );
    R.ok('AC4-9 弹层底部提示「最多保留最近 5 份，仅含学习进度，不含题库题目」', !!si && si.text.includes('最多保留最近 5 份，仅含学习进度，不含题库题目'), si ? si.text.slice(-40).replace(/\n/g, '|') : '');
    await R.shot(page, '02-autobackup-sheet');

    // 桌面视图（1280×800）下的入口行
    await closeTopDialog(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await sleep(500);
    await R.shot(page, '10-desktop-profile-row');
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(400);
  });

  /* ================================================================== */
  /* Q6 制造差异 → 恢复较早一份 → 回滚校验                               */
  /* ================================================================== */
  await R.section('Q6 恢复自动备份（回滚）', async () => {
    await hashTo(page, `/quiz/${st.sid}`, 1500);
    const q5 = await curQuiz(page);
    R.ok('AC5-0 回到原会话继续第 5 题（index=4）', !!q5 && q5.index === 4, JSON.stringify(q5 && { i: q5.index, k: q5.key, type: q5.type, kind: q5.kind, opt: q5.optionCount }));
    const r5 = await answerOne(page, 'any');
    R.ok('AC5-1 第 5 题作答并推进', r5.ok && r5.advanced, JSON.stringify({ ok: r5.ok, letter: r5.letter, from: r5.before, to: r5.after, reason: r5.reason }));
    const favClicked = await clickBottomBar(page, ['收藏']);
    await sleep(600);
    const aggDiff = await progressAgg(page);
    R.ok('AC5-2 收藏当前题生效（新增 favorite=1 的 progress 行）', favClicked === '收藏' && aggDiff.fav >= 1, `clicked=${favClicked} fav=${aggDiff.fav}`);
    const att5 = await attemptsAgg(page);
    const day5 = await dailyAgg(page);
    R.eq('AC5-3 差异状态：attempts=5', att5.count, 5);
    R.eq('AC5-4 差异状态：daily 今日 attempts=5', day5.today.attempts, 5);

    // 改设置：字号 2（18px）→ 3（20px）
    await hashTo(page, '/settings', 1000);
    const tabClicked = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button[role="tab"]')].find((x) => (x.textContent || '').trim() === '较大');
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(600);
    const setChanged = await kvSettings(page);
    R.ok('AC5-5 设置页改字号为「较大」(fontSize=3) 并持久化', tabClicked && setChanged && setChanged.fontSize === 3, JSON.stringify(setChanged));
    const fontVar1 = await page.evaluate(() => document.documentElement.style.getPropertyValue('--q-font-size'));
    R.eq('AC5-6 改字号后 --q-font-size 即时为 20px', fontVar1, '20px');

    // 打开我的页 → 选最旧一份（较早）恢复
    await hashTo(page, '/profile', 1000);
    const rowsBefore = await autoBrief(page);
    const sigBefore = await banksSig(page);
    const ctBefore = await tableCounts(page);
    st.qTotal = sigBefore.qCount;
    st.bankN = sigBefore.banks.length;
    const target = rowsBefore[rowsBefore.length - 1];
    const targetPayload = await autoPayload(page, target.id);
    R.ok('AC5-7 选中较早的一份（列表第 5 项 / 最旧，id 最小）', rowsBefore.length === 5 && !!target && !!targetPayload, `targetId=${target && target.id}`);
    const exp = {
      attempts: targetPayload.data.attempts.length,
      progress: targetPayload.data.progress.length,
      wrong: targetPayload.data.progress.filter((p) => p.inWrong && !p.mastered).length,
      fav: targetPayload.data.progress.filter((p) => p.favorite).length,
      dailyToday: (targetPayload.data.daily.find((d) => d.date === todayKey()) || {}).attempts || 0,
      totalAttempts: targetPayload.data.progress.reduce((s, p) => s + (p.attempts || 0), 0),
      totalCorrect: targetPayload.data.progress.reduce((s, p) => s + (p.correctCount || 0), 0),
      fontSize: targetPayload.data.settings.fontSize,
      attemptsKeys: targetPayload.data.attempts.map((a) => a.key).sort().join(','),
    };
    R.ok(
      'AC5-8 目标快照与当前状态确有差异（attempts 4≠5、收藏 0≠1、字号 2≠3）',
      exp.attempts === 4 && exp.fav === 0 && exp.fontSize === 2 && aggDiff.fav >= 1,
      JSON.stringify(exp),
    );

    await clickMenuRow(page, '自动备份');
    const clickedItem = await clickRestoreItem(page, rowsBefore.length - 1);
    R.ok('AC5-9 点击较早一份的「恢复」按钮后弹出确认框', clickedItem);
    const dlg = await dialogText(page);
    R.ok('AC5-10 确认弹窗标题「恢复自动备份？」', /恢复自动备份？/.test(dlg), dlg.slice(0, 100).replace(/\n/g, '|'));
    R.ok('AC5-11 弹窗正文含「题库与题目不变」', dlg.includes('题库与题目不变'), dlg.replace(/\n/g, '|').slice(0, 200));
    R.ok(
      `AC5-12 弹窗正文含目标时间（${fmtDate(target.createdAt)}）`,
      dlg.includes(fmtDate(target.createdAt)),
      dlg.replace(/\n/g, '|').slice(0, 240),
    );
    R.ok(
      'AC5-13 弹窗含「操作不可撤销」以及「取消」「覆盖并恢复」按钮',
      dlg.includes('操作不可撤销') && dlg.includes('取消') && dlg.includes('覆盖并恢复'),
      dlg.replace(/\n/g, '|').slice(-80),
    );
    await R.shot(page, '03-restore-confirm-dialog');

    const confirmed = await clickDialogBtn(page, '覆盖并恢复');
    R.ok('AC5-14 点击「覆盖并恢复」', confirmed);
    const toastMsg = await waitToast(page, /已从自动备份恢复/, 6000);
    await R.shot(page, '04-restore-toast');
    R.ok('AC5-15 恢复成功 Toast「已从自动备份恢复」', !!toastMsg && /已从自动备份恢复/.test(toastMsg), String(toastMsg));

    await sleep(900);
    const rowsAfter = await autoBrief(page);
    R.eq(
      'AC6-1 恢复后 autoBackups 行数不变（仍 5 条）且 id 完全一致（未新增快照）',
      idsOf(rowsAfter).join(','),
      idsOf(rowsBefore).join(','),
      `${idsOf(rowsBefore).join(',')} vs ${idsOf(rowsAfter).join(',')}`,
    );

    const attAfter = await attemptsAgg(page);
    const aggAfter = await progressAgg(page);
    const dayAfter = await dailyAgg(page);
    const setRestored = await kvSettings(page);
    R.eq('AC5-16 恢复后 attempts 条数 = 快照', attAfter.count, exp.attempts);
    R.eq('AC5-17 恢复后 attempts 题键集合 = 快照', attAfter.keys.join(','), exp.attemptsKeys);
    R.eq('AC5-18 恢复后 progress 条数 = 快照', aggAfter.count, exp.progress);
    R.eq('AC5-19 恢复后 Σprogress.attempts = 快照 Σattempts', aggAfter.sumAttempts, exp.totalAttempts);
    R.eq('AC5-20 恢复后错题数 = 快照', aggAfter.wrong, exp.wrong);
    R.eq('AC5-21 恢复后收藏数 = 快照（新收藏被回滚）', aggAfter.fav, exp.fav);
    R.eq('AC5-22 恢复后 daily 今日 attempts = 快照', dayAfter.today.attempts, exp.dailyToday);
    R.eq('AC5-23 恢复后 settings.fontSize 回到快照值（3 → 2）', setRestored.fontSize, exp.fontSize);

    const fontVar2 = await page.evaluate(() => document.documentElement.style.getPropertyValue('--q-font-size'));
    R.eq('AC5-24 恢复后（不 reload）--q-font-size 即时回到 18px', fontVar2, '18px');

    const head = await profileHeader(page);
    R.eq('AC5-25 我的页头部「累计答题」即时刷新 = 快照 Σattempts', headNum(head['累计答题']), String(exp.totalAttempts));
    R.eq('AC5-26 我的页头部「错题」即时刷新 = 快照错题数', headNum(head['错题']), String(exp.wrong));
    R.eq('AC5-27 我的页头部「收藏」即时刷新 = 快照收藏数', headNum(head['收藏']), String(exp.fav));
    R.eq(
      'AC5-28 我的页头部「正确率」即时刷新 = 快照计算值',
      headNum(head['正确率']),
      exp.totalAttempts > 0 ? fmtPct(pct(exp.totalCorrect, exp.totalAttempts)) : '—',
    );
    const setRow = await menuRow(page, '设置');
    R.ok(
      'AC5-29 我的页「设置」行字号文案即时刷新（当前字号 18px）',
      !!setRow && setRow.spans[setRow.spans.length - 1].includes('当前字号 18px'),
      setRow ? setRow.spans.join(' / ') : 'null',
    );
    await R.shot(page, '05-profile-after-restore');

    const sigAfter = await banksSig(page);
    R.ok(
      'AC5-30 恢复后 banks 行数与内容不变',
      JSON.stringify(sigAfter.banks) === JSON.stringify(sigBefore.banks),
      `${JSON.stringify(sigBefore.banks).slice(0, 100)} vs ${JSON.stringify(sigAfter.banks).slice(0, 100)}`,
    );
    R.ok(
      'AC5-31 恢复后 questions 条数与内容校验和不变',
      sigAfter.qCount === sigBefore.qCount && sigAfter.qStemSum === sigBefore.qStemSum && sigAfter.qHash === sigBefore.qHash,
      `qCount ${sigBefore.qCount}→${sigAfter.qCount} stemSum ${sigBefore.qStemSum}→${sigAfter.qStemSum} hash ${sigBefore.qHash}→${sigAfter.qHash}`,
    );
    R.ok(
      'AC5-32 恢复后 kv 键集合与 seededVersion 不变（仅 settings 被覆盖）',
      JSON.stringify(sigAfter.kvKeys) === JSON.stringify(sigBefore.kvKeys) && sigAfter.seededVersion === sigBefore.seededVersion,
      `${JSON.stringify(sigBefore.kvKeys)} vs ${JSON.stringify(sigAfter.kvKeys)} seeded=${sigBefore.seededVersion}→${sigAfter.seededVersion}`,
    );
    R.ok(
      'AC5-33 恢复后 banks/questions 表条数不变（表级计数）',
      (await tableCounts(page).then((c) => c.banks === ctBefore.banks && c.questions === ctBefore.questions)),
      `${ctBefore.banks}/${ctBefore.questions}`,
    );

    // 首页 / 统计页 / 收藏页 即时反映
    await hashTo(page, '/', 900);
    const M = await metricCards(page, HOME_LABELS);
    const mv = (k) => metricVal(M[k]);
    const expAcc = exp.totalAttempts > 0 ? fmtPct(pct(exp.totalCorrect, exp.totalAttempts)) : '—';
    R.eq('AC5-34 首页「今日已答」= 快照 daily 今日 attempts', mv('今日已答'), String(exp.dailyToday));
    R.eq('AC5-35 首页「累计已答」= 快照 Σattempts', mv('累计已答'), String(exp.totalAttempts));
    R.eq('AC5-36 首页「累计正确率」= 快照计算值', mv('累计正确率'), expAcc);
    await R.shot(page, '06-home-after-restore');
    await hashTo(page, '/stats', 900);
    const S = await metricCards(page, STATS_LABELS);
    R.eq('AC5-37 统计页「累计已答」= 快照', metricVal(S['累计已答']), String(exp.totalAttempts));
    R.eq('AC5-38 统计页「累计正确率」= 快照', metricVal(S['累计正确率']), expAcc);
    R.eq('AC5-39 统计页「错题数」= 快照', metricVal(S['错题数']), String(exp.wrong));
    R.eq('AC5-40 统计页「收藏数」= 快照', metricVal(S['收藏数']), String(exp.fav));
    await hashTo(page, '/favorites', 800);
    const ftxt = await bodyText(page);
    R.ok(
      'AC5-41 收藏页随恢复刷新（收藏回滚为 0 → 「暂无收藏」）',
      exp.fav === 0 && /暂无收藏/.test(ftxt),
      ftxt.slice(0, 140).replace(/\n/g, '|'),
    );
  });

  /* ================================================================== */
  /* Q7 手动完整备份导出 + 用该文件恢复 → restore 触发                    */
  /* ================================================================== */
  await R.section('Q7 完整备份导出与 restore 触发', async () => {
    await hashTo(page, '/profile', 1000);
    const rowsBefore = await autoBrief(page);
    const sigBefore = await banksSig(page);
    st.qTotal = sigBefore.qCount;
    st.bankN = sigBefore.banks.length;
    const attBefore = await attemptsAgg(page);

    const dlPromise = page.waitForEvent('download', { timeout: 90000 });
    const clicked = await clickMenuRow(page, '备份学习数据');
    let dl = null;
    try {
      dl = await dlPromise;
    } catch (e) {
      R.info('download 事件未触发: ' + String(e && e.message ? e.message : e));
    }
    R.ok('AC7-0 点击「备份学习数据」触发浏览器下载（Web 手动导出路径）', clicked && !!dl, dl ? dl.suggestedFilename() : 'no-download');
    if (!dl) return;
    const tmpPath = path.join(os.tmpdir(), `qa-v12-backup-${Date.now()}.json`);
    await dl.saveAs(tmpPath);
    const raw = fs.readFileSync(tmpPath, 'utf8');
    let bk = null;
    try {
      bk = JSON.parse(raw);
    } catch (e) {
      R.ok('AC7-1 手动备份文件为合法 JSON', false, String(e));
      return;
    }
    R.ok('AC7-1 导出文件名形如 medexam-backup-YYYYMMDD-HHmm.json', /^medexam-backup-\d{8}-\d{4}\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
    R.eq('AC7-2 完整备份仍为 format=medexam-backup / version=1', `${bk.format}:${bk.version}`, 'medexam-backup:1');
    const dkeys = Object.keys(bk.data || {}).sort();
    R.ok(
      'AC7-3 完整备份 data 仍为 7 张表（banks/questions/progress/attempts/sessions/daily/kv，无 autoBackups）',
      JSON.stringify(dkeys) === JSON.stringify(['attempts', 'banks', 'daily', 'kv', 'progress', 'questions', 'sessions']) &&
        !('autoBackups' in (bk.data || {})),
      dkeys.join(','),
    );
    R.ok('AC7-4 完整备份 JSON 全文不含 autoBackups 键', !/"autoBackups"\s*:/.test(raw), `len=${raw.length}`);
    R.ok('AC7-5 完整备份 attempts 条数 = 当前 DB（4）', bk.data.attempts.length === attBefore.count, `${bk.data.attempts.length} vs ${attBefore.count}`);
    R.ok(
      'AC7-6 完整备份 banks/questions 条数 = 当前 DB',
      bk.data.banks.length === sigBefore.banks.length && bk.data.questions.length === sigBefore.qCount,
      `${bk.data.banks.length}/${bk.data.questions.length} vs ${sigBefore.banks.length}/${sigBefore.qCount}`,
    );
    const bkToast = await waitToast(page, /备份已导出/, 8000);
    R.ok('AC7-7 导出成功 Toast「备份已导出：…」', !!bkToast && /备份已导出/.test(bkToast), String(bkToast));

    // 用该文件「恢复学习数据」（覆盖）
    const fcPromise = page.waitForEvent('filechooser', { timeout: 20000 });
    const clicked2 = await clickMenuRow(page, '恢复学习数据');
    let fc = null;
    let fcErr = '';
    try {
      fc = await fcPromise;
    } catch (e) {
      fcErr = String(e && e.message ? e.message : e);
    }
    R.ok('AC7-8 点击「恢复学习数据」弹出文件选择器', !!fc, fcErr || `clicked=${clicked2}`);
    if (!fc) return;
    await fc.setFiles(tmpPath);
    let dlg = '';
    for (let i = 0; i < 60; i++) {
      dlg = await dialogText(page);
      if (/恢复学习数据/.test(dlg) && /覆盖并恢复/.test(dlg)) break;
      await sleep(300);
    }
    R.ok('AC7-9 出现「恢复学习数据」覆盖确认弹窗', /恢复学习数据/.test(dlg) && /覆盖并恢复/.test(dlg), dlg.slice(0, 140).replace(/\n/g, '|'));
    const okBtn = await clickDialogBtn(page, '覆盖并恢复');
    R.ok('AC7-10 点击「覆盖并恢复」', okBtn);
    const restoreToast = await waitToast(page, /学习数据已恢复/, 240000);
    R.ok('AC7-11 完整备份恢复成功 Toast「学习数据已恢复」', !!restoreToast, String(restoreToast));

    let newRow = null;
    for (let i = 0; i < 60; i++) {
      const rows = await autoBrief(page);
      if (rows.length && rows[0].trigger === 'restore' && !rowsBefore.some((r) => r.id === rows[0].id)) {
        newRow = rows[0];
        break;
      }
      await sleep(300);
    }
    const rowsAfter = await autoBrief(page);
    R.ok('AC7-12 完整备份恢复后新增 1 条 trigger=restore 的自动备份（位于最新）', !!newRow, JSON.stringify(rowsAfter.map((r) => [r.id, r.trigger])));
    R.eq('AC7-13 恢复后表内仍为 5 条（仅按 5 份上限裁剪）', rowsAfter.length, 5, JSON.stringify(rowsAfter.map((r) => [r.id, r.trigger])));
    const keptOld = rowsBefore.filter((r) => rowsAfter.some((x) => x.id === r.id));
    R.eq('AC7-14 restore 不清空已有自动备份（原 5 条保留 4 条）', keptOld.length, 4, `before=${idsOf(rowsBefore).join(',')} after=${idsOf(rowsAfter).join(',')}`);
    const dropped = rowsBefore.filter((r) => !rowsAfter.some((x) => x.id === r.id));
    R.ok(
      'AC7-15 被裁剪的恰是最旧一条（原列表最后一项）',
      dropped.length === 1 && dropped[0].id === rowsBefore[rowsBefore.length - 1].id,
      `dropped=${JSON.stringify(dropped.map((r) => r.id))}`,
    );
    if (newRow) {
      const p = await autoPayload(page, newRow.id);
      R.eq('AC7-16 restore 快照 payload.trigger=restore', p.trigger, 'restore');
      R.ok('AC7-17 restore 快照格式/版本正确（medexam-autobackup / 1）', p.format === 'medexam-autobackup' && p.version === 1, `${p.format}:${p.version}`);
      R.ok(
        'AC7-18 restore 快照 attempts 条数 = 完整备份 attempts 条数',
        p.data.attempts.length === bk.data.attempts.length,
        `${p.data.attempts.length} vs ${bk.data.attempts.length}`,
      );
      R.ok(
        'AC7-19 restore 快照 counts 与 payload 数组一致',
        newRow.counts.attempts === p.data.attempts.length && newRow.counts.progress === p.data.progress.length,
        JSON.stringify(newRow.counts),
      );
    }
    const sigAfter = await banksSig(page);
    R.ok(
      'AC7-20 完整备份恢复后题库题目回写成功（条数与备份一致）',
      sigAfter.qCount === bk.data.questions.length && sigAfter.banks.length === bk.data.banks.length,
      `${sigAfter.qCount}/${sigAfter.banks.length} vs ${bk.data.questions.length}/${bk.data.banks.length}`,
    );
    await sleep(400);
    const rowUI = await menuRow(page, '自动备份');
    R.ok(
      'AC7-21 「我的」页自动备份行来源更新为「恢复完整备份后」',
      !!rowUI && /（恢复完整备份后）/.test(rowUI.spans[rowUI.spans.length - 1]),
      rowUI ? rowUI.spans[rowUI.spans.length - 1] : 'null',
    );
    await clickMenuRow(page, '自动备份');
    const si = await sheetInfo(page);
    R.ok(
      'AC7-22 弹层首项来源标签 = 恢复完整备份后',
      !!si && si.rows.length === 5 && si.rows[0].spans[1] === '恢复完整备份后',
      si ? JSON.stringify(si.rows[0] && si.rows[0].spans) : 'null',
    );
    await closeTopDialog(page);
    await R.shot(page, '07-profile-after-restore-backup');
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch (e) {
      /* ignore */
    }
  });

  /* ================================================================== */
  /* Q8 恢复出厂设置：清空 + 仅 1 条空 open + 首页归零                    */
  /* ================================================================== */
  await R.section('Q8 恢复出厂设置', async () => {
    await hashTo(page, '/settings', 1000);
    let clicked = false;
    try {
      await L.clickBtn(page, '恢复出厂设置', { wait: 600 });
      clicked = true;
    } catch (e) {
      clicked = false;
    }
    let dlg = '';
    for (let i = 0; i < 30; i++) {
      dlg = await dialogText(page);
      if (/清空并重置/.test(dlg)) break;
      await sleep(250);
    }
    R.ok('AC8-0 出现「恢复出厂设置」确认弹窗（清空并重置）', clicked && /恢复出厂设置/.test(dlg) && /清空并重置/.test(dlg), dlg.slice(0, 140).replace(/\n/g, '|'));
    const okBtn = await clickDialogBtn(page, '清空并重置');
    R.ok('AC8-1 点击「清空并重置」', okBtn);
    const t = await waitToast(page, /已恢复出厂设置/, 240000);
    R.ok('AC8-2 恢复出厂成功 Toast「已恢复出厂设置，并重新写入内置题库」', !!t && /已恢复出厂设置/.test(t), String(t));
    await sleep(3000);
    const rows = await autoBrief(page);
    R.eq('AC8-3 恢复出厂后 autoBackups 恰 1 条', rows.length, 1, JSON.stringify(rows.map((r) => [r.id, r.trigger])));
    R.eq('AC8-4 该条 trigger=open', rows[0] && rows[0].trigger, 'open');
    const p = rows[0] ? await autoPayload(page, rows[0].id) : null;
    R.ok(
      'AC8-5 该条为空进度快照（progress/attempts/sessions/daily 全为空数组）',
      !!p && ['progress', 'attempts', 'sessions', 'daily'].every((k) => Array.isArray(p.data[k]) && p.data[k].length === 0),
      p ? JSON.stringify(Object.keys(p.data).map((k) => [k, p.data[k].length])) : 'null',
    );
    R.ok(
      'AC8-6 该条 settings 为默认值（fontSize=2 / autoNext=false / autoShowExplain=true）',
      !!p && p.data.settings.fontSize === 2 && p.data.settings.autoNext === false && p.data.settings.autoShowExplain === true,
      p ? JSON.stringify(p.data.settings) : 'null',
    );
    R.ok(
      'AC8-7 该条 counts 全 0 且 size 很小',
      !!rows[0] && ['progress', 'attempts', 'sessions', 'daily'].every((k) => rows[0].counts[k] === 0) && rows[0].size < 1024,
      JSON.stringify(rows[0] && { counts: rows[0].counts, size: rows[0].size }),
    );
    const tc = await tableCounts(page);
    R.ok(
      `AC8-8 数据库：attempts/progress/sessions/daily 清空，内置题库重新写入（${st.bankN} 库 / ${st.qTotal} 题）`,
      tc.attempts === 0 && tc.progress === 0 && tc.sessions === 0 && tc.daily === 0 && tc.banks === st.bankN && tc.questions === st.qTotal,
      JSON.stringify(tc),
    );
    await sleep(3200);
    R.eq('AC8-9 等待 3s 未出现第 2 条快照', (await autoBrief(page)).length, 1);
    await hashTo(page, '/', 900);
    const M = await metricCards(page, HOME_LABELS);
    const mv = (k) => metricVal(M[k]);
    R.ok(
      'AC8-10 首页 6 项指标全部归零（今日已答 0 / 正确率 — / 时长 0秒 / 累计已答 0 / 累计正确率 — / 连续学习 0）',
      mv('今日已答') === '0' && mv('今日正确率') === '—' && mv('今日时长') === '0秒' && mv('累计已答') === '0' && mv('累计正确率') === '—' && mv('连续学习') === '0',
      JSON.stringify(Object.fromEntries(HOME_LABELS.map((k) => [k, mv(k)]))),
    );
    await R.shot(page, '08-home-after-factory-reset');
  });

  /* ================================================================== */
  /* Q9 空态：清空 autoBackups 后入口行与弹层                            */
  /* ================================================================== */
  await R.section('Q9 空态（我的页行 + 弹层）', async () => {
    await hashTo(page, '/', 500);
    await clearAutoBackups(page);
    R.eq('AC9-0 清空 autoBackups 后表内 0 条（测试构造空态）', (await autoBrief(page)).length, 0);
    await hashTo(page, '/profile', 1000);
    const row = await menuRow(page, '自动备份');
    R.ok(
      'AC9-1 空表时入口行副文案为「暂无自动备份」',
      !!row && row.spans[row.spans.length - 1] === '暂无自动备份',
      row ? row.spans[row.spans.length - 1] : 'null',
    );
    await clickMenuRow(page, '自动备份');
    const si = await sheetInfo(page);
    R.ok(
      'AC9-2 弹层空态文案「暂无自动备份。每次打开或退出应用时会自动保存一次学习进度。」',
      !!si && si.text.includes('暂无自动备份。每次打开或退出应用时会自动保存一次学习进度。'),
      si ? si.text.replace(/\n/g, '|').slice(0, 120) : 'null',
    );
    R.ok('AC9-3 空态下不显示「恢复」按钮', !!si && si.restoreButtons === 0, si ? String(si.restoreButtons) : '');
    R.ok('AC9-4 空态仍显示底部说明「最多保留最近 5 份…」', !!si && si.text.includes('最多保留最近 5 份'), '');
    await R.shot(page, '09-autobackup-empty-sheet');
    R.eq('AC9-5 SPA 内切换页面不会自动补写快照（仍 0 条）', (await autoBrief(page)).length, 0);
    await closeTopDialog(page);
  });

  /* ================================================================== */
  /* Q10 全程：无 console 错误 / 无下载（除手动导出）/ 无外网 / 无 Share   */
  /* ================================================================== */
  await R.section('Q10 全程横向检查', async () => {
    R.eq('AC9-10 console.error = 0', logs.console.length, 0, logs.console.slice(0, 3).join(' | ').slice(0, 300));
    R.eq('AC9-11 pageerror = 0', logs.pageerror.length, 0, logs.pageerror.slice(0, 3).join(' | ').slice(0, 300));
    R.eq('AC9-12 HTTP ≥ 400 = 0', logs.http.length, 0, logs.http.slice(0, 3).join(' | ').slice(0, 300));
    const toasts = await readToasts(page);
    const errs = toasts.filter((t) => t.startsWith('E:'));
    R.ok('AC9-13 全程无错误 Toast（累计 Toast 记录中无 error 条目）', errs.length === 0, JSON.stringify(errs));
    R.info('累计 Toast 记录：' + JSON.stringify(toasts));
    const native = await page.evaluate(() => JSON.parse(sessionStorage.getItem('__qaNativeDialogs') || '[]'));
    R.eq('AC9-14 全程无原生 alert/confirm/prompt', native.length, 0, JSON.stringify(native));
    const share = await page.evaluate(() => JSON.parse(sessionStorage.getItem('__qaShare') || '[]'));
    R.eq('AC9-15 全程未调用 navigator.share（无 Share 弹窗）', share.length, 0, JSON.stringify(share));
    R.eq(
      'AC9-16 全程仅 1 次浏览器下载（手动导出完整备份），自动备份路径零下载',
      st.downloads.length,
      1,
      st.downloads.map((d) => d.suggestedFilename()).join(','),
    );
    const nonLocal = reqs.filter((r) => !r.url.startsWith(BASE));
    R.eq('AC9-17 全程无外部网络请求（全部同源本地静态资源）', nonLocal.length, 0, JSON.stringify(nonLocal.slice(0, 3)));
    const nonGet = reqs.filter((r) => r.method !== 'GET');
    const ws = reqs.filter((r) => ['websocket', 'eventsource'].includes(r.type));
    R.ok(
      'AC9-18 无 WebSocket/EventSource、无非 GET 请求（无后端通信）',
      ws.length === 0 && nonGet.length === 0,
      JSON.stringify([...ws, ...nonGet].slice(0, 3)),
    );
    const types = [...new Set(reqs.map((r) => r.type))].sort();
    R.info(`请求类型集合=${JSON.stringify(types)} 总请求数=${reqs.length}`);
  });

  R.summary(logs);
  await sleep(200);
  await ctx.close();
})().catch(async (e) => {
  console.error('FATAL', e);
  process.exit(1);
});
