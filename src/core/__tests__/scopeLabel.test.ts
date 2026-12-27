import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALL_CHAPTERS_LABEL,
  MAX_SCOPE_CHARS,
  chaptersLabel,
  normalizeChapterKeys,
  scopeLabel,
  typesLabel,
} from '../scopeLabel';
import type { ScopeFilter } from '../../types/models';

describe('chaptersLabel（最近记录 / 继续练习的章节文案）', () => {
  it('undefined / 空数组 → 全部章节；hasChapters=false', () => {
    expect(chaptersLabel(undefined)).toBe(ALL_CHAPTERS_LABEL);
    expect(chaptersLabel(null)).toBe(ALL_CHAPTERS_LABEL);
    expect(chaptersLabel([])).toBe(ALL_CHAPTERS_LABEL);
    expect(scopeLabel(undefined).hasChapters).toBe(false);
  });

  it('单个章节 → 完整路径原样', () => {
    expect(chaptersLabel(['神经外科疾病 / 颅脑损伤'])).toBe('神经外科疾病 / 颅脑损伤');
    expect(scopeLabel({ chapters: ['神经外科疾病 / 颅脑损伤'] }).hasChapters).toBe(true);
  });

  it('两个章节 → key1、key2（无「等 N」后缀）', () => {
    expect(chaptersLabel(['A / B', 'C / D'])).toBe('A / B、C / D');
  });

  it('三个章节 → key1、key2 等 3 个章节（N = 总章节数）', () => {
    expect(chaptersLabel(['A', 'B', 'C'])).toBe('A、B 等 3 个章节');
    expect(chaptersLabel(['A', 'B', 'C', 'D', 'E'])).toBe('A、B 等 5 个章节');
  });

  it('祖先吸收：同时选中 A 与 A / B 时只显示 A', () => {
    expect(chaptersLabel(['A', 'A / B', 'C'])).toBe('A、C');
    expect(normalizeChapterKeys(['A', 'A / B'])).toEqual(['A']);
    expect(normalizeChapterKeys(['A / B / C', 'A', 'A / B'])).toEqual(['A']);
  });

  it('去重 / 去空 / 去非字符串', () => {
    expect(chaptersLabel(['A', 'A', '', '   '])).toBe('A');
    expect(normalizeChapterKeys(['  A  ', 'A'])).toEqual(['A']);
    expect(normalizeChapterKeys([undefined as unknown as string, 'B'])).toEqual(['B']);
  });

  it('未分类章节（单段）原样展示，无「等 N」后缀', () => {
    expect(chaptersLabel(['未分类章节'])).toBe('未分类章节');
    expect(normalizeChapterKeys(['未分类章节'])).toEqual(['未分类章节']);
  });

  it('字符预算：第 1 条超长仍完整展示（不切断路径）', () => {
    const long = `神经外科疾病 / 颅脑损伤 / ${'手术治疗与并发症处理及康复方案长期随访观察评估'}`;
    expect(long.length).toBeGreaterThan(MAX_SCOPE_CHARS);
    expect(chaptersLabel([long])).toBe(long);
    expect(chaptersLabel([long, '颅脑损伤'])).toBe(`${long} 等 2 个章节`);
  });

  it('字符预算：两条合计超 32 字符 → 只展示第 1 条 + 等 N 个章节', () => {
    const a = '第一章的完整路径名称以及子章节名称';
    const b = '第二章的完整路径名称以及子章节名称';
    expect(`${a}、${b}`.length).toBeGreaterThan(MAX_SCOPE_CHARS);
    expect(chaptersLabel([a, b])).toBe(`${a} 等 2 个章节`);
    // 反向输入（顺序无关，仍按排序取前两条预算）
    expect(chaptersLabel([b, a])).toBe(chaptersLabel([a, b]));
  });

  it('确定性：打乱输入顺序得到相同结果', () => {
    const keys = ['C / D', 'A / B', 'B / C'];
    const ordered = chaptersLabel(keys);
    expect(ordered).toBe('A / B、B / C 等 3 个章节');
    expect(chaptersLabel(['B / C', 'C / D', 'A / B'])).toBe(ordered);
    expect(chaptersLabel([...keys].reverse())).toBe(ordered);
  });
});

describe('typesLabel（题型文案）', () => {
  it('空 / 未设置 → 全部题型', () => {
    expect(typesLabel(undefined)).toBe('全部题型');
    expect(typesLabel([])).toBe('全部题型');
  });

  it('空字符串（未分类）→ 未分类', () => {
    expect(typesLabel([''])).toBe('未分类');
  });

  it('两项 → TYPE_LABEL 映射拼接', () => {
    expect(typesLabel(['A1', 'A2'])).toBe('A1型题、A2型题');
  });

  it('三项 → 前两项 + 等 3 项', () => {
    expect(typesLabel(['A1', 'A2', 'X'])).toBe('A1型题、A2型题 等 3 项');
  });
});

describe('scopeLabel（组合文案）', () => {
  it('章节 + 题型 → chaptersText · typesText', () => {
    expect(scopeLabel({ chapters: ['A / B'], types: ['A1'] }).text).toBe('A / B · A1型题');
    expect(scopeLabel({ chapters: ['A / B'], types: ['A1'] }).hasTypes).toBe(true);
  });

  it('无章节无题型（{} / null / undefined）→ 只有 全部章节，不抛错', () => {
    const l = scopeLabel({});
    expect(l.text).toBe('全部章节');
    expect(l.chaptersText).toBe('全部章节');
    expect(l.typesText).toBe('全部题型');
    expect(l.hasChapters).toBe(false);
    expect(l.hasTypes).toBe(false);
    expect(scopeLabel(null).text).toBe('全部章节');
    expect(scopeLabel(undefined).text).toBe('全部章节');
  });

  it('只有题型 → 仍以前缀「全部章节」', () => {
    expect(scopeLabel({ types: ['A1'] }).text).toBe('全部章节 · A1型题');
  });

  it('上界与纯度：20 条章节文案不超预算、入参不被修改', () => {
    const filter: ScopeFilter = {
      chapters: Array.from({ length: 20 }, (_, i) => `第${i}章 / 小节${i}`),
      types: ['A1'],
    };
    const snapshot = JSON.stringify(filter);
    const l = scopeLabel(filter);
    expect(l.chaptersText.startsWith('第0章 / 小节0')).toBe(true);
    expect(l.chaptersText).toContain('等 20 个章节');
    expect(l.text.length).toBeLessThanOrEqual(48);
    expect(JSON.stringify(filter)).toBe(snapshot);
  });

  it('模块不依赖 db / repo（纯函数）', () => {
    const src = readFileSync(fileURLToPath(new URL('../scopeLabel.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/from '\.\.\/db/);
    expect(src).not.toMatch(/dexie/);
  });
});
