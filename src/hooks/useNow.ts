/**
 * 定时刷新的当前时间（倒计时 / 计时展示用）。
 */
import { useEffect, useState } from 'react';

export function useNow(intervalMs = 1000): number {
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  useEffect(() => {
    const step = Math.max(100, intervalMs);
    const id = window.setInterval(() => setNowTs(Date.now()), step);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return nowTs;
}
