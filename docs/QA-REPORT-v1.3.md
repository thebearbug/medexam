# QA-REPORT v1.3 —— 重做（清空答题记录）/ 答题卡切换模式 / 版本号 v1.1（E2E 验收 + 回归 · 基线）

- 验收人：软件 QA 工程师（严过关） | 日期：2026-12-26
- 项目根：`E:/AI Work platform/考试宝导出/medexam`
- 被测构建：预览服务 `http://localhost:4173` 提供的最新 dist —— `dist/index.html` 引用
  `./assets/index-BaMAmV-O.js`（979,812 B，16:45 构建）+ `./assets/index-CdIPZBL0.css`（30,538 B，16:45 构建）
  （页面实际加载脚本经 `script[src]` 读取断言为 `["./assets/index-BaMAmV-O.js"]`；**非**旧构建 `index-Bqxq7maO.js`）
- 依据：`docs/PRD-v1.3-重做与答题卡切换模式与版本号.md` §6（18 条验收）、`docs/ARCH-v1.3-重做与答题卡切换模式与版本号.md` §2/§3/§5/§6/§7
- 口径（主理人裁决）：`recorded` 只认真实答题痕迹（progress `attempts>0` / attempts 行 / 会话 `answers[k].correct === true|false`）；
  Toast N = `recorded`；弹窗正文题数 = 范围题数（`baseScope.length`）；交集非 exam 会话整条删（含无作答背题会话）；
  wrong/fav 切模式保留 `filter.source`（与设置页无 source 会话签名不同属预期 ARCH §7.5）；按钮高度按 PRD 28–32px 断言。
- 方式：`playwright-core` 驱动系统 Chrome（`C:/Program Files/Google/Chrome/Application/chrome.exe`）headless，390×844 / DPR 2，
  真实 IndexedDB（`medexam`，IDB v20）读写 + 真实 UI 点击；无 mock、不改 `src`、不改产品断言。
- 环境瞬态：期间出现过 Chrome 启动超时 / 后台任务被中断，均按重试续跑处理；最终 qa_18、qa_19、全部回归脚本均已完整跑完并落盘日志。

---

## 1. 结论

| 项 | 结果 |
|---|---|
| v1.3 功能验收 A：重做（`e2e/qa_18_redo.cjs`） | **193 passed / 2 failed**（合计 195 断言）——失败 2 条均为缺陷 **D2**：`V13-3.51`、`V13-5.14` |
| v1.3 功能验收 B：答题卡切模式（`e2e/qa_19_mode_switch.cjs`） | **95 passed / 0 failed**（合计 95 断言，一次通过） |
| 回归重跑（v1.2 + v1.1，7 个脚本） | **422 passed / 0 failed**（152 + 31 + 70 + 77 + 38 + 50 + 4） |
| 合计 | **712 断言：710 PASS / 2 FAIL** |
| 阻塞缺陷 | **0**（D1 已修复并复测通过；D2 定为必修、随 v1.4 修复后复验） |
| 全程日志（qa_18 / qa_19） | `console.error = 0`、`pageerror = 0`、`HTTP ≥ 400 = 0` |
| 静态与单测（PRD #18） | `npx tsc --noEmit` 退出码 0（0 error）；`npm run test` 16 文件 / **169 用例全绿**（QA 复核）；`npm run build` 由工程师执行产出上表 dist，QA 未重复构建以免覆盖被测产物 |
| 未覆盖 | Android 原生 / APK 版本号与打包名 / 真机硬件键与切后台 / 多标签并发 / 随机模式切模式 / X 型多选与简答在快刷下的切换细节（见 §8） |

**结论：v1.3 基线：其余通过，待修 D2 后于 v1.4 构建复验。**

---

## 2. 脚本、profile 与产物

| 类型 | 路径 | 说明 |
|---|---|---|
| v1.3 公共助手（新增） | `e2e/qa_18_lib.cjs` | 复用并透传 `qa_17_lib` / `qa_lib`；新增：`resetOriginData`（同源探针页 `deleteDatabase`）、`waitToast`、`dialogText/clickDialogBtn/closeSheet/dialogCount`、`optStates/submitBtn/quizHeader/bottomBtns/clickBottom/openSheet`、`sheetSwitchInfo/summarizeSwitch/sheetNumbers`、`redoBtnInfo/waitRedoState/clickRedo/redoDialog`、`setupInfo`、`sessionsAll/sessionOne/progressRows/attemptRows/dailyRows/questionKeys/questionsByKeys`、`makeRunner`（截图 `qa-v13-<name>.png`） |
| 重做验收（新增） | `e2e/qa_18_redo.cjs` | 195 断言；profile `e2e/.qa-v13-run`（脚本启动时同源探针页删库重置） |
| 切模式验收（新增） | `e2e/qa_19_mode_switch.cjs` | 95 断言；profile `e2e/.qa-v13-switch`（脚本启动时重置） |
| 逐条日志（证据） | `e2e/.qa-v13-run.log`、`e2e/.qa-v13-switch.log` | JSON：`{pass, fail, rows:[{name,pass,detail}]}`（含实测值/DB 快照） |
| D2 复现探针 + 日志（证据） | `e2e/qa_18_probe6.cjs`、`e2e/.qa-v13-d2-probe.log` | 复现 D2：同页重做后按钮不即时置灰；重新挂载后恢复正常 |
| 截图（34 张） | `e2e/qa-v13-01..34-*.png` | 见 §9 |
| 旧脚本（未改） | `qa_lib.cjs`、`qa_reg_v11_lib.cjs`、`qa_14/15/16`、`qa_reg_v11_*`、`qa_17*` | 回归原样复用；旧 v1.0 脚本 `qa_10/11/12` 仅做选择器兼容静态检查（见 §6.4） |

profile 说明：
- `.qa-v13-run` / `.qa-v13-switch` 为 v1.3 独立 profile，互不复用；脚本内用「同源探针页（`page.route` 返回空白 HTML，不加载应用代码）+ `indexedDB.deleteDatabase('medexam')`」重置，避免沙箱批量删目录被拦截。
- `.qa-v11-run` 为 v1.1/v1.2 回归脚本自带 profile（数据来自上一轮 v1.2 回归）；本轮因脚本自身**收藏 toggle / 会话续跑**不幂等，跑前对测试 profile 做了最小数据复位（见 §6.3、§5.3），未改任何产品断言。

---

## 3. PRD §6 验收 18 条逐条映射

| # | 验收点 | 对应断言（以实际编号为准） | 结果 |
|---|---|---|---|
| 1 | 设置页顶栏右上角刷新图标（`aria-label="重做（清空答题记录）"`）；无记录置灰不可点、有记录可点（最终口径：只认真实答题痕迹） | `qa_18`：`V13-1.1`~`V13-1.11`（11）、`V13-2.1`~`V13-2.10`（10）、`V13-3.20`~`V13-3.28`、`V13-6.5/6.9` | PASS（11+10+6） |
| 2 | 点图标弹确认弹窗：标题 `重做（清空答题记录）？`，正文含范围文案/题数/「不可撤销」，按钮 `取消` / `清空并重做`；取消零变化 | `qa_18`：`V13-3.29`~`V13-3.43`、`V13-4.7/4.8/4.20`、`V13-5.4/5.5`、`V13-6.10` | PASS |
| 3 | 确认后 Toast `已清空 N 题的答题记录`（N=recorded）；`已做 0 · 未做 N`；继续上次消失、相关最近记录消失；首页/题库/统计同步下降（刷新一致） | `qa_18`：`V13-3.44`~`V13-3.50`、`V13-3.72`~`V13-3.82`、`V13-3.90`、`V13-4.9/4.13/4.24`、`V13-5.6/5.13/5.15`、`V13-6.11/6.12`；**`V13-3.51`、`V13-5.14` 为 D2 FAIL** | **2 FAIL（D2）**，其余 PASS |
| 4 | 重做后 DB：S 内 progress 删除或仅剩 favorite 重置行；attempts 无 S 内 key；daily 与剩余 attempts 一致；exam 会话仍在且成绩单可打开 | `qa_18`：`V13-3.52`~`V13-3.71`、`V13-3.89`、`V13-4.10`~`4.14`、`V13-5.7`~`5.12`、`V13-6.13` | PASS |
| 5 | 收藏夹/收藏数不变；错题本 S 内错题消失、其它章节错题仍在、统计页错题数下降 | `qa_18`：`V13-3.52`~`3.56`、`V13-3.80`~`3.86`、`V13-4.12/4.23` | PASS |
| 6 | 只选某章节重做：仅该范围被清，范围外不受影响；弹窗范围文案显示章节与题数 | `qa_18`：`V13-4.1`~`V13-4.24`（章节 X = 血液系统疾病/总论 6 题，A1 子集 3 题，背题会话等） | PASS |
| 7 | `autoBackups` 条数前后不变；用重做前快照恢复可带回被清记录（题库题目始终不变） | `qa_18`：`V13-3.69/3.70/3.71`、`V13-3.91b`~`V13-3.102`、`V13-5.11/5.12` | PASS |
| 8 | 旧会话链接 `/#/quiz/<旧 id>` 显示「练习记录不存在」，无控制台报错 | `qa_18`：`V13-3.87`、`V13-3.88`（含无作答背题会话被删后的旧链接） | PASS |
| 9 | 答题卡标题右侧、× 左侧分段控件 `快刷 | 顺序 | 背题`：选中深色胶囊、390 不换行、标题不截断、× 可点、默认选中与模式一致 | `qa_19`：`V13-9.0`~`V13-9.14` | PASS |
| 10 | 模拟考答题卡不显示控件，考试中无任何模式切换入口 | `qa_19`：`V13-10.1`~`V13-10.6` | PASS |
| 11 | 顺序 → 快刷：弹层关 + Toast + 顶栏 `第 x / N 题 · 快刷模式`；单选点选即判分并约 0.6s 自动下一题；DB 只改 `sessions` 行 | `qa_19`：`V13-11.1`~`V13-11.8` | PASS |
| 12 | 快刷 600ms 待跳转时切顺序 → 无幽灵跳转；手动下一题正常 | `qa_19`：`V13-12.0`~`V13-12.6` | PASS |
| 13 | 切背题：立即「正确答案：X」+ 解析、选项禁用、无提交按钮、提示不计统计；既有 attempts/progress 不回滚 | `qa_19`：`V13-13.1`~`V13-13.11`、`V13-15.1` | PASS |
| 14 | 背题 → 顺序：恢复点选 + 提交，新提交 1 条 attempts 统计 +1；历史已判定题仍按原判定显示 | `qa_19`：`V13-14.1`~`V13-14.8` | PASS |
| 15 | 切换本身不写 attempts / 不改 progress / daily（三表行数不变）；重开答题卡统计行随模式切换 | `qa_19`：`V13-11.4`、`V13-13.6/13.7`、`V13-15.6`~`V13-15.10` | PASS |
| 16 | 切模式后以新选模式回设置页 `继续上次：第 x / N 题` 可回同会话；首页「继续练习」同 sid | `qa_19`：`V13-16.5`~`V13-16.9`（附：`V13-17.1`~`17.3` 刷新保持模式） | PASS |
| 17 | 版本号：关于弹窗首行 `版本 v1.1`、菜单行 desc `版本 v1.1`、页脚 `医考智练 v1.1 · 离线刷题 · 数据本地存储`；`package.json 1.1.0`；`build.gradle versionCode 2 / versionName "1.1"`；全局无 `1.0.0` 残留 | `qa_18`：`V13-V1`~`V13-V13`、`V13-1.4` | PASS |
| 18 | `tsc` / `build` / `test` 全绿；旧数据无需迁移、打开数据完整 | 见 §7（tsc 0 error；vitest 16 文件/169 用例全绿；迁移/升级回归 `qa_17b_migrate.cjs` 31/31） | PASS |

---

## 4. 缺陷

### D1（已修复并复测通过）：仅背题浏览 / 仅进入 seq-未作答 → 重做按钮误判「有记录」

- 原现象（旧构建 `index-Bqxq7maO.js`）：背题浏览后按钮 `enabled`（`collectRecordedKeys` 第 ③ 条把会话 `items ∩ S` 全部计入）。
- 修复后（16:45 构建 `index-BaMAmV-O.js`）复测：`V13-2.1`~`V13-2.10` 全部 PASS——
  - 仅背题浏览（`answers` 空）→ 按钮 `disabled` / `opacity 0.35` / 点击无弹窗 / 不删会话（`V13-2.3`~`2.5`）；
  - 仅进入顺序未作答、或只点选未提交（`correct=null`）→ 仍 `disabled`（`V13-2.6`~`2.10`）；
  - 一旦有 ≥1 条真实记录（`recorded=1`，另有 1 条无作答背题会话）→ 可点，确认后 Toast N=recorded=1，且无作答背题会话同样被整条删（`V13-4.18`~`4.22`）；
  - `recorded=0` 直接返回：不删任何表（`V13-5.x`、`V13-6.x` 均验证）。
- 截图：`qa-v13-01-redo-disabled-empty.png`、`qa-v13-02-redo-disabled-after-recite.png`。

### D2（必修，随 v1.4 同批修复后复验）：重做成功后同一页面内「重做」按钮不即时置灰

- 影响断言：**`V13-3.51` 重做后已无记录 → 按钮再次 disabled**（实测 `disabled=false`）、**`V13-5.14` 全库重做后重做按钮 disabled**（实测 `disabled=false`）。
- 根因（定位）：`PracticeSetupPage.tsx` 中 `redoRecorded = useLiveQuery(() => countScopeRecords(bankId, redoKeys))`。重做事务删除 `progress/attempts/sessions` 后，`redoKeys` 未变，Dexie `useLiveQuery` 未把 `countScopeRecords` 所依赖的表变更纳入重算（依赖追踪只覆盖 `redoKeys`/`bankId` 稳定值或依赖闭包未触发），导致同页 `redoRecorded` 保持旧值 > 0 → 按钮 `disabled=false` / `opacity=1`。
- 复现证据（`e2e/qa_18_probe6.cjs` → `e2e/.qa-v13-d2-probe.log`，被测 `index-BaMAmV-O.js`）：
  ```
  setup before {"d":1,"u":1}
  btn before false 1
  toast 已清空 1 题的答题记录
  t+0 disabled=false opacity=1 done=0 undone=2
  t+300 disabled=false opacity=1 done=0 undone=2
  t+800 disabled=false opacity=1 done=0 undone=2
  t+1500 disabled=false opacity=1 done=0 undone=2
  t+3000 disabled=false opacity=1 done=0 undone=2
  t+6000 disabled=false opacity=1 done=0 undone=2
  clickAgain {"ok":true} dlgCount 1
  remount disabled= true opacity= 0.35
  logs {"c":[],"p":[]}
  ```
  → 重做 6 秒内按钮始终 `disabled=false / opacity=1`（数据本身已正确归零：`done=0 undone=2`）；期间再点仍弹确认框；**重新进入页面（remount）后恢复 `disabled=true / opacity=0.35`**；控制台无报错。
- 次生行为（已核对）：期间再点 → 仍弹确认框 → 确认后走 `recorded===0` 早退 → 不删任何表 → Toast 应为「当前范围暂无答题记录」（不报错、数据不动）。
- 处置（主理人裁决）：判定为需修复缺陷，不单独出构建，随 v1.4 同批修复；本报告中 `V13-3.51` / `V13-5.14` 如实记为 FAIL。**v1.4 构建出来后将复跑 `qa_18_redo.cjs` 全量（2 条应转 PASS）**。

---

## 5. 关键实测数据与观察项

### 5.1 重做（qa_18：193 PASS / 2 FAIL(D2)）

- 按钮：`aria-label/title="重做（清空答题记录）"`，`rect={x:338,y:4,w:40,h:40}`，顶栏 `{x:0,y:0,w:390,h:49}` → 标题行右上角；禁用态 `opacity 0.35`；有记录可点 `opacity 1`（`V13-1.4`~`1.9`、`3.25`）。
- 弹窗（`V13-3.29`~`3.43`）：标题 `重做（清空答题记录）？`；正文 5 行（`white-space: pre-line`）：
  `将清空当前范围内 5 题的答题记录，这些题可以重新练习。` / `范围：内科学 · 循环系统疾病 / 心血管神经症 · 全部题型（共 5 题）` /
  `将清除：…错题本中该范围内的错题…；每日统计按剩余记录重算。` / `将保留：收藏夹、题库与题目、自动备份（如需找回可从「我的 → 自动备份」恢复）。` / `操作不可撤销，确定继续吗？`；
  按钮 `取消`（普通）/ `清空并重做`（danger）。取消 → DB 全等（progress/attempts/sessions/daily/autoBackups）且无 Toast。
- `recorded` 口径：章节 A 5 题答了 4 题（Q1 错、Q2 对+收藏、Q3 对、Q5 对），Q4 仅收藏未答 → `recorded=4`；Toast = **`已清空 4 题的答题记录`**（非范围题数 5，`V13-3.44`）；弹窗正文/范围行题数仍为 **5**（`V13-3.31/3.32`）。
- 章节 X（血液系统疾病/总论，6 题；仅 A1 子集 3 题作答 1 题）：弹窗 `范围：… · 总论 · 全部题型（共 6 题）`，Toast N = **1**（`V13-4.7`~`4.9`、`4.20/4.21`）；A1 子集会话整删（`V13-4.11`）；仅背题浏览该章节 → `disabled`（`V13-4.16`）。
- 全库（未筛选）：范围 **8678 题**；弹窗 `内科学 · 全部章节 · 全部题型（共 8678 题）`；Toast N = 全库 recorded（`V13-5.1`~`5.6`）；重做后 attempts=0、progress 仅剩收藏行（`attempts=0` 且其它归零、`favorite/favTs` 原样）、非 exam 会话仅剩 exam、daily 清空（`V13-5.7`~`5.10`、`5.13`）；首页 今日已答=0 / 累计已答=0（`V13-5.15`）。
- DB 语义（`V13-3.52`~`3.71`）：非收藏 progress 行删除、收藏行 `resetToFavoriteOnly`（`attempts/correctCount/wrongCount/lastSelected/lastCorrect/lastTs/inWrong/mastered` 归零，`key/bankId/favorite/favTs` 原样）；attempts 中 S 内 key 全删（含 `mode=exam` 的作答痕迹）、S 外逐条不变；`mode!=='exam'` 且 `items ∩ S ≠ ∅` 的会话**整条删**（4 条：SA 顺序、SA2 章节 finished、SR 无作答背题、SX 父章节跨章节），**SB 与 exam 会话保留且逐字段不变**；daily 按剩余 attempts 全量重建（逐行逐字段一致）；banks/questions/kv/题库总数（20713）不变；autoBackups 条数与 id 完全不变。
- UI 联动（`V13-3.72`~`3.90`）：首页今日已答/累计已答/正确率 = 剩余 attempts 口径，题库详情已做 = attempts>0 的 progress 行数，统计页累计已答/错题数/收藏数一致；收藏夹仍含 Q2/Q4（`3.83/3.84`），错题本 Q1 消失、B 章节错题仍在（`3.85/3.86`）；旧链接「练习记录不存在」（`3.87/3.88`）；exam 成绩单仍可打开（`3.89`）；刷新后 `已做 0 · 未做 5` 且按钮 `disabled`（`3.90/3.91`）。
- 自动备份回滚（`V13-3.91b`~`3.102`）：按 payload 内容定位「重做前」快照（列表第 3 项）→ 恢复确认 → Toast `已从自动备份恢复` → attempts/progress/sessions/daily **逐字段回到重做前**；banks/questions/qHash/qStemSum/seededVersion 不变；autoBackups 行不变（恢复不新增/不删除快照）；设置页回 `已做 4 · 未做 1` 且「继续上次」回来、按钮可点（`3.101/3.102`）。
- 自建导入库（`V13-6.1`~`6.14`）：导入 `QA13自建库`（4 题「第一组」）→ 初始 disabled → 答 2 题（1 错 1 对）→ 弹窗 `范围：QA13自建库 · 第一组 · 全部题型（共 4 题）`、Toast `已清空 2 题的答题记录` → progress/attempts/sessions 清空、题目 4 题仍在、总题数 20713+4=20717。
- 版本号静态与页面（`V13-V1`~`V13-V13`）：`package.json` `1.1.0`；`src/types/models.ts` `APP_VERSION = 'v1.1'`；`ProfilePage.tsx` 三处均引用 `APP_VERSION` 且无 `1.0.0` 硬编码；`src` 非测试目录无 `1.0.0` 残留（仅 `src/core/__tests__/version.test.ts` 守卫提及）；`android/app/build.gradle` `versionCode 2` / `versionName "1.1"`；我的页菜单行 desc `版本 v1.1`、页脚 `医考智练 v1.1 · 离线刷题 · 数据本地存储`、关于弹窗首行 `版本 v1.1`；「设置」行 desc 仍为字号信息（未被误改）。

### 5.2 答题卡分段控件与模式切换（qa_19：95 PASS / 0 FAIL）

- 控件（`V13-9.1`~`9.13`）：`[data-mode]` 3 项 = `quick,seq,recite`，文案固定 `快刷 / 顺序 / 背题`；位于「答题卡」标题右侧、`×` 左侧，同一行、顺序正确、无溢出；标题「答题卡」`rect={x:16,y:689.5,w:176,h:24}`、`truncated=false`、`whiteSpace=nowrap`、单行；**实测尺寸：外胶囊高 30px（PRD 28–32px 内）、按钮高 24×3、三项等宽 44/44/44、字号 12px/nowrap、控件右缘 x=330 → × 左缘 x=338（间距 8px）、× 36×36 未禁用可点、弹层 `{x:0,y:0,w:390,h:844}` 无横向溢出**；选中项 `bg rgb(37,99,235)` + 白字，未选 `rgba(0,0,0,0)` + `rgb(100,116,139)`；默认选中 = 顺序（`seq aria-pressed=true`）；点已选中项：弹层不关、无 Toast、sessions 行不变、三表行数不变（`V13-9.14`）。
- 切「快刷」：弹层关 + Toast `已切换为快刷模式` + 顶栏 `第 1 / 5 题 · 快刷模式`；DB 同一会话 `mode=quick`，`items/index/answers/status/startedAt/filter` 不变、`signature` 变化、`updatedAt` 推进；切换本身 attempts/progress/daily/sessions 行数不变（`V13-11.1`~`11.4`）；快刷单选点选即判分（绿 + `回答正确，即将进入下一题…`），约 0.6s 自动进入第 2 题（判据 400–1200ms PASS，`V13-11.5/11.6`），新增 1 条 `attempts(mode=quick, correct=true)`、会话 `index=1/answers=1`（`V13-11.7/11.8`）。
- 快刷待跳转时切「顺序」（`V13-12.x`）：答对后 80ms 打开答题卡并在 **4ms** 点中「顺序」（远小于 600ms 窗口）→ Toast `已切换为顺序练习`；等 1.6s 仍停第 2 题（无幽灵跳转）、无多余 attempts、该题保持已判定且无「提交答案」；手动「下一题」正常到第 3 题。
- 切「背题」（`V13-13.x`）：Toast `已切换为背题模式`、顶栏 `第 3 / 5 题 · 背题模式`、立即 `正确答案：X` + 解析、提示条 `背题模式：直接显示答案与解析，不计入答题统计`、选项全禁用且无提交按钮、强点无效不写库；`sessions.mode=recite` 且 `items/index/answers/status` 不变、signature 变化、三表行数不变；重开答题卡选中 `recite`、统计行 `共 5 题 · 背题模式不计入统计`、题号全中性仅当前题高亮；1.3s 后仍第 3 题不自动跳。
- 背题 → 顺序（`V13-14.x`）：Toast `已切换为顺序练习`、顶栏顺序练习、当前未作答题不再显示答案/提示；选项恢复可点、提交按钮初始禁用、点选后可点；提交写入 1 条 `attempts(mode=seq, correct=false)`、判分显示（错红/对绿/全禁用/回答错误/解析）；历史已判定题（第 2 题）仍按 `answers` 规则显示已判定；回到第 3 题仍为已判定。
- 背题 → 快刷（`V13-15.0`~`15.5`）：第 4 题先切背题（立即显示答案）、再切快刷 → 恢复可作答（选项 idle 可用、无答案文本/提示）；点选即判分、0.6s 自动到第 5 题，`attempts(mode=quick, correct=true)` +1（背题期间未写库）。
- 快刷答错（`V13-16.0`~`16.4`）：错项红/正确项绿 + 回答错误 + 解析、不自动跳（1.3s 后仍第 5 题、无完成弹层）、写 1 条 `attempts(quick,false)`；答错后切顺序：不写新记录、1.3s 后仍 `第 5 / 5 题 · 顺序练习`。
- 刷新保持（`V13-17.1`~`17.3`）：刷新后 `第 5 / 5 题 · 顺序练习` 且答题卡选中 `seq`；切快刷再刷新 → `第 5 / 5 题 · 快刷模式`。
- 继续上次（`V13-16.5`~`16.9`）：`?chapter=心血管神经症&mode=quick` 设置页显示 `继续上次：第 5 / 5 题`、`已做 5 · 未做 0`；点「继续练习」回到同 `#/quiz/<st.sid>`；首页「继续练习」入口同 sid 可达。
- 统计口径（`V13-15.6`~`15.10`）：三条切换 Toast 全命中；全程 5 题作答恰 5 条 attempts（`quick×4 + seq×1`，`mode` 记作答瞬间会话模式）；sessions=1、progress=5、daily=1 行且今日 attempts=5（切换本身未计入）；唯一会话 `mode=quick`（最后一次切换）、`answers=5`。
- wrong / fav 会话（`V13-18.1`~`18.11`）：wrong 会话 `filter.source=wrong`，默认选中顺序；切快刷后 `mode=quick`、`filter.source=wrong` 保留、signature 变化、items 不变；**`V13-18.6` 记录预期**：设置页 quick（无 source）不显示「继续上次」（ARCH §7.5 签名含 source 不同，属预期，`hasContinue=false`）；fav 会话 `filter.source=fav`，切背题后 `mode=recite`、`filter.source=fav` 保留、signature 变化、items 不变。
- 模拟考（`V13-10.1`~`10.6`）：exam 顶栏 `第 1 / N 题 · 模拟考试`；底栏无「收藏」；`[data-mode]` 数量 0；答题卡无快刷/背题入口、统计行 = 已答/未答；答题页无「快刷/背题」文案。

### 5.3 观察项（非阻塞）

1. **v1.4 预告的影响**：主理人已同步 v1.4 两条增量——「顺序/快刷/随机/题型/背题共用刷题进度」将影响 `qa_19` 的「切模式后设置页继续上次」（`V13-16.5`）与签名口径；答题卡新增「只看错题」筛选将影响 `AnswerSheet` 布局（`V13-9.x`）。v1.4 构建后应对 `qa_18`/`qa_19` 中仍成立的部分回归，并新写 `qa_20_*`。
2. **wrong/fav 切模式保留 `filter.source`**：与设置页无 source 会话签名不同属预期（ARCH §7.5，`V13-18.6` 记录预期）。
3. **旧 v1.1 回归脚本不幂等（测试数据问题，非产品缺陷）**：
   - `qa_14_recite.cjs` N3「收藏」是 toggle：首跑 69/1（`N3-5 仅 progress.favorite 变化`，点击变成「取消收藏」），复位 profile 中 `progress.favorite` 后重跑 **70/70 PASS**（与 v1.2 报告 §5.3 同一现象）。
   - `qa_reg_v11_regression.cjs` 的 R2a 收藏同样是 toggle、且 R2b 的「循环总论 顺序会话」在上一轮已作答过——直接重跑会在 `R2a-10`（favorite 被翻回 false）和 `R2b`（续到已判定会话、选项不可点）失败，并在 R2c/R3-8 连带失败。对测试 profile 做最小复位（favorite 置 false、删除 `呼吸系统疾病 / 绪论` 与 `循环系统疾病 / 循环总论` 的非 exam 旧会话）后重跑 **50/50 PASS**。均通过「测试数据复位」解决，未改任何产品断言；v1.4 全量回归时需同样处理（或直接按新需求重写该部分）。
4. **范围外会话保留**：重做只整删与 S 有交集的非 exam 会话；范围外章节的会话与「最近练习记录」行（如 B 章节顺序「第 2 / 3 题」）按预期保留（`V13-3.49/3.50`、`V13-3.63`）。
5. **刷新/整页导航会写 auto 快照**：重做流程中 reload/navigate 会产生 `exit + open` 快照；因此自动备份回滚按「payload 内容 = 重做前状态」定位快照（`V13-3.91b`），不是固定第 1 项——属 v1.2 既有设计，非缺陷。
6. **`V13-3.100` 断言口径**：恢复会自动写回 `kv['settings']` 行（`restoreAutoBackup` 设计），因此 `kvKeys` 从 `[seededBanks, seededVersion]` 变为 `[seededBanks, seededVersion, settings]`；断言按「题库/题目（banks/qCount/qHash/qStemSum/seededVersion）不变 + autoBackups 不变」核对 PASS。
7. **Chrome 原生 IDB 不支持 `bulkGet`**（仅测试脚本实现注意）：`qa_18_lib.questionsByKeys` 改为逐 key `os.get`，不影响产品。
8. **D1 口径**（PRD §4.4）已按主理人裁决落地并复测通过；详见 §4 D1。

---

## 6. 回归重跑结果（v1.2 + v1.1，被测 `index-BaMAmV-O.js`）

| 脚本 | 结果 | 备注 |
|---|---|---|
| `e2e/qa_17_auto_backup.cjs`（v1.2 自动备份） | **152 / 152 PASS** | profile `.qa-v12-run`（脚本自带重置） |
| `e2e/qa_17b_migrate.cjs`（旧库升级迁移） | **31 / 31 PASS** | 源 profile `.qa-v11-run-v1`（只读复制）；IDB 10 → 20、8 表、旧数据逐表一致 |
| `e2e/qa_14_recite.cjs`（v1.1 背题） | **70 / 70 PASS** | 首跑 69/1（收藏 toggle 测试数据），复位后重跑通过；见 §5.3-3 |
| `e2e/qa_15_quick.cjs`（v1.1 快刷） | **77 / 77 PASS** | — |
| `e2e/qa_16_bankdetail.cjs`（v1.1 题库详情） | **38 / 38 PASS** | — |
| `e2e/qa_reg_v11_regression.cjs`（v1.1 核心回归 50 断言） | **50 / 50 PASS** | 复位测试 profile 旧会话/favorite 后通过；见 §5.3-3 |
| `e2e/qa_reg_v11_timing.cjs`（时序：快刷 0.6s / seq autoNext 1.1s） | **4 / 4 PASS** | T1/T2/T2b/T3 |
| **合计** | **422 / 422 PASS** | 0 失败 |

### 6.1 旧 v1.0 脚本（`qa_10_bankadmin.cjs` / `qa_11_backup.cjs` / `qa_12_persist_layout.cjs`）选择器兼容静态检查

- 三个旧脚本**未断言版本号文案**（grep `1.0.0 / 版本 / 医考智练 v` 仅命中 `qa_18_redo.cjs` 与报告），版本号 v1.0.0→v1.1 不会导致旧脚本断言失配。
- 选择器：均基于角色/文本（`[role="dialog"]`、`getByRole('button', {name:'关闭'|'取消'|'覆盖并恢复'|'确认删除'|'返回'})`、`button` hasText、`[role="dialog"]` 内 `答题卡`、题号 `button`），`Sheet.tsx` 新增 `headerRight` 插槽后关闭按钮仍为 `aria-label="关闭"`、`[role="dialog"]` 容器与题号宫格结构未变；`qa_12` 的「答题卡弹层内容不超出自身宽度（无横向滚动）」在 v1.3 下由 `qa_19` 的 `V13-9.13`（`w=390` 无溢出）等价覆盖。**未发现选择器失效**；本轮未重跑旧脚本（v1.0 基线脚本，如需可在 v1.4 统一回归）。
- 旧脚本用到的设置页/我的页布局（`备份学习数据`/`恢复学习数据`/`删除` 按钮、`返回`、`max-w-[480px]` 外壳）本次未改动，静态核对存在。

---

## 7. PRD #18 静态与单测

| 项 | 结果 |
|---|---|
| `npx tsc --noEmit` | 退出码 0（0 error） |
| `npm run test`（vitest run） | **16 文件 / 169 用例全部通过**（含 `src/core/__tests__/redo.test.ts`、`sessionMode.test.ts`、`version.test.ts` 等；6.15s） |
| `npm run build` | 由工程师执行，产物即上表 `dist/index-BaMAmV-O.js` + `index-CdIPZBL0.css`；QA 未重复构建（避免覆盖被测 dist） |
| 旧数据无需迁移、打开数据完整 | `qa_17b_migrate.cjs` 31/31：v1.1 旧 profile（DB version 1 / IDB 10、无 `autoBackups`）在新构建下打开升级到 IDB 20 / 8 表，旧 7 表数据逐表条数/校验和一致、旧索引不变；`qa_17_auto_backup.cjs` 152/152 复核 v1.2 功能无回归 |

---

## 8. 未覆盖项

1. **Android 原生 / APK**：`android/` 原生目录的版本号展示、`versionCode 2 / versionName "1.1"` 在 APK 包信息（aapt/`adb install`）中的实际值、Capacitor 壳内 WebView 行为、原生文件备份分支（私目录读写）——本轮仅静态核对 `android/app/build.gradle` 文本与 Web E2E。
2. **真机 / 原生交互**：真机切后台（真实 `visibilitychange`/杀进程）、Android 硬件返回键、软键盘、手势/滚动惯性。
3. **多标签 / 多窗口**：PRD §4 边界 8「重做后其它标签页 liveQuery 自动刷新」、跨标签切换模式「撞签名保留两条取 updatedAt 最新」——未做双标签并发验证。
4. **随机模式（random）切模式保留 `shuffle`/题目顺序**：`qa_19` 用章节（seq/quick/recite/wrong/fav）、未单独覆盖 random 会话；`chapter/type` 会话切模式仅通过 wrong/fav 同构类推（同走「保留 filter + 只改 mode/signature」路径）。
5. **快刷下 X 型多选 / 简答（A3/A4、X）**：PRD §4 边界 6 的「切到快刷仍保留提交答案 / 参考答案自评」未在 v1.3 新脚本重复覆盖（v1.1 回归 `qa_15_quick` 77/77 已覆盖既有规则）。
6. **提交中（`submitBusy`）切换的并发窗口**：`qa_19` 未注入「提交进行中同时点分段控件」的竞态（窗口 ≤100ms，ARCH §6.6 已设计禁用）；未覆盖。
7. **性能 / 大数据量**：全库 8678 题重做事务耗时、20713 题 `questions` 大表场景下的长任务/卡顿；未做专项压测（本轮全库重做功能断言 PASS，耗时未单独测量）。
8. **可访问性 / 读屏 / 键盘导航**：分段控件 `aria-pressed` 已断言，读屏语义/焦点顺序未覆盖。
9. **完整备份文件恢复/恢复出厂与 v1.3 新增逻辑的组合**：v1.2 `qa_17` 已回归；未专门测「重做后导出完整备份再恢复」组合场景。

---

## 9. 截图清单（34 张，`e2e/qa-v13-*.png`，390×844 @2x）

| # | 文件 | 内容 |
|---|---|---|
| 01 | `qa-v13-01-redo-disabled-empty.png` | 设置页：无记录 → 重做图标置灰（opacity 0.35） |
| 02 | `qa-v13-02-redo-disabled-after-recite.png` | 仅背题浏览后仍置灰（D1 修复复验） |
| 03 | `qa-v13-03-redo-confirm-dialog.png` | 重做确认弹窗（标题/5 行正文/取消·清空并重做） |
| 04 | `qa-v13-04-redo-success-toast.png` | 成功 Toast「已清空 4 题的答题记录」 |
| 05 | `qa-v13-05-setup-after-redo.png` | 重做后设置页（已做 0 · 未做 5、继续上次消失） |
| 06 | `qa-v13-06-home-after-redo.png` | 重做后首页（今日/累计同步下降） |
| 07 | `qa-v13-07-bank-detail-after-redo.png` | 重做后题库详情已做数下降 |
| 08 | `qa-v13-08-stats-after-redo.png` | 重做后统计页（累计已答/错题数/收藏数） |
| 09 | `qa-v13-09-favorites-kept.png` | 收藏夹保留（Q2/Q4 仍显示） |
| 10 | `qa-v13-10-wrong-book-after-redo.png` | 错题本：S 内错题消失、B 章节错题仍在 |
| 11 | `qa-v13-11-quiz-not-found.png` | 旧会话链接 → 「练习记录不存在」空态 |
| 12 | `qa-v13-12-exam-result-kept.png` | 模拟考成绩单仍可打开 |
| 13 | `qa-v13-13-auto-backup-sheet.png` | 自动备份弹层（含目标快照） |
| 14 | `qa-v13-14-restored-after-rollback.png` | 用重做前快照恢复后（已做 4 · 未做 1、继续上次回来） |
| 15 | `qa-v13-15-profile-footer-v1.1.png` | 我的页页脚 `医考智练 v1.1 · 离线刷题 · 数据本地存储` |
| 16 | `qa-v13-16-about-version-v1.1.png` | 关于弹窗首行 `版本 v1.1` |
| 17 | `qa-v13-17-redo-dialog-count-vs-recorded.png` | 弹窗题数（范围）vs Toast/recorded 口径对照 |
| 18 | `qa-v13-18-redo-dialog-whole-bank.png` | 全库重做弹窗（内科学 · 全部章节 · 全部题型（共 8678 题）） |
| 19 | `qa-v13-19-whole-bank-after-redo.png` | 全库重做后设置页（已做 0 · 未做 8678） |
| 20 | `qa-v13-20-home-after-whole-bank-redo.png` | 全库重做后首页（今日/累计归零） |
| 21 | `qa-v13-21-custom-bank-empty.png` | 自建库导入后初始（无记录 → 置灰） |
| 22 | `qa-v13-22-custom-bank-records.png` | 自建库答 2 题后（已做 2 · 未做 2、可点） |
| 23 | `qa-v13-23-custom-bank-after-redo.png` | 自建库重做后（已做 0 · 未做 4） |
| 24 | `qa-v13-24-answer-sheet-mode-switch.png` | 答题卡标题行三段控件（外胶囊 30px / 按钮 24px / 等宽 44） |
| 25 | `qa-v13-25-quick-mode-header.png` | 切快刷后顶栏 `第 1 / 5 题 · 快刷模式` |
| 26 | `qa-v13-26-quick-auto-next.png` | 快刷答对后 0.6s 自动进入第 2 题 |
| 27 | `qa-v13-27-no-ghost-switch-seq.png` | 快刷待跳转切顺序后停留在第 2 题（无幽灵跳转） |
| 28 | `qa-v13-28-answer-sheet-recite.png` | 背题模式答题卡（统计行「共 5 题 · 背题模式不计入统计」、题号全中性） |
| 29 | `qa-v13-29-quiz-recite.png` | 背题答题页（正确答案 + 解析 + 提示条） |
| 30 | `qa-v13-30-seq-restored.png` | 背题 → 顺序后恢复可作答/已判定显示 |
| 31 | `qa-v13-31-quick-from-recite.png` | 背题 → 快刷恢复点选即判分并自动跳题 |
| 32 | `qa-v13-32-exam-sheet-no-switch.png` | 模拟考答题卡（无模式控件、已答/未答） |
| 33 | `qa-v13-33-wrong-source-switch-quick.png` | wrong 会话切快刷（`filter.source=wrong` 保留） |
| 34 | `qa-v13-34-setup-continue-quick.png` | 设置页以 quick 继续上次 `第 5 / 5 题` |

---

## 10. 复现指南

```bash
cd "E:/AI Work platform/考试宝导出/medexam"
# 前提：预览服务 http://localhost:4173 提供 dist（index-BaMAmV-O.js + index-CdIPZBL0.css）

# 1) 重做验收（独立 profile .qa-v13-run，脚本自带重置）—— 期望 193 passed / 2 failed（D2：V13-3.51、V13-5.14）
node e2e/qa_18_redo.cjs

# 2) 答题卡切换模式验收（独立 profile .qa-v13-switch）—— 期望 95 passed / 0 failed
node e2e/qa_19_mode_switch.cjs

# 3) 回归（自带 profile）
node e2e/qa_17_auto_backup.cjs            # 期望 152/0
node e2e/qa_17b_migrate.cjs               # 期望 31/0（依赖 .qa-v11-run-v1 旧 profile）
node e2e/qa_14_recite.cjs                 # 期望 70/0；若上一轮已收藏过目标题，先复位 progress.favorite=false
node e2e/qa_15_quick.cjs                  # 期望 77/0（自带 clearSessions）
node e2e/qa_16_bankdetail.cjs             # 期望 38/0
node e2e/qa_reg_v11_regression.cjs        # 期望 50/0；需干净的 绪论/循环总论 seq 会话且 favorite=false
node e2e/qa_reg_v11_timing.cjs            # 期望 4/0

# 4) D2 复现（独立探针：同页重做后 6s 内按钮仍 disabled=false；remount 后 disabled=true/opacity 0.35）
node e2e/qa_18_probe6.cjs

# 5) 静态与单测
npx tsc --noEmit
npm run test
```

**注意**：`qa_14_recite.cjs` 的 N3-5 与 `qa_reg_v11_regression.cjs` 的 R2a-10 的「收藏」是 toggle，且 `qa_reg_v11_regression` 的 R2b 会续跑上一轮留下的「循环总论」顺序会话（v1.3 起会话签名按 mode 落库，`继续练习` 更稳定地接上旧会话）——属旧脚本不幂等（测试数据），非产品缺陷；复跑前复位测试 profile 中对应 favorite / 旧会话即可（本轮用临时脚本复位后已删除）。

---

## 11. 产物与证据清单

| 文件 | 说明 |
|---|---|
| `e2e/qa_18_lib.cjs` | v1.3 公共助手（新增） |
| `e2e/qa_18_redo.cjs` | 重做验收，195 断言 |
| `e2e/qa_19_mode_switch.cjs` | 答题卡三段控件/切模式验收，95 断言 |
| `e2e/qa_18_probe6.cjs` | D2 复现探针（保留作证据） |
| `e2e/.qa-v13-run.log` | qa_18 逐条结果（193 PASS / 2 FAIL） |
| `e2e/.qa-v13-switch.log` | qa_19 逐条结果（95 PASS / 0 FAIL） |
| `e2e/.qa-v13-d2-probe.log` | D2 探针输出（6s 采样 + remount 对照） |
| `e2e/qa-v13-01..34-*.png` | 34 张截图（见 §9） |
| `docs/QA-REPORT-v1.3.md` | 本报告 |

**v1.4 待办（预告）**：① 复跑 `qa_18_redo.cjs`（D2 两条应转 PASS）；② 复跑 `qa_19_mode_switch.cjs` 中仍成立部分（共用进度/只看错题将改动继续上次与 AnswerSheet 布局）；③ 新写 v1.4 验收脚本（`qa_20_*`）覆盖「共用刷题进度」「答题卡只看错题」；④ 全量回归（qa_17/17b/14/15/16/reg_v11*，含测试 profile 复位）。
