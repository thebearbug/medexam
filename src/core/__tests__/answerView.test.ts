import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_CELL,
  answerCellOf,
  buildMergedAnswers,
  countStats,
  firstUnansweredIndex,
  nextOpenIndex,
  retryCellOf,
  shouldMergeGlobal,
} from '../answerView';
import type { PracticeMode, ProgressRow, QKey, SessionAnswer } from '../../types/models';

function prog(key: string, over: Partial<ProgressRow> = {}): ProgressRow {
  return {
    key,
    bankId: 'b1',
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

function map(rows: ProgressRow[]): Map<QKey, ProgressRow> {
  const m = new Map<QKey, ProgressRow>();
  for (const r of rows) m.set(r.key, r);
  return m;
}

function ans(selected: string, correct: boolean | null, ts = 1): SessionAnswer {
  return { selected, correct, ts };
}

const MERGE_MODES: PracticeMode[] = ['seq', 'random', 'quick', 'chapter', 'type'];

describe('shouldMergeGlobal（v1.6 C1 / 裁决 2）', () => {
  it('共享组且无 source → 合并（seq/random/quick/chapter/type）', () => {
    for (const m of MERGE_MODES) {
      expect(shouldMergeGlobal(m, {})).toBe(true);
      expect(shouldMergeGlobal(m, undefined)).toBe(true);
      expect(shouldMergeGlobal(m, null)).toBe(true);
    }
  });

  it('recite 背题不合并（零视觉变更）', () => {
    expect(shouldMergeGlobal('recite', {})).toBe(false);
    expect(shouldMergeGlobal('recite', undefined)).toBe(false);
  });

  it('exam / wrong / fav 不合并', () => {
    expect(shouldMergeGlobal('exam', {})).toBe(false);
    expect(shouldMergeGlobal('wrong', { source: 'wrong' })).toBe(false);
    expect(shouldMergeGlobal('fav', { source: 'fav' })).toBe(false);
  });

  it('带 source 的混合会话不合并（mode∈G 但 filter.source 有值）', () => {
    expect(shouldMergeGlobal('quick', { source: 'wrong' })).toBe(false);
    expect(shouldMergeGlobal('type', { source: 'fav' })).toBe(false);
    expect(shouldMergeGlobal('seq', { source: 'wrong', chapters: ['A'] })).toBe(false);
  });

  it('source === all 视为不限来源 → 仍合并', () => {
    expect(shouldMergeGlobal('seq', { source: 'all' })).toBe(true);
  });
});

describe('answerCellOf（四级优先：会话已判定 → 全局已答 → 会话草稿 → 未做）', () => {
  it('会话已判定优先于更旧的全局记录（返回会话答案）', () => {
    const cell = answerCellOf('b1::1', ans('B', true, 100), prog('b1::1', { attempts: 2, lastSelected: 'A', lastCorrect: false, lastTs: 50 }), true);
    expect(cell).toEqual({ key: 'b1::1', status: 'correct', selected: 'B', correct: true, source: 'session', ts: 100 });
  });

  it('全局记录更新（progress.lastTs 更大）→ 取全局记录', () => {
    const cell = answerCellOf('b1::1', ans('B', true, 50), prog('b1::1', { attempts: 1, lastSelected: 'A', lastCorrect: false, lastTs: 100 }), true);
    expect(cell.status).toBe('wrong');
    expect(cell.source).toBe('progress');
    expect(cell.selected).toBe('A');
    expect(cell.correct).toBe(false);
  });

  it('时间戳相等 → 会话答案优先（>=）', () => {
    const cell = answerCellOf('b1::1', ans('B', true, 100), prog('b1::1', { attempts: 1, lastSelected: 'A', lastCorrect: false, lastTs: 100 }), true);
    expect(cell.source).toBe('session');
    expect(cell.status).toBe('correct');
  });

  it('无会话答案 + 全局已答对 → correct / progress / 取 lastSelected', () => {
    const cell = answerCellOf('b1::1', undefined, prog('b1::1', { attempts: 1, lastSelected: 'B', lastCorrect: true, lastTs: 10 }), true);
    expect(cell).toEqual({ key: 'b1::1', status: 'correct', selected: 'B', correct: true, source: 'progress', ts: 10 });
  });

  it('无会话答案 + 全局已答错 → wrong / progress', () => {
    const cell = answerCellOf('b1::1', undefined, prog('b1::1', { attempts: 3, lastSelected: 'AC', lastCorrect: false, lastTs: 20 }), true);
    expect(cell.status).toBe('wrong');
    expect(cell.correct).toBe(false);
    expect(cell.selected).toBe('AC');
    expect(cell.source).toBe('progress');
  });

  it('attempts=0 但已收藏（重做后的残留行）→ 未做（v1.5 B2 同口径）', () => {
    const cell = answerCellOf('b1::1', undefined, prog('b1::1', { attempts: 0, favorite: true, lastSelected: 'A', lastCorrect: true, lastTs: 99 }), true);
    expect(cell.status).toBe('unanswered');
    expect(cell.source).toBe('none');
    expect(cell.selected).toBe('');
  });

  it('useGlobal=false（exam/wrong/fav/混合会话）→ 忽略全局记录', () => {
    const cell = answerCellOf('b1::1', undefined, prog('b1::1', { attempts: 2, lastSelected: 'A', lastCorrect: true, lastTs: 10 }), false);
    expect(cell.status).toBe('unanswered');
    expect(cell.source).toBe('none');
  });

  it('会话草稿（correct=null, selected 非空）→ judging（可继续操作）', () => {
    const cell = answerCellOf('b1::1', ans('A', null, 30), undefined, true);
    expect(cell.status).toBe('judging');
    expect(cell.correct).toBeNull();
    expect(cell.selected).toBe('A');
    expect(cell.source).toBe('session');
  });

  it('会话草稿 + 全局已答 + 合并 → 走全局记录（② 优先于 ③）', () => {
    const cell = answerCellOf('b1::1', ans('A', null, 10), prog('b1::1', { attempts: 1, lastSelected: 'B', lastCorrect: true, lastTs: 20 }), true);
    expect(cell.status).toBe('correct');
    expect(cell.source).toBe('progress');
    expect(cell.selected).toBe('B');
  });

  it('会话空草稿（selected 为空、未判定）→ 未做，但 key 保留', () => {
    const cell = answerCellOf('b1::7', ans('', null, 5), undefined, true);
    expect(cell.status).toBe('unanswered');
    expect(cell.key).toBe('b1::7');
    expect(cell).toEqual({ ...EMPTY_CELL, key: 'b1::7' });
  });

  it('历史异常行（attempts>0 且 lastSelected 为空）→ 视为已答、按 lastCorrect 着色、无选中项、无 NaN', () => {
    const cell = answerCellOf('b1::1', undefined, prog('b1::1', { attempts: 2, lastSelected: '', lastCorrect: true, lastTs: 40 }), true);
    expect(cell.status).toBe('correct');
    expect(cell.selected).toBe('');
    expect(cell.correct).toBe(true);
    expect(cell.source).toBe('progress');
    expect(Number.isNaN(cell.ts)).toBe(false);
  });

  it('progress.attempts 缺失（脏数据）→ 视为未做，不抛错', () => {
    const dirty = { key: 'b1::1', bankId: 'b1' } as unknown as ProgressRow;
    const cell = answerCellOf('b1::1', undefined, dirty, true);
    expect(cell.status).toBe('unanswered');
  });
});

describe('buildMergedAnswers（与 answerCellOf 同构的合并字典）', () => {
  const ITEMS: QKey[] = ['b1::1', 'b1::2', 'b1::3', 'b1::4', 'b1::5'];

  it('逐题与 answerCellOf 完全同构（correct / selected 一致）', () => {
    const sessionAnswers: Record<QKey, SessionAnswer> = {
      'b1::1': ans('B', true, 100), // 会话已判定（早于全局）
      'b1::2': ans('A', null, 10), // 草稿 + 全局已答 → 全局
      'b1::3': ans('C', null, 20), // 纯草稿
      'b1::4': ans('D', false, 30), // 会话已判定（晚于全局）
    };
    const progressByKey = map([
      prog('b1::1', { attempts: 1, lastSelected: 'A', lastCorrect: false, lastTs: 50 }),
      prog('b1::2', { attempts: 1, lastSelected: 'B', lastCorrect: true, lastTs: 80 }),
      prog('b1::4', { attempts: 1, lastSelected: 'A', lastCorrect: true, lastTs: 25 }),
      prog('b1::5', { attempts: 1, lastSelected: 'C', lastCorrect: false, lastTs: 90 }), // 仅全局
    ]);
    const merged = buildMergedAnswers(ITEMS, sessionAnswers, progressByKey, true);
    for (const key of ITEMS) {
      const cell = answerCellOf(key, sessionAnswers[key], progressByKey.get(key), true);
      const m = merged[key];
      expect(m ? m.correct : null).toBe(cell.correct);
      expect(m ? m.selected : '').toBe(cell.selected);
    }
    // 关键点复核：b1::2 在字典里是「全局已答对」而不是草稿
    expect(merged['b1::2']).toEqual({ selected: 'B', correct: true, ts: 80 });
    expect(merged['b1::3']).toEqual(ans('C', null, 20));
    expect(merged['b1::5']).toEqual({ selected: 'C', correct: false, ts: 90 });
  });

  it('只注入 items 范围内的 key（progress 多出的行不出现）', () => {
    const progressByKey = map([
      prog('b1::1', { attempts: 1, lastSelected: 'A', lastCorrect: true, lastTs: 1 }),
      prog('b9::9', { attempts: 1, lastSelected: 'A', lastCorrect: true, lastTs: 1 }),
    ]);
    const merged = buildMergedAnswers(['b1::1'], {}, progressByKey, true);
    expect(Object.keys(merged)).toEqual(['b1::1']);
    expect(merged['b9::9']).toBeUndefined();
  });

  it('useGlobal=false → 等于会话 answers 在 items 内的切片（不注入历史）', () => {
    const sessionAnswers: Record<QKey, SessionAnswer> = {
      'b1::1': ans('B', true, 5),
      'b1::3': ans('C', null, 6),
      'b9::9': ans('A', false, 7),
    };
    const progressByKey = map([prog('b1::2', { attempts: 1, lastSelected: 'A', lastCorrect: true, lastTs: 1 })]);
    const merged = buildMergedAnswers(ITEMS, sessionAnswers, progressByKey, false);
    expect(merged).toEqual({ 'b1::1': ans('B', true, 5), 'b1::3': ans('C', null, 6) });
  });

  it('空 items / 空 answers / 空 progress → 空字典', () => {
    expect(buildMergedAnswers([], undefined, undefined, true)).toEqual({});
    expect(buildMergedAnswers(ITEMS, undefined, undefined, true)).toEqual({});
  });

  it('会话条目原样保留（含 selfRated 等附加字段）', () => {
    const selfRated: SessionAnswer = { selected: '我的作答', correct: false, ts: 3, selfRated: true };
    const merged = buildMergedAnswers(['b1::1'], { 'b1::1': selfRated }, undefined, true);
    expect(merged['b1::1']).toBe(selfRated);
  });
});

describe('countStats（统计口径：correct !== null 才算已答）', () => {
  it('5 题 3 对 2 错 → answered 5 / accuracy 60', () => {
    const items = ['k1', 'k2', 'k3', 'k4', 'k5'];
    const answers: Record<QKey, SessionAnswer> = {
      k1: ans('A', true),
      k2: ans('A', true),
      k3: ans('A', true),
      k4: ans('A', false),
      k5: ans('A', false),
    };
    expect(countStats(items, answers)).toEqual({
      total: 5,
      answered: 5,
      correct: 3,
      wrong: 2,
      unanswered: 0,
      accuracy: 60,
    });
  });

  it('含 judging 与未答 → 不计入已答，unanswered 正确', () => {
    const items = ['k1', 'k2', 'k3'];
    const answers: Record<QKey, SessionAnswer> = { k1: ans('A', true), k2: ans('B', null) };
    expect(countStats(items, answers)).toEqual({
      total: 3,
      answered: 1,
      correct: 1,
      wrong: 0,
      unanswered: 2,
      accuracy: 100,
    });
  });

  it('空 items → 全 0，无 NaN / Infinity', () => {
    const s = countStats([], {});
    expect(s).toEqual({ total: 0, answered: 0, correct: 0, wrong: 0, unanswered: 0, accuracy: 0 });
    expect(Number.isFinite(s.accuracy)).toBe(true);
  });

  it('1/3 正确率 → 33.3（一位小数）', () => {
    const items = ['k1', 'k2', 'k3'];
    const answers: Record<QKey, SessionAnswer> = {
      k1: ans('A', true),
      k2: ans('A', false),
      k3: ans('A', false),
    };
    expect(countStats(items, answers).accuracy).toBe(33.3);
  });

  it('answers 中的多余 key 不影响统计（只遍历 items）', () => {
    expect(countStats(['k1'], { k1: ans('A', true), k9: ans('A', false) })).toEqual({
      total: 1,
      answered: 1,
      correct: 1,
      wrong: 0,
      unanswered: 0,
      accuracy: 100,
    });
  });
});

describe('firstUnansweredIndex（新会话初始题号）', () => {
  const items = ['k1', 'k2', 'k3', 'k4', 'k5'];

  it('前 3 题已答 → 3', () => {
    const progressByKey = map([
      prog('k1', { attempts: 1 }),
      prog('k2', { attempts: 2 }),
      prog('k3', { attempts: 1 }),
      prog('k4', { attempts: 0 }),
    ]);
    expect(firstUnansweredIndex(items, progressByKey)).toBe(3);
  });

  it('全部已答 → 0；空 items → 0；progress 未给 → 0', () => {
    const all = map(items.map((k) => prog(k, { attempts: 1 })));
    expect(firstUnansweredIndex(items, all)).toBe(0);
    expect(firstUnansweredIndex([], all)).toBe(0);
    expect(firstUnansweredIndex(items, undefined)).toBe(0);
  });

  it('attempts=0 的行（重做残留 / 仅收藏）不算已答 → 返回该下标', () => {
    const progressByKey = map([prog('k1', { attempts: 1 }), prog('k2', { attempts: 0, favorite: true })]);
    expect(firstUnansweredIndex(items, progressByKey)).toBe(1);
  });
});

describe('nextOpenIndex（自动下一题目标 = 下一道未做）', () => {
  const items = ['k1', 'k2', 'k3', 'k4', 'k5'];

  it('跳过中间已答题（合并口径）', () => {
    const progressByKey = map([
      prog('k1', { attempts: 1, lastCorrect: true, lastTs: 1 }),
      prog('k2', { attempts: 1, lastCorrect: false, lastTs: 2 }),
      prog('k3', { attempts: 1, lastCorrect: true, lastTs: 3 }),
    ]);
    expect(nextOpenIndex(items, {}, progressByKey, true, 1)).toBe(3);
    expect(nextOpenIndex(items, {}, progressByKey, true, 0)).toBe(3);
  });

  it('judging 草稿视为可做', () => {
    const sessionAnswers: Record<QKey, SessionAnswer> = { k2: ans('A', null, 1) };
    expect(nextOpenIndex(items, sessionAnswers, undefined, true, 1)).toBe(1);
  });

  it('from 越界 / 全部已答 → -1', () => {
    const all = map(items.map((k) => prog(k, { attempts: 1, lastTs: 1 })));
    expect(nextOpenIndex(items, {}, all, true, 0)).toBe(-1);
    expect(nextOpenIndex(items, {}, undefined, true, 5)).toBe(-1);
    expect(nextOpenIndex(items, {}, undefined, true, 99)).toBe(-1);
  });

  it('useGlobal=false 时已做过的历史题仍可做（不跳过）', () => {
    const all = map(items.map((k) => prog(k, { attempts: 1, lastTs: 1 })));
    expect(nextOpenIndex(items, {}, all, false, 0)).toBe(0);
  });

  it('负 from 归一为 0', () => {
    expect(nextOpenIndex(items, {}, undefined, true, -5)).toBe(0);
  });
});

describe('纯函数约定（不写库、不改入参）', () => {
  it('调用前后 items / sessionAnswers / progressByKey 均未被修改', () => {
    const items = ['k1', 'k2', 'k3'];
    const sessionAnswers: Record<QKey, SessionAnswer> = { k1: ans('A', null, 1), k2: ans('B', true, 2) };
    const progressByKey = map([prog('k2', { attempts: 1, lastSelected: 'C', lastCorrect: false, lastTs: 9 })]);
    const snapItems = JSON.stringify(items);
    const snapAns = JSON.stringify(sessionAnswers);
    const snapProg = JSON.stringify(Array.from(progressByKey.entries()));

    answerCellOf('k1', sessionAnswers.k1, progressByKey.get('k2'), true);
    buildMergedAnswers(items, sessionAnswers, progressByKey, true);
    countStats(items, sessionAnswers);
    firstUnansweredIndex(items, progressByKey);
    nextOpenIndex(items, sessionAnswers, progressByKey, true, 0);

    expect(JSON.stringify(items)).toBe(snapItems);
    expect(JSON.stringify(sessionAnswers)).toBe(snapAns);
    expect(JSON.stringify(Array.from(progressByKey.entries()))).toBe(snapProg);
  });

  it('模块不依赖 db / repo（纯函数，可被任意层引用）', () => {
    const src = readFileSync(fileURLToPath(new URL('../answerView.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/from '\.\.\/db/);
    expect(src).not.toMatch(/repo/);
    expect(src).not.toMatch(/dexie/);
  });
});

/**
 * v1.7：错题重练的临时答案 → AnswerCell（纯函数，零写库）。
 */
describe('retryCellOf（v1.7 重练答案视图）', () => {
  it('1. 未重练（undefined）→ undefined', () => {
    expect(retryCellOf('k', undefined)).toBeUndefined();
  });

  it('2. 重练答对 → correct / source=session', () => {
    expect(retryCellOf('k', { selected: 'A', correct: true, ts: 1 })).toEqual({
      key: 'k',
      status: 'correct',
      selected: 'A',
      correct: true,
      source: 'session',
      ts: 1,
    });
  });

  it('3. 重练答错 → wrong', () => {
    const cell = retryCellOf('k', { selected: 'A', correct: false, ts: 2 });
    expect(cell?.status).toBe('wrong');
    expect(cell?.correct).toBe(false);
    expect(cell?.source).toBe('session');
  });

  it('4. 已选未判定 → judging；空选择 → unanswered（不把清空的多选当草稿）', () => {
    expect(retryCellOf('k', { selected: 'AB', correct: null, ts: 3 })?.status).toBe('judging');
    const empty = retryCellOf('k', { selected: '', correct: null, ts: 3 });
    expect(empty?.status).toBe('unanswered');
    expect(empty?.selected).toBe('');
    expect(empty?.correct).toBeNull();
  });
});
