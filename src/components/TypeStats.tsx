/**
 * 题型统计列表：题量 / 已做 / 正确率进度条。可点击跳转题型练习。
 */
import { ChevronRight } from 'lucide-react';
import type { TypeStat } from '../types/models';
import { TYPE_LABEL } from '../types/models';
import { formatPercent } from '../core/utils';

export interface TypeStatsProps {
  stats: TypeStat[];
  onSelect?: (type: string) => void;
  emptyText?: string;
}

function barColor(accuracy: number): string {
  if (accuracy >= 80) return 'bg-green-500';
  if (accuracy >= 60) return 'bg-primary-500';
  return 'bg-amber-500';
}

export function TypeStats({ stats, onSelect, emptyText = '暂无题型统计' }: TypeStatsProps): JSX.Element {
  if (!stats || stats.length === 0) {
    return <p className="py-5 text-center text-[13px] text-slate-400">{emptyText}</p>;
  }
  return (
    <div className="space-y-2.5">
      {stats.map((s) => {
        const label = TYPE_LABEL[s.type] ?? (s.type || '未分类');
        const pct = Math.max(0, Math.min(100, s.accuracy));
        return (
          <button
            key={s.type || 'blank'}
            type="button"
            disabled={!onSelect}
            onClick={onSelect ? () => onSelect(s.type) : undefined}
            className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-white px-3 py-2.5 text-left transition active:scale-[0.995] disabled:cursor-default"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-slate-800">{label}</span>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {s.total} 题 · 已做 {s.done}
                  {s.attempts > 0 ? ` · ${formatPercent(s.accuracy)}` : ''}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${s.attempts > 0 ? barColor(s.accuracy) : 'bg-slate-200'}`}
                  style={{ width: `${s.attempts > 0 ? Math.max(pct, 2) : 0}%` }}
                />
              </div>
            </div>
            {onSelect ? <ChevronRight size={16} className="shrink-0 text-slate-300" /> : null}
          </button>
        );
      })}
    </div>
  );
}
