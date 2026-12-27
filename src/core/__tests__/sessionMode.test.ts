import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, dbReady } from '../../db/db';
import { normalizeQuestion } from '../answer';
import { createOrResumeSession, setSessionMode } from '../session';
import { scopeSignature } from '../scope';
import type { BankFileQuestion, Question, ScopeFilter, Session } from '../../types/models';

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

const RAW: BankFileQuestion[] = [
  { no: '1', type: 'A1', stem: '题干1', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '2', type: 'A1', stem: '题干2', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
];

async function seedBank(id: string): Promise<void> {
  const now = 1715000000000;
  await db.banks.put({
    id,
    name: `题库${id}`,
    subject: '测试',
    createdAt: now,
    updatedAt: now,
    qcount: RAW.length,
    typeCounts: { A1: RAW.length },
    chapterOrder: ['第一章'],
    chapterCounts: {},
  });
  const qs: Question[] = RAW.map((r, i) => normalizeQuestion(r, id, i));
  await db.questions.bulkPut(qs);
}

beforeEach(async () => {
  await clearAll();
});

describe('setSessionMode', () => {
  it('只改 mode/signature/updatedAt，items/index/answers/status/elapsedMs 不变', async () => {
    await seedBank('b1');
    const s = await createOrResumeSession('b1', 'seq', {});
    // 造一些作答与进度状态
    await db.sessions.put({
      ...s,
      index: 1,
      answers: { 'b1::1': { selected: 'B', correct: false, ts: 1715300000000 } },
      elapsedMs: 4321,
    });

    const before = Date.now();
    const next = await setSessionMode(s.id, 'quick');
    expect(next.mode).toBe('quick');
    expect(next.signature).toBe(scopeSignature('b1', 'quick', s.filter));
    expect(next.updatedAt).toBeGreaterThanOrEqual(before);
    expect(next.updatedAt).toBeLessThanOrEqual(Date.now());
    expect(next.updatedAt).toBeGreaterThan(s.updatedAt);
    // 其余字段保持
    expect(next.items).toEqual(s.items);
    expect(next.index).toBe(1);
    expect(next.answers).toEqual({ 'b1::1': { selected: 'B', correct: false, ts: 1715300000000 } });
    expect(next.status).toBe(s.status);
    expect(next.startedAt).toBe(s.startedAt);
    expect(next.elapsedMs).toBe(4321);
    expect(next.filter).toEqual(s.filter);
    expect(next.id).toBe(s.id);

    // 已落库
    const row = await db.sessions.get(s.id);
    expect(row?.mode).toBe('quick');
    expect(row?.signature).toBe(next.signature);
  });

  it('filter 含 source 的混合会话仍按原算法重算签名（签名随 mode 变化、不改 filter）', async () => {
    await seedBank('b1');
    const filter: ScopeFilter = { chapters: ['第一章'], source: 'wrong', shuffle: true };
    const base: Session = {
      id: 's-wrong-1',
      bankId: 'b1',
      mode: 'seq',
      filter,
      signature: scopeSignature('b1', 'seq', filter),
      items: ['b1::1'],
      index: 0,
      answers: {},
      status: 'active',
      startedAt: 1715300000000,
      updatedAt: 1715300000000,
      elapsedMs: 0,
    };
    await db.sessions.put(base);
    const next = await setSessionMode(base.id, 'recite');
    expect(next.mode).toBe('recite');
    expect(next.filter).toEqual(filter);
    expect(next.signature).toBe(scopeSignature('b1', 'recite', filter));
    expect(next.signature).not.toBe(base.signature);
    expect(next.items).toEqual(['b1::1']);
    const row = await db.sessions.get(base.id);
    expect(row?.filter).toEqual(filter);
    expect(row?.mode).toBe('recite');
  });

  it('共享组 G（filter 无 source）：切换 mode 后签名保持不变（归一为 shared）', async () => {
    await seedBank('b1');
    const filter: ScopeFilter = { chapters: ['第一章'], shuffle: true };
    const s = await createOrResumeSession('b1', 'seq', filter);
    expect(s.signature).toBe(scopeSignature('b1', 'quick', filter));
    const next = await setSessionMode(s.id, 'quick');
    expect(next.mode).toBe('quick');
    expect(next.signature).toBe(s.signature);
    expect(next.updatedAt).toBeGreaterThanOrEqual(s.updatedAt);
  });

  it('旧签名迁移：同 mode 但签名不是最新值 → 仍写库并刷新 updatedAt', async () => {
    await seedBank('b1');
    const s = await createOrResumeSession('b1', 'seq', {});
    await db.sessions.put({ ...s, signature: 'legacy-hash', updatedAt: 1715300000000 });
    const next = await setSessionMode(s.id, 'seq');
    expect(next.mode).toBe('seq');
    expect(next.signature).toBe(scopeSignature('b1', 'seq', {}));
    expect(next.signature).not.toBe('legacy-hash');
    expect(next.updatedAt).toBeGreaterThan(1715300000000);
    const row = await db.sessions.get(s.id);
    expect(row?.signature).toBe(next.signature);
    // items / index / answers 不受影响
    expect(next.items).toEqual(s.items);
    expect(next.answers).toEqual({});
  });

  it('同 mode 幂等：返回原会话且 updatedAt 不变', async () => {
    await seedBank('b1');
    const s = await createOrResumeSession('b1', 'seq', {});
    const again = await setSessionMode(s.id, 'seq');
    expect(again.mode).toBe('seq');
    expect(again.signature).toBe(s.signature);
    expect(again.updatedAt).toBe(s.updatedAt);
    const row = await db.sessions.get(s.id);
    expect(row?.updatedAt).toBe(s.updatedAt);
  });

  it('模拟考会话不可切换（源为目标都抛错）', async () => {
    await seedBank('b1');
    const exam = await createOrResumeSession('b1', 'exam', {});
    await expect(setSessionMode(exam.id, 'quick')).rejects.toThrow('模拟考不支持切换作答模式');

    const normal = await createOrResumeSession('b1', 'seq', {});
    await expect(setSessionMode(normal.id, 'exam')).rejects.toThrow('模拟考不支持切换作答模式');
    // 抛错后原会话未被修改
    const row = await db.sessions.get(normal.id);
    expect(row?.mode).toBe('seq');
  });

  it('会话不存在 → 抛「会话不存在」', async () => {
    await expect(setSessionMode('s-missing', 'quick')).rejects.toThrow('会话不存在');
  });
});
