import { describe, expect, it } from 'vitest';
import {
  inferKind,
  isCorrect,
  isMultiAnswer,
  normalizeAnswer,
  normalizeQuestion,
  normalizeType,
  optionLabel,
  splitOptions,
  toHalfWidth,
} from '../answer';

describe('normalizeType', () => {
  it('常见别名归一', () => {
    expect(normalizeType('A1型题')).toBe('A1');
    expect(normalizeType('a2')).toBe('A2');
    expect(normalizeType('A3型选择题')).toBe('A3');
    expect(normalizeType('B1')).toBe('B');
    expect(normalizeType('B型题')).toBe('B');
    expect(normalizeType('C型题')).toBe('B');
    expect(normalizeType('多选题')).toBe('X');
    expect(normalizeType('X型题')).toBe('X');
    expect(normalizeType('简答题')).toBe('J');
    expect(normalizeType('大题')).toBe('J');
    expect(normalizeType('名词解释')).toBe('J');
  });

  it('「单选题」等表示未分类', () => {
    expect(normalizeType('单选题')).toBe('');
    expect(normalizeType('')).toBe('');
    expect(normalizeType(null)).toBe('');
    expect(normalizeType('未分类')).toBe('');
  });

  it('无法识别时返回空串', () => {
    expect(normalizeType('奇怪题型XYZ')).toBe('');
  });

  it('全角与空白容错', () => {
    expect(normalizeType(' Ａ１型题 ')).toBe('A1');
    expect(normalizeType('A 2 型 题')).toBe('A2');
  });
});

describe('normalizeAnswer / isCorrect', () => {
  it('字母去重升序大写', () => {
    expect(normalizeAnswer('d,a')).toBe('AD');
    expect(normalizeAnswer('a b')).toBe('AB');
    expect(normalizeAnswer('A,A,B')).toBe('AB');
    expect(normalizeAnswer('ＡＢ')).toBe('AB');
    expect(normalizeAnswer('')).toBe('');
    expect(normalizeAnswer(null)).toBe('');
    expect(normalizeAnswer('123')).toBe('');
  });

  it('多选必须完全一致（顺序无关）', () => {
    expect(isCorrect('BA', 'AB')).toBe(true);
    expect(isCorrect('A', 'AB')).toBe(false);
    expect(isCorrect('ABC', 'AB')).toBe(false);
    expect(isCorrect('a', 'A')).toBe(true);
  });

  it('空答案永不算对', () => {
    expect(isCorrect('', '')).toBe(false);
    expect(isCorrect('A', '')).toBe(false);
    expect(isCorrect('', 'A')).toBe(false);
  });

  it('isMultiAnswer：仅正确答案字母数 > 1 时为多选', () => {
    expect(isMultiAnswer('ABD')).toBe(true);
    expect(isMultiAnswer('A')).toBe(false);
    expect(isMultiAnswer('')).toBe(false);
  });
});

describe('inferKind', () => {
  it('J 型题为简答', () => {
    expect(inferKind('J', ['甲', '乙'], 'A')).toBe('essay');
    expect(inferKind('简答题', [], '')).toBe('essay');
  });

  it('无选项且答案无字母 → 简答；否则选择', () => {
    expect(inferKind('', [], '')).toBe('essay');
    expect(inferKind('', [], '参考答案文本')).toBe('essay');
    expect(inferKind('', ['甲', '乙'], 'A')).toBe('choice');
    expect(inferKind('A1', undefined, 'B')).toBe('choice');
  });
});

describe('normalizeQuestion', () => {
  it('选择题：主键 / 题型 / 选项 / 答案 / 章节归一', () => {
    const q = normalizeQuestion(
      {
        no: '001',
        type: 'A1型题',
        stem: '题干\r\n第二行',
        options: [' 选项1 ', '选项2', ''],
        answer: 'b',
        explanation: '解析文本',
        chapter: ['第一篇/第一章', ' 呼吸 '],
      },
      'bank-x',
      3,
    );
    expect(q.key).toBe('bank-x::001');
    expect(q.bankId).toBe('bank-x');
    expect(q.order).toBe(3);
    expect(q.no).toBe('001');
    expect(q.type).toBe('A1');
    expect(q.kind).toBe('choice');
    expect(q.options).toEqual(['选项1', '选项2']);
    expect(q.answer).toBe('B');
    expect(q.stem).toBe('题干\n第二行');
    expect(q.chapter).toEqual(['第一篇', '第一章', '呼吸']);
    expect(q.explanation).toBe('解析文本');
    expect(q.refAnswer).toBeUndefined();
  });

  it('简答题：options=[]、answer=""、保留 refAnswer', () => {
    const q = normalizeQuestion(
      {
        no: 'e1',
        type: '简答题',
        options: ['甲', '乙'],
        answer: '',
        refAnswer: '参考答案文本',
        stem: '论述题题干',
        chapter: [],
      },
      'b',
      0,
    );
    expect(q.kind).toBe('essay');
    expect(q.options).toEqual([]);
    expect(q.answer).toBe('');
    expect(q.type).toBe('J');
    expect(q.refAnswer).toBe('参考答案文本');
    expect(q.chapter).toEqual([]);
  });

  it('简答题的参考答案放在 answer 列时也能保留', () => {
    const q = normalizeQuestion(
      { no: 'e2', type: '', options: [], answer: '这是参考答案文本', stem: 'x', chapter: [] },
      'b',
      1,
    );
    expect(q.kind).toBe('essay');
    expect(q.answer).toBe('');
    expect(q.refAnswer).toBe('这是参考答案文本');
  });

  it('缺 no 时自动生成 auto-<order+1>', () => {
    const q = normalizeQuestion({ no: '', type: 'J', refAnswer: 'r', stem: 'x' }, 'b', 4);
    expect(q.no).toBe('auto-5');
    expect(q.key).toBe('b::auto-5');
  });

  it('保留材料字段与共用选项', () => {
    const q = normalizeQuestion(
      {
        no: 'm1',
        type: 'B',
        stem: 's',
        options: ['甲', '乙'],
        sharedOptions: ['甲', '乙', ''],
        answer: 'A',
        materialId: 'g1',
        materialKind: 'shared',
        materialText: '材料内容',
      },
      'b',
      0,
    );
    expect(q.materialId).toBe('g1');
    expect(q.materialKind).toBe('shared');
    expect(q.materialText).toBe('材料内容');
    expect(q.sharedOptions).toEqual(['甲', '乙']);
    expect(q.type).toBe('B');
  });
});

describe('工具函数', () => {
  it('toHalfWidth 全角转半角', () => {
    expect(toHalfWidth('ＡＢＣ１２３')).toBe('ABC123');
    expect(toHalfWidth('a\u3000b')).toBe('a b');
  });

  it('optionLabel / splitOptions', () => {
    expect(optionLabel(0)).toBe('A');
    expect(optionLabel(5)).toBe('F');
    expect(splitOptions('A. 甲\nB、乙\nC) 丙')).toEqual(['甲', '乙', '丙']);
    expect(splitOptions('')).toEqual([]);
  });
});
