/**
 * L 备份与恢复 E2E：备份下载（文件名/结构/与数据库一致）→ 破坏数据 → 恢复（取消 / 确认覆盖）→ 非法备份文件校验。
 * 运行：node e2e/qa_11_backup.cjs
 */
const fs = require('fs');
const path = require('path');
const L = require('./qa_lib.cjs');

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


const NOT_JSON = path.resolve(__dirname, 'qa-invalid-backup-notjson.json');
const BAD_FORMAT = path.resolve(__dirname, 'qa-invalid-backup-format.json');

async function waitToast(page, re, timeout = 30000) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < timeout) {
    const b = (await L.bodyText(page)).replace(/\n/g, ' ');
    last = b;
    if (re.test(b)) return { ok: true, text: b };
    await L.sleep(100);
  }
  return { ok: false, text: last };
}

const mainText = async (page) => (await page.locator('main').innerText()).replace(/\n/g, ' ');

async function snapshot(page) {
  return {
    banks: (await L.idbAll(page, 'banks')).length,
    questions: await L.idbCount(page, 'questions'),
    progress: await L.idbCount(page, 'progress'),
    attempts: await L.idbCount(page, 'attempts'),
    sessions: await L.idbCount(page, 'sessions'),
    daily: await L.idbCount(page, 'daily'),
  };
}

/** 在答题页选第一个（或正确）选项并提交 */
async function answerFirst(page, json) {
  const text = await mainText(page);
  const q = json ? L.findQByPageText(json, text) : null;
  const opts = page.locator('main button').filter({ has: page.locator('span.rounded-full') });
  const n = await opts.count();
  if (n === 0) return { answered: false, q };
  let pick = 0;
  if (q && q.answer) {
    const idx = 'ABCDEFGH'.indexOf(String(q.answer[0]).toUpperCase());
    if (idx >= 0 && idx < n) pick = idx;
  }
  await opts.nth(pick).click();
  await L.sleep(250);
  await L.clickBtn(page, '提交答案', { wait: 900 });
  return { answered: true, q, pick };
}

/** 点击按钮并等待系统文件选择器，选中指定文件 */
async function chooseFile(page, trigger, file) {
  const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 20000 }), trigger()]);
  await fc.setFiles(file);
  await L.sleep(1500);
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_11_backup');
  const sjJson = L.bankJson('shenjing.json');

  fs.writeFileSync(NOT_JSON, 'not a valid json {{{', 'utf8');
  fs.writeFileSync(BAD_FORMAT, JSON.stringify({ format: 'other-app', version: 1, data: {} }), 'utf8');

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await L.go(page, '/profile', 1000);
    await L.waitText(page, /备份学习数据/, 15000);
    const profileText = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok(
      'L 「我的」页提供 导入题库 / 备份学习数据 / 恢复学习数据 / 恢复内置题库 入口',
      /导入题库/.test(profileText) && /备份学习数据/.test(profileText) && /恢复学习数据/.test(profileText) && /恢复内置题库/.test(profileText),
      profileText.slice(0, 300),
    );

    // ---------- 1. 备份学习数据 ----------
    const s0 = await snapshot(page);
    R.info('备份前数据库: ' + JSON.stringify(s0));
    const toastP = waitToast(page, /备份已导出/, 20000);
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 90000 }),
      page.locator('button').filter({ hasText: '备份学习数据' }).first().click(),
    ]);
    const fileName = dl.suggestedFilename();
    const backupPath = path.resolve(__dirname, `qa-backup-${fileName}`);
    await dl.saveAs(backupPath);
    const tBackup = await toastP;
    const size = fs.statSync(backupPath).size;
    R.info(`备份文件: ${fileName} → ${backupPath} (${size} 字节)`);
    R.ok(
      'L 备份下载成功，文件名形如 medexam-backup-YYYYMMDD-HHmm.json',
      /^medexam-backup-\d{8}-\d{4}\.json$/.test(fileName),
      `fileName=${fileName}`,
    );
    R.ok('L 备份文件非空（> 1MB）', size > 1024 * 1024, `size=${size}`);
    R.ok('L 备份成功提示「备份已导出：<文件名>」', tBackup.ok && tBackup.text.includes(`备份已导出：${fileName}`), tBackup.text.slice(-200));

    const bj = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    R.ok(
      'L 备份 JSON 结构：format=medexam-backup / version=1 / app=medexam / exportedAt 为 ISO 时间',
      bj.format === 'medexam-backup' && bj.version === 1 && bj.app === 'medexam' && !Number.isNaN(Date.parse(bj.exportedAt)),
      JSON.stringify({ format: bj.format, version: bj.version, app: bj.app, exportedAt: bj.exportedAt }),
    );
    const tables = ['banks', 'questions', 'progress', 'attempts', 'sessions', 'daily', 'kv'];
    R.ok(
      'L 备份包含全部 7 张表（banks/questions/progress/attempts/sessions/daily/kv）',
      tables.every((k) => Array.isArray(bj.data && bj.data[k])),
      tables.map((k) => `${k}=${Array.isArray(bj.data && bj.data[k]) ? bj.data[k].length : 'NA'}`).join(' '),
    );
    R.eq('L 备份 banks 数与数据库一致', bj.data.banks.length, s0.banks);
    R.eq('L 备份 questions 数与数据库一致', bj.data.questions.length, s0.questions);
    R.eq('L 备份 progress 条数与数据库一致', bj.data.progress.length, s0.progress);
    R.eq('L 备份 attempts 条数与数据库一致', bj.data.attempts.length, s0.attempts);
    R.eq('L 备份 daily 条数与数据库一致', bj.data.daily.length, s0.daily);
    R.ok(
      'L 备份包含 4 个内置题库（builtin-waike/neike/quanke/shenjing）',
      ['builtin-waike', 'builtin-neike', 'builtin-quanke', 'builtin-shenjing'].every((id) => bj.data.banks.some((b) => b.id === id)),
      bj.data.banks.map((b) => b.id).join(','),
    );
    await L.shot(page, 'l01-backup-done');

    // ---------- 2. 破坏数据：删除一个自建导入库 + 在神经病学答 1 题 ----------
    const banksNow = await L.idbAll(page, 'banks');
    const victim = banksNow
      .filter((b) => !b.builtin && b.qcount === 7)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    let victimId = '';
    if (!victim) {
      R.info('未找到含 7 题的自建导入库（需先运行 qa_09_import.cjs），跳过错题破坏步骤中的删除库');
    } else {
      victimId = victim.id;
      R.info(`待删除自建库: ${victim.name} (${victim.id})`);
      await L.go(page, `/bank/${victim.id}`, 1000);
      await L.waitText(page, /共 7 题/, 15000);
      await page.locator('button').filter({ hasText: '删除' }).first().click();
      await L.sleep(600);
      await page.locator('[role="dialog"]').last().getByRole('button', { name: '确认删除' }).click();
      const tDel = await waitToast(page, /题库已删除/, 15000);
      R.ok('L 备份后删除自建库成功（用于验证恢复）', tDel.ok, tDel.text.slice(-160));
      await L.sleep(1000);
      const afterDel = await snapshot(page);
      R.ok(
        'L 删除自建库后数据库已变化（banks -1，questions -7）',
        afterDel.banks === s0.banks - 1 && afterDel.questions === s0.questions - 7,
        JSON.stringify(afterDel),
      );
    }

    const sj = (await L.idbAll(page, 'banks')).find((b) => b.name === '神经病学');
    const sjProg0 = await L.idbCount(page, 'progress', 'bankId', sj.id);
    // 已作答过的题目编号（避免重复作答同一题导致 progress 不增加）
    const answeredNos = new Set(
      (await L.idbAll(page, 'progress', 'bankId', sj.id)).map((r) => String(r.key).split('::')[1]),
    );
    await L.go(page, `/practice/${sj.id}?mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\/\s*\d+\s*题/, 20000);
    let ans = { answered: false };
    for (let pos = 1; pos <= 8; pos++) {
      if (pos > 1) {
        await L.jumpTo(page, pos);
        await L.sleep(400);
      }
      const q = L.findQByPageText(sjJson, await mainText(page));
      if (!q || answeredNos.has(String(q.no))) continue;
      R.info(`备份后作答神经病学第 ${pos} 题: ${q.no}`);
      ans = await answerFirst(page, sjJson);
      break;
    }
    R.ok('L 备份后在神经病学作答 1 道未做过的题（制造新数据）', ans.answered, '未找到可作答的新题');
    await L.sleep(900);
    const sjProg1 = await L.idbCount(page, 'progress', 'bankId', sj.id);
    const s1 = await snapshot(page);
    R.info(`作答后: 神经病学 progress ${sjProg0}→${sjProg1} :: 全库 ${JSON.stringify(s1)}`);
    R.ok('L 新作答已写入 progress（神经病学 progress +1）', sjProg1 === sjProg0 + 1, `${sjProg0}→${sjProg1}`);
    R.ok('L 破坏后数据与备份不一致（attempts 增加）', s1.attempts > s0.attempts, `attempts ${s0.attempts}→${s1.attempts}`);

    // ---------- 3. 恢复学习数据：先取消 ----------
    await L.go(page, '/profile', 1000);
    await L.waitText(page, /恢复学习数据/, 15000);
    await chooseFile(page, () => page.locator('button').filter({ hasText: '恢复学习数据' }).first().click(), backupPath);
    await L.waitText(page, /覆盖并恢复/, 20000);
    let dlg = page.locator('[role="dialog"]').last();
    const dlgText = (await dlg.innerText()).replace(/\n/g, ' ');
    R.info('恢复确认弹窗: ' + dlgText.slice(0, 320));
    R.ok(
      'L 选择备份文件后弹出确认框（含文件名/备份时间/包含数量/覆盖警告）',
      /恢复学习数据/.test(dlgText) &&
        dlgText.includes(fileName) &&
        /备份时间：/.test(dlgText) &&
        /包含：题库 \d+ 个 · 题目 \d+ 题 · 做题记录 \d+ 条 · 练习会话 \d+ 个/.test(dlgText) &&
        /覆盖且不可撤销/.test(dlgText),
      dlgText.slice(0, 320),
    );
    R.ok(
      'L 确认框中的题库/题目数量与备份一致',
      dlgText.includes(`题库 ${s0.banks} 个`) && dlgText.includes(`题目 ${s0.questions} 题`) && dlgText.includes(`做题记录 ${s0.progress} 条`),
      dlgText.slice(0, 320),
    );
    await L.shot(page, 'l02-restore-confirm');
    await dlg.getByRole('button', { name: '取消' }).click();
    await L.sleep(800);
    const afterCancel = await snapshot(page);
    R.ok(
      'L 取消恢复后数据未被修改（仍为破坏后状态）',
      afterCancel.banks === s1.banks && afterCancel.questions === s1.questions && afterCancel.attempts === s1.attempts,
      JSON.stringify(afterCancel),
    );

    // ---------- 4. 恢复学习数据：确认覆盖 ----------
    await chooseFile(page, () => page.locator('button').filter({ hasText: '恢复学习数据' }).first().click(), backupPath);
    await L.waitText(page, /覆盖并恢复/, 20000);
    dlg = page.locator('[role="dialog"]').last();
    const toastRestoreP = waitToast(page, /学习数据已恢复/, 120000);
    await dlg.getByRole('button', { name: '覆盖并恢复' }).click();
    const tRestore = await toastRestoreP;
    R.ok('L 确认恢复后提示「学习数据已恢复」', tRestore.ok, tRestore.text.slice(-200));
    await L.sleep(1500);
    const s2 = await snapshot(page);
    R.info('恢复后数据库: ' + JSON.stringify(s2));
    R.ok(
      'L 恢复后 banks / questions 数量与备份一致',
      s2.banks === s0.banks && s2.questions === s0.questions,
      `banks=${s2.banks}(期望 ${s0.banks}) questions=${s2.questions}(期望 ${s0.questions})`,
    );
    R.ok(
      'L 恢复后 progress / attempts / sessions / daily 与备份一致',
      s2.progress === s0.progress && s2.attempts === s0.attempts && s2.sessions === s0.sessions && s2.daily === s0.daily,
      `progress=${s2.progress}/${s0.progress} attempts=${s2.attempts}/${s0.attempts} sessions=${s2.sessions}/${s0.sessions} daily=${s2.daily}/${s0.daily}`,
    );
    if (victimId) {
      const back = await L.idbAll(page, 'banks');
      const vBank = back.find((b) => b.id === victimId);
      const vQ = await L.idbCount(page, 'questions', 'bankId', victimId);
      R.ok('L 恢复后被删除的自建库及其 7 道题目回来了', !!vBank && vQ === 7, `bank=${!!vBank} questions=${vQ}`);
    }
    const sjProg2 = await L.idbCount(page, 'progress', 'bankId', sj.id);
    R.ok('L 恢复后神经病学新增的作答记录被回滚（progress 回到备份时）', sjProg2 === sjProg0, `${sjProg0}→${sjProg1}→${sjProg2}`);

    // 页面刷新后数据一致（AppContext 重新加载）
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);
    await L.go(page, '/banks', 1000);
    await L.waitText(page, /共 \d+ 个题库/, 15000);
    const banksText = (await L.bodyText(page)).replace(/\n/g, ' ');
    R.ok('L 刷新后题库列表显示恢复后的题库数', banksText.includes(`共 ${s0.banks} 个题库`), banksText.slice(0, 200));
    await L.shot(page, 'l03-after-restore');

    // ---------- 5. 非法备份文件校验 ----------
    await L.go(page, '/profile', 1000);
    await L.waitText(page, /恢复学习数据/, 15000);
    const bad1P = waitToast(page, /无法作为备份恢复|不是有效的 JSON/, 8000);
    await chooseFile(page, () => page.locator('button').filter({ hasText: '恢复学习数据' }).first().click(), NOT_JSON);
    const bad1 = await bad1P;
    R.ok('L 非 JSON 文件提示「文件不是有效的 JSON，无法作为备份恢复」', bad1.ok && /文件不是有效的 JSON，无法作为备份恢复/.test(bad1.text), bad1.text.slice(-200));
    R.ok('L 非法文件不弹出恢复确认框', (await page.locator('[role="dialog"]').count()) === 0, `dialogs=${await page.locator('[role="dialog"]').count()}`);

    const bad2P = waitToast(page, /文件格式不正确|缺少 format/, 8000);
    await chooseFile(page, () => page.locator('button').filter({ hasText: '恢复学习数据' }).first().click(), BAD_FORMAT);
    const bad2 = await bad2P;
    R.ok(
      'L 格式不符的 JSON 提示「文件格式不正确：缺少 format="medexam-backup"」',
      bad2.ok && /文件格式不正确：缺少 format="medexam-backup"/.test(bad2.text),
      bad2.text.slice(-200),
    );
    const s3 = await snapshot(page);
    R.ok(
      'L 非法备份文件未修改任何数据',
      s3.banks === s0.banks && s3.questions === s0.questions && s3.progress === s0.progress,
      JSON.stringify(s3),
    );
    await L.shot(page, 'l04-invalid-backup');
  } catch (e) {
    R.info('脚本异常: ' + (e && e.stack ? e.stack : e));
    R.ok('L 脚本完整执行（无异常中断）', false, e && e.message ? e.message : String(e));
  } finally {
    R.summary(logs);
    await ctx.close().catch(() => {});
  }
})();
