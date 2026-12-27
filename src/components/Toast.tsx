/**
 * Toast：顶部轻提示（1.8s 自动消失、不阻塞点击、同一时刻仅显示一条）。
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, XCircle } from 'lucide-react';

export type ToastType = 'info' | 'success' | 'error';

interface ToastState {
  id: number;
  message: string;
  type: ToastType;
}

interface ToastContextValue {
  show: (message: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextValue>({ show: () => undefined });

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);

  const show = useCallback((message: string, type: ToastType = 'info'): void => {
    const msg = String(message ?? '').trim();
    if (!msg) return;
    seqRef.current += 1;
    setToast({ id: seqRef.current, message: msg, type });
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 1800);
  }, []);

  const value = useMemo<ToastContextValue>(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex justify-center px-4 pt-[max(14px,env(safe-area-inset-top))]">
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className={`animate-toast-in flex max-w-[420px] items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-medium leading-snug text-white shadow-lg ${
              toast.type === 'error'
                ? 'bg-red-600'
                : toast.type === 'success'
                  ? 'bg-green-600'
                  : 'bg-slate-800/95'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : toast.type === 'error' ? (
              <XCircle size={16} className="shrink-0" />
            ) : (
              <Info size={16} className="shrink-0" />
            )}
            <span className="min-w-0 break-words">{toast.message}</span>
          </div>
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}
