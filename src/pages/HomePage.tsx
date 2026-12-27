/**
 * 首页：6 项核心指标 + 当前科目 / 继续练习 + 快捷入口 + 最近学习章节/记录。
 * 所有统计数值均来自 core/stats（与题库详情、统计页同源）。
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  BookX,
  Clock,
  Flame,
  Layers,
  PenLine,
  Play,
  RotateCcw,
  Settings,
  Star,
  Target,
  Upload,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { useApp } from '../store/AppContext';
import { useToast } from '../components/Toast';
import { emptyOverview, getGlobalOverview } from '../core/stats';
import {
  getBank,
  getLatestAttempt,
  getLatestResumable,
  getQuestionByKey,
  listBanks,
  listRecentSessions,
} from '../db/repo';
import { chapterKey } from '../core/chapters';
import { chaptersLabel } from '../core/scopeLabel';
import { examRemainingSec, isExamExpired, submitExam } from '../core/exam';
import { restoreBuiltinBanks } from '../core/seed';
import { formatDateTimeShort, formatDuration, formatPercent } from '../core/utils';
import { MODE_LABEL, TYPE_LABEL } from '../types/models';
import type { PracticeMode, Session } from '../types/models';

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

const MODE_SHORT: Record<PracticeMode, string> = {
  seq: '顺序',
  random: '随机',
  recite: '背题',
  quick: '快刷',
  chapter: '章节',
  type: '题型',
  wrong: '错题',
  fav: '收藏',
  exam: '模拟考',
};

export function HomePage(): JSX.Element {
  const navigate = useNavigate();
  const { settings, patchSettings } = useApp();
  const { show } = useToast();

  const overview = useLiveQuery(() => getGlobalOverview(), []) ?? emptyOverview();
  const banks = useLiveQuery(() => listBanks(), []);
  const activeBank = useLiveQuery(
    () => (settings.activeBankId ? getBank(settings.activeBankId) : Promise.resolve(undefined)),
    [settings.activeBankId],
  );
  const resumable = useLiveQuery(() => getLatestResumable(), []);
  const resumableBank = useLiveQuery(
    () => (resumable ? getBank(resumable.bankId) : Promise.resolve(undefined)),
    [resumable?.bankId],
  );
  const recent = useLiveQuery(() => listRecentSessions(5), []) ?? [];
  const latestAttempt = useLiveQuery(() => getLatestAttempt(), []);
  const lastQuestion = useLiveQuery(
    () => (latestAttempt ? getQuestionByKey(latestAttempt.key) : Promise.resolve(undefined)),
    [latestAttempt?.key],
  );
  const [restoring, setRestoring] = useState(false);

  const bankMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of banks ?? []) m.set(b.id, b.name);
    return m;
  }, [banks]);

  const lastChapterText = useMemo(() => {
    if (!lastQuestion) return '';
    return lastQuestion.chapter.length > 0 ? chapterKey(lastQuestion.chapter) : '未分类章节';
  }, [lastQuestion]);

  /** v1.6：继续练习提示行的章节文案（无章节筛选 → 空串，不渲染占位） */
  const resumeChapterText = useMemo(() => {
    const chs = (resumable?.filter?.chapters ?? []).filter((c) => typeof c === 'string' && c.trim());
    if (chs.length === 0) return '';
    return chaptersLabel(resumable?.filter?.chapters);
  }, [resumable?.filter]);

  const handleContinue = async (): Promise<void> => {
    if (!resumable) {
      navigate('/banks');
      return;
    }
    if (resumable.mode === 'exam' && isExamExpired(resumable)) {
      try {
        await submitExam(resumable.id);
        navigate(`/exam-result/${resumable.id}`);
      } catch (e) {
        show(e instanceof Error ? e.message : '交卷失败', 'error');
      }
      return;
    }
    navigate(`/quiz/${resumable.id}`);
  };

  const handleRestoreBuiltin = async (): Promise<void> => {
    if (restoring) return;
    setRestoring(true);
    try {
      const r = await restoreBuiltinBanks();
      if (r.restored.length > 0) {
        show(`已恢复 ${r.restored.length} 个内置题库`, 'success');
      } else {
        show('内置题库均已存在，无需恢复');
      }
    } catch (e) {
      show(e instanceof Error ? e.message : '恢复内置题库失败', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handleRecentClick = (s: Session): void => {
    if (s.status === 'active') {
      navigate(`/quiz/${s.id}`);
      return;
    }
    if (s.mode === 'exam') {
      navigate(`/exam-result/${s.id}`);
      return;
    }
    navigate(`/bank/${s.bankId}`);
  };

  const recentDesc = (s: Session): string => {
    if (s.mode === 'exam' && s.status === 'finished' && s.result) {
      return `得分 ${s.result.score} 分 · 正确 ${s.result.correctCount}/${s.result.total}`;
    }
    return `第 ${Math.min((s.index ?? 0) + 1, s.items.length)} / ${s.items.length} 题`;
  };

  const loading = banks === undefined;

  return (
    <AppShell showTab>
      <PageHeader
        title="医考智练"
        subtitle="离线医学考试刷题"
        right={
          <button
            type="button"
            aria-label="设置"
            onClick={() => navigate('/settings')}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition active:scale-95 active:bg-slate-100"
          >
            <Settings size={20} />
          </button>
        }
      />
      <main className="flex-1 space-y-4 px-4 pb-24 pt-3">
        {loading ? (
          <div className="py-16 text-center text-[13px] text-slate-400">正在加载…</div>
        ) : (banks ?? []).length === 0 ? (
          <EmptyState
            icon={<Layers size={28} />}
            title="还没有题库"
            description="恢复内置医学题库，或导入自己的题库文件（Excel / CSV / JSON）开始刷题。"
            action={
              <>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleRestoreBuiltin()}
                  className="h-11 rounded-xl bg-primary-600 px-4 text-[14px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
                >
                  {restoring ? '正在恢复…' : '恢复内置题库'}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/import')}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-4 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
                >
                  导入题库
                </button>
              </>
            }
          />
        ) : (
          <>
            {/* 当前科目 + 继续练习 */}
            <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary-600 to-primary-700 p-4 text-white shadow-lg">
              <div className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10" />
              <div className="pointer-events-none absolute -bottom-12 right-10 h-24 w-24 rounded-full bg-white/5" />
              <div className="relative flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12px] text-primary-100/90">当前学习科目</p>
                  <h2 className="mt-0.5 truncate text-[20px] font-semibold">
                    {activeBank?.name ?? '尚未选择科目'}
                  </h2>
                  <p className="mt-1 line-clamp-1 text-[12px] text-primary-100/80">
                    {activeBank
                      ? `${activeBank.subject} · 共 ${activeBank.qcount} 题`
                      : '从题库中选择或导入一个科目开始练习'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/banks')}
                  className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1.5 text-[12px] font-medium text-white transition active:scale-95"
                >
                  切换
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleContinue()}
                className="relative mt-4 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-white text-[15px] font-semibold text-primary-700 shadow-sm transition active:scale-[0.99]"
              >
                <Play size={17} />
                {resumable
                  ? resumable.mode === 'exam'
                    ? `继续模拟考试${resumable.mode === 'exam' && examRemainingSec(resumable) >= 0 ? `（剩余 ${Math.floor(examRemainingSec(resumable) / 60)} 分）` : ''}`
                    : '继续练习'
                  : '开始练习'}
              </button>
              {resumable ? (
                <p className="relative mt-2 truncate text-[11px] text-primary-100/85">
                  {MODE_LABEL[resumable.mode]} · {resumableBank?.name ?? '题库'} · 第{' '}
                  {Math.min(resumable.index + 1, resumable.items.length)} / {resumable.items.length} 题
                </p>
              ) : null}
              {resumable && resumeChapterText ? (
                <span
                  data-resume-chapter
                  title={resumeChapterText}
                  className="block truncate text-[11px] text-primary-100/70"
                >
                  {resumeChapterText}
                </span>
              ) : null}
            </section>

            {/* 6 项指标 */}
            <section className="grid grid-cols-3 gap-2">
              <StatCard
                label="今日已答"
                value={String(overview.todayAttempts)}
                suffix="题"
                icon={<PenLine size={12} />}
                tone="text-primary-600"
              />
              <StatCard
                label="今日正确率"
                value={overview.todayAttempts > 0 ? formatPercent(overview.todayAccuracy) : '—'}
                icon={<Target size={12} />}
                tone="text-primary-600"
              />
              <StatCard
                label="今日时长"
                value={overview.todayMs > 0 ? formatDuration(overview.todayMs) : '0秒'}
                icon={<Clock size={12} />}
                tone="text-slate-500"
              />
              <StatCard
                label="累计已答"
                value={String(overview.totalAttempts)}
                suffix="题"
                icon={<Layers size={12} />}
                tone="text-slate-500"
              />
              <StatCard
                label="累计正确率"
                value={overview.totalAttempts > 0 ? formatPercent(overview.accuracy) : '—'}
                icon={<Target size={12} />}
                tone="text-slate-500"
              />
              <StatCard
                label="连续学习"
                value={String(overview.streakDays)}
                suffix="天"
                icon={<Flame size={12} />}
                tone="text-amber-500"
              />
            </section>

            {/* 快捷入口 */}
            <section className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => navigate('/wrong')}
                className="relative flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-white py-3 shadow-card transition active:scale-[0.97]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 text-red-500">
                  <BookX size={20} />
                </span>
                <span className="text-[12px] text-slate-600">错题本</span>
                {overview.wrongCount > 0 ? (
                  <span className="absolute right-2 top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
                    {overview.wrongCount > 99 ? '99+' : overview.wrongCount}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => navigate('/favorites')}
                className="relative flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-white py-3 shadow-card transition active:scale-[0.97]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-500">
                  <Star size={20} />
                </span>
                <span className="text-[12px] text-slate-600">收藏夹</span>
                {overview.favCount > 0 ? (
                  <span className="absolute right-2 top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white">
                    {overview.favCount > 99 ? '99+' : overview.favCount}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => navigate('/stats')}
                className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-white py-3 shadow-card transition active:scale-[0.97]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-50 text-primary-600">
                  <BarChart3 size={20} />
                </span>
                <span className="text-[12px] text-slate-600">学习统计</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/import')}
                className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-white py-3 shadow-card transition active:scale-[0.97]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-50 text-green-600">
                  <Upload size={20} />
                </span>
                <span className="text-[12px] text-slate-600">导入题库</span>
              </button>
            </section>

            {/* 最近学习章节 */}
            {lastQuestion && latestAttempt && bankMap.has(lastQuestion.bankId) ? (
              <section>
                <h3 className="mb-2 px-0.5 text-[14px] font-semibold text-slate-800">最近学习章节</h3>
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      `/practice/${lastQuestion.bankId}?chapter=${encodeURIComponent(
                        chapterKey(lastQuestion.chapter),
                      )}`,
                    )
                  }
                  className="flex w-full items-center gap-3 rounded-2xl border border-slate-100 bg-white p-3.5 text-left shadow-card transition active:scale-[0.995]"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600">
                    <Layers size={19} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium text-slate-800">
                      {lastChapterText}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                      {bankMap.get(lastQuestion.bankId)} · {TYPE_LABEL[lastQuestion.type] ?? '未分类'} ·{' '}
                      {formatDateTimeShort(latestAttempt.ts)}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12px] font-medium text-primary-600">继续练</span>
                </button>
              </section>
            ) : null}

            {/* 最近学习记录 */}
            <section>
              <h3 className="mb-2 px-0.5 text-[14px] font-semibold text-slate-800">最近学习记录</h3>
              {recent.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white/60 px-4 py-6 text-center text-[13px] text-slate-400">
                  还没有练习记录，选择一个题库开始刷题吧
                </div>
              ) : (
                <div className="space-y-2">
                  {recent.map((s) => {
                    // v1.6：章节文案作为卡片最后一行（带字符预算，不打断既有行 1/行 2 的相邻文案）
                    const chapterText = chaptersLabel(s.filter?.chapters);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        data-recent-session={s.id}
                        onClick={() => handleRecentClick(s)}
                        className="flex w-full items-center gap-3 rounded-2xl border border-slate-100 bg-white px-3.5 py-3 text-left shadow-card transition active:scale-[0.995]"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[11px] font-semibold ${
                            s.mode === 'exam'
                              ? 'bg-amber-50 text-amber-600'
                              : s.status === 'active'
                                ? 'bg-primary-50 text-primary-600'
                                : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {MODE_SHORT[s.mode]}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-slate-800">
                            {bankMap.get(s.bankId) ?? '已删除题库'} · {MODE_LABEL[s.mode]}
                            {s.status === 'active' ? ' · 进行中' : ''}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                            {recentDesc(s)} · {formatDateTimeShort(s.updatedAt)}
                          </span>
                          <span
                            data-recent-chapter
                            title={chapterText}
                            className="mt-0.5 block truncate text-[11px] text-slate-400"
                          >
                            {chapterText}
                          </span>
                        </span>
                        {s.status === 'active' ? (
                          <RotateCcw size={15} className="shrink-0 text-primary-500" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <p className="pt-1 text-center text-[11px] text-slate-300">
              数据全部保存在本机 · 可离线使用
            </p>
          </>
        )}
      </main>
    </AppShell>
  );
}
