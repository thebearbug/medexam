/**
 * 题目列表项：错题本 / 收藏夹 / 搜索结果共用。
 */
import type { ReactNode } from 'react';
import { Check, Circle } from 'lucide-react';
import type { ProgressRow, Question } from '../types/models';
import { TYPE_LABEL } from '../types/models';
import { chapterKey } from '../core/chapters';
import { formatDateTimeShort, stripHtmlTags } from '../core/utils';

export interface QuestionListItemProps {
  question?: Question;
  progress?: ProgressRow;
  /** 全部题库视图时展示来源题库名 */
  bankName?: string;
  onClick?: () => void;
  right?: ReactNode;
  /** 批量管理：显示勾选框 */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  className?: string;
}

export function QuestionListItem({
  question,
  progress,
  bankName,
  onClick,
  right,
  selectable = false,
  selected = false,
  onToggleSelect,
  className,
}: QuestionListItemProps): JSX.Element {
  const stemText = question ? stripHtmlTags(question.stem) : '';
  const chapterText = question && question.chapter.length > 0 ? chapterKey(question.chapter) : '未分类章节';
  const typeLabel = question ? TYPE_LABEL[question.type] ?? '未分类' : '';
  return (
    <div
      className={`flex items-start gap-2.5 rounded-2xl border border-slate-100 bg-white p-3.5 shadow-card ${
        className ?? ''
      }`}
    >
      {selectable ? (
        <button
          type="button"
          aria-label="选择"
          onClick={onToggleSelect}
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
            selected
              ? 'border-primary-600 bg-primary-600 text-white'
              : 'border-slate-300 bg-white text-transparent'
          }`}
        >
          {selected ? <Check size={15} strokeWidth={3} /> : <Circle size={10} />}
        </button>
      ) : null}

      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        className="min-w-0 flex-1 text-left disabled:cursor-default"
      >
        <p className="line-clamp-2 text-[14px] leading-snug text-slate-800">
          {stemText || '（题干为空或题目已删除）'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
          {bankName ? (
            <span className="rounded bg-primary-50 px-1.5 py-0.5 font-medium text-primary-600">
              {bankName}
            </span>
          ) : null}
          {typeLabel ? (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">{typeLabel}</span>
          ) : null}
          <span className="max-w-[160px] truncate">{chapterText}</span>
          {progress && progress.wrongCount > 0 ? (
            <span className="font-medium text-red-500">错 {progress.wrongCount} 次</span>
          ) : null}
          {progress && progress.mastered ? (
            <span className="rounded bg-green-50 px-1.5 py-0.5 font-medium text-green-600">已掌握</span>
          ) : null}
          {progress && progress.lastTs > 0 ? (
            <span>{formatDateTimeShort(progress.lastTs)}</span>
          ) : null}
        </div>
      </button>

      {right ? <div className="flex shrink-0 items-center gap-1">{right}</div> : null}
    </div>
  );
}
