/**
 * 章节模块（纯函数）：路径解析、key 规范化、章节树构建、前缀匹配。
 */
import type { Question } from '../types/models';
import { UNCLASSIFIED_CHAPTER_LABEL } from '../types/models';

export { UNCLASSIFIED_CHAPTER_LABEL };

/**
 * 解析章节字符串为路径数组。
 * 支持分隔符：`/`、`／`、`>`、`>>`、`＞`、`\` 以及两侧带空格的 ` - `。
 * 注意：`第1-3节` 这类无空格的连字符不会被切分。
 */
export function parseChapter(raw: string | undefined | null): string[] {
  if (raw == null) return [];
  const text = String(raw).replace(/\u3000/g, ' ').trim();
  if (!text) return [];
  const parts = text.split(/\s*(?:>>|\/|／|>|＞|\\)\s*|\s+-\s+/);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

/** 将任意 chapter 输入（数组或字符串）规范为去空白的路径数组 */
export function normalizeChapterPath(raw: string[] | string | undefined | null): string[] {
  if (raw == null) return [];
  if (typeof raw === 'string') return parseChapter(raw);
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const seg of raw) {
    if (seg == null) continue;
    const parts = String(seg).split(/\s*(?:>>|\/|／|>|＞|\\)\s*/);
    for (const part of parts) {
      const t = part.trim();
      if (t) out.push(t);
    }
  }
  return out;
}

/** 章节路径 → key（空路径归为「未分类章节」） */
export function chapterKey(path: string[] | undefined | null): string {
  const p = normalizeChapterPath(path ?? []);
  return p.length > 0 ? p.join(' / ') : UNCLASSIFIED_CHAPTER_LABEL;
}

/**
 * 章节前缀匹配：prefixes 为章节节点 key 数组；
 * 命中规则：`key === p || key.startsWith(p + ' / ')`。
 * prefixes 为空/未传时返回 true。
 */
export function matchChapter(q: Pick<Question, 'chapter'>, prefixes?: string[] | null): boolean {
  if (!prefixes || prefixes.length === 0) return true;
  const key = chapterKey(q.chapter);
  for (const p of prefixes) {
    if (!p) continue;
    if (key === p || key.startsWith(`${p} / `)) return true;
  }
  return false;
}

/** 章节树节点 */
export interface ChapterNode {
  /** 节点名称（路径最后一段） */
  name: string;
  /** 完整路径 */
  path: string[];
  /** 节点 key（`path.join(' / ')`；未分类章节为常量） */
  key: string;
  /** 含子孙节点的题目总数 */
  count: number;
  /** 直接挂在当前节点（chapter 恰为该路径）的题目数 */
  directCount: number;
  children: ChapterNode[];
}

/**
 * 构建章节树。
 * - 父节点 count 含所有子孙题数；directCount 为直接挂在该节点的题数。
 * - 顺序：chapterOrder 中出现的叶子顺序优先，未列出的按题目 order 首次出现追加；
 *   「未分类章节」始终排最后。
 */
export function buildChapterTree(questions: Question[], chapterOrder?: string[]): ChapterNode[] {
  const sorted = [...questions].sort((a, b) => a.order - b.order);
  const root: ChapterNode = { name: '', path: [], key: '', count: 0, directCount: 0, children: [] };
  const nodeByKey = new Map<string, ChapterNode>();
  const leafFirstOrder = new Map<string, number>();

  const ensureLeaf = (path: string[]): ChapterNode => {
    if (path.length === 0) {
      let node = nodeByKey.get(UNCLASSIFIED_CHAPTER_LABEL);
      if (!node) {
        node = {
          name: UNCLASSIFIED_CHAPTER_LABEL,
          path: [],
          key: UNCLASSIFIED_CHAPTER_LABEL,
          count: 0,
          directCount: 0,
          children: [],
        };
        nodeByKey.set(node.key, node);
        root.children.push(node);
      }
      node.count++;
      return node;
    }
    let parent: ChapterNode = root;
    let node: ChapterNode | undefined;
    let acc: string[] = [];
    for (const seg of path) {
      acc = [...acc, seg];
      const key = acc.join(' / ');
      let cur = nodeByKey.get(key);
      if (!cur) {
        cur = { name: seg, path: acc.slice(), key, count: 0, directCount: 0, children: [] };
        nodeByKey.set(key, cur);
        parent.children.push(cur);
      }
      cur.count++;
      parent = cur;
      node = cur;
    }
    return node as ChapterNode;
  };

  for (const q of sorted) {
    const path = normalizeChapterPath(q.chapter);
    const leaf = ensureLeaf(path);
    leaf.directCount++;
    if (!leafFirstOrder.has(leaf.key)) leafFirstOrder.set(leaf.key, q.order);
  }

  const allLeafKeys = Array.from(leafFirstOrder.keys());
  const rankOf = new Map<string, number>();
  const orderList = Array.isArray(chapterOrder) ? chapterOrder : [];
  // 1) 精确匹配
  orderList.forEach((entry, idx) => {
    const e = String(entry ?? '').trim();
    if (!e) return;
    if (leafFirstOrder.has(e) && !rankOf.has(e)) rankOf.set(e, idx);
  });
  // 2) 前缀匹配（chapterOrder 写了父节点时，其子孙叶子获得该位置的次序）
  orderList.forEach((entry, idx) => {
    const e = String(entry ?? '').trim();
    if (!e) return;
    for (const k of allLeafKeys) {
      if (!rankOf.has(k) && k.startsWith(`${e} / `)) rankOf.set(k, idx + 0.5);
    }
  });

  const labelKey = UNCLASSIFIED_CHAPTER_LABEL;
  const orderedLeaves = allLeafKeys.slice().sort((a, b) => {
    if (a === labelKey && b !== labelKey) return 1;
    if (b === labelKey && a !== labelKey) return -1;
    const ra = rankOf.has(a) ? (rankOf.get(a) as number) : Number.POSITIVE_INFINITY;
    const rb = rankOf.has(b) ? (rankOf.get(b) as number) : Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra - rb;
    return (leafFirstOrder.get(a) ?? 0) - (leafFirstOrder.get(b) ?? 0);
  });
  orderedLeaves.forEach((k, i) => rankOf.set(k, i));

  const rankCache = new Map<ChapterNode, number>();
  const nodeRank = (node: ChapterNode): number => {
    const cached = rankCache.get(node);
    if (cached !== undefined) return cached;
    let r = Number.POSITIVE_INFINITY;
    if (leafFirstOrder.has(node.key)) r = rankOf.get(node.key) ?? Number.POSITIVE_INFINITY;
    for (const ch of node.children) r = Math.min(r, nodeRank(ch));
    rankCache.set(node, r);
    return r;
  };
  const sortTree = (nodes: ChapterNode[]): void => {
    nodes.sort((a, b) => {
      const ra = nodeRank(a);
      const rb = nodeRank(b);
      if (ra !== rb) return ra - rb;
      return 0;
    });
    for (const n of nodes) sortTree(n.children);
  };
  sortTree(root.children);
  return root.children;
}

/** 返回题目中出现的叶子章节 key（按题目 order 首次出现顺序） */
export function listLeafChapters(questions: Question[]): string[] {
  const sorted = [...questions].sort((a, b) => a.order - b.order);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of sorted) {
    const k = chapterKey(q.chapter);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}
