import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ancestorKeysOf, ancestorKeysOfMany, centeredScrollTop, pickFocusKey } from '../chapterFocus';
import type { CenteredScrollInput } from '../chapterFocus';

describe('ancestorKeysOf（逐级祖先前缀，不含自身）', () => {
  it("三级路径 → ['A', 'A / B']", () => {
    expect(ancestorKeysOf('A / B / C')).toEqual(['A', 'A / B']);
    expect(ancestorKeysOf('A / B / C / D')).toEqual(['A', 'A / B', 'A / B / C']);
  });

  it('单段 / 空串 / 空白 → 无祖先', () => {
    expect(ancestorKeysOf('A')).toEqual([]);
    expect(ancestorKeysOf('')).toEqual([]);
    expect(ancestorKeysOf('   ')).toEqual([]);
  });

  it('未分类章节（单段）→ 无祖先', () => {
    expect(ancestorKeysOf('未分类章节')).toEqual([]);
  });

  it('段间多余空白容错', () => {
    expect(ancestorKeysOf('A  /  B')).toEqual(['A']);
    expect(ancestorKeysOf('A /  B / C')).toEqual(['A', 'A / B']);
  });

  it('null / undefined 入参安全', () => {
    expect(ancestorKeysOf(undefined as unknown as string)).toEqual([]);
    expect(ancestorKeysOf(null as unknown as string)).toEqual([]);
  });
});

describe('ancestorKeysOfMany（祖先并集，保序去重）', () => {
  it('同祖先去重', () => {
    expect(ancestorKeysOfMany(['A / B', 'A / C'])).toEqual(['A']);
    expect(ancestorKeysOfMany(['A / B / C', 'A / B / D'])).toEqual(['A', 'A / B']);
  });

  it('不同祖先保持输入顺序', () => {
    expect(ancestorKeysOfMany(['A / B', 'D / E'])).toEqual(['A', 'D']);
    expect(ancestorKeysOfMany(['D / E', 'A / B'])).toEqual(['D', 'A']);
  });

  it('空 / null / 含空串 → 空数组', () => {
    expect(ancestorKeysOfMany([])).toEqual([]);
    expect(ancestorKeysOfMany(null)).toEqual([]);
    expect(ancestorKeysOfMany(undefined)).toEqual([]);
    expect(ancestorKeysOfMany(['', '未分类章节'])).toEqual([]);
  });
});

describe('pickFocusKey（定位目标）', () => {
  it('取第一个非空 key（已 trim）', () => {
    expect(pickFocusKey(['', ' A', 'B'])).toBe('A');
    expect(pickFocusKey(['A / B'])).toBe('A / B');
  });

  it('空 / 全空 / null → 空串', () => {
    expect(pickFocusKey([])).toBe('');
    expect(pickFocusKey(['', '   '])).toBe('');
    expect(pickFocusKey(null)).toBe('');
    expect(pickFocusKey(undefined)).toBe('');
  });
});

describe('centeredScrollTop（居中滚动数值）', () => {
  const base: CenteredScrollInput = {
    scrollTop: 0,
    containerTop: 0,
    containerHeight: 400,
    elTop: 200,
    elHeight: 48,
    scrollHeight: 2000,
    clientHeight: 400,
  };

  it('目标在容器下方 200px → scrollTop 增加 200-(400-48)/2 = 24', () => {
    expect(centeredScrollTop(base)).toBe(24);
  });

  it('目标已在中央 → 变化为 0（容差 ≤ 1）', () => {
    const centered = { ...base, scrollTop: 100, elTop: 176 };
    expect(Math.abs(centeredScrollTop(centered) - 100)).toBeLessThanOrEqual(1);
  });

  it('结果 clamp 到 0..(scrollHeight-clientHeight)', () => {
    // 目标在容器上方 → 向上滚但不小于 0
    expect(centeredScrollTop({ ...base, scrollTop: 10, elTop: -500 })).toBe(0);
    // 目标极靠下 → 不超过最大滚动量
    expect(centeredScrollTop({ ...base, scrollTop: 0, elTop: 5000 })).toBe(1600);
  });

  it('容器不可滚（scrollHeight <= clientHeight）→ 返回原 scrollTop（不滚动）', () => {
    expect(centeredScrollTop({ ...base, scrollHeight: 400, clientHeight: 400, elTop: 300 })).toBe(0);
    expect(centeredScrollTop({ ...base, scrollTop: 7, scrollHeight: 300, clientHeight: 400 })).toBe(7);
  });

  it('非法量测（NaN）→ 返回原 scrollTop，不产生 NaN', () => {
    const r = centeredScrollTop({ ...base, scrollTop: 5, elTop: Number.NaN });
    expect(r).toBe(5);
    expect(Number.isFinite(r)).toBe(true);
  });

  it('入参对象未被修改', () => {
    const input = { ...base };
    const snap = JSON.stringify(input);
    centeredScrollTop(input);
    expect(JSON.stringify(input)).toBe(snap);
  });
});

describe('纯函数约定', () => {
  it('模块不依赖 db / repo / DOM', () => {
    const src = readFileSync(fileURLToPath(new URL('../chapterFocus.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/from '\.\.\/db/);
    expect(src).not.toMatch(/dexie/);
    expect(src).not.toMatch(/document\./);
  });
});
