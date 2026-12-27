import { describe, expect, it } from 'vitest';
import {
  buildQuestion,
  guessColumnMap,
  jsonToParsed,
  parseCsv,
  parseJsonAny,
  rowsToQuestions,
} from '../importer';
import type { BankFileQuestion } from '../../types/models';

describe('parseCsv', () => {
  it('支持 BOM、引号字段（逗号/换行/转义引号）与 CRLF', () => {
    const csv =
      '\uFEFF题目编号,题干,选项A\r\n' +
      '1,"题干,含逗号",甲\r\n' +
      '2,"多行\n题干","乙 ""引号"""\r\n' +
      ',,\r\n';
    const t = parseCsv(csv);
    expect(t.headers).toEqual(['题目编号', '题干', '选项A']);
    expect(t.rows.length).toBe(2);
    expect(t.rows[0]).toEqual(['1', '题干,含逗号', '甲']);
    expect(t.rows[1][1]).toBe('多行\n题干');
    expect(t.rows[1][2]).toBe('乙 "引号"');
  });

  it('空文本返回空表头与空行', () => {
    const t = parseCsv('');
    expect(t.headers).toEqual([]);
    expect(t.rows).toEqual([]);
  });
});

describe('guessColumnMap', () => {
  const headers = [
    '题目编号',
    '题干',
    '题型',
    '选项A',
    '选项B',
    '选项C',
    '选项D',
    '选项E',
    '正确答案',
    '答案解析',
    '科目',
    '章节',
    '难度',
    '共用材料',
    '材料编号',
  ];

  it('按模板表头推断全部字段', () => {
    const map = guessColumnMap(headers);
    expect(map.no).toBe(0);
    expect(map.stem).toBe(1);
    expect(map.type).toBe(2);
    expect(map.optionCols).toEqual([3, 4, 5, 6, 7]);
    expect(map.answer).toBe(8);
    expect(map.refAnswer).toBe(-1);
    expect(map.explanation).toBe(9);
    expect(map.subject).toBe(10);
    expect(map.chapter).toBe(11);
    expect(map.difficulty).toBe(12);
    expect(map.materialText).toBe(13);
    expect(map.materialId).toBe(14);
  });

  it('无表头时全部未映射', () => {
    const map = guessColumnMap([]);
    expect(map.stem).toBe(-1);
    expect(map.optionCols).toEqual([]);
  });
});

describe('buildQuestion', () => {
  const base = { no: 'Q1', type: 'A1', stem: '题干', options: ['甲', '乙', '丙', '丁'], answer: 'A' };

  it('合法选择题无问题', () => {
    const { question, issues } = buildQuestion({ ...base, chapter: ['第一章'] }, 2);
    expect(issues).toEqual([]);
    expect(question.no).toBe('Q1');
    expect(question.kind).toBe('choice');
    expect(question.answer).toBe('A');
  });

  it('题干为空 → error', () => {
    const { issues } = buildQuestion({ ...base, stem: '  ', chapter: ['第一章'] }, 3);
    expect(issues.some((it) => it.level === 'error' && it.field === 'stem' && it.message === '题干为空')).toBe(
      true,
    );
  });

  it('缺正确答案 → error', () => {
    const { issues } = buildQuestion({ ...base, answer: '', chapter: ['第一章'] }, 4);
    expect(issues.some((it) => it.level === 'error' && it.field === 'answer' && it.message === '缺少正确答案')).toBe(
      true,
    );
  });

  it('答案越界 → error', () => {
    const { issues } = buildQuestion(
      { ...base, options: ['甲', '乙'], answer: 'C', chapter: ['第一章'] },
      5,
    );
    expect(issues.some((it) => it.level === 'error' && it.field === 'answer' && it.message.includes('超出'))).toBe(
      true,
    );
  });

  it('有效选项不足 2 个 → error', () => {
    const { issues } = buildQuestion(
      { ...base, options: ['甲', '', ''], answer: 'A', chapter: ['第一章'] },
      6,
    );
    expect(issues.some((it) => it.level === 'error' && it.field === 'options')).toBe(true);
  });

  it('多选题答案保留升序字母', () => {
    const { question, issues } = buildQuestion(
      { ...base, type: 'X型题', answer: 'ba', chapter: ['第一章'] },
      7,
    );
    expect(issues).toEqual([]);
    expect(question.type).toBe('X');
    expect(question.answer).toBe('AB');
  });

  it('简答题缺参考答案仅告警', () => {
    const { question, issues } = buildQuestion(
      { no: 'E1', type: '简答题', stem: '简述', options: [], answer: '', chapter: ['第一章'] },
      8,
    );
    expect(question.kind).toBe('essay');
    expect(issues.some((it) => it.level === 'warn' && it.field === 'refAnswer')).toBe(true);
    expect(issues.some((it) => it.level === 'error')).toBe(false);
  });

  it('缺编号自动生成并告警；未知题型归为未分类并告警', () => {
    const { question, issues } = buildQuestion(
      { no: '', type: '神秘题型', stem: '题干', options: ['甲', '乙'], answer: 'A', chapter: ['第一章'] },
      9,
    );
    expect(question.no).toBe('auto-9');
    expect(question.type ?? '').toBe('');
    expect(issues.some((it) => it.level === 'warn' && it.field === 'no')).toBe(true);
    expect(issues.some((it) => it.level === 'warn' && it.field === 'type')).toBe(true);
  });
});

describe('rowsToQuestions', () => {
  const headers = [
    '题目编号',
    '题干',
    '题型',
    '选项A',
    '选项B',
    '选项C',
    '选项D',
    '正确答案',
    '参考答案',
    '答案解析',
    '章节',
  ];
  const map = guessColumnMap(headers);

  it('统计/问题清单/错误行剔除', () => {
    const rows: string[][] = [
      ['1', '题干一', 'A1', '甲', '乙', '丙', '丁', 'B', '', '解析', '第一章'],
      ['2', '', 'A1', '甲', '乙', '丙', '丁', 'A', '', '', '第一章'],
      ['3', '题干三', 'A1', '甲', '乙', '丙', '丁', '', '', '', '第一章'],
      ['4', '题干四', 'X型题', '甲', '乙', '', '', 'AB', '', '', ''],
      ['5', '简答题五', '简答题', '', '', '', '', '', '参考答案五', '', '第二章'],
      ['', '', '', '', '', '', '', '', '', '', ''],
    ];
    const parsed = rowsToQuestions(headers, rows, map);
    expect(parsed.stats.total).toBe(5);
    expect(parsed.stats.valid).toBe(3);
    expect(parsed.stats.errorRows).toBe(2);
    expect(parsed.questions.map((q) => q.no)).toEqual(['1', '4', '5']);

    const stemErr = parsed.issues.find((it) => it.level === 'error' && it.field === 'stem');
    expect(stemErr?.row).toBe(3);
    expect(stemErr?.message).toBe('题干为空');
    const answerErr = parsed.issues.find((it) => it.level === 'error' && it.field === 'answer');
    expect(answerErr?.row).toBe(4);
    expect(answerErr?.message).toBe('缺少正确答案');

    expect(parsed.stats.typeCounts).toEqual({ A1: 1, X: 1, J: 1 });
    expect(parsed.stats.chapters).toEqual(['第一章', '未分类章节', '第二章']);
    const essay = parsed.questions.find((q) => q.no === '5');
    expect(essay?.kind).toBe('essay');
    expect(essay?.refAnswer).toBe('参考答案五');
  });

  it('重复编号 → 错误行（跳过后面那条）', () => {
    const okRow = ['1', '题干', 'A1', '甲', '乙', '丙', '丁', 'A', '', '', '第一章'];
    const parsed = rowsToQuestions(headers, [okRow, [...okRow]], map);
    expect(parsed.stats.valid).toBe(1);
    expect(parsed.stats.errorRows).toBe(1);
    expect(
      parsed.issues.some((it) => it.level === 'error' && it.row === 3 && it.message.includes('重复')),
    ).toBe(true);
  });
});

describe('parseJsonAny / jsonToParsed', () => {
  const rawQ: BankFileQuestion = {
    no: '1',
    type: 'A1',
    stem: '题干',
    options: ['甲', '乙'],
    answer: 'A',
    chapter: ['第一章'],
  };

  it('识别题库文件与题目数组', () => {
    const bank = parseJsonAny(
      JSON.stringify({
        format: 'medexam-bank',
        version: 1,
        id: 'x',
        name: 'X库',
        subject: '科目',
        questions: [rawQ],
      }),
    );
    expect(Array.isArray(bank)).toBe(false);
    if (!Array.isArray(bank)) {
      expect(bank.name).toBe('X库');
      expect(bank.questions.length).toBe(1);
    }
    const arr = parseJsonAny(JSON.stringify([rawQ]));
    expect(Array.isArray(arr)).toBe(true);
  });

  it('非法 JSON / 无法识别结构抛出中文错误', () => {
    expect(() => parseJsonAny('{bad')).toThrowError(/JSON/);
    expect(() => parseJsonAny(JSON.stringify({ foo: 1 }))).toThrowError(/无法识别/);
  });

  it('jsonToParsed：保留 meta，统计有效题与错误行', () => {
    const parsed = jsonToParsed({
      format: 'medexam-bank',
      version: 1,
      id: 'x',
      name: 'JSON库',
      subject: '科目',
      questions: [
        rawQ,
        { ...rawQ, no: '2', stem: '' },
        { ...rawQ, no: '1' },
      ],
    });
    expect(parsed.meta?.name).toBe('JSON库');
    expect(parsed.stats.valid).toBe(1);
    expect(parsed.stats.errorRows).toBe(2);
    expect(parsed.stats.total).toBe(3);
    expect(parsed.issues.some((it) => it.level === 'error' && it.row === 2)).toBe(true);
    expect(parsed.issues.some((it) => it.level === 'error' && it.row === 3 && it.message.includes('重复'))).toBe(
      true,
    );
  });

  it('数组输入 jsonToParsed 无 meta', () => {
    const parsed = jsonToParsed([rawQ]);
    expect(parsed.meta).toBeUndefined();
    expect(parsed.stats.valid).toBe(1);
  });
});
