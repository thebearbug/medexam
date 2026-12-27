/**
 * 模拟考成绩页：得分环 + 各题型正确率 + 逐题解析（折叠展开）+ 快捷入口。
 * 成绩取 session.result（交卷时持久化）；异常缺失时用 computeExamResult 兜底。
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BookX,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Home,
  RotateCcw,
  Target,
  XCircle,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { ProgressRing } from '../components/ProgressRing';
import { EmptyState } from '../components/EmptyState';
import { QuestionCard } from '../components/QuestionCard';
import { computeExamResult } from '../core/exam';
import { getQuestionsByKeys, getSession } from '../db/repo';
import { formatDuration, formatPercent, stripHtmlTags } from '../core/utils';
import { TYPE_LABEL } from '../types/models';
import type { ExamResult, QKey, Question } from '../types/models';

interface ResultData {
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>;
  questions: Question[];
}

function clampPct(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

export function ExamResultPage(): JSX.Element {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});

  // 会话 + 题目一次性读出（useLiveQuery 自动追踪 sessions/questions 表变化）
  const data = useLiveQuery<ResultData | null>(async () => {
    const s = await getSession(sessionId);
    if (!s) return null;
    const questions = s.items.length > 0 ? await getQuestionsByKeys(s.items) : [];
    return { session: s, questions };
  }, [sessionId]);

  const status = data?.session.status;
  // 未交卷的会话 → 回到答题页继续作答
  useEffect(() => {
    if (status === 'active') navigate(`/quiz/${sessionId}`, { replace: true });
  }, [status, sessionId, navigate]);

  const result: ExamResult | undefined = useMemo(() => {
    if (!data) return undefined;
    const s = data.session;
    if (s.result) return s.result;
    if (s.status !== 'finished') return undefined;
    const map = new Map<QKey, Question>();
    for (const q of data.questions) map.set(q.key, q);
    return computeExamResult(s, map);
  }, [data]);

  const items = useMemo<Question[]>(() => {
    if (!data) return [];
    const map = new Map<QKey, Question>();
    for (const q of data.questions) map.set(q.key, q);
    const out: Question[] = [];
    for (const k of data.session.items) {
      const q = map.get(k);
      if (q) out.push(q);
    }
    return out;
  }, [data]);

  const toggle = (key: string): void => {
    setOpenKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (data === undefined) {
    return (
      <AppShell>
        <PageHeader title="模拟考成绩" onBack={() => navigate('/')} />
        <main className="flex-1 px-4 py-16 text-center text-[13px] text-slate-400">正在加载成绩…</main>
      </AppShell>
    );
  }

  if (data === null) {
    return (
      <AppShell>
        <PageHeader title="模拟考成绩" onBack={() => navigate('/')} />
        <main className="flex-1">
          <EmptyState
            icon={<BookX size={28} />}
            title="未找到该模拟考记录"
            description="记录可能已被删除或链接有误。"
            action={
              <button
                type="button"
                onClick={() => navigate('/')}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                返回首页
              </button>
            }
          />
        </main>
      </AppShell>
    );
  }

  const session = data.session;

  if (status === 'active') {
    return (
      <AppShell>
        <PageHeader title="模拟考成绩" onBack={() => navigate('/')} />
        <main className="flex-1 px-4 py-16 text-center text-[13px] text-slate-400">
          该模拟考尚未交卷，正在返回答题页…
        </main>
      </AppShell>
    );
  }

  if (status === 'abandoned' || !result) {
    return (
      <AppShell>
        <PageHeader title="模拟考成绩" onBack={() => navigate('/')} />
        <main className="flex-1">
          <EmptyState
            icon={<BookX size={28} />}
            title="本次模拟考没有成绩"
            description={status === 'abandoned' ? '该模拟考已放弃。' : '未找到成绩数据，请重新开始一次模拟考试。'}
            action={
              <button
                type="button"
                onClick={() => navigate('/')}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                返回首页
              </button>
            }
          />
        </main>
      </AppShell>
    );
  }

  const passed = result.score >= 60;
  const wrongCount = Math.max(0, result.total - result.correctCount);
  const unanswered = Math.max(0, result.total - result.answeredCount);

  return (
    <AppShell>
      <PageHeader title="模拟考成绩" onBack={() => navigate('/')} />

      <main className="flex-1 space-y-4 px-4 pb-28 pt-4">
        {/* 成绩卡 */}
        <section className="flex flex-col items-center rounded-2xl border border-slate-100 bg-white p-5 shadow-card">
          <ProgressRing value={clampPct(result.score)} size={136} stroke={11} color={passed ? '#16a34a' : '#2563eb'}>
            <div className="text-center">
              <div className="text-[32px] font-bold leading-none text-slate-900">{result.score}</div>
              <div className="mt-1 text-[12px] text-slate-400">分</div>
            </div>
          </ProgressRing>
          <span
            className={`mt-3 rounded-full px-3 py-1 text-[12px] font-semibold ${
              passed ? 'bg-green-50 text-green-600' : 'bg-amber-50 text-amber-600'
            }`}
          >
            {passed ? '合格 · 达到 60 分及格线' : '未合格 · 及格线 60 分'}
          </span>

          <div className="mt-4 grid w-full grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 py-2">
              <div className="text-[16px] font-semibold leading-tight text-slate-900">
                {result.correctCount}
                <span className="text-[12px] font-normal text-slate-400"> / {result.total}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-slate-400">
                <Target size={12} />
                正确题数
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 py-2">
              <div className="text-[16px] font-semibold leading-tight text-slate-900">
                {formatPercent(result.accuracy)}
              </div>
              <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-slate-400">
                <CheckCircle2 size={12} />
                正确率
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 py-2">
              <div className="text-[16px] font-semibold leading-tight text-slate-900">
                {formatDuration(result.usedMs)}
              </div>
              <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-slate-400">
                <Clock size={12} />
                用时
              </div>
            </div>
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            已作答 {result.answeredCount} / {result.total} 题
            {unanswered > 0 ? ` · 未作答 ${unanswered} 题（计为错误）` : ''}
          </p>
        </section>

        {/* 各题型正确率 */}
        {result.perType.length > 0 ? (
          <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
            <h3 className="mb-3 text-[14px] font-semibold text-slate-800">各题型正确率</h3>
            <div className="space-y-2.5">
              {result.perType.map((t) => {
                const p = clampPct(t.accuracy);
                const bar = p >= 80 ? 'bg-green-500' : p >= 60 ? 'bg-primary-500' : 'bg-amber-500';
                return (
                  <div key={t.type || 'blank'}>
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="min-w-0 truncate font-medium text-slate-700">
                        {TYPE_LABEL[t.type] ?? (t.type || '未分类')}
                      </span>
                      <span className="shrink-0 text-slate-400">
                        {t.correct} / {t.total} ·{' '}
                        <span
                          className={`font-semibold ${
                            p >= 80 ? 'text-green-600' : p >= 60 ? 'text-primary-600' : 'text-amber-600'
                          }`}
                        >
                          {formatPercent(p)}
                        </span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full ${bar}`} style={{ width: `${p}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* 逐题解析 */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-[14px] font-semibold text-slate-800">逐题解析</h3>
            <span className="text-[11px] text-slate-400">点击题目展开查看答案与解析</span>
          </div>
          {items.length === 0 ? (
            <p className="rounded-2xl bg-white py-8 text-center text-[13px] text-slate-400 shadow-card">暂无题目数据</p>
          ) : (
            items.map((q, idx) => {
              const ans = session.answers?.[q.key];
              const selected = ans?.selected ?? '';
              const answered = selected !== '';
              const isCorrect = !!result.results[q.key];
              const open = !!openKeys[q.key];
              return (
                <div key={q.key} className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-card">
                  <button
                    type="button"
                    onClick={() => toggle(q.key)}
                    aria-expanded={open}
                    className="flex w-full items-start gap-2.5 p-3.5 text-left transition active:bg-slate-50"
                  >
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[12px] font-semibold ${
                        answered
                          ? isCorrect
                            ? 'bg-green-50 text-green-600'
                            : 'bg-red-50 text-red-600'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-[14px] leading-snug text-slate-800">
                        {stripHtmlTags(q.stem) || '（题干为空）'}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">
                          {TYPE_LABEL[q.type] ?? '未分类'}
                        </span>
                        {answered ? (
                          isCorrect ? (
                            <span className="flex items-center gap-0.5 font-medium text-green-600">
                              <CheckCircle2 size={12} />
                              正确
                            </span>
                          ) : (
                            <span className="flex items-center gap-0.5 font-medium text-red-600">
                              <XCircle size={12} />
                              错误
                            </span>
                          )
                        ) : (
                          <span className="font-medium text-slate-400">未作答</span>
                        )}
                      </div>
                    </div>
                    <span className="mt-1 shrink-0 text-slate-400">
                      {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                    </span>
                  </button>
                  {open ? (
                    <div className="border-t border-slate-100 p-3.5">
                      <QuestionCard
                        question={q}
                        selected={selected}
                        submitted
                        correct={answered ? isCorrect : null}
                        review
                        showExplain
                        interactive={false}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </section>
      </main>

      {/* 底部操作栏 */}
      <div
        className="fixed bottom-0 left-1/2 z-30 w-full max-w-[480px] -translate-x-1/2 border-t border-slate-100 bg-white/95 px-4 pt-3 backdrop-blur md:rounded-b-3xl"
        style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}
      >
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => navigate('/wrong')}
            className="flex h-11 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white text-[13px] font-medium text-slate-700 transition active:scale-[0.98]"
          >
            <BookX size={15} />
            错题本{wrongCount > 0 ? `（${wrongCount}）` : ''}
          </button>
          <button
            type="button"
            onClick={() => navigate(`/practice/${session.bankId}?mode=wrong`)}
            className="flex h-11 items-center justify-center gap-1 rounded-xl border border-primary-200 bg-primary-50 text-[13px] font-semibold text-primary-700 transition active:scale-[0.98]"
          >
            <RotateCcw size={15} />
            错题重练
          </button>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex h-11 items-center justify-center gap-1 rounded-xl bg-primary-600 text-[13px] font-semibold text-white transition active:scale-[0.98]"
          >
            <Home size={15} />
            返回首页
          </button>
        </div>
      </div>
    </AppShell>
  );
}
