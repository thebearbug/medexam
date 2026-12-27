/**
 * Sheet：底部弹层（遮罩点击关闭、内部滚动、安全区留白、注册返回栈）。
 */
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useBackHandler } from '../hooks/useBackStack';

export interface SheetProps {
  open: boolean;
  title?: string;
  onClose: () => void;
  /** 标题与关闭按钮之间的右侧插槽（如答题卡的模式切换分段控件）；不挤压标题 truncate */
  headerRight?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}

export function Sheet({ open, title, onClose, headerRight, children, footer }: SheetProps): JSX.Element | null {
  useBackHandler(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-center" role="dialog" aria-modal="true">
      <div className="animate-fade-in absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="animate-slide-up absolute bottom-0 left-1/2 flex max-h-[84vh] w-full max-w-[480px] -translate-x-1/2 flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between px-4 pb-1.5 pt-4">
          <h3 className="min-w-0 flex-1 truncate text-[16px] font-semibold text-slate-900">{title ?? ''}</h3>
          {headerRight ? (
            <div className="mr-2 flex shrink-0 items-center">{headerRight}</div>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition active:scale-95 active:bg-slate-100"
          >
            <X size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
        {footer ? (
          <div
            className="shrink-0 border-t border-slate-100 bg-white px-4 pt-3"
            style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}
          >
            {footer}
          </div>
        ) : (
          <div className="shrink-0" style={{ height: 'env(safe-area-inset-bottom)' }} />
        )}
      </div>
    </div>
  );
}
