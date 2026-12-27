/**
 * 单题回顾（/review/:bankId/:qno）：只读展示题目、正确答案与解析，
 * 并提供 收藏 / 移出或加入错题 / 标记或取消已掌握 / 去练习。
 */
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BookOpen,
  BookX,
  CheckCircle2,
  Play,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { QuestionCard } from '../components/QuestionCard';
import { useToast } from '../components/Toast';
import { getProgressRow, getQuestion } from '../db/repo';
import { addWrong, markMastered, removeWrong, toggleFavorite } from '../core/quiz';
import { formatDateTimeShort } from '../core/utils';
import type { ProgressRow, Question } from '../types/models';

interface ReviewData {
  question: Question;
  progress: ProgressRow | null;
}

export function ReviewPage(): JSX.Element {
  const { bankId = '', qno = '' } = useParams();
  const navigate = useNavigate();
  const { show } = useToast();
  const [busy, setBusy] = useState(false);

  const data = useLiveQuery<ReviewData | null>(async () => {
    const q = await getQuestion(bankId, qno);
    if (!q) return null;
    const p = await getProgressRow(q.key);
    return { question: q, progress: p ?? null };
  }, [bankId, qno]);

  if (data === undefined) {
    return (
      <AppShell>
        <PageHeader title="题目回顾" onBack={() => navigate(-1)} />
        <main className="flex-1 space-y-3 px-4 py-4">
          <div className="h-28 animate-pulse rounded-2xl bg-white shadow-card" />
          <div className="h-12 animate-pulse rounded-2xl bg-white shadow-card" />
          <div className="h-12 animate-pulse rounded-2xl bg-white shadow-card" />
        </main>
      </AppShell>
    );
  }

  if (data === null) {
    return (
      <AppShell>
        <PageHeader title="题目回顾" onBack={() => navigate(-1)} />
        <main className="flex-1">
          <EmptyState
            icon={<BookOpen size={28} />}
            title="题目不存在"
            description="该题目可能已被删除，或题库已不存在。"
            action={
              <button
                type="button"
                onClick={() => navigate('/banks')}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                去题库列表
              </button>
            }
          />
        </main>
      </AppShell>
    );
  }

  const { question, progress } = data;
  const key = question.key;
  const bId = question.bankId || bankId;
  const attempts = progress?.attempts ?? 0;
  const favorite = !!progress?.favorite;
  const inWrong = !!progress?.inWrong;
  const mastered = !!progress?.mastered;

  const run = async (fn: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      show(e instanceof Error ? e.message : '操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFav = (): void => {
    void run(async () => {
      const fav = await toggleFavorite(bId, key);
      show(fav ? '已收藏' : '已取消收藏');
    });
  };

  const handleWrongToggle = (): void => {
    void run(async () => {
      if (inWrong) {
        await removeWrong(bId, key);
        show('已移出错题本', 'success');
      } else {
        await addWrong(bId, key);
        show('已加入错题本', 'success');
      }
    });
  };

  const handleMastered = (): void => {
    void run(async () => {
      await markMastered(bId, key, !mastered);
      show(!mastered ? '已标记为已掌握' : '已取消已掌握标记', 'success');
    });
  };

  return (
    <AppShell>
      <PageHeader title="题目回顾" subtitle={`第 ${question.no} 题`} onBack={() => navigate(-1)} />

      <main className="flex-1 space-y-3 px-4 pb-40 pt-3">
        <QuestionCard
          question={question}
          selected={attempts > 0 ? progress?.lastSelected ?? '' : ''}
          submitted
          correct={attempts > 0 ? !!progress?.lastCorrect : null}
          review
          showExplain
          interactive={false}
        />

        {/* 作答记录 */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
          <h3 className="mb-2.5 text-[14px] font-semibold text-slate-800">我的作答记录</h3>
          {attempts === 0 ? (
            <p className="text-[12px] leading-relaxed text-slate-400">
              这道题还没有作答记录，去练习中做一做吧。
            </p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-slate-50 py-2">
                  <div className="text-[16px] font-semibold leading-none text-slate-900">{attempts}</div>
                  <div className="mt-1 text-[11px] text-slate-400">作答次数</div>
                </div>
                <div className="rounded-xl bg-green-50 py-2">
                  <div className="text-[16px] font-semibold leading-none text-green-600">
                    {progress?.correctCount ?? 0}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">答对次数</div>
                </div>
                <div className="rounded-xl bg-red-50 py-2">
                  <div className="text-[16px] font-semibold leading-none text-red-600">
                    {progress?.wrongCount ?? 0}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">答错次数</div>
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                {progress && progress.lastTs > 0 ? (
                  <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-500">
                    最近作答 {formatDateTimeShort(progress.lastTs)}
                  </span>
                ) : null}
                {progress ? (
                  progress.lastCorrect ? (
                    <span className="rounded-md bg-green-50 px-2 py-1 font-medium text-green-600">上次答对</span>
                  ) : (
                    <span className="rounded-md bg-red-50 px-2 py-1 font-medium text-red-600">上次答错</span>
                  )
                ) : null}
                {inWrong ? (
                  <span className="rounded-md bg-red-50 px-2 py-1 font-medium text-red-600">在错题本中</span>
                ) : null}
                {mastered ? (
                  <span className="rounded-md bg-green-50 px-2 py-1 font-medium text-green-600">已掌握</span>
                ) : null}
                {favorite ? (
                  <span className="rounded-md bg-amber-50 px-2 py-1 font-medium text-amber-600">已收藏</span>
                ) : null}
              </div>
            </>
          )}
        </section>
      </main>

      {/* 底部操作栏 */}
      <div
        className="fixed bottom-0 left-1/2 z-30 w-full max-w-[480px] -translate-x-1/2 border-t border-slate-100 bg-white/95 px-4 pt-3 backdrop-blur md:rounded-b-3xl"
        style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}
      >
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleFav}
            className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-medium transition active:scale-[0.98] disabled:opacity-60 ${
              favorite
                ? 'border-amber-300 bg-amber-100 text-amber-700'
                : 'border-amber-200 bg-amber-50 text-amber-600'
            }`}
          >
            <Star size={15} fill={favorite ? 'currentColor' : 'none'} />
            {favorite ? '取消收藏' : '收藏'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleWrongToggle}
            className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-medium transition active:scale-[0.98] disabled:opacity-60 ${
              inWrong
                ? 'border-red-200 bg-red-50 text-red-600'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            {inWrong ? <Trash2 size={15} /> : <BookX size={15} />}
            {inWrong ? '移出错题本' : '加入错题本'}
          </button>

          <button
            type="button"
            disabled={busy || (!inWrong && !mastered)}
            onClick={handleMastered}
            className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-medium transition active:scale-[0.98] disabled:opacity-40 ${
              mastered
                ? 'border-green-200 bg-green-50 text-green-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            {mastered ? <RotateCcw size={15} /> : <CheckCircle2 size={15} />}
            {mastered ? '取消已掌握' : '标记已掌握'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => navigate(`/practice/${bId}`)}
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary-600 text-[13px] font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-60"
          >
            <Play size={15} />
            去练习
          </button>
        </div>
      </div>
    </AppShell>
  );
}
