# ARCH v1.7（增量）：答题体验增强（题型域计数 / 滑动切题 / 只看错题导航 / 错题重练）+ 页面状态记忆与全局滚动恢复

> 依据：team-lead 下发的 v1.7 需求 7 条 + 版本号 v1.3，以及随后产出的 `docs/PRD-v1.7-答题体验增强与页面状态记忆.md`（已逐条对齐；**6 处差异与裁决见 §0.2**，实现以 §0.2 为准）。
> **只做设计，不改任何源码/其它文档。**
> 不动：**DB schema（仍 version 2、8 张表）/ 不新增表与字段 / 备份与自动备份格式 / `BACKUP_TABLES` / `SEED_VERSION` / 不新增第三方依赖 / `core/session.ts` / `core/scope.ts` / `core/chapters.ts` / `core/exam.ts` / `core/redo.ts` / `core/stats.ts` / `core/backup.ts` / `core/autobackup.ts` / `db/*` / `e2e/`**。
> 裁决编号用 **C1…C20**（C19 = 记忆清空钩子落在 core，C20 = 版本双轨与 PRD 对齐）。内部需求迭代号 = **v1.7**；对外版本号本轮改为 **v1.3**（`APP_VERSION='v1.3'` / `package.json 1.3.0` / `versionCode 3` / `versionName "1.3"`），两者不是同一序列（见 `types/models.ts:79-84` 既有注释）。
> `localStorage` 只用 4 个键：`medexam.ui.practice.<bankId>` / `medexam.ui.bankDetail.<bankId>` / `medexam.ui.wrong` / `medexam.ui.scroll`（PRD E0 命名，QA 直接读写）。

---

## 0. 前置事实核对（先读代码，避免设计悬空）

| # | 事实 | 证据 |
|---|---|---|
| F1 | 题型弹层三处计数都吃**整库**：①「全部题型」副标题用 `bank?.qcount`（L792）、②`typeOptions` 来自 `bank.typeCounts`（L216-227）、③`examTypeOptions`（L275）与 `defaultTypeRatios(bank.typeCounts)`（L591）也吃同一份 `typeOptions`。 | `pages/PracticeSetupPage.tsx:216-227,275,591,792,812` |
| F2 | `questions` 已在设置页整库加载（`getQuestions(bankId)` L172），一次 `useMemo` 全量遍历成本与既有 `buildChapterTree`（L214）同量级；设置页 `tree` 就是用 `questions` 算的。 | `pages/PracticeSetupPage.tsx:172,214` |
| F3 | QuizPage 的「下一题」是 `goTo(index + 1)`、「上一题」是 `goTo(index - 1)`，与 `onlyWrong` 完全无关（onlyWrong 只影响 `AnswerSheet` 的宫格列表）。 | `pages/QuizPage.tsx:670-679,986-1022` |
| F4 | `AnswerSheet` 只收一份 `answers`（v1.6 起传入的是**合并口径** `mergedAnswers`），「只看错题」= `sheetRows(items, mergedAnswers, true)` = `answers[k].correct === false`。`countWrong` / `sheetRows` 是纯函数。 | `components/AnswerSheet.tsx:61-106`、`core/sheetView.ts:15-45`、`pages/QuizPage.tsx:155-158` |
| F5 | `mergedAnswers` 有**性能门控**：只在 `sheet === 'sheet'` 时构建，关闭答题卡后是 `EMPTY_ANSWERS`。→ 底部按钮/滑动需要的「错题下标集合」**不能**直接用 `mergedAnswers`（答题卡关着时它是空的）。 | `pages/QuizPage.tsx:155-158` |
| F6 | 逐题 `answerCellOf(key, answers[key], progressMap.get(key), mergeGlobal)` 与 `buildMergedAnswers` 逐题**同构**（v1.6 有单测固化），因此可以**不建大字典**、直接从 `answerCellOf` 派生错题下标集合。 | `core/answerView.ts:75-153`、`core/__tests__/answerView.test.ts`（同构性用例） |
| F7 | `QuestionCard` 的「是否展示对错/锁定选项」由**单一** `submitted`（内部 `judged = review \|\| submitted \|\| recite`）驱动：`submitted=false` ⇒ 选项可点、无「回答错误」面板；`submitted=true` ⇒ 选项锁定 + 结果条 + 解析。**无法**同时「可作答」与「展示原错题结论」。 | `components/QuestionCard.tsx:130-148,281-333` |
| F8 | 答题页所有写库路径只有 4 条：`saveSessionAnswer`（提交/草稿 400ms 防抖/离开兜底）、`submitAnswer`（progress/attempts/daily）、`setSessionIndex`（goTo/handleBack）、`setSessionMode`（切换模式）。重练只要**不碰**这 4 条即可保证零写入。 | `pages/QuizPage.tsx:296,312,336,344,430,458,526,557,583,633` |
| F9 | `ChapterTree` 的 `node.count` 语义已是**含子孙题数**（`ensureLeaf` 沿路径每级 `count++`，叶子再 `directCount++`），非 `showStats` 时右列渲染 `node.count` 灰底徽标 → 错题本章节树无需另算 nodeCount map。 | `core/chapters.ts:87-129`、`components/ChapterTree.tsx:322-328` |
| F10 | `WrongPage` 的章节筛选当前是**平铺完整路径 key 列表**（`chapterOptions`），`toggleChapter` 是朴素 toggle（不做祖先吸收）。 | `pages/WrongPage.tsx:113-122,165-167,601-626` |
| F11 | `BankDetailPage` 的 `ChapterTree` 传 `defaultExpandDepth={0}` **且不传 `focusKeys`**（v1.6 C10 刻意保 `qa_16` B2-1 默认全折叠）。 | `pages/BankDetailPage.tsx:293-299` |
| F12 | e2e 断言 `onlyWrong` 开启时「上一题/下一题仍按全部题目遍历」：`qa_21` 的 **V14W-4.2 / V14W-4.3 / V14W-5.2**（本轮需求 3 正是要改这条语义）→ 必须由 QA 更新。 | `e2e/qa_21_wrong_filter.cjs:336-343,353` |
| F13 | e2e 用**同一个 profile 连续跑**，且 `resetOriginData` 会 `localStorage.clear()`（脚本级）。但**脚本内部**不会清 → 页面记忆会在脚本内跨步骤生效。已核实 5 处：`qa_25` V16B-3.2、`qa_20` V14S-5.9、`qa_26` S4/S5、`qa_23` S11（见 §13.1）。 | `e2e/qa_18_lib.cjs:35-50`、`e2e/qa_25_v16_chapter_focus.cjs:333,385-393`、`qa_20_shared_progress.cjs:512-522`、`qa_26_v16_recent_label.cjs:183,228,272,307` |
| F14 | `qa_lib.go` 是 `page.goto(BASE + '/#/hash')`：同文档 hash 变化 → react-router 视为 **POP** 且 `location.key` 是**新 key**（浏览器 history.state 为空）。这条决定了本设计的滚动恢复用 `location.key` 做键即可天然区分「回退（老 key）」与「重新进入（新 key）」。 | `e2e/qa_lib.cjs:71-75` |
| F15 | 版本号单一来源是 `APP_VERSION`；`ProfilePage` 三处展示都走常量（无硬编码）。`version.test.ts` 守护 `APP_VERSION` / `package.json` / `ProfilePage` 三件事。 | `types/models.ts:84`、`pages/ProfilePage.tsx:221,363,368`、`core/__tests__/version.test.ts:9-27` |
| F16 | 现有严格约束：`ChapterTree` **行按钮不得加 `aria-label`**、章节名 span 保留 `truncate` + `leading-snug`、右列不得含 `truncate`/`leading-snug`（v1.5 B5，`qa_16` 依赖）。 | `components/ChapterTree.tsx:12-17` |

---

## 0.1 裁决清单（全部单一方案，无开放选项）

| 编号 | 裁决 |
|---|---|
| **C1** | **题型弹层计数按「所选章节」范围**，忽略已选题型：新增纯函数 `scopeTypeCounts(questions, chapters?)`（计数核心，PRD §5.2 命名）+ `typeScopeOptions(questions, chapters, bankTypeCounts?)`（展示层：排序 + 整库非零题型列表），见 §1。`chapters` 空 ⇒ 全部计数 = 整库（「全部题型」数字仍回退 `bank.qcount`，与 v1.6 文案逐字相同）。`chapters` 非空 ⇒ 各题型项 `count` = 该章节范围内题数，「全部题型」= 该章节总题数。**题型列表仍来自整库非零题型**（章节内 0 题的项保留并显示 `0 题`）；排序 `TYPE_ORDER → ''`，未知码排最后。计数**只读 `types`、绝不改写/清除已选题型**（PRD A2 / 验收 63）。恒等关系（单测守护）：`Σ options.count === total`，未选章节时 `total === bank.qcount`。
| **C2** | **模拟考口径不动**：保留原 `typeOptions`（整库，`bank.typeCounts`）给 `examTypeOptions` / `defaultTypeRatios` / 权重列表；新增 `scopedTypeOptions` **只服务题型弹层**。 |
| **C3** | **滑动切题**：`resolveSwipe(dx, dy, opts?)` 纯函数，阈值 `|dx| >= 60` **且** `|dx| >= 1.5 * |dy|`；`dx < 0` → `'next'`（左滑下一题），`dx > 0` → `'prev'`，其余 `'none'`。非有限数/多指 → `'none'`。手势容器 = QuizPage 的 `<main data-swipe-area="1" data-swipe-root="1">`（**PRD FR-B 用 `data-swipe-area`，主理人提示用 `data-swipe-root`，两个属性同时输出**，任一选择器都命中；**不**绑在 Sheet/底部栏/header）。监听：`touchstart` / `touchmove` 走 React 合成事件（被动，**不** `preventDefault`）；`touchend` 命中阈值时在**原生** `touchend` 上 `preventDefault()` **一次**并置 `swipeSuppressUntilRef.current = Date.now() + 300`（`SWIPE_SUPPRESS_MS`）抑制误触，见 §2.4。不循环，边界无动作。 |
| **C4** | 滑动与底部按钮**共用同一对目标函数** `nextTarget/prevTarget(items, wrongIdx, from, onlyWrong)`（见 C5），因此「滑动 / 按钮 / 跳题 / 快刷自动跳转 / 重练跳转」的目标与回顶行为天然一致。 |
| **C5** | **只看错题导航**：`onlyWrong === true` 时「下一题 = 当前下标之后第一个错题下标」「上一题 = 当前下标之前最后一个错题下标」，**不循环**；无目标 ⇒ 按钮 `disabled` **且** `handleNext` 直接 `return`（**不进入**完成总结/交卷分支）；当前题不在错题集合时无特殊处理（就是「大于 / 小于当前下标」）。错题集合 = 合并口径 `correct === false` 的原始下标升序数组 `wrongIdx`，与 `sheetRows(items, mergedAnswers, true)` **完全同源**（用 `answerCellOf` 逐题派生，不建大字典，见 F5/F6）。`onlyWrong === false` 时恢复全量 ±1（行为与 v1.6 逐帧一致）。 |
| **C6** | **底部按钮文案仍基于全量 `isLast`**（`下一题 / 完成练习 / 完成背题 / 交卷` 一字不改）；`onlyWrong` 末位错题时可能是「完成练习」但 `disabled`（退出只看错题即可完成）。这条是主理人裁决，写死。 |
| **C7** | `onlyWrong === true` 时**所有「前进」自动跳转**（快刷 600ms 答对 / 设置 `autoNext` 1100ms）目标也走 `nextInList(wrongIdx, from)`；其后无错题 ⇒ **不弹完成总结**（`scheduleAutoNext(..., 'none')`）。`onlyWrong === false` 时**逐字保留** v1.6 语义（快刷 = `nextOpenIndex` 下一道未做；`autoNext` = `from + 1`；无目标弹完成总结）。**600/1100ms 两个延时数值不变。** |
| **C8** | **错题重练只在内存**：新增页面态 `retryOn: boolean` + `retryAnswers: Record<QKey, SessionAnswer>`。重练交互内**禁止**任何 `saveSessionAnswer` / `submitAnswer` / `recordAttempt` / `updateProgress` / `daily` 写入；`answers` state 与 `session.answers` **保持原样**（重练不写 `answers`，也不写 `answersRef`）。允许且不可避免的唯一写库是导航产生的 `setSessionIndex`（`goTo` 原有行为；主理人已确认可接受 —— QA 只比对「作答字段」，`sessions.index` 允许随导航变化）。 |
| **C9** | **重练态有效答案**：`retryActive = retryOn && onlyWrong && !examMode && !reciteMode`；`retryCell = retryCellOf(key, retryAnswers[key])`；重练态下页面 `cell = retryCell`（**屏蔽** `baseCell`），`judged` 只由 `retryCell.correct !== null` 决定。⇒ 未重练的错题显示为**未作答可作答**（选项可点 / 可提交 / 可自评），已重练的错题展示重练结果与解析并锁定。 |
| **C10** | 「原保存的错题结论可见」用**独立提示行**实现（`[data-retry-original]`），**不改** `QuestionCard`（F7：单 `judged` 驱动；改它会影响 `ReviewPage` / `ExamResultPage` / `qa_02` / `qa_24`）。重练态下 v1.6 历史提示行 `[data-answer-source="history"]` **隐藏**（被重练提示条 + 原记录行覆盖）。 |
| **C11** | 重练入口：仅 `onlyWrong && !examMode && !reciteMode && wrongCount > 0` 时在 `AnswerSheet` **筛选行内**渲染 `[data-action="retry-wrong"]`（文案固定「错题重练」，`type="button"`，`aria-pressed`，激活态 `bg-primary-600 + 白字`，未激活白底描边，`h-7` 与 chip 同高）。**位置写死：必须是筛选行 `div` 的最后一个子节点（在右侧小字 `span` 之后）**——`qa_21` 的 `mini = [...row.children].find(e => e !== chip)` 取第一个非 chip 子节点，插在 chip 与 span 之间会让 V14W-2.1/3.5 的 `miniText` 变成「错题重练」而失败；追加在末尾则全部既有量测（V14W-2.1/2.4/2.5/3.5）逐条不变。`wrongCount === 0` 时**不渲染**（不用禁用态，PRD D1）。`data-filter` 只能有一个 → 新按钮**不得**带 `data-filter`（`qa_21` 断言 `chipCount === 1`）。 |
| **C12** | 重练生命周期清空点（全部写死）：① 点「错题重练」再次关闭；② 关闭「只看错题」（`toggleOnlyWrong` 关掉即 `clearRetry()`）；③ 会话 id 变化（`useEffect[SessionId]`）；④ `handleSwitchMode` 成功后；⑤ 组件卸载（state 自然消亡）；⑥ 兜底 `useEffect`：`retryOn && (!onlyWrong \|\| examMode \|\| reciteMode)` → `clearRetry()`。**不持久化** `retryOn/retryAnswers`。 |
| **C13** | **`uiMemory` 命名空间 `medexam.ui.*`，单一 `localStorage` 介质**（PRD E0 写死四个键名，QA 会直接 `removeItem('medexam.ui.practice.'+bankId)` / 清全部 `medexam.ui.*`）：`medexam.ui.practice.<bankId>`、`medexam.ui.bankDetail.<bankId>`、`medexam.ui.wrong`、`medexam.ui.scroll`。读写全部 try/catch：`localStorage` 不可用 / 抛错 / 配额满 → 降级进程内 Map（vitest `environment:'node'` 可直接测），**永不抛错、不阻断页面**。**零 DB 变更**（不新增表/字段、不进 `kv`/备份/自动备份、不动 `Settings` 接口）。 |
| **C14** | 设置页记忆键 `medexam.ui.practice.<bankId>`，值 `{chapters: string[], types: string[], mode: PracticeMode}`（**只存这三个字段**，`shuffleToggle` / `includeMastered` / `examCfg` 不记忆，保持 v1.6 行为）。解析优先级（三字段**各自独立**，PRD E1 写死）：**URL 参数（用 `searchParams.has()` 判存在，含空值）> 记忆 > 默认（`[]` / `[]` / `'seq'`）**。`?chapter=` / `?type=` 空值 ⇒ 该项**强制清空并清除记忆对应项**（PRD E3）；`?mode=` 空/非法 ⇒ 回退记忆再回退 `'seq'`。写入时机：用户每次改动（选题型 / 选章节 / 点「全部章节」「清空已选章节」「不限」）**以及 URL 带入的非空值**（PRD E1：URL 带入的值也视为选择并写入；空值写空数组）。`searchKey` effect 与恢复合并（L199-211 改造），离开页面不重置。答题页 `handleSwitchMode` 成功后只回写 `mode`（不动 `chapters`/`types`，PRD E1 末段）。 |
| **C15** | `ChapterTree` 新增 `persistKey?: string` + `restoreOnMount?: boolean`（默认 `false`）：`persistKey` 非空时每次展开态变更写入 `medexam.ui.bankDetail.<bankId>`；`restoreOnMount` 为 `true` 时挂载时从记忆初始化 `override`，否则从 `defaultExpandDepth` 起算（PRD E0.2：位置/视图类只在应用内返回时恢复）。**只有 `BankDetailPage` 传**（`persistKey={bankId}`、`restoreOnMount={useRestoreOnPop()}`，仍 `defaultExpandDepth={0}` ⇒ 首次/整页加载/前进进入全折叠，`qa_16` B2-1/B2-1b 保持）；`PracticeSetupPage` 章节弹层**不传**（保 v1.6 `focusKeys` 语义）；`WrongPage` 章节树**不传**（每次默认折叠，PRD E5 末条）。 |
| **C16** | **通用返回滚动恢复**挂在 `AppRoutes`（`App.tsx:93`，`useScrollMemory()`），键 = `location.key`：`PUSH/REPLACE/首次（prevKey === ''）` → 置顶 0；`POP` → 读该 key 的记录（且 `path` 等于当前 `pathname+search`）恢复，否则置顶。存储 = `localStorage` 单键 **`medexam.ui.scroll`**（`{ [locationKey]: { y, path, ts } }`，**上限 20 条**按 `ts` LRU 淘汰；PRD E4「环形上限 20 条」），不可用时降级内存 Map。**恒置顶前缀** `HARD_TOP_PREFIXES = ['/quiz/', '/exam-result/']`（PRD E4：答题页与成绩页不纳入滚动记忆）。恢复用 `requestAnimationFrame`，内容高度不足时**最多重试 2 帧**后按当时可滚动最大值截断、静默放弃（允许 ±4px 误差，PRD E4）。 |
| **C16b** | `goTo` 内新增「切题回顶」（`window.scrollTo(0,0)` + `document.documentElement.scrollTop = 0` + `document.body.scrollTop = 0`），覆盖按钮/滑动/跳题/快刷自动跳转/重练跳题；答题页 `loadState` 变 `'ready'` 时再置顶一次。同一路由内 `goTo` 不触发 `location` 变化 ⇒ 与 C16 不冲突。 |
| **C17** | **错题本章节树**：`WrongPage` 滤波弹层的章节区改为 `ChapterTree`（`defaultExpandDepth={0}`，`selectable`，`selectedKeys={chapters}`，`onToggle`，`focusKeys={chapters}`，`emptyText="暂无可选章节"`）。数据源 = `buildChapterTree(entries.map(e => e.question))`（**与现 `chapterOptions` 同一数据源：`entries`，不受 `types` 过滤影响**；多库合并成一棵树；不传 `chapterOrder`）。`toggleChapter` 改为**祖先吸收**（与设置页 L345-353 同逻辑）。数量徽标直接用 `node.count`（含子孙，F9）。 |
| **C18** | 错题本筛选记忆键 **`medexam.ui.wrong`**（单键，值 `{ [bankFilter]: {chapters, types, includeMastered} }`，`bankFilter` 含 `'all'`；PRD E5「按 `bankFilter` 分别存」）：`changeBank` 后按新 `bankFilter` 重新装载，**切题库不再沿用上一个题库的章节/题型筛选**（显式行为变更，PRD E5）；「重置 / 清空」写回空态。`wrongBankFilter`（settings）持久化**不动**、不迁移。**不**记忆 `onlyWrong`（v1.4 契约：每次进入 false）、**不**记忆 `retryOn/retryAnswers`、**不**记忆弹层开合、不改 `session.index` 持久化（PRD 非目标 8）。 |
| **C19** | **记忆清空钩子放在 core 层（可单测，UI 层不改）**：① `core/bankAdmin.ts:59 deleteBank(id)` 尾部 `removeBankUiMemory(id)`（删 `medexam.ui.practice.<id>`、`medexam.ui.bankDetail.<id>`、`medexam.ui.wrong` 里的 `[id]` 项；PRD E2「题库被删除 → 清掉该 bankId 的记忆」）；② `core/bankAdmin.ts:69 clearAllData()` 尾部 `clearUiMemory()`（清空全部 `medexam.ui.*`；PRD E0.3 / 验收 87「点恢复出厂设置后 `medexam.ui.*` 全部不存在」）。**`SettingsPage.tsx` 因此不需要改**（保持「UI 只调 core」的现状分层），`db.transaction` 与 `autoBackups` 清理逻辑一字不动。 |
| **C20** | **本 ARCH 与 `docs/PRD-v1.7-…md` 已对齐**（§0.2 记录逐条差异与取舍）：文档/迭代编号 = **v1.7**，应用版本 = **v1.3**（`APP_VERSION` / `1.3.0` / `versionCode 3`），两者不同序列，禁止互相改写（PRD FR-H）。`README.md` 的版本号段 / APK 段 / 历史包段 / 文档索引由文档流程同步（**不在本 ARCH 的实现任务内**，见 §8）。 |

---

## 0.2 与 `docs/PRD-v1.7-…md` 的对齐差异（本 ARCH = 最终实现口径）

PRD v1.7（产品经理）与本轮主理人提示共有 **6 处不一致**，下表逐条裁决（其余条款两者完全一致，不赘述）。

| # | 项 | 主理人提示 | PRD v1.7 | **本 ARCH 取** | 理由 |
|---|---|---|---|---|---|
| 1 | 未分类题型 DOM 值 | `data-type-option={type \|\| 'all'}` | `blank`（验收 64） | **`blank`** | `''` 若输出 `all` 会与「全部题型」按钮同值，选择器命中歧义 |
| 2 | 滑动容器钩子 | `data-swipe-root="1"` | `data-swipe-area="1"`（FR-B） | **两个属性都输出** | 双钩子零成本、无副作用，任一选择器都命中；QA 无需二选一 |
| 3 | 滑动命中后的误触抑制 | 未提（仅阈值） | `touchend` `preventDefault()` **一次** + ~300ms 抑制位（FR-B 影响文件第 3 条） | **采纳 PRD** | 验收 69「在选项按钮上起手滑动 → 切题成功**且**该选项未被选中」只能靠抑制位实现；仅阈值无法阻止 click 落到选项上（§2.4 有完整实现） |
| 4 | 「错题重练」按钮位置 | 未指定 | 与「只看错题」**同一行**（FR-D D1） | **同一行、且必须是该 `div` 的最后一个子节点** | 满足 D1 的同时保住 `qa_21` V14W-2.1/2.4/2.5/3.5（`mini` = 第一个非 chip 子节点、行高 ≤ 30、无溢出），见 C11 |
| 5 | `uiMemory` 键名 | `medexam.ui.v1.<key>` | `medexam.ui.*` 四键（E0） | **PRD 四键** | QA 会 `removeItem('medexam.ui.practice.'+bankId)`、并断言「恢复出厂后 `medexam.ui.*` 全部不存在」（验收 87） |
| 6 | URL 参数是否回写记忆 | 只写「用户 UI 改动」 | 「URL 带入的值也视为选择并写入」+ 空值强制清空（E1/E3） | **采纳 PRD** | 验收 84/85 直接依赖；「用户改动即写」的约束不排斥此解（从题库详情点章节也是用户动作）。代价 = e2e 需清记忆，已在 §13.1 列全（含 PRD 未列的 `qa_25` V16B-3.2） |

> 说明：本 ARCH 的所有结论已**覆盖**主理人提示中与 PRD 冲突的 3 条（#3/#5/#6）——ADR 记录在此，实现以本表为准；主理人若否决，改动面已隔离在 C13/C14/C16/§2.4 四处。

---

## 1. 变更 1：题型弹层计数按所选章节（C1/C2）

### 1.1 新纯函数模块 `src/core/typeScope.ts`

```ts
/**
 * 题型弹层的「章节域」计数（纯函数，不 import db，不修改入参）。
 * 口径：chapters 为空 = 整库；非空 = matchChapter（含子章节）范围内的题数。
 * 题型列表来自「整库非零题型」（bankTypeCounts），章节内 0 题的项保留（显示 0 题）。
 */
import { matchChapter } from './chapters';
import { TYPE_ORDER } from '../types/models';
import type { Question } from '../types/models';

export interface TypeScopeOption { type: string; count: number }
export interface TypeScopeResult {
  /** 有序题型项（整库非零题型 ∪ 范围内题型），count = 所选章节范围内题数 */
  options: TypeScopeOption[];
  /** 所选章节范围内的总题数（chapters 为空时 = questions.length） */
  total: number;
  /** 是否处于章节范围（chapters 非空） */
  scoped: boolean;
}

/** 范围计数结果（`scopeTypeCounts`，PRD §5.2 命名的计数核心） */
export interface TypeScopeCounts {
  /** 题型码 → 范围内题数（只含命中题目的题型，分类型全为 '' 未分类） */
  counts: Record<string, number>;
  /** 范围内总题数（chapters 空 ⇒ questions.length） */
  total: number;
  /** chapters 是否生效（true = 章节域；false = 整库） */
  scoped: boolean;
}

/** 题型排序权重：TYPE_ORDER 顺序 → '' 未分类最后 → 未知码 99 */
export function typeRank(type: string): number;
/** 计数核心：一次遍历，chapters 空 → 整库（纯函数，不 import db、不改入参） */
export function scopeTypeCounts(
  questions: Question[],
  chapters?: string[] | null,
): TypeScopeCounts;
/** 展示层：在 scopeTypeCounts 之上决定「列出哪些题型行」并排序（step 2 的 options/total/scoped） */
export function typeScopeOptions(
  questions: Question[],
  chapters?: string[] | null,
  bankTypeCounts?: Record<string, number> | null,
): TypeScopeResult;
```

实现要点（伪代码）：

```ts
const order: string[] = [...TYPE_ORDER, ''];
export function typeRank(t: string): number {
  const i = order.indexOf(t ?? '');
  return i < 0 ? 99 : i;
}
export function scopeTypeCounts(questions, chapters) {
  const list = questions ?? [];
  const scope = Array.isArray(chapters) && chapters.length > 0 ? chapters : null;
  const counts: Record<string, number> = {};
  let total = 0;
  for (const q of list) {
    if (scope && !matchChapter(q, scope)) continue;        // 选父含子（chapters.ts 既有前缀匹配）
    total++;
    const t = q.type || '';                                 // 未分类 → ''
    counts[t] = (counts[t] ?? 0) + 1;
  }
  return { counts, total: scope ? total : list.length, scoped: scope !== null };
}
export function typeScopeOptions(questions, chapters, bankTypeCounts) {
  const { counts, total, scoped } = scopeTypeCounts(questions, chapters);
  const list = questions ?? [];
  // 列出哪些题型行：整库非零题型（缺省 → 从 questions 推导），保持 v1.1 的题型列表
  const keys = new Set<string>();
  const base = bankTypeCounts && typeof bankTypeCounts === 'object' ? bankTypeCounts : null;
  if (base) {
    for (const [k, n] of Object.entries(base)) if ((n ?? 0) > 0) keys.add(k);
  } else {
    for (const q of list) keys.add(q.type || '');
  }
  for (const [k, n] of Object.entries(counts)) if (n > 0) keys.add(k);   // 兜底：范围内出现但整库缺计数
  const options = Array.from(keys)
    .map((type) => ({ type, count: counts[type] ?? 0 }))   // 章节内 0 题 ⇒ 0（行保留，PRD A2）
    .sort((a, b) => typeRank(a.type) - typeRank(b.type));
  return { options, total, scoped };
}
```

> 复杂度：settings 页 `questions` 变化或 `chapters` 变化各一次 O(N) 单遍历（N ≤ 2 万），**不**在弹层渲染里逐题 filter。

### 1.2 `PracticeSetupPage` 接线（行号级）

| 行 | 现状 | 改动 |
|---|---|---|
| L34 附近 | `import { buildScopeQuestions, isSharedMode, scopeSignature } from '../core/scope';` | 追加 `import { typeScopeOptions } from '../core/typeScope';` |
| L216-227 | `const typeOptions = useMemo(... bank.typeCounts ...)`（整库） | **不动**（C2：模拟考/权重继续吃它） |
| L227 后 | — | 新增 `const scopedTypeOptions = useMemo(() => typeScopeOptions(questions ?? [], chapters, bank?.typeCounts), [questions, chapters, bank?.typeCounts]);` |
| L275 | `examTypeOptions = typeOptions.filter(o => o.type !== 'J')` | **不动**（C2） |
| L591 | `defaultTypeRatios(bank.typeCounts)` | **不动** |
| L783-795 | 「全部题型」按钮，副标题 `不限题型，共 {bank?.qcount ?? 0} 题` | 根 `<button>` 加 `data-type-option="all"`；副标题改 `不限题型，共 <span data-type-count={typeSheetTotal}>{typeSheetTotal}</span> 题`（可见文本与 v1.6 逐字一致，仅把数字包进一层 `span`） |
| L782 | 题型弹层内容容器 `<div className="space-y-2 pb-2">` | 加 `data-type-sheet="1"`（PRD A3）。**不加 wrapper、不改层级** |
| L796-824 | `typeOptions.map((opt) => ...)` | 改吃 `scopedTypeOptions.options.map(...)`；根 `<button>` 加 `data-type-option={opt.type === '' ? 'blank' : opt.type}`；数量文案改 `<span data-type-count={opt.count}>{opt.count}</span> 题{opt.type === '' ? '（未标记题型）' : ''}`，其余（`TYPE_LABEL`、勾选块、class）**一字不改** |

> **`data-type-count` 必须是 `[data-type-option]` 的后代节点**：验收 59 用 `[data-type-option="all"] [data-type-count]`（后代选择器），值取 `textContent` 的纯数字字符串（`"220"`）。因此**不是**放在按钮根节点上的属性。
> 可见文本不变 ⇒ `qa_18_lib` 里按 `textContent` 匹配题型名 / `共 N 题` 的既有断言仍成立。

```ts
// L227 后新增
const scopedTypeOptions = useMemo(
  () => typeScopeOptions(questions ?? [], chapters, bank?.typeCounts),
  [questions, chapters, bank?.typeCounts],
);
/** 「全部题型」计数：未选章节时保持 v1.6 的 bank.qcount（逐字不变），选章节时用范围内题数 */
const typeSheetTotal = scopedTypeOptions.scoped ? scopedTypeOptions.total : (bank?.qcount ?? scopedTypeOptions.total);
```

> **`data-type-option` 取值写死**：`all`（全部题型）/ `blank`（未分类 `''`）/ 其余为题型码（`A1`…`J`）。主理人提示里的 `data-type-option={type||'all'}` 在 `type === ''` 时会与「全部题型」冲突，故未分类用 `blank`（**唯一偏离，理由如上**）。
> 弹层内不加任何新文案行，不加 aria-label；`className` / 结构 / 勾选块一字不改（`qa_18_lib` 的 `t.length < 120` 行过滤与 `qa_12` 无横向溢出均不受影响）。

---

## 2. 变更 2：滑动切题 + 只看错题导航（C3–C7）

### 2.1 新纯函数模块 `src/core/quizNav.ts`

```ts
/**
 * 答题页导航纯函数（v1.7，不 import db、不触碰 DOM、不修改入参）。
 * 滑动方向判定 + 统一的「上一题/下一题」目标计算（按钮 / 滑动 / 自动跳转 / 重练共用）。
 */
import type { QKey } from '../types/models';

/** 滑动触发最小水平位移（px） */
export const SWIPE_MIN_DX = 60;
/** 水平位移 / 垂直位移 的最小比值（垂直为主的手势不切题） */
export const SWIPE_RATIO = 1.5;
/** 命中滑动后的点击抑制窗口（ms，PRD FR-B「约 300ms 抑制位」） */
export const SWIPE_SUPPRESS_MS = 300;

export interface SwipeOpts { minDx?: number; ratio?: number }

/** 左滑（dx < 0）= 下一题；右滑（dx > 0）= 上一题；未达阈值 / 过于竖直 / 非法值 = 'none' */
export function resolveSwipe(dx: number, dy: number, opts?: SwipeOpts): 'next' | 'prev' | 'none';

/** 在升序下标数组 list 中找「大于 from 的最小值」；无 → -1 */
export function nextInList(list: number[], from: number): number;
/** 在升序下标数组 list 中找「小于 from 的最大值」；无 → -1 */
export function prevInList(list: number[], from: number): number;

/** 下一题目标（onlyWrong=true 用错题集合；false = from + 1；无 → -1） */
export function nextTarget(items: QKey[], wrongIdx: number[], from: number, onlyWrong: boolean): number;
/** 上一题目标（onlyWrong=true 用错题集合；false = from - 1；无 → -1） */
export function prevTarget(items: QKey[], wrongIdx: number[], from: number, onlyWrong: boolean): number;
```

```ts
export function resolveSwipe(dx, dy, opts) {
  const minDx = opts?.minDx ?? SWIPE_MIN_DX;
  const ratio = opts?.ratio ?? SWIPE_RATIO;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 'none';
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax < minDx) return 'none';
  if (ax < ratio * ay) return 'none';
  return dx < 0 ? 'next' : dx > 0 ? 'prev' : 'none';
}
export function nextInList(list, from) {
  for (const i of list ?? []) if (i > from) return i;   // list 已升序（由 wrongIndexes* 保证）
  return -1;
}
export function prevInList(list, from) {
  let hit = -1;
  for (const i of list ?? []) { if (i < from) hit = i; else break; }
  return hit;
}
export function nextTarget(items, wrongIdx, from, onlyWrong) {
  if (onlyWrong) return nextInList(wrongIdx, from);
  const n = Array.isArray(items) ? items.length : 0;
  return from + 1 < n ? from + 1 : -1;
}
export function prevTarget(items, wrongIdx, from, onlyWrong) {
  if (onlyWrong) return prevInList(wrongIdx, from);
  return from - 1 >= 0 ? from - 1 : -1;
}
```

### 2.2 `core/sheetView.ts` 追加（错题集合唯一口径）

```ts
import { answerCellOf } from './answerView';
import type { ProgressRow } from '../types/models';

/** 纯会话口径的错题原始下标（升序）：与 sheetRows(items, answers, true) 完全同源 */
export function wrongIndexes(items: QKey[], answers: Record<QKey, SessionAnswer>): number[];

/**
 * 合并口径的错题原始下标（升序）= `sheetRows(items, buildMergedAnswers(...), true)` 的下标列。
 * 与 answerCellOf 逐题同构（v1.6 已固化），但**不构建大字典**（F5/F6：答题卡关闭时 mergedAnswers 为空）。
 */
export function wrongIndexesMerged(
  items: QKey[],
  sessionAnswers: Record<QKey, SessionAnswer> | undefined,
  progressByKey: Map<QKey, ProgressRow> | undefined,
  useGlobal: boolean,
): number[];
```

```ts
export function wrongIndexes(items, answers) {
  const out: number[] = [];
  const list = items ?? [];
  for (let i = 0; i < list.length; i++) {
    const a = (answers ?? {})[list[i]];
    if (a && a.correct === false) out.push(i);
  }
  return out;
}
export function wrongIndexesMerged(items, sessionAnswers, progressByKey, useGlobal) {
  const out: number[] = [];
  const list = items ?? [];
  for (let i = 0; i < list.length; i++) {
    const k = list[i];
    const cell = answerCellOf(k, sessionAnswers?.[k], progressByKey?.get(k), useGlobal);
    if (cell.status === 'wrong') out.push(i);     // status==='wrong' ⇔ correct === false
  }
  return out;
}
```

> `sheetView.ts` 保持「零 db 依赖」，只新增一个 `answerView` 纯函数 import（无循环依赖：`answerView` 不 import `sheetView`）。

### 2.3 `QuizPage` 派生态与目标（行号级）

> **声明顺序（照抄 §3.2）**：新增两个 state（`retryOn` / `retryAnswers`，紧跟 L77 的 `onlyWrong`）→ 紧接着声明 `const retryActive = retryOn && onlyWrong && !examMode && !reciteMode;`（`examMode`/`reciteMode` 在 L104-106 才定义 ⇒ 若按行号顺序写，请把这个 `retryActive` 放到 L106 之后、L139 派生块之前）。本节与 §3 的代码块按**逻辑顺序**给，不是最终行序。

```ts
// L50 附近（模块常量）
const EMPTY_NUM: number[] = [];

// L79-88 refs 区域追加
const retryAnswersRef = useRef<Record<QKey, SessionAnswer>>({});
const retryOnRef = useRef(false);
const wrongIdxRef = useRef<number[]>([]);
const mainRef = useRef<HTMLElement | null>(null);          // 触摸手势容器（§2.4）
const touchRef = useRef<{ x: number; y: number; id: number } | null>(null);
const suppressUntilRef = useRef(0);                        // 滑动命中后的 click 抑制窗口
// L98-99 之后同步
retryAnswersRef.current = retryAnswers;
retryOnRef.current = retryOn;
```

```ts
// L139-149（v1.6 的 cell / judged / selected / isHistorical 区块）**整体改写为**：
const baseCell = key ? answerCellOf(key, answers[key], progressMap?.get(key), mergeGlobal) : undefined;
const retryCell = retryActive && key ? retryCellOf(key, retryAnswers[key]) : undefined;   // C9
const cell = retryActive ? retryCell : baseCell;                                          // C9
const judged = retryActive
  ? !!retryCell && retryCell.correct !== null
  : !examMode && !reciteMode && !!baseCell && (baseCell.status === 'correct' || baseCell.status === 'wrong');
const selected = reciteMode ? '' : (cell?.selected ?? '');
const isHistorical = !!baseCell && baseCell.source === 'progress' && !examMode && !reciteMode && !retryActive;
```

```ts
// L158 之后（mergedAnswers 门控保持不变，F5）新增
const wrongIdx = useMemo(
  () => (onlyWrong ? wrongIndexesMerged(items, answers, progressMap, mergeGlobal) : EMPTY_NUM),
  [onlyWrong, items, answers, progressMap, mergeGlobal],
);
wrongIdxRef.current = wrongIdx;
const nextIdx = nextTarget(items, wrongIdx, index, onlyWrong);
const prevIdx = prevTarget(items, wrongIdx, index, onlyWrong);
```

```ts
// L324-347 goTo：末尾（setSessionIndex 之后）追加「切题回顶」（C16b）
const scrollTopNow = (): void => {
  try {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  } catch { /* ignore */ }
};
```

```ts
// L354-368 scheduleAutoNext：新增第 4 个参数（默认 'finish' 保持既有行为）
const scheduleAutoNext = useCallback(
  (delay: number, fromIndex: number, target: number, onEnd: 'finish' | 'none' = 'finish'): void => {
    clearAutoNext();
    autoNextTimerRef.current = window.setTimeout(() => {
      autoNextTimerRef.current = null;
      if (indexRef.current !== fromIndex) return;
      if (target < 0) {
        if (onEnd === 'finish') setFinishOpen(true);   // C7：onlyWrong/重练下不弹完成总结
        return;
      }
      goTo(target);
    }, delay);
  },
  [clearAutoNext, goTo],
);
```

```ts
// L467-477（submitChoice 尾部，非重练路径）
const target = onlyWrong
  ? nextInList(wrongIdxRef.current, fromIndex)
  : nextOpenIndex(items, answersRef.current, progressMap, mergeGlobal, fromIndex + 1);
const onEnd: 'finish' | 'none' = onlyWrong ? 'none' : 'finish';
if (quickMode) {
  if (correct) scheduleAutoNext(600, fromIndex, target, onEnd);
} else if (settings.autoNext && (onlyWrong ? target >= 0 : fromIndex < total - 1)) {
  scheduleAutoNext(1100, fromIndex, onlyWrong ? target : fromIndex + 1, onEnd);
}
```
> `handleSelfRate`（L594-603）套用完全相同的两行改动（快刷简答 600ms / autoNext 1100ms，`onEnd` 同上）。

```ts
// L670-679 handleNext（C5/C6）
const handleNext = (): void => {
  clearAutoNext();
  if (!session) return;
  if (onlyWrong) {
    const t = nextInList(wrongIdxRef.current, indexRef.current);
    if (t >= 0) goTo(t);
    return;                    // C5：无目标 → no-op（不进完成总结 / 交卷确认）
  }
  if (isLast) {
    if (examMode) setExamConfirmOpen(true);
    else setFinishOpen(true);
    return;
  }
  goTo(index + 1);
};
```

底部栏（L986-1022）只改两处：

```tsx
{/* L986-994 上一题：data-action + 目标统一（disabled 视觉保持不变：既有 disabled:opacity-35） */}
<button
  type="button"
  data-action="prev"
  disabled={prevIdx < 0}
  onClick={() => { if (prevIdx >= 0) goTo(prevIdx); }}
  className="…（原样，含 disabled:opacity-35）"
>…</button>

{/* L1015-1022 下一题：文案规则不动（C6），只补 disabled + 灰底 */}
<button
  type="button"
  data-action="next"
  disabled={onlyWrong && !isLast && nextIdx < 0}
  onClick={handleNext}
  className={`ml-auto flex h-11 flex-1 items-center justify-center gap-0.5 rounded-xl text-[14px] font-semibold text-white transition active:scale-[0.98] ${
    onlyWrong && !isLast && nextIdx < 0 ? 'bg-slate-300' : 'bg-primary-600 shadow-sm'
  }`}
>
  {isLast ? (examMode ? '交卷' : reciteMode ? '完成背题' : '完成练习') : '下一题'}
  {!isLast ? <ChevronRight size={18} /> : null}
</button>
```
> **禁用条件与 PRD FR-C3 逐条对齐**：上一题 `onlyWrong ? prevTarget === -1 : index <= 0`（等价于 `prevIdx < 0`）；下一题 `onlyWrong && !isLast && nextIdx < 0` —— **`isLast` 时不 disabled**（PRD 71：3 题会话错题为 0、2，在第 1 题时 `isLast === false` 且 `nextIdx === 2` 可用；在最后一题时按钮必须是「完成练习」且可用）。上一题沿用既有 `disabled:opacity-35`（v1.1 起就在，不动视觉基线），下一题用 `bg-slate-300`（与 `PracticeSetupPage:703` 的「开始练习」禁用态、`QuizPage:954` 的「提交答案」禁用态同款）。
> `onlyWrong === false` 时 `prevIdx === index - 1`、`nextIdx === index + 1`，与 v1.6 的 `disabled={index <= 0}` / 文案判断**逐帧等价**。

### 2.4 触摸手势（挂在 `<main>`，prd FR-B）

```ts
// main 渲染前（紧邻 handleNext 之后）
const mainRef = useRef<HTMLElement | null>(null);
const touchRef = useRef<{ x: number; y: number; id: number } | null>(null);
const suppressUntilRef = useRef(0);                        // 命中滑动后的误触抑制窗口（毫秒时间戳）
const swipeBlocked = (): boolean => Date.now() < suppressUntilRef.current;

const overlayOpen = sheet !== 'none' || showInfo || finishOpen || examConfirmOpen || examAbandonOpen;
const swipeEnabled = loadState === 'ready' && !!session && !overlayOpen;

const onTouchStart = (e: React.TouchEvent<HTMLElement>): void => {
  if (!swipeEnabled || e.touches.length !== 1) { touchRef.current = null; return; }   // 双指/多指 → 不参与
  const t = e.touches[0];
  touchRef.current = { x: t.clientX, y: t.clientY, id: t.identifier };
};
const onTouchEnd = (e: React.TouchEvent<HTMLElement>): void => {
  const s = touchRef.current;
  touchRef.current = null;
  if (!s || !swipeEnabled) return;
  const t = e.changedTouches[0];
  if (!t || t.identifier !== s.id) return;                 // 仅单指、且与起点同指
  const dir = resolveSwipe(t.clientX - s.x, t.clientY - s.y);
  if (dir === 'next') { const n = nextTarget(items, wrongIdxRef.current, indexRef.current, onlyWrong); if (n >= 0) goTo(n); }
  else if (dir === 'prev') { const p = prevTarget(items, wrongIdxRef.current, indexRef.current, onlyWrong); if (p >= 0) goTo(p); }
  // 无目标（-1）→ 直接返回：无 Toast、不弹完成总结、不写库（PRD 67/72/73）
};
const onTouchCancel = (): void => { touchRef.current = null; };
```

**误触抑制（PRD 69 的唯一实现手段，必须写）**：原生 `touchend` 监听器，`{ passive: false }`，只做两件事 —— 命中阈值时 `preventDefault()`（取消本次 tap 产生的兼容鼠标事件/click）+ 置 300ms 抑制窗口。

```ts
useEffect(() => {
  const el = mainRef.current;
  if (!el) return;
  const onNativeTouchEnd = (e: TouchEvent): void => {
    const s = touchRef.current;
    if (!s || e.changedTouches.length === 0) return;
    const t = e.changedTouches[0];
    if (t.identifier !== s.id) return;
    if (resolveSwipe(t.clientX - s.x, t.clientY - s.y) === 'none') return;
    e.preventDefault();                                          // 命中：阻断 click 落到选项 / 提交 / 收藏
    suppressUntilRef.current = Date.now() + SWIPE_SUPPRESS_MS;   // 300ms 抑制窗口（兜底）
  };
  el.addEventListener('touchend', onNativeTouchEnd, { passive: false });
  return () => el.removeEventListener('touchend', onNativeTouchEnd as EventListener);
}, []);
```

> **执行顺序是安全的**：原生监听器挂在 `<main>` 元素本身，React 18 的合成事件委托在根容器（`<main>` 的祖先）→ 原生 `touchend` **先**执行（此时 `touchRef` 仍有效，只读不清），随后 React 的 `onTouchEnd` 再清空 ref 并导航。**不**在原生监听器里做导航，避免双跳。
> `touchstart` / `touchmove` 全程不 `preventDefault`（React 18 对这两个事件用被动监听，页面的纵向滚动完全不被打断 —— 验收 69 的「在选项上纵向滚动」成立）。
> `SWIPE_SUPPRESS_MS = 300` 定义在 `core/quizNav.ts`（纯常量，与 `SWIPE_MIN_DX` / `SWIPE_RATIO` 同处）。

**抑制窗口的 4 个守卫点**（函数体最前面，`if (swipeBlocked()) return;`，放在既有 early return 之前以免先改 `selected` 状态）：

| 守卫点 | 行 | 作用 |
|---|---|---|
| `handleSelect` | L~560 | 选项点击不生效（验收 69：`data-answer-status` 不变） |
| `handleSubmit` | L~486 | 「提交答案」不生效（不下发判定、不写库） |
| `onToggleFavorite` 回调 | L~834 附近传给 `QuestionCard` 的 props | 收藏不误触 |
| `handleSelfRate` | L~600 | 简答自评不误触 |

```tsx
<main
  ref={mainRef}
  className="flex-1 px-4 pb-36 pt-3"
  data-merge-global={mergeGlobal ? '1' : '0'}
  data-answer-status={cell?.status ?? 'unanswered'}
  data-swipe-area="1"
  data-swipe-root="1"
  data-retry-mode={retryActive ? '1' : '0'}
  onTouchStart={onTouchStart}
  onTouchEnd={onTouchEnd}
  onTouchCancel={onTouchCancel}
>
```
> `data-swipe-area="1"`（PRD FR-B 的写法）与 `data-swipe-root="1"`（主理人提示的写法）**同时输出**，任一选择器可用。
> 弹层/对话框打开时 `swipeEnabled === false` ⇒ 完全不参与（`<Sheet>` 与底部栏本就在 `<main>` 之外）；`loadState !== 'ready'` 同样不参与。
> 垂直滑动（`|dx| < 1.5|dy|`）不切题；不循环；边界无动作、无 Toast。

---

## 3. 变更 3：错题重练（C8–C12）

### 3.1 `core/answerView.ts` 追加

```ts
/**
 * 重练答案 → AnswerCell（纯函数）。undefined = 该题尚未重练（调用方应展示「可作答」态）。
 * judging（correct === null）/ correct / wrong 三态映射与 answerCellOf 完全一致；source 恒 'session'。
 */
export function retryCellOf(key: QKey, ans: SessionAnswer | undefined): AnswerCell | undefined;
```
```ts
export function retryCellOf(key, ans) {
  if (!ans) return undefined;
  const c = ans.correct;
  return {
    key,
    status: c === true ? 'correct' : c === false ? 'wrong' : (ans.selected ?? '') !== '' ? 'judging' : 'unanswered',
    selected: ans.selected ?? '',
    correct: c ?? null,
    source: 'session',
    ts: ans.ts ?? 0,
  };
}
```
> 注意：`correct === null && selected === ''` 会被映射成 `unanswered`（与 `answerCellOf` 第 ④ 档一致），避免把「清空的多选」当成草稿。

### 3.2 状态与生命周期（写死的状态机）

```
状态：retryOn: boolean（页面内存） × retryAnswers: Record<QKey, SessionAnswer>（页面内存）
派生：retryActive = retryOn && onlyWrong && !examMode && !reciteMode

[未开启] --点 retry-wrong--> [待答]：retryAnswers={}；若当前题 ∉ wrongIdx → goTo(wrongIdx[0])
  前置：onlyWrong && !examMode && !reciteMode && wrongIdx.length > 0
[待答] --选/提交/自评--> [该题已判]：retryAnswers[key] = {selected, correct, ts}
  选择题：isCorrect() 本地判分；多选须点「提交答案」；快刷单选点选即判
  简答题：自评「我答对了/我答错了」本地判分（selfRated: true）
[已判] --下一题/滑动/自动跳--> 下一道错题（nextInList）；无 → 停在原地（不弹完成总结）
任意态 --再点 retry-wrong--> [未开启]：clearRetry()
任意态 --关闭只看错题 / 换会话 / 切模式 / 卸载--> [未开启]：clearRetry()
```

```ts
// 新增 state（L77 `onlyWrong` 之后）
const [retryOn, setRetryOn] = useState(false);
const [retryAnswers, setRetryAnswers] = useState<Record<QKey, SessionAnswer>>({});

// ⚠️ `examMode` / `reciteMode` 在 L104-106 定义，因此本行必须放在 L106 之后、
//    L139 派生块（baseCell/retryCell/cell/judged…）之前。
/** 派生：仅当 onlyWrong 且非 exam/recite 时重练真正生效（C9） */
const retryActive = retryOn && onlyWrong && !examMode && !reciteMode;

const clearRetry = useCallback((): void => {
  setRetryOn(false);
  setRetryAnswers({});
  retryAnswersRef.current = {};
}, []);

/** 只看错题开关（C12-②：关闭即退出重练并清空临时答案） */
const toggleOnlyWrong = (): void => {
  const nv = !onlyWrong;
  setOnlyWrong(nv);
  if (!nv) clearRetry();
};

/** 答题卡「错题重练」按钮（C11/C12） */
const toggleRetry = (): void => {
  if (retryOn) { clearRetry(); return; }
  if (!onlyWrong || examMode || reciteMode) return;
  if (wrongIdxRef.current.length === 0) return;
  clearAutoNext();
  setRetryAnswers({});
  retryAnswersRef.current = {};
  setRetryOn(true);
  const cur = indexRef.current;
  if (!wrongIdxRef.current.includes(cur)) goTo(wrongIdxRef.current[0]);   // 不在错题集合 → 跳第一道错题
};

// 兜底清理（C12-⑥）
useEffect(() => {
  if (!retryOn) return;
  if (onlyWrong && !examMode && !reciteMode) return;
  clearRetry();
}, [retryOn, onlyWrong, examMode, reciteMode, clearRetry]);
```

清空点（其余四处）：

| 位置 | 现状行 | 追加 |
|---|---|---|
| 会话加载 effect（`setOnlyWrong(false)` 旁） | L191 | `setRetryOn(false); setRetryAnswers({}); retryAnswersRef.current = {};` |
| `handleSwitchMode` 成功分支（`setSheet('none')` 前） | L641 | `clearRetry();` |
| 组件卸载 | — | state 自然消亡（无需额外代码） |
| 完成流程 `finishAndGo` | L656 | 防御性 `clearRetry();`（正常不可达：完成后 loading/离开） |

### 3.3 重练提交（**零写库**，C8）

```ts
/** 重练：本地判分（选择题），不写库 */
const judgeRetryChoice = (sel: string): void => {
  if (!session || !question || !retryActive || !sel) return;
  const ts = Date.now();
  const correct = isCorrect(sel, question.answer);                 // 复用 core/answer 判分
  const nextAns = { ...retryAnswersRef.current, [key]: { selected: sel, correct, ts } };
  retryAnswersRef.current = nextAns;
  setRetryAnswers(nextAns);
  lastTsRef.current = ts;
  const fromIndex = indexRef.current;
  const target = nextInList(wrongIdxRef.current, fromIndex);
  if (quickMode) {
    if (correct) scheduleAutoNext(600, fromIndex, target, 'none');           // 600ms 不变
  } else if (settings.autoNext) {
    scheduleAutoNext(1100, fromIndex, target, 'none');                       // 1100ms 不变
  }
};

/** 重练：简答自评（本地），不写库 */
const judgeRetryEssay = (ok: boolean): void => {
  if (!session || !question || !retryActive) return;
  const raw = retryAnswersRef.current[key]?.selected ?? '';
  if (!raw.trim()) { show('请先填写你的答案，再进行自评', 'error'); return; }
  const ts = Date.now();
  const nextAns = { ...retryAnswersRef.current, [key]: { selected: raw, correct: ok, ts, selfRated: true } };
  retryAnswersRef.current = nextAns;
  setRetryAnswers(nextAns);
  lastTsRef.current = ts;
  const fromIndex = indexRef.current;
  const target = nextInList(wrongIdxRef.current, fromIndex);
  if (quickMode) { if (ok) scheduleAutoNext(600, fromIndex, target, 'none'); }
  else if (settings.autoNext) scheduleAutoNext(1100, fromIndex, target, 'none');
};
```

各入口改造（**只在函数最前面加一个重练分支并 `return`**，非重练路径一字不改）：

```ts
// L486 handleSubmit
const sel = (retryActive ? retryAnswersRef.current[key]?.selected : answersRef.current[key]?.selected) ?? '';
if (!sel) { show('请先选择答案', 'error'); return; }
if (retryActive) { judgeRetryChoice(sel); return; }
await submitChoice(sel);

// L497 handleSelect（放在 `if (judged) return;` 之后、`const already = …` 之前）
if (retryActive) {
  const cur = retryAnswersRef.current[key]?.selected ?? '';
  const multi = question.type === 'X' || isMultiAnswer(question.answer);
  if (quickMode && !multi) { judgeRetryChoice(letter); return; }   // 快刷单选：点选即判
  let nextSel: string;
  if (multi) {
    const set = new Set(cur.split('').filter(Boolean));
    if (set.has(letter)) set.delete(letter); else set.add(letter);
    nextSel = Array.from(set).sort().join('');
  } else {
    nextSel = cur === letter ? '' : letter;
  }
  const nextAns = { ...retryAnswersRef.current, [key]: { selected: nextSel, correct: null, ts: Date.now() } };
  retryAnswersRef.current = nextAns;
  setRetryAnswers(nextAns);
  return;   // 不写库、不 debounce
}

// L529 handleEssayChange
if (retryActive) { /* 同上：只写 retryAnswers（correct: null），无 400ms 防抖写库 */ return; }

// L546 handleToggleEssayRef：开头 `if (retryActive) { setEssayRefOpen((v) => !v); return; }`（不写库、不校验草稿？——保留草稿校验见下）
// 实际实现：仅跳过 `saveSessionAnswer`，其余草稿判空逻辑保留：
//   const draft = (retryActive ? retryAnswersRef.current[key]?.selected : answersRef.current[key]?.selected) ?? '';

// L563 handleSelfRate：`if (judged) return;` 之后
if (retryActive) { judgeRetryEssay(ok); return; }
```

> **写库禁令的结构性保证（C8）**：重练分支里出现的唯一副作用是 `setRetryAnswers` / `retryAnswersRef` / `lastTsRef` / `scheduleAutoNext`（其回调只调 `goTo` → `setSessionIndex`）。`answers`、`answersRef`、`saveSessionAnswer`、`submitAnswer`、`progress`、`attempts`、`daily`、`sessions.answers` **一次都不被触碰**。
> 离开页面的草稿兜底（L306-314）读 `answersRef`，因重练从不写 `answersRef` ⇒ 不会把重练草稿落库。

### 3.4 重练 UI

```tsx
// <main> 顶部（L896 之后，背题提示之前）——文案写死（C10）；用 <p> 与 PRD D4 的标签一致
{retryActive ? (
  <p
    data-retry-banner="1"
    className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-700"
  >
    错题重练中：本次作答不保存、不计入统计
  </p>
) : null}

// 原历史提示行（L903-913）条件不变，但 `isHistorical` 已含 `!retryActive`（C10）

// 原记录提示行（放在历史提示行之后、QuestionCard 之前）
{retryActive && !retryCell && baseCell && baseCell.correct !== null ? (
  <p
    data-retry-original={baseCell.correct ? 'correct' : 'wrong'}
    data-original-selected={baseCell.selected}
    className="mb-3 rounded-lg bg-slate-50 px-3 py-2 text-[12px] text-slate-500"
  >
    上次作答：{baseCell.correct ? '答对' : '答错'}{baseCell.selected ? `（你选了 ${baseCell.selected}）` : ''} · 本次重练不计入统计
  </p>
) : null}
```

快刷横幅（L939-945）：**重练下无下一道错题时整行不渲染**（PRD D6 写死：不得出现「即将结束本次练习…」；也不新增「已是最后一道错题」这类新文案）；非重练路径逐字不变：

```tsx
{quickMode && judged && cell?.correct === true && cell?.source === 'session' ? (
  nextTarget(items, wrongIdx, index, onlyWrong) >= 0 || !(onlyWrong || retryActive) ? (
    <p className="mt-3 …">
      {nextTarget(items, wrongIdx, index, onlyWrong) >= 0
        ? '回答正确，即将进入下一题…'
        : '回答正确，即将结束本次练习…'}
    </p>
  ) : null
) : null}
```
> 等价表述：`onlyWrong || retryActive` 且 `nextTarget < 0` ⇒ **不渲染**横幅；其余情况文案与 v1.6 一致（`quick` 非重练仍是两种原文案）。

`AnswerSheet` 接线（L1041-1053）：

```tsx
<AnswerSheet
  items={items}
  answers={mergedAnswers}          {/* 原样：合并口径，不混入 retryAnswers（C8） */}
  current={index}
  exam={examMode}
  recite={reciteMode}
  onlyWrong={onlyWrong}
  onToggleOnlyWrong={toggleOnlyWrong}
  retryOn={retryActive}
  onToggleRetry={toggleRetry}
  onJump={(i) => { setSheet('none'); goTo(i); }}
/>
```

### 3.5 `AnswerSheet` 改动（仅 3 处）

```ts
// L61-74 props 追加（不改任何既有 prop）
export interface AnswerSheetProps {
  …
  /** v1.7：错题重练开关态（受控，父组件持有；缺省 false） */
  retryOn?: boolean;
  /** v1.7：切换错题重练；不传 → 不渲染重练按钮 */
  onToggleRetry?: () => void;
}
// L76-85 解构补 retryOn = false, onToggleRetry
```

```tsx
// L142-161 筛选行：**只在右侧小字 span 之后追加一个子节点**（chip / span / 容器 class 一字不改）
{!exam ? (
  <div className="mb-3 flex items-center justify-between gap-2">
    <button type="button" data-filter="wrong" …>只看错题</button>
    <span className="whitespace-nowrap text-[11px] text-slate-400">
      错题 {wrongCount} 题 · 共 {total} 题
    </span>
    {/* === v1.7 新增：必须是本 div 的最后一个子节点（C11 / §0.2 #4）=== */}
    {onlyWrong && !recite && wrongCount > 0 && onToggleRetry ? (
      <button
        type="button"
        data-action="retry-wrong"
        aria-pressed={retryOn}
        onClick={() => onToggleRetry()}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-medium leading-none transition active:scale-95 ${
          retryOn ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-200 bg-white text-slate-600'
        }`}
      >
        错题重练
      </button>
    ) : null}
  </div>
) : null}
```
> 判定条件四条与 PRD D1 逐条对应：`onlyWrong` ✅、`!exam`（整个筛选行本就 `!exam`）✅、`!recite` ✅、`wrongCount > 0` ✅；不满足 **整条不渲染**（无禁用态、不占位）。
> 视觉与「只看错题」同款（激活 `border-primary-600 bg-primary-600 text-white`；未激活白底描边 `border-slate-200 text-slate-600`），文案恒为「错题重练」不随状态改字；`type="button"`；**不得**加 `data-filter`（`qa_21` 断言 `chipCount === 1`）。
> 390 宽度预算：chip ≈ 68 + 小字 ≈ 120 + 重练 ≈ 68 + 两道 `gap-2`(16) ≈ 272px < 弹层可用宽 358px（`Sheet` `px-4`）⇒ 不溢出、不换行。
> 不改：统计行（L109-139）、空态（L163-166）、宫格着色/状态（L168-213）、图例（L215-243）。
> **不**新增 `data-retry-answered`（少一个 prop 与一层次耦合；需要时 QA 用 `main[data-retry-mode]` + `[data-retry-original]` 断言）。

---

## 4. 变更 4：页面状态记忆 + 全局滚动恢复（C13–C16）

### 4.1 新纯函数/存储模块 `src/core/uiMemory.ts`

```ts
/**
 * UI 页面记忆（v1.7）：localStorage 安全封装 + 类型化读写 + 进程内降级。
 * 命名空间：medexam.ui.*（**4 个键，PRD E0 写死**）。不读写 DB、不进 kv/备份/自动备份。
 */
import { MODE_ORDER } from '../types/models';
import type { PracticeMode } from '../types/models';

/** 4 个键：`medexam.ui.practice.<bankId>` / `medexam.ui.bankDetail.<bankId>` / `medexam.ui.wrong` / `medexam.ui.scroll` */
export const UI_MEMORY_PREFIX = 'medexam.ui.';

/* ---- 通用安全存储（异常/无 localStorage → 进程内 Map 降级）---- */
export function uiKey(name: string): string;                 // `${UI_MEMORY_PREFIX}${name}`
export function readUiState<T>(key: string, fallback: T): T;
export function writeUiState<T>(key: string, value: T): void;
export function removeUiState(key: string): void;
export function clearUiMemory(): void;                       // 清掉所有 `medexam.ui.*`（恢复出厂用，C19）
export function removeBankUiMemory(bankId: string): void;    // 删 practice.<id> / bankDetail.<id> / wrong[id]（删题库用，C19）

/* ---- 刷题设置页（C14）---- */
export interface PracticeUiState { chapters: string[]; types: string[]; mode: PracticeMode }
export function practiceMemoryKey(bankId: string): string;                       // `practice.<bankId>`
export function readPracticeState(bankId: string): PracticeUiState | null;       // 无记忆 → null
export function writePracticeState(bankId: string, state: PracticeUiState): void;
export function patchPracticeState(bankId: string, patch: Partial<PracticeUiState>): void;

/* ---- 题库详情章节树展开态（C15）---- */
export function expandMemoryKey(bankId: string): string;                         // `bankDetail.<bankId>`
export function readExpandState(bankId: string): Record<string, boolean>;
export function writeExpandState(bankId: string, map: Record<string, boolean>): void;

/* ---- 错题本筛选（C18，单键 + 按 bankFilter 分桶）---- */
export interface WrongFilterUiState { chapters: string[]; types: string[]; includeMastered: boolean }
export function readWrongFilterState(bankFilter: string): WrongFilterUiState;    // 无 → {[], [], false}
export function writeWrongFilterState(bankFilter: string, state: WrongFilterUiState): void;
```

实现要点：

```ts
const mirror = new Map<string, string>();          // 进程内镜像/降级
function safeLS(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
export function readUiState<T>(key: string, fallback: T): T {
  const k = uiKey(key);
  let raw: string | null = null;
  const ls = safeLS();
  if (ls) { try { raw = ls.getItem(k); } catch { raw = null; } }
  if (raw == null) raw = mirror.get(k) ?? null;
  if (raw == null) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }   // 损坏 → fallback，不抛
}
export function writeUiState<T>(key: string, value: T): void {
  const k = uiKey(key);
  let raw: string;
  try {
    const s = JSON.stringify(value);
    if (typeof s !== 'string') return;             // undefined/function → 不写
    raw = s;
  } catch { return; }
  mirror.set(k, raw);
  const ls = safeLS();
  if (ls) { try { ls.setItem(k, raw); } catch { /* 配额/隐私模式 → 仅内存降级 */ } }
}
// 类型化读写：readPracticeState 做入参校验（数组去空/去非字符串；mode ∈ MODE_ORDER，否则 'seq'；非法 → 相应字段回默认）
```

> 语义保证：**`localStorage` 清空 / 全新用户 ⇒ 读回 fallback/`null` ⇒ 行为与 v1.6 完全一致**（`qa_23`/`qa_18` 等脚本的 `localStorage.clear()` 前置天然兼容）。

### 4.2 设置页初始化 / 保存（行号级）

| 行 | 现状 | 改动 |
|---|---|---|
| L5 | `import { useEffect, useMemo, useState } from 'react';` | 追加 `useRef`（如需）；新文件可继续用 `useMemo` |
| L34 附近 | — | `import { readPracticeState, patchPracticeState } from '../core/uiMemory';` |
| L178-189 | `useState` 从 `searchParams` 初始化 chapters/types/mode | 改为「URL 覆盖 > 记忆 > 默认」（见下） |
| L199-211 | `searchKey` effect 全量重置 | 改为「逐字段 URL 覆盖 > 记忆 > 默认」（见下） |
| L341-343 `toggleType` | `setTypes(prev => …)` | 先算 next（用当前 `types`），`setTypes(next)` + `patchPracticeState(bankId, { types: next })` |
| L345-353 `toggleChapter` | `setChapters(prev => …)` | 同上，写 `{ chapters: next }`（祖先吸收逻辑一字不改） |
| L375-391 `selectMode` | `setMode(m)` | `setMode(m)` + `patchPracticeState(bankId, { mode: m })` |
| L786-789 全部题型按钮 | `onClick={() => setTypes([])}` | `applyTypes([])` |
| L835-841 章节弹层「全部章节」 | `onClick={() => setChapters([])}` | `applyChapters([])` |
| L863-871 「清空已选章节」 | `onClick={() => setChapters([])}` | `applyChapters([])` |

```ts
// 初始化（L178-189 替换为）——`has()` 判存在，空值 = 强制清空（PRD E3）
const hasChapter = searchParams.has('chapter');
const hasType = searchParams.has('type');
const rawChapter = searchParams.get('chapter') ?? '';
const rawType = searchParams.get('type') ?? '';
const urlMode = searchParams.get('mode');
/** null = URL 未带该参数（回退记忆）；[] = 带了空值（强制清空） */
const urlChapters = hasChapter ? (rawChapter ? [rawChapter] : []) : null;
const urlTypes = hasType ? (rawType ? [rawType] : []) : null;
const savedPractice = useMemo(() => readPracticeState(bankId), [bankId]);

const [chapters, setChapters] = useState<string[]>(() => urlChapters ?? savedPractice?.chapters ?? []);
const [types, setTypes] = useState<string[]>(() => urlTypes ?? savedPractice?.types ?? []);
const [mode, setMode] = useState<PracticeMode>(() =>
  isPracticeMode(urlMode) ? urlMode : savedPractice?.mode ?? 'seq',
);

// L199-211（searchKey effect：逐字段「URL > 记忆 > 默认」，并按 PRD E1/E3 回写/清除记忆）
useEffect(() => {
  const hasCh = searchParams.has('chapter');
  const ch = searchParams.get('chapter') ?? '';
  const hasTy = searchParams.has('type');
  const ty = searchParams.get('type') ?? '';
  const m = searchParams.get('mode');
  const mem = readPracticeState(bankId);

  const nextCh = hasCh ? (ch ? [ch] : []) : mem?.chapters ?? [];
  const nextTy = hasTy ? (ty ? [ty] : []) : mem?.types ?? [];
  const nextMode = isPracticeMode(m) ? m : mem?.mode ?? 'seq';

  setChapters(nextCh);
  setTypes(nextTy);
  setMode(nextMode);
  setShuffleToggle(false);
  setIncludeMastered(false);
  setExamCfg(null);
  setSheet('none');

  // 回写记忆：URL 非空值 = 一次选择；URL 空值 = 清掉该项（E3）；未带的字段**不动**
  if (hasCh || hasTy || isPracticeMode(m)) {
    patchPracticeState(bankId, {
      ...(hasCh ? { chapters: nextCh } : {}),
      ...(hasTy ? { types: nextTy } : {}),
      ...(isPracticeMode(m) ? { mode: nextMode } : {}),
    });
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [bankId, searchKey]);

// 三个写入包装（用户动作专用）
const applyChapters = (next: string[]): void => { setChapters(next); patchPracticeState(bankId, { chapters: next }); };
const applyTypes = (next: string[]): void => { setTypes(next); patchPracticeState(bankId, { types: next }); };

const toggleType = (type: string): void => {
  applyTypes(types.includes(type) ? types.filter((t) => t !== type) : [...types, type]);
};
const toggleChapter = (nodeKey: string): void => {
  if (chapters.includes(nodeKey)) { applyChapters(chapters.filter((k) => k !== nodeKey)); return; }
  const cleaned = chapters.filter(
    (k) => !(k === nodeKey || k.startsWith(`${nodeKey} / `) || nodeKey.startsWith(`${k} / `)),
  );
  applyChapters([...cleaned, nodeKey]);
};
// selectMode：setMode(m) 处改 applyMode(m)（= setMode + patchPracticeState({ mode })）
```

> **URL 参数的语义（C14，PRD E1/E3 写死）**：`has()` 判存在 ⇒ 非空值一律当成一次选择**并入记忆**（所以从题库详情点「总论」进来后，下次无参数进入仍是「总论」＝验收 84/85）；**空值**（`?chapter=` / `?type=`）= 强制清空该字段并**清掉记忆对应项**（QA 用它强制回到 v1.1 的全库口径）。代价是脚本内「带参进入 → 无参进入」的既有步骤会被记忆影响，清单见 §13.1 / §13.2（已核实 `qa_25` S3、`qa_20` V14S-5.9、`qa_26` S4/S5、`qa_23` S11）。

### 4.3 答题页切换模式回写记忆

```ts
// L625-651 handleSwitchMode 成功分支（setSheet('none') 之后）
patchPracticeState(session.bankId, { mode: target });   // target ∈ 'quick' | 'seq' | 'recite'（都是合法 PracticeMode）
```
> 只写 `mode`，不动 `chapters`/`types`（C14）。不写库（除既有 `setSessionMode`）。

### 4.4 `ChapterTree` 的 `persistKey` + `restoreOnMount`（C15）

```ts
// L14 附近增加 import
import { readExpandState, writeExpandState } from '../core/uiMemory';

// L35-56 props 追加
/** v1.7：非空时把展开态持久化到 `medexam.ui.bankDetail.<persistKey>` */
persistKey?: string;
/** v1.7：挂载时是否从记忆恢复（true = 应用内 POP 返回；false = 首次/整页加载/前进，按 defaultExpandDepth） */
restoreOnMount?: boolean;

// L127-139 签名与状态
export function ChapterTree({ …, focusKeys = [], persistKey, restoreOnMount = false }: ChapterTreeProps): JSX.Element {
  const [override, setOverride] = useState<Record<string, boolean>>(() =>
    persistKey && restoreOnMount ? readExpandState(persistKey) : {},
  );
  …
  // L157 之后新增：override 变化即写回（focusKeys 的自动展开也经此落盘）
  const firstWriteRef = useRef(true);
  useEffect(() => {
    if (!persistKey) return;
    if (firstWriteRef.current && !restoreOnMount) { firstWriteRef.current = false; return; }  // 整页加载不清空记忆
    firstWriteRef.current = false;
    writeExpandState(persistKey, override);
  }, [persistKey, override, restoreOnMount]);
```
> 其余逻辑（`isExpanded`、`toggleExpand`、`focusKeys` 一次性定位、`data-*` 与 B5 三条 DOM 契约）**一字不改**；`persistKey` 未传时行为与 v1.6 完全等价（全部 e2e 老路径）。
> **为什么必须 `restoreOnMount` 而不是「有记忆就恢复」**：整页刷新（F5 / `page.goto`）时浏览器会保留 `history.state` ⇒ `location.key` 与刷新前**相同**、记忆也在 ⇒ 若无条件恢复，`qa_16` B2-1/B2-1b（整页加载 → 全折叠只显顶层）会破。`restoreOnMount` 由 `useRestoreOnPop()` 决定（§4.5.2）。

`BankDetailPage`（唯一装机点）：

```tsx
// L293-299
const restoreOnPop = useRestoreOnPop();        // §4.5.2 的第二个导出（App 路由层未挂也能独立用）
…
<ChapterTree
  nodes={tree}
  onSelect={(node) => goChapter(node.key)}
  statMap={statMap}
  showStats
  defaultExpandDepth={0}
  persistKey={bankId}                  // v1.7：写 `medexam.ui.bankDetail.<bankId>`
  restoreOnMount={restoreOnPop}        // v1.7：仅应用内返回时恢复展开态
/>
```
> `showStats` 徽标（v1.5 进度口径）**不动**；错题本/设置页的树**不传**这两个 prop。

### 4.5 通用返回滚动恢复（C16）

#### 4.5.1 纯函数/存储模块 `src/core/scrollMemory.ts`

```ts
/**
 * 滚动位置记忆（v1.7，纯函数 + 存储封装）。不读写 DB。
 * 存储：**localStorage 键 `medexam.ui.scroll`**（复用 uiMemory 的安全读写；上限 20 条，按 LRU 淘汰最旧）。
 * 键 = react-router 的 location.key（历史条目级唯一）：POP 回退能命中老 key，重新进入/前进是新 key。
 */
export const SCROLL_STORE_KEY = 'scroll';          // uiKey('scroll') === 'medexam.ui.scroll'
export const SCROLL_MAX_ENTRIES = 20;              // PRD E4「环形上限 20 条」
/** 恒置顶前缀：答题页（滚动由 FR-G 独占）与成绩页（PRD E4 明确不纳入） */
export const HARD_TOP_PREFIXES: readonly string[] = ['/quiz/', '/exam-result/'];

export interface ScrollEntry { y: number; path: string }
export type ScrollStore = Record<string, ScrollEntry>;

export function scrollPathOf(pathname: string, search: string): string;      // `${pathname}${search || ''}`
export function shouldRestoreScroll(pathname: string): boolean;              // 命中 HARD_TOP_PREFIXES → false
export function normalizeScrollY(v: unknown): number;                        // 非有限/负 → 0；其余四舍五入
export function parseScrollStore(raw: string | null | undefined): ScrollStore;   // 损坏/非对象 → {}
export function serializeScrollStore(store: ScrollStore): string;
export function putScrollEntry(store: ScrollStore, key: string, entry: ScrollEntry, max?: number): ScrollStore;  // 纯函数，返回新对象 + 裁剪
export function dropScrollEntry(store: ScrollStore, key: string): ScrollStore;

/* 存储封装 */
export function readScrollStore(): ScrollStore;    // readUiState<ScrollStore>('scroll', {})
export function writeScrollStore(store: ScrollStore): void;   // writeUiState('scroll', store)
/** 命中且 path 相同 → 返回 y；否则 -1（不恢复） */
export function loadScrollEntry(key: string, path: string): number;
/** y <= 0 → 删除该条目；否则写入（含 path） */
export function saveScrollEntry(key: string, path: string, y: number): void;
export function clearScrollStore(): void;          // removeUiState('scroll')
```

```ts
export function shouldRestoreScroll(pathname: string): boolean {
  const p = String(pathname ?? '');
  return !HARD_TOP_PREFIXES.some((pre) => p === pre || p.startsWith(pre));
}
export function loadScrollEntry(key: string, path: string): number {
  if (!key) return -1;
  const e = readScrollStore()[key];
  if (!e || e.path !== path) return -1;      // path 不匹配 → 不误恢复
  const y = normalizeScrollY(e.y);
  return y > 0 ? y : -1;                     // 0 / 非法 → 不恢复（等价于置顶）
}
```
> `putScrollEntry` 裁剪策略：保留最近写入的 `max` 条（按写入顺序，超出的从前淘汰）。实现用「重插到末尾」以维持 LRU 序。
> **介质选择说明**：PRD E0 把滚动记忆也归到 `medexam.ui.*`，且验收 87 要求「恢复出厂设置后 `medexam.ui.*` 全部不存在」⇒ 放 `localStorage`（而非 `sessionStorage`）才能被同一次 `clearUiMemory()` 一并清掉。多标签互扰无害：键是 `location.key`（随机 UUID），不同标签不会撞。

#### 4.5.2 Hook `src/hooks/useScrollMemory.ts`

```ts
/**
 * 全局滚动记忆/恢复（挂在 AppRoutes，覆盖所有页面）。
 * - 路由变化瞬间：把「上一个 location.key」的窗口滚动位置写盘（用 scroll 事件缓存值，避免 DOM 换页后被浏览器 clamp 掉）。
 * - PUSH / REPLACE / 首次：置顶 0（并丢弃该 key 的旧记录）。
 * - POP：按 key + path 命中则恢复；否则置顶。
 * - 恢复用 rAF，内容高度不足时最多重试 2 帧，失败静默。
 */
export function useScrollMemory(): void;
```

```ts
export function useScrollMemory(): void {
  const location = useLocation();
  const navType = useNavigationType();       // 'POP' | 'PUSH' | 'REPLACE'
  const yRef = useRef(0);
  const keyRef = useRef('');
  const pathRef = useRef('');

  const path = scrollPathOf(location.pathname, location.search);

  // 缓存当前滚动位置（passive，仅内存）
  useEffect(() => {
    const onScroll = (): void => { yRef.current = Math.max(0, Math.round(window.scrollY || 0)); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    const prevKey = keyRef.current;
    const prevPath = pathRef.current;
    if (prevKey && prevKey !== location.key) saveScrollEntry(prevKey, prevPath, yRef.current);   // 离开前落盘
    keyRef.current = location.key;
    pathRef.current = path;

    const shouldRestore = navType === 'POP' && prevKey !== '' && shouldRestoreScroll(location.pathname);
    const y = shouldRestore ? loadScrollEntry(location.key, path) : -1;
    yRef.current = y > 0 ? y : 0;

    let tries = 0;
    const apply = (): void => {
      const target = y > 0 ? y : 0;
      if (target > 0) {
        const max = Math.max(0, (document.documentElement.scrollHeight || 0) - window.innerHeight);
        if (max + 1 < target && tries < 2) { tries += 1; requestAnimationFrame(apply); return; }
        window.scrollTo(0, Math.min(target, max));
      } else {
        window.scrollTo(0, 0);
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      }
    };
    const raf = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(raf);
  }, [location.key, navType, path]);
}
```
`App.tsx` 接线（L93-96）：

```ts
function AppRoutes(): JSX.Element {
  useAppBack();
  useScrollMemory();      // v1.7：全局滚动记忆/恢复
  return (<Routes>…</Routes>);
}
```

#### 4.5.3 第二个导出：`useRestoreOnPop()`（↔ `ChapterTree.restoreOnMount`）

```ts
/** 本页会话内已渲染过的 location.key 集合（模块级、只增；量级 = 一次使用的历史条目数） */
const seenKeySet = new Set<string>();

/**
 * 仅当「本次提交是 POP」且「这个 location.key 在本页会话内渲染过」时返回 true。
 * 首次/整页加载（含刷新，F5 后 history.state 仍保留同一个 key）→ key 不在集合 → false（走默认值）
 * PUSH / REPLACE → navType 非 POP → false
 * 应用内返回（点返回箭头 / 安卓返回键 / navigate(-1)）→ key 已渲染过 → true（可恢复记忆）
 */
export function useRestoreOnPop(): boolean {
  const location = useLocation();
  const navType = useNavigationType();
  const key = location.key;
  const seen = seenKeySet.has(key);
  useEffect(() => { seenKeySet.add(key); }, [key]);
  return navType === 'POP' && seen;
}
```
> 与 `useScrollMemory` 判据同源（它用「`prevKey !== ''`」区分首次，这里用「key 是否渲染过」）；两者都不会在整页加载时恢复，因此 `scrollY === 0` / 全折叠类既有基线（`qa_16` B1-1/B2-1/B5-3）继续成立。

验证点（写死，供 QA）：
1. **POP 回退**（`navigate(-1)` / 安卓返回 / `navigate(x)` 后的浏览器返回）：命中 → 恢复；未命中 → 置顶。
2. **PUSH / REPLACE / 首次**：置顶 0（`qa_16` B1-1 的 `scrollY === 0` 更稳）。
3. **答题页恒置顶**：`HARD_TOP_PREFIXES` 命中 → POP 也置顶（与 C16b 一致）。
4. **不无限重试**：最多 3 次 rAF（首次 + 2 重试），失败静默（不抛错、不 Toast）。
5. `page.goto('/#/x')` 场景（F14）：新 key + `navType=POP` + `prevKey` 非空时**可能**命中？——`loadScrollEntry` 要求 `path` 相同，而新 key 在 store 中不存在 ⇒ 返回 -1 ⇒ 置顶。安全。

---

## 5. 变更 5：错题本章节树（C17/C18）

### 5.1 `WrongPage` 改动（行号级）

| 行 | 现状 | 改动 |
|---|---|---|
| L23 附近 | — | `import { ChapterTree } from '../components/ChapterTree';`、`import { readWrongFilterState, writeWrongFilterState } from '../core/uiMemory';` |
| L29 | `import { chapterKey, matchChapter } from '../core/chapters';` | 改 `import { buildChapterTree, matchChapter } from '../core/chapters';`（`chapterKey` 不再使用） |
| L56-58 | `useState(false) / ([]) / ([])`（includeMastered/chapters/types） | 用「记忆装载 effect」覆盖（见下）；初始仍为默认值 |
| L87-102 `entries` 之后 | — | 新增 `const wrongTree = useMemo(() => buildChapterTree(entries.map((e) => e.question)), [entries]);` |
| L113-122 | `chapterOptions`（平铺 key + count） | **删除**（被 `wrongTree` 取代） |
| L165-167 `toggleChapter` | 朴素 toggle | 改**祖先吸收**（同设置页 L345-353），并写记忆 |
| L169-171 `toggleType` | 朴素 toggle | 写记忆 |
| L173-177 `clearFilter` | 三个 setState | 三个 setState + 写空态记忆 |
| L338-343 / L546-553 | `setIncludeMastered(false)` / `ToggleRow onChange={setIncludeMastered}` | 改 `applyIncludeMastered(v)`（写记忆） |
| L591-627 | 平铺章节按钮列表 | 改 `<ChapterTree … />`（见下） |

```ts
// 装载（放在 L75 的 settings 记忆 effect 之后；bankFilter 变化时按新 key 装载）
useEffect(() => {
  const mem = readWrongFilterState(bankFilter);
  setChapters(mem.chapters);
  setTypes(mem.types);
  setIncludeMastered(mem.includeMastered);
}, [bankFilter]);

// 写入
const persistFilter = (patch: Partial<{ chapters: string[]; types: string[]; includeMastered: boolean }>): void => {
  writeWrongFilterState(bankFilter, {
    chapters: patch.chapters ?? chapters,
    types: patch.types ?? types,
    includeMastered: patch.includeMastered ?? includeMastered,
  });
};
const toggleChapter = (nodeKey: string): void => {
  let next: string[];
  if (chapters.includes(nodeKey)) next = chapters.filter((k) => k !== nodeKey);
  else {
    const cleaned = chapters.filter(
      (k) => !(k === nodeKey || k.startsWith(`${nodeKey} / `) || nodeKey.startsWith(`${k} / `)),
    );
    next = [...cleaned, nodeKey];
  }
  setChapters(next);
  persistFilter({ chapters: next });
};
const toggleType = (type: string): void => {
  const next = types.includes(type) ? types.filter((t) => t !== type) : [...types, type];
  setTypes(next);
  persistFilter({ types: next });
};
const applyIncludeMastered = (v: boolean): void => { setIncludeMastered(v); persistFilter({ includeMastered: v }); };
const clearFilter = (): void => {
  setChapters([]); setTypes([]); setIncludeMastered(false);
  writeWrongFilterState(bankFilter, { chapters: [], types: [], includeMastered: false });
};
```

```tsx
{/* L600-626 替换 */}
{wrongTree.length === 0 ? (
  <p className="text-[12px] text-slate-400">暂无可选章节</p>
) : (
  <ChapterTree
    nodes={wrongTree}
    selectable
    selectedKeys={chapters}
    onToggle={(node) => toggleChapter(node.key)}
    defaultExpandDepth={0}
    focusKeys={chapters}
    emptyText="暂无可选章节"
  />
)}
```
> 一级行默认折叠（`defaultExpandDepth={0}`）；行右列自动渲染 `node.count`（**含子孙**，F9）灰底徽标；`focusKeys={chapters}` 仅在已有选中章节时一次性展开祖先链 + 居中（无选中 → 不展开、不滚动）。
> DOM 契约：不给行按钮加 `aria-label`（F16），不传 `showStats`（多选树保持无进度列/无「已答」文案），`data-chapter-key` 等既有属性不变。

---

## 6. 变更 6：切题回顶（C16b）

| 位置 | 改动 |
|---|---|
| `QuizPage` L324-347 `goTo` | 函数末尾追加 `scrollTopNow()`（三件套：`window.scrollTo(0,0)` + `documentElement.scrollTop=0` + `body.scrollTop=0`） |
| `QuizPage` L187-241 加载 effect | `setLoadState('ready')` 之后追加 `scrollTopNow()`（初始进入答题页也置顶） |
| `QuizPage` **不**对 `sheet` 开关调用 | 打开答题卡/字号/题目信息不算切题（弹层内部滚动各自独立） |

> 覆盖全部切题路径：上一题/下一题按钮、滑动、答题卡跳题、快刷/autoNext 自动跳转、重练跳题（全部走 `goTo`）。
> 与通用滚动恢复无冲突：同一路由内 `goTo` 不产生 `location` 变化；跨路由时由 `HARD_TOP_PREFIXES` 保证答题页恒置顶。
> `goTo` 内既有的 `setEssayRefOpen(false)` / `setExplainOpen(false)` / `setSessionIndex` 全部保留。

---

## 7. 版本号 v1.3（对外版本）

| 文件 | 行 | 改动 |
|---|---|---|
| `src/types/models.ts` | L84 | `export const APP_VERSION = 'v1.3';`（保留 L79-83 注释，把示例 `PRD v1.1 / v1.2 / v1.3` 说明改为「与需求迭代号 v1.7 不是同一序列」即可，可选） |
| `package.json` | L3 | `"version": "1.3.0"` |
| `android/app/build.gradle` | L10-11 | `versionCode 3` / `versionName "1.3"` |
| `src/core/__tests__/version.test.ts` | L9-16 | 断言语义不变，期望值改 `'v1.3'` / `'1.3.0'`（`${APP_VERSION.slice(1)}.0` 那行不动）；第三条（ProfilePage 三处引用 + 无 `1.0.0`）不动 |
| `README.md` / 文档索引 | — | 由主理人/文档流程更新（本 ARCH 不动） |
| `release/` | — | 构建产物命名 `release/medexam-v1.3.0-debug.apk`（由主理人在 `npm run android:apk` 后产出） |

**区分写死**：需求/文档迭代号 = **v1.7**（`docs/PRD-v1.7-*.md` / 本 ARCH）；应用与 APK 版本号 = **v1.3**（`APP_VERSION` / `package.json` / gradle）。

---

## 8. 改动文件清单（行号级）

| 文件 | 改动 | 估算 |
|---|---|---|
| `src/core/typeScope.ts`（**新**） | `TypeScopeOption` / `TypeScopeResult` / `TypeScopeCounts` / `typeRank` / `scopeTypeCounts` / `typeScopeOptions` | +85 |
| `src/core/quizNav.ts`（**新**） | `SWIPE_MIN_DX` / `SWIPE_RATIO` / `SWIPE_SUPPRESS_MS` / `SwipeOpts` / `resolveSwipe` / `nextInList` / `prevInList` / `nextTarget` / `prevTarget` | +75 |
| `src/core/uiMemory.ts`（**新**） | `UI_MEMORY_PREFIX` + 通用安全存储 5 个函数（含 `removeBankUiMemory`）+ 3 组类型化读写（practice / bankDetail / wrong） | +165 |
| `src/core/scrollMemory.ts`（**新**） | 常量（`SCROLL_STORE_KEY='scroll'` / `SCROLL_MAX_ENTRIES=20` / `HARD_TOP_PREFIXES`）+ 6 个纯函数 + 5 个存储封装（读写复用 `uiMemory` 的 `medexam.ui.scroll`） | +150 |
| `src/hooks/useScrollMemory.ts`（**新**） | `useScrollMemory()` + `useRestoreOnPop()`（§4.5.3） | +95 |
| `src/core/bankAdmin.ts` | L59-61 `deleteBank` 尾部 `removeBankUiMemory(id)`；L69-88 `clearAllData` 尾部 `clearUiMemory()`（C19） | +3 |
| `src/core/sheetView.ts` | **追加**（文件尾）：`wrongIndexes` / `wrongIndexesMerged`；补 `import { answerCellOf } from './answerView'` + `ProgressRow` 类型 | +30 |
| `src/core/answerView.ts` | **追加**（文件尾）：`retryCellOf` | +25 |
| `src/pages/PracticeSetupPage.tsx` | 两处 import；`scopedTypeOptions` / `typeSheetTotal` 两个 memo；L178-189 初始化改记忆；L199-211 effect 改记忆（+`applyChapters/applyTypes/applyMode`，含 URL 回写与空值清空）；L341-353 / L375-391 写记忆；L782 `data-type-sheet`；L783-795 / L796-824 弹层计数 + `data-type-*`（`data-type-count` 落在数字 `span`）；L786 / L835 / L865 清空改 `apply*` | +60 / −18 |
| `src/pages/QuizPage.tsx` | import（quizNav / sheetView / answerView / uiMemory，约 L27-48）；L77 后新增 2 个 state；refs 区新增 6 个 ref（`retryAnswersRef` / `retryOnRef` / `wrongIdxRef` / `mainRef` / `touchRef` / `suppressUntilRef`）与 3 处同步；L139-149 派生重写；L158 后 `wrongIdx` / `nextIdx` / `prevIdx`；L191 清重练；L324-347 `goTo` 回顶；L354-368 `scheduleAutoNext` 加 `onEnd`；L467-477 & L594-603 自动跳转目标；L487-495 / L497-527 / L529-544 / L546-561 / L563-609 五个入口加重练分支 + `swipeBlocked()` 守卫 + `judgeRetryChoice` / `judgeRetryEssay` / `clearRetry` / `toggleOnlyWrong` / `toggleRetry`；L625-651 清重练 + 写 mode 记忆；L656 `finishAndGo` 清重练；L670-679 `handleNext`；L892-896 `<main>` 四属性 + `ref` + 手势 + 提示条；L903-913 历史行条件（已随 `isHistorical`）；L939-945 快刷横幅文案；L986-1022 底部栏 `data-action` / disabled / 目标；L1041-1053 AnswerSheet 新 props；新增 3 个 touch handler + 1 个原生 `touchend` effect + `scrollTopNow` + 输入草稿分支 | +190 / −30 |
| `src/components/AnswerSheet.tsx` | L61-74 props +2；L76-85 解构 +2；L142-161 筛选行**末尾追加**重练按钮（不新建行） | +30 / −1 |
| `src/components/ChapterTree.tsx` | L14 import；L35-56 props 加 `persistKey?` / `restoreOnMount?`；L127-139 解构 + `override` 初值条件读记忆；L157 后新增持久化 effect（带 `firstWriteRef` 防整页加载清空）；L322-328 徽标 `span` 加 `data-node-count={count}` | +25 / −2 |
| `src/pages/BankDetailPage.tsx` | L293-299 追加 `persistKey={bankId}` / `restoreOnMount={restoreOnPop}`；新增 `const restoreOnPop = useRestoreOnPop();` 与 import（+3 行） | +5 |
| `src/pages/WrongPage.tsx` | import 3 处；新增 `wrongTree` memo；L56-58 后加装载 effect；删除 `chapterOptions`（L113-122）；`toggleChapter`/`toggleType`/`clearFilter`/`applyIncludeMastered` 改写；L338-343 / L550-553 换 handler；L591-627 换 `<ChapterTree>` | +60 / −45 |
| `src/App.tsx` | L8-14 import 区加 `import { useScrollMemory } from './hooks/useScrollMemory';`；L93-96 `AppRoutes` 内 `useAppBack();` 后追加 `useScrollMemory();` | +3 |
| `src/types/models.ts` | L84 `APP_VERSION = 'v1.3'` | +1 / −1 |
| `package.json` | L3 `"version": "1.3.0"` | +1 / −1 |
| `android/app/build.gradle` | L10-11 `versionCode 3` / `versionName "1.3"` | +2 / −2 |
| `src/core/__tests__/typeScope.test.ts`（**新**） | 10 条（§11-A） | +120 |
| `src/core/__tests__/quizNav.test.ts`（**新**） | 20 条（§11-B，含 `SWIPE_SUPPRESS_MS === 300` 与边界矩阵） | +150 |
| `src/core/__tests__/uiMemory.test.ts`（**新**） | 16 条（§11-C） | +170 |
| `src/core/__tests__/scrollMemory.test.ts`（**新**） | 12 条（§11-D） | +140 |
| `src/core/__tests__/answerView.test.ts` | 追加 4 条 `retryCellOf`（§11-E） | +40 |
| `src/core/__tests__/sheetView.test.ts` | 追加 4 条 `wrongIndexes*`（§11-F） | +45 |
| `src/core/__tests__/version.test.ts` | 期望值改 v1.3 / 1.3.0（§7） | +2 / −2 |
| `README.md` | 版本号说明段 / APK 段（`medexam-v1.3.0-debug.apk` + 字节数 + SHA-256）/ 历史包段（`v1.1.0` 降级为历史包）/ 文档索引加 v1.7 三件套 | 文档流程，**不属代码任务** |
| `src/db/db.ts` / `src/db/repo.ts` / `src/core/session.ts` / `src/core/scope.ts` / `src/core/chapters.ts` / `src/core/exam.ts` / `src/core/redo.ts` / `src/core/stats.ts` / `HomePage.tsx` / `SettingsPage.tsx` / `ProfilePage.tsx` / `QuestionCard.tsx` / `Sheet.tsx` / `e2e/**` | **不改** | 0 |

> `SettingsPage.tsx` **不改**：恢复出厂清记忆由 `core/bankAdmin.clearAllData()` 尾部 `clearUiMemory()` 完成（C19），页面层保持「只调 core」。
> `QuestionCard.tsx` **不改**（C10）：重练态不靠改 `judged` 语义，而靠 `cell` 遮蔽 + 两个独立提示行。

**类型变更小结**：`types/models.ts` 只改 `APP_VERSION` 一个常量；`Session` / `ProgressRow` / `ScopeFilter` / `Settings` / `Bank` / `Question` **零字段变化**；新类型全部落在新模块（`TypeScopeOption` / `TypeScopeResult` / `TypeScopeCounts` / `SwipeOpts` / `PracticeUiState` / `WrongFilterUiState` / `ScrollEntry` / `ScrollStore`）与既有模块新增函数签名（`AnswerSheetProps` +2 可选、`ChapterTreeProps` +2 可选）。**新增的导出函数 14 个、`localStorage` 键 4 个、`data-*` 钩子 9 个**；全部为**追加**，无删除、无重命名、无默认值语义改动。⇒ DB / 备份 / 自动备份 / 迁移完全不受影响。

---

## 9. 关键数据结构与接口（类图）

```mermaid
classDiagram
  class TypeScopeModule {
    <<pure>>
    +typeRank(type) number
    +scopeTypeCounts(questions, chapters) TypeScopeCounts
    +typeScopeOptions(questions, chapters, bankTypeCounts) TypeScopeResult
  }
  class TypeScopeResult {
    +TypeScopeOption[] options
    +number total
    +boolean scoped
  }
  class QuizNavModule {
    <<pure>>
    +SWIPE_MIN_DX = 60
    +SWIPE_RATIO = 1.5
    +SWIPE_SUPPRESS_MS = 300
    +resolveSwipe(dx, dy, opts) string
    +nextInList(list, from) number
    +prevInList(list, from) number
    +nextTarget(items, wrongIdx, from, onlyWrong) number
    +prevTarget(items, wrongIdx, from, onlyWrong) number
  }
  class SheetViewModule {
    <<pure>>
    +countWrong(items, answers) number
    +sheetRows(items, answers, onlyWrong) SheetRow[]
    +wrongIndexes(items, answers) number[]
    +wrongIndexesMerged(items, sessionAnswers, progressByKey, useGlobal) number[]
  }
  class AnswerViewModule {
    <<pure>>
    +answerCellOf(key, sessionAns, prog, useGlobal) AnswerCell
    +buildMergedAnswers(items, sessionAnswers, progressByKey, useGlobal) Record
    +retryCellOf(key, ans) AnswerCell
  }
  class UiMemoryModule {
    +readUiState(key, fallback) T
    +writeUiState(key, value) void
    +removeUiState(key) void
    +clearUiMemory() void
    +removeBankUiMemory(bankId) void
    +readPracticeState(bankId) PracticeUiState
    +patchPracticeState(bankId, patch) void
    +readExpandState(bankId) Record
    +writeExpandState(bankId, map) void
    +readWrongFilterState(bankFilter) WrongFilterUiState
    +writeWrongFilterState(bankFilter, state) void
  }
  class BankAdminModule {
    +deleteBank(id) void
    +clearAllData() void
  }
  class ScrollMemoryModule {
    <<pure+storage>>
    +shouldRestoreScroll(pathname) boolean
    +loadScrollEntry(key, path) number
    +saveScrollEntry(key, path, y) void
  }
  class UseScrollMemoryHook {
    <<hook>>
    +useScrollMemory() void
    +useRestoreOnPop() boolean
  }
  class QuizPageState {
    +boolean onlyWrong
    +boolean retryOn
    +Record retryAnswers
    +boolean retryActive
    +number[] wrongIdx
    +number nextIdx
    +number prevIdx
  }
  class ChapterTreeProps {
    +string[] nodes
    +boolean selectable
    +string[] selectedKeys
    +number defaultExpandDepth
    +string[] focusKeys
    +string persistKey
    +boolean restoreOnMount
  }
  QuizPageState ..> QuizNavModule : nextTarget/prevTarget
  QuizPageState ..> SheetViewModule : wrongIndexesMerged
  QuizPageState ..> AnswerViewModule : retryCellOf
  ChapterTreeProps ..> UiMemoryModule : read/writeExpandState
  UseScrollMemoryHook ..> ScrollMemoryModule : load/saveScrollEntry
  BankAdminModule ..> UiMemoryModule : clearUiMemory/removeBankUiMemory
  UiMemoryModule ..> TypeScopeModule : 无（并列）
```

---

## 10. 关键调用流程（时序图）

```mermaid
sequenceDiagram
  participant U as 用户
  participant QP as QuizPage
  participant AS as AnswerSheet
  participant RN as core/quizNav
  participant SV as core/sheetView
  participant AV as core/answerView
  participant UM as core/uiMemory
  participant DB as Dexie(sessions)
  participant SCM as useScrollMemory

  Note over QP: 进入答题页：loadState -> ready（scrollTopNow 置顶）
  U->>AS: 打开答题卡 -> 点「只看错题」
  AS->>QP: onToggleOnlyWrong() -> toggleOnlyWrong()
  QP->>SV: wrongIndexesMerged(items, answers, progressMap, mergeGlobal)
  SV-->>QP: [2,4]（错题原始下标升序）
  QP->>AS: retryOn=false（按钮可点，wrongCount>0）
  U->>AS: 点「错题重练」data-action=retry-wrong
  AS->>QP: onToggleRetry() -> toggleRetry()
  QP->>QP: setRetryOn(true) / retryAnswers={}
  alt 当前 index 不在 wrongIdx
    QP->>RN: nextInList / wrongIdx[0]
    QP->>DB: setSessionIndex(sessionId, 2)   %% 仅导航写库
    QP->>QP: goTo(2) -> scrollTopNow()
  end

  U->>QP: 点选项（快刷单选）/ 提交答案（多选）
  QP->>AV: isCorrect(sel, question.answer) / retryCellOf(key, retryAnswers[key])
  QP->>QP: setRetryAnswers({[key]: {selected, correct, ts}})   %% 不写库
  QP->>RN: nextInList(wrongIdx, fromIndex)
  alt 快刷答对（600ms）/ autoNext（1100ms）
    QP->>QP: scheduleAutoNext(delay, fromIndex, target, 'none')
    QP->>QP: goTo(target) -> scrollTopNow()
  end

  U->>QP: 左滑（dx=-90,dy=12）—— 原生 touchend(passive:false) 先执行
  QP->>RN: resolveSwipe(-90,12) -> 'next'
  QP->>QP: e.preventDefault() + suppressUntilRef = now+300ms   %% 选项/提交/收藏守卫
  QP->>RN: nextTarget(items, wrongIdx, index, onlyWrong)
  QP->>QP: goTo(target) -> scrollTopNow()

  U->>AS: 再点「只看错题」关闭
  AS->>QP: toggleOnlyWrong() -> onlyWrong=false
  QP->>QP: clearRetry()（retryOn=false, retryAnswers={}）

  Note over QP,SCM: 返回上一页（navigate(-1) -> POP）
  SCM->>UM: 无（滚动存 localStorage `medexam.ui.scroll`）
  SCM->>SCM: loadScrollEntry(prevKey, path) -> 恢复 y / 置顶
```

---

## 11. 单元测清单（vitest，node 环境；全部纯函数驱动）

> 现状基线：**24 文件 / 303 条全绿**（含 `version.test.ts`）。本轮新增 4 个测试文件 + 追加 2 个既有文件；**唯一需要改既有断言的文件 = `version.test.ts`**（期望值 v1.3 / 1.3.0，结构守护不变）。`scopeTypeCounts` 与 `typeScopeOptions` 共用同一批 fixture（两张表，A 组覆盖两者）。

### A. `src/core/__tests__/typeScope.test.ts`（新，12 条）

| # | 用例 | 断言 |
|---|---|---|
| 1 | `chapters` 未传/`[]` | `scoped=false`；`total === questions.length`；各题型 count = 全库口径 |
| 2 | 选顶层章节 key（含子章节） | 只统计 `matchChapter` 命中的题；`total` = 命中数 |
| 3 | 选多个章节（父+子同时传入） | 并集计数、不重复（同一题只算一次） |
| 4 | 章节内某题型 0 题 | 该项仍在 `options` 中且 `count === 0`（列表来自 `bankTypeCounts`） |
| 5 | `bankTypeCounts` 有整库计数但与 questions 不一致 | 展示用整库非零键，count 用范围内实数 |
| 6 | `bankTypeCounts` 缺失/`null` | `options` 从 questions 推导（不抛错） |
| 7 | 排序 | `TYPE_ORDER` 顺序 → `''` 未分类最后 → 未知码（如 `'ZZ'`）排 99 |
| 8 | 空 `questions` | `total=0`；有 `bankTypeCounts` 时 `options` 全为 0 |
| 9 | 不存在的章节 key | `total=0`；`options` 全 0（列表不变）；不抛错 |
| 10 | 纯度 | 入参 `questions` / `chapters` / `bankTypeCounts` 调用前后 `JSON.stringify` 相等；文件不 import `db` |
| 11 | `scopeTypeCounts(qs, ['A'])` 直接调用 | `scoped === true`；`Object.values(counts)` 全为 > 0 的整数且求和 === `total`；未分类题计入 `counts['']` |
| 12 | `scopeTypeCounts` × `typeScopeOptions` 交叉 | 同入参下 `Σ options.count === scopeTypeCounts(...).total`（验收 60 的 `ΣN = 220` 恒等式）；`options.length ≥ Object.keys(counts).length` |

### B. `src/core/__tests__/quizNav.test.ts`（新，20 条）

| # | 用例 | 断言 |
|---|---|---|
| 1 | `resolveSwipe(-80, 10)` | `'next'`（左滑） |
| 2 | `resolveSwipe(80, -10)` | `'prev'`（右滑） |
| 3 | `resolveSwipe(-59, 0)` / `(59, 0)` | `'none'`（阈值 60 未达） |
| 4 | `resolveSwipe(-60, 0)` | `'next'`（阈值边界，含等号） |
| 5 | `resolveSwipe(-90, 60)` | `'next'`（`|dx| === 1.5|dy|` 边界） |
| 6 | `resolveSwipe(-90, 61)` | `'none'`（过于竖直） |
| 7 | `resolveSwipe(0, -200)` / `(0, 200)` | `'none'`（纯垂直滚动） |
| 8 | `resolveSwipe(NaN, 0)` / `(Infinity, 0)` / `(0,0)` | `'none'`（非法值不抛错） |
| 9 | 自定义 `opts`（`{minDx:30, ratio:1}`） | 按入参生效（不修改常量） |
| 10 | `nextInList([2,4], 0)` / `(…,1)` / `(…,2)` | `2` / `2` / `4` |
| 11 | `nextInList([2,4], 4)` / `([], 0)` / `(…, -1)` | `-1` / `-1` / `2`（from=-1 取最小） |
| 12 | `prevInList([2,4], 4)` / `(…,2)` / `(…,5)` | `2` / `-1` / `4` |
| 13 | `prevInList([], 3)` / `([2,4], 0)` | `-1` / `-1` |
| 14 | `nextTarget(items5, [], 1, false)` / `(…,4,false)` | `2` / `-1` |
| 15 | `prevTarget(items5, [], 2, false)` / `(…,0,false)` | `1` / `-1` |
| 16 | `nextTarget(items5, [2,4], 0, true)` / `(…,2,true)` / `(…,4,true)` | `2` / `4` / `-1`（当前不在集合时同规则） |
| 17 | `prevTarget(items5, [2,4], 4, true)` / `(…,2,true)` / `(…,0,true)` | `2` / `-1` / `-1` |
| 18 | 边界与纯度 | 空 `items` → 两种模式都 `-1`；`wrongIdx` 未被修改；不 import `db` |
| 19 | 阈值常量 | `SWIPE_MIN_DX === 60`、`SWIPE_RATIO === 1.5`、`SWIPE_SUPPRESS_MS === 300`（改动即红，钉住主理人裁决与 PRD FR-B） |
| 20 | 验收 65/66 的字面用例 | `resolveSwipe(-120,0)='next'`、`(-40,0)='none'`、`(80,70)='none'`、`(-90,30)='next'`、`(120,0)='prev'` |

### C. `src/core/__tests__/uiMemory.test.ts`（新，16 条）

| # | 用例 | 断言 |
|---|---|---|
| 1 | `uiKey('practice.b1')` / `uiKey('x')` | `'medexam.ui.practice.b1'` / `'medexam.ui.x'`（前缀 `medexam.ui.`） |
| 2 | `writeUiState` / `readUiState` 往返（对象、数组、字符串、数字、布尔） | 深等 |
| 3 | 未写过 → fallback（含 `null` / `[]` / `{}` fallback 原样返回） | 等值且不抛 |
| 4 | 存储里是坏 JSON（`'{'`） | 返回 fallback，不抛 |
| 5 | 写入值 `undefined` / 循环引用 | 不抛、不写（read 仍回 fallback） |
| 6 | `removeUiState` 后读回 fallback | 等值 |
| 7 | `localStorage` 抛错（桩：`getItem/setItem` throw）→ 降级内存 Map 仍可读写 | 往返一致、不抛 |
| 8 | `clearUiMemory()` 只清 `medexam.ui.*` 命名空间，不动其它 key（有 localStorage 桩时断言） | 其它 key 保留 |
| 9 | `readPracticeState('b1')` 无记忆 | `null` |
| 10 | `patchPracticeState` 只改指定字段，其余字段保留；首次 patch 以 `{[], [], 'seq'}` 为底 | 深等 |
| 11 | `readPracticeState` 清洗：`mode` 非法 → `'seq'`；`chapters/types` 含非字符串/空白 → 被剔除；非对象值 → `null` | 见上 |
| 12 | `readWrongFilterState` / `writeWrongFilterState` 往返 + 缺省 `{[], [], false}`；两个 `bankFilter` 互不覆盖（单键分桶） | 深等 |
| 13 | `readExpandState` / `writeExpandState`：非布尔值被剔除；无记忆 → `{}`；纯函数/无 db 依赖 | 见上 |
| 14 | `removeBankUiMemory('b1')`：`practice.b1` / `bankDetail.b1` 被删、`wrong` 里 `['b1']` 桶被删；`practice.b2` 与 `wrong['all']` 保留（C19） | 见上 |
| 15 | `clearUiMemory()` 后：`localStorage` 中不存在任何 `medexam.ui.` 前缀键（验收 87「恢复出厂设置后 `medexam.ui.*` 全部不存在」） | 见上 |
| 16 | 四个键名 fixture | `practiceMemoryKey('nb')==='practice.nb'`、`expandMemoryKey('nb')==='bankDetail.nb'`、`uiKey('wrong')`、`uiKey('scroll')`（钉住 §0.2 #5 的键名契约） |

### D. `src/core/__tests__/scrollMemory.test.ts`（新，12 条）

| # | 用例 | 断言 |
|---|---|---|
| 1 | `scrollPathOf('/bank/x', '?a=1')` / `('/bank/x', '')` | `'/bank/x?a=1'` / `'/bank/x'` |
| 2 | `shouldRestoreScroll('/quiz/s-1')` / `('/exam-result/e1')` | `false` / `false`（恒置顶：答题页 + 成绩页） |
| 3 | `shouldRestoreScroll('/practice/p1')` / `('/')` / `('/wrong')` | 全 `true` |
| 4 | `normalizeScrollY(-5)` / `(NaN)` / `(12.6)` / `('30')` | `0` / `0` / `13` / `30` |
| 5 | `parseScrollStore(null)` / `('{')` / `('[]')` / `('{"k":{"y":1,"path":"/p"}}')` | `{}` / `{}` / `{}` / 原样 |
| 6 | `putScrollEntry` 返回新对象（原对象未变）+ 同 key 覆盖 + 超 `max` 裁剪最旧 | 见上 |
| 7 | `dropScrollEntry` 删除指定 key，其余保留 | 见上 |
| 8 | `serializeScrollStore` → `parseScrollStore` 往返一致 | 深等 |
| 9 | `saveScrollEntry` / `loadScrollEntry`：同 key 同 path → y；同 key 异 path → `-1`；未知 key → `-1` | 见上 |
| 10 | `saveScrollEntry(key, path, 0)` → 该条目被删除（load 返回 -1） | 见上 |
| 11 | `clearScrollStore()` 后 load 全 `-1`；node 环境（无 `localStorage`）自动走内存 Map，往返一致 | 见上 |
| 12 | `SCROLL_MAX_ENTRIES === 20` 且写入第 21 条后最早的 key 被淘汰；`SCROLL_STORE_KEY === 'scroll'`（⇒ `uiKey` 得 `medexam.ui.scroll`） | 见上 |

### E. `src/core/__tests__/answerView.test.ts` 追加（4 条，`retryCellOf`）

1. `retryCellOf('k', undefined)` → `undefined`（未重练）。
2. `{selected:'A',correct:true,ts:1}` → `status:'correct'`, `correct:true`, `source:'session'`。
3. `{selected:'A',correct:false,ts:2}` → `status:'wrong'`, `correct:false`。
4. `{selected:'AB',correct:null,ts:3}` → `status:'judging'`；`{selected:'',correct:null}` → `status:'unanswered'`。

### F. `src/core/__tests__/sheetView.test.ts` 追加（4 条，错题下标集合）

1. `wrongIndexes(items, answers)` === `sheetRows(items, answers, true).map(r => r.index)`。
2. `wrongIndexesMerged`（会话无作答、`progress` 里 [3,5] 题 `lastCorrect:false, attempts>0`）= `[2,4]`，且 === `sheetRows(items, buildMergedAnswers(...), true).map(r => r.index)`（同源契约）。
3. `useGlobal=false` 时 `wrongIndexesMerged` 只认会话答案（历史错题不入选）。
4. 空 `items` / 全对 / 空 `answers` → `[]`；`judging`（`correct:null`）不入选。

**总量**：4 新文件（12 + 20 + 16 + 12 = 60 条）+ 追加 2 文件（4 + 4 = 8 条）= **28 文件 / 约 371 条**（原 24 / 303，其中 `version.test.ts` 3 条改期望值）。

---

## 12. 测试钩子（DOM 契约：只增不改）

| 目标 | 选择器 | 说明 |
|---|---|---|
| 题型弹层容器 | `[data-type-sheet="1"]` | 新增（PRD A3；落在既有内容 `div` 上，不新增层级） |
| 题型弹层「全部题型」 | `[data-type-option="all"]`，其**后代** `[data-type-count]`（`textContent` 为纯数字字符串，如 `"220"`） | 新增 |
| 题型弹层各题型项 | `[data-type-option="A1"\|…\|"blank"]`，其后代 `[data-type-count="<n>"]` | 新增；`blank` = 未分类（避免与 `all` 冲突）；可见文本仍 `{n} 题` |
| 答题页滑动容器 | `main[data-swipe-area="1"][data-swipe-root="1"]` | 新增（两个属性同时输出；与既有 `main[data-merge-global]` / `data-answer-status` 并存） |
| 答题页重练态 | `main[data-retry-mode="1\|0"]` | 新增 |
| 重练提示条 | `[data-retry-banner="1"]`，文案固定「错题重练中：本次作答不保存、不计入统计」 | 新增 |
| 原错题记录行 | `[data-retry-original="wrong\|correct"]` + `data-original-selected="<sel>"` | 新增（仅重练待答时渲染） |
| 重练按钮 | `[data-action="retry-wrong"]`、`aria-pressed="true\|false"`、文案「错题重练」 | 新增（**位于答题卡筛选行内、右侧小字之后**，C11） |
| 底部翻页按钮 | `[data-action="prev"]` / `[data-action="next"]` | 新增（PRD FR-C3） |
| 章节树计数徽标 | `[data-node-count="<n>"]`（`ChapterTree` 非 `showStats` 徽标 span） | 新增（设置页章节弹层 + 错题本筛选弹层共用；`showStats` 进度徽标不加） |
| 答题卡既有钩子 | `[data-filter="wrong"]`、`[data-state]`、`[data-answered]`、`[data-mode]`、`[data-chapter-key]`、`[data-chapter-expanded]`、`[data-chapter-anchor]`、`[data-chapter-tree]`、`[data-chapter-stat]`、`[data-chapter-bar]`、`[data-seg]`、`[data-answer-source]`、`[data-recent-session]`、`[data-recent-chapter]` | **全部保持不变** |
| 滚动记忆 | 无 DOM 钩子（纯行为）；调试可选在 `<AppShell>` 加 `data-scroll-memory="1"`（**可不加**，避免无意义 DOM 变更） | 建议不加 |
| 离线数据 | `localStorage` 4 键：`medexam.ui.practice.<bankId>` / `medexam.ui.bankDetail.<bankId>` / `medexam.ui.wrong`（内部 `{[bankFilter]:{chapters,types,includeMastered}}`）/ `medexam.ui.scroll`（内部 `{[location.key]:{y,path}}`） | QA 可直接读写/清理（`removeItem` 或 `localStorage.clear()`） |

> 严禁改动：`data-chapter-*` 全部属性、`data-recent-chapter`、`data-answer-source`、`data-merge-global`、`data-answer-status`、`data-state`/`data-answered`、`data-filter="wrong"`、章节名 span 的 `truncate leading-snug`、行按钮**无 `aria-label`**（F16）。

---

## 13. 回归风险与 e2e 影响（逐脚本）

### 13.1 必须改（本轮语义变更）

| 脚本 / 断言 | 现状 | 预期 |
|---|---|---|
| `qa_18_redo.cjs` **V13-V1** | `package.json version = 1.1.0` | → `1.3.0` |
| `qa_18_redo.cjs` **V13-V2** | `models.ts APP_VERSION = v1.1` | → `v1.3` |
| `qa_18_redo.cjs` **V13-V6** | `versionCode 2 / versionName "1.1"` | → `versionCode 3 / versionName "1.3"` |
| `qa_18_redo.cjs` **V13-V7 / V13-V8 / V13-V12 / V13-V13** | 文案含 `版本 v1.1` / `医考智练 v1.1` | → `v1.3`（截图名 `15-profile-footer-v1.1` / `16-about-version-v1.1` 建议重命名） |
| `qa_21_wrong_filter.cjs` **V14W-4.2** | onlyWrong 开启时「上一题」= 全量 → index 1 | → 无更早错题 → 按钮 `disabled`（`prevIdx = -1`），停在 index 2 |
| `qa_21_wrong_filter.cjs` **V14W-4.3** | onlyWrong 开启时连续「下一题」→ index 3（答对题） | → `下一题` = index 4（第 5 题，错题），再点无更后错题 → `disabled` |
| `qa_21_wrong_filter.cjs` **V14W-5.2** | 依赖上面走到「第 4 题（不在错题集合）」→ 宫格无 ring | → 需按新语义重写（例：先点宫格题号 3 → 再点「下一题」→ 第 5 题；或直接断言「不在集合时无 ring」改为「跳到集合内」） |
| `qa_25_v16_chapter_focus.cjs` **V16B-3.2** | `toSetup(BANK)`（无参数）后 `章节卡片 === 全部章节` | → S1/S2 的 UI 选章**与 URL `?chapter=`**都会写入 `medexam.ui.practice.builtin-neike` ⇒ 无参数再进入时卡片 = 上次所选 ⇒ **需在 S3 前清记忆**（`page.evaluate(() => localStorage.removeItem('medexam.ui.practice.builtin-neike'))` + `L.go`）或改用 `?chapter=&type=&mode=`；也可在弹层点「全部章节 / 清空已选章节」 |
| `qa_05_wrong.cjs` 章节筛选段 | 平铺路径清单，直接点含 `消化系统疾病` 的按钮 | → 章节区改**层级树、默认只渲染一级**：若 `消化系统疾病` 是二级章节，需**先点其父级箭头展开**（`[data-chapter-expanded]`），否则该按钮不存在。建议把定位改为「先展开一级 → 点目标节点」，语义断言（`章节：` 标签 / `完成（N 题）` / 列表行数）不变 |
| `qa_16_bankdetail.cjs` **B1-1 / B2-1 / B2-1b / B5-3** | 整页加载（`page.goto`）→ 全折叠 + `scrollY === 0` | **预期继续通过**（`restoreOnMount = useRestoreOnPop()` 在整页加载时为 `false`，`HARD_TOP_PREFIXES` 无关）；仅当 QA 新增「详情内点击 → 返回」用例时按新口径断言（展开态 + 滚动恢复） |
| `qa_18_redo.cjs` / `qa_01_banks.cjs:80` / `qa_08_exam.cjs:25` / `qa_23_chapter_progress.cjs:1011` / `qa_17b_migrate.cjs:188` / `qa_desktop.cjs` | 隐含前提「`/practice/:bankId` 无参数 = 全部章节 / 全部题型 / 顺序练习」 | 若脚本内**先**通过 UI 或 `?chapter=` 选过章节/题型，之后再无参数进入会恢复记忆 ⇒ 按 §13.2 处理（脚本开头清 `medexam.ui.*`，或显式传 `?chapter=&type=`） |
| `qa_20_shared_progress.cjs` **V14S-5.9** | `toSetup('mode=seq')` 后断言「整库 8678 题、无继续上次」 | 前一步 `chapter=CH_B` 已入记忆 ⇒ 会得到 CH_B 范围。修法：改 `toSetup('chapter=&type=&mode=seq')`（空值强制清空 + 清记忆） |
| `qa_26_v16_recent_label.cjs` **V16C-4.0 / V16C-5.0** | `toSetup(BANK)`（无参数）后在章节弹层勾 2 / 3 个章节，断言卡片恰为「麻醉、骨肿瘤」 | S2/S3 的 `chapter=` 已入记忆 ⇒ 勾选结果会多出旧章节。修法：S4/S5 的 `toSetup` 前清 `medexam.ui.practice.<bankId>`，或改 `toSetup(BANK, 'chapter=&type=')` |
| `qa_23_chapter_progress.cjs` **V15-11.x**（S11，`L.go('/practice/'+cb)` 无参数） | 前序 `V15-1.13` 点过章节名（带 `?chapter=`） | 记忆里已有章节 ⇒ 弹层打开时 `focusKeys` 非空会**自动展开祖先链**；`V15-11.2/11.3`（无进度条、灰底徽标 5/10）预期仍通过，但需实跑确认；必要时在 S11 前清记忆 |

### 13.2 需在脚本前置「清盘」的（建议 QA 统一加）

| 脚本 | 原因 | 建议 |
|---|---|---|
| `qa_16_bankdetail.cjs`（profile `.qa-v11-run`，**无** `resetOriginData`） | 新版给 `BankDetailPage` 加了**章节展开态记忆**；若上次运行留下展开态，`B2-1 / B2-1b`（默认全折叠、8 个顶层节点）会失败（本脚本自身结尾会折叠回去，理论安全；且 `restoreOnMount` 在整页加载恒 `false`） | 运行前清 `medexam.ui.*`（或整库 `localStorage.clear()`）；**不要**改脚本断言语义 |
| `qa_25_v16_chapter_focus.cjs` | `resetOriginData` 已 `localStorage.clear()`，但**脚本内**跨步骤共享记忆（S1/S2 选章 → S3 期望全章） | 在 S3 前 `localStorage.removeItem('medexam.ui.practice.builtin-neike')`（或改 `toSetup` 传带空值参数的 URL） |
| `qa_21_wrong_filter.cjs` | 本脚本只用同一个题库、且不通过 UI 选章节/题型（`toSetup` 传全部参数）⇒ 记忆恒为空 | 无需额外处理；但其 V14W-4.2/4.3/5.2 需按 §13.1 改写 |
| 任何**复用老 profile** 又不重置的脚本 | 页面记忆会让「进入设置页默认全量」不再成立 | 建议在 `qa_v16_lib.toSetup` 或各脚本前置加清理前缀（`localStorage.removeItem('medexam.ui.practice.'+bankId)`，或 `Object.keys(localStorage).filter(k=>k.startsWith('medexam.ui.')).forEach(k=>localStorage.removeItem(k))`）；新写脚本建议统一 `resetOriginData` |

> 通用清盘片段（QA 可直接粘）：
> ```js
> await page.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('medexam.ui.')).forEach((k) => localStorage.removeItem(k)); });
> ```
> 或「强制默认」深链：`/#/practice/<bankId>?chapter=&type=&mode=seq`（PRD E3 的空值语义）。

### 13.3 结论为「不需改、仅回归」的脚本

| 脚本 | 依赖点 | 结论 |
|---|---|---|
| `qa_01 / qa_03 / qa_04 / qa_06 / qa_07 / qa_08 / qa_09 / qa_10 / qa_11 / qa_12 / qa_13` | 与本轮无交集；`qa_12` 11 页无横向溢出 | 仅回归；`qa_12` 的 `/wrong` 页：章节树行 `truncate` + `min-w-0 flex-1` ⇒ 不溢出 |
| `qa_02_quiz.cjs` | 题型徽标、选项、提交 | 不受影响（`QuestionCard` 未改） |
| `qa_05_wrong.cjs` | 错题本筛选弹层：`sheet.locator('button').filter({hasText:/消化系统疾病/}).first().click()`、`完成（N 题）`、`章节：` chip | **需要点一次箭头**（见 §13.1）：若目标章节是二级，默认折叠下该按钮不存在。其余语义（`章节：` 标签 / 完成计数与列表行数一致）不变；`toggleChapter` 祖先吸收后选顶层 = 选其全部子孙 |
| `qa_14_recite.cjs` | 背题零变更、`共 N 题 · 背题模式不计入统计` | **不改**（`recite` 分支一字未动；重练按钮 `!recite` 隐藏） |
| `qa_15_quick.cjs` | 快刷点选即判 + **600ms** 自动下一题 | **不改**（`onlyWrong` 恒 false ⇒ 仍走 `nextOpenIndex`；延时数值未变） |
| `qa_17 / qa_17b / qa_17_auto_backup` | 表结构 / 迁移 / 自动备份 payload | **不改**（零 schema/字段变更；`uiMemory` 不进 DB 与备份） |
| `qa_19_mode_switch.cjs` | 切模式只改 `mode/signature`、Toast | **不改**（新增的只有 `clearRetry()` 与 `patchPracticeState`，均不写库、不改 `items/answers/index`） |
| `qa_20_shared_progress.cjs` | 共享会话复用、`继续上次`、`toSetup('mode=seq')` 期望全库 | 恢复/共享/签名逻辑**不改**；但 `V14S-5.9` 一条受记忆影响（§13.1）——该脚本几乎每步都带 `chapter=`/`type=`，记忆会被写入 |
| `qa_22_redo_grey.cjs` | 同页置灰 | 不改 |
| `qa_23_chapter_progress.cjs` | 设置页多选树无进度列 / 无「已答」/ 灰底徽标 5、10 | **不改**（`showStats` 未传；弹层未选中章节时 `focusKeys` 为空、展开态与 v1.6 一致） |
| `qa_24_v16_sync.cjs` | 合并答案视图、历史提示行、答题卡合并统计 | **不改**（`onlyWrong`/`retry` 全程 false ⇒ `cell === baseCell`、`isHistorical` 语义不变；`data-merge-global` 不变） |
| `qa_26_v16_recent_label.cjs` | 最近记录章节文案 | 记录/文案逻辑**不改**；`V16C-4.0 / 5.0` 受记忆影响（§13.1） |
| `qa_reg_v11_regression` / `qa_reg_v11_timing` | autoNext ≥1s、顺序练习 | **不改**（1100ms 延时与目标不变；`onlyWrong=false`） |

### 13.4 机制性风险清单（工程师自检）

1. **`mergedAnswers` 门控（F5）**：底部按钮/滑动/重练**不得**读 `mergedAnswers`，必须读 `wrongIdx`（`wrongIndexesMerged`）。若误用，答题卡关闭时 `onlyWrong` 导航会全部失效（`wrongIdx` 变空）。
2. **`wrongIdx` 只在 `onlyWrong === true` 时计算**（`useMemo` 门控）：2 万题场景下避免常驻 O(N) 遍历。
3. **`onlyWrong === false` 时目标函数必须与 v1.6 完全等价**：`prevTarget === index-1`、`nextTarget === index+1`；`disabled` 条件一致；快刷仍走 `nextOpenIndex`；无目标弹完成总结。
4. **600 / 1100ms 延时一字不改**；`scheduleAutoNext` 第 4 参数默认 `'finish'` 保证既有调用点（`submitChoice` / `handleSelfRate` 非 onlyWrong 路径）行为不变。
5. **重练零写库（C8）**：重练分支里不得出现 `saveSessionAnswer`/`submitAnswer`；也不得写 `answers`/`answersRef`。验收：开启重练 → 答题 → 切题 → 退出后对比 `sessions.answers`（逐键）、`progress` 全表、`attempts` 行数、`daily` 行数与数值、错题本 `inWrong`/`mastered` 全部不变；`sessions.index` 允许变化（来自 `goTo`）。
6. **重练后错题本不自动移出**：因为不写 `progress`，`inWrong` 仍为 `true`（明确口径，PRD/QA 对齐）。
7. **`QuizPage` hooks 顺序**：新增 `useMemo/useRef/useCallback/useEffect` 必须放在任何 `early return`（L682 / L706 / L803 三处）**之前**；`retryActive` 依赖 `onlyWrong`（L77 声明）⇒ 派生块放在 L139 区。
8. **`goTo` 的 `scrollTopNow` 与 `useScrollMemory`**：同一路由内不触发 `location` 变化 ⇒ 无冲突；跨路由由 `HARD_TOP_PREFIXES` 保证答题页恒置顶。
9. **`useScrollMemory` 不无限重试**：最多 1 + 2 帧；内容不足时静默放弃；`try/catch` 包住 `window.scrollTo`（旧 WebView 兼容）。
10. **`uiMemory` 不得进入备份**：不经 `kv`/`settings`，纯 localStorage，与 `core/backup.ts`、`core/autobackup.ts` 零交集。
11. **`ChapterTree.persistKey` 与 `focusKeys`**：`override` 的持久化 effect 会同时落盘自动展开结果（同一页面同一 key 不重复传；`PracticeSetupPage` 不传 `persistKey` ⇒ 无交互）。
12. **`qa_16` 三条 B5 契约（F16）**：本轮**不得**给章节行按钮加 `aria-label`（`WrongPage` 的树同样遵守）；章节名 span 的 `truncate leading-snug` 不动。
13. **`WrongPage` 数据量**：`buildChapterTree(entries.map(e => e.question))` 只在 `entries` 变化时算一次；`entries` 已由 `useLiveQuery` 缓存（`rawEntries`）。
14. **`WrongPage` 的 `chapters` 记忆装载 effect 与 `settings.wrongBankFilter` 装载 effect 的顺序**：两个 effect 独立（一个管题库、一个管筛选），首帧可能先按 `'all'` 装载再切到记忆题库 → 会有一次重渲染，可接受（无闪烁风险：都在挂载首帧内）。
15. **`PracticeSetupPage` 的 `savedPractice` 只随 `bankId` 变**（不是 `searchKey`）⇒ 不要在 effect 里用陈旧值，effect 内重新 `readPracticeState(bankId)`。
16. **`types` 里的 `''`（未分类题型码）必须原样保留**：`''` 是合法题型码，不能被「去空白」清洗掉。`readPracticeState` / `readWrongFilterState` 的字符串数组清洗**写死为**：
    ```ts
    function cleanStrList(v: unknown): string[] {
      const out: string[] = [];
      for (const x of Array.isArray(v) ? v : []) {
        if (typeof x !== 'string') continue;
        if (x !== '' && x.trim() === '') continue;   // 纯空白串剔除；'' 保留（未分类题型）
        out.push(x);
      }
      return Array.from(new Set(out));               // 去重、保持原顺序
    }
    ```
    对应 DOM 上：未分类题型项 `data-type-option="blank"`（不是 `all`，也不可能是 `''`）。
17. **滑动抑制位的执行顺序**：原生 `touchend` 必须挂在 `<main>` 元素级（React 委托在根容器 ⇒ 元素级先触发），**不要**改成 `document`/`window` 捕获阶段（顺序会反转，`touchRef` 可能已被清空）。即使顺序异常，300ms 抑制窗口仍会拦住 click，导航也只会发生一次（原生侧不做导航）。
18. **`ChapterTree` 的首帧不写盘**：`firstWriteRef` 保护不能省 —— 否则整页加载（`restoreOnMount === false`）会用 `{}` 覆盖记忆，使后续 POP 恢复失效。
19. **URL 回写只能写「URL 带了的字段」**：`patchPracticeState` 的入参必须按 `hasChapter/hasType/isValidMode` 逐字段拼装；写全三字段会让 `?mode=seq` 抹掉 `chapters`/`types` 记忆（验收 85 会红）。
20. **记忆清空只允许一个出口**：`clearUiMemory()` / `removeBankUiMemory()` 只由 `core/bankAdmin.ts` 调用（C19），页面层**不得**再写一份，避免漏清或清多。
21. **答题卡筛选行的子节点顺序**：`[chip, 小字 span, (可选) 重练按钮]`——顺序一旦改变，`qa_21` 的 `mini = [...row.children].find(e => e !== chip)` 会取到重练按钮（V14W-2.1/3.5 直接红）。
22. **`data-type-count` 的位置**：必须是被 `[data-type-option]` 包裹的后代节点（数字 `span`），不能放在按钮本体上（验收 59 用后代选择器）。

---

## 14. 任务分解（≤5 个任务，每个 ≥3 文件；首个任务 = 纯函数地基）

### 14.1 依赖包

**本轮不新增任何第三方依赖**（`package.json` 只改 `version`）：
```
- 无新增依赖：react@18 / react-router-dom@6 / dexie@4 / dexie-react-hooks / lucide-react / tailwindcss / vitest 既有依赖
```

### 14.2 任务列表

| Task ID | 名称 | 源文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 纯函数地基（4 个新 core 模块 + 2 处纯函数扩展 + 记忆清理钩子 + 5 份单测） | `src/core/typeScope.ts`（新）、`src/core/quizNav.ts`（新）、`src/core/uiMemory.ts`（新）、`src/core/scrollMemory.ts`（新）、`src/core/sheetView.ts`（追加 `wrongIndexes*`）、`src/core/answerView.ts`（追加 `retryCellOf`）、`src/core/bankAdmin.ts`（C19 两处清理钩子）、`src/core/__tests__/typeScope.test.ts`（新）、`src/core/__tests__/quizNav.test.ts`（新）、`src/core/__tests__/uiMemory.test.ts`（新）、`src/core/__tests__/scrollMemory.test.ts`（新）、`src/core/__tests__/sheetView.test.ts`（追加 4 条）、`src/core/__tests__/answerView.test.ts`（追加 4 条） | — | P0 |
| **T02** | 设置页 / 章节树 / 错题本：题型域计数 + 记忆 + 错题章节树 | `src/pages/PracticeSetupPage.tsx`、`src/components/ChapterTree.tsx`、`src/pages/BankDetailPage.tsx`、`src/pages/WrongPage.tsx` | T01 | P1 |
| **T03** | 答题页交互：滑动切题 / 只看错题导航 / 错题重练 / 切题回顶 | `src/pages/QuizPage.tsx`、`src/components/AnswerSheet.tsx` | T01 | P0 |
| **T04** | 全局滚动恢复 + 版本号 v1.3 | `src/hooks/useScrollMemory.ts`（新）、`src/App.tsx`、`src/types/models.ts`、`package.json`、`android/app/build.gradle`、`src/core/__tests__/version.test.ts` | T01 | P0 |
| **T05** | 集成收尾 + 全量校验（跨任务边界修补；不改 schema / 不新增依赖 / 保 B5 与 v1.6 契约） | `src/pages/QuizPage.tsx`、`src/components/AnswerSheet.tsx`、`src/pages/WrongPage.tsx`、`src/pages/PracticeSetupPage.tsx` | T01, T02, T03, T04 | P1 |

### 14.3 实施顺序与自测命令

| 步 | 内容 | 校验 |
|---|---|---|
| S1 | `typeScope.ts` / `quizNav.ts` / `uiMemory.ts` / `scrollMemory.ts`（按 §1.1 / §2.1 / §4.1 / §4.5.1 签名与伪代码逐字实现）+ `sheetView.ts` 追加 | `npx tsc --noEmit` |
| S2 | 5 份单测（§11-A/B/C/D/F）+ 追加 2 处（E/F）→ 先锁死口径 | `npm run test`（24 文件 303 条 + 68 条 ≈ **28 文件 / 371 条** 全绿） |
| S3 | `PracticeSetupPage`（§1.2 + §4.2）、`ChapterTree` + `BankDetailPage`（§4.4）、`WrongPage`（§5.1） | `npx tsc --noEmit` |
| S4 | `QuizPage`（§2.3 / §2.4 / §3.2-3.4 / §6）、`AnswerSheet`（§3.5）、`answerView.retryCellOf` + 单测 | `npx tsc --noEmit`、`npm run test` |
| S5 | `useScrollMemory` + `App.tsx`（§4.5.2）、版本号 4 处 + `version.test.ts`（§7） | `npm run test` |
| S6 | 全量：`npm run test` + `npm run build`；**重启** `vite preview --port 4173`（dist 哈希变化）→ 交 QA：新脚本（建议 `qa_27_v17_answer_ux.cjs` / `qa_28_v17_page_memory.cjs`）+ 更新 `qa_18`/`qa_21`/`qa_25`（§13.1）+ 回归 §13.3 全量 | QA 报告 |

---

## 15. Anything UNCLEAR（假设与降级）

1. **`docs/PRD-v1.7-…md` 已产出并已逐条对齐**：6 处不一致的裁决见 **§0.2**，实现以本 ARCH 为准；PRD 未覆盖、本 ARCH 自行补齐的三处是：`useRestoreOnPop()`（区分整页加载 vs 应用内返回）、`firstWriteRef`（防整页加载清空记忆）、`removeBankUiMemory`（删题库清记忆，PRD E2 只给了要求没给落点）。
2. **「重练待答时展示原错题结论」的实现方式**：本设计用独立提示行 `[data-retry-original]` 承载（C10），**不改 `QuestionCard`**。理由：`QuestionCard` 的 `judged` 单入口（F7），拆分它会波及 `ReviewPage` / `ExamResultPage` / `qa_02` / `qa_24`，风险远大于收益。若产品坚持「题目卡内同时呈现原错题结论 + 可作答」，需新增 `QuestionCard` prop（如 `priorAnswer`）——属组件 API 变更，建议另开迭代。
3. **URL 参数写回记忆（C14，采纳 PRD E1/E3）**：与主理人提示的字面表述（「只写用户 UI 改动」）不同，本 ARCH 按 PRD 落地「URL 非空值也写、空值清该项」。理由与验收 84/85 的依赖见 §0.2 #6。**残余代价**：一批 e2e 需要在步骤间清记忆（§13.1 已核实 5 处 + §13.2 统一清盘片段）。若主理人否决此项，改动面很小：`PracticeSetupPage` 的 `searchKey` effect 里去掉 `patchPracticeState(...)` 那一段即可（其余不动），同时把 §13.1 中「因 URL 写入」的 3 条（`qa_20` / `qa_26` / `qa_25`）从必须改降级为可选。
4. **底部按钮在 `onlyWrong` 末位错题时 label = 「完成练习」但 disabled**（C6）：语义上「不能完成」。若产品希望此时 label 改为「已到最后一个错题」，只改底部栏文案三元表达式（但会破坏 `qa_21` 与「文案规则不改」裁决），本轮不做。
5. **`onlyWrong` 开启时改变语义的范围**：本设计统一为「所有前进目标走错题集合」（C5/C7），**包含**快刷自动跳转与 `autoNext`。若产品只希望改「按钮/滑动」而保留「快刷自动跳转按未做跳」，需在 `scheduleAutoNext` 调用处回退为 `nextOpenIndex`（1 处）。
6. **错题本筛选记忆按 `bankFilter` 分键**（C18）：也可改成全局单键；分键的理由是不同题库错题集合差异大（切换题库后不串）。若 QA 想简化，可先改为单键（改 `wrongFilterMemoryKey` 一处）。
7. **重练后错题本不自动移出**（因为不写 `progress`）：`inWrong` 保持 `true`，用户可在错题本手动标记已掌握。若产品期望「重练答对自动移出错题本」，那需要写 `progress`，**与「重练不写库」直接冲突**，必须由主理人裁决（本设计明确不做）。
8. **`qa_21` V14W-4.2 / 4.3 / 5.2 需重写**：这三条断言的是 v1.4 的「筛选态仍按全部题目遍历」，与本轮需求 3 直接矛盾。建议 QA 改为：`onlyWrong` 开启 → 宫格「下一题」只在错题间跳（2 → 4）、到末尾 `disabled`、关掉 `onlyWrong` 后恢复全量 ±1。
9. **`WrongPage` 章节树是否记忆展开态**：本设计**不记忆**（每次默认一级折叠，C15）。若产品希望与题库详情一致，可给该树加 `persistKey={...}`（1 行改动）。
10. **滚动恢复的 `location.key` 依赖**：若未来把路由从 `HashRouter` 换成 `BrowserRouter`，`location.key` 语义不变，机制仍成立；但若有页面改成「自己内部滚动容器（非 window）」，需要另行适配（当前 12 个页面均用 window 滚动）。
11. **e2e 的「记忆清理 sweep」留给 QA 首轮执行**：本 ARCH 已核实 5 处（§13.1），但架构阶段无法实跑全部 26+ 脚本。**建议 QA 首轮先做一次机械排查**：任何「带 `?chapter=` / `?type=` 进入同一 `bankId` 之后又无参数进入」的步骤都需清 `medexam.ui.practice.<bankId>` 或补 `?chapter=&type=`。PRD §4.3 给了同类清单，与本 ARCH 的 §13.1 合并使用。
12. **`useRestoreOnPop` 的模块级 `Set` 只增不减**：真实使用量 = 一次会话的历史条目数（几十条），不做裁剪（YAGNI）。该 hook 依赖 React 运行时，**不进 node 环境的纯函数单测**，只由 e2e（验收 88 的「返回恢复」）覆盖。
13. **滚动记忆介质从 `sessionStorage` 改为 `localStorage`**：为满足 PRD E0 的 `medexam.ui.scroll` 键名与「恢复出厂一次清干净」。代价是多标签共享（键为随机 `location.key`，实际不会互撞）。若 QA 希望按标签隔离，改回 `sessionStorage` 只需改 `readScrollStore/writeScrollStore` 两行 + §11-D 第 11 条。
14. **`retryActive` 依赖 `onlyWrong`**：PRD D7 的第 2 条（取消 `只看错题` 立即退出重练）同时由 `toggleOnlyWrong` 里的 `clearRetry()` 与派生 `retryActive = retryOn && onlyWrong && …` 双保险实现；两条都要留（只留派生会导致 `retryOn` 残留，重新勾上 `只看错题` 时又意外进入重练）。

---

## 16. Shared Knowledge（跨切面约定，Engineer 必读）

- **零 DB 变更铁律**：不新增表/字段、`db.version(2)` 不动、`BACKUP_TABLES` 不动、`Settings` 不加字段。页面记忆只走 `localStorage` 的 **4 个键**：`medexam.ui.practice.<bankId>` / `medexam.ui.bankDetail.<bankId>` / `medexam.ui.wrong` / `medexam.ui.scroll`，**不得进 `kv`/备份/自动备份/自动备份快照**；恢复出厂与删题库分别由 `clearUiMemory()` / `removeBankUiMemory(id)` 清（只此一个出口）。
- **错题集合唯一口径**：`correct === false`（含简答自评答错），原始下标升序；合并口径用 `wrongIndexesMerged`（= `sheetRows(items, mergedAnswers, true)`），会话口径用 `wrongIndexes`。**不要**用 `progress.inWrong` 代替（那是错题本全局口径）。
- **导航目标唯一入口**：`nextTarget / prevTarget / nextInList / prevInList`（`core/quizNav.ts`）。任何新的「切题」逻辑都必须走这两个函数，禁止再写 `index ± 1`（除 `onlyWrong=false` 由 `nextTarget` 内部表达）。
- **`onlyWrong=false` 必须逐帧等价 v1.6**：这是全部 22 份老 e2e 的安全边界。
- **重练 = 纯内存**：只有 `retryAnswers`（state+ref）与 `retryOn`；**禁止**任何写库调用、禁止写 `answers/answersRef`。唯一允许的写库是导航产生的 `setSessionIndex`。
- **`mergedAnswers` 有性能门控**（只在答题卡打开时构建）——不要在新代码里依赖它。
- **延迟常量**：快刷 600ms / autoNext 1100ms **不得改动**；`scheduleAutoNext` 的 `onEnd` 默认 `'finish'` 保证老路径行为。
- **`uiMemory` 写入边界**：选择类（`chapters/types/mode`、错题本筛选）= 用户动作与**非空 URL 参数**都写；**空 URL 值**（`?chapter=`/`?type=`）写空并清该项；未带的字段不动。位置/视图类（展开态、滚动）= 只在应用内 POP 恢复（`useRestoreOnPop` / `prevKey !== ''`），整页加载与前进一律走默认。所有读都必须「损坏/缺失 → fallback」，不得抛错、不得阻塞渲染。
- **`localStorage` 清理兼容**：全新用户 / `localStorage.clear()` 后行为必须与 v1.6 完全一致（所有默认值 = 空数组 / `'seq'` / 全折叠 / 无筛选）。
- **DOM 只增不改**：新增 `data-type-sheet` / `data-type-option` / `data-type-count`（须为 `[data-type-option]` 的**后代**）/ `data-swipe-area` + `data-swipe-root` / `data-retry-mode` / `data-retry-banner` / `data-retry-original` / `data-original-selected` / `data-action="retry-wrong"` / `data-action="prev"` / `data-action="next"` / `data-node-count`；既有 `data-chapter-*` / `data-recent-*` / `data-answer-source` / `data-merge-global` / `data-answer-status` / `data-state` / `data-answered` / `data-filter="wrong"` / `data-mode` 一律不改；章节行按钮**不得加 `aria-label`**；答题卡筛选行子节点顺序 = `[chip, 小字 span, (可选) 重练按钮]`。
- **版本号**：`APP_VERSION='v1.3'`、`package.json 1.3.0`、`versionCode 3`、`versionName "1.3"`；需求迭代号仍是 v1.7（文档口径）。
- **不改**：`db/*`、`core/session.ts`、`core/scope.ts`、`core/chapters.ts`、`core/exam.ts`、`core/redo.ts`、`core/stats.ts`、`core/backup.ts`、`core/autobackup.ts`、`QuestionCard.tsx`、`Sheet.tsx`、`e2e/**`、`vite.config.*`、依赖列表。

---

## 17. 任务依赖图

```mermaid
graph TD
  T01["T01 纯函数地基<br/>typeScope / quizNav / uiMemory / scrollMemory<br/>+ sheetView 扩展 + 5 份单测"]
  T02["T02 设置页 / 章节树 / 错题本<br/>PracticeSetupPage + ChapterTree<br/>+ BankDetailPage + WrongPage"]
  T03["T03 答题页交互<br/>QuizPage + AnswerSheet<br/>+ answerView.retryCellOf + 单测"]
  T04["T04 全局滚动恢复 + 版本号 v1.3<br/>hooks/useScrollMemory + App.tsx<br/>+ models/package.json/gradle/version.test"]
  T05["T05 集成收尾 + 全量校验<br/>QuizPage / AnswerSheet / WrongPage / PracticeSetupPage"]

  T01 --> T02
  T01 --> T03
  T01 --> T04
  T02 --> T05
  T03 --> T05
  T04 --> T05
```
