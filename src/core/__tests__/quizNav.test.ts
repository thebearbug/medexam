import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SWIPE_MIN_DX,
  SWIPE_RATIO,
  SWIPE_SUPPRESS_MS,
  nextInList,
  nextTarget,
  prevInList,
  prevTarget,
  resolveSwipe,
} from '../quizNav';
import type { QKey } from '../../types/models';

const ITEMS5: QKey[] = ['b1::1', 'b1::2', 'b1::3', 'b1::4', 'b1::5'];

describe('resolveSwipe（滑动切题方向）', () => {
  it('1. 左滑 → next', () => {
    expect(resolveSwipe(-80, 10)).toBe('next');
  });

  it('2. 右滑 → prev', () => {
    expect(resolveSwipe(80, -10)).toBe('prev');
  });

  it('3. 未达 60px 阈值 → none', () => {
    expect(resolveSwipe(-59, 0)).toBe('none');
    expect(resolveSwipe(59, 0)).toBe('none');
  });

  it('4. 阈值边界：|dx| === 60 → 生效', () => {
    expect(resolveSwipe(-60, 0)).toBe('next');
    expect(resolveSwipe(60, 0)).toBe('prev');
  });

  it('5. 比值边界：|dx| === 1.5|dy| → 生效', () => {
    expect(resolveSwipe(-90, 60)).toBe('next');
  });

  it('6. 过于竖直（|dx| < 1.5|dy|）→ none', () => {
    expect(resolveSwipe(-90, 61)).toBe('none');
  });

  it('7. 纯垂直滚动 → none', () => {
    expect(resolveSwipe(0, -200)).toBe('none');
    expect(resolveSwipe(0, 200)).toBe('none');
  });

  it('8. 非法数值不抛错 → none', () => {
    expect(resolveSwipe(NaN, 0)).toBe('none');
    expect(resolveSwipe(Infinity, 0)).toBe('none');
    expect(resolveSwipe(0, 0)).toBe('none');
  });

  it('9. 自定义 opts 生效且不修改常量', () => {
    expect(resolveSwipe(-40, 10, { minDx: 30, ratio: 1 })).toBe('next');
    expect(resolveSwipe(-40, 10)).toBe('none');
    expect(SWIPE_MIN_DX).toBe(60);
    expect(SWIPE_RATIO).toBe(1.5);
  });
});

describe('nextInList / prevInList（升序下标集合前后查找）', () => {
  it('10. nextInList([2,4], 0/1/2)', () => {
    expect(nextInList([2, 4], 0)).toBe(2);
    expect(nextInList([2, 4], 1)).toBe(2);
    expect(nextInList([2, 4], 2)).toBe(4);
  });

  it('11. nextInList 末尾 / 空集 / from=-1', () => {
    expect(nextInList([2, 4], 4)).toBe(-1);
    expect(nextInList([], 0)).toBe(-1);
    expect(nextInList([2, 4], -1)).toBe(2);
  });

  it('12. prevInList([2,4], 4/2/5)', () => {
    expect(prevInList([2, 4], 4)).toBe(2);
    expect(prevInList([2, 4], 2)).toBe(-1);
    expect(prevInList([2, 4], 5)).toBe(4);
  });

  it('13. prevInList 空集 / 最小值之前', () => {
    expect(prevInList([], 3)).toBe(-1);
    expect(prevInList([2, 4], 0)).toBe(-1);
  });
});

describe('nextTarget / prevTarget（统一导航目标）', () => {
  it('14. onlyWrong=false 的下一题 = from + 1（末位 -1）', () => {
    expect(nextTarget(ITEMS5, [], 1, false)).toBe(2);
    expect(nextTarget(ITEMS5, [], 4, false)).toBe(-1);
  });

  it('15. onlyWrong=false 的上一题 = from - 1（首位 -1）', () => {
    expect(prevTarget(ITEMS5, [], 2, false)).toBe(1);
    expect(prevTarget(ITEMS5, [], 0, false)).toBe(-1);
  });

  it('16. onlyWrong=true 的下一题走错题集合', () => {
    expect(nextTarget(ITEMS5, [2, 4], 0, true)).toBe(2);
    expect(nextTarget(ITEMS5, [2, 4], 2, true)).toBe(4);
    expect(nextTarget(ITEMS5, [2, 4], 4, true)).toBe(-1);
  });

  it('17. onlyWrong=true 的上一题走错题集合', () => {
    expect(prevTarget(ITEMS5, [2, 4], 4, true)).toBe(2);
    expect(prevTarget(ITEMS5, [2, 4], 2, true)).toBe(-1);
    expect(prevTarget(ITEMS5, [2, 4], 0, true)).toBe(-1);
  });

  it('18. 空 items 两种模式都 -1；wrongIdx 未被修改；模块不 import db', () => {
    expect(nextTarget([], [], 0, false)).toBe(-1);
    expect(nextTarget([], [], 0, true)).toBe(-1);
    expect(prevTarget([], [], 0, false)).toBe(-1);
    expect(prevTarget([], [], 0, true)).toBe(-1);

    const wrongIdx = [2, 4];
    nextTarget(ITEMS5, wrongIdx, 0, true);
    prevTarget(ITEMS5, wrongIdx, 4, true);
    nextInList(wrongIdx, 0);
    prevInList(wrongIdx, 4);
    expect(wrongIdx).toEqual([2, 4]);

    const src = readFileSync(fileURLToPath(new URL('../quizNav.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/from\s+['"][^'"]*db[^'"]*['"]/);
  });

  it('19. 阈值常量（改动即红）', () => {
    expect(SWIPE_MIN_DX).toBe(60);
    expect(SWIPE_RATIO).toBe(1.5);
    expect(SWIPE_SUPPRESS_MS).toBe(300);
  });

  it('20. 验收 65/66 的字面用例', () => {
    expect(resolveSwipe(-120, 0)).toBe('next');
    expect(resolveSwipe(-40, 0)).toBe('none');
    expect(resolveSwipe(80, 70)).toBe('none');
    expect(resolveSwipe(-90, 30)).toBe('next');
    expect(resolveSwipe(120, 0)).toBe('prev');
  });
});
