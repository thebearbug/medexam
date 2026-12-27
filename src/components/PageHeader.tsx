/**
 * 二级页顶部栏：返回按钮 + 标题 + 右侧插槽；吸顶并适配刘海安全区。
 */
import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
  /** 是否吸顶（默认 true） */
  sticky?: boolean;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  onBack,
  right,
  sticky = true,
  className,
}: PageHeaderProps): JSX.Element {
  return (
    <header
      className={`${sticky ? 'sticky top-0' : ''} z-20 border-b border-slate-100 bg-white/95 backdrop-blur ${
        className ?? ''
      }`}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="flex h-12 items-center gap-1 px-2">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="返回"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-700 transition active:scale-95 active:bg-slate-100"
          >
            <ChevronLeft size={24} />
          </button>
        ) : (
          <div className="w-1.5 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-semibold leading-tight text-slate-900">{title}</h1>
          {subtitle ? (
            <p className="truncate text-[11px] leading-tight text-slate-400">{subtitle}</p>
          ) : null}
        </div>
        {right ? <div className="flex shrink-0 items-center gap-1 pr-1">{right}</div> : <div className="w-1.5" />}
      </div>
    </header>
  );
}
