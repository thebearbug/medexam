/**
 * 会话引擎：创建 / 复用 / 保存作答 / 切题 / 交卷 / 放弃 / 计时。
 * 唯一会话写入口。
 */
import { db, dbReady } from '../db/db';
import {
  getBank,
  getLatestResumable,
  getProgress,
  getQuestions,
  listActiveSessions,
} from '../db/repo';
import type { ExamConfig, PracticeMode, QKey, ScopeFilter, Session } from '../types/models';
import { buildExamDefaults, sanitizeExamConfig } from './exam';
import { buildItemKeys, isSharedMode, scopeSignature } from './scope';
import { firstUnansweredIndex, shouldMergeGlobal } from './answerView';
import { clamp, uid } from './utils';

/** 范围内没有题目时抛出（页面捕获并给出中文提示） */
export class EmptyScopeError extends Error {
  constructor(message = '当前范围没有题目，请调整筛选条件') {
    super(message);
    this.name = 'EmptyScopeError';
  }
}

/**
 * 纯函数：active 会话中按签名等值查找最近更新的可复用会话。
 * 仅用于独立组（wrong / fav / exam）；共享组 G 请用 resolveResumeShared（语义匹配）。
 */
export function resolveResume(sessions: Session[], sig: string): Session | undefined {
  const list = (sessions ?? [])
    .filter((s) => s && s.status === 'active' && s.signature === sig && Array.isArray(s.items) && s.items.length > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return list[0];
}

/**
 * 纯函数（v1.4 共享组）：该 active 会话是否可作为「G 模式 + 该范围」的复用目标。
 * 语义匹配（不读 s.signature，兼容旧签名）：bankId 相同 + active + G 模式 + items 非空
 * + filter 无 source（wrong/fav 混合会话不参与共享）+ 重算签名与本次 sig 相等。
 */
export function isSharedResumable(s: Session, bankId: string, sig: string): boolean {
  if (!s || s.status !== 'active' || s.bankId !== bankId) return false;
  if (!isSharedMode(s.mode)) return false;
  if (s.filter?.source === 'wrong' || s.filter?.source === 'fav') return false;
  if (!Array.isArray(s.items) || s.items.length === 0) return false;
  return scopeSignature(s.bankId, s.mode, s.filter ?? {}) === sig;
}

/** 纯函数（v1.4 共享组）：命中同一共享 key 的多个 active 会话时取 updatedAt 最新（其余不删） */
export function resolveResumeShared(
  sessions: Session[],
  bankId: string,
  sig: string,
): Session | undefined {
  return (sessions ?? [])
    .filter((s) => isSharedResumable(s, bankId, sig))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/** 纯函数：题号步进（clamp 到 0..total-1） */
export function nextIndex(index: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return clamp((Number.isFinite(index) ? index : 0) + delta, 0, total - 1);
}

/**
 * 创建或复用会话：
 * - 同一 bankId + mode + filter + exam 配置 → 复用 active 会话（forceNew 可强制新建）
 * - 题目 key 在首次创建时固化
 * - 模拟考写入 deadlineAt（绝对时间）
 */
export async function createOrResumeSession(
  bankId: string,
  mode: PracticeMode,
  filter: ScopeFilter,
  opts: { exam?: ExamConfig; forceNew?: boolean; rng?: () => number } = {},
): Promise<Session> {
  await dbReady();
  const bank = await getBank(bankId);
  if (!bank) throw new Error('题库不存在或已被删除');
  const examCfg: ExamConfig | undefined =
    mode === 'exam' ? sanitizeExamConfig(opts.exam) ?? buildExamDefaults(bank) : undefined;
  const safeFilter: ScopeFilter = { ...(filter ?? {}) };
  const sig = scopeSignature(bankId, mode, safeFilter, examCfg);

  if (!opts.forceNew) {
    const active = await listActiveSessions(bankId);
    const hasSource = safeFilter.source === 'wrong' || safeFilter.source === 'fav';
    // 共享组 G 且无 source → 语义匹配（兼容旧签名）；wrong/fav/exam（及带 source 的混合）→ 原签名等值
    const hit =
      isSharedMode(mode) && !hasSource
        ? resolveResumeShared(active, bankId, sig)
        : resolveResume(active, sig);
    if (hit) {
      // 仅在「本次所选 mode 与会话不同」或「签名是旧值待迁移」时写库（A3）；否则不写、不刷 updatedAt
      if (hit.mode !== mode || hit.signature !== sig) return setSessionMode(hit.id, mode);
      return hit;
    }
  }

  const all = await getQuestions(bankId);
  const needProgress = safeFilter.source === 'wrong' || safeFilter.source === 'fav';
  // v1.6：共享组（及背题）新建会话也要 progress —— 用于「第一道未做题」的初始题号定位（C4）
  const locateIndex = shouldMergeGlobal(mode, safeFilter) || mode === 'recite';
  const progressMap = needProgress || locateIndex ? await getProgress(bankId) : undefined;
  const items = buildItemKeys(all, safeFilter, mode, {
    rng: opts.rng,
    progressByKey: progressMap,
    exam: examCfg,
    chapterOrder: bank.chapterOrder,
    shuffle: !!safeFilter.shuffle,
  });
  if (items.length === 0) throw new EmptyScopeError();
  // v1.6 C4：新建的共享组 / 背题会话定位到范围内第一道未做题（全部已做 → 0）
  const startIndex = locateIndex ? firstUnansweredIndex(items, progressMap) : 0;

  const ts = Date.now();
  const session: Session = {
    id: uid('s-'),
    bankId,
    mode,
    filter: safeFilter,
    signature: sig,
    items,
    index: startIndex,
    answers: {},
    status: 'active',
    startedAt: ts,
    updatedAt: ts,
    elapsedMs: 0,
  };
  if (mode === 'exam' && examCfg) {
    session.exam = examCfg;
    session.deadlineAt = ts + Math.max(1, examCfg.durationSec) * 1000;
  }
  await db.sessions.put(session);
  return session;
}

export async function getSession(id: string): Promise<Session | undefined> {
  if (!id) return undefined;
  return db.sessions.get(id);
}

/** 保存单题作答（selected + correct，correct=null 表示未判定） */
export async function saveSessionAnswer(
  id: string,
  key: QKey,
  selected: string,
  correct: boolean | null,
): Promise<Session> {
  return db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) throw new Error('会话不存在');
    const ts = Date.now();
    const answers = { ...(s.answers ?? {}), [key]: { selected, correct, ts } };
    const next: Session = { ...s, answers, updatedAt: ts };
    await db.sessions.put(next);
    return next;
  });
}

/** 记录当前题号（写入 index / updatedAt） */
export async function setSessionIndex(id: string, index: number): Promise<void> {
  await db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) return;
    const max = Math.max(0, (s.items?.length ?? 0) - 1);
    const nextIndexVal = clamp(Math.floor(Number.isFinite(index) ? index : 0), 0, max);
    await db.sessions.put({ ...s, index: nextIndexVal, updatedAt: Date.now() });
  });
}

/**
 * 切换会话的作答模式：只改 mode / signature / updatedAt，
 * items / index / answers / status 不变（不写 attempts / progress / daily）。
 * signature 按新 mode + 原 filter（含 source / shuffle）重算；同 mode 幂等返回原会话。
 */
export async function setSessionMode(id: string, mode: PracticeMode): Promise<Session> {
  return db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) throw new Error('会话不存在');
    if (s.mode === 'exam' || mode === 'exam') throw new Error('模拟考不支持切换作答模式');
    const nextSig = scopeSignature(s.bankId, mode, s.filter ?? {});
    // 幂等早退：mode 相同且签名已是最新值（旧签名仍会迁移）
    if (s.mode === mode && s.signature === nextSig) return s;
    const next: Session = {
      ...s,
      mode,
      signature: nextSig,
      updatedAt: Date.now(),
    };
    await db.sessions.put(next);
    return next;
  });
}

/** 结束练习会话（非模拟考） */
export async function finishSession(id: string): Promise<Session> {
  return db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) throw new Error('会话不存在');
    const ts = Date.now();
    const next: Session = {
      ...s,
      status: 'finished',
      finishedAt: s.finishedAt ?? ts,
      updatedAt: ts,
    };
    await db.sessions.put(next);
    return next;
  });
}

/** 放弃会话（不计成绩；以后重新进入会创建新会话） */
export async function abandonSession(id: string): Promise<void> {
  await db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) return;
    await db.sessions.put({ ...s, status: 'abandoned', updatedAt: Date.now() });
  });
}

/** 累加会话计时（elapsedMs），用于模拟考用时与学习时长 */
export async function addElapsed(id: string, ms: number): Promise<void> {
  const delta = Math.round(ms);
  if (!Number.isFinite(delta) || delta <= 0) return;
  await db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(id);
    if (!s) return;
    await db.sessions.put({ ...s, elapsedMs: Math.max(0, (s.elapsedMs || 0) + delta) });
  });
}

/** 最近的可恢复会话（含模拟考） */
export async function findResumableSession(bankId?: string): Promise<Session | undefined> {
  return getLatestResumable(bankId);
}

/** 所有未交卷的模拟考（按最近更新倒序） */
export async function listUnfinishedExams(bankId?: string): Promise<Session[]> {
  const list = await listActiveSessions(bankId);
  return list.filter((s) => s.mode === 'exam' && s.items.length > 0);
}
