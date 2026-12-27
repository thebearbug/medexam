import { describe, expect, it } from 'vitest';
import {
  UNCLASSIFIED_CHAPTER_LABEL,
  buildChapterTree,
  chapterKey,
  listLeafChapters,
  matchChapter,
  normalizeChapterPath,
  parseChapter,
} from '../chapters';
import type { Question } from '../../types/models';

function mk(order: number, chapter: string[]): Question {
  return {
    key: `b::${order}`,
    bankId: 'b',
    order,
    no: String(order),
    type: '',
    kind: 'choice',
    stem: `题${order}`,
    options: ['甲', '乙'],
    answer: 'A',
    chapter,
  };
}

describe('parseChapter / normalizeChapterPath', () => {
  it('支持 / > >> \\ 与两侧带空格的连字符', () => {
    expect(parseChapter('呼吸系统疾病/支气管哮喘')).toEqual(['呼吸系统疾病', '支气管哮喘']);
    expect(parseChapter('A > B >> C')).toEqual(['A', 'B', 'C']);
    expect(parseChapter('A - B')).toEqual(['A', 'B']);
    expect(parseChapter('A\\B')).toEqual(['A', 'B']);
    expect(parseChapter('  第一篇 ／ 第一章  ')).toEqual(['第一篇', '第一章']);
  });

  it('不切分无空格的连字符（如 第1-3节）', () => {
    expect(parseChapter('第1-3节')).toEqual(['第1-3节']);
  });

  it('空值与空白返回空数组', () => {
    expect(parseChapter('')).toEqual([]);
    expect(parseChapter('   ')).toEqual([]);
    expect(parseChapter(undefined)).toEqual([]);
    expect(parseChapter(null)).toEqual([]);
  });

  it('normalizeChapterPath 会拆分数组元素中的分隔符并去空白', () => {
    expect(normalizeChapterPath(['A/B', ' C ', ''])).toEqual(['A', 'B', 'C']);
    expect(normalizeChapterPath('X/Y')).toEqual(['X', 'Y']);
    expect(normalizeChapterPath(undefined)).toEqual([]);
  });
});

describe('chapterKey / matchChapter', () => {
  it('chapterKey：空路径归为「未分类章节」', () => {
    expect(chapterKey(['A', 'B'])).toBe('A / B');
    expect(chapterKey([])).toBe(UNCLASSIFIED_CHAPTER_LABEL);
    expect(chapterKey(undefined)).toBe(UNCLASSIFIED_CHAPTER_LABEL);
  });

  it('命中自身与全部子节点，不误伤同前缀兄弟节点', () => {
    const q = mk(0, ['A', 'B', 'C']);
    expect(matchChapter(q, ['A'])).toBe(true);
    expect(matchChapter(q, ['A / B'])).toBe(true);
    expect(matchChapter(q, ['A / B / C'])).toBe(true);
    expect(matchChapter(q, ['A / B / D'])).toBe(false);
    expect(matchChapter(q, ['A / BC'])).toBe(false);
    expect(matchChapter(q, [])).toBe(true);
    expect(matchChapter(q, undefined)).toBe(true);
  });

  it('未分类章节可被其 key 命中', () => {
    const q = mk(0, []);
    expect(matchChapter(q, [UNCLASSIFIED_CHAPTER_LABEL])).toBe(true);
    expect(matchChapter(q, ['A'])).toBe(false);
  });
});

const questions: Question[] = [
  mk(0, ['二篇', '章2']),
  mk(1, ['一篇', '章1', '节1']),
  mk(2, ['一篇', '章1', '节2']),
  mk(3, []),
  mk(4, ['一篇', '章1', '节1']),
];

describe('buildChapterTree', () => {
  it('按 chapterOrder 排列叶子，未分类始终最后', () => {
    const tree = buildChapterTree(questions, ['一篇 / 章1 / 节2', '一篇 / 章1 / 节1', '二篇 / 章2']);
    expect(tree.map((n) => n.name)).toEqual(['一篇', '二篇', UNCLASSIFIED_CHAPTER_LABEL]);
    const first = tree[0];
    expect(first.count).toBe(3);
    expect(first.children.map((n) => n.name)).toEqual(['章1']);
    const zhang = first.children[0];
    expect(zhang.count).toBe(3);
    expect(zhang.children.map((n) => n.name)).toEqual(['节2', '节1']);
    expect(zhang.children[0].count).toBe(1);
    expect(zhang.children[1].count).toBe(2);
    expect(zhang.children[1].directCount).toBe(2);
    const last = tree[2];
    expect(last.path).toEqual([]);
    expect(last.count).toBe(1);
  });

  it('未给出 chapterOrder 时按首次出现（order 升序）追加', () => {
    const tree = buildChapterTree(questions);
    expect(tree.map((n) => n.name)).toEqual(['二篇', '一篇', UNCLASSIFIED_CHAPTER_LABEL]);
  });

  it('空题目返回空数组', () => {
    expect(buildChapterTree([])).toEqual([]);
  });
});

describe('listLeafChapters', () => {
  it('按题目 order 首次出现顺序返回叶子 key', () => {
    expect(listLeafChapters(questions)).toEqual([
      '二篇 / 章2',
      '一篇 / 章1 / 节1',
      '一篇 / 章1 / 节2',
      UNCLASSIFIED_CHAPTER_LABEL,
    ]);
  });
});
