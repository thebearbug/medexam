/**
 * 题型弹层的「章节域」计数（v1.7，纯函数：不 import db、不修改入参）。
 * 口径：chapters 为空 = 整库；非空 = matchChapter（含子章节）范围内的题数。
 * 题型列表来自「整库非零题型」（bankTypeCounts），章节内 0 题的项保留（显示 0 题）。
 */
import { matchChapter } from './chapters';
import { TYPE_ORDER } from '../types/models';
import type { Question } from '../types/models';

/** 题型弹层的一行：题型码（'' = 未分类）+ 该范围内的题数 */
export interface TypeScopeOption {
  type: string;
  count: number;
}

/** 题型弹层展示结果 */
export interface TypeScopeResult {
  /** 有序题型项（整库非零题型 ∪ 范围内题型），count = 所选章节范围内题数 */
  options: TypeScopeOption[];
  /** 所选章节范围内的总题数（chapters 为空时 = questions.length） */
  total: number;
  /** 是否处于章节范围（chapters 非空） */
  scoped: boolean;
}

/** 范围计数结果（`scopeTypeCounts`，PRD §5.2 命名的计数核心） */
export interface TypeScopeCounts {
  /** 题型码 → 范围内题数（只含命中题目的题型，分类型全为 '' 未分类） */
  counts: Record<string, number>;
  /** 范围内总题数（chapters 空 ⇒ questions.length） */
  total: number;
  /** chapters 是否生效（true = 章节域；false = 整库） */
  scoped: boolean;
}

/** 已知题型顺序（末尾追加未分类 ''） */
const TYPE_ORDER_WITH_BLANK: readonly string[] = [...TYPE_ORDER, ''];

/**
 * 题型排序权重：TYPE_ORDER 顺序 → '' 未分类最后 → 未知码 99。
 * @param type 题型码（可为 '' 或未知码）
 */
export function typeRank(type: string): number {
  const i = TYPE_ORDER_WITH_BLANK.indexOf(type ?? '');
  return i < 0 ? 99 : i;
}

/**
 * 计数核心：一次遍历。
 * @param questions 全库题目（不修改入参）
 * @param chapters 章节节点 key 数组；空/未传 = 整库
 * @returns 各题型计数 + 总题数 + 是否处于章节域
 */
export function scopeTypeCounts(
  questions: Question[],
  chapters?: string[] | null,
): TypeScopeCounts {
  const list = questions ?? [];
  const scope = Array.isArray(chapters) && chapters.length > 0 ? chapters : null;
  const counts: Record<string, number> = {};
  let total = 0;
  for (const q of list) {
    if (scope && !matchChapter(q, scope)) continue;
    total++;
    const t = q.type || '';
    counts[t] = (counts[t] ?? 0) + 1;
  }
  return { counts, total: scope ? total : list.length, scoped: scope !== null };
}

/**
 * 展示层：在 scopeTypeCounts 之上决定「列出哪些题型行」并排序。
 * - 题型行来源：整库非零题型（缺省 → 从 questions 推导）∪ 范围内出现的题型；
 * - 章节内 0 题的项保留（count = 0）；
 * - 排序：TYPE_ORDER → '' 未分类 → 未知码 99。
 * @param questions 全库题目
 * @param chapters 章节节点 key 数组；空/未传 = 整库
 * @param bankTypeCounts 整库题型分布（bank.typeCounts），可缺省
 */
export function typeScopeOptions(
  questions: Question[],
  chapters?: string[] | null,
  bankTypeCounts?: Record<string, number> | null,
): TypeScopeResult {
  const { counts, total, scoped } = scopeTypeCounts(questions, chapters);
  const list = questions ?? [];
  const keys = new Set<string>();
  const base =
    bankTypeCounts && typeof bankTypeCounts === 'object' ? bankTypeCounts : null;
  if (base) {
    for (const [k, n] of Object.entries(base)) {
      if ((n ?? 0) > 0) keys.add(k);
    }
  } else {
    for (const q of list) keys.add(q.type || '');
  }
  // 兜底：范围内出现但整库缺计数的题型
  for (const [k, n] of Object.entries(counts)) {
    if (n > 0) keys.add(k);
  }
  const options = Array.from(keys)
    .map((type) => ({ type, count: counts[type] ?? 0 }))
    .sort((a, b) => typeRank(a.type) - typeRank(b.type));
  return { options, total, scoped };
}
