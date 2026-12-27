# ARCH v1.6（增量）：做题记录跨入口全局同步 + 章节树默认定位当前章节 + 最近记录精确到小章节

> 依据：team-lead 下发的 v1.6 需求（未见到 `docs/PRD-v1.6-*.md`，若有需回填）+ 当前 HEAD（v1.5 已落地）。**只做设计，不改代码、不改其它文档。**
> 不动：**数据表 / DB schema version(2) / 备份格式 / `BACKUP_TABLES` / `APP_VERSION='v1.1'` / `SEED_VERSION` / `version.test.ts` / `android/` / `e2e/` / `vite.config.*` / `core/stats.ts` / `core/redo.ts` / `core/chapterProgress.ts` / `core/exam.ts`**。
> 裁决编号用 **C1…C12**（与 v1.4 的 A 系列、v1.5 的 B 系列区分）。
> 说明：本 Architect 的通用规范要求另存 `docs/sequence-diagram.mermaid` / `docs/class-diagram.mermaid`，但本轮受「只写这一份架构文档」约束，**两个图已内联在本文 §5 / §2.4**，未覆盖既有 mermaid 文件。

---

## 0. 前置事实核对（先读代码，避免设计悬空）

| # | 事实 | 证据 |
|---|---|---|
| F1 | 章节 key 的格式是**完整路径**：`ChapterNode.key = path.join(' / ')`（逐级累加），未分类 = 常量 `未分类章节`（单段、无祖先）。 | `core/chapters.ts:40-43`（`chapterKey`）、`core/chapters.ts:107-121`（`key = acc.join(' / ')`） |
| F2 | **`session.filter.chapters` 存的就是完整路径 key（不是叶节点短名）**，因此「最近记录精确到小章节」**不需要**从 questions/章节树回查路径。链路：`BankDetailPage.goChapter(node.key)` → `?chapter=<enc(key)>` → `PracticeSetupPage` `chapters=[key]`（`L177-180`/`L199-210`）→ `filter.chapters`（`L228-241`）→ `createOrResumeSession` 原样写入 `session.filter`（`core/session.ts:84,119`）。`toggleChapter(node.key)`（`L331-339`）同为节点 key。 | 已核对，见上引行号 |
| F3 | **BankDetailPage 没有「章节选择 Sheet」**：它的 `ChapterTree` 是**内联只读目录**，点击整行即 `navigate('/practice/:id?chapter=key')`（`L293-299`）。真正「选择章节的弹层」只在 `PracticeSetupPage`（`L804-847`）。 | 已核对 |
| F4 | `ChapterTree` 的「默认展开节点需点两次」是真 bug：`toggleExpand` 的 `current` 只看 `override` 是否存在（`L129-131`），而 `isExpanded` 的默认值是 `depth < defaultExpandDepth`（`L122-126`）。`PracticeSetupPage` 传 `defaultExpandDepth={1}`（`L836`）→ 顶层节点默认展开但 `override` 为空 → 第一次点箭头把 `override` 置成 `true`（视觉无变化），第二次才折叠。 | `components/ChapterTree.tsx:122-133` |
| F5 | `QuizPage` 的 `session.answers` 读取点共 **11 处**（详见 §1.2 表），全部是「本次会话」语义；`progress` 只用于当前题收藏（`getProgressRow(key)`，`L109-112`）。 | 已逐行核对 |
| F6 | 答题卡统计/着色/只看错题全部由 `AnswerSheet` 内部读 `answers` 计算（`L82-101`），`countWrong`/`sheetRows` 是纯函数（`core/sheetView.ts`）。`AnswerSheet` **只被 QuizPage 使用**（全仓 grep 确认），改动影响面封闭。 | 已 grep 确认 |
| F7 | `progress` 的题级「已答」唯一口径（v1.5 B2）：`p && p.attempts > 0`，对错取 `p.lastCorrect === true`。`answerView` 必须复用同一口径，才能与章节进度条/概览卡数字自洽。 | `core/chapterProgress.ts:6-10,49-53` |
| F8 | `getProgress(bankId)` 已在两个页面的 `useLiveQuery` 中验证可用（v1.5 未再踩 D2）；`getScopeRows` 的 PSD 注释是硬约束。 | `db/repo.ts:84-91,349-352`、`pages/BankDetailPage.tsx:50`、`pages/PracticeSetupPage.tsx:172` |

---

## 0.1 裁决清单（全部单一方案，无开放选项）

| 编号 | 裁决 |
|---|---|
| **C1** | 「是否合并全局进度」唯一判定 = `shouldMergeGlobal(mode, filter) = isSharedMode(mode) && (filter.source ∉ {'wrong','fav'})`，与 v1.4 A1 的共享组 G 判定**完全同口径**。→ `seq/random/recite/quick/chapter/type`（无 source）合并；**`exam`、`wrong`、`fav`、v1.3 遗留「混合会话」（mode∈G 但 filter.source 有值）不合并**（`wrong/fav` 是「可重刷」语义：进答题页必须看到空白可作答，否则错题永远做不了）。 |
| **C2** | 题级合并优先级（唯一）：① `sessionAnswers[key]` 且 `correct !== null`（本次会话已判定）＞ ② `progress.attempts > 0`（全局已答）＞ ③ `sessionAnswers[key]` 草稿（`correct === null && selected !== ''`）＞ ④ 未答。② 的历史值取 `lastSelected` / `lastCorrect` / `lastTs`。 |
| **C3** | 共享组内「已答但非本会话作答」的题**锁定只读**：展示历史选择+对错+解析（复用现有 `submitted` 面板），**不可改答案、不可提交、不可自评**；「提交答案」/自评按钮沿用 `!judged` 条件即自动不渲染（不加新按钮、不加新禁用态）。 |
| **C4** | 定位规则：**新会话**（`createOrResumeSession` 新建分支）`index = firstUnansweredIndex(items, progressMap)`（第一道未做）；**已存在会话（hit 复用）一律不改 `index`**（保住「继续上次：第 x / N 题」与 v1.4 共享 index 语义）；范围内**全部已做 → index = 0**（可从第 1 题逐题查看）。 |
| **C5** | 自动跳转规则：**快刷 / 设置 `autoNext` 的自动下一题目标 = 下一道未做**（`nextOpenIndex(items, …)`，跳过已做；`judging` 草稿算「未做」）；其后已无未做题 → 弹**完成总结**（沿用 `setFinishOpen(true)`）；**手动「下一题/上一题/答题卡跳题」永远 ±1，不跳过**（不引入任何「加载后自动跳题」的 effect，避免循环与幽灵跳转）。 |
| **C6** | 答题卡的**统计行（已答/正确/错误/未做）与宫格着色用合并口径**；**「只看错题」与「本次正确率 / 完成总结」保持本次会话口径**（v1.4 冻结，`qa_21` 断言不变）。→ `AnswerSheet` 需要两张地图：`answers`（合并，着色+统计）与 `sessionAnswers`（会话，只看错题）。 |
| **C7** | `recite` 背题：仍属共享组（会话/`items`/`index` 定位规则与 G 一致），但 UI **零视觉变更**——判定恒不显示（`judged` 恒 false）、答题卡保持中性着色与「共 N 题 · 背题模式不计入统计」、`onlyWrong` 的会话口径不变；`buildAnswerView` 仍为其计算，但只有 `data-answered` 这类**无视觉**属性可观察。背题推进只写 `sessions.index`，**不写 `answers` / `progress` / `attempts` / `daily`**（既有行为，本次一字不改，见 `QuizPage:741`/`core/session.ts:161`）。 |
| **C8** | **零数据结构变更**：不新增表、不升 DB version（仍 2）、`Session` / `ProgressRow` / `Settings` 不加字段、`BACKUP_TABLES` 与自动备份 payload 不变、`types/models.ts` **一行不改**（新类型全部放在新 `core/*.ts` 模块内导出）。 |
| **C9** | 新增 3 个**纯函数模块**（易 vitest 单测，不 import db）：`core/answerView.ts`、`core/scopeLabel.ts`、`core/chapterFocus.ts`。组件/页面只做接线。**合并 answers 字典只在答题卡打开时构建**（`sheet === 'sheet'` 门控），其余位置按 key 走 `answerCellOf` 的 O(1) 计算 → 2 万题不做逐题 Dexie 查询、不做逐题对象分配。 |
| **C10** | `ChapterTree` 修 bug + 新 prop `focusKeys?: string[]`：**只展开祖先（不止展开目标自身）+ 居中滚动定位到第一个存在节点**；自动应用**只发生一次**，用户手动点过箭头后（`touched`）不再自动覆盖/回弹；定位失败（找不到 DOM / 无滚动容器）静默降级为「不滚动」。**装机点只有 `PracticeSetupPage` 的章节弹层**；**`BankDetailPage` 不传 `focusKeys`**（保 `qa_16` B2-1/B2-1b「默认全折叠、仅 8 个顶层节点」与首屏几何断言）。 |
| **C11** | 最近记录章节文案统一走 `scopeLabel(session.filter)`（完整路径）；**不改** 设置页既有 `chaptersSummary`（`shortKey` 叶节点，被 `qa_18` V13-6.10 冻结）；章节文案作为卡片**最后一行**追加（避开 `qa_18` V13-3.50「顺序练习 · 进行中 · 第 2 / 3 题」的相邻文案断言与 `qa_14` N1-6a「内科学 · 背题模式 · 进行中」）；文案有字符预算（`MAX_SCOPE_CHARS=32`），避免 `qa_18_lib.setupInfo` 的 `t.length < 120` 行过滤把整行滤掉。 |
| **C12** | **DOM 只做附加**：新增 `data-*` 属性，不改不删既有 class / 文本 / 层级；严格保持 v1.5 B5 三条契约（章节名 span 保留 `truncate`+`leading-snug`、**行按钮不得加 `aria-label`**、右列 `ChapterStatColumn` 不含 `truncate`/`leading-snug`）与 `data-chapter-key` / `data-chapter-stat` / `data-chapter-bar` / `data-seg` 命名。 |

---

## 1. 变更 A：做题记录跨入口全局同步（C1–C9）

### 1.1 纯函数模块 `src/core/answerView.ts`（新）

```ts
/**
 * 答题页「合并答案视图」（v1.6，纯函数，不读写 DB、不修改入参）。
 * 唯一职责：把「本次会话 answers」与「全局 progress」合并成一份派生视图，
 * 让答题页的选中态/锁定/对错/答题卡统计/着色只有一处口径。
 * 题级「已答」口径与 v1.5 B2 完全一致：progress.attempts > 0。
 */
import { isSharedMode } from './scope';
import type { PracticeMode, ProgressRow, QKey, ScopeFilter, SessionAnswer } from '../types/models';

export type AnswerStatus = 'unanswered' | 'judging' | 'correct' | 'wrong';
export type AnswerSource = 'session' | 'progress' | 'none';

export interface AnswerCell {
  key: QKey;
  status: AnswerStatus;       // judging = 本次会话已选未提交（草稿）
  selected: string;           // 选项字母 / 简答文本
  correct: boolean | null;    // judging/unanswered → null
  source: AnswerSource;
  ts: number;
}

/** 空 cell 常量（避免各处 ?. 判空；不要就地 mutate） */
export const EMPTY_CELL: AnswerCell = {
  key: '', status: 'unanswered', selected: '', correct: null, source: 'none', ts: 0,
};

export interface AnswerStats {
  total: number; answered: number; correct: number; wrong: number; unanswered: number;
  /** 一位小数百分比，公式与既有 summary 一致：Math.round(correct/answered*1000)/10 */
  accuracy: number;
}

/** C1：是否合并全局进度（与 scopeSignature 的共享判定同一口径） */
export function shouldMergeGlobal(mode: PracticeMode, filter?: ScopeFilter | null): boolean {
  const hasSource = filter?.source === 'wrong' || filter?.source === 'fav';
  return isSharedMode(mode) && !hasSource;
}

/** C2：单题合并（优先级：会话已判定 → 全局已答 → 会话草稿 → 未答） */
export function answerCellOf(
  key: QKey,
  sessionAns: SessionAnswer | undefined,
  prog: ProgressRow | undefined,
  useGlobal: boolean,
): AnswerCell {
  if (sessionAns && sessionAns.correct !== null) {
    const ok = sessionAns.correct === true;
    return { key, status: ok ? 'correct' : 'wrong', selected: sessionAns.selected ?? '',
             correct: ok, source: 'session', ts: sessionAns.ts ?? 0 };
  }
  if (useGlobal && prog && (prog.attempts ?? 0) > 0) {          // ← v1.5 B2 口径
    const ok = prog.lastCorrect === true;
    return { key, status: ok ? 'correct' : 'wrong', selected: prog.lastSelected ?? '',
             correct: ok, source: 'progress', ts: prog.lastTs ?? 0 };
  }
  if (sessionAns && (sessionAns.selected ?? '') !== '') {
    return { key, status: 'judging', selected: sessionAns.selected ?? '', correct: null,
             source: 'session', ts: sessionAns.ts ?? 0 };
  }
  return { ...EMPTY_CELL, key };
}

/**
 * 供 AnswerSheet 使用的**合并 answers 字典**（着色 + 统计行）。
 * - 仅遍历 items（不在会话范围内的 progress 行不注入）；
 * - useGlobal=false 时与 sessionAnswers 语义等价（exam / wrong / fav / 混合会话）；
 * - 只**新增** progress 来源的条目，不覆盖会话已有条目（会话已判定优先）。
 * 性能：只在答题卡打开时调用（C9 门控）。
 */
export function buildMergedAnswers(
  items: QKey[],
  sessionAnswers: Record<QKey, SessionAnswer> | undefined,
  progressByKey: Map<QKey, ProgressRow> | undefined,
  useGlobal: boolean,
): Record<QKey, SessionAnswer> { /* 见下方伪代码 */ }

/** 统计（合并或会话口径通用）：correct !== null 才算已答（judging/未答不计） */
export function countStats(items: QKey[], answers: Record<QKey, SessionAnswer>): AnswerStats {
  let answered = 0, correct = 0, wrong = 0;
  for (const key of items ?? []) {
    const a = answers?.[key];
    if (!a || a.correct === null) continue;
    answered++;
    if (a.correct) correct++; else wrong++;
  }
  const total = (items ?? []).length;
  return {
    total, answered, correct, wrong, unanswered: Math.max(0, total - answered),
    accuracy: answered > 0 ? Math.round((correct / answered) * 1000) / 10 : 0,
  };
}

/** C4：新会话初始 index —— 第一道未做（attempts>0 记已做）；全部已做 / 无 progress / 空 → 0 */
export function firstUnansweredIndex(items: QKey[], progressByKey?: Map<QKey, ProgressRow>): number;

/** C5：从 from（含）向后找第一道「未做」（unanswered 或 judging）；找不到 → -1 */
export function nextOpenIndex(
  items: QKey[],
  sessionAnswers: Record<QKey, SessionAnswer> | undefined,
  progressByKey: Map<QKey, ProgressRow> | undefined,
  useGlobal: boolean,
  from: number,
): number;
```

`buildMergedAnswers` 伪代码：

```
out = {}
for key of items:
    s = sessionAnswers?[key]
    if s != null: out[key] = s                       // 会话条目原样保留（含草稿）
    if useGlobal and s == null:
        p = progressByKey?.get(key)
        if p and (p.attempts ?? 0) > 0:
            out[key] = { selected: p.lastSelected ?? '', correct: p.lastCorrect === true, ts: p.lastTs ?? 0 }
    // 注意：s 存在但 correct===null 的草稿不注入 progress（C2 的 ③ 优先于 ②只在"未判定"时；
    //      若需要"草稿被历史判定覆盖"，见下方⚠️ —— 本设计选择**保留会话条目**，
    //      因为 merged 字典只用于答题卡着色/统计，草稿(correct=null) 本来就不着色不计入已答。
return out
```

> ⚠️ 与 C2 的一致性说明：`answerCellOf` 对「会话草稿 + 全局已答」返回 `progress`（当前题锁定只读），而 `buildMergedAnswers` 对同一题保留会话条目（`correct:null`）→ 答题卡该格显示「未做」灰、不计入已答。**为避免两张口径不一致**，`buildMergedAnswers` 追加一条规则：若会话条目 `correct === null` 且 `useGlobal && progress.attempts > 0`，**以 progress 条目覆盖**（与 `answerCellOf` 的第 ② 优先级一致）。实现为：
>
> ```
> if s == null or (s.correct === null and useGlobal and progress已答): 用 progress 条目
> else: 用会话条目
> ```
> 这样 `buildMergedAnswers` 与 `answerCellOf` 对每题**完全同构**（万题级数据下两者结果必须一致，用例 §6-A-12 固化）。

`firstUnansweredIndex` / `nextOpenIndex` 伪代码：

```
firstUnansweredIndex(items, progressByKey):
    for i in 0..items.length-1:
        p = progressByKey?.get(items[i])
        if !(p && (p.attempts ?? 0) > 0): return i
    return 0

nextOpenIndex(items, sessionAnswers, progressByKey, useGlobal, from):
    start = Math.max(0, from)
    for i in start..items.length-1:
        c = answerCellOf(items[i], sessionAnswers?[items[i]], progressByKey?.get(items[i]), useGlobal)
        if c.status === 'unanswered' or c.status === 'judging': return i
    return -1
```

### 1.2 `QuizPage` 的 `session.answers` 读取点盘点（行号级）

| # | 行号（当前 HEAD） | 读取内容 | v1.6 处理 |
|---|---|---|---|
| 1 | `L56` | `answers` state（会话答案，**唯一写源**） | 保留：仍是写源，不改语义 |
| 2 | `L96` | `const ans = key ? answers[key] : undefined` | **改**：`const cell = key ? answerCellOf(key, answers[key], progressMap?.get(key), mergeGlobal) : undefined`（O(1)，不走全量 map） |
| 3 | `L106` | `judged = !examMode && !reciteMode && !!ans && ans.correct !== null` | **改**：`judged = !examMode && !reciteMode && !!cell && (cell.status === 'correct' \|\| cell.status === 'wrong')`（C3 锁定） |
| 4 | `L107` | `selected = ans?.selected ?? ''` | **改**：`cell?.selected ?? ''`（历史选择要显示出来） |
| 5 | `L155 / L164-165` | `setAnswers(s.answers ?? {})` | 不变 |
| 6 | `L420` | `handleSubmit` 取 `answersRef.current[key]?.selected` | 不变（`!judged` 已挡住已做题；提交按钮不渲染） |
| 7 | `L433-434` | `handleSelect` 的 `already && already.correct !== null` 早退 | 保留（同 tick 防连点）；`L431 if (judged) return` 已覆盖全局已答 |
| 8 | `L441` | `cur = already?.selected ?? ''` | 不变（能走到这说明未锁定） |
| 9 | `L462-474` | 简答草稿 | 不变 |
| 10 | `L496` | `handleSelfRate` 取草稿 | 不变（`L495 judged` 早退已覆盖） |
| 11 | `L842-846`（`selected` / `submitted` / `correct`）、`L849-854`（`showExplain` 的 `ans?.correct === false`）、`L858`（`essayDraft`）、`L865-869`（快刷横幅 `ans?.correct === true`） | QuestionCard 入参与横幅条件读 `ans` | **改**：`selected={selected}`（= `cell.selected`）、`submitted={judged}`、`correct={cell?.correct ?? null}`；`showExplain` 用 `cell?.correct === false`；横幅加条件 `cell?.source === 'session'`（历史题不再假报「即将进入下一题」，见 C3/C5）；`essayDraft` 沿用 `!judged` |
| 12 | `L581-598` | `summary`（本次正确率/完成总结） | **改**：`const summary = useMemo(() => countStats(items, answers), [items, answers])` —— **会话口径不变**（C6） |
| 13 | `L761` | `const answerSheet = { ...answers }` → 传给 `AnswerSheet` | **改**：`const answerSheet = mergedAnswers`（合并字典，见 §1.3） |
| 14 | `L891 / L1120` | 模拟考「已答 N / M 题」 | **不变**（exam 不合并，`answers` 即合并结果；仍用 `answers`，避免读合并字典） |
| 15 | `L56`（`answers` state）+ `L90` / `L165`（`answersRef` 同步） | 会话答案始终是**唯一写源** | 不变（**严禁**把合并结果写回 `answers`/`answersRef`，否则 progress/attempts 会双计） |

### 1.3 `QuizPage` 接线（改点位置 + 伪代码）

```ts
// L38：import
import { getBank, getProgress, getProgressRow, getQuestionsByKeys } from '../db/repo';
import { answerCellOf, buildMergedAnswers, countStats, nextOpenIndex, shouldMergeGlobal } from '../core/answerView';

// L109-112 之后（紧跟 progRow 的 useLiveQuery，同一 PSD 安全写法；不可前置 await）
const progressMap = useLiveQuery(
  () => (session ? getProgress(session.bankId) : Promise.resolve(undefined)),
  [session?.bankId],
);
// （progressMap 是 Map<QKey, ProgressRow> | undefined，单次 bankId 索引查询，2 万题不逐题查）

const mergeGlobal = useMemo(
  () => (session ? shouldMergeGlobal(session.mode, session.filter) : false),
  [session?.mode, session?.filter],
);

// 当前题派生（原 L94-107 区块整体搬到此 hook 之后）
const cell = key ? answerCellOf(key, answers[key], progressMap?.get(key), mergeGlobal) : undefined;
const judged = !examMode && !reciteMode && !!cell && (cell.status === 'correct' || cell.status === 'wrong');
const selected = cell?.selected ?? '';
const isHistorical = !!cell && cell.source === 'progress' && !examMode && !reciteMode;

// C9 性能门控：合并字典只在答题卡打开时构建
const EMPTY_ANS: Record<QKey, SessionAnswer> = {};
const mergedAnswers = useMemo(
  () => (sheet === 'sheet' ? buildMergedAnswers(items, answers, progressMap, mergeGlobal) : EMPTY_ANS),
  [sheet, items, answers, progressMap, mergeGlobal],
);

const summary = useMemo(() => countStats(items, answers), [items, answers]);  // 替换 L581-598
```

`scheduleAutoNext`（原 `L289-303`）改签名（C5）：

```ts
const scheduleAutoNext = useCallback((delay: number, fromIndex: number, target: number): void => {
  clearAutoNext();
  autoNextTimerRef.current = window.setTimeout(() => {
    autoNextTimerRef.current = null;
    if (indexRef.current !== fromIndex) return;     // 依然防幽灵跳转
    if (target < 0) { setFinishOpen(true); return; } // 后面没有未做题 → 完成总结
    goTo(target);
  }, delay);
}, [clearAutoNext, goTo]);
```

`submitChoice`（原 `L402-408`）与 `handleSelfRate`（原 `L525-531`）改为：

```ts
const total = session.items.length;
if (quickMode) {
  if (correct) {
    // C5：目标 = 下一道未做（跳过跨入口已做过的题）；-1 → 完成总结
    const target = nextOpenIndex(items, answersRef.current, progressMap, mergeGlobal, fromIndex + 1);
    scheduleAutoNext(600, fromIndex, target);
  }
} else if (settings.autoNext && fromIndex < total - 1) {
  scheduleAutoNext(1100, fromIndex, fromIndex + 1);  // 普通模式不跳过（行为不变）
}
```

JSX 改动：

```tsx
{/* L834 */}
<main
  className="flex-1 px-4 pb-36 pt-3"
  data-merge-global={mergeGlobal ? '1' : '0'}
  data-answer-source={cell?.source ?? 'none'}
  data-answer-status={cell?.status ?? 'unanswered'}
>
  {reciteMode ? ( /* 原 835-839 背题提示，不动 */ ) : null}
  {isHistorical ? (
    <p data-historical-answer="1"
       className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-[12px] leading-relaxed text-slate-500">
      该题您此前已作答，这里展示历史结果（不可修改）；如需重做请到刷题设置页。
    </p>
  ) : null}
  ... {question ? <><QuestionCard selected={selected} submitted={judged} correct={cell?.correct ?? null} …/></> : …}
</main>

{/* L965-977 */}
<AnswerSheet
  items={items}
  answers={answerSheet}                 {/* 合并口径：统计行 + 着色 */}
  sessionAnswers={answers}              {/* 会话口径：只看错题筛选 */}
  current={index} exam={examMode} recite={reciteMode}
  onlyWrong={onlyWrong} onToggleOnlyWrong={...} onJump={...}
/>
```

> `L865` 快刷横幅：`{quickMode && judged && cell?.correct === true && cell?.source === 'session' ? …}`。
> `L871` 提交按钮条件不变（`!judged` → 历史题自动不渲染按钮）。

### 1.4 `AnswerSheet` 改动（仅 4 处）

```ts
// L57-70 props
export interface AnswerSheetProps {
  items: QKey[];
  /** 合并口径（共享组含全局历史判定）：统计行 + 宫格着色 */
  answers: Record<QKey, SessionAnswer>;
  /** 本次会话口径（只看错题 / 宫格筛选）；缺省回退 answers（保持 v1.4 独立调用行为） */
  sessionAnswers?: Record<QKey, SessionAnswer>;
  current: number; exam?: boolean; recite?: boolean;
  onlyWrong?: boolean; onToggleOnlyWrong?: () => void; onJump: (index: number) => void;
}
```

```ts
// L72-81 解构补 sessionAnswers
// L99-100（C6）
const filterMap = sessionAnswers ?? answers;
const wrongCount = countWrong(items, filterMap);
const rows = sheetRows(items, filterMap, onlyWrong);
// L85-95 统计循环不变（读 answers = 合并口径）——公式与 countStats 等价，故不改
```

宫格按钮（`L183-194`）只加属性（C12）：

```tsx
{rows.map(({ key, index: i }) => {
  const ans = answers[key];
  const sAns = filterMap[key];
  const state = !ans ? 'unanswered'
    : ans.correct === true ? 'correct'
    : ans.correct === false ? 'wrong'
    : (ans.selected ?? '') !== '' ? 'judging' : 'unanswered';
  const source = !ans ? 'none' : sAns ? 'session' : 'progress';
  return (
    <button … data-state={state} data-source={source} data-answered={state === 'correct' || state === 'wrong' ? '1' : '0'} >
      {i + 1}
    </button>
  );
})}
```

> 着色分支（`L170-182`）**一字不改**（`onlyWrong → 全红`、`recite → 中性`、`exam → 蓝`、否则绿/红）。因为 `answers` 已合并，历史判定天然上色；`recite`/`exam` 分支优先级不变 → 视觉零变化。

### 1.5 `core/session.ts`（C4）：新会话 index 定位

```ts
// L102-104（当前）
const all = await getQuestions(bankId);
const needProgress = safeFilter.source === 'wrong' || safeFilter.source === 'fav';
const progressMap = needProgress ? await getProgress(bankId) : undefined;

// v1.6
const needProgress = safeFilter.source === 'wrong' || safeFilter.source === 'fav';
// 共享组新会话也要 progress（为了 index 定位），wrong/fav 为 source 过滤需要它；exam 不需要
const progressMap = needProgress || isSharedMode(mode) ? await getProgress(bankId) : undefined;
const items = buildItemKeys(all, safeFilter, mode, { rng: opts.rng, progressByKey: progressMap, … });
if (items.length === 0) throw new EmptyScopeError();

const startIndex = isSharedMode(mode) && !needProgress ? firstUnansweredIndex(items, progressMap) : 0;

const session: Session = { …, index: startIndex, answers: {}, … };
```

- **hit 分支（`L95-99`）完全不动** → 已存在会话的 `index` 不被重定位（C4）。
- `createOrResumeSession` 只在点击回调里调用（不在 `useLiveQuery` 内）→ 新增的 `await getProgress` **无 PSD 风险**（但仍严禁给 `repo.getProgress` 加 `dbReady`）。
- 仅**新建**共享会话多 1 次 `bankId` 索引查询（约 1 次 `toArray`），无逐题查询。

### 1.6 数据流（内联时序图）

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as PracticeSetupPage/Session
  participant S as core/session.ts
  participant AV as core/answerView
  participant DB as Dexie(progress/questions)
  participant Q as QuizPage
  participant AS as AnswerSheet

  U->>P: 选 小章节/大章节/其它 G 模式 → 开始练习
  P->>S: createOrResumeSession(bankId, mode, filter)
  S->>DB: listActiveSessions(bankId)（语义匹配 resolveResumeShared）
  alt 命中共享会话
    S-->>P: 原会话（index/items/answers 保持，不重定位）
  else 新建
    S->>DB: getQuestions + getProgress(bankId)
    S->>AV: firstUnansweredIndex(items, progressMap)
    AV-->>S: startIndex（全部已做 → 0）
    S->>DB: sessions.put({index:startIndex, items, answers:{}})
  end
  P-->>U: navigate /quiz/:id
  U->>Q: 进入答题页
  Q->>DB: useLiveQuery(getProgress(session.bankId))（1 次 bankId 查询）
  Q->>AV: shouldMergeGlobal(mode, filter)
  Q->>AV: answerCellOf(key, answers[key], progressMap.get(key), mergeGlobal)
  AV-->>Q: cell{status, selected, correct, source}
  Q-->>U: 已做过的题：锁定只读 + 历史选择/对错 + 历史提示条
  U->>Q: 打开答题卡
  Q->>AV: buildMergedAnswers(items, answers, progressMap, mergeGlobal)
  AV-->>Q: merged answers（仅答题卡打开时构建）
  Q->>AS: answers=合并, sessionAnswers=会话
  AS-->>U: 统计/着色=合并口径；只看错题=会话口径
  U->>Q: 快刷答对
  Q->>AV: nextOpenIndex(items, answersRef, progressMap, mergeGlobal, i+1)
  AV-->>Q: 下一道未做 或 -1（→ 完成总结）
```

---

## 2. 变更 B：章节树默认定位当前章节（C10）

### 2.1 纯函数模块 `src/core/chapterFocus.ts`（新）

```ts
/**
 * 章节树「定位当前章节」纯函数（v1.6）：祖先路径推导 + 居中滚动数值。
 * 不触碰 DOM、不读写 DB（DOM 部分留在 ChapterTree 内，纯数值部分可单测）。
 */

/** 逐级祖先前缀（不含自身）：'A / B / C' → ['A', 'A / B']；单段（如 未分类章节）→ [] */
export function ancestorKeysOf(key: string): string[] {
  const segs = String(key ?? '').split(' / ').map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < segs.length; i++) out.push(segs.slice(0, i).join(' / '));
  return out;
}

/** 一组目标 key 的祖先并集：保持输入顺序、去重；目标自身不入列 */
export function ancestorKeysOfMany(keys?: string[] | null): string[];

/** 滚动定位目标 = 第一个非空 key；无则 '' */
export function pickFocusKey(keys?: string[] | null): string;

export interface CenteredScrollInput {
  scrollTop: number; containerTop: number; containerHeight: number;
  elTop: number; elHeight: number; scrollHeight: number; clientHeight: number;
}
/** 居中滚动目标 scrollTop（clamp 到 0..(scrollHeight-clientHeight)）；容器不可滚 → 返回原 scrollTop */
export function centeredScrollTop(i: CenteredScrollInput): number {
  const max = Math.max(0, i.scrollHeight - i.clientHeight);
  if (max <= 0) return i.scrollTop;
  const next = i.scrollTop + (i.elTop - i.containerTop) - (i.containerHeight - i.elHeight) / 2;
  return Math.min(max, Math.max(0, Math.round(next)));
}
```

### 2.2 `ChapterTree.tsx` 改动（行号级）

| 位置 | 现状 | 改为 |
|---|---|---|
| `L14` | `import { useState } from 'react'` | `import { useEffect, useMemo, useRef, useState } from 'react'` + `import { ancestorKeysOfMany, pickFocusKey } from '../core/chapterFocus'` |
| `L19-34` props | 无定位入参 | 新增 `focusKeys?: string[];`（附 JSDoc：仅挂载后首次生效；用户手改后不回弹；空=保持 `defaultExpandDepth`） |
| `L105-115` 签名 | — | 解构补 `focusKeys = []` |
| `L116` | `const [override, setOverride] = useState({})` | 追加 `const [touched, setTouched] = useState(false)`、`const appliedRef = useRef('')`、`const rootRef = useRef<HTMLDivElement \| null>(null)` |
| `L128-133` `toggleExpand` | `current` 只看 override（F4 bug） | `const toggleExpand = (node, depth) => { const current = isExpanded(node, depth); setOverride(p => ({...p, [node.key]: !current})); setTouched(true); }` |
| `L163-166` 箭头按钮 | `toggleExpand(node)` | `toggleExpand(node, depth)` |
| 新增（`L133` 后） | — | 自动展开 + 定位 `useEffect`（见下） |
| `L218` 根节点 | `return <div>{renderNodes(nodes, 0)}</div>` | `return <div ref={rootRef} data-chapter-tree data-focus-key={focusKey || undefined}>{renderNodes(nodes, 0)}</div>` |

自动展开 + 定位 effect 伪代码：

```ts
const focusSig = useMemo(() => (focusKeys ?? []).filter(Boolean).join('|'), [focusKeys]);
const focusKey = useMemo(() => pickFocusKey(focusKeys), [focusSig]);   // eslint-disable 可省：用 focusSig 做 dep

useEffect(() => {
  if (touched) return;                       // 用户手改过 → 永不自动回弹
  if (!focusSig) return;                      // 无目标 → 保持 defaultExpandDepth（原行为）
  if (appliedRef.current === focusSig) return; // 同一目标只应用一次（防 focusKeys 抖动重复滚动）
  appliedRef.current = focusSig;

  const anc = ancestorKeysOfMany(focusKeys);
  if (anc.length > 0) {
    setOverride((prev) => {
      const next = { ...prev };
      for (const k of anc) if (next[k] !== true) next[k] = true;   // 只加不减：不折叠 defaultExpandDepth 已展开的节点
      return next;
    });
  }
  if (!focusKey) return;

  const raf = requestAnimationFrame(() => {         // 等展开后的 DOM 提交，再量位置
    const box = rootRef.current;
    if (!box) return;                                // 降级 1：未挂载 → 不滚动
    const el = Array.from(box.querySelectorAll('[data-chapter-key]'))
      .find((n) => n.getAttribute('data-chapter-key') === focusKey) as HTMLElement | undefined;
    if (!el) return;                                 // 降级 2：目标节点不在 DOM（章节已改名/被删）→ 不滚动
    const scroller = findScrollableAncestor(el);      // 最近的可滚动祖先（溢出 > 1px）
    if (!scroller) {                                  // 降级 3：无滚动容器（如内联长页面）→ 用原生 scrollIntoView
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      return;
    }
    const c = scroller.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    scroller.scrollTop = centeredScrollTop({
      scrollTop: scroller.scrollTop,
      containerTop: c.top, containerHeight: c.height,
      elTop: r.top, elHeight: r.height,
      scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight,
    });
  });
  return () => cancelAnimationFrame(raf);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [focusSig, touched]);
```

辅助（组件内私有，非纯函数、不导出）：

```ts
function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur: HTMLElement | null = el?.parentElement ?? null;
  while (cur) {
    const oy = window.getComputedStyle(cur).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 1) return cur;
    cur = cur.parentElement;
  }
  return null;
}
```

**状态同步规则（写死）**：

1. 自动展开/定位只在「**挂载后** + `focusKeys` 非空 + 用户从未点过箭头（`touched === false`）+ 该 `focusSig` 未应用过」时执行一次；
2. 用户点过任意箭头（`setTouched(true)`）后，**后续 `focusKeys` 变化不再展开/滚动**（不回弹）；
3. `Sheet` 关闭即卸载子树（`Sheet.tsx:20` `if (!open) return null`），**每次打开 = 重新挂载** → 以「当时」的已选章节重新定位（符合「默认展示到当前章节」）；
4. 只展开祖先，不折叠既有默认展开（`defaultExpandDepth`）；`focusKeys` 为空 → 行为与 v1.5 完全一致（`PracticeSetupPage` 仍 `defaultExpandDepth={1}` = 只展开顶层）；
5. 定位目标 = `focusKeys` 中第一个能在 DOM 找到的节点（从左到右扫描，`querySelectorAll` 后比对 `getAttribute`，**不用属性选择器拼接**，避免章节名含 `"`/`\`/`/` 时 CSS.escape 失效）；
6. 任何一步失败 → 静默降级，不抛错、不重试、不写任何状态。

### 2.3 装机点：`PracticeSetupPage`（唯一）

```tsx
// L831-837 章节多选弹层内的 ChapterTree
const focusChapterKeys = useMemo(
  () => (chapters.length > 0
    ? chapters                                                   // 1) 当前已选章节（URL 预选也走这里）
    : recentSessions.find((s) => (s.filter?.chapters?.length ?? 0) > 0)?.filter.chapters ?? []), // 2) 上次练习章节
  [chapters, recentSessions],
);

<ChapterTree
  nodes={tree}
  selectable
  selectedKeys={chapters}
  onToggle={(node) => toggleChapter(node.key)}
  defaultExpandDepth={1}
  focusKeys={focusChapterKeys}     {/* v1.6 新增：自动展开祖先 + 居中定位 */}
/>
```

- 已选为空且无历史会话 → `focusKeys=[]` → 完全保持 v1.5 行为（顶层展开；`qa_23` V15-11 不动）。
- `recentSessions` 已在 `L174` 加载（`listSessionsByBank(bankId, 5)`）→ **零额外查询**。
- `BankDetailPage`（`L293-299`）**不传 `focusKeys`** 理由（C10 + 证据）：`qa_16` B2-1「默认不出现子章节『支气管哮喘』」、B2-1b「渲染的章节节点均为顶层（8 个）」、B1-2…B1-4 首屏几何；一旦按「上次练习章节」自动展开，子行插入首屏会把 8 个顶层行推到 844px 之外（§5 实测余量仅 ~95px，子行每行 48px → 展开 2 个以上顶层即溢出），属**必然回归**。

### 2.4 类型/关系（内联类图）

```mermaid
classDiagram
  class AnswerCell {
    +string key
    +string status
    +string selected
    +bool_null correct
    +string source
    +number ts
  }
  class AnswerStats {
    +number total
    +number answered
    +number correct
    +number wrong
    +number unanswered
    +number accuracy
  }
  class answerView {
    <<pure_module_answerView>>
    +shouldMergeGlobal(mode, filter) bool
    +answerCellOf(key, sessionAns, prog, useGlobal) AnswerCell
    +buildMergedAnswers(items, sessionAnswers, progressByKey, useGlobal) MergedAnswerMap
    +countStats(items, answers) AnswerStats
    +firstUnansweredIndex(items, progressByKey) number
    +nextOpenIndex(items, sessionAnswers, progressByKey, useGlobal, from) number
  }
  class scopeLabel {
    <<pure_module_scopeLabel>>
    +normalizeChapterKeys(chapters) stringList
    +chaptersLabel(chapters) string
    +typesLabel(types) string
    +scopeLabel(filter) ScopeLabel
  }
  class chapterFocus {
    <<pure_module_chapterFocus>>
    +ancestorKeysOf(key) stringList
    +ancestorKeysOfMany(keys) stringList
    +pickFocusKey(keys) string
    +centeredScrollTop(input) number
  }
  class Session {
    +string id
    +string bankId
    +string mode
    +ScopeFilter filter
    +stringList items
    +number index
    +AnswerMap answers
  }
  class ProgressRow {
    +string key
    +number attempts
    +bool lastCorrect
    +string lastSelected
    +number lastTs
    +bool favorite
    +bool inWrong
  }
  class sessionModule {
    <<module_session_ts>>
    +createOrResumeSession(bankId, mode, filter, opts) Session
    +isSharedResumable(s, bankId, sig) bool
    +resolveResumeShared(sessions, bankId, sig) Session
  }
  class QuizPage {
    +useLiveQuery getProgress(bankId) ProgressMap
    +answerCellOf() AnswerCell
    +buildMergedAnswers() MergedAnswerMap
    +nextOpenIndex() number
  }
  class AnswerSheet {
    +answers MergedAnswerMap
    +sessionAnswers AnswerMap
    +countWrong() number
    +sheetRows() SheetRowList
  }
  class ChapterTree {
    +nodes ChapterNodeList
    +selectedKeys stringList
    +focusKeys stringList
    +override boolMap
    +touched bool
  }
  class PracticeSetupPage {
    +chapters stringList
    +recentSessions SessionList
  }
  class HomePage {
    +recent SessionList
    +resumable Session
  }

  answerView ..> Session : reads answers(会话口径)
  answerView ..> ProgressRow : reads attempts/lastCorrect(全局口径)
  answerView <.. QuizPage : 派生 cell / merged / nextOpenIndex
  answerView <.. sessionModule : firstUnansweredIndex
  QuizPage --> AnswerSheet : answers(合并) + sessionAnswers(会话)
  AnswerSheet ..> answerView : 与 countStats 同构口径
  scopeLabel <.. PracticeSetupPage : 最近练习记录文案
  scopeLabel <.. HomePage : 最近学习记录 + 继续练习提示行
  chapterFocus <.. ChapterTree : 祖先 / 定位目标 / 居中数值
  PracticeSetupPage --> ChapterTree : focusKeys = 已选章节 / 上次练习章节
  chapterFocus ..> sessionModule : 间接(Session.filter.chapters 为完整路径 key)
```

---

## 3. 变更 C：最近练习记录精确到小章节（C11）

### 3.1 纯函数模块 `src/core/scopeLabel.ts`（新）

```ts
import { TYPE_LABEL } from '../types/models';
import type { ScopeFilter } from '../types/models';

/** 展示预算：最多几条 + 字符上界（防止长路径把卡片撑开 / 触发 e2e 的 t.length<120 行过滤） */
export const MAX_SCOPE_CHAPTERS = 2;
export const MAX_SCOPE_TYPES = 2;
export const MAX_SCOPE_CHARS = 32;

/** 规范化：去空/非字符串、去重、祖先吸收后代（'A' 存在时丢弃 'A / B'）、按字符串排序（确定性） */
export function normalizeChapterKeys(chapters?: string[] | null): string[];

/** 章节文案：无 → '全部章节'；1 条 → 完整路径；多条 → 'A / B、C / D'(≤2 条) + ' 等 N 章' */
export function chaptersLabel(chapters?: string[] | null): string;

/** 题型文案：无 → '全部题型'；否则 TYPE_LABEL 映射（'' → '未分类'），≤2 条 + ' 等 N 项' */
export function typesLabel(types?: string[] | null): string;

export interface ScopeLabel {
  chaptersText: string;   // 必给（无章节 = '全部章节'）
  typesText: string;      // 必给（无题型 = '全部题型'）
  text: string;           // 卡片/提示行的组合文案：chaptersText [+ ' · ' + typesText(仅当有题型)]
  hasChapters: boolean;
  hasTypes: boolean;
}
/** 由 session.filter 直接产出展示文案（null/undefined 安全） */
export function scopeLabel(filter?: ScopeFilter | null): ScopeLabel;
```

`chaptersLabel` 伪代码（预算规则写死）：

```
keys = normalizeChapterKeys(chapters)
if keys.length === 0: return '全部章节'
shown = []
used = 0
for k of keys:
    if shown.length >= MAX_SCOPE_CHAPTERS: break
    if shown.length === 0: shown.push(k); used = k.length; continue     // 至少展示第 1 条（即使超预算，不切成半截路径）
    if used + 3 + k.length <= MAX_SCOPE_CHARS: shown.push(k); used += 3 + k.length
    else: break
hidden = keys.length - shown.length
return shown.join('、') + (hidden > 0 ? ` 等 ${keys.length} 章` : '')
```

- `normalizeChapterKeys` 的「祖先吸收」：选中 `A` 与 `A / B` 同时存在（历史会话/手工 URL）→ 只显示 `A`（更短更准）。
- `未分类章节`（单段 key）原样展示；`''`/`undefined` 段被过滤。
- **不做**「章节改名回查」：章节改名/重导入后旧会话里的旧路径**原样展示**（不查 questions、不校正）——这是刻意的降级（改动痕迹可追溯，避免把旧记录错配到新章节）。
- 排序用字符串升序（与 `normalizeFilter` 一致）→ 同集合不同顺序的输入输出一致（可断言）。

### 3.2 展示接线（行号级）

**PracticeSetupPage（`L705-738` 最近练习记录）**

```tsx
{recentSessions.map((s) => {
  const finishedExam = s.mode === 'exam' && s.status === 'finished' && !!s.result;
  const label = scopeLabel(s.filter);                        // ← 新增
  return (
    <button key={s.id} data-recent-session={s.id} …>          {/* ← 附加属性 */}
      <span className="min-w-0 flex-1">
        <span className="block truncate …">{/* L720-724 行1 一字不改 */}</span>
        <span className="mt-0.5 block text-[11px] text-slate-400">{/* L725-730 行2 一字不改 */}</span>
        {/* ↓ 新增第 3 行（C11：放最后一行，避免破坏相邻文案断言） */}
        <span className="mt-0.5 block truncate text-[11px] text-slate-400" data-recent-chapters={label.chaptersText} title={label.text}>
          {label.text}
        </span>
      </span>
      <ChevronRight … />
    </button>
  );
})}
```

**HomePage（`L400-431` 最近学习记录）**

- 行1（`L419-422`）、行2（`L423-425`）**不改**（`qa_14` N1-6a 断言 `内科学 · 背题模式 · 进行中` 相邻性）；
- 追加第 3 行：`<span className="mt-0.5 block truncate text-[11px] text-slate-400" data-recent-chapters={label.chaptersText}>{label.text}</span>`；
- 卡片 `button` 加 `data-recent-session={s.id}`。

**HomePage「继续练习」提示行（`L254-259`）**

```tsx
<p className="relative mt-2 truncate text-[11px] text-primary-100/85">
  {MODE_LABEL[resumable.mode]} · {resumableBank?.name ?? '题库'}
  {scopeLabel(resumable.filter).hasChapters ? ` · ${scopeLabel(resumable.filter).chaptersText}` : ''}
  {' '}· 第 {Math.min(resumable.index + 1, resumable.items.length)} / {resumable.items.length} 题
</p>
```

- 无章节筛选（全部章节 / 纯按题型）时**不插入**片段 → 保持 `顺序练习 · 内科学 · 第 x / N 题` 原样；
- 该 `<p>` 仍是 `truncate`，无横向溢出风险（`qa_12`「11 页无横向溢出」保持）。

**不动的既有文案入口（重要）**

| 位置 | 现状 | 结论 |
|---|---|---|
| `PracticeSetupPage` `chaptersSummary`（`L311-312`，`shortKey` 取叶名） | 用于 SelectorCard「章节」值、范围提示 chip、**重做弹窗「范围：…」** | **不改**（`qa_18` V13-6.10 精确断言 `范围：QA13自建库 · 第一组 · 全部题型（共 4 题）`） |
| `HomePage`「最近学习章节」区块（`L360-389`） | 已用 `chapterKey(lastQuestion.chapter)` 完整路径 | 不改（已满足） |
| `QuizPage` 顶栏章节（`L764-765`）/题目信息弹窗 | 已用完整路径 + `title` | 不改 |

---

## 4. 改动文件清单（行号级）

| 文件 | 改动 | 估算 |
|---|---|---|
| `src/core/answerView.ts`（**新**） | `AnswerCell/AnswerStats` + `EMPTY_CELL` + `shouldMergeGlobal` / `answerCellOf` / `buildMergedAnswers` / `countStats` / `firstUnansweredIndex` / `nextOpenIndex` | +150 |
| `src/core/scopeLabel.ts`（**新**） | 3 个常量 + `normalizeChapterKeys` / `chaptersLabel` / `typesLabel` / `scopeLabel` | +95 |
| `src/core/chapterFocus.ts`（**新**） | `ancestorKeysOf` / `ancestorKeysOfMany` / `pickFocusKey` / `centeredScrollTop` | +60 |
| `src/core/session.ts` | `L103-104` progress 条件扩到共享组；`L114-128` 新增 `startIndex` 并写入 `session.index`；import `firstUnansweredIndex` | +10 / −2 |
| `src/pages/QuizPage.tsx` | import（`L38`、新增 answerView）；`L119` 后新增 `progressMap` liveQuery / `mergeGlobal` / `cell` / `judged` / `selected` / `isHistorical` / `mergedAnswers` 门控 memo；`L94-107` 旧派生块删除；`L289-303` `scheduleAutoNext` 改 `target`；`L402-408`、`L525-531` 目标改 `nextOpenIndex`；`L581-598` `summary` 改 `countStats`；`L761` `answerSheet` 改 `mergedAnswers`；`L834` main 加 `data-*`；`L840` 前插入历史提示条；`L845-846`/`L853`/`L857-858` 改 `cell`；`L865` 横幅加 `source==='session'`；`L965-977` 传 `sessionAnswers` | +48 / −22 |
| `src/components/AnswerSheet.tsx` | `L57-70` props 加 `sessionAnswers?`；`L72-81` 解构；`L99-100` 改 `filterMap`；`L165-193` 宫格加 `data-state` / `data-source` / `data-answered`；顶部注释补 v1.6 口径 | +26 / −6 |
| `src/components/ChapterTree.tsx` | `L14` import；`L19-34` props 加 `focusKeys?`；`L105-133` state/ref/`toggleExpand` 修 bug/自动定位 effect；`L163-166` 传 `depth`；`L218` 根节点 ref + `data-chapter-tree` / `data-focus-key`；文件头注释补 v1.6（**并保留 B5 三条契约注释**） | +70 / −6 |
| `src/pages/PracticeSetupPage.tsx` | import `scopeLabel`；`L311-312` **不动**；新增 `focusChapterKeys` memo；`L831-837` `ChapterTree` 加 `focusKeys`；`L705-738` 最近记录加第 3 行 + `data-recent-*` | +24 / −2 |
| `src/pages/HomePage.tsx` | import `scopeLabel`；`L254-259` 提示行插章节；`L400-431` 最近记录加第 3 行 + `data-recent-*` | +18 / −2 |
| `src/pages/BankDetailPage.tsx` | **不改**（可选：在 `L293` 前加一行注释说明「v1.6 刻意不传 focusKeys，保 qa_16 B2-1」） | 0 / +1 |
| `src/core/__tests__/answerView.test.ts`（**新**） | 23 条（§6-A） | +210 |
| `src/core/__tests__/scopeLabel.test.ts`（**新**） | 14 条（§6-B） | +120 |
| `src/core/__tests__/chapterFocus.test.ts`（**新**） | 10 条（§6-C） | +85 |
| `src/core/__tests__/shared.test.ts` | 追加 5 条「新会话 index 定位」用例（§6-D） | +55 |
| `src/core/__tests__/sheetView.test.ts` | 追加 2 条「两张地图口径」用例（§6-E） | +25 |
| `src/types/models.ts` | **不改**（C8） | 0 |
| `src/db/db.ts` / `src/db/repo.ts` | **不改**（不升 version、不加查询、不给 `getProgress` 加 `dbReady`） | 0 |

**类型变更小结**：新增类型只出现在 `answerView.ts`（`AnswerCell` / `AnswerStatus` / `AnswerSource` / `AnswerStats`）与 `scopeLabel.ts`（`ScopeLabel`）与 `chapterFocus.ts`（`CenteredScrollInput`）；`Session` / `ProgressRow` / `ScopeFilter` / `Settings` 字段**零变化** → 备份/自动备份/迁移/`version.test.ts` 全部不受影响。

---

## 5. 边界与回归风险

1. **v1.4 共享会话语义**：`hit` 分支不动，`index` 不重定位（C4）；`signature`、`mode`、`items`、`answers` 一字不改 → `qa_20` V14S-* 全部成立。新增的 `getProgress` 只在**新建**分支触发。
2. **`继续上次：第 x / N 题`**（`PracticeSetupPage L681`）与首页「继续练习」提示读 `session.index`，与 C4 一致（已存在会话不重定位）。
3. **只看错题**：`countWrong` / `sheetRows` 仍吃会话地图（C6）；`qa_21` 的 `错题 M 题 · 共 N 题`、`本次练习暂无错题`、`aria-pressed` 全部不变。**唯一预期变化**：在共享组会话里，答题卡**统计行**的「已答/正确/错误/未做」现在反映全局（可能大于本次会话作答数）——`qa_21` 若在「未作答会话」场景断言 `已答 0`，需按 v1.6 更新为「全局已答数」。
4. **重做清空（`core/redo.ts` 不动）**：重做删 `progress/attempts` → 答题页的 `progressMap` liveQuery 重发 → 历史 cell 自动回退为「未做」（可重新作答）；若答题页正开着该会话，`cell.source` 从 `progress` 变 `none`，无需刷新。重做同时删交集非 exam 会话（既有语义）。
5. **自动备份 / 完整备份恢复**：恢复写 `progress/sessions` → `progressMap` 重发 → 视图即时同步（零新增订阅逻辑）。`AutoBackupPayload` 结构未变。
6. **v1.3 混合会话（mode∈G + filter.source）**：`shouldMergeGlobal=false`（C1）→ 与 v1.4 A1 一致，既不合并全局也不改 `index`。`qa_19` V13-18.6a、`qa_20` V14S-6.8 不变。
7. **wrong/fav 可重刷**：不合并 → 进答题页所有题显示未答、可作答（否则错题永远做不了）；提交后本会话内立即锁定（原有行为）。
8. **exam 闭卷**：`shouldMergeGlobal('exam')=false`；`judged` 恒 false；答题卡统计走 exam 分支（`selected !== ''`）；`复盘`（`ExamResultPage:261`）仍读 `session.answers`。C4 对 exam 恒 0。
9. **`recite` 零视觉变更**：`judged` 恒 false；答题卡中性；统计行为「共 N 题 · 背题模式不计入统计」；背题只推 `index`。**注意**：`C4` 让背题**新会话**也定位到第一道未做 —— 若 `qa_14` 存在「已有进度的范围进入背题应从第 1 题开始」类断言，需按 C4 更新（本设计认为定位到未做更符合「背题补完」预期；如需回退，只把 `L114` 的 `isSharedMode(mode)` 收窄为 `mode !== 'recite'` 一行）。
10. **快刷自动下一题跳过已做**（C5）：全新数据下 `nextOpenIndex(from+1) === from+1`，`qa_15` 行为逐帧一致；只有「后续题已被跨入口做过」时才跳。`toFinish` 语义泛化为「其后无未做题」→ 可能比末题更早弹完成总结（正确行为）。
11. **`judged` 来源变化的影响面**：`handleSelect` / `handleSubmit` / `handleSelfRate` / 提交按钮 / 自评按钮 / `essayDraft` 全部沿用 `!judged` 条件 → **无需新增禁用态或错误 Toast**；不会出现「点了没反应」的静默失败（选项与按钮都不渲染/不可点，且历史提示条给出说明）。
12. **性能（2 万题）**：`progressMap = useLiveQuery(getProgress(bankId))` 是**一次** `bankId` 索引 `toArray()`（不是逐题 `get`）；本体 `answerCellOf` 为 O(1) `Map.get`；`buildMergedAnswers` 只在答题卡打开时构建（`items` 规模一次遍历）。**风险点**：每次提交都会触发该 liveQuery 重发（每次 `toArray` ≤ 2 万行，与 v1.5 `BankDetailPage` 同量级，实测可接受）。若低端机实测卡顿，P2 优化：把订阅收窄为 `db.progress.where('bankId').equals(bankId)` 仍相同 → 更彻底的做法是仅订阅「当前题 + 答题卡打开时的 items」；本轮**不做**，已记录。
13. **PSD（D2 教训）**：新的 `useLiveQuery(() => (session ? getProgress(session.bankId) : Promise.resolve(undefined)), [session?.bankId])` 与既有 `progRow` 写法同构（查询在函数体内**同步发起**，无前置 `await`、无 `dbReady`）；`repo.getProgress` 是 `async function` 但首语句即 Dexie 查询，已在两个页面验证（`PracticeSetupPage:172`、`BankDetailPage:50`）。**禁止**为了「顺便」在 `repo.getProgress` 里加 `dbReady`/`try` 包装。
14. **`ChapterTree` bug 修复的连带影响**：`toggleExpand` 从「点两次」变「点一次」→ 若任一 e2e 脚本依赖「先点一次无变化」的旧行为会失败（已 grep：没有任何脚本点箭头两次或断言"点一次不变"，`qa_23` 的 `expandNode` 只点 `aria-label="展开"` 的箭头，且用在 `BankDetailPage` 的 `defaultExpandDepth=0` 树上，行为不变）。
15. **`qa_16` 硬约束（必须保持）**：`BankDetailPage` 不传 `focusKeys`；`ChapterTree` 新增的 `data-chapter-tree` / `data-focus-key` 只加在根 `div`；**没有**给行按钮加 `aria-label`、**没有**给章节名 span 之外的右列加 `truncate`/`leading-snug`、章节名 span 的 `truncate leading-snug` 未动。
16. **`qa_23` 相关**：设置页章节弹层在 `chapters` 为空且无历史会话时不传任何 focus → 渲染节点数与 v1.5 一致（V15-11.3 的 `badges` 断言 `includes('5') && includes('10')` 不受影响）；`!/已答/.test(text)` 也不受影响（新增的是 `data-*`，无「已答」文字）。
17. **`qa_18` 行文本断言**：章节行放**最后一行**且预算 ≤ 32 字符 → `顺序练习 · 进行中 · 第 2 / 3 题` 的相邻 substring 保持；行总长仍 ` < 120`（`qa_18_lib.setupInfo` 的过滤门槛）。
18. **`qa_12` 无横向溢出**：新增行均带 `truncate` 且父容器 `min-w-0 flex-1` → 11 页断言安全。
19. **`qa_14` N1-6a / N1-10**：HomePage 卡片行 1 一字不改（`内科学 · 背题模式 · 进行中`）；`!/背题模式/` 的否定断言不受新增行影响（新增行为章节路径 + 题型，不含模式字样）。
20. **章节进度条（v1.5）与答题页数字自洽**：`aggregateChapterProgress` 与 `answerView` 共用 `attempts>0` + `lastCorrect` 口径 → 同一题在章节进度条与答题卡上「已答/对错」永远一致（可作 QA 交叉验收点）。
21. **不碰**：`core/stats.ts`、`core/redo.ts`、`core/chapterProgress.ts`、`core/exam.ts`、`core/backup.ts`、`core/autobackup.ts`、`db/*`、`types/models.ts`、`android/`、`e2e/`、`vite.config.*`、`package.json`、`APP_VERSION`、`SEED_VERSION`。

---

## 6. 单元测清单（vitest 只收 `*.test.ts`，故全部纯函数驱动）

### A. `src/core/__tests__/answerView.test.ts`（新，23 条）

| # | 用例 | 断言 |
|---|---|---|
| 1 | `shouldMergeGlobal`：6 个 G 模式 + 无 source | 全 `true` |
| 2 | `shouldMergeGlobal`：`wrong` / `fav` / `exam` | 全 `false` |
| 3 | `shouldMergeGlobal`：`quick` + `{source:'wrong'}`（v1.3 混合会话） | `false` |
| 4 | `answerCellOf` 会话已判定优先 | session 对 + progress 错 → `correct/session` |
| 5 | `answerCellOf` progress 已答 & `lastCorrect=true` | `status=correct, source=progress, selected=lastSelected` |
| 6 | `answerCellOf` progress 已答 & `lastCorrect=false` | `status=wrong, correct=false` |
| 7 | **`attempts:0` + `favorite:true`**（重做后仅收藏行） | `unanswered/none`（v1.5 B2 同口径） |
| 8 | `useGlobal=false` 且 progress 已答 | `unanswered/none`（exam/wrong/fav） |
| 9 | 会话草稿（`correct:null, selected:'A'`） | `judging/session` |
| 10 | 会话草稿 + progress 已答 + `useGlobal=true` | `correct(或 wrong)/progress`（C2 ② 优先于 ③） |
| 11 | 会话 `selected:''` 且 `correct:null` | `unanswered` |
| 12 | **同构性**：对同一组 items 逐题比 `answerCellOf` 与 `buildMergedAnswers` 的结果 | 每题 `correct/selected` 完全一致（防两套口径分叉） |
| 13 | `buildMergedAnswers` 只注入 items 内 key | progress 里多出的行不出现在结果中 |
| 14 | `buildMergedAnswers` `useGlobal=false` | 与 `sessionAnswers` 深等 |
| 15 | `countStats`：5 题 3 对 2 错 | `{total:5,answered:5,correct:3,wrong:2,unanswered:0,accuracy:60}` |
| 16 | `countStats`：含 `judging` 与未答 | 不计入 `answered`；`unanswered` 正确 |
| 17 | `countStats`：`items=[]` | `total:0, accuracy:0`（无 `NaN`/`Infinity`） |
| 18 | `countStats`：1/3 对 | `accuracy === 33.3`（一位小数） |
| 19 | `firstUnansweredIndex`：前 3 已答 | 返回 `3` |
| 20 | `firstUnansweredIndex`：全部已答 / 空 items / progress undefined / 仅 `attempts:0` | 全返回 `0` |
| 21 | `nextOpenIndex`：中间 2 题已答（useGlobal） | 跳到第一个未答下标 |
| 22 | `nextOpenIndex`：`judging` 视为可做；`from >= items.length` → `-1`；全部已答 → `-1` |
| 23 | 纯函数约定 | 调用前后 `progressByKey` / `sessionAnswers` / `items` 未被修改（`JSON.stringify` 比对）；文件内不 import `db` |

### B. `src/core/__tests__/scopeLabel.test.ts`（新，14 条）

1. `chaptersLabel(undefined)` / `([])` → `'全部章节'`；`hasChapters=false`。
2. 单章节 `'神经外科疾病 / 颅脑损伤'` → 原样。
3. 两章节 → `'A / B、C / D'`（`、` 连接，无 `等 N`）。
4. 三章节 → `'A、B 等 3 章'`（N = 总数）。
5. 祖先吸收：`['A','A / B','C']` → `'A、C'`。
6. 去重/去空：`['A','A','','   ']` → `'A'`。
7. `未分类章节` 单段 → `'未分类章节'`（无 `等 N`）。
8. 字符预算：第 1 条 40 字符（超 `MAX_SCOPE_CHARS`）→ 仍完整展示第 1 条 + 后接 `' 等 N 章'`（不切断路径）。
9. 字符预算：两条合计 > 32 → 只展示第 1 条 + `' 等 N 章'`。
10. `typesLabel([''])` → `'未分类'`；`typesLabel(['A1','A2'])` → `'A1型题、A2型题'`；3 项 → `'A1型题、A2型题 等 3 项'`；空 → `'全部题型'`。
11. `scopeLabel({chapters:['A / B'], types:['A1']}).text` → `'A / B · A1型题'`。
12. `scopeLabel({})` / `scopeLabel(null)` → `text '全部章节'`（不含 `全部题型`），不抛错。
13. 确定性：打乱输入顺序 → 输出相同的 `chaptersText`（排序生效）。
14. 上界与纯度：20 条超长章节 → `text.length <= 48`；入参对象未被修改；不 import `db`。

### C. `src/core/__tests__/chapterFocus.test.ts`（新，10 条）

1. `ancestorKeysOf('A / B / C')` → `['A','A / B']`。
2. `ancestorKeysOf('A')` / `('')` / `('  ')` → `[]`。
3. `ancestorKeysOf('未分类章节')` → `[]`（单段）。
4. 段间空白容错：`('A  /  B')` → `['A']`。
5. `ancestorKeysOfMany(['A / B','A / C'])` → `['A']`（去重）。
6. `ancestorKeysOfMany(['A / B','D / E'])` → `['A','D']`（保序）。
7. `ancestorKeysOfMany([])` / `null` → `[]`。
8. `pickFocusKey(['',' A','B'])` → `'A'`；`[]` → `''`。
9. `centeredScrollTop`：元素在容器下方 200px 且容器高 400 / 元素高 48 → `scrollTop` 增大 `200-(400-48)/2 = 24`；已在中央 → 变化 ≤ 1。
10. `centeredScrollTop`：结果 clamp 到 `0..(scrollHeight-clientHeight)`；`scrollHeight <= clientHeight`（不可滚）→ 原值返回；入参未被修改。

### D. `src/core/__tests__/shared.test.ts` 追加（5 条，集成，fake-indexeddb）

1. 造 5 题共享范围 + 前 2 题 `progress.attempts=1` → `createOrResumeSession(…,'quick',{})`：`index === 2`、`items.length === 5`。
2. 全部 5 题已有 progress → 新会话 `index === 0`。
3. 已有 active 共享会话（`index: 3`）+ 新增 progress → 再来 `createOrResumeSession`：**命中且 `index` 仍为 3**（C4 不重定位）、同 `id`。
4. `exam` 新会话（有 progress）→ `index === 0`。
5. `wrong` / `fav` 新会话（有 progress）→ `index === 0`（且 `items` 仍按 source 过滤）。

### E. `src/core/__tests__/sheetView.test.ts` 追加（2 条，固化 C6 两张地图契约）

1. 同一 items：`answers`（合并，含历史错）与 `sessionAnswers`（会话，无该题）→ `countWrong(items, sessionAnswers) === 0`、`sheetRows(items, sessionAnswers, true)` 为空，而 `countWrong(items, answers) === 1`。
2. `sheetRows(items, sessionAnswers, true)` 的 `index` 仍为**原始下标**（v1.4 语义未变）。

### F. 不受影响（必须保持全绿）

`scope.test.ts`、`sessionMode.test.ts`、`redo.test.ts`、`dbFlow.test.ts`（除新增用例）、`stats.test.ts`、`chapters.test.ts`、`chapterProgress.test.ts`、`models.test.ts`、`version.test.ts`、`backup.test.ts`、`autobackup.test.ts`、`exam.test.ts`、`answer.test.ts`、`sorter.test.ts`、`importer/exporter/richText.test.ts`。
**唯一需关注的既有文件**：`dbFlow.test.ts` 中若有「新建共享会话后 `index === 0`」的断言且该 scope 已写 progress → 需复核（本设计：仅当该 scope 存在 `attempts>0` 的 progress 时 index 才非 0）。

---

## 7. E2E 钩子与交 QA 要点

### 7.1 稳定选择器（本设计固定，勿改）

| 目标 | 选择器 |
|---|---|
| 答题页合并状态 | `main[data-merge-global="0|1"]`、`main[data-answer-source="session|progress|none"]`、`main[data-answer-status="unanswered|judging|correct|wrong"]` |
| 历史答案提示条 | `[data-historical-answer="1"]` |
| 答题卡宫格 | 既有 `button`（文本为原始序号）新增 `data-state` / `data-source` / `data-answered` |
| 章节树根 | `[data-chapter-tree]`（附 `data-focus-key="<key>"`） |
| 现有章节契约 | `[data-chapter-key]` / `[data-chapter-stat]` / `[data-chapter-bar]` / `[data-seg]`（**不变**） |
| 最近记录 | PracticeSetupPage 与 HomePage 的卡片 `data-recent-session="<id>"`、章节行 `data-recent-chapters="<chaptersText>"` |

### 7.2 建议新增脚本 `e2e/qa_24_global_answer_sync.cjs`

1. **G-1 小章节做过 → 大章节已做**：在 `神经外科疾病 / 颅脑损伤`（小章节）做 2 题 → 返回设置页切到大章节 `神经外科疾病`（或 `?mode=seq` 全库）→ 进入答题页：该 2 题 `main[data-answer-source="progress"]`、`data-answer-status` 为对/错、选项高亮历史选择、出现 `[data-historical-answer="1"]`、**无**「提交答案」按钮、点选项无变化（`answers` 键数不变）。
2. **G-2 新会话 index 定位**：上述大章节新会话进入即 `第 3 / N 题`（第一道未做）；全做完后再进 → `第 1 / N 题`。
3. **G-3 答题卡统计=全局**：打开答题卡 → `已答 2`（≥ 本次会话数）；`data-source="progress"` 的格子有绿/红；`只看错题` 的 `错题 M 题` 仍只数本次会话（0）。
4. **G-4 exam 不合并**：进模拟考（含已做过题）→ 全部显示未答蓝色、`data-merge-global="0"`；交卷后成绩页正常。
5. **G-5 wrong/fav 可重刷**：错题练习进入 → 已做过题**仍可作答**（`data-merge-global="0"`，无历史提示条），提交后立刻判分。
6. **G-6 快刷跳过已做**：范围 5 题，第 3 题已做过（progress）→ 进快刷，第 1 题答对 → 600ms 后落到第 2 题（未做，正常）+ 若第 2 题也做过 → 直接落到第 4 题；其后无未做 → 弹「本次练习完成」。
7. **G-7 重做清空联动**：设置页重做该范围 → 答题页（不刷新重进）历史题变 `data-answer-source="none"`、可作答。
8. **G-8 背题零变更**：背题进入 → 无绿红、答题卡 `共 N 题 · 背题模式不计入统计`；`idbCount(progress/attempts/daily)` 不变。

### 7.3 建议新增脚本 `e2e/qa_25_chapter_focus.cjs`

1. **C-1 弹层自动定位**：`/#/practice/builtin-neike?chapter=<深层 key>` → 打开「章节」Sheet → 祖先箭头均为 `aria-label="收起"`（已展开）、目标行 `[data-focus-key]` 对应节点位于 Sheet 可视区中部（`getBoundingClientRect()` 与滚动容器比对，容差 ±30px）。
2. **C-2 一次点击即折叠**（F4 修复）：在某默认展开的顶层节点箭头点**一次** → 子行立即消失（旧版需两次）。
3. **C-3 不回弹**：手动折叠某祖先 → 关弹层再开（`focusKeys` 相同）→ 重新按当前已选定位（新挂载）；在**同一**次打开内手动折叠后不因 `selected` 变化被强制展开。
4. **C-4 降级**：把会话 `filter.chapters` 改成不存在的 key → 打开弹层不抛错、不滚动（`console` 无 error）。
5. **C-5 BankDetailPage 不变**：`qa_16` B2-1/B2-1b 仍成立（默认全折叠、8 个顶层节点）。

### 7.4 既有脚本影响评估（结论：多数**不需改**，但必须实跑）

| 脚本 | 依赖 | 结论 |
|---|---|---|
| `qa_16_bankdetail.cjs` | `chapNames`(span.truncate.leading-snug)、`chapBtns`(排除带 aria-label)、B2-1/B2-1b 默认折叠、B1-2…B1-4 首屏几何 | **不改**（`BankDetailPage` 不传 `focusKeys`；`toggleExpand` 修复对 `defaultExpandDepth=0` 行为等价） |
| `qa_23_chapter_progress.cjs` | `[data-chapter-key]` / `[data-chapter-stat]` / `[data-chapter-bar]` / `[data-seg]`；V15-11 多选树无进度列、无「已答」文案、灰徽标 | **不改**（新增仅 `data-*`；弹层无 focus 时展开状态不变） |
| `qa_21_wrong_filter.cjs` | 只看错题口径、`错题 M 题`、统计行文案、chip 状态 | **看用例**：`错题 M 题` 与筛选行为不变；若存在「未作答会话 → 答题卡 已答 0」类断言，需按 v1.6 改为全局口径 |
| `qa_20_shared_progress.cjs` | 共享会话 id/`items`/`index`/`mode`、继续上次 | **不改**（hit 不重定位、`index` 语义不变）；新增 progress 查询不影响 DB 断言（无新写入） |
| `qa_19_mode_switch.cjs` | 切模式不改 `signature`/`items`/`answers`、Toast | **不改** |
| `qa_14_recite.cjs` | 首页「内科学 · 背题模式 · 进行中」、背题不写统计、`继续上次` | **不改**（卡片行 1 未动；背题统计不动）；若存在「已有进度范围进入背题 index=0」断言 → 见 §5-9 |
| `qa_15_quick.cjs` | 快刷点选即判分、600ms 自动下一题 | **不改**（全新数据下 `nextOpenIndex(i+1)=i+1`）；若断言末题完成总结时机 → 注意 C5 的泛化 |
| `qa_18_redo.cjs` / `qa_18_lib.cjs` | 最近练习记录行文本相邻性（`顺序练习 · 进行中 · 第 2 / 3 题`）、`t.length<120`、重做弹窗 `范围：…`（`shortKey`） | **不改**（C11：章节行在最后一行、`chaptersSummary` 未动、文案有字符预算） |
| `qa_22_redo_grey.cjs` | D2 同页置灰 | **不改**（`redo.ts`/`repo.ts` 未动） |
| `qa_17*`（自动备份）/ `qa_11`（备份） | 表结构 / payload | **不改**（C8） |
| `qa_12_persist_layout.cjs` | 11 页无横向溢出 | **不改**（新增行均 `truncate`） |
| `qa_01/02/04/05/06/07/08/09/10/13` | 与本轮无交集 | **仅回归** |

> 测试顺序：`npx tsc --noEmit` → `npm run test` → `npm run build` → **重启** `vite preview --port 4173`（dist 哈希变化）→ `qa_24` → `qa_25` → 回归 `qa_16 / qa_17b / qa_18 / qa_19 / qa_20 / qa_21 / qa_22 / qa_23 / qa_14 / qa_15 / qa_12`。

---

## 8. 任务分解（≤5 个任务，每个 ≥3 文件；首个任务 = 地基/基础设施层）

### 8.1 依赖包

**本轮不新增任何第三方依赖**（`package.json` 零变更）：
```
- 无新增依赖：只用 react@18 / dexie@4 / dexie-react-hooks / react-router-dom / lucide-react / tailwindcss / vitest 既有依赖
```

### 8.2 任务列表

| Task ID | 名称 | 源文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 纯函数地基（三个新 core 模块 + 三份新单测；后续所有任务只消费它们） | `src/core/answerView.ts`（新）、`src/core/scopeLabel.ts`（新）、`src/core/chapterFocus.ts`（新）、`src/core/__tests__/answerView.test.ts`（新）、`src/core/__tests__/scopeLabel.test.ts`（新）、`src/core/__tests__/chapterFocus.test.ts`（新） | — | P0 |
| **T02** | 会话层：新会话 index 定位到第一道未做（C4） | `src/core/session.ts`、`src/core/__tests__/shared.test.ts`（追加 5 条）、`src/core/__tests__/dbFlow.test.ts`（复核新增会话 index 断言并补 1 条） | T01 | P0 |
| **T03** | 答题页合并答案视图接线（C2/C3/C5/C6/C7 + `data-*` 钩子） | `src/pages/QuizPage.tsx`、`src/components/AnswerSheet.tsx`、`src/core/__tests__/sheetView.test.ts`（追加 2 条两张地图用例） | T01 | P0 |
| **T04** | 章节树默认定位当前章节 + 最近记录精确到小章节（C10/C11） | `src/components/ChapterTree.tsx`、`src/pages/PracticeSetupPage.tsx`、`src/pages/HomePage.tsx` | T01 | P1 |
| **T05** | 集成收尾：边界修补 + 全量校验（不改 schema、不新增依赖、保 B5 契约） | `src/pages/QuizPage.tsx`、`src/components/AnswerSheet.tsx`、`src/components/ChapterTree.tsx` | T01, T02, T03, T04 | P1 |

### 8.3 实施顺序与自测命令

| 步 | 内容 | 校验 |
|---|---|---|
| S1 | `answerView.ts` / `scopeLabel.ts` / `chapterFocus.ts` 三个纯函数模块（按 §1.1 / §3.1 / §2.1 签名与伪代码逐字实现） | `npx tsc --noEmit` |
| S2 | 三份新单测（§6-A/B/C）→ 先锁死纯函数口径 | `npm run test`（新用例全绿） |
| S3 | `session.ts`（§1.5）+ `shared.test.ts` 5 条 + `dbFlow.test.ts` 复核 | `npm run test` |
| S4 | `QuizPage.tsx`（§1.2 表逐行 + §1.3 伪代码）+ `AnswerSheet.tsx`（§1.4）+ `sheetView.test.ts` 2 条 | `npx tsc --noEmit`、`npm run test` |
| S5 | `ChapterTree.tsx`（§2.2）+ `PracticeSetupPage.tsx`（§2.3 + §3.2）+ `HomePage.tsx`（§3.2） | `npx tsc --noEmit` |
| S6 | 全量：`npm run test` + `npm run build`；重启 `vite preview --port 4173` 交 QA 跑 `qa_24` / `qa_25` + 回归集合（§7.4） | QA 报告 |

---

## 9. Anything UNCLEAR（假设与降级）

1. **`docs/PRD-v1.6-*.md` 未找到**：本轮按 team-lead 的需求要点设计。若 PRD 对文案/阈值有不同要求（例如「等 N 章」的 N 是否含已展示条目、卡片是否允许 3 行、`MAX_SCOPE_CHARS` 取值），只需改 `scopeLabel.ts` 的 3 个常量与 1 个拼接表达式。
2. **「章节树弹层」范围**：需求里写「BankDetailPage 中用于选择章节的 Sheet」——**实际代码中不存在**（F3：`BankDetailPage` 是内联只读目录，真正弹层只在 `PracticeSetupPage`）。本设计只覆盖 `PracticeSetupPage`，并给出「不得在 `BankDetailPage` 自动展开」的理由（`qa_16` B2-1/B2-1b + 首屏几何）。若产品坚持要详情页也自动展开，需同时授权放宽 `qa_16` 的 B2-1 / B2-1b 断言（属**需求变更**，不在本轮）。
3. **「等 N 章」的 N**：本设计取**章节总数**（如 5 章展示 2 条 → `A、B 等 5 章`）。若产品要求「其余 N 章」（3），仅改 `hidden` 计算一处。
4. **「已做题在共享组的锁定只读」是否可能让用户「卡住」**：不会——(a) 新会话 index 已定位到第一道未做；(b) 全部已做时 index=0 可逐题查看；(c) 需要重做时走设置页「重做」（`core/redo.ts` 语义不变）。若产品希望「共享组内允许就地重做」，那与 v1.4 共享进度和 v1.5 章节进度条口径直接冲突（重做会改全局数字），本设计**明确不做**，需产品单独裁决。
5. **答题卡是否给「历史题」加视觉标记**：本设计**不加**（避免破坏 `qa_21` 对统计行 `innerText` 与格子样式的断言），只提供 `data-source="progress"` 供 QA 断言；若产品要视觉标记，建议在格子右上角加一个 4px 灰点（不影响 `textContent`）。
6. **`session.filter.chapters` 是否可能只有叶节点短名**（需求提到的风险）：已核对为**完整路径 key**（F1/F2），因此采用「原样展示」策略，不做 questions/章节树回查；章节改名/重导入后旧会话显示旧路径（降级为不校正，避免错配到新章节）。若未来引入章节改名功能，需在此处补一次映射（P2）。
7. **性能兜底**：`useLiveQuery(getProgress(bankId))` 在全库每次作答后会重发（§5-12）。若低端机实测答题卡顿，P2 方案是把 `progressMap` 换成「按 items 的 `anyOf` 订阅 + 页面级节流」，本轮不做（会引入新 Dexie 查询形态，需单独回归）。
8. **`sessionAnswers` 与 `answers` 两张地图的边界**：仅 `AnswerSheet` 一处同时使用（「只看错题」用会话、着色/统计用合并）。若后续要「只看错题也走全局口径」，只改 `AnswerSheet` `L99-100` 一处 + `qa_21` 断言，属后向修改。

---

## 10. Shared Knowledge（跨切面约定，Engineer 必读）

- **单一口径**：题级「已答」= `progress.attempts > 0`，对错 = `progress.lastCorrect === true`（v1.5 B2）。`answerView` / `chapterProgress` / `stats` 三处必须一致；任何地方都**不要**用 `correctCount`/`wrongCount`/`inWrong`/`mastered`/`favorite` 判已答。
- **共享组判定唯一入口**：`isSharedMode(mode) && filter.source ∉ {wrong,fav}`。新代码不得另写一套判断。
- **不写库**：v1.6 全部是**读侧/展示侧**改动；`submitAnswer` / `saveSessionAnswer` / `setSessionIndex` / `toggleFavorite` 的写入时机与内容一字不改（禁止新增"合并后回写 progress"的逻辑，否则 attempts 双计）。
- **PSD（D2）铁律**：`useLiveQuery` 的 querier 内**同步发起** Dexie 查询，禁止前置 `await dbReady()` / 任何原生 promise；`db/repo.ts` 的 `getProgress` / `getProgressRow` 不得加 `dbReady`。
- **DOM 契约（v1.5 B5，禁改）**：章节名 span 保留 `truncate` + `leading-snug`；章节行按钮**不加 `aria-label`**；右列 `ChapterStatColumn` 不含 `truncate`/`leading-snug`；`data-chapter-key` / `data-chapter-stat` / `data-chapter-bar` / `data-seg` 名称不变；数字文案 JSX 保持单行（`{done}<span …>/{total}</span>`）。
- **`data-*` 只增不改**：v1.6 新增 `data-merge-global` / `data-answer-source` / `data-answer-status` / `data-historical-answer` / `data-state` / `data-source` / `data-answered` / `data-chapter-tree` / `data-focus-key` / `data-recent-session` / `data-recent-chapters`。
- **最近记录文案**：标题 1、2 行一字不改；章节/题型文案追加为**最后一行**、`truncate`；文案由 `scopeLabel(session.filter).text` 产出（`scopeLabel.ts` 三个常量统一控制预算）。
- **章节树定位**：`focusKeys` 语义 = 「需要展开祖先并居中定位的目标」；自动应用**一次**、`touched` 后不回弹、失败静默降级；DOM 选择用 `querySelectorAll('[data-chapter-key]')` + `getAttribute` 比对，**不要**拼属性选择器。
- **不改**：`db/*`、`types/models.ts`、`core/stats.ts`、`core/redo.ts`、`core/chapterProgress.ts`、`core/exam.ts`、备份/自动备份、`APP_VERSION`、`SEED_VERSION`、`android/`、`e2e/`、`vite.config.*`、`package.json`。

---

## 11. 任务依赖图

```mermaid
graph TD
  T01["T01 纯函数地基<br/>answerView / scopeLabel / chapterFocus + 3 份单测"] --> T02
  T01 --> T03
  T01 --> T04
  T02["T02 会话层 index 定位<br/>core/session.ts + shared/dbFlow 单测"] --> T05
  T03["T03 答题页合并答案视图<br/>QuizPage + AnswerSheet + sheetView 单测"] --> T05
  T04["T04 章节树定位 + 最近记录文案<br/>ChapterTree + PracticeSetupPage + HomePage"] --> T05
  T05["T05 集成收尾 + 全量校验<br/>边界修补（QuizPage/AnswerSheet/ChapterTree）"]
```
