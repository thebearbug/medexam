import { describe, expect, it } from 'vitest';
import {
  buildExamDefaults,
  computeExamResult,
  defaultTypeRatios,
  drawExamQuestions,
  examRemainingSec,
  isExamExpired,
  sanitizeExamConfig,
} from '../exam';
import type { Question, Session, SessionAnswer } from '../../types/models';

function q(order: number, type: string, patch: Partial<Question> = {}): Question {
  return {
    key: `e::${order}`,
    bankId: 'e',
    order,
    no: String(order),
    type: type as Question['type'],
    kind: 'choice',
    stem: `题${order}`,
    options: ['甲', '乙', '丙', '丁'],
    answer: 'A',
    chapter: [],
    ...patch,
  };
}

function makeSession(items: string[], answers: Record<string, SessionAnswer>): Session {
  return {
    id: 's1',
    bankId: 'e',
    mode: 'exam',
    filter: {},
    signature: 'sig',
    items,
    index: 0,
    answers,
    exam: { count: items.length, durationSec: 3600 },
    deadlineAt: 0,
    status: 'active',
    startedAt: 1,
    updatedAt: 1,
    elapsedMs: 0,
  };
}

describe('drawExamQuestions', () => {
  it('只抽选择题（简答题不参与抽题）', () => {
    const scope = [
      q(0, 'A1'),
      q(1, 'A1', { kind: 'essay', options: [], answer: '' }),
      q(2, 'A2'),
      q(3, 'A1'),
    ];
    const out = drawExamQuestions(scope, { count: 10, durationSec: 60 });
    expect(out.length).toBe(3);
    expect(out.every((x) => x.kind === 'choice')).toBe(true);
    expect(out.some((x) => x.key === 'e::1')).toBe(false);
  });

  it('全是简答题时返回空数组', () => {
    const scope = [q(0, 'J', { kind: 'essay', options: [], answer: '' })];
    expect(drawExamQuestions(scope, { count: 10, durationSec: 60 })).toEqual([]);
  });

  it('题量不超过可用题数且不重复', () => {
    const scope = Array.from({ length: 10 }, (_, i) => q(i, 'A1'));
    const out = drawExamQuestions(scope, { count: 4, durationSec: 600 });
    expect(out.length).toBe(4);
    expect(new Set(out.map((x) => x.key)).size).toBe(4);

    const all = drawExamQuestions(scope, { count: 100, durationSec: 600 });
    expect(all.length).toBe(10);
    expect(drawExamQuestions(scope, { count: 0, durationSec: 600 })).toEqual([]);
  });

  it('按题型权重分配（最大余数补足）', () => {
    const scope = [
      ...Array.from({ length: 6 }, (_, i) => q(i, 'A1')),
      ...Array.from({ length: 6 }, (_, i) => q(100 + i, 'A2')),
    ];
    const out = drawExamQuestions(scope, {
      count: 6,
      durationSec: 600,
      typeRatios: { A1: 3, A2: 1 },
    });
    expect(out.length).toBe(6);
    const a1 = out.filter((x) => x.type === 'A1').length;
    const a2 = out.filter((x) => x.type === 'A2').length;
    expect(a1).toBe(5);
    expect(a2).toBe(1);
  });

  it('权重为 0 的题型不抽', () => {
    const scope = [
      ...Array.from({ length: 3 }, (_, i) => q(i, 'A1')),
      ...Array.from({ length: 5 }, (_, i) => q(100 + i, 'A2')),
    ];
    const out = drawExamQuestions(scope, {
      count: 3,
      durationSec: 600,
      typeRatios: { A1: 0, A2: 1 },
    });
    expect(out.length).toBe(3);
    expect(out.every((x) => x.type === 'A2')).toBe(true);
  });

  it('权重题型题量不足时从剩余题池补齐', () => {
    const scope = [
      ...Array.from({ length: 2 }, (_, i) => q(i, 'A1')),
      ...Array.from({ length: 5 }, (_, i) => q(100 + i, 'A2')),
    ];
    const out = drawExamQuestions(scope, {
      count: 4,
      durationSec: 600,
      typeRatios: { A1: 10, A2: 0 },
    });
    expect(out.length).toBe(4);
    expect(out.filter((x) => x.type === 'A1').length).toBe(2);
    expect(out.filter((x) => x.type === 'A2').length).toBe(2);
  });
});

describe('computeExamResult', () => {
  it('未答=错、多选须完全一致、score=round(100*对/总, 1)、用时不超过时长', () => {
    const qs = new Map<string, Question>([
      ['e::1', q(1, 'A1', { answer: 'A' })],
      ['e::2', q(2, 'X', { answer: 'AB' })],
      ['e::3', q(3, 'A2', { answer: 'C' })],
    ]);
    const session: Session = {
      ...makeSession(['e::1', 'e::2', 'e::3'], {
        'e::1': { selected: 'A', correct: null, ts: 1 },
        'e::2': { selected: 'A', correct: null, ts: 1 },
      }),
      exam: { count: 3, durationSec: 10 },
      elapsedMs: 15000,
    };
    const res = computeExamResult(session, qs);
    expect(res.total).toBe(3);
    expect(res.correctCount).toBe(1);
    expect(res.score).toBe(33.3);
    expect(res.accuracy).toBe(33.3);
    expect(res.answeredCount).toBe(2);
    expect(res.usedMs).toBe(10000);
    expect(res.results['e::1']).toBe(true);
    expect(res.results['e::2']).toBe(false);
    expect(res.results['e::3']).toBe(false);
    expect(res.perType.map((t) => t.type)).toEqual(['A1', 'A2', 'X']);
    expect(res.perType.find((t) => t.type === 'A1')?.accuracy).toBe(100);
    expect(res.perType.find((t) => t.type === 'A2')?.total).toBe(1);
  });

  it('60 题对 44 → 得分 73.3、正确率 73.3', () => {
    const qs = new Map<string, Question>();
    const keys: string[] = [];
    const answers: Record<string, SessionAnswer> = {};
    for (let i = 0; i < 60; i++) {
      const key = `m::${i}`;
      keys.push(key);
      qs.set(key, q(1, 'A1', { key, answer: 'A' }));
      if (i < 44) answers[key] = { selected: 'A', correct: null, ts: 1 };
    }
    const res = computeExamResult(makeSession(keys, answers), qs);
    expect(res.score).toBe(73.3);
    expect(res.accuracy).toBe(73.3);
    expect(res.correctCount).toBe(44);
    expect(res.answeredCount).toBe(44);
  });

  it('空会话安全返回 0 分', () => {
    const res = computeExamResult(makeSession([], {}), new Map());
    expect(res.total).toBe(0);
    expect(res.score).toBe(0);
    expect(res.perType).toEqual([]);
  });
});

describe('模拟考时间判定', () => {
  it('examRemainingSec 向上取整且最小 0', () => {
    const now = 1_000_000;
    expect(examRemainingSec({ deadlineAt: now + 1500 }, now)).toBe(2);
    expect(examRemainingSec({ deadlineAt: now + 60000 }, now)).toBe(60);
    expect(examRemainingSec({ deadlineAt: now - 5000 }, now)).toBe(0);
  });

  it('isExamExpired：到期为 true，未到期/非考试为 false', () => {
    const now = 1_000_000;
    expect(isExamExpired({ mode: 'exam', deadlineAt: now - 1 }, now)).toBe(true);
    expect(isExamExpired({ mode: 'exam', deadlineAt: now + 1000 }, now)).toBe(false);
    expect(isExamExpired({ mode: 'seq', deadlineAt: now - 1 }, now)).toBe(false);
    expect(isExamExpired({ mode: 'exam' }, now)).toBe(false);
  });
});

describe('配置辅助', () => {
  it('defaultTypeRatios 忽略简答题（J）', () => {
    expect(defaultTypeRatios({ A1: 50, A2: 50, J: 10 })).toEqual({ A1: 5, A2: 5 });
    expect(defaultTypeRatios({})).toEqual({});
    expect(defaultTypeRatios(undefined)).toEqual({});
  });

  it('buildExamDefaults：题量取可用数并夹在 1..60', () => {
    const cfg = buildExamDefaults({ qcount: 120, typeCounts: { A1: 100, J: 20 } }, 12);
    expect(cfg.count).toBe(12);
    expect(cfg.durationSec).toBe(3600);
    expect(cfg.typeRatios).toEqual({ A1: 10 });

    expect(buildExamDefaults({ qcount: 500, typeCounts: {} }, 500).count).toBe(60);
    expect(buildExamDefaults(undefined, undefined).count).toBe(1);
  });

  it('sanitizeExamConfig 夹取非法值', () => {
    const cfg = sanitizeExamConfig({
      count: 0,
      durationSec: 5,
      typeRatios: { A1: -3, X: 99999 },
    });
    expect(cfg).toBeDefined();
    expect(cfg?.count).toBe(1);
    expect(cfg?.durationSec).toBe(30);
    expect(cfg?.typeRatios).toEqual({ A1: 0, X: 1000 });
    expect(sanitizeExamConfig(undefined)).toBeUndefined();
  });
});
