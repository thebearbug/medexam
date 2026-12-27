import { describe, expect, it } from 'vitest';
import {
  UNCLASSIFIED_CHAPTER_LABEL,
  detectBankTypeMode,
  groupByChapter,
  shuffle,
  sortScopeQuestions,
  sortWithinChapter,
} from '../sorter';
import type { Question } from '../../types/models';

function mk(order: number, type: Question['type'], patch: Partial<Question> = {}): Question {
  return {
    key: `s::${order}`,
    bankId: 's',
    order,
    no: String(order),
    type,
    kind: 'choice',
    stem: `题${order}`,
    options: ['甲', '乙', '丙', '丁'],
    answer: 'A',
    chapter: [],
    ...patch,
  };
}

describe('detectBankTypeMode', () => {
  it('全部有题型 → full；全部无题型 → none；混合 → partial', () => {
    expect(detectBankTypeMode([mk(0, 'A1'), mk(1, 'A2')])).toBe('full');
    expect(detectBankTypeMode([mk(0, ''), mk(1, '')])).toBe('none');
    expect(detectBankTypeMode([mk(0, 'A1'), mk(1, '')])).toBe('partial');
    expect(detectBankTypeMode([])).toBe('none');
  });
});

describe('sortWithinChapter', () => {
  it('组内全无题型时保持 order 升序，不推测题型', () => {
    const input = [mk(2, ''), mk(0, ''), mk(1, '')];
    expect(sortWithinChapter(input).map((x) => x.order)).toEqual([0, 1, 2]);
  });

  it('有题型块按 (题型序, order) 排序，未分类块排末尾', () => {
    const input = [mk(0, 'A2'), mk(1, ''), mk(2, 'A1'), mk(3, 'A1')];
    expect(sortWithinChapter(input).map((x) => x.order)).toEqual([2, 3, 0, 1]);
  });

  it('同 materialId 的相邻题组成块：块 rank 取成员最小，块内保持 order 升序', () => {
    const input = [
      mk(0, 'A2', { materialId: 'm1' }),
      mk(1, 'A1', { materialId: 'm1' }),
      mk(2, 'A1'),
    ];
    const out = sortWithinChapter(input);
    // 块 [0,1] rank 提升为 A1（0）→ 与单题 2 同为 A1，按块内最小 order 0 在前
    expect(out.map((x) => x.order)).toEqual([0, 1, 2]);
    expect(out[0].materialId).toBe('m1');
    expect(out[1].materialId).toBe('m1');
  });

  it('不同 materialId 的题不会被合并', () => {
    const input = [
      mk(0, 'A2', { materialId: 'm1' }),
      mk(1, 'A1', { materialId: 'm2' }),
    ];
    expect(sortWithinChapter(input).map((x) => x.order)).toEqual([1, 0]);
  });

  it('输出不丢题、不重复', () => {
    const input = [mk(0, 'X'), mk(1, 'A1'), mk(2, ''), mk(3, 'B'), mk(4, 'A1')];
    const out = sortWithinChapter(input);
    expect(out.length).toBe(input.length);
    expect(new Set(out.map((x) => x.key)).size).toBe(input.length);
  });
});

describe('groupByChapter', () => {
  it('chapterOrder 优先、其余按首次出现、未分类最后；组内按 order 升序', () => {
    const qs = [
      mk(0, 'A1', { chapter: ['C1'] }),
      mk(1, 'A1', { chapter: ['C2'] }),
      mk(2, 'A1', { chapter: ['C1'] }),
      mk(3, 'A1', { chapter: [] }),
      mk(4, 'A1', { chapter: ['C3'] }),
    ];
    const groups = groupByChapter(qs, ['C2']);
    expect(groups.map((g) => g.key)).toEqual(['C2', 'C1', 'C3', UNCLASSIFIED_CHAPTER_LABEL]);
    expect(groups[1].items.map((x) => x.order)).toEqual([0, 2]);
    expect(groups[0].items.map((x) => x.order)).toEqual([1]);
  });

  it('chapterOrder 写父节点时其子孙章节继承该顺序位', () => {
    const qs = [
      mk(0, 'A1', { chapter: ['B', 'x'] }),
      mk(1, 'A1', { chapter: ['A', 'y'] }),
    ];
    const groups = groupByChapter(qs, ['A']);
    expect(groups.map((g) => g.key)).toEqual(['A / y', 'B / x']);
  });

  it('空列表返回空数组', () => {
    expect(groupByChapter([])).toEqual([]);
  });
});

describe('sortScopeQuestions', () => {
  it('按章节顺序逐组排序拼接：同章节题目连续、题数不变', () => {
    const qs = [
      mk(0, 'A2', { chapter: ['第二章'] }),
      mk(1, '', { chapter: ['第一章'] }),
      mk(2, 'A1', { chapter: ['第二章'] }),
      mk(3, '', { chapter: ['第一章'] }),
      mk(4, 'A1', { chapter: ['第二章'] }),
    ];
    const out = sortScopeQuestions(qs, ['第一章', '第二章']);
    expect(out.length).toBe(qs.length);
    expect(new Set(out.map((x) => x.key)).size).toBe(qs.length);
    // 章节连续：第一章（全无题型，保持 order）在前，第二章（A1 在 A2 前）在后
    expect(out.map((x) => x.order)).toEqual([1, 3, 2, 4, 0]);
  });
});

describe('shuffle', () => {
  it('不修改输入数组，结果元素互为同一集合', () => {
    const input = [mk(0, ''), mk(1, ''), mk(2, ''), mk(3, '')];
    const snapshot = input.map((x) => x.key);
    const out = shuffle(input, () => 0.3);
    expect(input.map((x) => x.key)).toEqual(snapshot);
    expect(out.map((x) => x.key).slice().sort()).toEqual(snapshot.slice().sort());
  });

  it('同一 rng 序列结果确定', () => {
    const input = [1, 2, 3, 4, 5, 6, 7];
    const run = (): number[] => {
      let i = 0;
      const seq = [0.1, 0.9, 0.4, 0.6, 0.2, 0.8];
      return shuffle(input, () => seq[i++ % seq.length]);
    };
    expect(run()).toEqual(run());
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('空数组与单元素安全', () => {
    expect(shuffle([])).toEqual([]);
    expect(shuffle([1])).toEqual([1]);
  });
});
