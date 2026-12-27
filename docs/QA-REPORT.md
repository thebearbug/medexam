# 医考智练（medexam）E2E 验收报告

- 验收角色：QA 工程师（Edward）
- 验收日期：2026-12-21
- 被测对象：已构建的 `dist`（`vite preview`，`http://localhost:4173`）
- 验收方式：真实 Chrome（`playwright-core` + 系统 Chrome，headless）+ 独立持久 profile，全部断言基于真实 UI 操作与 IndexedDB 实测值
- **总结论：通过。** 12 个 E2E 脚本、**378 条断言全部 PASS，0 条 FAIL**；未发现阻塞级缺陷。存在 1 项已知问题（解析文本内联 Markdown 未渲染，工程师在修，不计 FAIL）与若干非阻塞观察（见第 6 节）。

---

## 1. 验收环境与方法

| 项目 | 内容 |
| --- | --- |
| 项目根 | `E:/AI Work platform/考试宝导出/medexam` |
| 系统 / 运行时 | Windows，Git Bash，Node v22.23.4 |
| 被测服务 | `http://localhost:4173`（既有进程，验收期间未重启、未 kill） |
| 浏览器 | `C:/Program Files/Google/Chrome/Application/chrome.exe`（系统 Chrome，headless） |
| 驱动方式 | `playwright-core` `chromium.launchPersistentContext`，`args: ['--no-sandbox']`，`acceptDownloads: true` |
| 视口 | 手机 `390x844`，`deviceScaleFactor: 2`；桌面限宽检查时切 `1280x800` |
| Profile | `e2e/.qa-run`（独立目录；未触碰 `.profile` / `.profile2` / `.qa-profile`） |
| 公共库 | `e2e/qa_lib.cjs`（启动、等待、Toast/弹层辅助、IndexedDB 直读、断言记录器） |
| 脚本命名 | `e2e/qa_*.cjs`，截图 `e2e/qa-*.png`，输出 `e2e/.qa-09.out`、`.qa-10.out`、`.qa-11.out`、`.qa-12.out` |
| 改动范围 | 仅新增 `e2e/qa_*.cjs`、`e2e/qa-*.png`、测试用临时文件与 `docs/QA-REPORT.md`；**未修改** `src/**`、`public/**`、`android/**` 及任何配置文件 |

运行方式（按顺序、共用同一 profile）：

```bash
node e2e/qa_01_banks.cjs
node e2e/qa_02_quiz.cjs
node e2e/qa_03_groups_images.cjs
node e2e/qa_04_sheet_persist.cjs
node e2e/qa_05_wrong.cjs
node e2e/qa_06_fav.cjs
node e2e/qa_07_stats.cjs
node e2e/qa_08_exam.cjs
node e2e/qa_09_import.cjs
node e2e/qa_10_bankadmin.cjs
node e2e/qa_11_backup.cjs
node e2e/qa_12_persist_layout.cjs
```

每个脚本输出 `PASS xxx` / `FAIL xxx: 原因` 与 `===== <script> SUMMARY: N passed / M failed =====`，并把 `console.error` / `pageerror` / `HTTP >= 400` 追加写入 `e2e/.qa-errors.log` 供 M 项汇总。

首次进入的「正在准备内置题库」启动页：`qa_lib.waitReady()` 等待其消失（4 个内置题库 20713 题写入完成）后再继续，所有脚本均已通过该阶段。

---

## 2. 脚本清单与执行结果

| 脚本 | 覆盖清单 | 断言数 | 通过 | 失败 | 输出文件 |
| --- | --- | --- | --- | --- | --- |
| `e2e/qa_01_banks.cjs` | A 题库与章节 | 17 | 17 | 0 | 控制台输出（`e2e/.qa-errors.log` 记录 favicon 404） |
| `e2e/qa_02_quiz.cjs` | B 排序与答题 | 35 | 35 | 0 | 控制台输出 |
| `e2e/qa_03_groups_images.cjs` | C 题组渲染 / D 图片题 | 18 | 18 | 0 | 控制台输出 |
| `e2e/qa_04_sheet_persist.cjs` | E 答题卡 / 切题 / 持久化 / 首页统计 / 字号 | 31 | 31 | 0 | 控制台输出 |
| `e2e/qa_05_wrong.cjs` | F 错题本 | 38 | 38 | 0 | 控制台输出 |
| `e2e/qa_06_fav.cjs` | G 收藏夹 | 19 | 19 | 0 | 控制台输出 |
| `e2e/qa_07_stats.cjs` | H 统计 | 20 | 20 | 0 | 控制台输出 |
| `e2e/qa_08_exam.cjs` | I 模拟考试 | 44 | 44 | 0 | 控制台输出 |
| `e2e/qa_09_import.cjs` | J 导入 / 导出 / 往返 | 50 | 50 | 0 | `e2e/.qa-09.out` |
| `e2e/qa_10_bankadmin.cjs` | K 题库管理 | 48 | 48 | 0 | `e2e/.qa-10.out` |
| `e2e/qa_11_backup.cjs` | L 备份与恢复 | 30 | 30 | 0 | `e2e/.qa-11.out` |
| `e2e/qa_12_persist_layout.cjs` | M 持久化 / 错误 / 溢出 + N 路由健壮性 | 28 | 28 | 0 | `e2e/.qa-12.out` |
| **合计** | **A–N** | **378** | **378** | **0** | — |

运行期间日志：`console.error` 1 条（`/favicon.ico` 404，见 6.1）、`pageerror` 0 条、`HTTP >= 400` 0 条（除上述 favicon）。

---

## 3. 结果总表（按任务清单 A–N）

| 编号 | 验收范围 | 结果 | 断言 | 主要证据 |
| --- | --- | --- | --- | --- |
| A | 题库与章节（内置 4 库 20713 题、章节树、无题型库提示） | **PASS** | 17/17 | `qa_01_banks.cjs`；`qa-a01-banks.png`、`qa-a02-neike-top.png`、`qa-a03-practice-setup-chapter.png`、`qa-a04-waike-detail.png`、`qa-a05-waike-practice-setup.png` |
| B | 排序与答题（章节/题型排序、未分类末尾、单选/多选/简答判分） | **PASS** | 35/35 | `qa_02_quiz.cjs`；`qa-b01…b09` |
| C | 题组渲染（A3 共用材料、B 型组题） | **PASS** | 18/18 | `qa_03_groups_images.cjs`；`qa-c01-b-type.png`、`qa-c02-a3-material.png` |
| D | 图片题（`./qimg/wk1.png`、`./qimg/sj4.png` 真实加载） | **PASS** | （含在 18 条内） | `qa_03_groups_images.cjs`；`qa-d01-waike-image.png`、`qa-d02-shenjing-image.png` |
| E | 答题卡 / 切题 / 刷新持久化 / 首页统计 / 字号 5 档 | **PASS** | 31/31 | `qa_04_sheet_persist.cjs`；`qa-e01…e06` |
| F | 错题本（自动收录、回顾页、已掌握、筛选、批量删除） | **PASS** | 38/38 | `qa_05_wrong.cjs`；`qa-f01…f09` |
| G | 收藏夹（双向同步、按库/章节筛选、收藏练习） | **PASS** | 19/19 | `qa_06_fav.cjs`；`qa-g01…g05` |
| H | 统计（首页 6 指标、趋势、章节/题型正确率、按库隔离） | **PASS** | 20/20 | `qa_07_stats.cjs`；`qa-h01…h04` |
| I | 模拟考试（抽题、隐藏对错、续做、交卷幂等、超时自动交卷） | **PASS** | 44/44 | `qa_08_exam.cjs`；`qa-i01…i08` |
| J | 导入（xlsx/csv、追加跳过重复、错误行、导出往返） | **PASS** | 50/50 | `qa_09_import.cjs`；`e2e/.qa-09.out`；`qa-j01…j07` |
| K | 题库管理（新建/重命名/删除级联/恢复内置/跨库隔离） | **PASS** | 48/48 | `qa_10_bankadmin.cjs`；`e2e/.qa-10.out`；`qa-k01…k07` |
| L | 备份与恢复（备份下载、结构校验、覆盖恢复、非法文件） | **PASS** | 30/30 | `qa_11_backup.cjs`；`e2e/.qa-11.out`；`qa-l01…l04` |
| M | 持久化（关浏览器重开）/ 网络与运行时错误 / 无横向溢出 | **PASS** | 14/14 | `qa_12_persist_layout.cjs`；`e2e/.qa-12.out`；`qa-m01-mobile-stats.png`、`qa-m02-mobile-answer-sheet.png`、`qa-m04-desktop-home.png`、`qa-m05-desktop-stats.png`、`qa-m06-after-restart-home.png` |
| N | 路由健壮性（未知路由回首页、不存在资源空态、二级页返回） | **PASS** | 14/14 | `qa_12_persist_layout.cjs`；`e2e/.qa-12.out`；`qa-n01-unknown-route-home.png` |

---

## 4. 分模块验证明细

### A. 题库与章节（`qa_01_banks.cjs`，17/17 PASS）

- `/banks` 副标题「共 4 个题库」，4 个内置库题数：外科学 8000、内科学 8678、全科医学概论 1328、神经病学 2707（合计 20713）；首次启动 seed 后刷新不重复写入。
- 内科学章节树含「呼吸系统疾病」「支气管哮喘」「慢性支气管炎和慢阻肺」等完整章节名，无单字拆分节点；章节行显示题数徽标（「呼吸系统疾病」= 1405，与内置 JSON 计算一致），点击该章节进入练习设置显示「当前范围 1405 题」（章节前缀含全部子章节）。
- 外科学（无题型库）：详情页显示「该题库**没有题型标记**」；练习设置页题型入口显示「无题型分类」且为禁用态；模式弹层说明「该题库没有题型分类，无法按题型练习」。
- 证据截图：`e2e/qa-a01-banks.png`、`qa-a02-neike-top.png`、`qa-a03-practice-setup-chapter.png`、`qa-a04-waike-detail.png`、`qa-a05-waike-practice-setup.png`。

### B. 排序与答题（`qa_02_quiz.cjs`，35/35 PASS）

- 内科学「呼吸系统疾病 / 慢性支气管炎和慢阻肺」共 114 题，顺序抽样：第 1/2/10/16 题为 A1、17/40 为 A2、60/90 为 A3、110/112/113 为 B、**第 114 题为「未分类」，排在章节末尾**。
- 内科学「再生障碍性贫血」61 题顺序为 A1(1–12) → A2(13–33) → A3(34–52) → B(53–55) → 简答 J(56–61)，同题型内保持原顺序。
- 单选题选中项互斥；答错 → 「回答错误」+「正确答案：C」+ 解析 + 正确项绿色/错选项红色；答对 → 「回答正确」+ 绿勾。
- X 型多选：神经病学 `sh-14-X-001`（答案 ABC）只选 AB 判错并显示正确答案 ABC；`sh-14-X-002`（答案 ABCDE）全选判对。
- 简答题：外科学「外科总论 / 绪论」第 34 题，未填写直接点「查看参考答案」→ 提示「请先写下你的答案」；填写后展开参考答案与自评按钮，点「我答对了」→ 「回答正确」+「简答题按自评结果计入统计」。
- 证据截图：`e2e/qa-b01-setup-manzufeixing.png`、`qa-b02-last-unclassified.png`、`qa-b03-wrong-feedback.png`、`qa-b04-correct-feedback.png`、`qa-b05-type-order-j.png`、`qa-b06-x-partial-wrong.png`、`qa-b07-x-all-correct.png`、`qa-b08-essay-ref.png`、`qa-b09-essay-selfrated.png`。

### C / D. 题组渲染与图片题（`qa_03_groups_images.cjs`，18/18 PASS）

- A3 共用材料：材料卡（「病例材料」）位于题干之前；同组 3 题材料文本完全一致。
- B 型组题：`nk-01-02-B-001` 显示「共用选项题」徽标与 5 个可点选项；同组 `nk-01-02-B-002` 选项一致（不串题）。
- 图片题：外科学 `wk-01-05-044` 提交 A 后解析内 `<img src="./qimg/wk1.png">` 实测 `naturalWidth=1005, naturalHeight=515`；神经病学 `sh-01-A1-044`（A1 顺序第 44 题）解析 `./qimg/sj4.png` 实测 `naturalWidth=697`，图片真实加载成功（非占位/破图）。
- 观察（非 FAIL，见 6.3）：B 型题因 `options` 与 `sharedOptions` 内容完全一致，`QuestionCard` 去重后不单独渲染「共用选项」卡，只显示「共用选项题」徽标。
- 证据截图：`e2e/qa-c01-b-type.png`、`qa-c02-a3-material.png`、`qa-d01-waike-image.png`、`qa-d02-shenjing-image.png`。

### E. 答题卡 / 切题 / 持久化 / 首页统计 / 字号（`qa_04_sheet_persist.cjs`，31/31 PASS）

- 答题卡统计：已答 2 / 正确 1 / 错误 1 / 未做 112；色块绿（对）/红（错）/灰（未做）；当前题带 ring-2 高亮；点题号跳题正确。
- 切题：「下一题」「上一题」正常；首题「上一题」为禁用态；末题边界处理正常。
- 刷新持久化：刷新后回到第 5 题，已提交状态（对错与解析）仍在；首页「继续练习」显示「第 5 / 114 题」，点击后恢复原题号与作答状态。
- 首页统计与操作一致：累计已答 +2、今日已答 +2、今日时长 > 0、连续学习 1 天；累计正确率 = (基线正确数+1)/(基线已答+2)（相对基线计算，避免历史数据干扰）。
- 字号：默认 18px；弹层 5 档；切「大（22px）」后正文 22px 生效；刷新后保持；切回「标准（18px）」恢复。
- 证据截图：`e2e/qa-e01-q2-wrong.png`、`qa-e02-answer-sheet.png`、`qa-e03-resumed.png`、`qa-e04-home-stats.png`、`qa-e05-font-sheet.png`、`qa-e06-font-22.png`。

### F. 错题本（`qa_05_wrong.cjs`，38/38 PASS）

测试题：`builtin-neike::nk-03-02-A1-001`（消化系统疾病 / 胃食管反流，答案 D）。

- 答错后 `/wrong` 总数 +1，条目含题干、内科学、A1型题、章节、「错 1 次」。
- 回顾页显示「正确答案：D」「你的答案：」「作答次数 / 答错次数」「在错题本中」。
- 批量「标记已掌握」→ 默认（不含已掌握）列表中消失 → 打开「含已掌握」可见并带已掌握标记 → 取消已掌握后恢复。
- 错题练习题量 = 3；同一题再答错一次后仍只有 1 条记录，次数更新为「错 2 次」（不重复收录）。
- **答对错题后仍留在错题本**（按实现：不自动移出，见 6.5）；题型 / 章节筛选生效；批量删除后条目消失。
- 证据截图：`e2e/qa-f01-wrong-submitted.png`、`qa-f02-wrong-list.png`、`qa-f03-review-page.png`、`qa-f04-mastered-hidden.png`、`qa-f05-mastered-visible.png`、`qa-f06-wrong-twice.png`、`qa-f07-filter-type.png`、`qa-f08-filter-chapter.png`、`qa-f09-removed.png`。

### G. 收藏夹（`qa_06_fav.cjs`，19/19 PASS）

- 点星标 → 提示「已收藏」、按钮 amber 高亮、`/favorites` 数量 +1 且条目含内科学与章节；再点 → 提示「已取消收藏」、数量回基线、条目消失（双向同步）。
- 第二题 `nk-01-05-A1-001`（支气管哮喘）收藏后，收藏夹按题库筛选「内科学」= 2 题；收藏练习题量 = 2；`?mode=fav` 范围 2；`?mode=fav&chapter=消化系统疾病 / 胃食管反流` 范围 1 且页面显示「章节：胃食管反流」「模式：收藏练习」。
- 证据截图：`e2e/qa-g01-favorited.png`、`qa-g02-fav-list.png`、`qa-g03-fav-filter-bank.png`、`qa-g04-fav-practice.png`、`qa-g05-fav-chapter-filter.png`。

### H. 统计（`qa_07_stats.cjs`，20/20 PASS）

- 以 IndexedDB 直读作基准：全库 attempts 21 / correct 16 / done 7 / wrong 3 / fav 2；内科学 attempts 9 / correct 6 / done 2 / wrong 2 / fav 2；daily attempts 31 —— 与 `/stats` 页面卡片逐项相等。
- 趋势区「每日答题数」「每日正确率」合计 31、SVG ≥ 2；`role="tab"`「近 30 天」切换后合计不变。
- 选内科学后出现「章节正确率（薄弱优先 Top 10）」（首条：呼吸系统疾病 / 慢性支气管炎和慢阻肺 已做 2/114 · 66.7%）与「题型正确率」。
- 题库详情页「已做」= 统计页 doneCount（口径一致）。
- 证据截图：`e2e/qa-h01-stats-all.png`、`qa-h02-stats-trend.png`、`qa-h03-stats-neike.png`、`qa-h04-stats-neike-bottom.png`。

### I. 模拟考试（`qa_08_exam.cjs`，44/44 PASS）

- 设置 5 题 / 1 分钟 → 答题页显示倒计时；**无**「提交答案」、无对错反馈、无解析、无收藏按钮；提示「模拟考试中不显示对错与解析」。
- 作答 3 题（2 对 1 错）后仍不显示对错，进度「已答 3/5」；答题卡显示已答 3 / 未答 2，无正确/错误统计。
- 返回后首页出现「继续模拟考试」，累计已答不变；续做回到第 3 题且已答状态保留（`deadlineAt` 绝对时间）。
- 我的 / 设置页无「放弃」入口（INFO 记录，见 6.4）。
- 末题点「交卷」→ 确认框「确认交卷？」「未作答的题目按错误计分」→ 成绩页：40 分、2/5、40%、用时、已作答 3/5、各题型正确率、逐题解析 5 条，展开显示正确答案与解析；累计已答 +3；重进/刷新不重复计分；已交卷会话再访问 `/quiz/:id` 自动跳成绩页（`submitExam` 幂等）。
- 第二次 1 题 / 1 分钟：等待约 60s 后**超时自动交卷** → 0 分成绩页，且不计入累计已答。
- 证据截图：`e2e/qa-i01-exam-setup.png`、`qa-i02-exam-quiz.png`、`qa-i03-exam-sheet.png`、`qa-i04-home-continue-exam.png`、`qa-i05-exam-confirm.png`、`qa-i06-exam-result.png`、`qa-i07-exam-result-bottom.png`、`qa-i08-exam-auto-submit.png`。

### J. 导入 / 导出（`qa_09_import.cjs`，50/50 PASS，输出 `e2e/.qa-09.out`）

- 模板 xlsx（`public/templates/import-template.xlsx`）预览：7 数据行 / 7 有效题数 / 0 错误行；题型分布 A1型题 1、A3型题 2、B型题 2、X型题 1、简答题 1；章节 3 个；共用材料分组「材料 CASE001」。
- 新建导入：Toast「导入完成：新增 7 题 / 跳过 0 题 / 失败 0 题」，随后跳转 `/bank/bank-xxxx`；新库共 7 题、5 种题型、3 章节（支气管哮喘 / 药物效应动力学 / 抗菌药物概论）；新库按 A3 题型进入练习设置显示「当前范围 2 题」，开始练习后题干上方渲染「病例材料」卡。
- 追加导入：从题库详情进入导入时锁定「仅支持追加到该题库」；同文件追加 Toast「导入完成：新增 0 题 / 跳过 7 题 / 失败 0 题」，题库仍为 7 题（重复编号被跳过）。
- CSV 模板（`public/templates/import-sample.csv`）：预览有效 7 题；新建导入「新增 7 题」，新库共 7 题。
- 错误行文件（`e2e/qa-import-errors.csv`，6 数据行）：预览 6 数据行 / 2 有效 / 4 错误行；问题清单逐条命中：第 2 行「题干为空」、第 3 行「正确答案 Z 超出选项数量」、第 4 行「正确答案 F 超出选项数量」、第 6 行「题目编号重复」、第 7 行「题型『未知题型』无法识别」（warn）。
  - 未勾选「忽略错误行」时「下一步：设置目标」为禁用态；勾选后可进入；导入 Toast「导入完成：新增 2 题 / 跳过 0 题 / 失败 4 题」；新库共 2 题且不含 T9001 / T9002 / T9003。
- 导出：json（3588 字节）、xlsx（21930 字节）、csv（2639 字节）均通过浏览器下载事件成功落盘（文件名规则 `<题库名>-<YYYY-MM-DD>.<ext>`，本次实测为 `QA导入模板库-2026-12-21.json|xlsx|csv`）；三种导出文件再次导入（往返）均：预览有效 7 题、新增 7 题、新库共 7 题。
- 证据截图：`e2e/qa-j01-preview-xlsx.png`、`qa-j02-new-bank-detail.png`、`qa-j03-imported-case-material.png`、`qa-j04-csv-bank.png`、`qa-j05-preview-errors.png`、`qa-j06-error-bank.png`、`qa-j07-roundtrip.png`。
- 生成物：`e2e/qa-export-{json,xlsx,csv}-QA导入模板库-2026-12-21.*`、`e2e/qa-import-errors.csv`。

### K. 题库管理（`qa_10_bankadmin.cjs`，48/48 PASS，输出 `e2e/.qa-10.out`）

- `/banks` 右上角 `aria-label="更多操作"` 打开「题库操作」面板：新建空题库 / 导入题库文件 / 恢复内置题库；点「导入题库文件」跳转 `/#/import`（页面含「选择文件」）。
- 新建空题库：弹窗含「题库名称（必填）」「科目（可选）」；名称为空点「创建」→ Toast「请输入题库名称」且不跳转、不新建；填写名称+科目 → Toast「题库已创建」→ 跳转 `/bank/bank-xxxx`；详情显示名称、科目、共 0 题、「没有题型标记」、「共 0 个章节」。
- 空题库进入练习设置：提示「当前筛选范围没有题目，请调整题型 / 章节 / 模式。」，「开始练习」按钮为禁用态。
- 重命名：弹窗预填当前名称；清空后「保存」→ Toast「题库名称不能为空」且弹窗不关闭；改为新名 → Toast「已重命名」；详情页与 `/banks` 卡片同步更新，IndexedDB `banks.name` 同步。
- 删除空题库：确认弹窗含 `「<题库名>」` 与「0 道题目」「操作不可恢复」；点「取消」题库保留、弹窗关闭；再点「确认删除」→ Toast「题库已删除」→ 回 `/banks`，数据库与列表均移除，题库总数恢复。
- 级联删除（含题目/进度的自建导入库，7 题）：先在该库作答 1 题（作答后 `progress=1, attempts=1, sessions=1`），删除确认弹窗提示「7 道题目」，确认后 `questions / progress / attempts / sessions` 该库记录全部为 0 且题库移除。
- 删除内置题库并恢复：删除「神经病学」（弹窗提示「将永久删除题库「神经病学」及其全部 2707 道题目…」）→ 数据库 `questions=0 / progress=0`、题库总数 −1、列表不再显示；同时**内科学进度与外科学题数不变**；从「我的 → 恢复内置题库」→ Toast「已恢复 1 个内置题库，跳过 3 个已存在」→ 题库总数恢复，神经病学回到 2707 题且 `builtin=true`，内科学 8678 / 外科学 8000 / 全科 1328 与内科学进度均未被覆盖；恢复后详情显示「共 2707 题、已做 0」（旧进度随删除清除，属预期）；再次恢复 → Toast「内置题库已存在，跳过 4 个」。
- 跨库隔离：在恢复后的神经病学作答 1 题 → 神经病学已做 0→1，内科学 5→5、外科学 2→2（其他题库已做数不受影响）。
- 证据截图：`e2e/qa-k01-bank-actions-sheet.png`、`qa-k02-new-empty-bank.png`、`qa-k03-empty-bank-practice.png`、`qa-k04-delete-confirm.png`、`qa-k05-after-delete-builtin.png`、`qa-k06-restored-builtin-detail.png`、`qa-k07-isolation-neike-detail.png`。

### L. 备份与恢复（`qa_11_backup.cjs`，30/30 PASS，输出 `e2e/.qa-11.out`）

- 「我的」页提供 导入题库 / 备份学习数据 / 恢复学习数据 / 恢复内置题库 四个入口。
- 备份：点击「备份学习数据」→ 浏览器下载事件捕获文件名 `medexam-backup-20261221-1934.json`（匹配 `^medexam-backup-\d{8}-\d{4}\.json$`），体积 33,698,212 字节（约 32 MB，含 20796 题），Toast「备份已导出：medexam-backup-20261221-1934.json」。
- 备份结构校验：`format="medexam-backup"`、`version=1`、`app="medexam"`、`exportedAt` 为 ISO 时间；7 张表齐全（banks/questions/progress/attempts/sessions/daily/kv）；与数据库逐表计数一致（banks 18、questions 20796、progress 10、attempts 28、daily 1）；包含 4 个内置库 id。
- 破坏数据：删除 1 个自建导入库（`QA往返-xlsx`，banks −1、questions −7）＋ 在神经病学作答 1 道未做过的题（progress 1→2，attempts 28→29）。
- 恢复：选备份文件 → 确认框显示「文件：…」「备份时间：2026-12-21 19:34」「包含：题库 18 个 · 题目 20796 题 · 做题记录 10 条 · 练习会话 0 个」「…将被覆盖且不可撤销」；点「取消」→ 数据保持破坏后状态；再选文件点「覆盖并恢复」→ Toast「学习数据已恢复」→ 数据库还原：banks 18、questions 20796、progress 10、attempts 28、sessions 0、daily 1 全部与备份一致；被删除的自建库及其 7 道题回来；神经病学新增作答被回滚；刷新后 `/banks` 显示「共 18 个题库」。
- 非法备份文件：非 JSON 文件 → Toast「文件不是有效的 JSON，无法作为备份恢复」且不弹确认框；`{"format":"other-app",...}` → Toast「文件格式不正确：缺少 format="medexam-backup"」；两次均未修改任何数据。
- 证据截图：`e2e/qa-l01-backup-done.png`、`qa-l02-restore-confirm.png`、`qa-l03-after-restore.png`、`qa-l04-invalid-backup.png`；临时文件 `e2e/qa-invalid-backup-notjson.json`、`e2e/qa-invalid-backup-format.json`（备份 JSON 33 MB 为临时生成物，验收后已删除以免污染仓库）。

### M. 持久化 / 网络与运行时错误 / 无横向溢出（`qa_12_persist_layout.cjs`，14/14 PASS，输出 `e2e/.qa-12.out`）

- 运行时错误：遍历 11 个主要路由（`/`、`/banks`、`/bank/builtin-neike`、`/practice/builtin-neike?mode=seq`、`/wrong`、`/favorites`、`/stats`、`/import`、`/profile`、`/settings`、`/review/builtin-neike/nk-01-04-A1-001`）：`pageerror=0`、`console.error=0`、`HTTP >= 400 = 0`。
- 全局错误日志 `e2e/.qa-errors.log` 汇总：共 1 行，仅 `[qa_01_banks][console] Failed to load resource: the server responded with a status of 404 (Not Found)`（即 `/favicon.ico`，见 6.1）；无 `[pageerror]` 记录，无其他错误。
- 移动端 390x844：上述 11 个路由 + 答题页 + 答题卡弹层，`document.documentElement.scrollWidth <= window.innerWidth + 1` 全部成立（无横向溢出）；答题卡弹层内容不超出自身宽度。
- 桌面 1280x800：`/`、`/banks`、`/stats`、`/import` 外壳元素（`max-w-[480px]`）实测宽度 ≤ 480px 且水平居中（误差 ≤ 2px），页面无横向溢出。
- 持久化（关闭浏览器重开）：关闭 context 前首页「累计已答 = 18」、banks = 18、神经病学 progress = 1；关闭并重新 `launchPersistentContext` 打开同一 profile 后：累计已答 = 18、banks = 18、神经病学 progress = 1，详情页仍显示已做 > 0（IndexedDB 落盘持久化成立）。
- 证据截图：`e2e/qa-m01-mobile-stats.png`、`qa-m02-mobile-answer-sheet.png`、`qa-m04-desktop-home.png`、`qa-m05-desktop-stats.png`、`qa-m06-after-restart-home.png`。

### N. 路由健壮性（`qa_12_persist_layout.cjs`，14/14 PASS）

- 未知路由 `/#/definitely-not-a-route` → URL 归位到 `/#/` 并渲染首页（「今日已答」可见）。
- 不存在资源空态：
  - `/bank/not-exist-bank-id` → 「题库不存在」+「返回题库列表」按钮，点击回到 `/banks`；
  - `/practice/not-exist-bank-id?mode=seq` → 「题库不存在或已删除」；
  - `/quiz/not-exist-session-id` → 「练习记录不存在」；
  - `/exam-result/not-exist-session-id` → 「未找到该模拟考记录」；
  - `/review/builtin-neike/not-exist-qno` → 「题目不存在」。
- 二级页返回按钮（`aria-label="返回"`）逐页验证：`/bank/builtin-neike` → `/banks`；`/practice/builtin-neike?mode=seq` → `/bank/builtin-neike`；`/stats`、`/settings`、`/import`、`/favorites`、`/review/builtin-neike/nk-01-04-A1-001` → 均返回上一页 `/profile`。
- 证据截图：`e2e/qa-n01-unknown-route-home.png`。

---

## 5. 测试脚本自修正记录（非产品缺陷）

验收过程中出现的失败均为**脚本断言/解析写法问题**，已按实际 UI 文案修正后重跑至全 PASS；期间未改动任何业务代码，也未把失败当作通过：

| 脚本 | 现象 | 原因（脚本侧） | 修正 |
| --- | --- | --- | --- |
| `qa_02_quiz` | 题干定位失败 / 未作答提示取不到 | 页面前 N 行拼接无法匹配含空格题干；Toast 渲染在 `main` 之外 | 增加 `stripHtml`/`findQByPageText`；Toast 改读 `body` 文本 |
| `qa_03_groups_images` | 材料卡取到外层容器 | `.first()` 命中外层 `main` | 从 `main` 文本截取「病例材料」到「A3型题」之间正文并比对题干位置 |
| `qa_04_sheet_persist` | 累计正确率断言写死 50% | 基线已有历史作答 | 改为相对基线计算 `(correct0+1)/(total0+2)` |
| `qa_05_wrong` | 条目缺「内科学」徽标 / 定位第 1 题失败 | 错题本记住了上次题库筛选；错题练习按章节排序 | 开头切「全部题库」；先重置测试题 progress 再验证 |
| `qa_06_fav` | `?mode=fav&chapter=` 未重建状态 | 同 URL `goto` 复用组件状态 | 增加 `page.reload()`；换用未触碰题目 `nk-01-05-A1-001` |
| `qa_07_stats` | 「近 30 天」按钮超时 | Segmented 项为 `role="tab"` 而非 button | 改用 `getByRole('tab')` |
| `qa_09_import` | Toast 计数解析为 -1；「当前范围 2 题」不匹配 | Toast 约 2 秒自动消失（点击后 `sleep 2500` 已抓不到）；页面实际文本为「当前范围  2题」 | 改为短间隔轮询捕获 Toast（实测文案 `导入完成：新增 7 题 / 跳过 0 题 / 失败 0 题`）；正则改为 `/当前范围\s*2\s*题/` |
| `qa_10_bankadmin` | `getByPlaceholder('例如：内科学')` 命中 2 个输入框 | 占位符为子串关系 | 改用 `{ exact: true }` |
| `qa_11_backup` | 「神经病学 progress +1」失败（1→1） | 前序 K 脚本已作答过同一题，重复作答不会新增 progress 行（属正确行为） | 先读 progress 表得到已答题目编号，再用答题卡跳到未作答题目作答 |
| `qa_12_persist_layout` | 重开浏览器后 `waitReady` 超时 | 新开的 page 处于 `about:blank`，未先导航 | 重开后先 `L.go(page, '/')` 再等待 |

---

## 6. 已知问题与产品观察（均非阻塞，未计入 FAIL）

### 6.1 `/favicon.ico` 返回 404（轻微）

- 现象：全量脚本运行期间唯一一条 `console.error` 为 `Failed to load resource: the server responded with a status of 404 (Not Found)`；实测 `curl /favicon.ico` = 404，而 `index.html` 第 8 行引用的是 `./favicon.svg`（`/favicon.svg` = 200）。
- 原因：浏览器仍会自动请求站点根 `/favicon.ico`；`public/` 下只有 `favicon.svg`。
- 影响：仅控制台一条 404，无功能影响。
- 建议（供工程师参考）：在 `public/` 增加 `favicon.ico`，或加 `<link rel="icon" href="./favicon.ico">` 占位。涉及文件：`index.html:8`、`public/`。

### 6.2 解析/题干内联 Markdown 未渲染（已知问题，工程师在修）

- 现象：部分解析文本出现字面 `###`、`**` 等 Markdown 标记（未渲染为标题/加粗）。
- 处置：按任务说明列为已知问题，不报 FAIL；本报告所有断言均未依赖 Markdown 渲染结果。

### 6.3 B 型题「共用选项」卡未单独渲染（设计差异，待产品确认）

- 现象：内科学 1460 道 B 型题中有 1415 道的 `options` 与 `sharedOptions` 内容完全一致（含本次实测的 `nk-01-02-B-001`），`src/components/QuestionCard.tsx:50-54` 判定 `sameAsOptions` 后直接 `return null`，因此这些题只显示「共用选项题」徽标，不显示「共用选项（本组题目共用，不可点击）」卡片（其余 45 道不一致的题仍会渲染该卡片）。
- 影响：选项仍完整显示且可作答（`qa_03` 已验证同组两题选项一致、可提交判分），仅缺少「共用选项」区块的视觉呈现，与 PRD 中「展示共用选项」的字面描述存在差异。
- 建议：产品确认是否接受「选项已内联展示」的当前实现；若不接受，可在 `QuestionCard.tsx:50-54` 调整去重条件（例如仅当 `options` 为空时才内联 `sharedOptions`）。

### 6.4 「放弃考试」无 UI 入口（功能缺口，非阻塞）

- 现象：`src/core/session.ts:153` 定义了 `abandonSession`，但全仓仅 `src/core/__tests__/dbFlow.test.ts:236` 调用；所有页面（含 `/quiz/:id`、我的、设置）均无「放弃考试」按钮；`src/pages/ExamResultPage.tsx:139` 的 `status === 'abandoned'` 分支在 UI 中无法触发。
- 影响：用户只能等待超时或交卷，无法主动放弃并作废一场模拟考（不会产生脏数据，也不影响成绩统计）。
- 建议：若需满足 PRD「放弃考试不计成绩」，可在答题页右上角或设置中补「放弃本次考试」入口并调用 `abandonSession`。

### 6.5 答对错题不会自动移出错题本（按实现，符合 PRD 字面要求）

- 现象：错题答对后仍留在错题本（`inWrong` 保持），需手动「移出错题本」或「标记已掌握」；`qa_05` 已按此实现断言通过。
- 说明：PRD 只要求「答错已掌握题自动回炉」「答对不会自动移出」，当前行为一致；仅提示产品确认是否期望「答对 N 次自动移出」。

### 6.6 其它观察

- 删除内置题库后恢复：该库的作答进度（progress/attempts/sessions）随级联删除一并清除，恢复后为「已做 0」。弹窗已明确提示「不可恢复」，属预期；仅提醒用户「删除内置库会丢进度」。
- 备份文件体积：20,796 题时约 33.7 MB（纯 JSON 全表导出），移动端导出/分享耗时与占用需注意（不阻塞）。
- 数据统计口径一致性：题库详情「已做」、统计页 `doneCount`、首页「累计已答」在 `qa_04`/`qa_07` 中互相校验一致。

---

## 7. 未覆盖项与限制

1. **Android / Capacitor 原生分支**：`src/core/files.ts` 中 `isNative()` 的 Filesystem 写入 + Share 面板分支未在真机或模拟器验证（仅验证 Web 的 Blob + `a[download]` 路径）。
2. **离线 / 断网（Service Worker）**：未主动模拟 `offline` 场景验证离线可用性；仅验证了运行期间无外部网络请求失败（`HTTP >= 400 = 0`）。
3. **随机练习集合严格比对**：`qa_02` 验证了顺序/章节/题型排序与判分，未做「随机模式题目集合不丢不重」的严格比对（题量在设置页已核对一致）。
4. **PWA 安装（A2HS）/ 更新提示**：未在真实 Chrome UI 层验证安装流程。
5. **极端数据量**：未压测 8678 题整库答题卡全量渲染性能（答题卡跳题在 114 题章节与 5 题模拟考上验证）。
6. **视觉走查**：截图已留存供人工目检，自动化只断言文本/尺寸/溢出，不做像素级对比。

---

## 8. 结论与阻塞项

- **结论：通过。** A–N 必测清单全部覆盖，378 条断言全部 PASS（0 FAIL）；核心链路（seed → 题库/章节 → 排序与判分 → 题组/图片 → 答题卡与持久化 → 错题/收藏/统计 → 模拟考试 → 导入导出 → 题库管理 → 备份恢复 → 重开持久化 → 路由健壮性 → 响应式布局）均以真实浏览器 UI 操作 + IndexedDB 实测值验证通过。
- **阻塞项：无。**
- **建议修复（非阻塞，按优先级）**：
  1. 解析内联 Markdown 未渲染（已知，工程师修复中）。
  2. 「放弃考试」缺少 UI 入口（PRD 8 有该要求，建议补齐）。
  3. `/favicon.ico` 404（补一个 ico 文件即可）。
  4. 与产品确认 B 型「共用选项」卡是否需按 PRD 单独渲染。

---

## 附：验收产物清单

- 脚本：`e2e/qa_lib.cjs`、`e2e/qa_01_banks.cjs` … `e2e/qa_12_persist_layout.cjs`
- 输出：`e2e/.qa-09.out`、`e2e/.qa-10.out`、`e2e/.qa-11.out`、`e2e/.qa-12.out`、`e2e/.qa-errors.log`
- 截图（本次 QA 脚本产出 74 张 `e2e/qa-*.png`：`qa-a*` 5、`qa-b*` 9、`qa-c*` 2、`qa-d*` 2、`qa-e*` 6、`qa-f*` 9、`qa-g*` 5、`qa-h*` 4、`qa-i*` 8、`qa-j*` 7、`qa-k*` 7、`qa-l*` 4、`qa-m*` 5、`qa-n*` 1；`e2e/` 目录下另有非本次脚本的 `qa-01…08`、`qa-rich-*`、`qa-desktop-*` 等历史截图，未计入）
- 测试数据：`e2e/qa-import-errors.csv`、`e2e/qa-export-{json,xlsx,csv}-QA导入模板库-2026-12-21.*`、`e2e/qa-invalid-backup-notjson.json`、`e2e/qa-invalid-backup-format.json`
- Profile：`e2e/.qa-run`（含多轮 qa_09 生成的自建导入库 QA导入模板库 / QA导入CSV库 / QA错误行库 / QA往返-json|xlsx|csv，仅存在于 QA 专用 profile，不影响应用代码与内置数据）

---

## 9. 主理人补充：验收后修复与复核（2026-12-21 19:40–19:50）

QA 验收（12 个脚本、378/378 PASS）结束后，针对第 6 节观察项做了如下处理并复核：

| 第 6 节条目 | 处理 | 复核证据 |
| --- | --- | --- |
| 6.1 `/favicon.ico` 404 | 已修复：新增 `public/favicon.ico`（48×48，PNG-in-ICO），`index.html` 增加 `<link rel="alternate icon" href="./favicon.ico" sizes="48x48">`（主图标仍为 `favicon.svg`）。构建产物已包含两文件。 | `node e2e/qa_13_abandon.cjs` 全程 `LOGS []`（console error / pageerror / HTTP≥400 均为 0）；`qa_rich.cjs` 同样为 0。 |
| 6.2 解析内联 Markdown 未渲染 | 已由工程师修复 `src/core/richText.ts`（新增 `normalizeInlineMarkdown` 预处理：行内 `#{2,4}` 标题拆行、`###` 后无空格兼容、`。 - **B.**` / `：- **A.**` 内联列表拆行、纯文本选项拆行；仍走 `sanitizeHtml` 白名单）；`richText.test.ts` 新增 7 个用例（共 20）。 | 单测 137/137 PASS；全量 20713 题/20411 条解析离线遍历：字面 `###` 由 18778 条降为 **0**，19 条源数据本身残缺的 `**` 按规则原样保留；真实 UI `e2e/qa_rich.cjs`：`<h3>选项分析：</h3>` + 5 个 `<li>` + 5 个 `<strong>`，页面无字面 `###`/`**`，截图 `e2e/qa-rich-1.png`、`e2e/qa-rich-2.png`。注：第 4 节部分截图（如 `qa-b02`）拍摄于修复前。 |
| 6.4 「放弃考试」无 UI 入口 | 已补齐：`src/pages/QuizPage.tsx` 模拟考模式顶栏新增「放弃」按钮（`aria-label="放弃考试"`）→ 二次确认弹窗（取消文案「继续答题」）→ `abandonSession` → 跳转 `/exam-result/:id`，显示「本次模拟考没有成绩 · 该模拟考已放弃。」（原 `ExamResultPage` 的 abandoned 分支现可到达）。 | `node e2e/qa_13_abandon.cjs`：点「放弃」弹确认 → 点「继续答题」仍在原题（第 1 / 60 题）→ 再点「放弃」并确认「放弃考试」→ 跳转成绩页空态；IndexedDB 中该会话 `status='abandoned'`、无 `result`，`attempts` 仍为 28（未写入）；首页「继续练习」不再指向已放弃会话；截图 `e2e/qa-final-exam-abandon-1.png`（答题页顶栏）、`-2.png`（确认弹窗）、`-3.png`（放弃后空态）。 |
| 6.3 B 型「共用选项」卡 | 维持现实现（设计决定）：B 型题 `sharedOptions` 与本题 `options` 相同时，不重复渲染只读的「共用选项」卡，改为题干下方直接显示可选择的 A–E 共用选项，并在顶部/题干处保留「共用选项题」徽标（`QuestionCard.tsx` 去重逻辑）；1415/1460 道题走此路径，选项内容与答案一一对应，不影响作答与判分。仅当某题 `sharedOptions` 与 `options` 不同时才会出现独立只读卡。 | QA `qa_03_groups_images.cjs` C 组断言 PASS；`e2e/qa-c01-b-type.png`。 |
| 6.5 答对错题不自动移出 | 保持现行为（符合需求「答对不会自动移出」，由用户「标记已掌握」或「移除」管理）。 | QA `qa_05_wrong.cjs` 38/38 PASS。 |

回归验证（上述修改后）：`npm run test` 11 文件 / **137 用例全绿**；`npx tsc --noEmit` 通过；`npm run build` 通过（`dist/` 含 `favicon.ico`、`favicon.svg`）；`npx cap sync android` 后用最终 `dist` 重新 `gradlew.bat assembleDebug` 生成 APK（`android/app/build/outputs/apk/debug/app-debug.apk`，并复制到 `release/medexam-v1.0.0-debug.apk`，约 15.8 MB；已用 `apksigner verify` 验签、`aapt dump badging` 核实包名 `com.medexam.quiz`、应用名「医考智练」；确认包内 `assets/public/` 含最新 `index-BnQOIQ8D.js`、`index-BDaUgESB.css`、`favicon.ico`、`favicon.svg`、`banks/*.json`、`qimg/*` 与 `templates/*`）。

> 说明：QA 报告第 6 节的观察项 6.1、6.2、6.4 在本节已关闭；6.3、6.5、6.6 为已确认的预期行为/提示，无待修代码项。
