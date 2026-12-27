/**
 * 「重做」：清空某范围（题库 ∩ 已选章节 ∩ 已选题型）内的答题记录。
 * 设计要点（docs/ARCH-v1.3 §2 + docs/ARCH-v1.4 §4/§5）：
 * - 范围 S 由调用方给出的 key 列表决定（忽略模式 / source / shuffle）；
 * - 「是否有答题记录」（按钮可用性 / Toast 的 N）只认真实答题痕迹：
 *   ① progress 中 key∈S 且 attempts>0；② attempts 中 key∈S 的任一行。
 *   会话（含背题浏览、已判定 answers、交集会话）**不参与**可用性判定（v1.4 A7 / PRD §2.5.4）；
 * - 一旦判定有记录：progress 中 S 内 key 整行删除（favorite===true 则保留并重置为「仅收藏」），
 *   attempts 删除 key∈S 的全部行（不区分 mode，含模拟考产生的记录），
 *   sessions 删除 bankId 相同、mode!=='exam' 且 items 与 S 有交集的**整条**会话（含无作答的背题会话；exam 会话保留）；
 * - 无任何真实记录时直接返回全零、不动任何数据（不删会话 / 不重建 daily）；
 * - 事务外 await rebuildDaily()（按剩余 attempts 全量重算每日统计，幂等）；
 * - 不触碰 banks / questions / kv / autoBackups；幂等，可重复调用。
 *
 * ⚠️ PSD 约束（缺陷 D2）：`countScopeRecords` 会被 `useLiveQuery` 调用，
 * 因此它必须是「同步发起 Dexie 查询 + .then 链」（无 async/await、无 dbReady、无 Promise.all），
 * 否则 liveQuery 订阅会丢失、写入后不再重新求值。
 */
import { db, dbReady } from '../db/db';
import { getScopeRows } from '../db/repo';
import { rebuildDaily } from './stats';
import type { Attempt, ProgressRow, QKey } from '../types/models';

/** 重做结果（计数供 Toast / 单测断言） */
export interface RedoScopeResult {
  /** 本次被清掉记录的题数（并集大小 = Toast 的 N） */
  recorded: number;
  /** 删除的 progress 行数 */
  progressDeleted: number;
  /** 保留并重置为「仅收藏」的行数 */
  progressReset: number;
  /** 删除的 attempts 行数 */
  attemptsDeleted: number;
  /** 删除的会话数 */
  sessionsDeleted: number;
}

const EMPTY_RESULT: RedoScopeResult = {
  recorded: 0,
  progressDeleted: 0,
  progressReset: 0,
  attemptsDeleted: 0,
  sessionsDeleted: 0,
};

/** progress 行是否带有答题痕迹（仅收藏的干净行 = false） */
function isDirtyProgress(p: ProgressRow): boolean {
  return (
    (p.attempts ?? 0) > 0 ||
    (p.correctCount ?? 0) > 0 ||
    (p.wrongCount ?? 0) > 0 ||
    (p.lastSelected ?? '') !== '' ||
    !!p.lastCorrect ||
    (p.lastTs ?? 0) > 0 ||
    !!p.inWrong ||
    !!p.mastered
  );
}

/** 把 progress 行重置为「仅收藏」（key / bankId / favorite / favTs 原样保留） */
function resetToFavoriteOnly(p: ProgressRow): ProgressRow {
  return {
    ...p,
    attempts: 0,
    correctCount: 0,
    wrongCount: 0,
    lastSelected: '',
    lastCorrect: false,
    lastTs: 0,
    inWrong: false,
    mastered: false,
  };
}

/**
 * 纯函数：范围内「有真实答题痕迹」的 key 集合（并集，无 DB）
 * ① progress 中 key∈S 且 attempts>0（仅收藏 attempts=0 的行不算）；
 * ② attempts 中 key∈S 的任一行。
 * 会话仅用于清理、不参与可用性判定（v1.4 PRD §2.5.4）；参数类型收窄为 { progress, attempts }，
 * 传入含 sessions 的行集（BankScopeRows）结构兼容。
 */
export function collectRecordedKeys(
  rows: { progress: ProgressRow[]; attempts: Attempt[] },
  keySet: Set<QKey>,
): Set<QKey> {
  const out = new Set<QKey>();
  for (const p of rows.progress ?? []) {
    if (p && keySet.has(p.key) && (p.attempts ?? 0) > 0) out.add(p.key);
  }
  for (const a of rows.attempts ?? []) {
    if (a && keySet.has(a.key)) out.add(a.key);
  }
  return out;
}

/**
 * 统计范围内有真实答题痕迹的题数（用于「重做」按钮禁用态与 Toast 的 N，不写库）。
 * ⚠️ PSD 约束：同步返回 promise 链（见文件头）；调用方（useLiveQuery）保持不变即可正确订阅。
 */
export function countScopeRecords(bankId: string, keys: QKey[]): Promise<number> {
  if (!bankId || !Array.isArray(keys) || keys.length === 0) return Promise.resolve(0);
  const keySet = new Set(keys);
  return getScopeRows(bankId)
    .then((rows) => collectRecordedKeys(rows, keySet).size)
    .catch(() => 0);
}

/**
 * 清空范围内答题记录：
 * 单 rw 事务删/重置 progress、删 attempts、删交集非 exam 会话；事务外 rebuildDaily。
 * keys 为空或无可判定记录（recorded===0）→ 直接返回全零结果、不动任何数据、不抛错。
 */
export async function redoScopeProgress(bankId: string, keys: QKey[]): Promise<RedoScopeResult> {
  if (!bankId || !Array.isArray(keys) || keys.length === 0) return { ...EMPTY_RESULT };
  await dbReady();
  const keySet = new Set(keys);
  let result: RedoScopeResult = { ...EMPTY_RESULT };

  await db.transaction('rw', db.progress, db.attempts, db.sessions, async () => {
    const rows = await getScopeRows(bankId);
    // 1) 清理前先算「有真实答题痕迹」的题数（供 Toast；与 countScopeRecords 同口径）
    const recorded = collectRecordedKeys(rows, keySet).size;
    // 边界：范围内没有任何真实答题痕迹 → 全零且不动数据（不删会话 / 不重建 daily）
    if (recorded === 0) return;

    // 2) progress：非收藏 → 删除；收藏 → 重置为「仅收藏」（已干净的行不动，保证幂等）
    const delProgressKeys: QKey[] = [];
    const resetRows: ProgressRow[] = [];
    for (const p of rows.progress) {
      if (!p || !keySet.has(p.key)) continue;
      if (p.favorite === true) {
        if (isDirtyProgress(p)) resetRows.push(resetToFavoriteOnly(p));
      } else {
        delProgressKeys.push(p.key);
      }
    }
    if (delProgressKeys.length > 0) await db.progress.bulkDelete(delProgressKeys);
    if (resetRows.length > 0) await db.progress.bulkPut(resetRows);

    // 3) attempts：key∈S 全部删除（不区分 mode）
    const delAttemptIds: number[] = [];
    for (const a of rows.attempts) {
      if (a && keySet.has(a.key) && typeof a.id === 'number') delAttemptIds.push(a.id);
    }
    if (delAttemptIds.length > 0) await db.attempts.bulkDelete(delAttemptIds);

    // 4) sessions：mode!=='exam' 且 items 与 S 有交集 → 整条删除（清理语义不变）；exam 会话保留
    const delSessionIds: string[] = [];
    for (const s of rows.sessions) {
      if (!s || s.mode === 'exam') continue;
      const items = Array.isArray(s.items) ? s.items : [];
      if (items.some((k) => keySet.has(k))) delSessionIds.push(s.id);
    }
    if (delSessionIds.length > 0) await db.sessions.bulkDelete(delSessionIds);

    result = {
      recorded,
      progressDeleted: delProgressKeys.length,
      progressReset: resetRows.length,
      attemptsDeleted: delAttemptIds.length,
      sessionsDeleted: delSessionIds.length,
    };
  });

  // 事务外全量重算每日统计（按剩余 attempts，幂等）；无记录时上面已提前返回，不动 daily
  if (result.recorded > 0) await rebuildDaily();
  return result;
}
