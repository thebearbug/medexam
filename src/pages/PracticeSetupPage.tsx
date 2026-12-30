/**
 * 刷题设置页：题型 / 章节 / 模式 三个入口弹层 + 范围题量实时统计 + 开始/继续练习。
 * 支持 URL 预选：?chapter=<key>&type=<code>&mode=<seq|random|recite|quick|chapter|type|wrong|fav|exam>
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  BookX,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Layers,
  ListChecks,
  Play,
  RotateCcw,
  Shuffle,
  Star,
  Timer,
  Zap,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { Sheet } from '../components/Sheet';
import { ChapterTree } from '../components/ChapterTree';
import { ToggleRow } from '../components/Toggle';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { buildChapterTree, chapterKey } from '../core/chapters';
import { detectBankTypeMode } from '../core/sorter';
import { buildScopeQuestions, isSharedMode, scopeSignature } from '../core/scope';
import { EmptyScopeError, createOrResumeSession, resolveResume, resolveResumeShared } from '../core/session';
import { countScopeRecords, redoScopeProgress } from '../core/redo';
import { buildExamDefaults, defaultTypeRatios } from '../core/exam';
import { chaptersLabel } from '../core/scopeLabel';
import { typeScopeOptions } from '../core/typeScope';
import { patchPracticeState, readPracticeState } from '../core/uiMemory';
import { getBank, getProgress, getQuestions, listActiveSessions, listSessionsByBank } from '../db/repo';
import { formatDateTimeShort } from '../core/utils';
import { MODE_DESC, MODE_LABEL, MODE_ORDER, TYPE_LABEL, TYPE_ORDER } from '../types/models';
import type { ExamConfig, PracticeMode, ScopeFilter, Session } from '../types/models';

/** 合法模式集合直接派生自 MODE_ORDER，避免新增模式时深链预选静默回退 */
const VALID_MODES: readonly PracticeMode[] = MODE_ORDER;

function isPracticeMode(v: string | null): v is PracticeMode {
  return !!v && (VALID_MODES as readonly string[]).includes(v);
}

const MODE_ICONS: Record<PracticeMode, typeof Play> = {
  seq: ListChecks,
  random: Shuffle,
  recite: Eye,
  quick: Zap,
  chapter: BookOpen,
  type: Layers,
  wrong: BookX,
  fav: Star,
  exam: Timer,
};

function shortKey(key: string): string {
  const parts = key.split(' / ');
  return parts[parts.length - 1] || key;
}

function SelectorCard({
  label,
  value,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex flex-col items-start gap-1 rounded-2xl border p-3 text-left transition active:scale-[0.98] ${
        disabled
          ? 'border-slate-100 bg-slate-50 opacity-60'
          : 'border-slate-100 bg-white shadow-card active:bg-slate-50'
      }`}
    >
      <span className="flex w-full items-center justify-between text-[11px] text-slate-400">
        <span className="flex items-center gap-1">
          {icon}
          {label}
        </span>
        <ChevronDown size={14} className="text-slate-300" />
      </span>
      <span className="line-clamp-2 w-full break-all text-[13px] font-medium leading-snug text-slate-800">
        {value}
      </span>
    </button>
  );
}

function NumberStepper({
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}): JSX.Element {
  const set = (v: number): void => {
    const clamped = Math.max(min, Math.min(max, Math.round(v)));
    onChange(clamped);
  };
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[13px] font-medium text-slate-700">{label}</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`减少${label}`}
          disabled={value <= min}
          onClick={() => set(value - step)}
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-[18px] leading-none text-slate-600 transition active:scale-95 disabled:opacity-40"
        >
          −
        </button>
        <input
          type="number"
          inputMode="numeric"
          value={value}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10);
            if (Number.isFinite(n)) set(n);
          }}
          className="h-8 w-16 rounded-lg border border-slate-200 text-center text-[14px] text-slate-800 outline-none focus:border-primary-400"
        />
        <span className="w-8 text-[12px] text-slate-400">{unit}</span>
        <button
          type="button"
          aria-label={`增加${label}`}
          disabled={value >= max}
          onClick={() => set(value + step)}
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-[18px] leading-none text-slate-600 transition active:scale-95 disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  );
}

export function PracticeSetupPage(): JSX.Element {
  const { bankId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { show } = useToast();

  const bank = useLiveQuery(() => getBank(bankId), [bankId]);
  const questions = useLiveQuery(() => getQuestions(bankId), [bankId]);
  const progressMap = useLiveQuery(() => getProgress(bankId), [bankId]);
  const activeSessions = useLiveQuery(() => listActiveSessions(bankId), [bankId]) ?? [];
  const recentSessions = useLiveQuery(() => listSessionsByBank(bankId, 5), [bankId]) ?? [];

  const [sheet, setSheet] = useState<'none' | 'type' | 'chapter' | 'mode'>('none');
  /**
   * v1.7（C14）：三字段各自独立的优先级 —— URL 参数（`has()` 判存在，含空值）> 记忆 > 默认。
   * `null` = URL 未带该参数（回退记忆）；`[]` = 带了空值（强制清空，PRD E3）。
   */
  const hasChapterParam = searchParams.has('chapter');
  const hasTypeParam = searchParams.has('type');
  const rawChapterParam = searchParams.get('chapter') ?? '';
  const rawTypeParam = searchParams.get('type') ?? '';
  const urlModeParam = searchParams.get('mode');
  const urlChapters = hasChapterParam ? (rawChapterParam ? [rawChapterParam] : []) : null;
  const urlTypes = hasTypeParam ? (rawTypeParam ? [rawTypeParam] : []) : null;
  /** 页面记忆快照（只随 bankId 变；effect 内会重新读取，避免用陈旧值） */
  const savedPractice = useMemo(() => readPracticeState(bankId), [bankId]);

  const [chapters, setChapters] = useState<string[]>(() => urlChapters ?? savedPractice?.chapters ?? []);
  const [types, setTypes] = useState<string[]>(() => urlTypes ?? savedPractice?.types ?? []);
  const [mode, setMode] = useState<PracticeMode>(() =>
    isPracticeMode(urlModeParam) ? urlModeParam : savedPractice?.mode ?? 'seq',
  );
  const [shuffleToggle, setShuffleToggle] = useState(false);
  const [includeMastered, setIncludeMastered] = useState(false);
  const [examCfg, setExamCfg] = useState<ExamConfig | null>(null);
  const [starting, setStarting] = useState(false);
  const [redoOpen, setRedoOpen] = useState(false);
  const [redoBusy, setRedoBusy] = useState(false);

  // 切换题库 / URL 查询参数（?mode=&chapter=&type=）时逐字段「URL > 记忆 > 默认」重新初始化，
  // 并按 PRD E1/E3 回写 / 清除记忆（只动 URL 带了的字段）；
  // 依赖查询串而非 bankId：同路由内深链切换（如从 ?chapter=… 跳到 ?mode=recite）也能生效
  const searchKey = searchParams.toString();
  useEffect(() => {
    const hasCh = searchParams.has('chapter');
    const ch = searchParams.get('chapter') ?? '';
    const hasTy = searchParams.has('type');
    const ty = searchParams.get('type') ?? '';
    const m = searchParams.get('mode');
    const mem = readPracticeState(bankId);

    const nextCh = hasCh ? (ch ? [ch] : []) : mem?.chapters ?? [];
    const nextTy = hasTy ? (ty ? [ty] : []) : mem?.types ?? [];
    const nextMode = isPracticeMode(m) ? m : mem?.mode ?? 'seq';

    setChapters(nextCh);
    setTypes(nextTy);
    setMode(nextMode);
    setShuffleToggle(false);
    setIncludeMastered(false);
    setExamCfg(null);
    setSheet('none');

    // 回写记忆：URL 非空值 = 一次选择；URL 空值 = 清掉该项（E3）；未带的字段不动
    if (hasCh || hasTy || isPracticeMode(m)) {
      patchPracticeState(bankId, {
        ...(hasCh ? { chapters: nextCh } : {}),
        ...(hasTy ? { types: nextTy } : {}),
        ...(isPracticeMode(m) ? { mode: nextMode } : {}),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankId, searchKey]);

  const typeMode = useMemo(() => detectBankTypeMode(questions ?? []), [questions]);
  const tree = useMemo(() => buildChapterTree(questions ?? [], bank?.chapterOrder), [questions, bank?.chapterOrder]);

  const typeOptions = useMemo(() => {
    if (!bank) return [] as Array<{ type: string; count: number }>;
    const order: string[] = [...TYPE_ORDER, ''];
    return Object.entries(bank.typeCounts || {})
      .filter(([, n]) => (n ?? 0) > 0)
      .map(([type, count]) => ({ type, count: count ?? 0 }))
      .sort((a, b) => {
        const ia = order.indexOf(a.type);
        const ib = order.indexOf(b.type);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
  }, [bank]);

  /** v1.7：题型弹层的「章节域」计数（只服务弹层；模拟考 / 权重仍吃整库 typeOptions，C2） */
  const scopedTypeOptions = useMemo(
    () => typeScopeOptions(questions ?? [], chapters, bank?.typeCounts),
    [questions, chapters, bank?.typeCounts],
  );
  /** 「全部题型」计数：未选章节时保持 v1.6 的 bank.qcount，选章节时用范围内题数 */
  const typeSheetTotal = scopedTypeOptions.scoped
    ? scopedTypeOptions.total
    : bank?.qcount ?? scopedTypeOptions.total;

  const filter: ScopeFilter = useMemo(() => {
    const f: ScopeFilter = {};
    if (chapters.length > 0) f.chapters = chapters;
    if (types.length > 0) f.types = types;
    if (mode === 'wrong') {
      f.source = 'wrong';
      if (includeMastered) f.includeMastered = true;
      if (shuffleToggle) f.shuffle = true;
    } else if (mode === 'fav') {
      f.source = 'fav';
      if (shuffleToggle) f.shuffle = true;
    }
    return f;
  }, [chapters, types, mode, includeMastered, shuffleToggle]);

  // 基础范围：只有题库 ∩ 已选章节 ∩ 已选题型（忽略 mode / wrong·fav 的 source / shuffle）
  // 同时用于「模拟考可用题量」与「重做范围」，避免误用已叠加 source 的 filter/scope
  const baseScope = useMemo(
    () =>
      questions
        ? buildScopeQuestions(
            questions,
            {
              ...(chapters.length > 0 ? { chapters } : {}),
              ...(types.length > 0 ? { types } : {}),
            },
            undefined,
          )
        : [],
    [questions, chapters, types],
  );

  // 模拟考可用题量（不含 source 过滤；仅选择题参与抽题）
  const availableForExam = useMemo(() => baseScope.filter((q) => q.kind === 'choice').length, [baseScope]);

  // 重做范围 S 的 key 列表
  const redoKeys = useMemo(() => baseScope.map((q) => q.key), [baseScope]);
  // 范围内有答题痕迹的题数（与「重做」按钮禁用态、Toast 的 N 同源）
  const redoRecorded =
    useLiveQuery(
      () => (redoKeys.length > 0 ? countScopeRecords(bankId, redoKeys) : Promise.resolve(0)),
      [bankId, redoKeys],
    ) ?? 0;
  const redoDisabled = redoRecorded <= 0 || redoBusy;

  // 模拟考题型权重可配置项（简答题不参与抽题，不展示）
  const examTypeOptions = useMemo(() => typeOptions.filter((o) => o.type !== 'J'), [typeOptions]);

  const examEffective: ExamConfig | null = useMemo(() => {
    if (mode !== 'exam') return null;
    if (examCfg) return examCfg;
    return buildExamDefaults(bank ?? undefined, availableForExam);
  }, [mode, examCfg, bank, availableForExam]);

  const scope = useMemo(
    () => (questions ? buildScopeQuestions(questions, filter, progressMap) : []),
    [questions, filter, progressMap],
  );
  const count = scope.length;
  const doneCount = useMemo(() => {
    if (!progressMap) return 0;
    let n = 0;
    for (const q of scope) {
      const p = progressMap.get(q.key);
      if (p && p.attempts > 0) n++;
    }
    return n;
  }, [scope, progressMap]);

  const sig = useMemo(
    () => scopeSignature(bankId, mode, filter, mode === 'exam' ? examEffective ?? undefined : undefined),
    [bankId, mode, filter, examEffective],
  );
  // 可复用会话：共享组 G 且无 source → 语义匹配（兼容旧签名）；wrong/fav/exam → 原签名等值
  const resumable = useMemo(
    () =>
      isSharedMode(mode) && !(filter.source === 'wrong' || filter.source === 'fav')
        ? resolveResumeShared(activeSessions, bankId, sig)
        : resolveResume(activeSessions, sig),
    [activeSessions, bankId, mode, filter, sig],
  );

  const typesSummary = types.length > 0 ? types.map((t) => TYPE_LABEL[t] ?? t).join('、') : '全部题型';
  const chaptersSummary =
    chapters.length > 0 ? chapters.map((k) => shortKey(k)).join('、') : '全部章节';

  /**
   * v1.6：章节弹层的定位目标（focusKeys）。
   * ① 当前已选章节（含 URL `?chapter=` 预选）；② 否则取该库「最近一条非 abandoned 且有章节筛选」的会话
   * （`recentSessions` 已按最近更新时间加载，零额外查询）。都为空 → 空数组（保持 v1.5 行为）。
   */
  const focusChapterKeys = useMemo(() => {
    if (chapters.length > 0) return chapters;
    const last = recentSessions.find(
      (s) => s.status !== 'abandoned' && (s.filter?.chapters?.length ?? 0) > 0,
    );
    return last?.filter?.chapters ?? [];
  }, [chapters, recentSessions]);

  /**
   * 重做确认弹窗正文（5 行结构：说明 / 范围 / 清除 / 保留 / 不可撤销）。
   * 题目数用实际重做范围 |S| = baseScope（题库 ∩ 章节 ∩ 题型），不随 wrong/fav 的 source 变化。
   */
  const redoCount = baseScope.length;
  const redoMessage = [
    `将清空当前范围内 ${redoCount} 题的答题记录，这些题可以重新练习。`,
    `范围：${bank?.name ?? '题库'} · ${chaptersSummary} · ${typesSummary}（共 ${redoCount} 题）`,
    '将清除：答题次数与正确率、已做数、错题本中该范围内的错题、与该范围相关的练习进度与最近练习记录；每日统计按剩余记录重算。',
    '将保留：收藏夹、题库与题目、自动备份（如需找回可从「我的 → 自动备份」恢复）。',
    '操作不可撤销，确定继续吗？',
  ].join('\n');

  /**
   * v1.7（C14）：用户改动的唯一写入口 —— 改 state 并写 `medexam.ui.practice.<bankId>`。
   * 选择类记忆（chapters / types / mode）只在用户动作与「非空 URL 参数」时写入。
   */
  const applyChapters = (next: string[]): void => {
    setChapters(next);
    patchPracticeState(bankId, { chapters: next });
  };
  const applyTypes = (next: string[]): void => {
    setTypes(next);
    patchPracticeState(bankId, { types: next });
  };
  const applyMode = (m: PracticeMode): void => {
    setMode(m);
    patchPracticeState(bankId, { mode: m });
  };

  const toggleType = (type: string): void => {
    applyTypes(types.includes(type) ? types.filter((t) => t !== type) : [...types, type]);
  };

  const toggleChapter = (nodeKey: string): void => {
    if (chapters.includes(nodeKey)) {
      applyChapters(chapters.filter((k) => k !== nodeKey));
      return;
    }
    const cleaned = chapters.filter(
      (k) => !(k === nodeKey || k.startsWith(`${nodeKey} / `) || nodeKey.startsWith(`${k} / `)),
    );
    applyChapters([...cleaned, nodeKey]);
  };

  const updateExam = (patch: Partial<ExamConfig>): void => {
    setExamCfg((prev) => ({ ...(prev ?? buildExamDefaults(bank ?? undefined, availableForExam)), ...patch }));
  };

  const setRatio = (type: string, weight: number): void => {
    const w = Math.max(0, Math.min(10, Math.round(weight)));
    setExamCfg((prev) => {
      const base = prev ?? buildExamDefaults(bank ?? undefined, availableForExam);
      const ratios: Record<string, number> = { ...(base.typeRatios ?? {}) };
      ratios[type] = w;
      return { ...base, typeRatios: ratios };
    });
  };

  const ratioSum = useMemo(() => {
    if (!examEffective) return 0;
    const ratios = examEffective.typeRatios ?? {};
    return examTypeOptions.reduce((s, o) => s + Math.max(0, ratios[o.type] ?? 1), 0) || 1;
  }, [examEffective, examTypeOptions]);

  const selectMode = (m: PracticeMode): void => {
    applyMode(m);
    setSheet('none');
    if (m === 'chapter' && chapters.length === 0) {
      setSheet('chapter');
      show('请选择要练习的章节');
      return;
    }
    if (m === 'type' && types.length === 0 && typeMode !== 'none') {
      setSheet('type');
      show('请选择要练习的题型');
      return;
    }
    if (m === 'exam') {
      setExamCfg((prev) => prev ?? buildExamDefaults(bank ?? undefined, availableForExam));
    }
  };

  const handleStart = async (): Promise<void> => {
    if (starting) return;
    if (!bank) {
      show('题库不存在', 'error');
      return;
    }
    if (count <= 0) {
      show('当前范围没有题目，请调整筛选条件', 'error');
      return;
    }
    if (mode === 'exam' && availableForExam <= 0) {
      show('当前范围没有可用于模拟考的选择题', 'error');
      return;
    }
    setStarting(true);
    try {
      const session = await createOrResumeSession(bankId, mode, filter, {
        exam: mode === 'exam' ? examEffective ?? undefined : undefined,
      });
      navigate(`/quiz/${session.id}`);
    } catch (e) {
      if (e instanceof EmptyScopeError) show(e.message, 'error');
      else show(e instanceof Error ? e.message : '创建练习失败', 'error');
    } finally {
      setStarting(false);
    }
  };

  /** 重做：确认后清空当前范围内答题记录（S = 章节 ∩ 题型，忽略模式与 source） */
  const handleRedoConfirm = async (): Promise<void> => {
    if (redoBusy) return;
    setRedoBusy(true);
    try {
      const r = await redoScopeProgress(bankId, redoKeys);
      setRedoOpen(false);
      show(
        r.recorded > 0 ? `已清空 ${r.recorded} 题的答题记录` : '当前范围暂无答题记录',
        r.recorded > 0 ? 'success' : 'info',
      );
    } catch (e) {
      show(e instanceof Error ? e.message : '重做失败，请重试', 'error');
    } finally {
      setRedoBusy(false);
    }
  };

  const handleRecentClick = (s: Session): void => {
    if (s.status === 'active') {
      navigate(`/quiz/${s.id}`);
      return;
    }
    if (s.mode === 'exam' && s.result) {
      navigate(`/exam-result/${s.id}`);
      return;
    }
    navigate(`/bank/${bankId}`);
  };

  const loading = bank === undefined && questions === undefined;

  return (
    <AppShell>
      <PageHeader
        title={bank?.name ?? '刷题设置'}
        subtitle="选择题型 / 章节 / 模式"
        onBack={() => navigate(`/bank/${bankId}`)}
        right={
          <button
            type="button"
            aria-label="重做（清空答题记录）"
            title="重做（清空答题记录）"
            disabled={redoDisabled}
            onClick={() => {
              if (redoBusy) return;
              if (redoRecorded > 0) setRedoOpen(true);
              else show('当前范围暂无答题记录', 'info');
            }}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 transition active:scale-95 active:bg-slate-100 disabled:opacity-35"
          >
            <RotateCcw size={18} />
          </button>
        }
      />
      <main className="flex-1 space-y-4 px-4 pb-10 pt-3">
        {loading ? (
          <div className="py-16 text-center text-[13px] text-slate-400">正在加载题库…</div>
        ) : !bank ? (
          <div className="py-16 text-center text-[13px] text-slate-400">题库不存在或已删除</div>
        ) : (
          <>
            {/* 三个选择入口 */}
            <div className="grid grid-cols-3 gap-2">
              <SelectorCard
                label="题型"
                value={typeMode === 'none' ? '无题型分类' : typesSummary}
                icon={<Layers size={13} />}
                disabled={typeMode === 'none'}
                onClick={() => {
                  if (typeMode === 'none') {
                    show('该题库无题型分类，按顺序练习即可');
                    return;
                  }
                  setSheet('type');
                }}
              />
              <SelectorCard
                label="章节"
                value={chaptersSummary}
                icon={<BookOpen size={13} />}
                onClick={() => setSheet('chapter')}
              />
              <SelectorCard
                label="模式"
                value={MODE_LABEL[mode]}
                icon={<Play size={13} />}
                onClick={() => setSheet('mode')}
              />
            </div>

            {mode === 'wrong' || mode === 'fav' ? (
              <section className="space-y-2 rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
                <ToggleRow
                  label="随机顺序"
                  desc="关闭时按章节 / 题型顺序出题"
                  checked={shuffleToggle}
                  onChange={setShuffleToggle}
                />
                {mode === 'wrong' ? (
                  <ToggleRow
                    label="包含已掌握"
                    desc="默认只练错题本中尚未掌握的题目"
                    checked={includeMastered}
                    onChange={setIncludeMastered}
                  />
                ) : null}
              </section>
            ) : null}

            {/* 模拟考配置 */}
            {mode === 'exam' && examEffective ? (
              <section className="space-y-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-slate-800">
                    <Timer size={16} className="text-primary-600" />
                    模拟考试设置
                  </h3>
                  <button
                    type="button"
                    onClick={() => setExamCfg(buildExamDefaults(bank, availableForExam))}
                    className="text-[12px] font-medium text-primary-600"
                  >
                    恢复默认
                  </button>
                </div>

                <NumberStepper
                  label="题量"
                  unit="题"
                  value={examEffective.count}
                  min={1}
                  max={500}
                  step={5}
                  onChange={(v) => updateExam({ count: v })}
                />
                <NumberStepper
                  label="时长"
                  unit="分钟"
                  value={Math.max(1, Math.round(examEffective.durationSec / 60))}
                  min={1}
                  max={240}
                  step={5}
                  onChange={(v) => updateExam({ durationSec: v * 60 })}
                />

                <p className="text-[11px] leading-relaxed text-slate-400">
                  本范围可用题目 {availableForExam} 题。
                  {examEffective.count > availableForExam
                    ? ` 题量超出可用数，将抽取全部 ${availableForExam} 题。`
                    : ''}
                </p>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-slate-700">题型权重</span>
                    <div className="flex gap-3 text-[12px]">
                      <button
                        type="button"
                        onClick={() => {
                          const ratios: Record<string, number> = {};
                          for (const o of examTypeOptions) ratios[o.type] = 1;
                          updateExam({ typeRatios: ratios });
                        }}
                        className="font-medium text-primary-600"
                      >
                        平均分配
                      </button>
                      <button
                        type="button"
                        onClick={() => updateExam({ typeRatios: defaultTypeRatios(bank.typeCounts) })}
                        className="font-medium text-primary-600"
                      >
                        按题库比例
                      </button>
                    </div>
                  </div>
                  {examTypeOptions.length === 0 ? (
                    <p className="text-[12px] text-slate-400">该题库暂无题型分类，将按全部题目随机抽取。</p>
                  ) : (
                    <div className="space-y-1.5">
                      {examTypeOptions.map((opt) => {
                        const w = Math.max(0, examEffective.typeRatios?.[opt.type] ?? 1);
                        return (
                          <div key={opt.type || 'blank'} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate text-[13px] text-slate-700">
                              {TYPE_LABEL[opt.type] ?? '未分类'}
                              <span className="ml-1 text-[11px] text-slate-400">({opt.count}题)</span>
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                aria-label="减少权重"
                                onClick={() => setRatio(opt.type, w - 1)}
                                className="h-8 w-8 rounded-lg bg-slate-100 text-[16px] leading-none text-slate-600 transition active:scale-95"
                              >
                                −
                              </button>
                              <span className="w-6 text-center text-[13px] font-medium text-slate-800">{w}</span>
                              <button
                                type="button"
                                aria-label="增加权重"
                                onClick={() => setRatio(opt.type, w + 1)}
                                className="h-8 w-8 rounded-lg bg-slate-100 text-[16px] leading-none text-slate-600 transition active:scale-95"
                              >
                                +
                              </button>
                              <span className="w-12 text-right text-[11px] text-slate-400">
                                {w > 0 ? `${Math.round((w / ratioSum) * 100)}%` : '不抽'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                    权重为相对值（0–10），0 表示不抽该题型；某题型不足时自动从剩余题目补齐。模拟考仅抽取选择题（简答题不参与），答对得分，多选需完全一致。
                  </p>
                </div>
              </section>
            ) : null}

            {/* 范围统计 */}
            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-[12px] text-slate-400">当前范围</p>
                  <p className="mt-1 text-[26px] font-semibold leading-none text-slate-900">
                    {count}
                    <span className="ml-1 text-[13px] font-normal text-slate-400">题</span>
                  </p>
                </div>
                <div className="text-right text-[12px] text-slate-400">
                  <p>
                    已做 <span className="font-medium text-primary-600">{doneCount}</span> · 未做{' '}
                    <span className="font-medium text-slate-600">{Math.max(0, count - doneCount)}</span>
                  </p>
                  <p className="mt-1">
                    {mode === 'exam' && examEffective
                      ? `抽取 ${Math.min(examEffective.count, availableForExam)} 题 · ${Math.max(
                          1,
                          Math.round(examEffective.durationSec / 60),
                        )} 分钟`
                      : MODE_DESC[mode]}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                {types.length > 0 ? (
                  <span className="rounded-md bg-primary-50 px-2 py-1 text-primary-700">题型：{typesSummary}</span>
                ) : null}
                {chapters.length > 0 ? (
                  <span className="rounded-md bg-primary-50 px-2 py-1 text-primary-700">章节：{chaptersSummary}</span>
                ) : null}
                <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-500">模式：{MODE_LABEL[mode]}</span>
              </div>
              {count === 0 ? (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-700">
                  当前筛选范围没有题目，请调整题型 / 章节 / 模式。
                </p>
              ) : null}
            </section>

            {/* 继续 / 开始 */}
            <section className="space-y-2.5">
              {resumable ? (
                <button
                  type="button"
                  // 走 handleStart：复用同一会话并把 mode 写为本次所选（与主按钮行为一致，v1.4 A4）
                  onClick={() => void handleStart()}
                  className="flex h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50 text-[14px] font-medium text-primary-700 transition active:scale-[0.98]"
                >
                  <RotateCcw size={16} />
                  继续上次：第 {Math.min(resumable.index + 1, resumable.items.length)} / {resumable.items.length} 题
                </button>
              ) : null}
              <button
                type="button"
                disabled={count === 0 || starting}
                onClick={() => void handleStart()}
                className={`flex h-12 w-full items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.99] ${
                  count === 0 || starting ? 'bg-slate-300' : 'bg-primary-600 shadow-sm'
                }`}
              >
                <Play size={17} />
                {starting
                  ? '正在准备…'
                  : resumable
                    ? mode === 'exam'
                      ? '继续模拟考试'
                      : '继续练习'
                    : mode === 'exam'
                      ? '开始模拟考试'
                      : '开始练习'}
              </button>
            </section>

            {/* 最近该题库练习记录 */}
            {recentSessions.length > 0 ? (
              <section>
                <h3 className="mb-2 px-0.5 text-[14px] font-semibold text-slate-800">最近练习记录</h3>
                <div className="space-y-2">
                  {recentSessions.map((s) => {
                    const finishedExam = s.mode === 'exam' && s.status === 'finished' && !!s.result;
                    // v1.6：章节文案（完整路径 key 原样展示，带字符预算）作为卡片最后一行
                    const chapterText = chaptersLabel(s.filter?.chapters);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        data-recent-session={s.id}
                        onClick={() => handleRecentClick(s)}
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-100 bg-white px-3 py-2.5 text-left shadow-card transition active:bg-slate-50"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-slate-700">
                            {MODE_LABEL[s.mode]}
                            {finishedExam && s.result ? ` · ${s.result.score} 分` : ''}
                            {s.status === 'active' ? ' · 进行中' : ''}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-slate-400">
                            {finishedExam && s.result
                              ? `正确 ${s.result.correctCount} / ${s.result.total} 题`
                              : `第 ${Math.min((s.index ?? 0) + 1, s.items.length)} / ${s.items.length} 题`}{' '}
                            · {formatDateTimeShort(s.updatedAt)}
                          </span>
                          <span
                            data-recent-chapter
                            title={chapterText}
                            className="mt-0.5 block truncate text-[11px] text-slate-400"
                          >
                            {chapterText}
                          </span>
                        </span>
                        <ChevronRight size={16} className="shrink-0 text-slate-300" />
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </>
        )}
      </main>

      {/* 题型多选弹层 */}
      <Sheet
        open={sheet === 'type'}
        title="选择题型（可多选）"
        onClose={() => setSheet('none')}
        footer={
          <button
            type="button"
            onClick={() => setSheet('none')}
            className="h-11 w-full rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
          >
            完成{types.length > 0 ? `（已选 ${types.length} 项）` : '（全部题型）'}
          </button>
        }
      >
        <div className="space-y-2 pb-2" data-type-sheet="1">
          <button
            type="button"
            data-type-option="all"
            onClick={() => applyTypes([])}
            className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition ${
              types.length === 0 ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white active:bg-slate-50'
            }`}
          >
            <span>
              <span className="block text-[14px] font-medium text-slate-800">全部题型</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">
                不限题型，共 <span data-type-count={typeSheetTotal}>{typeSheetTotal}</span> 题
              </span>
            </span>
            {types.length === 0 ? <Check size={18} className="text-primary-600" /> : null}
          </button>
          {scopedTypeOptions.options.map((opt) => {
            const active = types.includes(opt.type);
            const optKey = opt.type === '' ? 'blank' : opt.type;
            return (
              <button
                key={opt.type || 'blank'}
                type="button"
                data-type-option={optKey}
                onClick={() => toggleType(opt.type)}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition ${
                  active ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white active:bg-slate-50'
                }`}
              >
                <span>
                  <span className="block text-[14px] font-medium text-slate-800">
                    {TYPE_LABEL[opt.type] ?? '未分类'}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">
                    <span data-type-count={opt.count}>{opt.count}</span> 题
                    {opt.type === '' ? '（未标记题型）' : ''}
                  </span>
                </span>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
                    active ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-300 text-transparent'
                  }`}
                >
                  <Check size={13} strokeWidth={3} />
                </span>
              </button>
            );
          })}
        </div>
      </Sheet>

      {/* 章节多选弹层 */}
      <Sheet
        open={sheet === 'chapter'}
        title="选择章节（可多选）"
        onClose={() => setSheet('none')}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => applyChapters([])}
              className="h-11 flex-1 rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
            >
              全部章节
            </button>
            <button
              type="button"
              onClick={() => setSheet('none')}
              className="h-11 flex-1 rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
            >
              完成{chapters.length > 0 ? `（${chapters.length}）` : ''}
            </button>
          </div>
        }
      >
        <p className="mb-2 text-[12px] leading-relaxed text-slate-400">
          选中某章节即包含其全部子章节；当前：{chapters.length === 0 ? '全部章节' : `${chapters.length} 个章节`}
        </p>
        <ChapterTree
          nodes={tree}
          selectable
          selectedKeys={chapters}
          onToggle={(node) => toggleChapter(node.key)}
          defaultExpandDepth={1}
          focusKeys={focusChapterKeys}
        />
        {chapters.length > 0 ? (
          <button
            type="button"
            onClick={() => applyChapters([])}
            className="mt-2 text-[12px] text-slate-400 underline"
          >
            清空已选章节
          </button>
        ) : null}
      </Sheet>

      {/* 模式选择弹层 */}
      <Sheet open={sheet === 'mode'} title="选择练习模式" onClose={() => setSheet('none')}>
        <div className="space-y-2 pb-2">
          {MODE_ORDER.map((m) => {
            const Icon = MODE_ICONS[m];
            const active = mode === m;
            const disabledType = m === 'type' && typeMode === 'none';
            return (
              <button
                key={m}
                type="button"
                disabled={disabledType}
                onClick={() => selectMode(m)}
                className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-primary-500 bg-primary-50'
                    : 'border-slate-200 bg-white active:bg-slate-50'
                } ${disabledType ? 'opacity-50' : ''}`}
              >
                <span
                  className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    active ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <Icon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="text-[14px] font-medium text-slate-800">{MODE_LABEL[m]}</span>
                    {active ? <Check size={15} className="text-primary-600" /> : null}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-relaxed text-slate-400">
                    {disabledType ? '该题库没有题型分类，无法按题型练习' : MODE_DESC[m]}
                  </span>
                </span>
              </button>
            );
          })}
          {mode === 'wrong' || mode === 'fav' ? (
            <div className="space-y-1 rounded-xl border border-slate-100 bg-slate-50 p-3">
              <ToggleRow
                label="随机顺序"
                desc="关闭时按章节 / 题型顺序出题"
                checked={shuffleToggle}
                onChange={setShuffleToggle}
              />
              {mode === 'wrong' ? (
                <ToggleRow
                  label="包含已掌握"
                  desc="默认只练错题本中尚未掌握的题目"
                  checked={includeMastered}
                  onChange={setIncludeMastered}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </Sheet>

      {/* 重做确认 */}
      <Dialog
        open={redoOpen}
        danger
        title="重做（清空答题记录）？"
        message={redoMessage}
        confirmText={redoBusy ? '清空中…' : '清空并重做'}
        cancelText="取消"
        loading={redoBusy}
        onConfirm={() => void handleRedoConfirm()}
        onCancel={() => {
          if (!redoBusy) setRedoOpen(false);
        }}
      />
    </AppShell>
  );
}
