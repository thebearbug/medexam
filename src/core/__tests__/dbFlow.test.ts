import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, dbReady } from '../../db/db';
import { getBank, recalcBankCache } from '../../db/repo';
import { normalizeQuestion } from '../answer';
import {
  addWrong,
  deleteBankCascade,
  markMastered,
  removeWrong,
  submitAnswer,
  toggleFavorite,
} from '../quiz';
import {
  EmptyScopeError,
  abandonSession,
  addElapsed,
  createOrResumeSession,
  finishSession,
  listUnfinishedExams,
  saveSessionAnswer,
  setSessionIndex,
} from '../session';
import { isExamExpired, submitExam } from '../exam';
import { getBankStats, getGlobalOverview } from '../stats';
import { createBackup, restoreBackup, validateBackup } from '../backup';
import type { BankFileQuestion, Question } from '../../types/models';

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

async function seedBank(id: string, raws: BankFileQuestion[]): Promise<void> {
  const now = Date.now();
  await db.banks.put({
    id,
    name: `题库${id}`,
    subject: '测试',
    createdAt: now,
    updatedAt: now,
    qcount: raws.length,
    typeCounts: {},
    chapterOrder: [],
    chapterCounts: {},
  });
  const qs: Question[] = raws.map((r, i) => normalizeQuestion(r, id, i));
  await db.questions.bulkPut(qs);
  await recalcBankCache(id);
}

const RAW3: BankFileQuestion[] = [
  { no: '1', type: 'A1', stem: '题干1', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '2', type: 'X', stem: '题干2', options: ['甲', '乙', '丙', '丁'], answer: 'AB', chapter: ['第一章'] },
  { no: '3', type: 'J', stem: '简答题', refAnswer: '参考答案', chapter: ['第二章'] },
];

beforeEach(async () => {
  await clearAll();
});

describe('submitAnswer（progress / attempts / daily 单事务落库）', () => {
  it('答对/答错/多选/简答自评 与统计口径一致', async () => {
    await seedBank('b1', RAW3);
    const ts = new Date(2024, 4, 10, 9, 0, 0).getTime();

    // 答对
    const r1 = await submitAnswer({ bankId: 'b1', key: 'b1::1', selected: 'B', mode: 'seq', durationMs: 3000, ts });
    expect(r1.correct).toBe(true);
    expect(r1.progress.attempts).toBe(1);
    expect(r1.progress.correctCount).toBe(1);
    expect(r1.progress.inWrong).toBe(false);
    expect(r1.progress.lastSelected).toBe('B');
    expect(r1.progress.lastCorrect).toBe(true);

    // 同一题再答错 → inWrong=true
    const r2 = await submitAnswer({ bankId: 'b1', key: 'b1::1', selected: 'A', mode: 'seq', ts });
    expect(r2.correct).toBe(false);
    expect(r2.progress.attempts).toBe(2);
    expect(r2.progress.wrongCount).toBe(1);
    expect(r2.progress.inWrong).toBe(true);
    expect(r2.progress.mastered).toBe(false);

    // 多选必须完全一致
    const r3 = await submitAnswer({ bankId: 'b1', key: 'b1::2', selected: 'A', mode: 'random', ts });
    expect(r3.correct).toBe(false);
    const r4 = await submitAnswer({ bankId: 'b1', key: 'b1::2', selected: 'BA', mode: 'random', ts });
    expect(r4.correct).toBe(true);
    expect(r4.progress.correctCount).toBe(1);
    // 答对不会自动移出错题本
    expect(r4.progress.inWrong).toBe(true);

    // 简答题自评
    const r5 = await submitAnswer({
      bankId: 'b1',
      key: 'b1::3',
      selected: '我的作答',
      mode: 'seq',
      durationMs: 1000,
      ts,
      selfRated: true,
      selfCorrect: true,
    });
    expect(r5.correct).toBe(true);
    expect(r5.progress.attempts).toBe(1);

    const attempts = await db.attempts.toArray();
    expect(attempts.length).toBe(5);
    expect(attempts.every((a) => a.bankId === 'b1')).toBe(true);

    const daily = await db.daily.get('2024-05-10');
    expect(daily?.attempts).toBe(5);
    expect(daily?.correct).toBe(3);
    expect(daily?.durationMs).toBe(4000);

    const ov = await getGlobalOverview('b1');
    expect(ov.totalAttempts).toBe(5);
    expect(ov.totalCorrect).toBe(3);
    expect(ov.accuracy).toBe(60);
    expect(ov.doneCount).toBe(3);
    expect(ov.wrongCount).toBe(2);

    const bs = await getBankStats('b1');
    expect(bs.qcount).toBe(3);
    expect(bs.attempts).toBe(5);
    expect(bs.correct).toBe(3);
    expect(bs.doneCount).toBe(3);
  });
});

describe('收藏 / 错题 / 已掌握', () => {
  it('toggleFavorite / markMastered / removeWrong / addWrong', async () => {
    await seedBank('b1', RAW3);
    await submitAnswer({ bankId: 'b1', key: 'b1::1', selected: 'A', mode: 'seq' }); // 错
    await submitAnswer({ bankId: 'b1', key: 'b1::2', selected: 'A', mode: 'seq' }); // 错

    expect(await toggleFavorite('b1', 'b1::1')).toBe(true);
    let p = await db.progress.get('b1::1');
    expect(p?.favorite).toBe(true);
    expect(p?.favTs ?? 0).toBeGreaterThan(0);
    expect(await toggleFavorite('b1', 'b1::1')).toBe(false);
    expect((await db.progress.get('b1::1'))?.favorite).toBe(false);

    expect((await getGlobalOverview('b1')).wrongCount).toBe(2);

    await markMastered('b1', 'b1::1', true);
    p = await db.progress.get('b1::1');
    expect(p?.mastered).toBe(true);
    expect(p?.inWrong).toBe(true);
    expect((await getGlobalOverview('b1')).wrongCount).toBe(1);

    await removeWrong('b1', 'b1::1');
    p = await db.progress.get('b1::1');
    expect(p?.inWrong).toBe(false);

    await addWrong('b1', 'b1::1');
    p = await db.progress.get('b1::1');
    expect(p?.inWrong).toBe(true);
    expect(p?.mastered).toBe(false);

    // 未做过的题也能直接收藏 / 加入错题本
    expect(await toggleFavorite('b1', 'b1::3')).toBe(true);
    await addWrong('b1', 'b1::3');
    expect((await db.progress.get('b1::3'))?.inWrong).toBe(true);
  });
});

describe('会话：创建 / 复用 / 作答 / 结束', () => {
  const four: BankFileQuestion[] = [
    { no: '1', type: 'A1', stem: 'a1', options: ['甲', '乙'], answer: 'A', chapter: ['第一章'] },
    { no: '2', type: 'A1', stem: 'a2', options: ['甲', '乙'], answer: 'B', chapter: ['第一章'] },
    { no: '3', type: 'A2', stem: 'a3', options: ['甲', '乙'], answer: 'A', chapter: ['第一章'] },
    { no: '4', type: 'A1', stem: 'a4', options: ['甲', '乙'], answer: 'A', chapter: ['第二章'] },
  ];

  it('同签名复用 active 会话；范围过滤生效；空范围抛 EmptyScopeError', async () => {
    await seedBank('b1', four);
    const s = await createOrResumeSession('b1', 'seq', {});
    expect(s.status).toBe('active');
    expect(s.mode).toBe('seq');
    expect(s.index).toBe(0);
    expect(s.items).toEqual(['b1::1', 'b1::2', 'b1::3', 'b1::4']);

    const again = await createOrResumeSession('b1', 'seq', {});
    expect(again.id).toBe(s.id);

    const forced = await createOrResumeSession('b1', 'seq', {}, { forceNew: true });
    expect(forced.id).not.toBe(s.id);

    const ch1 = await createOrResumeSession('b1', 'seq', { chapters: ['第一章'] });
    expect(ch1.items).toEqual(['b1::1', 'b1::2', 'b1::3']);

    const a1 = await createOrResumeSession('b1', 'seq', { types: ['A1'] });
    expect(a1.items).toEqual(['b1::1', 'b1::2', 'b1::4']);

    await expect(createOrResumeSession('b1', 'seq', { chapters: ['不存在'] })).rejects.toBeInstanceOf(
      EmptyScopeError,
    );
  });

  it('保存作答 / 题号 / 计时 / 结束 / 放弃', async () => {
    await seedBank('b1', four);
    const s = await createOrResumeSession('b1', 'seq', {});
    await saveSessionAnswer(s.id, 'b1::1', 'A', null);
    await setSessionIndex(s.id, 1);
    await addElapsed(s.id, 5000);
    await addElapsed(s.id, 2000);
    await addElapsed(s.id, -100); // 非法值忽略

    let cur = await db.sessions.get(s.id);
    expect(cur?.answers['b1::1']?.selected).toBe('A');
    expect(cur?.answers['b1::1']?.correct).toBeNull();
    expect(cur?.index).toBe(1);
    expect(cur?.elapsedMs).toBe(7000);

    const finished = await finishSession(s.id);
    expect(finished.status).toBe('finished');
    expect(typeof finished.finishedAt).toBe('number');

    // 结束的会话不再复用
    const fresh = await createOrResumeSession('b1', 'seq', {});
    expect(fresh.id).not.toBe(s.id);

    await abandonSession(fresh.id);
    expect((await db.sessions.get(fresh.id))?.status).toBe('abandoned');
  });
});

describe('模拟考：抽题 / 交卷 / 幂等', () => {
  const examRaw: BankFileQuestion[] = [
    { no: '1', type: 'A1', stem: 'q1', options: ['甲', '乙', '丙', '丁'], answer: 'A', chapter: ['第一章'] },
    { no: '2', type: 'A1', stem: 'q2', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
    { no: '3', type: 'A2', stem: 'q3', options: ['甲', '乙', '丙', '丁'], answer: 'C', chapter: ['第一章'] },
    { no: '4', type: 'A2', stem: 'q4', options: ['甲', '乙', '丙', '丁'], answer: 'D', chapter: ['第一章'] },
    { no: '5', type: 'A1', stem: 'q5', options: ['甲', '乙', '丙', '丁'], answer: 'A', chapter: ['第一章'] },
    { no: '6', type: 'J', stem: '简答题', refAnswer: '参考', chapter: ['第一章'] },
  ];

  it('只抽选择题、写 deadlineAt、交卷幂等并落库', async () => {
    await seedBank('b1', examRaw);
    const ex = await createOrResumeSession(
      'b1',
      'exam',
      {},
      { exam: { count: 4, durationSec: 600, typeRatios: { A1: 1, A2: 1 } } },
    );
    expect(ex.mode).toBe('exam');
    expect(ex.items.length).toBe(4);
    expect(ex.items).not.toContain('b1::6');
    expect(ex.exam).toEqual({ count: 4, durationSec: 600, typeRatios: { A1: 1, A2: 1 } });
    expect((ex.deadlineAt ?? 0) - ex.startedAt).toBe(600000);
    expect(isExamExpired(ex)).toBe(false);

    const unfinished = await listUnfinishedExams('b1');
    expect(unfinished.some((x) => x.id === ex.id)).toBe(true);

    const keys = ex.items;
    const qList = await db.questions.bulkGet(keys);
    const qMap = new Map<string, Question>();
    for (const q of qList) if (q) qMap.set(q.key, q);

    const ans0 = qMap.get(keys[0])?.answer ?? 'A';
    const ans1 = qMap.get(keys[1])?.answer ?? 'A';
    const ans2 = qMap.get(keys[2])?.answer ?? 'A';
    const wrongLetter = ans2 === 'A' ? 'B' : 'A';

    await saveSessionAnswer(ex.id, keys[0], ans0, null);
    await saveSessionAnswer(ex.id, keys[1], ans1, null);
    await saveSessionAnswer(ex.id, keys[2], wrongLetter, null);
    // keys[3] 不作答
    await addElapsed(ex.id, 12000);
    await setSessionIndex(ex.id, 3);

    const res = await submitExam(ex.id);
    expect(res.total).toBe(4);
    expect(res.correctCount).toBe(2);
    expect(res.score).toBe(50);
    expect(res.accuracy).toBe(50);
    expect(res.answeredCount).toBe(3);
    expect(res.usedMs).toBe(12000);
    expect(res.results[keys[0]]).toBe(true);
    expect(res.results[keys[1]]).toBe(true);
    expect(res.results[keys[2]]).toBe(false);
    expect(res.results[keys[3]]).toBe(false);
    expect(res.perType.reduce((s, t) => s + t.total, 0)).toBe(4);

    const after = await db.sessions.get(ex.id);
    expect(after?.status).toBe('finished');
    expect(after?.result?.score).toBe(50);
    expect(after?.result?.finishedAt).toBeGreaterThan(0);

    // 幂等：再次交卷不重复写库
    const again = await submitExam(ex.id);
    expect(again.score).toBe(50);
    expect(await db.attempts.count()).toBe(3);
    expect(await db.progress.count()).toBe(3);
    const atts = await db.attempts.toArray();
    expect(atts.every((a) => a.mode === 'exam')).toBe(true);

    // 未作答题目不写 progress；答错题进入错题本
    expect(await db.progress.get(keys[3])).toBeUndefined();
    expect((await db.progress.get(keys[2]))?.inWrong).toBe(true);

    const ov = await getGlobalOverview('b1');
    expect(ov.totalAttempts).toBe(3);
    expect(ov.doneCount).toBe(3);
    expect(ov.wrongCount).toBe(1);
  });
});

describe('v1.1：快刷（quick）落库口径 / 背题（recite）不写统计', () => {
  it('submitAnswer mode=quick：attempts.mode 记为 quick，progress / daily / 概览口径与 seq 一致', async () => {
    await seedBank('b1', RAW3);
    const ts = new Date(2024, 4, 11, 10, 0, 0).getTime();

    // 同一天：1 次 seq 答对 + 2 次 quick（1 错 1 对）
    await submitAnswer({ bankId: 'b1', key: 'b1::1', selected: 'B', mode: 'seq', durationMs: 1000, ts });
    const r1 = await submitAnswer({
      bankId: 'b1',
      key: 'b1::1',
      selected: 'A',
      mode: 'quick',
      durationMs: 2000,
      ts,
    });
    const r2 = await submitAnswer({
      bankId: 'b1',
      key: 'b1::2',
      selected: 'AB',
      mode: 'quick',
      durationMs: 3000,
      ts,
    });

    expect(r1.correct).toBe(false);
    expect(r1.progress.attempts).toBe(2);
    expect(r1.progress.correctCount).toBe(1);
    expect(r1.progress.wrongCount).toBe(1);
    expect(r1.progress.inWrong).toBe(true);
    expect(r1.progress.mastered).toBe(false);
    expect(r2.correct).toBe(true);
    expect(r2.progress.attempts).toBe(1);

    const atts = await db.attempts.toArray();
    expect(atts.length).toBe(3);
    expect(atts.map((a) => a.mode)).toEqual(['seq', 'quick', 'quick']);

    const daily = await db.daily.get('2024-05-11');
    expect(daily?.attempts).toBe(3);
    expect(daily?.correct).toBe(2);
    expect(daily?.durationMs).toBe(6000);

    const bs = await getBankStats('b1');
    expect(bs.attempts).toBe(3);
    expect(bs.correct).toBe(2);
    expect(bs.doneCount).toBe(2);
    expect(bs.wrongCount).toBe(1);
    expect(bs.accuracy).toBe(66.7);

    const ov = await getGlobalOverview('b1');
    expect(ov.totalAttempts).toBe(3);
    expect(ov.totalCorrect).toBe(2);
    expect(ov.accuracy).toBe(66.7);
    expect(ov.doneCount).toBe(2);
    expect(ov.wrongCount).toBe(1);
    expect(ov.favCount).toBe(0);
  });

  it('recite 会话：只写 index / elapsedMs，不写 attempts / progress / daily，answers 保持为空', async () => {
    await seedBank('b1', RAW3);
    const s = await createOrResumeSession('b1', 'recite', {});
    expect(s.mode).toBe('recite');
    expect(s.status).toBe('active');
    // 与 seq 同序（v1.4：共享组 G 复用同一会话，仅把 mode 写回 seq）
    expect(s.items).toEqual(['b1::1', 'b1::2', 'b1::3']);
    const seq = await createOrResumeSession('b1', 'seq', {});
    expect(seq.id).toBe(s.id);
    expect(seq.mode).toBe('seq');
    expect(seq.items).toEqual(s.items);
    expect(seq.signature).toBe(s.signature);

    // 模拟背题浏览：只切题号 + 累计会话计时（不调用 submitAnswer / saveSessionAnswer）
    await setSessionIndex(s.id, 2);
    await addElapsed(s.id, 4000);
    await addElapsed(s.id, 1500);

    const cur = await db.sessions.get(s.id);
    expect(cur?.index).toBe(2);
    expect(cur?.elapsedMs).toBe(5500);
    expect(cur?.status).toBe('active');
    expect(cur?.answers).toEqual({});

    // 统计口径全部不变
    expect(await db.attempts.count()).toBe(0);
    expect(await db.progress.count()).toBe(0);
    expect(await db.daily.count()).toBe(0);

    const ov = await getGlobalOverview('b1');
    expect(ov.totalAttempts).toBe(0);
    expect(ov.totalCorrect).toBe(0);
    expect(ov.accuracy).toBe(0);
    expect(ov.doneCount).toBe(0);
    expect(ov.wrongCount).toBe(0);
    expect(ov.todayAttempts).toBe(0);
    expect(ov.todayMs).toBe(0);

    const bs = await getBankStats('b1');
    expect(bs.attempts).toBe(0);
    expect(bs.doneCount).toBe(0);
    expect(bs.accuracy).toBe(0);

    // 同范围再次进入：复用该 active 会话并回到原题号（v1.4：共享组 G 语义匹配）
    const again = await createOrResumeSession('b1', 'recite', {});
    expect(again.id).toBe(s.id);
    expect(again.index).toBe(2);
    expect(again.mode).toBe('recite');

    // 背题 / 顺序 / 快刷同属共享组 G：复用同一会话，只切换 mode（items 不重新构建）
    const quick = await createOrResumeSession('b1', 'quick', {});
    expect(quick.id).toBe(s.id);
    expect(quick.mode).toBe('quick');
    expect(quick.items).toEqual(s.items);
    expect(quick.signature).toBe(s.signature);
    expect(await db.sessions.count()).toBe(1);
  });
});

describe('题库级联删除与备份恢复', () => {
  it('deleteBankCascade 清理关联表；备份 → 删除 → 恢复 后数据一致', async () => {
    await seedBank('b1', RAW3);
    await submitAnswer({ bankId: 'b1', key: 'b1::1', selected: 'A', mode: 'seq' }); // 错
    await toggleFavorite('b1', 'b1::2');

    const backup = await createBackup();
    expect(validateBackup(backup).ok).toBe(true);
    expect(backup.data.banks.length).toBe(1);
    expect(backup.data.questions.length).toBe(3);
    expect(backup.data.progress.length).toBe(2);

    await deleteBankCascade('b1');
    expect(await db.banks.count()).toBe(0);
    expect(await db.questions.count()).toBe(0);
    expect(await db.progress.count()).toBe(0);
    expect(await db.attempts.count()).toBe(0);
    expect(await db.sessions.count()).toBe(0);

    const counts = await restoreBackup(backup, 'overwrite');
    expect(counts.banks).toBe(1);
    expect(counts.questions).toBe(3);
    expect(await db.banks.count()).toBe(1);
    expect((await getBank('b1'))?.qcount).toBe(3);

    const ov = await getGlobalOverview('b1');
    expect(ov.totalAttempts).toBe(1);
    expect(ov.wrongCount).toBe(1);
    expect(ov.favCount).toBe(1);

    const bs = await getBankStats('b1');
    expect(bs.qcount).toBe(3);
    expect(bs.doneCount).toBe(1);
    expect(bs.wrongCount).toBe(1);
    expect(bs.favCount).toBe(1);
  });
});
