/**
 * 会话计时 hook：active 为 true 时累计毫秒数（每秒刷新展示）。
 * 页面卸载/切后台时可通过 getMs() 取到精确累计值并写回会话。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ElapsedTimer {
  /** 当前累计毫秒（每秒更新） */
  ms: number;
  /** 实时读取精确累计毫秒（含未结算片段） */
  getMs: () => number;
  /** 清零 */
  reset: () => void;
}

export function useElapsedTimer(active: boolean): ElapsedTimer {
  const accumRef = useRef(0);
  const startRef = useRef<number | null>(null);
  const [ms, setMs] = useState(0);

  const getMs = useCallback((): number => {
    const running = startRef.current != null ? Date.now() - startRef.current : 0;
    return accumRef.current + running;
  }, []);

  useEffect(() => {
    if (!active) {
      if (startRef.current != null) {
        accumRef.current += Date.now() - startRef.current;
        startRef.current = null;
      }
      setMs(accumRef.current);
      return undefined;
    }
    startRef.current = Date.now();
    const id = window.setInterval(() => setMs(getMs()), 1000);
    return () => {
      window.clearInterval(id);
      if (startRef.current != null) {
        accumRef.current += Date.now() - startRef.current;
        startRef.current = null;
      }
    };
  }, [active, getMs]);

  const reset = useCallback((): void => {
    accumRef.current = 0;
    startRef.current = active ? Date.now() : null;
    setMs(0);
  }, [active]);

  return { ms, getMs, reset };
}
