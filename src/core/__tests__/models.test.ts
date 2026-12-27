import { describe, expect, it } from 'vitest';
import { MODE_DESC, MODE_LABEL, MODE_ORDER, TYPE_LABEL, TYPE_ORDER } from '../../types/models';

describe('模式常量（v1.1：背题 / 快刷）', () => {
  it('MODE_ORDER 共 9 项，recite / quick 位于 random 之后、chapter 之前', () => {
    expect(MODE_ORDER.length).toBe(9);
    expect([...MODE_ORDER]).toEqual([
      'seq',
      'random',
      'recite',
      'quick',
      'chapter',
      'type',
      'wrong',
      'fav',
      'exam',
    ]);
    expect(MODE_ORDER.indexOf('recite')).toBe(2);
    expect(MODE_ORDER.indexOf('quick')).toBe(3);
    expect(MODE_ORDER.indexOf('random')).toBe(1);
    expect(MODE_ORDER.indexOf('chapter')).toBe(4);
    expect(MODE_ORDER.indexOf('exam')).toBe(8);
  });

  it('MODE_LABEL / MODE_DESC 覆盖全部模式且每个键文案非空', () => {
    expect(Object.keys(MODE_LABEL).sort()).toEqual([...MODE_ORDER].sort());
    expect(Object.keys(MODE_DESC).sort()).toEqual([...MODE_ORDER].sort());
    for (const m of MODE_ORDER) {
      expect(MODE_LABEL[m].trim().length).toBeGreaterThan(0);
      expect(MODE_DESC[m].trim().length).toBeGreaterThan(0);
    }
    expect(MODE_LABEL.recite).toBe('背题模式');
    expect(MODE_LABEL.quick).toBe('快刷模式');
    expect(MODE_DESC.recite).toBe('直接显示正确答案与解析，快速记忆；不计入答题统计');
    expect(MODE_DESC.quick).toBe('选完立即判分：答对自动下一题，答错停下看解析');
    // v1.4：random 文案说明「同范围接着上次进度、需重新洗牌先重做」
    expect(MODE_DESC.random).toContain('重做');
    expect(MODE_DESC.random).toContain('继续');
  });

  it('题型顺序不受影响（仍为 7 项且有文案）', () => {
    expect(TYPE_ORDER.length).toBe(7);
    expect([...TYPE_ORDER]).toEqual(['A1', 'A2', 'A3', 'A4', 'B', 'X', 'J']);
    for (const t of TYPE_ORDER) {
      expect((TYPE_LABEL[t] ?? '').trim().length).toBeGreaterThan(0);
    }
  });
});
