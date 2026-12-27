/**
 * 答题卡「只看错题」视图纯函数（v1.4 变更 B）：
 * 错题口径 = 本次会话中已答错的题（`answers[k].correct === false`，含简答自评答错），
 * 不混用错题本全局口径（progress.inWrong）；答对 / 未作答 / 已选未判定（correct === null）都不算。
 */
import type { QKey, SessionAnswer } from '../types/models';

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
