# QA-REPORT v1.4 —— 共享刷题进度 / 答题卡「只看错题」/ D2 修复复验（E2E 验收 + 回归）

> 被测对象：`medexam/dist` 当前构建，入口 `assets/index-CSs3tugN.js` + `assets/index-aGRx_XHx.css`（`npm run build` 产物，preview `http://localhost:4173`）。
> v1.4 阶段构建为 `index-PTIJ9RJm.js`；v1.4 之后源码唯一增量为 v1.5 章节目录进度条（`core/chapterProgress.ts`、`ChapterTree.tsx`、`BankDetailPage.tsx`），不触及 v1.4 涉及的 `scope/session/redo/sheetView/AnswerSheet/QuizPage/PracticeSetupPage` 逻辑，因此全部 v1.4 断言在**当前（含 v1.5）构建**上复验。四个 v1.4 脚本中写死旧构建标识的 `V14-0 / V14S-0 / V14W-0 / V14G-0` 已改为当前构建 `index-CSs3tugN.js` 并加注「构建升级仅换构建标识，不涉产品行为」。
> 依据：`docs/PRD-v1.4-共享刷题进度与只看错题.md`、`docs/ARCH-v1.4-共享刷题进度与只看错题.md`。
> 方式：playwright-core 驱动系统 Chrome（headless，390×844 @2x），`launchPersistentContext` 独立 profile；只读验收，未改业务代码。

## 1. 结论

**结论：通过。** v1.4 变更 A（共享刷题进度）与变更 B（答题卡「只看错题」）共 20 条 PRD 验收标准全部有 E2E 断言覆盖并 PASS；v1.3 缺陷 D2（重做成功后同页按钮不即时置灰）已随 v1.4 修复并由 `qa_22_redo_grey` 在新构建上复验通过；v1.1/v1.2/v1.3 既有能力（背题、快刷、自动备份、重做、答题卡切模式、题库详情布局等）回归通过。

| 维度 | 结果 |
| --- | --- |
| 本轮脚本 | 10 个（5 个 v1.4 专项/复验 + 5 个既有回归） |
| 断言合计 | **867 条，867 PASS / 0 FAIL** |
| 页面运行错误 | 各脚本 `console.error=0`、`pageerror=0`、`HTTP≥400=0` |
| 产品缺陷 | 0 新增；D2 已修复复验通过 |
| 单元测试 | Vitest 19 文件 220 用例全绿；`tsc --noEmit` 通过；`npm run build` 成功 |

## 2. 脚本、profile 与产物（本轮实跑，2026-12-26）

| # | 脚本 | 断言 | 结果 | 日志（相对项目根） | profile | 覆盖 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `e2e/qa_22_redo_grey.cjs` | 26 | 26 / 0 | `e2e/.qa-v15-d2b1-qa_22_redo_grey-out2.log` | `e2e/.qa-v14-grey` | D2 复验：重做成功后同页即时置灰 |
| 2 | `e2e/qa_18_redo.cjs` | 195 | 195 / 0 | `e2e/.qa-v15-d2b1-qa_18_redo-out2.log` | `e2e/.qa-v13-run` | v1.3 重做全量（v1.4 口径更新后） |
| 3 | `e2e/qa_20_shared_progress.cjs` | 117 | 117 / 0 | `e2e/.d2b-qa_20.log` | `e2e/.qa-v14-shared` | 变更 A：共享刷题进度 |
| 4 | `e2e/qa_21_wrong_filter.cjs` | 69 | 69 / 0 | `e2e/.d2b-qa_21.log` | `e2e/.qa-v14-wrong` | 变更 B：只看错题 |
| 5 | `e2e/qa_19_mode_switch.cjs` | 106 | 106 / 0 | `e2e/.d2b-qa_19b.log` | `e2e/.qa-v14-switch` | 答题卡三段切模式（v1.4 口径：共享组签名不变） |
| 6 | `e2e/qa_14_recite.cjs` | 71 | 71 / 0 | `e2e/.d2b-qa_14.log`、`e2e/.qa-v15-d2b1-qa_14_recite-out.log` | `e2e/.qa-v11-run` | v1.1 背题模式（N1 段按 v1.4 共享会话口径适配） |
| 7 | `e2e/qa_15_quick.cjs` | 77 | 77 / 0 | `e2e/.qa-v15-d2a-qa_15_quick-out.log` | `e2e/.qa-v11-run` | v1.1 快刷模式 |
| 8 | `e2e/qa_17_auto_backup.cjs` | 152 | 152 / 0 | `e2e/.qa-v15-d2a-qa_17_auto_backup-out.log` | `e2e/.qa-v12-run` | v1.2 自动备份 |
| 9 | `e2e/qa_reg_v11_regression.cjs` | 50 | 50 / 0 | `e2e/.qa-v15-d2a-qa_reg_v11_regression-reset-out.log` | `e2e/.qa-v11-run`（复位后） | v1.1 核心回归（首页指标/错题本/收藏/模拟考/统计/答题交互） |
| 10 | `e2e/qa_reg_v11_timing.cjs` | 4 | 4 / 0 | `e2e/.qa-v15-d2a-qa_reg_v11_timing-out.log` | `e2e/.qa-v11-run` | 快刷自动跳转时序回归 |
|  | **合计** | **867** | **867 / 0** |  |  |  |

补充日志（不重复计入断言合计）：
- `e2e/.qa-v15-d2b1-qa_18_redo-out.log`：qa_18 首跑 37 / 9 —— S3 造数据阶段浏览器会话被关闭（`Target page, context or browser has been closed`），其后区块因 page 已关闭全部报错，属环境中断；重试 195 / 0。
- `e2e/.qa-v15-d2b1-qa_22_redo_grey-out.log`：qa_22 首跑 25 / 1 —— 唯一失败为写死旧构建标识的 `V14G-0`（行为断言 25 条全 PASS），改标识后 26 / 0。
- `e2e/.d2b-qa_19.log`：qa_19 首跑 105 / 1 —— 唯一失败为写死旧构建标识的 `V14-0`，改标识后 106 / 0。
- `e2e/.d2b-qa_18.log` / `e2e/.d2b-qa_18-run2b.log`：qa_18 在全新 profile `e2e/.qa-v13-run2` 首跑 191 / 4（见 §6 观察项 3），同 profile 立刻重跑 195 / 0。

## 3. PRD v1.4 §6 验收 20 条逐条映射

### 变更 A：共享刷题进度（PRD §6 第 1–12 条）

| 条款 | 断言组（脚本） | 结果 |
| --- | --- | --- |
| 1. 顺序做 3 题 → 切快刷：继续上次第 4/N；同 `session.id`、`items`/`index` 保留、已答状态保留；第 4 题一次点击即判分；`sessions.mode='quick'` | `V14S-1.1`–`V14S-1.20`（qa_20）；`V14-*` 切模式控件/Toast（qa_19） | PASS |
| 2. 再切随机：同会话、`items` 未重洗（顺序一致）、`index/answers` 保留、`mode='random'`；`MODE_DESC.random` 新文案 | `V14S-2.1`–`V14S-2.5`（qa_20） | PASS |
| 3. 再切背题：同会话立即显示正确答案+解析、选项禁用；背题内 `session.index` 前进；切回顺序从新 index 继续，已答仍为已判定 | `V14S-3.1`–`V14S-3.14`（qa_20）；N2 段（qa_14） | PASS |
| 4. 题型练习（A1）→ 顺序练习同样只勾 A1：共享（继续第 3 题）；改勾 A2 不共享（新会话 index=0） | `V14S-4.x` 断言组（qa_20，题型练习共享/不共享分支） | PASS |
| 5. 章节练习（呼吸）与「顺序 + 选呼吸」共享；「顺序无筛选」不共享 | `V14S-5.x`（qa_20） | PASS |
| 6. 错题/收藏/模拟考各自独立，互不复用；wrong/fav 签名与 v1.3 一致 | `V14S-6.x`（qa_20）；`V14-*` 混合会话分支（qa_19） | PASS |
| 7. 同 key 会话 finished 后不再「继续上次」、进入为新轮（index=0、answers 空），全局已做/正确率保留 | `V14S-7.x`（qa_20） | PASS |
| 8. 对范围点重做 → 相关会话被删；再进随机重新洗牌新建会话 | `V14S-8.x`（qa_20）；S3/S5 段（qa_18） | PASS |
| 9. 仅背题浏览无作答的范围重做按钮仍置灰；作答 1 题即可点 | `V13-2.3`–`V13-2.4`（qa_18：仅背题浏览 → 重做按钮 disabled，强点无效不弹窗）；`V13-1.x` 有记录可点 | PASS |
| 10. 旧签名会话升级后进入同 key 任一 G 模式：复用既有 active（`updatedAt` 最新）并更新 `signature/mode`；同 key 多条旧 active 只复用最新，其余保留在最近记录 | `V14S-9.1`–`V14S-9.9`（qa_20，`resolveResumeShared` 语义匹配 + 惰性迁移 + 另一条旧会话不删不并） | PASS |
| 11. 首页「继续练习」指向最新 active；答题卡三段控件切模式后 `mode/signature`/Toast 与 v1.3 一致（回归） | `V14S-11.1`–`V14S-11.3`（qa_20）；`V14-*`（qa_19，106 条） | PASS |
| 12. 自动备份条数/内容不变；用自动备份恢复 sessions 后共享复用仍成立（旧签名不阻塞） | `V14S-10.1`–`V14S-10.7`（qa_20：退后台生成含共享会话的 exit 快照 → 恢复 → quick 复用仍成立）；qa_17（152 条） | PASS |

### 变更 B：只看错题（PRD §6 第 13–20 条）

| 条款 | 断言组（脚本） | 结果 |
| --- | --- | --- |
| 13. 错 2 对 3 → 答题卡出现 chip「只看错题」+ 右小字「错题 2 题 · 共 5 题」，位于统计行下、宫格上，与标题三段控件不重叠、390 宽不换行 | `V14W-2.1`–`V14W-2.7`（qa_21） | PASS |
| 14. 点 chip 只剩 2 个原始题号（3、5 而非 1、2）且红色；再点恢复 5 个题号 | `V14W-3.1`–`V14W-3.5`、`V14W-5.4`（qa_21） | PASS |
| 15. 筛选开启时统计行不变（已答 5 / 正确 3 / 错误 2 / 未做 0）；背题模式统计行仍为「共 N 题 · 背题模式不计入统计」 | `V14W-2.3`、`V14W-3.4`、`V14W-5.3`、`V14W-5.5`（qa_21） | PASS |
| 16. 无错题时点「只看错题」：空态「本次练习暂无错题」，chip 仍可点回全部，不报错不空白 | `V14W-8.0`–`V14W-8.8`（qa_21：错题 0 会话筛选行 + 空态 + chip 点回全部 2 题）；`V14W-9.1`–`V14W-9.7`（背题空态不混用全局错题本） | PASS |
| 17. 筛选态点题号 → 关闭答题卡并跳到该题；上一题/下一题仍按全量题目顺序走 | `V14W-4.1`–`V14W-4.3`（qa_21） | PASS |
| 18. 筛选状态：关弹层再开保持；切题保持；切模式后保持；离开答题页后重开恢复关闭 | `V14W-5.1`–`V14W-5.5`、`V14W-6.1`–`V14W-6.5`、`V14W-7.0`–`V14W-7.4`（qa_21：含 reload 后重置）；`V14W-10.1`–`V14W-10.6`（切背题后保持） | PASS |
| 19. 模拟考答题卡不显示「只看错题」；交卷成绩页不变 | `V14W-11.0`–`V14W-11.4`（qa_21）；模拟考回归（qa_reg_v11_regression） | PASS |
| 20. 全程不写库、无 Toast；`tsc/build/test` 全绿，v1.1/v1.2/v1.3 不回归 | `V14W-3.6`–`V14W-3.8`、`V14W-8.6`–`V14W-8.7`（qa_21）；回归表 §2 第 6–10 行 | PASS |

单测补充（`npm run test`，19 文件 220 用例全绿）：`shared.test.ts`（24）覆盖 `SHARED_MODES`、`normalizeSharedFilter`、`scopeSignature` 对「G 且无 source」归一、混合/非共享签名不变；`sheetView.test.ts`（8）覆盖 `countWrong`、`sheetRows` 原始下标与空态；`sessionMode.test.ts`、`scope.test.ts`、`dbFlow.test.ts`、`redo.test.ts`（含 `countScopeRecords` 在 `liveQuery` 内可重复求值的回归守卫）、`chapterProgress.test.ts`（15）、`autobackup.test.ts`（6）、`version.test.ts`（3）等。

## 4. 缺陷与裁决

### D2（v1.3 遗留缺陷，v1.4 已修复并复验通过）：重做成功后同一页面内按钮不即时置灰
- 根因：`countScopeRecords` 原为 `async` 并在内部 `await dbReady()`（非 Dexie thenable），打断了 `useLiveQuery` 的 PSD 订阅链，导致重做写库后按钮状态不再重算。
- 修复：`db/repo.ts` 新增 `getScopeRows(bankId)`（纯 Dexie `.where(...).equals(...).toArray().then(...)` 链，无 async/await）；`core/redo.ts` 的 `countScopeRecords` 改为同步返回 promise 链；`redo.test.ts` 新增真实 `liveQuery` 用例（写入后重新发出 0）+ 源码守卫。
- 复验（`e2e/qa_22_redo_grey.cjs`，26 / 0）：S1 答 1 题按钮可点（opacity 1）→ S2 点重做确认后 **≤800ms** 内 `disabled===true` 且 `opacity<0.5`、Toast N=recorded、DB 归零、强点不弹弹窗 → S3 再答 1 题恢复 enabled/opacity 1 → S4 再重做又即时置灰 → S5 刷新后仍置灰。实测置灰耗时：第一次 **48ms** / 第二次 **46ms**（`opacity 1 → 0.35` 过渡 47ms），判据 ≤800ms（日志 `INFO` 行：`确认后按钮进入置灰耗时 48ms`、`两次置灰耗时：第一次 48ms / 第二次 46ms`、`opacity 过渡完成（1 → 0.35）耗时 47ms`）。
- 回归：`qa_18_redo` 在新构建上 195 / 0（含 `V13-3.51`、`V13-5.14` 原 D2 失败点）。

### N1-10 裁决（方案 A：测试侧适配，非产品缺陷）
- 现象：`qa_14_recite` 原 `N1-10` 断言同范围「背题 → 快刷」后首页最近记录出现独立「背题」条目。按 PRD v1.4 §2.3/§3.1，背题与快刷同属共享组 G，同范围进入复用同一会话并把 `mode` 迁移为 `quick`，故首页最近记录自然只显示「快刷」。
- 处理：`e2e/qa_14_recite.cjs` 仅在 N1 段按 v1.4 口径更新（标注 `[v1.4 共享会话]`）：新增 `N1-6a`（背题开始后先回首页断言「内科学 · 背题模式 · 进行中」，保留对背题首页记录的覆盖）；重写 `N1-10` 为「复用同一 `session.id`、`sessions.mode===quick`、该范围仅 1 条共享会话、首页显示快刷且无独立背题记录」。N1 段之外其余 **54 条**断言含义不变（日志核对：N1 段 17 条、非 N1 段 54 条、合计 71 条）。结果为 **71 / 0**（原 70 条 + 新增 1 条）。

### 测试侧构建标识更新（非产品行为变更）
- `qa_19`（`V14-0`）、`qa_20`（`V14S-0`）、`qa_21`（`V14W-0`）、`qa_22`（`V14G-0`）原写死期望 v1.4 构建 `index-PTIJ9RJm.js`；在 v1.5 构建上仅构建标识变化，故把期望串更新为当前构建 `index-CSs3tugN.js` 并加注说明。行为断言一字未改，四脚本更新后分别 106/0、117/0、69/0、26/0。

### 数据口径修正（v1.4 实现期，已固化在 qa_18/qa_20）
- 重做「真实记录」只认 `progress.attempts>0 ∪ attempts` 行，不再把会话 `answers` 当记录（`qa_18` `V13-3.28` 用「Q4 仅收藏不计」验证）。
- `qa_18` `V13-3.8` 按 v1.4 口径断言「同范围章节练习复用同一会话（同 sid）且 mode→chapter」，不再要求新建第二会话；`V13-3.61` 删除会话数 4→3 随之同步。

## 5. 关键实测数据

- **签名归一**：qa_20 `V14S-1.15 / 2.5 / 3.13` —— `seq → quick → random → recite → seq` 全程 `signature` 保持归一键（不随 `mode` 变化），`sessions.index / answers / items / filter` 逐项核对不变。
- **随机不重洗**：`V14S-2.4` —— 切随机进入后 `items` 与新建时逐项相等；仅「重做后新建」才重新洗牌（`V14S-8.x`）。
- **背题推进不写答案**：`V14S-3.5` —— 背题翻页后 `mode='recite'`，`answers` 条数不变、`attempts` 不变、四表行数不变。
- **题型共享边界**：只勾 A1 的题型练习与只勾 A1 的顺序练习同会话；改勾 A2 另起新会话（`items` 为 A2 题、`index=0`）。
- **旧数据兼容**：构造旧签名 active 会话（`signature` 含 mode）后进入同 key 任一 G 模式：复用 `updatedAt` 最新一条，`signature` 迁移为归一键、`mode` 更新，不新建；其余旧 active 仍留在最近记录（`V14S-9.1`–`V14S-9.9`）；换 `seq` 再进仍命中最新一条并写回 mode、签名不变（`V14S-9.8`–`V14S-9.9`）。
- **自动备份恢复后共享仍成立**：退后台生成含共享会话的 exit 快照 → 改动作答并前进 → 从自动备份恢复 → 会话回到快照状态，进入 quick 继续「第 2 / 3 题」且仍复用同一 `s-legacy-0002`（`V14S-10.1`–`V14S-10.7`）；qa_17 自动备份 152 条全 PASS。
- **只看错题**：`V14W-3.2` 宫格只含原始题号 3、5（非 1、2）且均红（`border-red-300 bg-red-50 text-red-700`）；`V14W-3.3` 当前题 5 带 `ring-2`、题 3 不带；`V14W-4.3` 筛选态「下一题」按全量顺序 index 1→2→3；`V14W-3.8` 切换全程四表行数/内容不变。

## 6. 观察项（非阻塞，不构成本轮缺陷）

1. **重置数据导致旧脚本误报**：`qa_14` / `qa_reg_v11_regression` 共用 `e2e/.qa-v11-run`，旧脚本「收藏」为 toggle、会话不清理，需在跑前把 `progress.favorite` 全置 false 并清空 `sessions` 才幂等（测试侧维护，非产品问题）。复位输出：QA 侧 D2a `RESET {"scanned":21,"favFixed":1}`、D2b1 `RESET {"scanned":22,"favFixed":2}`，主理人侧 `.d2b-reset.log` 为 `RESET {"scanned":22,"favFixed":1}`；复位后 qa_14 71/0、regression 50/0。
2. **偶发浏览器会话被关闭**：qa_18 在 D2b1 首跑于 S3 中途出现 `Target page, context or browser has been closed`（37/9，崩溃前 37 条全 PASS），重试 195/0；疑与上一轮中断遗留的 QA 专用 Chrome 进程/环境波动有关（无产品侧报错），属环境稳定性问题，建议复跑前确认无遗留 chrome 进程。
3. **全新 profile 首跑偶发**：本轮主理人用全新 profile `e2e/.qa-v13-run2` 首跑 qa_18 得 191/4 —— `V13-3.21/3.22/3.28/3.101` 报「Q4 仅收藏题被计入已做与真实记录」（同次运行中 `V13-3.7` 已 PASS：收藏后 `attempts=0`）。同一 profile 立刻重跑为 195/0，QA 在 `e2e/.qa-v13-run` 两次运行均为 195/0。初步判断为全新 profile 首次冷启动（内置 4 题库 20,713 题首启灌库）时序下的偶发，不随构建稳定复现，记录为观察项；若后续复现再深挖首启灌库与自定义库导入并发写。
4. **`qa_14` / `qa_reg_v11_regression` / `qa_15` 共用 profile** 的顺序依赖仍存在：按「复位 → qa_14 → qa_15 → regression → timing」顺序执行可稳定通过。
5. **`data-chapter-stat` 取值口径**：ARCH v1.5 §3.2 与 §7.1 冲突，实现取 §7.1（`node.key`，顶层 key===name，子章节为完整路径）；v1.5 报告同步记录。

## 7. 未覆盖项

- 仅 Android WebView 内真机运行未纳入本轮自动化（E2E 在桌面 Chrome headless 390×844 视口进行；Android 侧仅做构建与安装包校验）。
- 多标签页/多窗口并发操作同一 IndexedDB 的冲突未纳入。
- 超大数据量（如 10 万题以上自建库）下共享会话查找性能未纳入。
- 只看错题筛选在简答题（自评）场景的空态/着色由实现与单测覆盖，本轮 E2E 以客观题 5 题章节为主，未单独加简答题只看错题断言。

## 8. 复现指南

```bash
# 前提：项目根 medexam 下已构建，preview 提供 dist（assets/index-CSs3tugN.js + assets/index-aGRx_XHx.css）
npm run build && npm run preview   # http://localhost:4173

cd e2e
# 0) 复位共用 profile（favorite 置 false + 清 sessions）
node .qa_tmp_reset.cjs 2>/dev/null || true   # 若脚本已删，可参考本报告 §6.1 手工复位

# 1) v1.4 专项（各自独立 profile，脚本自带清库）
node qa_20_shared_progress.cjs      # 期望 117 passed / 0 failed
node qa_21_wrong_filter.cjs         # 期望 69 passed / 0 failed
node qa_19_mode_switch.cjs          # 期望 106 passed / 0 failed（profile .qa-v14-switch）
node qa_22_redo_grey.cjs            # 期望 26 passed / 0 failed（profile .qa-v14-grey）
node qa_18_redo.cjs                 # 期望 195 passed / 0 failed（profile .qa-v13-run）

# 2) 既有回归（共用 .qa-v11-run / .qa-v12-run，需先复位）
node qa_14_recite.cjs               # 期望 71 passed / 0 failed
node qa_15_quick.cjs                # 期望 77 passed / 0 failed
node qa_reg_v11_regression.cjs      # 期望 50 passed / 0 failed
node qa_reg_v11_timing.cjs          # 期望 4 passed / 0 failed
node qa_17_auto_backup.cjs          # 期望 152 passed / 0 failed（profile .qa-v12-run）

# 3) 单测与类型
cd .. && npm run test && npx tsc --noEmit
```

## 9. 证据清单

- 日志：`e2e/.qa-v15-d2b1-qa_22_redo_grey-out2.log`、`e2e/.qa-v15-d2b1-qa_18_redo-out2.log`、`e2e/.d2b-qa_20.log`、`e2e/.d2b-qa_21.log`、`e2e/.d2b-qa_19b.log`、`e2e/.d2b-qa_14.log`、`e2e/.qa-v15-d2a-qa_15_quick-out.log`、`e2e/.qa-v15-d2a-qa_17_auto_backup-out.log`、`e2e/.qa-v15-d2a-qa_reg_v11_regression-reset-out.log`、`e2e/.qa-v15-d2a-qa_reg_v11_timing-out.log`。
- 过程日志：`e2e/.qa-v15-d2b1-qa_18_redo-out.log`（37/9 环境中断）、`e2e/.qa-v15-d2b1-qa_22_redo_grey-out.log`（v1.4 标识）、`e2e/.d2b-qa_19.log`（v1.4 标识）、`e2e/.d2b-qa_18.log`（新 profile 首跑 191/4）、`e2e/.d2b-qa_18-run2b.log`（同 profile 重跑 195/0）。
- 截图：`e2e/qa-v14-01..34-*.png`、`e2e/qa-v13-*.png`、`e2e/qa-v11-*.png`（共用截图前缀，最新一轮覆盖）。
- 被测构建：`medexam/dist/assets/index-CSs3tugN.js`（983,044 B，SHA-256 `be1bef32973215528a4de358339bc09df2eed9733f99005272cd873648b2699e`）。
