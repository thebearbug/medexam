/**
 * 滚动位置记忆（v1.7，纯函数 + 存储封装）。不读写 DB。
 *
 * 存储：localStorage 键 `medexam.ui.scroll`（复用 uiMemory 的安全读写；上限 20 条，按写入顺序 LRU 淘汰最旧）。
 * 键 = react-router 的 location.key（历史条目级唯一）：POP 回退能命中老 key，重新进入 / 前进是新 key。
 */
import { readUiState, removeUiState, writeUiState } from './uiMemory';

/** 命名空间内的键名（`uiKey('scroll')` === `medexam.ui.scroll`） */
export const SCROLL_STORE_KEY = 'scroll';
/** 最多保留的条目数（PRD E4「环形上限 20 条」） */
export const SCROLL_MAX_ENTRIES = 20;
/** 恒置顶前缀：答题页（滚动由切题回顶独占）与成绩页（PRD E4 明确不纳入） */
export const HARD_TOP_PREFIXES: readonly string[] = ['/quiz/', '/exam-result/'];

/** 单条滚动记录 */
export interface ScrollEntry {
  /** 恢复目标 scrollY（px） */
  y: number;
  /** 写入时的 pathname + search（path 不同不恢复） */
  path: string;
}

/** key（location.key）→ 滚动记录 */
export type ScrollStore = Record<string, ScrollEntry>;

/** `${pathname}${search || ''}` */
export function scrollPathOf(pathname: string, search: string): string {
  return `${String(pathname ?? '')}${search || ''}`;
}

/** 该路由是否允许恢复滚动（命中 HARD_TOP_PREFIXES → false，恒置顶） */
export function shouldRestoreScroll(pathname: string): boolean {
  const p = String(pathname ?? '');
  return !HARD_TOP_PREFIXES.some((pre) => p === pre || p.startsWith(pre));
}

/** 归一化滚动位置：非有限 / 负 → 0；其余四舍五入 */
export function normalizeScrollY(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  return Math.round(n);
}

/** 把任意值清洗成合法 store（非对象 / 数组 / 坏字段 → 丢弃） */
function sanitizeStore(v: unknown): ScrollStore {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: ScrollStore = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!k) continue;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const o = raw as Record<string, unknown>;
    out[k] = { y: normalizeScrollY(o.y), path: String(o.path ?? '') };
  }
  return out;
}

/** 解析存储字符串：损坏 / 非对象 / 数组 → {} */
export function parseScrollStore(raw: string | null | undefined): ScrollStore {
  if (raw == null || raw === '') return {};
  try {
    return sanitizeStore(JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
}

/** 序列化 store（失败 → '{}'） */
export function serializeScrollStore(store: ScrollStore): string {
  try {
    const s = JSON.stringify(store ?? {});
    return typeof s === 'string' ? s : '{}';
  } catch {
    return '{}';
  }
}

/**
 * 纯函数：写入一条记录并裁剪到 max 条（同 key 覆盖并把该 key 移到末尾 = 最新）。
 * @returns 新对象（原对象不修改）
 */
export function putScrollEntry(
  store: ScrollStore,
  key: string,
  entry: ScrollEntry,
  max: number = SCROLL_MAX_ENTRIES,
): ScrollStore {
  const src = store && typeof store === 'object' ? store : {};
  const limit = Number.isFinite(max) && max > 0 ? Math.floor(max) : SCROLL_MAX_ENTRIES;
  const out: ScrollStore = {};
  for (const k of Object.keys(src)) {
    if (k === key) continue;
    out[k] = src[k];
  }
  out[key] = { y: normalizeScrollY(entry?.y), path: String(entry?.path ?? '') };
  const keys = Object.keys(out);
  if (keys.length > limit) {
    for (const k of keys.slice(0, keys.length - limit)) delete out[k];
  }
  return out;
}

/** 纯函数：删除指定 key（返回新对象） */
export function dropScrollEntry(store: ScrollStore, key: string): ScrollStore {
  const out: ScrollStore = {};
  const src = store && typeof store === 'object' ? store : {};
  for (const k of Object.keys(src)) {
    if (k === key) continue;
    out[k] = src[k];
  }
  return out;
}

/* ---------------- 存储封装 ---------------- */

/** 读整份滚动 store（`medexam.ui.scroll`；损坏 / 缺失 → {}） */
export function readScrollStore(): ScrollStore {
  return sanitizeStore(readUiState<unknown>(SCROLL_STORE_KEY, null));
}

/** 写整份滚动 store */
export function writeScrollStore(store: ScrollStore): void {
  writeUiState(SCROLL_STORE_KEY, sanitizeStore(store));
}

/** 命中且 path 相同 → 返回 y；否则 -1（不恢复） */
export function loadScrollEntry(key: string, path: string): number {
  if (!key) return -1;
  const e = readScrollStore()[key];
  if (!e || e.path !== path) return -1;
  const y = normalizeScrollY(e.y);
  return y > 0 ? y : -1;
}

/** y <= 0 → 删除该条目（等价于置顶）；否则写入（含 path） */
export function saveScrollEntry(key: string, path: string, y: number): void {
  if (!key) return;
  const v = normalizeScrollY(y);
  const store = readScrollStore();
  if (v <= 0) {
    writeScrollStore(dropScrollEntry(store, key));
    return;
  }
  writeScrollStore(putScrollEntry(store, key, { y: v, path: String(path ?? '') }));
}

/** 清空滚动记忆（`medexam.ui.scroll` 整键删除） */
export function clearScrollStore(): void {
  removeUiState(SCROLL_STORE_KEY);
}
