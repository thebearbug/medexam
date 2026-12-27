/**
 * 排序模块（PRD 5.1 七条硬规则）。
 * 页面禁止散写排序逻辑，所有排序都必须经过本模块。
 */
import type { Question } from '../types/models';
import { TYPE_ORDER, TYPE_LABEL, UNCLASSIFIED_CHAPTER_LABEL } from '../types/models';
import { chapterKey, normalizeChapterPath } from './chapters';

export { TYPE_ORDER, TYPE_LABEL, UNCLASSIFIED_CHAPTER_LABEL };

/** 题型分布模式 */
export type TypeMode = 'full' | 'none' | 'partial';

function typeRank(type: string | undefined | null): number {
  const t = type ?? '';
  const idx = (TYPE_ORDER as readonly string[]).indexOf(t);
  return idx < 0 ? Number.POSITIVE_INFINITY : idx;
}

/**
 * 检测一组题目是否带有题型标记：
 * - 全部有题型 → 'full'
 * - 全部无题型（'' / 脏数据） → 'none'
 * - 部分有 → 'partial'
 */
export function detectBankTypeMode(qs: Pick<Question, 'type'>[]): TypeMode {
  if (!qs || qs.length === 0) return 'none';
  let typed = 0;
  for (const q of qs) {
    if (q.type && typeRank(q.type) < Number.POSITIVE_INFINITY) typed++;
  }
  if (typed === 0) return 'none';
  if (typed === qs.length) return 'full';
  return 'partial';
}

interface Block {
  /** 块内最小题型序（∞ 表示未分类） */
  rank: number;
  /** 块内最小 order */
  order: number;
  items: Question[];
}

function blockify(list: Question[]): Block[] {
  const blocks: Block[] = [];
  for (const q of list) {
    const last = blocks.length > 0 ? blocks[blocks.length - 1] : undefined;
    if (last && q.materialId && last.items[0].materialId === q.materialId) {
      last.items.push(q);
      last.order = Math.min(last.order, q.order);
      last.rank = Math.min(last.rank, typeRank(q.type));
    } else {
      blocks.push({ rank: typeRank(q.type), order: q.order, items: [q] });
    }
  }
  return blocks;
}

/**
 * 章节组内排序：
 * 1. 先按 order 升序稳定化；
 * 2. 若组内全无题型 → 直接返回原顺序（不推测题型）；
 * 3. 同 materialId 且相邻的题合并为块（块内保持 order 升序，块 rank=min 成员 rank，块 order=min 成员 order）；
 * 4. 有题型块按 (rank, block.order) 稳定排序；未分类块按 block.order 稳定排序并统一排在末尾。
 */
export function sortWithinChapter(list: Question[]): Question[] {
  const base = [...list].sort((a, b) => a.order - b.order);
  const mode = detectBankTypeMode(base);
  if (mode === 'none') return base;

  const blocks = blockify(base);
  const typed = blocks.filter((b) => b.rank < Number.POSITIVE_INFINITY);
  const untyped = blocks.filter((b) => b.rank === Number.POSITIVE_INFINITY);
  typed.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.order - b.order;
  });
  untyped.sort((a, b) => a.order - b.order);

  const out: Question[] = [];
  for (const b of typed) out.push(...b.items);
  for (const b of untyped) out.push(...b.items);
  return out;
}

export interface ChapterGroup {
  key: string;
  chapter: string[];
  items: Question[];
}

/**
 * 按章节分组：
 * - 章节顺序：chapterOrder 中出现的按序 → 未列出的按首次出现（order 升序）追加；
 * - 「未分类章节」（chapter 为空）始终排最后；
 * - 组内按 order 升序作为输入基线。
 */
export function groupByChapter(qs: Question[], chapterOrder?: string[]): ChapterGroup[] {
  const sorted = [...qs].sort((a, b) => a.order - b.order);
  const groups = new Map<string, ChapterGroup>();
  const firstOrder = new Map<string, number>();
  for (const q of sorted) {
    const path = normalizeChapterPath(q.chapter);
    const key = chapterKey(path);
    let g = groups.get(key);
    if (!g) {
      g = { key, chapter: path, items: [] };
      groups.set(key, g);
      firstOrder.set(key, q.order);
    }
    g.items.push(q);
  }
  if (groups.size === 0) return [];

  const rankOf = new Map<string, number>();
  const orderList = Array.isArray(chapterOrder) ? chapterOrder : [];
  orderList.forEach((entry, idx) => {
    const e = String(entry ?? '').trim();
    if (!e) return;
    if (groups.has(e) && !rankOf.has(e)) rankOf.set(e, idx);
  });
  orderList.forEach((entry, idx) => {
    const e = String(entry ?? '').trim();
    if (!e) return;
    for (const key of groups.keys()) {
      if (!rankOf.has(key) && key.startsWith(`${e} / `)) rankOf.set(key, idx + 0.5);
    }
  });

  const labelKey = UNCLASSIFIED_CHAPTER_LABEL;
  const list = Array.from(groups.values());
  list.sort((a, b) => {
    if (a.key === labelKey && b.key !== labelKey) return 1;
    if (b.key === labelKey && a.key !== labelKey) return -1;
    const ra = rankOf.has(a.key) ? (rankOf.get(a.key) as number) : Number.POSITIVE_INFINITY;
    const rb = rankOf.has(b.key) ? (rankOf.get(b.key) as number) : Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra - rb;
    return (firstOrder.get(a.key) ?? 0) - (firstOrder.get(b.key) ?? 0);
  });
  return list;
}

function assertNoDup(out: Question[]): void {
  try {
    const dev = typeof import.meta !== 'undefined' && !!(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    if (!dev) return;
    const keys = new Set(out.map((q) => q.key));
    if (keys.size !== out.length) {
      // eslint-disable-next-line no-console
      console.warn('[sorter] 排序结果中出现重复题目 key，请检查数据源');
    }
  } catch {
    // ignore
  }
}

/**
 * 全范围排序：先按章节分组，再逐组 sortWithinChapter，最后按章节顺序拼接。
 * 章节组之间不做跨章重排。
 */
export function sortScopeQuestions(qs: Question[], chapterOrder?: string[]): Question[] {
  const groups = groupByChapter(qs, chapterOrder);
  const out: Question[] = [];
  for (const g of groups) {
    out.push(...sortWithinChapter(g.items));
  }
  assertNoDup(out);
  return out;
}

/** Fisher–Yates 洗牌（拷贝版，不修改输入数组，元素引用不变） */
export function shuffle<T>(list: T[], rng: () => number = Math.random): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const r = typeof rng === 'function' ? rng() : Math.random();
    let j = Math.floor(r * (i + 1));
    if (!Number.isFinite(j)) j = 0;
    j = Math.max(0, Math.min(i, j));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}
