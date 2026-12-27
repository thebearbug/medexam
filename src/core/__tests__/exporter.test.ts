import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_BASE_HEADERS,
  bankToRows,
  buildTemplateRows,
  headersFor,
  toBankFileQuestion,
  toCsvText,
} from '../exporter';
import { guessColumnMap, parseCsv, rowsToQuestions } from '../importer';
import { normalizeQuestion } from '../answer';
import type { Bank, BankFileQuestion, Question } from '../../types/models';

const bank: Bank = {
  id: 'bk',
  name: '测试题库',
  subject: '内科学',
  createdAt: 1,
  updatedAt: 1,
  qcount: 3,
  typeCounts: {},
  chapterOrder: [],
  chapterCounts: {},
};

const rawList: BankFileQuestion[] = [
  {
    no: 'R1',
    type: 'A1',
    stem: '题干,含逗号',
    options: ['选项甲', '选项"乙"', '选项\n丙', '丁'],
    answer: 'B',
    explanation: '解析一',
    chapter: ['第一篇', '第一章'],
  },
  {
    no: 'R2',
    type: 'X型题',
    stem: '多选题 <> 题干',
    options: ['甲', '乙', '丙', '丁'],
    answer: 'ABD',
    explanation: '解析二',
    chapter: ['第一篇', '第二章'],
  },
  {
    no: 'R3',
    type: '简答题',
    stem: '简述 xxx 的要点',
    answer: '',
    refAnswer: '参考答案：\n1. 第一条\n2. 第二条',
    chapter: ['第二篇'],
  },
];

const questions: Question[] = rawList.map((r, i) => normalizeQuestion(r, 'bk', i));

describe('headersFor / TEMPLATE_BASE_HEADERS', () => {
  it('至少 5 个选项列，最多 8 个；默认与模板表头一致', () => {
    expect(headersFor(5)).toEqual(TEMPLATE_BASE_HEADERS);
    expect(headersFor(0)).toEqual(TEMPLATE_BASE_HEADERS);
    expect(headersFor(6).length).toBe(TEMPLATE_BASE_HEADERS.length + 1);
    expect(headersFor(6)).toContain('选项F');
    expect(headersFor(99).length).toBe(18);
    expect(headersFor(6).indexOf('正确答案')).toBe(9);
  });
});

describe('toBankFileQuestion', () => {
  it('选择题保留 options/answer；简答题 answer 为空、保留 refAnswer', () => {
    const choice = toBankFileQuestion(questions[0]);
    expect(choice.options?.length).toBe(4);
    expect(choice.answer).toBe('B');
    expect(choice.refAnswer).toBeUndefined();

    const essay = toBankFileQuestion(questions[2]);
    expect(essay.kind).toBe('essay');
    expect(essay.options).toEqual([]);
    expect(essay.answer).toBe('');
    expect(essay.refAnswer).toBe('参考答案：\n1. 第一条\n2. 第二条');
  });
});

describe('bankToRows', () => {
  it('按 order 输出，简答题参考答案写入「正确答案」列，章节以 > 连接', () => {
    const { headers, rows } = bankToRows(bank, questions);
    expect(headers).toEqual(headersFor(5));
    expect(rows.length).toBe(3);
    expect(rows.map((r) => r[0])).toEqual(['R1', 'R2', 'R3']);
    expect(rows[0][2]).toBe('A1');
    expect(rows[0][3]).toBe('选项甲');
    expect(rows[0][8]).toBe('B');
    expect(rows[0][11]).toBe('第一篇 > 第一章');
    expect(rows[1][2]).toBe('X');
    expect(rows[1][8]).toBe('ABD');
    expect(rows[2][2]).toBe('J');
    expect(rows[2][8]).toBe('参考答案：\n1. 第一条\n2. 第二条');
    expect(rows[2][3]).toBe('');
  });

  it('选项超过 5 个时表头自动扩展', () => {
    const six: Question = normalizeQuestion(
      {
        no: 'S1',
        type: 'A1',
        stem: '六选项题',
        options: ['A1', 'B1', 'C1', 'D1', 'E1', 'F1'],
        answer: 'F',
        chapter: [],
      },
      'bk',
      0,
    );
    const { headers, rows } = bankToRows(bank, [six]);
    expect(headers).toContain('选项F');
    expect(rows[0][headers.indexOf('选项F')]).toBe('F1');
    expect(rows[0][headers.indexOf('正确答案')]).toBe('F');
  });
});

describe('toCsvText', () => {
  it('带 BOM、CRLF，并正确转义逗号/引号/换行', () => {
    const text = toCsvText(['a', 'b'], [['x,y', 'he said "hi"']]);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1)).toBe('a,b\r\n"x,y","he said ""hi"""');
    expect(text).toContain('\r\n');
  });
});

describe('导出 → 导入 往返', () => {
  it('bankToRows → toCsvText → parseCsv → rowsToQuestions 题数与题干一致', () => {
    const { headers, rows } = bankToRows(bank, questions);
    const text = toCsvText(headers, rows);
    const table = parseCsv(text);
    expect(table.headers).toEqual(headers);
    expect(table.rows.length).toBe(questions.length);

    const map = guessColumnMap(table.headers);
    const parsed = rowsToQuestions(table.headers, table.rows, map);
    expect(parsed.stats.valid).toBe(questions.length);
    expect(parsed.stats.errorRows).toBe(0);
    expect(parsed.questions.map((q) => q.stem)).toEqual(rawList.map((r) => r.stem));

    const multi = parsed.questions.find((q) => q.no === 'R2');
    expect(multi?.answer).toBe('ABD');
    expect(multi?.type).toBe('X');
    expect(multi?.chapter).toEqual(['第一篇', '第二章']);

    const essay = parsed.questions.find((q) => q.no === 'R3');
    expect(essay?.kind).toBe('essay');
    expect(essay?.refAnswer).toBe('参考答案：\n1. 第一条\n2. 第二条');

    const withNewline = parsed.questions.find((q) => q.no === 'R1');
    expect(withNewline?.options?.[2]).toBe('选项\n丙');
    expect(withNewline?.options?.[1]).toBe('选项"乙"');
    expect(withNewline?.explanation).toBe('解析一');
  });
});

describe('buildTemplateRows', () => {
  it('2 行示例：A1 选择题 + 简答题，表头与模板一致', () => {
    const { headers, rows } = buildTemplateRows();
    expect(headers).toEqual(headersFor(5));
    expect(rows.length).toBe(2);
    expect(rows[0][2]).toBe('A1');
    expect(rows[0][8]).toBe('A');
    expect(rows[1][2]).toBe('简答题');
    expect(rows[1][8].length).toBeGreaterThan(0);
    // 模板本身可被导入器解析为 2 道有效题
    const map = guessColumnMap(headers);
    const parsed = rowsToQuestions(headers, rows, map);
    expect(parsed.stats.valid).toBe(2);
  });
});
