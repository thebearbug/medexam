import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, dbReady } from '../../db/db';
import { normalizeQuestion } from '../answer';
import { isSharedMode, normalizeSharedFilter, scopeSignature } from '../scope';
import { createOrResumeSession, isSharedResumable, resolveResumeShared } from '../session';
import { SHARED_MODES } from '../../types/models';
import type {
  BankFileQuestion,
  PracticeMode,
  ProgressRow,
  Question,
  ScopeFilter,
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

const RAW4: BankFileQuestion[] = [
  { no: '1', type: 'A1', stem: '题干1', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '2', type: 'A1', stem: '题干2', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  { no: '3', type: 'A1', stem: '题干3', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第二章'] },
  { no: '4', type: 'A2', stem: '题干4', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第二章'] },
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

function prog(key: string, bankId: string, over: Partial<ProgressRow> = {}): ProgressRow {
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

/** 构造一条 active 会话（默认：b1 / seq / 无 source / items 非空 / 共享组签名） */
function sess(id: string, over: Partial<Session> = {}): Session {
  const ts = 1715300000000;
  const base: Session = {
    id,
    bankId: 'b1',
    mode: 'seq',
    filter: {},
    signature: scopeSignature('b1', 'seq', {}),
    items: ['b1::1'],
    index: 0,
    answers: {},
    status: 'active',
    startedAt: ts,
    updatedAt: ts,
    elapsedMs: 0,
  };
  return { ...base, ...over };
}

const G_MODES: PracticeMode[] = ['seq', 'random', 'recite', 'quick', 'chapter', 'type'];
const SOLO_MODES: PracticeMode[] = ['wrong', 'fav', 'exam'];

beforeEach(async () => {
  await clearAll();
});

describe('isSharedMode（v1.4 共享组 G）', () => {
  it('SHARED_MODES 为 seq/random/recite/quick/chapter/type；wrong/fav/exam 为独立组', () => {
    expect([...SHARED_MODES]).toEqual(['seq', 'random', 'recite', 'quick', 'chapter', 'type']);
    for (const m of G_MODES) expect(isSharedMode(m)).toBe(true);
    for (const m of SOLO_MODES) expect(isSharedMode(m)).toBe(false);
  });
});

describe('normalizeSharedFilter', () => {
  it('只保留 chapters / types（去重 + 排序），丢弃 source / includeMastered / shuffle', () => {
    const f: ScopeFilter = {
      chapters: ['第二章', '第一章', '第一章'],
      types: ['A1', 'A1'],
      source: 'wrong',
      includeMastered: true,
      shuffle: true,
    };
    expect(normalizeSharedFilter(f)).toEqual({ chapters: ['第一章', '第二章'], types: ['A1'] });
  });

  it('undefined / null / 空对象 / 空数组 → 归一为 {}', () => {
    expect(normalizeSharedFilter(undefined)).toEqual({});
    expect(normalizeSharedFilter(null)).toEqual({});
    expect(normalizeSharedFilter({})).toEqual({});
    expect(normalizeSharedFilter({ chapters: [], types: [] })).toEqual({});
  });

  it('仅 source / shuffle 的 filter → 归一为 {}', () => {
    expect(normalizeSharedFilter({ source: 'fav', shuffle: true, includeMastered: true })).toEqual({});
  });
});

describe('scopeSignature（v1.4 共享归一）', () => {
  it('G 组 6 个模式 + 同一 filter → 签名完全一致', () => {
    const filter: ScopeFilter = { chapters: ['第一章'], types: ['A1'] };
    const sigs = G_MODES.map((m) => scopeSignature('b1', m, filter));
    expect(new Set(sigs).size).toBe(1);
  });

  it('G 组：shuffle / includeMastered 不影响签名；chapters / types 顺序无关', () => {
    const base = scopeSignature('b1', 'seq', { chapters: ['第一章', '第二章'], types: ['A1'] });
    expect(scopeSignature('b1', 'quick', { chapters: ['第二章', '第一章'], types: ['A1'] })).toBe(base);
    expect(
      scopeSignature('b1', 'random', { chapters: ['第一章', '第二章'], types: ['A1'], shuffle: true }),
    ).toBe(base);
    expect(
      scopeSignature('b1', 'seq', {
        chapters: ['第一章', '第二章'],
        types: ['A1'],
        includeMastered: true,
      }),
    ).toBe(base);
  });

  it('G 组：chapters / types / bankId 任一不同 → 签名不同', () => {
    const base = scopeSignature('b1', 'seq', { chapters: ['第一章'] });
    expect(scopeSignature('b1', 'seq', { chapters: ['第二章'] })).not.toBe(base);
    expect(scopeSignature('b1', 'seq', { chapters: ['第一章'], types: ['A1'] })).not.toBe(base);
    expect(scopeSignature('b2', 'seq', { chapters: ['第一章'] })).not.toBe(base);
    expect(scopeSignature('b1', 'seq', {})).not.toBe(base);
  });

  it('wrong / fav 彼此独立、与共享组不同；includeMastered / shuffle 仍影响其签名', () => {
    const g = scopeSignature('b1', 'seq', {});
    const wrong = scopeSignature('b1', 'wrong', { source: 'wrong' });
    const fav = scopeSignature('b1', 'fav', { source: 'fav' });
    expect(wrong).not.toBe(g);
    expect(fav).not.toBe(g);
    expect(wrong).not.toBe(fav);
    expect(scopeSignature('b1', 'wrong', { source: 'wrong', includeMastered: true })).not.toBe(wrong);
    expect(scopeSignature('b1', 'wrong', { source: 'wrong', shuffle: true })).not.toBe(wrong);
    // 稳定：同参数重复计算结果一致
    expect(scopeSignature('b1', 'wrong', { source: 'wrong' })).toBe(wrong);
  });

  it('带 source 的混合会话不参与共享：签名随 mode 变化且不等于共享签名', () => {
    const shared = scopeSignature('b1', 'quick', {});
    const mixQuick = scopeSignature('b1', 'quick', { source: 'wrong' });
    const mixSeq = scopeSignature('b1', 'seq', { source: 'wrong' });
    expect(mixQuick).not.toBe(shared);
    expect(mixQuick).not.toBe(mixSeq);
    expect(mixQuick).not.toBe(scopeSignature('b1', 'wrong', { source: 'wrong' }));
  });

  it('exam：稳定；count / durationSec 不同则不同；与共享组不同', () => {
    const e1 = scopeSignature('b1', 'exam', {}, { count: 10, durationSec: 600, typeRatios: {} });
    expect(e1).toBe(scopeSignature('b1', 'exam', {}, { count: 10, durationSec: 600, typeRatios: {} }));
    expect(e1).not.toBe(scopeSignature('b1', 'exam', {}, { count: 20, durationSec: 600, typeRatios: {} }));
    expect(e1).not.toBe(scopeSignature('b1', 'seq', {}));
  });
});

describe('isSharedResumable / resolveResumeShared（纯函数）', () => {
  const sig = scopeSignature('b1', 'seq', {});

  it('命中：同 bankId + active + G 模式 + items 非空 + filter 无 source + 重算签名相等', () => {
    const s = sess('s1');
    expect(isSharedResumable(s, 'b1', sig)).toBe(true);
    expect(resolveResumeShared([s], 'b1', sig)).toBe(s);
    expect(resolveResumeShared([], 'b1', sig)).toBeUndefined();
    // 其它题库不命中
    expect(isSharedResumable(s, 'b2', sig)).toBe(false);
    expect(resolveResumeShared([s], 'b2', sig)).toBeUndefined();
  });

  it('共享组任意 mode 的同一范围会话都命中（seq 会话可被 quick / recite 复用）', () => {
    for (const m of G_MODES) {
      const s = sess('s-shared', { mode: m, signature: scopeSignature('b1', m, {}) });
      expect(isSharedResumable(s, 'b1', sig)).toBe(true);
      expect(resolveResumeShared([s], 'b1', sig)?.id).toBe('s-shared');
    }
  });

  it('排除：非 active / wrong / fav / exam / 带 source / items 空 / 范围不同', () => {
    expect(isSharedResumable(sess('a', { status: 'finished' }), 'b1', sig)).toBe(false);
    expect(isSharedResumable(sess('a', { status: 'abandoned' }), 'b1', sig)).toBe(false);
    for (const m of SOLO_MODES) {
      expect(isSharedResumable(sess('a', { mode: m }), 'b1', sig)).toBe(false);
    }
    expect(isSharedResumable(sess('a', { filter: { source: 'wrong' } }), 'b1', sig)).toBe(false);
    expect(isSharedResumable(sess('a', { filter: { source: 'fav' } }), 'b1', sig)).toBe(false);
    expect(isSharedResumable(sess('a', { items: [] }), 'b1', sig)).toBe(false);
    expect(isSharedResumable(sess('a', { filter: { chapters: ['第二章'] } }), 'b1', sig)).toBe(false);
    expect(isSharedResumable(sess('a', { filter: { types: ['A2'] } }), 'b1', sig)).toBe(false);
  });

  it('兼容旧签名：s.signature 是旧值仍命中（语义匹配不读 s.signature）', () => {
    const s = sess('s-legacy', { signature: 'legacy-xxx' });
    expect(isSharedResumable(s, 'b1', sig)).toBe(true);
    expect(resolveResumeShared([s], 'b1', sig)).toBe(s);
  });

  it('多条同 key → 取 updatedAt 最新（顺序无关），其余会话仍保留在列表内', () => {
    const older = sess('s-old', { updatedAt: 100 });
    const newer = sess('s-new', { updatedAt: 200 });
    const list = [older, newer];
    expect(resolveResumeShared(list, 'b1', sig)?.id).toBe('s-new');
    expect(resolveResumeShared([newer, older], 'b1', sig)?.id).toBe('s-new');
    expect(list.map((s) => s.id)).toEqual(['s-old', 's-new']);
  });
});

describe('createOrResumeSession 复用规则（v1.4 A1 / A3）', () => {
  it('seq → quick：复用同一会话、items 不变、mode 写回 quick、签名归一、不产生任何答题统计', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    expect(s.mode).toBe('seq');
    expect(s.items).toEqual(['b1::1', 'b1::2', 'b1::3', 'b1::4']);
    expect(s.signature).toBe(scopeSignature('b1', 'seq', {}));

    const q = await createOrResumeSession('b1', 'quick', {});
    expect(q.id).toBe(s.id);
    expect(q.mode).toBe('quick');
    expect(q.items).toEqual(s.items);
    expect(q.signature).toBe(s.signature);
    expect(q.signature).toBe(scopeSignature('b1', 'quick', {}));
    expect(await db.sessions.count()).toBe(1);
    expect(await db.attempts.count()).toBe(0);
    expect(await db.progress.count()).toBe(0);
    expect(await db.daily.count()).toBe(0);
  });

  it('seq → random：复用同一会话且 items 完全一致（不重新洗牌、不新建进度）', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    const r = await createOrResumeSession('b1', 'random', {});
    expect(r.id).toBe(s.id);
    expect(r.items).toEqual(s.items);
    expect(r.mode).toBe('random');
    expect(await db.sessions.count()).toBe(1);
  });

  it('types 不同 / chapters 不同 → 各自独立会话；chapters/types 为空数组与不传等价', async () => {
    await seedBank('b1', RAW4);
    const all = await createOrResumeSession('b1', 'seq', {});
    const a1 = await createOrResumeSession('b1', 'seq', { types: ['A1'] });
    expect(a1.id).not.toBe(all.id);
    expect(a1.items).toEqual(['b1::1', 'b1::2', 'b1::3']);
    const ch1 = await createOrResumeSession('b1', 'seq', { chapters: ['第一章'] });
    expect(ch1.id).not.toBe(all.id);
    expect(ch1.id).not.toBe(a1.id);
    expect(ch1.items).toEqual(['b1::1', 'b1::2']);
    const empty = await createOrResumeSession('b1', 'seq', { chapters: [], types: [] });
    expect(empty.id).toBe(all.id);
    expect(await db.sessions.count()).toBe(3);
  });

  it('命中且 mode 相同 + 签名已是最新 → 不写库（updatedAt 保持不变，A3）', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    await db.sessions.put({ ...s, updatedAt: 1715300000000 });
    const again = await createOrResumeSession('b1', 'seq', {});
    expect(again.id).toBe(s.id);
    expect(again.updatedAt).toBe(1715300000000);
    expect((await db.sessions.get(s.id))?.updatedAt).toBe(1715300000000);
  });

  it('命中但签名是旧值 → 迁移签名并刷新 updatedAt（A3）', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    const sig = scopeSignature('b1', 'seq', {});
    await db.sessions.put({ ...s, signature: 'legacy-hash', updatedAt: 1715300000000 });
    const before = Date.now();
    const again = await createOrResumeSession('b1', 'seq', {});
    expect(again.id).toBe(s.id);
    expect(again.mode).toBe('seq');
    expect(again.signature).toBe(sig);
    expect(again.updatedAt).toBeGreaterThanOrEqual(before);
    expect((await db.sessions.get(s.id))?.signature).toBe(sig);
    expect(again.items).toEqual(s.items);
    expect(await db.sessions.count()).toBe(1);
  });

  it('finished / abandoned 不复用 → 新建会话（index=0）', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    await db.sessions.put({ ...s, status: 'finished', index: 3 });
    const fresh = await createOrResumeSession('b1', 'seq', {});
    expect(fresh.id).not.toBe(s.id);
    expect(fresh.index).toBe(0);
    await db.sessions.put({ ...fresh, status: 'abandoned' });
    const fresh2 = await createOrResumeSession('b1', 'seq', {});
    expect(fresh2.id).not.toBe(fresh.id);
  });

  it('多条同 key 的 active 会话 → 复用 updatedAt 最新那条；其余不删除', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    const sig = scopeSignature('b1', 'seq', {});
    await db.sessions.delete(s.id);
    await db.sessions.bulkPut([
      { ...s, id: 's-old', mode: 'seq', signature: sig, updatedAt: 100 },
      { ...s, id: 's-new', mode: 'quick', signature: sig, updatedAt: 200 },
    ]);
    const hit = await createOrResumeSession('b1', 'seq', {});
    expect(hit.id).toBe('s-new');
    expect(hit.mode).toBe('seq');
    expect(await db.sessions.count()).toBe(2);
    expect((await db.sessions.toArray()).map((x) => x.id).sort()).toEqual(['s-new', 's-old']);
  });

  it('forceNew 仍新建会话', async () => {
    await seedBank('b1', RAW4);
    const s = await createOrResumeSession('b1', 'seq', {});
    const forced = await createOrResumeSession('b1', 'seq', {}, { forceNew: true });
    expect(forced.id).not.toBe(s.id);
    expect(await db.sessions.count()).toBe(2);
  });

  it('wrong / fav 各自独立复用，且不与共享组会话互相复用；带 source 的混合会话不共享', async () => {
    await seedBank('b1', RAW4);
    await db.progress.bulkPut([
      prog('b1::1', 'b1', {
        attempts: 1,
        wrongCount: 1,
        lastSelected: 'A',
        lastCorrect: false,
        lastTs: 10,
        inWrong: true,
      }),
      prog('b1::2', 'b1', { favorite: true, favTs: 10 }),
    ]);

    const g = await createOrResumeSession('b1', 'seq', {});
    expect(g.items.length).toBe(4);

    const w = await createOrResumeSession('b1', 'wrong', { source: 'wrong' });
    expect(w.id).not.toBe(g.id);
    expect(w.mode).toBe('wrong');
    expect(w.items).toEqual(['b1::1']);
    const w2 = await createOrResumeSession('b1', 'wrong', { source: 'wrong' });
    expect(w2.id).toBe(w.id);

    const f = await createOrResumeSession('b1', 'fav', { source: 'fav' });
    expect(f.id).not.toBe(g.id);
    expect(f.id).not.toBe(w.id);
    expect(f.items).toEqual(['b1::2']);
    const f2 = await createOrResumeSession('b1', 'fav', { source: 'fav' });
    expect(f2.id).toBe(f.id);

    // 共享组再次进入仍复用 g（不被 wrong/fav 干扰）
    const g2 = await createOrResumeSession('b1', 'quick', {});
    expect(g2.id).toBe(g.id);
    expect(g2.mode).toBe('quick');

    // 带 source 的混合会话不参与共享：seq + source=wrong 不复用 g
    const mix = await createOrResumeSession('b1', 'seq', { source: 'wrong' });
    expect(mix.id).not.toBe(g.id);
    expect(mix.items).toEqual(['b1::1']);
    expect(await db.sessions.count()).toBe(4);
  });
});

/**
 * v1.6 C4（裁决 5）：新建会话的初始题号定位 —— 仅 `createOrResumeSession` 新建分支生效，
 * 共享组（seq/random/quick/chapter/type）+ 背题定位到「第一道未做」；hit 复用不重定位；
 * exam / wrong / fav / 带 source 的混合会话恒为 0。
 */
describe('v1.6 新建会话 index 定位到第一道未做', () => {
  const RAW5: BankFileQuestion[] = [
    { no: '1', type: 'A1', stem: 's1', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
    { no: '2', type: 'A1', stem: 's2', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
    { no: '3', type: 'A1', stem: 's3', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
    { no: '4', type: 'A1', stem: 's4', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
    { no: '5', type: 'A1', stem: 's5', options: ['甲', '乙', '丙', '丁'], answer: 'B', chapter: ['第一章'] },
  ];

  /** 造 5 题 + 前 n 题已有作答记录（attempts=1） */
  async function seedDone(n: number, extra: Partial<ProgressRow> = {}): Promise<void> {
    await seedBank('b1', RAW5);
    const rows: ProgressRow[] = [];
    for (let i = 1; i <= n; i++) {
      rows.push(
        prog(`b1::${i}`, 'b1', {
          attempts: 1,
          correctCount: 1,
          lastSelected: 'B',
          lastCorrect: true,
          lastTs: 1000 + i,
          ...extra,
        }),
      );
    }
    if (rows.length > 0) await db.progress.bulkPut(rows);
  }

  it('前 2 题已做 → quick 新会话 index=2、items 仍为全部 5 题、不写任何统计', async () => {
    await seedDone(2);
    const s = await createOrResumeSession('b1', 'quick', {});
    expect(s.items.length).toBe(5);
    expect(s.items).toEqual(['b1::1', 'b1::2', 'b1::3', 'b1::4', 'b1::5']);
    expect(s.index).toBe(2);
    // 只做读侧定位：不新增 attempts / daily，progress 行数不变
    expect(await db.attempts.count()).toBe(0);
    expect(await db.daily.count()).toBe(0);
    expect(await db.progress.count()).toBe(2);
  });

  it('全部 5 题已做 → 新会话 index=0（可从第 1 题逐题查看）', async () => {
    await seedDone(5);
    const s = await createOrResumeSession('b1', 'seq', {});
    expect(s.index).toBe(0);
    expect(s.items.length).toBe(5);
  });

  it('命中已有 active 共享会话 → 不重定位（index 保持 3，同 id）', async () => {
    await seedBank('b1', RAW5);
    const s = await createOrResumeSession('b1', 'seq', {});
    expect(s.index).toBe(0);
    await db.sessions.put({ ...s, index: 3 });
    // 之后才产生作答记录（例如其它入口做的题）
    await seedDone(2);

    const again = await createOrResumeSession('b1', 'quick', {});
    expect(again.id).toBe(s.id);
    expect(again.index).toBe(3);
    expect(again.items).toEqual(s.items);
    expect(await db.sessions.count()).toBe(1);
  });

  it('exam 新会话（有作答记录）→ index 恒 0', async () => {
    await seedDone(3);
    const ex = await createOrResumeSession('b1', 'exam', {});
    expect(ex.mode).toBe('exam');
    expect(ex.index).toBe(0);
    expect(ex.items.length).toBeGreaterThan(0);
  });

  it('wrong / fav 新会话（有作答记录）→ index 恒 0，且 items 仍按 source 过滤', async () => {
    await seedBank('b1', RAW5);
    await db.progress.bulkPut([
      prog('b1::1', 'b1', {
        attempts: 2,
        correctCount: 0,
        wrongCount: 2,
        lastSelected: 'A',
        lastCorrect: false,
        lastTs: 2000,
        inWrong: true,
      }),
      prog('b1::2', 'b1', { attempts: 1, lastSelected: 'B', lastCorrect: true, lastTs: 3000 }),
      prog('b1::4', 'b1', { favorite: true, favTs: 3000 }),
    ]);

    const w = await createOrResumeSession('b1', 'wrong', { source: 'wrong' });
    expect(w.items).toEqual(['b1::1']);
    expect(w.index).toBe(0);

    const f = await createOrResumeSession('b1', 'fav', { source: 'fav' });
    expect(f.items).toEqual(['b1::4']);
    expect(f.index).toBe(0);

    // 带 source 的混合会话同样不定位
    const mix = await createOrResumeSession('b1', 'quick', { source: 'wrong' });
    expect(mix.index).toBe(0);
    expect(mix.items).toEqual(['b1::1']);
  });

  it('背题（recite）新会话也定位到第一道未做（不接入已答态，仅题号定位）', async () => {
    await seedDone(2);
    const r = await createOrResumeSession('b1', 'recite', {});
    expect(r.mode).toBe('recite');
    expect(r.index).toBe(2);
    expect(r.items.length).toBe(5);
    // 背题仍不写任何作答记录
    expect(await db.attempts.count()).toBe(0);
    expect(await db.progress.count()).toBe(2);
  });
});
