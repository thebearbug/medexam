import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scopeTypeCounts, typeRank, typeScopeOptions } from '../typeScope';
import type { Question, QType } from '../../types/models';

/** 构造一条题目（仅需 type / chapter 参与本模块计算） */
function mk(order: number, type: string, chapter: string[]): Question {
  return {
    key: `b1::${order + 1}`,
    bankId: 'b1',
    order,
    no: String(order + 1),
    type: type as QType,
    kind: 'choice',
    stem: `stem ${order}`,
    options: ['A', 'B'],
    answer: 'A',
    chapter,
  };
}

/** 6 题：总论 3（A1,A1,X）+ 总论/呼吸 2（A1,未分类）+ 循环 1（B） */
const QS: Question[] = [
  mk(0, 'A1', ['总论']),
  mk(1, 'A1', ['总论']),
  mk(2, 'X', ['总论']),
  mk(3, 'A1', ['总论', '呼吸']),
  mk(4, '', ['总论', '呼吸']),
  mk(5, 'B', ['循环']),
];
const BANK_COUNTS: Record<string, number> = { A1: 3, X: 1, B: 1, '': 1 };

const countOf = (
  options: Array<{ type: string; count: number }>,
  type: string,
): number | undefined => options.find((o) => o.type === type)?.count;

describe('typeScope：题型弹层的章节域计数', () => {
  it('1. chapters 未传 / [] → 整库口径（scoped=false，total=题目数）', () => {
    for (const ch of [undefined, null, [] as string[]]) {
      const r = typeScopeOptions(QS, ch as string[] | undefined, BANK_COUNTS);
      expect(r.scoped).toBe(false);
      expect(r.total).toBe(QS.length);
      expect(countOf(r.options, 'A1')).toBe(3);
      expect(countOf(r.options, 'X')).toBe(1);
      expect(countOf(r.options, 'B')).toBe(1);
      expect(countOf(r.options, '')).toBe(1);
    }
  });

  it('2. 选顶层章节 key（含子章节）→ 只统计 matchChapter 命中的题', () => {
    const r = typeScopeOptions(QS, ['总论'], BANK_COUNTS);
    expect(r.scoped).toBe(true);
    expect(r.total).toBe(5);
    expect(countOf(r.options, 'A1')).toBe(3);
    expect(countOf(r.options, 'X')).toBe(1);
    expect(countOf(r.options, '')).toBe(1);
  });

  it('3. 父 + 子章节同时传入 → 并集计数、同一题只算一次', () => {
    const r = typeScopeOptions(QS, ['总论', '总论 / 呼吸'], BANK_COUNTS);
    expect(r.total).toBe(5);
    expect(countOf(r.options, 'A1')).toBe(3);
    expect(countOf(r.options, '')).toBe(1);
  });

  it('4. 章节内某题型 0 题 → 该项保留且 count === 0（列表来自整库非零题型）', () => {
    const r = typeScopeOptions(QS, ['总论'], BANK_COUNTS);
    const b = r.options.find((o) => o.type === 'B');
    expect(b).toEqual({ type: 'B', count: 0 });
  });

  it('5. bankTypeCounts 与 questions 不一致 → 展示用整库非零键，count 用范围内实数', () => {
    const r = typeScopeOptions(QS, ['总论'], { A1: 99, X: 0, B: 5 });
    expect(countOf(r.options, 'A1')).toBe(3); // 不是 99
    expect(countOf(r.options, 'B')).toBe(0); // 不是 5
    expect(countOf(r.options, 'X')).toBe(1); // 整库计数为 0 但范围内 > 0 → 兜底加入
    expect(r.total).toBe(5);
  });

  it('6. bankTypeCounts 缺失 / null → 题型行从 questions 推导，不抛错', () => {
    for (const base of [undefined, null]) {
      const r = typeScopeOptions(QS, ['循环'], base as Record<string, number> | undefined);
      expect(r.total).toBe(1);
      expect(countOf(r.options, 'B')).toBe(1);
      expect(r.options.map((o) => o.type).sort()).toEqual(['', 'A1', 'B', 'X'].sort());
    }
  });

  it('7. 排序：TYPE_ORDER 顺序 → 未分类 "" 最后 → 未知码 99', () => {
    const r = typeScopeOptions(QS, [], { ZZ: 2, A2: 1, '': 1, A1: 2 });
    expect(r.options.map((o) => o.type)).toEqual(['A1', 'A2', 'B', 'X', '', 'ZZ']);
    expect(typeRank('A1')).toBe(0);
    expect(typeRank('')).toBe(7);
    expect(typeRank('ZZ')).toBe(99);
    expect(typeRank('不存在的码')).toBe(99);
  });

  it('8. 空 questions → total=0；有 bankTypeCounts 时 options 全为 0', () => {
    const r = typeScopeOptions([], [], BANK_COUNTS);
    expect(r.total).toBe(0);
    expect(r.options.length).toBe(4);
    expect(r.options.every((o) => o.count === 0)).toBe(true);
    const r2 = typeScopeOptions([], ['总论'], BANK_COUNTS);
    expect(r2.total).toBe(0);
    expect(r2.scoped).toBe(true);
    expect(r2.options.every((o) => o.count === 0)).toBe(true);
  });

  it('9. 不存在的章节 key → total=0、options 全 0（列表不变），不抛错', () => {
    const r = typeScopeOptions(QS, ['根本不存在的章节'], BANK_COUNTS);
    expect(r.total).toBe(0);
    expect(r.scoped).toBe(true);
    expect(r.options.map((o) => o.type)).toEqual(['A1', 'B', 'X', '']);
    expect(r.options.every((o) => o.count === 0)).toBe(true);
  });

  it('10. 纯度：入参调用前后不变，且模块不 import db', () => {
    const qs = JSON.stringify(QS);
    const chs = ['总论'];
    const counts = { ...BANK_COUNTS };
    typeScopeOptions(QS, chs, counts);
    scopeTypeCounts(QS, chs);
    expect(JSON.stringify(QS)).toBe(qs);
    expect(JSON.stringify(chs)).toBe(JSON.stringify(['总论']));
    expect(JSON.stringify(counts)).toBe(JSON.stringify(BANK_COUNTS));

    const src = readFileSync(fileURLToPath(new URL('../typeScope.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/from\s+['"][^'"]*db[^'"]*['"]/);
  });

  it('11. scopeTypeCounts 直接调用：scoped / 计数为正整数 / 求和 = total / 未分类进 counts[""]', () => {
    const c = scopeTypeCounts(QS, ['总论']);
    expect(c.scoped).toBe(true);
    expect(c.total).toBe(5);
    const vals = Object.values(c.counts);
    expect(vals.every((n) => Number.isInteger(n) && n > 0)).toBe(true);
    expect(vals.reduce((s, n) => s + n, 0)).toBe(c.total);
    expect(c.counts['']).toBe(1);
    // chapters 空 → scoped=false 且 total 为整库
    const all = scopeTypeCounts(QS, []);
    expect(all.scoped).toBe(false);
    expect(all.total).toBe(QS.length);
  });

  it('12. 交叉恒等：Σ options.count === scopeTypeCounts(...).total（验收 60）', () => {
    for (const ch of [undefined, [] as string[], ['总论'], ['总论', '循环'], ['不存在']]) {
      const c = scopeTypeCounts(QS, ch as string[] | undefined);
      const r = typeScopeOptions(QS, ch as string[] | undefined, BANK_COUNTS);
      const sum = r.options.reduce((s, o) => s + o.count, 0);
      expect(sum).toBe(c.total);
      expect(r.total).toBe(c.total);
      expect(r.options.length).toBeGreaterThanOrEqual(Object.keys(c.counts).length);
    }
  });
});
