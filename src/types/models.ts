/**
 * 医考智练（MedExam）类型契约与常量。
 * 说明：本文件不包含任何运行时依赖，可被 core/db/pages 任意引用。
 */

/** 题型代码；'' 表示未分类 */
export type TypeCode = 'A1' | 'A2' | 'A3' | 'A4' | 'B' | 'X' | 'J';
/** 题库中题目的题型（含未分类 ''） */
export type QType = '' | TypeCode;
/** 练习模式 */
export type PracticeMode = 'seq' | 'random' | 'recite' | 'quick' | 'chapter' | 'type' | 'wrong' | 'fav' | 'exam';
/** 题目全局主键：`${bankId}::${no}` */
export type QKey = string;

/** 题型排序顺序（与 PRD 5.1 一致） */
export const TYPE_ORDER: readonly TypeCode[] = ['A1', 'A2', 'A3', 'A4', 'B', 'X', 'J'];

/** 题型展示文案（含未分类） */
export const TYPE_LABEL: Record<string, string> = {
  A1: 'A1型题',
  A2: 'A2型题',
  A3: 'A3型题',
  A4: 'A4型题',
  B: 'B型题',
  X: 'X型题',
  J: '简答题',
  '': '未分类',
};

/** 模式展示文案 */
export const MODE_LABEL: Record<PracticeMode, string> = {
  seq: '顺序练习',
  random: '随机练习',
  recite: '背题模式',
  quick: '快刷模式',
  chapter: '章节练习',
  type: '题型练习',
  wrong: '错题练习',
  fav: '收藏练习',
  exam: '模拟考试',
};

/** 模式说明 */
export const MODE_DESC: Record<PracticeMode, string> = {
  seq: '按章节与题型顺序练习，适合系统复习',
  random: '在所选范围内随机出题；同一范围已有练习进度时会接着该进度继续，如需重新洗牌请先「重做」',
  recite: '直接显示正确答案与解析，快速记忆；不计入答题统计',
  quick: '选完立即判分：答对自动下一题，答错停下看解析',
  chapter: '按所选章节顺序练习（需先选择章节）',
  type: '按所选题型集中练习（需先选择题型）',
  wrong: '只练错题本中尚未掌握的题目',
  fav: '只练收藏夹中的题目',
  exam: '从题库按题型比例抽题，限时闭卷，交卷后评分',
};

/** 所有练习模式顺序（UI 列表用）：seq/random/recite/quick 为整段范围基础模式，chapter/type 需选范围，wrong/fav/exam 定向末尾 */
export const MODE_ORDER: readonly PracticeMode[] = [
  'seq',
  'random',
  'recite',
  'quick',
  'chapter',
  'type',
  'wrong',
  'fav',
  'exam',
];

/** 共享刷题进度的模式组 G（v1.4）：同 bankId + 章节/题型 等价即共用同一会话（签名不含 mode） */
export const SHARED_MODES: readonly PracticeMode[] = [
  'seq',
  'random',
  'recite',
  'quick',
  'chapter',
  'type',
];

/**
 * 应用版本号（展示用：带 v、无补丁号）。
 * 注意：与需求文档编号（PRD v1.1 / v1.2 / v1.3）不是同一序列，勿互相对齐。
 * 包元数据 `package.json` 需为 `${APP_VERSION.slice(1)}.0`（由 version.test.ts 守护）。
 */
export const APP_VERSION = 'v1.1';

/** 字号档位（px） */
export const FONT_SIZES: readonly number[] = [14, 16, 18, 20, 22];
/** 字号档位文案 */
export const FONT_LABELS: readonly string[] = ['小', '较小', '标准', '较大', '大'];

/** 未分类章节展示名（chapter 为空数组时使用） */
export const UNCLASSIFIED_CHAPTER_LABEL = '未分类章节';

/** 内置题库 id（顺序即展示顺序） */
export const BUILTIN_IDS: readonly string[] = [
  'builtin-waike',
  'builtin-neike',
  'builtin-quanke',
  'builtin-shenjing',
];

/** 内置题库种子版本（变更数据结构时递增） */
export const SEED_VERSION = 'v1';

/** 内置题库 manifest 文件相对 banks 目录的文件名 */
export const BANK_MANIFEST_FILE = 'manifest.json';

/** 默认设置 */
export const DEFAULT_SETTINGS = {
  fontSize: 2, // 18px
  autoNext: false,
  autoShowExplain: true,
};

// ---------------------------------------------------------------------------
// 题库文件契约（内置 JSON 与导入/导出统一）
// ---------------------------------------------------------------------------

export interface BankFileQuestion {
  /** 题库内唯一编号 */
  no: string;
  /** 题型（原始可含别名，归一化后只允许 QType） */
  type: string;
  /** 题型类别；缺省按 type/options 推断 */
  kind?: 'choice' | 'essay';
  /** 题干（不含共用材料） */
  stem: string;
  /** 选项文本（essay 为空数组） */
  options?: string[];
  /** 选择题正确答案：大写字母升序（如 "ABD"）；essay 为 '' */
  answer?: string;
  /** 简答题参考答案 */
  refAnswer?: string;
  explanation?: string;
  /** 章节路径 */
  chapter?: string[];
  difficulty?: number;
  /** 共用材料/共用选项组 id */
  materialId?: string;
  materialKind?: 'case' | 'shared';
  /** case（A3/A4 病例）材料全文 */
  materialText?: string;
  /** shared（B 型）共用选项 */
  sharedOptions?: string[];
}

export interface BankFile {
  format: 'medexam-bank';
  version: number;
  id: string;
  name: string;
  subject: string;
  description?: string;
  builtin?: boolean;
  /** 叶子章节 key（chapter.join(' / ')）建议顺序 */
  chapterOrder?: string[];
  questions: BankFileQuestion[];
}

// ---------------------------------------------------------------------------
// Dexie 数据模型
// ---------------------------------------------------------------------------

/** 落库题目（归一化完毕） */
export interface Question {
  /** `${bankId}::${no}` */
  key: QKey;
  bankId: string;
  /** 原始序号 0..N-1（导入追加时继续递增，不重排） */
  order: number;
  no: string;
  type: QType;
  kind: 'choice' | 'essay';
  stem: string;
  options: string[];
  answer: string;
  refAnswer?: string;
  explanation?: string;
  chapter: string[];
  difficulty?: number;
  materialId?: string;
  materialKind?: 'case' | 'shared';
  materialText?: string;
  sharedOptions?: string[];
  subject?: string;
}

/** 题库元数据（含缓存统计） */
export interface Bank {
  id: string;
  name: string;
  subject: string;
  description?: string;
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
  /** 题目总数 */
  qcount: number;
  /** 题型分布（键=题型码，含 ''） */
  typeCounts: Record<string, number>;
  /** 叶子章节 key 顺序 */
  chapterOrder?: string[];
  /** 叶子章节题数 */
  chapterCounts: Record<string, number>;
  /** 内置来源文件名 */
  seededFrom?: string;
}

/** 单题作答状态（progress 表） */
export interface ProgressRow {
  key: QKey;
  bankId: string;
  attempts: number;
  correctCount: number;
  wrongCount: number;
  lastSelected: string;
  lastCorrect: boolean;
  lastTs: number;
  favorite: boolean;
  favTs: number;
  inWrong: boolean;
  mastered: boolean;
}

/** 作答流水（attempts 表，++id 自增） */
export interface Attempt {
  id?: number;
  bankId: string;
  key: QKey;
  ts: number;
  selected: string;
  correct: boolean;
  mode: PracticeMode;
  durationMs: number;
}

/** 会话内单题作答 */
export interface SessionAnswer {
  selected: string;
  /** null 表示未判定（练习模式=已选未提交；模拟考=已答未交卷） */
  correct: boolean | null;
  ts: number;
  /** 简答题自评标记 */
  selfRated?: boolean;
}

/** 练习/考试会话 */
export interface Session {
  id: string;
  bankId: string;
  mode: PracticeMode;
  filter: ScopeFilter;
  /** mode+filter+exam 的稳定签名（复用判定） */
  signature: string;
  /** 题目 key 列表（首次进入时固化） */
  items: QKey[];
  index: number;
  answers: Record<QKey, SessionAnswer>;
  exam?: ExamConfig;
  /** 模拟考绝对截止时间戳（抗退出） */
  deadlineAt?: number;
  status: 'active' | 'finished' | 'abandoned';
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  elapsedMs: number;
  result?: ExamResult;
}

/** 每日学习摘要（date='YYYY-MM-DD' 本地时区） */
export interface DailyRow {
  date: string;
  attempts: number;
  correct: number;
  durationMs: number;
}

/** 键值存储行 */
export interface KvRow {
  k: string;
  v: unknown;
}

/** 全局设置 */
export interface Settings {
  activeBankId?: string;
  /** 字号档位索引 0..4 → FONT_SIZES */
  fontSize: number;
  /** 答对/提交后自动跳下一题（仅在非模拟考） */
  autoNext: boolean;
  /** 提交后自动展开解析 */
  autoShowExplain: boolean;
  /** 错题本题库筛选记忆：bankId | 'all' */
  wrongBankFilter?: string;
  seededVersion?: string;
}

/** 题目范围筛选 */
export interface ScopeFilter {
  /** 章节节点 key 数组（`chapter.join(' / ')`，命中自身与全部子节点） */
  chapters?: string[];
  /** 题型数组（含 '' 表示未分类）；空/未设置=全部 */
  types?: string[];
  /** 题目来源：全部/错题/收藏 */
  source?: 'all' | 'wrong' | 'fav';
  /** 错题范围是否包含已掌握题（默认 false） */
  includeMastered?: boolean;
  /** 错题/收藏练习是否随机（默认 false=顺序） */
  shuffle?: boolean;
}

/** 模拟考配置 */
export interface ExamConfig {
  /** 题量 */
  count: number;
  /** 时长（秒） */
  durationSec: number;
  /** 各题型相对权重（键=题型码含 ''）；0=不抽；未列出默认 1 */
  typeRatios?: Record<string, number>;
}

/** 模拟考分题型正确率 */
export interface ExamTypeStat {
  type: string;
  total: number;
  correct: number;
  accuracy: number;
}

/** 模拟考成绩 */
export interface ExamResult {
  /** 百分制得分（保留 1 位小数） */
  score: number;
  correctCount: number;
  total: number;
  accuracy: number;
  /** 用时（毫秒） */
  usedMs: number;
  perType: ExamTypeStat[];
  /** 逐题对错 */
  results: Record<QKey, boolean>;
  /** 实际作答题数 */
  answeredCount: number;
  finishedAt: number;
}

/** 首页/我的/统计 全局概览 */
export interface OverviewStats {
  totalAttempts: number;
  totalCorrect: number;
  accuracy: number;
  doneCount: number;
  todayAttempts: number;
  todayCorrect: number;
  todayAccuracy: number;
  todayMs: number;
  wrongCount: number;
  favCount: number;
  streakDays: number;
}

/** 单库统计 */
export interface BankStats {
  qcount: number;
  doneCount: number;
  accuracy: number;
  attempts: number;
  correct: number;
  wrongCount: number;
  favCount: number;
}

/** 章节维度统计行 */
export interface ChapterStat {
  key: string;
  chapter: string[];
  total: number;
  done: number;
  accuracy: number;
  attempts: number;
  correct: number;
}

/** 题型维度统计行 */
export interface TypeStat {
  type: string;
  total: number;
  done: number;
  accuracy: number;
  attempts: number;
  correct: number;
}

/** 趋势数据点 */
export interface TrendPoint {
  date: string;
  attempts: number;
  correct: number;
  accuracy: number;
  durationMs: number;
}

/** 导入问题条目 */
export interface ImportIssue {
  /** 原始行号（含表头，从 2 开始；JSON 导入为数组下标+1） */
  row: number;
  level: 'error' | 'warn';
  field: string;
  message: string;
}

/** 导入解析统计 */
export interface ParsedBankStats {
  /** 数据总行数（不含全空行） */
  total: number;
  /** 有效题数 */
  valid: number;
  /** 错误行数（已剔除） */
  errorRows: number;
  typeCounts: Record<string, number>;
  /** 章节 key 列表 */
  chapters: string[];
}

/** 解析后的题库（待校验/待入库） */
export interface ParsedBank {
  questions: BankFileQuestion[];
  issues: ImportIssue[];
  stats: ParsedBankStats;
  meta?: {
    name?: string;
    subject?: string;
    description?: string;
    chapterOrder?: string[];
  };
}

/** 备份文件 */
export interface BackupFile {
  format: 'medexam-backup';
  version: number;
  exportedAt: string;
  app?: string;
  data: {
    banks: Bank[];
    questions: Question[];
    progress: ProgressRow[];
    attempts: Attempt[];
    sessions: Session[];
    daily: DailyRow[];
    kv: KvRow[];
  };
}

/** 表名列表（备份覆盖/校验用） */
export const BACKUP_TABLES = [
  'banks',
  'questions',
  'progress',
  'attempts',
  'sessions',
  'daily',
  'kv',
] as const;

// ---------------------------------------------------------------------------
// 自动本地备份（v1.2）：每次打开 / 退出时把学习进度快照存到本机（不含题库题目）
// ---------------------------------------------------------------------------

/** 自动备份触发来源 */
export type AutoBackupTrigger = 'open' | 'exit' | 'restore';

/** 自动备份最多保留份数 */
export const AUTO_BACKUP_LIMIT = 5;

/** 自动备份快照格式标识（与完整备份 medexam-backup 互不混用） */
export const AUTO_BACKUP_FORMAT = 'medexam-autobackup';

/** 自动备份快照版本 */
export const AUTO_BACKUP_VERSION = 1;

/** 触发来源展示文案 */
export const AUTO_BACKUP_TRIGGER_LABEL: Record<AutoBackupTrigger, string> = {
  open: '打开应用',
  exit: '退出或切后台',
  restore: '恢复完整备份后',
};

/** 自动备份元信息计数（列表展示用，避免解析大 payload） */
export interface AutoBackupCounts {
  progress: number;
  attempts: number;
  sessions: number;
  daily: number;
}

/** 自动备份快照（payload）：只含学习进度，绝不含 banks / questions */
export interface AutoBackupPayload {
  format: 'medexam-autobackup';
  version: 1;
  /** ISO 字符串 */
  createdAt: string;
  trigger: AutoBackupTrigger;
  data: {
    progress: ProgressRow[];
    attempts: Attempt[];
    sessions: Session[];
    daily: DailyRow[];
    /** = kv['settings'] 原样（不含 seededVersion / seededBanks） */
    settings: Settings;
  };
}

/** 自动备份表行（db.autoBackups） */
export interface AutoBackupRow {
  id?: number;
  /** Date.parse(payload.createdAt) */
  createdAt: number;
  trigger: AutoBackupTrigger;
  payload: AutoBackupPayload;
  /** JSON.stringify(payload).length */
  size: number;
  counts: AutoBackupCounts;
}
