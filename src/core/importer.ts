/**
 * 导入器：CSV / XLSX / JSON 解析 → 列映射 → 校验 → 入库（单事务）。
 */
import * as XLSX from 'xlsx';
import { db } from '../db/db';
import { recalcBankCache } from '../db/repo';
import type {
  BankFile,
  BankFileQuestion,
  ImportIssue,
  ParsedBank,
  ParsedBankStats,
  Question,
} from '../types/models';
import { BLANK_TYPE_ALIASES, inferKind, normalizeAnswer, normalizeQuestion, normalizeType, toHalfWidth } from './answer';
import { chapterKey, normalizeChapterPath, parseChapter } from './chapters';
import { createBank } from './bankAdmin';
import { chunk, qkey } from './utils';

// ---------------------------------------------------------------------------
// 列映射
// ---------------------------------------------------------------------------

export interface ColumnMap {
  no: number;
  stem: number;
  type: number;
  answer: number;
  refAnswer: number;
  explanation: number;
  subject: number;
  chapter: number;
  difficulty: number;
  materialId: number;
  materialText: number;
  /** 选项列索引数组：数组下标即选项字母（0=A），-1 表示未映射 */
  optionCols: number[];
}

export function emptyColumnMap(): ColumnMap {
  return {
    no: -1,
    stem: -1,
    type: -1,
    answer: -1,
    refAnswer: -1,
    explanation: -1,
    subject: -1,
    chapter: -1,
    difficulty: -1,
    materialId: -1,
    materialText: -1,
    optionCols: [],
  };
}

/** 供导入页映射表 UI 使用的字段列表 */
export const COLUMN_FIELDS: Array<{ key: keyof Omit<ColumnMap, 'optionCols'>; label: string; required?: boolean }> = [
  { key: 'stem', label: '题干', required: true },
  { key: 'no', label: '题目编号' },
  { key: 'type', label: '题型' },
  { key: 'answer', label: '正确答案', required: true },
  { key: 'refAnswer', label: '参考答案' },
  { key: 'explanation', label: '答案解析' },
  { key: 'subject', label: '科目' },
  { key: 'chapter', label: '章节' },
  { key: 'difficulty', label: '难度' },
  { key: 'materialText', label: '共用材料' },
  { key: 'materialId', label: '材料编号' },
];

function normHeader(h: string): string {
  return toHalfWidth(String(h ?? ''))
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[.、:：,，;；()（）\[\]【】]/g, '');
}

/**
 * 根据表头自动推断列映射（不区分大小写/全半角/空白；精确优先，包含兜底）。
 */
export function guessColumnMap(headers: string[]): ColumnMap {
  const map = emptyColumnMap();
  const norm = (headers ?? []).map((h) => normHeader(h));
  const used = new Set<number>();

  const findCol = (aliases: string[]): number => {
    for (let i = 0; i < norm.length; i++) {
      if (used.has(i)) continue;
      if (aliases.includes(norm[i])) return i;
    }
    for (let i = 0; i < norm.length; i++) {
      if (used.has(i)) continue;
      if (norm[i] && aliases.some((a) => a.length >= 2 && norm[i].includes(a))) return i;
    }
    return -1;
  };

  const setCol = (key: keyof Omit<ColumnMap, 'optionCols'>, aliases: string[]): void => {
    const idx = findCol(aliases);
    map[key] = idx;
    if (idx >= 0) used.add(idx);
  };

  // 顺序很重要：先识别更具体的字段（如 材料编号 先于 共用材料；答案解析 先于 答案）
  setCol('no', ['题目编号', '题号', '编号', '序号', 'id', 'no']);
  setCol('type', ['题型', '类型', 'questiontype', 'type']);
  setCol('answer', ['正确答案', '标准答案', '答案', 'answer']);
  setCol('refAnswer', ['参考答案', '答案要点', '解答', 'refanswer']);
  setCol('explanation', ['答案解析', '解析', '解释', 'analysis', '点评', 'explanation']);
  setCol('stem', ['题干', '题目', '问题', 'content', 'stem']);
  setCol('materialId', ['材料编号', '共用材料编号', '材料id', '组号', 'materialid', '材料分组']);
  setCol('materialText', ['共用材料', '共用题干', '材料', '病例', 'materialtext']);
  setCol('chapter', ['章节', '章节路径', '目录', '分类', 'chapter']);
  setCol('subject', ['科目', '学科', 'subject']);
  setCol('difficulty', ['难度', 'level', 'difficulty']);

  // 选项列：选项A..选项H / A..H / Option A..Option H
  const optionIdx = new Map<number, number>();
  norm.forEach((h, i) => {
    if (used.has(i)) return;
    const m = /^(?:选项|option)?([a-h])$/.exec(h);
    if (!m) return;
    const letter = m[1].charCodeAt(0) - 97;
    if (!optionIdx.has(letter)) optionIdx.set(letter, i);
  });
  if (optionIdx.size > 0) {
    const maxLetter = Math.max(...Array.from(optionIdx.keys()));
    const opts: number[] = [];
    for (let i = 0; i <= maxLetter; i++) opts.push(optionIdx.has(i) ? (optionIdx.get(i) as number) : -1);
    map.optionCols = opts;
  }
  return map;
}

// ---------------------------------------------------------------------------
// 解析：CSV / XLSX / JSON
// ---------------------------------------------------------------------------

/** 解析 CSV（支持 BOM、引号字段、引号内逗号/换行、"" 转义、CRLF） */
export function parseCsv(text: string): { headers: string[]; rows: string[][] } {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      records.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  while (records.length > 0 && records[records.length - 1].every((c) => String(c ?? '').trim() === '')) {
    records.pop();
  }
  const headers = (records.shift() ?? []).map((h) => String(h ?? '').trim());
  const rows = records.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  return { headers, rows };
}

/** 解析 XLSX/XLS（首个工作表；首行非空行作为表头） */
export function parseXlsx(buf: ArrayBuffer): { headers: string[]; rows: string[][] } {
  const wb = XLSX.read(new Uint8Array(buf), { type: 'array' });
  const sheetName = wb.SheetNames && wb.SheetNames.length > 0 ? wb.SheetNames[0] : '';
  if (!sheetName) return { headers: [], rows: [] };
  const ws = wb.Sheets[sheetName];
  if (!ws) return { headers: [], rows: [] };
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
  const records: string[][] = [];
  let headers: string[] | null = null;
  for (const rawRow of aoa) {
    const cells = (Array.isArray(rawRow) ? rawRow : []).map((c) => (c == null ? '' : String(c)));
    const nonEmpty = cells.some((c) => c.trim() !== '');
    if (!nonEmpty) continue;
    if (!headers) {
      while (cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop();
      headers = cells.map((c) => c.trim());
    } else {
      records.push(cells);
    }
  }
  return { headers: headers ?? [], rows: records };
}

/** 解析 JSON：支持 BankFile（含 questions 数组）或题目数组 */
export function parseJsonAny(text: string): BankFile | BankFileQuestion[] {
  let data: unknown;
  try {
    data = JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('JSON 解析失败：文件不是合法的 JSON');
  }
  if (Array.isArray(data)) return data as BankFileQuestion[];
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.questions)) {
      const file: BankFile = {
        format: 'medexam-bank',
        version: typeof obj.version === 'number' ? obj.version : 1,
        id: typeof obj.id === 'string' ? obj.id : 'import-json',
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : '导入题库',
        subject: typeof obj.subject === 'string' && obj.subject.trim() ? obj.subject : '自定义',
        questions: obj.questions as BankFileQuestion[],
      };
      if (typeof obj.description === 'string') file.description = obj.description;
      if (Array.isArray(obj.chapterOrder)) {
        file.chapterOrder = obj.chapterOrder.filter((x): x is string => typeof x === 'string');
      }
      return file;
    }
  }
  throw new Error('JSON 格式无法识别：需为题库文件（包含 questions 数组）或题目数组');
}

// ---------------------------------------------------------------------------
// 校验核心（row / JSON 共用）
// ---------------------------------------------------------------------------

function parseDifficultyCell(raw: string): number | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  return n;
}

/**
 * 对单条原始题目做归一化 + 校验。
 * 返回 question（可能包含错误，由调用方决定丢弃）与 issues。
 */
export function buildQuestion(
  raw: BankFileQuestion,
  rowNo: number,
): { question: BankFileQuestion; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  const stem = String(raw.stem ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
  let no = String(raw.no ?? '').trim();
  if (!no) {
    no = `auto-${rowNo}`;
    issues.push({ row: rowNo, level: 'warn', field: 'no', message: '缺少题目编号，已自动生成' });
  }
  const typeRaw = raw.type == null ? '' : String(raw.type).trim();
  const type = normalizeType(typeRaw);
  if (typeRaw && type === '' && !BLANK_TYPE_ALIASES.has(typeRaw)) {
    issues.push({ row: rowNo, level: 'warn', field: 'type', message: `题型「${typeRaw}」无法识别，已归为未分类` });
  }

  let options = Array.isArray(raw.options)
    ? raw.options.map((o) => String(o ?? '').replace(/\r\n?/g, '\n').trim())
    : [];
  while (options.length > 0 && options[options.length - 1] === '') options.pop();

  const answerRaw = raw.answer == null ? '' : String(raw.answer);
  const refRaw = raw.refAnswer == null ? '' : String(raw.refAnswer).trim();
  const kind = raw.kind === 'essay' || raw.kind === 'choice' ? raw.kind : inferKind(type, options, answerRaw);
  const normAnswer = normalizeAnswer(answerRaw);

  if (!stem) {
    issues.push({ row: rowNo, level: 'error', field: 'stem', message: '题干为空' });
  }

  if (kind === 'choice') {
    if (!normAnswer) {
      issues.push({ row: rowNo, level: 'error', field: 'answer', message: '缺少正确答案' });
    } else {
      const letters = normAnswer.split('');
      const outOfRange = letters.some((l) => l.charCodeAt(0) - 65 >= options.length);
      if (outOfRange) {
        issues.push({
          row: rowNo,
          level: 'error',
          field: 'answer',
          message: `正确答案「${normAnswer}」超出选项数量（共 ${options.length} 个选项）`,
        });
      } else {
        const emptyHit = letters.find((l) => {
          const idx = l.charCodeAt(0) - 65;
          return !options[idx] || options[idx].trim() === '';
        });
        if (emptyHit) {
          issues.push({
            row: rowNo,
            level: 'error',
            field: 'answer',
            message: `正确答案「${emptyHit}」对应的选项内容为空`,
          });
        }
      }
    }
    const validOpts = options.filter((o) => o.trim() !== '').length;
    if (validOpts < 2) {
      issues.push({
        row: rowNo,
        level: 'error',
        field: 'options',
        message: `有效选项不足 2 个（当前 ${validOpts} 个）`,
      });
    }
  } else {
    const refText = refRaw || (answerRaw.trim() && normAnswer === '' ? answerRaw.trim() : '');
    if (!refText) {
      issues.push({ row: rowNo, level: 'warn', field: 'refAnswer', message: '简答题缺少参考答案' });
    }
  }

  const chapter = normalizeChapterPath(raw.chapter);
  if (chapter.length === 0) {
    issues.push({ row: rowNo, level: 'warn', field: 'chapter', message: '章节为空，将归入未分类章节' });
  }

  const question: BankFileQuestion = {
    no,
    type,
    kind,
    stem,
    options: kind === 'essay' ? [] : options,
    answer: kind === 'essay' ? '' : normAnswer,
    chapter,
  };
  if (kind === 'essay') {
    const refText = refRaw || (answerRaw.trim() && normAnswer === '' ? answerRaw.trim() : '');
    if (refText) question.refAnswer = refText;
  }
  if (raw.explanation != null && String(raw.explanation).trim() !== '') {
    question.explanation = String(raw.explanation).replace(/\r\n?/g, '\n');
  }
  if (typeof raw.difficulty === 'number' && Number.isFinite(raw.difficulty)) {
    question.difficulty = raw.difficulty;
  }
  const materialId = raw.materialId == null ? '' : String(raw.materialId).trim();
  const materialText = raw.materialText == null ? '' : String(raw.materialText).trim();
  if (materialId && materialText) {
    question.materialId = materialId;
    question.materialText = String(raw.materialText).replace(/\r\n?/g, '\n');
    question.materialKind = raw.materialKind === 'shared' ? 'shared' : 'case';
  }
  if (raw.materialKind === 'shared' && Array.isArray(raw.sharedOptions) && raw.sharedOptions.length > 0) {
    const so = raw.sharedOptions.map((s) => String(s ?? '').trim());
    while (so.length > 0 && so[so.length - 1] === '') so.pop();
    if (so.length > 0) {
      question.sharedOptions = so;
      if (!question.materialKind) question.materialKind = 'shared';
    }
  }
  return { question, issues };
}

function summarize(questions: BankFileQuestion[], issues: ImportIssue[], total: number, errorRows: number): ParsedBankStats {
  const typeCounts: Record<string, number> = {};
  const chapters: string[] = [];
  const seen = new Set<string>();
  for (const q of questions) {
    const t = q.type || '';
    typeCounts[t] = (typeCounts[t] ?? 0) + 1;
    const ck = chapterKey(normalizeChapterPath(q.chapter));
    if (!seen.has(ck)) {
      seen.add(ck);
      chapters.push(ck);
    }
  }
  return { total, valid: questions.length, errorRows, typeCounts, chapters };
}

/** 把表格行（CSV/XLSX）按列映射转为题目 + 校验结果 */
export function rowsToQuestions(
  headers: string[],
  rows: string[][],
  map: ColumnMap,
  _bankId?: string,
): ParsedBank {
  void headers;
  const m: ColumnMap = map ?? emptyColumnMap();
  const questions: BankFileQuestion[] = [];
  const issues: ImportIssue[] = [];
  const seenNo = new Set<string>();
  let errorRows = 0;
  let total = 0;

  rows.forEach((row, idx) => {
    const rowNo = idx + 2; // 表头占第 1 行
    const cells = Array.isArray(row) ? row : [];
    if (!cells.some((c) => String(c ?? '').trim() !== '')) return;
    total++;
    const cell = (col: number): string => (col >= 0 && col < cells.length ? String(cells[col] ?? '') : '');

    const optionCells: string[] = [];
    for (const col of m.optionCols ?? []) {
      optionCells.push(col >= 0 ? cell(col).replace(/\r\n?/g, '\n').trim() : '');
    }
    while (optionCells.length > 0 && optionCells[optionCells.length - 1] === '') optionCells.pop();

    const raw: BankFileQuestion = {
      no: cell(m.no).trim(),
      type: cell(m.type).trim(),
      stem: cell(m.stem).replace(/\r\n?/g, '\n').trim(),
      options: optionCells,
      answer: cell(m.answer).trim(),
      refAnswer: cell(m.refAnswer).trim() || undefined,
      explanation: cell(m.explanation).replace(/\r\n?/g, '\n').trim() || undefined,
      chapter: parseChapter(cell(m.chapter)),
      difficulty: parseDifficultyCell(cell(m.difficulty)),
    };
    const matId = cell(m.materialId).trim();
    const matText = cell(m.materialText).replace(/\r\n?/g, '\n').trim();
    if (matId && matText) {
      raw.materialId = matId;
      raw.materialText = matText;
      raw.materialKind = 'case';
    }

    const { question, issues: rowIssues } = buildQuestion(raw, rowNo);
    const hasError = rowIssues.some((it) => it.level === 'error');
    const dup = seenNo.has(question.no);
    const allIssues = [...rowIssues];
    if (dup) {
      allIssues.push({
        row: rowNo,
        level: 'error',
        field: 'no',
        message: `题目编号「${question.no}」与前面的题目重复`,
      });
    }
    issues.push(...allIssues);
    if (!dup) seenNo.add(question.no);
    if (hasError || dup) {
      errorRows++;
      return;
    }
    questions.push(question);
  });

  return { questions, issues, stats: summarize(questions, issues, total, errorRows) };
}

/** JSON（BankFile 或题目数组）→ ParsedBank */
export function jsonToParsed(input: BankFile | BankFileQuestion[]): ParsedBank {
  const isBank = !Array.isArray(input) && !!input && Array.isArray((input as BankFile).questions);
  const list: BankFileQuestion[] = isBank
    ? (input as BankFile).questions
    : Array.isArray(input)
      ? input
      : [];
  const questions: BankFileQuestion[] = [];
  const issues: ImportIssue[] = [];
  const seenNo = new Set<string>();
  let errorRows = 0;
  list.forEach((item, idx) => {
    const rowNo = idx + 1;
    if (!item || typeof item !== 'object') {
      errorRows++;
      issues.push({ row: rowNo, level: 'error', field: 'row', message: '题目数据不是对象' });
      return;
    }
    const raw: BankFileQuestion = { ...item };
    if (Array.isArray(raw.chapter)) {
      raw.chapter = normalizeChapterPath(raw.chapter);
    } else if (typeof raw.chapter === 'string') {
      raw.chapter = parseChapter(raw.chapter as unknown as string);
    }
    const { question, issues: rowIssues } = buildQuestion(raw, rowNo);
    const hasError = rowIssues.some((it) => it.level === 'error');
    const dup = seenNo.has(question.no);
    const allIssues = [...rowIssues];
    if (dup) {
      allIssues.push({
        row: rowNo,
        level: 'error',
        field: 'no',
        message: `题目编号「${question.no}」重复`,
      });
    }
    issues.push(...allIssues);
    if (!dup) seenNo.add(question.no);
    if (hasError || dup) {
      errorRows++;
      return;
    }
    questions.push(question);
  });
  const parsed: ParsedBank = {
    questions,
    issues,
    stats: summarize(questions, issues, list.length, errorRows),
  };
  if (isBank) {
    const bf = input as BankFile;
    parsed.meta = {
      name: bf.name,
      subject: bf.subject,
      description: bf.description,
      chapterOrder: Array.isArray(bf.chapterOrder) ? bf.chapterOrder : undefined,
    };
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// 入库
// ---------------------------------------------------------------------------

export interface CommitImportOptions {
  target:
    | { kind: 'new'; name: string; subject: string; description?: string }
    | { kind: 'append'; bankId: string };
  /** 题号重复策略：跳过 / 重新编号 */
  dupPolicy: 'skip' | 'renumber';
  /** 是否忽略校验错误（错误行永远不会入库，此字段仅用于记录/兼容） */
  includeWarn?: boolean;
}

export interface CommitImportResult {
  bankId: string;
  added: number;
  skipped: number;
  failed: number;
}

/**
 * 将解析结果写入数据库：
 * - 新建题库或追加到已有题库
 * - 追加时按 `[bankId+no]` 判重：skip 丢弃 / renumber 重编号（`${no}-${k}`）
 * - order 从现有 qcount 递增，不重排已有题目
 * - 写完后重算题库缓存
 */
export async function commitImport(
  parsed: ParsedBank,
  opts: CommitImportOptions,
): Promise<CommitImportResult> {
  const now = Date.now();
  let bankId: string;
  let isNew = false;
  let baseOrder = 0;

  if (opts.target.kind === 'new') {
    const name = String(opts.target.name || parsed.meta?.name || '导入题库').trim() || '导入题库';
    const subject = String(opts.target.subject || parsed.meta?.subject || '自定义').trim() || '自定义';
    const bank = await createBank({
      name,
      subject,
      description: opts.target.description ?? parsed.meta?.description,
      builtin: false,
    });
    bankId = bank.id;
    isNew = true;
    if (parsed.meta?.chapterOrder && parsed.meta.chapterOrder.length > 0) {
      await db.banks.update(bankId, { chapterOrder: parsed.meta.chapterOrder.slice() });
    }
  } else {
    bankId = opts.target.bankId;
    const bank = await db.banks.get(bankId);
    if (!bank) throw new Error('目标题库不存在');
    baseOrder = bank.qcount || 0;
  }

  const usedKeys = new Set<string>();
  if (!isNew) {
    const existing = await db.questions.where('bankId').equals(bankId).primaryKeys();
    for (const k of existing) usedKeys.add(String(k));
  }

  const toPut: Question[] = [];
  let skipped = 0;
  let order = baseOrder;
  for (const raw of parsed.questions) {
    let no = String(raw.no || '').trim() || `auto-${order + 1}`;
    let key = qkey(bankId, no);
    if (usedKeys.has(key)) {
      if (opts.dupPolicy === 'renumber') {
        let k = 2;
        let candidate = `${no}-${k}`;
        while (usedKeys.has(qkey(bankId, candidate))) {
          k++;
          candidate = `${no}-${k}`;
        }
        no = candidate;
        key = qkey(bankId, no);
      } else {
        skipped++;
        continue;
      }
    }
    usedKeys.add(key);
    const q = normalizeQuestion({ ...raw, no }, bankId, order);
    toPut.push(q);
    order++;
  }

  if (toPut.length > 0) {
    await db.transaction('rw', db.questions, db.banks, async () => {
      for (const part of chunk(toPut, 500)) {
        await db.questions.bulkPut(part);
      }
    });
  }
  await recalcBankCache(bankId);
  return {
    bankId,
    added: toPut.length,
    skipped,
    failed: parsed.stats?.errorRows ?? 0,
  };
}
