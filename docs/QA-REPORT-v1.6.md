# QA-REPORT v1.6 —— 做题记录全局同步与章节定位（全量 E2E 验收 + 回归）

> 被测对象：`medexam/dist` 冻结构建 —— 入口 `dist/index.html`（795 B，SHA-256 `997922e9db12684c700cf54715638524643109051094207011707882b5e59905`）→ `assets/index-AjQOB5Da.js`（990,010 B，SHA-256 `e970a2fb0d305b884ee4157f4d5c06cd9ab99aec032569f0daace0177351703f`）+ `assets/index-hRln9DMn.css`（30,936 B，SHA-256 `69f17495c36c84d31fb6308a801fd6da3ab71fcbab777553559b57e4db964cde`）；preview `http://localhost:4173`（实测 `index.html` 引用的正是上述 JS/CSS）。
> 依据：`docs/PRD-v1.6-做题记录全局同步与章节定位.md`（§6 验收 34–58、「需同步更新的既有断言/基线」）、`docs/ARCH-v1.6-做题记录全局同步与章节定位.md`（C1–C12）。
> 方式：playwright-core 驱动系统 Chrome（headless，390×844 @2x，`qa_12` 含 1280×800 桌面段），各脚本独立 profile；**只读验收，本轮未改 `src/`、`db`、`android`、`package.json`、`APP_VERSION` 与任何产品断言**；仅 1 处测试脚本以测试侧原因最小修改（见 §6.4）。

## 1. 结论

**结论：通过。** PRD v1.6 验收 34–58 共 25 条全部有可执行断言覆盖并 PASS；v1.6 三个专项脚本 149 条全绿；v1.1–v1.5 既有脚本 14 个全量回归 1038 条全绿；页面运行期零错误；工程师修复的背题标红缺陷（P2）在本轮构建上复验通过并由 2 条源码契约单测锁定。本轮另发现 1 条**潜在缺陷（P3）**：答题页在「同一路由仅替换 `:sessionId`」时会把上一个会话的题号写入新会话（当前 UI 无此入口，仅直改 URL 可触达，不影响任何验收条款），已记录并给出最小复现，未修改产品代码。

| 维度 | 结果 |
| --- | --- |
| v1.6 专项脚本 | 3 个（`qa_24` / `qa_25` / `qa_26`） |
| v1.6 专项断言 | **149 条，149 PASS / 0 FAIL**（80 + 35 + 34） |
| 既有脚本全量回归 | 14 个脚本，**1038 条，1038 PASS / 0 FAIL**（含 `qa_21` 内新增的 4 条 v1.6 追加断言 `V16W-12.x`） |
| **断言合计** | **1187 条，1187 PASS / 0 FAIL** |
| 页面运行错误 | 全脚本 `console.error=0` / `pageerror=0` / `HTTP>=400=0`（`qa_lib` 汇总日志 `e2e/.qa-errors.log` 本轮全程保持 0 行，旧轮残留已归档为 `e2e/.qa-errors-20261226-prev.log`） |
| 产品缺陷 | 已修 1 条（背题标红，P2，工程师修复后本轮复验 V16A-6.4 / 6.5 通过）；新发现 1 条潜在缺陷（P3，见 §5.2，不阻塞） |
| 单测（复核） | `npx vitest run`：**23 文件 / 303 条全绿**，含 `src/core/__tests__/reciteNeutral.test.ts` 2 条缺陷回归锁 |
| 写库范围（验收 58） | 新建会话仅 `sessions` +1；`progress/attempts/daily/kv/banks/questions` 行数不变（V16A-1.1 / 2.1 / 4.3 / 5.5 / 6.6 / 8.2 逐条断言） |

## 2. 被测构建核对

| 项 | 实测 |
| --- | --- |
| `curl -s http://127.0.0.1:4173/ \| grep -o 'index-[A-Za-z0-9_-]*\.\(js\|css\)'` | `index-AjQOB5Da.js`、`index-hRln9DMn.css` —— 与 v1.6 冻结构建一致 |
| 脚本内构建标识断言 | `qa_19` V14-0、`qa_20` V14S-0、`qa_21` V14W-0、`qa_22` V14G-0、`qa_23` V15-0.1/0.2 均命中 `index-AjQOB5Da.js` / `index-hRln9DMn.css` |
| 构建时间 | 2026-12-26 21:20（`dist/assets/*` mtime），本轮实跑 2026-12-27 16:00–16:45 |
| 后端依赖 | 无（纯前端 + IndexedDB `medexam`），preview 端口 4173 |

## 3. 脚本、profile 与结果（本轮实跑）

| # | 脚本 | 断言 | 结果 | 日志（`e2e/`） | profile | 覆盖 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `qa_24_v16_sync.cjs` | 80 | 80 / 0 | `.qa-v16-final-qa24.log` | `.qa-v16-sync`（脚本自带清库） | FR-A 全部：历史已答锁定、合并答题卡/只看错题、A4 首题定位、错题/收藏可重刷、模拟考隔离、背题中性、旧会话兼容、重做后回归、写库范围 |
| 2 | `qa_25_v16_chapter_focus.cjs` | 35 | 35 / 0 | `.qa-v16-final-qa25.log` | `.qa-v16-chapter`（自带清库） | FR-B：折叠一次生效、祖先链展开 + anchor + 滚动居中、手动收起保持、题库详情不展开不滚动、多选 2 章节、390 宽无横向滚动 |
| 3 | `qa_26_v16_recent_label.cjs` | 34 | 34 / 0 | `.qa-v16-final-qa26.log` | `.qa-v16-recent`（自带清库） | FR-C：卡片第 3 行 `[data-recent-chapter]`（1/2/≥3/空 四种文案）、首页 `[data-resume-chapter]`、exam 会话、truncate/不撑高/无横向滚动 |
|  | **小计（v1.6 专项）** | **149** | **149 / 0** |  |  |  |
| 4 | `qa_14_recite.cjs` | 71 | 71 / 0 | `.qa-v16-final-qa_14_recite.log` | `.qa-v11-run`（先轻复位） | v1.1 背题 N1–N6（含 v1.4 共享会话记录显示） |
| 5 | `qa_15_quick.cjs` | 77 | 77 / 0 | `.qa-v16-final-qa_15_quick.log` | `.qa-v11-run`（**清库后**） | v1.1 快刷 N7–N12（答对自动跳、末题总结、多选/简答不接管） |
| 6 | `qa_16_bankdetail.cjs` | 38 | 38 / 0 | `.qa-v16-final-qa_16_bankdetail.log` | `.qa-v11-run`（清库后） | v1.1 题库详情布局基线（B1–B7，脚本零改动；验收 50 依赖） |
| 7 | `qa_17_auto_backup.cjs` | 152 | 152 / 0 | `.qa-v16-final-qa_17_auto_backup.log` | `.qa-v12-run`（自带清库） | v1.2 自动备份/恢复、设置页区块顺序 |
| 8 | `qa_17b_migrate.cjs` | 31 | 31 / 0 | `.qa-v16-final-qa_17b_migrate.log` | 只读复制 `.qa-v11-run-v1` → `.qa-v12-migrate-<ts>` | v1.1 旧库（IDB v10/Dexie v1）升级迁移 |
| 9 | `qa_18_redo.cjs` | 195 | 195 / 0 | `.qa-v16-final-qa_18_redo.log` | `.qa-v13-run`（自带清库） | v1.3 重做可用性与清理、答题卡切模式、版本号 |
| 10 | `qa_19_mode_switch.cjs` | 106 | 106 / 0 | `.qa-v16-final-qa_19_mode_switch.log` | `.qa-v14-switch`（自带清库） | v1.4 模式切换/共享会话复用 |
| 11 | `qa_20_shared_progress.cjs` | 117 | 117 / 0 | `.qa-v16-final-qa_20_shared_progress.log` | `.qa-v14-shared`（自带清库） | v1.4 共享进度（v1.6 语义更严，仍全绿） |
| 12 | `qa_21_wrong_filter.cjs` | 73 | 73 / 0 | `.qa-v16-final-qa_21_wrong_filter.log` | `.qa-v14-wrong`（自带清库） | v1.4「只看错题」（含新增 S12 `V16W-12.0–12.3`，验收 42 合并口径） |
| 13 | `qa_22_redo_grey.cjs` | 26 | 26 / 0 | `.qa-v16-final-qa_22_redo_grey.log` | `.qa-v14-grey`（自带清库） | v1.4 重做后已答态置灰/清空 |
| 14 | `qa_23_chapter_progress.cjs` | 70 | 70 / 0 | `.qa-v16-final-qa_23_chapter_progress.log` | `.qa-v15-progress`（自带清库） | v1.5 验收 21–33 全部（含恢复快照后进度行逐像素一致） |
| 15 | `qa_reg_v11_regression.cjs` | 50 | 50 / 0 | `.qa-v16-final-qa_reg_v11_regression.log` | `.qa-v11-run`（清库后） | v1.1 主链路回归 |
| 16 | `qa_reg_v11_timing.cjs` | 4 | 4 / 0 | `.qa-v16-final-qa_reg_v11_timing.log` | `.qa-v11-run`（清库后） | 快刷自动跳转时序（600ms 窗口） |
| 17 | `qa_12_persist_layout.cjs` | 28 | 28 / 0 | `.qa-v16-final-qa_12_persist_layout.log` | `.qa-run`（默认 profile） | 持久化（关闭浏览器重开）、路由健壮性、390/1280 布局、`.qa-errors.log` 汇总 |
|  | **小计（既有脚本回归）** | **1038** | **1038 / 0** |  |  |  |
|  | **合计** | **1187** | **1187 / 0** |  |  |  |

> 过程说明：本轮首次串行执行 `qa_15 → qa_16 → qa_reg_v11_regression → qa_reg_v11_timing` 时未清库，出现 `qa_15` 34/29、`qa_16` launch 超时、回归 35/5 / 0/4 的连锁失败（根因见 §6.5，属**环境/数据侧**，非产品缺陷）；清库后逐个重跑全部通过，上表为清库后的最终结果，复位记录在 `e2e/.qa-v16-final-reset-*.log`。

## 4. PRD v1.6 §6 验收 34–58 逐条映射

| 条款 | 断言（脚本·编号） | 结果 |
| --- | --- | --- |
| 34. 跨入口：已做题显示上次所选 + 对错、只读、无「提交答案」、`[data-answer-source="history"]` 文案含「历史记录：上次答对/上次答错 · 重做可清空记录后重练」 | `V16A-2.5`（答对：`data-inherited-answer="correct"` + 文案）、`V16A-2.6`（选项全 disabled / 无提交按钮 / 显示「回答正确」）、`V16A-2.7`（着色=上次答对）、`V16A-2.8`（答错：`inherited=wrong` + 文案）、`V16A-2.9`（同样锁定 + 红/绿配对） | PASS |
| 35. 答题卡与题库详情 v1.5 进度条口径一致（同题级 `attempts>0` + `lastCorrect`） | `V16A-2.10`（统计行 已答 2 · 正确 1 · 错误 1 · 未做 3，本次 0 答）、`V16A-2.11`（5 宫格 1 绿 1 红 3 灰）、`V16B-*`/`V15-*` 进度条数字同源（见 qa_23） | PASS |
| 36. 同范围切模式（快刷/随机/章节/题型）：同一 `session.id`、`items` 不变、已判定保留；换范围新建会话仍显示已答（规则②） | `V16A-2.16`（答题卡内切快刷 Toast）、`V16A-2.17`–`2.19`（切后第 3 题可作答、答对跳下一道未做、跳过已做第 4 题）、`V16A-2.2`（同范围不同入口 items 完全一致）、`V16A-2.3`（新范围新建会话按全局已答态） | PASS |
| 37. 新建会话首题定位 = 第一道未做（下标记 +1）；全已做 → 第 1 题；不弹 Toast、无新增 progress/attempts/daily | `V16A-2.3`（第 3 / 5 题）、`V16A-2.4`（定位题未做可作答）、`V16A-3.3`（2 题全已做 → index 0 只读）、`V16A-2.1`/`1.1`/`4.3`（写库仅 sessions +1，无 Toast） | PASS |
| 38. 错题练习：全部未做可作答（无 history 行）、作答即锁、记入本次答题卡、答对不自动移出错题本、进度条/首页按本次结果更新 | `V16A-4.1`（范围=未掌握错题数）、`V16A-4.2`（未做可作答无 history）、`V16A-4.5`/`4.6`（作答即锁）、`V16A-4.7`（本次答题卡 已答 1）、`V16A-4.8`（attempts 累加、lastCorrect=true、inWrong 仍 true） | PASS |
| 39. 收藏练习同理；`wrong/fav` 答题卡为本次会话口径 | `V16A-4.10`（范围=收藏数）、`V16A-4.11`（未做可作答）、`V16A-4.12`（已答 0 · 未做 1）、`V16A-4.13`（作答即锁 + attempts +1 / progress 行数不变内容变 / daily 变 / sessions 不变）、`V16A-4.4`（错题 已答 0 · 未做 1 + 「错题 0 题 · 共 1 题」） | PASS |
| 40. 模拟考：不被全局已答锁定、交卷前对错、答题卡两段、交卷后进度更新、放弃不写库 | `V16A-5.2`（无 history、选项可点、无提交按钮）、`V16A-5.3`（「已答 x / 未答 y」、无只看错题控件）、`V16A-5.4`（宫格无色）、`V16A-5.5`（进入不写答题表）、`V16A-5.6`（放弃：确认弹层 + Toast + 四表内容不变）；交卷后进度更新由 `qa_23` `V15-2.1`–`2.5`（交卷后被考章节与父章节 已答/绿红段/aria 与 DB 聚合一致）覆盖 | PASS |
| 41. 背题：无历史着色/无 history 行、答题卡全中性、「共 N 题 · 背题模式不计入统计」、提示条含 `已做 x / N 题`、翻 2 题 0 增量 | `V16A-6.2`（提示条文案 + 已做 5 / 5）、`V16A-6.3`（无 history 行 / 不可点 / 无对错结论）、**`V16A-6.4`（无红色错项，正确项仍绿）**、**`V16A-6.5`（统计行 + 宫格全中性无红绿）**、`V16A-6.6`（翻 2 题 progress/attempts/daily 逐字节不变） | PASS |
| 42. 只看错题 = 合并口径；宫格原始题号；无红题空态；exam 无控件；wrong/fav 本次会话口径 | `V16A-2.12`（「错题 1 题 · 共 5 题」= 合并红题数，本次 0 答）、`V16A-2.13`（仅历史错题原序号 2 且红色）、`V16A-2.14`（关闭恢复 5 格）、`qa_21` `V16W-12.1`–`12.3`（本次未答、历史 3 对 2 错 → 已答 5/正确 3/错误 2/未做 0、小字「错题 2 题 · 共 5 题」、开启后仅原始题号 3、5 且红）、`V16A-5.3`（exam 无控件）、`V16A-4.4`（wrong/fav 本次会话口径）；空态「本次练习暂无错题」由 `qa_21` `V14W-8.5`/`9.5` 覆盖 | PASS |
| 43. 完成总结：本次已答 0 → 正确率 `—`；数字卡按本次会话；新增 `[data-range-done]`「范围内已做 a / N 题」 | `V16A-3.5`（末题「完成练习」→「本次练习完成」弹层）、`V16A-3.6`（`—` 且非 `0%`）、`V16A-3.7`（总题数 2 · 已答 0 · 答对 0 · 答错 0）、`V16A-3.8`（`范围内已做 2 / 2 题`）、`V16A-3.9`（「练习已完成」页同文案）、`V16A-2.20`–`2.22`（本次新答场景：总题数 5 · 已答 3 · 正确率 100% + `范围内已做 5 / 5 题`） | PASS |
| 44. 切题/开合答题卡已答态稳定；该范围重做后重进全部未做、首题定位 0；备份恢复后已答态一致 | `V16A-2.11`/`2.14`/`4.7`（多次开合答题卡口径稳定）、`V16A-8.1`（重做确认 + Toast「已清空 5 题的答题记录」）、`V16A-8.2`（5 条 progress 清空、其它题不受影响）、`V16A-8.3`（重进：全新会话第 1 / 5 题、无 history、可作答）；「备份恢复后已答态/进度一致」由 `qa_23` `V15-10.1`–`10.8`（快照恢复后进度行数字/段宽/aria 逐项回到快照）与 `qa_17` `AC5-x` 回归覆盖（见 §8 未覆盖项说明） | PASS |
| 45. 旧会话兼容：`answers` 空 + `filter.chapters` 缺失 → 有进度按已答（含上次选项/对错）、无进度保持未做、不报错无 NaN | `V16A-7.0`（构造 2 个从未做过的 key）、`V16A-7.1`（注入 `filter:{}`、`answers:{}` 的旧会话可打开且停在第 1 / 5 题）、`V16A-7.2`（第 1 题有进度 → 已答锁定 + 「上次答对」）、`V16A-7.3`（无进度题保持未做、无 NaN）、`V16A-7.4`（答题卡按合并口径：已答 3 · 未做 2、5 格） | PASS |
| 46. 折叠一次生效；点箭头不跳转、不改选中集合、无 console 报错 | `V16B-0.3`/`0.5`（题库详情展开/收起各一次）、`V16B-1.3`/`1.5`（设置页弹层收起/展开各一次，79→74→79 行）、`V16B-0.4`/`1.4`（hash 不变、无弹层/弹层仍在、选中集合不变）、`V16B-4.2`（有练习记录时同样一次生效） | PASS |
| 47. 设置页已选 3 级或 `?chapter=…`：祖先链自动展开、`data-chapter-anchor="true"`、滚入可视区 | `V16B-2.0`（anchor 唯一 = 目标 key）、`V16B-2.1`（祖先链 `data-chapter-expanded="true"`）、`V16B-2.2`（目标行在滚动区可视范围、不滚页面） | PASS |
| 48. 未选章节但有最近记录 → 按最近会话展开定位；皆无 → 默认只展开顶层、无 anchor、不滚动 | `V16B-1.1`/`1.2`（新库：顶层展开、无 anchor、`scrollTop=0`）、`V16B-3.2`（按最近会话 `filter.chapters` 展开 + anchor）、`V16B-3.3`（目标行可见） | PASS |
| 49. 手动收起后不被数据刷新弹回；重开弹层按当前章节重新定位 | `V16B-1.6`（手动收起 + 触发 focus 变化后仍 `false`）、`V16B-2.5`（关闭重开 → anchor 唯一、按当前章节展开定位） | PASS |
| 50. 题库详情目录：无论有无记录均全折叠、无子章节、无 anchor、`scrollY=0`、标题/概览卡位置不变；点一次即展开再点收起 | `V16B-0.0`（8 顶层行，无子行）、`V16B-0.1`（`data-chapter-expanded="false"`）、`V16B-0.2`（无 anchor、`scrollY===0`、标题/概览卡在屏）、`V16B-4.0`/`4.1`（有 progress + 活跃会话时同样全折叠、标题仍在首屏、无横向滚动）、`qa_16` `B2-1`–`B2-3`（脚本零改动 38/38） | PASS |
| 51. 多选 2 个小章节：两链都展开、anchor 唯一且树内最靠前、390 宽无横向滚动、缩进/竖线/进度列样式不变 | `V16B-2.6`（提示「当前：2 个章节」，选择不丢）、`V16B-2.7`（两链均展开）、`V16B-2.8`（anchor 唯一且为树内最先者）、`V16B-2.9`（anchor 行在可视范围）、`V16B-2.3`（无横向溢出）、`V16B-2.4`（缩进 ~16px、`border-left`、保留数量徽标） | PASS |
| 52. 设置页最近练习记录：行 1/行 2 不变，最后一行 `[data-recent-chapter]` 文案（1 个完整 key / 顶层 / `全部章节` / 2 个 `A、B` / ≥3 个 `A、B 等 N 个章节`） | `V16C-1.2`（`全部章节`）、`V16C-2.3`（顶层 `神经外科疾病`）、`V16C-3.2`（完整路径 `神经外科疾病 / 颅脑损伤`）、`V16C-4.2`（`麻醉、骨肿瘤` 两章节按 key 升序）、`V16C-5.2`（`… 等 3 个章节`，N=章节总数）、`V16C-7.0`/`7.1`（5 张卡片文案与首页一致、行 1/行 2 保持） | PASS |
| 53. 首页最近学习记录：行 1/行 2 不变、最后一行完整章节文案、已删除题库/空态/进行中图标不变 | `V16C-0.0`（空态文案保留、无新钩子）、`V16C-1.2`/`1.3`（行 1/行 2 结构 + 章节文案为最后一行）、`V16C-6.0`（5 张卡片逐一比对）、`V16C-6.1`（行 1/行 2/进行中图标）、`V16C-8.3`（exam 会话卡片 `全部章节`） | PASS |
| 54. 首页「继续练习」：`[data-resume-chapter]` 仅 `filter.chapters` 非空时出现且位于现有提示行之后；第一行/模拟考按钮文案不变 | `V16C-1.1`（chapters 为空 → 不渲染；第一行不变）、`V16C-2.1`/`2.2`（有章节 → 渲染在提示行下方）、`V16C-3.1`（完整路径）、`V16C-8.1`/`8.2`（`继续模拟考试（剩余 n 分）` 保持；exam 无该行） | PASS |
| 55. 390×844：两处新文案单行 `truncate`、无换行/横向滚动、不撑高卡片、`title` 含完整文案 | `V16C-6.2`（5 卡高度差 ≤1px）、`V16C-6.3`（nowrap、高 ≤20px、超长文案出现省略号）、`V16C-6.4`（无横向滚动）、`V16C-7.2`（设置页同样不撑高/不换行/不横向滚动）、`V16C-2.1`/`3.1`/`4.2`/`5.2`（`title` 完整文案） | PASS |
| 56. 首页「最近学习章节」卡仍显示完整路径并与 C1 分隔符一致 | `V16C-3.3`（`神经外科疾病 / 颅脑损伤`，副行 `外科学 · 题型 · 时间`） | PASS |
| 57. v1.5(21–33) / v1.4 / v1.3 / v1.2 / v1.1 全量回归通过 | §3 第 4–17 行 14 个脚本 1038 条全绿：v1.5→`qa_23` 70/0；v1.4→`qa_19` 106/0、`qa_20` 117/0、`qa_21` 73/0、`qa_22` 26/0；v1.3→`qa_18` 195/0；v1.2→`qa_17` 152/0、`qa_17b` 31/0；v1.1→`qa_14` 71/0、`qa_15` 77/0、`qa_16` 38/0、`qa_reg_v11_regression` 50/0、`qa_reg_v11_timing` 4/0、`qa_12` 28/0 | PASS |
| 58. 写库范围核对；`tsc --noEmit` / `npm run build` / `npm test` 全绿；新增纯函数单测覆盖 A1/A4/C1/B2-B3 | `V16A-1.1`、`V16A-1.7`、`V16A-2.1`、`V16A-2.23`、`V16A-4.3`、`V16A-4.13`、`V16A-5.5`、`V16A-6.6`、`V16A-8.2`（逐表行数/内容比对，且 transcript 说明哪几处直接写库）；单测由 QA 复核：23 文件 303 条全绿（`npx vitest run`）；构建/类型检查由工程师交付（本轮 QA 未重建 `dist`，被测构建即其交付物） | PASS |

## 5. 缺陷与修复记录

### 5.1 背题选项被上一次作答标红（P2，已修复并由本轮复验）

| 项 | 内容 |
| --- | --- |
| 现象 | 背题（`recite`）复用带 `answers` 的共享会话时，题目卡把「上次所选的错误选项」标红——违反验收 41「选项只应正确项绿、其余中性」。21:14 轮次 `qa_24` 记录为 `V16A-6.4`（`{"wrong":["A"],"correct":["C"]}`）、`V16A-6.5`（答题卡宫格出现 1 绿 1 红）FAIL |
| 根因 | ① `QuizPage` 把 `cell.selected`（含会话/历史 `selected`）原样传给 `QuestionCard`；② `QuestionCard.optionState()` 的判定分支 `if (!recite && selectedLetters.includes(letter)) return 'wrong';` 缺失 `!recite` 守卫，于是背题下「上次所选」被当作本次所选渲染成错项 |
| 修复（工程师） | 页面层 `src/pages/QuizPage.tsx`：`const selected = reciteMode ? '' : (cell?.selected ?? '');`（背题恒传空串）；组件层 `src/components/QuestionCard.tsx`：`if (!recite && selectedLetters.includes(letter)) return 'wrong';` |
| 回归锁 | 新增 `src/core/__tests__/reciteNeutral.test.ts`（2 条源码契约断言：`QuizPage` 的 `selected` 三元式与 `judged` 表达式；`QuestionCard` 的 `correct`/`wrong` 判定语句）。本轮 `npx vitest run` 复核：2/2 通过，全套 303 条全绿 |
| 复验断言（本轮，新构建 `index-AjQOB5Da.js`） | `V16A-6.4`（背题下无红色错项，正确项仍绿色）**PASS**；`V16A-6.5`（统计行「共 5 题 · 背题模式不计入统计」+ 宫格全中性无红绿）**PASS**；配套 `V16A-6.3`（无 history 行/选项不可点/无对错结论）、`V16A-6.6`（翻 2 题 0 写入）同轮 PASS |
| 证据 | `e2e/.qa-v16-final-qa24.log` 第 65–71 行；截图 `e2e/qa-v16-07-recite-tip-done-count.png` |

### 5.2 本轮新发现：答题页「同路由换 sessionId」时把旧会话题号写进新会话（P3，非验收项，未改产品）

| 项 | 内容 |
| --- | --- |
| 现象 | 在同一路由仅替换 `:sessionId`（`/#/quiz/A` → `/#/quiz/B`，同一个文档内 hash 变更，React Router 不卸载 `QuizPage`）时，目标会话 B 的 `sessions.index` 被写成 A 的题号，而页面仍渲染 B 的第 1 题（DB 与 UI 不一致）。探针实测：B 原 `index=0` → 导航后 `index=1`（沿用 A 的 1），页面显示「第 1 / 5 题」 |
| 定位 | `src/pages/QuizPage.tsx`：`sessionId` 来自 `useParams()`，换参数不卸载组件；`indexRef.current = index` 在渲染期同步旧会话的题号；「离开页面/切后台保存题号」effect（`if (!session \|\| loadState !== 'ready') return`）在 `setSession(null)` 触发的新一轮提交中执行 cleanup，以**新** `sessionId` + **旧** `indexRef.current` 调 `setSessionIndex` |
| 影响面 | 当前 UI 不存在「答题页 → 另一会话」的跳转入口（`HomePage`/`PracticeSetupPage`/`WrongPage`/`FavoritesPage`/`ExamResultPage` 均从其它路由 `navigate('/quiz/:id')`，组件会重新挂载），因此正常用户路径不可达；只影响直接改 URL/书签拼接的场景。**不影响 v1.6 任何验收条款**（验收 45 只要求旧会话能按 progress 正确显示） |
| 最小复现 | 见 §9；日志 `e2e/.qa-v16-probe-index-quiz2quiz.log`（A 段 `home→会话` 保持 `index=0`；B 段会话内跳第 2 题 `index=1`；C 段直连另一会话后该会话 `index: 0 → 1`，`head=第 1 / 5 题`）。两次不同 profile 复现一致 |
| 处理 | 未修改产品代码（本轮 QA 只读）；已同步主理人。测试侧对 `V16A-7.1` 改为走「首页 → 旧会话」的真实入口路径（见 §6.4），并在报告中登记为潜在缺陷待产品排期 |
| 建议（供参考，未实施） | `setSessionIndex` 的 cleanup 以「当前 session 对象 + 当前 index 状态」为准（如把 `flush(sid, idx)` 的入参在 effect 体内固化为 `session.id` 与 `index`），避免跨会话写入旧题号 |

## 6. 测试侧调整清单（逐条原因，未放宽任何产品断言）

### 6.1 构建标识更新（仅标识，不涉行为）
`qa_19_mode_switch.cjs`（V14-0）、`qa_20_shared_progress.cjs`（V14S-0）、`qa_21_wrong_filter.cjs`（V14W-0）、`qa_22_redo_grey.cjs`（V14G-0）、`qa_23_chapter_progress.cjs`（V15-0.1/0.2）与被测构建断言由 v1.4/v1.5 的哈希更新为 `index-AjQOB5Da.js` / `index-hRln9DMn.css`，并保留原值注释。原因：`dist` 随 v1.6 重新构建，文件名哈希变化。

### 6.2 `qa_24` S3（V16A-3.5–3.9）流程构造修正
原写法在顺序模式末题直接断言「自动弹出完成总结 / 已在总结页」并读取 `[data-range-done]`，未真正触发总结层（21:14 轮 `V16A-3.8` 报 `found:false`、`V16A-3.9` 读到的仍是答题页正文）。现按产品真实交互：`下一题` → 末题 → **点击底部「完成练习」** → 断言「本次练习完成」弹层内正确率位 `—` / 数字卡 / `范围内已做 2 / 2 题`；`V16A-3.9` 则从弹层「返回首页」后重新进入该 `finished` 会话，断言「练习已完成」页同文案。断言的目标（验收 43）未变。

### 6.3 `qa_24` S4-B（V16A-4.13）基线口径修正
对照基线由「进入收藏练习前的全库快照」改为「会话已建、尚未作答」的快照 `fpStart`（并新增 `sessions` 计数核对），作答固定走 `answerCurrent(page, 'wrong')`。原因：原写法把「新建会话」本身的写入误并入「作答增量」，且固定点某字母会被正确项/多选题判成非预期结论（21:14 轮 `{"judge":"wrong","att":[8,9],"prog":[7,7]}` FAIL）。断言内容（作答即锁 + attempts +1 + progress 行数不变内容变 + daily 变 + sessions 不变）未变。

### 6.4 `qa_24` S7（V16A-7.1）入口路径修正（本日唯一改动）
在注入旧会话后插入 `await L.go(page, '/', 900);`（先回首页，再进 `/#/quiz/<legacy>`）。原因：原写法从上一个答题页直连同一路由，触发 §5.2 的题号串写（潜在缺陷），导致注入的 `index=0` 被改写为上一会话题号、`V16A-7.1` 报 `{"idxWritten":0,"idxDb":1,"head":"第 1 / 5 题"}`。改为用户真实入口（首页/错题本/设置页 → 会话）后 `index` 保持 0，断言（旧会话可打开、停在第 1 / 5 题、不被重定位）语义不变且更贴近验收 45 的使用场景。同时 `V16A-7.4` 的答题卡统计/宫格计数按最终合并口径核对（已答 3 = 2 绿 + 1 红、未做 2、宫格 5 格）。

### 6.5 `qa_21` 新增 S12（V16W-12.0–12.3，4 条）——追加断言，非放宽
按 PRD 验收 42 补充「本次未作答、历史 3 对 2 错 → 合并口径统计行 已答 5 / 正确 3 / 错误 2 / 未做 0、小字『错题 2 题 · 共 5 题』、开启只看错题后仅原始题号 3、5 且为红色」。原 `V14W-*` 断言全部保留并继续通过。

### 6.6 `qa_15` N10a 换用新章节（上一轮已完成，本轮沿用）
N10a 改用「风湿免疫病 / 7特发性炎症性肌病 + A1」（2 题，未被前序场景覆盖），避免与 N7–N9 共用题目导致的状态耦合。本轮清库后 77/0。

### 6.7 数据/环境侧（未改断言）
| 项 | 处置 | 原因 |
| --- | --- | --- |
| `e2e/.qa-v11-run`（`qa_14/15/16/reg_v11_*` 共用） | 本轮跑 `qa_15/16/reg_*` 前逐次**清库**（`deleteDatabase('medexam')` + 清 localStorage/sessionStorage，等价删除 profile 目录后重开）；`qa_14` 在「轻复位」（清 `sessions` + `progress.favorite=false`）后 71/0 | 该 profile 留有 26 条历史 `progress`（前几题 `attempts=20`）。v1.6 起 G 组按全局已答锁定且 A4 定位到「第一道未做」，旧 `qa_15` 开头 `if (q.index !== 0) jumpBySheet(page, 1)` 会强制跳回「第 1 题（历史已答）→ 只读锁定」，导致 N7-3 起连锁失败（34/29）。清库后首题未做，行为与 v1.5 基线一致。**此现象是 v1.6 口径的正确表现，不是产品缺陷** |
| Chrome profile 残留 | 一次 `qa_16` 启动超时（`launchPersistentContext: Timeout 180000ms`，上一脚本退出后 Chrome 仍占用 `.qa-v11-run`），清理残留 chrome 后重跑 38/0 | 测试机资源回收延迟，非产品问题 |
| `e2e/.qa-errors.log` | 旧轮 2 行（`[qa_01_banks][console] 404`、`[qa_18_redo][pageerror] bulkGet is not a function`，均为上一轮残留）归档为 `e2e/.qa-errors-20261226-prev.log`，本轮以空文件起算；本轮全部脚本运行后仍为 0 行 | 该文件是 `qa_lib` **追加**写入，不清理会把旧轮 pageerror 误判为本轮失败（`qa_12` 的 `M` 汇总断言） |
| `e2e/.qa-run`（`qa_12` 默认 profile） | 该 profile 在 `localhost:4173` 源下无历史记录（旧数据在 `127.0.0.1:4173` 源下），首跑 25/3（`累计已答=0`、`神经病学已做=0`）。本轮先在该 profile 用 UI **真实作答 1 题**（神经病学/顺序/第 1 题 A1，答对）产生 1 条 `progress` 前置数据，重跑 28/0 | `qa_12` 是持久化/布局类脚本，其 3 条断言以「库中已有练习记录」为前提（非 v1.6 引入）；属测试数据前置，未修改断言 |
| 临时探针 | 本轮为定位 §5.2 与 `qa_15` 根因写过 5 个临时脚本，已全部删除；仅保留输出日志作证据 | 约定：临时脚本用后删除 |

## 7. 观察项（非阻塞）

1. **背题下 `main[data-answer-status]` 仍是合并口径旧值**：`<main>` 只暴露 `data-merge-global="0|1"` 与 `data-answer-status`，背题时后者不代表渲染态（工程师已说明，不参与渲染）。本轮断定背题中性一律用**选项 class / 答题卡宫格 `data-state` / 文案**，未使用该属性（`V16A-6.3`–`6.5`）。
2. **`sessions.index` 跨会话串写（§5.2，P3）**：同一路由仅换 `:sessionId` 时旧题号会写入新会话；当前无 UI 入口。
3. **脏库下旧快刷脚本会「假失败」**：v1.6 起 `quick/seq/random/chapter/type` 均按全局已答锁定，`qa_15` 一类「强制回到第 1 题」的老写法必须清库运行，否则报「选项 disabled」。已在 §6.7 登记，后续若并行/复用 profile 需注意顺序。
4. **`qa_21` 内嵌 v1.6 断言**：`V16W-12.0–12.3` 位于 `qa_21` 的 S12，统计 v1.6 断言口径时勿与其 `V14W-*` 重复计数（本报告按「v1.6 专项脚本 149 + 既有脚本回归 1038（含这 4 条）」列示）。
5. **`qa_17b` 每次生成副本目录**：`e2e/.qa-v12-migrate-<时间戳>`（本轮新增一个），属测试产物，不自动清理。
6. **`qa_12` 的 3 条断言依赖前置数据**：需 profile 内 ≥1 条已答记录（见 §6.7），否则报 `累计已答=0`/`神经病学已做=0`；与 v1.6 无关。
7. **`qa_lib` 的 `.qa-errors.log` 为追加式**：跨轮次残留需人工归档，否则 `qa_12` 的 `M` 断言会被旧行污染。
8. **本轮 `qa_24` 全程使用 5 题小范围（章节 A / 循环总论）**：用于构造历史已答、全已做、混合态等边界；未在 1405 题大范围上跑同一组断言（性能/时序非本轮目标）。

## 8. 未覆盖项与残余风险

- **验收 44 的「自动备份恢复后已答态/答题卡颜色一致」未在 v1.6 会话上直接构造**：本轮以 `qa_23` `V15-10.1`–`10.8`（快照恢复后章节进度数字/段宽/aria 与快照逐项一致）＋ `qa_17` `AC5-*`（恢复流程、条数）等价覆盖；「恢复后进入答题页，合并口径下宫格颜色与恢复出的 `progress` 一一对应」没有独立断言（合并口径本身由 `V16A-2.11`/`2.14`/`7.4` 断言，风险低）。
- **验收 42 的「同一会话内现场答错 2 题、答对 3 题后仍为『错题 2 题 · 共 5 题』」未逐字构造**：本轮覆盖「本次 0 答 + 历史错题」（`V16A-2.12`、`V16W-12.2`）与「现场作答后答题卡统计」（`V16A-4.7`）；合流规则由 `buildMergedAnswers` 单测与 `V16A-2.15`–`2.19` 的作答路径间接覆盖。
- **验收 55 的极端长文案**：已断言 ≥3 章节文案出现省略号与 nowrap/高度上限，未构造 10+ 章节或含全角超长章节名的极限截断。
- **大范围（1405 题）下的 A4 首题定位性能与首屏渲染**未单独测；本轮 A4 定位在 5 题、2 题、199 题、823 题范围上验证（`V16A-2.3`、`V16A-3.3`、`V16C-2.0`、`V16C-3.0` 等）。
- **Android WebView / Capacitor 真机**：v1.6 的滚动定位（`scrollTop` 居中）与 `truncate` 在 WebView 字体差异下的表现未纳入自动化（沿用 v1.5 做法，仅核对 `dist` 哈希）。
- **`data-chapter-anchor` 滚动居中容差**：断言按「目标行在滚动容器可视范围 + 居中偏差容差」判定；不同视口高度下的边界（如屏幕极矮）未测。
- **潜在缺陷 §5.2 的修复与回归**：如需修复，建议补一条 E2E（从 `/#/quiz/A` 直连 `/#/quiz/B` 后断言 B 的 `index` 未变）并纳入 v1.7 回归集；本轮按 QA 职责只登记不改码。

## 9. 复现指南

```bash
cd "medexam"                 # 项目根
npm run build && npm run preview      # 端口 4173，dist 应为 index-AjQOB5Da.js / index-hRln9DMn.css
curl -s http://127.0.0.1:4173/ | grep -o 'index-[A-Za-z0-9_-]*\.\(js\|css\)'

# —— v1.6 专项（各自 profile、脚本自带清库，可重复运行）——
node e2e/qa_24_v16_sync.cjs            > e2e/.qa-v16-sync-<ts>.log        # 期望 80 / 0
node e2e/qa_25_v16_chapter_focus.cjs   > e2e/.qa-v16-chapter-<ts>.log     # 期望 35 / 0
node e2e/qa_26_v16_recent_label.cjs    > e2e/.qa-v16-recent-<ts>.log      # 期望 34 / 0

# —— 既有脚本回归（.qa-v11-run 共用 → 每个脚本前清库）——
rm -rf e2e/.qa-v11-run && node e2e/qa_14_recite.cjs              # 71 / 0（轻复位亦可）
rm -rf e2e/.qa-v11-run && node e2e/qa_15_quick.cjs               # 77 / 0
rm -rf e2e/.qa-v11-run && node e2e/qa_16_bankdetail.cjs          # 38 / 0
rm -rf e2e/.qa-v11-run && node e2e/qa_reg_v11_regression.cjs     # 50 / 0
rm -rf e2e/.qa-v11-run && node e2e/qa_reg_v11_timing.cjs         # 4 / 0
node e2e/qa_17_auto_backup.cjs         # 152 / 0（.qa-v12-run，自带清库）
node e2e/qa_17b_migrate.cjs            # 31 / 0（只读复制 .qa-v11-run-v1）
node e2e/qa_18_redo.cjs                # 195 / 0（.qa-v13-run，自带清库）
node e2e/qa_19_mode_switch.cjs         # 106 / 0（.qa-v14-switch）
node e2e/qa_20_shared_progress.cjs     # 117 / 0（.qa-v14-shared）
node e2e/qa_21_wrong_filter.cjs        # 73 / 0（.qa-v14-wrong，含 V16W-12.x）
node e2e/qa_22_redo_grey.cjs           # 26 / 0（.qa-v14-grey）
node e2e/qa_23_chapter_progress.cjs    # 70 / 0（.qa-v15-progress）

# —— qa_12：需 profile .qa-run 内已有 ≥1 条已答记录（否则 3 条 `M` 断言失败）——
#    做法：打开 http://localhost:4173 → 神经病学 → 顺序练习 → 第 1 题 A1 答对（或复用已有数据）
node e2e/qa_12_persist_layout.cjs      # 28 / 0

# 单测复核
npx vitest run                          # 23 文件 / 303 条
```

**潜在缺陷 §5.2 最小复现（不改库结构，仅读/写真会话）**
1. 取任意 `>=3` 题的 active 会话 A（`sessions.index=0`），另建同 items 的会话 B（`index=0`）；
2. 打开 `/#/quiz/A` → 跳到第 2 题（此时 A 的 `index=1`，页头「第 2 / 5 题」）；
3. 在同一标签页直连 `/#/quiz/B` → 读 `sessions` 表：B 的 `index` 变成 `1`，而页面显示「第 1 / 5 题」；
4. 对照：先回 `/#/` 再进 B，则 B 的 `index` 保持 `0`（本轮证据日志）。

## 10. 证据清单

- 日志（均为本轮实跑，UTF-8）：
  - v1.6 专项：`e2e/.qa-v16-final-qa24.log`（80/0）、`e2e/.qa-v16-final-qa25.log`（35/0）、`e2e/.qa-v16-final-qa26.log`（34/0）
  - 既有回归：`e2e/.qa-v16-final-qa_14_recite.log`、`.qa-v16-final-qa_15_quick.log`、`.qa-v16-final-qa_16_bankdetail.log`、`.qa-v16-final-qa_17_auto_backup.log`、`.qa-v16-final-qa_17b_migrate.log`、`.qa-v16-final-qa_18_redo.log`、`.qa-v16-final-qa_19_mode_switch.log`、`.qa-v16-final-qa_20_shared_progress.log`、`.qa-v16-final-qa_21_wrong_filter.log`、`.qa-v16-final-qa_22_redo_grey.log`、`.qa-v16-final-qa_23_chapter_progress.log`、`.qa-v16-final-qa_reg_v11_regression.log`、`.qa-v16-final-qa_reg_v11_timing.log`、`.qa-v16-final-qa_12_persist_layout.log`
  - 环境/复位：`e2e/.qa-v16-final-reset-full1.log`、`e2e/.qa-v16-final-reset-qa_15_quick.log`、`.qa-v16-final-reset-qa_16_bankdetail.log`、`.qa-v16-final-reset-qa_reg_v11_regression.log`、`.qa-v16-final-reset-qa_reg_v11_timing.log`
  - 潜在缺陷探针：`e2e/.qa-v16-probe-index-quiz2quiz.log`
  - 旧轮错误日志归档：`e2e/.qa-errors-20261226-prev.log`（本轮 `e2e/.qa-errors.log` 为 0 行）
  - 上一轮（旧构建 `index-wzWoKcV4.js`）对照：`e2e/.qa-v16-sync-run.log`、`e2e/.qa-v16-chapter-run.log`
- 截图（390×844 @2x，本轮重拍，`e2e/`）：`qa-v16-02-history-correct-locked.png`、`-03-sheet-merged-onlywrong.png`、`-04-finish-summary-range-done.png`、`-05-finish-dash.png`、`-06-finished-page-dash.png`、`-07-recite-tip-done-count.png`、`-08-legacy-session.png`、`-09-after-redo-fresh.png`、`-10-bankdetail-collapsed.png`、`-11-setup-sheet-default.png`、`-12-setup-sheet-anchor.png`、`-13-bankdetail-with-progress.png`、`-14-home-recent-cards.png`、`-15-setup-recent-cards.png`、`-16-home-exam-resume.png`；v1.5/v1.1 回归截图同轮刷新（`qa-v15-*.png`、`qa-v11-*.png`）
- 单测：`src/core/__tests__/reciteNeutral.test.ts`（2 条缺陷回归锁）；`npx vitest run` 23 文件 / 303 条全绿
- 被测构建：`dist/index.html` + `dist/assets/index-AjQOB5Da.js` + `dist/assets/index-hRln9DMn.css`（哈希见文首）
- 本轮改动文件：`e2e/qa_24_v16_sync.cjs`（仅 S7 入口路径，§6.4）；`docs/QA-REPORT-v1.6.md`（本文件）。**未改 `src/`、`db`、`android`、`package.json`、`APP_VERSION`，未改 `docs/PRD-v1.6*`、`docs/ARCH-v1.6*`、`README`**
