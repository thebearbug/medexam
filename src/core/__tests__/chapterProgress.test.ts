import { describe, expect, it } from 'vitest';
import { aggregateChapterProgress } from '../chapterProgress';
import { buildChapterTree } from '../chapters';
import { normalizeQuestion } from '../answer';
import { UNCLASSIFIED_CHAPTER_LABEL } from '../../types/models';
import type { ChapterNode } from '../chapters';
import type { BankFileQuestion, ProgressRow, QKey, Question } from '../../types/models';

let seq = 0;

/** 构造一道题（章节为路径数组；no 全局递增保证 key 唯一） */
function q(chapter: string[], bankId = 'b1'): Question {
  seq += 1;
  const raw: BankFileQuestion = {
    no: String(seq),
    type: 'A1',
    stem: `题干${seq}`,
    options: ['甲', '乙', '丙', '丁'],
    answer: 'A',
    chapter,
  };
  return normalizeQuestion(raw, bankId, seq);
}

/** 构造 progress 行（默认未作答） */
function p(key: QKey, over: Partial<ProgressRow> = {}): ProgressRow {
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

function mapOf(...rows: ProgressRow[]): Map<string, ProgressRow> {
  const m = new Map<string, ProgressRow>();
  for (const r of rows) m.set(r.key, r);
  return m;
}

const correct = (key: QKey): ProgressRow => p(key, { attempts: 1, correctCount: 1, lastCorrect: true, lastTs: 1 });
const wrong = (key: QKey): ProgressRow => p(key, { attempts: 1, wrongCount: 1, lastCorrect: false, lastTs: 1, inWrong: true });

describe('aggregateChapterProgress（v1.5 章节目录进度聚合，纯函数）', () => {
  it('1) 单题答对：total=1, done=1, correct=1, wrong=0', () => {
    const question = q(['第一章']);
    const stat = aggregateChapterProgress([question], mapOf(correct(question.key)));
    expect(stat.get('第一章')).toEqual({ total: 1, done: 1, correct: 1, wrong: 0 });
  });

  it('2) 全部未答（无 progress 行）：done/correct/wrong 全 0，total=N', () => {
    const qs = [q(['第一章']), q(['第一章']), q(['第一章'])];
    const stat = aggregateChapterProgress(qs, mapOf());
    expect(stat.get('第一章')).toEqual({ total: 3, done: 0, correct: 0, wrong: 0 });
  });

  it('3) 5 题 3 对 2 错：done=5, correct=3, wrong=2（恒等式 done === correct + wrong）', () => {
    const qs = [q(['第一章']), q(['第一章']), q(['第一章']), q(['第一章']), q(['第一章'])];
    const map = mapOf(
      correct(qs[0].key),
      correct(qs[1].key),
      correct(qs[2].key),
      wrong(qs[3].key),
      wrong(qs[4].key),
    );
    const s = aggregateChapterProgress(qs, map).get('第一章');
    expect(s).toEqual({ total: 5, done: 5, correct: 3, wrong: 2 });
    expect(s?.done).toBe((s?.correct ?? 0) + (s?.wrong ?? 0));
  });

  it('4) 混合（1 对 1 错 3 未答）：total=5, done=2, correct=1, wrong=1', () => {
    const qs = [q(['第一章']), q(['第一章']), q(['第一章']), q(['第一章']), q(['第一章'])];
    const map = mapOf(correct(qs[0].key), wrong(qs[1].key));
    expect(aggregateChapterProgress(qs, map).get('第一章')).toEqual({
      total: 5,
      done: 2,
      correct: 1,
      wrong: 1,
    });
  });

  it('5) attempts=0 且 lastCorrect=false（重做重置的「仅收藏」行）→ 记未答，不误判成红', () => {
    const question = q(['第一章']);
    const favOnly = p(question.key, { attempts: 0, lastCorrect: false, favorite: true, favTs: 10 });
    expect(aggregateChapterProgress([question], mapOf(favOnly)).get('第一章')).toEqual({
      total: 1,
      done: 0,
      correct: 0,
      wrong: 0,
    });
  });

  it('6) inWrong=true 但 lastCorrect=true → 记 correct、不计错', () => {
    const question = q(['第一章']);
    const row = p(question.key, {
      attempts: 2,
      correctCount: 1,
      wrongCount: 1,
      lastCorrect: true,
      lastSelected: 'A',
      lastTs: 2,
      inWrong: true,
    });
    expect(aggregateChapterProgress([question], mapOf(row)).get('第一章')).toEqual({
      total: 1,
      done: 1,
      correct: 1,
      wrong: 0,
    });
  });

  it('7) mastered / favorite / correctCount / wrongCount 不影响任何值', () => {
    const a = q(['第一章']);
    const b = q(['第一章']);
    const map = mapOf(
      p(a.key, { attempts: 3, correctCount: 3, wrongCount: 0, lastCorrect: true, mastered: true, favorite: true, favTs: 9 }),
      p(b.key, { attempts: 0, lastCorrect: true, mastered: true, favorite: true, favTs: 9 }),
    );
    // a：已答且最近答对 → correct；b：attempts=0 → 未答（即使 mastered/favorite/lastCorrect 为 true）
    expect(aggregateChapterProgress([a, b], map).get('第一章')).toEqual({
      total: 2,
      done: 1,
      correct: 1,
      wrong: 0,
    });
  });

  it('8) 多次作答只看最近一次：attempts=5 / correctCount=4 / wrongCount=1 / lastCorrect=false → 1 题记错', () => {
    const question = q(['第一章']);
    const row = p(question.key, {
      attempts: 5,
      correctCount: 4,
      wrongCount: 1,
      lastCorrect: false,
      lastSelected: 'B',
      lastTs: 5,
    });
    expect(aggregateChapterProgress([question], mapOf(row)).get('第一章')).toEqual({
      total: 1,
      done: 1,
      correct: 0,
      wrong: 1,
    });
  });

  it('9) 多级聚合：A / B / C 有题、父节点 directCount=0 仍得子树累计', () => {
    const qs = [q(['A', 'B', 'C']), q(['A', 'B', 'C']), q(['A', 'B'])];
    const map = mapOf(correct(qs[0].key), wrong(qs[1].key));
    const stat = aggregateChapterProgress(qs, map);
    expect(stat.get('A / B / C')).toEqual({ total: 2, done: 2, correct: 1, wrong: 1 });
    expect(stat.get('A / B')).toEqual({ total: 3, done: 2, correct: 1, wrong: 1 });
    expect(stat.get('A')).toEqual({ total: 3, done: 2, correct: 1, wrong: 1 });
    // 单题直接挂在 A
    const qs2 = [q(['A', 'B', 'C'])];
    const stat2 = aggregateChapterProgress(qs2, mapOf());
    expect(stat2.get('A')).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
    expect(stat2.get('A / B')).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
  });

  it('10) 两子章 6 + 4 题（3/6 与 2/4 已答）→ 父 total=10, done=5；子章各自正确', () => {
    const childA: Question[] = [];
    const childB: Question[] = [];
    for (let i = 0; i < 6; i++) childA.push(q(['循环系统疾病', '心脏']));
    for (let i = 0; i < 4; i++) childB.push(q(['循环系统疾病', '血管']));
    const map = mapOf(
      correct(childA[0].key),
      correct(childA[1].key),
      wrong(childA[2].key),
      correct(childB[0].key),
      correct(childB[1].key),
    );
    const stat = aggregateChapterProgress([...childA, ...childB], map);
    expect(stat.get('循环系统疾病')).toEqual({ total: 10, done: 5, correct: 4, wrong: 1 });
    expect(stat.get('循环系统疾病 / 心脏')).toEqual({ total: 6, done: 3, correct: 2, wrong: 1 });
    expect(stat.get('循环系统疾病 / 血管')).toEqual({ total: 4, done: 2, correct: 2, wrong: 0 });
  });

  it('11) 未分类章节（chapter: []）独立成条，两节点合计 = 总题数', () => {
    const u1 = q([]);
    const u2 = q([]);
    const n1 = q(['第一章']);
    const map = mapOf(correct(u1.key), wrong(n1.key));
    const stat = aggregateChapterProgress([u1, u2, n1], map);
    expect(stat.get(UNCLASSIFIED_CHAPTER_LABEL)).toEqual({ total: 2, done: 1, correct: 1, wrong: 0 });
    expect(stat.get('第一章')).toEqual({ total: 1, done: 1, correct: 0, wrong: 1 });
    expect(stat.size).toBe(2);
    expect((stat.get(UNCLASSIFIED_CHAPTER_LABEL)?.total ?? 0) + (stat.get('第一章')?.total ?? 0)).toBe(3);
  });

  it('12) 空题库 / 空 progressMap：空题库返回 size 0 且不抛错；有题但无 progress 也行', () => {
    expect(aggregateChapterProgress([], new Map()).size).toBe(0);
    const one = q(['第一章']);
    expect(aggregateChapterProgress([one], new Map()).get('第一章')).toEqual({
      total: 1,
      done: 0,
      correct: 0,
      wrong: 0,
    });
  });

  it('13) 与 node.count 全树一致：buildChapterTree 递归遍历，stat.total === node.count + 每节点都有 stat', () => {
    const qs: Question[] = [
      q(['内科学']),
      q(['内科学', '呼吸系统疾病']),
      q(['内科学', '呼吸系统疾病', '肺炎']),
      q(['内科学', '呼吸系统疾病', '哮喘']),
      q(['内科学', '循环系统疾病']),
      q(['内科学', '循环系统疾病', '心力衰竭']),
      q(['外科学']),
      q(['外科学', '普外科']),
      q([]),
      q([]),
    ];
    const map = mapOf(correct(qs[0].key), wrong(qs[2].key), correct(qs[5].key));
    const stats = aggregateChapterProgress(qs, map);
    const tree = buildChapterTree(qs);
    let nodes = 0;
    const walk = (list: ChapterNode[]): void => {
      for (const node of list) {
        nodes += 1;
        const s = stats.get(node.key);
        expect(s, `节点 ${node.key} 应有 stat`).toBeDefined();
        expect(s?.total).toBe(node.count);
        expect(s?.done).toBe((s?.correct ?? 0) + (s?.wrong ?? 0));
        expect(s?.done ?? 0).toBeLessThanOrEqual(s?.total ?? 0);
        walk(node.children);
      }
    };
    walk(tree);
    expect(nodes).toBe(stats.size);
    expect(tree.reduce((n, node) => n + node.count, 0)).toBe(qs.length);
  });

  it('14) 相邻前缀不误并：呼吸系统疾病 / 呼吸系统疾病X、A / B 与 AB 互不累加', () => {
    const a = q(['呼吸系统疾病']);
    const b = q(['呼吸系统疾病X']);
    const ab = q(['A', 'B']);
    const flat = q(['AB']);
    const stat = aggregateChapterProgress([a, b, ab, flat], mapOf(correct(a.key)));
    expect(stat.get('呼吸系统疾病')).toEqual({ total: 1, done: 1, correct: 1, wrong: 0 });
    expect(stat.get('呼吸系统疾病X')).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
    expect(stat.get('AB')).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
    expect(stat.get('A')).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
    expect(stat.get('A / B')).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
    // 反向：给 呼吸系统疾病X 的题记绿，不影响 呼吸系统疾病
    expect(
      aggregateChapterProgress([a, b], mapOf(correct(b.key))).get('呼吸系统疾病'),
    ).toEqual({ total: 1, done: 0, correct: 0, wrong: 0 });
  });

  it('15) 纯函数约定：不修改入参、不触 DB（无 await / db / indexedDB）', () => {
    const qs = [q(['第一章']), q(['第一章', '第一节']), q(['第二章'])];
    const map = mapOf(correct(qs[0].key), wrong(qs[1].key));
    const qsBefore = JSON.stringify(qs);
    const mapBefore = JSON.stringify([...map.entries()]);
    const stat = aggregateChapterProgress(qs, map);
    expect(JSON.stringify(qs)).toBe(qsBefore);
    expect(JSON.stringify([...map.entries()])).toBe(mapBefore);
    expect(stat.size).toBeGreaterThan(0);
    // 同一输入重复调用结果一致（无隐藏状态）
    expect(aggregateChapterProgress(qs, map)).toEqual(stat);
    // 源码守卫：不依赖 DB / 异步
    const src = aggregateChapterProgress.toString();
    expect(src).not.toMatch(/\bdb\b/);
    expect(src).not.toMatch(/indexedDB/);
    expect(src).not.toMatch(/\basync\b/);
    expect(src).not.toMatch(/\bawait\b/);
  });
});
