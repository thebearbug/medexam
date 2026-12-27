/**
 * 统计口径（唯一实现）：首页、题库卡片、统计页全部调用本模块，禁止页面自行累加。
 */
import { db } from '../db/db';
import {
  getBank,
  getProgress,
  getQuestions,
  getLatestResumable as repoLatestResumable,
} from '../db/repo';
import type {
  BankStats,
  ChapterStat,
  DailyRow,
  OverviewStats,
  ProgressRow,
  TrendPoint,
  TypeStat,
} from '../types/models';
import { TYPE_ORDER } from '../types/models';
import { chapterKey } from './chapters';
import { chunk, clamp } from './utils';

/** 本地时区日期 key：YYYY-MM-DD（禁止用 toISOString 截取） */
export function dateKey(ts: number = Date.now()): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 日期 key 偏移 delta 天 */
export function shiftDateKey(key: string, delta: number): string {
  const parts = String(key).split('-').map((n) => parseInt(n, 10));
  const y = Number.isFinite(parts[0]) ? parts[0] : 1970;
  const m = Number.isFinite(parts[1]) ? parts[1] : 1;
  const d = Number.isFinite(parts[2]) ? parts[2] : 1;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return dateKey(dt.getTime());
}

/** 日期 key → 当日 00:00:00 本地时间戳 */
export function startOfDayTs(key: string): number {
  const parts = String(key).split('-').map((n) => parseInt(n, 10));
  const y = Number.isFinite(parts[0]) ? parts[0] : 1970;
  const m = Number.isFinite(parts[1]) ? parts[1] : 1;
  const d = Number.isFinite(parts[2]) ? parts[2] : 1;
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

/** 百分比（0..100，保留 1 位小数） */
export function pct(a: number, b: number): number {
  if (!b || b <= 0) return 0;
  return Math.round((a / b) * 1000) / 10;
}

/**
 * 连续学习天数：从今天（今日无记录则从昨天）向前连续「有作答」的天数。
 * 入参可以为 Map 或普通对象（date → attempts）。
 */
export function computeStreak(
  attemptsByDate: Map<string, number> | Record<string, number>,
  today: string = dateKey(),
): number {
  const get = (k: string): number =>
    attemptsByDate instanceof Map ? (attemptsByDate.get(k) ?? 0) : (attemptsByDate[k] ?? 0);
  let cursor = today;
  let streak = 0;
  if (get(today) <= 0) cursor = shiftDateKey(today, -1);
  let guard = 0;
  while (get(cursor) > 0 && guard < 3660) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
    guard++;
  }
  return streak;
}

/** 概览聚合（纯函数）：progress 列表 + 今日 daily + streak → OverviewStats */
export function summarizeOverview(
  progressList: ProgressRow[],
  dailyMap: Map<string, DailyRow>,
  streakDays: number,
  today: string = dateKey(),
): OverviewStats {
  let totalAttempts = 0;
  let totalCorrect = 0;
  let doneCount = 0;
  let wrongCount = 0;
  let favCount = 0;
  for (const p of progressList) {
    const attempts = p.attempts || 0;
    totalAttempts += attempts;
    totalCorrect += p.correctCount || 0;
    if (attempts > 0) doneCount++;
    if (p.inWrong && !p.mastered) wrongCount++;
    if (p.favorite) favCount++;
  }
  const todayRow = dailyMap.get(today);
  const todayAttempts = todayRow?.attempts ?? 0;
  const todayCorrect = todayRow?.correct ?? 0;
  const todayMs = todayRow?.durationMs ?? 0;
  return {
    totalAttempts,
    totalCorrect,
    accuracy: pct(totalCorrect, totalAttempts),
    doneCount,
    todayAttempts,
    todayCorrect,
    todayAccuracy: pct(todayCorrect, todayAttempts),
    todayMs,
    wrongCount,
    favCount,
    streakDays,
  };
}

const EMPTY_OVERVIEW: OverviewStats = {
  totalAttempts: 0,
  totalCorrect: 0,
  accuracy: 0,
  doneCount: 0,
  todayAttempts: 0,
  todayCorrect: 0,
  todayAccuracy: 0,
  todayMs: 0,
  wrongCount: 0,
  favCount: 0,
  streakDays: 0,
};

export function emptyOverview(): OverviewStats {
  return { ...EMPTY_OVERVIEW };
}

async function globalStreak(today: string): Promise<number> {
  const rows = await db.daily.toArray();
  const map = new Map<string, number>();
  for (const r of rows) {
    if (r.attempts > 0) map.set(r.date, r.attempts);
  }
  return computeStreak(map, today);
}

/** 全局（或单库）概览，供首页 / 我的 / 统计页使用 */
export async function getGlobalOverview(bankId?: string): Promise<OverviewStats> {
  const today = dateKey();
  const streakDays = await globalStreak(today);
  if (!bankId) {
    const progressList = await db.progress.toArray();
    const dailyRows = await db.daily.toArray();
    const dailyMap = new Map<string, DailyRow>();
    for (const r of dailyRows) dailyMap.set(r.date, r);
    return summarizeOverview(progressList, dailyMap, streakDays, today);
  }
  const progressList = await db.progress.where('bankId').equals(bankId).toArray();
  const dayStart = startOfDayTs(today);
  const dayEnd = dayStart + 24 * 3600 * 1000;
  const todays = await db.attempts
    .where('[bankId+ts]')
    .between([bankId, dayStart], [bankId, dayEnd - 1], true, true)
    .toArray();
  let correct = 0;
  let durationMs = 0;
  for (const a of todays) {
    if (a.correct) correct++;
    durationMs += a.durationMs || 0;
  }
  const dailyMap = new Map<string, DailyRow>();
  dailyMap.set(today, { date: today, attempts: todays.length, correct, durationMs });
  return summarizeOverview(progressList, dailyMap, streakDays, today);
}

/** 单库统计（题库卡片 / 题库详情头部） */
export async function getBankStats(bankId: string): Promise<BankStats> {
  const bank = await getBank(bankId);
  const progressList = await db.progress.where('bankId').equals(bankId).toArray();
  let attempts = 0;
  let correct = 0;
  let doneCount = 0;
  let wrongCount = 0;
  let favCount = 0;
  for (const p of progressList) {
    const a = p.attempts || 0;
    attempts += a;
    correct += p.correctCount || 0;
    if (a > 0) doneCount++;
    if (p.inWrong && !p.mastered) wrongCount++;
    if (p.favorite) favCount++;
  }
  return {
    qcount: bank?.qcount ?? 0,
    doneCount,
    accuracy: pct(correct, attempts),
    attempts,
    correct,
    wrongCount,
    favCount,
  };
}

/** 近 days 天趋势（含无记录日补 0）；bankId 传入时按 attempts 聚合 */
export async function getDailyTrend(days: number, bankId?: string): Promise<TrendPoint[]> {
  const span = clamp(Math.round(days), 1, 366);
  const today = dateKey();
  const keys: string[] = [];
  for (let i = span - 1; i >= 0; i--) keys.push(shiftDateKey(today, -i));
  const buckets = new Map<string, { attempts: number; correct: number; durationMs: number }>();
  for (const k of keys) buckets.set(k, { attempts: 0, correct: 0, durationMs: 0 });
  if (!bankId) {
    const rows = await db.daily.where('date').between(keys[0], today, true, true).toArray();
    for (const r of rows) {
      const b = buckets.get(r.date);
      if (b) {
        b.attempts += r.attempts || 0;
        b.correct += r.correct || 0;
        b.durationMs += r.durationMs || 0;
      }
    }
  } else {
    const startTs = startOfDayTs(keys[0]);
    const rows = await db.attempts
      .where('[bankId+ts]')
      .between([bankId, startTs], [bankId, Number.POSITIVE_INFINITY], true, true)
      .toArray();
    for (const a of rows) {
      const b = buckets.get(dateKey(a.ts));
      if (b) {
        b.attempts += 1;
        if (a.correct) b.correct += 1;
        b.durationMs += a.durationMs || 0;
      }
    }
  }
  return keys.map((k) => {
    const b = buckets.get(k) as { attempts: number; correct: number; durationMs: number };
    return {
      date: k,
      attempts: b.attempts,
      correct: b.correct,
      accuracy: pct(b.correct, b.attempts),
      durationMs: b.durationMs,
    };
  });
}

/** 章节维度统计（按正确率升序，薄弱章节在前；有作答的优先） */
export async function getChapterStats(bankId: string): Promise<ChapterStat[]> {
  const qs = await getQuestions(bankId);
  const prog = await getProgress(bankId);
  const agg = new Map<
    string,
    { chapter: string[]; total: number; done: number; attempts: number; correct: number }
  >();
  for (const q of qs) {
    const key = chapterKey(q.chapter);
    let g = agg.get(key);
    if (!g) {
      g = { chapter: q.chapter ?? [], total: 0, done: 0, attempts: 0, correct: 0 };
      agg.set(key, g);
    }
    g.total++;
    const p = prog.get(q.key);
    if (p && p.attempts > 0) {
      g.done++;
      g.attempts += p.attempts;
      g.correct += p.correctCount;
    }
  }
  const out: ChapterStat[] = [];
  for (const [key, g] of agg.entries()) {
    out.push({
      key,
      chapter: g.chapter,
      total: g.total,
      done: g.done,
      accuracy: pct(g.correct, g.attempts),
      attempts: g.attempts,
      correct: g.correct,
    });
  }
  out.sort((a, b) => {
    const aa = a.attempts > 0 ? 0 : 1;
    const bb = b.attempts > 0 ? 0 : 1;
    if (aa !== bb) return aa - bb;
    if (a.accuracy !== b.accuracy) return a.accuracy - b.accuracy;
    return b.total - a.total;
  });
  return out;
}

/** 题型维度统计（顺序：A1→A2→A3→A4→B→X→J→未分类） */
export async function getTypeStats(bankId: string): Promise<TypeStat[]> {
  const qs = await getQuestions(bankId);
  const prog = await getProgress(bankId);
  const agg = new Map<
    string,
    { total: number; done: number; attempts: number; correct: number }
  >();
  for (const q of qs) {
    const t = q.type || '';
    let g = agg.get(t);
    if (!g) {
      g = { total: 0, done: 0, attempts: 0, correct: 0 };
      agg.set(t, g);
    }
    g.total++;
    const p = prog.get(q.key);
    if (p && p.attempts > 0) {
      g.done++;
      g.attempts += p.attempts;
      g.correct += p.correctCount;
    }
  }
  const order: string[] = [...TYPE_ORDER, ''];
  const rank = (t: string): number => {
    const i = order.indexOf(t);
    return i < 0 ? order.length + 1 : i;
  };
  const out: TypeStat[] = [];
  for (const [type, g] of agg.entries()) {
    out.push({
      type,
      total: g.total,
      done: g.done,
      accuracy: pct(g.correct, g.attempts),
      attempts: g.attempts,
      correct: g.correct,
    });
  }
  out.sort((a, b) => rank(a.type) - rank(b.type));
  return out;
}

/** 全局连续学习天数 */
export async function getStreak(today: string = dateKey()): Promise<number> {
  return globalStreak(today);
}

/** 清空 daily 后从 attempts 全量聚合重建（删除题库 / 恢复备份 / 恢复出厂后调用） */
export async function rebuildDaily(): Promise<void> {
  const agg = new Map<string, DailyRow>();
  await db.attempts.each((a) => {
    const k = dateKey(a.ts);
    const row = agg.get(k) ?? { date: k, attempts: 0, correct: 0, durationMs: 0 };
    row.attempts += 1;
    if (a.correct) row.correct += 1;
    row.durationMs += a.durationMs || 0;
    agg.set(k, row);
  });
  const rows = Array.from(agg.values());
  await db.transaction('rw', db.daily, async () => {
    await db.daily.clear();
    for (const part of chunk(rows, 500)) {
      await db.daily.bulkPut(part);
    }
  });
}

export { repoLatestResumable };
