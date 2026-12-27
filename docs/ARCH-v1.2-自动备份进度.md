# ARCH v1.2 增量设计：打开/退出自动本地备份进度

- 输入：`docs/PRD-v1.2-自动备份进度.md`。范围：不动 `banks/questions`、不改完整备份格式（仍 `medexam-backup` 7 表）、不新增依赖、无弹窗/无下载/无网络。
- 已核对源码：`db.ts` 确为 `version(1)`+7 表；`bankAdmin.ts:69-84` 只清 7 表；`backup.ts:176-178` 末尾无回调；`SettingsPage.handleReset`(L45-58) 是 `clearAllData → seedBuiltinBanks`，**不 reload**；`main.tsx` 无 `StrictMode`（仍用模块级去重）；settings 由 `useSettings()`=`useLiveQuery(getSettings)` 驱动。

## 1. 文件清单

| 文件 | 改动 | 行数 |
|---|---|---|
| `types/models.ts` +28 | 新增 `AutoBackupTrigger/Payload/Counts/Row`、`AUTO_BACKUP_LIMIT=5`、`AUTO_BACKUP_FORMAT='medexam-autobackup'`、`AUTO_BACKUP_VERSION=1`、`AUTO_BACKUP_TRIGGER_LABEL`（open=打开应用 / exit=退出或切后台 / restore=恢复完整备份后） | — |
| `db/db.ts` +16 | `autoBackups!: Table<AutoBackupRow, number>` + `version(2)` | — |
| `core/autobackup.ts` +190 | **新增**：快照/写入/prune/列表/恢复/生命周期/原生文件 | — |
| `hooks/useAutoBackup.ts` +22 / `App.tsx` +2 | 新增 `useAutoBackupLifecycle(ready)`，`AppBootstrap` 内调用 | — |
| `bankAdmin.ts` +2 / `backup.ts` +2 / `SettingsPage.tsx` +3 | 三处小改（见 §6） | — |
| `pages/ProfilePage.tsx` +90 | 入口行 + Sheet 列表 + 确认 Dialog + handler | — |
| `core/utils.ts` +9 | 新增 `formatDateTimeSec(ts)`（`YYYY-MM-DD HH:mm:ss`） | — |
| `core/__tests__/autobackup.test.ts` +150 | 单测（fake-indexeddb） | — |
| `e2e/qa_17_auto_backup.cjs` +120 | E2E | — |
## 2. `types/models.ts`

```ts
export type AutoBackupTrigger = 'open' | 'exit' | 'restore';
export const AUTO_BACKUP_LIMIT = 5; export const AUTO_BACKUP_FORMAT = 'medexam-autobackup'; export const AUTO_BACKUP_VERSION = 1;
export const AUTO_BACKUP_TRIGGER_LABEL: Record<AutoBackupTrigger, string> = { open: '打开应用', exit: '退出或切后台', restore: '恢复完整备份后' };
export interface AutoBackupCounts { progress: number; attempts: number; sessions: number; daily: number }
export interface AutoBackupPayload { format: 'medexam-autobackup'; version: 1; createdAt: string; trigger: AutoBackupTrigger;
  data: { progress: ProgressRow[]; attempts: Attempt[]; sessions: Session[]; daily: DailyRow[]; settings: Settings } }
export interface AutoBackupRow { id?: number; createdAt: number; trigger: AutoBackupTrigger; payload: AutoBackupPayload;
  size: number; counts: AutoBackupCounts }
```
**决策**：`payload` 存**对象**（Dexie structured clone；恢复免 `JSON.parse`），`createdAt=Date.parse(payload.createdAt)` 供索引/排序/展示，`size=JSON.stringify(payload).length`（KB 展示除以 1024），`counts` 冗余供列表不解析大对象。表最多 5 行，列表全表读后投影元数据即可。`data.settings` 取 `normalizeSettings(kv['settings'] ?? {})`；**不写** `seededVersion`/`seededBanks`。

## 3. `src/db/db.ts`

```ts
autoBackups!: Table<AutoBackupRow, number>;
this.version(2).stores({        // version(1) 原样保留；此处 8 表全列，旧 7 表字符串逐字照搬
  banks:'id, name, subject, builtin, updatedAt',
  questions:'key, bankId, [bankId+order], [bankId+type], [bankId+no], materialId',
  progress:'key, bankId, lastTs',
  attempts:'++id, bankId, key, ts, [bankId+ts], mode',
  sessions:'id, bankId, mode, status, updatedAt',
  daily:'date', kv:'k',
  autoBackups:'++id, createdAt, trigger',
});
```
Dexie 每个 `version()` 必须**列全表**且旧字符串一字不改（否则丢索引）；升级自动迁移、无脚本、旧数据不动。文件头注释「版本 1」→「版本 2（8 表）」。`dbFlow.test.ts:33-44` 的 `clearAll()` 可顺带加 `autoBackups`。

## 4. `src/core/autobackup.ts`（新）

```ts
export interface AutoBackupMeta { id: number; createdAt: number; trigger: AutoBackupTrigger; counts: AutoBackupCounts; size: number }
export async function buildAutoBackupSnapshot(trigger: AutoBackupTrigger, ts?: number): Promise<{ payload: AutoBackupPayload; json: string; counts: AutoBackupCounts }>;
export async function writeAutoBackup(trigger: AutoBackupTrigger): Promise<number | undefined>;  // 串行、失败静默返回 undefined
export async function pruneAutoBackups(): Promise<number>;
export async function listAutoBackups(): Promise<AutoBackupMeta[]>;
export async function restoreAutoBackup(id: number): Promise<Settings>;                          // 失败抛中文 Error
export function initAutoBackupLifecycle(): () => void;
export async function resetAutoBackupAfterFactoryReset(): Promise<void>;
export function resetAutoBackupFlags(): void;                                                    // 测试用
```
1. **只读快照**：`db.transaction('r', db.progress, db.attempts, db.sessions, db.daily, db.kv, ...)` 读 4 表 + `kv.get('settings')`；`settings = normalizeSettings(row?.v ?? {})`；`counts`=各数组长度；`json=JSON.stringify(payload)`；`size=json.length`；`createdAt=new Date(ts ?? Date.now()).toISOString()`。
2. **串行互斥**：模块级 `let chain = Promise.resolve()` + `serial(fn)`（`chain=chain.then(fn, fn)`，吞错）；`writeAutoBackup`/`pruneAutoBackups`/`restoreAutoBackup`/`resetAutoBackupAfterFactoryReset` 全进同一条链；内部 `pruneInner()` 不加锁（写后锁内调用，避免重入死锁）。
3. **写入**：`serial(() => { if (!db.isOpen()) await dbReady(); const s = await build...(trigger); const id = await db.autoBackups.add({createdAt: Date.parse(s.payload.createdAt), trigger, payload: s.payload, size: s.json.length, counts: s.counts}); await pruneInner(); void writeNativeFile(s.json); return id; })`，整体 `try/catch` → `console.debug('[autobackup]', e)` 并返回 `undefined`，**不重试不抛**。
4. **prune**：`orderBy('createdAt').reverse().toArray()` → 显式按 `(createdAt DESC, id DESC)` `sort` → `slice(AUTO_BACKUP_LIMIT)` → `bulkDelete(ids)`，返回删除数。`listAutoBackups()` 同一排序 `slice(0,5)` 后投影 `AutoBackupMeta`（不含 payload）。
5. **恢复**（**不能复用** `restoreBackup`，它会清题库）：校验在事务前——`row` 不存在 → `throw new Error('该自动备份不存在')`；`payload?.format !== AUTO_BACKUP_FORMAT || payload.version !== 1 || !payload.data` → `throw new Error('自动备份数据格式不正确，无法恢复')`（损坏数据零写入）；4 数组 `Array.isArray` 兜底；`serial()` 内 `db.transaction('rw', [db.progress, db.attempts, db.sessions, db.daily, db.kv], ...)`：4 表 `clear()` → `chunk(rows,500)` `bulkPut`（attempts 保留原 `id`）→ `db.kv.put({k:'settings', v: settings})`；**不动** `banks/questions/kv.seededVersion/kv.seededBanks/autoBackups`，不 `recalcAllBankCache`；返回 `settings`；**不写新快照**。
6. **原生冗余文件**：`writeNativeFile(json)` —— `if (!isNative()) return;`（复用 `files.ts:10`，Web 零副作用）→ `Filesystem.writeFile({ path:'autobackups/medexam-autobackup-latest.json', data:json, directory:Directory.Data, encoding:Encoding.UTF8, recursive:true })`，catch 降级 `Directory.Cache`，再 catch 静默。`Encoding` 从 `@capacitor/filesystem` 引入；`recursive:true` 建 `autobackups/`；`Directory.Data` 为应用私有目录**无需权限**；**绝不调 `saveBlobToDevice`/`Share`**（会弹分享面板）。
7. **去重（模块级）**：`let openDone=false, exitDone=false, exitAt=0; const EXIT_WINDOW_MS=2000;`
   `initAutoBackupLifecycle()`：注册 `document visibilitychange`（hidden→`handleExit()`；visible→`resetExitFlag()`）、`window pagehide`、`window beforeunload`（后两者共用 `handleExit`）；`isNative()` 时 `App.addListener('appStateChange', ({isActive}) => isActive ? resetExitFlag() : handleExit())`（照 `useAppBack.ts:19-46` 写法）；然后 `scheduleOpen()`；返回 cleanup（移 3 个 DOM 监听 + `listener.remove()`，**不重置 `openDone`**）。
   `scheduleOpen()`：`if (openDone || exitDone) return; openDone = true;` → `requestIdleCallback(run,{timeout:3000})`，无该 API 则 `setTimeout(run,800)`；`run` 内若 `exitDone` 为真则跳过（避免退出后才冒出 open）。
   `handleExit()`：`if (exitDone) return; if (exitAt && Date.now()-exitAt < EXIT_WINDOW_MS) return; exitDone=true; exitAt=Date.now(); void writeAutoBackup('exit').catch(()=>{})`。`resetExitFlag()`：`exitDone=false; exitAt=0;`。
   语义：每次加载 1 份、每次离场 1 份（open+exit 即 2 份，PRD §4 认可）；`beforeunload`/`pagehide` 仅补充（IDB 可能被销毁丢弃，PRD §9.3 接受），主路径 `visibilitychange→hidden`。

## 5. 生命周期接入（`hooks/useAutoBackup.ts` + `App.tsx`）

```ts
export function useAutoBackupLifecycle(ready: boolean): void {
  useEffect(() => { if (!ready) return undefined; return initAutoBackupLifecycle(); }, [ready]);
}
```
- `App.tsx` `AppBootstrap`（L115-162）：在 `useState`（L119）之后、`if (phase === 'ready') return <AppRoutes/>`（L148）**之前**调用 `useAutoBackupLifecycle(phase === 'ready');`（Hooks 不可条件调用）+ 顶部 import。
- ready = `phase==='ready'`（`dbReady()` + 必要时 `seedBuiltinBanks()` 完成 = 离开 Splash）→ Splash 期间不写；open 再延后到 idle/800ms，不抢首屏。`phase==='error'` 不写；点「重试」时 ready 变 false 会 cleanup，再 ready 重新注册，`openDone` 保持 → 仍只 1 份。

## 6. 三处小改

- `bankAdmin.clearAllData()`（L69-84）：事务数组加 `db.autoBackups`，体内 `await db.autoBackups.clear();`（`db.kv.clear()` 之前）；`clearAllData` 本身**不写**快照。
- `backup.ts restoreBackup()`：`await rebuildDaily();`(L177) 之后、`return counts;` 之前 `void writeAutoBackup('restore').catch(() => undefined);`（事务已提交、不阻塞返回；`validateBackup`/`createBackup` 不变；import 自 `./autobackup`，**无循环依赖**）。
- `SettingsPage.handleReset()`（L45-58）：`await seedBuiltinBanks();` 之后、Toast 之前 `await resetAutoBackupAfterFactoryReset();`（内部 `exitDone=false; exitAt=0; openDone=true;` 再 `serial(writeAutoBackup('open'))`）→ 重置后表中恰 1 条空进度 `open`，且本次加载不会再有第二份。

## 7. `ProfilePage.tsx`

- 数据源：`const autoList = useLiveQuery(() => listAutoBackups(), []) ?? [];`（写完自动刷新，无需手工 state）。
- 「数据与备份」section（L286-314）在「恢复学习数据」后加 `MenuRow`：icon `<Archive size={18}/>`（lucide 已有），`label="自动备份"`，`desc` = `autoList[0] ? \`最近：${formatDateTimeShort(autoList[0].createdAt)}（${AUTO_BACKUP_TRIGGER_LABEL[autoList[0].trigger]}）· 保留 ${AUTO_BACKUP_LIMIT} 份\` : '暂无自动备份'`，`onClick={()=>setAutoOpen(true)}`。
- 状态：`autoOpen`、`autoPending: AutoBackupMeta|null`；`BusyKind` 加 `'autorestore'`。（`formatDateTimeShort` 已有；列表项用新增 `formatDateTimeSec`，因 `formatDate` 只到分钟。）
- Sheet（`title="自动备份"`）：空态「暂无自动备份。每次打开或退出应用时会自动保存一次学习进度。」；有数据时每项：`formatDateTimeSec(createdAt)` + 来源徽标 `AUTO_BACKUP_TRIGGER_LABEL[trigger]` + `做题记录 ${counts.attempts} 条` + `${Math.max(1, Math.round(size/1024))} KB` + 右侧「恢复」按钮 → `setAutoPending(x); setAutoOpen(false);`（先关 Sheet 再弹 Dialog，避免叠层）；底部小字「最多保留最近 5 份，仅含学习进度，不含题库题目」。
- Dialog（`danger`，`title="恢复自动备份？"`，`confirmText="覆盖并恢复"`，`cancelText="取消"`，`loading={busy==='autorestore'}`，busy 时 `onCancel` 忽略）：message 两行 —— `用该自动备份覆盖当前学习进度，题库与题目不变。` / `当前答题记录、错题、收藏、学习会话、每日统计与设置将被替换为 ${formatDate(autoPending.createdAt)} 的进度，操作不可撤销。`
- handler：`handleAutoRestore` → `setBusy('autorestore')` → `await restoreAutoBackup(id)` → `setAutoPending(null)` + `show('已从自动备份恢复','success')`；catch → `show(e.message ?? '恢复失败，数据未被修改','error')`；finally `setBusy(null)`（loading 防重复）。
- **settings 同步结论**：`useSettings()`=`useLiveQuery(() => getSettings())`（`hooks/useSettings.ts:11`）→ 改 `kv['settings']` 后 `settings`、`--q-font-size`（`AppContext.tsx:54-58`）与全部页面自动刷新；现有手动恢复（`ProfilePage.handleConfirmRestore` L142-155）也只 `restoreBackup` + Toast，**不 reload、不 patchSettings**。故自动恢复**无需任何额外同步**，勿加 `location.reload()`。

## 8. 单测与 E2E

**`src/core/__tests__/autobackup.test.ts`**（`import 'fake-indexeddb/auto'`；`beforeEach` 清 8 表 + `resetAutoBackupFlags()`）
1. `buildAutoBackupSnapshot('open')`：`format/version/createdAt(ISO 可 parse)/trigger` 正确、`data` 恰 5 键、`counts` 与行数一致、`JSON.parse(json)` 与 payload 等值、`settings` 与 `kv['settings']` 一致且 `data` 中无 `seededBanks`。
2. `writeAutoBackup` 连写 6 次（`ts` 递增）→ 表内 5 行、最旧被删、`listAutoBackups()` 为 `createdAt DESC, id DESC`（含同 ms 平局按 `id DESC`）。
3. `restoreAutoBackup(id)`：改数据后恢复 → 4 表 + `settings` 回滚；`banks`/`questions` 行数与内容不变；`kv.seededVersion`/`seededBanks` 不变；`autoBackups` 行数不变。`restoreBackup` 后新增 1 条 `trigger='restore'` 且旧条仍在。
4. 损坏 payload（`format:'x'`）→ rejects 且 4 表/`kv` 未变；不存在的 `id` → rejects。
5. 既有 `backup.test.ts`/`dbFlow.test.ts` 全绿（`createBackup/validateBackup` 未改；尾部 fire-and-forget 写不影响 `counts` 断言）。

**`e2e/qa_17_auto_backup.cjs`**（复用 `qa_lib.cjs` 的 persistent profile + `waitReady`；用 `page.evaluate` 直读 IDB `autoBackups`）
- open：`page.reload()` → `waitReady` → `sleep(1500)` → 恰 +1 条 `open`；连续 reload 各 +1（同加载不重复）。
- exit：`evaluate(() => { Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true}); document.dispatchEvent(new Event('visibilitychange')); })` → +1 `exit`；再派发 `pagehide` / 第二次 `visibilitychange` → **不新增**；置回 `visible` 后再 hidden 才 +1。
- 答 3 题后离场 → 该条 `payload.data.attempts` 含 3 条、`daily` 今日 attempts=3；reload×4 后表内 5 行且最新为最新进度。
- UI：「我的」行可见且含最近时间/来源；Sheet ≤5 项含时间/来源/记录数；清表后空态文案正确；点「恢复」→ Dialog 含「题库与题目不变」→ 确认 → Toast「已从自动备份恢复」，错题数/首页统计回滚、`banks/questions` 不变、`autoBackups` 条数不变。
- 完整备份恢复后 +1 条 `restore`；设置页恢复出厂后仅剩 1 条空 `open`；断言 `logs.http`/`logs.console` 空且无 download 事件（无下载/无弹窗）。

## 9. 风险与边界

1. **性能/配额**：读全量 `attempts` 已延后到 idle/800ms；单份 ≈ attempts 条数，仅留 5 份；`add` 抛 `QuotaExceededError` 被吞（console.debug），不重试。**`beforeunload` 的 IDB 不可靠** → 主路径 `visibilitychange→hidden`，`pagehide/beforeunload` 仅补充；Android 由 `appStateChange` 兜底。
2. **并发**：写/删/恢复/重置同一 `serial` 链；恢复在锁内读-写，避免与 exit 快照交错。
3. **StrictMode/重挂载**：标志模块级、cleanup 不重置 `openDone` → 重挂载只注册一次监听、只写 1 份。
4. **DB 升级**：`version(2)` 列全 8 表且旧字符串逐字一致；旧库打开自动建表。
5. **`normalizeSettings` 会保留 `seededVersion` 字段**（`repo.ts:238`）→ 写回的是 `kv['settings']` 行，不影响 `kv['seededVersion']`，不会触发重复 seed。
6. **工厂重置竞态**：`clearAllData` 不在 `serial` 链上，极端并发下可能多留一条旧 exit 快照（可接受）；Web 多标签各自 open/exit，最多 5 份（PRD §6.5 接受）。

## 10. 实现顺序

1. `models.ts` → `db.ts`（version 2）→ `tsc --noEmit`；再 `utils.formatDateTimeSec` → `autobackup.ts`（build/write/prune/list → restore → lifecycle + 原生文件）。
2. `hooks/useAutoBackup.ts` + `App.tsx` 接入 → 手工刷新确认 `autoBackups` 出现 1 条。
3. `bankAdmin.clearAllData` / `backup.restoreBackup` / `SettingsPage.handleReset` → `ProfilePage` UI（行 → Sheet → Dialog → handler）。
4. `autobackup.test.ts` → `npm run test` → `npm run build` → `qa_17_auto_backup.cjs`（含截图）→ 回归 `qa_10/qa_11/qa_12`（ProfilePage/SettingsPage 选择器与截图基线）。
