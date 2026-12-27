# QA-REPORT v1.2 —— 打开/退出自动备份学习进度（E2E 验收 + 回归）

- 验收人：软件 QA 工程师（严过关） | 日期：2026-12-21
- 项目根：`E:/AI Work platform/考试宝导出/medexam`
- 被测构建：预览服务 `http://localhost:4173`（HTTP 200）提供的最新 dist —— `dist/index.html` 引用
  `./assets/index-BcAN6s_R.js` + `./assets/index-BGHHQFkR.css`（JS 构建时间 21:09，**确认非 v1.1 的 index-BV0mF8bU.js**）
- 依据：`docs/PRD-v1.2-自动备份进度.md` §5/§6/§8、`docs/ARCH-v1.2-自动备份进度.md` §7/§8
- 方式：`playwright-core` 驱动系统 Chrome（`C:/Program Files/Google/Chrome/Application/chrome.exe`），headless，390×844 / DPR 2（另 1280×800 桌面 1 张），真实 IndexedDB（`medexam`）读写 + 真实 UI 点击；
  所有 IDB 断言均通过 `page.evaluate` 直读/直写 `autoBackups` 与 `attempts/banks/questions/progress/sessions/daily/kv`，不使用 mock。

## 1. 结论

| 项 | 结果 |
|---|---|
| v1.2 功能验收（`e2e/qa_17_auto_backup.cjs`） | **152 / 152 断言 PASS**（0 失败），连跑 2 次结果一致 |
| 旧库升级迁移（`e2e/qa_17b_migrate.cjs`） | **31 / 31 断言 PASS**（0 失败），连跑 2 次一致 |
| 回归重跑（qa_14 / qa_15 / qa_16 / qa_reg_v11） | **235 / 235 断言 PASS**（70 + 77 + 38 + 50） |
| 阻塞缺陷 | **0** |
| 非阻塞观察项 | 7 条（见 §5；均为设计内行为 / 测试数据与基线口径，非产品缺陷） |
| 全程日志 | `console.error = 0`、`pageerror = 0`、`HTTP ≥ 400 = 0`（功能验收与迁移脚本均如此）；错误 Toast = 0 |
| 静态与单测 | `npx tsc --noEmit` 0 error；`npm run test` 13 文件 / 151 用例全绿（工程师此前已跑，本轮复核一致） |
| 未覆盖 | Android 原生文件分支、真机硬件返回键/真实杀进程、多标签并发、配额不足故障注入、StrictMode 场景、超大 attempts 压测（见 §6） |

**口径澄清**：v1.2 实现与 PRD §3/§4/§5/§8 全部对得上；仅两处属「按设计但需知悉」的行为（刷新会同时写 1 条 exit、5 份已满时完整备份恢复会按上限裁剪最旧 1 条），详见 §5.1 / §5.2。

## 2. 脚本与产物

| 类型 | 路径 | 说明 |
|---|---|---|
| 助手库（新增） | `e2e/qa_17_lib.cjs` | v1.2 专用：IDB 读取（`autoRows/autoPayload/tableCounts/banksSig/progressAgg/attemptsAgg/dailyAgg`）、可见性模拟（`setVisibility/fireExtraExitEvents/backToForeground`）、UI 读取（`menuRow/sheetInfo/dialogText/profileHeader/metricCards`）、Toast/原生弹窗/Share 探针、与 `src/core/utils.ts` 对齐的 `fmtDate*/fmtPct/pct/fmtDur` |
| 功能验收脚本（新增） | `e2e/qa_17_auto_backup.cjs` | 152 断言，覆盖 PRD §8.1–§8.9；约 1 分 25 秒 |
| 迁移验收脚本（新增） | `e2e/qa_17b_migrate.cjs` | 31 断言，v1.1 旧库（DB version 1 / IDB 10）升级迁移 + v1.1 功能冒烟；约 30 秒 |
| 运行日志（证据） | `e2e/.qa-v12-run.log`、`e2e/.qa-v12-migrate.log` | 逐条 PASS/FAIL 与 INFO（Splash 采样、reload 观察、Toast 累计记录、请求类型集合等） |
| 截图（10 张） | `e2e/qa-v12-01-profile-autobackup-row.png` 「我的」页新入口行（含「最近：12-21 21:36（退出或切后台）· 保留 5 份」）<br>`e2e/qa-v12-02-autobackup-sheet.png` 自动备份弹层（5 项：时间/来源/做题记录 4 条 · 98 KB/恢复按钮 + 底部说明）<br>`e2e/qa-v12-03-restore-confirm-dialog.png` 恢复确认弹窗（标题「恢复自动备份？」/「题库与题目不变」/目标时间/取消·覆盖并恢复）<br>`e2e/qa-v12-04-restore-toast.png` 恢复成功 Toast「已从自动备份恢复」<br>`e2e/qa-v12-05-profile-after-restore.png` 恢复后「我的」页（头部统计与字号文案即时回滚）<br>`e2e/qa-v12-06-home-after-restore.png` 恢复后首页 6 指标即时刷新<br>`e2e/qa-v12-07-profile-after-restore-backup.png` 完整备份恢复后「我的」页来源变为「恢复完整备份后」<br>`e2e/qa-v12-08-home-after-factory-reset.png` 恢复出厂后首页 6 指标归零<br>`e2e/qa-v12-09-autobackup-empty-sheet.png` 空态弹层（暂无自动备份 + 空态文案）<br>`e2e/qa-v12-10-desktop-profile-row.png` 1280×800 桌面「我的」页入口行 | 命名 `qa-v12-NN-*.png` |

**环境 / profile 说明**
- 功能验收 profile：`e2e/.qa-v12-run`（独立，不复用旧 profile）。脚本启动时先在同源探针页（`page.route` 返回空白 HTML、**不加载应用代码**）执行 `indexedDB.deleteDatabase('medexam')` + 清 `localStorage/sessionStorage`，以复现「首次安装 / 冷启动」口径；**不删除 profile 目录**（运行环境对批量删除大目录有阈值限制），该步骤不产生任何自动备份写入。
- 迁移 profile：把 v1.1 的旧 profile 只读复制一份。为了在重跑回归（会升级 `.qa-v11-run`）之后仍能复验迁移，本轮额外保留了 v1.1 原始副本 `e2e/.qa-v11-run-v1`（220 文件，DB version 1/IDB 10、无 `autoBackups`），迁移脚本优先读它，其次读 `e2e/.qa-v11-run`；复制体为 `e2e/.qa-v12-migrate`（测完已删除，可随时重生成）。**原始 profile 全程未被打开或修改**（脚本用「文件数 + 大小/mtime 摘要」前后比对断言 AC10-30）。

## 3. PRD §8 逐条映射（v1.2 功能验收 152 断言）

| PRD §8 | 验收点 | 对应断言（全部 PASS） | 关键证据 |
|---|---|---|---|
| 1 | 冷启动离开 Splash 仅 +1 条 `open`；刷新同样只 +1；Splash 期间无记录 | `AC1-1`～`AC1-10`（10） | Splash 采样 10 次（seed 中 9 次，`autoBackups` 表已存在、记录数序列 `[0,0,0,0,0,0,0,0,0]`）；ready 后 2.5s 恰 1 条 `open` 且为空进度；再等 5s 仍 1 条；连续 2 次 reload 每次 `open` 恰 +1（1→2→3），每次加载内不重复；`reload` 时另观察到 1 条 `exit`（见 §5.1） |
| 2 | 答 3 题后离场 +1 条 `exit`，payload 含 3 条 attempts、daily 今日 = 3；同离场多事件只 1 条 | `AC2-0`～`AC2-26`（27） | 快刷 A1 连答 3 题（attempts 3 / progress 3 / daily 今日 3 / sessions 1）→ `visibilityState=hidden` + `visibilitychange` 后新增恰 1 条 `exit`；`data` 恰 5 键、无 `banks/questions/seededVersion/seededBanks/autoBackups`、`data.attempts` 3 条且题键集合与 attempts 表一致、`payload.daily` 今日 3、`counts` 与数组长度一致、`size === JSON.stringify(payload).length` 且 < 1MB、`settings` 为归一化默认值；再派发 `pagehide/beforeunload/visibilitychange` 行集合不变；回前台复位后再次 hidden 再 +1 |
| 3 | 反复打开/退出 7 次后仅保留最新 5 条（createdAt 降序），更早被删，最新内容为最新进度 | `AC3-0`～`AC3-13`（14） | 第 4 题故意答错（attempts 4、daily 4、错题 ≥1）→ 连续 7 次离场每次都恰 +1 条 `exit` → 表内恰 5 条、按 `(createdAt DESC,id DESC)` 严格降序、序列前旧 id 全部不在表内、最新一条 `trigger=exit` 且 `payload.attempts` 为 4 条（末条 ts = DB 最新 attempt ts）、保留的 5 条均为 4 条 attempts（最新进度） |
| 4 | 「我的」页出现「自动备份」行（最近时间 + 来源）；弹层 ≤5 项含时间/来源/做题记录条数/大小；无快照时空态 | `AC4-1`～`AC4-9`（9）、`AC9-1`～`AC9-4`（4） | 入口行副文案逐字等于 `最近：12-21 21:36（退出或切后台）· 保留 5 份` 且匹配正则；所在区块顺序 `导入题库→备份学习数据→恢复学习数据→自动备份→恢复内置题库`；弹层标题「自动备份」，5 项，每项 `YYYY-MM-DD HH:mm:ss` / 来源标签 / `做题记录 4 条` / `98 KB` / 「恢复」按钮（共 5 个），顺序与 DB 倒序一一对应；底部「最多保留最近 5 份，仅含学习进度，不含题库题目」；空表时行副文案=「暂无自动备份」、弹层空态文案逐字命中、无「恢复」按钮（空态由测试在同源页清表构造，SPA 内切页不会补写快照） |
| 5 | 制造差异后选较早一份恢复：确认文案含「题库与题目不变」；确认后错题/收藏/答题/每日统计/settings 回到快照；banks/questions 不变；首页与统计即时反映 | `AC5-0`～`AC5-41`（42） | 差异：第 5 题作答（attempts 5 / daily 5）+ 新收藏（fav 1）+ 字号 2→3（`--q-font-size` 20px）；选列表第 5 项（最旧）恢复：弹窗标题「恢复自动备份？」/正文含「题库与题目不变」+ 目标时间 `2026-12-21 21:36` + 「操作不可撤销」+ 取消/覆盖并恢复 → Toast「已从自动备份恢复」；恢复后 attempts=4、题键集合=快照、progress=4、Σattempts=2…（以快照 payload 计算期望值逐项比对）、错题=快照值、收藏=0（新收藏回滚）、daily 今日=快照值、`settings.fontSize` 3→2 且 **不 reload** 下 `--q-font-size` 即回 18px、我的页头部 4 项数字与「设置」行「当前字号 18px」即时刷新；`banks` 行内容逐字不变、`questions` 条数与校验和（条数/stem 长度和/键校验和）不变、`kv` 键集合与 `seededVersion` 不变；首页今日已答/累计已答/累计正确率、统计页累计已答/累计正确率/错题数/收藏数 = 快照计算值；收藏页即时变「暂无收藏」 |
| 6 | 恢复成功后 `autoBackups` 条数不变（未新增快照） | `AC6-1`（1） | 恢复前后行 id 列表完全相同（`14,13,12,11,10`） |
| 7 | 手动「备份学习数据」仍 `medexam-backup` 且不含 `autoBackups`；用该文件恢复后 +1 条 `restore` 且不删已有自动备份 | `AC7-0`～`AC7-22`（23） | 下载文件名 `medexam-backup-20261221-2137.json`，`format=medexam-backup`/`version=1`，`data` 恰 7 表且全文无 `"autoBackups":`；通过文件选择器上传 + 覆盖确认 → Toast「学习数据已恢复」→ 最新一条 `trigger=restore`（位于最新）、格式/版本正确、`attempts` 条数=完整备份、`counts` 一致；原 5 条保留 4 条、被裁剪的恰是最旧一条（见 §5.2）；题库回写成功；「我的」页行来源变「恢复完整备份后」、弹层首项标签=「恢复完整备份后」 |
| 8 | 恢复出厂后 `autoBackups` 清空且仅出现 1 条空 `open`，首页统计 0，无报错 | `AC8-0`～`AC8-10`（11） | 设置页「恢复出厂设置 → 清空并重置」→ Toast「已恢复出厂设置，并重新写入内置题库」→ 恰 1 条 `open`，`payload.data` 四表空数组、`settings` 默认（fontSize 2 / autoNext false / autoShowExplain true）、`counts` 全 0、`size < 1KB`；DB：attempts/progress/sessions/daily 清空、内置题库重新写入 4 库 / 20713 题；再等 3.2s 仍 1 条（无第 2 条）；首页 6 指标=`0 / — / 0秒 / 0 / — / 0` |
| 9 | 全程无浏览器下载、无 Share 弹窗、无错误 Toast、无网络请求；tsc+build+test 全绿；旧版本升级迁移成功、旧数据不丢 | `AC9-10`～`AC9-18`（15）、`AC10-0`～`AC10-30`（31）、tsc/vitest | 累计 Toast 记录 `["I:已收藏","I:已从自动备份恢复","I:备份已导出：…","I:学习数据已恢复","I:已恢复出厂设置，并重新写入内置题库"]`（无 `E:` 错误项）；原生 alert/confirm/prompt 0 次；`navigator.share` 0 次；下载事件**仅 1 次**（手动导出完整备份），自动备份路径零下载；全部 21 个请求同源 `http://localhost:4173`（`document/script/stylesheet/other/fetch`，`fetch` 仅首启内置题库 JSON），无 WebSocket/EventSource/非 GET；迁移见 §4 |
| 10 | 原生分支私有目录文件（adb/Filesystem 验证）、Web 不产生文件 | **未覆盖**（见 §6），仅确认 Web 端零下载/零 share/零外网 | — |

## 4. 旧库升级迁移（`e2e/qa_17b_migrate.cjs`，31/31 PASS）

迁移前基线在「同源探针页」（不加载应用代码、直接 `indexedDB.open('medexam')` 不带版本号，不会触发升级）读取：

| 断言 | 迁移前 | 迁移后（新构建打开后） |
|---|---|---|
| IDB 版本 / 表 | `version=10`（Dexie `version(1)`×10）、7 表、**无** `autoBackups` | `version=20`（Dexie `version(2)`×10，Dexie 自动迁移）、8 表含 `autoBackups`，其索引恰 `createdAt,trigger` |
| 旧 7 表索引集合 | `banks/name,subject,builtin,updatedAt` 等 | **逐字未变**（AC10-6） |
| 数据 | banks 4 / questions 20713 / progress 14 / attempts 22 / sessions 2 / daily 1 / kv 3 | **全部逐表条数相同**，且内容校验和（questions stem 长度和+键校验和、progress Σattempts/Σcorrect/错题/收藏/键校验和、attempts/sessions/daily 校验和）**完全相同**；`banks` 行（id/name/qcount/updatedAt）逐字相同；`kv` 键集合、`seededVersion`、`settings` 不变 |
| 新快照 | — | 恰 1 条 `trigger=open`，`counts` = 迁移前旧数据条数（attempts 22 / progress 14 / daily 1 / sessions 2），payload 含旧 attempts 明细且无 banks/questions |
| 首页 / 我的页 | — | 正常进入首页（6 指标可见）；「我的」页自动备份行 `最近：…（打开应用）· 保留 5 份` |
| v1.1 功能冒烟 | — | 题库详情仍为 v1.1 布局（完整概览卡含「顺序练习」→ 章节目录 → 题型分类，无已取消的紧凑概览条；章节目录默认折叠仅顶层章节，含「呼吸系统疾病」且不含子章节「支气管哮喘」）；快刷仍可进入作答（attempts +1，旧数据保留）；背题仍直接显示「正确答案」，点选项不写统计 |
| 原件保护 | — | 源 profile 文件数与摘要前后一致（AC10-30）；`console.error/pageerror/HTTP≥400 = 0` |

## 5. 观察项（均非阻塞，不判 FAIL）

**5.1 刷新/整页导航会同时写 1 条 `exit`（设计内，符合 PRD §4）**
`AC1-6 / AC1-8` 的 INFO 显示：每次 `page.reload()` 除新增 1 条 `open` 外，还会新增 1 条 `exit`（`pagehide/beforeunload` 属 PRD §4 的离场入口，且本次导航确实销毁了页面）。因此「刷新」实际产生 `exit + open` 各 1 条；`open` 仍严格每次加载 +1，满足 §8.1 的「只新增 1 条 open」。若产品希望「刷新不产生 exit」，需要在 `beforeunload` 区分 reload 与真正离开——**非本期 PRD 要求**，仅记录。相关：PRD §7 风险 3 已说明 `pagehide/beforeunload` 的异步写入不保证完成，主路径是 `visibilitychange→hidden`；本轮实测 reload 场景下该 exit 事务**确实落库成功**（无丢失、无重复）。

**5.2 5 份已满时，完整备份恢复的 `restore` 快照会按上限裁剪最旧 1 条**
`AC7-13/14/15`：恢复前 5 条 → 恢复后新增 1 条 `restore` → 表内仍 5 条（4 旧 + 1 新），被删的恰是最旧一条。`restoreBackup()` 本身并未清 `autoBackups`（4 条旧快照全部留存），裁剪来自 PRD §3「保留最近 5 份」写后裁剪规则。按 PRD §8.7「不删除已有自动备份」理解为「恢复流程不重置/清空自动备份表」→ 通过。若产品期望恢复时保留 6 条需另行澄清（当前与 ARCH/§3 一致）。

**5.3 `qa_14_recite.cjs` 的 N3「收藏」是 toggle，脚本本身不幂等（非产品缺陷）**
首轮重跑 `qa_14_recite` 得 69/1：`N3-5 仅 progress.favorite 变化` 失败。根因：上一轮 v1.1 运行已把该题置为 `favorite=true`，本轮点击「收藏」变成取消收藏——截图 `e2e/qa-v11-11-recite-fav.png` 中 Toast 明确显示 **「已取消收藏」**（而非「已收藏」）。把测试 profile 的 `progress.favorite` 复位后重跑 **70/70 PASS**。属脚本可重复性（测试数据）问题，未改产品断言。

**5.4 IDB 版本口径**
Dexie `version(1)` → IndexedDB `version=10`；`version(2)` → `20`。迁移脚本据此断言 `10 → 20`（首轮误写 `1→2`，按 IDB 实际口径修正，属测试脚本 bug，已改测试）。

**5.5 冷启动测试数据准备方式**
`.qa-v12-run` 通过同源探针页 `indexedDB.deleteDatabase('medexam')` + 清 storage 复位（本环境对 Node 递归删除大目录有批量阈值限制），不是产品行为；由此冷启动确实走完「Splash → seed 4 库 / 20713 题 → ready」。

**5.6 一次环境瞬态**
清理临时目录后首次启动迁移脚本时 Chrome `launchPersistentContext` 180s 超时（无任何页面行为），同命令重试即通过（31/31）。判为环境瞬态，非产品问题。

**5.7 回归重跑刷新 17 张 `qa-v11-*.png` 基线**
`qa_14/15/16/reg_v11` 全绿（235/235），但重跑覆盖了 48 张 v1.1 截图中的 17 张。差异来源为时间/统计相关（日期时间、今日/累计答题数字、错题/收藏列表内容、题库详情的统计数字等），断言层面 100% 通过，未发现 v1.2 引起的布局或行为变化；未人为修改任何产品断言。

## 6. 未覆盖项

1. **Android 原生分支**（PRD §8.10）：`isNative()` 为真时 `Filesystem.writeFile('autobackups/medexam-autobackup-latest.json', Directory.Data)` 落私有目录、失败降级 `Directory.Cache`、`App.addListener('appStateChange')` 离场——需真机 / adb / Filesystem 读取验证，本轮（浏览器）未覆盖。Web 侧已验证零文件/零下载/零 share；代码走查确认 `writeNativeFile` 首行 `if (!isNative()) return;`。
2. **真实切后台 / 锁屏 / 系统杀进程 / 硬件返回键**：本轮用 `Object.defineProperty(document,'visibilityState',{value:'hidden'})` + 派发 `visibilitychange` 验证离场逻辑路径（与 PRD §8.2 描述一致），未在真机验证系统级事件时序。
3. **多标签/多窗口并发**（PRD §6.5 接受多份快照）：未测。
4. **写入失败/配额不足（QuotaExceeded）/ IndexedDB 不可用**：未注入故障；仅代码走查（`writeAutoBackup` catch → `console.debug`，全程 `console.error=0` 说明正常路径无异常日志）。
5. **React StrictMode 双调用**：`src/main.tsx` 无 StrictMode，模块级 `openDone/exitDone` 保护为代码走查；未在生产构建下构造双挂载场景。
6. **超大 attempts（>10 万条）性能/体积**：未压测（本轮 4 条 attempts 时单份 98 KB，其中 sessions/题目范围等使体积与 attempts 条数同阶的判断需大数据量复核）。
7. **`restoreAutoBackup` 损坏数据校验分支**（`该自动备份不存在` / `自动备份数据格式不正确`）：未通过 UI 注入损坏行测试（代码走查确认校验在写入之前）。
8. **原生备份文件与快照一致性**：同第 1 项。

## 7. 旧脚本选择器兼容性检查（只报告，未改写任何旧脚本）

| 脚本 | 与 ProfilePage / SettingsPage 相关的用法 | 结论 |
|---|---|---|
| `e2e/qa_10_bankadmin.cjs` | `L.go('/profile')` → `waitText(/恢复内置题库/)`；`page.locator('button').filter({hasText:'恢复内置题库'}).first().click()` | **仍匹配且唯一**：v1.2 新增行文案为「自动备份 / 最近：…（来源）· 保留 5 份」，不含「恢复内置题库」子串；行顺序变化不影响 `hasText` 定位 |
| `e2e/qa_11_backup.cjs` | `waitText(/备份学习数据/)`、`waitText(/恢复学习数据/)`；`locator('button').filter({hasText:'备份学习数据'})` / `'恢复学习数据'`；备份 JSON 7 表断言；`idbCount/idbAll` 只数 6 张旧表 | **仍匹配**：新行不含这两个子串；`createBackup()` 仍导出 7 表且不含 `autoBackups`（本轮 `AC7-0`～`AC7-6` 独立验证）；`restoreBackup` 末尾 `writeAutoBackup('restore')` 为异步且不影响返回与 Toast |
| `e2e/qa_12_persist_layout.cjs` | `/profile` → `waitText(/备份学习数据/)`；11 路由 `overflowInfo` 横向溢出检查；`/settings` → `waitText(/字号\|设置/)`；无按钮数量/DOM 顺序硬编码 | **仍匹配**：新行 `MenuRow` 的 label/desc 均 `truncate`，390px 下无横向溢出（本轮 390×844 截图与 `qa-v12-01/10` 可证）；`/settings` 文案未变（「题目字号」「恢复出厂设置」仍在） |
| 共同提示 | 上述脚本用 `L.go()` 整页跳转；v1.2 后每次整页跳转会顺带写 1 条 `exit` + 1 条 `open` 自动快照（沿用 `.qa-run` / `.qa-v11-run` 等旧 profile） | 对它们现有断言无影响（不统计 `autoBackups`），但会让其 profile 产生自动备份行；若后续要求其 profile 保持「无自动备份」需知悉（并非缺陷） |

## 8. 复现指南

```bash
cd "E:/AI Work platform/考试宝导出/medexam"
# 0) 前置：preview 4173 提供最新 dist（dist/index.html → assets/index-BcAN6s_R.js）
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:4173/

# 1) v1.2 功能验收（约 1.5 分钟；会重置 e2e/.qa-v12-run 的同源数据后从冷启动跑完整链路）
node e2e/qa_17_auto_backup.cjs            # 期望：152 passed / 0 failed

# 2) 旧库迁移验收（约 30 秒；需存在 v1.1 旧 profile；只读复制，不改原件）
#    首次需保留一份 v1.1 原始 profile（本轮已保留为 e2e/.qa-v11-run-v1）：
#    cp -r e2e/.qa-v11-run e2e/.qa-v11-run-v1
node e2e/qa_17b_migrate.cjs               # 期望：31 passed / 0 failed（临时目录 e2e/.qa-v12-migrate 可随时删）

# 3) v1.1 核心回归（脚本自带 profile e2e/.qa-v11-run）
node e2e/qa_14_recite.cjs                 # 期望：70 passed / 0 failed
node e2e/qa_15_quick.cjs                  # 期望：77 passed / 0 failed
node e2e/qa_16_bankdetail.cjs             # 期望：38 passed / 0 failed
node e2e/qa_reg_v11_regression.cjs        # 期望：50 passed / 0 failed

# 4) 静态 / 单测复核
npx tsc --noEmit                          # 0 error
npm run test                              # 13 files / 151 tests passed
```

复跑注意：
- `qa_14_recite.cjs` 的 N3「收藏」是 toggle —— 若上一轮已把该题收藏，本轮点击会变成「取消收藏」导致 `N3-5` 失败（Toast 会显示「已取消收藏」）。跑前把测试 profile 的 `progress.favorite` 复位即可（本轮用过的临时脚本已删除；也可直接在页面 `indexedDB` 里把 `progress.favorite` 置 false）。
- `qa_17b_migrate.cjs` 依赖「无 `autoBackups` 表、IDB version 10」的旧 profile；`.qa-v11-run` 若已被回归脚本升级，请用保留的 `e2e/.qa-v11-run-v1`（脚本已优先使用它）。
- 证据日志：`e2e/.qa-v12-run.log`（功能 152 条）、`e2e/.qa-v12-migrate.log`（迁移 31 条）。

## 9. 关键证据摘录

```
INFO Splash 采样 10 次：seed 中 9 次，其中 autoBackups 表已存在 9 次，记录数序列=[0,0,0,0,0,0,0,0,0]
PASS AC1-2 冷启动离开 Splash 后 autoBackups 恰 1 条 (1) / AC1-3 trigger=open
PASS AC1-6/1-8 两次 reload 各新增 open 恰 1 条；INFO reload 期间同时新增 exit 1 条（pagehide/beforeunload，PRD §4）
PASS AC2-15 data.attempts 恰 3 条 / AC2-17 payload.daily 今日 attempts=3 / AC2-23 同离场多事件不再新增
PASS AC3-6 反复 7 次后表内恰 5 条 / AC3-8 旧 id 全被删 / AC3-10 最新一条 attempts=4
PASS AC4-2 最近：12-21 21:36（退出或切后台）· 保留 5 份
PASS AC5-21 恢复后收藏数=快照（新收藏被回滚）(0) / AC5-24 --q-font-size 即时回到 18px / AC5-31 questions 校验和不变
PASS AC6-1 恢复后 autoBackups 行数不变且 id 完全一致 (14,13,12,11,10)
PASS AC7-12 完整备份恢复后新增 1 条 trigger=restore / AC7-14 原 5 条保留 4 条 / AC7-15 被裁剪的恰是最旧一条
PASS AC8-3 恢复出厂后 autoBackups 恰 1 条 open（四表空数组/counts 全 0）/ AC8-9 等待 3s 未出现第 2 条
PASS AC9-13 全程无错误 Toast / AC9-16 下载仅 1 次（手动导出完整备份）/ AC9-17 无外部网络请求
PASS AC10-1 迁移前 IDB version=10 / AC10-4 迁移后 IDB version=20 / AC10-9 旧数据校验和不变 / AC10-30 原件未被修改
===== qa_17_auto_backup SUMMARY: 152 passed / 0 failed =====   console.error=0 pageerror=0 http>=400=0
===== qa_17b_migrate    SUMMARY:  31 passed / 0 failed =====   console.error=0 pageerror=0 http>=400=0
===== qa_14_recite 70/0 | qa_15_quick 77/0 | qa_16_bankdetail 38/0 | qa_reg_v11_regression 50/0 =====
```
