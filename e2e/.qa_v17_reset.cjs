/* 临时：按 QA_PROFILE 重置指定 profile 的源数据（清 localStorage/sessionStorage + deleteDatabase('medexam')） */
const path = require('path');

/* 允许传相对名（解析到 e2e/ 下），避免在仓库根目录生成同名目录 */
if (process.env.QA_PROFILE && !path.isAbsolute(process.env.QA_PROFILE)) {
  process.env.QA_PROFILE = path.resolve(__dirname, process.env.QA_PROFILE);
}

const H18 = require('./qa_18_lib.cjs');
const { L } = H18;

(async () => {
  const { ctx, page } = await L.open();
  const r = await H18.resetOriginData(page);
  console.log('reset', JSON.stringify(r), 'profile=' + L.PROFILE);
  await ctx.close();
  process.exit(r && r.ok ? 0 : 1);
})().catch((e) => {
  console.error('FATAL', e && e.stack ? e.stack : e);
  process.exit(2);
});
