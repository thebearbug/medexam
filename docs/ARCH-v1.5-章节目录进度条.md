# ARCH v1.5（增量）：章节目录右侧进度条（已答/总数 + 绿/红/灰三段条）

> 依据：`docs/PRD-v1.5-章节目录进度条.md`（118 行）+ 当前 HEAD（v1.4 已落地，dist `index-PTIJ9RJm.js`）。**只做设计，不改代码。**
> 不动：数据表/备份格式/章节排序/`getChapterStats`（`StatsPage` 依赖）/ 刷题设置页多选树 / v1.3 重做 / v1.4 共享进度与只看错题 / 自动备份 / 版本号（仍 `APP_VERSION='v1.1'`）/ `android/`、`e2e/`、`vite.config.*`。
> 裁决编号用 **B1…B7**（与 v1.4 的 A 系列区分）。

## 0. 前提与裁决

| 编号 | 裁决 |
|---|---|
| **B1** | 聚合逻辑放**新文件** `src/core/chapterProgress.ts`（不动 `core/stats.ts` → `getChapterStats` 零风险）；只导出 1 个纯函数 `aggregateChapterProgress(questions, progressByKey)` + 1 个类型 `ChapterProgressStat`。**不新增 `getChapterProgress(bankId)` 这类 async 聚合函数**：页面直接复用已有的 `questions` liveQuery + 新增 `progressMap` liveQuery，在 `useMemo` 里做纯计算（零 PSD 风险，见 §2.3）。 |
| **B2** | 题级判定唯一口径：`p && p.attempts > 0` → `p.lastCorrect === true` 记绿、否则记红；`attempts === 0` 或无 progress 行 → 未答灰。**不看** `inWrong / correctCount / wrongCount / mastered / favorite`。这天然规避「`lastCorrect` 初始 false 但 `attempts=0`」被误判成红的坑（PRD §2.2 / 风险 1）。 |
| **B3** | 进度列**内联在 `ChapterTree.tsx` 内**（私有函数组件 `ChapterStatColumn`），**不新建** `components/ChapterProgress.tsx`（仅此一处使用，少一个文件、少一层 props）。 |
| **B4** | `ChapterTreeStat`（`{done, accuracy}`）**删除**，`statMap` 类型改为 `Map<string, ChapterProgressStat>`；全仓核对无其它消费方（仅 `BankDetailPage` 构造、`ChapterTree` 消费；`PracticeSetupPage` 多选树不传 `statMap`）。`statMap` prop 名保持不变。 |
| **B5** | DOM 契约（**QA 旧脚本依赖，必须遵守**）：① 章节名 span 保留 `truncate` + `leading-snug` 两个 class（`qa_16.chapNames` 靠它取名字）；② **行按钮不得加 `aria-label`**（`qa_16.chapBtns` 过滤掉带 aria-label 的按钮，否则顶层节点数会变 0）；③ 新右列**不得**出现 `truncate` 或 `leading-snug`（否则被 `chapNames` 误收进章节名列表）；④ `aria-label`/`role="img"` 只放在右列的数字行旁与进度条上；⑤ 旧灰底徽标在 `showStats` 下移除、非 `showStats` 下保持原样。 |
| **B6** | 数字文案 `{done}/{total}` 的 JSX **必须写在同一行**（`{s.done}<span …>/{s.total}</span>`），避免 JSX 换行在 `textContent`/`innerText` 里产生空格导致 E2E 断言 `5/5` 失败。 |
| **B7** | 行高固定 `min-h-[48px]`（内层行按钮）；不改概览卡/章节标题/其它区块间距（首屏评估见 §5）。 |

## 1. 文件清单与行数估算

| 文件 | 改动 | 估算 |
|---|---|---|
| `src/core/chapterProgress.ts`（新） | `ChapterProgressStat` + `aggregateChapterProgress` | +58 |
| `src/components/ChapterTree.tsx` | 删 `ChapterTreeStat` 与 `formatPercent` import；`statMap` 类型改；行按钮 `min-h-[48px]`；外层行 `data-chapter-key`；`showStats` 分支右列改渲染 `ChapterStatColumn`（数字行 + 三段进度条 + `title`/`aria-label`/`data-*`）；删副标题块 | +48 / −20 |
| `src/pages/BankDetailPage.tsx` | 删 `getChapterStats` import 与 L48 `useLiveQuery`；新增 `getProgress` import + `useLiveQuery(() => getProgress(bankId), [bankId])`；`statMap` memo 改调 `aggregateChapterProgress`；`ChapterTree` 调用处不变（`statMap` / `showStats` / `defaultExpandDepth={0}`） | +7 / −9 |
| `src/core/__tests__/chapterProgress.test.ts`（新） | 纯函数用例 14 条（§6） | +170 |
| `src/core/__tests__/chapters.test.ts` | 可选：加 1 条「聚合 total 与 `node.count` 全树一致」的联测（建议放新文件，见 §6-13） | +0 |
| 文档 `ARCHITECTURE.md` 章节统计段 | 可选，本轮不做 | 0 |

## 2. 聚合算法与数据流

### 2.1 纯函数（`src/core/chapterProgress.ts`）

```ts
import { chapterKey } from './chapters';
import type { ProgressRow, QKey, Question } from '../types/models';

/** 节点级（含子孙）章节进度；key 与 ChapterNode.key 完全一致 */
export interface ChapterProgressStat {
  total: number;    // 分母：含子孙的题目总数（应等于 node.count）
  done: number;     // 已答 = correct + wrong（progress.attempts > 0）
  correct: number;  // 最近一次答对（attempts>0 && lastCorrect===true）
  wrong: number;    // 最近一次答错（attempts>0 && lastCorrect!==true）
}

/**
 * 一次遍历：每道题累加到「自身章节 key」及全部祖先前缀。
 * 时间 O(题数 × 章节深度)，内存 O(节点数)。纯函数：不修改入参、不触 DB。
 */
export function aggregateChapterProgress(
  questions: Question[],
  progressByKey: Map<QKey, ProgressRow>,
): Map<string, ChapterProgressStat> {
  const out = new Map<string, ChapterProgressStat>();
  const bump = (key: string, correct: number, wrong: number): void => {
    let s = out.get(key);
    if (!s) { s = { total: 0, done: 0, correct: 0, wrong: 0 }; out.set(key, s); }
    s.total += 1;
    s.done += correct + wrong;
    s.correct += correct;
    s.wrong += wrong;
  };
  for (const q of questions ?? []) {
    const p = progressByKey.get(q.key);
    const answered = !!p && (p.attempts ?? 0) > 0;              // B2
    const correct = answered && p!.lastCorrect === true ? 1 : 0;
    const wrong = answered && p!.lastCorrect === true ? 0 : answered ? 1 : 0;
    const segs = chapterKey(q.chapter).split(' / ');            // '未分类章节' → 1 段
    for (let i = segs.length; i >= 1; i--) bump(segs.slice(0, i).join(' / '), correct, wrong);
  }
  return out;
}
```

### 2.2 为什么这样算（与 `ChapterNode` 对齐）

- `chapterKey(q.chapter)` = `path.join(' / ')`（空路径 → `未分类章节`），与 `buildChapterTree` 的 `node.key` 生成规则**同一函数**；树里父节点 `count` 是"自身 + 子孙"累加（`chapters.ts:117` 每个祖先 `count++`），本函数把每题累加到所有祖先 → 结构上必然保证 **`stat.total === node.count`**；测试用 `buildChapterTree` 全树遍历交叉验证（§6-13）。
- 前缀切分用 `split(' / ')` 后逐级 `slice`（**不用** `startsWith(key + ' / ')` 扫描），天然避免"相邻章节名互为前缀"（`呼吸系统疾病` vs `呼吸系统疾病X`）误并（PRD §5-5）；`未分类章节` 只有 1 段 → 落到同名节点。
- 父节点 `directCount=0`（只有子节点有题）时照样有数据 → 修复 v1.1 起"父节点无 stat 不显示副标题"的问题（PRD §4.8）。
- 恒等式：每节点 `done === correct + wrong`，`未答 = total − done = total − correct − wrong`（分段宽度直接用这三值算，保证三段合计 100%）。
- 性能：内科学 8678 题 × 深度 ≈3 → 约 2.6 万次 `Map` 增减，< 1ms；无每节点扫全量的 `filter`（PRD §7-1 的硬要求）。`BankDetailPage` 用 `useMemo([questions, progressMap])` 缓存，只有题目/进度变化才重算。

### 2.3 数据获取（PSD 安全，沿用 v1.4 D2 教训）

```ts
// BankDetailPage.tsx
const questions = useLiveQuery(() => getQuestions(bankId), [bankId]);     // 现有 L47，保留
const progressMap = useLiveQuery(() => getProgress(bankId), [bankId]);    // 新增（bankId 索引单次查询）
const statMap = useMemo(
  () => (questions && progressMap ? aggregateChapterProgress(questions, progressMap) : undefined),
  [questions, progressMap],
);
```
- `getQuestions` / `getProgress` 都是 `repo.ts` 既有函数（函数体直接发 Dexie 查询，**无 `dbReady`**），且已在 `PracticeSetupPage` 的 `useLiveQuery` 中验证实时更新（v1.4 不再重踩 D2）→ 不新增 repo 函数、不改 `db.ts`。
- **禁止**在本链路引入 `await dbReady()` 或新增 `getChapterProgress(bankId)` 这种"先 await 再查询"的聚合函数（B1）。
- 刷新时机：答题返回、重做（删除/重置 progress、删会话）、完整备份/自动备份恢复、模拟考交卷、导入题目 → 都改 `progress`/`questions` → liveQuery 重发 → `statMap` 重算 → 进度条即时更新（PRD §3 实时性）。
- 顺手收益：`BankDetailPage` 不再调用 `getChapterStats(bankId)`（原 L48 的 liveQuery），少一次 `getQuestions + getProgress` 重复加载；`getChapterStats` 仅留给 `StatsPage`，**返回结构与排序一字不改**。

```mermaid
sequenceDiagram
  participant DB as Dexie(questions/progress)
  participant P as BankDetailPage
  participant C as core/chapterProgress
  participant T as ChapterTree(showStats)
  DB-->>P: useLiveQuery(questions) / useLiveQuery(progressMap) 变更推送
  P->>C: aggregateChapterProgress(questions, progressMap)（useMemo）
  C-->>P: Map<key, {total,done,correct,wrong}>
  P->>T: statMap + showStats + defaultExpandDepth=0
  T->>T: 行右列：done/total + 72×5 三段条（红左/绿中/灰右）
```

## 3. `ChapterTree.tsx` 改造（B3/B4/B5/B6/B7）

### 3.1 类型与 props（仅 2 处文本改动）

```ts
import type { ChapterProgressStat } from '../core/chapterProgress';
// 删除本地 interface ChapterTreeStat { done; accuracy }
/** 节点级（含子孙）进度 */
statMap?: Map<string, ChapterProgressStat>;
```
其余 props（`nodes / onSelect / selectable / selectedKeys / onToggle / defaultExpandDepth / showStats / emptyText`）与交互（箭头 `stopPropagation` 展开、行按钮 `handleRow`、缩进竖线）**全部不变**。

### 3.2 私有小组件（同文件内，不导出）

```tsx
function ChapterStatColumn({ name, stat }: { name: string; stat: ChapterProgressStat }): JSX.Element {
  const { total, done, correct, wrong } = stat;
  const pct = (n: number): string => (total > 0 ? `${(n / total) * 100}%` : '0%');
  const aria = `${name}：已答 ${done} / 共 ${total} · 答对 ${correct} · 答错 ${wrong} · 未答 ${Math.max(0, total - done)}`;
  return (
    <span className="flex w-[72px] shrink-0 flex-col items-end gap-1" data-chapter-stat={name} title={aria}>
      <span className="whitespace-nowrap tabular-nums text-[12px] font-medium leading-none text-slate-700" aria-hidden="true">
        {done}<span className="text-[11px] font-normal text-slate-400">/{total}</span>
      </span>
      {total > 0 ? (
        <span className="flex h-[5px] w-full overflow-hidden rounded-full bg-slate-200" role="img" aria-label={aria} data-chapter-bar>
          <span data-seg="wrong" className="h-full shrink-0 bg-red-500" style={{ width: pct(wrong) }} />
          <span data-seg="correct" className="h-full shrink-0 bg-emerald-500" style={{ width: pct(correct) }} />
          <span data-seg="unanswered" className="h-full shrink-0 bg-slate-200" style={{ width: pct(total - done) }} />
        </span>
      ) : null}
    </span>
  );
}
```
要点：`w-[72px] shrink-0` + `items-end`（右对齐）→ 对应 PRD「右列 72px、右对齐」；数字行 `leading-none`、`tabular-nums`，分母 `text-[11px] text-slate-400`；条 `h-[5px] w-full rounded-full overflow-hidden bg-slate-200`；段序 **红→绿→灰**（`shrink-0` + 容器 `overflow-hidden`，浮点合计即使略超 100% 也只裁边缘、不会把灰段挤掉，也不会出现伸缩误差）；`total===0` 不渲染条、数字 `0/0`（不做除法，无 NaN）；`title` 在列上、`aria-label`+`role="img"` 在条上（数字行 `aria-hidden` 避免重复朗读）。

### 3.3 行 JSX 改动（`renderNodes` 内）

```tsx
const stat = statMap?.get(node.key) ?? { total: node.count, done: 0, correct: 0, wrong: 0 }; // 数据未就绪时回退（全灰）
...
<div key={node.key} data-chapter-key={node.key}>
  <div className={`flex items-center gap-1 rounded-xl pr-2 transition ${selectable || onSelect ? 'active:bg-slate-50' : ''}`}>
    {/* 箭头 / 文件夹 按钮：完全不动 */}
    <button type="button" onClick={handleRow} disabled={!selectable && !onSelect}
      className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 py-2 text-left disabled:cursor-default">   {/* B7：加 min-h-[48px] */}
      {selectable ? <span …checkbox…>…</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] leading-snug text-slate-800">{node.name}</span>   {/* B5：两个 class 必须保留；副标题块整段删除 */}
      </span>
      {showStats ? (
        <ChapterStatColumn name={node.name} stat={stat} />                    {/* 替换灰底徽标 */}
      ) : (
        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">{node.count}</span>
      )}
    </button>
  </div>
  {/* 子节点容器：不动 */}
</div>
```
- 删除 `{showStats && stat ? <span …>已做 … 题 · 正确率 …</span> : null}` 整块，并删除 `formatPercent` 的 import（已无其它使用，避免 `noUnusedLocals` 报错）。
- 名称仍是单行 `truncate`；右列 `shrink-0` 72px；390 宽预算：`main px-4`(32) + 卡片 `p-1.5`(12) + 行 `pr-2`(8) + 箭头 32 → 名称可用 ≈ **306 − 72 = 234px**，长章节名截断；无横向滚动。
- 行高：内容 `max(名称 20, 右列 12+4+5=21)` + `py-2` 16 = 37 → `min-h-[48px]` 生效 → 行高 **48px**（在 PRD 48–52 区间）；箭头/文件夹 `h-9 w-8` 仍由外层 `items-center` 垂直居中，热区不变（整行按钮可点 + 箭头独立 32px 热区）。
- `total===0` 或 `statMap` 未就绪 → 右列 `0/N` 全灰、无条（无 NaN）。

## 4. `BankDetailPage.tsx` 改造（最小 diff）

| 位置 | 现状 | 改为 |
|---|---|---|
| import（L29） | `getBankStats, getChapterStats, getTypeStats` | `getBankStats, getTypeStats` |
| import（L33） | `getBank, getQuestions` | `getBank, getProgress, getQuestions` |
| 新增 import | — | `import { aggregateChapterProgress } from '../core/chapterProgress';` |
| L48 | `const chapterStats = useLiveQuery(() => getChapterStats(bankId), [bankId]) ?? []` | `const progressMap = useLiveQuery(() => getProgress(bankId), [bankId]);` |
| L61–65 | `statMap` 由 `chapterStats` 构造 `{done, accuracy}` | `const statMap = useMemo(() => (questions && progressMap ? aggregateChapterProgress(questions, progressMap) : undefined), [questions, progressMap]);` |
| L292–297 | `<ChapterTree nodes={tree} onSelect={goChapter} statMap={statMap} showStats defaultExpandDepth={0} />` | **不变** |

概览卡（`已做 / 正确率 / 错题 / 收藏`）、题型分类、底部统计、重做/导入/导出/删除弹层全部不动；概览卡里的「已做」文案按 PRD §4.9 保持（术语并存已在 PRD 标注）。

## 5. 390×844 首屏可见性评估（v1.1 变更 B 断言复核）

布局顺序未变：`PageHeader` → 完整概览与操作卡 → 章节目录 → 题型分类。纵向预算（390×844，浏览器无 safe-area）：

| 段 | 高度估算 |
|---|---|
| PageHeader（`h-12` + 底部边框） | 48 |
| `main` 上内边距 `pt-3` | 12 |
| 概览卡（`p-4` + 环 88 行 + `mt-4` 44 按钮行 + `mt-2` 58 操作宫格 + 上下内边距） | ≈ 249 |
| `space-y-4` 间距 | 16 |
| 章节目录标题行（`text-[14px]` + `mb-2`） | ≈ 28 |
| 树卡片上内边距 `p-1.5` | 6 |
| **首个顶层章节行顶边** | **≈ 359** |
| 8 个顶层行（行高 36→48） | 288 → **384** |
| 全部 8 行底边 | ≈ 749 < 844 ✔ |

结论：**8 个顶层章节仍全部落在首屏内**（余量 ≈95px）；`ish3章节目录`(y≈331)、首行「呼吸系统疾病」(top≈359)、概览卡「顺序练习/随机练习」按钮（bottom≈227）均满足现有 `qa_16` B1-2/B1-3/B1-4 断言。行高仅从"顶层无副标题行 ≈36px"变到 48px（顶层此前无 stat，无副标题；子节点此前约 51px），**净增 12px/行 × 8 = +96px**，仍不触顶。→ **无需调整行高或区块间距**（若实测超屏，优先把 `min-h-[48px]` 降到 46px 而不是压缩其它区块；48 为 PRD 下限，46 已属超纲，故实测优先）。请在 `qa_23` 中用真实的 `getBoundingClientRect()` 复核并记录实测值（表内为估算）。

## 6. 单测：新建 `src/core/__tests__/chapterProgress.test.ts`（纯函数，无需 DB）

| # | 用例 | 断言 |
|---|---|---|
| 1 | 单题答对 | `total=1, done=1, correct=1, wrong=0` |
| 2 | 全部未答（无 progress 行） | `done=0, correct=0, wrong=0`，`total=N` |
| 3 | 全对 / 全错（5 题 3 对 2 错） | `done=5, correct=3, wrong=2`（对应 PRD 验收 22 的数值基础） |
| 4 | 混合（1 对 1 错 3 未答） | `total=5, done=2, correct=1, wrong=1` |
| 5 | **`attempts:0` 且 `lastCorrect:false`**（重做重置后的"仅收藏"行） | 记未答，`done=0`（B2 关键边界） |
| 6 | `inWrong:true` 但 `lastCorrect:true`（已移出错题本前） | 记 correct，不计错 |
| 7 | `mastered:true` / `favorite:true` | 不影响任何值 |
| 8 | 多次作答只看最近一次（`attempts:5, correctCount:4, wrongCount:1, lastCorrect:false`） | `done=1, correct=0, wrong=1` |
| 9 | 父节点含子孙（`A / B / C`、`A / B`、`A` 三级） | 三级节点 `total` 均含子孙；**父 directCount=0**（只有 `A / B / C` 有题）仍得 `total=题数` |
| 10 | 两子章 6 + 4 题（3/6 与 2/4 有答） | 父 `total=10, done=5`；子各自正确 |
| 11 | 未分类章节（`chapter: []`）与命名章节混合 | `未分类章节` 节点独立成条；两节点合计 = 总题数 |
| 12 | 空题库 `[]` / `persist 空 Map` | 返回 `Map.size === 0`；不抛错 |
| 13 | **与 `node.count` 全树一致**：`buildChapterTree(questions)` 递归遍历每个节点，`stat.get(node.key).total === node.count` | 覆盖含祖先/未分类的混合路径数据 |
| 14 | 相邻前缀不误并：`呼吸系统疾病` 与 `呼吸系统疾病X`、`A / B` 与 `AB` | 互不累加；`呼吸系统疾病X` 不计入 `呼吸系统疾病`（split 法天然正确，用例固化） |
| 15 | 纯函数约定 | 调用前后 `progressByKey` 与 `questions` 未被修改（`JSON.stringify` 对比）；不读写 `db`（文件内不 import db） |

既有测试影响：`chapters.test.ts`（`buildChapterTree` 未被改动）、`stats.test.ts`（`getChapterStats` 一字未改）、`dbFlow/sessionMode/redo/shared/sheetView/scope/version/autobackup/backup` 全部不受影响 → **无需修改任何既有单测**。

## 7. E2E 要点（交 QA）

### 7.1 新脚本 `e2e/qa_23_chapter_progress.cjs`（PRD 验收 21–33）

**稳定选择器**（本设计固定，勿改）：行容器 `[data-chapter-key="<node.key>"]`（内含箭头按钮 + 行按钮）、右列 `[data-chapter-stat="<node.key>"]`、进度条 `[data-chapter-bar]`、三段 `[data-chapter-key="…"] [data-seg="wrong|correct|unanswered"]`。

场景（390×844；用「神经病学 / 呼吸系统疾病 / 绪论」（2 题）等小章节做精确比例，用内科学「呼吸系统疾病」1405 题做 `0/1405`/极小比例；PRD 中"5 题"为示例，小章节按实际题数换算）：
1. **V15-1** 进 `/#/bank/builtin-neike`（干净 DB）：8 个顶层行均存在 `[data-chapter-stat]`，文本匹配 `/^\d+\/\d+$/`（无空格）且首个 `0/1405` 形态；`[data-chapter-bar]` 存在且三段 `wrong/correct` 宽度为 0、`unanswered` ≈ 100%（全灰）；页面不再出现 `已做 ` + `题` + `正确率` 组合的章节副标题（断言 `[data-chapter-key]` 内不含 `正确率`/`已做`，且不含灰底徽标类 `rounded-full bg-slate-100`）；展开子章节后子行同样有 `[data-chapter-stat]`。
2. **V15-2** 5 题章节答对 3 错 2 → 返回详情：该行文本 `5/5`；`bar.clientWidth === 72±1`；`correct/wrong` 段宽比 ≈ 60:40（`±2px`）；`unanswered` 宽 ≈ 0。
3. **V15-3** 同章 1 对 1 错 3 未答（2 题小章则用 1 对 1 未答）：`2/5` 形态；绿 ≈20%、红 ≈20%、灰 ≈60%（±2px）；DOM 顺序断言 `wrong` 在 `correct` 前、`correct` 在 `unanswered` 前（`compareDocumentPosition` 或 x 坐标递增）。
4. **V15-4** 未作答章节 / 新导入题库：全 `0/N`，全灰；无 `NaN`（`body.innerText` 不含 `NaN`）；总数为 0 的行（构造 `total=0` 不出现于题目聚合，用空题库走空态卡）不渲染条。
5. **V15-5** 把原答错题**再答对一次**：`已答` 不变（`done` 分子相同），红段宽↓、绿段宽↑（像素对比）；对某题「移出错题本/标记已掌握/收藏」后该行数字与段宽不变。
6. **V15-6** 背题浏览该章若干题后返回：该行文本与三段宽度**逐像素不变**。
7. **V15-7** 模拟考（含该章）交卷后返回详情：该章 `done`、绿/红按交卷结果更新；父行同步。
8. **V15-8** 对该章「重做」（`qa_18` 同流程）→ 该章 `0/N` 全灰、父行分母不变分子下降；再用自动备份恢复 → 数字/分段回到恢复后的状态。
9. **V15-9** 父章节汇总：父（如「循环系统疾病」`data-chapter-key`）`total` = 各子章 total 之和；展开后子行各自 `已答/总数`；`directCount=0` 的父节点同样有 `title` 与进度条。
10. **V15-10** 390 布局：最长的顶层章节名 span `scrollHeight < 30`（单行）、行高 `47.5–52.5`、`[data-chapter-stat]` 宽 72±1、`document.documentElement.scrollWidth <= innerWidth + 1`、右列 `right <= innerWidth`。
11. **V15-11** 交互：点箭头（`aria-label="展开"`）URL 不变、无 console error、子行出现；点章节名跳 `/#/practice/builtin-neike?chapter=<enc(key)>`；折叠→展开后 `[data-chapter-stat]` 数据仍与 DB 一致。
12. **V15-12** 无障碍：`[data-chapter-bar]` 的 `aria-label` 与列的 `title` 匹配 `/^<名>：已答 \d+ \/ 共 \d+ · 答对 \d+ · 答错 \d+ · 未答 \d+$/`；`数字行 aria-hidden="true"`。
13. **V15-13** 极小比例：1405 题章节答 1 题错 → 红段 `getBoundingClientRect().width < 1`（允许 0 或亚像素），`aria-label` 里 `答错 1` 可读（不靠颜色传信息）。
14. **V15-14** 设置页多选树回归：`/#/practice/builtin-neike` 打开「章节」Sheet → `[data-chapter-bar]` 数 0、`[data-chapter-stat]` 数 0、仍见灰底 `{count}` 徽标（断言 Sheet 内含 `rounded-full bg-slate-100` 且文本为题数）。
15. 截图：`docs/shots/v1.5-chapter-*.png`（折叠态/展开态/答后/390）。

### 7.2 既有脚本核对（结论：**无需改断言**，但必须实跑回归）

| 脚本 | 依赖 | 结论 |
|---|---|---|
| `qa_16_bankdetail.cjs` | `chapNames` 取 `span.truncate.leading-snug`；`chapBtns` 过滤带 `aria-label` 的按钮；B1-2/B1-3/B1-4 首屏几何；B2-1b 顶层 8 个；B4-x 顺序 | **不改**（B5 已锁死三个 DOM 约束：名称 span 保留两类、行按钮不加 aria-label、右列不加 truncate/leading-snug）；首屏几何按 §5 仍成立，需实跑确认并记录实测行高 |
| `qa_17b_migrate.cjs` | AC10-19/20/21 用 `section.innerText` `includes` + `!includes('支气管哮喘')` | **不改**（新增的 `0/N` 文本不影响 includes/not-includes） |
| `qa_v11_smoke.cjs` | B1/B2/B3（`textContent` includes） | **不改** |
| `qa_bankdetail_v2.cjs` | 章节目录标题/紧凑条/按钮文本 | **不改** |
| `qa_01_banks.cjs` | 仅找「章节目录」标题 | **不改** |
| `qa_18_redo.cjs` / `qa_20` / `qa_21` / `qa_22` | 只读设置页数字与 `sessions/attempts` 表，**不读章节行文本**（已 grep 确认） | **不改**（仅回归） |
| `qa_14/qa_15/qa_19/qa_17` | 与章节行无关 | **不改**（仅回归） |

> 测试顺序：`npx tsc --noEmit` → `npm run test` → `npm run build` → **重启** `vite preview --port 4173`（dist 哈希变化）→ `qa_23` → 回归 `qa_16 / qa_17b / qa_18 / qa_19 / qa_20 / qa_21 / qa_22 / qa_14 / qa_15 / qa_17`。

## 8. 风险与边界

1. **`lastCorrect` 初始 false 但 `attempts=0`**（重做后重置为"仅收藏"的行）→ B2 用 `attempts>0` 门禁，记未答灰，不会误报红（单测 §6-5 固化）。
2. **progress 行不存在**（从未作答 / 已删除）→ 未答灰（`progressByKey.get` 返回 undefined → answered=false）。
3. **重做后**：`progress` 行被删或归零 → 相关章节 `0/N` 全灰、父节点分子下降（分母不变）；同时 v1.4 收紧后的「重做」按钮判定与章节行互不影响。
4. **备份恢复 / 自动备份恢复 / 导入新题**：`progress`/`questions` 变更 → liveQuery 重发 → 即时同步，无需刷新、无需手工 `recalc`。
5. **模拟考**：交卷写 `progress`（`attempts>0`，`lastCorrect` 为最终判定）→ 计入最近一次结果；未交卷不计（无 progress 写入）→ 复盘 `qa_08` 语义。
6. **背题**：不写 `progress` → 数字与条完全不变（PRD 验收 26）。
7. **多层级聚合**：`split(' / ')` 前缀法对任意深度成立；`未分类章节` 单段；相邻前缀不误并（§6-14）。**注意**：若某题库章节名本身含 `' / '`（导入时已被 `parseChapter` 拆开，正常不会），仍与 `buildChapterTree` 保持同构（两边都基于 `chapterKey` 的同一字符串）。
8. **`stat.total` 与 `node.count` 不一致**（极端数据）→ PRD §3 口径：以题目聚合为准（我们只用 `stat.total` 做分母），不会出现 `分子 > 分母`（单测 §6-13 保证正常情况下相等）。
9. **极小比例段**：按真实百分比渲染（1/1405 → ≈0.05px，肉眼不可见；`shrink-0` + 容器 `overflow-hidden` 不会引起布局抖动），不设最小宽度（PRD §7-3）；信息由数字 + `aria-label`/`title` 兜底。
10. **首屏回归**：行高 36→48（顶层）/51→48（子节点），首屏余量 ≈95px，见 §5；若实测超屏，调整优先级：行高 48 → 46 优先，其次卡片 `p-1.5`，不要改布局顺序（`qa_16` B4-1/B4-2 断言顺序）。
11. **DOM 契约脆弱点（B5）**：任何"顺手给行按钮加 aria-label"或"给右列加 truncate"的改动都会让 `qa_16` 的 `chapNames`/`chapBtns` 误判 → 已在代码注释中写明约束（实施时在 `ChapterTree.tsx` 上述位置加一行注释）。
12. **性能**：8678 题一次遍历 + `useMemo`；`BankDetailPage` 比 v1.4 还少一次 `getChapterStats` 的重复加载（少 2 次全库查询）。无每节点 `filter` 扫描。
13. **`getChapterStats` 不动**：`StatsPage` 的「薄弱章节 Top10」排序与字段一字不改；两套聚合并存（直接章节 vs 节点含子孙）是**刻意**的（PRD §3）。
14. **术语**：章节行用「已答」，概览卡/设置页/重做弹窗仍「已做」（PRD §4.9），本次不统一。
15. **不碰**：v1.4 共享进度（`scopeSignature/SHARED_MODES`）、只看错题（`sheetView/AnswerSheet/QuizPage`）、重做（`redo.ts`）、自动备份、`ANSWER` 判分、`sessions` 语义、`APP_VERSION`、`android/`、`e2e/`、`vite.config.ts`。

## 9. 实施顺序（Engineer；每步自测命令）

| 步 | 内容 | 文件 | 校验 |
|---|---|---|---|
| S1 | 新建 `chapterProgress.ts`（类型 + `aggregateChapterProgress`） | `core/chapterProgress.ts`（新） | `npx tsc --noEmit` |
| S2 | 新增 `chapterProgress.test.ts` 15 条（§6）→ 先让聚合逻辑锁死 | `core/__tests__/chapterProgress.test.ts`（新） | `npm run test`（新增用例全绿） |
| S3 | `ChapterTree.tsx`：类型/import 调整、`min-h-[48px]`、`data-chapter-key`、`ChapterStatColumn`、删副标题、删 `formatPercent` import、保留 B5 类名约束注释 | `components/ChapterTree.tsx` | `npx tsc --noEmit` |
| S4 | `BankDetailPage.tsx`：去 `getChapterStats`、加 `getProgress` liveQuery、`statMap` 改 `aggregateChapterProgress` | `pages/BankDetailPage.tsx` | `npx tsc --noEmit` |
| S5 | 全量校验 | — | `npm run test`（全部既有 + 新增绿）；`npm run build` |
| S6 | 重启 preview，交 QA 跑 `qa_23` + 回归集合（§7.2） | （QA 负责） | QA 报告 |

**交 QA 清单**：① 选择器固定 `[data-chapter-key]` / `[data-chapter-stat]` / `[data-chapter-bar]` / `[data-seg="wrong|correct|unanswered"]`；② DOM 契约 B5（名称 span 保留 `truncate`+`leading-snug`、行按钮无 aria-label、右列无 truncate/leading-snug）→ 旧脚本不需改，若回归中出现 `chapNames` 为空即为该契约被破坏；③ 首屏 8 个顶层行实跑记录（估算 8×48=384，可用 ≈485）；④ 极小比例按"不可见但 aria 可读"验收，不判 FAIL；⑤ 已知非缺陷：父节点 `directCount=0` 也显示进度（修复项）、章节行「已答」与概览卡「已做」术语并存、`total` 以题目聚合为准。
