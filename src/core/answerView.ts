/**
 * 答题页「合并答案视图」纯函数（v1.6，不读写 DB、不修改入参）。
 *
 * 唯一职责：把「本次会话 answers」与「全局 progress」合并成一份派生视图，
 * 让答题页的选中态 / 锁定只读 / 对错 / 答题卡统计 / 答题卡着色只有一处口径。
 *
 * 题级「已答」口径与 v1.5 B2 完全一致：`progress.attempts > 0`，对错取 `lastCorrect === true`。
 * 严禁用 `correctCount / wrongCount / inWrong / mastered / favorite` 判已答。
 *
 * 合并且仅合并「共享组 G 且无 source」的模式（seq / random / quick / chapter / type）；
 * `recite`（背题）零视觉变更、`exam` / `wrong` / `fav` / 带 source 的混合会话恒不合并。
 */
import { isSharedMode } from './scope';
import type { PracticeMode, ProgressRow, QKey, ScopeFilter, SessionAnswer } from '../types/models';

/** 题级作答状态：judging = 本次会话已选未提交（草稿） */
export type AnswerStatus = 'unanswered' | 'judging' | 'correct' | 'wrong';

/** 答案来源：session = 本次会话（含草稿），progress = 全局历史记录，none = 未作答 */
export type AnswerSource = 'session' | 'progress' | 'none';

/** 单题合并后的有效答案（页面派生态唯一来源） */
export interface AnswerCell {
  key: QKey;
  status: AnswerStatus;
  /** 选项字母（如 'A' / 'AC'）或简答文本 */
  selected: string;
  /** judging / unanswered → null */
  correct: boolean | null;
  source: AnswerSource;
  ts: number;
}

/** 空 cell 常量（避免各处 ?. 判空；不要就地 mutate，需要时用 { ...EMPTY_CELL, key }） */
export const EMPTY_CELL: AnswerCell = {
  key: '',
  status: 'unanswered',
  selected: '',
  correct: null,
  source: 'none',
  ts: 0,
};

/** 统计结果（合并口径 / 会话口径通用） */
export interface AnswerStats {
  total: number;
  answered: number;
  correct: number;
  wrong: number;
  unanswered: number;
  /** 一位小数百分比，公式与既有 summary 一致：Math.round(correct / answered * 1000) / 10 */
  accuracy: number;
}

/**
 * 是否合并全局历史记录（v1.6 C1）：
 * `isSharedMode(mode) && filter.source ∉ {wrong, fav} && mode !== 'recite'`。
 * 与 v1.4 共享组判定同一口径；recite 背题只读不合并（零视觉变更）。
 */
export function shouldMergeGlobal(mode: PracticeMode, filter?: ScopeFilter | null): boolean {
  if (!isSharedMode(mode)) return false;
  if (mode === 'recite') return false;
  const source = filter?.source;
  return source !== 'wrong' && source !== 'fav';
}

/**
 * 题级有效答案（v1.6 四级优先，唯一口径）：
 * ① 会话已判定（`correct !== null`）且（无有效全局记录 或 `session.ts >= progress.lastTs`）→ 会话答案；
 * ② 全局已答（`progress.attempts > 0`）→ 历史记录（`lastSelected / lastCorrect / lastTs`）；
 * ③ 会话草稿（`correct === null && selected !== ''`）→ judging（可继续操作）；
 * ④ 未做。
 * 「有效全局记录」= `useGlobal && progress.attempts > 0`（attempts 为 0 的行不算记录）。
 */
export function answerCellOf(
  key: QKey,
  sessionAns: SessionAnswer | undefined,
  prog: ProgressRow | undefined,
  useGlobal: boolean,
): AnswerCell {
  const globalRow: ProgressRow | undefined = useGlobal && prog && (prog.attempts ?? 0) > 0 ? prog : undefined;

  // ① 本次会话已判定（且不旧于全局记录）
  if (sessionAns && sessionAns.correct !== null) {
    const sTs = sessionAns.ts ?? 0;
    if (!globalRow || sTs >= (globalRow.lastTs ?? 0)) {
      const ok = sessionAns.correct === true;
      return {
        key,
        status: ok ? 'correct' : 'wrong',
        selected: sessionAns.selected ?? '',
        correct: ok,
        source: 'session',
        ts: sTs,
      };
    }
  }

  // ② 全局历史记录
  if (globalRow) {
    const ok = globalRow.lastCorrect === true;
    return {
      key,
      status: ok ? 'correct' : 'wrong',
      selected: globalRow.lastSelected ?? '',
      correct: ok,
      source: 'progress',
      ts: globalRow.lastTs ?? 0,
    };
  }

  // ③ 本次会话草稿（已选未判定）
  if (sessionAns && (sessionAns.selected ?? '') !== '') {
    return {
      key,
      status: 'judging',
      selected: sessionAns.selected ?? '',
      correct: null,
      source: 'session',
      ts: sessionAns.ts ?? 0,
    };
  }

  // ④ 未做
  return { ...EMPTY_CELL, key };
}

/**
 * v1.7：重练答案 → AnswerCell（纯函数）。
 * `ans === undefined` = 该题尚未重练（调用方应展示「可作答」态，返回 undefined）。
 * judging（`correct === null` 且已选）/ correct / wrong 三态映射与 `answerCellOf` 完全一致；source 恒 'session'。
 * 注意：`correct === null && selected === ''` 映射为 `unanswered`（避免把「清空的多选」当草稿）。
 */
export function retryCellOf(key: QKey, ans: SessionAnswer | undefined): AnswerCell | undefined {
  if (!ans) return undefined;
  const c = ans.correct;
  const sel = ans.selected ?? '';
  return {
    key,
    status: c === true ? 'correct' : c === false ? 'wrong' : sel !== '' ? 'judging' : 'unanswered',
    selected: sel,
    correct: c ?? null,
    source: 'session',
    ts: ans.ts ?? 0,
  };
}

/**
 * 供 AnswerSheet 使用的**合并 answers 字典**（着色 + 统计行 + 只看错题，同源一致）。
 * - 仅遍历 items（不在会话范围内的 progress 行不注入）；
 * - 与 `answerCellOf` 逐题**完全同构**（同一题两者给出相同的 selected / correct）；
 * - 会话条目（含草稿 / selfRated）原样保留，仅当合并结果为「全局历史」时才写入 progress 条目；
 * - useGlobal=false 时结果 === 会话 answers 在 items 内的切片。
 * 性能：只在答题卡打开时调用（`sheet === 'sheet'` 门控）。
 */
export function buildMergedAnswers(
  items: QKey[],
  sessionAnswers: Record<QKey, SessionAnswer> | undefined,
  progressByKey: Map<QKey, ProgressRow> | undefined,
  useGlobal: boolean,
): Record<QKey, SessionAnswer> {
  const out: Record<QKey, SessionAnswer> = {};
  for (const key of items ?? []) {
    const s = sessionAnswers?.[key];
    const cell = answerCellOf(key, s, progressByKey?.get(key), useGlobal);
    if (cell.source === 'progress') {
      out[key] = { selected: cell.selected, correct: cell.correct, ts: cell.ts };
      continue;
    }
    if (s) out[key] = s;
  }
  return out;
}

/** 统计（合并 / 会话口径通用）：`correct !== null` 才算已答（judging / 未答不计） */
export function countStats(items: QKey[], answers: Record<QKey, SessionAnswer>): AnswerStats {
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  for (const key of items ?? []) {
    const a = answers?.[key];
    if (!a || a.correct === null) continue;
    answered++;
    if (a.correct) correct++;
    else wrong++;
  }
  const total = (items ?? []).length;
  return {
    total,
    answered,
    correct,
    wrong,
    unanswered: Math.max(0, total - answered),
    accuracy: answered > 0 ? Math.round((correct / answered) * 1000) / 10 : 0,
  };
}

/**
 * 新会话初始题号（v1.6 C4）：第一道「未做」的下标（无 progress 行 或 `attempts === 0`）。
 * 全部已做 / progress 未给 / items 为空 → 0（可从第 1 题逐题查看）。
 */
export function firstUnansweredIndex(items: QKey[], progressByKey?: Map<QKey, ProgressRow>): number {
  const list = items ?? [];
  for (let i = 0; i < list.length; i++) {
    const p = progressByKey?.get(list[i]);
    if (!p || (p.attempts ?? 0) <= 0) return i;
  }
  return 0;
}

/**
 * 从 `from`（含）起向后找第一道「未做」（unanswered 或 judging）的下标；找不到 → -1。
 * 用于快刷 / 设置 autoNext 的自动下一题目标（跳过历史已做题）。
 */
export function nextOpenIndex(
  items: QKey[],
  sessionAnswers: Record<QKey, SessionAnswer> | undefined,
  progressByKey: Map<QKey, ProgressRow> | undefined,
  useGlobal: boolean,
  from: number,
): number {
  const list = items ?? [];
  const start = Math.max(0, Number.isFinite(from) ? Math.floor(from) : 0);
  for (let i = start; i < list.length; i++) {
    const cell = answerCellOf(list[i], sessionAnswers?.[list[i]], progressByKey?.get(list[i]), useGlobal);
    if (cell.status === 'unanswered' || cell.status === 'judging') return i;
  }
  return -1;
}
