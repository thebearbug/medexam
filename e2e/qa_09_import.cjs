/**
 * QA-09 / J 导入（xlsx 模板 / csv / 追加跳过重复 / 错误行 / 导出往返）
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


const TPL_XLSX = path.resolve(__dirname, '..', 'public', 'templates', 'import-template.xlsx');
const TPL_CSV = path.resolve(__dirname, '..', 'public', 'templates', 'import-sample.csv');
const ERR_CSV = path.resolve(__dirname, 'qa-import-errors.csv');

function writeErrorCsv() {
  const header = '题目编号,题干,题型,选项A,选项B,选项C,选项D,选项E,正确答案,答案解析,科目,章节,难度,材料编号,共用材料';
  const rows = [
    // 第 2 行：题干为空 → error
    'T9001,,A1,甲,乙,丙,,,A,,内科学,呼吸系统疾病/支气管哮喘,2,,',
    // 第 3 行：答案 Z 超出选项数 → error
    'T9002,答案非法的题,A1,甲,乙,丙,,,Z,,内科学,呼吸系统疾病/支气管哮喘,2,,',
    // 第 4 行：答案 F 超出 5 个选项 → error
    'T9003,答案超出选项数的题,A1,甲,乙,丙,丁,戊,F,,内科学,呼吸系统疾病/支气管哮喘,2,,',
    // 第 5 行：有效
    'T9004,有效题一,A1,甲,乙,丙,,,A,解析一,内科学,呼吸系统疾病/支气管哮喘,2,,',
    // 第 6 行：与第 5 行编号重复 → error
    'T9004,重复编号的题,A1,甲,乙,丙,,,A,,内科学,呼吸系统疾病/支气管哮喘,2,,',
    // 第 7 行：题型无法识别 + 章节为空 → warn（仍有效）
    'T9005,未分类题,未知题型,甲,乙,,, ,B,,内科学,,2,,',
  ];
  fs.writeFileSync(ERR_CSV, '\uFEFF' + [header, ...rows].join('\n') + '\n', 'utf8');
}

async function pickFile(page, file) {
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 20000 }),
    page.getByRole('button', { name: '选择文件' }).click(),
  ]);
  await fc.setFiles(file);
  await L.sleep(1500);
}

/** 上传文件并推进到预览步骤，返回预览文本 */
async function uploadToPreview(page, file) {
  await L.go(page, '/import', 1000);
  await L.waitText(page, /选择文件/, 15000);
  await pickFile(page, file);
  let t = await page.locator('main').innerText();
  if (/下一步：预览/.test(t)) {
    await L.clickBtn(page, '下一步：预览', { wait: 1200 });
    t = await page.locator('main').innerText();
  }
  return t;
}

/** 从预览进入第 4 步 */
async function toTargetStep(page, ignoreErrors = false) {
  if (ignoreErrors) {
    await page.getByRole('switch', { name: /忽略错误行/ }).first().click();
    await L.sleep(700);
  }
  const btn = page.getByRole('button', { name: '下一步：设置目标' });
  const disabled = await btn.isDisabled();
  if (disabled) return { moved: false };
  await btn.click();
  await L.sleep(900);
  return { moved: true };
}

/** 轮询捕获 Toast 文本（Toast 约 2 秒后自动消失，必须短间隔抓取） */
async function captureToast(page, ms = 8000) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < ms) {
    const b = (await L.bodyText(page)).replace(/\n/g, ' ');
    last = b;
    if (/导入完成：新增\s*\d+\s*题/.test(b)) return b;
    await L.sleep(60);
  }
  return last;
}

/** 第 4 步：新建题库导入 */
async function importAsNew(page, name) {
  await page.locator('button').filter({ hasText: '新建题库' }).first().click();
  await L.sleep(500);
  const nameInput = page.getByPlaceholder('如：内科学强化题库');
  await nameInput.fill(name);
  await L.sleep(400);
  const startBtn = page.locator('button').filter({ hasText: /开始导入（\d+\s*题）/ }).first();
  const txt = (await startBtn.innerText()).replace(/\n/g, ' ');
  await startBtn.click();
  const seen = await captureToast(page, 8000);
  const m = /导入完成：新增\s*(\d+)\s*题\s*\/\s*跳过\s*(\d+)\s*题\s*\/\s*失败\s*(\d+)\s*题/.exec(seen);
  return { toast: m ? m[0] : seen.slice(-200), added: m ? Number(m[1]) : -1, skipped: m ? Number(m[2]) : -1, failed: m ? Number(m[3]) : -1, url: page.url(), btnText: txt };
}

(async () => {
  const { ctx, page, logs } = await L.open();
  const R = L.recorder('qa_09_import');
  writeErrorCsv();

  try {
    await L.go(page, '/');
    await L.clearSessions(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await L.waitReady(page);

    // ================= 1. 模板 xlsx 新建导入 =================
    let t = await uploadToPreview(page, TPL_XLSX);
    await L.shot(page, 'j01-preview-xlsx');
    const flat = t.replace(/\n/g, ' ');
    R.ok('J 模板 xlsx 预览：数据行数 7', /7\s*数据行数/.test(flat), flat.slice(0, 200));
    R.ok('J 模板 xlsx 预览：有效题数 7', /7\s*有效题数/.test(flat), flat.slice(0, 200));
    R.ok('J 模板 xlsx 预览：错误行 0', /0\s*错误行/.test(flat), flat.slice(0, 200));
    R.ok('J 预览显示题型分布（A1型题 1 / A3型题 2 / B型题 2 / X型题 1 / 简答题 1）',
      /A1型题 1/.test(flat) && /A3型题 2/.test(flat) && /B型题 2/.test(flat) && /X型题 1/.test(flat) && /简答题 1/.test(flat), flat.slice(0, 400));
    R.ok('J 预览显示章节数 3 个', /章节 3 个/.test(flat), flat.slice(0, 400));
    R.ok('J 预览显示共用材料分组（材料 CASE001）', /材料 CASE001/.test(flat), flat.slice(0, 600));

    let step = await toTargetStep(page);
    R.ok('J 无错误行时可进入「导入目标」步骤', step.moved, '按钮仍禁用');
    let res = await importAsNew(page, 'QA导入模板库');
    R.info('导入结果: ' + JSON.stringify(res));
    R.eq('J 新建导入新增 7 题', res.added, 7);
    R.eq('J 新建导入跳过 0 题', res.skipped, 0);
    R.eq('J 新建导入失败 0 题', res.failed, 0);
    R.ok('J 导入后跳转到新题库详情页', /#\/bank\//.test(res.url), res.url);
    const bankUrl = res.url;
    const bankId = bankUrl.split('/bank/')[1];

    // ================= 2. 核对新库 =================
    await L.sleep(1500);
    let bankText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J 新库共 7 题', /共 7 题/.test(bankText), bankText.slice(0, 300));
    R.ok('J 新库题型分类含 A1/A3/B/X/简答', /A1型题/.test(bankText) && /A3型题/.test(bankText) && /B型题/.test(bankText) && /X型题/.test(bankText) && /简答题/.test(bankText), bankText.slice(0, 600));
    R.ok('J 新库章节树含「支气管哮喘」「药物效应动力学」「抗菌药物概论」',
      /支气管哮喘/.test(bankText) && /药物效应动力学/.test(bankText) && /抗菌药物概论/.test(bankText), bankText.slice(0, 600));
    R.ok('J 新库章节数为 3', /共 3 个章节/.test(bankText), bankText.slice(-200));
    await L.shot(page, 'j02-new-bank-detail');
    // 共用材料分组：进入该库 A3 练习看材料卡
    await L.go(page, `/practice/${bankId}?type=A3&mode=seq`, 1200);
    await L.waitText(page, /当前范围/, 15000);
    const setupA3 = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J 新库 A3 题型范围 = 2 题（共用材料组）', /当前范围\s*2\s*题/.test(setupA3), setupA3.slice(0, 200));
    await L.clickBtn(page, /开始练习|继续练习/, { wait: 1600 });
    await L.waitText(page, /第\s*1\s*\/\s*2\s*题/, 20000);
    const quizText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J 导入的 A3 题显示病例材料卡', /病例材料/.test(quizText), quizText.slice(0, 300));
    await L.shot(page, 'j03-imported-case-material');

    // ================= 3. 追加导入 + 跳过重复编号 =================
    await L.go(page, `/import?bankId=${encodeURIComponent(bankId)}`, 1200);
    await L.waitText(page, /选择文件/, 15000);
    await pickFile(page, TPL_XLSX);
    await L.clickBtn(page, '下一步：预览', { wait: 1200 });
    step = await toTargetStep(page);
    R.ok('J 追加导入进入目标步骤', step.moved, '按钮禁用');
    const step4Text = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J 从题库进入导入时锁定「追加到该题库」', /仅支持追加到该题库/.test(step4Text), step4Text.slice(0, 300));
    const startBtn = page.locator('button').filter({ hasText: /开始导入（\d+\s*题）/ }).first();
    await startBtn.click();
    const toast2 = await captureToast(page, 8000);
    const m2 = /导入完成：新增\s*(\d+)\s*题\s*\/\s*跳过\s*(\d+)\s*题\s*\/\s*失败\s*(\d+)\s*题/.exec(toast2);
    R.info('追加导入结果: ' + (m2 ? m2[0] : toast2.slice(-200)));
    R.eq('J 追加导入同一文件：新增 0 题', m2 && m2[1], 0);
    R.eq('J 追加导入同一文件：跳过 7 题（重复编号）', m2 && m2[2], 7);
    await L.sleep(1200);
    bankText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J 追加后题库仍为 7 题', /共 7 题/.test(bankText), bankText.slice(0, 200));

    // ================= 4. CSV 新建导入 =================
    t = await uploadToPreview(page, TPL_CSV);
    const flatCsv = t.replace(/\n/g, ' ');
    R.ok('J CSV 模板预览有效 7 题', /7\s*有效题数/.test(flatCsv), flatCsv.slice(0, 200));
    step = await toTargetStep(page);
    res = await importAsNew(page, 'QA导入CSV库');
    R.info('CSV 导入结果: ' + JSON.stringify(res));
    R.eq('J CSV 新建导入新增 7 题', res.added, 7);
    await L.sleep(1200);
    bankText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J CSV 导入的新库共 7 题', /共 7 题/.test(bankText), bankText.slice(0, 200));
    await L.shot(page, 'j04-csv-bank');

    // ================= 5. 错误行文件 =================
    t = await uploadToPreview(page, ERR_CSV);
    const flatErr = t.replace(/\n/g, ' ');
    await L.shot(page, 'j05-preview-errors');
    R.ok('J 错误文件预览：数据行 6', /6\s*数据行数/.test(flatErr), flatErr.slice(0, 200));
    R.ok('J 错误文件预览：有效 2 题', /2\s*有效题数/.test(flatErr), flatErr.slice(0, 200));
    R.ok('J 错误文件预览：错误行 4', /4\s*错误行/.test(flatErr), flatErr.slice(0, 200));
    R.ok('J 问题清单：第 2 行 题干为空', /第 2 行\s*题干[\s\S]{0,20}题干为空/.test(flatErr), flatErr.slice(0, 800));
    R.ok('J 问题清单：第 3 行 正确答案超出选项数量', /第 3 行\s*正确答案[\s\S]{0,30}超出选项数量/.test(flatErr), flatErr.slice(0, 800));
    R.ok('J 问题清单：第 4 行 正确答案超出选项数量', /第 4 行\s*正确答案[\s\S]{0,30}超出选项数量/.test(flatErr), flatErr.slice(0, 800));
    R.ok('J 问题清单：第 6 行 题目编号重复', /第 6 行\s*题目编号[\s\S]{0,30}重复/.test(flatErr), flatErr.slice(0, 900));
    R.ok('J 问题清单：第 7 行 warn（题型无法识别 / 章节为空）', /第 7 行/.test(flatErr) && /题型「未知题型」无法识别/.test(flatErr), flatErr.slice(0, 900));

    // 未勾选忽略错误行时不可进入下一步
    const beforeIgnore = await toTargetStep(page, false);
    R.ok('J 存在错误行且未勾选忽略时「下一步」禁用', beforeIgnore.moved === false, '按钮未禁用');
    step = await toTargetStep(page, true);
    R.ok('J 勾选「忽略错误行」后可进入下一步', step.moved, '按钮仍禁用');
    res = await importAsNew(page, 'QA错误行库');
    R.info('错误行文件导入结果: ' + JSON.stringify(res));
    R.eq('J 仅导入有效行 2 题', res.added, 2);
    await L.sleep(1200);
    bankText = (await page.locator('main').innerText()).replace(/\n/g, ' ');
    R.ok('J 错误行未入库（新库共 2 题）', /共 2 题/.test(bankText), bankText.slice(0, 200));
    R.ok('J 错误行中的非法题未入库（库内不含 T9001/T9002/T9003/T9004 重复题）', !/T9001|T9002|T9003/.test(bankText), bankText.slice(0, 300));
    await L.shot(page, 'j06-error-bank');

    // ================= 6. 导出 → 再导入（往返）=================
    await L.go(page, `/bank/${bankId}`, 1200);
    await L.waitText(page, /共 7 题/, 15000);
    const exports = [];
    for (const [label, ext] of [
      ['JSON 题库文件（.json）', 'json'],
      ['Excel 表格（.xlsx）', 'xlsx'],
      ['CSV 表格（.csv）', 'csv'],
    ]) {
      await page.locator('button').filter({ hasText: '导出' }).first().click();
      await L.sleep(700);
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        page.locator('[role="dialog"]').last().getByRole('button', { name: new RegExp(label.replace(/[()（）.]/g, '.')) }).first().click(),
      ]);
      const name = dl.suggestedFilename();
      const out = path.resolve(__dirname, `qa-export-${ext}-${name.replace(/[\\/:*?"<>|]/g, '_')}`);
      await dl.saveAs(out);
      await L.sleep(600);
      const size = fs.statSync(out).size;
      exports.push({ ext, name, out, size });
      R.ok(`J 导出 ${ext} 成功（文件已下载，${size} 字节）`, size > 100, `size=${size} name=${name}`);
      // 关闭可能的 sheet
      const dlgCount = await page.locator('[role="dialog"]').count();
      if (dlgCount > 0) {
        await page.locator('[role="dialog"]').last().getByRole('button', { name: '关闭' }).click().catch(() => {});
        await L.sleep(400);
      }
    }

    for (const e of exports) {
      const t2 = await uploadToPreview(page, e.out);
      const f2 = t2.replace(/\n/g, ' ');
      const validOk = /7\s*有效题数/.test(f2);
      R.ok(`J 导出 ${e.ext} 往返预览有效 7 题`, validOk, f2.slice(0, 250));
      const st = await toTargetStep(page);
      if (!st.moved) {
        R.ok(`J 导出 ${e.ext} 往返可进入导入目标`, false, '下一步被禁用（可能含错误行）');
        continue;
      }
      const r2 = await importAsNew(page, `QA往返-${e.ext}`);
      R.eq(`J 导出 ${e.ext} 往返导入题数一致（7 题）`, r2.added, 7);
      await L.sleep(1000);
      const bt2 = (await page.locator('main').innerText()).replace(/\n/g, ' ');
      R.ok(`J 导出 ${e.ext} 往返后新库共 7 题`, /共 7 题/.test(bt2), bt2.slice(0, 200));
    }
    await L.shot(page, 'j07-roundtrip');
  } catch (e) {
    R.ok('脚本未抛异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    const s = R.summary(logs);
    await ctx.close();
    process.exitCode = s.fail > 0 ? 1 : 0;
  }
})();
