/**
 * 自动本地备份生命周期 Hook：
 * 应用进入 ready（离开 Splash、内置题库就绪）后注册监听，每次加载写 1 份 open 快照、
 * 每次离场写 1 份 exit 快照。去重标记是模块级的，重挂载（StrictMode / 重试）不会重复写。
 */
import { useEffect } from 'react';
import { initAutoBackupLifecycle } from '../core/autobackup';

/** 注册自动备份生命周期；ready 为 false 时不做任何事 */
export function useAutoBackupLifecycle(ready: boolean): void {
  useEffect(() => {
    if (!ready) return undefined;
    return initAutoBackupLifecycle();
  }, [ready]);
}
