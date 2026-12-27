/**
 * 自动本地备份（v1.2）：每次打开 / 退出应用时把学习进度快照写入本机（IndexedDB）。
 * 设计要点（docs/ARCH-v1.2-自动备份进度.md）：
 * - 只备份学习进度（progress / attempts / sessions / daily / settings），绝不含题库题目；
 * - 最多保留 AUTO_BACKUP_LIMIT 份（按 createdAt DESC, id DESC 排序，超出即删最旧）；
 * - 所有写 / 删 / 恢复共用一条模块级串行链（serial），避免与退出快照交错；
 * - 失败静默（console.debug），不重试、不抛，不影响业务路径；
 * - 原生容器额外冗余写一份私有文件（Web 零副作用），绝不弹分享面板。
 */
import { App } from '@capacitor/app';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { db, dbReady } from '../db/db';
import { normalizeSettings } from '../db/repo';
import { isNative } from './files';
import { chunk } from './utils';
import {
  AUTO_BACKUP_FORMAT,
  AUTO_BACKUP_LIMIT,
  AUTO_BACKUP_VERSION,
} from '../types/models';
import type {
  Attempt,
  AutoBackupCounts,
  AutoBackupPayload,
  AutoBackupTrigger,
  DailyRow,
  ProgressRow,
  Session,
  Settings,
} from '../types/models';

/** 列表展示用的自动备份元信息（不含大 payload） */
export interface AutoBackupMeta {
  id: number;
  createdAt: number;
  trigger: AutoBackupTrigger;
  counts: AutoBackupCounts;
  size: number;
}

/** 原生冗余文件路径（应用私有目录，无需任何权限） */
const NATIVE_DIR = 'autobackups';
const NATIVE_FILE = 'medexam-autobackup-latest.json';

// ---------------------------------------------------------------------------
// 串行互斥：写 / 删 / 恢复 / 重置共用一条链，前序失败不阻塞后续
// ---------------------------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve();

/** 把任务排入串行链：返回本次任务结果（可能 reject），链本身永不 reject */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

// ---------------------------------------------------------------------------
// 快照
// ---------------------------------------------------------------------------

/** 构建只读快照：读 4 张学习表 + kv['settings']（不含 banks/questions/seededVersion） */
export async function buildAutoBackupSnapshot(
  trigger: AutoBackupTrigger,
  ts?: number,
): Promise<{ payload: AutoBackupPayload; json: string; counts: AutoBackupCounts }> {
  const when = typeof ts === 'number' && Number.isFinite(ts) ? ts : Date.now();
  const [progress, attempts, sessions, daily, settingsRow] = await db.transaction(
    'r',
    db.progress,
    db.attempts,
    db.sessions,
    db.daily,
    db.kv,
    async () => {
      const p = await db.progress.toArray();
      const a = await db.attempts.toArray();
      const s = await db.sessions.toArray();
      const d = await db.daily.toArray();
      const kv = await db.kv.get('settings');
      return [p, a, s, d, kv] as const;
    },
  );
  const settings = normalizeSettings((settingsRow?.v ?? {}) as Partial<Settings>);
  const counts: AutoBackupCounts = {
    progress: progress.length,
    attempts: attempts.length,
    sessions: sessions.length,
    daily: daily.length,
  };
  const payload: AutoBackupPayload = {
    format: AUTO_BACKUP_FORMAT,
    version: AUTO_BACKUP_VERSION,
    createdAt: new Date(when).toISOString(),
    trigger,
    data: { progress, attempts, sessions, daily, settings },
  };
  const json = JSON.stringify(payload);
  return { payload, json, counts };
}

// ---------------------------------------------------------------------------
// 原生冗余文件（仅原生容器生效）
// ---------------------------------------------------------------------------

async function writeNativeFile(json: string): Promise<void> {
  if (!isNative()) return;
  try {
    await Filesystem.writeFile({
      path: `${NATIVE_DIR}/${NATIVE_FILE}`,
      data: json,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  } catch {
    // Data 目录写失败时降级到 Cache 目录，再失败则静默
    try {
      await Filesystem.writeFile({
        path: `${NATIVE_DIR}/${NATIVE_FILE}`,
        data: json,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch {
      // 原生冗余文件仅为兜底，失败不影响 IndexedDB 备份
    }
  }
}

// ---------------------------------------------------------------------------
// prune / list
// ---------------------------------------------------------------------------

/** 按 (createdAt DESC, id DESC) 排序后的全部行 */
async function sortedRows(): Promise<
  { id: number; createdAt: number; trigger: AutoBackupTrigger; size: number; counts: AutoBackupCounts }[]
> {
  if (!db.isOpen()) await dbReady();
  const rows = await db.autoBackups.orderBy('createdAt').reverse().toArray();
  const sorted = rows
    .map((r) => ({
      id: r.id ?? 0,
      createdAt: r.createdAt,
      trigger: r.trigger,
      size: r.size,
      counts: r.counts,
    }))
    .sort((a, b) => {
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return b.id - a.id;
    });
  return sorted;
}

/** 内部 prune（不加锁：仅供已在 serial 链内的调用方使用） */
async function pruneInner(): Promise<number> {
  const sorted = await sortedRows();
  if (sorted.length <= AUTO_BACKUP_LIMIT) return 0;
  const ids = sorted.slice(AUTO_BACKUP_LIMIT).map((r) => r.id);
  await db.autoBackups.bulkDelete(ids);
  return ids.length;
}

/** 裁剪到最多 AUTO_BACKUP_LIMIT 份，返回删除条数 */
export async function pruneAutoBackups(): Promise<number> {
  try {
    return await serial(() => pruneInner());
  } catch (e) {
    console.debug('[autobackup]', e);
    return 0;
  }
}

/** 列出最近的自动备份元信息（最多 AUTO_BACKUP_LIMIT 条，不含 payload） */
export async function listAutoBackups(): Promise<AutoBackupMeta[]> {
  try {
    const sorted = await sortedRows();
    return sorted.slice(0, AUTO_BACKUP_LIMIT);
  } catch (e) {
    console.debug('[autobackup]', e);
    return [];
  }
}

// ---------------------------------------------------------------------------
// 写入
// ---------------------------------------------------------------------------

/** 内部写入（不加锁） */
async function writeInner(trigger: AutoBackupTrigger): Promise<number> {
  if (!db.isOpen()) await dbReady();
  const snap = await buildAutoBackupSnapshot(trigger);
  const created = Date.parse(snap.payload.createdAt);
  const id = await db.autoBackups.add({
    createdAt: Number.isFinite(created) ? created : Date.now(),
    trigger,
    payload: snap.payload,
    size: snap.json.length,
    counts: snap.counts,
  });
  await pruneInner();
  void writeNativeFile(snap.json);
  return id;
}

/** 写入一份自动备份（串行、失败静默返回 undefined） */
export async function writeAutoBackup(trigger: AutoBackupTrigger): Promise<number | undefined> {
  try {
    return await serial(() => writeInner(trigger));
  } catch (e) {
    console.debug('[autobackup]', e);
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 恢复
// ---------------------------------------------------------------------------

/**
 * 从自动备份恢复学习进度（仅覆盖 progress / attempts / sessions / daily / settings）：
 * - 不动 banks / questions / kv.seededVersion / kv.seededBanks / autoBackups；
 * - 校验在任何写入之前完成（损坏数据零写入）；
 * - 失败抛中文 Error（页面直接展示 message）。
 */
export async function restoreAutoBackup(id: number): Promise<Settings> {
  return serial(async () => {
    if (!db.isOpen()) await dbReady();
    const row = await db.autoBackups.get(id);
    if (!row) throw new Error('该自动备份不存在');
    const payload = row.payload as AutoBackupPayload | undefined;
    if (
      !payload ||
      payload.format !== AUTO_BACKUP_FORMAT ||
      payload.version !== AUTO_BACKUP_VERSION ||
      !payload.data ||
      typeof payload.data !== 'object'
    ) {
      throw new Error('自动备份数据格式不正确，无法恢复');
    }
    const data = payload.data;
    const progress: ProgressRow[] = Array.isArray(data.progress) ? data.progress : [];
    const attempts: Attempt[] = Array.isArray(data.attempts) ? data.attempts : [];
    const sessions: Session[] = Array.isArray(data.sessions) ? data.sessions : [];
    const daily: DailyRow[] = Array.isArray(data.daily) ? data.daily : [];
    const settings = normalizeSettings(
      (data.settings ?? {}) as Partial<Settings>,
    );

    await db.transaction(
      'rw',
      [db.progress, db.attempts, db.sessions, db.daily, db.kv],
      async () => {
        await db.progress.clear();
        await db.attempts.clear();
        await db.sessions.clear();
        await db.daily.clear();
        for (const part of chunk(progress, 500)) await db.progress.bulkPut(part);
        for (const part of chunk(attempts, 500)) await db.attempts.bulkPut(part);
        for (const part of chunk(sessions, 500)) await db.sessions.bulkPut(part);
        for (const part of chunk(daily, 500)) await db.daily.bulkPut(part);
        // 只写回设置行，保留 seededVersion / seededBanks 等其它 kv
        await db.kv.put({ k: 'settings', v: settings });
      },
    );
    return settings;
  });
}

// ---------------------------------------------------------------------------
// 生命周期（打开 / 退出各写 1 份；模块级去重）
// ---------------------------------------------------------------------------

/** 本次加载是否已写过 open 快照 */
let openDone = false;
/** 本次离场是否已写过 exit 快照 */
let exitDone = false;
/** 上次 exit 写入时间（防抖窗口） */
let exitAt = 0;
/** 退出事件防抖窗口：beforeunload / pagehide / visibilitychange 可能连续触发 */
const EXIT_WINDOW_MS = 2000;

/** 复位「已退出」标记（应用重新回到前台） */
function resetExitFlag(): void {
  exitDone = false;
  exitAt = 0;
}

/** 离场：写 1 份 exit 快照（同一次离场的多个事件只写 1 份） */
function handleExit(): void {
  if (exitDone) return;
  if (exitAt && Date.now() - exitAt < EXIT_WINDOW_MS) return;
  exitDone = true;
  exitAt = Date.now();
  void writeAutoBackup('exit').catch(() => undefined);
}

/** 打开：延后到 idle / 800ms，避免抢首屏；若已离场则跳过 */
function scheduleOpen(): void {
  if (openDone || exitDone) return;
  openDone = true;
  const run = (): void => {
    if (exitDone) return;
    void writeAutoBackup('open').catch(() => undefined);
  };
  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(run, { timeout: 3000 });
  } else {
    window.setTimeout(run, 800);
  }
}

/**
 * 注册自动备份生命周期监听（应用 ready 后调用一次）。
 * 每次加载只写 1 份 open；每次离场只写 1 份 exit（主路径 visibilitychange→hidden）。
 * 返回 cleanup：移除监听，但不重置 openDone（重挂载仍只写 1 份）。
 */
export function initAutoBackupLifecycle(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => undefined;
  }
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') handleExit();
    else resetExitFlag();
  };
  const onExitEvent = (): void => handleExit();

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onExitEvent);
  window.addEventListener('beforeunload', onExitEvent);

  let disposed = false;
  let nativeHandle: { remove: () => void } | null = null;
  if (isNative()) {
    try {
      void App.addListener('appStateChange', (state) => {
        if (state.isActive) resetExitFlag();
        else handleExit();
      })
        .then((listener) => {
          if (disposed) void listener.remove();
          else nativeHandle = listener;
        })
        .catch(() => undefined);
    } catch {
      // 原生监听失败不影响 Web 路径
    }
  }

  scheduleOpen();

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onExitEvent);
    window.removeEventListener('beforeunload', onExitEvent);
    if (nativeHandle) {
      try {
        void nativeHandle.remove();
      } catch {
        // ignore
      }
      nativeHandle = null;
    }
  };
}

/**
 * 恢复出厂设置后调用：清掉本次加载的 done 标记，立即写 1 份空进度 open 快照，
 * 且本次加载不会再写第二份（openDone 置为 true）。
 */
export async function resetAutoBackupAfterFactoryReset(): Promise<void> {
  exitDone = false;
  exitAt = 0;
  openDone = true;
  try {
    await serial(() => writeInner('open'));
  } catch (e) {
    console.debug('[autobackup]', e);
  }
}

/** 复位全部模块级去重标记（仅测试用） */
export function resetAutoBackupFlags(): void {
  openDone = false;
  exitDone = false;
  exitAt = 0;
}
