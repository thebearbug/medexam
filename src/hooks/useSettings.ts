/**
 * 全局设置 hook（基于 kv 的 useLiveQuery，写入后自动刷新）。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings, normalizeSettings } from '../db/repo';
import { DEFAULT_SETTINGS } from '../types/models';
import type { Settings } from '../types/models';

export function useSettings(): Settings {
  const fallback = normalizeSettings(DEFAULT_SETTINGS);
  const settings = useLiveQuery(() => getSettings(), [], fallback);
  return settings ?? fallback;
}
