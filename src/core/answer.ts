/**
 * 答案与题型归一化、判分、kind 推断（纯函数）。
 * 导入、落库、答题、统计共用同一套口径。
 */
import type { BankFileQuestion, QType, Question } from '../types/models';
import { normalizeChapterPath } from './chapters';
import { qkey } from './utils';

/** 全角字符转半角、全角空格转普通空格 */
export function toHalfWidth(input: string): string {
  let out = '';
  const s = String(input ?? '');
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code === 0x3000) {
      out += ' ';
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
    } else {
      out += s[i];
    }
  }
  return out;
}

const TYPE_ALIAS: Record<string, QType> = {
  A1: 'A1',
  A1型题: 'A1',
  A1题: 'A1',
  A1型: 'A1',
  A1型选择题: 'A1',
  单选A1: 'A1',
  最佳选择题: 'A1',
  最佳单选题: 'A1',
  A2: 'A2',
  A2型题: 'A2',
  A2题: 'A2',
  A2型: 'A2',
  A2型选择题: 'A2',
  病例题: 'A2',
  A3: 'A3',
  A3型题: 'A3',
  A3题: 'A3',
  A3型: 'A3',
  A3型选择题: 'A3',
  A4: 'A4',
  A4型题: 'A4',
  A4题: 'A4',
  A4型: 'A4',
  A4型选择题: 'A4',
  B: 'B',
  B1: 'B',
  B1型题: 'B',
  B1题: 'B',
  B型题: 'B',
  B型: 'B',
  B型选择题: 'B',
  B1型选择题: 'B',
  配伍题: 'B',
  C型题: 'B',
  C: 'B',
  X: 'X',
  X型题: 'X',
  X型: 'X',
  X型选择题: 'X',
  多选: 'X',
  多选题: 'X',
  多项选择题: 'X',
  多项选择: 'X',
  不定项: 'X',
  不定项选择题: 'X',
  J: 'J',
  J型题: 'J',
  简答: 'J',
  简答题: 'J',
  大题: 'J',
  论述: 'J',
  论述题: 'J',
  问答: 'J',
  问答题: 'J',
  名词解释: 'J',
  主观题: 'J',
  单选题: '',
  单选择题: '',
  单选: '',
  单项选择题: '',
  未分类: '',
  UNCLASSIFIED: '',
};

/** 明确表示「未分类」的原始写法（不产生告警） */
export const BLANK_TYPE_ALIASES: ReadonlySet<string> = new Set([
  '',
  '单选题',
  '单选择题',
  '单选',
  '单项选择题',
  '未分类',
  'UNCLASSIFIED',
]);

/**
 * 题型归一化：把常见别名/全角/大小写/后缀统一为 QType。
 * 无法识别时返回 ''（未分类），调用方可据此产生告警。
 */
export function normalizeType(raw: unknown): QType {
  if (raw == null) return '';
  let s = toHalfWidth(String(raw)).trim().toUpperCase();
  if (!s) return '';
  s = s.replace(/\s+/g, '');
  s = s.replace(/[（）()【】\[\]{}]/g, '');
  if (!s) return '';
  if (Object.prototype.hasOwnProperty.call(TYPE_ALIAS, s)) return TYPE_ALIAS[s];
  const stripped = s.replace(/(型选择题|型题|型|选择题|题)$/, '');
  if (stripped !== s) {
    if (Object.prototype.hasOwnProperty.call(TYPE_ALIAS, stripped)) return TYPE_ALIAS[stripped];
    s = stripped;
  }
  if (/^A[1-4]$/.test(s)) return s as QType;
  if (/^A[1-4]/.test(s)) return s.slice(0, 2) as QType;
  if (/^B\d*$/.test(s) || /^B/.test(s)) return 'B';
  if (/^C\d*$/.test(s) || /^C/.test(s)) return 'B';
  if (/^X\d*$/.test(s) || /^X/.test(s)) return 'X';
  if (/^J\d*$/.test(s) || /^J/.test(s)) return 'J';
  return '';
}

/**
 * 答案归一化：全角转半角 → 大写 → 剔除分隔符/非字母 → 去重 → 字母升序。
 * 例："a,b" → "AB"；"A B" → "AB"；"" → ""。
 */
export function normalizeAnswer(raw: unknown): string {
  if (raw == null) return '';
  const s = toHalfWidth(String(raw)).toUpperCase();
  const letters = s.replace(/[^A-Z]/g, '');
  if (!letters) return '';
  const unique = Array.from(new Set(letters.split('')));
  unique.sort();
  return unique.join('');
}

/** 题型 + 选项 + 答案 → 题目类别 */
export function inferKind(type: string, options: string[] | undefined | null, answer: string | undefined | null): 'choice' | 'essay' {
  if (String(type ?? '').trim() === 'J' || normalizeType(type) === 'J') return 'essay';
  const opts = (options ?? []).map((o) => String(o ?? '').trim()).filter((o) => o !== '');
  const norm = normalizeAnswer(answer);
  if (opts.length === 0 && norm === '') return 'essay';
  return 'choice';
}

/** 判分：选中字母集合必须与正确答案一致；空答案永不算对 */
export function isCorrect(selected: string | undefined | null, answer: string | undefined | null): boolean {
  const a = normalizeAnswer(answer);
  if (!a) return false;
  return normalizeAnswer(selected) === a;
}

/** 是否多选题（正确答案字母数 > 1） */
export function isMultiAnswer(answer: string | undefined | null): boolean {
  return normalizeAnswer(answer).length > 1;
}

/** 选项序号 → 选项字母（0→A） */
export function optionLabel(index: number): string {
  return String.fromCharCode(65 + Math.max(0, Math.min(25, Math.floor(index))));
}

/**
 * 把一段合并的选项文本拆成选项数组（导入兼容用）。
 * 按行切分，并去除行首的 `A.` / `A、` / `A)` 前缀。
 */
export function splitOptions(text: string | undefined | null): string[] {
  if (!text) return [];
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s*[A-Ha-h]\s*[.、．,，:：)）]\s*/, '').trim())
    .filter((line) => line !== '');
}

/** 从题型/options/answer 推断并生成落库 Question（统一入口） */
export function normalizeQuestion(raw: BankFileQuestion, bankId: string, order: number): Question {
  const no = String(raw.no ?? '').trim() || `auto-${order + 1}`;
  const type = normalizeType(raw.type);
  let options = Array.isArray(raw.options)
    ? raw.options.map((o) => String(o ?? '').replace(/\r\n?/g, '\n').trim())
    : [];
  while (options.length > 0 && options[options.length - 1] === '') options.pop();

  const rawAnswer = raw.answer == null ? '' : String(raw.answer);
  const kind = raw.kind === 'essay' || raw.kind === 'choice' ? raw.kind : inferKind(type, options, rawAnswer);
  const answer = kind === 'essay' ? '' : normalizeAnswer(rawAnswer);

  const q: Question = {
    key: qkey(bankId, no),
    bankId,
    order,
    no,
    type,
    kind,
    stem: String(raw.stem ?? '').replace(/\r\n?/g, '\n').trim(),
    options: kind === 'essay' ? [] : options,
    answer,
    chapter: normalizeChapterPath(raw.chapter),
  };

  if (kind === 'essay') {
    const refFromRaw = raw.refAnswer == null ? '' : String(raw.refAnswer).trim();
    const refFromAnswer = rawAnswer.trim() && normalizeAnswer(rawAnswer) === '' ? rawAnswer.trim() : '';
    const refText = refFromRaw || refFromAnswer;
    if (refText) q.refAnswer = refText;
  }
  if (raw.explanation != null && String(raw.explanation).trim() !== '') {
    q.explanation = String(raw.explanation).replace(/\r\n?/g, '\n');
  }
  if (typeof raw.difficulty === 'number' && isFinite(raw.difficulty)) q.difficulty = raw.difficulty;
  const mid = raw.materialId == null ? '' : String(raw.materialId).trim();
  if (mid) q.materialId = mid;
  if (raw.materialKind === 'case' || raw.materialKind === 'shared') q.materialKind = raw.materialKind;
  if (raw.materialText != null && String(raw.materialText).trim() !== '') {
    q.materialText = String(raw.materialText).replace(/\r\n?/g, '\n');
  }
  if (Array.isArray(raw.sharedOptions)) {
    const so = raw.sharedOptions.map((s) => String(s ?? '').trim());
    while (so.length > 0 && so[so.length - 1] === '') so.pop();
    if (so.length > 0) q.sharedOptions = so;
  }
  // materialKind 推断：有材料文本 → case；只有共用选项 → shared
  if (q.materialId && !q.materialKind) {
    if (q.materialText) q.materialKind = 'case';
    else if (q.sharedOptions && q.sharedOptions.length > 0) q.materialKind = 'shared';
  }
  return q;
}
