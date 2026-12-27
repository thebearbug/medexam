# ARCH v1.4（增量）：共享刷题进度 / 答题卡「只看错题」/ 重做可用性收紧 / D2 修复

> 依据：`docs/PRD-v1.4-共享刷题进度与只看错题.md`（135 行）+ 缺陷 D2（QA 证据 `e2e/qa_18_probe6.cjs`）+ 当前 HEAD（v1.3 已落地，dist `index-BaMAmV-O.js`）。**只做设计，不改代码。**
> 不动：`android/`、`e2e/`、`vite.config.*`、表结构（仍 version 2 / 8 表）、备份格式、版本号（仍 `APP_VERSION='v1.1'`）、`SEED_VERSION`。
> 裁决编号用 **A1…A9**（"A"= 架构裁决，勿与缺陷 D2 混淆）。

## 0. 前提与裁决（全部单一方案，无开放选项）

| 编号 | 裁决 |
|---|---|
| **A1** | 共享判定 = `G 模式 && filter 无 source`。G = `SHARED_MODES = ['seq','random','recite','quick','chapter','type']`；`scopeSignature` 对「G 且无 source」的 payload 归一为 `mode:'shared'` + `filter:{chapters?,types?}`（**丢弃 shuffle/includeMastered/source**）。`wrong/fav/exam` 以及 **v1.3 遗留的"混合会话"（mode 已切为 G 但 `filter.source='wrong'|'fav'`）** 一律保留原算法（含 mode/source/shuffle/exam），避免与共享签名撞。 |
| **A2** | 复用查找改为语义匹配纯函数 `resolveResumeShared(sessions, bankId, sig)`（兼容旧签名，不读 `s.signature`）；旧函数 `resolveResume(sessions, sig)`（签名等值）**保留**，只给 `wrong/fav/exam` 用。 |
| **A3** | `setSessionMode` 早退条件改为「`mode` 相同 **且** 签名已是最新值」；`createOrResumeSession` 命中后仅当 `hit.mode !== mode \|\| hit.signature !== sig` 才写库（**不是每次进入都写**），写库直接复用 `setSessionMode(hit.id, mode)`。 |
| **A4** | 设置页「继续上次」按钮的 `onClick` 从 `navigate('/quiz/'+id)` 改为 `void handleStart()`：复用+按本次所选 mode 落库，两个入口行为一致。 |
| **A5** | 「只看错题」开启后题号**一律红色**（含 `recite`）；未开启时着色规则完全沿用 v1.1（recite 全中性 / exam 蓝 / 普通绿红）。 |
| **A6** | `onlyWrong` 状态放在 `QuizPage`，**重置点只有两处**：组件卸载（离开答题页）+ `sessionId` 加载 effect 头部 `setOnlyWrong(false)`（同路由换会话）。`goTo`/`handleSwitchMode`/`finishAndGo` 一律不动它。 |
| **A7** | 重做可用性收敛为 `progress.attempts>0 || 存在 key∈S 的 attempts 行`（删掉会话分支）；清理逻辑（删 progress/attempts/交集非 exam 会话 + 事务外 `rebuildDaily`）**完全不变**。 |
| **A8** | 流程绘制逻辑抽纯函数 `src/core/sheetView.ts`（可单测，因 vitest 只收 `*.test.ts`）；`AnswerSheet` 只做渲染。chip 纯文字无图标。 |
| **A9** | D2 修复走"根治 PSD 丢失"：`db/repo.getScopeRows` 用**纯 Dexie 查询 + `.then` 链**（无 `dbReady`、无 `async/await`），`countScopeRecords` 改为同步返回 promise 链；`PracticeSetupPage` 的 `useLiveQuery(() => countScopeRecords(...))` 调用**保持不变**。 |

## 1. 文件清单与行数估算

| 文件 | 改动 | 估算 |
|---|---|---|
| `src/types/models.ts` | 新增 `export const SHARED_MODES: readonly PracticeMode[] = ['seq','random','recite','quick','chapter','type'];`（放 `MODE_ORDER` 之后、`APP_VERSION` 之前）；`MODE_DESC.random` 文案改为 PRD §2.5.8 原文 | +8 / −1 |
| `src/core/scope.ts` | 新增 `isSharedMode(mode)`、`normalizeSharedFilter(filter)`；`scopeSignature` payload 分支（A1） | +20 / −4 |
| `src/db/repo.ts` | 新增 `BankScopeRows` 接口 + `getScopeRows(bankId)`（PSD 安全，A9） | +24 |
| `src/core/session.ts` | 新增 `isSharedResumable` + `resolveResumeShared`；`createOrResumeSession` 命中分支（A2/A3）；`setSessionMode` 早退条件（A3）；`resolveResume` 保留 | +30 / −4 |
| `src/core/redo.ts` | 删 `loadBankRows`（改用 `getScopeRows`）；`collectRecordedKeys` 去会话分支（A7）；`countScopeRecords` 去 `dbReady`/`async`（A9）；`redoScopeProgress` 改调 `getScopeRows`；JSDoc 更新 | +12 / −26 |
| `src/core/sheetView.ts`（新） | `countWrong(items, answers)`、`sheetRows(items, answers, onlyWrong)` | +38 |
| `src/components/AnswerSheet.tsx` | props 增 `onlyWrong?` / `onToggleOnlyWrong?`；统计行下方新增筛选行（chip + `错题 M 题 · 共 N 题`）；宫格改按 `sheetRows` 渲染（保留原始序号）；着色分支（A5）；空态行 | +52 / −14 |
| `src/pages/QuizPage.tsx` | `const [onlyWrong, setOnlyWrong] = useState(false);`（`switching` 之后）；加载 effect 头部 `setOnlyWrong(false)`；`<AnswerSheet onlyWrong={onlyWrong} onToggleOnlyWrong={() => setOnlyWrong(v => !v)} …/>` | +6 / −0 |
| `src/pages/PracticeSetupPage.tsx` | import `isSharedMode` / `resolveResumeShared`；`resumable` 计算（L301）改语义匹配；「继续上次」`onClick`（L669）改 `handleStart()`（A4） | +9 / −3 |
| `src/core/__tests__/scope.test.ts` | 2 个用例按新签名口径重写（§6-B） | +14 / −6 |
| `src/core/__tests__/sessionMode.test.ts` | 1 条断言反转 + 新增旧签名迁移用例（§6-C） | +30 / −3 |
| `src/core/__tests__/dbFlow.test.ts` | 「背题与顺序/快刷互不复用」用例反转（§6-D，L422–429） | +8 / −4 |
| `src/core/__tests__/redo.test.ts` | `collectRecordedKeys` 期望收敛、会话已判定用例反转、新增 D2 liveQuery 用例（§6-E） | +40 / −14 |
| `src/core/__tests__/shared.test.ts`（新） | 共享签名 / 语义匹配 / `createOrResumeSession` 集成 | +180 |
| `src/core/__tests__/sheetView.test.ts`（新） | `countWrong` / `sheetRows` | +70 |
| `src/core/__tests__/models.test.ts` | 可选：`MODE_DESC.random` 精确/包含断言（现有用例只断言非空，**不改也能过**） | +3 |

## 2. 变更 A：共享刷题进度

### 2.1 签名归一（`core/scope.ts`）

```ts
export function isSharedMode(mode: PracticeMode): boolean {
  return (SHARED_MODES as readonly string[]).includes(mode);          // 6 项
}
/** 共享 key 只看 chapters/types（去重排序，空=不限）；丢弃 source/includeMastered/shuffle */
export function normalizeSharedFilter(filter?: ScopeFilter | null): Pick<ScopeFilter, 'chapters' | 'types'> {
  const n = normalizeFilter(filter);
  const out: Pick<ScopeFilter, 'chapters' | 'types'> = {};
  if (n.chapters) out.chapters = n.chapters;
  if (n.types) out.types = n.types;
  return out;
}
export function scopeSignature(bankId, mode, filter, exam?) {
  const hasSource = filter?.source === 'wrong' || filter?.source === 'fav';
  const shared = isSharedMode(mode) && !hasSource;                     // A1
  const payload: Record<string, unknown> = {
    bankId,
    mode: shared ? 'shared' : mode,
    filter: shared ? normalizeSharedFilter(filter) : normalizeFilter(filter),
  };
  if (exam) { /* 保持现有 exam 归一（count/durationSec/typeRatios），逐字不动 */ }
  return hash32(stableStringify(payload));
}
```
- 等价判定 = `chapters` 集合（去重排序）相同 且 `types` 集合相同；空 = 全部 → 「顺序+无筛选」≠「题型 A1」，「章节练习(呼吸)」＝「顺序+呼吸」，「题型 A1」＝「顺序+A1」（PRD §2.1）。`seq+shuffle:true` 与 `quick` 同 chapters/types → **同签名同 key**（G key 不看 shuffle；设置页 G 模式永不设 shuffle，仅旧/测试数据可能出现，无实际影响）。
- `'shared'` 不是合法 `PracticeMode`，不与任何旧 payload 撞；非共享分支逐字保留 → `wrong/fav/exam` 签名与 v1.3 完全一致（验收 6 可断言）。

### 2.2 语义匹配（`core/session.ts`，纯函数）

```ts
/** 纯函数：该 active 会话是否可作为本次「G 模式 + 该范围」的复用目标（兼容旧签名：不读 s.signature） */
export function isSharedResumable(s: Session, bankId: string, sig: string): boolean {
  if (!s || s.status !== 'active' || s.bankId !== bankId) return false;
  if (!isSharedMode(s.mode)) return false;                       // 排除 wrong/fav/exam
  if (s.filter?.source === 'wrong' || s.filter?.source === 'fav') return false; // 混合会话不参与共享
  if (!Array.isArray(s.items) || s.items.length === 0) return false;
  // 用"当前代码"重算其签名再等值比较 → 旧签名行同样命中，无需迁移字段
  return scopeSignature(s.bankId, s.mode, s.filter ?? {}) === sig;
}
export function resolveResumeShared(sessions: Session[], bankId: string, sig: string): Session | undefined {
  return (sessions ?? []).filter((s) => isSharedResumable(s, bankId, sig)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
}
```
- **不需要新增字段**：旧行 signature 为旧值，但 `isSharedResumable` 只用 `bankId/mode/filter/status/items` 重算，旧值完全不参与 → 满足 PRD §2.4（升级后直接接上进度、多条只取 `updatedAt` 最新、其余不删不合）。
- 数据量：`listActiveSessions(bankId)` 已由页面（L171）与 `createOrResumeSession` 加载，无额外查询；匹配为纯内存 O(active 数)。
- `resolveResume(sessions, sig)` 保持原实现（签名等值），仅 `wrong/fav/exam` 使用。

### 2.3 `createOrResumeSession` 命中分支（`core/session.ts` L60–64 区）

```ts
if (!opts.forceNew) {
  const active = await listActiveSessions(bankId);
  const hit = isSharedMode(mode) && !(safeFilter.source === 'wrong' || safeFilter.source === 'fav')
    ? resolveResumeShared(active, bankId, sig)
    : resolveResume(active, sig);
  if (hit) {
    // 只在「本次所选 mode 与命中会话不同」或「旧签名待迁移」时写库（A3）
    if (hit.mode !== mode || hit.signature !== sig) return setSessionMode(hit.id, mode);
    return hit;                                      // 同 mode + 签名已最新：不写库
  }
}
```
- `setSessionMode` 早退条件（L145）改为：
  ```ts
  const nextSig = scopeSignature(s.bankId, mode, s.filter ?? {});
  if (s.mode === mode && s.signature === nextSig) return s;   // 幂等（保持 updatedAt 不变）
  const next: Session = { ...s, mode, signature: nextSig, updatedAt: Date.now() };
  ```
  → 修复"同 mode 但旧签名永不迁移"的坑；v1.3 幂等用例（`sessionMode.test.ts` L117–126）仍成立；同时自动覆盖「旧签名会话被复用后签名归一」。
- 复用写库范围 = 仅 `sessions` 一行的 `mode/signature/updatedAt`；**不写 attempts/progress/daily**（PRD §2.4）。`items/index/answers/filter/status/startedAt/elapsedMs` 全不动（随机不重洗、背题 index 照常推进）。
- `forceNew` 路径（重做后/显式新建）不变：`random` 只在**创建**时洗牌（`buildItemKeys` → `applyModeOrder` 走 `shuffle`）→ 验收 8 成立。
- `finished`/`abandoned` 不参与（`status==='active'` 过滤）→ 验收 7 成立。

### 2.4 `PracticeSetupPage` 接线

```ts
// L301 替换
const resumable = useMemo(
  () => (isSharedMode(mode) && !(filter.source === 'wrong' || filter.source === 'fav')
    ? resolveResumeShared(activeSessions, bankId, sig)
    : resolveResume(activeSessions, sig)),
  [activeSessions, bankId, mode, filter, sig],
);
```
- `sig`（L297–300）继续用 `scopeSignature(bankId, mode, filter, exam…)`：G 模式下 mode 不参与 → 在 6 个 G 模式间切换时 `sig` 值不变（`useMemo` 值相等，`resumable` 不抖动）。
- 文案/按钮（L666–697）**无需改**：`resumable` 命中即渲染「继续上次：第 x / N 题」，主按钮 `resumable ? '继续练习' : '开始练习'` 已符合 PRD；`resumable.index` 取的是会话当前 index（G 共享后即跨模式进度）。
- 「继续上次」点击改走 `handleStart()`（A4）：`onClick={() => void handleStart()}` —— 保证「以本次所选 mode 进入」时 mode 被写回（PRD §2.3 两入口一致）；错误分支（`count<=0`/`starting`）由 `handleStart` 既有守卫兜住。
- 「已做 / 未做」仍取 `progress.attempts>0`（L~275 `doneCount`），不随共享改口径（PRD §2.5.3）。
- `selectMode` 不加新 Toast（避免与既有章节/题型提示冲突，MODE_DESC 已写明随机语义）。

### 2.5 跨模式进入时序（从设置页）

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as PracticeSetupPage
  participant S as core/session.ts
  participant DB as sessions 表
  U->>P: 选 G 模式（如 quick）+ 筛选条件
  P->>P: sig=scopeSignature(bankId,'quick',filter)（归一，不含 mode）
  P->>S: resolveResumeShared(activeSessions, bankId, sig)
  S-->>P: 命中会话（按语义匹配，取 updatedAt 最新）
  P-->>U: 显示「继续上次：第 x / N 题」+「继续练习」
  U->>P: 点「继续练习」或「继续上次」
  P->>S: handleStart → createOrResumeSession(bankId,'quick',filter)
  S->>DB: hit.mode!==quick → setSessionMode(id,'quick') 写 mode/signature/updatedAt
  S-->>P: session（items/index/answers 原样）
  P->>U: navigate /quiz/<同一 session.id>
```
从「最近练习记录」/首页「继续练习」/自动备份恢复后直接进 `/#/quiz/:id` 时**不经过** `createOrResumeSession`，不写库、不改 mode（现状不变）。

## 3. 变更 B：答题卡「只看错题」

### 3.1 纯函数（新 `src/core/sheetView.ts`，A8）

```ts
export interface SheetRow { key: QKey; index: number }   // index = 在 items 中的原始下标
/** 错题数 M：仅 answers[k].correct === false（含简答自评答错）；未答/未判定/答对不算；不读 progress.inWrong */
export function countWrong(items: QKey[], answers: Record<QKey, SessionAnswer>): number;
/** 宫格行：onlyWrong=false → 全部（顺序不变）；true → 仅错题（顺序不变、index 仍为原始下标） */
export function sheetRows(items: QKey[], answers: Record<QKey, SessionAnswer>, onlyWrong: boolean): SheetRow[];
```

### 3.2 `AnswerSheet`（props 与渲染）

```ts
export interface AnswerSheetProps {
  items: QKey[]; answers: Record<QKey, SessionAnswer>; current: number;
  exam?: boolean; recite?: boolean;
  /** 只看错题（受控，父组件持有；默认 false） */
  onlyWrong?: boolean;
  /** 切换开关（不传则不响应；仅在切 chip 时回调，不落库、不关弹层） */
  onToggleOnlyWrong?: () => void;
  onJump: (index: number) => void;
}
```
- **渲染顺序**（Sheet 内容里，`SheetModeSwitch` 在标题行不受影响）：统计行（现有的 `<div className="mb-3 flex flex-wrap …">`，**不动**）→ **新增筛选行** → 题号宫格 → 图例（不动）。
- 新增行（`!exam` 才渲染；`recite` 也渲染；独占一行 → 与标题行三段控件不同行，390 无冲突）：
  ```tsx
  {!exam ? (
    <div className="mb-3 flex items-center justify-between gap-2">
      <button type="button" data-filter="wrong" aria-pressed={onlyWrong}
        onClick={() => onToggleOnlyWrong?.()}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-medium leading-none transition active:scale-95 ${
          onlyWrong ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-200 bg-white text-slate-600'}`}>
        只看错题
      </button>
      <span className="whitespace-nowrap text-[11px] text-slate-400">错题 {M} 题 · 共 {total} 题</span>
    </div>
  ) : null}
  ```
  （`M = countWrong(items, answers)`、`total = items.length`；`M` 恒显示，与开关状态无关。）
- 宫格：`sheetRows(items, answers, onlyWrong).map(({ key, index: i }) => …)`，按钮文本 `{i + 1}`（**原始序号**）、`onJump(i)`（原始下标）；`isCurrent = i === current`；着色按 A5：
  ```ts
  let cls = 'border-slate-200 bg-slate-50 text-slate-500';
  if (onlyWrong) cls = 'border-red-300 bg-red-50 text-red-700';
  else if (recite) cls = 'border-slate-200 bg-slate-50 text-slate-600';
  else if (exam) { …原逻辑… } else if (ans?.correct === true) {…} else if (ans?.correct === false) {…}
  ```
- 空态（`onlyWrong && M === 0`）：宫格替换为
  `<div className="rounded-xl border border-slate-100 bg-slate-50 py-8 text-center text-[13px] text-slate-400">本次练习暂无错题</div>`；chip 仍可点回（开关由父组件控制）。
- 统计行/图例**均不改**（统计始终全量：现有 `answered/right/wrong` 计算循环不接入筛选；`recite` 分支保持「共 N 题 · 背题模式不计入统计」）。
- 无任何 DB 写、无 Toast、不关闭 Sheet。

### 3.3 `QuizPage`

- 新增 `const [onlyWrong, setOnlyWrong] = useState(false);`（放在 `switching` 之后，L67 附近）。
- 加载 effect（L108–161）**头部**追加 `setOnlyWrong(false);`（与 `setLoadState('loading')` 同一行组）→ 覆盖同路由换 `sessionId`（继续上次/最近记录/直接改 URL）；卸载天然重置；`goTo`/`handleNext`/`handleSwitchMode`/`finishAndGo` 完全不触碰 → 满足 A6 与验收 18。
- `<AnswerSheet … onlyWrong={onlyWrong} onToggleOnlyWrong={() => setOnlyWrong((v) => !v)} />`（exam 也照传，组件内部隐藏）。
- `onJump` 既有实现（`setSheet('none'); goTo(i)`）拿到的已是原始下标 → 验收 17 成立；上一题/下一题仍按 `items` 全量遍历。

## 4. 缺陷 D2：重做成功后同页按钮不置灰

**根因**：`countScopeRecords` 内先 `await dbReady()`（`dbReady` 是 `async` 函数 → 返回**原生** promise），再 `await loadBankRows(...)`。被 `useLiveQuery` 调用时，这个"非 Dexie await"打断 Dexie liveQuery 的 PSD 追踪 → 查询不会被登记为订阅 → observable 只在挂载时求值一次，永不重发（其余 liveQuery 正确，因为它们直接发 Dexie 查询）。

**修复（A9，三层）**：
1. `src/db/repo.ts` 新增（**PSD 安全**：同步发起 Dexie 查询，`.then` 链，无 `dbReady`、无 `async`、无 `Promise.all`）：
   ```ts
   export interface BankScopeRows { progress: ProgressRow[]; attempts: Attempt[]; sessions: Session[] }
   /** ⚠️ PSD 约束：禁止在本函数内 await dbReady()/任何非 Dexie Promise，否则 useLiveQuery 订阅丢失（D2） */
   export function getScopeRows(bankId: string): Promise<BankScopeRows> {
     return db.progress.where('bankId').equals(bankId).toArray().then((progress) =>
       db.attempts.where('bankId').equals(bankId).toArray().then((attempts) =>
         db.sessions.where('bankId').equals(bankId).toArray().then((sessions) => ({ progress, attempts, sessions }))));
   }
   ```
2. `src/core/redo.ts`：删 `loadBankRows`；`countScopeRecords` 改写为同步返回 promise 链（**去 `async`/`await`/`dbReady`/`try`**）：
   ```ts
   export function countScopeRecords(bankId: string, keys: QKey[]): Promise<number> {
     if (!bankId || !Array.isArray(keys) || keys.length === 0) return Promise.resolve(0);
     return getScopeRows(bankId).then((rows) => collectRecordedKeys(rows, new Set(keys)).size).catch(() => 0);
   }
   ```
   `redoScopeProgress` 仍 `await dbReady()`（点击回调用，不在 liveQuery 内），事务内改调 `await getScopeRows(bankId)`。
3. `PracticeSetupPage` **不改调用**：`useLiveQuery(() => countScopeRecords(bankId, redoKeys), [bankId, redoKeys])`（L268–271）修复后自然重新订阅 → 重做写完 `progress/attempts` → liveQuery 重发 → `redoRecorded = 0` → `redoDisabled = true`（`disabled:opacity-35`）。「同页即时置灰」不依赖任何本地 setState。

**验证**：单测 §6-E 的 liveQuery 用例 + E2E `qa_22_redo_grey.cjs`（§7）。**不改变**可用性口径（仍走 A7 的真实答题痕迹），也不改清理语义。

## 5. 重做可用性收紧（A7）

- `collectRecordedKeys` 删除 ③ 会话分支，参数类型收窄为 `{ progress: ProgressRow[]; attempts: Attempt[] }`（结构化兼容，传整份 `BankScopeRows` 仍可）；JSDoc 注明「会话仅用于清理，不参与可用性判定（v1.4 PRD §2.5.4）」。
- `redoScopeProgress` 保持：`recorded===0` → 全零提前返回、**不删任何会话**；`recorded>0` → 删/重置 progress、删 attempts、删交集非 exam 会话（**含无作答的背题会话**，v1.3 语义不变）、事务外 `rebuildDaily()`。
- 后果（符合 PRD）：「仅背题浏览/仅进入未作答」→ `countScopeRecords = 0` → 按钮置灰（验收 9）；一旦作答 1 题 → 可点。*副作用*：若某范围只有「会话 answers 已判定但 attempts/progress 被外部清掉」的异常数据（备份/手工）→ 按钮置灰但会话不会被删（可经重做其它范围或删除数据清理），属可接受边界，写进 QA 说明。

## 6. 单元测清单（含会被新口径打破的既有断言）

**A. 新增 `src/core/__tests__/shared.test.ts`**
1. `isSharedMode`：6 项 true；`wrong/fav/exam` false。
2. `normalizeSharedFilter`：去重+排序；丢弃 `source/includeMastered/shuffle`；空对象 → `{}`。
3. `scopeSignature`：6 个 G 模式同 filter → 全等；`shuffle:true` 不影响 G 签名；`chapters` 顺序无关；`chapters` 不同 / `types` 不同 / bankId 不同 → 不等；`wrong`/`fav`（含 source、shuffle 各态）彼此不等且与 G 不等；混合会话（`mode:'quick', filter:{source:'wrong'}`）≠ G 签名（A1）；exam 稳定/不同 count 不同。
4. `isSharedResumable` / `resolveResumeShared`：命中同 key；`status!=='active'` 排除；`mode==='exam'/'wrong'/'fav'` 排除；`filter.source` 排除；`items:[]` 排除；旧签名会话（`signature:'legacy-xxx'`）命中；多条同 key → 取 `updatedAt` 最新且其余仍在表内。
5. `createOrResumeSession`（fake-indexeddb）：seq→quick 复用同 id / items 不变 / mode='quick' / signature 归一 / attempts·progress·daily 计数为 0；seq→random 复用且 items 完全一致（不洗牌）；types 不同 → 新会话；chapters 空 vs 有 → 不同 key；命中且 mode 相同 + 签名已最新 → `updatedAt` 不变（A3）；旧签名命中 → signature 迁移、`updatedAt` 增大；finished 不复用（新 id、index=0）；wrong/fav 各自独立且不复用 G；`forceNew` 仍新建。

**B. 修改 `src/core/__tests__/scope.test.ts`**
- L166–176 用例：`expect(a).not.toBe(scopeSignature('b','random',…))` → **`toBe`**（G 共享）；保留 `bankId` 与 exam 断言；建议补 `expect(a).not.toBe(scopeSignature('b','wrong',{ source:'wrong' }))`。
- L197–210 用例「recite/quick 与 seq 互不相同」→ **重写**为「G 组 6 模式共享签名；wrong/fav/exam 独立」：`seq===random===recite===quick===chapter===type`（同 filter）；`quick+{chapters:['x']}` ≠ `quick+{chapters:['y']}`；`seq` ≠ `wrong`；`wrong`（含 shuffle）≠ `wrong`（无 shuffle）。

**C. 修改 `src/core/__tests__/sessionMode.test.ts`**
- L88–115：`expect(next.signature).not.toBe(base.signature)` → **`toBe(base.signature)`**（G 归一后签名与 mode 无关）；用例改名。其余（`filter` 未被改、items 不变）保持。
- 新增：造 `signature:'legacy-hash'` 的 `seq` 会话 → `setSessionMode(id,'seq')` 后 `signature === scopeSignature(b1,'seq',filter)`、`updatedAt` 变大、`mode` 不变（覆盖 A3 早退条件）。
- L117–126 幂等用例、exam 抛错、会话不存在 三条**不用改**。

**D. 修改 `src/core/__tests__/dbFlow.test.ts`**
- L422–429：`quick.id !== s.id` → **`quick.id === s.id`**、`quick.mode === 'quick'`（G 共享）；同步把 L389 `createOrResumeSession('b1','seq',{})` 之后补 `expect(seq.mode).toBe('seq')`（该调用现在复用 recite 会话并写回 mode）。
- 其余 `createOrResumeSession` 调用（L191/197/200/203/206/216/234/254）不受影响。

**E. 修改 `src/core/__tests__/redo.test.ts`**
- L123–134 `collectRecordedKeys`：期望 `['k2','k3','k5']` → **`['k2','k3']`**（k5 只来自会话 answers → 不再计）；用例改名。L145–159（全 0）不变；L158/162 可去掉 `sessions: []`。
- L398–410「会话 answers 已判定 → 计入 count」→ **反转**：`countScopeRecords === 0`、`redoScopeProgress` 返回 `recorded:0, sessionsDeleted:0`、会话仍在；改名并注明 PRD §2.5.4。
- L411–428（attempts 有记录 + 无作答背题会话被整条删）**保持不变**（清理语义不变）。
- 新增 D2 用例（用 `dexie` 的 `liveQuery`）：
  ```ts
  it('D2: liveQuery 订阅 countScopeRecords 在写入后重新求值', async () => {
    // seedBank + db.attempts.put(att(1,'b1::1','b1',1))
    const seen: number[] = [];
    const sub = liveQuery(() => countScopeRecords('b1', S)).subscribe({ next: (v) => seen.push(v) });
    await waitFor(() => seen.length >= 1);            // 轮询 setTimeout 10ms，上限 1500ms
    expect(seen[seen.length - 1]).toBe(1);
    await redoScopeProgress('b1', S);
    await waitFor(() => seen[seen.length - 1] === 0);
    sub.unsubscribe();
  });
  ```
  若 node 环境 `liveQuery` 不稳定 → 降级为 `expect(countScopeRecords.toString()).not.toMatch(/dbReady|async/)` 的源码守卫 + 由 `qa_22_redo_grey.cjs` 兜底（两者至少保留其一，E2E 必做）。

**F. 新增 `src/core/__tests__/sheetView.test.ts`**：`countWrong`（答对排除、`correct===null` 排除、未答排除、自评错计入、`recite` 历史错题计入）；`sheetRows`（关闭返回全量且 index 连续；开启只返回错题且 index 为**原始**下标；顺序不变；空数组/0 错题）。

**G. `models.test.ts`**（可选）：`expect(MODE_DESC.random).toContain('重做')`；既有断言不受影响。
**H. 不受影响**：`version.test.ts`、`autobackup.test.ts`、`backup.test.ts`、`stats.test.ts`、`chapters.test.ts`、`exam.test.ts`、`answer.test.ts`、`importer/exporter/sorter/richText`。

## 7. E2E 要点（交 QA；工程师不写 e2e）

**`e2e/qa_20_shared_progress.cjs`**（验收 1–8/10/11/12）：① seq 做 3 题（index=3）→ 存 `items` 快照与 sid → 去设置页选快刷（`?mode=quick` 或模式 Sheet）→ 断言「继续上次：第 4 / N 题」→ 点「继续练习」→ hash 为同一 sid、`sessions` 该行 `mode='quick'`、`items` 与快照全等、`index=3`、答题卡 `已答 3`、第 4 题点一次即判分；② `?mode=random` → 同 sid、`items` 前 10 key 顺序不变、`mode='random'`；③ `?mode=recite` → 同 sid、出现 `正确答案：`、点「下一题」×2 → DB `index` 前进、`answers` 键数不变 → `?mode=seq` → 从新 index 继续、历史已答仍在；④ `?type=A1` 做 2 题 → `?type=A1&mode=quick` 继续上次=第 3；`?type=A2` → 无「继续上次」、按钮 `开始练习`、进入 index=0；⑤ `?mode=chapter&chapter=<呼吸系统疾病>` 做 1 题 → `?chapter=<同>&mode=seq` 同 sid；`?mode=seq`（无筛选）不共享；⑥ 错题/收藏/模拟考：各自 sid ≠ G sid，互不复用；⑦ 把 G 会话做完（末题「完成练习」）→ 设置页无「继续上次」、按钮 `开始练习`；进新会话 index=0、answers 空、首页已做数保留；⑧ 重做该范围 → 旧 sid 从 `sessions` 消失 → 再进 `random` 为新 sid（勿断言顺序变化，避免随机 flaky）；⑨ `page.evaluate` 直插两条旧签名 active 会话（同 key，`updatedAt` 不同）→ 刷新设置页 → 命中最新那条 sid，DB 该行 `signature` 已为归一值、`mode` 为本次所选，另一条仍在；⑩ 首页「继续练习」指向最新 active；⑪ 跑 `qa_17` 回归，并在自动备份恢复后再验一次 `?mode=quick` 复用（旧签名不阻塞）。

**`e2e/qa_21_wrong_filter.cjs`**（验收 13–20）：① 5 题会话（2 错 3 对）→ 开答题卡：`[data-filter="wrong"]` 存在、文案 `只看错题`、右侧 `错题 2 题 · 共 5 题`；断言纵向位置：统计行 y < 该行 y < 宫格 y，且 `[data-mode]` 行 y < 该行 y（不同行）；`scrollWidth <= clientWidth+1`（不换行）；② 点 chip → `aria-pressed="true"`，宫格按钮文本为 `['2','5']` 形态的原始序号且 class 含 `red`；再点 → 5 个且无红；③ 开关前后统计行 innerText 完全一致（`已答 5 / 正确 3 / 错误 2 / 未做 0`）；切 recite 后统计行为 `共 5 题 · 背题模式不计入统计`；④ 全对/未作答会话 → 开 chip → `本次练习暂无错题`，chip 可点回；⑤ 筛选开启点题号 → Sheet 关闭 + 顶栏 `第 5 / 5 题`，`下一题` 按全量走；⑥ 状态保留：关→开答题卡仍 true；切题后仍 true；三段控件切模式后重开仍 true；返回题库再进答题页开答题卡 → `aria-pressed="false"`；`page.reload()` 后同样 false；⑦ 模拟考：答题卡无 `[data-filter="wrong"]`、无 `错题 M 题`；交卷后成绩页回归；⑧ chip 操作前后 `idbCount` 四表（progress/attempts/daily/sessions）不变、无 Toast。

**`e2e/qa_22_redo_grey.cjs`**（D2，快）：① 某范围作答 1 题 → 设置页按钮 `enabled`；② 点重做 → 确认 → 等 Toast → **不刷新**，`sleep 800` → `[aria-label="重做（清空答题记录）"]` `disabled === true` 且 computed `opacity < 0.5`；`click({force:true})` 后 `[role="dialog"]` 数为 0；③ 再作答 1 题返回 → 按钮恢复 `enabled`（双向）；④ 截图 `docs/shots/v1.4-d2-*.png`。

**回归清单**：`qa_14`/`qa_15`（**需复核**其中「背题/快刷与顺序各自独立会话」类断言，v1.4 已改为共享）；`qa_16`（不变）；`qa_17`（不变）；`qa_18`（重做清理不变，**D2 后同页置灰断言应直接通过**；若原用例含「仅背题浏览即可重做」需按 §5 更新）；`qa_19`（**需复核**「切模式后 `signature` 变化」类断言 → 现应为**不变**；`mode`/Toast/继续上次断言不变）。
**测试顺序**：`npx tsc --noEmit` → `npm run test` → `npm run build` → **重启** `vite preview --port 4173`（dist 哈希变化）→ `qa_22` → `qa_20` → `qa_21` → `qa_14/15/17/18/19` 回归。

## 8. 风险与边界

1. **签名语义分裂**：G 归一后 `sessions.signature` 与 `mode` 解耦（`mode='quick'` 但签名是共享值）。**任何按 `signature` 等值分组/复用的代码必须走 `resolveResumeShared`**；全仓仅 `resolveResume`（wrong/fav/exam）与测试用到等值 → 已核。
2. **v1.3 混合会话**（`mode` 已切为 G 但 `filter.source='wrong'|'fav'`）：A1 让其保持非共享签名、`isSharedResumable` 显式排除 → 既不污染共享进度也不被误复用；只能从「最近练习记录」进入（现状一致）。**QA 不要断言这类会话出现在「继续上次」**。
3. **复用写库频率**（A3）：同 mode 且签名已最新时不写 → 升级后用户若从不进入旧会话，旧签名长期存在（无害，语义匹配不依赖它）。
4. **随机不重洗**（PRD 风险 4）：最反直觉；`MODE_DESC.random` 文案已在设置页两处（范围统计 L644、模式弹层 L873）展示，文案较长会换行（容器 `text-[12px]` 允许换行，无截断）。本次不做「重新洗牌」按钮（P2）。
5. **`已做/未做` 与答题卡不一致**（PRD 风险 6）：跨模式作答/背题只推 index → `已做 10` 但答题卡 8 条已答，属预期；**不要**在本次改 `progress` 口径。
6. **重做 + 共享会话**：重做会删掉交集的所有 G 会话（含共享中的那一条）→ 再进入即新建（`random` 重新洗牌，验收 8）；`recorded` 判定只认 attempts/progress（A7）→ 「仅背题浏览」范围按钮置灰（验收 9）。
7. **D2 类回归风险**：规则是「查询必须**同步发起**（或首个 await 是 Dexie promise），一旦在查询之前 await 了原生 promise（`dbReady`/`setTimeout`/`fetch`）PSD 订阅即丢」。现有 `repo.getBank`/`getProgressRow` 虽是 `async function` 但体内直接 `return db.x.get(...)`（无前置 await）→ 安全；**禁止**给它们和 `getScopeRows` 加 `dbReady`。已加 PSD 约束 JSDoc + 单测 + E2E 三层守卫。
8. **多标签**：liveQuery 自动刷新，不做跨标签锁（沿用 v1.3 口径）；`onlyWrong` 是页面内存态，多标签互不影响。
9. **`recite` + 只看错题**：共享会话带有历史错题时开启筛选会看到红题（PRD 风险 8，属设计选择）；当前题若是答对的题则宫格无高亮（正常）。
10. **`onlyWrong` 与切模式**：切到 `recite` 后 `goTo`/`handleSwitchMode` 均不清 `onlyWrong`（验收 18）；离开答题页（返回/完成/刷新/换 sessionId）才重置。
11. **不改**：表结构、`BACKUP_TABLES`、`autoBackups`、`APP_VERSION`、`SEED_VERSION`、`android/`、`e2e/`、`vite.config.ts`。

## 9. 实施顺序（Engineer；每步自测命令）

| 步 | 内容 | 文件 | 校验 |
|---|---|---|---|
| S1 | `SHARED_MODES` + `MODE_DESC.random` 文案 | `types/models.ts` | `npx tsc --noEmit` |
| S2 | `isSharedMode` / `normalizeSharedFilter` / `scopeSignature` 归一（A1） | `core/scope.ts` | `npx tsc --noEmit`（此时测试会红，属预期） |
| S3 | `resolveResumeShared` / `isSharedResumable` / `createOrResumeSession` 命中分支 / `setSessionMode` 早退（A2/A3） | `core/session.ts` | — |
| S4 | `getScopeRows`（PSD 安全）+ `redo.ts` 三处改动（A7/A9） | `db/repo.ts`、`core/redo.ts` | — |
| S5 | `PracticeSetupPage`：`resumable` 语义匹配 + 「继续上次」走 `handleStart`（A2/A4） | `pages/PracticeSetupPage.tsx` | — |
| S6 | `core/sheetView.ts` + `AnswerSheet` 筛选行/宫格/着色/空态（A5/A8） | `core/sheetView.ts`、`components/AnswerSheet.tsx` | — |
| S7 | `QuizPage`：`onlyWrong` state + 加载 effect 重置 + 传 props（A6） | `pages/QuizPage.tsx` | `npx tsc --noEmit` |
| S8 | 测试：改 `scope/sessionMode/dbFlow/redo` + 新增 `shared/sheetView`（§6） | `core/__tests__/*` | `npm run test`（全绿） |
| S9 | 构建 + 重启 preview | — | `npm run build`；重启 `vite preview --port 4173` |
| S10 | 交 QA：`qa_22` → `qa_20` → `qa_21` → 回归 `qa_14/15/17/18/19` | （QA 负责） | QA 报告 |

**交 QA 清单**：① 共享 key = `bankId + chapters 集合 + types 集合`（不含 mode/source/shuffle）；② `wrong/fav/exam` 与 v1.3 完全一致（签名仍含 mode/source/exam）；③ 「混合会话」不参与共享（§8.2）；④ 重做可用性只看 attempts/progress（§5），清理语义不变；⑤ D2 断言见 `qa_22`（同页 800ms 内 `disabled` + `opacity<0.5`）；⑥ 已知非缺陷：随机不重洗（§8.4）、`已做≠答题卡已答`（§8.5）、`recite` 下只看错题可见红题（§8.9）、`qa_19` 中「切模式签名变化」断言需改为不变。
