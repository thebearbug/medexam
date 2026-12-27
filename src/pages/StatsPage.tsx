/**
 * 学习统计页：概览 6 指标 + 范围切换（全部/指定题库）+ 7/30 天趋势图 + 章节/题型维度统计。
 * 所有数值统一来自 core/stats（与首页 / 题库详情同源）。
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  BookX,
  ChevronRight,
  Flame,
  Layers,
  PenLine,
  Star,
  Target,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { Segmented } from '../components/Segmented';
import { LineChart } from '../components/charts/LineChart';
import { BarChart } from '../components/charts/BarChart';
import { TypeStats } from '../components/TypeStats';
import { listBanks } from '../db/repo';
import {
  emptyOverview,
  getChapterStats,
  getDailyTrend,
  getGlobalOverview,
  getTypeStats,
} from '../core/stats';
import { formatPercent } from '../core/utils';
import type { ChartDatum } from '../components/charts/chartUtils';
import type { ChapterStat, TypeStat } from '../types/models';

function StatCard({
  label,
  value,
  suffix,
  icon,
  tone,
}: {
  label: string;
  value: string;
  suffix?: string;
  icon: ReactNode;
  tone: string;
}): JSX.Element {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-3 shadow-card">
      <div className={`flex items-center gap-1 text-[11px] ${tone}`}>
        {icon}
        <span className="text-slate-400">{label}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-0.5">
        <span className="text-[18px] font-semibold leading-none text-slate-900">{value}</span>
        {suffix ? <span className="text-[11px] text-slate-400">{suffix}</span> : null}
      </div>
    </div>
  );
}

/** 'YYYY-MM-DD' → 'M/D'（图表横轴标签） */
function shortDate(key: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return key;
  return `${Number(m[2])}/${Number(m[3])}`;
}

function clampPct(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

function barTone(accuracy: number): { bar: string; text: string } {
  if (accuracy >= 80) return { bar: 'bg-green-500', text: 'text-green-600' };
  if (accuracy >= 60) return { bar: 'bg-primary-500', text: 'text-primary-600' };
  return { bar: 'bg-amber-500', text: 'text-amber-600' };
}

const EMPTY_CHAPTERS: ChapterStat[] = [];
const EMPTY_TYPES: TypeStat[] = [];
const EMPTY_TREND: Awaited<ReturnType<typeof getDailyTrend>> = [];

export function StatsPage(): JSX.Element {
  const navigate = useNavigate();
  const [scope, setScope] = useState<string>('all');
  const [days, setDays] = useState<number>(7);

  const banks = useLiveQuery(() => listBanks(), []) ?? [];

  const scopeBankId = scope === 'all' ? undefined : scope;

  const overview = useLiveQuery(() => getGlobalOverview(scopeBankId), [scopeBankId]) ?? emptyOverview();
  const trend = useLiveQuery(() => getDailyTrend(days, scopeBankId), [days, scopeBankId]) ?? EMPTY_TREND;
  const chapterStats = useLiveQuery(
    () => (scopeBankId ? getChapterStats(scopeBankId) : Promise.resolve(EMPTY_CHAPTERS)),
    [scopeBankId],
  ) ?? EMPTY_CHAPTERS;
  const typeStats = useLiveQuery(
    () => (scopeBankId ? getTypeStats(scopeBankId) : Promise.resolve(EMPTY_TYPES)),
    [scopeBankId],
  ) ?? EMPTY_TYPES;

  const attemptsData = useMemo<ChartDatum[]>(
    () => trend.map((p) => ({ label: shortDate(p.date), value: p.attempts })),
    [trend],
  );
  const accuracyData = useMemo<ChartDatum[]>(
    () => trend.map((p) => ({ label: shortDate(p.date), value: Math.round(p.accuracy * 10) / 10 })),
    [trend],
  );

  // 薄弱章节 Top 10（有作答的章节，正确率升序；getChapterStats 已排序）
  const weakChapters = useMemo(
    () => chapterStats.filter((c) => c.attempts > 0).slice(0, 10),
    [chapterStats],
  );

  const hasTrendData = overview.totalAttempts > 0;
  const scopeName = scopeBankId ? banks.find((b) => b.id === scopeBankId)?.name ?? '题库' : '全部题库';

  return (
    <AppShell>
      <PageHeader title="学习统计" subtitle={scopeName} onBack={() => navigate(-1)} />

      <main className="flex-1 space-y-4 px-4 pb-10 pt-3">
        {/* 范围切换 */}
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5">
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition active:scale-[0.97] ${
              scope === 'all' ? 'bg-primary-600 text-white shadow-sm' : 'bg-white text-slate-600 shadow-card'
            }`}
          >
            全部题库
          </button>
          {banks.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setScope(b.id)}
              className={`max-w-[160px] shrink-0 truncate rounded-full px-3.5 py-1.5 text-[12px] font-medium transition active:scale-[0.97] ${
                scope === b.id ? 'bg-primary-600 text-white shadow-sm' : 'bg-white text-slate-600 shadow-card'
              }`}
            >
              {b.name}
            </button>
          ))}
        </div>

        {/* 概览 6 指标 */}
        <section className="grid grid-cols-3 gap-2">
          <StatCard
            label="累计已答"
            value={String(overview.totalAttempts)}
            suffix="题"
            icon={<PenLine size={12} />}
            tone="text-primary-600"
          />
          <StatCard
            label="累计正确率"
            value={overview.totalAttempts > 0 ? formatPercent(overview.accuracy) : '—'}
            icon={<Target size={12} />}
            tone="text-primary-600"
          />
          <StatCard
            label="已做题目"
            value={String(overview.doneCount)}
            suffix="题"
            icon={<Layers size={12} />}
            tone="text-slate-500"
          />
          <StatCard
            label="连续学习"
            value={String(overview.streakDays)}
            suffix="天"
            icon={<Flame size={12} />}
            tone="text-amber-500"
          />
          <StatCard
            label="错题数"
            value={String(overview.wrongCount)}
            suffix="题"
            icon={<BookX size={12} />}
            tone="text-red-500"
          />
          <StatCard
            label="收藏数"
            value={String(overview.favCount)}
            suffix="题"
            icon={<Star size={12} />}
            tone="text-amber-500"
          />
        </section>

        {/* 趋势 */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-slate-800">
              <BarChart3 size={16} className="text-primary-600" />
              学习趋势
            </h3>
            <Segmented<number>
              value={days}
              size="sm"
              options={[
                { value: 7, label: '近 7 天' },
                { value: 30, label: '近 30 天' },
              ]}
              onChange={setDays}
            />
          </div>

          {!hasTrendData ? (
            <div className="py-6 text-center">
              <p className="text-[13px] text-slate-500">还没有学习记录</p>
              <p className="mt-1 text-[11px] text-slate-400">去任意题库练习几题，这里会展示每日答题数与正确率趋势。</p>
              <button
                type="button"
                onClick={() => navigate(scopeBankId ? `/practice/${scopeBankId}` : '/banks')}
                className="mt-3 h-10 rounded-xl bg-primary-600 px-4 text-[13px] font-semibold text-white transition active:scale-[0.98]"
              >
                去练习
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-slate-600">每日答题数</span>
                  <span className="text-[11px] text-slate-400">
                    合计 {trend.reduce((s, p) => s + p.attempts, 0)} 题
                  </span>
                </div>
                <LineChart data={attemptsData} height={140} color="#2563eb" />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-slate-600">每日正确率</span>
                  <span className="text-[11px] text-slate-400">满刻度 100%</span>
                </div>
                <BarChart data={accuracyData} height={130} color="#16a34a" yMax={100} />
              </div>
            </div>
          )}
        </section>

        {/* 维度统计 */}
        {scope === 'all' ? (
          <section className="rounded-2xl border border-dashed border-slate-200 bg-white p-4 text-center shadow-card">
            <p className="text-[13px] font-medium text-slate-600">章节与题型维度统计需选择具体题库</p>
            <p className="mt-1 text-[11px] text-slate-400">点击下方题库即可查看该库的薄弱章节与题型正确率</p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              {banks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setScope(b.id)}
                  className="rounded-xl border border-primary-200 bg-primary-50 px-3 py-1.5 text-[12px] font-medium text-primary-700 transition active:scale-[0.97]"
                >
                  {b.name}
                </button>
              ))}
              {banks.length === 0 ? <span className="text-[12px] text-slate-400">暂无题库</span> : null}
            </div>
          </section>
        ) : (
          <>
            {/* 章节正确率（薄弱优先） */}
            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-[14px] font-semibold text-slate-800">章节正确率（薄弱优先 Top 10）</h3>
              </div>
              {weakChapters.length === 0 ? (
                <p className="py-4 text-center text-[13px] text-slate-400">
                  该题库暂无章节作答记录，练习后即可查看薄弱章节。
                </p>
              ) : (
                <div className="space-y-2.5">
                  {weakChapters.map((c) => {
                    const p = clampPct(c.accuracy);
                    const tone = barTone(p);
                    return (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => navigate(`/practice/${scopeBankId}?chapter=${encodeURIComponent(c.key)}`)}
                        className="block w-full text-left transition active:scale-[0.99]"
                      >
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="min-w-0 flex-1 truncate font-medium text-slate-700">{c.key}</span>
                          <span className="flex shrink-0 items-center gap-1 text-slate-400">
                            已做 {c.done}/{c.total} ·{' '}
                            <span className={`font-semibold ${tone.text}`}>{formatPercent(p)}</span>
                            <ChevronRight size={13} />
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${p}%` }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 题型正确率 */}
            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <h3 className="mb-3 text-[14px] font-semibold text-slate-800">题型正确率</h3>
              <TypeStats
                stats={typeStats}
                emptyText="该题库暂无题型数据"
                onSelect={(t) => navigate(`/practice/${scopeBankId}?type=${encodeURIComponent(t)}`)}
              />
            </section>
          </>
        )}

        {scope !== 'all' && overview.totalAttempts === 0 ? (
          <EmptyState
            icon={<BarChart3 size={26} />}
            title="该题库还没有作答记录"
            description="完成一次练习后，这里会展示你的正确率与薄弱环节。"
            action={
              <button
                type="button"
                onClick={() => navigate(`/practice/${scopeBankId}`)}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                去练习
              </button>
            }
          />
        ) : null}
      </main>
    </AppShell>
  );
}
