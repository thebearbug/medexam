/**
 * 内置题库 seed：从 public/banks/manifest.json + 各题库 JSON 拉取 → 归一化 → 分块写入 Dexie。
 * 幂等：kv.seededVersion / kv.seededBanks 记录进度，可中断续传。
 */
import { db, dbReady } from '../db/db';
import { kvGet, kvSet, recalcBankCache } from '../db/repo';
import type { Bank, BankFile, BankFileQuestion } from '../types/models';
import { SEED_VERSION } from '../types/models';
import { normalizeQuestion } from './answer';
import { chunk } from './utils';

export interface BuiltinBankDef {
  id: string;
  file: string;
  name: string;
  subject: string;
  description?: string;
}

/** 内置题库默认定义（manifest 拉取失败时兜底） */
export const BUILTIN_BANKS: BuiltinBankDef[] = [
  {
    id: 'builtin-waike',
    file: 'waike.json',
    name: '外科学',
    subject: '外科学',
    description: '外科学（外科总论 + 各论，按原顺序练习）',
  },
  {
    id: 'builtin-neike',
    file: 'neike.json',
    name: '内科学',
    subject: '内科学',
    description: '内科学（按教材章节与题型整理）',
  },
  {
    id: 'builtin-quanke',
    file: 'quanke.json',
    name: '全科医学概论',
    subject: '全科医学概论',
    description: '全科医学概论（按章节与题型整理）',
  },
  {
    id: 'builtin-shenjing',
    file: 'shenjing.json',
    name: '神经病学',
    subject: '神经病学',
    description: '神经病学（按教材章节与题型整理）',
  },
];

export interface SeedProgress {
  /** 当前题库下标（0 起） */
  bankIndex: number;
  /** 题库总数 */
  bankTotal: number;
  /** 当前题库名称 */
  bankName: string;
  /** 当前题库已写入题数 */
  done: number;
  /** 当前题库总题数 */
  total: number;
}

function baseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
    const b = env && typeof env.BASE_URL === 'string' && env.BASE_URL ? env.BASE_URL : './';
    return b.endsWith('/') ? b : `${b}/`;
  } catch {
    return './';
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`加载失败（HTTP ${res.status}）：${url}`);
  return res.json();
}

interface ManifestEntry {
  id?: string;
  name?: string;
  subject?: string;
  description?: string;
  file?: string;
}

function baseName(file: string): string {
  const parts = String(file || '').split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

/** 读取内置题库清单（失败/为空时回退到内置常量） */
export async function loadManifest(): Promise<BuiltinBankDef[]> {
  try {
    const data = await fetchJson(`${baseUrl()}banks/manifest.json`);
    if (Array.isArray(data) && data.length > 0) {
      const list: BuiltinBankDef[] = [];
      for (const raw of data as ManifestEntry[]) {
        if (!raw || typeof raw !== 'object') continue;
        const file = baseName(String(raw.file || ''));
        if (!file) continue;
        const stem = file.replace(/\.json$/i, '');
        const id = raw.id && String(raw.id).trim() ? String(raw.id).trim() : `builtin-${stem}`;
        const fallback = BUILTIN_BANKS.find((b) => b.id === id);
        list.push({
          id,
          file,
          name: raw.name && String(raw.name).trim() ? String(raw.name).trim() : fallback?.name ?? stem,
          subject:
            raw.subject && String(raw.subject).trim()
              ? String(raw.subject).trim()
              : fallback?.subject ?? stem,
          description:
            raw.description && String(raw.description).trim()
              ? String(raw.description).trim()
              : fallback?.description,
        });
      }
      if (list.length > 0) return list;
    }
  } catch (err) {
    console.warn('[seed] 读取 manifest 失败，使用内置清单兜底', err);
  }
  return BUILTIN_BANKS.slice();
}

async function writeBuiltinBank(
  def: BuiltinBankDef,
  bankIndex: number,
  bankTotal: number,
  onProgress?: (p: SeedProgress) => void,
): Promise<Bank> {
  const json = (await fetchJson(`${baseUrl()}banks/${def.file}`)) as Partial<BankFile> & {
    questions?: unknown;
  };
  if (!json || !Array.isArray(json.questions)) {
    throw new Error(`题库文件格式错误：${def.file}`);
  }
  const rawQuestions = json.questions as BankFileQuestion[];
  const bankName = typeof json.name === 'string' && json.name.trim() ? json.name : def.name;
  onProgress?.({
    bankIndex,
    bankTotal,
    bankName,
    done: 0,
    total: rawQuestions.length,
  });

  const questions = rawQuestions.map((raw, i) => normalizeQuestion(raw, def.id, i));
  const ts = Date.now();
  const chapterOrder = Array.isArray(json.chapterOrder)
    ? json.chapterOrder.filter((x): x is string => typeof x === 'string')
    : [];
  const bank: Bank = {
    id: def.id,
    name: bankName,
    subject:
      typeof json.subject === 'string' && json.subject.trim() ? json.subject : def.subject,
    builtin: true,
    createdAt: ts,
    updatedAt: ts,
    qcount: 0,
    typeCounts: {},
    chapterOrder,
    chapterCounts: {},
    seededFrom: def.file,
  };
  const desc =
    typeof json.description === 'string' && json.description.trim()
      ? json.description
      : def.description;
  if (desc) bank.description = desc;

  // 先清理同库旧数据（保证重入幂等），写入题库元数据
  await db.transaction('rw', [db.banks, db.questions], async () => {
    await db.questions.where('bankId').equals(def.id).delete();
    await db.banks.put(bank);
  });

  let done = 0;
  for (const part of chunk(questions, 500)) {
    await db.questions.bulkPut(part);
    done += part.length;
    onProgress?.({ bankIndex, bankTotal, bankName, done, total: questions.length });
  }
  const updated = await recalcBankCache(def.id);
  return updated ?? bank;
}

/**
 * 首次启动写入内置题库（幂等）：
 * - 已存在于 banks 的题库跳过（不重复写入）
 * - kv.seededBanks 记录已完成 id，便于中断续传
 * - 全部完成后写 kv.seededVersion
 */
export async function seedBuiltinBanks(
  onProgress?: (p: SeedProgress) => void,
): Promise<{ seeded: string[]; skipped: string[] }> {
  await dbReady();
  const defs = await loadManifest();
  const rawSeeded = await kvGet<string[]>('seededBanks', []);
  const seeded = new Set<string>(Array.isArray(rawSeeded) ? rawSeeded.map(String) : []);
  const result: { seeded: string[]; skipped: string[] } = { seeded: [], skipped: [] };

  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    const existing = await db.banks.get(def.id);
    if (existing) {
      result.skipped.push(def.id);
      if (!seeded.has(def.id)) {
        seeded.add(def.id);
        await kvSet('seededBanks', Array.from(seeded));
      }
      continue;
    }
    await writeBuiltinBank(def, i, defs.length, onProgress);
    seeded.add(def.id);
    result.seeded.push(def.id);
    await kvSet('seededBanks', Array.from(seeded));
  }
  await kvSet('seededBanks', Array.from(seeded));
  await kvSet('seededVersion', SEED_VERSION);
  return result;
}

/**
 * 恢复内置题库：只补齐缺失的内置库（已存在的跳过，不覆盖用户数据）。
 */
export async function restoreBuiltinBanks(
  onProgress?: (p: SeedProgress) => void,
): Promise<{ restored: string[]; skipped: string[] }> {
  await dbReady();
  const defs = await loadManifest();
  const rawSeeded = await kvGet<string[]>('seededBanks', []);
  const seeded = new Set<string>(Array.isArray(rawSeeded) ? rawSeeded.map(String) : []);
  const result: { restored: string[]; skipped: string[] } = { restored: [], skipped: [] };

  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    const existing = await db.banks.get(def.id);
    if (existing) {
      result.skipped.push(def.id);
      seeded.add(def.id);
      continue;
    }
    await writeBuiltinBank(def, i, defs.length, onProgress);
    seeded.add(def.id);
    result.restored.push(def.id);
    await kvSet('seededBanks', Array.from(seeded));
  }
  await kvSet('seededBanks', Array.from(seeded));
  await kvSet('seededVersion', SEED_VERSION);
  return result;
}

/** 已写入的 seed 版本（未 seed 返回 ''） */
export async function getSeededVersion(): Promise<string> {
  const v = await kvGet<string>('seededVersion', '');
  return typeof v === 'string' ? v : '';
}
