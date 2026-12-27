# PRD v1.2（增量）：打开/退出自动本地备份进度

- 版本：v1.2 增量 | 日期：2026-12-21 | 产品：许清楚 | 状态：待评审
- 范围：仅本次变更；其余见 `docs/PRD.md` 与 `docs/PRD-v1.1-背题快刷与章节优先.md`。项目根 `E:/AI Work platform/考试宝导出/medexam`
- 一句话：每次**打开**与**退出/切后台**时，自动把**学习进度快照**存到本机（IndexedDB，最近 5 份）+ Android 额外落一份本地文件；「我的」页可查看并一键回滚。纯本地、无云端、无弹窗、不阻塞界面。

## 1. 目标

| 目标 | 衡量 |
|---|---|
| 误操作/崩溃后能回滚近 5 次进出之间的学习进度 | 从自动备份恢复后，错题/收藏/答题记录/统计与所选快照一致，题库题目不变 |
| 成本可控：不重复存题库 | 快照不含 banks/questions，单份体积与 attempts 条数同阶（正常 < 1MB） |
| 无侵入 | 触发全异步、失败静默；Web 无下载、无分享弹窗；界面零阻塞 |

非目标：不做跨设备同步、不做云备份、不改现有「备份学习数据 / 恢复学习数据」（完整备份，含题库）格式与行为。

## 2. 快照数据契约

```jsonc
{
  "format": "medexam-autobackup", "version": 1,
  "createdAt": "2026-12-21T06:32:10.000Z",   // ISO 字符串
  "trigger": "open" | "exit" | "restore",
  "data": {
    "progress": [], "attempts": [], "sessions": [], "daily": [],
    "settings": { /* = kv['settings'] 原样：activeBankId/fontSize/autoNext/autoShowExplain/wrongBankFilter */ }
  }
}
```
- **不含** `banks`、`questions`（题库/题目永不进快照）。
- kv 只取 `settings` 一个键；`seededVersion`、`seededBanks` 及任何自动备份自身索引**不写入、不恢复**。
- 元信息同时记录 `counts`（progress/attempts/sessions/daily 各条数），供列表显示"做题记录 N 条"，避免列表页解析大 payload。

## 3. 存储

- **Dexie 新增表**：`autoBackups`（主键 `++id`，索引 `createdAt, trigger`）。**数据库版本由 `version(1)` 升到 `version(2)`**（当前 `db.ts` 是 version 1，不是 10；旧表 stores 字符串须逐字照搬）。
- 行字段：`{ id?, createdAt:number, trigger, payload, size:number, counts:{progress,attempts,sessions,daily} }`（payload 存对象或 JSON 串由架构师定，需可独立读取与恢复）。
- **保留最近 5 份**：写入后按 `createdAt DESC, id DESC` 排序，删除第 6 份及更早。
- **Android 原生冗余**：`isNative()` 为真时，把同一份快照 JSON 另写文件（Filesystem，`Directory.Data` 应用私有目录、`autobackups/medexam-autobackup-latest.json` 覆盖写；失败降级 `Directory.Cache`，再失败静默忽略）。**不调 Share、不弹窗**；Web 端不触发任何下载。目录/命名细节由架构师定，但必须：Web 零副作用、原生失败不影响 App 与统计。

## 4. 触发时机

| trigger | 时机 | 约束 |
|---|---|---|
| `open` | 应用启动完成、离开 Splash 进入主界面后（内置题库 seed 结束） | **每次页面加载只写 1 份**（模块级标记防 React StrictMode/重渲染重复）；Splash 期间不写；写入延后到 ready 后的下一帧/空闲回调，不抢占首屏 |
| `exit` | Web：`visibilitychange`→hidden、`pagehide`、`beforeunload`；Android：Capacitor `appStateChange` `isActive=false`（同时也会触发 hidden） | 三个入口调用**同一个**离场备份函数；**同一离场只写 1 份**（首次成功后置位，待 `visible`/`isActive=true` 再复位；另叠 2 秒时间窗兜底） |
| `restore` | 完整备份（手动）恢复成功后追加 1 份 | 恢复事务提交后再写；写失败不影响恢复结果 |

- 全程 `async` 写、不 `await` 阻塞 UI；异常**静默**（最多 `console.debug`），配额不足/写失败不重试、不弹错。
- 快照读取用单次只读事务，避免读到半更新状态；写退出快照不修改任何业务数据。
- 去重是"按离场/按加载"级别，不做内容去重：打开后立刻退出就是 2 条（open + exit），符合"每次"语义。

## 5. 「我的」页入口与恢复

1. 「我的 → 数据与备份」新增列表行「**自动备份**」，副文案动态：有数据时 `最近：MM-DD HH:mm（退出或切后台）· 保留 5 份`，无数据时 `暂无自动备份`。
2. 点开底部弹层「**自动备份**」：列出最近 ≤5 份，每项显示 `yyyy-MM-dd HH:mm:ss`、来源标签（`打开应用` / `退出或切后台` / `恢复完整备份后`）、`做题记录 N 条`、大小（KB），右侧「恢复」按钮。空态：「暂无自动备份。每次打开或退出应用时会自动保存一次学习进度。」
3. 点「恢复」→ 二次确认弹窗，标题「恢复自动备份？」，正文：「用该自动备份覆盖当前学习进度，**题库与题目不变**。\n当前答题记录、错题、收藏、学习会话、每日统计与设置将被替换为 2026-12-21 14:32 的进度，操作不可撤销。」按钮：`取消` / `覆盖并恢复`。
4. 恢复语义（**单事务 rw**）：清空并重写 `progress` / `attempts` / `sessions` / `daily`；用快照 `settings` 覆盖 `kv['settings']`；**不动** `banks` / `questions` / `kv.seededVersion` / `kv.seededBanks` / `autoBackups`。
5. 恢复成功后 Toast「已从自动备份恢复」、关闭弹层、页面数据即时反映（列表与统计走既有 `useLiveQuery` 自动刷新；`AppContext` 的 settings 状态同步方式与现有手动恢复保持一致）；**不新增快照条目**（保留原回溯点）。
6. 现有「备份学习数据 / 恢复学习数据」（完整备份）与「恢复内置题库」入口、文案、文件格式全部不变。

## 6. 边界规则

1. **首次安装**：`autoBackups` 为空 → 入口显示「暂无自动备份」，弹层空态；首次 open 触发后自然产生第 1 份。
2. **恢复出厂设置**：`clearAllData()` 必须**一并清空 autoBackups**（现状只清 7 张表，需补 1 张）；重置流程结束（仍停留在 App 内、不 reload 的场景）立即补写 1 份 `trigger='open'` 的空进度快照，并置位"本次加载已写 open"，**不得再写第二份**。
3. **互不覆盖**：完整备份恢复（overwrite）不清 `autoBackups`；自动备份恢复不动题库题目；两者文件/格式互不混用（完整备份 JSON 仍为 `medexam-backup`、7 表、不含 autoBackups）。
4. **背题模式**不写统计 → 快照里天然不含背题记录，口径不变。
5. **多标签/多窗口（Web）**：各标签各自 open/exit，可能产生多份，接受（只保留最新 5 份），不做跨标签协调。
6. **容量**：5 份 × 单份 ≤ 约 1MB 量级，接受；若用户 attempts 极大（>10 万条），仍保证只保留 5 份、写入异步。

## 7. 影响文件（实现方式由架构师/工程师定）

1. `src/db/db.ts`：`version(2)`，新增 `autoBackups` 表（旧 7 表结构字符串不变）。
2. `src/types/models.ts`：`AutoBackupTrigger` / `AutoBackupPayload` / `AutoBackupRow` 类型，常量 `AUTO_BACKUP_LIMIT=5`、`AUTO_BACKUP_FORMAT='medexam-autobackup'`。
3. `src/core/autobackup.ts`（新增，建议）：`buildSnapshot(trigger)` / `writeAutoBackup(trigger)` / `pruneAutoBackups()` / `listAutoBackups()` / `restoreAutoBackup(id)` / 离场与加载去重钩子 / 原生文件冗余写入。
4. `src/App.tsx`（或新建 `src/hooks/useAutoBackup.ts`）：ready 后写 open；注册 `visibilitychange`/`pagehide`/`beforeunload`；原生注册 `appStateChange`（`@capacitor/app` 已在依赖）。
5. `src/core/bankAdmin.ts`：`clearAllData()` 增加 `db.autoBackups.clear()` 并加入事务表列表。
6. `src/pages/SettingsPage.tsx`：恢复出厂成功后补写 open 快照。
7. `src/pages/ProfilePage.tsx`：新增「自动备份」入口行 + 列表弹层 + 恢复确认弹窗（沿用现有 Sheet/Dialog/Toast 风格）。
8. `src/core/backup.ts`：`restoreBackup` 成功后调用 `writeAutoBackup('restore')`（失败静默）；`validateBackup` 不变。

## 8. 验收标准（可勾选，E2E 可观测）

- [ ] 1. 冷启动离开 Splash 后，`autoBackups` 新增且**仅新增 1 条** `trigger='open'`；同一页面刷新同样只新增 1 条（不因 StrictMode/重渲染重复）；Splash 期间无记录。
- [ ] 2. 答 3 题后触发离场（`visibilitychange→hidden` 或 `pagehide`）：新增 1 条 `trigger='exit'`，其 payload 的 `attempts` 含这 3 条、`daily` 今日 attempts=3；同一离场多个事件只产生 1 条。
- [ ] 3. 反复打开/退出 7 次后，表内只保留最新 **5** 条（按 createdAt 降序），更早的已被删除，且最新一条内容为最新进度。
- [ ] 4. 「我的」页出现「自动备份」行，显示最近时间与来源；点开弹层列出 ≤5 份，每项含时间、来源标签、做题记录条数、（大小）；无快照时显示「暂无自动备份」空态。
- [ ] 5. 做新题/删除或标记已掌握某错题后，选较早的一份自动备份「恢复」→ 二次确认文案含"题库与题目不变"→ 确认后：错题/收藏/答题记录/每日统计/settings 回到该快照状态；`banks`/`questions` 条数与内容不变；首页与统计页即时反映恢复后数值。
- [ ] 6. 恢复成功后 `autoBackups` 条数不变（未新增快照）。
- [ ] 7. 手动「备份学习数据」导出 JSON 仍为 `format='medexam-backup'` 且不含 `autoBackups`；用该文件恢复后新增 1 条 `trigger='restore'`，且不删除已有自动备份。
- [ ] 8. 恢复出厂设置后 `autoBackups` 被清空，随后出现且仅出现 1 条 `trigger='open'`（progress/attempts/daily 为空），首页统计为 0，无报错。
- [ ] 9. 全程无浏览器下载、无 Share 弹窗、无错误 Toast、无网络请求；`npx tsc --noEmit` + `npm run build` + `npm run test` 全绿；从旧版本（无该表）升级打开时迁移成功、旧数据不丢。
- [ ] 10. 原生分支：`isNative()` 为真时在应用私有目录生成 `autobackups/medexam-autobackup-latest.json`（可用 `adb` 或 Filesystem 读取验证），内容与最新快照一致；写失败时 App 与统计不受影响；Web 构建下不产生任何文件。

## 9. 与现有实现的冲突点 / 风险

1. **Dexie 版本是 `version(1)`（不是 10）**：本次为 `version(2)`；Dexie 新增版本时 `stores` 必须列出**全部**表且旧表字符串逐字不变，否则会误改索引。升级是自动迁移，无需数据脚本。
2. **`clearAllData()` 目前只清 7 张表**（`src/core/bankAdmin.ts`）：不补 `autoBackups.clear()` 会导致出厂设置后仍残留旧快照（违反 §6.2）。
3. **`beforeunload`/`pagehide` 里的 IndexedDB 异步写入不保证完成**（页面销毁可能丢弃事务）→ 主路径放 `visibilitychange → hidden`（此时事务可提交），`pagehide`/`beforeunload` 只作补充并共用去重；Android 必须再叠加 `appStateChange`。不要设计成"只在 beforeunload 里写"。
4. **React 18 StrictMode 双调用 effect**：open 的"每加载一次"标志必须放模块级（不能放组件 state），否则开发/重挂载会写两份。
5. **settings 状态缓存**：`AppContext` 持有 settings 副本；恢复自动备份改了 `kv.settings` 后需与现有手动恢复一致地刷新（否则"提示恢复成功但字号/当前题库没变"）。
6. **不能复用 `restoreBackup`**（它 overwrite 会清 banks/questions，与"题库与题目不变"冲突）→ 需独立 `restoreAutoBackup`（仅 4 表 + kv.settings）。`restoreBackup` 末尾追加 `writeAutoBackup('restore')` 需在事务提交后、且失败静默。
7. **首屏性能**：open 快照要读 attempts 全表（可能数万条）→ 延后到 ready 之后的下一个空闲帧执行；仍满足"进入主界面后写入"的产品要求。
