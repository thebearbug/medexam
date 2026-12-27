/**
 * 仓储层：只读查询 + 设置/缓存维护。
 * 业务写入（作答/收藏/删除题库等）统一在 core 模块。
 */
import Dexie from 'dexie';
import { db } from './db';
import type {
  Attempt,
  Bank,
  DailyRow,
  ProgressRow,
  Question,
  Session,
  Settings,
} from '../types/models';
import { BUILTIN_IDS, DEFAULT_SETTINGS, FONT_SIZES } from '../types/models';
import { clamp } from '../core/utils';
import { chapterKey } from '../core/chapters';

// ---------------------------------------------------------------------------
// 题库 / 题目
// ---------------------------------------------------------------------------

export async function getBank(id: string): Promise<Bank | undefined> {
  if (!id) return undefined;
  return db.banks.get(id);
}

/** 题库列表：内置库按固定顺序在前，其余按 updatedAt 倒序 */
export async function listBanks(): Promise<Bank[]> {
  const all = await db.banks.toArray();
  return all.sort((a, b) => {
    const ia = BUILTIN_IDS.indexOf(a.id);
    const ib = BUILTIN_IDS.indexOf(b.id);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });
}

/** 某库全部题目（按 order 升序） */
export async function getQuestions(bankId: string): Promise<Question[]> {
  return db.questions
    .where('[bankId+order]')
    .between([bankId, Dexie.minKey], [bankId, Dexie.maxKey], true, true)
    .toArray();
}

export async function getQuestionsCount(bankId: string): Promise<number> {
  return db.questions.where('bankId').equals(bankId).count();
}

/** 按 key 批量取题（缺失的自动过滤，保持输入顺序） */
export async function getQuestionsByKeys(keys: string[]): Promise<Question[]> {
  if (!keys.length) return [];
  const rows = await db.questions.bulkGet(keys);
  const out: Question[] = [];
  for (const q of rows) {
    if (q) out.push(q);
  }
  return out;
}

export async function getQuestion(bankId: string, no: string): Promise<Question | undefined> {
  return db.questions.where('[bankId+no]').equals([bankId, no]).first();
}

export async function getQuestionByKey(key: string): Promise<Question | undefined> {
  return db.questions.get(key);
}

/** 某库题目主键（QKey）集合 */
export async function getQuestionKeys(bankId: string): Promise<string[]> {
  const keys = await db.questions.where('bankId').equals(bankId).primaryKeys();
  return keys.map((k) => String(k));
}

// ---------------------------------------------------------------------------
// 进度
// ---------------------------------------------------------------------------

/** 某库（或全部）作答进度 Map<key, ProgressRow> */
export async function getProgress(bankId?: string): Promise<Map<string, ProgressRow>> {
  const rows = bankId
    ? await db.progress.where('bankId').equals(bankId).toArray()
    : await db.progress.toArray();
  const map = new Map<string, ProgressRow>();
  for (const r of rows) map.set(r.key, r);
  return map;
}

export async function getProgressRow(key: string): Promise<ProgressRow | undefined> {
  return db.progress.get(key);
}

/** 错题列表（默认排除已掌握；按最近作答时间倒序） */
export async function listWrong(bankId?: string, includeMastered = false): Promise<ProgressRow[]> {
  const rows = bankId
    ? await db.progress.where('bankId').equals(bankId).toArray()
    : await db.progress.toArray();
  return rows
    .filter((p) => p.inWrong && (includeMastered || !p.mastered))
    .sort((a, b) => (b.lastTs ?? 0) - (a.lastTs ?? 0));
}

/** 收藏列表（按收藏时间倒序） */
export async function listFav(bankId?: string): Promise<ProgressRow[]> {
  const rows = bankId
    ? await db.progress.where('bankId').equals(bankId).toArray()
    : await db.progress.toArray();
  return rows.filter((p) => p.favorite).sort((a, b) => (b.favTs ?? 0) - (a.favTs ?? 0));
}

// ---------------------------------------------------------------------------
// 会话
// ---------------------------------------------------------------------------

export async function getSession(id: string): Promise<Session | undefined> {
  return db.sessions.get(id);
}

export async function listActiveSessions(bankId?: string): Promise<Session[]> {
  const rows = bankId
    ? await db.sessions.where('bankId').equals(bankId).toArray()
    : await db.sessions.toArray();
  return rows.filter((s) => s.status === 'active').sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listActiveExamSessions(bankId?: string): Promise<Session[]> {
  return (await listActiveSessions(bankId)).filter((s) => s.mode === 'exam');
}

/** 最近的可恢复会话（active 且有题目） */
export async function getLatestResumable(bankId?: string): Promise<Session | undefined> {
  const list = await listActiveSessions(bankId);
  return list.find((s) => Array.isArray(s.items) && s.items.length > 0);
}

/** 某库最近会话（用于设置页/详情页的「最近练习记录」） */
export async function listSessionsByBank(bankId: string, limit = 5): Promise<Session[]> {
  const rows = await db.sessions.where('bankId').equals(bankId).toArray();
  return rows
    .filter((s) => s.status !== 'abandoned')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(1, limit));
}

/** 最近会话（首页「最近学习记录」） */
export async function listRecentSessions(limit = 5): Promise<Session[]> {
  const rows = await db.sessions.toArray();
  return rows
    .filter((s) => s.status !== 'abandoned')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(1, limit));
}

export async function listFinishedExamSessions(bankId?: string): Promise<Session[]> {
  const rows = bankId
    ? await db.sessions.where('bankId').equals(bankId).toArray()
    : await db.sessions.toArray();
  return rows
    .filter((s) => s.mode === 'exam' && s.status === 'finished')
    .sort((a, b) => (b.finishedAt ?? b.updatedAt) - (a.finishedAt ?? a.updatedAt));
}

// ---------------------------------------------------------------------------
// 日统计 / 作答流水
// ---------------------------------------------------------------------------

function localDateKeyOf(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 最近 days 天（含今日）的日统计 Map<date, DailyRow> */
export async function getDailyMap(days: number): Promise<Map<string, DailyRow>> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - Math.max(0, Math.floor(days) - 1));
  const cutoff = localDateKeyOf(start);
  const rows = await db.daily.where('date').between(cutoff, '9999-12-31', true, true).toArray();
  const map = new Map<string, DailyRow>();
  for (const r of rows) map.set(r.date, r);
  return map;
}

export async function getAttemptsByBank(bankId: string): Promise<Attempt[]> {
  return db.attempts.where('bankId').equals(bankId).toArray();
}

export async function getRecentAttempts(limit = 20): Promise<Attempt[]> {
  return db.attempts.orderBy('ts').reverse().limit(Math.max(1, limit)).toArray();
}

export async function getLatestAttempt(): Promise<Attempt | undefined> {
  const list = await db.attempts.orderBy('ts').reverse().limit(1).toArray();
  return list[0];
}

// ---------------------------------------------------------------------------
// kv / 设置
// ---------------------------------------------------------------------------

export async function kvGet<T>(k: string, fallback: T): Promise<T> {
  const row = await db.kv.get(k);
  if (!row || row.v === undefined || row.v === null) return fallback;
  return row.v as T;
}

export async function kvSet(k: string, v: unknown): Promise<void> {
  await db.kv.put({ k, v });
}

export async function kvDelete(k: string): Promise<void> {
  await db.kv.delete(k);
}

/** 把任意来源对象规范为 Settings（忽略未知键，补齐默认值） */
export function normalizeSettings(raw: Partial<Settings> | undefined | null): Settings {
  const src = raw ?? {};
  const fs =
    typeof src.fontSize === 'number' && isFinite(src.fontSize)
      ? clamp(Math.round(src.fontSize), 0, FONT_SIZES.length - 1)
      : DEFAULT_SETTINGS.fontSize;
  const out: Settings = {
    fontSize: fs,
    autoNext: typeof src.autoNext === 'boolean' ? src.autoNext : DEFAULT_SETTINGS.autoNext,
    autoShowExplain:
      typeof src.autoShowExplain === 'boolean' ? src.autoShowExplain : DEFAULT_SETTINGS.autoShowExplain,
  };
  if (typeof src.activeBankId === 'string' && src.activeBankId) out.activeBankId = src.activeBankId;
  if (typeof src.wrongBankFilter === 'string' && src.wrongBankFilter) {
    out.wrongBankFilter = src.wrongBankFilter;
  }
  if (typeof src.seededVersion === 'string' && src.seededVersion) out.seededVersion = src.seededVersion;
  return out;
}

export async function getSettings(): Promise<Settings> {
  const row = await db.kv.get('settings');
  return normalizeSettings((row?.v ?? {}) as Partial<Settings>);
}

export async function setSettings(s: Settings): Promise<void> {
  await kvSet('settings', normalizeSettings(s));
}

export async function patchSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await getSettings();
  const merged = normalizeSettings({ ...cur, ...patch } as Partial<Settings>);
  await kvSet('settings', merged);
  return merged;
}

/** 设置当前学习科目（传 undefined 清空） */
export async function setActiveBank(bankId: string | undefined): Promise<Settings> {
  const cur = await getSettings();
  const next: Partial<Settings> = { ...cur };
  next.activeBankId = bankId;
  const merged = normalizeSettings({
    ...cur,
    activeBankId: bankId,
  } as Partial<Settings>);
  if (!bankId) delete merged.activeBankId;
  await kvSet('settings', merged);
  return merged;
}

// ---------------------------------------------------------------------------
// 题库统计缓存重算
// ---------------------------------------------------------------------------

/**
 * 重算某库缓存字段：qcount / typeCounts / chapterCounts / chapterOrder / updatedAt。
 * chapterOrder：保留原有顺序中仍存在的 key，其余按首次出现（order 升序）追加。
 */
export async function recalcBankCache(bankId: string): Promise<Bank | undefined> {
  const bank = await db.banks.get(bankId);
  if (!bank) return undefined;
  const qs = await getQuestions(bankId);
  const typeCounts: Record<string, number> = {};
  const chapterCounts: Record<string, number> = {};
  const seen: string[] = [];
  const seenSet = new Set<string>();
  for (const q of qs) {
    const t = q.type || '';
    typeCounts[t] = (typeCounts[t] ?? 0) + 1;
    const ck = chapterKey(q.chapter);
    chapterCounts[ck] = (chapterCounts[ck] ?? 0) + 1;
    if (!seenSet.has(ck)) {
      seenSet.add(ck);
      seen.push(ck);
    }
  }
  const existing = Array.isArray(bank.chapterOrder) ? bank.chapterOrder : [];
  const chapterOrder: string[] = [];
  const used = new Set<string>();
  for (const k of existing) {
    if (seenSet.has(k) && !used.has(k)) {
      used.add(k);
      chapterOrder.push(k);
    }
  }
  for (const k of seen) {
    if (!used.has(k)) {
      used.add(k);
      chapterOrder.push(k);
    }
  }
  const next: Bank = {
    ...bank,
    qcount: qs.length,
    typeCounts,
    chapterCounts,
    chapterOrder,
    updatedAt: Date.now(),
  };
  await db.banks.put(next);
  return next;
}

/** 重算全部题库缓存 */
export async function recalcAllBankCache(): Promise<Bank[]> {
  const banks = await db.banks.toArray();
  const out: Bank[] = [];
  for (const b of banks) {
    const next = await recalcBankCache(b.id);
    if (next) out.push(next);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 重做（清空答题记录）判定用行集
// ---------------------------------------------------------------------------

/** 某题库的 progress / attempts / sessions 行（重做判定与清理用） */
export interface BankScopeRows {
  progress: ProgressRow[];
  attempts: Attempt[];
  sessions: Session[];
}

/**
 * 读取某题库的 progress / attempts / sessions（均走 bankId 索引）。
 * ⚠️ PSD 约束（缺陷 D2）：本函数会被 useLiveQuery 调用，**禁止** await dbReady() 或任何非 Dexie Promise
 * （也不要用 Promise.all 包原生 promise）——必须在函数体内**同步发起** Dexie 查询再走 `.then` 链，
 * 否则 Dexie liveQuery 的 PSD 追踪被打断、订阅丢失（写入后不会重新求值）。
 */
export function getScopeRows(bankId: string): Promise<BankScopeRows> {
  return db.progress
    .where('bankId')
    .equals(bankId)
    .toArray()
    .then((progress) =>
      db.attempts
        .where('bankId')
        .equals(bankId)
        .toArray()
        .then((attempts) =>
          db.sessions
            .where('bankId')
            .equals(bankId)
            .toArray()
            .then((sessions) => ({ progress, attempts, sessions })),
        ),
    );
}
