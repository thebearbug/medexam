# QA 验收报告 v1.1（背题模式 / 快刷模式 / 题库详情章节目录优先）

- 角色：QA 工程师（严过关）
- 日期：2026-12-21 20:32–20:57（本地时间）
- 被测对象：`E:/AI Work platform/考试宝导出/medexam`，增量 v1.1
- 需求依据：`docs/PRD-v1.1-背题快刷与章节优先.md`、`docs/ARCH-v1.1-背题快刷与章节优先.md`
- 验收方式：真实 Chrome（playwright-core）+ 持久 profile 驱动 preview 服务，端到端操作 + IndexedDB 断言 + 截图人工目检；`npm run test` 与 `npx tsc --noEmit` 只读核对。

## 1. 结论（TL;DR）

| 项 | 结果 |
|---|---|
| E2E 断言总数 | **239 条，全部 PASS，0 FAIL**（qa_14 70 / qa_15 77 / qa_16 38 / qa_reg 50 / qa_reg_timing 4） |
| 单元测试（R1） | `npm run test`：**12 文件 / 145 用例 全绿**；`npx tsc --noEmit`：**exit 0，无输出** |
| console.error / pageerror / HTTP≥400（R4） | **0 / 0 / 0**（5 个脚本累计，全程无资源 4xx/5xx） |
| 阻塞缺陷 | **无**（0 个 source bug，0 个需返工项） |
| 建议 | **通过验收**；本报告"已知问题/观察"中 1 条与清单预期不一致的行为性差异（N6-6，非阻塞）需主理人确认口径 |

> 说明：本轮不存在"测试断言错 → 交 Engineer 修源码"的情形。首轮出现在脚本自身的 3 处判断错误（DOM 顺序比较方向、章节节点名不含路径前缀、全科医学单层章节），均已自行修正后重跑，未改 `src/**`。

## 2. 环境

| 项 | 值 |
|---|---|
| BASE | `http://localhost:4173`（preview，全程可用，未杀/未重启） |
| 被测构建 | `dist/index.html` → **`assets/index-BV0mF8bU.js`**（20:34:04 构建；变更 B 最新布局）；本轮**未执行 `npm run build`** |
| 浏览器 | 系统 Chrome `C:/Program Files/Google/Chrome/Application/chrome.exe`（headless，`--no-sandbox`） |
| 视口 | 手机 390×844，deviceScaleFactor 2；桌面 1280×800（B7，同一持久 ctx + `setViewportSize`） |
| profile | `e2e/.qa-v11-run`（独立新建；由 `e2e/qa_reg_v11_lib.cjs` 通过 `QA_PROFILE` 注入，未复用 `.qa-v11` / `.qa-run`） |
| 数据库 | IndexedDB `medexam`（内置 4 库已 seed：外科学 8000 / 内科学 8678 / 全科医学概论 1328 / 神经病学 2707） |
| Node | v22.23.4 |

### 2.1 本轮新增脚本（均在 `e2e/`，未修改任何旧脚本与 `src/**`）

| 脚本 | 覆盖 | 断言 | 运行时段 |
|---|---|---|---|
| `e2e/qa_reg_v11_lib.cjs` | 公共助手：独立 profile、IndexedDB 快照、当前题读取、选项状态、弹层/答题卡操作、首页指标解析 | — | — |
| `e2e/qa_14_recite.cjs` | N1（模式注册与入口）、N2、N3、N4、N5a（X 型背题）、N6、N5b（简答背题） | 70 PASS | 20:37–20:39 |
| `e2e/qa_15_quick.cjs` | N7、N8、N10a、N10b、N11、N12、N9（防抖/边界/autoNext） | 77 PASS | 20:42–20:45 |
| `e2e/qa_16_bankdetail.cjs` | B1–B7（新布局：完整概览卡 → 章节目录 → 题型分类） | 38 PASS | 20:50–20:51（39s） |
| `e2e/qa_reg_v11_regression.cjs` | R2a/R2b/R2c（顺序练习、autoNext、错题/收藏入口）、N13（模拟考）、R3、R4 | 50 PASS | 20:52–20:54 |
| `e2e/qa_reg_v11_timing.cjs` | 自动跳转时延实测（600ms / 1100ms 精确数值） | 4 PASS | 20:55 |

截图：`e2e/qa-v11-07-N1-*.png`、`qa-v11-08..48-*.png`、`qa-v11-desktop-bankdetail.png`（共 41 张，本轮产出）。
`qa-v11-01..06-*.png`、`qa-v11-07-bankdetail-v2.png` 为主理人冒烟脚本既有产物，未改动。

## 3. 结果总表

### 3.1 变更 A（N1–N13）

| 编号 | 描述 | 结果 | 关键证据 |
|---|---|---|---|
| N1 | 模式注册与入口（9 模式顺序/文案、深链预选、UI 弹层起练、首页最近记录与继续、退出后继续入口） | **PASS** 16/16 | 弹层顺序索引 `[0,1,2,3,4,5,6,7,8]` 命中 顺序练习→…→模拟考试；背题副文案"直接显示正确答案与解析，快速记忆；不计入答题统计"、快刷副文案"选完立即判分：答对自动下一题，答错停下看解析"；`?mode=recite` / `?mode=quick` + 章节+题型 → 均显示「当前范围 535 题」「模式：背题模式/快刷模式」；UI 弹层点选两种模式 → 会话 `mode=recite/quick`；首页最近记录含「背题」「快刷」徽标 + 「继续练习」；`qa-v11-07-N1-mode-sheet.png` `08-N1-home-recent.png` |
| N2 | 背题-选择题（答案条/解析/绿项/禁点/无提交/提示/翻页/末题文案） | **PASS** 15/15（含准备 1 条） | 「正确答案：A」+「答案解析」零点击即现；正确项 `bg-green-50`、其余 `idle`、全部 `disabled`；无「尚未作答/回答正确/回答错误/你的答案」「提交答案」；提示行可见；`b.click()+dispatchEvent` 强点全部选项后 **页面文本与选项 class 完全相等**、`attempts/progress/answers` 不变；末题按钮 `完成背题`；`qa-v11-09-recite-q1.png` `10-recite-last.png` |
| N3 | 背题-不写统计 | **PASS** 12/12 | 翻 5 题 + 收藏 1 题前后：`attempts` 条数不变、`daily.today{attempts,correct,durationMs}` 完全相同、`inWrong` 行数不变、5 题 `progress.attempts/wrongCount/inWrong` 均不变；仅 `favorite` 变 true、`sessions.index` 1→5、`updatedAt` 推进、`answerKeys=0`；首页 6 项指标与错题本计数逐项相同；`qa-v11-11-recite-fav.png` `12-home-after-recite.png` |
| N4 | 背题-答题卡/刷新 | **PASS** 7/7 | 统计行「共 535 题 · 背题模式不计入统计」；弹层文本无「已答/正确/错误/未做」；535 个题号 `green=0 red=0 neutral=535`、`ring=1` 且当前题=5；点题号 3 跳转；刷新后仍在第 3 题且答案/解析完整；`qa-v11-13-recite-answersheet.png` `14-recite-after-reload.png` |
| N5 | 背题-多选与简答 | **PASS** 13/13（N5a 4 + N5b 9） | 神经病学 `?mode=recite&type=X`（2 题）：结果条「正确答案：ABC」（题 1）/「ABCDE」（题 2），正确项全绿其余中性、全 disabled（`qa-v11-15-recite-X.png`）；外科学 `?chapter=心脏与血管外科疾病 / 胸主动脉疾病&mode=recite`（21 题，**到达方式：答题卡跳至第 7 题（首个简答）**）：无 textarea、无「查看/收起参考答案」、无「我答对了/我答错了」，直接显示「参考答案」卡 + 「答案解析」卡（`18-recite-essay.png`） |
| N6 | 背题-完成流程 | **PASS** 7/7（其中 N6-6 记录到的行为与清单预期不同，见 §5.1） | 末题点「完成背题」→ 弹层标题「本次背题完成」、内容「本次背题 2 题 / 浏览至第 2 / 2 题」、**无「正确率/答对/答错」**（`16-recite-finish.png`）；点「返回题库详情」→ `/#/bank/builtin-shenjing`；直达 `/#/quiz/<id>` → 背题完成页「背题已完成 / 本次背题 2 题：浏览至第 2 / 2 题」，无正确率（`17-recite-finished-page.png`）；**从首页最近记录点该 finished 记录 → `/#/bank/builtin-shenjing`（非背题完成页）**，见 §5.1 |
| N7 | 快刷-单选答对 | **PASS** 13/13 | 无「提交答案」；点正确项 → 绿 + 「回答正确，即将进入下一题…」→ 实测 **636ms** 后第 2 题（`qa_reg_v11_timing` T1）；`attempts` 条数 +1 且 `mode=quick/correct=true/selected=<正确字母>`、`progress.attempts +1`、`daily.attempts+1 & correct+1`、首页今日已答/累计已答各 +1；`qa-v11-19-quick-correct.png` |
| N8 | 快刷-单选答错 | **PASS** 13/13 | 错选项 `bg-red-50` + 正确项 `bg-green-50` + 「回答错误 / 正确答案：B · 你的答案：A」+ 解析卡；**等 2.2s 仍第 2 题**、无「即将进入/倒计时」；`inWrong=true`、`wrongCount +1`、`attempts +1`；`/#/wrong` 命中题干片段；点底部「下一题」→ 第 3 题；`qa-v11-21-quick-wrong.png` `22-wrongpage.png` |
| N9 | 快刷-边界与防抖 | **PASS** 13/13 | ①答对后 80ms 点「下一题」→ 最终停在第 4 题（不连跳、不越界）；②答对后 80ms 开答题卡弹层 → 1.2s 后仍在第 4 题（定时器已取消）；③同 tick `click()+click()+dispatchEvent` → `attempts` 仅 +1、`daily` 仅 +1、只前进一题；④`settings.autoNext=true`：quick 答对仍 **<1000ms（实测 636ms 口径）**、quick 答错 1.6s 不跳（普通模式会 1.1s 跳）；测试后配置已复原 `autoNext=false` |
| N10 | 快刷-末题 | **PASS** 13/13（N10a 8 + N10b 5） | 答对末题（绪论 2 题）：显示「回答正确，即将结束本次练习…」→ 实测 **628ms** 弹「本次练习完成」，URL 不变、不越界，总结 50% / 总题数 2 / 已答 2 / 答对 1 / 答错 1（`23-quick-finish-summary.png`）；答错末题（循环总论 2 题）：1.6s 停留且未弹层，点「完成练习」才弹总结 50%（`24-quick-finish-last-wrong.png`） |
| N11 | 快刷-X 型多选 | **PASS** 13/13 | 保留「提交答案」，未选时 `disabled`；点选项为多选切换（选中 2 项）；只选 AB（正确 ABC）提交 → 判错、显示解析、1.4s 不跳；第 2 题未选不可提交、全选 ABCDE 提交 → 「回答正确」+ 即将结束 → 628ms 口径内弹总结；`attempts` 两条 `mode=quick`（1 错 1 对）；`qa-v11-25-quick-X-partial-wrong.png` `26-quick-X-finish.png` |
| N12 | 快刷-简答 | **PASS** 12/12 | 外科学 chapter quick（21 题，答题卡跳第 7 题=简答）：有 textarea/「查看参考答案」/自评按钮、无「提交答案」；填答→查看参考答案→「我答对了」→「回答正确，即将进入下一题…」→ 自动到第 8 题；另一题「我答错了」→ 1.5s 停留，页面实际展示：`回答错误 / 简答题按自评结果计入统计` + 参考答案卡 + 解析卡；两次均写 `attempts(mode=quick)`；`qa-v11-27-quick-essay-ref.png` `28-quick-essay-selfwrong.png` |
| N13 | 模拟考不回归（轻量） | **PASS** 13/13 | exam 设置页（题量/时长）→ 答题页 `mode=exam`、无背题/快刷文案、无「提交答案」、倒计时 `mm:ss` 存在；点选项 1.2s 后不判分/不显示解析/不跳题；返回后首页出现「继续模拟考试」并可续做（已作答 1 题保留）；末题「交卷」→「确认交卷？」→ 成绩页含 正确题数/正确率/用时；`qa-v11-44-exam-quiz.png` `45-exam-result.png` |

### 3.2 变更 B（题库详情页）

> 用户最新口径（20:33 变更）：**PageHeader → 完整概览与操作卡 → 章节目录（默认全部折叠）→ 题型分类 → 底部统计**，「紧凑概览条」已取消。本节按该口径执行（旧口径结果已丢弃）。

| 编号 | 描述 | 结果 | 关键证据 |
|---|---|---|---|
| B1 | 390×844、scrollY=0 首屏 | **PASS** 4/4 | `scrollY=0`、`scrollWidth=390 ≤ innerWidth+1`；完整概览卡完整可见（顺序练习/随机练习按钮 bottom ≤ 844）；「章节目录」h3 top≈356 在首屏；顶层章节「呼吸系统疾病」行 top≈392 在首屏且可点（`left/right` 未溢出）；`qa-v11-30-bankdetail-neike.png` |
| B2 | 默认折叠（内科学） | **PASS** 4/4 | 初始页面文本**不含**「支气管哮喘」；渲染章节节点 = 8 个（= 内科学顶层章节数）且**无任何「 / 」子节点**；点 `aria-label="展开"` → 节点数 >8 且出现「支气管哮喘」；再点 `aria-label="收起"` → 回到 8 个顶层节点、子章节消失；`qa-v11-31-bankdetail-expanded.png` |
| B3 | 点顶层章节进练习 | **PASS** 2/2 | URL → `/#/practice/builtin-neike?chapter=%E5%91%BC%E5%90%B8%E7%B3%BB%E7%BB%9F%E7%96%BE%E7%97%85`；设置页「章节：呼吸系统疾病」「当前范围 **1405** 题」（= 该章节含子章节题数，已与题库 JSON 核对）；`34-practice-setup-chapter.png` |
| B4 | 布局顺序 + 控件可用 + 无紧凑条 | **PASS** 12/12 | DOM 顺序：概览卡 **before** 章节目录、章节目录 **before** 题型分类；`p` 中不存在「已完成 x% · 已做 m / N 题 · 正确率」紧凑条；完整卡含 进度环（svg）/共 8678 题/已做/正确率/错题/收藏/描述 + 顺序练习/随机练习/追加导入/导出/重命名/删除 6 按钮；导出弹层（xlsx/csv/json）可开可关；重命名弹窗预填「内科学」并取消（未改数据）；删除弹窗含"操作不可恢复"并取消（数据保留）；追加导入 → `/#/import?bankId=builtin-neike`；题型分类含 A1/A2/A3/B/J 题型 chips；底部「共 8 个章节 · 6 个题型分类」；`32-bankdetail-export-sheet.png` `33-bankdetail-delete-dialog.png` |
| B5 | 外科学 / 全科医学同样章节优先默认折叠 | **PASS** 6/6 | 外科学：概览卡在前、首屏可见「章节目录」+ 顶层章节，渲染节点数 = 8（数据顶层章节数 8）且无子节点；题型区保留「该题库**没有题型标记**，按顺序/随机/章节练习即可」；全科医学：概览卡在前、h3 top≈336 在首屏，渲染节点数 = 23（数据顶层章节数 23）且无子节点（**该库数据集本身仅单层章节，无子节点可展开**）；`35-bankdetail-waike.png` `36-bankdetail-quanke.png` |
| B6 | 空题库空态 | **PASS** 7/7 | 题库页「+」→「新建空题库」→ 创建 `QA空库v11-444407` → 详情章节目录区「该题库暂无题目，导入题目后会自动生成章节目录」+「去导入题目」→ 跳 `/#/import?bankId=<id>`；随后删除该空库回到 `/#/banks` 且列表不再出现；全程无报错；`37-empty-bank-detail.png` `38-import-from-empty.png` |
| B7 | 桌面 1280×800 | **PASS** 3/3 | `scrollWidth ≤ innerWidth+1` 无横向滚动；内容容器宽 480 居中（left = (1280-480)/2，误差 ≤2px）；首屏可见完整概览卡 + 章节目录 + 顶层章节；`qa-v11-desktop-bankdetail.png` |

### 3.3 回归（R1–R4）

| 编号 | 描述 | 结果 | 证据 |
|---|---|---|---|
| R1 | `npm run test` + `npx tsc --noEmit`（只读） | **PASS** | vitest：`Test Files 12 passed (12) / Tests 145 passed (145)`，20:32:47；`tsc --noEmit` exit 0 无输出。（20:34 工程师重建 dist 属预期，未由我触发） |
| R2 | 顺序练习回归（提交/对错/解析/下一题/收藏/答题卡/刷新）+ autoNext 1.1s + 错题/收藏练习入口 | **PASS** 24/24 | 提交前无对错/解析；答错 → 回答错误 + 正确答案 + 你的答案 + 绿/红 + 解析卡；答对 → 回答正确；收藏写 `favorite=true`；普通答题卡含 已答/正确/错误/未做 且可跳题；刷新后停在第 1 题且判分态保留；`/#/wrong` 收录；`autoNext` 开启（seq）实测 **1092ms** 自动跳下一题（`qa_reg_v11_timing` T3）；错题练习 `mode=wrong`、收藏练习 `mode=fav` 均可进入答题页；`qa-v11-42-seq-autonext.png` `43-fav-practice.png` |
| R3 | 首页 6 指标与 IDB 一致 + 统计页 + 错题本/收藏夹 | **PASS** 13/13 | 今日已答 = `daily.attempts`；今日正确率 = 计算值；今日时长 = `daily.durationMs`（格式化一致）；累计已答 = Σ`progress.attempts`；累计正确率 = Σ`correctCount/Σattempts`；连续学习 ≥1；错题本/收藏夹计数 = `progress(inWrong && !mastered)` / `favorite`；统计页有「学习趋势」，选「内科学」后出现「章节正确率（薄弱优先 Top 10）」「题型正确率」且非空；错题本/收藏夹列表正常；`46-home-metrics.png` `47-stats-bank.png` `48-favorites.png` |
| R4 | 日志与目检 | **PASS** | 5 个脚本均输出 `console.error=0 pageerror=0 http>=400=0`；人工目检 41 张新截图：蓝白风格统一、无重叠/截断、底部固定栏不遮挡正文（长解析可滚动）、背诵/快刷/详情/弹层/空态均正常 |

## 4. PRD §8 逐条映射

| PRD §8 验收项 | 对应断言 | 结果 |
|---|---|---|
| A-1 模式弹层顺序与文案 | N1-1 / N1-2 / N1-3 | PASS |
| A-2 `?mode=recite|quick` 预选 + 范围题量一致 | N1-14 / N1-15（535 = 章节∩A1） | PASS |
| A-3 背题进入即见答案+解析、选项不可点、无提交、简答只有答案与解析、X 型全绿、提示可见 | N2-1..N2-8、N5a-2/N5a-3、N5b-3..N5b-8 | PASS |
| A-4 背题不写统计（attempts/daily/progress/错题/首页 6 指标） | N3-1..N3-10 | PASS |
| A-5 退出再进回原题号；答题卡全中性、无已答/正确/错误 | N4-1..N4-7 | PASS |
| A-6 快刷单选点选即判分、0.6s 自动跳、落库 +1、首页同步 | N7-2..N7-12、timing T1（636ms） | PASS |
| A-7 答错 → 绿/红+结果条+解析、2s 停留、错题本 | N8-2..N8-11 | PASS |
| A-8 末题答对不越界 0.6s 弹总结；答错停留点完成练习 | N10a-4..N10a-7、N10b-2..N10b-4、timing T2（628ms） | PASS |
| A-9 0.6s 内下一题/答题卡/返回不连跳；连点只 1 条 attempts | N9-1..N9-8 | PASS（返回路径由同一 `goTo/handleBack → clearAutoNext` 收敛，未单独断言） |
| A-10 X 型仍显示提交、未选不可提交、对跳错停；简答行为标注 | N11-2..N11-12、N12-2..N12-11 | PASS（简答采纳 PRD §4.4 首选方案：自评对→自动跳 / 错→停留，已在交付说明标注） |
| A-11 recite/quick 出现在最近记录并可继续；exam 一致 | N1-10..N1-13、N6-6、N13-1..N13-12 | PASS（N6-6 记录行为差异，见 §5.1） |
| A-12 tsc / build / test | R1（test 145 + tsc 0；未跑 build，由主理人/工程师已完成 20:34 构建） | PASS |
| B-13 390×844 scrollY=0 首屏见章节目录标题与顶层章节；默认无子章节；点箭头才展开 | B1-2..B1-4、B2-1..B2-3 | PASS |
| B-14 点顶层章节 → practice?chapter=… 题量正确 | B3-1、B3-2（1405） | PASS |
| B-15 概览卡/顺序/随机/追加导入/导出/重命名/删除/题型分类/底部统计齐全可用 | B4-4..B4-12 | PASS |
| B-16 空题库空态 + 去导入题目 | B6-4..B6-6 | PASS |
| B-17 长名不溢出、桌面宽度正常、无横向滚动 | B1-1、B4/B7-1、B7-2 | PASS（长名极端用例未覆盖，见 §6） |

## 5. 已知问题 / 观察

**FAIL 详情：无（0 项）。** 以下为行为性差异与产品观察，均不阻塞验收。

### 5.1 行为差异（需主理人确认口径，非源码缺陷判定）
- **N6-6：finished 背题会话从首页「最近学习记录」点击 → 落到 `/#/bank/<id>`，而不是背题完成页。**
  - 复现：背题会话点「完成背题」→「返回题库详情」→ 回首页 → 点最近记录中「神经病学 · 背题模式」→ URL 变为 `/#/bank/builtin-shenjing`。
  - 期望（清单 N6 原文）：显示背题完成页。实际：题库详情页。
  - 位置：`src/pages/HomePage.tsx:151-161`（`handleRecentClick`：`status !== 'active'` 且 `mode !== 'exam'` → `navigate('/bank/'+bankId)`，为 v1.0 既有行为，对 seq/quick 等其他模式同样生效）。
  - 背题完成页本身存在且正确（`src/pages/QuizPage.tsx:603-623`），仅可通过 `/#/quiz/<id>` 直达（N6-5 PASS）。
  - 判定：PRD §3.4 / §8.5 未要求"完成后从最近记录可回看完成页"，v1.0 口径下 finished 非模拟考会话一律回题库详情，故**不作为 FAIL**，记为口径待确认。若需改：HomePage 对 `s.mode==='recite' && s.status==='finished'` 增加 `navigate('/quiz/'+s.id)`（1 处 3 行，不改数据层）。

### 5.2 产品观察（非阻塞）
1. **背题不计入「今日学习时长」**：实测 `daily.durationMs` 在背题浏览 5 题后完全不变（PRD §9.5 既定口径）。用户背题 10 分钟，首页「今日时长」不变，可能引起疑问；建议 v1.2 单列「背题时长」。
2. **快刷简答自评答错的实际展示**：结果条为「回答错误 / 简答题按自评结果计入统计」+ 参考答案卡 + 解析卡（`qa-v11-28`）。语义正确，但"回答错误"对主观题略生硬，可考虑改「自评未通过」。
3. **答题卡弹层会取消快刷自动跳转**（PRD §4.5 要求）：答对后 0.6s 内开答题卡 → 关闭后停在本已判定题、不补跳，用户需再点「下一题」。符合规范，仅提示交互预期。
4. **全科医学概论题库数据只有单层章节**（1328 题全为 depth=1），因此该库"默认折叠"无可展开对象；折叠能力已在 内科学（8 顶层 / chapterOrder 145 条）/ 外科学（8 顶层 / chapterOrder 71 条）实测。
5. **题型徽标文案**：外科学题目在答题页显示「未分类 / 简答/主观题」，与 v1.0 一致，未受本次改动影响。
6. **`settings.autoNext` 与快刷解耦**：实测 autoNext=true 时 quick 仍 636ms、答错不跳，且测试后已复原为 false，未污染用户设置。
7. **首次进入 seed 约 6–8 秒**（启动页），本轮 profile 首次加载耗时与此一致，非回归问题。

## 6. 未覆盖项（明确列出，未编造 PASS）

1. **v1.0 既有 378 条断言未全量重跑**：本轮只做核心回归（R2/R3/N13 + 单测 145）。原因：`qa_01..qa_13` 中 `qa_10_bankadmin.cjs`、`qa_12_persist_layout.cjs`、`qa_03_groups_images.cjs` 含对题库详情「元素顺序/首屏高度」的旧断言（变更 B 后必然失效），按约束本轮**不修改旧脚本**，需主理人决定是否另行更新这些脚本的基线断言后重跑。
2. **长题库名 / 长章节名溢出**（PRD §8-B17 后半）：未构造超长名称用例；仅验证默认数据下 390 与 1280 无横向溢出、`truncate` 类生效（目检）。
3. **背题下 A3/A4 共用材料、B 型共用选项、图片题渲染**（PRD §3.1 提及复用现有材料卡）：未针对性用例（recite 实测范围为 A1 单题、X 型、外科学简答）。
4. **背题下的字号弹层 / 题目信息弹窗**：仅断言底部栏与顶部按钮存在（N2-8），未逐个打开弹层验证。
5. **快刷「答题卡点击题号跳题」在 0.6s 窗口内的防连跳**：已测「打开答题卡弹层取消跳转」（N9-4）与「手动下一题」（N9-1），题号跳题走同一 `goTo → clearAutoNext` 路径，未单独断言。
6. **返回键（Android 硬件返回 / `useBackStack`）在背题·快刷下的行为**、**跨刷新/切后台 elapsedMs 累积**：未测。
7. **Android WebView / Capacitor 端**：本轮仅 Web preview（手机视口）。
8. **导入题库 + 章节目录联动**（导入后章节目录自动生成）：仅验证空库跳转导入页，未执行实际导入后回看章节树。
9. **性能**：8678 题题库详情页首屏加载/章节树渲染耗时未做量化（仅体感 <2s）。

## 7. 复现指南

```bash
cd "E:/AI Work platform/考试宝导出/medexam"
node e2e/qa_14_recite.cjs            # N1-N6（70 断言）
node e2e/qa_15_quick.cjs             # N7-N12（77 断言）
node e2e/qa_16_bankdetail.cjs        # B1-B7（38 断言）
node e2e/qa_reg_v11_regression.cjs   # R2/N13/R3/R4（50 断言）
node e2e/qa_reg_v11_timing.cjs       # 600ms/1100ms 时延（4 断言）
npm run test && npx tsc --noEmit     # R1
```

- 全部脚本复用 profile `e2e/.qa-v11-run`（`qa_reg_v11_lib.cjs` 内置注入），可重复运行；`qa_14/qa_15` 会在开头清空 `sessions` 表（不动 progress/attempts/daily），`qa_reg_v11_timing` 同理。
- 脚本自带 `PASS/FAIL` 逐条输出与 `console.error / pageerror / HTTP≥400` 计数汇总；失败不中断后续区块（分节 try/catch）。
- 执行时请勿同时运行其他占用同一 profile 的脚本（Chrome 持久 profile 单实例）。建议验收前确认 `dist/index.html` 引用的 `index-*.js` 与报告一致（本轮为 `index-BV0mF8bU.js`，20:34:04）。
