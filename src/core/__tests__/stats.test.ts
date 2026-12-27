import { describe, expect, it } from 'vitest';
import {
  computeStreak,
  dateKey,
  pct,
  shiftDateKey,
  startOfDayTs,
  summarizeOverview,
} from '../stats';
import type { DailyRow, ProgressRow } from '../../types/models';

function row(key: string, patch: Partial<ProgressRow> = {}): ProgressRow {
  return {
    key,
    bankId: 'b',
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
    ...patch,
  };
}

describe('pct', () => {
  it('百分数保留 1 位小数，分母 0 返回 0', () => {
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(2, 3)).toBe(66.7);
    expect(pct(4, 5)).toBe(80);
    expect(pct(5, 5)).toBe(100);
    expect(pct(0, 0)).toBe(0);
    expect(pct(3, 0)).toBe(0);
  });
});

describe('dateKey / shiftDateKey / startOfDayTs', () => {
  it('dateKey 使用本地时区 YYYY-MM-DD', () => {
    expect(dateKey(new Date(2024, 4, 10, 9, 30, 0).getTime())).toBe('2024-05-10');
    expect(dateKey(new Date(2024, 11, 31, 23, 59, 59).getTime())).toBe('2024-12-31');
    expect(dateKey()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('shiftDateKey 跨月/跨年正确', () => {
    expect(shiftDateKey('2024-01-01', -1)).toBe('2023-12-31');
    expect(shiftDateKey('2024-03-01', 1)).toBe('2024-03-02');
    expect(shiftDateKey('2024-02-28', 2)).toBe('2024-03-01');
    expect(shiftDateKey('2024-12-31', 1)).toBe('2025-01-01');
    expect(shiftDateKey('2024-05-10', 0)).toBe('2024-05-10');
  });

  it('startOfDayTs 为当日 00:00:00 本地时间', () => {
    const ts = startOfDayTs('2024-05-10');
    const d = new Date(ts);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(dateKey(ts)).toBe('2024-05-10');
  });
});

describe('computeStreak', () => {
  it('今日有记录：从今日向前连续计数', () => {
    const m = new Map<string, number>([
      ['2024-05-10', 2],
      ['2024-05-09', 1],
      ['2024-05-08', 3],
      ['2024-05-06', 1],
    ]);
    expect(computeStreak(m, '2024-05-10')).toBe(3);
  });

  it('今日无记录：从昨日向前连续计数', () => {
    const m = new Map<string, number>([
      ['2024-05-09', 1],
      ['2024-05-08', 2],
    ]);
    expect(computeStreak(m, '2024-05-10')).toBe(2);
  });

  it('中断则只统计断点后连续天数', () => {
    expect(computeStreak({ '2024-05-10': 1, '2024-05-08': 1 }, '2024-05-10')).toBe(1);
    expect(computeStreak({ '2024-05-08': 1 }, '2024-05-10')).toBe(0);
    expect(computeStreak(new Map(), '2024-05-10')).toBe(0);
  });

  it('attempts=0 的日期不视为有记录', () => {
    expect(computeStreak({ '2024-05-10': 0, '2024-05-09': 2 }, '2024-05-10')).toBe(1);
  });
});

describe('summarizeOverview', () => {
  it('与首页/我的/统计同口径汇总', () => {
    const progress: ProgressRow[] = [
      row('b::1', { attempts: 3, correctCount: 2, wrongCount: 1, inWrong: true, favorite: true }),
      row('b::2', { attempts: 2, correctCount: 2, inWrong: true, mastered: true }),
      row('b::3', { attempts: 0, favorite: true }),
    ];
    const dailyMap = new Map<string, DailyRow>([
      ['2024-05-10', { date: '2024-05-10', attempts: 3, correct: 2, durationMs: 5000 }],
    ]);
    const ov = summarizeOverview(progress, dailyMap, 4, '2024-05-10');
    expect(ov.totalAttempts).toBe(5);
    expect(ov.totalCorrect).toBe(4);
    expect(ov.accuracy).toBe(80);
    expect(ov.doneCount).toBe(2);
    expect(ov.todayAttempts).toBe(3);
    expect(ov.todayCorrect).toBe(2);
    expect(ov.todayAccuracy).toBe(66.7);
    expect(ov.todayMs).toBe(5000);
    // 已掌握的错题不计入错题数
    expect(ov.wrongCount).toBe(1);
    expect(ov.favCount).toBe(2);
    expect(ov.streakDays).toBe(4);
  });

  it('无数据时全部为 0', () => {
    const ov = summarizeOverview([], new Map(), 0, '2024-05-10');
    expect(ov.totalAttempts).toBe(0);
    expect(ov.accuracy).toBe(0);
    expect(ov.todayAccuracy).toBe(0);
    expect(ov.wrongCount).toBe(0);
    expect(ov.doneCount).toBe(0);
  });
});
