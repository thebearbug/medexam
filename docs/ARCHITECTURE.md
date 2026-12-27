# 医考智练（MedExam）系统架构设计

- **版本**：v1.0　**架构师**：高见远　**输入**：`docs/PRD.md` v1.0
- **配套产物**：`docs/TASKS.md`（任务分解）、`docs/sequence-diagram.mermaid`、`docs/class-diagram.mermaid`
- **形态**：单页应用（Vite 构建）→ Capacitor 6 打包 Android（`com.medexam.quiz`，「医考智练」）；同源 Web 可在桌面浏览器运行调试。

## 1. 目标与硬约束

| 项 | 约束 |
|---|---|
| 离线 | 100% 离线，无网络请求、无登录、无埋点；全部数据在 IndexedDB |
| 数据量 | 内置 4 库：外科学 ≈8000、内科学 ≈8200、全科 ≈1000+、神经病学 2707（合计 ≈2 万题） |
| 性能 | 首屏 ≤2s；5000+ 题库详情/翻题 <200ms；统计聚合 <500ms |
| 平台 | Android 8.0+（WebView）；手机竖屏 360px+ 为主，桌面 ≥1280px 居中卡片 |
| 正确性 | 排序题数守恒（无丢失无重复）；首页/题库/统计三处数值同源 |

**与 PRD 的两处偏差（以 team-lead 技术约束为准）**：
1. PRD 写「MUI 按需引入」→ 实际**不使用 MUI**，全部用 Tailwind + 自研轻组件（体积/启动时间/离线打包更优，避免 MUI 5 与 React 18 样式注入顺序问题）。
2. PRD 路由 `/banks/:id`、`/banks/:id/practice`、`/quiz/:sessionId/result` → 实际为 `/bank/:bankId`、`/practice/:bankId`、`/exam-result/:sessionId`（详见 §11 路由表）。

## 2. 技术选型与理由

| 层 | 选型 | 理由 |
|---|---|---|
| 构建 | Vite 5 + TypeScript 5 | 秒级 HMR；`base:'./'` 直接适配 Capacitor 的相对路径加载 |
| UI | React 18 + Tailwind CSS 3 + lucide-react | 无重型 UI 框架，Tailwind 保证 480px 窄屏一致；图标 tree-shaking 后体积极小 |
| 路由 | react-router-dom 6 `HashRouter` | Android WebView 无 SPA fallback，Hash 路由零配置可深链回退 |
| 存储 | Dexie 4 + dexie-react-hooks `useLiveQuery` | IndexedDB 事务/复合索引/批量写入成熟；`useLiveQuery` 让「写入即刷新」不需要额外状态层 |
| 状态 | React Context + hooks（不引 Redux） | 只有「设置 + Toast + 当前会话」三类全局状态，服务端数据全靠 `useLiveQuery` |
| 导入/导出 | SheetJS(`xlsx`) + 自写 CSV 解析 | xlsx 生态事实标准；CSV 自写（100 行）以支持引号内逗号/换行 + 严格 UTF-8 |
| 图表 | 自写 SVG 组件（`LineChart`/`BarChart`/`ProgressRing`） | 免 echarts 体积（≈1MB），只需折线/柱状/环形 |
| 富文本 | 自写 `renderRich`（Markdown 子集 → 白名单 HTML） | 解析含 `**加粗**`、`### 标题`、`- 列表`，需转义原始 `<` 并过滤标签 |
| 端能力 | Capacitor 6：`core`/`cli`/`android`/`filesystem`/`share`/`app` | `filesystem+share` 导出文件、`app` 接管硬件返回键 |
| 测试 | vitest（node 环境直测 `src/core/*`） | 业务规则全在纯函数模块，无需 DOM |

**架构模式**：`pages（视图） → core（纯逻辑/规则） → db（Dexie 仓储）`。`core` 层除 `seed/quiz/session/exam` 的读写函数外**全为纯函数**，可单测。页面不写排序/判分/统计口径，只调 `core`。

## 3. 目录结构

```
medexam/
├─ index.html  package.json  vite.config.ts  tsconfig.json  tsconfig.node.json
├─ tailwind.config.js  postcss.config.js  vitest.config.ts  capacitor.config.ts
├─ docs/{PRD.md, ARCHITECTURE.md, TASKS.md, QA-CHECKLIST.md, *.mermaid}
├─ scripts/{probe_parse.py, build_banks.py, build-android.mjs}     # 题库预处理（PM/数据侧）+ 打包脚本
├─ public/qimg/*.png                                             # 内置题图片（渲染时 qimg/xxx.png）
├─ src/{main.tsx, App.tsx, index.css}
│  ├─ types/models.ts                                  # 全部 TS 接口 + 常量
│  ├─ core/{chapters,sorter,scope,answer,quiz,session,exam,stats}.ts
│  │       {importer,exporter,backup,files,richText,seed,bankAdmin,utils}.ts
│  │       __tests__/*.test.ts
│  ├─ db/{db.ts, repo.ts}   hooks/{useSettings,useAppBack,useElapsedTimer,useNow}.ts
│  ├─ store/AppContext.tsx
│  ├─ components/{AppShell,TabBar,PageHeader,Toast,EmptyState,Sheet,Dialog,
│  │       ProgressRing,RichText,Segmented,OptionItem,QuestionCard,AnswerSheet,
│  │       ChapterTree,TypeStats,BankCard}.tsx   charts/{LineChart,BarChart,chartUtils}
│  ├─ pages/{Home,Banks,BankDetail,PracticeSetup,Quiz,ExamResult,Wrong,Favorites,
│  │       Stats,Import,Profile,Settings,Review}Page.tsx
│  └─ assets/banks/{waike,neike,quanke,shenjing}.json
└─ android/            # npx cap add android 生成（gradle 工程，一般不做手工修改）
```

## 4. 数据契约：`BankFile`（内置 JSON 与导入格式统一）

```ts
export interface BankFileQuestion {
  no: string;                    // 题库内唯一编号（内置：wk-01-0-001；导入：题目编号列）
  type: '' | 'A1'|'A2'|'A3'|'A4'|'B'|'X'|'J';   // '' = 未分类；J = 简答/大题
  kind?: 'choice' | 'essay';     // 缺省按 type/options 推断：J 或 无选项文本答案 → essay
  stem: string;                  // 题干（不含共用材料）
  options: string[];             // 选择项，essay 为 []
  answer: string;                // 选择题：大写字母升序（"ABD"）；essay 为 ''
  refAnswer?: string;            // essay 参考答案
  explanation?: string;
  chapter: string[];             // 章节路径，如 ["呼吸系统疾病","支气管哮喘"]
  difficulty?: number;
  materialId?: string;           // 共用材料/共用选项组 id
  materialKind?: 'case' | 'shared';
  materialText?: string;         // case（A3/A4 病例）材料全文
  sharedOptions?: string[];      // shared（B 型）共用选项
}
export interface BankFile {
  format: 'medexam-bank'; version: 1;
  id: string; name: string; subject: string; description?: string; builtin?: boolean;
  chapterOrder?: string[];       // 叶子章节 key（chapter.join(' / ')）建议顺序；缺省按首次出现
  questions: BankFileQuestion[];
}
```
**不变量**：① 同库内 `no` 唯一；② `answer` 字母升序且下标 < `options.length`；③ `chapter` 可为 `[]`（归入"未分类章节"组）；④ 内置图片以 `<img src="qimg/xxx.png">` 形式出现在 `stem/materialText/options/explanation`，渲染时改写为 `import.meta.env.BASE_URL + 'qimg/xxx.png'`，文件放 `public/qimg/`（Capacitor 会把 `dist/qimg` 打进 assets）；⑤ `type` **只能取** `''|'A1'|'A2'|'A3'|'A4'|'B'|'X'|'J'`。

**内置题库实测基线**（来源 `docs/bank_report.json`，2026-12 生成；seed 时以 `builtin-{文件名基名}` 作为 `bank.id`，**忽略 JSON 内的 `id`**）

| 文件 | 题数 | 题型分布 | essay | case 材料题 | 叶子章节数 |
|---|---|---|---|---|---|
| `waike.json` | 8000 | 未分类 8000（`typeMode='none'`） | 634 | 0 | 71 |
| `neike.json` | 8678 | A1 2965 / A2 2218 / A3 1324 / **B1 1460** / J 710 / 未分类 1 | 710 | 1287 | 145 |
| `quanke.json` | 1328 | A1 498 / A2 234 / A3 127 / B 152 / J 317 | 317 | 有 | 23 |
| `shenjing.json` | 2707 | A1 1163 / A2 474 / A3 413 / B 320 / J 335 / X 2 | 335 | 有 | 22 |

> ⚠ **数据契约不一致（必须处理）**：`neike.json` 中 B 型题记为 `B1`，不在 `TYPE_ORDER` 内。规则：**`normalizeQuestion`（seed 与导入统一走它）在落库前对 `type` 执行 `normalizeType`，`B1/B型题/C型题 → B`、`(未分类)/null → ''`**；`T34` 校验脚本另要求数据侧产出前即归一（双保险）。否则 1460 道 B1 会被排序判为"未分类"排到章末。
> 注：`chapter` key 采用 `' / '` 拼接（实测报告即 `外科总论 / 麻醉` 形式），与 §5 的 `chapterOrder` / `ScopeFilter.chapters` 完全一致；`waike` 全库无题型 → 题库详情与刷题设置页的「题型」入口须置灰并提示（见 §13）。


## 5. 数据模型（Dexie）

```ts
export type TypeCode = 'A1'|'A2'|'A3'|'A4'|'B'|'X'|'J';
export type PracticeMode = 'seq'|'random'|'chapter'|'type'|'wrong'|'fav'|'exam';
export type QKey = string;                      // `${bankId}::${no}`

export interface Question extends BankFileQuestion { key: QKey; bankId: string; order: number; kind: 'choice'|'essay'; chapter: string[]; subject?: string }
// key = `bankId::no`；order = 原始序号 0..N-1；kind 落库时已推断完毕
export interface Bank {
  id: string; name: string; subject: string; description?: string; builtin?: boolean; createdAt: number; updatedAt: number;
  qcount: number; typeCounts: Record<string, number>; chapterOrder?: string[]; chapterCounts: Record<string, number>; seededFrom?: string;
}   // 后 4 项为缓存（qcount / typeCounts 键=题型码含 '' / 叶子章节 key 顺序 / 叶子章节题数 / 内置来源文件名）
export interface ProgressRow {
  key: QKey; bankId: string; attempts: number; correctCount: number; wrongCount: number;
  lastSelected: string; lastCorrect: boolean; lastTs: number; favorite: boolean; favTs: number; inWrong: boolean; mastered: boolean;
}
export interface Attempt { id?: number; bankId: string; key: QKey; ts: number; selected: string; correct: boolean; mode: PracticeMode; durationMs: number }
export interface Session {
  id: string; bankId: string; mode: PracticeMode; filter: ScopeFilter; signature: string;   // signature：mode+filter+exam 稳定哈希（复用判定）
  items: QKey[]; index: number; answers: Record<QKey, SessionAnswer>;                        // items 首次进入时固化
  exam?: ExamConfig; deadlineAt?: number;                                                    // 模拟考绝对截止时刻（抗退出）
  status: 'active' | 'finished' | 'abandoned'; startedAt: number; updatedAt: number; finishedAt?: number; elapsedMs: number;
  result?: ExamResult;                                                                       // 交卷后写入（含逐题对错）
}
export interface SessionAnswer { selected: string; correct: boolean | null; ts: number; selfRated?: boolean }   // correct=null：模拟考未交卷
export interface DailyRow { date: string; attempts: number; correct: number; durationMs: number }               // date='YYYY-MM-DD' 本地时区
export interface KvRow { k: string; v: unknown }
export interface Settings { activeBankId?: string; fontSize: number /*0..4*/; autoNext: boolean; autoShowExplain: boolean; seededVersion?: string; wrongBankFilter?: string /*bankId|'all'*/ }
export interface ScopeFilter { chapters?: string[]; types?: string[]; source?: 'all'|'wrong'|'fav'; includeMastered?: boolean }
export interface ExamConfig { count: number; durationSec: number; typeRatios?: Partial<Record<TypeCode, number>> }
```

**Dexie schema（版本 1）**

```ts
this.version(1).stores({
  banks:     'id, name, subject, builtin, updatedAt',
  questions: 'key, bankId, [bankId+order], [bankId+type], [bankId+no], materialId',
  progress:  'key, bankId, lastTs',
  attempts:  '++id, bankId, key, ts, [bankId+ts], mode',
  sessions:  'id, bankId, mode, status, updatedAt',
  daily:     'date',
  kv:        'k',
});
```
**索引约束（重要）**：IndexedDB 键不支持 `boolean`，`progress` 的 `inWrong/mastered/favorite` **不建索引**；错题/收藏查询固定为 `db.progress.where('bankId').equals(bid).filter(p => p.inWrong && !p.mastered)`（单库 ≤8200 行，过滤 <10ms，可接受）。`attempts` 的 `record.modify` 类更新一律走事务 `db.transaction('rw', ...)`。

## 6. 模块划分与职责

| 模块 | 职责 | 关键约束 |
|---|---|---|
| `types/models.ts` | 所有接口、`TYPE_ORDER`、`TYPE_LABEL`、`MODE_LABEL`、`DEFAULT_SETTINGS` | 无运行时依赖 |
| `db/db.ts` | Dexie 实例、schema、`dbReady` | 单例；子模块只 import `db` |
| `db/repo.ts` | 仓储查询：`getBank`、`listBanks`、`getQuestions(bankId)`、`getQuestion(key)`、`getProgress(bankId?)`、`listWrong(bankId?)`、`listFav`、`getSession`、`kvGet/kvSet`、`getSettings/setSettings`、`recalcBankCache(bankId)` | 只读查询用 `useLiveQuery` 包；写操作归 `core` |
| `core/chapters.ts` | 章节树构建、前缀匹配、叶子 key 规范化 | 纯函数 |
| `core/answer.ts` | 题型/答案归一化、判分、kind 推断、缺省值 | 纯函数；导入与答题共用同一份归一化 |
| `core/sorter.ts` | 排序模块（PRD 5.1 七条硬规则） | 纯函数、可单测、页面禁止散写排序 |
| `core/scope.ts` | 范围过滤 → 排序/打乱 → `items` | 纯函数 |
| `core/quiz.ts` | 作答落库事务（progress/attempts/daily）、收藏、错题操作、题库级联删除 | 所有写入口 |
| `core/session.ts` | 会话创建/复用/保存/交卷/放弃 | 唯一会话写入口 |
| `core/exam.ts` | 分层抽题、计分、倒计时判定 | 纯函数为主 |
| `core/stats.ts` | 统计口径（首页/题库卡片/统计页同源） | 唯一口径实现 |
| `core/importer.ts` | csv/xlsx/json 解析 → 列映射 → 校验 → 入库 | 纯解析与校验分离，入库单事务 |
| `core/exporter.ts` | 题库导出 xlsx/csv/json（可往返） | 字段用模板列名 |
| `core/backup.ts` | 全表备份/校验/恢复（事务覆盖） | 恢复必须原子 |
| `core/files.ts` | 原生/Web 文件读写差异 | 唯一平台判断处（`Capacitor.isNativePlatform()`） |
| `core/richText.ts` | Markdown 子集 → 白名单 HTML | 安全：转义 + 白名单 |
| `core/seed.ts` | 首启写入 4 内置库、恢复内置库 | 幂等（`kv.seededVersion`） |
| `core/bankAdmin.ts` | 建库/重命名/删除/缓存重算 | 删除走级联事务 |
| `store/AppContext.tsx` | Settings + Toast + 全局字体变量注入 | 不存业务数据 |
| `components/*` | 通用 UI（见 §11） | 不含业务规则 |

## 7. 关键接口签名

```ts
// ---- core/sorter.ts
export const TYPE_ORDER = ['A1','A2','A3','A4','B','X','J'] as const;
export const TYPE_LABEL: Record<string,string>;            // {A1:'A1型题',...,'':'未分类'}
export type TypeMode = 'full' | 'none' | 'partial';
export function detectBankTypeMode(qs: Pick<Question,'type'>[]): TypeMode;
export function sortWithinChapter(list: Question[]): Question[];
export function groupByChapter(qs: Question[], chapterOrder?: string[]): { key: string; chapter: string[]; items: Question[] }[];
export function sortScopeQuestions(qs: Question[], chapterOrder?: string[]): Question[];
export function shuffle<T>(list: T[], rng?: () => number): T[];   // 返回新数组，不改题目内容

// ---- core/scope.ts
export function buildScopeQuestions(all: Question[], filter: ScopeFilter, progressByKey?: Map<QKey, ProgressRow>): Question[];
export function applyModeOrder(scope: Question[], mode: PracticeMode, rng?: () => number): Question[];
export function buildItemKeys(all: Question[], filter: ScopeFilter, mode: PracticeMode, opts?: { rng?: () => number; progressByKey?: Map<QKey,ProgressRow>; exam?: ExamConfig }): QKey[];
export function scopeSignature(bankId: string, mode: PracticeMode, filter: ScopeFilter, exam?: ExamConfig): string;

// ---- core/quiz.ts
export async function submitAnswer(input: { bankId: string; key: QKey; selected: string; mode: PracticeMode; durationMs?: number; ts?: number; selfRated?: boolean }): Promise<{ correct: boolean; progress: ProgressRow }>;
export async function toggleFavorite(bankId: string, key: QKey): Promise<boolean>;
export async function markMastered(bankId: string, key: QKey, mastered: boolean): Promise<void>;
export async function removeWrong(bankId: string, key: QKey): Promise<void>;
export async function addWrong(bankId: string, key: QKey): Promise<void>;
export async function deleteBankCascade(bankId: string): Promise<void>;

// ---- core/session.ts
export async function createOrResumeSession(bankId: string, mode: PracticeMode, filter: ScopeFilter, opts?: { exam?: ExamConfig; forceNew?: boolean; rng?: () => number }): Promise<Session>;
export async function getSession(id: string): Promise<Session | undefined>;
export async function saveSessionAnswer(id: string, key: QKey, selected: string, correct: boolean | null): Promise<Session>;
export async function setSessionIndex(id: string, index: number): Promise<void>;
export async function finishSession(id: string): Promise<Session>;
export async function abandonSession(id: string): Promise<void>;
export async function findResumableSession(bankId?: string): Promise<Session | undefined>;   // 最近 updatedAt 的 active

// ---- core/exam.ts
export function drawExamQuestions(scope: Question[], cfg: ExamConfig, rng?: () => number): Question[];
export function examRemainingSec(s: Session, now?: number): number;
export function isExamExpired(s: Session, now?: number): boolean;
export function computeExamResult(s: Session, qs: Map<QKey, Question>): ExamResult;   // {score, correctCount, total, accuracy, usedMs, perType}
export async function submitExam(id: string): Promise<ExamResult>;                  // 幂等：一次性写 attempts/progress
// ---- core/stats.ts
export async function getGlobalOverview(bankId?: string): Promise<{ totalAttempts:number; totalCorrect:number; accuracy:number; doneCount:number; todayAttempts:number; todayCorrect:number; todayAccuracy:number; todayMs:number; wrongCount:number; favCount:number; streakDays:number; }>;
export async function getBankStats(bankId: string): Promise<{ qcount:number; doneCount:number; accuracy:number; attempts:number; correct:number; wrongCount:number; favCount:number }>;
export async function getDailyTrend(days: number, bankId?: string): Promise<{ date:string; attempts:number; correct:number; accuracy:number; durationMs:number }[]>;
export async function getChapterStats(bankId: string): Promise<{ key:string; chapter:string[]; total:number; done:number; accuracy:number }[]>;
export async function getTypeStats(bankId: string): Promise<{ type:string; total:number; done:number; accuracy:number }[]>;
export function dateKey(ts?: number): string;                                        // 'YYYY-MM-DD' 本地时区
export async function rebuildDaily(): Promise<void>;                                 // 删除题库/恢复备份后重算

// ---- core/importer.ts
export interface ImportIssue { row: number; level: 'error'|'warn'; field: string; message: string; }
export interface ParsedBank { questions: BankFileQuestion[]; issues: ImportIssue[]; stats: { total:number; valid:number; errorRows:number; typeCounts:Record<string,number>; chapters:string[] }; }
export function guessColumnMap(headers: string[]): ColumnMap;
export function parseCsv(text: string): { headers: string[]; rows: string[][] };
export function parseXlsx(buf: ArrayBuffer): { headers: string[]; rows: string[][] };
export function parseJsonAny(text: string): BankFile | BankFileQuestion[];
export function rowsToQuestions(headers: string[], rows: string[][], map: ColumnMap, bankId: string): ParsedBank;
export async function commitImport(parsed: ParsedBank, opts: { target: { kind:'new'; name:string; subject:string } | { kind:'append'; bankId:string }; dupPolicy: 'skip'|'renumber'; includeWarn?: boolean }): Promise<{ bankId:string; added:number; skipped:number; failed:number }>;
```

## 8. 关键流程

### 8.1 首次启动 seed + 路由引导

```mermaid
sequenceDiagram
  participant M as main.tsx
  participant S as core/seed.ts
  participant DB as Dexie
  M->>DB: open('medexam') 建表(version 1)
  M->>S: seedBuiltinBanks()
  S->>DB: kv.get('seededVersion')
  alt 未 seed
    loop 4 个内置库（lazy import JSON）
      S->>S: normalizeQuestion 推断 kind / 答案归一 / chapter 数组化
      S->>DB: transaction rw: bulkPut questions(500/块) + put bank(统计缓存)
    end
    S->>DB: kv.put(seededVersion='1')
  else 已 seed
    S-->>M: 直接进入
  end
  M->>M: 注入 --q-font-size，HashRouter 渲染首页，useLiveQuery 取 overview
```
> 题库 JSON 用 `import.meta.glob('../assets/banks/*.json')` **懒加载**，避免首包塞入 ≈2 万题；写入期首页骨架屏 + 「正在写入内置题库…」（低端机 2-5s）。


### 8.2 会话创建 / 恢复

```mermaid
sequenceDiagram
  participant P as PracticeSetupPage
  participant SS as core/session.ts
  participant SC as core/scope.ts
  participant SO as core/sorter.ts
  participant DB as Dexie
  P->>SS: createOrResumeSession(bankId, mode, filter, {exam})
  SS->>SS: sig = scopeSignature(bankId, mode, filter, exam)
  SS->>DB: sessions where bankId + status='active' + signature===sig
  alt 命中 active 会话
    SS-->>P: 原 session（items/index/answers 原样，即「继续练习」）
  else 未命中
    SS->>DB: questions where bankId（按 order 升序）
    SS->>SC: buildItemKeys(all, filter, mode, opts)
    SC->>SC: buildScopeQuestions（chapters 前缀 / types / source=wrong|fav）
    SC->>SO: sortScopeQuestions(scope, chapterOrder)
    SC->>SC: random → shuffle（只换排列）；exam → drawExamQuestions（分层抽题）
    SC-->>SS: items: QKey[]
    SS->>DB: put session {items, index:0, answers:{}, status:'active', deadlineAt}
    SS-->>P: 新 session
  end
  P->>P: navigate('/quiz/'+session.id)；首页「继续练习」走 findResumableSession()
```

### 8.3 作答提交（练习模式，实时落库）

1. 点选项**只选中**（单选替换、多选累加）；点「提交答案」→ `isCorrect(selected, q.answer)`。
2. `saveSessionAnswer(sid,key,selected,correct)` + `submitAnswer({bankId,key,selected,mode,durationMs})`；后者在**单事务** `rw(progress, attempts, daily)` 内：`progress.attempts+1`、`correctCount/wrongCount`、`lastSelected/lastCorrect/lastTs`，答错则 `inWrong=true, mastered=false`；`attempts.add`；`daily[dateKey]` 累加。
3. 页面刷新：正确项绿、错选红、展开 `explanation`（RichText）、收藏态；点「下一题」`setSessionIndex(sid, i+1)`。
4. 返回/杀进程 → 重进 `/quiz/:sid` 恢复 `index` 与已判状态；已判题不可重复提交（`answers[key]` 已存在即禁用提交）。


### 8.4 模拟考：抽题、倒计时、一次性交卷

- 创建：`createOrResumeSession(bankId,'exam',filter,{exam})` → `drawExamQuestions(scope,cfg)` 按题型比例分层抽题（不足从剩余题补齐、去重）→ 写 `deadlineAt = now + durationSec*1000`（绝对时间，抗退出）。
- 作答中：`saveSessionAnswer(sid,key,selected,null)`，**不判定、不写 attempts、不显解析**；答题卡仅显示已答/未答。
- 计时：`examRemainingSec(session)` 每秒 tick；`< 60s` 标红。
- 交卷（用户二次确认并提示未答数 / 倒计时归零自动）→ `submitExam(sid)`：**首行幂等判断** `if (s.status==='finished') return s.result!`；否则逐题判分（未答=错、多选全对才得分）→ `score = round(100*对/总, 1)` → 单事务一次性写 `progress`/`attempts(mode:'exam')`/`daily` 与 `session{status:'finished', result}` → 跳 `/exam-result/:sid`。
- 中途退出：仅保存 `index/answers`（`status` 仍 `active`），首页「继续练习」可恢复，我的/设置提供「放弃」（`abandonSession`，不计成绩）。


### 8.5 错题 / 收藏更新

| 触发 | 写入（`progress`） |
|---|---|
| 提交且判定为错 | `wrongCount+1, inWrong=true, mastered=false`（已掌握题再错 → 自动回炉 P1-05） |
| 收藏 / 取消收藏 | `favorite=true, favTs=now` / `favorite=false` |
| 错题页删除 | `inWrong=false`（保留 `wrongCount/lastTs`） |
| 标记已掌握 / 取消 | `mastered=true` / `false`（条目仍在库，可筛「已掌握」查看） |

- 答对**不**自动移出错题本（PRD 8.2）；错题练习默认范围 `inWrong && !mastered`。
- 查询固定为 `db.progress.where('bankId').equals(bid).filter(...)`（布尔字段不可建索引，见 §5）。
- 收藏练习默认范围 `favorite === true`；答题页星标与收藏夹靠 `useLiveQuery` 双向同步。


### 8.6 导入校验入库

1. 选文件 → `parseXlsx(buf)` / `parseCsv(text)` / `parseJsonAny(text)` → `{headers, rows}`。
2. `guessColumnMap(headers)` → `ColumnMap`（UI 可手改）→ `rowsToQuestions(headers, rows, map, bankId)` → `ParsedBank{questions, issues, stats}`。
3. 预览：前 20 条 + 统计条（总行/有效/错误行/题型分布/章节数）+ 问题清单（行号/级别/字段/原因）；error 行默认不入库，可勾「忽略错误行继续」。
4. `commitImport(parsed,{target, dupPolicy})`：单事务 `rw(questions, banks)`；追加时按 `[bankId+no]` 查重 → `skip` 丢弃 / `renumber` 为 `${no}-${k}`；`order` 从 `bank.qcount` 递增；分块 `bulkPut` → `recalcBankCache` → 返回 `{added, skipped, failed}` → Toast + 跳题库详情。
5. 追加不影响已有题的 `progress`（已做/错题/收藏不动）。

### 8.7 备份 / 恢复

- 导出：`createBackup()` → `{format:'medexam-backup', version:1, exportedAt, data:{banks,questions,progress,attempts,sessions,daily,kv}}` → `saveBlobToDevice('medexam-backup-YYYYMMDD-HHmm.json', blob)`（原生：Filesystem 写 Cache → Share 面板；Web：Blob + `a[download]`）。
- 恢复：`pickFile` → `validateBackup(json)`（中文错误列表）→ 二次确认「将覆盖现有数据」→ `restoreBackup(backup,'overwrite')` 在**单个 `db.transaction('rw', db.tables)`** 内覆盖全部表（失败自动回滚，无半写入）→ `recalcAllBankCache()` + `rebuildDaily()` → 首页刷新。


## 9. 排序算法（`core/sorter.ts`）与边界用例

```
sortScopeQuestions(qs, chapterOrder?):
  groups = groupByChapter(qs, chapterOrder)       # 章节顺序: chapterOrder 中出现的按序 → 未列出的按首次出现
  out = []
  for g in groups:
      out.push(...sortWithinChapter(g.items))
  return out                                      # 章节组之间不做跨章重排

groupByChapter(qs, chapterOrder?):
  key(q) = q.chapter.length ? q.chapter.join(' / ') : '未分类章节'
  保持 q.order 升序作为输入基线（调用前已按 order 稳定）; 缺章组排在最后

sortWithinChapter(list):
  mode = detectBankTypeMode(list)                 # 'full' | 'none' | 'partial'
  if mode == 'none': return list 按 order 升序                     # 规则 3：不推测题型
  rank(q) = TYPE_ORDER.indexOf(q.type)（不在表内 → ∞，视为未分类）
  blocks = blockify(list)      # materialId 相同且连续者合并为一个块, 块内保持 order 升序
                               # 块的 rank = min(成员 rank), 块的 order = min(成员 order)
  typed   = blocks where block.rank < ∞  → 稳定排序 by (rank, block.order)
  untyped = blocks where block.rank == ∞ → 稳定排序 by block.order
  return flatten(typed) ++ flatten(mode=='partial' ? untyped : untyped)   # 未分类统一排末尾（规则 4）

detectBankTypeMode(qs):
  n = qs.length; k = count(q.type !== '')
  k == 0 → 'none'; k == n → 'full'; else 'partial'

shuffle(list, rng=Math.random): Fisher–Yates 拷贝版，只重排数组元素引用
```
**关键性质与边界用例**

| # | 场景 | 期望 |
|---|---|---|
| 1 | 库全有题型 | 章内按 A1→A2→A3→A4→B→X→J，同型按 `order`；无 `type===''` 项 |
| 2 | 库全无题型（外科学 8000 题） | 顺序＝章节首次出现顺序 + 章内 `order`，不推断题型 |
| 3 | 部分标记（含 634 道 J） | 已标记按 TYPE_ORDER（J 最后）；`''` 集中于章内末尾 |
| 4 | 子范围只有一个题型（如仅 A1） | `mode='full'`，结果＝按 order，等价于局部无变化（per-scope 判定安全） |
| 5 | 子范围全是未分类 | `mode='none'`，原序；不会把整库的 'partial' 语义带进来 |
| 6 | `chapter: []` 的题 | 归入「未分类章节」组，排最后，不丢题 |
| 7 | 未知题型字符（脏数据） | rank=∞ 视同未分类；导入时已被 `normalizeType` 归一为 `''` 并告警 |
| 8 | case/shared 组题 | 同 `materialId` 合并为块 → 排序后仍相邻（不会因题型/order 被拆散） |
| 9 | 题数守恒 | 单测断言 `out.length === in.length` 且 `new Set(out.map(k)).size === in.length` |
| 10 | 重复 `no` | 导入即拦截（error 级 issue）；sorter 在 dev 下 `assertUnique` |
| 11 | `shuffle` 后字段完整性 | 断言每题的 `stem/options/answer` 与源对象同引用（只换排列） |
| 12 | `rng` 注入 | 传固定序列 rng，断言输出数组可与快照比对 |

## 10. 导入字段映射与归一化规则

| 目标字段 | 别名（不区分大小写/全角半角、去首尾空白） |
|---|---|
| `no` | 题目编号、题号、编号、序号、id |
| `stem` | 题干、题目、问题、content |
| `type` | 题型、类型、questionType |
| `options[]` | 选项A..选项H、A..H、optionA..optionH、选项A./A、 |
| `answer` | 正确答案、答案、answer、标准答案 |
| `refAnswer` | 参考答案、答案要点、解答 |
| `explanation` | 答案解析、解析、解释、analysis、点评 |
| `subject` | 科目、学科、subject |
| `chapter` | 章节、目录、章节路径、分类、chapter（分隔符 `/`、`>`、`-`、`\` 统一切成数组） |
| `difficulty` | 难度、level、difficulty |
| `materialId` | 材料编号、共用材料编号、材料ID、组号 |
| `materialText` | 共用材料、材料、共用题干、病例 |

**题型归一化（`answer.ts#normalizeType`，导入与答题同源）**

```
去空白, 转大写(仅英文/字母部分)
A1 / A1型题 / A1题 / 单选A1 / 最佳选择题 → A1
A2 / A2型题 / 病例题 → A2 ;  A3 / A3型题 → A3 ;  A4 / A4型题 → A4
B / B1 / B1型题 / B型题 / 配伍题 → B ;  C型题 → B（兼容旧命名）
X / 多选 / 多选题 / 多项选择题 / 不定项 / 不定项选择题 → X
J / 简答 / 简答题 / 大题 / 论述 / 论述题 / 问答 / 问答题 / 名词解释 → J
单选择题 / 单选题 / 单选 → ''（未分类，不得武断归入 A1）
其他无法识别 → '' + 产生 warn issue `type 非法，已归为未分类`
```

**答案归一化（`normalizeAnswer`）**：去空白、全角字母转半角、大写、剔除分隔符 `, 、 ; / 空格`、去重、按字母序升序 → `"A,B"`/`"ab"`/`"A B"` 均 → `"AB"`。多选判定 `isMultiAnswer = len(answer) > 1`。

**kind 推断（`inferKind`）**：`type === 'J'` → `essay`；`options.filter(nonEmpty).length === 0` 且 `answer` 无字母 → `essay`(options=[], refAnswer=answer 文本)；否则 `choice`。

**校验 issue**（`{row, level, field, message}`，`error` 行默认不入库，可勾选"忽略错误行继续导入"）：

| 规则 | 级别 |
|---|---|
| 缺 `stem` | error |
| choice 缺 `answer` | error |
| answer 字母下标 ≥ options.length | error |
| choice 的 options 有效项 < 2 | error |
| 同文件内 `no` 重复 | error（后者） |
| `no` 为空 | warn（自动生成 `auto-{row}`） |
| `type` 无法识别 | warn（→ `''`） |
| `chapter` 为空 | warn（归「未分类章节」） |
| 缺 `explanation` | 不报 |

**追加策略**：`skip`（默认，按 `[bankId+no]` 或 `no` 缺失时按 `hash(stem+options)` 判重）／`renumber`（重编号 `${no}-${k}` 直到唯一）。实施细节见 `exporter.ts`（导出→再导入 round-trip：`no` 原值、章节用 `chapter.join(' > ')`、答案大写、题型用题型码）。

## 11. UI 设计规范与路由

**色板（Tailwind extend）**：`primary-600 #2563EB`（主）/`primary-700 #1D4ED8`（按下）/`primary-50 #EFF6FF`（选中底）、`bg #F5F7FA`、`surface #FFFFFF`、`border #E2E8F0`、`text #0F172A`、`text-muted #64748B`、`success #16A34A`、`danger #DC2626`（错选底 `#FEE2E2`）、`warn #F59E0B`。
**间距/圆角**：4px 栅格；卡片 `rounded-2xl` + `shadow-sm`；按钮 `rounded-xl`，高 44px（触控）；页面左右 `px-4`。
**安全区**：`TabBar` 高 56px + `padding-bottom: env(safe-area-inset-bottom)`；二级页顶部 `padding-top: max(12px, env(safe-area-inset-top))`；答题页底部按钮栏同样留安全区，配合 `scroll-margin-bottom` 防软键盘遮挡。
**响应式**：`AppShell = <div className="mx-auto w-full max-w-[480px] min-h-screen bg-white md:my-4 md:rounded-3xl md:shadow-lg">`；桌面端不出现横向滚动。
**字号**：`--q-font-size`（14/16/18/20/22 五档，`settings.fontSize` 0..4），作用域 `.quiz-body { font-size: var(--q-font-size) }`。
**通用组件**：`AppShell`（外壳+TabBar/返回）、`PageHeader`（标题+返回+右操作）、`Sheet`（底部弹层，`translate-y` 动画 + 遮罩 + `max-h-[70vh]` 内部滚动）、`Dialog`（居中确认，danger 变体）、`Toast`（顶部 1.8s，`role="status"`）、`EmptyState`（图标+文案+主按钮）、`ProgressRing`（SVG，首页/成绩页）、`RichText`（`dangerouslySetInnerHTML`）、`OptionItem`（A-F 圆标 + 状态色：选中/正确绿/错误红/不可点）、`QuestionCard`（材料区 + 题干 + 选项区）、`AnswerSheet`（题号宫格 + 状态色 + 交卷）、`ChapterTree`（可折叠树 + 题量徽标）、`TypeStats`（题型条）、`BankCard`、`charts/LineChart|BarChart`。
**路由表（HashRouter）**

| 路由 | 页面 | Tab | 备注 |
|---|---|---|---|
| `/` | HomePage | Tab1 | 概览 6 指标 + 继续练习 + 最近 5 条 |
| `/banks` | BanksPage | Tab2 | 题库卡片 + 新建/导入 |
| `/bank/:bankId` | BankDetailPage | — | 章节树 + 题型统计 + 开始练习/导入/导出/重命名/删除 |
| `/practice/:bankId` | PracticeSetupPage | — | 题型/章节/模式三弹层 + 范围题量 + 开始/继续 |
| `/quiz/:sessionId` | QuizPage | — | 答题、答题卡、收藏、计时、交卷 |
| `/exam-result/:sessionId` | ExamResultPage | — | 成绩 + 逐题解析 |
| `/wrong` | WrongPage | Tab3 | 题库切换（含全部）+ 筛选 + 批量 |
| `/favorites` | FavoritesPage | — | 从我的/首页进入 |
| `/stats` | StatsPage | — | 趋势 + 维度统计 |
| `/import` | ImportPage | — | 可带 `?bankId=` 走追加 |
| `/profile` | ProfilePage | Tab4 | 入口集合 + 备份恢复 + 恢复内置题库 |
| `/settings` | SettingsPage | — | 字号/交互偏好 |
| `/review/:bankId/:qno` | ReviewPage | — | 单题解析回顾 |

**返回键（`@capacitor/app`）**：`useAppBack` 全局监听 → 优先关闭打开的 Sheet/Dialog（注册栈）→ 否则 `history.length>1` 则 `navigate(-1)` → 根路由 `App.exitApp()`。

## 12. 性能与容量

| 项 | 措施 |
|---|---|
| 首包体积 | 题库 JSON **懒加载**（`import.meta.glob` 不 eager）；图片走 `public/qimg` 不打包进 JS |
| seed 写入 | 分块 `bulkPut`（500/块）单事务；写 `banks` 缓存字段避免后续全表扫描 |
| 翻题延迟 | 会话 `items` 只存 key；当前题按 `db.questions.get(key)` 或页面级 `Map` 缓存（进答题页一次性 `bulkGet(items)`，8000 题 ≈ 20MB 峰值 → 改为**滑窗缓存：当前 ±20 题**，总量控制） |
| 统计聚合 | 全量概览走 `daily` + `progress` 计数缓存；单库维度用 `attempts.where('[bankId+ts]')` 索引范围；`getChapterStats` 一次性 `getQuestions(bankId)` 后聚合 |
| liveQuery | 首页/题库页只 `useLiveQuery` 聚合函数结果，避免订阅 2 万行对象 |
| 删除题库 | 单事务删 `questions/progress/attempts/sessions`（`where('bankId')`）+ 删 `banks` + `rebuildDaily()`；大库删除用 `bulkDelete` 分块 |

## 13. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 4 库 2 万题 JSON 首启写入耗时（低端机 2-5s） | 首屏白屏/超时 | 写入期间骨架屏 + 进度条；分块事务；`seededVersion` 幂等；失败可重入 |
| Android WebView 长期占用 IndexedDB 配额/被清理 | 数据丢失 | 「我的」显眼位置提供「导出备份」；备份文件走 Share 存用户目录 |
| 富文本内嵌 Markdown/HTML 脏标签导致 XSS 或破版 | 显示异常 | `escapeHtml` 先行 + 白名单标签/属性过滤 + 丢弃 `on*`/`javascript:` |
| 章节名含 `/`、`>` 导致路径 key 冲突 | 章节树串层 | 章节统一存 `string[]`，key 用 `' / '` 拼接且仅作 key；分隔符在导入时按最长匹配切分 |
| 布尔字段无法建索引 | 错题查询变慢 | 已明确只按 `bankId` 索引 + JS 过滤；若后续慢，加 `inWrongNum: 0|1` 派生字段做复合索引（预留迁移版本 2） |
| 模拟考中途退出重复计分 | 统计虚高 | `submitExam` 幂等（`status==='finished'` 直接返回）+ 单事务 |
| Capacitor 6 需 JDK 17 / AGP 8 | 打包失败 | `scripts/build-android.mjs` 前置检查 `java -version`；README 写明 JDK17 要求 |
| xlsx 解析大文件（1 万行）卡 UI | 交互卡顿 | `await new Promise(r=>setTimeout(r))` 分片解析前让出主线程；预览只保留前 20 题，全部题留内存到 commit |
| `useLiveQuery` 依赖不稳导致重复订阅 | 抖动 | 查询函数全部 `useCallback`，依赖仅 `[bankId, filterKey]` |
| 外科学无题型标记 | 题型模式不可用 | 题型入口按 `bank.typeCounts` 只展示有数据的题型；当 `detectBankTypeMode==='none'` 时题型入口置灰并提示「该题库无题型分类」 |

## 14. 未决事项与假设（Anything UNCLEAR）

1. **`BankFile.id` 与 Dexie `bank.id`**：约定内置为 `builtin-waike / builtin-neike / builtin-quanke / builtin-shenjing`；导入 JSON 若带 `id` 且与现有冲突，追加时改用新 id（`imp-{ts}`）。
2. **`chapterOrder` 粒度**：仅叶子章节 key；父节点顺序由叶子首次出现顺序推导。若数据侧提供完整目录顺序（推荐），按 `chapterOrder` 前置，其余靠后。
3. **图片体积**：`public/qimg` 随 APK 打包，需主理人控制总量（建议 ≤30MB、单图 ≤200KB）；超限时改为「按需从 assets 拷贝到 Filesystem」。本期按打包处理。
4. **简答题统计口径**：PRD P1-01 要求"简答题不计入选择题正确率"，但 team-lead 口径为"essay 自评同样计一次作答"。本期按 team-lead 口径实现（自评计入 total attempts/correct），并在统计页单列「简答自评」细分项，不改总口径。
5. **`daily` 无 bankId**：跨库总览直接用；单库趋势从 `attempts` 聚合（成本可控）。删除题库/恢复备份后统一 `rebuildDaily()`。
6. **模拟考"未完成考试"入口位置**：首页「继续练习」优先恢复最近 active 会话（含 exam），并在我的/设置提供「放弃」。
7. **A3/A4 材料来源**：以 `materialId` + `materialText` 显式提供为准；若数据侧未拆出（每题重复整段材料），`materialId` 缺省则按"每题自带全文"展示，不做智能合并（PRD 8.5 假设）。
8. **Web 端导出**：Chrome/Desktop 用 `a[download]`；iOS Safari 不支持则不作为目标平台。
