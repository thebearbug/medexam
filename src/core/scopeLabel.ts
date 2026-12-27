/**
 * 范围展示文案纯函数（v1.6）：最近练习记录 / 继续练习提示行的「章节（+题型）」文案。
 *
 * 口径：`session.filter.chapters` 存的是**完整路径 key**（`chapter.join(' / ')`），
 * 因此无需回查 questions / 章节树；章节改名后旧路径原样展示（刻意不做校正，避免错配）。
 *
 * 文案预算由本模块常量统一控制（防止长路径把卡片撑开 / 触发 e2e 的行长过滤）。
 */
import { TYPE_LABEL } from '../types/models';
import type { ScopeFilter } from '../types/models';

/** 最多展示几条章节 */
export const MAX_SCOPE_CHAPTERS = 2;
/** 最多展示几项题型 */
export const MAX_SCOPE_TYPES = 2;
/** 章节组合文案的字符上界（第 1 条无论如何都完整展示） */
export const MAX_SCOPE_CHARS = 32;

/** 无章节筛选时的展示文案 */
export const ALL_CHAPTERS_LABEL = '全部章节';
/** 无题型筛选时的展示文案 */
export const ALL_TYPES_LABEL = '全部题型';

/**
 * 章节 key 规范化：去空 / 去非字符串、去重、祖先吸收后代（`A` 存在时丢弃 `A / B`）、
 * 按字符串升序排序（保证同集合不同顺序的输入输出一致）。
 */
export function normalizeChapterKeys(chapters?: string[] | null): string[] {
  const raw = Array.isArray(chapters) ? chapters : [];
  const set = new Set<string>();
  for (const c of raw) {
    if (typeof c !== 'string') continue;
    const k = c.trim();
    if (k) set.add(k);
  }
  const sorted = Array.from(set).sort();
  const kept: string[] = [];
  for (const k of sorted) {
    // 祖先吸收：已有更短的祖先（'A'）时，丢弃其后代（'A / B'）
    const absorbed = kept.some((a) => k.startsWith(`${a} / `));
    if (!absorbed) kept.push(k);
  }
  return kept;
}

/**
 * 章节文案：
 * - 0 条 → `全部章节`
 * - 1 条 → 完整路径（如 `神经外科疾病 / 颅脑损伤`）
 * - 2 条（且合计 ≤ MAX_SCOPE_CHARS）→ `key1、key2`
 * - 超出预算或 ≥ 3 条 → `key1[、key2] 等 N 个章节`（N = 章节总数）
 * 第 1 条永远完整展示（不切断路径）。
 */
export function chaptersLabel(chapters?: string[] | null): string {
  const keys = normalizeChapterKeys(chapters);
  if (keys.length === 0) return ALL_CHAPTERS_LABEL;
  const shown: string[] = [];
  for (const k of keys) {
    if (shown.length >= MAX_SCOPE_CHAPTERS) break;
    if (shown.length === 0) {
      shown.push(k); // 至少展示第 1 条（即使超过预算也不切断路径）
      continue;
    }
    const candidate = `${shown.join('、')}、${k}`;
    if (candidate.length <= MAX_SCOPE_CHARS) {
      shown.push(k);
      continue;
    }
    break;
  }
  const hidden = keys.length - shown.length;
  const base = shown.join('、');
  return hidden > 0 ? `${base} 等 ${keys.length} 个章节` : base;
}

/** 题型代码规范化：保留 `''`（未分类）；去重 + 升序（`''` 排最前） */
function normalizeTypeCodes(types?: string[] | null): string[] {
  const raw = Array.isArray(types) ? types : [];
  const set = new Set<string>();
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    set.add(t);
  }
  return Array.from(set).sort();
}

/**
 * 题型文案：
 * - 0 项 → `全部题型`
 * - ≤ MAX_SCOPE_TYPES 项 → `A1型题、A2型题`
 * - 更多 → `A1型题、A2型题 等 N 项`
 * `''` 映射为 `未分类`；未知题型码原样展示。
 */
export function typesLabel(types?: string[] | null): string {
  const codes = normalizeTypeCodes(types);
  if (codes.length === 0) return ALL_TYPES_LABEL;
  const names = codes.map((t) => TYPE_LABEL[t] ?? (t || '未分类'));
  const shown = names.slice(0, MAX_SCOPE_TYPES);
  const hidden = names.length - shown.length;
  const base = shown.join('、');
  return hidden > 0 ? `${base} 等 ${names.length} 项` : base;
}

/** 范围展示文案聚合结果 */
export interface ScopeLabel {
  /** 必给（无章节 = `全部章节`） */
  chaptersText: string;
  /** 必给（无题型 = `全部题型`） */
  typesText: string;
  /** 组合文案：`chaptersText` [+ ` · ` + `typesText`（仅当有题型）] */
  text: string;
  hasChapters: boolean;
  hasTypes: boolean;
}

/** 由 `session.filter` 直接产出展示文案（null / undefined 安全） */
export function scopeLabel(filter?: ScopeFilter | null): ScopeLabel {
  const chapterKeys = normalizeChapterKeys(filter?.chapters);
  const typeCodes = normalizeTypeCodes(filter?.types);
  const chaptersText = chaptersLabel(filter?.chapters);
  const typesText = typesLabel(filter?.types);
  const hasChapters = chapterKeys.length > 0;
  const hasTypes = typeCodes.length > 0;
  return {
    chaptersText,
    typesText,
    text: hasTypes ? `${chaptersText} · ${typesText}` : chaptersText,
    hasChapters,
    hasTypes,
  };
}
