# 医考智练（MedExam）实现任务清单

- **来源**：`docs/ARCHITECTURE.md` v1.0 ＋ `docs/PRD.md` v1.0
- **使用方式**：按 T01 → T35 顺序逐项实现；每项完成即跑对应验收（`npm run test` / `npm run build` / 手工路径）。
- **全局约定**：所有路径相对 `E:/AI Work platform/考试宝导出/medexam`；文档写「依赖」时仅列直接前置任务。
- **通用验收（每项默认附加）**：`npx tsc --noEmit` 通过；`npm run test` 通过（若本任务含单测）；控制台无报错；无网络请求。

---

## T01 项目脚手架与依赖配置

**涉及文件**：`package.json`、`vite.config.ts`、`tsconfig.json`、`tsconfig.node.json`、`tailwind.config.js`、`postcss.config.js`、`vitest.config.ts`、`index.html`、`src/main.tsx`、`src/index.css`、`src/vite-env.d.ts`、`.gitignore`、`README.md`

**要点**
- 依赖：`react@^18.3` `react-dom@^18.3` `react-router-dom@^6.26` `dexie@^4.0` `dexie-react-hooks@^1.1` `lucide-react@^0.44` `xlsx@^0.18.5` `@capacitor/core@^6` `@capacitor/cli@^6` `@capacitor/android@^6` `@capacitor/filesystem@^6` `@capacitor/share@^6` `@capacitor/app@^6`；dev：`typescript@^5.5` `vite@^5.4` `@vitejs/plugin-react@^4.3` `tailwindcss@^3.4` `postcss` `autoprefixer` `vitest@^2` `jsdom@^25`（可选）。
- `vite.config.ts`：`base: './'`（Capacitor 必需）、`plugins:[react()]`、`build.chunkSizeWarningLimit: 2000`、`optimizeDeps.exclude: ['xlsx']` 视需要。
- `tailwind.config.js`：`content` 覆盖 `index.html` + `src/**/*.{ts,tsx}`，extend `colors.primary`（50/100/600/700 按 §11 色板）、`maxWidth.shell:'480px'`。
- `src/index.css`：`@tailwind base/components/utilities`；`:root { --q-font-size: 16px; }`；`.rich-text` 基础样式（`img{max-width:100%}`、`p/ul/li/h1-h4` 间距）；`html,body,#root{height:100%}`；`body{ -webkit-tap-highlight-color: transparent; background:#F5F7FA; }`；隐藏滚动条工具类。
- `index.html`：`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`，`<title>医考智练</title>`，中文 `<html lang="zh-CN">`，`theme-color #2563EB`。
- `vitest.config.ts`：`environment:'node'`，`include:['src/core/__tests__/**/*.test.ts']`。
- `main.tsx`：仅 `createRoot(document.getElementById('root')!).render(<App/>)`，暂不接路由（T21 完成）。

**验收**
1. `npm i` 成功；`npm run dev` 打开显示空白壳页面且控制台无错。
2. `npm run build` 产出 `dist/index.html`（`base './'` 相对路径）。
3. `npm run test` 有测试运行时正常退出 0（此时 0 个测试通过）。
4. `tailwind.config.js` 里 `bg-primary-600` 能在临时页面生效。

**依赖**：无

---

## T02 类型契约与常量：`src/types/models.ts`

**涉及文件**：`src/types/models.ts`、`src/core/utils.ts`

**要点**
- 按 ARCHITECTURE §4/§5 定义全部接口：`BankFileQuestion`、`BankFile`、`Question`、`Bank`、`ProgressRow`、`Attempt`、`Session`、`SessionAnswer`、`DailyRow`、`KvRow`、`Settings`、`ScopeFilter`、`ExamConfig`、`ExamResult`、`TypeStat`、`OverviewStats`、`BankStats`、`ImportIssue`、`ParsedBank`、`BackupFile`。
- 常量：`TYPE_ORDER`、`TYPE_LABEL`（含 `''` → 未分类）、`UNCLASSIFIED_CHAPTER_LABEL='未分类章节'`、`MODE_LABEL`、`MODE_DESC`、`FONT_SIZES=[14,16,18,20,22]`、`DEFAULT_SETTINGS`、`BUILTIN_IDS`。
- `utils.ts`：`now()`、`uid(prefix)`、`stableStringify(obj)`、`hash32(str)`、`chunk(arr,size)`、`clamp`、`qkey(bankId,no)`、`stemHash(q)`、`formatDuration(ms)`、`formatDate(ts)`。
- 约定：`PracticeMode`/`TypeCode` 用 union 类型；`Record<string, number>` 键可为 `''`。

**验收**
1. `tsc --noEmit` 通过。
2. `qkey('b1','01') === 'b1::01'`；`stableStringify` 对 key 顺序不同但内容相同的对象输出一致（在 T33 中补测）。

**依赖**：T01

---

## T03 Dexie 数据库与仓储：`src/db/db.ts`、`src/db/repo.ts`

**涉及文件**：`src/db/db.ts`、`src/db/repo.ts`

**要点**
- `db.ts`：`class MedExamDB extends Dexie`，schema 严格按 ARCHITECTURE §5（7 张表：`banks/questions/progress/attempts/sessions/daily/kv`）；导出 `db` 单例、`MEDEXAM_DB_NAME='medexam'`。
- `repo.ts`（只读为主）：
  - `getBank(id)`、`listBanks()`（按 `updatedAt` 倒序）
  - `getQuestions(bankId)`（走 `bankId` 索引后按 `order` 升序排序）、`getQuestionsCount(bankId)`、`getQuestionsByKeys(keys)`（用 `bulkGet`，缺失返回 `undefined` 需过滤）、`getQuestion(bankId, no)`
  - `getProgress(bankId)`（返回 `Map<key, ProgressRow>`）、`getProgressRow(key)`、`listWrong(bankId?)`、`listFav(bankId?)`
  - `getSession(id)`、`listActiveSessions(bankId?)`、`listFinishedExamSessions(bankId?)`、`getLatestResumable()`
  - `getDailyMap(days)`、`getAttemptsByBank(bankId)`、`getRecentAttempts(limit)`
  - `kvGet<T>(k, fallback)`、`kvSet(k,v)`、`getSettings(): Promise<Settings>`、`patchSettings(p)`、`setSettings(s)`
  - `recalcBankCache(bankId)`：重算 `qcount/typeCounts/chapterCounts/chapterOrder/updatedAt`
  - `recalcAllBankCache()`
- 注意：`useLiveQuery` 的查询函数要稳定（页面侧用 `useCallback`）；repo 内不要写业务写入逻辑（除缓存重算与 kv）。

**验收**
1. 浏览器 devtools → Application → IndexedDB 能看到 7 张表与索引。
2. 手工 `kvSet('t',{a:1})` 后 `getSettings()` 返回 `DEFAULT_SETTINGS` 合并结果（未知键忽略）。
3. `recalcBankCache` 对空库返回 `qcount:0, typeCounts:{}, chapterCounts:{}`。

**依赖**：T02

---

## T04 章节模块：`src/core/chapters.ts`

**涉及文件**：`src/core/chapters.ts`、`src/core/__tests__/chapters.test.ts`

**要点**（纯函数）
- `chapterKey(path: string[]): string` → `path.join(' / ')`；空数组 → `'未分类章节'`（常量）。
- `parseChapter(raw: string): string[]`：支持 `/`、`>`、`>>`、``、`\`、`-` 分隔；trim 去空段。**注**：`-` 仅在两侧有空白或段首无字母时才切（避免「第1-3节」误切）→ 实现为 `/` `>` `\` 必切，`-` 需 ` - ` 才切。
- `buildChapterTree(questions, chapterOrder?)`：返回树 `ChapterNode{ name, path, key, count, directCount, children }`；父节点 `count` 含所有子孙；顺序 = `chapterOrder` 中出现的叶子顺序推导 → 未列出按首次出现（`order` 升序首次）。
- `matchChapter(q, prefixes: string[])`：`prefixes` 为章节 key 数组，命中规则 `key(q) === p || key(q).startsWith(p + ' / ')`；空数前缀返回 true。
- `listLeafChapters(questions)`：叶子 key 首次出现顺序数组（供 `chapterOrder` 缺省时使用）。

**验收**
1. 单测：`parseChapter('呼吸系统疾病/支气管哮喘')` → 2 段；`'A > B > C'` → 3 段；`'第1-3节'` 不被切。
2. 单测：3 级树父节点 `count` = 子节点题数之和；`directCount` = 直接挂在该节点下的题数。
3. 单测：前缀 `['呼吸系统疾病']` 能命中 `['呼吸系统疾病','支气管哮喘']`，不命中 `['呼吸系统疾病学']`。
4. 空章节题归 `未分类章节` 且排在树末。

**依赖**：T02

---

## T05 排序模块：`src/core/sorter.ts`（PRD 5.1 硬规则）

**涉及文件**：`src/core/sorter.ts`、`src/core/__tests__/sorter.test.ts`

**要点**（纯函数，算法见 ARCHITECTURE §9）
- 导出 `TYPE_ORDER`、`TYPE_LABEL`、`detectBankTypeMode`、`sortWithinChapter`、`groupByChapter`、`sortScopeQuestions`、`shuffle`。
- `sortWithinChapter(list)` 先按 `order` 升序稳定化，再 `blockify`（同 `materialId` 且相邻者成块，块 rank=min 成员 rank，块 order=min 成员 order），再对块稳定排序（rank→∞ 的块排末尾，按 order）。
- `sortScopeQuestions(qs, chapterOrder?)`：`groupByChapter` → 逐组 `sortWithinChapter` → 拼接。**禁止**跨章重排。
- `shuffle(list, rng=Math.random)`：Fisher–Yates，返回新数组，元素引用不变。
- dev 断言：`assertNoDup(out)`（`new Set(map(key)).size === len`），仅 `import.meta.env.DEV` 下生效。

**验收**
1. 单测覆盖 ARCHITECTURE §9 边界用例 1–9 及 11–12（固定 rng 快照）。
2. 单测：全未分类输入 → 输出与输入 `order` 严格一致，且不改任何 `type`。
3. 单测：8000 条合成数据排序耗时 < 150ms（`performance.now()`，node 环境）。
4. 单测：case 组（3 条同 `materialId`）在 partial 模式下仍相邻。

**依赖**：T02、T04

---

## T06 答案与判分模块：`src/core/answer.ts`

**涉及文件**：`src/core/answer.ts`、`src/core/__tests__/answer.test.ts`

**要点**（纯函数）
- `normalizeAnswer(raw)`：全角转半角、大写、去分隔符（`,` `，` `、` `;` `；` `/` 空格）、去重、升序。
- `normalizeType(raw)`：按 ARCHITECTURE §10 归一表（含「单选题→''」「多选→X」「简答/大题→J」「B1/B型题→B」「C型题→B」）。
- `inferKind(type, options, answer, refAnswer?)`：`J` → essay；有效选项 < 2 且答案无字母 → essay；否则 choice。
- `isCorrect(selected, answer)`：`normalizeAnswer(selected) === normalizeAnswer(answer) && answer !== ''`。
- `isMultiAnswer(answer)`：归一后长度 > 1。
- `optionLabel(i)` → `'A'+i`；`splitOptions(text)`（导入用，按行或 `A.` 前缀切）。
- `normalizeQuestion(raw: BankFileQuestion, bankId: string, order: number): Question`：统一产出落库 Question（补齐 `key/order/kind/options 去空/answer 归一/chapter 数组化`）。

**验收**
1. 单测：`isCorrect('a,b','AB')===true`、`isCorrect('A','AB')===false`、`isCorrect('','')===false`（空答案永不算对）。
2. 单测：「单选题」→ `''`；「A1型题」→ `'A1'`；「多选题」→ `'X'`；「简答题」→ `'J'`。
3. 单测：`normalizeQuestion` 对 essay 保留 `refAnswer`、`options=[]`、`answer=''`。

**依赖**：T02

---

## T07 范围构建：`src/core/scope.ts`

**涉及文件**：`src/core/scope.ts`、`src/core/__tests__/scope.test.ts`

**要点**（纯函数）
- `buildScopeQuestions(all, filter, progressByKey?)`：
  1. 按 `filter.chapters`（`matchChapter`）过滤；
  2. 按 `filter.types`（`undefined` 或空 → 全量；含 `''` 表示未分类）；
  3. `filter.source==='wrong'` → `progress.inWrong && (filter.includeMastered ? true : !mastered)` 且 `progress` 存在；`source==='fav'` → `progress.favorite`；
  4. 输出保持输入顺序（不做排序）。
- `applyModeOrder(scope, mode, rng?)`：`random` → `shuffle`；其余 → `sortScopeQuestions(scope, chapterOrder)`；`chapter` 等价 `seq`（章节限定已在 filter 里）。
- `buildItemKeys(all, filter, mode, opts?)`：`exam` 时先 `applyModeOrder` → `drawExamQuestions`（延迟到 T10，import from `./exam`）；返回 `keys`。
- `scopeSignature(bankId, mode, filter, exam?)`：`hash32(stableStringify({bankId, mode, filter 规范化(排序 chapters/types), exam}))`。
- `countScope(all, filter, progressByKey?)`：供设置页显示「共 N 题」（不走排序，性能好）。

**验收**
1. 单测：`chapters:['呼吸系统疾病']` + `types:['A1']` 交集正确，题量 = 手工筛选数。
2. 单测：`source:'wrong'` 排除 `mastered:true`，`includeMastered:true` 时包含。
3. 单测：`scopeSignature` 对 `chapters:['a','b']` 与 `['b','a']` 返回相同值；mode 不同则不同。
4. 单测：题量守恒 —— `buildItemKeys` 结果去重后长度 === `countScope`。

**依赖**：T04、T05、T06

---

## T08 作答落库引擎：`src/core/quiz.ts`

**涉及文件**：`src/core/quiz.ts`、`src/core/__tests__/quiz.test.ts`（可用 fake-indexeddb 或抽纯函数测：`applySubmit(prevProgress, correct, selected, ts)`、`applyDaily(prev, correct, durationMs)`）

**要点**
- `submitAnswer({bankId,key,selected,mode,durationMs,ts,selfRated?})`：`db.transaction('rw', progress, attempts, daily, ...)` 内：读题（`question`，判分，取值 `correct`）；`progress` 更新（`attempts+1`、`correctCount/wrongCount`、`lastSelected/lastCorrect/lastTs`；`!correct → inWrong=true, mastered=false`）；`attempts.add`；`daily[dateKey]` 累加（`durationMs` 取入参）。
- `toggleFavorite(bankId,key)` → 返回新状态（同一事务 put）；首次访问需创建 `ProgressRow` 默认值（`createDefaultProgress(key,bankId)`）。
- `markMastered(bankId,key,mastered)`、`removeWrong(bankId,key)`（只置 `inWrong=false`）、`addWrong(bankId,key)`。
- `deleteBankCascade(bankId)`：单事务删除 `questions`（`where('bankId')`）、`progress`、`attempts`、`sessions`、`banks` 中该库；再 `rebuildDaily()`（T11）+ `kv` 中 `activeBankId` 若等于该库则清空；分块 `bulkDelete`。
- 纯函数导出以便单测：`applySubmit`、`applyDaily`。

**验收**
1. 单测：连续 3 次答错同一题 → `wrongCount=3, attempts=3, inWrong=true`，且只有 1 条 progress（去重）。
2. 单测：答错后答对 → `inWrong` 仍为 true（PRD 8.2）。
3. 单测：`mastered=true` 后再答错 → `mastered=false, inWrong=true`（P1-05 回炉）。
4. 手工：删除题库后其他库的 progress/attempts 数量不变，`daily` 与 `attempts` 聚合一致。

**依赖**：T03、T06

---

## T09 会话引擎：`src/core/session.ts`

**涉及文件**：`src/core/session.ts`、`src/core/__tests__/session.test.ts`

**要点**
- `createOrResumeSession(bankId, mode, filter, opts?)`：按 `signature` 查 `active` 会话复用（`forceNew:true` 时新建）；否则 `getQuestions(bankId)` → `buildItemKeys` → `sessions.add`；exam 时写 `deadlineAt = now + durationSec*1000`；返回 `Session`。空题集时抛 `EmptyScopeError`（页面捕获提示）。
- `saveSessionAnswer(id, key, selected, correct)`：`sessions.update` 局部更新 `answers[key]` 与 `updatedAt`（用 `db.sessions.update` + 事务读改写，避免整对象覆盖丢字段）。
- `setSessionIndex(id, index)`：写入 `index`、`updatedAt`（clamp 到 `0..items.length-1`）。
- `finishSession(id)`：`status='finished', finishedAt, updatedAt`；`abandonSession(id)`：`status='abandoned'`。
- `findResumableSession(bankId?)`：`status==='active'` 且 `updatedAt` 最大者（含 exam，首页「继续练习」入口）；`listUnfinishedExams()` 供「未完成考试」展示。
- `addElapsed(id, ms)`：累加 `elapsedMs`。

**验收**
1. 单测（纯函数部分：`resolveResume(activeSessions, sig)`、`nextIndex(index, delta, total)`）。
2. 手工：同一范围+模式二次进入返回同一 `session.id`；改题型后得到新会话且旧会话仍存在。
3. 手工：退出重进 `index`、`answers` 恢复；`status` 仍为 active。

**依赖**：T07、T08

---

## T10 模拟考引擎：`src/core/exam.ts`

**涉及文件**：`src/core/exam.ts`、`src/core/__tests__/exam.test.ts`

**要点**
- `drawExamQuestions(scope, cfg, rng?)`：按 `typeRatios`（和归一化）计算各题型目标题数（向下取整，余数给题量最大的题型），逐题型 `shuffle` 后切片；不足的数量从剩余题中 `shuffle` 补齐；总数 `min(cfg.count, scope.length)`；最终再 `shuffle` 一次作为出题顺序；**不重复**（用 `Set` 校验，dev 断言）。
- `examRemainingSec(s, now?)` → `max(0, ceil((deadlineAt - now)/1000))`；`isExamExpired(s, now?)`。
- `computeExamResult(s, qsMap)`：逐题 `correct = selected!=='' && isCorrect(selected, q.answer)`；未答算错；`score = Math.round(100 * correctCount / total * 10)/10`；`accuracy`、`usedMs = min(elapsedMs, durationSec*1000)`、`perType`（各题型 total/correct/accuracy）、`results: Record<key, boolean>`。
- `submitExam(id)`：**幂等**（`status==='finished'` 直接返回 `result`）；事务内批量写 `progress`/`attempts(mode:'exam')`/`daily`/`session`；返回 `ExamResult`。
- `buildExamDefaults(bank)`：按题库题量给默认 `{count: min(60, qcount), durationSec: 3600, typeRatios: 按 typeCounts 占比}`。

**验收**
1. 单测：比例抽题（A1 60% / A2 40%，count=50）→ 30/20 且全部属于对应题型、无重复。
2. 单测：scope 只有 20 题但 `count=60` → 出题 20 题（不报错，UI 提示）。
3. 单测：`computeExamResult`：60 题对 45 → `score=75.0`；全空 → `0`；多选少选 → 不得分。
4. 单测：`submitExam` 二次调用不新增 attempts（用 fake-indexeddb 或 mock）。

**依赖**：T06、T09

---

## T11 统计口径：`src/core/stats.ts`

**涉及文件**：`src/core/stats.ts`、`src/core/__tests__/stats.test.ts`

**要点**
- `dateKey(ts)`：本地时区 `YYYY-MM-DD`（**不要**用 `toISOString` 截取，会跨时区错日）。
- `getGlobalOverview(bankId?)`：`totalAttempts/totalCorrect/accuracy/doneCount`（`progress` 中 `attempts>0` 计数）/`todayAttempts/todayCorrect/todayAccuracy/todayMs`（`daily`）/`wrongCount`（`inWrong && !mastered`）/`favCount`/`streakDays`（`getStreak()`）。
- `getBankStats(bankId)`：读 `bank.qcount` + `progress`（同库过滤）+ `daily` 无关。
- `getDailyTrend(days, bankId?)`：无 `bankId` 用 `daily` 表补全空日；有 `bankId` 用 `attempts.where('[bankId+ts]')` 范围聚合（`ts >= 今日- days`）。
- `getChapterStats(bankId)`、`getTypeStats(bankId)`：一次 `getQuestions(bankId)` + `getProgress(bankId)` 聚合（`total/done/accuracy`），按正确率升序返回（薄弱章节在前）。
- `getStreak(today?)`：从今日（或昨日）向前连续有 `attempts>0` 的天数；今日无记录则从昨日算起。
- `rebuildDaily()`：清空 `daily` 后从 `attempts` 全量聚合重建（分块遍历，避免一次取全量内存过高 → 用 `each`）。
- **同源约束**：首页、题库卡片、统计页全部调用本模块，禁止页面内自行累加。

**验收**
1. 单测：`applyDaily`/聚合纯函数（`summarizeOverview(progressList, dailyMap, streak)`）与 ARCHITECTURE 口径一致。
2. 手工：答 5 题（对 3 错 2）→ 首页 `今日答题数=5`、`今日正确率=60%`，与统计页一致；`doneCount=5`（若 5 题互不相同）。
3. 手工：同一题答 3 次全对 → `attempts=3`、`doneCount=1`、正确率仍 100%。
4. 手工：删除题库后 `daily` 与 `attempts` 聚合结果一致（`rebuildDaily` 后）。

**依赖**：T03、T08

---

## T12 富文本渲染：`src/core/richText.ts`

**涉及文件**：`src/core/richText.ts`、`src/core/__tests__/richText.test.ts`

**要点**
- `escapeHtml(s)`：`& < > " '` 转义。
- `renderRich(text)`：先 `escapeHtml` → Markdown 子集转换：`**x**` / `__x__` → `<strong>`；`*x*` → `<em>`；行首 `### ` → `<h3>`（`##`→`h2`，`#`→`h1`）；行首 `- ` / `* ` → `<li>` 包 `<ul>`；连续换行 → `<p>`/`<br>`；行内 `` `code` `` → `<code>` → 再 `sanitizeHtml`。
- `sanitizeHtml(html)`：白名单标签 `strong,b,em,i,u,sub,sup,br,p,ul,ol,li,span,div,h1,h2,h3,h4,table,thead,tbody,tr,td,th,img,code,pre`；白名单属性 `img:src,alt`（`src` 仅允许 `qimg/`、`data:image/`、`assets/` 相对路径，`javascript:` 一律剔除）；丢弃 `on*` 与 `style` 含 `expression`；未白名单标签 → 去标签保留文本。
- `rewriteImageSrc(html, baseUrl)`：`qimg/...` → `${baseUrl}qimg/...`（`baseUrl = import.meta.env.BASE_URL`）。
- `renderForDisplay(text)` = `rewriteImageSrc(renderRich(text))`。

**验收**
1. 单测：`renderRich('### 标题\n- 甲\n- 乙\n**加粗**')` 含 `<h3>`、`<li>`、`<strong>`。
2. 单测：`renderRich('<script>alert(1)</script>')` 不含 `<script`，文本被转义显示。
3. 单测：`<img src="javascript:alert(1)">` → 无 `javascript:`。
4. 单测：`<img src="qimg/1.png">` 保留且 `rewriteImageSrc` 后为 `/qimg/1.png`（或 `./qimg/1.png`）。
5. 单测：`<sub>x</sub>`、`<table>` 原样保留。

**依赖**：T02

---

## T13 内置库 seed 与题库管理：`src/core/seed.ts`、`src/core/bankAdmin.ts`

**涉及文件**：`src/core/seed.ts`、`src/core/bankAdmin.ts`、`src/assets/banks/.gitkeep`（占位）、`src/assets/banks/index.ts`（glob 入口）

**要点**
- `seed.ts`：`const bankModules = import.meta.glob('../assets/banks/*.json')`（**懒加载**，不 eager）；`BUILTIN_BANKS = [{id:'builtin-waike', file:'waike.json', name:'外科学', subject:'外科学'}, {id:'builtin-neike', file:'neike.json', name:'内科学', subject:'内科学'}, {id:'builtin-quanke', file:'quanke.json', name:'全科医学概论', subject:'全科医学'}, {id:'builtin-shenjing', file:'shenjing.json', name:'神经病学', subject:'神经病学'}]`；**`bank.id` 以文件名为准（`builtin-{基名}`），忽略 JSON 内 `id`**。
- `normalizeQuestion` 落库前必须经 `normalizeType`：`B1 / B型题 / C型题 → B`、`(未分类) / null → ''`（实测 `neike.json` 有 1460 道 `B1`，不归一会被排序当未分类）。
- `seedBuiltinBanks()`：`kv.seededVersion` 不存在 → 依次加载 JSON → `normalizeQuestion` 逐题（`order = 0..N-1`）→ 分块 `bulkPut`（500/块）→ `recalcBankCache` → `kvSet('seededVersion','1')`；失败不写版本（可重入）；返回 `{seeded: string[]}`。
- `restoreBuiltinBanks()`：只对 `banks` 中缺失的内置 id 重写（不覆盖用户库）；已有则跳过（返回 `{restored, skipped}`）。
- `bankAdmin.ts`：`createBank({name,subject,description,builtin?,id?})`（生成 `id = builtin? 固定 : 'bank-'+uid()`，初始化缓存字段）；`renameBank(id,name)`；`deleteBank(id)` → `deleteBankCascade`（T08，二次确认由页面做）；`restoreBuiltin` 转发。
- 数据侧：`src/assets/banks/*.json` 由主理人生成；本任务可先用小样本（≥3 库各 5 题）打通链路，T34 换全量。

**验收**
1. 首次启动后「题库」页出现 4 个卡片（样本数据即可），`seededVersion='1'`，刷新不重复写入（题数不变）。
2. 删除内置库 → `banks` 少一条，无报错；「恢复内置题库」→ 重新出现且其他库不受影响。
3. 二次 `seedBuiltinBanks()` 不产生重复题目（题数守恒）。

**依赖**：T03、T06、T08

---

## T14 导入器：`src/core/importer.ts`

**涉及文件**：`src/core/importer.ts`、`src/core/__tests__/importer.test.ts`、`src/core/__tests__/fixtures/`（最小 csv/json 样本）

**要点**
- 解析：`parseCsv(text)`（自写：支持 `"` 引号、引号内逗号/换行、`""` 转义、去 BOM、`\r\n`）；`parseXlsx(buf)`（SheetJS `read(buf,{type:'array'})` → `sheet_to_json({header:1, defval:''})` 取首个 sheet，首行为表头）；`parseJsonAny(text)`（`BankFile` 或 `BankFileQuestion[]`，兼容 `{questions:[...]}`）。
- `guessColumnMap(headers)`：按 ARCHITECTURE §10 别名表（大小写/全半角/空白不敏感 + 包含匹配兜底）；`options` 映射为 `A..H` 列名数组。
- `rowsToQuestions(headers, rows, map, bankId)`：
  - 跳过全空行；行号 = 原始表行号（含表头偏移，便于用户定位）；
  - `no` 缺失 → `auto-{row}` + warn；
  - `type` → `normalizeType`；无法识别 → `''` + warn；
  - `options` 只保留非空项并按顺序压缩（保留原文）；`answer` → `normalizeAnswer`；
  - `chapter` → `parseChapter`；缺失 → `[]` + warn；
  - `kind` → `inferKind`；
  - `materialId/materialText/sharedOptions` 支持（若列存在）；
  - 校验问题按 ARCHITECTURE §10 表生成 `ImportIssue`；
  - error 行默认从 `questions` 中剔除（但保留在 issues 里），`stats` 给出 `total/valid/errorRows/typeCounts/chapters`。
- `commitImport(parsed, opts)`：单事务；`target.kind==='new'` → `createBank`；追加时按 `[bankId+no]` 查重（`dupPolicy:'skip'` 丢弃 / `'renumber'` → `${no}-${k}` 循环至唯一）；`order` 从 `bank.qcount` 递增；分块 `bulkPut`；`recalcBankCache`；返回 `{bankId, added, skipped, failed}`。
- 纯函数化校验核心 `validateRow(row) → ImportIssue[]` 便于单测。

**验收**
1. 单测：CSV 含引号内逗号/换行 → 正确切分（题数、题干完整）。
2. 单测：「ABC」「A,B」「a、b、c」→ 均 `AB C`式归一（`'ABC'`）；缺答案行 → error；选项 1 项 → error；题型「单选题」→ `''` 且 warn。
3. 单测：往返 —— 用 T15 的 `bankToRows` 产出 rows 再 `rowsToQuestions` → 题数与题干集合一致。
4. 手工：同一文件二次追加 → `added=0, skipped=N`。

**依赖**：T06、T04、T13

---

## T15 导出器：`src/core/exporter.ts`

**涉及文件**：`src/core/exporter.ts`、`src/core/__tests__/exporter.test.ts`

**要点**
- `bankToRows(bank, questions)` → `{headers, rows}`：表头用模板列名中文（`题目编号,题干,题型,选项A..选项E,正确答案,答案解析,科目,章节,难度,共用材料编号,共用材料`）；`题型` 输出题型码（`''` → 空）；选项不足补空串；`chapter` → `chapter.join(' > ')`。
- `exportBank(bankId, format)`：`json` → `BankFile`（`chapterOrder` 写入）；`csv` → 带 UTF-8 BOM `\uFEFF`（Excel 中文不乱码）+ 引号转义；`xlsx` → `XLSX.utils.aoa_to_sheet` + `write(..., {type:'array', bookType:'xlsx'})`；返回 `{filename, blob, mime}`（`filename = ${bank.name}-${dateKey()}.${ext}`）。
- 不修改任何数据。

**验收**
1. 单测：`bankToRows` → `rowsToQuestions` 往返题数、`stem/answer/chapter` 一致（round-trip）。
2. 单测：csv 输出含 BOM，`"` 与换行正确转义。
3. 手工：导出 xlsx 用 Excel 打开中文正常、列对齐。
4. 手工：导出 json 再经导入向导（追加到新库）→ 题量一致。

**依赖**：T06、T14

---

## T16 备份与恢复：`src/core/backup.ts`

**涉及文件**：`src/core/backup.ts`、`src/core/__tests__/backup.test.ts`

**要点**
- `createBackup()`：`{format:'medexam-backup', version:1, exportedAt: ISO, app:'medexam', data:{banks, questions, progress, attempts, sessions, daily, kv}}`（`kv` 保留 `seededVersion`）；`attempts` 保留自增 `id`。
- `validateBackup(obj)`：`{ok, errors[]}` —— 校验 `format/version`、`data` 七张表均为数组、`banks` 元素含 `id/name`、`questions` 含 `key/bankId`、`progress` 含 `key`；错误信息中文。
- `restoreBackup(backup, mode='overwrite')`：**单事务** `db.transaction('rw', db.tables, ...)`；`overwrite` → 清空后全量 `bulkPut`；`merge` → 仅写入不存在的主键；完成后 `recalcAllBankCache()` + `rebuildDaily()`；返回计数摘要。
- `backupFileName()` → `medexam-backup-YYYYMMDD-HHmm.json`。

**验收**
1. 单测：`validateBackup` 对缺 `questions`、version=2、`format` 错误分别返回中文错误。
2. 手工：备份 → 删库/清数据 → 恢复 → 首页 6 指标与备份前完全一致。
3. 手工：恢复过程中途（断网/杀进程无法模拟时用非法 JSON）→ 旧数据不被破坏（事务回滚）。

**依赖**：T03、T11

---

## T17 文件读写与平台适配：`src/core/files.ts`

**涉及文件**：`src/core/files.ts`、`src/hooks/useAppBack.ts`

**要点**
- `isNative()`：`Capacitor.isNativePlatform()`。
- `saveBlobToDevice(filename, blob, mime)`：原生 → `Filesystem.writeFile({path:filename, data: base64, directory: Directory.Cache})` 后 `Share.share({files:[uri]})`；Web → `URL.createObjectURL` + `a[download]` + `revokeObjectURL`。
- `pickFile(accept)`：动态创建 `<input type=file>` → 返回 `{name, size, text(), buffer()}`；取消返回 `null`。
- `readTextFile(file)`：优先 `file.text()`，兜底 `FileReader`。
- `blobToBase64(blob)` 工具。
- `useAppBack(handler?)`：`App.addListener('backButton')` → 先调注册的 Sheet 关闭栈（`useBackStack`）→ 否则 `navigate(-1)` → 根路径 `App.exitApp()`；仅原生注册；`remove()` 于卸载时。

**验收**
1. 手工（Web）：导出文件触发浏览器下载，文件名正确。
2. 手工（Android）：导出文件弹出系统分享面板。
3. 手工（Android）：二级页按返回键回上一页；首页按返回键退出 App；Sheet 打开时按返回键只关闭 Sheet。
4. `pickFile` 取消不抛异常。

**依赖**：T01（cap 依赖已装）；样式/路由相关部分依赖 T21

---

## T18 通用组件 A：外壳与反馈

**涉及文件**：`src/components/AppShell.tsx`、`src/components/TabBar.tsx`、`src/components/PageHeader.tsx`、`src/components/Toast.tsx`、`src/components/EmptyState.tsx`、`src/components/Segmented.tsx`

**要点**
- `AppShell`：`mx-auto w-full max-w-[480px] min-h-[100dvh] bg-white md:my-4 md:rounded-3xl md:shadow-lg relative flex flex-col`；`showTab`、`title`、`onBack`、`rightSlot`；内容区 `flex-1 overflow-y-auto`；底部留白适配 TabBar。
- `TabBar`：4 项（首页 `/`、题库 `/banks`、错题 `/wrong`、我的 `/profile`），lucide 图标 + 文字，激活态 `text-primary-600`，`fixed bottom-0` + `pb-[env(safe-area-inset-bottom)]`，仅当路由命中 Tab 时渲染。
- `PageHeader`：粘性顶栏，返回箭头（44px 热区）、标题、右侧插槽，`pt-[max(8px,env(safe-area-inset-top))]`。
- `Toast`：`ToastProvider` + `useToast()`（`show(msg, type?)`），顶部滑入、1.8s 自动消失、`pointer-events-none`、`role="status"`。
- `EmptyState`：图标 + 标题 + 描述 + 可选主按钮。
- `Segmented`：受控分段控件（FontSize、难度等用）。

**验收**
1. 在 `/`、`/banks`、`/wrong`、`/profile` 下 TabBar 高亮正确；二级页不显示 TabBar。
2. Toast 连续调用不重叠、不阻塞点击。
3. 桌面宽度（1280px）外壳居中 480px，无横向滚动；手机 360px 全宽。
4. 长内容滚动时顶栏/底栏固定。

**依赖**：T01（可与 T17 并行）

---

## T19 通用组件 B：弹层与答题视觉件

**涉及文件**：`src/components/Sheet.tsx`、`src/components/Dialog.tsx`、`src/components/ProgressRing.tsx`、`src/components/RichText.tsx`、`src/components/OptionItem.tsx`、`src/components/AnswerSheet.tsx`

**要点**
- `Sheet`：props `{open, title?, onClose, children, footer?}`；遮罩点击关闭、`max-h-[70vh]` 内部滚动、`rounded-t-3xl`、`env(safe-area-inset-bottom)` 底部留白；注册到全局 back 栈（T17 `useBackStack`）。
- `Dialog`：`{open, title, message, confirmText, cancelText, danger?, onConfirm, onCancel}`；SECOND confirm 用于删除题库。
- `ProgressRing`：`{value(0..100), size, stroke, label?}` SVG 圆环。
- `RichText`：`<div className="rich-text" dangerouslySetInnerHTML={{__html: renderForDisplay(text)}}/>`，`text` 为空渲染 `—`。
- `OptionItem`：`{index, html, state:'idle'|'selected'|'correct'|'wrong'|'dim', onClick?, disabled?}`；圆标 A-F + `RichText` 选项内容。
- `AnswerSheet`：`{items, answers, results?, current, onJump, onClose}` → 宫格（4/5 列）：未做灰、做对绿、做错红、当前蓝环、收藏角标；头部显示已答/未答计数（exam 模式显示交卷按钮插槽）。

**验收**
1. Sheet 在 360px 宽无横向溢出，内容长时可滚动，底部按钮不被手势条遮挡。
2. AnswerSheet 100 题宫格滚动流畅；点击跳转回调传对 index。
3. OptionItem 的 5 种状态视觉可区分（色值符合 §11）。
4. `RichText` 对含 `<script>` 的文本不执行。

**依赖**：T12、T17、T18

---

## T20 图表组件：`src/components/charts/`

**涉及文件**：`src/components/charts/LineChart.tsx`、`src/components/charts/BarChart.tsx`、`src/components/charts/chartUtils.ts`

**要点**
- `chartUtils`：`niceMax(v)`、`scaleY(v, max, h)`、`buildPath(points)`、`arcPath(cx,cy,r,start,end)`、`formatTick`。
- `LineChart`：`{data:{label,value}[], height=140, yMax?, color?, showArea?}`；SVG `viewBox` 自适应宽度（不依赖 DOM 测量）；空数据渲染 `null`；点按显示 tooltip（可选，用 title 元素即可）。
- `BarChart`：`{data:{label,value,secondary?}[], horizontal?}`；支持双色（正确率/题量）。
- 均支持 0 值、单点、全 0（不报错，显示基线）。

**验收**
1. 手工/Storybook 式临时页：7 点、30 点数据渲染无溢出、文字不重叠（x 轴标签抽稀：>7 点时只显示首/尾/中间）。
2. 全 0 数据不出现 `NaN` 路径。
3. 不引入任何图表库（`package.json` 无新增依赖）。

**依赖**：T02

---

## T21 路由骨架与全局状态

**涉及文件**：`src/App.tsx`、`src/store/AppContext.tsx`、`src/hooks/useSettings.ts`、`src/hooks/useNow.ts`、`src/hooks/useElapsedTimer.ts`、`src/hooks/useBackStack.ts`

**要点**
- `App.tsx`：`HashRouter` + `Routes` 按 §11 路由表挂载页面（先用占位组件）；`AppBootstrap`：首启 `seedBuiltinBanks()`（显示骨架屏「正在写入内置题库…」）→ 渲染；`ToastProvider` 包裹；`useAppBack()` 注册；`AppShell` 由各页自选（或 Layout route）。
- `AppContext`：`{settings, patchSettings, ready}`（基于 `kv` 的 `useLiveQuery`）；`useSettings()`；字体：`document.documentElement.style.setProperty('--q-font-size', FONT_SIZES[settings.fontSize]+'px')`。
- `useNow(intervalMs)`：返回 `now`（用于倒计时/计时）。
- `useElapsedTimer(active)`：1s tick 累计 `ms`，静置 > 5 分钟（无交互）暂停累计，返回 `{ms, touch()}`；卸载时 `addElapsed(sessionId, ms)`（T09）。
- `useBackStack`：Sheet/Dialog 打开时 push 关闭回调；`useAppBack` 优先弹栈关闭。
- 占位页：每路由一个 `EmptyState`（T18 之后），保证无白屏。

**验收**
1. 直接输入 `#/banks`、`#/quiz/xxx` 均可进入（无 fallback 404）；未知路由重定向 `/`。
2. 首启骨架屏 → 首页；二次启动不显示骨架屏（`useLiveQuery` 立即有数据）。
3. 改 `fontSize` 后 `--q-font-size` 变化并持久化（刷新后保持）。
4. 二级页返回键行为符合 T17 验收 3。

**依赖**：T18、T13、T19

---

## T22 首页 HomePage

**涉及文件**：`src/pages/HomePage.tsx`、`src/components/StatCard.tsx`（可内联）+ 复用组件

**要点**
- `useLiveQuery(() => getGlobalOverview())`：今日答题数、今日正确率（圆环 `ProgressRing`）、累计答题数、累计正确率、今日学习时长（`formatDuration`）。
- 当前学习科目：`settings.activeBankId` → `getBank` → 名称 + 「切换」入口跳 `/banks`。
- 主 CTA「继续练习」：`findResumableSession()` 有 → 跳 `/quiz/:id`；无 → 跳 `/banks`（文案区分「继续练习 / 开始练习」）。次级入口：`/banks` 选题库、`/stats` 统计、`/wrong` 错题。
- 最近学习记录：最近 5 条 active/finished 会话（模式、题库、进度 `index+1/items.length`、时间）→ 点击进入对应会话（finished 的可进 `/exam-result/:id` 或重开）。
- 空状态：无任何题库 → `EmptyState` + 「恢复内置题库 / 新建题库」按钮（直连 `restoreBuiltinBanks`）。
- **同源**：只用 `core/stats.ts`，不自行累加。

**验收**
1. 答 5 题返回首页 → 今日答题数/正确率/累计数立即变化（`useLiveQuery`，无需刷新）。
2. 有效会话存在时点「继续练习」进入原题号（`index` 一致）。
3. 清空数据后首页显示空状态且按钮可用。
4. 60fps 无卡顿（不遍历 2 万行题目）。

**依赖**：T21、T11、T09

---

## T23 题库页与题库详情

**涉及文件**：`src/pages/BanksPage.tsx`、`src/pages/BankDetailPage.tsx`、`src/components/BankCard.tsx`、`src/components/ChapterTree.tsx`、`src/components/TypeStats.tsx`

**要点**
- `BanksPage`：`useLiveQuery(listBanks)` + 每库 `getBankStats`（题数/已做/正确率）→ `BankCard`；顶部右侧「+」→ 弹层（新建 / 导入）；空状态引导。
- `BankCard`：名称、科目标签、`已做/总题数`、正确率条、`builtin` 角标、点击进详情、长按/更多 → 重命名/删除/导出（或详情页操作）。
- `BankDetailPage`（`/bank/:bankId`）：
  - 头部：名称、科目、题数、已做数、正确率、`ProgressRing`；操作行：开始练习（跳 `/practice/:bankId`）、导入追加（`/import?bankId=`）、导出（弹层选 xlsx/csv/json → `exportBank` → `saveBlobToDevice`）、重命名（Dialog，`renameBank`）、删除（`Dialog danger` 二次确认文案含题数 → `deleteBank` → 回 `/banks`）。
  - `ChapterTree`：`buildChapterTree(getQuestions(bankId), bank.chapterOrder)`；可展开折叠；节点显示 `count`；点击 → 跳 `/practice/:bankId?chapter=<key 编码>`（预选章节）。
  - `TypeStats`：`typeCounts` → 各题型题量 + 已做 + 正确率（无数据的题型不展示）；`typeMode==='none'` 时提示「该题库无题型分类」。
- 性能：`getQuestions(bankId)` 仅在本页调用一次并 `useMemo`。

**验收**
1. 4 个内置库卡片题数与 `banks.qcount` 一致；已做数与正确率随答题变化。
2. 章节树层级 ≥3 且父子题量自洽；点父节点进入练习范围含全部子节点（跳转参数在 T24 生效）。
3. 删除 → 二次确认 → 回列表，其他库数据不变（统计不变）。
4. 导出三种格式均成功且文件名有意义。
5. 6000+ 题题库详情打开 < 1s。

**依赖**：T21、T04、T11、T15、T17

---

## T24 刷题设置页 PracticeSetupPage

**涉及文件**：`src/pages/PracticeSetupPage.tsx`、`src/components/ScopeSummaryBar.tsx`

**要点**
- 顶部三个入口（横向三段卡片/按钮内嵌弹层触发）：**题型**、**章节**、**模式**，每项显示当前值摘要；点开 → `Sheet`（T19）。
  - 题型 Sheet：多选（仅展示 `bank.typeCounts` 中有数据的题型 + 「全部题型」）；`typeMode==='none'` 时该入口禁用并提示。
  - 章节 Sheet：`ChapterTree` 多选（父节点选中即含子节点，禁止父子同时选）；「全部章节」。
  - 模式 Sheet：`seq / random / chapter / type / wrong / fav / exam` 列表 + 一行说明（`MODE_DESC`）；`exam` 模式点选后展开配置区（题量 `number`、时长 `min`、题型比例可选「按题库比例」，默认）。`wrong` 模式显示已掌握开关（`includeMastered`，默认关）。
- 顶部/底部：「共 N 题」（`countScope` 实时计算，300ms 防抖无必要——用 `useMemo` 依赖 filter）、「开始练习」/「继续练习」（`findResumableSession` 匹配同一 `signature` 时文案为「继续练习（第 x 题）」）。
- URL 查询参数：`?chapter=<chapterKey>`（来自 T23 或章节跳转）预选章节；`?mode=wrong|fav` 预选模式（来自错题/收藏页）。
- 开始：`createOrResumeSession(...)` → `navigate('/quiz/'+id)`；题量为 0 时按钮禁用 + Toast「当前范围没有题目」。
- 错误处理：`EmptyScopeError` → Toast 中文提示。

**验收**
1. 三入口均可开/关弹层并生效，范围题量与 `buildItemKeys(...).length` 完全一致。
2. 章节 + 题型叠加：题量为交集数（如「呼吸系统疾病」+ A1）。
3. `exam` 配置题量 > 可用题量时提示并自动 clamp。
4. 同范围同模式二次进入显示「继续练习」并复用会话；改一个条件后变为「开始练习」。
5. 从错题页带 `?mode=wrong` 进入时模式已预选且范围为错题。

**依赖**：T21、T07、T09、T10、T19

---

## T25 答题页 QuizPage（核心页）

**涉及文件**：`src/pages/QuizPage.tsx`、`src/components/QuestionCard.tsx`、`src/pages/ReviewPage.tsx`（单题解析复用 `QuestionCard`）

**要点**
- 加载：`session = getSession(id)`；`items` 滑窗取题（当前 ±20，`getQuestionsByKeys`）；`bank` 取名称/科目；不存在 session → Toast + 返回。
- 顶部：返回（保存并退出）、当前章节（`chapter.slice(-1)[0]`）、当前题型徽标（`TYPE_LABEL[type]`）、进度「第 x / y 题」、右侧字体 A-/A+（改 `settings.fontSize`）与收藏星标。
- 中部（`.quiz-body` 用 `--q-font-size`）：
  - `materialKind==='case'` 且有 `materialText` → 顶部材料卡（`RichText`，同 `materialId` 的题共享展示）；
  - `materialKind==='shared'` + `sharedOptions` → 共用选项区（仅展示，不参与点击）；
  - 题干 `RichText`；`options` → `OptionItem`（点击仅选中；单选点选即替换选择，不自动判定——统一按 team-lead 口径：**点选项只选中，点「提交答案」判定**）；
  - `kind==='essay'`：`textarea`（本地草稿存 `session.answers[key].selected`）→「查看参考答案」（展开 `refAnswer`）→ 自评按钮「我答对了 / 我答错了」→ `submitAnswer(selfRated:true)`；
  - 提交后：正确项绿、错选红、展开解析（`explanation` + 正确答案 + 你的答案）；`autoNext` 开启时 1.2s 后自动下一题（`settings.autoNext`，默认关）。
- 底部操作栏（固定 + 安全区）：上一题 / 下一题 / 答题卡（Sheet 内 `AnswerSheet`） / 提交答案（未提交时主按钮，提交后变「下一题」；多选 ≥1 项才可点）。
- 模拟考模式：无提交判定、无解析、无收藏（可保留收藏但禁用更严谨 → **禁用收藏**）；底部为「上一题 / 下一题 / 答题卡」；答题卡提供「交卷」；顶部显示倒计时（`useNow(1000)` + `examRemainingSec`，`< 60s` 变红）；到期 `submitExam` 自动跳 `/exam-result/:id`。
- 计时：`useElapsedTimer` 累计 → 卸载/切后台时 `addElapsed`。
- 末题：练习模式显示「完成本次练习」（`finishSession` → 结果小结 Toast/弹层 + 返回题库详情或首页）；最后一题提交后允许停留看解析。
- 每次切题/提交调用 `setSessionIndex`、`saveSessionAnswer`；浏览器 `visibilitychange` 也保存（防杀进程）。

**验收**
1. 进度数字、题号、状态与 `AnswerSheet` 一致；跳题后已答状态保留。
2. 单选/多选/判断（X）/简答 四类交互均符合设计；多选未选不能提交。
3. 解析 Markdown 渲染（标题/列表/加粗/图片）正常；A3 病例材料在同组各题上方持续展示；B 型共用选项正确绑定。
4. 退出（返回/杀进程）重进：`index` 与已判状态恢复，已判题不可重复提交。
5. 模拟考中看不到对错/解析，倒计时归零后自动交卷并跳成绩页。
6. 字体 5 档切换即时生效；最大档不溢出（360px 宽验证）。

**依赖**：T21、T09、T08、T10、T19、T20（图表不必须）

---

## T26 模拟考成绩页 ExamResultPage

**涉及文件**：`src/pages/ExamResultPage.tsx`、`src/components/TypeAccuracyList.tsx`

**要点**
- 取 `session.result`（不存在：若 status==='finished' 但无 result → 兜底 `computeExamResult`；若仍 active → 提示未交卷并跳 `/quiz/:id`）。
- 顶部：`ProgressRing` 显示得分（`score`/100）、通过文案、`正确 x / 总 y`、正确率、用时。
- 各题型正确率（`TypeAccuracyList`，横向条）。
- 逐题解析列表：题号、对错图标、题干（折叠，默认收起，点开显示选项+答案+解析）；点击 → `/review/:bankId/:qno` 或就地展开（选就地展开更省事，`?open=` 可选）。
- 底部：「错题本（x）」→ `/wrong`、「返回首页」、`exam` 模式的「错题重练」→ `/practice/:bankId?mode=wrong`。

**验收**
1. 60 题对 44 → 得分 73.3（`Math.round(100*44/60*10)/10`）、正确率 73.3%、用时与倒计时一致。
2. 逐题列表对错与实际作答一致（未答显示「未作答」）。
3. 直接访问未完成的 exam 会话 id → 提示并跳答题页，不崩溃。
4. 刷新页面数据仍在（`result` 已持久化）。

**依赖**：T25、T10

---

## T27 错题本 WrongPage

**涉及文件**：`src/pages/WrongPage.tsx`、`src/components/QuestionListItem.tsx`

**要点**
- 题库切换：默认 `settings.activeBankId`；下拉 `Sheet` 含「全部题库」（P1-02，跨库列表显示来源题库徽标）。
- 筛选：章节（弹层，多选/单选均可，默认全部）、题型（仅展示有数据的）、「含已掌握」开关（默认关）。
- 列表（`getProgress` 过滤 `inWrong`）：题干摘要（2 行截断，`RichText` 纯文本化）、正确答案、上次所选（错则红）、错误次数、最近答题时间、章节/题型、来源题库（全部视图）、收藏星标。
- 操作：单条 → 展开详情 / 跳 `/review/:bankId/:qno`；长按或多选模式 → 批量「删除错题」「标记已掌握」「取消已掌握」（P1-09）。
- 顶部 CTA：「错题练习」→ `createOrResumeSession(bankId, 'wrong', {source:'wrong', chapters, types}, ...)` → `/quiz/:id`（全部题库视图下需按库分别创建 → 提示「全部题库请先选择具体题库开始练习」，或取并集仅在本库内练：**采用前者**，避免跨库会话）。
- 空状态：「暂无错题」+ 去练习。

**验收**
1. 答错 3 次同一题 → 列表 1 条、错误次数 3。
2. 标记已掌握 → 默认列表消失；打开「含已掌握」可见且可「取消已掌握」。
3. 删除错题 → 列表减少，`/stats` 错题数同步减少。
4. 筛选章节+题型后列表数与 `progress` 过滤结果一致；错题练习进入的题量与该列表一致。
5. 全部题库视图跨库条目带来源标记。

**依赖**：T21、T08、T11、T24

---

## T28 收藏夹 FavoritesPage

**涉及文件**：`src/pages/FavoritesPage.tsx`（复用 `QuestionListItem`）、`src/pages/ProfilePage.tsx` 中的入口（T31 接线）

**要点**
- 题库切换（同 T27，含全部题库）。
- 列表（`progress.favorite`）：题干摘要、章节/题型、收藏时间；操作「取消收藏」（`toggleFavorite`）、「查看解析」→ `/review/:bankId/:qno`。
- 「收藏练习」→ `createOrResumeSession(bankId,'fav',{source:'fav',...})` → `/quiz/:id`。
- 答题页收藏状态与列表双向同步（`useLiveQuery`）。

**验收**
1. 答题页点收藏 → 收藏夹立刻出现（无刷新）；取消 → 立刻消失。
2. 收藏练习进入题量 = 列表数。
3. 空状态正常。

**依赖**：T27、T08

---

## T29 学习统计 StatsPage

**涉及文件**：`src/pages/StatsPage.tsx`、`src/components/StatItem.tsx`

**要点**
- 顶部：总答题数、累计正确率、已做题目数（去重）、连续学习天数、错题数、收藏数（6 宫格）。
- 范围切换：全部题库 / 指定题库（`Segmented` 或 Sheet）。
- 趋势：近 7 / 30 天切换（`Segmented`）→ `LineChart`（答题数）+ `BarChart`（正确率）或双数据点；数据来自 `getDailyTrend`。
- 维度：章节正确率列表（最弱 Top 10，`getChapterStats` 升序，含已做/总题数，进度条）+ 题型正确率（`getTypeStats`）；点章节 → `/practice/:bankId?chapter=`。
- 空态：无数据时各区块显示 `EmptyState`，不报错。
- 性能：全部计算在 `useLiveQuery` 内，聚合 < 500ms；题目列表只取一次。

**验收**
1. 手工答 N 题后各指标与首页一致（同源断言）。
2. 30 天（含空日补 0）折线图无断裂、无 NaN。
3. 题库切换后各区块数据随库变化。
4. 6000+ 题题库切换 < 500ms。

**依赖**：T21、T11、T20

---

## T30 导入向导 ImportPage

**涉及文件**：`src/pages/ImportPage.tsx`、`src/components/ColumnMappingTable.tsx`、`src/components/ImportPreview.tsx`

**要点**
- 4 步向导（同页分步，可返回）：① 选文件（`pickFile('.xlsx,.xls,.csv,.json')`，也支持拖拽到页面）→ 解析（`parseXlsx/parseCsv/parseJsonAny`，大文件时显示「解析中」并 `setTimeout(0)` 让出主线程）；② 字段映射（表格两列：模板字段 ↔ 推断列，可下拉改；`guessColumnMap` 预填；忽略未用列）；③ 预览（前 20 条有效题卡片渲染 + 统计条：总行数/有效题/错误行/题型分布/章节数 + 问题清单表格：行号/级别/字段/原因，错误可勾选「忽略错误行继续导入」）；④ 目标与确认（新建题库：名称必填 + 科目；或追加：选择题库 + 重复策略「跳过 / 重新编号」；显示预计 added/skipped）。
- `commitImport` → 成功 Toast `新增 N / 跳过 M / 失败 K` → 跳 `/bank/:bankId`；`/import?bankId=xxx` 时跳过第 ④ 步的新建选项（默认追加到该库）。
- 错误处理：解析异常（非 xlsx、空表、缺表头）→ 中文 Toast；JSON 非法 → 提示。
- 不引入 UI 库；步骤指示用简单圆点。

**验收**
1. 模板 xlsx 100 题 → 预览题数 = 入库题数；含换行的题干/选项在预览与答题页完整显示。
2. 缺答案行标红并列出「第 N 行：缺少正确答案」；勾选忽略后导入成功且题量 = 有效行数。
3. 同一文件二次追加 → `新增 0 / 跳过 N`。
4. 追加不改变已有题的已做/错题/收藏数据（`progress` 不动）。
5. 追加后题库详情章节树/题型统计自动更新（`recalcBankCache`）。
6. 1 万行文件解析不冻结 UI（>1s 时出现「解析中」文案）。

**依赖**：T14、T23、T17

---

## T31 我的 / 设置 / 单题回顾

**涉及文件**：`src/pages/ProfilePage.tsx`、`src/pages/SettingsPage.tsx`、`src/pages/ReviewPage.tsx`

**要点**
- `ProfilePage`：分组列表项 —— 题库管理（→`/banks`）、收藏夹（→`/favorites`，显示数量）、学习统计（→`/stats`）、数据备份（导出备份 → `createBackup` + `saveBlobToDevice`；恢复备份 → `pickFile` + `validateBackup` + `Dialog danger` 二次确认 → `restoreBackup('overwrite')`）、恢复内置题库（`restoreBuiltinBanks`，Toast 显示恢复/跳过数）、设置（→`/settings`）、关于（版本号 `1.0.0`、离线说明、题库总数）。
- `SettingsPage`：字体大小（`Segmented` 5 档，即时生效）、交互偏好（`autoNext`、`autoShowExplain` 开关）、数据统计摘要（题量/进度条）、恢复出厂（清空全部数据：二次确认 → 清 7 表 → 重新 seed 内置库）。
- `ReviewPage`（`/review/:bankId/:qno`）：取题 + progress → `QuestionCard` 只读展示（题干/材料/选项/正确答案/你的上次所选/解析/错误次数/收藏状态/入本按钮），底部「收藏/取消」「移出错题」「标记已掌握」「开始练这道题」（可选：跳 `/practice/:bankId`）。

**验收**
1. 备份 → 清空全部数据 → 恢复 → 首页/题库/统计与备份前一致（含错题数与收藏数）。
2. 恢复非法文件 → 中文错误提示，数据不变。
3. 「恢复内置题库」在已删库时恢复成功，未删时提示「已存在，跳过」。
4. 字体/开关切换后重启保持（`kv` 持久化）。
5. `ReviewPage` 从错题/收藏/成绩页跳入均正常；`bankId`/`qno` 不存在 → 空态提示。

**依赖**：T21、T16、T13、T17、T19

---

## T32 Android（Capacitor 6）接入与打包

**涉及文件**：`capacitor.config.ts`、`android/`（`npx cap add android` 生成）、`scripts/build-android.mjs`、`package.json` scripts、`android/app/src/main/res/values/strings.xml`（应用名）、`android/app/src/main/AndroidManifest.xml`（如需）

**要点**
- `capacitor.config.ts`：`appId:'com.medexam.quiz'`、`appName:'医考智练'`、`webDir:'dist'`、`server:{androidScheme:'https'}`、`android:{allowMixedContent:false}`。
- `package.json`：`"android:sync": "vite build && cap sync android"`、`"android:apk": "npm run android:sync && cd android && ./gradlew assembleDebug"`（Windows 用 `gradlew.bat`），`"android:open": "cap open android"`。
- `npx cap add android` → 改 `strings.xml` 的 `app_name`/`title_activity_main` = 医考智练；确认 `minSdkVersion 22+ / targetSdk 34`（Capacitor 6 模板默认即可）；应用图标（可选，用默认图标并记录后续替换）。
- `scripts/build-android.mjs`：前置检查 `node -v`、`java -version`（提示需 JDK 17）、`ANDROID_HOME`，然后顺序执行 `vite build` → `cap sync android` → `gradlew assembleDebug`，最后打印 APK 路径 `android/app/build/outputs/apk/debug/app-debug.apk`。
- `public/qimg/` 随 build 进 `dist/qimg` → `cap sync` 拷入 android assets。
- README 增补「Android 构建前置（JDK17 / Android SDK）/如何安装 APK」。

**验收**
1. `npm run android:apk` 成功产出 `app-debug.apk`。
2. 安装到 Android 设备/模拟器：应用名显示「医考智练」，图标可点，冷启动进入首页（无白屏、无网络错误）。
3. 首启写入 4 个内置题库成功（断网飞机模式验证）；强杀重进数据完整。
4. 返回键、分享导出、安全区（刘海/手势条）表现正常。
5. `android/` 目录不入 `.gitignore` 仅忽略 `android/app/build`、`.gradle`。

**依赖**：T25、T30、T31（功能齐备后接入；也可在 T21 后先跑通空壳，最终验收在全链路之后）

---

## T33 vitest 单元测试补全与 CI 脚本

**涉及文件**：`src/core/__tests__/{chapters,sorter,answer,scope,session,exam,stats,importer,exporter,richText,backup}.test.ts`、`src/core/__tests__/fixtures/*`、`package.json`（`"test":"vitest run"`、`"test:watch":"vitest"`）、`docs/QA-CHECKLIST.md`

**要点**
- 补齐每个 core 模块的用例（各模块至少覆盖 ARCHITECTURE §9 边界表与其验收条款）：题数守恒、唯一性不变量、排序幂等（二次 `sortScopeQuestions` 结果相同）、判分口径、exam 幂等、stats 同源（用同一份 fixture 调 `getGlobalOverview` 与手工汇总比对）、importer 校验分支、backup 校验、richText XSS 样例、CSV 引号/换行、round-trip。
- 无法用 node 环境测的（Dexie 事务）→ 抽纯函数测试，或引入 `fake-indexeddb`（devDependency，注明仅测试用）。
- `docs/QA-CHECKLIST.md`：把 PRD §7 十条 + 本清单各任务验收整理成可勾选人工验收表（含 4 个内置库抽检 5 题的具体步骤、飞机模式测试、模拟考人工核对分数）。

**验收**
1. `npm run test` 全绿，覆盖率 ≥ 60%（`vitest --coverage` 可选，不强制阈值门禁）。
2. 单测总耗时 < 10s。
3. `QA-CHECKLIST.md` 中每一项可执行、可勾选，且有预期结果。

**依赖**：T05—T16

---

## T34 内置题库全量接入与数据验收

**涉及文件**：`src/assets/banks/{waike,neike,quanke,shenjing}.json`（主理人产出，架构侧核对）、`scripts/verify_banks.mjs`、`src/core/seed.ts`（如需兼容 null/字段缺失）、`public/qimg/*`

**要点**
- 校验脚本：读 4 个 JSON → 断言 `format==='medexam-bank'`、`version===1`、`no` 库内唯一、`answer` 合法（字母升序且不越界）、`chapter` 为数组、`kind/type` 合法（**`type` 只能取 `''|A1|A2|A3|A4|B|X|J`，出现 `B1`/`(未分类)` 等即报 error**）、统计输出（题数 / 题型分布 / 章节数 / essay 数 / 缺解析数 / 材料组数 / 图片引用数）。
- 实测基线（`docs/bank_report.json`）：外科学 8000（全未分类，essay 634，71 叶章）／内科学 8678（A1 2965/A2 2218/A3 1324/B1 1460/J 710/未分类 1，essay 710，case 材料 1287，145 叶章）／全科医学概论 1328（A1 498/A2 234/A3 127/B 152/J 317，essay 317，23 叶章）／神经病学 2707（A1 1163/A2 474/A3 413/B 320/J 335/X 2，essay 335，22 叶章）＝合计 20713 题。内科学题数较 PRD「≈8200」为 8678，按实测为准。
- seed 兼容：字段缺失（`kind`/`chapter`/`options`）时用 `normalizeQuestion` 兜底；`no` 冲突时脚本报错（数据侧修）。
- 图片：`public/qimg` 内文件名与 JSON 中 `qimg/...` 引用一一对应，脚本比对缺失列表。
- 首启写入耗时实测（目标 < 6s，否则调整分块大小/提示文案）。

**验收**
1. 校验脚本 0 error；四库题数与实测基线（8000 / 8678 / 1328 / 2707）完全一致。
2. 首启后 4 个库题量与 JSON 一致；抽检 5 题（每库）题干/选项/答案/解析无错位。
3. 图片引用全部可解析，无 404。
4. 首启写入耗时记录在 `ABOUT`/README 中。

**依赖**：T13、T32

---

## T35 端到端 QA 验收（发布前自检）

**涉及文件**：`docs/QA-CHECKLIST.md`（勾选结果记录）、`README.md`（安装/构建/使用说明定稿）、可能的修复补丁

**要点**
- 按 `docs/QA-CHECKLIST.md` 全量过一遍（Web 桌面 1280px + 手机模拟 360px + Android 真机/模拟器）。
- 重点路径：① 首启 seed → 首页指标 → 继续练习；② 题型/章节/模式 7 种组合各跑通 10 题（验证题数守恒、无重复、排序正确）；③ 模拟考 60 题/90 分钟（人工核对分数、自动交卷、成绩页、错题入库）；④ 导入 → 预览 → 校验 → 追加 → 导出 → 再导入；⑤ 错题/收藏/统计联动；⑥ 备份 → 清空 → 恢复；⑦ 飞机模式全流程；⑧ 强杀进程后数据完整；⑨ 字体 5 档；⑩ 删除内置库 → 恢复内置库。
- 记录发现的问题单（编号 / 复现步骤 / 期望 / 实际 / 影响）并修复回归。
- README 定稿：环境要求（Node 20+/JDK 17）、`npm run dev/build/test/android:apk`、题库 JSON 格式与导入模板说明、备份路径说明。

**验收**
1. `QA-CHECKLIST.md` 全部勾选，无未解决 P0 问题。
2. `app-debug.apk` 可安装可运行，10 项重点路径全部通过。
3. README 按文档步骤在干净环境可复现构建。

**依赖**：T32、T33、T34

---

## 任务依赖图

```mermaid
graph TD
  T01 --> T02
  T02 --> T03
  T02 --> T04
  T02 --> T06
  T02 --> T12
  T02 --> T20
  T04 --> T05
  T06 --> T05
  T05 --> T07
  T06 --> T07
  T03 --> T08
  T06 --> T08
  T07 --> T09
  T08 --> T09
  T09 --> T10
  T06 --> T10
  T03 --> T11
  T08 --> T11
  T03 --> T13
  T06 --> T13
  T08 --> T13
  T06 --> T14
  T04 --> T14
  T13 --> T14
  T14 --> T15
  T06 --> T15
  T03 --> T16
  T11 --> T16
  T01 --> T17
  T01 --> T18
  T12 --> T19
  T17 --> T19
  T18 --> T19
  T18 --> T21
  T13 --> T21
  T19 --> T21
  T21 --> T22
  T11 --> T22
  T09 --> T22
  T21 --> T23
  T04 --> T23
  T11 --> T23
  T15 --> T23
  T17 --> T23
  T21 --> T24
  T07 --> T24
  T09 --> T24
  T10 --> T24
  T19 --> T24
  T24 --> T25
  T21 --> T25
  T25 --> T26
  T10 --> T26
  T21 --> T27
  T08 --> T27
  T11 --> T27
  T24 --> T27
  T27 --> T28
  T21 --> T29
  T11 --> T29
  T20 --> T29
  T14 --> T30
  T23 --> T30
  T17 --> T30
  T21 --> T31
  T16 --> T31
  T13 --> T31
  T17 --> T31
  T25 --> T32
  T30 --> T32
  T31 --> T32
  T05 --> T33
  T16 --> T33
  T13 --> T34
  T32 --> T34
  T32 --> T35
  T33 --> T35
  T34 --> T35
```

## 并行建议

- 第一波（可 2-3 人并行）：T01→T02 完成后，`core` 纯函数族（T04/T05/T06/T07/T12/T20 与 T03/T11/T14）可并行；UI 壳（T18/T19）与 `core` 互不阻塞。
- 第二波：页面层 T22/T23/T24/T27/T28/T29 可在 T21 后并行（各自只依赖对应 `core` 模块）。
- 收尾：T32/T34/T35 必须串行（需全功能就绪）。

## 关键数据契约提醒（工程师必读）

1. `Question.key = bankId + '::' + no`；`progress.key` 与 `session.items[]` 同键。
2. `order` 是原始序号（0..N-1），导入追加时从 `bank.qcount` 继续递增，**不可重排**。
3. 分块写入统一 500 条/块；一切跨表写入必须包在 `db.transaction('rw', ...)` 内。
4. 空答案永不算对：`isCorrect('', '') === false`。
5. 排序、统计、判分、导入归一化一律走 `core` 模块，页面内禁止重复实现。
6. 路由统一 `HashRouter`；`vite base: './'`；图片走 `public/qimg`。
