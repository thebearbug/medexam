/**
 * 收藏夹：题库切换（含全部题库）+ 收藏列表 + 取消收藏 + 查看解析 + 「收藏练习」。
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronDown, Library, Play, Star } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { Sheet } from '../components/Sheet';
import { QuestionListItem } from '../components/QuestionListItem';
import { useToast } from '../components/Toast';
import { getQuestionsByKeys, listBanks, listFav } from '../db/repo';
import { EmptyScopeError, createOrResumeSession } from '../core/session';
import { toggleFavorite } from '../core/quiz';
import type { ProgressRow, Question } from '../types/models';

interface FavEntry {
  progress: ProgressRow;
  question: Question;
}

export function FavoritesPage(): JSX.Element {
  const navigate = useNavigate();
  const { show } = useToast();

  const banks = useLiveQuery(() => listBanks(), []);
  const [bankFilter, setBankFilter] = useState<string>('all');
  const [bankSheet, setBankSheet] = useState(false);
  const [starting, setStarting] = useState(false);

  // 所选题库被删除时回退到「全部题库」
  useEffect(() => {
    if (!banks || bankFilter === 'all') return;
    if (!banks.some((b) => b.id === bankFilter)) setBankFilter('all');
  }, [banks, bankFilter]);

  const rawEntries = useLiveQuery<FavEntry[]>(async () => {
    const rows = await listFav(bankFilter === 'all' ? undefined : bankFilter);
    if (rows.length === 0) return [];
    const qs = await getQuestionsByKeys(rows.map((r) => r.key));
    const qMap = new Map<string, Question>();
    for (const q of qs) qMap.set(q.key, q);
    const out: FavEntry[] = [];
    for (const r of rows) {
      const q = qMap.get(r.key);
      if (q) out.push({ progress: r, question: q });
    }
    out.sort((a, b) => (b.progress.favTs || 0) - (a.progress.favTs || 0));
    return out;
  }, [bankFilter]);

  const entries = rawEntries ?? [];

  const bankMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of banks ?? []) m.set(b.id, b.name);
    return m;
  }, [banks]);

  const bankName = bankFilter === 'all' ? '全部题库' : bankMap.get(bankFilter) ?? '题库';

  const changeBank = (id: string): void => {
    setBankFilter(id);
    setBankSheet(false);
  };

  const cancelFav = async (bankId: string, key: string): Promise<void> => {
    try {
      await toggleFavorite(bankId, key);
      show('已取消收藏');
    } catch (e) {
      show(e instanceof Error ? e.message : '操作失败', 'error');
    }
  };

  const startPractice = async (): Promise<void> => {
    if (starting) return;
    if (bankFilter === 'all') {
      show('全部题库请先选择具体题库开始练习', 'error');
      setBankSheet(true);
      return;
    }
    if (entries.length === 0) {
      show('当前题库暂无收藏题目', 'error');
      return;
    }
    setStarting(true);
    try {
      const s = await createOrResumeSession(bankFilter, 'fav', { source: 'fav' });
      navigate(`/quiz/${s.id}`);
    } catch (e) {
      if (e instanceof EmptyScopeError) show(e.message, 'error');
      else show(e instanceof Error ? e.message : '创建收藏练习失败', 'error');
    } finally {
      setStarting(false);
    }
  };

  const goPracticeBank = (): void => {
    if (bankFilter !== 'all') navigate(`/practice/${bankFilter}`);
    else navigate('/banks');
  };

  const loading = rawEntries === undefined;

  return (
    <AppShell>
      <PageHeader
        title="收藏夹"
        subtitle={`${bankName} · 共 ${entries.length} 题`}
        onBack={() => navigate(-1)}
      />

      <main className="flex-1 space-y-3 px-4 pb-10 pt-3">
        {/* 题库切换 + 收藏练习 */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setBankSheet(true)}
            className="flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-left text-[13px] font-medium text-slate-700 transition active:scale-[0.99]"
          >
            <Library size={15} className="shrink-0 text-primary-600" />
            <span className="min-w-0 flex-1 truncate">{bankName}</span>
            <ChevronDown size={16} className="shrink-0 text-slate-400" />
          </button>
          <button
            type="button"
            disabled={starting}
            onClick={() => void startPractice()}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 text-[13px] font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-60"
          >
            <Play size={15} />
            {starting ? '准备中…' : '收藏练习'}
          </button>
        </div>

        {loading ? (
          <div className="space-y-2.5 pt-1">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl bg-white shadow-card" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<Star size={28} />}
            title="暂无收藏"
            description="答题时点击星标即可收藏题目，这里可随时查看解析或集中练习。"
            action={
              <button
                type="button"
                onClick={goPracticeBank}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                去练习
              </button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {entries.map((e) => {
              const key = e.question.key;
              return (
                <QuestionListItem
                  key={key}
                  question={e.question}
                  progress={e.progress}
                  bankName={bankFilter === 'all' ? bankMap.get(e.progress.bankId) ?? '未知题库' : undefined}
                  onClick={() => navigate(`/review/${e.progress.bankId}/${encodeURIComponent(e.question.no)}`)}
                  right={
                    <button
                      type="button"
                      aria-label="取消收藏"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void cancelFav(e.progress.bankId, key);
                      }}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-500 transition active:scale-95"
                    >
                      <Star size={17} fill="currentColor" />
                    </button>
                  }
                />
              );
            })}
          </div>
        )}
      </main>

      {/* 题库选择弹层 */}
      <Sheet open={bankSheet} title="选择题库" onClose={() => setBankSheet(false)}>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => changeBank('all')}
            className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition active:scale-[0.99] ${
              bankFilter === 'all'
                ? 'border-primary-300 bg-primary-50 text-primary-700'
                : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            <span className="text-[14px] font-medium">全部题库</span>
            {bankFilter === 'all' ? <Check size={17} /> : null}
          </button>
          {(banks ?? []).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => changeBank(b.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-3 text-left transition active:scale-[0.99] ${
                bankFilter === b.id
                  ? 'border-primary-300 bg-primary-50 text-primary-700'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">{b.name}</span>
                <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                  {b.subject} · 共 {b.qcount} 题
                </span>
              </span>
              {bankFilter === b.id ? <Check size={17} className="shrink-0" /> : null}
            </button>
          ))}
          {(banks ?? []).length === 0 ? (
            <p className="py-6 text-center text-[13px] text-slate-400">暂无题库</p>
          ) : null}
        </div>
      </Sheet>
    </AppShell>
  );
}
