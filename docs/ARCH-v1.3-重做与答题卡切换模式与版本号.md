# ARCH v1.3（增量）：重做（清空答题记录）/ 答题卡切换模式 / 版本号 v1.1

> 依据：`docs/PRD-v1.3-重做与答题卡切换模式与版本号.md`（136 行）+ 当前 HEAD 源码（行号即现文件行号，v1.1/v1.2 已落地）。**只做设计，不改代码。**
> 前提（主理人裁决，不可再议）：① 应用版本按用户要求定为 **v1.1**；② 重做范围 **S = 题库 ∩ 已选章节 ∩ 已选题型**（忽略 `mode` 与 `wrong/fav` 的 `source`、忽略 `shuffle`）；③ 答题卡三段控件固定 `快刷 | 顺序 | 背题`，`mode==='exam'` 不显示；④ PRD 风险 #6（重做连带清掉模拟考 attempts）接受，按 PRD 执行。
> **分工**：`android/app/build.gradle`(L10–11 `versionCode 2`/`versionName "1.1"`)、`release/medexam-v1.1.0-debug.apk` 命名、旧 APK 归档、README 版本说明 → **主理人**；其余全部 → Engineer。

## 1. 文件清单与行数估算

| 文件 | 改动 | 估算 |
|---|---|---|
| `src/types/models.ts` | 新增 `export const APP_VERSION = 'v1.1'`（放 L56 `FONT_SIZES` 之前，注释注明「与 PRD 编号非同一序列」） | +5 |
| `src/pages/ProfilePage.tsx` | L35 import 加 `APP_VERSION`；L221 / L363 / L368 三处文案改模板串 | +0/−0（3 行改写） |
| `package.json` | L4 `"version": "1.1.0"` | 1 行 |
| `src/core/redo.ts`（新） | `collectRecordedKeys` / `countScopeRecords` / `redoScopeProgress` + `RedoScopeResult` | +105 |
| `src/components/PageHeader.tsx` | **无需改**（已有 `right?: ReactNode`，L11 + L51） | 0 |
| `src/pages/PracticeSetupPage.tsx` | `baseScope` memo 抽取（替换 L240–246）、`redoKeys`、`countScopeRecords` liveQuery、`PageHeader right`(L378–382)、`redoOpen/redoBusy` state、`Dialog`（底部弹层区追加）、`handleRedoConfirm` | +70 |
| `src/components/Sheet.tsx` | props 增 `headerRight?: ReactNode`（L8–14）；标题行 L23–33 在 `h3` 与关闭按钮之间插入 `<div className="mr-2 flex shrink-0 items-center">{headerRight}</div>` | +6 |
| `src/components/AnswerSheet.tsx` | 尾部新增导出 `AnswerSheetModeSwitch`（`SheetModeValue = 'quick'\|'seq'\|'recite'`）；现有 `AnswerSheet` 逻辑**不动** | +38 |
| `src/core/session.ts` | 新增 `setSessionMode(id, mode)`（放 `setSessionIndex` L133 之后；`scopeSignature` 已在 L15 导入） | +22 |
| `src/pages/QuizPage.tsx` | L28 import `setSessionMode`；L21 import `AnswerSheetModeSwitch`；L57 后加 `switching` state；L89 后加 `switchValue`；`handleSwitchMode`（插到 L531 `handleFavorite` 之后）；L903 答题卡 `Sheet` 传 `headerRight` | +55 |
| `src/core/__tests__/redo.test.ts`（新） | 纯函数 + DB 层（fake-indexeddb） | +160 |
| `src/core/__tests__/version.test.ts`（新） | `APP_VERSION` + `package.json` + ProfilePage 源码不含 `1.0.0` 的守卫断言 | +22 |
| `src/core/__tests__/session.test.ts`（追加或用新 `sessionMode.test.ts`） | `setSessionMode` 用例 | +45 |
| `e2e/qa_18_redo.cjs`（新）/ `e2e/qa_19_mode_switch.cjs`（新） | 见 §6 | +130 / +150 |

## 2. 重做（`core/redo.ts` + `PracticeSetupPage`）

### 2.1 模块 API（新文件，纯逻辑 + 3 个 DB 函数）

```ts
// src/core/redo.ts —— 「重做」：清空某范围内答题记录（幂等、可重复调用）
export interface RedoScopeResult {
  recorded: number;        // 本次被清掉记录的题数（= Toast 的 N，§2.3）
  progressDeleted: number; // 删除的 progress 行数
  progressReset: number;   // 保留并重置为「仅收藏」的行数
  attemptsDeleted: number;
  sessionsDeleted: number;
}
/** 纯函数：范围内"有答题痕迹"的 key 集合（无 DB，便于单测） */
export function collectRecordedKeys(
  rows: { progress: ProgressRow[]; attempts: Attempt[]; sessions: Session[] },
  keySet: Set<QKey>,
): Set<QKey>;
export async function countScopeRecords(bankId: string, keys: QKey[]): Promise<number>;
export async function redoScopeProgress(bankId: string, keys: QKey[]): Promise<RedoScopeResult>;
```

- `collectRecordedKeys` 口径（并集）：① `progress` 中 `key∈S 且 attempts > 0`（**仅收藏 attempts=0 的行不算记录**，PRD §4.4）；② `attempts` 中 `key∈S` 的任一行；③ `sessions` 中 `mode!=='exam'` 且 `items` 与 S 有交集的**全部** `items∩S` 的 key（整条会话将被删，PRD 风险 #4 口径）。`mode==='exam'` 会话不计入（不删、不影响判定）。
- 内部 `loadBankRows(bankId)`：三表一律 `where('bankId').equals(bankId).toArray()`（索引齐全，无全表扫）；`keys.length === 0` 直接返回 0 / 全零结果，不碰 DB、不抛错。
- `redoScopeProgress`：`await dbReady()` → 单事务 `db.transaction('rw', db.progress, db.attempts, db.sessions, …)` 内：
  1. `recorded = collectRecordedKeys(...).size`（清理前算，供 Toast）；
  2. `progress`：`key∈S` 且 `favorite===true` → `bulkPut` 重置行 `{...原行, attempts:0, correctCount:0, wrongCount:0, lastSelected:'', lastCorrect:false, lastTs:0, inWrong:false, mastered:false}`（**`key/bankId/favorite/favTs` 原样保留**）；`favorite!==true` → `bulkDelete(key)` 收集；
  3. `attempts`：`key∈S` 的行按自增 `id` `bulkDelete`（`mode` 不区分，**含 exam**——风险 #6 已接受；`sessions.result` 不动）；
  4. `sessions`：`mode!=='exam' && items.some(k => keySet.has(k))` → `bulkDelete(id)`（`status` 是 active/finished 都删；`abandoned` 也删，无副作用）；
  5. 事务内**不**写 daily。
- 事务**之后** `await rebuildDaily()`（`core/stats.ts:343`，全量清空 daily 再按剩余 attempts 重建，幂等）：必须放在删除事务外并 `await`，否则会与删除并发出现空读窗口/中间不一致（PRD 风险 #3）。调用方 `await` 后才 Toast。
- 不调用 `recalcBankCache`/`recalcAllBankCache`：`Bank` 的 `qcount/typeCounts/chapterCounts` 与答题记录无关；`kv`、`banks`、`questions`、`autoBackups` 完全不碰（自动备份留作回滚，PRD §3/§4.9）。

### 2.2 `PracticeSetupPage` 接线（现有 L240–260 有可复用计算）

- **抽取 `baseScope`（关键：不能复用 `filter`/`scope`）**：把 L240–246 `availableForExam` 内的 `buildScopeQuestions(questions, {chapters?, types?}, undefined)` 提成
  ```ts
  const baseScope = useMemo(() => (questions ? buildScopeQuestions(questions, { ...(chapters.length ? { chapters } : {}), ...(types.length ? { types } : {} ) }, undefined) : []), [questions, chapters, types]);
  const availableForExam = useMemo(() => baseScope.filter((q) => q.kind === 'choice').length, [baseScope]);
  const redoKeys = useMemo(() => baseScope.map((q) => q.key), [baseScope]);        // S 的 key 列表 = 重做范围
  ```
  这样 S 天然忽略 `mode`、`source`、`shuffle`、`includeMastered`（PRD 风险 #2）；`baseScope` 复用于「模拟考可用题数」，无行为变化。
- **可点判定**：
  ```ts
  const redoRecorded = useLiveQuery(() => (redoKeys.length ? countScopeRecords(bankId, redoKeys) : Promise.resolve(0)), [bankId, redoKeys]) ?? 0;
  const [redoOpen, setRedoOpen] = useState(false); const [redoBusy, setRedoBusy] = useState(false);
  const redoDisabled = redoRecorded <= 0 || redoBusy;   // 空范围(0 题) → redoRecorded 0 → 同时覆盖 PRD §4.2
  ```
- **顶栏**（L378–382 `PageHeader` 加 `right`，样式与 `Aa`/`Pencil` 同规格 40×40）：
  ```tsx
  right={<button type="button" aria-label="重做（清空答题记录）" title="重做（清空答题记录）" disabled={redoDisabled}
    onClick={() => (redoRecorded > 0 ? setRedoOpen(true) : show('当前范围暂无答题记录', 'info'))}
    className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 transition active:scale-95 active:bg-slate-100 disabled:opacity-35"><RotateCcw size={18} /></button>}
  ```
  （`RotateCcw` 已在 L19 导入，无需新增 import；`Dialog` 需新增 import。）
- **确认弹窗**（`Dialog`，`danger`，底部弹层区追加；文案逐字按 PRD §2.1，`chaptersSummary`/`typesSummary` 复用 L278–280，未筛选时自动为「全部章节 / 全部题型」）：
  ```ts
  const redoMessage = [
    `将清空当前范围内 ${count} 题的答题记录，这些题可以重新练习。`,
    `范围：${bank?.name ?? '题库'} · ${chaptersSummary} · ${typesSummary}（共 ${count} 题）`,
    '将清除：答题次数与正确率、已做数、错题本中该范围内的错题、与该范围相关的练习进度与最近练习记录；每日统计按剩余记录重算。',
    '将保留：收藏夹、题库与题目、自动备份（如需找回可从「我的 → 自动备份」恢复）。',
    '操作不可撤销，确定继续吗？',
  ].join('\n');
  // <Dialog open={redoOpen} danger title="重做（清空答题记录）？" confirmText={redoBusy ? '清空中…' : '清空并重做'} cancelText="取消"
  //   message={redoMessage} onCancel={() => { if (!redoBusy) setRedoOpen(false); }} onConfirm={() => void handleRedoConfirm()} />
  ```
- **`handleRedoConfirm`**：`if (redoBusy) return; setRedoBusy(true); try { const r = await redoScopeProgress(bankId, redoKeys); setRedoOpen(false); show(r.recorded > 0 ? \`已清空 ${r.recorded} 题的答题记录\` : '当前范围暂无答题记录', r.recorded > 0 ? 'success' : 'info'); } catch (e) { show(e instanceof Error ? e.message : '重做失败，请重试', 'error'); } finally { setRedoBusy(false); }`。
- **UI 刷新依赖（零手工 setState）**：`questions/progress/activeSessions/recentSessions` 全为 `useLiveQuery`（L169–172）→ `count/doneCount/resumable/recentSessions` 自动重算：`已做 0 · 未做 N`、`继续上次` 消失、`最近练习记录` 中交集会话消失（保留不相关会话）；首页/统计/题库卡片同源 liveQuery，无需 reload（PRD §5 说明）。

### 2.3 口径澄清（D1：N 的取值）

- **Toast 的 N = `recorded`**（§2.1 的并集大小，"范围内有答题痕迹的题数"），不是 `count`（范围题数）；弹窗里的 `${count}`/`（共 N 题）` 用范围题数（PRD 文案原样）。因此可观测：范围内 380 题但只做过 3 题 → 弹窗「共 380 题」、Toast「已清空 3 题的答题记录」。`disabled` 判定与 Toast 同源（同一 `collectRecordedKeys`），不会出现「能点但 Toast 说 0 题」。若主理人要求三处数字统一为范围题数，改 `redoScopeProgress` 的 `recorded` 一行即可（其余不变）。

### 2.4 流程时序

```mermaid
sequenceDiagram
  participant U as 用户/PageHeader
  participant P as PracticeSetupPage
  participant R as core/redo.ts
  participant DB as Dexie
  participant S as core/stats.ts
  U->>P: 点「重做」（redoRecorded>0 才可点）
  P->>P: setRedoOpen(true) → Dialog(danger)
  U->>P: 清空并重做
  P->>R: redoScopeProgress(bankId, redoKeys)
  R->>DB: tx(progress, attempts, sessions): 删/重置 progress、删 attempts、删非 exam 交集会话
  DB-->>R: counts + recorded
  R->>S: await rebuildDaily()（事务外）
  S->>DB: clear daily + bulkPut(按剩余 attempts 聚合)
  R-->>P: RedoScopeResult
  P->>P: setRedoOpen(false) + Toast(已清空 N 题的答题记录)
  P-->>U: liveQuery 自动刷新 已做 0 / 未做 N / 继续上次消失
```

## 3. 答题卡切换模式

### 3.1 `Sheet` 标题行插槽（`src/components/Sheet.tsx`）

- props 增 `headerRight?: ReactNode`（L8–14，`title` 仍为 string 不改）；标题行 L23–33：`<h3 className="min-w-0 flex-1 truncate …">` **后**、关闭按钮 **前**插入 `{headerRight ? <div className="mr-2 flex shrink-0 items-center">{headerRight}</div> : null}`；关闭按钮已有 `shrink-0`（L29）。
- 390 宽预算：sheet 内宽 358（`px-4`）− 关闭 36 − 8 − 控件 ≈140 → 标题≈170px；「答题卡」16px 约 48px，不截断、不换行。**禁止**改 `h3` 的 `flex-1 truncate`（PRD 验收 #9 要求标题不被挤压）。

### 3.2 `AnswerSheetModeSwitch`（`src/components/AnswerSheet.tsx` 新导出）

```ts
export type SheetModeValue = 'quick' | 'seq' | 'recite';
export interface AnswerSheetModeSwitchProps { value: SheetModeValue; disabled?: boolean; onChange: (v: SheetModeValue) => void; }
export function AnswerSheetModeSwitch({ value, disabled, onChange }: AnswerSheetModeSwitchProps): JSX.Element;
```
- 固定三项顺序 `[['quick','快刷'],['seq','顺序'],['recite','背题']]`；外层 `inline-flex items-center gap-0 rounded-full border border-slate-200 bg-white p-0.5`；每项 `<button type="button" data-mode={v} aria-pressed={active} disabled={disabled} className={\`whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium leading-none transition ${active ? 'bg-primary-600 text-white' : 'text-slate-500'} disabled:opacity-50\`}>`（高度 ≈28px，等宽，选中=深色胶囊白字）；外层容器 `shrink-0`。`data-mode` 供 E2E 稳定选择器。
- 现有 `AnswerSheet`（L6–15 props：`items/answers/current/exam?/recite?/onJump`）**无需新增 props**：切到 `recite` 后 `QuizPage` L909 已传 `recite={reciteMode}`，统计行/题号色自动切换（L45–48 `共 N 题 · 背题模式不计入统计`、L82–84 题号全中性）。

### 3.3 `core/session.ts` 新函数 `setSessionMode`

```ts
/** 切换会话的作答模式：只改 mode/signature/updatedAt，items/index/answers/status 不变（不写 attempts/progress/daily） */
export async function setSessionMode(id: string, mode: PracticeMode): Promise<Session> {
  return db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) throw new Error('会话不存在');
    if (s.mode === 'exam' || mode === 'exam') throw new Error('模拟考不支持切换作答模式');
    if (s.mode === mode) return s;                                   // 幂等
    const next: Session = { ...s, mode, signature: scopeSignature(s.bankId, mode, s.filter ?? {}), updatedAt: Date.now() };
    await db.sessions.put(next);
    return next;
  });
}
```
- 只允许 `quick|seq|recite`（类型 `PracticeMode` 但调用方只传这三值；函数内不额外白名单，防与 `MODE_ORDER` 双维护）。
- `signature` 用**原 `s.filter`（含 `source`/`shuffle`）**重算 → `random` 会话切快刷后仍是同一批题、仍以 `random` filter 参与复用（PRD §2.2「不动 filter」）；且 `scopeSignature` 不依赖 rng，纯函数（`core/scope.ts:120`）。

### 3.4 `QuizPage.handleSwitchMode`（状态机核心）

```ts
const [switching, setSwitching] = useState(false);                    // L57 后
const switchValue: SheetModeValue = session?.mode === 'quick' ? 'quick' : session?.mode === 'recite' ? 'recite' : 'seq'; // L89 后

const handleSwitchMode = async (target: SheetModeValue): Promise<void> => {
  if (!session || examMode) return;                                    // exam 不显示控件，双保险
  if (submitBusy || switching) return;                                 // 并发防线（PRD 风险 #6）
  if (session.mode === target) return;                                 // 点已选中项：无变化、不关弹层、不 Toast
  clearAutoNext();                                                     // ① 先取消 600ms/1100ms 待跳转（PRD 表第 5 行）
  setSwitching(true);
  try {
    const ts = Date.now();
    const next = await setSessionMode(session.id, target);             // ② 只写 sessions 一行
    lastTsRef.current = ts;                                            // ③ 切模式耗时不并入作答耗时
    setExplainOpen(false); setEssayRefOpen(false);                     // ④ 重置本地 UI 状态
    setSession((prev) => (prev ? { ...prev, mode: next.mode, signature: next.signature, updatedAt: next.updatedAt } : prev)); // ⑤ 必须回写 state（本页只在挂载时 getSession）
    setSheet('none');                                                  // ⑥ 关答题卡
    show(target === 'quick' ? '已切换为快刷模式' : target === 'recite' ? '已切换为背题模式' : '已切换为顺序练习', 'success');
  } catch (e) { show(e instanceof Error ? e.message : '切换失败，请重试', 'error'); }
  finally { setSwitching(false); }
};
```
- **必须 `setSession` 回写**：`reciteMode/quickMode/judged`（L87–91）与顶栏 `MODE_LABEL[session.mode]`（L756）、底部按钮「完成背题」（L896）全部由 `session.mode` 派生；DB 单独变更不会让本页重渲染（页面只在 L108–161 挂载时 `getSession`）。
- **答题卡接线**（L903–915）：
  ```tsx
  <Sheet open={sheet === 'sheet'} title="答题卡" onClose={() => setSheet('none')}
    headerRight={examMode ? undefined : <AnswerSheetModeSwitch value={switchValue} disabled={submitBusy || switching} onChange={(v) => void handleSwitchMode(v)} />}>
  ```
  `sheet` 打开时 L339–341 已 `clearAutoNext()`，切换前再调一次无副作用。
- **切换后渲染核对（不动 QuestionCard / 不写新分支，全靠现有 `session.mode` 派生）**：
  | 目标 | 现有代码位置 | 表现 |
  |---|---|---|
  | `recite` | `reciteMode` L87、`judged` L91 强制 false、`QuestionCard recite={reciteMode}` L800、`showExplain` L801–806 含 `reciteMode`、选项 `handleSelect` L414 直接 return、提交按钮 L823 `!reciteMode` 不渲染、L787–791 黄色提示 | 立即显示「正确答案：X」+解析、选项禁用、无提交按钮、「不计入统计」提示 |
  | `quick` | `judged` 恢复由 `answers[key].correct!==null` 决定；`handleSelect` L420–424 单选即 `submitChoice`；L823 `!(quickMode && !isMulti)` 对多选/简答仍留「提交答案」；L817–821 答对提示 | 单选点选即判分 + 0.6s 自动下一题；X 型多选/简答沿用 v1.1 规则 |
  | `seq` | 普通分支 | 点选 → 「提交答案」；此前已判定的题按 `answers` 显示为已判定（绿/红+解析不可再答）；空白题恢复可答 |
  | 切回时已判定题 | `judged` L91 只看 `answers`，与 `mode` 无关 | 历史已判定保持原样（PRD 表第 4 行），`answers` 从不回滚 |
- **不写库保证**：`handleSwitchMode` 只调 `setSessionMode`（单表 `sessions`），不触 `submitAnswer`/`saveSessionAnswer` → `attempts/progress/daily` 行数不变（验收 #15）；切到 `recite` 后 `handleSelect`/`handleSubmit` 均被 L414/L402 拦住，不会再写（PRD §4.5）。
- 未处理（刻意）：`draftTimerRef` 待存的简答草稿仍按原逻辑在 400ms 后落 `answers`（属 `answers` 内容、非统计），与切换无冲突；`mountTsRef`/`elapsedMs` 不停表（切模式不暂停练习计时）。

## 4. 版本号

- **常量位置**：`src/types/models.ts` 新增 `export const APP_VERSION = 'v1.1';`（选它而非 `utils.ts`：`ProfilePage` 已从 `../types/models` 导入 `FONT_SIZES` 等，L35 只需追加一个标识符；且 models.ts 已是展示常量集中地：`MODE_LABEL`/`FONT_LABELS`）。
- **5 处替换**（3 处应用内 + 2 处包元数据）：
  1. `ProfilePage.tsx:221` → `\`版本 ${APP_VERSION}\``（原 `'版本 1.0.0'`）；
  2. `ProfilePage.tsx:363` → `desc={\`版本 ${APP_VERSION}\`}`（原 `desc="版本 1.0.0"`）；
  3. `ProfilePage.tsx:368` → `{\`医考智练 ${APP_VERSION} · 离线刷题 · 数据本地存储\`}`（原 `v1.0.0`）；
  4. `package.json:4` → `"version": "1.1.0"`；
  5. `android/app/build.gradle:10–11` → `versionCode 2` / `versionName "1.1"`（**主理人执行**）。
- 不加数据迁移、不动 `SEED_VERSION`（`'v1'` 是题库种子版本，与 APP_VERSION 无关，**切勿混改**）。

## 5. 单元测要点（vitest，`environment:'node'` + `fake-indexeddb/auto`）

- `redo.test.ts`：① `collectRecordedKeys` 纯函数——仅收藏的 progress 行不计、`attempts` 计入、`mode==='exam'` 会话计入/不计入分别断言、非 exam 会话交集全部计入（含未判定 key）；② DB 层——造 2 题库 + 题目 + progress(含 1 条 favorite+attempts=3、1 条普通)+attempts+3 条 sessions(seq finished / seq active 交集 / exam) + daily + 1 条 autoBackups + kv：断言 `progress` 非收藏行已删、收藏行 `attempts/correctCount/wrongCount/lastSelected/lastCorrect/lastTs/inWrong/mastered` 归零且 `favorite/favTs` 不变；`attempts` 仅剩非 S 与 exam 相关 key 行被删后的预期；交集非 exam 会话全删、无关会话与 exam 会话保留；`rebuildDaily()` 后 `daily` 合计 = 剩余 attempts 合计（日期键按剩余 ts）；`autoBackups`/`kv`/`banks`/`questions` 行数不变；`recorded` 与预期并集大小一致；**再调一次**返回 `recorded: 0`、各计数 0（幂等）；③ `keys=[]` → 全零且不抛错。
- `session.test.ts`（或新增 `sessionMode.test.ts`）：`setSessionMode` 改 `mode/signature/updatedAt` 且 `items/index/answers/status/startedAt/elapsedMs` 全等；`signature === scopeSignature(bankId, newMode, filter)`（含 `source:'wrong'` 的 filter 也断言）；`mode==='exam'` 抛错；目标 === 当前 → 返回原会话且 `updatedAt` 不变；`id` 不存在 → 抛「会话不存在」。
- `version.test.ts`：`APP_VERSION === 'v1.1'`；`fs.readFileSync('package.json')` 的 `version === '1.1.0'`；`ProfilePage.tsx` 源码断言 `!/(^|[^.\d])v?1\.0\.0/`（防硬编码回潮）且含 `APP_VERSION`；可选断言 `APP_VERSION.slice(1) + '.0' === pkg.version`（防止两处漂移）。
- 回归：`npx tsc --noEmit`、`npm run test`（既有 dbFlow/recite/quick/autobackup 用例必须全绿）。

## 6. E2E 要点（`e2e/`，复用 `qa_lib.cjs`：`open/go/waitReady/waitText/idbCount/idbAll/clickBtn/shot`，390×844，`BASE=http://localhost:4173`）

**`qa_18_redo.cjs`**（覆盖验收 #1–#8、#17）：
1. 进 `/#/practice/<bankId>?chapter=<章节 key>`（选一个未做过的章节保证初始无记录）→ `[aria-label="重做（清空答题记录）"]` 存在且 `disabled`；点之无弹窗。
2. 造记录：进该章节做 3 题（1 故意错）→ 收藏 1 题 → 另开一次 exam 并交卷（保留 exam 会话）→ 回设置页断言 `已做 3`、按钮 `enabled`、`继续上次` 存在、`最近练习记录` 有行。
3. 点重做 → 断言弹窗含 `重做（清空答题记录）？`、`共`+题数、`不可撤销`、`取消`/`清空并重做` 两按钮（`page.locator('[role="dialog"]')`）；点 `取消` → `idbCount('progress'|'attempts'|'sessions')` 前后相等。
4. 再点 → `清空并重做` → Toast `已清空 3 题的答题记录`（`waitText(page, /已清空 3 题的答题记录/)`）；`已做 0`；`继续上次` 消失；`最近练习记录` 减少、不含该 seq 会话。
5. DB 校验（`idbAll(page,'progress','bankId',bankId)` 等）：收藏题 progress 行仍在且 `attempts===0`、`favorite===true`；其余 key 的 progress 行消失；`attempts` 无 `key∈S` 行（含 exam 产生的）；exam 会话仍存在且 `/#/exam-result/<examId>` 可打开出成绩；`daily` 行合计 attempts == `attempts` 总数。
6. `/#/favorites` 仍含该收藏题（收藏数不变）；错题本中该错题消失（`idbCount('progress','bankId',bankId)` 中 `inWrong` 计数下降）。
7. 旧链接 `/#/quiz/<被删的旧 sid>` → 出现 `练习记录不存在` 且无 console 报错（`recorder` 断言）。
8. `autoBackups` 条数重做前后相等（`idbCount(page,'autoBackups')`）。
9. 版本：`/#/profile` 文本含 `版本 v1.1`、`医考智练 v1.1 · 离线刷题 · 数据本地存储`，且不含 `1.0.0`。
10. 截图 `docs/shots/v1.3-redo-*.png`。

**`qa_19_mode_switch.cjs`**（覆盖验收 #9–#16）：
1. 顺序会话答题页 → 点底部 `答题卡` → 断言 `[data-mode="seq"]` 存在且 `aria-pressed="true"`，`quick`/`recite` 为 false；量测：`[role="dialog"] h3` 的 `scrollWidth <= clientWidth+1`（不截断）、标题行不换行（比较控件与 `×` 的 `getBoundingClientRect()` 同一 y 带、`×` 可点）、截图 390。
2. 点 `[data-mode="quick"]` → 弹层关闭（`[role="dialog"]` 消失）；Toast `已切换为快刷模式`；顶栏含 `第 1 / N 题 · 快刷模式`；DB：`idbAll(page,'sessions')` 中该行 `mode==='quick'`、`items/index/answers` 未变、`updatedAt` 增大、`signature` 变化。
3. 快刷单选点选 → 立即判分；在 600ms 内（`evaluate` 立刻点击）打开答题卡点 `顺序` → 回答题页断言 `index` 未前进（顶栏仍 `第 n / N 题`）、未发生幽灵跳转；`idbCount('attempts')`、`idbCount('progress')` 与切换前后一致（只有刚提交那 1 条）。
4. 点 `背题` → 页面含 `正确答案：`、无 `提交答案` 按钮、含 `背题模式：直接显示答案与解析，不计入答题统计`；重开答题卡统计行 `共 N 题 · 背题模式不计入统计`；`answers` 行数未减（历史保留）。
5. `背题 → 顺序`（`[data-mode="seq"]`）→ 出现 `提交答案`；答 1 题后 `idbCount('attempts')` +1 且 `idbAll(page,'attempts','bankId',bankId)` 最后一条 `mode==='seq'`；此前已判定题仍显示绿/红不可再答。
6. 模拟考：新开 exam → 答题页开答题卡 → 断言 `[data-mode]` 数量为 0（`page.locator('[data-mode]').count() === 0`）。
7. 复用：切 `quick` 后回设置页 `/#/practice/<bankId>?chapter=<同章节>&mode=quick` → 出现 `继续上次`，点击回到**同一个 sid**（比对 hash）。
8. 每段截图 + `recorder` 无 console error。

## 7. 风险与边界

1. **重做范围复用错误**（PRD #2）：必须用新建的 `baseScope`（仅 `chapters/types`）；`scope`/`filter` 已叠加 `source:'wrong'|'fav'` 与 `shuffle`，误用会「选错题练习点重做只清错题」。单测用 `source:'wrong'` 场景覆盖。
2. **`rebuildDaily()` 全量重算**（PRD #3）：清空后重写期间 daily 有极短空窗；已放删除事务之后 `await`，UI 由 liveQuery 二次收敛。若 QA 看到「今日已答」闪 0，属预期，不作为缺陷；后续可优化为增量聚合（记 P2）。
3. **sessions 交集整条删**（PRD #4，已接受）：仅选「呼吸系统疾病」重做，会把**跨章节/全库**的 non-exam 会话一并删除（其 `answers` 里其它章节的作答痕迹随之消失，但那些题的 `progress`/`attempts`/错题/收藏不受影响）。**与验收 #6「其它章节…会话不受影响」的用词冲突 → 澄清口径**：其它章节的 progress/attempts/错题/收藏不受影响；会话按整条删口径处理，E2E 断言按本行写法（不要断言「其它章节会话仍在」）。
4. **切换撞签名**（PRD #5）：`signature` 重算后可能与另一条 active 会话相同 → 保留两条，`resolveResume`（`session.ts:27`）已按 `updatedAt` 倒序取最新，无需改；旧的同签名会话仍可能出现在最近练习记录。
5. **`wrong/fav` 会话切模式后的复用**：切到 `quick` 时 `filter.source` 保留（PRD「不动 filter」），与设置页 `quick`+同章节（无 `source`）的签名不同 → 设置页会新建会话；旧会话仍可经「最近练习记录」进入。属预期，不影响验收 #16（该条以无 `source` 的顺序会话为准）。
6. **切换与提交并发**（PRD #6）：`AnswerSheetModeSwitch disabled={submitBusy || switching}` + `handleSwitchMode` 内部二次守卫；`submitLockRef` 不用于切换（写的是另一张表，不冲突）。
7. **单选态残留**：顺序模式下点选过选项（`answers[key] = {selected, correct:null}`）再切 `quick`，`handleSelect` 的 `already.correct !== null` 守卫（L418）不会拦，点选即 `submitChoice` 覆盖 `selected`，符合预期（不会双写）。
8. **`exam` 会话的 attempts 被清**（PRD #7，已接受）：`attempts` 删除不区分 mode，模拟考的 `attempts` 会消失、统计口径下降，但 `sessions.result` 与 `/#/exam-result/:id` 成绩单不变；弹窗文案已写明「每日统计按剩余记录重算」。
9. **自动备份**（PRD #9）：重做后下一次 open/exit 快照记录「空进度」，旧 5 份仍可回滚；`restoreBackup`/`restoreAutoBackup` 的既有语义不要动。
10. **跨标签**（PRD #8）：liveQuery 自动刷新；不做跨标签锁（不引入 BroadcastChannel），并发写不做额外防护。
11. **版本号倒挂**（PRD §7.7）：应用 v1.1 与文档 v1.2/v1.3 非同一序列；`release/medexam-v1.2.0-debug.apk` 与旧 `medexam-v1.0.0-debug.apk` 由主理人归档/重命名，README 需注明「v1.1 = 含背题/快刷/章节优先/自动备份的首个正式版」。**禁止**顺手改 `SEED_VERSION`。
12. **性能**：`countScopeRecords` 每次重算读该 `bankId` 下全量 `attempts + sessions + progress`（索引范围查，无量级问题）；`PracticeSetupPage` 不在答题时挂载，不会在作答热路径上触发；`redoKeys` 为 20k 级数组仅作 `useMemo` 依赖与 `Set` 构造，内存可接受。
13. **弹窗文案换行**：`Dialog.message` 现为 `whitespace-pre-line` 渲染（同 `pendingMessage` 用法），`\n` 分段可正常显示；改文案时保持 5 行结构以便 E2E 断言 `不可撤销`。

## 8. 实施顺序（同批可并行，标注校验时机）

| 步 | 内容 | 文件 | 依赖 | 校验 |
|---|---|---|---|---|
| S1 | `APP_VERSION` + ProfilePage 3 处 + package.json；同时通知主理人改 `build.gradle`(L10–11) / APK 命名 / README | models.ts, ProfilePage.tsx, package.json | 无 | `npx tsc --noEmit` |
| S2 | `core/redo.ts`（纯函数 + 3 函数）+ `redo.test.ts` | redo.ts（新） | 无（可与 S1 并行） | `npm run test -- redo` |
| S3 | `PracticeSetupPage` 接线（`baseScope` 抽取 → `redoKeys` → `countScopeRecords` liveQuery → PageHeader `right` → Dialog → `handleRedoConfirm`） | PracticeSetupPage.tsx | S2 | `tsc` + 手测点一次 |
| S4 | `setSessionMode`（session.ts）+ `Sheet.headerRight` + `AnswerSheetModeSwitch` + `QuizPage.handleSwitchMode` 接线 | session.ts, Sheet.tsx, AnswerSheet.tsx, QuizPage.tsx | 无（可与 S2/S3 并行） | `tsc` |
| S5 | `version.test.ts` + `sessionMode` 单测 → `npm run test` → `npm run build`（需重启 `vite preview :4173` 供 E2E） | tests | S1,S2,S4 | 全绿 |
| S6 | 交 QA：`qa_18_redo.cjs` / `qa_19_mode_switch.cjs` 编号与选择器（`aria-label="重做（清空答题记录）"`、`[data-mode="quick\|seq\|recite"]`、`[role="dialog"] h3`）已在 §6 固定，勿再改文案 | e2e/ | S3,S4,S5 | QA 跑 E2E |

**交 QA 清单**：① 断言语义以 §7.3 为准（会话整条删，其余章节 progress 不受影响）；② `answered`/`daily` 断言用 `idbAll` 聚合而非固定行数；③ `data-mode` 与 `aria-label` 为稳定选择器；④ 版本断言见 §6 第 9 条 + `grep -rn "1\.0\.0" src package.json` 应为空（`docs/` 与历史记录除外）；⑤ 已知非缺陷：daily 极短空读窗口（§7.2）、切换到 `quick` 后 `wrong/fav` 会话在设置页不显示「继续上次」（§7.5）、旧同签名会话仍在最近记录（§7.4）。
