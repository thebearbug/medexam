/**
 * 答题页导航纯函数（v1.7，不 import db、不触碰 DOM、不修改入参）。
 * 滑动方向判定 + 统一的「上一题 / 下一题」目标计算（按钮 / 滑动 / 自动跳转 / 重练共用）。
 *
 * 契约：`onlyWrong === false` 时与 v1.6 的 `index ± 1` 逐帧等价；
 * `onlyWrong === true` 时按错题集合（升序下标数组）前后查找，不循环，无目标 → -1。
 */
import type { QKey } from '../types/models';

/** 滑动触发最小水平位移（px） */
export const SWIPE_MIN_DX = 60;
/** 水平位移 / 垂直位移 的最小比值（垂直为主的手势不切题） */
export const SWIPE_RATIO = 1.5;
/** 命中滑动后的点击抑制窗口（ms，PRD FR-B「约 300ms 抑制位」） */
export const SWIPE_SUPPRESS_MS = 300;

/** 滑动判定可选阈值（测试可覆盖，不修改常量） */
export interface SwipeOpts {
  minDx?: number;
  ratio?: number;
}

/**
 * 滑动方向判定：左滑（dx < 0）= 下一题；右滑（dx > 0）= 上一题；
 * 未达阈值 / 过于竖直 / 非法值 = 'none'。
 * @param dx 水平位移（clientX 终点 - 起点）
 * @param dy 垂直位移
 * @param opts 自定义阈值（缺省用 SWIPE_MIN_DX / SWIPE_RATIO）
 */
export function resolveSwipe(dx: number, dy: number, opts?: SwipeOpts): 'next' | 'prev' | 'none' {
  const minDx = opts?.minDx ?? SWIPE_MIN_DX;
  const ratio = opts?.ratio ?? SWIPE_RATIO;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return 'none';
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < minDx) return 'none';
  if (ax < ratio * ay) return 'none';
  return dx < 0 ? 'next' : dx > 0 ? 'prev' : 'none';
}

/**
 * 在升序下标数组 list 中找「大于 from 的最小值」；无 → -1。
 * @param list 升序下标数组（由 wrongIndexes* 保证）
 * @param from 当前下标
 */
export function nextInList(list: number[], from: number): number {
  for (const i of list ?? []) {
    if (i > from) return i;
  }
  return -1;
}

/**
 * 在升序下标数组 list 中找「小于 from 的最大值」；无 → -1。
 * @param list 升序下标数组
 * @param from 当前下标
 */
export function prevInList(list: number[], from: number): number {
  let hit = -1;
  for (const i of list ?? []) {
    if (i < from) hit = i;
    else break;
  }
  return hit;
}

/**
 * 下一题目标：onlyWrong=true 用错题集合；false = from + 1；无 → -1。
 * @param items 会话题目 key 列表（仅取长度）
 * @param wrongIdx 错题原始下标（升序）
 * @param from 当前下标
 * @param onlyWrong 是否处于「只看错题」
 */
export function nextTarget(
  items: QKey[],
  wrongIdx: number[],
  from: number,
  onlyWrong: boolean,
): number {
  if (onlyWrong) return nextInList(wrongIdx, from);
  const n = Array.isArray(items) ? items.length : 0;
  return from + 1 < n ? from + 1 : -1;
}

/**
 * 上一题目标：onlyWrong=true 用错题集合；false = from - 1；无 → -1。
 * @param items 会话题目 key 列表（仅取长度）
 * @param wrongIdx 错题原始下标（升序）
 * @param from 当前下标
 * @param onlyWrong 是否处于「只看错题」
 */
export function prevTarget(
  items: QKey[],
  wrongIdx: number[],
  from: number,
  onlyWrong: boolean,
): number {
  if (onlyWrong) return prevInList(wrongIdx, from);
  return from - 1 >= 0 ? from - 1 : -1;
}
