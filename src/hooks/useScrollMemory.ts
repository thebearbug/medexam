/**
 * 全局滚动记忆 / 恢复（v1.7，挂在 `AppRoutes`，覆盖所有页面）。
 *
 * - 路由变化瞬间：把「上一个 location.key」的窗口滚动位置写盘（用 scroll 事件缓存值，避免 DOM 换页后被浏览器 clamp 掉）。
 * - PUSH / REPLACE / 首次：置顶 0（并丢弃该 key 的旧记录）。
 * - POP：按 key + path 命中则恢复；否则置顶。
 * - 恢复用 rAF，内容高度不足时最多重试 2 帧，失败静默（不抛错、不 Toast）。
 *
 * 键 = react-router 的 `location.key`（历史条目级唯一）：POP 回退能命中老 key，重新进入 / 前进都是新 key。
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import {
  loadScrollEntry,
  saveScrollEntry,
  scrollPathOf,
  shouldRestoreScroll,
} from '../core/scrollMemory';

/**
 * 「本次文档会话内曾被离开过」的 location.key 集合（模块级、只增；量级 = 一次使用的历史条目数）。
 * 语义 = 只有**离开过再回来**的历史条目才算「应用内返回」；
 * 这样整页加载 / 刷新（浏览器保留了同一个 key 但本次 JS 会话从未离开过它）不会误判。
 * 由 `useScrollMemory`（挂在 AppRoutes，恒定挂载）在每次路由变化时记账。
 */
const seenKeySet = new Set<string>();

/** 安全置顶（旧 WebView 兼容：scrollTo 可能抛错） */
function scrollToTop(): void {
  try {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  } catch {
    /* ignore */
  }
}

/**
 * 全局滚动记忆 / 恢复。
 * 只读写 `medexam.ui.scroll`，不碰 DB / 备份。
 */
export function useScrollMemory(): void {
  const location = useLocation();
  const navType = useNavigationType(); // 'POP' | 'PUSH' | 'REPLACE'
  const yRef = useRef(0);
  const keyRef = useRef('');
  const pathRef = useRef('');

  const path = scrollPathOf(location.pathname, location.search);

  // 缓存当前滚动位置（passive，仅内存）
  useEffect(() => {
    const onScroll = (): void => {
      yRef.current = Math.max(0, Math.round(window.scrollY || 0));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    const prevKey = keyRef.current;
    const prevPath = pathRef.current;
    // 离开前把上一页的滚动位置落盘（答题页 / 成绩页等恒置顶页也照实记录，但恢复时会被 shouldRestoreScroll 拦截）
    if (prevKey && prevKey !== location.key) {
      saveScrollEntry(prevKey, prevPath, yRef.current);
      // 该历史条目已被离开 → 之后 POP 回到它才算「应用内返回」（ChapterTree.restoreOnMount 的依据）
      seenKeySet.add(prevKey);
    }
    keyRef.current = location.key;
    pathRef.current = path;

    const shouldRestore =
      navType === 'POP' && prevKey !== '' && shouldRestoreScroll(location.pathname);
    const y = shouldRestore ? loadScrollEntry(location.key, path) : -1;
    yRef.current = y > 0 ? y : 0;

    let tries = 0;
    const apply = (): void => {
      const target = y > 0 ? y : 0;
      if (target > 0) {
        let max = 0;
        try {
          max = Math.max(0, (document.documentElement.scrollHeight || 0) - window.innerHeight);
        } catch {
          max = 0;
        }
        if (max + 1 < target && tries < 2) {
          tries += 1;
          requestAnimationFrame(apply);
          return;
        }
        try {
          window.scrollTo(0, Math.min(target, max));
        } catch {
          /* ignore */
        }
      } else {
        scrollToTop();
      }
    };
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(apply)
        : ((apply(), 0) as unknown as number);
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    };
  }, [location.key, navType, path, location.pathname]);
}

/**
 * 仅当「本次提交是 POP」且「这个 location.key 在本次会话中被离开过（即应用内返回）」时返回 true。
 * - 首次 / 整页加载（含刷新：history.state 仍保留同一个 key）→ key 从未被离开 → false（走默认值）
 * - PUSH / REPLACE → navType 非 POP → false
 * - 应用内返回（点返回箭头 / 安卓返回键 / navigate(-1)）→ key 已离开过 → true（可恢复记忆）
 *
 * ⚠️ 判据必须是「已离开过」而不是「已渲染过」：题库详情页的章节树是在题目加载完成后才挂载的，
 * 若用「已渲染过」，则整页加载时首个 effect 就会把该 key 记为已渲染 → 章节树挂载时误恢复展开态。
 * ⚠️ 记账方是 `useScrollMemory`（挂在 AppRoutes 上、每次路由变化都执行）；本 hook 只读集合。
 */
export function useRestoreOnPop(): boolean {
  const location = useLocation();
  const navType = useNavigationType();
  return navType === 'POP' && seenKeySet.has(location.key);
}
