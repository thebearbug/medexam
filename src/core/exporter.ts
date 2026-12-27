/**
 * 导出器：题库 → JSON（BankFile）/ CSV（UTF-8 BOM）/ XLSX，字段使用导入模板列名（可往返）。
 */
import * as XLSX from 'xlsx';
import { db } from '../db/db';
import { getQuestions } from '../db/repo';
import type { Bank, BankFile, BankFileQuestion, Question } from '../types/models';
import { dateKey } from './stats';

export const TEMPLATE_BASE_HEADERS: string[] = [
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

/** 按最大选项数生成表头（至少 5 个选项列，最多 8 个） */
export function headersFor(maxOptions: number): string[] {
  const n = Math.max(5, Math.min(8, Math.floor(maxOptions) || 5));
  const optHeaders: string[] = [];
  for (let i = 0; i < n; i++) optHeaders.push(`选项${String.fromCharCode(65 + i)}`);
  return ['题目编号', '题干', '题型', ...optHeaders, '正确答案', '答案解析', '科目', '章节', '难度', '共用材料', '材料编号'];
}

/** 取 Question 的 BankFile 字段（去掉运行时字段） */
export function toBankFileQuestion(q: Question): BankFileQuestion {
  const out: BankFileQuestion = {
    no: q.no,
    type: q.type,
    kind: q.kind,
    stem: q.stem,
    options: q.kind === 'essay' ? [] : q.options ?? [],
    answer: q.kind === 'essay' ? '' : q.answer ?? '',
    chapter: q.chapter ?? [],
  };
  if (q.kind === 'essay' && q.refAnswer) out.refAnswer = q.refAnswer;
  if (q.explanation) out.explanation = q.explanation;
  if (typeof q.difficulty === 'number') out.difficulty = q.difficulty;
  if (q.materialId) out.materialId = q.materialId;
  if (q.materialKind) out.materialKind = q.materialKind;
  if (q.materialText) out.materialText = q.materialText;
  if (q.sharedOptions && q.sharedOptions.length > 0) out.sharedOptions = q.sharedOptions;
  return out;
}

/** 题库 → 模板表格行（表头 + 数据行） */
export function bankToRows(bank: Bank, questions: Question[]): { headers: string[]; rows: string[][] } {
  const sorted = [...questions].sort((a, b) => a.order - b.order);
  let maxOpt = 5;
  for (const q of sorted) {
    if (Array.isArray(q.options) && q.options.length > maxOpt) maxOpt = q.options.length;
  }
  const headers = headersFor(maxOpt);
  const optCount = headers.length - 10;
  const rows: string[][] = sorted.map((q) => {
    const opts: string[] = [];
    for (let i = 0; i < optCount; i++) {
      opts.push(q.kind === 'essay' ? '' : q.options?.[i] ?? '');
    }
    const answerCell = q.kind === 'essay' ? q.refAnswer ?? '' : q.answer ?? '';
    const chapterCell = Array.isArray(q.chapter) ? q.chapter.join(' > ') : '';
    return [
      q.no ?? '',
      q.stem ?? '',
      q.type || '',
      ...opts,
      answerCell,
      q.explanation ?? '',
      q.subject ?? bank.subject ?? '',
      chapterCell,
      typeof q.difficulty === 'number' ? String(q.difficulty) : '',
      q.materialText ?? '',
      q.materialId ?? '',
    ];
  });
  return { headers, rows };
}

function csvEscape(cell: unknown): string {
  const s = String(cell ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** 生成 CSV 文本（带 UTF-8 BOM，CRLF 换行） */
export function toCsvText(headers: string[], rows: string[][]): string {
  const lines = [headers, ...rows].map((r) => r.map(csvEscape).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

function sanitizeFileName(name: string): string {
  return String(name || 'bank')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'bank';
}

export type ExportFormat = 'json' | 'csv' | 'xlsx';

export interface ExportFile {
  filename: string;
  blob: Blob;
  mime: string;
}

/** 把题库转换为 BankFile（JSON 导出内容） */
export async function buildBankFile(bankId: string): Promise<BankFile> {
  const bank = await db.banks.get(bankId);
  if (!bank) throw new Error('题库不存在');
  const qs = await getQuestions(bankId);
  const file: BankFile = {
    format: 'medexam-bank',
    version: 1,
    id: bank.id,
    name: bank.name,
    subject: bank.subject,
    questions: qs.map(toBankFileQuestion),
  };
  if (bank.description) file.description = bank.description;
  if (bank.builtin) file.builtin = true;
  if (bank.chapterOrder && bank.chapterOrder.length > 0) file.chapterOrder = bank.chapterOrder.slice();
  return file;
}

/** 导出题库为指定格式（不修改任何数据） */
export async function exportBank(bankId: string, format: ExportFormat): Promise<ExportFile> {
  const bank = await db.banks.get(bankId);
  if (!bank) throw new Error('题库不存在');
  const base = `${sanitizeFileName(bank.name)}-${dateKey()}`;
  if (format === 'json') {
    const file = await buildBankFile(bankId);
    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    return { filename: `${base}.json`, blob, mime: 'application/json' };
  }
  const qs = await getQuestions(bankId);
  const { headers, rows } = bankToRows(bank, qs);
  if (format === 'csv') {
    const text = toCsvText(headers, rows);
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    return { filename: `${base}.csv`, blob, mime: 'text/csv;charset=utf-8' };
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, '题库');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return {
    filename: `${base}.xlsx`,
    blob,
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

/** 生成导入模板（含 2 行示例：A1 选择题 + 简答题） */
export function buildTemplateRows(): { headers: string[]; rows: string[][] } {
  const headers = headersFor(5);
  const rows: string[][] = [
    [
      'T-001',
      '下列关于高血压诊断标准的说法，正确的是',
      'A1',
      '非同日三次测量收缩压≥140mmHg和/或舒张压≥90mmHg',
      '单次测量血压≥140/90mmHg即可诊断',
      '仅舒张压≥90mmHg方可诊断',
      '血压正常高值为≥160/100mmHg',
      '高血压诊断与测量次数无关',
      'A',
      '正确答案是A。非同日三次诊室血压测量达到阈值方可诊断高血压。',
      '内科学',
      '循环系统疾病/高血压',
      '1',
      '',
      '',
    ],
    [
      'T-002',
      '简述急性左心衰竭的处理原则。',
      '简答题',
      '',
      '',
      '',
      '',
      '',
      '取坐位、双腿下垂；高流量吸氧；快速利尿；使用血管扩张剂与吗啡；必要时正压通气。',
      '按「体位-吸氧-利尿-扩血管-镇静」顺序作答。',
      '内科学',
      '循环系统疾病/心力衰竭',
      '2',
      '',
      '',
    ],
  ];
  return { headers, rows };
}

/** 导出模板文件（xlsx 或 csv） */
export function exportTemplate(format: 'xlsx' | 'csv' = 'xlsx'): ExportFile {
  const { headers, rows } = buildTemplateRows();
  if (format === 'csv') {
    const text = toCsvText(headers, rows);
    return {
      filename: '医考智练-导入模板.csv',
      blob: new Blob([text], { type: 'text/csv;charset=utf-8' }),
      mime: 'text/csv;charset=utf-8',
    };
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, '导入模板');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return {
    filename: '医考智练-导入模板.xlsx',
    blob: new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}
