/**
 * 范围构建（纯函数）：ScopeFilter 过滤 → 排序/打乱 → items(QKey[])。
 */
import type { ExamConfig, PracticeMode, ProgressRow, QKey, Question, ScopeFilter } from '../types/models';
import { SHARED_MODES } from '../types/models';
import { matchChapter } from './chapters';
import { shuffle, sortScopeQuestions } from './sorter';
import { drawExamQuestions } from './exam';
import { hash32, stableStringify } from './utils';

/** 规范化 filter：去重、排序（用于签名）；空数组视为不限 */
export function normalizeFilter(filter: ScopeFilter | undefined | null): ScopeFilter {
  const src = filter ?? {};
  const out: ScopeFilter = {};
  if (Array.isArray(src.chapters) && src.chapters.length > 0) {
    out.chapters = Array.from(new Set(src.chapters.map((c) => String(c)))).sort();
  }
  if (Array.isArray(src.types) && src.types.length > 0) {
    out.types = Array.from(new Set(src.types.map((t) => String(t)))).sort();
  }
  if (src.source === 'wrong' || src.source === 'fav') out.source = src.source;
  if (src.includeMastered) out.includeMastered = true;
  if (src.shuffle) out.shuffle = true;
  return out;
}

/**
 * 按筛选条件过滤题目（保持输入顺序，不做排序）。
 * - chapters：章节节点 key 数组，命中自身与全部子节点
 * - types：题型数组（含 '' 表示未分类）；空/未设置 = 全部
 * - source='wrong'：progress.inWrong && (includeMastered ? 全部 : !mastered)
 * - source='fav'：progress.favorite
 */
export function buildScopeQuestions(
  all: Question[],
  filter: ScopeFilter | undefined | null,
  progressByKey?: Map<QKey, ProgressRow>,
): Question[] {
  const f = filter ?? {};
  const chapters = Array.isArray(f.chapters) && f.chapters.length > 0 ? f.chapters : undefined;
  const types = Array.isArray(f.types) && f.types.length > 0 ? f.types : undefined;
  const source = f.source === 'wrong' || f.source === 'fav' ? f.source : undefined;
  const includeMastered = !!f.includeMastered;
  const out: Question[] = [];
  for (const q of all) {
    if (chapters && !matchChapter(q, chapters)) continue;
    if (types && !types.includes(q.type || '')) continue;
    if (source) {
      const p = progressByKey?.get(q.key);
      if (!p) continue;
      if (source === 'wrong') {
        if (!p.inWrong) continue;
        if (!includeMastered && p.mastered) continue;
      } else if (!p.favorite) {
        continue;
      }
    }
    out.push(q);
  }
  return out;
}

/** 范围内题量（性能好：不走排序） */
export function countScope(
  all: Question[],
  filter: ScopeFilter | undefined | null,
  progressByKey?: Map<QKey, ProgressRow>,
): number {
  return buildScopeQuestions(all, filter, progressByKey).length;
}

/**
 * 按模式调整顺序：
 * - random / shuffleFlag → Fisher–Yates 洗牌
 * - 其余（seq/chapter/type/wrong/fav）→ sortScopeQuestions(scope, chapterOrder)
 */
export function applyModeOrder(
  scope: Question[],
  mode: PracticeMode,
  rng?: () => number,
  chapterOrder?: string[],
  shuffleFlag = false,
): Question[] {
  if (shuffleFlag || mode === 'random') return shuffle(scope, rng ?? Math.random);
  return sortScopeQuestions(scope, chapterOrder);
}

export interface BuildItemOptions {
  rng?: () => number;
  progressByKey?: Map<QKey, ProgressRow>;
  exam?: ExamConfig;
  chapterOrder?: string[];
  shuffle?: boolean;
}

/**
 * 构建会话题目 key 列表：
 * 过滤 → 排序/打乱 → （exam 时）分层抽题。
 */
export function buildItemKeys(
  all: Question[],
  filter: ScopeFilter | undefined | null,
  mode: PracticeMode,
  opts: BuildItemOptions = {},
): QKey[] {
  const scope = buildScopeQuestions(all, filter, opts.progressByKey);
  if (mode === 'exam') {
    const ordered = applyModeOrder(scope, 'seq', opts.rng, opts.chapterOrder, false);
    const cfg: ExamConfig = opts.exam ?? {
      count: Math.min(60, ordered.length),
      durationSec: 3600,
    };
    const drawn = drawExamQuestions(ordered, cfg, opts.rng ?? Math.random);
    return drawn.map((q) => q.key);
  }
  const ordered = applyModeOrder(scope, mode, opts.rng, opts.chapterOrder, !!opts.shuffle);
  return ordered.map((q) => q.key);
}

/** 是否属于共享进度组 G（seq/random/recite/quick/chapter/type） */
export function isSharedMode(mode: PracticeMode): boolean {
  return (SHARED_MODES as readonly string[]).includes(mode);
}

/**
 * 共享组的范围归一：只看 chapters / types（去重排序，空=不限）；
 * 丢弃 source / includeMastered / shuffle（v1.4 A1）。
 */
export function normalizeSharedFilter(
  filter?: ScopeFilter | null,
): Pick<ScopeFilter, 'chapters' | 'types'> {
  const n = normalizeFilter(filter);
  const out: Pick<ScopeFilter, 'chapters' | 'types'> = {};
  if (n.chapters) out.chapters = n.chapters;
  if (n.types) out.types = n.types;
  return out;
}

/**
 * 会话稳定签名：
 * - 共享组 G 且 filter 无 source → 归一为 `mode:'shared'` + `{chapters?, types?}`（不含 mode / shuffle / includeMastered）
 * - wrong / fav（含 source 的混合会话）、exam → 保持原算法（含 mode/source/shuffle/exam），彼此独立
 */
export function scopeSignature(
  bankId: string,
  mode: PracticeMode,
  filter: ScopeFilter | undefined | null,
  exam?: ExamConfig,
): string {
  const hasSource = filter?.source === 'wrong' || filter?.source === 'fav';
  const shared = isSharedMode(mode) && !hasSource;
  const payload: Record<string, unknown> = {
    bankId,
    mode: shared ? 'shared' : mode,
    filter: shared ? normalizeSharedFilter(filter) : normalizeFilter(filter),
  };
  if (exam) {
    payload.exam = {
      count: Math.max(0, Math.round(Number(exam.count) || 0)),
      durationSec: Math.max(0, Math.round(Number(exam.durationSec) || 0)),
      typeRatios: exam.typeRatios ?? {},
    };
  }
  return hash32(stableStringify(payload));
}
