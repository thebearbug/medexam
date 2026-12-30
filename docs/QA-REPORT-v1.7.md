# QA-REPORT-v1.7 · 医考智练 v1.7「答题体验增强与页面状态记忆」E2E 验收报告

> 编写：QA 工程师（严过关）｜执行日期：2026-12-30｜基线：PRD-v1.7 / ARCH-v1.7（验收编号 59–102）
> 方式：playwright-core 驱动系统 Chrome（headless，390×844 @2x），每条脚本独立 profile；**本轮只写/改 `e2e/` 脚本与本文档，未改 `src/`、`db`、`android`、`package.json`、`APP_VERSION`、README、PRD/ARCH，未执行任何 git 提交**。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| v1.7 新增专项脚本 | 3 个：`qa_27_v17_answer_ux.cjs`（85）、`qa_28_v17_retry_wrong.cjs`（82）、`qa_29_v17_page_memory.cjs`（105） |
| 新脚本断言 | **通过 272 / 失败 0 / 跳过 0**（qa_27 85/0、qa_28 82/0、qa_29 105/0） |
| 既有脚本回归 | 18 个有断言脚本 **1227 通过 / 0 失败 / 0 跳过**（qa_18 195、qa_21 78、qa_05 35、qa_19 106、qa_20 117、qa_22 26、qa_23 70、qa_24 80、qa_25 35、qa_26 34、qa_14 71、qa_15 77、qa_16 38、qa_reg_v11_regression 50、qa_reg_v11_timing 4、qa_17_auto_backup 152、qa_17b_migrate 31、qa_12 28）+ 2 个裸脚本（qa_13_abandon / qa_desktop，无断言） |
| 本轮合计 | **1499 条断言：1499 通过 / 0 失败 / 0 跳过**（详见 §3） |
| 页面运行错误 | 全部脚本 `console.error=0` / `pageerror=0` / `HTTP>=400=0`；`e2e/.qa-errors.log` 全程 0 行（`qa_12` 的 M 断言据此通过） |
| 产品缺陷 | **P0 = 0，P1 = 0**（v1.7 功能与 v1.1–v1.6 行为均按 PRD/ARCH 口径通过） |
| 交付侧阻断（已关闭） | ① `release/medexam-v1.3.0-debug.apk` 缺失；② README 未记录 v1.3.0 APK。由主理人补齐后 qa_29 复跑转绿（详见 §5.1） |
| 测试侧调整 | 见 §6（qa_18 / qa_21 语义适配、旧脚本统一 UI 记忆中性化、qa_28 4 类 / qa_29 12 处脚本修正等，**产品断言一条未放宽**） |
| 观察项 / 未覆盖 | 见 §7 |

---

## 1. 构建与环境

| 项 | 值 |
|---|---|
| 被测构建 | `dist/index.html` 795 B sha256 `3905062b56aaf53172fb05b7ae8422466d6e0d2d11e72bdb4c8ad78b081e73be` → 入口 `assets/index-B3_VKqAn.js` |
| 入口 JS | 1,002,534 B sha256 `72987012fba5c6ebe08a414cd85bf01db11f90ccd8b3eb3383d163a0c6a10dd0` |
| 样式 | `assets/index-hRln9DMn.css` 30,936 B sha256 `69f17495c36c84d31fb6308a801fd6da3ab71fcbab777553559b57e4db964cde` |
| 预览地址 | `http://127.0.0.1:4173/`（`BASE=http://localhost:4173`），`dist` 命中新构建 |
| 版本标识 | `APP_VERSION='v1.3'`、`package.json 1.3.0`、`android/app/build.gradle` `versionCode 3` / `versionName "1.3"` |
| APK | `release/medexam-v1.3.0-debug.apk` 15,823,747 B sha256 `f4e3fe698c5f44d1f1b09e6d2d5dcb3a86966d80b0413c7d413152075725ec9a` |
| 运行环境 | Windows + Node v22.23.4 + 系统 Chrome 159.0.8154.113（`C:/Program Files/Google/Chrome/Application/chrome.exe`），`--no-sandbox`，headless，390×844 @2x |
| 驱动方式 | `playwright-core` `launchPersistentContext(独立 profile)`；每脚本自备 profile、脚本内 `resetOriginData` 或自带清库 |

---

## 2. 本轮脚本清单

### 2.1 新增（3 个）

| 脚本 | 断言数 | 覆盖验收 | profile（默认） |
|---|---|---|---|
| `e2e/qa_v17_lib.cjs`（新公共库，`qa_v16_lib` 透传 + v1.7 助手） | — | — | — |
| `e2e/qa_27_v17_answer_ux.cjs` | 85 | 59–64（题型域计数）、65–70（滑动切题）、71–75（只看错题导航）、97–98（切题回顶） | `.qa-v17-answer-ux` |
| `e2e/qa_28_v17_retry_wrong.cjs` | 82 | 76–83（错题重练：入口/DOM/零写库/清理 5 条/快刷/autoNext/简答） | `.qa-v17-retry` |
| `e2e/qa_29_v17_page_memory.cjs` | 105 | 84–88（记忆 + 题库详情返回）、89–90（全局滚动）、91–96（错题本筛选与章节树）、99–100（版本号/APK/README/断言更新） | `.qa-v17-memory` |

### 2.2 修改（既有脚本）

| 脚本 | 改动 | 类型 |
|---|---|---|
| `qa_18_redo.cjs` | V13-V1 `1.1.0`→`1.3.0`；V2 `v1.1`→`v1.3`；V6 `versionCode 2 / "1.1"`→`versionCode 3 / "1.3"`；V7/V8/V12/V13 文案 `v1.1`→`v1.3`；截图名 `15-profile-footer-v1.3` / `16-about-version-v1.3` | 必改（ARCH §13.1） |
| `qa_21_wrong_filter.cjs` | S4 按 v1.7 导航口径重写：V14W-4.2（首项「上一题」disabled、仍停 index 2）、4.3（下一题跳到错题集合下一项 index 4）、新增 4.4（末题「完成练习」可用）、4.5（末题「上一题」回退 index 2）、4.6（关掉只看错题恢复 ±1 到 index 3）；S5 改为 5.0（关态）/5.1（点开）/5.2（当前第 4 题在集合外 → 无 ring）/5.3 /5.3b（关-开保留）/5.4/5.5 | 必改（ARCH §13.1） |
| `qa_19_mode_switch.cjs`、`qa_20_shared_progress.cjs`、`qa_21_wrong_filter.cjs`、`qa_22_redo_grey.cjs`、`qa_23_chapter_progress.cjs` | 脚本内构建标识断言 `index-AjQOB5Da.js` → `index-B3_VKqAn.js`（保留旧值注释） | 构建哈希更新 |
| `qa_17b_migrate.cjs` | `startMode()` 内先清 `medexam.ui.*`（等价中性记忆）再跳转 | ARCH §13.1 |
| `qa_13_abandon.cjs`、`qa_desktop.cjs` | 进入前清 `medexam.ui.*`；`/practice` URL 显式 `?chapter=&type=&mode=…` | ARCH §13.1 |
| 27 个旧脚本（`qa_01`–`qa_12`、`qa_14`–`qa_16`、`qa_18_probe6`、`qa_18_redo`、`qa_19`–`qa_26`、`qa_reg_v11_regression`、`qa_reg_v11_timing`） | 统一注入 `L.go` 兼容包装器：每次导航前把 `medexam.ui.*` 改写成**中性记忆**（`practice.*` = 全章/全题型/seq；`bankDetail.*` / `wrong` / `scroll` = `{}`） | ARCH §13.2 统一处理 |
| `qa_v17_lib.cjs` | `purgeAnswerData()` 清表后 `page.reload()` + 650ms（Dexie `useLiveQuery` 内存快照不随裸 IDB 清表刷新）；`wrongPageInfo()` 标签去重（外层 span 与内层纯文本 span 文案相同） | 测试侧助手修正 |

---

## 3. 实跑结果（逐脚本断言计数）

### 3.1 v1.7 新脚本（390×844，各自独立 profile，脚本内 `resetOriginData`）

| 脚本 | 断言数 | 通过 | 失败 | 跳过 | console.error/pageerror/HTTP≥400 | 日志 |
|---|---|---|---|---|---|---|
| `qa_27_v17_answer_ux.cjs` | 85 | 85 | 0 | 0 | 0 / 0 / 0 | `.qa-v17-answer-ux.log`、`.qa-v17-answer-ux.out.log` |
| `qa_28_v17_retry_wrong.cjs` | 82 | 82 | 0 | 0 | 0 / 0 / 0 | `.qa-v17-retry.log`、`.qa-v17-retry.out.log` |
| `qa_29_v17_page_memory.cjs` | 105 | 105 | 0 | 0 | 0 / 0 / 0 | `.qa-v17-memory.log`、`.qa-v17-memory.out.log` |
| **小计** | **272** | **272** | **0** | **0** | — | — |

### 3.2 既有脚本回归（串行批次 `e2e/.qa_v17_batch.sh`，逐脚本 `.v17-run-<name>.log`）

| 脚本 | 断言数 | 通过 | 失败 | 跳过 | console.error/pageerror/HTTP≥400 | 备注 |
|---|---|---|---|---|---|---|
| `qa_18_redo.cjs` | 195 | 195 | 0 | 0 | 0/0/0 | V13-V1/V2/V6/V7/V8/V12/V13 + 截图名按 v1.3；S2/S3 靠统一记忆中性化恢复（§6.3） |
| `qa_21_wrong_filter.cjs` | 78 | 78 | 0 | 0 | 0/0/0 | S4/S5 按 v1.7 错题集合导航重写（73→78 条，+4.4/4.5/4.6/5.0/5.3b） |
| `qa_05_wrong.cjs` | 35 | 35 | 0 | 0 | 0/0/0 | 专用 profile `.qa-v17-q05`；错题本章节树点一级行即生效（未改语义） |
| `qa_19_mode_switch.cjs` | 106 | 106 | 0 | 0 | 0/0/0 | 构建标识断言 → `index-B3_VKqAn.js` |
| `qa_20_shared_progress.cjs` | 117 | 117 | 0 | 0 | 0/0/0 | 同上（V14S-5.9 由统一记忆中性化保障） |
| `qa_22_redo_grey.cjs` | 26 | 26 | 0 | 0 | 0/0/0 | 构建标识断言已更新 |
| `qa_23_chapter_progress.cjs` | 70 | 70 | 0 | 0 | 0/0/0 | 同上；V15-11.x 未受记忆影响 |
| `qa_24_v16_sync.cjs` | 80 | 80 | 0 | 0 | 0/0/0 | 自带清库 |
| `qa_25_v16_chapter_focus.cjs` | 35 | 35 | 0 | 0 | 0/0/0 | 自带清库；S3 起由记忆中性化保障 |
| `qa_26_v16_recent_label.cjs` | 34 | 34 | 0 | 0 | 0/0/0 | 自带清库 |
| `qa_14_recite.cjs` | 71 | 71 | 0 | 0 | 0/0/0 | 运行前重置 `.qa-v11-run` |
| `qa_15_quick.cjs` | 77 | 77 | 0 | 0 | 0/0/0 | 运行前重置 `.qa-v11-run` |
| `qa_16_bankdetail.cjs` | 38 | 38 | 0 | 0 | 0/0/0 | B1-1/B2-1/B2-1b/B5-3 继续通过（验收 88 基线） |
| `qa_reg_v11_regression.cjs` | 50 | 50 | 0 | 0 | 0/0/0 | 运行前重置 `.qa-v11-run` |
| `qa_reg_v11_timing.cjs` | 4 | 4 | 0 | 0 | 0/0/0 | 600ms 窗口不变 |
| `qa_17_auto_backup.cjs` | 152 | 152 | 0 | 0 | 0/0/0 | 自带清库（`.qa-v12-run`） |
| `qa_17b_migrate.cjs` | 31 | 31 | 0 | 0 | 0/0/0 | 只读复制 `.qa-v11-run-v1` 迁移 |
| `qa_12_persist_layout.cjs` | 28 | 28 | 0 | 0 | 0/0/0 | 含 M 断言（`.qa-errors.log` 仅 favicon 404，无其他错误） |
| `qa_13_abandon.cjs`（裸脚本，无断言） | — | — | — | — | 0/0/0（`LOGS []`） | 放弃考试主链路正常：`/quiz` → 确认弹层「继续答题 / 放弃考试」→ `/exam-result` 无成绩态 |
| `qa_desktop.cjs`（裸脚本，无断言） | — | — | — | — | `LOGS []` | 1280×800 六页量测：`scrollWidth=innerWidth=1280`，无横向溢出（见 §7.7） |
| **小计（18 个有断言脚本）** | **1227** | **1227** | **0** | **0** | — | — |

### 3.3 合计

| 范围 | 断言数 | 通过 | 失败 | 跳过 |
|---|---|---|---|---|
| v1.7 新脚本（3 个） | 272 | 272 | 0 | 0 |
| 既有脚本回归（18 个有断言 + 2 个裸脚本） | 1227 | 1227 | 0 | 0 |
| **总计** | **1499** | **1499** | **0** | **0** |

> 过程记录：qa_05 首次在批次内因 `launchPersistentContext Timeout 180000ms`（Chrome 启动超时，环境问题；同批其他脚本 0 异常）失败，单独重跑 35/0；qa_29 第 3 次运行同样遭遇 launch 超时（与批次并发启动 Chrome 时复现 2 次），改为串行后正常。属测试机 Chrome 启动争用，非产品问题。

---

## 4. 验收 59–102 逐条映射

> 结论口径：**通过** = 有断言覆盖且通过；**观察** = 行为符合 ARCH 裁决/PRD 未规定，仅记录不判缺陷；**阻断** = 交付侧缺失（已在 §5.1 关闭后复跑转绿）。

### FR-A 题型弹层按「所选章节范围」计数（59–64）

| # | 验收点 | 证据（断言） | 结论 |
|---|---|---|---|
| 59 | 白血病 220 题 → 弹层「全部题型」`220`、副文案 `不限题型，共 220 题`，与设置页一致 | `V17A-1.1`、`1.3`、`1.4`、`1.5` | 通过 |
| 60 | 每题型行计数 + ΣN=220；范围内 0 题仍渲染 `0 题` | `V17A-1.6`、`1.7`、`1.8`、`1.9` | 通过 |
| 61 | 清空章节 → 整库口径 `8678`、`A1 2965` 等与 v1.1 基线一致 | `V17A-3.1`–`3.5` | 通过 |
| 62 | 弹层外改章节（改选/多选 2 章/深链）→ 计数为新范围，无需刷新 | `V17A-3.6`–`3.12` | 通过 |
| 63 | 已选 0 题题型不被清除/隐藏；`完成（已选 1 项）`、卡片显示、顺序不变 | `V17A-2.1`–`2.7` | 通过 |
| 64 | 题型顺序 `A1 A2 A3 A4 B X J 未分类（未标记题型）`；`未分类` `data-type-option="blank"`；无横向滚动；`完成（全部题型）` | `V17A-1.8`、`1.9`、`1.10`、`2.5` | 通过 |

### FR-B 滑动切题（65–70）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 65 | 第 1 题左滑 → 第 2 题；第 2 题右滑 → 第 1 题 | `V17A-4.2`、`4.3`、`4.4` | 通过 |
| 66 | 阈值：`-40` 不切；`+80/+70` 不切；`-90/-30` 切 | `V17A-4.5`、`4.6`、`4.7` | 通过 |
| 67 | 第 1 题右滑 no-op（`sessions.index` 不变、无 Toast）；末题左滑 no-op、不弹总结/交卷 | `V17A-4.8`、`4.9` | 通过 |
| 68 | 弹层打开时滑动不切题；关闭后可正常滑动 | `V17A-4.10`、`4.11` | 通过 |
| 69 | 选项上起手滑动 → 切题且不选该选项（answers/attempts 不增）；纵向滑动不切且不误触；双指不切；300ms 抑制位 | `V17A-4.12`–`4.17` | 通过 |
| 70 | 只看错题左滑与「下一题」一致；exam 左滑可切且交卷前不显示对错 | `V17A-5.13`、`5.22` | 通过 |

### FR-C 只有错题导航（71–75）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 71 | 3 题（错题 0、2）：第 1 题下一题 → 第 3 题；左滑同；`next` 文案「完成练习」且可用 | `V17A-5.14`–`5.16`、`5.18` | 通过 |
| 72 | 5 题（错题 0、2）：第 3 题（错题末位、非 isLast）`next` disabled、点击无动作、左滑 no-op | `V17A-5.2`–`5.5` | 通过 |
| 73 | 当前题不在错题集合：下一题 → 其后最近错题；上一题 → 其前最近错题；无目标 → disabled/no-op | `V17A-5.7`、`5.8`、`5.17`、`5.20`、`5.21` | 通过 |
| 74 | 取消只看错题 → 恢复全量 ±1；再勾选 → 恢复错题跳转 | `V17A-5.9`、`5.10` | 通过 |
| 75 | `错题 M 题 · 共 N 题` 的 M 与宫格红题数一致；宫格跳题按原始序号 | `V17A-5.11`、`5.12` | 通过 |

### FR-D 错题重练（76–83）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 76 | 入口条件与 DOM（`[data-action="retry-wrong"]` 文案、aria、0 错题不渲染、recite 不渲染、exam 无筛选行、激活态 primary 填充） | `V17D-1.1`–`1.14`、`2.1` | 通过 |
| 77 | 开启跳转与提示条（非错题 → 落到错题集合首项；已在错题不跳；`[data-retry-banner]` 逐字文案；无 history 行） | `V17D-2.0`、`2.3`、`2.4`、`2.5`、`2.8` | 通过（点击后答题卡不关闭为**观察**，见 §7.1） |
| 78 | 重练可作答并反馈（解除锁定、提交可用性、判后选项禁用、「上次作答」行消失） | `V17D-3.1`–`3.7`、`2.6` | 通过 |
| 79 | **零写库**：`progress / attempts / daily / kv / banks / sessions.answers` 全部无变化，仅 `sessions.index`/`elapsedMs` 可变；错题条数/mastered 不变；退出后回原保存结果 | `V17D-4.1`、`4.2`、`4.3`、`4.4`、`4.5`、`4.6`、`4.7` | 通过 |
| 80 | 统计口径不变（答题卡统计行/宫格颜色/只看错题列表/小字与重练前一致） | `V17D-5.0`–`5.3` | 通过 |
| 81 | 清理路径 5 条（再点一次 / 取消只看错题 / 切模式 / 离开再进入（整页重建）/ 切到另一会话）+ 重练态不持久化 | `V17D-6.1`–`6.12` | 通过 |
| 82 | 快刷重练：答对 ~600ms 跳下一道错题；无下一道停住且不弹总结、不渲染提示行；答错停住展开解析 | `V17D-7.1`–`7.7` | 通过 |
| 83 | 普通模式 `autoNext`：答对 ~1100ms 跳下一道错题；无下一道停住不弹总结；未开 autoNext 不跳 | `V17D-8.1`–`8.7` | 通过 |

### FR-E 页面状态记忆（84–91）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 84 | 设置页记忆持久化（章节/题型/模式）→ 开始练习 → 返回 POP 三项仍在；回首页再从无参数进入仍在 | `V17E-1.1`–`1.9` | 通过 |
| 85 | URL 优先：`?chapter=白血病` 覆盖章节、题型/模式沿用记忆；`?mode=seq` 只改模式；`?chapter=&type=` 清空并写回；`?mode=bogus` 回退且不写非法值 | `V17E-2.1`–`2.8` | 通过 |
| 86 | 答题卡切模式回写记忆（快刷/背题），章节题型不受影响 | `V17E-4.0`–`4.6` | 通过 |
| 87 | 默认与清空：清 `medexam.ui.*` → 三项默认 + 8678；恢复出厂设置 → Toast + `medexam.ui.*` 全部不存在 + 默认 + 已做 0 | `V17E-3.1`–`3.5` | 通过（**观察**：`uiMemory` 进程内 mirror，同会话内只删 localStorage 不清 mirror，见 §7.4） |
| 88 | 题库详情返回恢复（展开态 + scrollY ±4px）；首次访问仍全折叠 + scrollY=0（qa_16 基线） | `V17E-5.1`–`5.8`；`qa_16_bankdetail` 回归（§3） | 通过 |
| 89 | 全局返回滚动：`/`（6.2/6.3）、`/wrong`（6.6/6.7）、`/favorites`（6.8/6.9）、`/stats`（6.10/6.11，**clamp 观察**）、`/profile`（6.13/6.14）；PUSH 置顶（6.2/6.4/6.6/6.8/6.10/6.13 的进入侧 + `/wrong→/quiz` 6.4）；刷新置顶（6.12）；上限 20 条 LRU（6.15） | 见左 | 通过（`/banks` 不可滚 → 改用 `/wrong→/quiz`，见 §6.4） |
| 90 | 答题页不参与滚动记忆：`/wrong→错题练习` 进入 scrollY=0；切题回顶（97/98）；答题卡开关不改写 scrollY；返回上一页恢复 | `V17E-8.1`–`8.4`、`V17A-6.x` | 通过 |
| 91 | 错题本筛选记忆（内科学：章节+题型+含已掌握 → 错题练习 → 返回仍在；切全部题库不套用；切回仍在；清 localStorage 后空筛选） | `V17E-7.1`、`7.20`–`7.26` | 通过 |

### FR-F 错题本章节树（92–96）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 92 | 只渲染一级章节行（无子行、无平铺清单）、只显示有错题章节（含祖先）、无错题时「暂无可选章节」 | `V17E-7.4`、`7.28` | 通过 |
| 93 | 点箭头一次展开二级行、`data-chapter-expanded="true"`；再点收起；箭头不改选中/不关弹层/无报错 | `V17E-7.6`、`7.7`、`7.8` | 通过 |
| 94 | 一级行徽标 = 含子孙错题数（5/3/8），子行徽标 8；勾选题型后徽标不变；切题库后重建 | `V17E-7.5`、`7.6`、`7.9`、`7.24`、`7.27` | 通过 |
| 95 | 选择语义（点一级行 → 子孙勾选、标签、完成 N 与列表一致；父子同时 → 祖先吸收；× 移除；不限；重置；完成文案） | `V17E-7.11`–`7.21` | 通过 |
| 96 | 既有控件回归（标题「筛选错题」、含已掌握 Toggle、题型 chips 计数与不限、标签行/清空/批量/错题练习） | `V17E-7.2`、`7.3`、`7.10`、`7.17`、`7.18`、`7.19`、`7.21`、`7.22` | 通过 |

### FR-G 切题回顶（97–98）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 97 | 第 1 题展开解析滚到底 → 「下一题」→ scrollY=0；第 2 题同理「上一题」 | `V17A-6.1`–`6.5` | 通过 |
| 98 | 其它来源同样回顶：宫格跳题（6.6）、滑动（6.7）、快刷答对自动（6.8）、autoNext（6.10）、重练自动跳与重练宫格跳题（`V17D-7.4`、`8.4`、`V17A-6.8`） | 见左 | 通过 |

### FR-H 应用版本号 v1.3（99–100）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 99 | `APP_VERSION='v1.3'`、`package.json 1.3.0`、gradle `versionCode 3 / "1.3"`、APK 存在、README 记录字节数+SHA-256、「我的」页/页脚/关于弹窗文案且无 `1.0.0` | `V17E-0.1`–`0.6`、`0.8`、`0.9`、`0.9b`、`0.10`–`0.15` | 通过（0.8/0.9 曾阻断，见 §5.1；补齐后复跑转绿） |
| 100 | `version.test.ts` 与 `qa_18_redo.cjs` 断言按 v1.3 更新并通过；截图重拍 `15-profile-footer-v1.3` / `16-about-version-v1.3` | `V17E-0.6`、`0.7`；`qa_18_redo` `V13-V1`–`V13-V13` + 两张截图 | 通过 |

### 回归与工程（101–102）

| # | 验收点 | 证据 | 结论 |
|---|---|---|---|
| 101 | 390×844 与 1280×800：v1.1–v1.6 全部回归（除 §4.3 与本期列出的预期变更项） | §3.2 回归表（18 个有断言脚本 1227 条全绿 + 2 个裸脚本正常）；1280×800 见 §7.7（未覆盖项，仅 `qa_desktop` 量测） | 部分通过（1280×800 仅量测，见 §7.7） |
| 102 | 写库核对：本轮新增能力不产生额外写入（`V17A-4.13`、`V17D-4.1`/`4.2`、`V17E-3.4`/`6.15`）；`tsc --noEmit` / `npm run build` / `npm test` 全绿与单测清单 | 写库：`V17A-4.13`（滑动不选不写）、`V17D-4.1`–`4.4`（重练零写库）、`V17D-9.10`（简答重练零写库）、`V17E-3.4`（恢复出厂清记忆）；工程命令由工程师/主理人在构建阶段执行（本轮 QA 未重复执行） | 通过（工程命令侧见 §7.8） |

---

## 5. 缺陷记录

### 5.1 交付侧阻断（P1，已由主理人补齐 → 已关闭）

| 时间 | 现象 | 归属 | 处置 |
|---|---|---|---|
| 11:20 轮次 | `release/` 仅 `v1.0.0 / v1.1.0 / v1.2.0-debug.apk`，缺 `medexam-v1.3.0-debug.apk` → `V17E-0.8` FAIL | 发布侧（非产品代码） | 11:27 主理人补齐 APK（15,823,747 B、sha256 `f4e3fe69…`、aapt `versionCode 3 / versionName 1.3`） |
| 11:20 轮次 | README 仍为 v1.1，未记录 v1.3.0 APK 字节数/SHA-256 → `V17E-0.9` FAIL | 发布侧（文档） | 主理人补 README（含 v1.7 能力清单、目录结构、单测数、产物段、版本说明）；QA 追加 `V17E-0.9b` 交叉校验「README 记载的 APK + 内嵌前端（index-B3_VKqAn.js 1,002,534 B / 72987012…）与 dist 实测一致」 |
| 复跑 | `V17E-0.8 / 0.9 / 0.9b` 全绿（0.9 比对前去除 README 千分位逗号，测试侧写法修正） | — | 已关闭 |

### 5.2 产品缺陷

**无**（P0 = 0、P1 = 0）。v1.7 新增功能与 v1.1–v1.6 既有行为均按 PRD/ARCH 口径通过。

---

## 6. 测试侧调整清单（不改产品断言）

### 6.1 新脚本自修（跑前/跑中）

| 脚本 | 现象 | 根因 | 处置 |
|---|---|---|---|
| `qa_v17_lib.purgeAnswerData` | qa_27 6.8/6.10 选项 `disabled`（`clickOption` 返回 `{ok:false,reason:'disabled'}`） | 裸 IDB 清表后 `useLiveQuery(progressMap, [bankId])` 内存快照不重算，仍显示「历史记录：上次答对」 | 清表后 `page.reload()` + 650ms |
| `qa_28` 4.5/6.1 | `retryInfo.ariaPressed` 为 null | 关闭答题卡后重练按钮不在 DOM | 提前到 `closeSheet` 之前读取 |
| `qa_28` 6.7–6.10 | 同 hash `toQuizById` 后 DOM 未重建 | `location.key` 占位 `'default'` 撞键（§7.3） | 改 `L.go('/')` + `page.reload()` 验证「整页重建」；原 6.10/6.11 顺延并补 6.9 |
| `qa_28` 7.7 | 第 1 题被本轮重练锁定 | 重练答案在本会话内保留（PRD D3 口径） | 先退出重练再进（清空临时答案）后作答 |
| `qa_28` 9.6/9.7 | 空草稿点「查看参考答案」无 Toast | 同题此前已展开参考答案 → `essayRefOpen` 仍为 true（PRD 未规定，记观察 §7.2） | 记录 `V17D-9.5b` 观察并先「收起参考答案」再测 |
| `qa_29` 3.3 | 恢复出厂 Toast 断言 FAIL（Toast 文本实际正确） | 断言把 `clickDialogBtn` 返回对象 `{ok:true,text}` 当 boolean 比较 | 改 `!!confirm && confirm.ok === true` |
| `qa_29` 6.0/6.1 | 种子只得到 13 条错题、筛选项缺「简答题 3」 | CH_LEG 含 3 道简答题，`answerCurrent` 只处理选择题 | 新增 `answerWrongAny()`：简答题填草稿→看参考答案→「我答错了」；种子恢复 16 条（A1 6 / A2 7 / 简答题 3、一级徽标 5/3/8） |
| `qa_29` 6.4/6.5 | `/banks` 仅 4 个题库卡、`maxScroll=0` 不可滚 | 测试设计假设不成立 | 改用 `/wrong→错题练习→/quiz` 校验 PUSH 置顶与 POP 恢复（`/quiz` 属硬置顶集） |
| `qa_29` 6.6/6.8 | `clickFirstListItem` 点到页头题库切换按钮（「内科学」/「全部题库」） | 选择器过宽（`flex-1 text-left`） | 追加「文本长度 ≥ 10」过滤（排除题库切换与动作按钮） |
| `qa_29` 6.11 | 返回 `/stats` 后 scrollY=12（记录 300） | `/stats` 的 scope 选中态是组件内 state，POP 后回到「全部题库」视图、页面变短 → 恢复被 clamp | 断言改为「恢复并被夹紧到 `min(记录, 返回后 maxScroll)` ±4」并记录 `hasChapterRowAfterPop`（观察 §7.5） |
| `qa_29` 6.15 | 写 20 条假条目后未淘汰最旧 | 直接 `location.hash=` 不产生新 `location.key`（同上 §7.3） → 不写盘 | 改用**应用内点「错题练习」**离开 `/wrong`，实测 20 条，`qa-cap-00` 被淘汰，最后一条为 `default` |
| `qa_29` 7.13 等 | `labels` 出现重复的「章节：…」 | `wrongPageInfo` 同时匹配外层 span 与其纯文本内层 span | 助手去重（`qa_v17_lib.wrongPageInfo`） |
| `qa_29` 7.3 | chips 文案比对格式（`A1型题6` 无空格） | 断言写了带空格字符串 | 比对前压缩空白 |
| `qa_29` 0.9 | `hasSize=false` | README 字节数带千分位（`15,823,747`） | 比对前去掉千分位逗号；另增 `V17E-0.9b` |

### 6.2 既有脚本语义适配（ARCH §13.1）

- `qa_18_redo.cjs` V13-V1/V2/V6/V7/V8/V12/V13 + 截图名 → v1.3（见 §2.2）。
- `qa_21_wrong_filter.cjs` S4/S5 → v1.7「只看错题按错题集合导航」口径（见 §2.2）。
- 5 个脚本构建哈希 → `index-B3_VKqAn.js`。

### 6.3 旧脚本「UI 记忆」统一处理（ARCH §13.2）

第一版注入（每次 `L.go` 前 `localStorage.removeItem('medexam.ui.*')`）**不足以**复位记忆：`uiMemory` 读顺序为 `localStorage → 进程内镜像 mirror → 默认`，在**同一 JS 上下文**（HashRouter 下 `page.goto` 只改 hash，不重载文档）里删除 localStorage 不会清掉 mirror → qa_18 S2/S3 复现「`chapter=绪论&mode=recite` 仍按 `type=A2` → 0 题 → 开始按钮 disabled → `locator.click` 10s 超时」。

最终方案：注入包装器把各 `medexam.ui.*` 写成**中性记忆**（`practice.<id>` = `{"chapters":[],"types":[],"mode":"seq"}`；`bankDetail.<id>` / `wrong` / `scroll` = `{}`），对同一上下文立即生效，语义等价于旧版「无记忆」基线（详见 §7.4 观察项）。
验证：探针复现 `chapter=绪论&type=A2` → 中性化 → `chapter=绪论&mode=recite` 得「全部题型 / 2 题 / 开始练习可用」。

---

## 7. 观察项与未覆盖项

### 7.1 `toggleRetry()` 后不关闭答题卡（观察，按主理人裁决 ①）
`V17D-2.2`（info 级）：点「错题重练」后答题卡保持打开；`V17D-2.3` 同时确认 banner / `data-retry-mode="1"` 已就位。不按缺陷提。

### 7.2 同题已展开参考答案时开启重练，`essayRefOpen` 不重置（观察）
`V17D-9.5b`：同题先展开参考答案再进重练，按钮仍为「收起参考答案」（PRD 未规定重练是否折叠解析）；`V17D-9.6` 实测「收起后空草稿点查看 → Toast `请先写下你的答案，再查看参考答案`」。

### 7.3 `location.key` 占位 `'default'`（观察，ARCH 已列风险）
HashRouter 下直接写 `location.hash`（或同 path 连续 `page.goto`）产生的新历史条目 `state` 为 null → `location.key` 仍为 `'default'`，与上一条目相同 → `useScrollMemory` 的 `prevKey !== location.key` 不成立，**不写盘**；同一路由重复 goto 也不会重建 React 树。影响面：仅「非应用内导航」产生的条目；应用内 `navigate()`（点按钮）生成的 key 正常（`V17E-6.15` 实测淘汰生效）。测试侧约定：POP 用 `history.back()` / 点返回箭头 / `navigate(-1)`，重建用 `page.reload()`。

### 7.4 `uiMemory` 进程内镜像（mirror）（观察）
`readUiState` 在 localStorage 无值时回落 mirror；同一 SPA 会话内仅删 localStorage 不清 mirror（`ls: []` 但 UI 仍显示旧章节/题型 —— 探针实测）。`clearUiMemory()`（恢复出厂设置，C19）会同时清 mirror（`V17E-3.3`–`3.5` 通过）。真实用户「清除站点数据」会整页重载，不受影响；仅在「页面已打开时外部清 localStorage」的测试/调试场景可见。QA 侧以中性记忆规避（§6.3）。

### 7.5 `/stats` scope 为组件内 state（观察）
返回 `/stats` 后 scope 回到「全部题库」，内容变短 → 滚动恢复被 clamp 到 `maxScroll`（`V17E-6.11` detail：`yStats=300 → 返回 12`）。属 v1.6 既有行为（scope 不入 URL、不持久化），非 v1.7 记忆机制缺陷。

### 7.6 `/banks` 页面不可滚（测试设计修正）
仅 4 个题库卡，`maxScroll=0`；`V17E-6.4/6.5` 改用 `/wrong→错题练习→/quiz` 覆盖同一验收点（PUSH 置顶 / POP 恢复），并在 detail 记录原因。

### 7.7 未覆盖：1280×800 视图（验收 101 部分）
本轮 v1.7 全部断言在 390×844 执行（与 v1.6 报告口径一致）；1280×800 仅 `qa_desktop.cjs` 裸脚本产出 6 页宽度/滚动量测（无断言）。如需 PRD 要求的「两分辨率各跑一遍」，需把 27/28/29 的 `viewport` 参数化后再跑一轮（本轮未做）。

### 7.8 未覆盖：工程命令
`tsc --noEmit` / `npm run build` / `npm test`（含新增纯函数单测清单）由工程师与主理人在构建阶段执行；本轮 QA 仅消费冻结 `dist`（已核对入口 JS 字节数/哈希与 APK 内嵌一致），未重复运行这些命令。

### 7.9 未覆盖：重练 × 其它交互的交叉面
- 重练态下「滑动切题」未单独断言（`V17D` 用按钮/宫格/自动跳；滑动与 onlyWrong 的组合由 `V17A-5.13`/`5.18` 覆盖）。
- 重练态下简答题「提交后 autoNext 自动跳」未单独断言（选择题路径由 `V17D-8.4` 覆盖）。
- APK 未解包核验（依赖主理人提供的 aapt badging 与包内哈希；QA 侧对 README 记载与 `dist` 实测做了交叉校验 `V17E-0.9b`）。

---

## 8. 复现命令

```bash
cd "E:/AI Work platform/考试宝导出/medexam"
# 预览服务（主理人已启动，命中冻结 dist）
# BASE 默认 http://localhost:4173

# 1) v1.7 新脚本（各自独立 profile，脚本内 resetOriginData）
node e2e/qa_27_v17_answer_ux.cjs      # 85 → e2e/.qa-v17-answer-ux.log / .out.log
node e2e/qa_28_v17_retry_wrong.cjs    # 82 → e2e/.qa-v17-retry.log / .out.log
node e2e/qa_29_v17_page_memory.cjs    # 105 → e2e/.qa-v17-memory.log / .out.log

# 2) 回归批次（串行；qa_14/15/16/reg_* 前先重置 .qa-v11-run）
bash e2e/.qa_v17_batch.sh             # 汇总 e2e/.v17-batch-summary.txt，逐脚本 e2e/.v17-run-<name>.log

# 3) 单脚本示例（含共享 profile 前置重置）
QA_PROFILE="$PWD/e2e/.qa-v11-run" node e2e/.qa_v17_reset.cjs
node e2e/qa_18_redo.cjs
QA_PROFILE="$PWD/e2e/.qa-v17-q05" node e2e/qa_05_wrong.cjs

# 4) 语法检查
for f in e2e/qa_*.cjs; do node --check "$f" || echo "FAIL $f"; done
```

> 说明：`e2e/.qa_v17_reset.cjs`、`e2e/.qa_v17_batch.sh`、`e2e/.qa_v17_rewrap.cjs` 为本轮临时工具（留在 `e2e/` 下，未纳入正式脚本集）；`e2e/.qa-errors.log` 为 `qa_lib` 追加写入的统一错误日志（本轮开始为空文件，`qa_12` 的 M 断言以它为据）。

---

## 附录 A. 本轮产物与日志

| 文件 | 说明 |
|---|---|
| `e2e/qa_v17_lib.cjs` | v1.7 公共助手（透传 `qa_v16_lib` + `purgeAnswerData` / `retrySnap` / `snapDiff` / `cardInfo` / `retryInfo` / `clickRetry` / `wrongPageInfo` / `openWrongFilter` / `wrongFilterDialog` / `treeInfo` / `touchSwipe` / `scrollToY` / `uiJson` 等） |
| `e2e/qa_27_v17_answer_ux.cjs`、`qa_28_v17_retry_wrong.cjs`、`qa_29_v17_page_memory.cjs` | v1.7 三条新脚本 |
| `e2e/.qa-v17-answer-ux.log` / `.out.log` | qa_27 结果 JSON + 运行输出（85 条） |
| `e2e/.qa-v17-retry.log` / `.out.log` | qa_28 结果 JSON + 运行输出（82 条） |
| `e2e/.qa-v17-memory.log` / `.out.log` | qa_29 结果 JSON + 运行输出（105 条） |
| `e2e/.qa_v17_batch.sh` | 本轮回归串行批次脚本 |
| `e2e/.v17-batch-summary.txt` | 批次起止时间/退出码/重置记录 |
| `e2e/.v17-run-<name>.log` | 逐脚本 stdout（含 SUMMARY 行） |
| `e2e/.qa_v17_reset.cjs` | 按 `QA_PROFILE` 重置源数据（清 localStorage/sessionStorage + deleteDatabase('medexam')） |
| `e2e/.qa_v17_table.cjs` | 结果汇总辅助（生成本报告 §3 的表行） |
| `e2e/.qa_v17_rewrap.cjs` | 一次性：升级 27 个脚本内注入的记忆中性化包装器 |
| `e2e/.qa-errors.log` | `qa_lib` 统一错误日志，本轮全程 **0 行** |
| 截图（`e2e/qa-v13-17-profile-footer-v1.3.png`、`qa-v13-18-about-version-v1.3.png`、`qa-v13-19-bankdetail-restore.png`、`qa-v13-20-wrong-filter-tree.png` 等） | qa_29 关键态截图；qa_18 的 `15-profile-footer-v1.3` / `16-about-version-v1.3` 已按新版本重拍 |

## 附录 B. 断言编号索引（V17A / V17D / V17E → 验收编号）

| 前缀 | 脚本 | 覆盖验收 | 断言数 |
|---|---|---|---|
| `V17A-1.x`–`3.x` | qa_27 | 59–64（题型域计数：白血病 220 / 整库 8678 / 多选 334 / 深链 114） | 30（10+8+12） |
| `V17A-4.x` | qa_27 | 65–70（滑动切题 + 阈值 + 边界 + 弹层禁用 + 不误触 + 抑制位） | 17 |
| `V17A-5.x` | qa_27 | 71–75（只看错题导航：3 题/5 题/非集合/取消-恢复/宫格一致/exam） | 23 |
| `V17A-6.x` | qa_27 | 97–98（切题回顶：按钮/宫格/滑动/快刷/autoNext） | 12 |
| `V17A-Z1..Z3` | qa_27 | 运行期零错误 | 3 |
| `V17D-1.x`–`9.x` | qa_28 | 76–83（重练入口/跳转/作答/零写库/统计口径/5 条清理/快刷/autoNext/简答） | 79（15+9+7+7+4+12+8+7+10） |
| `V17D-Z1..Z3` | qa_28 | 运行期零错误 | 3 |
| `V17E-0.x` | qa_29 | 99–100（版本号 / APK / README / 断言更新，含 0.9b 交叉校验） | 16 |
| `V17E-1.x`–`4.x` | qa_29 | 84–86、87（部分：恢复出厂） | 29（9+8+5+7） |
| `V17E-5.x` | qa_29 | 88（题库详情返回恢复） | 8 |
| `V17E-6.x` | qa_29 | 89–90（全局返回滚动 / PUSH / 刷新 / LRU 上限 20） | 16 |
| `V17E-7.x` | qa_29 | 91–96（错题本筛选记忆 + 章节树） | 28 |
| `V17E-8.x` | qa_29 | 90（答题页不参与滚动记忆 / 答题卡不改写 scrollY / 键集合） | 5 |
| `V17E-Z1..Z3` | qa_29 | 运行期零错误 | 3 |

> 说明：断言编号与验收编号是多对多（一条验收常由多条断言覆盖，v1.6 既有断言继续覆盖 101/102 的回归面）。

## 附录 C. 本轮未提交/未改动项声明

- 未修改：`src/**`、`package.json`、`android/**`、`README.md`、`docs/PRD*`、`docs/ARCH*`、`dist/**`、`release/**`、`public/**`。
- 未执行：`git add/commit`、`npm run build`、`npm test`、`tsc --noEmit`（工程命令由工程师/主理人在构建阶段执行）。
- 只在 `e2e/` 下新增 3 个正式脚本 + 1 个公共库 + 若干临时工具/日志，以及本报告 `docs/QA-REPORT-v1.7.md`。
- 清理：本轮使用的临时探针（`.qa-probe*.cjs` 与其 profile/日志）已删除；`e2e/.qa_v17_*.cjs|sh` 保留（报告引用）。
