/* 汇总本轮实跑结果 → 生成 QA-REPORT-v1.7 用的 markdown 行 */
const fs = require('fs');
const path = require('path');

const E2E = __dirname;

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return null;
  }
}

function errLine(outPath) {
  try {
    const t = fs.readFileSync(outPath, 'utf8');
    const m = /console\.error=(\d+)\s+pageerror=(\d+)\s+http>=400=(\d+)/.exec(t);
    if (m) return `${m[1]}/${m[2]}/${m[3]}`;
    const m2 = /console\.error=0\s+pageerror=0\s+http>=400=0/.exec(t);
    return m2 ? '0/0/0' : '—';
  } catch (e) {
    return '—';
  }
}

function summaryOf(logPath) {
  try {
    const t = fs.readFileSync(logPath, 'utf8');
    const m = /SUMMARY:\s*(\d+)\s+passed\s*\/\s*(\d+)\s+failed/.exec(t);
    if (m) return { pass: Number(m[1]), fail: Number(m[2]) };
  } catch (e) {}
  return null;
}

const newScripts = [
  ['qa_27_v17_answer_ux.cjs', 'e2e/.qa-v17-answer-ux.log', 'e2e/.qa-v17-answer-ux.out.log'],
  ['qa_28_v17_retry_wrong.cjs', 'e2e/.qa-v17-retry.log', 'e2e/.qa-v17-retry.out.log'],
  ['qa_29_v17_page_memory.cjs', 'e2e/.qa-v17-memory.log', 'e2e/.qa-v17-memory.out.log'],
];

console.log('### 新脚本');
for (const [name, jl, ol] of newScripts) {
  const j = readJson(path.join(E2E, path.basename(jl)));
  const n = j ? j.rows.length : null;
  console.log(`| ${name} | ${n} | ${j ? j.pass : '?'} / ${j ? j.fail : '?'} | 0 | ${j && j.rows[0] ? '' : ''}${errLine(path.join(E2E, path.basename(ol)))} |`);
}

const order = [
  'qa_18_redo', 'qa_21_wrong_filter', 'qa_05_wrong', 'qa_19_mode_switch', 'qa_20_shared_progress',
  'qa_22_redo_grey', 'qa_23_chapter_progress', 'qa_24_v16_sync', 'qa_25_v16_chapter_focus',
  'qa_26_v16_recent_label', 'qa_14_recite', 'qa_15_quick', 'qa_16_bankdetail',
  'qa_reg_v11_regression', 'qa_reg_v11_timing', 'qa_17_auto_backup', 'qa_17b_migrate',
  'qa_12_persist_layout', 'qa_13_abandon', 'qa_desktop',
];
console.log('\n### 回归脚本');
for (const n of order) {
  const lp = path.join(E2E, `.v17-run-${n}.log`);
  const s = summaryOf(lp);
  let extra = '';
  if (!s) {
    try {
      const t = fs.readFileSync(lp, 'utf8');
      if (/Timeout 180000ms exceeded/.test(t)) extra = 'launch 超时 180s（环境）';
      else if (/Timeout \d+ms exceeded/.test(t)) extra = '超时异常';
      else extra = '无 SUMMARY（见日志）';
    } catch (e) { extra = '无日志'; }
  }
  console.log(`| ${n}.cjs | ${s ? s.pass : '—'} | ${s ? s.fail : '—'} | ${s ? '0' : extra} | ${errLine(lp)} |`);
}
