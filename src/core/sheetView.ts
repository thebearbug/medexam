/**
 * 答题卡「只看错题」视图纯函数（v1.4 变更 B）：
 * 错题口径 = 本次会话中已答错的题（`answers[k].correct === false`，含简答自评答错），
 * 不混用错题本全局口径（progress.inWrong）；答对 / 未作答 / 已选未判定（correct === null）都不算。
 */
import { answerCellOf } from './answerView';
import type { ProgressRow, QKey, SessionAnswer } from '../types/models';

/** 答题卡宫格的一行：key + 在原 items 中的原始下标（原始序号 = index + 1） */
export interface SheetRow {
  key: QKey;
  index: number;
}

/** 本次会话错题数 M（仅 correct === false） */
export function countWrong(items: QKey[], answers: Record<QKey, SessionAnswer>): number {
  let n = 0;
  for (const key of items ?? []) {
    const ans = (answers ?? {})[key];
    if (ans && ans.correct === false) n++;
  }
  return n;
}

/**
 * 宫格行：
 * - onlyWrong=false → 全部题目（顺序不变，index 连续）
 * - onlyWrong=true  → 仅错题（顺序不变，index 仍为原始下标，便于显示原始题号与跳题）
 */
export function sheetRows(
  items: QKey[],
  answers: Record<QKey, SessionAnswer>,
  onlyWrong: boolean,
): SheetRow[] {
  const list = items ?? [];
  const rows: SheetRow[] = [];
  for (let i = 0; i < list.length; i++) {
    const key = list[i];
    if (onlyWrong) {
      const ans = (answers ?? {})[key];
      if (!ans || ans.correct !== false) continue;
    }
    rows.push({ key, index: i });
  }
  return rows;
}

/**
 * v1.7：纯会话口径的错题原始下标（升序）。
 * 与 `sheetRows(items, answers, true).map(r => r.index)` 完全同源（错题 = `correct === false`）。
 */
export function wrongIndexes(items: QKey[], answers: Record<QKey, SessionAnswer>): number[] {
  const out: number[] = [];
  const list = items ?? [];
  for (let i = 0; i < list.length; i++) {
    const a = (answers ?? {})[list[i]];
    if (a && a.correct === false) out.push(i);
  }
  return out;
}

/**
 * v1.7：合并口径（含全局历史判定）的错题原始下标（升序）。
 * 与 `sheetRows(items, buildMergedAnswers(...), true)` 同源（answerCellOf 逐题同构，v1.6 已固化），
 * 但**不构建大字典**（答题卡关闭时 mergedAnswers 为空，不能拿它做导航）。
 */
export function wrongIndexesMerged(
  items: QKey[],
  sessionAnswers: Record<QKey, SessionAnswer> | undefined,
  progressByKey: Map<QKey, ProgressRow> | undefined,
  useGlobal: boolean,
): number[] {
  const out: number[] = [];
  const list = items ?? [];
  for (let i = 0; i < list.length; i++) {
    const k = list[i];
    const cell = answerCellOf(k, sessionAnswers?.[k], progressByKey?.get(k), useGlobal);
    if (cell.status === 'wrong') out.push(i); // status==='wrong' ⇔ correct === false
  }
  return out;
}
