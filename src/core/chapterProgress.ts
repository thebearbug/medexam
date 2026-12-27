/**
 * 章节目录进度聚合（纯函数，v1.5）：
 * 一次遍历把每道题累加到「自身章节 key」及全部祖先前缀，产出**节点级（含子孙）**进度；
 * key 与 `ChapterNode.key`（`buildChapterTree`）完全一致，`stat.total` 恒等于 `node.count`。
 *
 * 题级判定唯一口径（v1.5 B2）：
 * - `p && p.attempts > 0` → 已答；`p.lastCorrect === true` 记 correct，否则记 wrong；
 * - `attempts === 0` 或无 progress 行 → 未答（只加 total，不加 done/correct/wrong）；
 * - **不看** `inWrong / correctCount / wrongCount / mastered / favorite`。
 *
 * 不修改入参、不读写 DB（`core/stats.ts` 的 `getChapterStats` 保持原样，供 StatsPage 使用）。
 */
import { chapterKey } from './chapters';
import type { ProgressRow, QKey, Question } from '../types/models';

/** 节点级（含子孙）章节进度；key 与 ChapterNode.key 完全一致 */
export interface ChapterProgressStat {
  /** 分母：含子孙的题目总数（应等于 node.count） */
  total: number;
  /** 已答 = correct + wrong（progress.attempts > 0） */
  done: number;
  /** 最近一次答对（attempts>0 && lastCorrect===true） */
  correct: number;
  /** 最近一次答错（attempts>0 && lastCorrect!==true） */
  wrong: number;
}

/**
 * 一次遍历聚合章节进度：每题累加到自身 key 与全部祖先前缀。
 * 时间 O(题数 × 章节深度)，内存 O(节点数)。纯函数：不修改入参、不触 DB。
 * 前缀按 `split(' / ')` 后逐级 slice（不用 startsWith 扫描）→ 相邻前缀不会误并。
 */
export function aggregateChapterProgress(
  questions: Question[],
  progressByKey: Map<QKey, ProgressRow>,
): Map<string, ChapterProgressStat> {
  const out = new Map<string, ChapterProgressStat>();
  const bump = (key: string, correct: number, wrong: number): void => {
    let s = out.get(key);
    if (!s) {
      s = { total: 0, done: 0, correct: 0, wrong: 0 };
      out.set(key, s);
    }
    s.total += 1;
    s.done += correct + wrong;
    s.correct += correct;
    s.wrong += wrong;
  };
  for (const q of questions ?? []) {
    const p = progressByKey.get(q.key);
    const answered = !!p && (p.attempts ?? 0) > 0;
    const correct = answered && p?.lastCorrect === true ? 1 : 0;
    const wrong = answered && p?.lastCorrect !== true ? 1 : 0;
    const segs = chapterKey(q.chapter).split(' / ');
    for (let i = segs.length; i >= 1; i--) {
      bump(segs.slice(0, i).join(' / '), correct, wrong);
    }
  }
  return out;
}
