/**
 * 备份与恢复：全表导出 JSON；校验；单事务覆盖/合并恢复（失败自动回滚）。
 */
import { db } from '../db/db';
import { kvSet, recalcAllBankCache } from '../db/repo';
import type {
  Attempt,
  BackupFile,
  Bank,
  DailyRow,
  KvRow,
  ProgressRow,
  Question,
  Session,
} from '../types/models';
import { BACKUP_TABLES, SEED_VERSION } from '../types/models';
import { rebuildDaily } from './stats';
import { writeAutoBackup } from './autobackup';
import { chunk } from './utils';

/** 生成备份对象（kv 保留 seededVersion） */
export async function createBackup(): Promise<BackupFile> {
  const [banks, questions, progress, attempts, sessions, daily, kv] = await Promise.all([
    db.banks.toArray(),
    db.questions.toArray(),
    db.progress.toArray(),
    db.attempts.toArray(),
    db.sessions.toArray(),
    db.daily.toArray(),
    db.kv.toArray(),
  ]);
  return {
    format: 'medexam-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    app: 'medexam',
    data: { banks, questions, progress, attempts, sessions, daily, kv },
  };
}

/** 备份文件名：medexam-backup-YYYYMMDD-HHmm.json */
export function backupFileName(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `medexam-backup-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(
    now.getHours(),
  )}${p(now.getMinutes())}.json`;
}

export interface BackupValidation {
  ok: boolean;
  errors: string[];
}

/** 校验备份对象（中文错误信息列表） */
export function validateBackup(obj: unknown): BackupValidation {
  const errors: string[] = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, errors: ['文件内容不是有效的备份对象'] };
  }
  const o = obj as Record<string, unknown>;
  if (o.format !== 'medexam-backup') {
    errors.push('文件格式不正确：缺少 format="medexam-backup"');
  }
  if (o.version !== 1) {
    errors.push(`不支持的备份版本：${String(o.version ?? '空')}（当前仅支持 version=1）`);
  }
  const data = o.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    errors.push('备份缺少 data 数据块');
    return { ok: false, errors };
  }
  for (const t of BACKUP_TABLES) {
    if (!Array.isArray(data[t])) {
      errors.push(`备份数据缺少表「${t}」或格式不是数组`);
    }
  }
  if (Array.isArray(data.banks)) {
    (data.banks as unknown[]).forEach((b, i) => {
      if (!b || typeof b !== 'object') {
        errors.push(`banks 第 ${i + 1} 条不是对象`);
        return;
      }
      const row = b as Partial<Bank>;
      if (!row.id || !row.name) errors.push(`banks 第 ${i + 1} 条缺少 id 或 name`);
    });
  }
  if (Array.isArray(data.questions)) {
    let bad = 0;
    for (const q of data.questions as unknown[]) {
      const row = q as Partial<Question>;
      if (!row || typeof row !== 'object' || !row.key || !row.bankId) bad++;
    }
    if (bad > 0) errors.push(`questions 中有 ${bad} 条缺少 key 或 bankId`);
  }
  if (Array.isArray(data.progress)) {
    let bad = 0;
    for (const p of data.progress as unknown[]) {
      const row = p as Partial<ProgressRow>;
      if (!row || typeof row !== 'object' || !row.key) bad++;
    }
    if (bad > 0) errors.push(`progress 中有 ${bad} 条缺少 key`);
  }
  if (Array.isArray(data.sessions)) {
    let bad = 0;
    for (const s of data.sessions as unknown[]) {
      const row = s as Partial<Session>;
      if (!row || typeof row !== 'object' || !row.id) bad++;
    }
    if (bad > 0) errors.push(`sessions 中有 ${bad} 条缺少 id`);
  }
  if (Array.isArray(data.daily)) {
    let bad = 0;
    for (const d of data.daily as unknown[]) {
      const row = d as Partial<DailyRow>;
      if (!row || typeof row !== 'object' || !row.date) bad++;
    }
    if (bad > 0) errors.push(`daily 中有 ${bad} 条缺少 date`);
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 12) };
}

export type RestoreMode = 'overwrite' | 'merge';

/**
 * 恢复备份：
 * - overwrite：清空全部表后写入（单事务，失败自动回滚）
 * - merge：仅写入不存在的主键
 * 完成后重算题库缓存并重建 daily。
 */
export async function restoreBackup(
  backup: BackupFile,
  mode: RestoreMode = 'overwrite',
): Promise<Record<string, number>> {
  const data = backup.data;
  const counts: Record<string, number> = {};
  const tables = [
    { name: 'banks', table: db.banks as unknown as import('dexie').Table<unknown, unknown>, rows: (data.banks ?? []) as unknown[], pk: 'id' },
    { name: 'questions', table: db.questions as unknown as import('dexie').Table<unknown, unknown>, rows: (data.questions ?? []) as unknown[], pk: 'key' },
    { name: 'progress', table: db.progress as unknown as import('dexie').Table<unknown, unknown>, rows: (data.progress ?? []) as unknown[], pk: 'key' },
    { name: 'attempts', table: db.attempts as unknown as import('dexie').Table<unknown, unknown>, rows: (data.attempts ?? []) as unknown[], pk: 'id' },
    { name: 'sessions', table: db.sessions as unknown as import('dexie').Table<unknown, unknown>, rows: (data.sessions ?? []) as unknown[], pk: 'id' },
    { name: 'daily', table: db.daily as unknown as import('dexie').Table<unknown, unknown>, rows: (data.daily ?? []) as unknown[], pk: 'date' },
    { name: 'kv', table: db.kv as unknown as import('dexie').Table<unknown, unknown>, rows: (data.kv ?? []) as unknown[], pk: 'k' },
  ];

  await db.transaction(
    'rw',
    [db.banks, db.questions, db.progress, db.attempts, db.sessions, db.daily, db.kv],
    async () => {
      for (const t of tables) {
        let rows = t.rows.filter((r) => r && typeof r === 'object');
        if (mode === 'overwrite') {
          await t.table.clear();
        } else {
          const existing = new Set<string>();
          const pks = await t.table.toCollection().primaryKeys();
          for (const k of pks) existing.add(String(k));
          rows = rows.filter((r) => {
            const key = (r as Record<string, unknown>)[t.pk];
            if (key === undefined || key === null) return t.name === 'attempts';
            return !existing.has(String(key));
          });
        }
        for (const part of chunk(rows, 500)) {
          await t.table.bulkPut(part);
        }
        counts[t.name] = rows.length;
      }
      // 保证恢复后不会重复 seed 内置题库
      const seededRow = await db.kv.get('seededVersion');
      if (!seededRow || !seededRow.v) {
        await db.kv.put({ k: 'seededVersion', v: SEED_VERSION });
      }
    },
  );

  await recalcAllBankCache();
  await rebuildDaily();
  // 恢复完成后补一份自动备份快照（不阻塞返回，失败静默）
  void writeAutoBackup('restore').catch(() => undefined);
  return counts;
}

/** 轻量更新时间戳的 kv helper（导出给页面直接写 seededVersion 等） */
export async function setKv(k: string, v: unknown): Promise<void> {
  await kvSet(k, v);
}

export type { Attempt, KvRow };
