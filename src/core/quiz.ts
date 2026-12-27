/**
 * 作答落库引擎：progress / attempts / daily 写入、收藏、错题、题库级联删除。
 * 所有跨表写入均在单个 Dexie 事务中完成。
 */
import { db } from '../db/db';
import type {
  Attempt,
  DailyRow,
  PracticeMode,
  ProgressRow,
  QKey,
  Settings,
} from '../types/models';
import { isCorrect } from './answer';
import { dateKey, rebuildDaily } from './stats';

/** 新建一条默认进度行 */
export function createDefaultProgress(key: QKey, bankId: string): ProgressRow {
  return {
    key,
    bankId,
    attempts: 0,
    correctCount: 0,
    wrongCount: 0,
    lastSelected: '',
    lastCorrect: false,
    lastTs: 0,
    favorite: false,
    favTs: 0,
    inWrong: false,
    mastered: false,
  };
}

/**
 * 纯函数：应用一次作答到 progress。
 * - attempts+1
 * - 答对：correctCount+1；答错：wrongCount+1、inWrong=true、mastered=false（已掌握题再错自动回炉）
 * - 记录 lastSelected/lastCorrect/lastTs
 */
export function applySubmit(
  prev: ProgressRow | undefined,
  key: QKey,
  bankId: string,
  input: { selected: string; correct: boolean; ts: number },
): ProgressRow {
  const base: ProgressRow = prev ? { ...prev } : createDefaultProgress(key, bankId);
  base.attempts = (base.attempts || 0) + 1;
  if (input.correct) {
    base.correctCount = (base.correctCount || 0) + 1;
  } else {
    base.wrongCount = (base.wrongCount || 0) + 1;
    base.inWrong = true;
    base.mastered = false;
  }
  base.lastSelected = input.selected;
  base.lastCorrect = input.correct;
  base.lastTs = input.ts;
  return base;
}

/** 纯函数：应用一次作答到每日统计 */
export function applyDaily(
  prev: DailyRow | undefined,
  date: string,
  input: { attempts: number; correct: number; durationMs: number },
): DailyRow {
  const base: DailyRow = prev ? { ...prev } : { date, attempts: 0, correct: 0, durationMs: 0 };
  base.attempts = (base.attempts || 0) + (input.attempts || 0);
  base.correct = (base.correct || 0) + (input.correct || 0);
  base.durationMs = (base.durationMs || 0) + Math.max(0, input.durationMs || 0);
  return base;
}

export interface SubmitAnswerInput {
  bankId: string;
  key: QKey;
  /** 选择题：选中字母（如 'A' / 'AC'）；简答题：作答文本 */
  selected: string;
  mode: PracticeMode;
  durationMs?: number;
  ts?: number;
  /** 简答题自评：true 时用 selfCorrect 作为判分结果 */
  selfRated?: boolean;
  selfCorrect?: boolean;
}

/**
 * 提交一次作答（练习模式实时落库 / 简答题自评）：
 * 单事务写 progress + attempts + daily。
 */
export async function submitAnswer(
  input: SubmitAnswerInput,
): Promise<{ correct: boolean; progress: ProgressRow }> {
  const ts = typeof input.ts === 'number' ? input.ts : Date.now();
  const durationMs = Math.max(0, Math.round(input.durationMs ?? 0));
  const date = dateKey(ts);
  const holder: { correct: boolean; progress?: ProgressRow } = { correct: false };
  await db.transaction('rw', db.questions, db.progress, db.attempts, db.daily, async () => {
    const q = await db.questions.get(input.key);
    if (!q) throw new Error('题目不存在');
    let correct: boolean;
    if (input.selfRated) {
      correct = !!input.selfCorrect;
    } else if (q.kind === 'essay') {
      correct = false;
    } else {
      correct = isCorrect(input.selected, q.answer);
    }
    const bankId = q.bankId || input.bankId;
    const prev = await db.progress.get(input.key);
    const next = applySubmit(prev, input.key, bankId, {
      selected: input.selected,
      correct,
      ts,
    });
    await db.progress.put(next);
    const attempt: Attempt = {
      bankId,
      key: input.key,
      ts,
      selected: input.selected,
      correct,
      mode: input.mode,
      durationMs,
    };
    await db.attempts.add(attempt);
    const prevDaily = await db.daily.get(date);
    await db.daily.put(
      applyDaily(prevDaily, date, {
        attempts: 1,
        correct: correct ? 1 : 0,
        durationMs,
      }),
    );
    holder.correct = correct;
    holder.progress = next;
  });
  return { correct: holder.correct, progress: holder.progress as ProgressRow };
}

/** 切换收藏状态，返回新状态 */
export async function toggleFavorite(bankId: string, key: QKey): Promise<boolean> {
  let fav = false;
  await db.transaction('rw', db.progress, async () => {
    const prev = await db.progress.get(key);
    const base = prev ? { ...prev } : createDefaultProgress(key, bankId);
    base.favorite = !base.favorite;
    base.favTs = base.favorite ? Date.now() : 0;
    if (!prev) base.bankId = bankId;
    await db.progress.put(base);
    fav = base.favorite;
  });
  return fav;
}

/** 标记/取消已掌握（条目仍保留在库，可筛选查看） */
export async function markMastered(bankId: string, key: QKey, mastered: boolean): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const prev = await db.progress.get(key);
    const base = prev ? { ...prev } : createDefaultProgress(key, bankId);
    base.mastered = mastered;
    await db.progress.put(base);
  });
}

/** 移出错题本（保留 wrongCount / lastTs 等历史） */
export async function removeWrong(bankId: string, key: QKey): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const prev = await db.progress.get(key);
    if (!prev) return;
    await db.progress.put({ ...prev, inWrong: false });
  });
}

/** 手动加入错题本 */
export async function addWrong(bankId: string, key: QKey): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const prev = await db.progress.get(key);
    const base = prev ? { ...prev } : createDefaultProgress(key, bankId);
    base.inWrong = true;
    base.mastered = false;
    await db.progress.put(base);
  });
}

/** 级联删除题库：题目 / 进度 / 作答流水 / 会话 / 题库本身，再重建 daily */
export async function deleteBankCascade(bankId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.banks, db.questions, db.progress, db.attempts, db.sessions, db.kv],
    async () => {
      await db.questions.where('bankId').equals(bankId).delete();
      await db.progress.where('bankId').equals(bankId).delete();
      await db.attempts.where('bankId').equals(bankId).delete();
      await db.sessions.where('bankId').equals(bankId).delete();
      await db.banks.delete(bankId);
      const kvRow = await db.kv.get('settings');
      if (kvRow && kvRow.v && typeof kvRow.v === 'object') {
        const cur = kvRow.v as Partial<Settings>;
        if (cur.activeBankId === bankId || cur.wrongBankFilter === bankId) {
          const next: Partial<Settings> = { ...cur };
          if (next.activeBankId === bankId) delete next.activeBankId;
          if (next.wrongBankFilter === bankId) delete next.wrongBankFilter;
          await db.kv.put({ k: 'settings', v: next });
        }
      }
    },
  );
  await rebuildDaily();
}
