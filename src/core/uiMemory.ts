/**
 * UI 页面记忆（v1.7）：localStorage 安全封装 + 类型化读写 + 进程内降级。
 * 命名空间：`medexam.ui.*`（4 个键，PRD E0 写死）：
 *   medexam.ui.practice.<bankId> / medexam.ui.bankDetail.<bankId> / medexam.ui.wrong / medexam.ui.scroll
 * 不读写 DB、不进 kv / 备份 / 自动备份；任何异常都静默降级（永不抛错、不阻断渲染）。
 */
import { MODE_ORDER } from '../types/models';
import type { PracticeMode } from '../types/models';

/** 4 个键的公共前缀 */
export const UI_MEMORY_PREFIX = 'medexam.ui.';

/** 进程内镜像 / 降级存储（无 localStorage 或写入抛错时仍可读写） */
const mirror = new Map<string, string>();

/** 安全取 localStorage；不可用（node / 隐私模式 / 抛错）→ null */
function safeLS(): Storage | null {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** `medexam.ui.<name>` */
export function uiKey(name: string): string {
  return `${UI_MEMORY_PREFIX}${String(name ?? '')}`;
}

/**
 * 读 UI 状态：localStorage → 进程内镜像 → fallback；坏 JSON / 缺失 → fallback（不抛错）。
 * @param key 命名空间内的键名（不含前缀）
 * @param fallback 缺省值
 */
export function readUiState<T>(key: string, fallback: T): T {
  const k = uiKey(key);
  let raw: string | null = null;
  const ls = safeLS();
  if (ls) {
    try {
      raw = ls.getItem(k);
    } catch {
      raw = null;
    }
  }
  if (raw == null) raw = mirror.get(k) ?? null;
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * 写 UI 状态：序列化失败 / undefined → 静默跳过；localStorage 抛错 → 仅进程内镜像。
 * @param key 命名空间内的键名（不含前缀）
 * @param value 任意可 JSON 序列化的值
 */
export function writeUiState<T>(key: string, value: T): void {
  const k = uiKey(key);
  let raw: string;
  try {
    const s = JSON.stringify(value);
    if (typeof s !== 'string') return;
    raw = s;
  } catch {
    return;
  }
  mirror.set(k, raw);
  const ls = safeLS();
  if (ls) {
    try {
      ls.setItem(k, raw);
    } catch {
      /* 配额满 / 隐私模式 → 仅内存降级 */
    }
  }
}

/** 删除单个 UI 状态键（localStorage + 镜像） */
export function removeUiState(key: string): void {
  const k = uiKey(key);
  mirror.delete(k);
  const ls = safeLS();
  if (!ls) return;
  try {
    ls.removeItem(k);
  } catch {
    /* ignore */
  }
}

/**
 * 清空所有 `medexam.ui.*`（恢复出厂设置用，C19；唯一出口在 `core/bankAdmin.ts`）。
 * 不动其它 localStorage 键。
 */
export function clearUiMemory(): void {
  for (const k of Array.from(mirror.keys())) {
    if (k.startsWith(UI_MEMORY_PREFIX)) mirror.delete(k);
  }
  const ls = safeLS();
  if (!ls) return;
  try {
    const keys: string[] = [];
    const len = Number(ls.length ?? 0);
    if (Number.isFinite(len) && len > 0) {
      for (let i = 0; i < len; i++) {
        const k = ls.key(i);
        if (k) keys.push(k);
      }
    } else {
      for (const k of Object.keys(ls as unknown as Record<string, unknown>)) keys.push(k);
    }
    for (const k of keys) {
      if (k.startsWith(UI_MEMORY_PREFIX)) ls.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

/**
 * 删除题库时清掉该 bankId 的记忆（C19）：`practice.<id>` / `bankDetail.<id>` / `wrong[id]` 桶。
 * @param bankId 被删除的题库 id
 */
export function removeBankUiMemory(bankId: string): void {
  const id = String(bankId ?? '');
  if (!id) return;
  removeUiState(practiceMemoryKey(id));
  removeUiState(expandMemoryKey(id));
  const store = readWrongStore();
  if (Object.prototype.hasOwnProperty.call(store, id)) {
    delete store[id];
    writeUiState(WRONG_FILTER_STORE, store);
  }
}

/* ------------------------------------------------------------------ */
/* 字符串数组 / 模式清洗                                               */
/* ------------------------------------------------------------------ */

/**
 * 字符串数组清洗：非字符串剔除、纯空白串剔除、`''` 保留（合法「未分类题型」码）、去重保序。
 * ⚠️ `''` 是合法题型码，不能当空白清掉（ARCH §13.4-16）。
 */
export function cleanStrList(v: unknown): string[] {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    if (typeof x !== 'string') continue;
    if (x !== '' && x.trim() === '') continue;
    out.push(x);
  }
  return Array.from(new Set(out));
}

/** 模式是否合法（非法/缺失 → null） */
function cleanMode(v: unknown): PracticeMode | null {
  if (typeof v !== 'string') return null;
  return (MODE_ORDER as readonly string[]).includes(v) ? (v as PracticeMode) : null;
}

/* ------------------------------------------------------------------ */
/* 刷题设置页（C14）                                                   */
/* ------------------------------------------------------------------ */

/** 设置页记忆（只存 3 个字段） */
export interface PracticeUiState {
  chapters: string[];
  types: string[];
  mode: PracticeMode;
}

/** `practice.<bankId>`（键名，不含前缀） */
export function practiceMemoryKey(bankId: string): string {
  return `practice.${String(bankId ?? '')}`;
}

/** 读设置页记忆；无记忆 / 损坏 / 非对象 → null */
export function readPracticeState(bankId: string): PracticeUiState | null {
  const id = String(bankId ?? '');
  if (!id) return null;
  const raw = readUiState<unknown>(practiceMemoryKey(id), null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return {
    chapters: cleanStrList(o.chapters),
    types: cleanStrList(o.types),
    mode: cleanMode(o.mode) ?? 'seq',
  };
}

/** 写设置页记忆（整份覆盖，字段先清洗） */
export function writePracticeState(bankId: string, state: PracticeUiState): void {
  const id = String(bankId ?? '');
  if (!id) return;
  writeUiState(practiceMemoryKey(id), {
    chapters: cleanStrList(state?.chapters),
    types: cleanStrList(state?.types),
    mode: cleanMode(state?.mode) ?? 'seq',
  });
}

/**
 * 局部更新设置页记忆：只改 patch 里出现的字段，其余保留；
 * 首次 patch 以 `{ chapters: [], types: [], mode: 'seq' }` 为底。
 */
export function patchPracticeState(bankId: string, patch: Partial<PracticeUiState>): void {
  const id = String(bankId ?? '');
  if (!id) return;
  const cur: PracticeUiState = readPracticeState(id) ?? { chapters: [], types: [], mode: 'seq' };
  const next: PracticeUiState = {
    chapters: patch?.chapters !== undefined ? cleanStrList(patch.chapters) : cur.chapters,
    types: patch?.types !== undefined ? cleanStrList(patch.types) : cur.types,
    mode: patch?.mode !== undefined ? cleanMode(patch.mode) ?? cur.mode : cur.mode,
  };
  writeUiState(practiceMemoryKey(id), next);
}

/* ------------------------------------------------------------------ */
/* 题库详情章节树展开态（C15）                                         */
/* ------------------------------------------------------------------ */

/** `bankDetail.<bankId>`（键名，不含前缀） */
export function expandMemoryKey(bankId: string): string {
  return `bankDetail.${String(bankId ?? '')}`;
}

/** 读章节树展开态（只保留 boolean 值）；无记忆 / 损坏 → {} */
export function readExpandState(bankId: string): Record<string, boolean> {
  const id = String(bankId ?? '');
  if (!id) return {};
  const raw = readUiState<unknown>(expandMemoryKey(id), null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/** 写章节树展开态（只落 boolean 值） */
export function writeExpandState(bankId: string, map: Record<string, boolean>): void {
  const id = String(bankId ?? '');
  if (!id) return;
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(map ?? {})) {
    if (typeof v === 'boolean') out[k] = v;
  }
  writeUiState(expandMemoryKey(id), out);
}

/* ------------------------------------------------------------------ */
/* 错题本筛选（C18，单键 + 按 bankFilter 分桶）                        */
/* ------------------------------------------------------------------ */

/** 错题本筛选态 */
export interface WrongFilterUiState {
  chapters: string[];
  types: string[];
  includeMastered: boolean;
}

/** `medexam.ui.wrong`（单键，值 = `{ [bankFilter]: WrongFilterUiState }`） */
const WRONG_FILTER_STORE = 'wrong';

/** 读 wrong 单键整份桶（损坏 → {}） */
function readWrongStore(): Record<string, unknown> {
  const raw = readUiState<unknown>(WRONG_FILTER_STORE, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...(raw as Record<string, unknown>) };
}

/**
 * 读某题库（或 'all'）的错题筛选记忆；无记忆 → `{ chapters: [], types: [], includeMastered: false }`
 * @param bankFilter bankId 或 'all'
 */
export function readWrongFilterState(bankFilter: string): WrongFilterUiState {
  const bucket = readWrongStore()[String(bankFilter ?? 'all')];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
    return { chapters: [], types: [], includeMastered: false };
  }
  const o = bucket as Record<string, unknown>;
  return {
    chapters: cleanStrList(o.chapters),
    types: cleanStrList(o.types),
    includeMastered: o.includeMastered === true,
  };
}

/**
 * 写某题库（或 'all'）的错题筛选记忆（其它桶保留）
 * @param bankFilter bankId 或 'all'
 * @param state 筛选态
 */
export function writeWrongFilterState(bankFilter: string, state: WrongFilterUiState): void {
  const store = readWrongStore();
  store[String(bankFilter ?? 'all')] = {
    chapters: cleanStrList(state?.chapters),
    types: cleanStrList(state?.types),
    includeMastered: state?.includeMastered === true,
  };
  writeUiState(WRONG_FILTER_STORE, store);
}
