import { describe, expect, it } from 'vitest';
import { countWrong, sheetRows } from '../sheetView';
import type { QKey, SessionAnswer } from '../../types/models';

function ans(selected: string, correct: boolean | null, ts = 1, selfRated = false): SessionAnswer {
  return selfRated ? { selected, correct, ts, selfRated: true } : { selected, correct, ts };
}

const ITEMS: QKey[] = ['b1::1', 'b1::2', 'b1::3', 'b1::4', 'b1::5'];

describe('countWrong（本次会话错题数 M）', () => {
  it('只算 correct === false（含简答自评答错）；答对 / 未判定 / 未作答都不算', () => {
    const answers: Record<QKey, SessionAnswer> = {
      'b1::1': ans('B', true), // 答对 → 不计
      'b1::2': ans('A', false), // 答错 → 计
      'b1::3': ans('A', null), // 已选未判定 → 不计
      'b1::4': ans('我的作答', false, 2, true), // 简答自评答错 → 计
      // b1::5 未作答 → 不计
    };
    expect(countWrong(ITEMS, answers)).toBe(2);
  });

  it('answers 中的 key 不在 items 内 → 不计数', () => {
    const answers: Record<QKey, SessionAnswer> = {
      'b1::2': ans('A', false),
      'b9::9': ans('A', false), // 不在本次会话 items 内
    };
    expect(countWrong(ITEMS, answers)).toBe(1);
  });

  it('空 items / 空 answers / 全对 → 0', () => {
    expect(countWrong([], { 'b1::1': ans('A', false) })).toBe(0);
    expect(countWrong(ITEMS, {})).toBe(0);
    expect(
      countWrong(ITEMS, { 'b1::1': ans('B', true), 'b1::2': ans('B', true) }),
    ).toBe(0);
  });

  it('同一题重复记录只算一题（items 中唯一）', () => {
    const answers: Record<QKey, SessionAnswer> = { 'b1::2': ans('A', false) };
    expect(countWrong(['b1::2'], answers)).toBe(1);
  });
});

describe('sheetRows（答题卡宫格行）', () => {
  const answers: Record<QKey, SessionAnswer> = {
    'b1::1': ans('B', true),
    'b1::2': ans('A', false), // 错
    'b1::3': ans('A', null),
    'b1::4': ans('C', false), // 错
  };

  it('onlyWrong=false → 全部题目，index 为连续原始下标，顺序不变', () => {
    expect(sheetRows(ITEMS, answers, false)).toEqual([
      { key: 'b1::1', index: 0 },
      { key: 'b1::2', index: 1 },
      { key: 'b1::3', index: 2 },
      { key: 'b1::4', index: 3 },
      { key: 'b1::5', index: 4 },
    ]);
  });

  it('onlyWrong=true → 只返回错题，顺序不变，index 仍为原始下标（原始题号 = index + 1）', () => {
    const rows = sheetRows(ITEMS, answers, true);
    expect(rows).toEqual([
      { key: 'b1::2', index: 1 },
      { key: 'b1::4', index: 3 },
    ]);
    expect(rows.map((r) => r.index + 1)).toEqual([2, 4]);
    // 与 countWrong 口径一致
    expect(rows.length).toBe(countWrong(ITEMS, answers));
  });

  it('onlyWrong=true 且无错题 → 空数组（页面据此展示空态）', () => {
    const allRight = { 'b1::1': ans('B', true), 'b1::2': ans('B', true) };
    expect(sheetRows(ITEMS, allRight, true)).toEqual([]);
    expect(sheetRows([], {}, true)).toEqual([]);
    expect(sheetRows([], {}, false)).toEqual([]);
  });

  it('onlyWrong=true 时未作答 / 未判定（correct=null）不出现', () => {
    const rows = sheetRows(['b1::8', 'b1::9', 'b1::10'], { 'b1::9': ans('A', null) }, true);
    expect(rows).toEqual([]);
  });
});

/**
 * v1.6 两张地图契约（C6 裁决 4）：
 * 合并口径（含全局历史判定）→ 统计行与宫格着色；只看错题同样吃合并字典（= 答题卡红题）。
 */
describe('v1.6 合并口径：只看错题与合并字典同源', () => {
  it('合并字典含历史错题 → countWrong/sheetRows 能筛出该题；纯会话字典筛不出', () => {
    const sessionAnswers: Record<QKey, SessionAnswer> = { 'b1::1': ans('B', true) };
    // 全局历史：b1::2 上次答错（attempts>0）→ 合并字典里是「错误」
    const merged: Record<QKey, SessionAnswer> = {
      'b1::1': ans('B', true),
      'b1::2': ans('A', false),
    };

    expect(countWrong(ITEMS, sessionAnswers)).toBe(0);
    expect(sheetRows(ITEMS, sessionAnswers, true)).toEqual([]);

    expect(countWrong(ITEMS, merged)).toBe(1);
    expect(sheetRows(ITEMS, merged, true)).toEqual([{ key: 'b1::2', index: 1 }]);
  });

  it('只看错题筛出的行 index 仍为原始下标（原始题号 = index + 1）', () => {
    const merged: Record<QKey, SessionAnswer> = {
      'b1::4': ans('C', false),
      'b1::5': ans('D', false),
    };
    const rows = sheetRows(ITEMS, merged, true);
    expect(rows.map((r) => r.key)).toEqual(['b1::4', 'b1::5']);
    expect(rows.map((r) => r.index)).toEqual([3, 4]);
    expect(rows.map((r) => r.index + 1)).toEqual([4, 5]);
    expect(rows.length).toBe(countWrong(ITEMS, merged));
  });
});
