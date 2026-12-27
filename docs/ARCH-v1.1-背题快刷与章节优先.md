# ARCH v1.1 增量设计：背题(recite) / 快刷(quick) / 题库详情章节目录优先

- 输入：`docs/PRD-v1.1-背题快刷与章节优先.md`（v1.1，含 team-lead 补充：章节目录**默认全部折叠**）
- 范围：仅 7 个文件改动（models / PracticeSetupPage / HomePage / QuizPage / QuestionCard / AnswerSheet / BankDetailPage）。
- **不变量**：不改 `src/db/db.ts` schema/版本、不改 `src/core/quiz.ts` 统计口径、不改 `src/core/scope.ts`、`session.ts`、`stats.ts`、`exam.ts`、导入/导出/备份格式、不新增依赖。以下逐条给出结论与证据。
## 1. core 层无需改动（已核对）

| 文件 | 结论 | 核对点 |
|---|---|---|
| `core/scope.ts` | **不改** | L83 `applyModeOrder` 仅 `shuffleFlag \|\| mode==='random'` 才 `shuffle`，其余走 `sortScopeQuestions` → recite/quick 自然按 seq 序（L115 `buildItemKeys` 只有 `mode==='exam'` 特判）；L120 `scopeSignature` 含 `mode` → 与 seq 签名互异，天然"各自继续上次"，`?mode=` 深链由设置页 `isPracticeMode` 决定 |
| `core/session.ts` | **不改** | 无 mode 白名单；`resolveResume` 只看 `status/signature/items`；`elapsedMs` 只写 sessions |
| `core/quiz.ts` | **不改** | `submitAnswer` 的 `mode: PracticeMode` 原样落 `attempts.mode`（全表唯一一处写统计）；recite 之所以"不写统计"= **根本不调用它**（见 §3） |
| `core/stats.ts` / `exam.ts` / `repo.ts` / `db/db.ts` | **不改** | 统计全走 `progress/attempts/daily`，无 mode 过滤；repo 仅 L131/163 特判 `exam`；`sessions` 主键/索引无 mode 枚举约束 → 无 schema 迁移 |
## 2. 模式注册（A-1）

| 文件:行 | 现状 | 改法 |
|---|---|---|
| `types/models.ts:11` | `PracticeMode = 'seq'\|'random'\|'chapter'\|'type'\|'wrong'\|'fav'\|'exam'` | 追加 `'recite' \| 'quick'` |
| `types/models.ts:31/42` `MODE_LABEL` / `MODE_DESC` | 7 键 | 各加 `recite:'背题模式'` / `recite:'直接显示正确答案与解析，快速记忆；不计入答题统计'`，`quick:'快刷模式'` / `quick:'选完立即判分：答对自动下一题，答错停下看解析'` |
| `types/models.ts:53` `MODE_ORDER` | 7 项 | `['seq','random','recite','quick','chapter','type','wrong','fav','exam']` |
| `PracticeSetupPage.tsx:39` `VALID_MODES`（+ L3 注释） | 硬编码 7 项 | **改为派生**：`const VALID_MODES: readonly PracticeMode[] = MODE_ORDER;`（`MODE_ORDER` 已在 L36 import；彻底消除漏改漂移）；`isPracticeMode`（L41-43）用 `(VALID_MODES as readonly string[]).includes(v)`；文件头注释 `?mode=<…>` 补 `recite\|quick` |
| `PracticeSetupPage.tsx:45-53` `MODE_ICONS` | 7 键 | 加 `recite: Eye, quick: Zap`（L8-22 的 lucide import 补 `Eye, Zap`） |
| `HomePage.tsx:70-78` `MODE_SHORT` | 7 键 `Record<PracticeMode,string>` | 加 `recite:'背题'`, `quick:'快刷'`（漏改 TS 直接报错） |

grep 确认 `Record<PracticeMode` 仅 4 处（上表）；`MODE_ORDER.map` 仅 `PracticeSetupPage:765`（模式弹层，自动呈现）；`MODE_LABEL[...]` 用于 `QuizPage:635/528`、`PracticeSetupPage:406/576/634`、`HomePage:254/418` 全部自动生效；`MODE_DESC` 用于 `PracticeSetupPage:565/794` 自动生效。`selectMode`（L309-325）对 recite/quick 不要求章节/题型，无需加分支；L421/432/800 的 `mode==='wrong'||'fav'`、`mode==='exam'` 判断保持不动（recite/quick 不叠加 `source`/`shuffle`、无 exam 配置）。
## 3. QuizPage.tsx（898 行）

**3.1 派生状态（L75-77）**
```
const reciteMode = session?.mode === 'recite';
const quickMode  = session?.mode === 'quick';
const judged = !examMode && !reciteMode && !!ans && ans.correct !== null;   // recite 永不"已判定"
```
`selected`（L77）在 recite 恒为 `''`（不写 answers）。

**3.2 不判分 / 不写库（recite）**
- `handleSelect`（L306）首行加 `if (reciteMode) return;`（双保险，选项本身已被 QuestionCard 设为 `disabled`）。
- 不调用 `saveSessionAnswer` / `submitAnswer` → `answers` 恒为 `{}`；`goTo` 内草稿保存（L232-240）与卸载清理（L210-218）读 `answersRef.current[key]` 为 `undefined` → 天然 no-op（**无需改**，仅需确认）。
- 保留：`setSessionIndex`（L246/L301）、`addElapsed`/`flushElapsed`（写 `sessions.elapsedMs`，不触 `daily`）、`toggleFavorite`（允许）、`setShowInfo`、字号弹层。
- 提交按钮：L685 条件改为 `!examMode && !reciteMode && question.kind === 'choice' && !judged && !(quickMode && !isMulti)`（`isMulti` 在 L593 已算）。
- 底部「下一题/完成」文案 L758：`isLast ? (examMode ? '交卷' : reciteMode ? '完成背题' : '完成练习') : '下一题'`。
- 首屏提示（PRD 3.1）：`<main>`（L665）顶部、QuestionCard 之前加一行 `背题模式：直接显示答案与解析，不计入答题统计`（`rounded-lg bg-primary-50 px-3 py-2 text-[12px] text-primary-700`）。
- 传给 QuestionCard（L668-683）：`recite={reciteMode}`、`submitted={judged}`、`showExplain={reciteMode || settings.autoShowExplain || explainOpen || (quickMode && judged && ans?.correct === false)}`。
- 答题卡：L766-775 `<AnswerSheet ... recite={reciteMode} />`。

**3.3 quick 即时判分（单选/判断）**
- 抽取 `const submitChoice = async (sel: string): Promise<void>`：即现 `handleSubmit`（L328-369）主体，入参 `sel`，入口守卫 `if (!session || !question || judged || examMode || !sel) return; if (submitLockRef.current) return;`；**同步**写 `answersRef.current = nextAnswers`（现有代码只 `setAnswers`，防同 tick 二次点击）；`finally` 释放锁与 `submitBusy`。
- `handleSubmit`（L328）瘦身为：读 `sel`，空则 `show('请先选择答案','error')`，否则 `await submitChoice(sel)`。
- `handleSelect` 在 toggle 之前插入：
  `if (quickMode && !multi) { void submitChoice(letter); return; }`；并在函数首部加同步去重 `const already = answersRef.current[key]; if (already && already.correct !== null) return;`（判过不可改答案）。
- X 型多选（`question.type==='X' || isMultiAnswer(answer)`）、`kind==='essay'`：`!multi` 为假 → 仍走原「选中→提交答案」路径，`submitAnswer` 完全同源。

**3.4 可取消自动跳转（L59-67 附近新增 refs/函数）**
```
const autoNextTimerRef = useRef<number | null>(null);
const clearAutoNext = useCallback(() => { if (autoNextTimerRef.current != null) { window.clearTimeout(autoNextTimerRef.current); autoNextTimerRef.current = null; } }, []);
const scheduleAutoNext = useCallback((delay: number, fromIndex: number, toFinish = false) => {
  clearAutoNext();
  autoNextTimerRef.current = window.setTimeout(() => {
    autoNextTimerRef.current = null;
    if (indexRef.current !== fromIndex) return;              // 防连点/越界/幽灵跳转
    if (toFinish) { setFinishOpen(true); return; }
    goTo(indexRef.current + 1);
  }, delay);
}, [clearAutoNext, goTo]);   // 必须声明在 goTo(L227) 之后
```
- 触发（`submitChoice` 成功分支，替换 L358-362）：
  `if (quickMode) { if (correct) { const last = indexRef.current >= session.items.length - 1; scheduleAutoNext(600, indexRef.current, last); } }`
  `else if (settings.autoNext && indexRef.current < session.items.length - 1) scheduleAutoNext(1100, indexRef.current);`
- `handleSelfRate`（L405）：同样替换 L434-438 —— quick 且 `ok===true` → `scheduleAutoNext(600, indexRef.current, isLast)`；quick 且 `ok===false` → 不排程；非 quick 保持 `settings.autoNext` 1100ms 原行为。
- `handleNext`（L488）首行 `clearAutoNext()`；`goTo`（L227）首行 `clearAutoNext()`；`handleBack`（L299）、`finishAndGo`（L475）、`handleExamSubmit`、卸载清理（L208-220）各加 `clearAutoNext()`；再加两条 effect：`useEffect(() => { if (sheet !== 'none' || showInfo) clearAutoNext(); }, [sheet, showInfo, clearAutoNext])`（覆盖答题卡/字号弹层打开）与 `useEffect(() => clearAutoNext, [clearAutoNext])`（卸载兜底）。
- 末题语义：quick 末题**答对** → 600ms 后 `setFinishOpen(true)`（不越界）；**答错** → 不排程，停在本题，由用户点底部「完成练习」（L490-493 已有 `isLast → setFinishOpen(true)`）。`handleNext` 先 `clearAutoNext()` 再分支 → 不会与定时器双开弹层。
- 答对提示条（PRD 4.2）：QuestionCard 之后（L684 前）插入
  `{quickMode && judged && ans?.correct === true ? <p className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-center text-[12px] text-green-700">{isLast ? '回答正确，即将结束本次练习…' : '回答正确，即将进入下一题…'}</p> : null}`；答错不显示任何倒计时文案（PRD 4.3）。
- `settings.autoShowExplain` 默认 `true`（`models.ts:81`），仍按 §3.2 显式兜底 quick 答错必展开解析（防用户关掉开关）。
- exam 分支（`examMode`）所有新增条件均不命中 → 零回归。

**3.5 结论文案（完成弹层 L817-869 / finished 页 L523-572）**
- `finishOpen` Sheet：加 `reciteMode ?` 分支，仅显示「本次背题 N 题 · 浏览至第 {index+1} / N 题」+ 三按钮（返回题库详情 → `finishAndGo('/bank/'+bankId)`；返回首页 → `finishAndGo('/')`；继续背题 → `setFinishOpen(false)`）。**不渲染** `summary.accuracy/correct/wrong`（recite 恒为 0，必须绕开）。
- 选择 `finishAndGo` 对 recite **照常 `finishSession`**（只改 `sessions.status`，属 PRD 3.5 允许范围；且避免「继续练习」指向已背完的会话）；因此 `loadState==='finished'` 分支（L523）需加 `session.mode==='recite'` 子分支：显示「本次背题 N 题」+ 返回题库详情/返回首页，不显示正确率与答对数。
- quick 完成弹层复用现有普通分支（统计真实，正确率/答对/答错有效）。
## 4. QuestionCard.tsx（322 行）

- `QuestionCardProps`（L13-35）新增 `recite?: boolean`；解构默认 `recite = false`（L119 附近）。
- L126-130：`const judged = review || submitted || recite;` / `const explains = review || recite ? true : submitted && showExplain;` / `notAnswered` 保持不变但**仅在 `!recite` 的结果条里使用**。
- 结果条分支必须显式隔离（避免「尚未作答/回答正确/回答错误」）：
  - 选择题块 L273-319：内层结果条（L275-305）外包 `{!recite ? (…) : null}`；其后新增 `{recite ? <div className="mt-3 rounded-xl border border-green-200 bg-green-50 px-3 py-2.5 text-[14px] text-green-700">正确答案：<span className="font-semibold">{answerLetters || '—'}</span></div> : null}`（X 型多选输出全部字母如 `ABD`，无对错字样）。
  - 简答块 L233-271：结果条（L235-259）同样加 `!recite` 门；`EssayReferenceCard`（L268）与 `ExplanationCard`（L269, 受 `explains` 控制）保留 → recite 简答即「参考答案卡 + 解析卡」，无结果条。
  - 原 `review && selected …`（L260）在 recite 时 `selected===''` 不渲染，无需改。
- 选项区（L174-186）：`optionState`（L132-140）在 `judged` 下对 `answerLetters` 返回 `'correct'`（X 型多选**全部正确项同时绿**），`selectedLetters=''` 不会出现 `'wrong'`；`canClickOption`（L142）因 `judged=true` 为 false → `OptionItem disabled`（`OptionItem.tsx` L56 `Interactive=false` → `disabled` 按钮，无 hover/active）→ 不可点选、无选中态。
- 简答输入块（L190-231）条件 `isEssay && !judged && interactive` 在 recite 下为 false → textarea /「查看参考答案」/自评按钮全部隐藏（无需加判断）。
- 解析卡默认展开：`explains` 已含 `recite` → 渲染 `ExplanationCard`，`emptyText="暂无解析"` 兜底；`onExpandExplain` 折叠按钮不出现。
- 材料卡/共用选项/图片走原 `MaterialCard`，不动。`review/submitted` 用法（ReviewPage/ExamResultPage）默认 `recite=false` → 零影响。
## 5. AnswerSheet.tsx（120 行）

- `AnswerSheetProps`（L6-13）加 `recite?: boolean`；解构默认 `false`。
- 统计行（L35-61）：最前面插入 `recite ? <span>共 {total} 题 · 背题模式不计入统计</span> : (原有 exam / 普通两分支)`（不出现「已答/正确/错误/未做」）。
- 题号色（L67-75）：`if (recite) cls = 'border-slate-200 bg-slate-50 text-slate-600';` 置于最前，`else if (exam) …` 原样；`isCurrent` 的 `ring-2 ring-primary-500`（L81-83）保留 → 仅当前题高亮，全中性、无红绿。
- 图例（L91-117）：`recite` 时只渲染「当前题」一项（去掉未做/已答/正确/错误）。`onJump` 不变（点题号跳题，`QuizPage` L771-774）。
## 6. 落库对照（实现自检）

| 动作 | recite | quick |
|---|---|---|
| `sessions.index` / `updatedAt` / `elapsedMs` | 写 | 写 |
| `sessions.answers[key]` | **不写**（`handleSelect` 直接 return；草稿保存读不到→no-op） | 写（`saveSessionAnswer`，判定后 `correct` 非 null，草稿分支不再触发） |
| `progress` / `attempts` / `daily` | **不写**（不调 `submitAnswer`） | 写一次/次（`mode:'quick'`，`submitLockRef` + `answersRef` 同步去重防连点） |
| 错题本 `inWrong` | 不变 | 沿用 `applySubmit`（错→+1 次、可回炉；对不清错题） |
| `favorite` | 可写 | 可写 |
## 7. 变更 B：BankDetailPage.tsx（396 行）章节目录优先 + 默认折叠

**7.1 新的 JSX 顺序**（`loading` L149、`notFound` L151 分支不动）
1. `PageHeader`（L128-147，右上重命名图标不变）。
2. **紧凑概览条**（新增，`<section className="rounded-xl border border-slate-100 bg-white px-3 py-2.5 shadow-card text-[12px] text-slate-500">`）：`已完成 {Math.round(progressPct)}% · 已做 {done} / {total} 题 · 正确率 {stats && stats.attempts>0 ? formatPercent(stats.accuracy) : '—'}`（不可点击、高 ≤72px；`stats` 可能为 undefined，用可选链）。
3. **章节目录**（原 L292-307 整块上移）：标题行「章节目录 / 点击章节开始该章节练习」+ 白卡。
   - `tree.length === 0`（空题库）→ 用 `EmptyState`（已在 L25 import）或等价白卡：「该题库暂无题目，导入题目后会自动生成章节目录」+ 按钮「去导入题目」→ `navigate('/import?bankId='+encodeURIComponent(bankId))`。**不允许**把空数组直接丢给 `ChapterTree`（L60-62 只返回一行灰字「暂无章节」，无按钮）。
   - 否则 `<ChapterTree nodes={tree} onSelect={(node) => goChapter(node.key)} statMap={statMap} showStats defaultExpandDepth={0} />` —— **`defaultExpandDepth={0}`**（原 L304 是 `1`）。
4. **完整概览与操作卡**（原 L168-268 整块，内容/按钮/弹层引用一行不改）。
5. **题型分类**（原 L270-290 整块，含 `typeMode==='none'` 提示与 partial 提示）。
6. 底部统计（原 L309-311）。

**7.2 `ChapterTree` prop 语义核对（`components/ChapterTree.tsx`，**无需改动**）**
- L64-68 `isExpanded(node, depth) = depth < defaultExpandDepth` → `defaultExpandDepth={0}` 时 `0 < 0` 为 false → **所有节点默认折叠**（只显示顶层章节名，如内科学「呼吸系统疾病」；子章节「支气管哮喘」初始不可见）。已核对与 team-lead 要求一致，非「0=全部展开」。
- L95-106 箭头按钮独立：`onClick` 内 `e.stopPropagation()` → 只切换 `override[node.key]`，展开/收起不受 `defaultExpandDepth` 影响；L112-117 行按钮 `handleRow` → 非 selectable 时调 `onSelect(node)` → `goChapter`。即**点箭头展开、点章节名进入练习**，语义保持。
- L147-149 子节点容器仅在 `expanded` 时渲染（所以折叠时不渲染 DOM，也满足"首屏不出现子章节条目"）。
- 说明：`PracticeSetupPage` 的章节多选树（L749）保持 `defaultExpandDepth={1}` 不动（仅题库详情页改 0）。

**7.3 实现手法（最小 diff）**：不动任何 state / handler / 弹层（`exportOpen` L51、`renameOpen`、`deleteOpen`、`handleExport/rename/delete` 全保留）；只在 return 内调整 `<section>` 顺序并新增紧凑条与空态分支。如需更小 diff，可把四块 JSX 抽成组件内局部变量 `const overviewCard = (…); const chapterSection = (…); const typeSection = (…);` 后按新序 `{compactBar}{chapterSection}{overviewCard}{typeSection}` 渲染（`bank` 在该分支已非空，`bank!`/`bank` 收窄不变）。`useMemo`（`tree` L57、`statMap` L61、`typeMode` L66）不动。
## 8. 实现顺序

1. `types/models.ts`（类型+常量）→ 立刻 `npx tsc --noEmit`，编译器会列出 `MODE_ICONS`/`MODE_SHORT` 两处漏改。
2. `PracticeSetupPage.tsx`（`VALID_MODES` 派生 + 图标 + 注释）。
3. `HomePage.tsx`（`MODE_SHORT`）→ 再 `tsc --noEmit` 应回绿。
4. `QuestionCard.tsx`（`recite` prop + 结果条隔离）→ `AnswerSheet.tsx`（`recite`）。
5. `QuizPage.tsx`（§3：派生状态 → `clearAutoNext/scheduleAutoNext` → `submitChoice` 抽取 → `handleSelect/handleSubmit/handleSelfRate/handleNext` → 提示条/文案/弹层分支）。
6. `BankDetailPage.tsx`（§7 重排 + 紧凑条 + 空态 + `defaultExpandDepth={0}`）。
7. 单测 → `npm run build` → 手工/E2E 核对 → 截图基线更新。
## 9. 单测、E2E 与风险

**新增/修改单测（`src/core/__tests__/`，无需 DOM）**
- `scope.test.ts`：新增 `buildItemKeys(all, {}, 'recite')` 与 `buildItemKeys(all, {}, 'seq')` **逐项相等**；`'quick'` 同；`buildItemKeys(all, {chapters:[…]}, 'recite')` 与 `'seq'` 同；`scopeSignature(b,'recite',{}) !== scopeSignature(b,'seq',{})`、`!== 'quick'`。
- `dbFlow.test.ts`：`submitAnswer({mode:'quick'})` 写入 `attempts.mode==='quick'` 且 progress/daily 与 `'seq'` 同口径；模拟"recite 不写" → 断言只 `setSessionIndex`/`addElapsed` 后 `attempts/progress/daily` 行数与值不变、`session.answers` 为 `{}`、`session.index` 已改。
- 常量断言（加在 `scope.test.ts` 或新 `models.test.ts`）：`MODE_ORDER` 长度 9 且 `indexOf('recite')===2`/`'quick'===3`/`'chapter'===4`；`TYPE_ORDER` 7 项不变；`MODE_LABEL/MODE_DESC` 键数 === `MODE_ORDER` 长度；其余未改模块既有断言应原样通过（`backup.test.ts:68` 的 `{mode:'seq'}`、`dbFlow` 各 `'seq'/'random'/'exam'` 用例不受影响）。

**E2E（`e2e/` Playwright 脚本）**
- 需重跑并改醒：`qa_10_bankadmin.cjs` / `qa_03_groups_images.cjs` / `qa_12_persist_layout.cjs`（题库详情元素顺序/首屏高度变了）；`qa_02_quiz.cjs`、`qa_04_sheet_persist.cjs`（答题页结构应无变化，作回归）。截图基线 `04-bank-detail.png`、`05-neike-top.png`、`qa-a02/a04/...` 视觉会变，需重拍，**但不能用截图断言替代语义断言**。
- 新增脚本建议：`qa_14_recite.cjs`（内置库进入 recite：断言出现「正确答案：」文本、不存在「尚未作答」「回答正确」「回答错误」、无「提交答案」按钮；点选项后无选中态；读 IndexedDB `attempts/progress/daily` 前后快照相等 + `sessions.index` 递增；答题卡宫格无 `bg-green-50`/`bg-red-50`；末题「完成背题」弹层不含「正确率」）；`qa_15_quick.cjs`（单选点选即判：0.6s 后题号 +1；答错 2s 后仍停留且出现解析与结果条 + 错题本 +1；末题答对 0.6s 出完成弹层；0.6s 内点「下一题」/答题卡跳题/返回 → 无连跳越界；X 型仍显「提交答案」；`attempts` 恰 +1）；`qa_16_bankdetail_order.cjs`（390×844 `scrollY=0` 时「章节目录」标题与「呼吸系统疾病」在视口内；**断言子章节「支气管哮喘」初始不可见**，点箭头后可见；点章节名跳 `#/practice/<id>?chapter=…`；空题库出现「去导入题目」且可跳转；顺带探测 PageHeader 是否加「练习」快捷入口）。

**风险清单**
1. `QuizPage` 现有 `settings.autoNext`（L358/L434）定时器无句柄——本次一并收编进 `autoNextTimerRef`；非 quick 行为不变（1100ms、条件 `index < len-1`）。若时间紧，可只对新增的 quick 定时器用 ref，**但必须**至少保证 `goTo/handleBack/handleNext/卸载/答题卡` 清掉 quick 定时器。
2. `setAnswers` 异步导致 `answersRef.current` 滞后：`submitChoice` 必须同步写 `answersRef.current`，否则同 tick 连点会二次 `submitAnswer`（`attempts` 双写）。
3. recite 不能调用 `finishSession` 之外的任何写入；`finishAndGo` 保留 `finishSession` 但必须走 §3.5 的 recite 文案分支，否则弹层/完成页出现「正确率 0%」。
4. `AnswerSheet` 非 exam 分支默认会展示「已答 0 · 未做 N」——忘了加 `recite` 分支会直接违反 PRD 3.3。
5. `QuestionCard` 的 `judged && correct===null → 尚未作答`：只加 `recite` 到 `judged` 而不隔离结果条会渲染「尚未作答/可对照参考答案自我评估」，必须显式分支（PRD 9.1）。
6. `BankDetailPage` 重排后首屏不再有「顺序练习/随机练习」按钮（PRD 9.6 已认可）；若主理人要求保留，可在 `PageHeader` 右侧并排加「练习」图标按钮（`right` slot 现只放重命名），不改变「章节目录首屏可见」断言。空题库：`ChapterTree` 自身空态只有一行灰字（L60-62），必须由 `BankDetailPage` 提供带「去导入题目」按钮的空态卡，否则 PRD 6.2 不达标。
8. `HomePage` 最近记录（L407-418）对 recite/quick 会话会显示 `背题/快刷` + 进度/状态，属预期；`finished` 的 recite 会话不进 `getLatestResumable`（active 才进），"继续练习"仍取最近 active。
9. 模式数变化：任何写死「7 种模式」的文案/测试（`docs/*` 说明性文字、E2E 若按 nth-child 取模式项）需排查；`PracticeSetupPage:765` 用 `MODE_ORDER.map` 无索引假设。

**对 PRD 的澄清/反对意见（1 条记录在案）**
- PRD §3.5 允许 `sessions` 变化（含 `status` 变 `finished`、`elapsedMs` 增长），但 §3.4 又写「退出再进（继续上次/刷新）回到原题号」。二者在"点完成背题之后"冲突：建议按本文实现——**进行中**（未点完成背题）退出必回原题号（`status` 仍 active）；**点了「完成背题」并离开**则 `finishSession`（status=finished），从最近记录进入看到「本次背题 N 题」完成页，不再回到背题界面。若产品坚持完成后仍可回到原题号，则 recite 的 `finishAndGo` 不调 `finishSession`（改 1 行），代价是"继续练习"会一直指向该 recite 会话。
- 简答在 quick 下：**采纳 PRD 首选方案**（自评"我答对了"→ 600ms 自动下一题/末题弹完成；"我答错了"→ 停留），成本仅 `handleSelfRate` 内 3 行，复用 `scheduleAutoNext`，无需降级。
