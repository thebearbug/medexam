/**
 * Dialog：居中确认弹窗（支持 danger 变体、自定义内容、loading 态）。
 */
import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useBackHandler } from '../hooks/useBackStack';

export interface DialogProps {
  open: boolean;
  title: string;
  message?: string;
  children?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  loading?: boolean;
  hideCancel?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function Dialog({
  open,
  title,
  message,
  children,
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
  loading = false,
  hideCancel = false,
  onConfirm,
  onCancel,
}: DialogProps): JSX.Element | null {
  useBackHandler(open, onCancel);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center px-6" role="dialog" aria-modal="true">
      <div className="animate-fade-in absolute inset-0 bg-slate-900/45" onClick={loading ? undefined : onCancel} />
      <div className="animate-pop-in relative w-full max-w-[340px] rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start gap-2.5">
          {danger ? (
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
              <AlertTriangle size={18} />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-semibold leading-snug text-slate-900">{title}</h3>
            {message ? (
              <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-slate-500">{message}</p>
            ) : null}
          </div>
        </div>
        {children ? <div className="mt-3">{children}</div> : null}
        <div className="mt-5 flex gap-2.5">
          {!hideCancel ? (
            <button
              type="button"
              disabled={loading}
              onClick={onCancel}
              className="h-11 flex-1 rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 transition active:scale-[0.98] disabled:opacity-50"
            >
              {cancelText}
            </button>
          ) : null}
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`h-11 flex-1 rounded-xl text-[14px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60 ${
              danger ? 'bg-red-600' : 'bg-primary-600'
            }`}
          >
            {loading ? '处理中…' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
