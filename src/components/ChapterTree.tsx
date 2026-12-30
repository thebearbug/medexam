/**
 * 章节树：多级展开/折叠；支持只读点击（题库详情）与多选（刷题设置章节筛选）。
 * 选中语义：选中某节点即包含其全部子节点；父节点被选中时子节点显示为选中态。
 *
 * v1.5：只读树（showStats）行右列由灰底总数徽标改为「已答/总数 + 红/绿/灰三段进度条」，
 * 移除第二行「已做 x / y 题 · 正确率 z%」副标题；多选树（不传 showStats）完全保持原样。
 *
 * v1.6：新增 `focusKeys`（默认定位当前章节）—— 挂载后一次性展开祖先链 + 最近可滚动祖先内居中；
 * 修复「默认展开节点需点两次」；新增 `data-chapter-expanded` / `data-chapter-anchor` /
 * `data-chapter-tree` / `data-focus-key`（**只增不改**上面的 B5 契约）。
 *
 * ⚠️ DOM 契约（v1.5 B5，QA 旧脚本 qa_16 依赖，勿改）：
 * ① 章节名 span 必须保留 `truncate` + `leading-snug`（`chapNames` 靠它取名字）；
 * ② 行按钮**不得**加 `aria-label`（`chapBtns` 会过滤带 aria-label 的按钮）；
 * ③ 右列（ChapterStatColumn）**不得**出现 `truncate` 或 `leading-snug` class；
 * ④ `role="img"` / `aria-label` 只放在右列的数字行旁（数字行 aria-hidden）与进度条上。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react';
import type { ChapterNode } from '../core/chapters';
import type { ChapterProgressStat } from '../core/chapterProgress';
import { ancestorKeysOfMany, centeredScrollTop, pickFocusKey } from '../core/chapterFocus';
import { readExpandState, writeExpandState } from '../core/uiMemory';

/** 最近的可滚动祖先（overflowY 为 auto/scroll 且内容确实溢出）；找不到 → null */
function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur: HTMLElement | null = el?.parentElement ?? null;
  while (cur) {
    const oy = window.getComputedStyle(cur).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 1) return cur;
    cur = cur.parentElement;
  }
  return null;
}

export interface ChapterTreeProps {
  nodes: ChapterNode[];
  /** 只读模式：点击整行触发 */
  onSelect?: (node: ChapterNode) => void;
  /** 多选模式 */
  selectable?: boolean;
  selectedKeys?: string[];
  onToggle?: (node: ChapterNode) => void;
  /** 节点级（含子孙）进度，key 与 ChapterNode.key 一致 */
  statMap?: Map<string, ChapterProgressStat>;
  /** 默认展开层级：depth < defaultExpandDepth 的节点默认展开（默认 1） */
  defaultExpandDepth?: number;
  /** 是否显示进度列（只读树用）；为 false 时保持原灰底总数徽标 */
  showStats?: boolean;
  emptyText?: string;
  /**
   * v1.6：需要「展开祖先 + 居中定位」的目标章节 key（完整路径）。
   * 仅在挂载后**首次**生效；用户点过任意箭头后不再回弹；空数组 = 完全保持 v1.5 行为
   * （即只按 defaultExpandDepth 展开）。
   */
  focusKeys?: string[];
  /**
   * v1.7：非空时把展开态持久化到 `medexam.ui.bankDetail.<persistKey>`（只有题库详情页传）。
   * 未传 ⇒ 行为与 v1.6 完全等价。
   */
  persistKey?: string;
  /**
   * v1.7：挂载时是否从记忆恢复展开态。
   * true = 应用内 POP 返回（`useRestoreOnPop()`）；false = 首次 / 整页加载 / 前进，按 defaultExpandDepth。
   */
  restoreOnMount?: boolean;
}

/**
 * 右列进度列（私有小组件，v1.5）：上为 `已答/总数`，下为 72×5px 三段进度条（红→绿→灰）。
 * ⚠️ 不含 `truncate` / `leading-snug`（B5-③）；`data-chapter-stat` 取 node.key（与 data-chapter-key 一致，
 * 顶层节点 key === name；子章节 key 为完整路径，避免同名子章节歧义）。
 */
function ChapterStatColumn({
  statKey,
  name,
  stat,
}: {
  statKey: string;
  name: string;
  stat: ChapterProgressStat;
}): JSX.Element {
  const { total, done, correct, wrong } = stat;
  const pct = (n: number): string => (total > 0 ? `${(n / total) * 100}%` : '0%');
  const unanswered = Math.max(0, total - done);
  const aria = `${name}：已答 ${done} / 共 ${total} · 答对 ${correct} · 答错 ${wrong} · 未答 ${unanswered}`;
  return (
    <span
      className="flex w-[72px] shrink-0 flex-col items-end gap-1"
      data-chapter-stat={statKey}
      title={aria}
    >
      <span
        className="whitespace-nowrap tabular-nums text-[12px] font-medium leading-none text-slate-700"
        aria-hidden="true"
      >
        {done}<span className="text-[11px] font-normal text-slate-400">/{total}</span>
      </span>
      {total > 0 ? (
        <span
          className="flex h-[5px] w-full overflow-hidden rounded-full bg-slate-200"
          role="img"
          aria-label={aria}
          data-chapter-bar
        >
          <span data-seg="wrong" className="h-full shrink-0 bg-red-500" style={{ width: pct(wrong) }} />
          <span
            data-seg="correct"
            className="h-full shrink-0 bg-emerald-500"
            style={{ width: pct(correct) }}
          />
          <span
            data-seg="unanswered"
            className="h-full shrink-0 bg-slate-200"
            style={{ width: pct(unanswered) }}
          />
        </span>
      ) : null}
    </span>
  );
}

function nodeMatchesSelected(node: ChapterNode, selected: string[]): boolean {
  for (const k of selected) {
    if (node.key === k) return true;
    if (node.key.startsWith(`${k} / `)) return true; // 祖先被选中
  }
  return false;
}

function nodeHasSelectedDescendant(node: ChapterNode, selected: string[]): boolean {
  for (const k of selected) {
    if (k.startsWith(`${node.key} / `)) return true;
  }
  return false;
}

export function ChapterTree({
  nodes,
  onSelect,
  selectable = false,
  selectedKeys = [],
  onToggle,
  statMap,
  defaultExpandDepth = 1,
  showStats = false,
  emptyText = '暂无章节',
  focusKeys = [],
  persistKey,
  restoreOnMount = false,
}: ChapterTreeProps): JSX.Element {
  const [override, setOverride] = useState<Record<string, boolean>>(() =>
    persistKey && restoreOnMount ? readExpandState(persistKey) : {},
  );
  /** v1.6：用户是否手动点过箭头（true 后自动展开/定位不再回弹） */
  const [touched, setTouched] = useState(false);
  /** v1.6：本次挂载是否已应用过自动定位（「挂载后数据就绪解析一次」的一次性 latch） */
  const focusedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** v1.6：命中的定位目标行（data-chapter-anchor，整棵树唯一） */
  const [anchorKey, setAnchorKey] = useState('');

  const focusSig = useMemo(
    () =>
      (focusKeys ?? [])
        .map((k) => String(k ?? '').trim())
        .filter(Boolean)
        .join('|'),
    [focusKeys],
  );
  const focusKey = useMemo(() => pickFocusKey(focusKeys), [focusSig]);
  const nodeCount = nodes?.length ?? 0;

  /**
   * v1.7：展开态持久化（仅当传入 persistKey）。
   * `firstWriteRef` 保证首帧不写盘 —— 否则整页加载（restoreOnMount=false）会用 `{}` 覆盖记忆，
   * 使后续应用内返回（POP）的恢复失效；`everNonEmptyRef` 进一步保证「空 override 永不覆盖已有记忆」。
   */
  const firstWriteRef = useRef(true);
  const everNonEmptyRef = useRef(false);
  useEffect(() => {
    if (!persistKey) return;
    if (Object.keys(override).length > 0) everNonEmptyRef.current = true;
    if (firstWriteRef.current && !restoreOnMount) {
      firstWriteRef.current = false;
      return;
    }
    firstWriteRef.current = false;
    if (!everNonEmptyRef.current) return; // 纯空态（无任何用户操作 / 无恢复内容）→ 不覆盖已有记忆
    writeExpandState(persistKey, override);
  }, [persistKey, override, restoreOnMount]);

  /**
   * v1.6：一次性自动展开祖先 + 居中滚动定位。
   * 触发条件：未手动操作过箭头 && 本次挂载尚未定位过 && 有目标 && 树数据已就绪。
   * 同一挂载内只解析一次（后续 focusKeys 变化不回弹、不重滚）；Sheet 关闭卸载后重新挂载会重新计算。
   * 任何一步失败 → 静默降级（不抛错、不重试、不写状态）。
   */
  useEffect(() => {
    if (touched) return undefined;
    if (focusedRef.current) return undefined;
    if (!focusSig) return undefined;
    if (nodeCount === 0) return undefined;
    focusedRef.current = true;

    const anc = ancestorKeysOfMany(focusKeys);
    if (anc.length > 0) {
      setOverride((prev) => {
        const next = { ...prev };
        // 只加不减：不折叠 defaultExpandDepth 已展开的节点
        for (const k of anc) if (next[k] !== true) next[k] = true;
        return next;
      });
    }
    if (!focusKey) return undefined;

    const wanted = (focusKeys ?? []).map((k) => String(k ?? '').trim()).filter(Boolean);
    let raf = 0;
    let tries = 0;
    const run = (): void => {
      const box = rootRef.current;
      if (!box) return; // 降级 1：容器未挂载 → 不滚动、不标记
      // 用 querySelectorAll + getAttribute 比对（不拼属性选择器，避免章节名含引号/斜杠时失效）
      const rows = Array.from(box.querySelectorAll('[data-chapter-key]'));
      // 定位目标 = 树内顺序最靠前的、且在 focusKeys 中的节点（整棵树只标记这一个）
      let target = '';
      let el: HTMLElement | null = null;
      for (const row of rows) {
        const k = row.getAttribute('data-chapter-key') ?? '';
        if (k && wanted.includes(k)) {
          target = k;
          el = row as HTMLElement;
          break;
        }
      }
      if (!el) {
        // 展开后的 DOM 可能晚一帧提交：最多再等一帧，仍找不到 → 静默降级（不滚动）
        if (tries < 1) {
          tries += 1;
          raf = requestAnimationFrame(run);
        }
        return;
      }
      setAnchorKey(target);
      const scroller = findScrollableAncestor(el);
      if (!scroller) return; // 降级 2：无滚动容器 → 不滚动（不连带滚动页面）
      const c = scroller.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      scroller.scrollTop = centeredScrollTop({
        scrollTop: scroller.scrollTop,
        containerTop: c.top,
        containerHeight: c.height,
        elTop: r.top,
        elHeight: r.height,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    };
    raf = requestAnimationFrame(run);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSig, touched, nodeCount]);

  if (!nodes || nodes.length === 0) {
    return <p className="py-6 text-center text-[13px] text-slate-400">{emptyText}</p>;
  }

  const isExpanded = (node: ChapterNode, depth: number): boolean => {
    const key = node.key;
    if (Object.prototype.hasOwnProperty.call(override, key)) return override[key];
    return depth < defaultExpandDepth;
  };

  /**
   * 折叠 / 展开（v1.6 修复「默认展开的节点需点两次」）：
   * 以**当前实际态**取反（override 未设置时回退 defaultExpandDepth），并标记用户已手动操作。
   */
  const toggleExpand = (node: ChapterNode, depth: number): void => {
    const current = isExpanded(node, depth);
    setOverride((prev) => ({ ...prev, [node.key]: !current }));
    setTouched(true);
  };

  const renderNodes = (list: ChapterNode[], depth: number): JSX.Element[] =>
    list.map((node) => {
      const hasChildren = node.children.length > 0;
      const expanded = hasChildren && isExpanded(node, depth);
      const checked = selectable && nodeMatchesSelected(node, selectedKeys);
      const partial = selectable && !checked && nodeHasSelectedDescendant(node, selectedKeys);
      // 数据未就绪（statMap 未给）时回退为全灰 0/总数，不做除法（无 NaN）
      const stat: ChapterProgressStat = statMap?.get(node.key) ?? {
        total: node.count,
        done: 0,
        correct: 0,
        wrong: 0,
      };
      const handleRow = (): void => {
        if (selectable) onToggle?.(node);
        else onSelect?.(node);
      };
      return (
        <div
          key={node.key}
          data-chapter-key={node.key}
          data-chapter-expanded={expanded ? 'true' : 'false'}
          data-chapter-anchor={anchorKey && anchorKey === node.key ? 'true' : undefined}
        >
          <div
            className={`flex items-center gap-1 rounded-xl pr-2 transition ${
              selectable || onSelect ? 'active:bg-slate-50' : ''
            }`}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={expanded ? '收起' : '展开'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(node, depth);
                }}
                className="flex h-9 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 active:bg-slate-100"
              >
                {expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
              </button>
            ) : (
              <span className="flex h-9 w-8 shrink-0 items-center justify-center text-slate-300">
                {depth === 0 ? <Folder size={16} /> : <FolderOpen size={14} />}
              </span>
            )}
            {/* B5-②：行按钮不得加 aria-label */}
            <button
              type="button"
              onClick={handleRow}
              disabled={!selectable && !onSelect}
              className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 py-2 text-left disabled:cursor-default"
            >
              {selectable ? (
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                    checked
                      ? 'border-primary-600 bg-primary-600 text-white'
                      : partial
                        ? 'border-primary-400 bg-primary-50 text-primary-600'
                        : 'border-slate-300 bg-white text-transparent'
                  }`}
                >
                  <Check size={13} strokeWidth={3} />
                </span>
              ) : null}
              <span className="min-w-0 flex-1">
                {/* B5-①：两个 class 必须保留 */}
                <span className="block truncate text-[14px] leading-snug text-slate-800">
                  {node.name}
                </span>
              </span>
              {showStats ? (
                <ChapterStatColumn statKey={node.key} name={node.name} stat={stat} />
              ) : (
                <span
                  data-node-count={node.count}
                  className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500"
                >
                  {node.count}
                </span>
              )}
            </button>
          </div>
          {hasChildren && expanded ? (
            <div className="ml-3 border-l border-slate-100 pl-1">{renderNodes(node.children, depth + 1)}</div>
          ) : null}
        </div>
      );
    });

  return (
    <div ref={rootRef} data-chapter-tree data-focus-key={focusKey || undefined}>
      {renderNodes(nodes, 0)}
    </div>
  );
}
