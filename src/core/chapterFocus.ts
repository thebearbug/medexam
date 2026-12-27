/**
 * 章节树「定位当前章节」纯函数（v1.6）：祖先路径推导 + 居中滚动数值。
 * 不触碰 DOM、不读写 DB（DOM 采集与写入留在 ChapterTree 组件内）。
 *
 * 约定：章节 key 是完整路径（`chapter.join(' / ')`），逐级累加；单段（如 `未分类章节`）无祖先。
 */

/**
 * 逐级祖先前缀（**不含自身**）：
 * `'A / B / C'` → `['A', 'A / B']`；单段（如 `未分类章节`）/ 空串 → `[]`。
 * 段间多余空白容错（`'A  /  B'` → `['A']`）。
 */
export function ancestorKeysOf(key: string): string[] {
  const segs = String(key ?? '')
    .split(' / ')
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < segs.length; i++) out.push(segs.slice(0, i).join(' / '));
  return out;
}

/** 一组目标 key 的祖先并集：保持输入顺序、去重；目标自身不入列 */
export function ancestorKeysOfMany(keys?: string[] | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of keys ?? []) {
    for (const a of ancestorKeysOf(k)) {
      if (seen.has(a)) continue;
      seen.add(a);
      out.push(a);
    }
  }
  return out;
}

/** 滚动定位目标 = 第一个非空 key（已 trim）；无则 '' */
export function pickFocusKey(keys?: string[] | null): string {
  for (const k of keys ?? []) {
    const v = typeof k === 'string' ? k.trim() : '';
    if (v) return v;
  }
  return '';
}

/** `centeredScrollTop` 的量测入参（全部为 DOM 量测值，单位 px） */
export interface CenteredScrollInput {
  /** 容器当前 scrollTop */
  scrollTop: number;
  /** 容器视口顶部（getBoundingClientRect().top） */
  containerTop: number;
  /** 容器视口高度 */
  containerHeight: number;
  /** 目标元素顶部（getBoundingClientRect().top） */
  elTop: number;
  /** 目标元素高度 */
  elHeight: number;
  /** 容器内容总高 */
  scrollHeight: number;
  /** 容器视口高（clientHeight） */
  clientHeight: number;
}

/**
 * 让目标元素居中的目标 scrollTop（clamp 到 `0..(scrollHeight - clientHeight)`）。
 * 容器不可滚（内容不超过视口）或量测非法 → 原值返回（静默降级，不滚动）。
 */
export function centeredScrollTop(i: CenteredScrollInput): number {
  const max = Math.max(0, (i.scrollHeight ?? 0) - (i.clientHeight ?? 0));
  if (!(max > 0)) return i.scrollTop;
  const next =
    (i.scrollTop ?? 0) + ((i.elTop ?? 0) - (i.containerTop ?? 0)) - ((i.containerHeight ?? 0) - (i.elHeight ?? 0)) / 2;
  if (!Number.isFinite(next)) return i.scrollTop;
  return Math.min(max, Math.max(0, Math.round(next)));
}
