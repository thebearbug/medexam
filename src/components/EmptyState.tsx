/**
 * 空状态：图标 + 标题 + 描述 + 可选操作按钮。
 */
import type { ReactNode } from 'react';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps): JSX.Element {
  return (
    <div
      className={`flex flex-col items-center justify-center px-6 py-12 text-center ${className ?? ''}`}
    >
      {icon ? (
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 text-slate-400">
          {icon}
        </div>
      ) : null}
      <p className="mt-4 text-[15px] font-medium text-slate-700">{title}</p>
      {description ? (
        <p className="mt-1.5 max-w-[280px] text-[13px] leading-relaxed text-slate-400">{description}</p>
      ) : null}
      {action ? <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}
