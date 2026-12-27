import { describe, expect, it } from 'vitest';
import {
  buildItemKeys,
  buildScopeQuestions,
  countScope,
  normalizeFilter,
  scopeSignature,
} from '../scope';
import type { ProgressRow, QKey, Question } from '../../types/models';

function mk(no: string, order: number, chapter: string[], type: Question['type']): Question {
  return {
    key: `b::${no}`,
    bankId: 'b',
    order,
    no,
    type,
    kind: 'choice',
    stem: `题${no}`,
    options: ['甲', '乙', '丙', '丁'],
    answer: 'A',
    chapter,
  };
}

function row(key: QKey, patch: Partial<ProgressRow> = {}): ProgressRow {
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

const all: Question[] = [
  mk('k1', 0, ['A', '1'], 'A1'),
  mk('k2', 1, ['A', '1'], 'A2'),
  mk('k3', 2, ['A', '2'], 'A1'),
  mk('k4', 3, ['B'], ''),
];

const progress = new Map<QKey, ProgressRow>([
  ['b::k1', row('b::k1', { inWrong: true })],
  ['b::k2', row('b::k2', { inWrong: true, mastered: true })],
  ['b::k3', row('b::k3', { favorite: true })],
  ['b::k4', row('b::k4')],
]);

const keysOf = (qs: Question[]): string[] => qs.map((q) => q.key);

describe('normalizeFilter', () => {
  it('去重、排序并清理空值/默认值', () => {
    expect(
      normalizeFilter({
        chapters: ['b', 'a', 'b'],
        types: [],
        includeMastered: false,
        source: undefined,
      }),
    ).toEqual({ chapters: ['a', 'b'] });
    expect(normalizeFilter(null)).toEqual({});
    expect(normalizeFilter(undefined)).toEqual({});
    expect(normalizeFilter({ shuffle: true, source: 'fav' })).toEqual({ shuffle: true, source: 'fav' });
  });
});

describe('buildScopeQuestions / countScope', () => {
  it('章节前缀匹配（命中自身与子节点）', () => {
    expect(keysOf(buildScopeQuestions(all, { chapters: ['A'] }))).toEqual(['b::k1', 'b::k2', 'b::k3']);
    expect(keysOf(buildScopeQuestions(all, { chapters: ['A / 2'] }))).toEqual(['b::k3']);
    expect(keysOf(buildScopeQuestions(all, { chapters: ['A / 1', 'B'] }))).toEqual([
      'b::k1',
      'b::k2',
      'b::k4',
    ]);
  });

  it('题型过滤（含未分类 ""）', () => {
    expect(keysOf(buildScopeQuestions(all, { types: ['A1'] }))).toEqual(['b::k1', 'b::k3']);
    expect(keysOf(buildScopeQuestions(all, { types: [''] }))).toEqual(['b::k4']);
    expect(keysOf(buildScopeQuestions(all, { types: ['A2', ''] }))).toEqual(['b::k2', 'b::k4']);
  });

  it('章节 + 题型组合过滤', () => {
    expect(keysOf(buildScopeQuestions(all, { chapters: ['A'], types: ['A1'] }, progress))).toEqual([
      'b::k1',
      'b::k3',
    ]);
  });

  it('source=wrong 默认不含已掌握；includeMastered 时包含', () => {
    expect(keysOf(buildScopeQuestions(all, { source: 'wrong' }, progress))).toEqual(['b::k1']);
    expect(
      keysOf(buildScopeQuestions(all, { source: 'wrong', includeMastered: true }, progress)),
    ).toEqual(['b::k1', 'b::k2']);
  });

  it('source=fav 仅收藏题；无 progress 时无结果', () => {
    expect(keysOf(buildScopeQuestions(all, { source: 'fav' }, progress))).toEqual(['b::k3']);
    expect(keysOf(buildScopeQuestions(all, { source: 'wrong' }))).toEqual([]);
  });

  it('空 filter 返回全部（保持输入顺序）', () => {
    expect(keysOf(buildScopeQuestions(all, {}))).toEqual(['b::k1', 'b::k2', 'b::k3', 'b::k4']);
    expect(countScope(all, undefined)).toBe(4);
    expect(countScope(all, { chapters: ['A'], types: ['A1'] })).toBe(2);
  });
});

describe('buildItemKeys', () => {
  it('顺序模式：按章节（含 chapterOrder）与组内题型排序', () => {
    expect(buildItemKeys(all, {}, 'seq')).toEqual(['b::k1', 'b::k2', 'b::k3', 'b::k4']);
    expect(buildItemKeys(all, {}, 'seq', { chapterOrder: ['B', 'A / 2'] })).toEqual([
      'b::k4',
      'b::k3',
      'b::k1',
      'b::k2',
    ]);
    expect(buildItemKeys(all, { chapters: ['A'] }, 'seq')).toEqual(['b::k1', 'b::k2', 'b::k3']);
  });

  it('随机模式：题量不变、题集相同', () => {
    const keys = buildItemKeys(all, {}, 'random', { rng: () => 0 });
    expect(keys.slice().sort()).toEqual(['b::k1', 'b::k2', 'b::k3', 'b::k4']);
  });

  it('filter.shuffle=true 时顺序模式也会打乱', () => {
    const a = buildItemKeys(all, { shuffle: true }, 'seq', { rng: () => 0 });
    const b = buildItemKeys(all, {}, 'seq');
    expect(a.slice().sort()).toEqual(b.slice().sort());
  });

  it('错题/收藏模式按 progress 过滤', () => {
    expect(buildItemKeys(all, { source: 'wrong' }, 'wrong', { progressByKey: progress })).toEqual([
      'b::k1',
    ]);
    expect(
      buildItemKeys(all, { source: 'wrong', includeMastered: true }, 'wrong', {
        progressByKey: progress,
      }),
    ).toEqual(['b::k1', 'b::k2']);
    expect(buildItemKeys(all, { source: 'fav' }, 'fav', { progressByKey: progress })).toEqual([
      'b::k3',
    ]);
  });

  it('模拟考模式：按权重抽题，权重为 0 的题型不抽', () => {
    const keys = buildItemKeys(all, {}, 'exam', {
      exam: { count: 2, durationSec: 60, typeRatios: { A1: 1, A2: 0, '': 0 } },
    });
    expect(keys.slice().sort()).toEqual(['b::k1', 'b::k3']);
  });
});

describe('scopeSignature', () => {
  it('filter 数组顺序不同 → 签名相同；G 内模式共用签名；题库/考试配置/source 不同 → 签名不同', () => {
    const a = scopeSignature('b', 'seq', { chapters: ['x', 'y'], types: ['A1', 'A2'] });
    const b = scopeSignature('b', 'seq', { chapters: ['y', 'x'], types: ['A2', 'A1'] });
    expect(a).toBe(b);
    // v1.4 共享组 G：同一范围下 seq 与 random 共用同一签名
    expect(a).toBe(scopeSignature('b', 'random', { chapters: ['x', 'y'], types: ['A1', 'A2'] }));
    expect(a).not.toBe(scopeSignature('b2', 'seq', { chapters: ['x', 'y'], types: ['A1', 'A2'] }));
    // wrong 独立（含 source 走原算法）
    expect(a).not.toBe(
      scopeSignature('b', 'wrong', { source: 'wrong', chapters: ['x', 'y'], types: ['A1', 'A2'] }),
    );

    const e1 = scopeSignature('b', 'exam', {}, { count: 10, durationSec: 600 });
    const e2 = scopeSignature('b', 'exam', {}, { count: 20, durationSec: 600 });
    const e3 = scopeSignature('b', 'exam', {}, { count: 10, durationSec: 600 });
    expect(e1).toBe(e3);
    expect(e1).not.toBe(e2);
  });
});

describe('v1.1 模式：recite（背题）/ quick（快刷）沿用 seq 顺序', () => {
  it('buildItemKeys 对 recite / quick 与 seq 逐项相等', () => {
    const seq = buildItemKeys(all, {}, 'seq');
    expect(buildItemKeys(all, {}, 'recite')).toEqual(seq);
    expect(buildItemKeys(all, {}, 'quick')).toEqual(seq);
  });

  it('叠加章节 / 题型过滤后仍与 seq 逐项相等', () => {
    const seqCh = buildItemKeys(all, { chapters: ['A'] }, 'seq');
    expect(buildItemKeys(all, { chapters: ['A'] }, 'recite')).toEqual(seqCh);
    expect(buildItemKeys(all, { chapters: ['A'] }, 'quick')).toEqual(seqCh);

    const seqChType = buildItemKeys(all, { chapters: ['A'], types: ['A1'] }, 'seq');
    expect(buildItemKeys(all, { chapters: ['A'], types: ['A1'] }, 'recite')).toEqual(seqChType);
    expect(buildItemKeys(all, { chapters: ['A'], types: ['A1'] }, 'quick')).toEqual(seqChType);
  });

  it('v1.4 scopeSignature：G 组 6 模式共享签名；wrong/fav/exam 独立', () => {
    const seq = scopeSignature('b', 'seq', {});
    const recite = scopeSignature('b', 'recite', {});
    const quick = scopeSignature('b', 'quick', {});
    // 共享组内 6 个模式同 filter → 全等
    expect(recite).toBe(seq);
    expect(quick).toBe(seq);
    expect(scopeSignature('b', 'random', {})).toBe(seq);
    expect(scopeSignature('b', 'chapter', {})).toBe(seq);
    expect(scopeSignature('b', 'type', {})).toBe(seq);

    // 范围不同 → 不同 key
    expect(scopeSignature('b', 'quick', { chapters: ['x'] })).not.toBe(
      scopeSignature('b', 'quick', { chapters: ['y'] }),
    );
    // wrong 独立（签名仍含 mode/source/shuffle）
    expect(seq).not.toBe(scopeSignature('b', 'wrong', { source: 'wrong' }));
    expect(scopeSignature('b', 'wrong', { source: 'wrong' })).not.toBe(
      scopeSignature('b', 'wrong', { source: 'wrong', shuffle: true }),
    );
    // 混合会话（mode 已是 G 但 filter 带 source）不参与共享
    expect(scopeSignature('b', 'quick', { source: 'wrong' })).not.toBe(seq);
  });
});
