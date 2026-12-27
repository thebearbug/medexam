/**
 * 题库卡片（题库列表页）。
 */
import { BookOpen, CheckCircle2 } from 'lucide-react';
import type { Bank, BankStats } from '../types/models';
import { formatPercent } from '../core/utils';

export interface BankCardProps {
  bank: Bank;
  stats: BankStats;
  onClick: () => void;
}

export function BankCard({ bank, stats, onClick }: BankCardProps): JSX.Element {
  const total = Math.max(0, stats.qcount || bank.qcount || 0);
  const done = Math.max(0, Math.min(stats.doneCount, total));
  const progress = total > 0 ? (done / total) * 100 : 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-2xl border border-slate-100 bg-white p-4 text-left shadow-card transition active:scale-[0.995]"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600">
          <BookOpen size={22} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[16px] font-semibold text-slate-900">{bank.name}</h3>
            {bank.builtin ? (
              <span className="shrink-0 rounded-md bg-primary-50 px-1.5 py-0.5 text-[10px] font-medium text-primary-600">
                内置
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-slate-400">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">{bank.subject || '未分类'}</span>
            <span>共 {total} 题</span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[18px] font-semibold leading-none text-primary-600">
            {stats.attempts > 0 ? formatPercent(stats.accuracy) : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">正确率</div>
        </div>
      </div>

      {bank.description ? (
        <p className="mt-2 line-clamp-1 text-[12px] text-slate-400">{bank.description}</p>
      ) : null}

      <div className="mt-3">
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-primary-500 transition-all"
            style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[12px] text-slate-400">
          <span>
            已做 <span className="font-medium text-slate-600">{done}</span> / {total} 题
          </span>
          <span className="flex items-center gap-1">
            {stats.wrongCount > 0 ? (
              <>
                <span className="text-red-500">错题 {stats.wrongCount}</span>
                <span>·</span>
              </>
            ) : null}
            {stats.favCount > 0 ? (
              <>
                <span className="text-amber-500">收藏 {stats.favCount}</span>
                <span>·</span>
              </>
            ) : null}
            <span className="flex items-center gap-0.5">
              <CheckCircle2 size={12} />
              {stats.attempts} 次作答
            </span>
          </span>
        </div>
      </div>
    </button>
  );
}
