import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * v1.6 验收 41 / 缺陷回归锁：背题（recite）复用带 answers 的共享会话时，
 * 不得把「上次所选」当成选中项渲染（否则错误项被标红、正确项绿），
 * 背题下只能「正确项绿、其余中性」。
 *
 * 两处防御分别位于页面层（不传 selected）与题目卡层（recite 不因 selected 标红），
 * 这里以源码契约断言锁定，避免后续重构误删。
 */
const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('背题选项中性契约（缺陷回归锁）', () => {
  it('QuizPage：recite 时不向 QuestionCard 传上次所选（selected 恒为空串）', () => {
    const src = readSource('../../pages/QuizPage.tsx');
    expect(src).toMatch(/const selected = reciteMode \? '' : \(cell\?\.selected \?\? ''\);/);
    // 背题仍不进入已判定态（不写 answers / 不判分）
    expect(src).toContain('const judged = !examMode && !reciteMode &&');
  });

  it('QuestionCard：judged 分支仅在非 recite 时才把 selected 标为 wrong', () => {
    const src = readSource('../../components/QuestionCard.tsx');
    expect(src).toContain("if (answerLetters.includes(letter)) return 'correct';");
    expect(src).toContain("if (!recite && selectedLetters.includes(letter)) return 'wrong';");
  });
});
