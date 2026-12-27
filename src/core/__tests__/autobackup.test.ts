import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, dbReady } from '../../db/db';
import { normalizeSettings } from '../../db/repo';
import { normalizeQuestion } from '../answer';
import { createBackup, restoreBackup } from '../backup';
import {
  buildAutoBackupSnapshot,
  listAutoBackups,
  pruneAutoBackups,
  resetAutoBackupFlags,
  restoreAutoBackup,
  writeAutoBackup,
} from '../autobackup';
import {
  AUTO_BACKUP_FORMAT,
  AUTO_BACKUP_LIMIT,
  AUTO_BACKUP_VERSION,
} from '../../types/models';
import type {
  Attempt,
  AutoBackupPayload,
  BankFileQuestion,
  DailyRow,
  ProgressRow,
  Question,
  Session,
} from '../../types/models';

async function clearAll(): Promise<void> {
  await dbReady();
  await db.transaction(
    'rw',
    [db.banks, db.questions, db.progress, db.attempts, db.sessions, db.daily, db.kv, db.autoBackups],
    async () => {
      await db.banks.clear();
      await db.questions.clear();
      await db.progress.clear();
      await db.attempts.clear();
      await db.sessions.clear();
      await db.daily.clear();
      await db.kv.clear();
      await db.autoBackups.clear();
    },
  );
}

const RAW1: BankFileQuestion[] = [
  { no: '1', type: 'A1', stem: '题干1', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '2', type: 'X', stem: '题干2', options: ['甲', '乙', '丙', '丁'], answer: 'AB', chapter: ['第一章'] },
];

function makeProgress(key: string, bankId: string, ts: number): ProgressRow {
  return {
    key,
    bankId,
    attempts: 1,
    correctCount: 1,
    wrongCount: 0,
    lastSelected: 'B',
    lastCorrect: true,
    lastTs: ts,
    favorite: false,
    favTs: 0,
    inWrong: false,
    mastered: false,
  };
}

function makeAttempt(id: number, key: string, ts: number): Attempt {
  return {
    id,
    bankId: 'b1',
    key,
    ts,
    selected: 'B',
    correct: true,
    mode: 'seq',
    durationMs: 1200,
  };
}

function makeSession(key: string, ts: number): Session {
  return {
    id: 's1',
    bankId: 'b1',
    mode: 'seq',
    filter: {},
    signature: 'seq||',
    items: [key],
    index: 1,
    answers: { [key]: { selected: 'B', correct: true, ts } },
    status: 'active',
    startedAt: ts - 1000,
    updatedAt: ts,
    elapsedMs: 1000,
  };
}

/** 写入一套题库 + 进度基线数据 */
async function seedBaseline(): Promise<void> {
  const now = 1715300000000;
  await db.banks.put({
    id: 'b1',
    name: '测试库',
    subject: '测试',
    createdAt: now,
    updatedAt: now,
    qcount: RAW1.length,
    typeCounts: { A1: 1, X: 1 },
    chapterOrder: ['第一章'],
    chapterCounts: { 第一章: 2 },
  });
  const qs: Question[] = RAW1.map((r, i) => normalizeQuestion(r, 'b1', i));
  await db.questions.bulkPut(qs);
  await db.progress.put(makeProgress('b1::1', 'b1', now));
  await db.attempts.put(makeAttempt(1, 'b1::1', now));
  await db.sessions.put(makeSession('b1::1', now));
  await db.daily.put({ date: '2024-05-10', attempts: 1, correct: 1, durationMs: 1000 } as DailyRow);
  await db.kv.put({ k: 'settings', v: { fontSize: 2, autoNext: false, autoShowExplain: true } });
  await db.kv.put({ k: 'seededVersion', v: 'test-seed-v' });
  await db.kv.put({ k: 'seededBanks', v: { b1: 'hash-1' } });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(async () => {
  await clearAll();
  resetAutoBackupFlags();
});

describe('buildAutoBackupSnapshot', () => {
  it('字段完整、JSON 与 payload 一致、不含题库与 seededBanks', async () => {
    await seedBaseline();
    const snap = await buildAutoBackupSnapshot('open');

    expect(snap.payload.format).toBe(AUTO_BACKUP_FORMAT);
    expect(snap.payload.version).toBe(AUTO_BACKUP_VERSION);
    expect(snap.payload.trigger).toBe('open');
    expect(Number.isFinite(Date.parse(snap.payload.createdAt))).toBe(true);
    expect(snap.payload.createdAt).toBe(new Date(snap.payload.createdAt).toISOString());

    // data 恰 5 个键，且不含题库题目
    expect(Object.keys(snap.payload.data).sort()).toEqual([
      'attempts',
      'daily',
      'progress',
      'sessions',
      'settings',
    ]);
    expect('banks' in snap.payload.data).toBe(false);
    expect('questions' in snap.payload.data).toBe(false);
    expect(snap.json.includes('seededBanks')).toBe(false);
    expect(snap.json.includes('seededVersion')).toBe(false);

    // counts 与实际行数一致
    expect(snap.counts).toEqual({ progress: 1, attempts: 1, sessions: 1, daily: 1 });
    expect(snap.payload.data.progress.length).toBe(1);
    expect(snap.payload.data.attempts.length).toBe(1);
    expect(snap.payload.data.sessions.length).toBe(1);
    expect(snap.payload.data.daily.length).toBe(1);

    // settings 与 kv['settings'] 规范化结果一致
    const row = await db.kv.get('settings');
    expect(snap.payload.data.settings).toEqual(normalizeSettings(row?.v ?? {}));

    // JSON.parse(json) 与 payload 等值，size 为 json 长度
    expect(JSON.parse(snap.json)).toEqual(snap.payload);
    expect(snap.json.length).toBe(JSON.stringify(snap.payload).length);

    // 指定 ts 时 createdAt 对应
    const fixed = await buildAutoBackupSnapshot('exit', Date.parse('2024-05-10T01:02:03.000Z'));
    expect(fixed.payload.createdAt).toBe('2024-05-10T01:02:03.000Z');
    expect(fixed.payload.trigger).toBe('exit');
  });
});

describe('writeAutoBackup / pruneAutoBackups / listAutoBackups', () => {
  it('连写 6 次只保留 5 份，最旧的被删除', async () => {
    await seedBaseline();
    const ids: number[] = [];
    for (let i = 0; i < AUTO_BACKUP_LIMIT + 1; i++) {
      const id = await writeAutoBackup('open');
      expect(typeof id).toBe('number');
      ids.push(id as number);
      await sleep(2); // 让 createdAt 递增，语义更贴近真实使用
    }
    const all = await db.autoBackups.toArray();
    expect(all.length).toBe(AUTO_BACKUP_LIMIT);
    // 最旧（第一次写入）的已被删除，其余 5 份保留
    const kept = all.map((r) => r.id).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(kept).toEqual(ids.slice(1));

    const metas = await listAutoBackups();
    expect(metas.length).toBe(AUTO_BACKUP_LIMIT);
    // createdAt DESC, id DESC 排序
    for (let i = 1; i < metas.length; i++) {
      const prev = metas[i - 1];
      const cur = metas[i];
      expect(prev.createdAt).toBeGreaterThanOrEqual(cur.createdAt);
      if (prev.createdAt === cur.createdAt) expect(prev.id).toBeGreaterThan(cur.id);
    }
    // 元信息不含 payload
    expect('payload' in metas[0]).toBe(false);
    expect(metas[0].counts.attempts).toBe(1);
    expect(metas[0].size).toBeGreaterThan(0);
  });

  it('同一毫秒平局按 id DESC 排序并删除 id 最小者', async () => {
    const ts = 1715300000000;
    const payload = {
      format: AUTO_BACKUP_FORMAT,
      version: AUTO_BACKUP_VERSION,
      createdAt: new Date(ts).toISOString(),
      trigger: 'open',
      data: {
        progress: [],
        attempts: [],
        sessions: [],
        daily: [],
        settings: normalizeSettings({}),
      },
    } as AutoBackupPayload;
    const ids: number[] = [];
    for (let i = 0; i < AUTO_BACKUP_LIMIT + 1; i++) {
      // 故意同 createdAt，制造平局
      const id = await db.autoBackups.add({
        createdAt: ts,
        trigger: 'open',
        payload,
        size: 10,
        counts: { progress: 0, attempts: 0, sessions: 0, daily: 0 },
      });
      ids.push(id);
    }
    const deleted = await pruneAutoBackups();
    expect(deleted).toBe(1);
    const all = await db.autoBackups.toArray();
    expect(all.map((r) => r.id).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(ids.slice(1));

    const metas = await listAutoBackups();
    expect(metas.map((m) => m.id)).toEqual([...ids.slice(1)].sort((a, b) => b - a));
  });
});

describe('restoreAutoBackup', () => {
  it('覆盖 4 表 + settings，题库与 seededVersion/seededBanks/autoBackups 不变', async () => {
    await seedBaseline();
    const snapId = await writeAutoBackup('open');
    expect(typeof snapId).toBe('number');

    const banksBefore = await db.banks.toArray();
    const questionsBefore = await db.questions.toArray();
    const autoCountBefore = await db.autoBackups.count();
    const seededVersionBefore = await db.kv.get('seededVersion');
    const seededBanksBefore = await db.kv.get('seededBanks');

    // 备份后继续改动进度数据
    await db.progress.put({ ...makeProgress('b1::2', 'b1', 1715400000000), attempts: 3 });
    await db.progress.delete('b1::1');
    await db.attempts.clear();
    await db.attempts.put(makeAttempt(9, 'b1::2', 1715400000000));
    await db.sessions.clear();
    await db.daily.clear();
    await db.kv.put({ k: 'settings', v: { fontSize: 4, autoNext: true, autoShowExplain: false } });

    const settings = await restoreAutoBackup(snapId as number);

    // settings 回滚为快照内的设置
    expect(settings).toEqual(
      normalizeSettings({ fontSize: 2, autoNext: false, autoShowExplain: true }),
    );
    const settingsRow = await db.kv.get('settings');
    expect(settingsRow?.v).toEqual(settings);

    // 4 表回滚为快照内容
    expect(await db.progress.toArray()).toEqual([makeProgress('b1::1', 'b1', 1715300000000)]);
    expect(await db.attempts.toArray()).toEqual([makeAttempt(1, 'b1::1', 1715300000000)]);
    expect(await db.sessions.toArray()).toEqual([makeSession('b1::1', 1715300000000)]);
    expect(await db.daily.toArray()).toEqual([
      { date: '2024-05-10', attempts: 1, correct: 1, durationMs: 1000 } as DailyRow,
    ]);

    // 题库/题目不变
    expect(await db.banks.toArray()).toEqual(banksBefore);
    expect(await db.questions.toArray()).toEqual(questionsBefore);
    // kv 其它键不变
    expect(await db.kv.get('seededVersion')).toEqual(seededVersionBefore);
    expect(await db.kv.get('seededBanks')).toEqual(seededBanksBefore);
    // 自动备份表行数不变（不写新快照）
    expect(await db.autoBackups.count()).toBe(autoCountBefore);
  });

  it('restoreBackup 后新增 1 条 trigger=restore 的快照且旧条仍在', async () => {
    await seedBaseline();
    const backup = await createBackup();
    const oldId = await writeAutoBackup('open');
    expect(typeof oldId).toBe('number');

    await restoreBackup(backup, 'overwrite');
    await pruneAutoBackups(); // 排在同一条串行链上，确保 restore 快照已写入

    const metas = await listAutoBackups();
    expect(metas.length).toBe(2);
    expect(metas[0].trigger).toBe('restore');
    expect(metas.some((m) => m.id === oldId)).toBe(true);
    const row = await db.autoBackups.get(metas[0].id);
    expect(row?.payload.trigger).toBe('restore');
    expect(row?.payload.data.attempts.length).toBe(1);
  });

  it('损坏 payload 与不存在的 id 都 rejects，且数据零修改', async () => {
    await seedBaseline();
    const badPayload = {
      format: 'x',
      version: 1,
      createdAt: new Date().toISOString(),
      trigger: 'open',
      data: {
        progress: [],
        attempts: [],
        sessions: [],
        daily: [],
        settings: normalizeSettings({}),
      },
    } as unknown as AutoBackupPayload;
    const badId = await db.autoBackups.add({
      createdAt: Date.now(),
      trigger: 'open',
      payload: badPayload,
      size: 10,
      counts: { progress: 0, attempts: 0, sessions: 0, daily: 0 },
    });

    const progressBefore = await db.progress.toArray();
    const attemptsBefore = await db.attempts.toArray();
    const sessionsBefore = await db.sessions.toArray();
    const dailyBefore = await db.daily.toArray();
    const kvBefore = await db.kv.toArray();

    await expect(restoreAutoBackup(badId)).rejects.toThrow('自动备份数据格式不正确，无法恢复');
    await expect(restoreAutoBackup(999999)).rejects.toThrow('该自动备份不存在');

    expect(await db.progress.toArray()).toEqual(progressBefore);
    expect(await db.attempts.toArray()).toEqual(attemptsBefore);
    expect(await db.sessions.toArray()).toEqual(sessionsBefore);
    expect(await db.daily.toArray()).toEqual(dailyBefore);
    expect(await db.kv.toArray()).toEqual(kvBefore);

    // 前序失败不阻塞后续串行任务
    const id = await writeAutoBackup('exit');
    expect(typeof id).toBe('number');
  });
});
