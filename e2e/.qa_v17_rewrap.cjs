/* 一次性工具：把已注入旧脚本的 L.go 兼容包装器升级为「中性记忆」版本（仅删 localStorage 不生效：uiMemory 有进程内镜像 mirror） */
const fs = require('fs');
const path = require('path');

const files = fs.readdirSync(__dirname).filter((f) => /^qa_.*\.cjs$/.test(f));
const NEW = `/* v1.7 兼容（PRD §6 清单 / ARCH §13.2）：旧脚本按「URL 参数即全部选择 / 无 UI 记忆」断言。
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
})();`;

let changed = [];
for (const f of files) {
  const p = path.join(__dirname, f);
  let s = fs.readFileSync(p, 'utf8');
  const start = s.indexOf('/* v1.7 兼容（PRD §6 清单）');
  if (start < 0) continue;
  const endMark = s.indexOf('})();', start);
  if (endMark < 0) {
    console.log('SKIP (no end mark):', f);
    continue;
  }
  const end = endMark + '})();'.length;
  const head = s.slice(0, start);
  const tail = s.slice(end);
  /* 保留原注入块的首行注释里可能带的空行结构：直接替换整块 */
  s = head + NEW + tail;
  fs.writeFileSync(p, s, 'utf8');
  changed.push(f);
}
console.log('updated:', changed.length, changed.join(' '));
