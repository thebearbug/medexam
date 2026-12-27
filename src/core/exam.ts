/**
 * 模拟考引擎：分层抽题、倒计时判定、计分、一次性交卷（幂等）。
 */
import { db } from '../db/db';
import type {
  Attempt,
  Bank,
  ExamConfig,
  ExamResult,
  ExamTypeStat,
  ProgressRow,
  QKey,
  Question,
  Session,
  SessionAnswer,
} from '../types/models';
import { TYPE_ORDER } from '../types/models';
import { isCorrect } from './answer';
import { shuffle } from './sorter';
import { clamp, stableStringify } from './utils';
import { dateKey } from './stats';
import { applyDaily, applySubmit } from './quiz';

function typeRank(type: string): number {
  const t = type || '';
  const i = (TYPE_ORDER as readonly string[]).indexOf(t);
  return i < 0 ? 100 : i;
}

/** 按题库题型分布生成默认权重（归一化到约 10 的总权重） */
export function defaultTypeRatios(typeCounts: Record<string, number> | undefined | null): Record<string, number> {
  // 简答题（J）不参与模拟考抽题，权重恒为 0，不生成
  const entries = Object.entries(typeCounts ?? {}).filter(
    ([t, n]) => t !== 'J' && typeof n === 'number' && n > 0,
  );
  const total = entries.reduce((s, [, n]) => s + n, 0);
  const out: Record<string, number> = {};
  if (!total) return out;
  for (const [t, n] of entries) {
    out[t] = Math.max(1, Math.round((n / total) * 10));
  }
  return out;
}

/** 按题库题量生成默认模拟考配置 */
export function buildExamDefaults(
  bank: Pick<Bank, 'qcount' | 'typeCounts'> | undefined | null,
  availableCount?: number,
): ExamConfig {
  const total = availableCount ?? bank?.qcount ?? 0;
  const count = Math.max(1, Math.min(60, Math.max(0, Math.floor(total)) || 1));
  return {
    count,
    durationSec: 3600,
    typeRatios: defaultTypeRatios(bank?.typeCounts),
  };
}

/** 清洗模拟考配置（防止非法值；UI 传入前调用） */
export function sanitizeExamConfig(cfg: ExamConfig | undefined | null): ExamConfig | undefined {
  if (!cfg) return undefined;
  const count = clamp(Math.round(Number(cfg.count) || 0), 1, 1000);
  const durationSec = clamp(Math.round(Number(cfg.durationSec) || 0), 30, 24 * 3600);
  const typeRatios: Record<string, number> = {};
  if (cfg.typeRatios && typeof cfg.typeRatios === 'object') {
    for (const [k, v] of Object.entries(cfg.typeRatios)) {
      const n = Number(v);
      if (Number.isFinite(n)) typeRatios[k] = Math.max(0, Math.min(1000, n));
    }
  }
  return { count, durationSec, typeRatios };
}

/**
 * 分层抽题：
 * - 目标题量 target = min(cfg.count, scope.length)；
 * - 按 typeRatios 相对权重把 target 分配到各题型（向下取整，受该题型可用数上限约束），
 *   余数按最大余数轮转补足；权重为 0 的题型不抽；
 * - 若仍不足（有权重题型被抽空），从剩余题池补齐；
 * - 权重池全部不足/权重全 0 时按全部题型均匀补齐；
 * - 结果不重复，最终顺序打乱。
 */
export function drawExamQuestions(
  scope: Question[],
  cfg: ExamConfig,
  rng: () => number = Math.random,
): Question[] {
  if (!Array.isArray(scope) || scope.length === 0) return [];
  // 模拟考只抽选择题（简答题不参与抽题）
  const pool = scope.filter((q) => q && q.kind === 'choice');
  if (pool.length === 0) return [];
  const target = Math.min(Math.max(0, Math.floor(Number(cfg?.count) || 0)), pool.length);
  if (target <= 0) return [];

  const pools = new Map<string, Question[]>();
  for (const q of pool) {
    const t = q.type || '';
    const arr = pools.get(t);
    if (arr) arr.push(q);
    else pools.set(t, [q]);
  }
  const types = Array.from(pools.keys());

  const weightOf = (t: string): number => {
    const raw = cfg?.typeRatios ? cfg.typeRatios[t] : undefined;
    if (raw === undefined || raw === null) return 1;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  let weights = new Map<string, number>();
  let sumW = 0;
  for (const t of types) {
    const w = weightOf(t);
    if (w > 0) {
      weights.set(t, w);
      sumW += w;
    }
  }
  if (sumW <= 0) {
    weights = new Map(types.map((t) => [t, 1]));
    sumW = types.length;
  }

  const alloc = new Map<string, number>();
  let assigned = 0;
  for (const t of types) {
    const w = weights.get(t) ?? 0;
    const size = pools.get(t)?.length ?? 0;
    const ideal = w > 0 ? (target * w) / sumW : 0;
    const n = Math.min(size, Math.floor(ideal + 1e-9));
    alloc.set(t, n);
    assigned += n;
  }

  // 按最大余数轮转补足剩余名额（受题池上限约束）
  let remaining = target - assigned;
  let guard = 0;
  while (remaining > 0 && guard < target * 2 + 100) {
    guard++;
    let best: string | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const t of types) {
      const w = weights.get(t) ?? 0;
      if (w <= 0) continue;
      const size = pools.get(t)?.length ?? 0;
      const cur = alloc.get(t) ?? 0;
      if (cur >= size) continue;
      const ideal = (target * w) / sumW;
      const score = ideal - cur;
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = t;
      }
    }
    if (!best) break;
    alloc.set(best, (alloc.get(best) ?? 0) + 1);
    assigned++;
    remaining--;
  }

  // 逐题型洗牌后取前 n 个；未用到的题目作为补池
  const picked: Question[] = [];
  const extras: Question[] = [];
  for (const t of types) {
    const pool = shuffle(pools.get(t) ?? [], rng);
    const take = Math.min(alloc.get(t) ?? 0, pool.length);
    for (let i = 0; i < take; i++) picked.push(pool[i]);
    for (let i = take; i < pool.length; i++) extras.push(pool[i]);
  }

  // 名额不足时从剩余题池补齐
  const short = target - picked.length;
  if (short > 0 && extras.length > 0) {
    const extraShuffled = shuffle(extras, rng);
    for (let i = 0; i < Math.min(short, extraShuffled.length); i++) picked.push(extraShuffled[i]);
  }

  // 结果不重复保护（理论上题池按题型互斥，天然不重复）
  const seen = new Set<string>();
  const unique: Question[] = [];
  for (const q of picked) {
    if (seen.has(q.key)) continue;
    seen.add(q.key);
    unique.push(q);
  }
  return shuffle(unique.slice(0, target), rng);
}

/** 模拟考剩余秒数（向上取整，最小 0） */
export function examRemainingSec(s: Pick<Session, 'deadlineAt'>, now: number = Date.now()): number {
  if (typeof s.deadlineAt !== 'number') return 0;
  return Math.max(0, Math.ceil((s.deadlineAt - now) / 1000));
}

/** 模拟考是否已到期 */
export function isExamExpired(
  s: Pick<Session, 'mode' | 'deadlineAt'>,
  now: number = Date.now(),
): boolean {
  if (s.mode !== 'exam') return false;
  if (typeof s.deadlineAt !== 'number') return false;
  return now >= s.deadlineAt;
}

/**
 * 纯函数：计算模拟考成绩。
 * - 逐题判分：selected 非空 且 isCorrect（多选须完全一致）；未答/答错 = 错
 * - score = round(100 * 正确数 / 总题数, 1)
 * - 逐题型正确率、用时（不超过考试时长）
 */
export function computeExamResult(s: Session, qs: Map<QKey, Question>): ExamResult {
  const results: Record<QKey, boolean> = {};
  const typeAgg = new Map<string, { total: number; correct: number }>();
  let correctCount = 0;
  let answeredCount = 0;
  const items = Array.isArray(s.items) ? s.items : [];
  for (const key of items) {
    const q = qs.get(key);
    const ans = s.answers ? s.answers[key] : undefined;
    const selected = ans?.selected ?? '';
    if (selected !== '') answeredCount++;
    const t = q ? q.type || '' : '';
    let agg = typeAgg.get(t);
    if (!agg) {
      agg = { total: 0, correct: 0 };
      typeAgg.set(t, agg);
    }
    agg.total++;
    const correct = !!q && selected !== '' && isCorrect(selected, q.answer);
    if (correct) {
      correctCount++;
      agg.correct++;
    }
    results[key] = correct;
  }
  const total = items.length;
  const score = total > 0 ? Math.round((100 * correctCount) / total * 10) / 10 : 0;
  const perType: ExamTypeStat[] = Array.from(typeAgg.entries())
    .map(([type, agg]) => ({
      type,
      total: agg.total,
      correct: agg.correct,
      accuracy: agg.total > 0 ? Math.round((agg.correct / agg.total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => typeRank(a.type) - typeRank(b.type));
  const durationMs =
    s.exam && typeof s.exam.durationSec === 'number' && s.exam.durationSec > 0
      ? s.exam.durationSec * 1000
      : Number.POSITIVE_INFINITY;
  const usedMs = Math.max(0, Math.min(s.elapsedMs || 0, durationMs));
  return {
    score,
    correctCount,
    total,
    accuracy: score,
    usedMs,
    perType,
    results,
    answeredCount,
    finishedAt: Date.now(),
  };
}

/**
 * 交卷（幂等）：一次性在单事务中写 attempts/progress/daily 与 session.result。
 * 未作答题目计为错误但不写 progress/attempts（避免污染错题本）。
 */
export async function submitExam(id: string): Promise<ExamResult> {
  const pre = await db.sessions.get(id);
  if (!pre) throw new Error('会话不存在');
  if (pre.status === 'finished' && pre.result) return pre.result;

  const holder: { result?: ExamResult } = {};
  await db.transaction(
    'rw',
    db.sessions,
    db.questions,
    db.progress,
    db.attempts,
    db.daily,
    async () => {
      const s = await db.sessions.get(id);
      if (!s) throw new Error('会话不存在');
      if (s.status === 'finished' && s.result) {
        holder.result = s.result;
        return;
      }
      const qList = await db.questions.bulkGet(s.items);
      const qs = new Map<QKey, Question>();
      for (const q of qList) {
        if (q) qs.set(q.key, q);
      }
      const result = computeExamResult(s, qs);
      const ts = Date.now();
      const resultFinal: ExamResult = { ...result, finishedAt: ts };
      const date = dateKey(ts);

      const answeredKeys = s.items.filter((k) => (s.answers?.[k]?.selected ?? '') !== '');
      const prevRows = await db.progress.bulkGet(answeredKeys);
      const nextRows: ProgressRow[] = [];
      const newAttempts: Attempt[] = [];
      let correctAnswered = 0;
      answeredKeys.forEach((key, i) => {
        const ans = s.answers[key];
        const q = qs.get(key);
        const bankId = q?.bankId ?? s.bankId;
        const correct = !!resultFinal.results[key];
        if (correct) correctAnswered++;
        nextRows.push(
          applySubmit(prevRows[i], key, bankId, {
            selected: ans.selected,
            correct,
            ts,
          }),
        );
        newAttempts.push({
          bankId,
          key,
          ts,
          selected: ans.selected,
          correct,
          mode: 'exam',
          durationMs: 0,
        });
      });
      if (nextRows.length > 0) await db.progress.bulkPut(nextRows);
      if (newAttempts.length > 0) await db.attempts.bulkAdd(newAttempts);
      const prevDaily = await db.daily.get(date);
      await db.daily.put(
        applyDaily(prevDaily, date, {
          attempts: answeredKeys.length,
          correct: correctAnswered,
          durationMs: resultFinal.usedMs,
        }),
      );
      const answers: Record<QKey, SessionAnswer> = { ...(s.answers ?? {}) };
      for (const k of s.items) {
        const a = answers[k];
        if (a) answers[k] = { ...a, correct: !!resultFinal.results[k] };
      }
      const next: Session = {
        ...s,
        answers,
        status: 'finished',
        result: resultFinal,
        finishedAt: ts,
        updatedAt: ts,
        elapsedMs: resultFinal.usedMs,
      };
      await db.sessions.put(next);
      holder.result = resultFinal;
    },
  );
  if (!holder.result) throw new Error('交卷失败，请重试');
  return holder.result;
}

/** 会话配置摘要（调试用：稳定序列化 exam 配置） */
export function examConfigKey(cfg: ExamConfig | undefined): string {
  return stableStringify(cfg ?? null);
}
