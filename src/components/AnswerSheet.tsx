/**
 * 答题卡：题号宫格 + 状态色（未做/做对/做错/已答/当前）+「只看错题」筛选（v1.4）。
 *
 * v1.6：`answers` 传入的是**合并口径**字典（共享组含全局历史判定），因此
 * 统计行 / 宫格着色 / 「只看错题」筛选天然同源一致（错题 = 红格）。
 * exam / wrong / fav / recite 的既有分支与文案保持不变。
 */
import { countWrong, sheetRows } from '../core/sheetView';
import type { QKey, SessionAnswer } from '../types/models';

/**
 * 答题卡标题右侧的「作答模式」分段控件：固定三项 快刷 | 顺序 | 背题。
 * 选中项为 primary-600 胶囊 + 白字；点已选中项不回调（由父组件保证幂等）。
 */
export type SheetModeValue = 'quick' | 'seq' | 'recite';

export interface AnswerSheetModeSwitchProps {
  value: SheetModeValue;
  disabled?: boolean;
  onChange: (v: SheetModeValue) => void;
}

const MODE_SWITCH_ITEMS: ReadonlyArray<readonly [SheetModeValue, string]> = [
  ['quick', '快刷'],
  ['seq', '顺序'],
  ['recite', '背题'],
];

export function AnswerSheetModeSwitch({
  value,
  disabled = false,
  onChange,
}: AnswerSheetModeSwitchProps): JSX.Element {
  return (
    <div className="inline-flex shrink-0 items-center gap-0 rounded-full border border-slate-200 bg-white p-0.5">
      {MODE_SWITCH_ITEMS.map(([v, label]) => {
        const active = value === v;
        return (
          <button
            key={v}
            type="button"
            data-mode={v}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => {
              if (active || disabled) return;
              onChange(v);
            }}
            className={`whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-medium leading-none transition ${
              active ? 'bg-primary-600 text-white' : 'text-slate-500 active:bg-slate-100'
            } disabled:opacity-50`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export interface AnswerSheetProps {
  items: QKey[];
  answers: Record<QKey, SessionAnswer>;
  current: number;
  /** 模拟考模式：已答统一蓝色，不显示对错 */
  exam?: boolean;
  /** 背题模式：题号全部中性（仅当前题高亮），统计行不显示已答/正确/错误 */
  recite?: boolean;
  /** 只看错题（受控，父组件持有；默认 false） */
  onlyWrong?: boolean;
  /** 切换「只看错题」开关（不传则不响应；不落库、不关弹层、不 Toast） */
  onToggleOnlyWrong?: () => void;
  /**
   * v1.7：错题重练开关态（受控，父组件持有；缺省 false）。
   * ⚠️ 重练答案不进本组件的统计 / 宫格（`answers` 仍为合并口径）。
   */
  retryOn?: boolean;
  /** v1.7：切换错题重练；不传 → 不渲染重练按钮 */
  onToggleRetry?: () => void;
  onJump: (index: number) => void;
}

export function AnswerSheet({
  items,
  answers,
  current,
  exam = false,
  recite = false,
  onlyWrong = false,
  onToggleOnlyWrong,
  retryOn = false,
  onToggleRetry,
  onJump,
}: AnswerSheetProps): JSX.Element {
  let answered = 0;
  let right = 0;
  let wrong = 0;
  for (const key of items) {
    const ans = answers[key];
    if (!ans) continue;
    if (exam) {
      if (ans.selected !== '') answered++;
    } else if (ans.correct !== null) {
      answered++;
      if (ans.correct) right++;
      else wrong++;
    }
  }
  const total = items.length;
  const unanswered = total - answered;
  /** 只看错题口径：本次会话已答错的题数（独立计算，不混用 progress.inWrong） */
  const wrongCount = countWrong(items, answers);
  const rows = sheetRows(items, answers, onlyWrong);
  const showEmpty = onlyWrong && wrongCount === 0;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-500">
        {recite ? (
          <span>
            共 {total} 题 · 背题模式不计入统计
          </span>
        ) : exam ? (
          <>
            <span>
              已答 <b className="text-primary-600">{answered}</b>
            </span>
            <span>
              未答 <b className="text-slate-700">{unanswered}</b>
            </span>
          </>
        ) : (
          <>
            <span>
              已答 <b className="text-slate-700">{answered}</b>
            </span>
            <span>
              正确 <b className="text-green-600">{right}</b>
            </span>
            <span>
              错误 <b className="text-red-600">{wrong}</b>
            </span>
            <span>
              未做 <b className="text-slate-500">{unanswered}</b>
            </span>
          </>
        )}
      </div>

      {/* 只看错题筛选（模拟考不显示；独占一行，不与标题行的模式分段控件重叠） */}
      {!exam ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <button
            type="button"
            data-filter="wrong"
            aria-pressed={onlyWrong}
            onClick={() => onToggleOnlyWrong?.()}
            className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-medium leading-none transition active:scale-95 ${
              onlyWrong
                ? 'border-primary-600 bg-primary-600 text-white'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            只看错题
          </button>
          <span className="whitespace-nowrap text-[11px] text-slate-400">
            错题 {wrongCount} 题 · 共 {total} 题
          </span>
          {/* v1.7（C11）：必须是本 div 的最后一个子节点（在右侧小字 span 之后） */}
          {onlyWrong && !recite && wrongCount > 0 && onToggleRetry ? (
            <button
              type="button"
              data-action="retry-wrong"
              aria-pressed={retryOn}
              onClick={() => onToggleRetry()}
              className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-medium leading-none transition active:scale-95 ${
                retryOn
                  ? 'border-primary-600 bg-primary-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              错题重练
            </button>
          ) : null}
        </div>
      ) : null}

      {showEmpty ? (
        <div className="rounded-xl border border-slate-100 bg-slate-50 py-8 text-center text-[13px] text-slate-400">
          本次练习暂无错题
        </div>
      ) : (
      <div className="grid grid-cols-5 gap-2">
        {rows.map(({ key, index: i }) => {
          const ans = answers[key];
          const isCurrent = i === current;
          // v1.6：宫格状态口径（data-* 只增不改既有 class / 文本）
          const state = !ans
            ? 'unanswered'
            : ans.correct === true
              ? 'correct'
              : ans.correct === false
                ? 'wrong'
                : (ans.selected ?? '') !== ''
                  ? 'judging'
                  : 'unanswered';
          let cls =
            'border-slate-200 bg-slate-50 text-slate-500'; // 未做
          if (onlyWrong) {
            // 只看错题：宫格内一律错题红（含背题下的历史错题，v1.4 A5）
            cls = 'border-red-300 bg-red-50 text-red-700';
          } else if (recite) {
            // 背题：全部题号中性，不出现红绿对错色
            cls = 'border-slate-200 bg-slate-50 text-slate-600';
          } else if (exam) {
            if (ans && ans.selected !== '') cls = 'border-primary-200 bg-primary-50 text-primary-700';
          } else if (ans && ans.correct === true) {
            cls = 'border-green-300 bg-green-50 text-green-700';
          } else if (ans && ans.correct === false) {
            cls = 'border-red-300 bg-red-50 text-red-700';
          }
          return (
            <button
              key={`${key}-${i}`}
              type="button"
              onClick={() => onJump(i)}
              data-state={state}
              data-answered={state === 'correct' || state === 'wrong' ? '1' : '0'}
              className={`relative flex h-10 items-center justify-center rounded-lg border text-[13px] font-medium transition active:scale-95 ${cls} ${
                isCurrent ? 'ring-2 ring-primary-500 ring-offset-1' : ''
              }`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-400">
        {!recite ? (
          <span className="flex items-center gap-1">
            <i className="inline-block h-3 w-3 rounded border border-slate-200 bg-slate-50" />
            未做
          </span>
        ) : null}
        {recite ? null : exam ? (
          <span className="flex items-center gap-1">
            <i className="inline-block h-3 w-3 rounded border border-primary-200 bg-primary-50" />
            已答
          </span>
        ) : (
          <>
            <span className="flex items-center gap-1">
              <i className="inline-block h-3 w-3 rounded border border-green-300 bg-green-50" />
              正确
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-3 w-3 rounded border border-red-300 bg-red-50" />
              错误
            </span>
          </>
        )}
        <span className="flex items-center gap-1">
          <i className="inline-block h-3 w-3 rounded border-2 border-primary-500 bg-white" />
          当前题
        </span>
      </div>
    </div>
  );
}
