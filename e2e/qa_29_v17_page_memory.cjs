/**
 * QA v1.7 / qa_29_v17_page_memory.cjs —— 页面状态记忆 / 错题本章节树 / 版本号展示
 * 覆盖 PRD v1.7 验收 84–96（FR-E / FR-F）与 99（FR-H 展示面，静态 + 我的页 UI）。
 *
 *   S0  版本号（99）：静态（package.json / models.ts / build.gradle / dist 当前构建 / release APK / README / 单测）
 *                    + 「我的」页关于行 / 页脚 / 关于弹窗（无 1.0.0 残留）
 *   S1  设置页选择持久化（84）
 *   S2  URL 优先 + 空值清空（85）
 *   S3  默认值 / 清空 localStorage / 恢复出厂清空 medexam.ui.*（87）
 *   S4  答题卡切模式回写记忆（86）
 *   S5  题库详情：返回（POP）恢复展开态 + 滚动；首次/前进仍折叠置顶（88）
 *   S6  数据准备（错题与收藏）+ 通用返回滚动 / PUSH 置顶 / 刷新置顶 / 上限 20（89）
 *   S7  错题本筛选记忆（分桶）+ 错题本章节树（91、92–96）
 *   S8  答题页不参与滚动记忆 / 答题卡不改 scrollY / 返回恢复上一页（90）
 *
 * 断言编号 V17E-…。独立 profile：e2e/.qa-v17-memory（可用 QA_PROFILE 覆盖）。
 * 脚本开头 resetOriginData（清库 + localStorage，可重复运行）；中途 purgeAnswerData 属测试侧复位。
 * 运行：node e2e/qa_29_v17_page_memory.cjs > e2e/.qa-v17-memory.out.log 2>&1
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

if (!process.env.QA_PROFILE) process.env.QA_PROFILE = path.resolve(__dirname, '.qa-v17-memory');

const H = require('./qa_v17_lib.cjs');
const { L, sleep, enc, resetOriginData, injectProbes, makeRunner } = H;

const ROOT = path.resolve(__dirname, '..');
const BANK = 'builtin-neike';
const CH_A = '循环系统疾病 / 心血管神经症'; // 5 题，全 A1
const CH_B = '泌尿系统疾病 / 遗传性肾病'; // 3 题，全 A2
const CH_LEG = '血液系统疾病 / 凝血障碍性疾病'; // 8 题 {A1:1,A2:4,J:3}
const LEU = '血液系统疾病 / 白血病'; // 220 题，A1 69
const TOP_CIR = '循环系统疾病';
const TOP_URO = '泌尿系统疾病';
const TOP_HEM = '血液系统疾病';
const SUB_URO = '泌尿系统疾病 / 总论'; // 90 题
const UI_PRACTICE = 'medexam.ui.practice.' + BANK;
const UI_DETAIL = 'medexam.ui.bankDetail.' + BANK;
const UI_WRONG = 'medexam.ui.wrong';
const UI_SCROLL = 'medexam.ui.scroll';

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** 设置页三张 SelectorCard 的当前值 */
async function cards(page) {
  const [c, t, m] = await Promise.all([
    H.cardInfo(page, '章节'),
    H.cardInfo(page, '题型'),
    H.cardInfo(page, '模式'),
  ]);
  return {
    chapter: c ? c.value : null,
    type: t ? t.value : null,
    mode: m ? m.value : null,
    raw: { c, t, m },
  };
}

/** 点击 PageHeader 返回按钮 */
async function clickBack(page) {
  return page.evaluate(() => {
    const b = document.querySelector('button[aria-label="返回"]');
    if (!b) return false;
    b.click();
    return true;
  });
}

/** 浏览器历史返回（触发 POP，同文档 hash 路由） */
async function histBack(page, waitMs = 1000) {
  await page.evaluate(() => history.back());
  await sleep(waitMs);
}

/** 按主按钮文本查找/点击（排除弹层内） */
async function clickMainText(page, text, opts = {}) {
  const r = await page.evaluate(
    ({ t, ex, once }) => {
      const b = [...document.querySelectorAll('main button')].find((x) => {
        if (x.closest('[role="dialog"]')) return false;
        if (x.getAttribute('aria-label') && !ex) {
          /* 带 aria-label 的图标按钮不参与文本匹配 */
        }
        const s = (x.innerText || '').replace(/\s+/g, ' ').trim();
        return ex ? s === t : s.includes(t);
      });
      if (!b) return { ok: false, reason: 'not-found' };
      if (b.disabled) return { ok: false, reason: 'disabled' };
      b.click();
      return { ok: true, text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40), once: !!once };
    },
    { t: text, ex: !!opts.exact, once: false },
  );
  await sleep(opts.wait ?? 700);
  return r;
}

/** 点击「收藏」页 / 错题本 的列表项（QuestionListItem 主内容按钮） */
async function clickFirstListItem(page) {
  const r = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('main button')].filter((b) => {
      const cls = String(b.className || '');
      const txt = (b.innerText || '').replace(/\s+/g, ' ').trim();
      /* 排除页头题库切换（「全部题库」/ 库名）与「收藏练习」「错题练习」等动作按钮 */
      if (txt.length < 10) return false;
      return cls.includes('flex-1') && cls.includes('text-left') && !b.getAttribute('aria-label');
    });
    const b = btns[0];
    if (!b) return { ok: false, reason: 'no-item', n: btns.length };
    if (b.disabled) return { ok: false, reason: 'disabled' };
    b.click();
    return { ok: true, n: btns.length, text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40) };
  });
  await sleep(900);
  return r;
}

/** 当前 hash（去掉 #） */
const hashPath = (page) => page.evaluate(() => location.hash.replace(/^#/, ''));

/**
 * 把当前题「答错」并落进错题本：
 * - 选择题：点错选项 + 提交（answerCurrent）
 * - 简答题（type=J / 无选项）：填草稿 → 查看参考答案 → 我答错了
 */
async function answerWrongAny(page) {
  const q = await H.curQuiz(page);
  if (!q) return { judge: 'none', kind: 'no-q' };
  const isEssay = q.type === 'J' || q.optionCount === 0;
  if (!isEssay) {
    const r = await H.answerCurrent(page, 'wrong', 620);
    return { judge: r.judge, kind: 'choice', ok: r.ok, letter: r.letter, idx: r.index, key: (r.key || '').slice(-18) };
  }
  const ta = page.locator('textarea').first();
  await ta.fill('QA 自动化简答草稿：用于把本简答题标记为答错（v1.7 页面记忆验收）');
  await sleep(220);
  const ref = await H.clickMainBtn(page, '查看参考答案', { wait: 480 });
  const wr = await H.clickMainBtn(page, '我答错了', { wait: 720 });
  const body = await page.locator('body').innerText();
  const judge = /回答错误/.test(body) ? 'wrong' : /回答正确/.test(body) ? 'correct' : 'none';
  return { judge, kind: 'essay', ref: ref.ok || ref.reason, wr: wr.ok || wr.reason, idx: q.index, key: String(q.key).slice(-18) };
}

/** 当前页最大可滚动量 */
async function maxScroll(page) {
  return page.evaluate(() =>
    Math.max(0, Math.round(Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight || 0 : 0) - window.innerHeight)),
  );
}

/* ------------------------------------------------------------------ */
/* S0 版本号静态检查                                                    */
/* ------------------------------------------------------------------ */

function staticVersionChecks(R) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  R.eq('V17E-0.1 package.json version = 1.3.0', pkg.version, '1.3.0');

  const models = fs.readFileSync(path.join(ROOT, 'src/types/models.ts'), 'utf8');
  const m = /export const APP_VERSION\s*=\s*'([^']+)'/.exec(models);
  R.eq('V17E-0.2 models.ts APP_VERSION = v1.3', m && m[1], 'v1.3');

  const gradlePath = path.join(ROOT, 'android/app/build.gradle');
  if (fs.existsSync(gradlePath)) {
    const g = fs.readFileSync(gradlePath, 'utf8');
    R.ok(
      'V17E-0.3 android/app/build.gradle versionCode 3 / versionName "1.3"',
      /versionCode\s+3\b/.test(g) && /versionName\s+"1\.3"/.test(g),
      (g.match(/versionCode[^\n]*|versionName[^\n]*/g) || []).join(' | '),
    );
  } else {
    R.ok('V17E-0.3 android/app/build.gradle 存在（versionCode 3 / versionName "1.3"）', false, 'missing file');
  }

  // 当前被测构建（v1.7 冻结构建 dist）
  const idxPath = path.join(ROOT, 'dist/index.html');
  const idx = fs.existsSync(idxPath) ? fs.readFileSync(idxPath, 'utf8') : '';
  const entryMatch = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(idx);
  const entry = entryMatch ? entryMatch[1] : null;
  R.ok(
    'V17E-0.4 dist/index.html 指向当前 v1.7 冻结构建 index-B3_VKqAn.js',
    !!entry && entry === 'index-B3_VKqAn.js',
    'entry=' + entry,
  );
  const entryPath = entry ? path.join(ROOT, 'dist/assets', entry) : null;
  if (entryPath && fs.existsSync(entryPath)) {
    const buf = fs.readFileSync(entryPath);
    R.ok(
      'V17E-0.5 入口 JS 字节数与哈希匹配（1002534 B / sha256 72987012…）',
      buf.length === 1002534 && sha256(buf).startsWith('72987012'),
      `bytes=${buf.length} sha=${sha256(buf).slice(0, 12)}`,
    );
  } else {
    R.ok('V17E-0.5 入口 JS 存在', false, 'missing');
  }

  // 单测守卫（验收 100 静态部分）
  const vt = path.join(ROOT, 'src/core/__tests__/version.test.ts');
  const vtText = fs.existsSync(vt) ? fs.readFileSync(vt, 'utf8') : '';
  R.ok(
    'V17E-0.6 version.test.ts 已按 v1.3 / 1.3.0 更新',
    /v1\.3/.test(vtText) && /1\.3\.0/.test(vtText) && !/v1\.1|1\.1\.0/.test(vtText),
    `exists=${fs.existsSync(vt)} len=${vtText.length}`,
  );

  // qa_18 脚本侧同步更新
  const q18 = fs.readFileSync(path.join(__dirname, 'qa_18_redo.cjs'), 'utf8');
  R.ok(
    'V17E-0.7 e2e/qa_18_redo.cjs 版本断言已按 v1.3 更新（含 1.3.0 / v1.3 / versionCode 3）',
    q18.includes("'1.3.0'") && q18.includes("'v1.3'") && /versionCode\\s\+3/.test(q18),
    `has130=${q18.includes("'1.3.0'")} hasV13=${q18.includes("'v1.3'")} gradle3=${/versionCode\\s\+3/.test(q18)}`,
  );

  // 发布产物 + README（PRD 99：release/medexam-v1.3.0-debug.apk，README 记录字节数与 SHA-256）
  const apk = path.join(ROOT, 'release/medexam-v1.3.0-debug.apk');
  if (fs.existsSync(apk)) {
    const buf = fs.readFileSync(apk);
    const sha = sha256(buf);
    R.ok('V17E-0.8 产物 release/medexam-v1.3.0-debug.apk 存在且非空', buf.length > 100000, `bytes=${buf.length} sha256=${sha.slice(0, 16)}…`);
    const readmeRaw = fs.existsSync(path.join(ROOT, 'README.md')) ? fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8') : '';
    /* README 的字节数带千分位（15,823,747），比对前去掉逗号 */
    const readme = readmeRaw.replace(/(\d),(\d)/g, '$1$2');
    R.ok(
      'V17E-0.9 README 记录 v1.3.0 APK（文件名 + 字节数/哈希 + 版本号）',
      readme.includes('medexam-v1.3.0-debug.apk') && readme.includes(String(buf.length)) && readme.includes(sha.slice(0, 12)) && /versionCode 3|versionCode 3\b/.test(readme),
      `hasName=${readme.includes('medexam-v1.3.0-debug.apk')} hasSize=${readme.includes(String(buf.length))} hasSha=${readme.includes(sha.slice(0, 12))}`,
    );
    /* 交叉校验：README 记载的 APK 内嵌前端 JS（字节数 + SHA-256 前缀）须与 dist 现行构建一致 */
    const jsName = (fs.existsSync(path.join(ROOT, 'dist/index.html')) ? fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8') : '');
    const jsRef = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(jsName);
    const jsBuf = jsRef ? fs.readFileSync(path.join(ROOT, 'dist/assets', jsRef[1])) : Buffer.alloc(0);
    const jsSha = sha256(jsBuf);
    R.ok(
      'V17E-0.9b APK 记载的内嵌前端与 dist 同一构建（README 含 ' + (jsRef ? jsRef[1] : 'index-?.js') + ' 的字节数与 SHA-256 前缀，且与本机 dist 实测一致）',
      !!jsRef && readme.includes(jsRef[1]) && readme.includes(String(jsBuf.length)) && readme.includes(jsSha.slice(0, 12)),
      `entry=${jsRef && jsRef[1]} bytes=${jsBuf.length} sha=${jsSha.slice(0, 12)} inReadme(bytes/sha)=${jsBuf.length > 0 && readme.includes(String(jsBuf.length))}/${readme.includes(jsSha.slice(0, 12))}`,
    );
  } else {
    const rel = fs.existsSync(path.join(ROOT, 'release')) ? fs.readdirSync(path.join(ROOT, 'release')).join(',') : '(no release dir)';
    R.ok('V17E-0.8 产物 release/medexam-v1.3.0-debug.apk 存在且非空', false, '缺失；release/ 现有=' + rel);
    const readme = fs.existsSync(path.join(ROOT, 'README.md')) ? fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8') : '';
    R.ok(
      'V17E-0.9 README 记录 v1.3.0 APK（文件名 + 字节数/哈希 + 版本号）',
      readme.includes('medexam-v1.3.0-debug.apk'),
      'README 含 v1.3.0 APK 名称=' + readme.includes('medexam-v1.3.0-debug.apk'),
    );
  }
}

/* ------------------------------------------------------------------ */

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = makeRunner('qa_29_v17_page_memory');
  await injectProbes(ctx);
  const reset = await resetOriginData(page);
  R.info('reset=' + JSON.stringify(reset) + ' profile=' + L.PROFILE);

  /* ================================================================ */
  /* S0 版本号（99）                                                  */
  /* ================================================================ */
  await R.section('S0 版本号 v1.3（PRD 99）', async () => {
    staticVersionChecks(R);

    await L.go(page, '/profile', 1400);
    await L.waitText(page, /关于医考智练|今日已答|学习概览/, 30000);
    await sleep(500);
    const body = await page.locator('body').innerText();
    const rowAbout = await H.menuRow(page, '关于医考智练');
    R.ok(
      'V17E-0.10 我的页「关于医考智练」菜单行 desc = 版本 v1.3',
      !!rowAbout && rowAbout.spans.includes('版本 v1.3'),
      JSON.stringify(rowAbout && rowAbout.spans),
    );
    R.ok(
      'V17E-0.11 我的页页脚 = 医考智练 v1.3 · 离线刷题 · 数据本地存储',
      body.includes('医考智练 v1.3 · 离线刷题 · 数据本地存储'),
      (body.match(/医考智练[^\n]*/) || [''])[0],
    );
    R.ok('V17E-0.12 我的页无 1.0.0 / v1.0.0 残留', !/1\.0\.0/.test(body), (body.match(/[^\n]*1\.0\.0[^\n]*/) || [''])[0]);

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(300);
    await R.shot(page, '17-profile-footer-v1.3');

    await H.clickMenuRow(page, '关于医考智练');
    const aboutMsg = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      const p = d ? d.querySelector('p') : null;
      return {
        title: d && d.querySelector('h3') ? (d.querySelector('h3').textContent || '').trim() : null,
        firstLine: p ? (p.textContent || '').split('\n')[0].trim() : null,
        text: d ? (d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 400) : '',
      };
    });
    R.ok('V17E-0.13 关于弹窗标题 = 关于医考智练', aboutMsg.title === '关于医考智练', String(aboutMsg.title));
    R.eq('V17E-0.14 关于弹窗消息首行 = 版本 v1.3', aboutMsg.firstLine, '版本 v1.3');
    R.ok('V17E-0.15 关于弹窗含「版本 v1.3」且无 1.0.0 残留', /版本 v1\.3/.test(aboutMsg.text) && !/1\.0\.0/.test(aboutMsg.text), aboutMsg.text.slice(0, 120));
    await R.shot(page, '18-about-version-v1.3');
    await H.clickDialogBtn(page, '知道了', { wait: 400 });
  });

  /* ================================================================ */
  /* S1 设置页选择持久化（84）                                         */
  /* ================================================================ */
  await R.section('S1 设置页选择持久化（PRD 84）', async () => {
    await H.toSetup(page, BANK, '');
    const base = await cards(page);
    const info0 = await H.setupInfo(page);
    R.ok(
      'V17E-1.1 冷启动无记忆：章节=全部章节 / 题型=全部题型 / 模式=顺序练习，当前范围 8678',
      base.chapter === '全部章节' && base.type === '全部题型' && base.mode === '顺序练习' && info0.scopeCount === 8678,
      JSON.stringify({ base, scope: info0.scopeCount }),
    );

    // 选章节（心血管神经症）
    const op = await H.openChapterSheet(page);
    const rows = await H.chapterRows(page, '[role="dialog"]');
    const cr = await H.clickRowName(page, CH_A, { wait: 850 });
    const dn = await H.clickSheetDone(page);
    R.ok(
      'V17E-1.2 章节弹层选「循环系统疾病 / 心血管神经症」→ 章节卡片显示「心血管神经症」',
      op.ok === true && rows.length > 0 && cr.ok === true && dn.ok === true && (await cards(page)).chapter === '心血管神经症',
      JSON.stringify({ op, n: rows.length, cr, dn, card: (await cards(page)).chapter }),
    );

    // 选题型（A1型题）
    await H.openCard(page, '题型');
    const tco = await H.clickTypeOption(page, 'A1');
    await H.closeSheet(page);
    const c1 = await cards(page);
    const info1 = await H.setupInfo(page);
    R.ok(
      'V17E-1.3 题型选 A1型题 → 题型卡片「A1型题」、当前范围 5 题',
      tco.ok === true && c1.type === 'A1型题' && info1.scopeCount === 5,
      JSON.stringify({ tco, type: c1.type, scope: info1.scopeCount }),
    );

    // 选模式（章节练习）
    await H.openCard(page, '模式');
    const pm = await H.pickMode(page, '章节练习');
    const c2 = await cards(page);
    R.ok(
      'V17E-1.4 模式选「章节练习」→ 模式卡片「章节练习」',
      pm.ok === true && c2.mode === '章节练习',
      JSON.stringify({ pm, mode: c2.mode }),
    );

    const mem1 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-1.5 记忆键 medexam.ui.practice.builtin-neike = {chapters:[心血管神经症], types:["A1"], mode:"chapter"}',
      !!mem1 && JSON.stringify(mem1.chapters) === JSON.stringify([CH_A]) && JSON.stringify(mem1.types) === JSON.stringify(['A1']) && mem1.mode === 'chapter',
      JSON.stringify(mem1),
    );
    const body1 = await page.locator('body').innerText();
    R.ok(
      'V17E-1.6 「当前范围」标签行同步：题型：A1型题 / 章节：心血管神经症 / 模式：章节练习',
      /题型：A1型题/.test(body1) && /章节：心血管神经症/.test(body1) && /模式：章节练习/.test(body1),
      body1.replace(/\s+/g, ' ').slice(0, 200),
    );

    // 开始练习 → 返回（POP）
    const st = await H.startPrimary(page);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(450);
    R.ok('V17E-1.7 开始练习进入答题页（sid 存在）', st.ok === true && !!st.sid, JSON.stringify(st));
    const backOk = await clickBack(page);
    await sleep(900);
    await L.waitText(page, /当前范围|模式：/, 10000);
    await sleep(300);
    const c3 = await cards(page);
    R.ok(
      'V17E-1.8 返回（POP）→ 三项仍为「心血管神经症 / A1型题 / 章节练习」（SelectorCard 与当前范围标签一致）',
      backOk === true && c3.chapter === '心血管神经症' && c3.type === 'A1型题' && c3.mode === '章节练习' && /模式：章节练习/.test(await page.locator('body').innerText()),
      JSON.stringify({ backOk, c3 }),
    );

    // 回首页（/）→ 从题库详情/无参数进入 /practice/内科学
    await L.go(page, '/', 1100);
    await L.waitText(page, /今日已答|还没有题库|切换/, 15000);
    await H.toSetup(page, BANK, '');
    const c4 = await cards(page);
    const info4 = await H.setupInfo(page);
    R.ok(
      'V17E-1.9 回首页后无参数再进 /practice/内科学 → 仍为「心血管神经症 / A1型题 / 章节练习」、范围 5 题',
      c4.chapter === '心血管神经症' && c4.type === 'A1型题' && c4.mode === '章节练习' && info4.scopeCount === 5,
      JSON.stringify({ c4, scope: info4.scopeCount }),
    );
  });

  /* ================================================================ */
  /* S2 URL 优先 + 空值清空（85）                                      */
  /* ================================================================ */
  await R.section('S2 URL 参数优先与空值清空（PRD 85）', async () => {
    // 记忆此刻 = {chapters:[CH_A], types:['A1'], mode:'chapter'}
    await H.toSetup(page, BANK, `chapter=${enc(LEU)}`);
    const c1 = await cards(page);
    const i1 = await H.setupInfo(page);
    const mem1 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-2.1 ?chapter=白血病 → 章节=白血病；题型/模式沿用记忆（A1型题 / 章节练习）；范围 69（白血病 A1）',
      c1.chapter === '白血病' && c1.type === 'A1型题' && c1.mode === '章节练习' && i1.scopeCount === 69,
      JSON.stringify({ c1, scope: i1.scopeCount }),
    );
    R.ok(
      'V17E-2.2 URL 带非空 chapter 视为一次选择并写入记忆（chapters=[白血病]，types/mode 不变）',
      !!mem1 && JSON.stringify(mem1.chapters) === JSON.stringify([LEU]) && JSON.stringify(mem1.types) === JSON.stringify(['A1']) && mem1.mode === 'chapter',
      JSON.stringify(mem1),
    );

    await H.toSetup(page, BANK, 'mode=seq');
    const c2 = await cards(page);
    const i2 = await H.setupInfo(page);
    const mem2 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-2.3 ?mode=seq → 模式=顺序练习；章节/题型沿用记忆（白血病 / A1型题）',
      c2.mode === '顺序练习' && c2.chapter === '白血病' && c2.type === 'A1型题' && i2.scopeCount === 69,
      JSON.stringify({ c2, scope: i2.scopeCount }),
    );
    R.ok('V17E-2.4 记忆 mode 同步为 seq（chapters/types 不变）', !!mem2 && mem2.mode === 'seq' && JSON.stringify(mem2.chapters) === JSON.stringify([LEU]) && JSON.stringify(mem2.types) === JSON.stringify(['A1']), JSON.stringify(mem2));

    await H.toSetup(page, BANK, 'chapter=&type=');
    const c3 = await cards(page);
    const i3 = await H.setupInfo(page);
    const mem3 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-2.5 ?chapter=&type=（空值）→ 章节=全部章节 / 题型=全部题型；范围 8678（整库）；模式保持顺序练习',
      c3.chapter === '全部章节' && c3.type === '全部题型' && c3.mode === '顺序练习' && i3.scopeCount === 8678,
      JSON.stringify({ c3, scope: i3.scopeCount }),
    );
    R.ok(
      'V17E-2.6 空值同时清除记忆中的 chapters / types（置为 []）',
      !!mem3 && JSON.stringify(mem3.chapters) === '[]' && JSON.stringify(mem3.types) === '[]' && mem3.mode === 'seq',
      JSON.stringify(mem3),
    );

    await H.toSetup(page, BANK, '');
    const c4 = await cards(page);
    const i4 = await H.setupInfo(page);
    R.ok(
      'V17E-2.7 再进入无参数 → 仍为全部章节 / 全部题型 / 顺序练习（记忆已被清空）',
      c4.chapter === '全部章节' && c4.type === '全部题型' && c4.mode === '顺序练习' && i4.scopeCount === 8678,
      JSON.stringify({ c4, scope: i4.scopeCount }),
    );

    // 非法 mode → 回退记忆（当前 seq），不写入非法值
    await H.toSetup(page, BANK, 'mode=bogus');
    const c5 = await cards(page);
    const mem5 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-2.8 ?mode=bogus（非法）→ 回退记忆/默认「顺序练习」，记忆 mode 仍为 seq',
      c5.mode === '顺序练习' && !!mem5 && mem5.mode === 'seq',
      JSON.stringify({ mode: c5.mode, mem: mem5 }),
    );
  });

  /* ================================================================ */
  /* S3 默认值 / 清空 localStorage / 恢复出厂（87）                     */
  /* ================================================================ */
  await R.section('S3 默认与恢复出厂清空 medexam.ui.*（PRD 87）', async () => {
    await H.clearUiMemory(page);
    await L.go(page, '/', 1000);
    await L.waitText(page, /今日已答|还没有题库|切换/, 15000);
    const keys0 = await H.uiKeys(page);
    await H.toSetup(page, BANK, '');
    const c0 = await cards(page);
    const i0 = await H.setupInfo(page);
    R.ok(
      'V17E-3.1 清空 localStorage（medexam.ui.*）后无参数进入 → 全部章节 / 全部题型 / 顺序练习，范围 8678',
      keys0.length === 0 && c0.chapter === '全部章节' && c0.type === '全部题型' && c0.mode === '顺序练习' && i0.scopeCount === 8678,
      JSON.stringify({ keys0, c0, scope: i0.scopeCount }),
    );

    // 造一些记忆（含练习设置记忆）
    await H.toSetup(page, BANK, `chapter=${enc(LEU)}&type=A1&mode=seq`);
    const keysBefore = await H.uiKeys(page);
    R.ok('V17E-3.2 恢复出厂前存在 medexam.ui.practice.builtin-neike 记忆键', keysBefore.includes(UI_PRACTICE), JSON.stringify(keysBefore));

    // 恢复出厂设置
    await L.go(page, '/settings', 1100);
    await L.waitText(page, /恢复出厂设置|题目字号/, 15000);
    await sleep(400);
    const clk = await clickMainText(page, '恢复出厂设置', { exact: false, wait: 700 });
    const dlgText = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      return d ? (d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160) : null;
    });
    const confirm = await H.clickDialogBtn(page, '清空并重置', { wait: 300 });
    const toast = await H.waitToast(page, /已恢复出厂设置/, 120000);
    await sleep(900);
    R.ok(
      'V17E-3.3 设置页「恢复出厂设置」→ 确认「清空并重置」→ Toast「已恢复出厂设置，并重新写入内置题库」',
      clk.ok === true && !!dlgText && /恢复出厂设置/.test(dlgText) && !!confirm && confirm.ok === true && /已恢复出厂设置/.test(toast || ''),
      JSON.stringify({ clk: clk.ok, confirm, toast: toast && toast.slice(0, 40), dlg: dlgText && dlgText.slice(0, 60) }),
    );

    const keysAfter = await H.uiKeys(page);
    const practiceAfter = await page.evaluate((k) => localStorage.getItem(k), UI_PRACTICE);
    R.ok(
      'V17E-3.4 恢复出厂后全部 medexam.ui.* 被清空（practice/bankDetail/wrong/scroll 均不存在）',
      keysAfter.length === 0 && practiceAfter === null,
      JSON.stringify({ keysAfter, practiceAfter }),
    );

    // 出厂后默认
    await H.toSetup(page, BANK, '');
    const c1 = await cards(page);
    const i1 = await H.setupInfo(page);
    R.ok(
      'V17E-3.5 恢复出厂后无参数进入：全部章节 / 全部题型 / 顺序练习，范围 8678 且已做 0（数据已清）',
      c1.chapter === '全部章节' && c1.type === '全部题型' && c1.mode === '顺序练习' && i1.scopeCount === 8678 && i1.doneCount === 0,
      JSON.stringify({ c1, scope: i1.scopeCount, done: i1.doneCount }),
    );
  });

  /* ================================================================ */
  /* S4 答题卡切模式回写记忆（86）                                     */
  /* ================================================================ */
  await R.section('S4 答题卡切模式回写记忆（PRD 86）', async () => {
    await H.toSetup(page, BANK, `chapter=${enc(CH_A)}&type=A1&mode=seq`);
    const st = await H.startPrimary(page);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(420);
    const sid = st.sid;
    R.ok('V17E-4.0 预设：章节=心血管神经症&题型=A1&模式=顺序练习 进入答题页', st.ok === true && !!sid, JSON.stringify(st));

    await H.openSheet(page);
    const sw1 = await H.switchModeInSheet(page, 'quick');
    const t1 = await H.waitToast(page, /已切换为快刷模式/, 8000);
    await sleep(300);
    R.ok('V17E-4.1 答题卡切到快刷 → Toast「已切换为快刷模式」', sw1.ok === true && /已切换为快刷模式/.test(t1 || ''), JSON.stringify({ sw1, t1 }));

    await H.toSetup(page, BANK, `chapter=${enc(CH_A)}&type=A1`);
    const c1 = await cards(page);
    const mem1 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-4.2 返回设置页（无 mode 参数）→ 模式卡片=快刷模式；章节/题型不受影响（心血管神经症 / A1型题）',
      c1.mode === '快刷模式' && c1.chapter === '心血管神经症' && c1.type === 'A1型题',
      JSON.stringify(c1),
    );
    R.ok(
      'V17E-4.3 记忆回写：medexam.ui.practice.builtin-neike.mode = quick，chapters/types 未变',
      !!mem1 && mem1.mode === 'quick' && JSON.stringify(mem1.chapters) === JSON.stringify([CH_A]) && JSON.stringify(mem1.types) === JSON.stringify(['A1']),
      JSON.stringify(mem1),
    );

    // 同一会话再切背题
    await H.toQuizById(page, sid);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(380);
    await H.openSheet(page);
    const sw2 = await H.switchModeInSheet(page, 'recite');
    const t2 = await H.waitToast(page, /已切换为背题模式/, 8000);
    await sleep(300);
    R.ok('V17E-4.4 答题卡切到背题 → Toast「已切换为背题模式」', sw2.ok === true && /已切换为背题模式/.test(t2 || ''), JSON.stringify({ sw2, t2 }));

    await H.toSetup(page, BANK, `chapter=${enc(CH_A)}&type=A1`);
    const c2 = await cards(page);
    const mem2 = await H.uiJson(page, UI_PRACTICE);
    R.ok(
      'V17E-4.5 返回设置页 → 模式卡片=背题模式；章节/题型仍为 心血管神经症 / A1型题',
      c2.mode === '背题模式' && c2.chapter === '心血管神经症' && c2.type === 'A1型题',
      JSON.stringify(c2),
    );
    R.ok(
      'V17E-4.6 记忆回写：mode = recite，chapters/types 未变',
      !!mem2 && mem2.mode === 'recite' && JSON.stringify(mem2.chapters) === JSON.stringify([CH_A]) && JSON.stringify(mem2.types) === JSON.stringify(['A1']),
      JSON.stringify(mem2),
    );

    // 复原
    await H.toSetup(page, BANK, 'chapter=&type=&mode=seq');
  });

  /* ================================================================ */
  /* S5 题库详情：返回恢复展开态 + 滚动；首次/前进折叠置顶（88）         */
  /* ================================================================ */
  await R.section('S5 题库详情返回恢复（POP）与首次/前进基线（PRD 88）', async () => {
    await page.evaluate(
      ({ d, s }) => {
        try {
          localStorage.removeItem(d);
          localStorage.removeItem(s);
        } catch (e) {
          /* ignore */
        }
      },
      { d: UI_DETAIL, s: UI_SCROLL },
    );

    // ① 首次访问（整页加载）→ 全折叠 + scrollY 0
    await L.go(page, `/bank/${BANK}`, 1400);
    await L.waitText(page, /章节目录|题库详情|共 \d+ 题/, 20000);
    await H.waitChapterRows(page, 8, 20000);
    await sleep(500);
    const rows0 = await H.chapterRows(page);
    const y0 = await H.scrollY(page);
    R.ok(
      'V17E-5.1 首次访问（整页加载）题库详情 → 只渲染 8 个一级章节、全折叠、scrollY===0（v1.1 基线不变）',
      rows0.length === 8 && rows0.every((r) => !r.key.includes(' / ') && r.expanded === false) && y0 === 0,
      JSON.stringify({ n: rows0.length, y0, keys: rows0.map((r) => r.key).slice(0, 3) }),
    );

    // ② 展开「泌尿系统疾病」看到「总论」子节点
    const ea = await H.clickArrow(page, TOP_URO, { want: '展开', wait: 800 });
    const rows1 = await H.chapterRows(page);
    const childRow = rows1.find((r) => r.key === SUB_URO);
    R.ok(
      'V17E-5.2 点「泌尿系统疾病」箭头 → 展开显示子节点（含「泌尿系统疾病 / 总论」），父行 data-chapter-expanded=true',
      ea.ok === true && !!childRow && rows1.find((r) => r.key === TOP_URO).expanded === true,
      JSON.stringify({ ea, child: childRow && childRow.key, n: rows1.length }),
    );
    const detMem = await H.uiJson(page, UI_DETAIL);
    R.ok('V17E-5.3 展开态已写入 medexam.ui.bankDetail.builtin-neike（含 泌尿系统疾病:true）', !!detMem && detMem[TOP_URO] === true, JSON.stringify(detMem));

    // ③ 滚动到章节目录区域 → 点「总论」进设置页（PUSH）→ 返回（POP）
    const yBefore = await H.scrollToY(page, 360);
    R.info('V17E-5.4-info 题库详情可滚动到 y=' + yBefore + '（max=' + (await maxScroll(page)) + '）');
    const goCh = await H.clickRowName(page, SUB_URO, { wait: 1300 });
    const hPractice = await hashPath(page);
    await L.waitText(page, /当前范围|模式：/, 12000);
    await sleep(400);
    const ySetup = await H.scrollY(page);
    R.ok(
      'V17E-5.4 点子章节「泌尿系统疾病 / 总论」→ PUSH 进入 /practice/builtin-neike?chapter=…（设置页 scrollY===0）',
      goCh.ok === true && hPractice.startsWith(`/practice/${BANK}`) && hPractice.includes('chapter=') && ySetup === 0,
      JSON.stringify({ goCh, hPractice: hPractice.slice(0, 80), ySetup }),
    );

    await histBack(page, 1100);
    await H.waitChapterRows(page, 8, 20000);
    await sleep(700);
    const rowsBack = await H.chapterRows(page);
    const backParent = rowsBack.find((r) => r.key === TOP_URO);
    const backChild = rowsBack.find((r) => r.key === SUB_URO);
    const yBack = await H.scrollY(page);
    R.ok(
      'V17E-5.5 返回（POP）→ 目录仍展开（泌尿系统疾病 expanded=true 且「总论」子行存在）',
      !!backParent && backParent.expanded === true && !!backChild,
      JSON.stringify({ parent: backParent && backParent.expanded, child: !!backChild, n: rowsBack.length }),
    );
    R.ok(
      'V17E-5.6 返回（POP）→ window.scrollY 与离开时一致（±4px）',
      yBefore > 0 && Math.abs(yBack - yBefore) <= 4,
      `yBefore=${yBefore} yBack=${yBack}`,
    );
    const scrollStore = await H.uiJson(page, UI_SCROLL);
    const entries = scrollStore ? Object.values(scrollStore) : [];
    const hit = entries.find((e) => e && e.path === `/bank/${BANK}`);
    R.ok(
      'V17E-5.7 medexam.ui.scroll 记录 /bank/builtin-neike 条目（y≈离开时 + 路径匹配）',
      !!hit && Math.abs(hit.y - yBefore) <= 4,
      JSON.stringify(hit || null),
    );
    await R.shot(page, '19-bankdetail-restore');

    // ④ 前进（PUSH）进入 → 仍全折叠 + 置顶
    await L.go(page, '/banks', 1100);
    await L.waitText(page, new RegExp('内科学'), 15000);
    await sleep(500);
    const cardClick = await page.evaluate(() => {
      const b = [...document.querySelectorAll('main button')].find((x) => (x.innerText || '').includes('内科学'));
      if (!b) return { ok: false };
      b.click();
      return { ok: true };
    });
    await H.waitChapterRows(page, 8, 20000);
    await sleep(800);
    const rowsPush = await H.chapterRows(page);
    const yPush = await H.scrollY(page);
    const hPush = await hashPath(page);
    R.ok(
      'V17E-5.8 从 /banks 点「内科学」前进（PUSH）进入题库详情 → 仍全折叠（8 个一级行）+ scrollY===0（不恢复记忆）',
      cardClick.ok === true && hPush === `/bank/${BANK}` && rowsPush.length === 8 && rowsPush.every((r) => r.expanded === false) && yPush === 0,
      JSON.stringify({ hPush, n: rowsPush.length, yPush }),
    );
  });

  /* ================================================================ */
  /* S6 数据准备 + 通用返回滚动（89）                                  */
  /* ================================================================ */
  const SEED = { wrongs: 0, favs: 0 };

  await R.section('S6 数据准备：错题与收藏（S6/S7 前置）', async () => {
    await H.purgeAnswerData(page); // 清 progress/attempts/daily/sessions（并整页重载）
    await L.waitText(page, /当前范围|模式：|题库详情|章节目录/, 20000);
    await sleep(400);

    for (const [ch, nExpect] of [
      [CH_A, 5],
      [CH_B, 3],
      [CH_LEG, 8],
    ]) {
      await H.toSetup(page, BANK, `chapter=${enc(ch)}&type=&mode=seq`);
      const st = await H.startPrimary(page);
      await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
      await sleep(380);
      const ci = await H.curIndex(page);
      const n = ci ? ci.total : nExpect;
      const batch = [];
      for (let i = 0; i < n; i++) {
        const fav = await H.clickBottom(page, '收藏', { exact: true, wait: 240 });
        if (fav.ok) SEED.favs += 1;
        const r = await answerWrongAny(page);
        if (r.judge === 'wrong') SEED.wrongs += 1;
        batch.push({
          i,
          kind: r.kind,
          judge: r.judge,
          letter: r.letter,
          ref: r.ref,
          wr: r.wr,
          idx: r.idx,
          fav: fav.ok || fav.reason,
        });
        if (i < n - 1) {
          await H.clickBottom(page, '下一题', { exact: true, wait: 460 });
          await H.waitIndex(page, i + 2, 7000);
          await sleep(200);
        }
      }
      R.info(`V17E-6.0-info 种子批次 ${ch}: curIndex=${JSON.stringify(ci)} start=${JSON.stringify({ ok: st.ok, sid: st.sid })} batch=${JSON.stringify(batch)}`);
    }
    R.ok(
      'V17E-6.0 数据准备：CH_A(5)+CH_B(3)+CH_LEG(8) 共 16 题全部答错并收藏（真实 UI 流程）',
      SEED.wrongs === 16 && SEED.favs === 16,
      JSON.stringify(SEED),
    );

    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题本|错题练习|暂无错题/, 15000);
    await sleep(500);
    const pick = await H.wrongBankPick(page, '内科学');
    const wp = await H.wrongPageInfo(page);
    R.ok(
      'V17E-6.1 错题本切到「内科学」→ 列表 16 条错题（内科学）',
      pick.picked && pick.picked.ok === true && wp.bankName === '内科学' && wp.listCount === 16,
      JSON.stringify({ pick, bank: wp.bankName, n: wp.listCount }),
    );
  });

  const scrollCases = [];

  await R.section('S6 通用返回滚动 / PUSH 置顶 / 刷新置顶（PRD 89）', async () => {
    /* ---------------- 首页 ↔ 设置 ---------------- */
    await L.go(page, '/', 1200);
    await L.waitText(page, /今日已答|还没有题库|切换/, 15000);
    await sleep(500);
    const yHome = await H.scrollToY(page, 300);
    const homeMax = await maxScroll(page);
    const setBtn = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="设置"]');
      if (!b) return { ok: false };
      b.click();
      return { ok: true };
    });
    await L.waitText(page, /恢复出厂设置|题目字号/, 12000);
    await sleep(500);
    const ySet = await H.scrollY(page);
    R.ok(
      'V17E-6.2 首页滚到 ≈300 后进入设置页（PUSH）→ 设置页 scrollY===0',
      yHome > 0 && setBtn.ok === true && ySet === 0,
      JSON.stringify({ yHome, homeMax, ySet }),
    );
    await clickBack(page);
    await sleep(1000);
    const yHomeBack = await H.scrollY(page);
    scrollCases.push(['/', yHome, yHomeBack]);
    R.ok(
      'V17E-6.3 设置页返回（POP）→ 首页 scrollY 恢复（±4px）',
      Math.abs(yHomeBack - yHome) <= 4,
      `yHome=${yHome} yHomeBack=${yHomeBack} homeMax=${homeMax}`,
    );

    /* ---------------- 错题本 → 错题练习（PUSH 进入答题页硬置顶） ---------------- */
    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(600);
    const yWrong2 = await H.scrollToY(page, 300);
    const wrongMax2 = await maxScroll(page);
    const startW = await clickMainText(page, '错题练习', { exact: true });
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(600);
    const yQuiz2 = await H.scrollY(page);
    R.ok(
      'V17E-6.4 错题本滚到 ≈300 后点「错题练习」（PUSH 进入答题页）→ 答题页 scrollY===0',
      yWrong2 > 0 && startW.ok === true && yQuiz2 === 0,
      JSON.stringify({ yWrong2, wrongMax2, startW, yQuiz2 }),
    );
    await histBack(page, 1100);
    await L.waitText(page, /错题练习/, 10000);
    await sleep(600);
    const yWrong2Back = await H.scrollY(page);
    scrollCases.push(['/wrong→quiz', yWrong2, yWrong2Back]);
    R.ok(
      'V17E-6.5 答题页浏览器返回（POP）→ 错题本 scrollY 恢复（±4px）',
      Math.abs(yWrong2Back - yWrong2) <= 4,
      `yWrong2=${yWrong2} yWrong2Back=${yWrong2Back} wrongMax2=${wrongMax2}`,
    );
    R.info('V17E-6.5-info /banks 仅 4 个题库卡、页面不足一屏（maxScroll=0，不可滚），已改用 /wrong→/quiz 校验 PUSH 置顶');

    /* ---------------- 错题本 ↔ 题目回顾 ---------------- */
    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(600);
    const yWrong = await H.scrollToY(page, 300);
    const wrongMax = await maxScroll(page);
    const itemW = await clickFirstListItem(page);
    const hReview = await hashPath(page);
    await L.waitText(page, /题目回顾|回顾/, 12000);
    await sleep(450);
    const yReview = await H.scrollY(page);
    R.ok(
      'V17E-6.6 错题本滚到 ≈300 后点第一条 → 题目回顾（PUSH）scrollY===0',
      yWrong > 0 && itemW.ok === true && hReview.startsWith('/review/') && yReview === 0,
      JSON.stringify({ yWrong, wrongMax, itemW, hReview: hReview.slice(0, 50), yReview }),
    );
    await clickBack(page);
    await sleep(1000);
    const yWrongBack = await H.scrollY(page);
    scrollCases.push(['/wrong', yWrong, yWrongBack]);
    R.ok(
      'V17E-6.7 题目回顾返回（POP）→ 错题本 scrollY 恢复（±4px）',
      Math.abs(yWrongBack - yWrong) <= 4,
      `yWrong=${yWrong} yWrongBack=${yWrongBack} wrongMax=${wrongMax}`,
    );

    /* ---------------- 收藏 ↔ 题目回顾 ---------------- */
    await L.go(page, '/favorites', 1200);
    await L.waitText(page, /收藏练习|暂无收藏|收藏夹/, 15000);
    await sleep(600);
    const yFav = await H.scrollToY(page, 300);
    const favMax = await maxScroll(page);
    const itemF = await clickFirstListItem(page);
    const hReview2 = await hashPath(page);
    await L.waitText(page, /题目回顾|回顾/, 12000);
    await sleep(450);
    const yReview2 = await H.scrollY(page);
    R.ok(
      'V17E-6.8 收藏页滚到 ≈300 后点第一条 → 题目回顾（PUSH）scrollY===0',
      yFav > 0 && itemF.ok === true && hReview2.startsWith('/review/') && yReview2 === 0,
      JSON.stringify({ yFav, favMax, itemF, hReview2: hReview2.slice(0, 50), yReview2 }),
    );
    await clickBack(page);
    await sleep(1000);
    const yFavBack = await H.scrollY(page);
    scrollCases.push(['/favorites', yFav, yFavBack]);
    R.ok(
      'V17E-6.9 题目回顾返回（POP）→ 收藏页 scrollY 恢复（±4px）',
      Math.abs(yFavBack - yFav) <= 4,
      `yFav=${yFav} yFavBack=${yFavBack} favMax=${favMax}`,
    );

    /* ---------------- 统计（含整页刷新置顶） ---------------- */
    await L.go(page, '/stats', 1200);
    await L.waitText(page, /学习统计/, 15000);
    await sleep(600);
    // 选 内科学 scope → 章节正确率可点
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('main button')].find((x) => (x.innerText || '').trim() === '内科学');
      if (b) b.click();
    });
    await sleep(700);
    const yStats = await H.scrollToY(page, 300);
    const statsMax = await maxScroll(page);
    const statGo = await page.evaluate(() => {
      const b = [...document.querySelectorAll('main button')].find((x) => /已做 \d+\/\d+/.test(x.innerText || ''));
      if (!b) return { ok: false, reason: 'no-chapter-row' };
      b.click();
      return { ok: true, text: (b.innerText || '').replace(/\s+/g, ' ').slice(0, 40) };
    });
    await sleep(1100);
    const hFromStats = await hashPath(page);
    await L.waitText(page, /当前范围|模式：/, 12000);
    await sleep(400);
    const yStatSetup = await H.scrollY(page);
    R.ok(
      'V17E-6.10 统计页滚到 ≈300 后点章节行（PUSH）→ 设置页 scrollY===0',
      yStats > 0 && statGo.ok === true && hFromStats.startsWith(`/practice/${BANK}`) && yStatSetup === 0,
      JSON.stringify({ yStats, statsMax, statGo, h: hFromStats.slice(0, 60), yStatSetup }),
    );
    await histBack(page, 1200);
    await L.waitText(page, /学习统计/, 12000);
    await sleep(700);
    const yStatsBack = await H.scrollY(page);
    const statsMaxBack = await maxScroll(page);
    const chapterRowAfterPop = await page.evaluate(() =>
      [...document.querySelectorAll('main button')].some((x) => /已做 \d+\/\d+/.test(x.innerText || '')),
    );
    scrollCases.push(['/stats', yStats, yStatsBack]);
    R.ok(
      'V17E-6.11 设置页返回（POP）→ 统计页滚动恢复（记录 300 被夹紧到返回后可滚最大值：scope 为组件内 state，POP 后回到全部题库视图、内容变短）',
      yStatsBack > 0 && Math.abs(yStatsBack - Math.min(yStats, statsMaxBack)) <= 4,
      `yStats=${yStats} yStatsBack=${yStatsBack} statsMax=${statsMax} statsMaxBack=${statsMaxBack} hasChapterRowAfterPop=${chapterRowAfterPop}`,
    );

    // 整页刷新 → 置顶
    await H.scrollToY(page, 300);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1400);
    await L.waitText(page, /学习统计/, 15000);
    await sleep(600);
    const yAfterReload = await H.scrollY(page);
    R.ok(
      'V17E-6.12 任意页整页刷新（/stats）→ scrollY===0（不恢复记忆）',
      yAfterReload === 0,
      'y=' + yAfterReload,
    );

    /* ---------------- 我的 ↔ 学习统计 ---------------- */
    await L.go(page, '/profile', 1200);
    await L.waitText(page, /关于医考智练|今日已答/, 15000);
    await sleep(600);
    const yProfile = await H.scrollToY(page, 300);
    const profMax = await maxScroll(page);
    const menuStats = await H.clickMenuRow(page, '学习统计');
    await L.waitText(page, /学习统计/, 12000);
    await sleep(500);
    const yStats2 = await H.scrollY(page);
    R.ok(
      'V17E-6.13 我的页滚到 ≈300 后点「学习统计」（PUSH）→ 统计页 scrollY===0',
      yProfile > 0 && /* clickMenuRow 返回 undefined：用 hash 断言 */ (await hashPath(page)).startsWith('/stats') && yStats2 === 0,
      JSON.stringify({ yProfile, profMax, menuStats: !!menuStats, yStats2 }),
    );
    await clickBack(page);
    await sleep(1000);
    const yProfileBack = await H.scrollY(page);
    scrollCases.push(['/profile', yProfile, yProfileBack]);
    R.ok(
      'V17E-6.14 统计页返回（POP）→ 我的页 scrollY 恢复（±4px）',
      Math.abs(yProfileBack - yProfile) <= 4,
      `yProfile=${yProfile} yProfileBack=${yProfileBack} profMax=${profMax}`,
    );

    R.info('V17E-6.x-info 六页滚动样本=' + JSON.stringify(scrollCases));

    /* ---------------- 上限 20 条 LRU ---------------- */
    await L.go(page, '/wrong', 1200);
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(500);
    await H.scrollToY(page, 300);
    await page.evaluate(() => {
      const store = {};
      for (let i = 0; i < 20; i += 1) store['qa-cap-' + String(i).padStart(2, '0')] = { y: 100 + i, path: '/dummy' };
      localStorage.setItem('medexam.ui.scroll', JSON.stringify(store));
    });
    // 必须走应用内导航（navigate() 生成新的 location.key）；直接改 location.hash 时
    // HashRouter 新条目的 state 为 null → key 占位 'default'，与上一条相同 ⇒ 不会触发写盘（v1.7 已知风险）
    const capGo = await clickMainText(page, '错题练习', { exact: true, wait: 500 }); // 应用内 PUSH 离开 /wrong → 写入该条
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(400);
    R.info('V17E-6.15-info 离开 /wrong 的方式=应用内点「错题练习」' + JSON.stringify(capGo));
    const store = await H.uiJson(page, UI_SCROLL);
    const ks = store ? Object.keys(store) : [];
    R.ok(
      'V17E-6.15 medexam.ui.scroll 上限 20 条：再写 1 条后仍为 20 条，最旧条目（qa-cap-00）被淘汰',
      ks.length === 20 && !!store && !('qa-cap-00' in store) && 'qa-cap-19' in store && ks.some((k) => k !== 'qa-cap-19' && !k.startsWith('qa-cap-')),
      JSON.stringify({ n: ks.length, has00: store && 'qa-cap-00' in store, last: ks[ks.length - 1] }),
    );
  });

  /* ================================================================ */
  /* S7 错题本筛选记忆（91）+ 错题本章节树（92–96）                     */
  /* ================================================================ */
  await R.section('S7 错题本筛选记忆与章节树（PRD 91–96）', async () => {
    // 当前 wrongBankFilter 已是 builtin-neike（S6 wrongBankPick 写入 settings）
    await L.go(page, '/wrong', 1300);
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(500);
    const w0 = await H.wrongPageInfo(page);
    R.ok(
      'V17E-7.1 错题本初态：内科学 / 无筛选标签 / 列表 16 条 / 筛选按钮无小圆点',
      w0.bankName === '内科学' && w0.labels.length === 0 && w0.listCount === 16 && w0.filterDot === false,
      JSON.stringify({ bank: w0.bankName, labels: w0.labels, n: w0.listCount, dot: w0.filterDot }),
    );

    // ---- 92 结构 ----
    await H.openWrongFilter(page);
    const fd0 = await H.wrongFilterDialog(page);
    R.ok(
      'V17E-7.2 筛选弹层标题「筛选错题」、「包含已掌握的错题」Toggle 未开、重置/完成按钮与题型 chips 存在',
      fd0.open === true && fd0.title === '筛选错题' && /包含已掌握的错题/.test(fd0.toggleText || '') && fd0.toggleChecked === 'false' && fd0.resetBtn === '重置' && /^完成（16 题）$/.test(fd0.doneBtn || '') && fd0.chips.length === 3,
      JSON.stringify({ title: fd0.title, toggle: fd0.toggleText, checked: fd0.toggleChecked, done: fd0.doneBtn, chips: fd0.chips }),
    );
    R.ok(
      'V17E-7.3 题型 chips 按当前错题集合计数：A1型题 6 / A2型题 7 / 简答题 3',
      fd0.chips.map((c) => String(c.text).replace(/\s+/g, '')).join('|') === 'A1型题6|A2型题7|简答题3',
      JSON.stringify(fd0.chips),
    );

    const tr0 = await H.treeInfo(page, '[role="dialog"]');
    const topKeys0 = tr0.rows.map((r) => r.key);
    R.ok(
      'V17E-7.4 章节树默认只渲染一级章节行（无「 / 」子节点行），仅含 3 个有错题的一级章节',
      tr0.hasTree === true && tr0.rows.length === 3 && tr0.rows.every((r) => !r.key.includes(' / ')) && [TOP_CIR, TOP_URO, TOP_HEM].every((k) => topKeys0.includes(k)),
      JSON.stringify({ hasTree: tr0.hasTree, keys: topKeys0 }),
    );
    const counts0 = {};
    tr0.rows.forEach((r) => (counts0[r.key] = r.countAttr));
    R.ok(
      'V17E-7.5 一级行徽标 data-node-count = 含全部子孙的错题数（循环系统疾病 5 / 泌尿系统疾病 3 / 血液系统疾病 8）',
      counts0[TOP_CIR] === '5' && counts0[TOP_URO] === '3' && counts0[TOP_HEM] === '8',
      JSON.stringify(counts0),
    );

    // ---- 93 展开 ----
    const ea = await H.clickArrow(page, TOP_HEM, { wait: 700 });
    const tr1 = await H.treeInfo(page, '[role="dialog"]');
    const hemParent = tr1.rows.find((r) => r.key === TOP_HEM);
    const child = tr1.rows.find((r) => r.key === CH_LEG);
    R.ok(
      'V17E-7.6 点「血液系统疾病」箭头一次 → 出现子行「血液系统疾病 / 凝血障碍性疾病」（count=8），父行 expanded=true',
      ea.ok === true && !!hemParent && hemParent.expanded === true && !!child && child.countAttr === '8',
      JSON.stringify({ ea, parent: hemParent && hemParent.expanded, child: child && { key: child.key, c: child.countAttr } }),
    );
    const tr1b = await H.treeInfo(page, '[role="dialog"]');
    R.ok(
      'V17E-7.7 展开/收起箭头不改变选中集合（所有行仍为未选中）、不关闭弹层、无报错',
      tr1b.rows.every((r) => r.checked === false) && (await H.dialogCount(page)) === 1,
      JSON.stringify({ checked: tr1b.rows.map((r) => r.checked) }),
    );
    const ca = await H.clickArrow(page, TOP_HEM, { want: '收起', wait: 700 });
    const tr2 = await H.treeInfo(page, '[role="dialog"]');
    R.ok(
      'V17E-7.8 再点同一箭头 → 收起（子行消失、父行 expanded=false）',
      ca.ok === true && tr2.rows.length === 3 && tr2.rows.every((r) => !r.key.includes(' / ')) && tr2.rows.find((r) => r.key === TOP_HEM).expanded === false,
      JSON.stringify({ ca, keys: tr2.rows.map((r) => r.key) }),
    );

    // ---- 94 计数不受题型过滤影响 ----
    const chipA1 = await H.clickFilterChip(page, 'A1型题', { wait: 600 });
    const tr3 = await H.treeInfo(page, '[role="dialog"]');
    const counts3 = {};
    tr3.rows.forEach((r) => (counts3[r.key] = r.countAttr));
    const fd1 = await H.wrongFilterDialog(page);
    R.ok(
      'V17E-7.9 勾选题型 A1型题 后章节徽标不变（5/3/8），完成按钮按 visible 变为「完成（6 题）」',
      chipA1.ok === true && counts3[TOP_CIR] === '5' && counts3[TOP_URO] === '3' && counts3[TOP_HEM] === '8' && fd1.doneBtn === '完成（6 题）',
      JSON.stringify({ counts3, done: fd1.doneBtn, chips: fd1.chips }),
    );
    const chipA1b = await H.clickFilterChip(page, 'A1型题', { wait: 600 }); // 取消勾选
    const fd2 = await H.wrongFilterDialog(page);
    R.ok('V17E-7.10 再次点 A1型题 取消勾选 → 完成（16 题）', chipA1b.ok === true && fd2.doneBtn === '完成（16 题）', String(fd2.doneBtn));

    // ---- 95 选择语义 ----
    const selTop = await H.clickRowName(page, TOP_CIR, { wait: 700 });
    const fd3 = await H.wrongFilterDialog(page);
    const tr4 = await H.treeInfo(page, '[role="dialog"]');
    const cirRow = tr4.rows.find((r) => r.key === TOP_CIR);
    const wLabels0 = (await H.wrongPageInfo(page)).labels;
    R.ok(
      'V17E-7.11 点一级行「循环系统疾病」→ 该行 checked=true、弹层外出现「章节：循环系统疾病」标签、完成（5 题）',
      selTop.ok === true && !!cirRow && cirRow.checked === true && wLabels0.some((l) => l === `章节：${TOP_CIR}`) && fd3.doneBtn === '完成（5 题）',
      JSON.stringify({ selTop, checked: cirRow && cirRow.checked, labels: wLabels0, done: fd3.doneBtn }),
    );

    // 展开父级看子行是否勾选态（选中父含子）
    await H.clickArrow(page, TOP_CIR, { wait: 700 });
    const tr5 = await H.treeInfo(page, '[role="dialog"]');
    const childA = tr5.rows.find((r) => r.key === CH_A);
    R.ok(
      'V17E-7.12 选中父章节后展开：子行「循环系统疾病 / 心血管神经症」呈勾选态（checked=true）',
      !!childA && childA.checked === true,
      JSON.stringify(childA && { key: childA.key, checked: childA.checked }),
    );

    // 祖先吸收：点子行 → 只保留子
    const selChild = await H.clickRowName(page, CH_A, { wait: 700 });
    const memW1 = await H.uiJson(page, UI_WRONG);
    const fd4 = await H.wrongFilterDialog(page);
    const wLabels1 = (await H.wrongPageInfo(page)).labels;
    R.ok(
      'V17E-7.13 父+子同时发生时祖先吸收：点子行后只保留子 key（chapters=["循环系统疾病 / 心血管神经症"]，标签不重复）',
      selChild.ok === true &&
        !!memW1 &&
        !!memW1[BANK] &&
        JSON.stringify(memW1[BANK].chapters) === JSON.stringify([CH_A]) &&
        wLabels1.filter((l) => l.startsWith('章节：')).length === 1 &&
        fd4.doneBtn === '完成（5 题）',
      JSON.stringify({ mem: memW1 && memW1[BANK], labels: wLabels1, done: fd4.doneBtn }),
    );

    // 再点父行 → 只保留父（吸收子）
    const selTop2 = await H.clickRowName(page, TOP_CIR, { wait: 700 });
    const memW2 = await H.uiJson(page, UI_WRONG);
    R.ok(
      'V17E-7.14 再点父行 → 吸收其子 key（chapters=["循环系统疾病"]）',
      selTop2.ok === true && !!memW2 && memW2[BANK] && JSON.stringify(memW2[BANK].chapters) === JSON.stringify([TOP_CIR]),
      JSON.stringify(memW2 && memW2[BANK]),
    );

    // 完成按钮关闭 + 列表条数 = N
    const doneClick = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return false;
      const b = [...d.querySelectorAll('button')].find((x) => /^完成（\d+\s*题）$/.test((x.innerText || '').trim()));
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(700);
    const w1 = await H.wrongPageInfo(page);
    R.ok(
      'V17E-7.15 点「完成（5 题）」关闭弹层 → 列表 5 条（与 N 一致）、标签行含 章节：循环系统疾病、筛选按钮有小圆点',
      doneClick === true && w1.listCount === 5 && w1.labels.includes(`章节：${TOP_CIR}`) && w1.filterDot === true,
      JSON.stringify({ doneClick, n: w1.listCount, labels: w1.labels, dot: w1.filterDot }),
    );
    await R.shot(page, '20-wrong-filter-tree');

    // 移除章节标签按钮
    const rm = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="移除章节筛选"]');
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(600);
    const w2 = await H.wrongPageInfo(page);
    R.ok('V17E-7.16 点标签 ×（移除章节筛选）→ 标签消失、列表恢复 16 条、记忆 chapters=[]', rm === true && w2.labels.length === 0 && w2.listCount === 16 && (await H.uiJson(page, UI_WRONG))[BANK].chapters.length === 0, JSON.stringify({ rm, labels: w2.labels, n: w2.listCount }));

    // 「不限」清章节（章节 section 内）
    await H.openWrongFilter(page);
    await H.clickRowName(page, TOP_URO, { wait: 650 });
    const unlimCh = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return false;
      const heads = [...d.querySelectorAll('span')].filter((s) => (s.textContent || '').trim() === '章节' && s.children.length === 0);
      const sec = heads[0] ? heads[0].parentElement.parentElement : null;
      if (!sec) return false;
      const b = [...sec.querySelectorAll('button')].find((x) => (x.innerText || '').trim() === '不限');
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(600);
    const memW3 = await H.uiJson(page, UI_WRONG);
    const fd5 = await H.wrongFilterDialog(page);
    R.ok(
      'V17E-7.17 章节区「不限」→ 清空章节（记忆 chapters=[]、完成（16 题））',
      unlimCh === true && !!memW3 && memW3[BANK] && JSON.stringify(memW3[BANK].chapters) === '[]' && fd5.doneBtn === '完成（16 题）',
      JSON.stringify({ unlimCh, mem: memW3 && memW3[BANK], done: fd5.doneBtn }),
    );

    // 含已掌握 Toggle + 重置
    const tg = await H.dialogToggle(page, '包含已掌握的错题', { wait: 650 });
    const fd6 = await H.wrongFilterDialog(page);
    const wLabels2 = (await H.wrongPageInfo(page)).labels;
    R.ok(
      'V17E-7.18 弹层内「包含已掌握的错题」开关 → aria-checked=true、标签行出现「含已掌握」、记忆 includeMastered=true',
      tg.ok === true && tg.after === 'true' && fd6.toggleChecked === 'true' && wLabels2.includes('含已掌握') && (await H.uiJson(page, UI_WRONG))[BANK].includeMastered === true,
      JSON.stringify({ tg, labels: wLabels2 }),
    );
    const resetClick = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!d) return false;
      const b = [...d.querySelectorAll('button')].find((x) => (x.innerText || '').trim() === '重置');
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(650);
    const memW4 = await H.uiJson(page, UI_WRONG);
    const fd7 = await H.wrongFilterDialog(page);
    R.ok(
      'V17E-7.19 弹层「重置」→ 章节/题型/含已掌握 全清（记忆 {[], [], false}、Toggle 关闭、完成（16 题））',
      resetClick === true &&
        !!memW4 &&
        memW4[BANK] &&
        JSON.stringify(memW4[BANK].chapters) === '[]' &&
        JSON.stringify(memW4[BANK].types) === '[]' &&
        memW4[BANK].includeMastered === false &&
        fd7.toggleChecked === 'false' &&
        fd7.doneBtn === '完成（16 题）',
      JSON.stringify({ resetClick, mem: memW4 && memW4[BANK], toggle: fd7.toggleChecked, done: fd7.doneBtn }),
    );
    await H.closeSheet(page);

    // ---- 91 错题本筛选记忆（分桶） ----
    // 内科学：章节=泌尿系统疾病 + 题型=A2型题 + 含已掌握
    await H.openWrongFilter(page);
    await H.clickRowName(page, TOP_URO, { wait: 650 });
    await H.clickFilterChip(page, 'A2型题', { wait: 550 });
    await H.dialogToggle(page, '包含已掌握的错题', { wait: 600 });
    const fd8 = await H.wrongFilterDialog(page);
    R.ok('V17E-7.20 弹层设置 章节=泌尿系统疾病 + 题型=A2型题 + 含已掌握 → 完成（3 题）', /^完成（3 题）$/.test(fd8.doneBtn || ''), JSON.stringify({ done: fd8.doneBtn, chips: fd8.chips }));
    // 点完成关闭
    await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].pop();
      const b = d ? [...d.querySelectorAll('button')].find((x) => /^完成（\d+\s*题）$/.test((x.innerText || '').trim())) : null;
      if (b) b.click();
    });
    await sleep(700);
    const w3 = await H.wrongPageInfo(page);
    const memW5 = await H.uiJson(page, UI_WRONG);
    R.ok(
      'V17E-7.21 关闭弹层：三个筛选标签可见（章节：泌尿系统疾病 / 题型：A2型题 / 含已掌握）、列表 3 条、分桶记忆 builtin-neike 正确',
      w3.labels.includes(`章节：${TOP_URO}`) && w3.labels.includes('题型：A2型题') && w3.labels.includes('含已掌握') && w3.listCount === 3 && w3.filterDot === true &&
        !!memW5 && memW5[BANK] && JSON.stringify(memW5[BANK].chapters) === JSON.stringify([TOP_URO]) && JSON.stringify(memW5[BANK].types) === JSON.stringify(['A2']) && memW5[BANK].includeMastered === true,
      JSON.stringify({ labels: w3.labels, n: w3.listCount, mem: memW5 && memW5[BANK] }),
    );

    // 进「错题练习」→ 返回 / 重新进入错题本 → 筛选仍在（整页重进）
    const st = await clickMainText(page, '错题练习', { exact: true, wait: 1400 });
    const sid = await H.curSid(page);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(400);
    R.ok('V17E-7.22 点「错题练习」进入答题页（sid 存在，当前筛选项生效）', st.ok === true && !!sid, JSON.stringify({ st, sid }));

    await L.go(page, '/wrong', 1300); // 整页重进
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(600);
    const w4 = await H.wrongPageInfo(page);
    R.ok(
      'V17E-7.23 从错题练习回来（整页进入 /wrong）→ 筛选恢复（3 个标签 + 列表 3 条 + 小圆点）',
      w4.labels.includes(`章节：${TOP_URO}`) && w4.labels.includes('题型：A2型题') && w4.labels.includes('含已掌握') && w4.listCount === 3 && w4.filterDot === true,
      JSON.stringify({ labels: w4.labels, n: w4.listCount }),
    );

    // 切到「全部题库」→ 不沿用内科学筛选
    const pickAll = await H.wrongBankPick(page, '全部题库');
    await sleep(600);
    const w5 = await H.wrongPageInfo(page);
    R.ok(
      'V17E-7.24 切到「全部题库」→ 不套用内科学筛选（标签为空、无小圆点、列表 16 条=全部错题）',
      pickAll.picked && pickAll.picked.ok === true && w5.bankName === '全部题库' && w5.labels.length === 0 && w5.filterDot === false && w5.listCount === 16,
      JSON.stringify({ pickAll, bank: w5.bankName, labels: w5.labels, n: w5.listCount }),
    );

    // 切回内科学 → 内科学自己的筛选仍在
    const pickNei = await H.wrongBankPick(page, '内科学');
    await sleep(600);
    const w6 = await H.wrongPageInfo(page);
    R.ok(
      'V17E-7.25 切回「内科学」→ 内科学自己的筛选仍在（3 个标签 + 列表 3 条）',
      pickNei.picked && pickNei.picked.ok === true && w6.bankName === '内科学' && w6.labels.includes(`章节：${TOP_URO}`) && w6.labels.includes('题型：A2型题') && w6.labels.includes('含已掌握') && w6.listCount === 3,
      JSON.stringify({ bank: w6.bankName, labels: w6.labels, n: w6.listCount }),
    );

    // 清 localStorage → 空筛选
    await page.evaluate((k) => localStorage.removeItem(k), UI_WRONG);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1300);
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(600);
    const w7 = await H.wrongPageInfo(page);
    R.ok(
      'V17E-7.26 清 localStorage（medexam.ui.wrong）并刷新 → 空筛选、列表 16 条',
      w7.labels.length === 0 && w7.listCount === 16 && w7.filterDot === false,
      JSON.stringify({ labels: w7.labels, n: w7.listCount }),
    );

    // ---- 92 无错题库：暂无可选章节 ----
    const pickWk = await H.wrongBankPick(page, '外科学');
    await sleep(700);
    const w8 = await H.wrongPageInfo(page);
    R.ok('V17E-7.27 切到无错题库「外科学」→ 空态「暂无错题」，列表 0 条', pickWk.picked && pickWk.picked.ok === true && w8.listCount === 0 && /暂无错题/.test(w8.body), JSON.stringify({ bank: w8.bankName, n: w8.listCount }));
    await H.openWrongFilter(page);
    const fdE = await H.wrongFilterDialog(page);
    const trE = await H.treeInfo(page, '[role="dialog"]');
    R.ok(
      'V17E-7.28 无错题时筛选弹层：章节区「暂无可选章节」（无树行）、「暂无可选题型」、「完成（0 题）」',
      fdE.open === true && fdE.hasEmptyChapter === true && trE.rows.length === 0 && /暂无可选题型/.test(fdE.text) && fdE.doneBtn === '完成（0 题）',
      JSON.stringify({ empty: fdE.hasEmptyChapter, rows: trE.rows.length, done: fdE.doneBtn }),
    );
    await H.closeSheet(page);
    // 复原题库选择到内科学（供 S8 用）
    await H.wrongBankPick(page, '内科学');
    await sleep(500);
  });

  /* ================================================================ */
  /* S8 答题页不参与滚动记忆（90）                                     */
  /* ================================================================ */
  await R.section('S8 答题页恒置顶 / 答题卡不改 scrollY / 返回恢复（PRD 90）', async () => {
    await L.go(page, '/wrong', 1300);
    await L.waitText(page, /错题本|错题练习/, 15000);
    await sleep(500);
    const wInit = await H.wrongPageInfo(page);
    const yW = await H.scrollToY(page, 300);
    const startWrong = await clickMainText(page, '错题练习', { exact: true, wait: 1500 });
    const sid = await H.curSid(page);
    await L.waitText(page, /第\s*\d+\s*\/\s*\d+\s*题/, 15000);
    await sleep(500);
    const yQuiz = await H.scrollY(page);
    R.ok(
      'V17E-8.1 从错题本滚动位置（≈300）进入答题页 → scrollY===0（答题页不参与滚动记忆）',
      wInit.listCount === 16 && yW > 0 && startWrong.ok === true && !!sid && yQuiz === 0,
      JSON.stringify({ n: wInit.listCount, yW, yQuiz, sid }),
    );

    // 答错 1 题 → 解析展开 → 滚到底 → 开/关答题卡不改 scrollY
    const r = await H.answerCurrent(page, 'wrong', 750);
    await sleep(250);
    const yBottom = await H.scrollBottom(page);
    const open = await H.openSheet(page);
    await sleep(500);
    const ySheetOpen = await H.scrollY(page);
    await H.closeSheet(page);
    await sleep(500);
    const ySheetClose = await H.scrollY(page);
    R.ok(
      'V17E-8.2 答题页滚到底（y>300）→ 打开答题卡 → 关闭答题卡：scrollY 不被记忆逻辑改写为 0（±4px）',
      r.ok === true && yBottom > 300 && open && Math.abs(ySheetOpen - yBottom) <= 4 && Math.abs(ySheetClose - yBottom) <= 4,
      JSON.stringify({ r: { ok: r.ok, judge: r.judge }, yBottom, ySheetOpen, ySheetClose }),
    );

    // 答题页内切题回顶（复习 v1.7 FR-G 与滚动记忆不冲突）
    if (wInit.listCount > 1) {
      const next = await H.clickBottom(page, '下一题', { exact: true, wait: 700 });
      await sleep(400);
      const yNext = await H.scrollY(page);
      R.ok(
        'V17E-8.3 答题页滚到底后切到下一题 → scrollY===0（切题回顶不受滚动记忆干扰）',
        next.ok === true && yNext === 0,
        JSON.stringify({ next, yNext }),
      );
    }

    // 返回上一页（POP）→ 错题本 scrollY 恢复
    const backOk = await clickBack(page);
    await sleep(1100);
    await L.waitText(page, /错题本|错题练习/, 12000);
    await sleep(500);
    const yWrongBack = await H.scrollY(page);
    R.ok(
      'V17E-8.4 答题页返回（POP）→ 错题本 scrollY 恢复（±4px）',
      backOk === true && Math.abs(yWrongBack - yW) <= 4,
      `yW=${yW} yWrongBack=${yWrongBack}`,
    );

    // medexam.ui.* 键集合只应是 4 类前缀
    const keys = await H.uiKeys(page);
    R.ok(
      'V17E-8.5 medexam.ui.* 键集合只含 4 类前缀（practice.<id> / bankDetail.<id> / wrong / scroll）',
      keys.length > 0 && keys.every((k) => /^medexam\.ui\.(practice\.|bankDetail\.|wrong$|scroll$)/.test(k)),
      JSON.stringify(keys),
    );
  });

  /* ================================================================ */
  /* 收尾                                                             */
  /* ================================================================ */
  R.ok('V17E-Z1 全程无 console.error', logs.console.length === 0, logs.console.slice(0, 3).join(' | ').slice(0, 400));
  R.ok('V17E-Z2 全程无 pageerror', logs.pageerror.length === 0, logs.pageerror.slice(0, 3).join(' | ').slice(0, 400));
  R.ok('V17E-Z3 全程无 HTTP>=400', logs.http.length === 0, logs.http.slice(0, 5).join(' | ').slice(0, 400));

  const sum = R.summary(logs);
  try {
    fs.writeFileSync(
      path.resolve(__dirname, '.qa-v17-memory.log'),
      JSON.stringify({ pass: sum.pass, fail: sum.fail, rows: R.rows }, null, 1),
      'utf8',
    );
  } catch (e) {
    /* ignore */
  }
  await ctx.close();
  process.exit(sum.fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
