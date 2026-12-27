import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { liveQuery } from 'dexie';
import { db, dbReady } from '../../db/db';
import { normalizeSettings } from '../../db/repo';
import { normalizeQuestion } from '../answer';
import { dateKey } from '../stats';
import { collectRecordedKeys, countScopeRecords, redoScopeProgress } from '../redo';
import type {
  Attempt,
  BankFileQuestion,
  DailyRow,
  ProgressRow,
  QKey,
  Question,
  Session,
  SessionAnswer,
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

const RAW4: BankFileQuestion[] = [
  { no: '1', type: 'A1', stem: '题干1', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '2', type: 'A1', stem: '题干2', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '3', type: 'A1', stem: '题干3', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第二章'] },
  { no: '4', type: 'A1', stem: '题干4', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第二章'] },
];

async function seedBank(id: string, raws: BankFileQuestion[]): Promise<void> {
  const now = 1715000000000;
  await db.banks.put({
    id,
    name: `题库${id}`,
    subject: '测试',
    createdAt: now,
    updatedAt: now,
    qcount: raws.length,
    typeCounts: { A1: raws.length },
    chapterOrder: ['第一章', '第二章'],
    chapterCounts: {},
  });
  const qs: Question[] = raws.map((r, i) => normalizeQuestion(r, id, i));
  await db.questions.bulkPut(qs);
}

function prog(
  key: QKey,
  bankId: string,
  over: Partial<ProgressRow> = {},
): ProgressRow {
  return {
    key,
    bankId,
    attempts: 0,
    correctCount: 0,
    wrongCount: 0,
    lastSelected: '',
    lastCorrect: false,
    lastTs: 0,
    favorite: false,
    favTs: 0,
    inWrong: false,
    mastered: false,
    ...over,
  };
}

function att(id: number, key: QKey, bankId: string, ts: number, correct = true): Attempt {
  return { id, bankId, key, ts, selected: 'B', correct, mode: 'seq', durationMs: 1000 };
}

function sess(
  id: string,
  bankId: string,
  mode: Session['mode'],
  items: QKey[],
  status: Session['status'] = 'finished',
): Session {
  const ts = 1715300000000;
  return {
    id,
    bankId,
    mode,
    filter: {},
    signature: `${mode}||`,
    items,
    index: 0,
    answers: {},
    status,
    startedAt: ts,
    updatedAt: ts,
    elapsedMs: 0,
  };
}

/** 给会话补上 answers（模拟真实作答/未判定作答） */
function withAnswers(s: Session, answers: Record<QKey, SessionAnswer>): Session {
  return { ...s, answers };
}

/** 轮询等待条件成立（liveQuery 订阅是异步回调） */
async function waitFor(pred: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const S: QKey[] = ['b1::1', 'b1::2']; // 第一章的两题

beforeEach(async () => {
  await clearAll();
});

describe('collectRecordedKeys（纯函数）', () => {
  it('仅收藏的 progress 行不计；attempts 行与 attempts>0 的 progress 行计入（v1.4：不认会话）', () => {
    const rows = {
      progress: [
        prog('k1', 'b1', { favorite: true, attempts: 0 }), // 仅收藏 → 不计
        prog('k2', 'b1', { attempts: 2 }), // 有答题 → 计
      ],
      attempts: [
        { id: 1, bankId: 'b1', key: 'k3', ts: 1, selected: 'B', correct: true, mode: 'seq', durationMs: 1 } as Attempt,
      ],
    };
    const keySet = new Set<QKey>(['k1', 'k2', 'k3']);
    const got = collectRecordedKeys(rows, keySet);
    expect([...got].sort()).toEqual(['k2', 'k3']);
    // 结构兼容：传入含 sessions 的行集（BankScopeRows）不报错、结果不变（sessions 被忽略）
    const withSessions = {
      ...rows,
      sessions: [withAnswers(sess('s-seq', 'b1', 'seq', ['k2']), { k2: { selected: 'B', correct: true, ts: 1 } })],
    };
    expect([...collectRecordedKeys(withSessions, keySet)].sort()).toEqual(['k2', 'k3']);
  });

  it('背题浏览（attempts=0 / 无 attempts）与进入会话未作答都不计', () => {
    const rows = {
      progress: [
        prog('k1', 'b1', { favorite: true, attempts: 0 }),
        prog('k2', 'b1', { attempts: 0, lastSelected: 'A', lastCorrect: false, lastTs: 0 }),
      ],
      attempts: [],
    };
    expect(collectRecordedKeys(rows, new Set<QKey>(['k1', 'k2'])).size).toBe(0);
  });

  it('空数据返回空集合', () => {
    expect(collectRecordedKeys({ progress: [], attempts: [] }, new Set<QKey>(['k1'])).size).toBe(0);
  });
});

describe('redoScopeProgress（DB 层）', () => {
  it('清空范围内记录：收藏归零保留、其它删除、exam 会话保留、daily 重算、autoBackups/kv/题库不变', async () => {
    await seedBank('b1', RAW4);
    await seedBank('b2', RAW4);
    const tsA = new Date(2024, 4, 10, 9, 0, 0).getTime();
    const tsB = new Date(2024, 4, 11, 9, 0, 0).getTime();
    const tsOut = new Date(2024, 4, 12, 9, 0, 0).getTime();

    // progress
    await db.progress.bulkPut([
      // 范围内 + 收藏 + 有答题痕迹 → 保留并归零
      prog('b1::1', 'b1', {
        attempts: 3,
        correctCount: 1,
        wrongCount: 2,
        lastSelected: 'A',
        lastCorrect: false,
        lastTs: tsA,
        favorite: true,
        favTs: tsA - 100,
        inWrong: true,
        mastered: true,
      }),
      // 范围内 + 非收藏 → 删除
      prog('b1::2', 'b1', { attempts: 1, correctCount: 1, lastSelected: 'B', lastCorrect: true, lastTs: tsA }),
      // 同库但不在范围（第二章） → 不动
      prog('b1::3', 'b1', { attempts: 2, correctCount: 2, lastSelected: 'B', lastCorrect: true, lastTs: tsOut }),
      // 另一个题库 → 不动
      prog('b2::1', 'b2', { attempts: 1, correctCount: 1, lastSelected: 'B', lastCorrect: true, lastTs: tsOut }),
    ]);

    // attempts（b1::3 与 b2::1 为“范围外”，必须保留）
    await db.attempts.bulkPut([
      att(1, 'b1::1', 'b1', tsA, false),
      att(2, 'b1::2', 'b1', tsA, true),
      att(3, 'b1::3', 'b1', tsOut, true),
      att(4, 'b2::1', 'b2', tsOut, true),
    ]);

    // sessions
    await db.sessions.bulkPut([
      sess('s-seq-fin', 'b1', 'seq', ['b1::1', 'b1::2'], 'finished'), // 交集非 exam → 整条删
      sess('s-wrong-active', 'b1', 'wrong', ['b1::4'], 'active'), // 无交集 → 保留
      sess('s-exam', 'b1', 'exam', ['b1::1'], 'finished'), // exam → 保留
      sess('s-other-bank', 'b2', 'seq', ['b2::1'], 'finished'), // 另一个题库 → 保留
    ]);

    // daily（故意放一条过期脏数据，rebuildDaily 后应消失）
    await db.daily.put({ date: '2020-01-01', attempts: 99, correct: 99, durationMs: 99999 });

    // kv + autoBackups
    await db.kv.put({ k: 'settings', v: { fontSize: 3, autoNext: true, autoShowExplain: false } });
    await db.kv.put({ k: 'seededVersion', v: 'seed-x' });
    await db.autoBackups.add({
      createdAt: 1715300000000,
      trigger: 'open',
      payload: {
        format: 'medexam-autobackup',
        version: 1,
        createdAt: new Date(1715300000000).toISOString(),
        trigger: 'open',
        data: { progress: [], attempts: [], sessions: [], daily: [], settings: normalizeSettings({}) },
      },
      size: 12,
      counts: { progress: 0, attempts: 0, sessions: 0, daily: 0 },
    });

    const banksBefore = await db.banks.toArray();
    const questionsBefore = await db.questions.toArray();
    const kvBefore = await db.kv.toArray();
    const autoBefore = await db.autoBackups.toArray();

    // 按钮禁用态同源统计
    expect(await countScopeRecords('b1', S)).toBe(2);

    const r = await redoScopeProgress('b1', S);
    expect(r).toEqual({
      recorded: 2,
      progressDeleted: 1,
      progressReset: 1,
      attemptsDeleted: 2,
      sessionsDeleted: 1,
    });

    // progress：收藏行保留且归零（favorite/favTs/key/bankId 不变），非收藏范围内的已删
    const p1 = await db.progress.get('b1::1');
    expect(p1).toEqual({
      key: 'b1::1',
      bankId: 'b1',
      attempts: 0,
      correctCount: 0,
      wrongCount: 0,
      lastSelected: '',
      lastCorrect: false,
      lastTs: 0,
      favorite: true,
      favTs: tsA - 100,
      inWrong: false,
      mastered: false,
    });
    expect(await db.progress.get('b1::2')).toBeUndefined();
    // 范围外（同库其它章节 / 其它题库）不受影响
    expect((await db.progress.get('b1::3'))?.attempts).toBe(2);
    expect((await db.progress.get('b2::1'))?.attempts).toBe(1);

    // attempts：仅剩范围外的 3、4
    const atts = await db.attempts.toArray();
    expect(atts.map((a) => a.id).sort((x, y) => (x ?? 0) - (y ?? 0))).toEqual([3, 4]);

    // sessions：交集非 exam 删除；无关 / exam / 其它题库保留
    const sessIds = (await db.sessions.toArray()).map((s) => s.id).sort();
    expect(sessIds).toEqual(['s-exam', 's-other-bank', 's-wrong-active']);

    // daily：按剩余 attempts 重建（2 条：tsOut 的 b1::3 与 b2::1 同一天 → 实际按 dateKey 聚合）
    const dailies = await db.daily.toArray();
    expect(dailies.some((d) => d.date === '2020-01-01')).toBe(false);
    const expected = new Map<string, DailyRow>();
    for (const a of atts) {
      const k = dateKey(a.ts);
      const row = expected.get(k) ?? { date: k, attempts: 0, correct: 0, durationMs: 0 };
      row.attempts += 1;
      if (a.correct) row.correct += 1;
      row.durationMs += a.durationMs || 0;
      expected.set(k, row);
    }
    const expectedRows = [...expected.values()].sort((a, b) => a.date.localeCompare(b.date));
    expect([...dailies].sort((a, b) => a.date.localeCompare(b.date))).toEqual(expectedRows);
    expect(dailies.reduce((s, d) => s + d.attempts, 0)).toBe(atts.length);

    // banks / questions / kv / autoBackups 完全不变
    expect(await db.banks.toArray()).toEqual(banksBefore);
    expect(await db.questions.toArray()).toEqual(questionsBefore);
    expect(await db.kv.toArray()).toEqual(kvBefore);
    expect(await db.autoBackups.toArray()).toEqual(autoBefore);

    // 幂等：再调一次全零，且不再改动任何数据
    expect(await countScopeRecords('b1', S)).toBe(0);
    const pAfter = await db.progress.toArray();
    const dAfter = await db.daily.toArray();
    const r2 = await redoScopeProgress('b1', S);
    expect(r2).toEqual({
      recorded: 0,
      progressDeleted: 0,
      progressReset: 0,
      attemptsDeleted: 0,
      sessionsDeleted: 0,
    });
    expect(await db.progress.toArray()).toEqual(pAfter);
    expect(await db.daily.toArray()).toEqual(dAfter);
    expect(await db.attempts.toArray()).toEqual(atts);
    expect((await db.sessions.toArray()).map((s) => s.id).sort()).toEqual(sessIds);
  });

  it('keys 为空 → 全零且不抛错、不动数据', async () => {
    await seedBank('b1', RAW4);
    await db.progress.put(prog('b1::1', 'b1', { attempts: 1, lastSelected: 'B' }));
    await db.attempts.put(att(1, 'b1::1', 'b1', Date.now()));
    const before = await db.progress.toArray();

    expect(await countScopeRecords('b1', [])).toBe(0);
    const r = await redoScopeProgress('b1', []);
    expect(r).toEqual({
      recorded: 0,
      progressDeleted: 0,
      progressReset: 0,
      attemptsDeleted: 0,
      sessionsDeleted: 0,
    });
    expect(await db.progress.toArray()).toEqual(before);
    expect((await db.attempts.toArray()).length).toBe(1);
  });

  it('只清所选章节范围：同库其它章节与其它题库的记录保留（source 不参与）', async () => {
    await seedBank('b1', RAW4);
    const ts = new Date(2024, 4, 10, 9, 0, 0).getTime();
    await db.progress.bulkPut([
      prog('b1::1', 'b1', { attempts: 1, lastSelected: 'B', lastTs: ts }),
      prog('b1::3', 'b1', { attempts: 1, lastSelected: 'B', lastTs: ts, inWrong: true }),
    ]);
    await db.attempts.bulkPut([att(1, 'b1::1', 'b1', ts), att(2, 'b1::3', 'b1', ts, false)]);
    await db.sessions.bulkPut([
      sess('s-cross', 'b1', 'seq', ['b1::1', 'b1::3'], 'active'), // 交集会话整条删
      sess('s-ch2', 'b1', 'chapter', ['b1::3'], 'active'), // 无交集保留
    ]);

    const r = await redoScopeProgress('b1', ['b1::1']);
    expect(r.recorded).toBe(1);
    expect(r.progressDeleted).toBe(1);
    expect(r.attemptsDeleted).toBe(1);
    expect(r.sessionsDeleted).toBe(1);

    // 另一章节的 progress / attempts / 会话都还在
    expect((await db.progress.get('b1::3'))?.inWrong).toBe(true);
    expect((await db.attempts.toArray()).map((a) => a.key)).toEqual(['b1::3']);
    expect((await db.sessions.toArray()).map((s) => s.id)).toEqual(['s-ch2']);
  });

  it('仅背题浏览（answers 空）→ count=0；直接调用 redoScopeProgress 返回全零且不删会话', async () => {
    await seedBank('b1', RAW4);
    await db.sessions.put(sess('s-recite', 'b1', 'recite', ['b1::1', 'b1::2'], 'active'));
    const sessionBefore = await db.sessions.toArray();

    expect(await countScopeRecords('b1', S)).toBe(0);
    const r = await redoScopeProgress('b1', S);
    expect(r).toEqual({
      recorded: 0,
      progressDeleted: 0,
      progressReset: 0,
      attemptsDeleted: 0,
      sessionsDeleted: 0,
    });
    // 会话不被删除（否则会出现「Toast 0 题但会话没了」）
    expect(await db.sessions.toArray()).toEqual(sessionBefore);
    expect(await db.progress.count()).toBe(0);
    expect(await db.attempts.count()).toBe(0);
  });

  it('仅进入顺序会话未作答（answers 全为未判定）→ count=0，重做不删会话', async () => {
    await seedBank('b1', RAW4);
    await db.sessions.put(
      withAnswers(sess('s-seq-open', 'b1', 'seq', ['b1::1', 'b1::2'], 'active'), {
        'b1::1': { selected: 'A', correct: null, ts: 1 },
      }),
    );

    expect(await countScopeRecords('b1', S)).toBe(0);
    const r = await redoScopeProgress('b1', S);
    expect(r.recorded).toBe(0);
    expect(r.sessionsDeleted).toBe(0);
    expect((await db.sessions.toArray()).map((s) => s.id)).toEqual(['s-seq-open']);
  });

  it('会话 answers 已判定但无 progress/attempts → 不计入、redo 不删会话（v1.4 只认真实答题痕迹）', async () => {
    await seedBank('b1', RAW4);
    await db.sessions.put(
      withAnswers(sess('s-seq-judged', 'b1', 'seq', ['b1::1', 'b1::2'], 'finished'), {
        'b1::1': { selected: 'B', correct: true, ts: 1 },
        'b1::2': { selected: 'A', correct: false, ts: 2 },
      }),
    );

    expect(await countScopeRecords('b1', S)).toBe(0);
    const r = await redoScopeProgress('b1', S);
    expect(r).toEqual({
      recorded: 0,
      progressDeleted: 0,
      progressReset: 0,
      attemptsDeleted: 0,
      sessionsDeleted: 0,
    });
    expect((await db.sessions.toArray()).map((s) => s.id)).toEqual(['s-seq-judged']);
  });

  it('范围内有真实记录时，交集的无作答会话（背题）也按原语义整条删除', async () => {
    await seedBank('b1', RAW4);
    await db.progress.put(prog('b1::1', 'b1', { attempts: 1, correctCount: 1, lastSelected: 'B', lastCorrect: true, lastTs: 1 }));
    await db.attempts.put(att(1, 'b1::1', 'b1', 1));
    // 无作答的背题会话（只与 b1::2 相交）
    await db.sessions.put(sess('s-recite', 'b1', 'recite', ['b1::2'], 'active'));

    expect(await countScopeRecords('b1', S)).toBe(1);
    const r = await redoScopeProgress('b1', S);
    expect(r.recorded).toBe(1);
    expect(r.progressDeleted).toBe(1);
    expect(r.attemptsDeleted).toBe(1);
    // 删除条件不变：交集非 exam 会话整条删除（含无作答背题会话）
    expect(r.sessionsDeleted).toBe(1);
    expect(await db.sessions.count()).toBe(0);
  });
});

describe('D2：countScopeRecords 的 PSD 约束（可在 useLiveQuery 中被追踪）', () => {
  it('liveQuery 订阅 countScopeRecords：有记录 → 1；重做写入后重新求值 → 0', async () => {
    await seedBank('b1', RAW4);
    const ts = new Date(2024, 4, 10, 9, 0, 0).getTime();
    await db.progress.put(
      prog('b1::1', 'b1', {
        attempts: 1,
        correctCount: 1,
        lastSelected: 'B',
        lastCorrect: true,
        lastTs: ts,
      }),
    );
    await db.attempts.put(att(1, 'b1::1', 'b1', ts));

    const seen: number[] = [];
    const sub = liveQuery(() => countScopeRecords('b1', S)).subscribe({
      next: (v) => {
        seen.push(v);
      },
    });
    try {
      await waitFor(() => seen.length >= 1);
      expect(seen[seen.length - 1]).toBe(1);

      // 写入（删除）后 Dexie 需重新求值并推送
      await redoScopeProgress('b1', S);
      await waitFor(() => seen[seen.length - 1] === 0);
      expect(seen[seen.length - 1]).toBe(0);
    } finally {
      sub.unsubscribe();
    }
  });

  it('源码守卫：countScopeRecords 内部不使用 async/await/dbReady（保持 promise 链）', () => {
    const src = countScopeRecords.toString();
    expect(src).not.toMatch(/\basync\b/);
    expect(src).not.toMatch(/\bawait\b/);
    expect(src).not.toMatch(/\bdbReady\b/);
    expect(src).not.toMatch(/Promise\.all/);
  });
});
