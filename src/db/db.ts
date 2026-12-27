/**
 * Dexie 数据库单例与 schema（版本 2，8 张表：v1 的 7 表 + 自动本地备份 autoBackups）。
 * 注意：布尔字段不建索引（见 ARCHITECTURE §5）。
 */
import Dexie, { type Table } from 'dexie';
import type {
  Attempt,
  AutoBackupRow,
  Bank,
  DailyRow,
  KvRow,
  ProgressRow,
  Question,
  Session,
} from '../types/models';

export const MEDEXAM_DB_NAME = 'medexam';

export class MedExamDB extends Dexie {
  banks!: Table<Bank, string>;
  questions!: Table<Question, string>;
  progress!: Table<ProgressRow, string>;
  attempts!: Table<Attempt, number>;
  sessions!: Table<Session, string>;
  daily!: Table<DailyRow, string>;
  kv!: Table<KvRow, string>;
  autoBackups!: Table<AutoBackupRow, number>;

  constructor(name: string = MEDEXAM_DB_NAME) {
    super(name);
    this.version(1).stores({
      banks: 'id, name, subject, builtin, updatedAt',
      questions: 'key, bankId, [bankId+order], [bankId+type], [bankId+no], materialId',
      progress: 'key, bankId, lastTs',
      attempts: '++id, bankId, key, ts, [bankId+ts], mode',
      sessions: 'id, bankId, mode, status, updatedAt',
      daily: 'date',
      kv: 'k',
    });
    // v1.2：新增自动备份表（旧 7 表索引字符串逐字保留；Dexie 升级自动迁移，旧数据不动）
    this.version(2).stores({
      banks: 'id, name, subject, builtin, updatedAt',
      questions: 'key, bankId, [bankId+order], [bankId+type], [bankId+no], materialId',
      progress: 'key, bankId, lastTs',
      attempts: '++id, bankId, key, ts, [bankId+ts], mode',
      sessions: 'id, bankId, mode, status, updatedAt',
      daily: 'date',
      kv: 'k',
      autoBackups: '++id, createdAt, trigger',
    });
  }
}

export const db = new MedExamDB();

/** 确保数据库已打开（可在任意写操作前 await） */
export async function dbReady(): Promise<void> {
  if (db.isOpen()) return;
  try {
    await db.open();
  } catch (err) {
    // 并发 open 时 Dexie 可能抛 DatabaseClosedError / 已打开，忽略即可
    if (db.isOpen()) return;
    throw err;
  }
}
