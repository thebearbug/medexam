/**
 * AppContext：全局设置 + 数据库就绪状态 + 字体变量注入。
 * 不保存业务数据（业务数据全部通过 useLiveQuery 读取 Dexie）。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { dbReady } from '../db/db';
import { normalizeSettings, patchSettings as repoPatchSettings } from '../db/repo';
import { DEFAULT_SETTINGS, FONT_SIZES } from '../types/models';
import type { Settings } from '../types/models';
import { clamp } from '../core/utils';
import { useSettings } from '../hooks/useSettings';

export interface AppContextValue {
  settings: Settings;
  /** Dexie 是否已打开 */
  ready: boolean;
  patchSettings: (patch: Partial<Settings>) => Promise<Settings>;
}

const fallbackSettings = normalizeSettings(DEFAULT_SETTINGS);

const AppContext = createContext<AppContextValue>({
  settings: fallbackSettings,
  ready: false,
  patchSettings: async () => fallbackSettings,
});

export function AppProvider({ children }: { children: ReactNode }): JSX.Element {
  const settings = useSettings();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    dbReady()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch((err) => {
        console.error('[medexam] 数据库打开失败', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const idx = clamp(Math.round(settings.fontSize), 0, FONT_SIZES.length - 1);
    const size = FONT_SIZES[idx] ?? FONT_SIZES[2];
    document.documentElement.style.setProperty('--q-font-size', `${size}px`);
  }, [settings.fontSize]);

  const patchSettings = useCallback(async (patch: Partial<Settings>): Promise<Settings> => {
    return repoPatchSettings(patch);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({ settings, ready, patchSettings }),
    [settings, ready, patchSettings],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  return useContext(AppContext);
}
