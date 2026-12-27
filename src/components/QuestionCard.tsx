/**
 * 题目卡片：材料卡 + 题干 + 选项 / 简答作答 + 结果条 + 解析。
 * 被 QuizPage（交互作答）与 ReviewPage / ExamResultPage（只读回顾）复用。
 */
import { useMemo } from 'react';
import { BookOpen, Check, CheckCircle2, Eye, FileText, Layers, X, XCircle } from 'lucide-react';
import type { Question } from '../types/models';
import { TYPE_LABEL } from '../types/models';
import { normalizeAnswer, optionLabel } from '../core/answer';
import { RichText } from './RichText';
import { OptionItem, type OptionState } from './OptionItem';

export interface QuestionCardProps {
  question: Question;
  /** 选择题：当前选中字母（如 'A' / 'AC'）；简答题：草稿文本或已提交记录 */
  selected?: string;
  /** 是否已判定 / 已回顾（true 时展示对错与解析） */
  submitted?: boolean;
  correct?: boolean | null;
  /** 只读回顾模式（显示全部答案与解析，不显示作答输入） */
  review?: boolean;
  /** 背题模式：直接展示正确答案与解析；不出现作答对错 / 尚未作答，选项不可点 */
  recite?: boolean;
  /** 提交后是否展开解析（练习模式由设置决定） */
  showExplain?: boolean;
  /** 解析折叠时点击「查看答案解析」 */
  onExpandExplain?: () => void;
  /** 是否可交互选择（默认 true） */
  interactive?: boolean;
  onSelect?: (letter: string) => void;
  /** 简答题 */
  essayDraft?: string;
  onEssayDraftChange?: (text: string) => void;
  essayRefOpen?: boolean;
  onToggleEssayRef?: () => void;
  onSelfRate?: (correct: boolean) => void;
}

function MaterialCard({ question }: { question: Question }): JSX.Element | null {
  if (question.materialKind === 'case' && question.materialText) {
    return (
      <div className="mb-3 rounded-2xl border border-amber-200/70 bg-amber-50/70 p-4">
        <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-amber-700">
          <FileText size={14} />
          病例材料
        </div>
        <RichText text={question.materialText} className="quiz-body text-slate-800" />
      </div>
    );
  }
  if (question.materialKind === 'shared' && question.sharedOptions && question.sharedOptions.length > 0) {
    const sameAsOptions =
      Array.isArray(question.options) &&
      question.options.length === question.sharedOptions.length &&
      question.sharedOptions.every((s, i) => s === question.options[i]);
    if (sameAsOptions) return null;
    return (
      <div className="mb-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-slate-500">
          <Layers size={14} />
          共用选项（本组题目共用，不可点击）
        </div>
        <div className="space-y-1.5">
          {question.sharedOptions.map((opt, i) => (
            <div
              key={i}
              className="flex items-start gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[14px] text-slate-700 ring-1 ring-slate-100"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-100 text-[11px] font-semibold text-slate-500">
                {optionLabel(i)}
              </span>
              <RichText text={opt} className="min-w-0 flex-1 leading-relaxed" emptyText="" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
}

function ExplanationCard({ question }: { question: Question }): JSX.Element {
  return (
    <div className="mt-3 rounded-2xl border border-slate-100 bg-slate-50/80 p-4">
      <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
        <BookOpen size={15} />
        答案解析
      </div>
      <RichText text={question.explanation} emptyText="暂无解析" className="quiz-body leading-relaxed text-slate-600" />
    </div>
  );
}

function EssayReferenceCard({ question }: { question: Question }): JSX.Element {
  return (
    <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
      <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-amber-700">
        <FileText size={15} />
        参考答案
      </div>
      <RichText text={question.refAnswer} emptyText="暂无参考答案" className="quiz-body leading-relaxed text-slate-800" />
    </div>
  );
}

export function QuestionCard({
  question,
  selected = '',
  submitted = false,
  correct = null,
  review = false,
  recite = false,
  showExplain = true,
  onExpandExplain,
  interactive = true,
  onSelect,
  essayDraft,
  onEssayDraftChange,
  essayRefOpen = false,
  onToggleEssayRef,
  onSelfRate,
}: QuestionCardProps): JSX.Element {
  const answerLetters = useMemo(() => normalizeAnswer(question.answer), [question.answer]);
  const selectedLetters = useMemo(
    () => (question.kind === 'choice' ? normalizeAnswer(selected) : ''),
    [question.kind, selected],
  );
  const isMulti = answerLetters.length > 1;
  // 背题模式：选项直接展示正确项（绿色），不需要任何"作答"态
  const judged = review || submitted || recite;
  // 背题模式解析恒定展开，忽略 autoShowExplain 与折叠按钮
  const explains = review || recite ? true : submitted && showExplain;
  const isEssay = question.kind === 'essay';
  /** 已进入回顾态但从未作答（如收藏题未做过）：展示中性提示而非「回答错误」（背题模式不适用） */
  const notAnswered = judged && correct === null && !recite;

  const optionState = (letter: string): OptionState => {
    if (judged) {
      if (answerLetters.includes(letter)) return 'correct';
      // 背题模式不因「上次所选」标红（v1.6 验收 41：只呈现正确项绿，其余中性）
      if (!recite && selectedLetters.includes(letter)) return 'wrong';
      return 'idle';
    }
    if (selectedLetters.includes(letter)) return 'selected';
    return 'idle';
  };

  const canClickOption = interactive && !judged && !isEssay && !!onSelect;

  return (
    <div>
      <MaterialCard question={question} />

      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="rounded-md bg-primary-50 px-1.5 py-0.5 text-[11px] font-medium text-primary-700">
            {TYPE_LABEL[question.type] ?? '未分类'}
          </span>
          {isMulti ? (
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-600">
              多选
            </span>
          ) : null}
          {question.materialKind === 'shared' ? (
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
              共用选项题
            </span>
          ) : null}
          {isEssay ? (
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
              简答/主观题
            </span>
          ) : null}
        </div>
        <RichText text={question.stem} emptyText="（题干为空）" className="quiz-body font-medium text-slate-900" />
      </div>

      {!isEssay ? (
        <div className="mt-3 space-y-2.5">
          {question.options.map((opt, i) => {
            const letter = optionLabel(i);
            return (
              <OptionItem
                key={`${question.key}-${i}`}
                index={i}
                content={opt}
                state={optionState(letter)}
                disabled={!canClickOption}
                onClick={canClickOption ? () => onSelect?.(letter) : undefined}
              />
            );
          })}
        </div>
      ) : null}

      {isEssay && !judged && interactive ? (
        <div className="mt-3 rounded-2xl border border-slate-100 bg-white p-3 shadow-card">
          <textarea
            value={essayDraft ?? ''}
            onChange={(e) => onEssayDraftChange?.(e.target.value)}
            placeholder="请在此写下你的答案（可先对照参考答案，再自评对错）"
            className="quiz-body min-h-[120px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-800 outline-none transition focus:border-primary-400 focus:bg-white"
          />
          <button
            type="button"
            onClick={() => onToggleEssayRef?.()}
            className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50 text-[13px] font-medium text-primary-700 transition active:scale-[0.98]"
          >
            <Eye size={16} />
            {essayRefOpen ? '收起参考答案' : '查看参考答案'}
          </button>
          {essayRefOpen ? (
            <>
              <EssayReferenceCard question={question} />
              {question.explanation ? <ExplanationCard question={question} /> : null}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSelfRate?.(true)}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-green-500 bg-green-50 text-[14px] font-semibold text-green-700 transition active:scale-[0.98]"
                >
                  <Check size={17} />
                  我答对了
                </button>
                <button
                  type="button"
                  onClick={() => onSelfRate?.(false)}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-red-500 bg-red-50 text-[14px] font-semibold text-red-700 transition active:scale-[0.98]"
                >
                  <X size={17} />
                  我答错了
                </button>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {isEssay && judged ? (
        <>
          {!recite ? (
            <div
              className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[14px] ${
                notAnswered
                  ? 'border-slate-200 bg-slate-50 text-slate-600'
                  : correct
                    ? 'border-green-200 bg-green-50 text-green-700'
                    : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {notAnswered ? (
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-400" />
              ) : correct ? (
                <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
              ) : (
                <XCircle size={18} className="mt-0.5 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {notAnswered ? '尚未作答' : correct ? '回答正确' : '回答错误'}
                </div>
                <div className="mt-0.5 text-[12px] opacity-90">
                  {notAnswered ? '可对照参考答案自我评估' : '简答题按自评结果计入统计'}
                </div>
              </div>
            </div>
          ) : null}
          {review && selected && selected !== '1' && selected !== '0' ? (
            <div className="mt-3 rounded-2xl border border-slate-100 bg-white p-4">
              <div className="mb-1 text-[13px] font-semibold text-slate-700">我的作答</div>
              <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-slate-600">
                {selected}
              </p>
            </div>
          ) : null}
          <EssayReferenceCard question={question} />
          {explains ? <ExplanationCard question={question} /> : null}
        </>
      ) : null}

      {!isEssay && judged ? (
        <>
          {!recite ? (
            <div
              className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[14px] ${
                notAnswered
                  ? 'border-slate-200 bg-slate-50 text-slate-600'
                  : correct
                    ? 'border-green-200 bg-green-50 text-green-700'
                    : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {notAnswered ? (
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-400" />
              ) : correct ? (
                <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
              ) : (
                <XCircle size={18} className="mt-0.5 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {notAnswered ? '尚未作答' : correct ? '回答正确' : '回答错误'}
                </div>
                <div className="mt-0.5 text-[13px] leading-relaxed opacity-90">
                  正确答案：<span className="font-semibold">{answerLetters || '—'}</span>
                  {!correct && !notAnswered ? (
                    <>
                      {' · '}你的答案：
                      <span className="font-semibold">{selectedLetters || '未作答'}</span>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-green-200 bg-green-50 px-3 py-2.5 text-[14px] text-green-700">
              正确答案：<span className="font-semibold">{answerLetters || '—'}</span>
            </div>
          )}
          {explains ? (
            <ExplanationCard question={question} />
          ) : onExpandExplain ? (
            <button
              type="button"
              onClick={onExpandExplain}
              className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-[13px] font-medium text-slate-600 transition active:scale-[0.98]"
            >
              <BookOpen size={15} />
              查看答案解析
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
